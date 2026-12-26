import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  HostDiagClient,
  dispatchDiagMethod,
  ensureBridgeToken,
  redactSecrets,
  startHostDiagBridge,
} from "../patches/host-diag-mcp/backend.mjs";
import {
  HOST_DIAG_SERVICE_NAME,
  installHostDiagBridgeService,
  registerHostDiagMcp,
} from "../patches/host-diag-mcp/index.mjs";
import { createHostDiagHandler } from "../patches/host-diag-mcp/server.mjs";

function makeTempDir(prefix = "host-diag-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function rawHttpJson(port, method, urlPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const payload = body !== null ? JSON.stringify(body) : null;
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: urlPath,
        headers: {
          ...headers,
          ...(payload !== null
            ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }
            : {}),
        },
      },
      (res) => {
        let raw = "";
        res.on("data", (c) => {
          raw += c.toString("utf8");
        });
        res.on("end", () => {
          resolve({ status: res.statusCode, body: JSON.parse(raw || "{}") });
        });
      }
    );
    req.on("error", reject);
    if (payload !== null) req.write(payload);
    req.end();
  });
}

test("redactSecrets strips bearer tokens, keys, JWTs, passwords, and WireGuard keys", () => {
  const raw = [
    "Authorization: Bearer abcdef1234567890",
    "private key: SuperSecretWGKey12345=",
    "OPENAI=sk-abcdefghijklmnopqrstuvwxyz",
    "ghp_1234567890abcdefghijklmnop",
    "token=my_secret_tok_value",
    "password='hunter2password'",
    "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3OCJ9.signaturepart",
  ].join("\n");
  const out = redactSecrets(raw);
  assert.equal(out.includes("abcdef1234567890"), false);
  assert.equal(out.includes("SuperSecretWGKey12345="), false);
  assert.equal(out.includes("sk-abcdefghijklmnopqrstuvwxyz"), false);
  assert.equal(out.includes("ghp_1234567890abcdefghijklmnop"), false);
  assert.equal(out.includes("my_secret_tok_value"), false);
  assert.equal(out.includes("hunter2password"), false);
  assert.equal(out.includes("signaturepart"), false);
  assert.ok(out.includes("[REDACTED]"));
});

test("startHostDiagBridge enforces 0600 bearer auth and strict method allowlist", async () => {
  const tmp = makeTempDir();
  const tokenPath = path.join(tmp, "diag.token");
  const bridge = await startHostDiagBridge({ port: 0, tokenPath });
  try {
    const mode = fs.statSync(tokenPath).mode & 0o777;
    if (process.platform !== "win32") assert.equal(mode, 0o600);
    const { token } = ensureBridgeToken(tokenPath);

    // Missing token -> 401
    const unauth = await rawHttpJson(bridge.port, "GET", "/health");
    assert.equal(unauth.status, 401);

    // Wrong token -> 401
    const bad = await rawHttpJson(bridge.port, "GET", "/health", { Authorization: "Bearer wrong_token_value" });
    assert.equal(bad.status, 401);

    // Valid token -> 200
    const okHealth = await rawHttpJson(bridge.port, "GET", "/health", { Authorization: `Bearer ${token}` });
    assert.equal(okHealth.status, 200);
    assert.equal(okHealth.body.mode, "diag-only");

    // Non-allowlisted RPC method -> 403
    const forbidden = await rawHttpJson(
      bridge.port,
      "POST",
      "/rpc",
      { Authorization: `Bearer ${token}` },
      { method: "desktop_click", params: { x: 10, y: 10 } }
    );
    assert.equal(forbidden.status, 403);

    // Valid diag_ping via HostDiagClient
    const client = new HostDiagClient({ port: bridge.port, tokenPath });
    const ping = await client.ping();
    assert.equal(ping.ok, true);
    assert.equal(ping.mode, "diag-only");
  } finally {
    await bridge.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("dispatchDiagMethod rejects unknown log sources and invalid systemd unit names", async () => {
  await assert.rejects(
    () => dispatchDiagMethod("diag_logs", { source: "/etc/shadow" }),
    /Invalid log source/
  );
  await assert.rejects(
    () => dispatchDiagMethod("diag_services", { unit: "foo; rm -rf /" }),
    /Invalid systemd unit name/
  );
  await assert.rejects(
    () => dispatchDiagMethod("exec_shell", { cmd: "id" }),
    /Method not allowed/
  );
});

test("host_diag_wait_for_connection wakes as soon as the bridge comes online", async () => {
  const tmp = makeTempDir();
  const tokenPath = path.join(tmp, "diag.token");
  ensureBridgeToken(tokenPath);
  // Reserve an ephemeral port by binding briefly, then closing before delayed start.
  const tempSrv = http.createServer();
  await new Promise((r) => tempSrv.listen(0, "127.0.0.1", r));
  const port = tempSrv.address().port;
  await new Promise((r) => tempSrv.close(r));

  let bridge = null;
  const starter = setTimeout(async () => {
    bridge = await startHostDiagBridge({ port, tokenPath });
  }, 350);

  try {
    const handler = createHostDiagHandler({ port, tokenPath, allowSshFallback: false });
    const res = await handler("host_diag_wait_for_connection", { timeoutSec: 5, pollMs: 200 });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.connected, true);
    assert.equal(parsed.mode, "bridge");
  } finally {
    clearTimeout(starter);
    if (bridge) await bridge.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("host_diag_request_control never enables control and returns explicit consent prompt", async () => {
  const tmp = makeTempDir();
  const tokenPath = path.join(tmp, "diag.token");
  ensureBridgeToken(tokenPath);
  const handler = createHostDiagHandler({ port: 19999, controlPort: 19998, tokenPath, allowSshFallback: false });
  try {
    const res = await handler("host_diag_request_control", {
      reason: "Click retry button in Antigravity window",
      notifyDesktop: false,
    });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.controlEnabled, false);
    assert.equal(parsed.requiresUserApproval, true);
    assert.equal(parsed.alreadyConnected, false);
    assert.ok(parsed.hostCommand.includes("host-desktop bridge"));
    assert.ok(parsed.promptToUser.includes("Click retry button"));
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("registerHostDiagMcp writes idempotently without clobbering existing MCP servers", () => {
  const tmp = makeTempDir();
  const cfgDir = path.join(tmp, ".gemini", "config");
  const cfgPath = path.join(cfgDir, "mcp_config.json");
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(cfgPath, JSON.stringify({ mcpServers: { existing: { command: "echo", args: ["ok"] } } }, null, 2));
  try {
    const r1 = registerHostDiagMcp({ homeDir: tmp, includeClaude: false, nodeBin: "node" });
    assert.equal(r1.results[0].updated, true);
    const saved = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.ok(saved.mcpServers.existing);
    assert.ok(saved.mcpServers["host-diag-mcp"]);

    const r2 = registerHostDiagMcp({ homeDir: tmp, includeClaude: false, nodeBin: "node" });
    assert.equal(r2.results[0].updated, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("diag_request_control_dialog denied never spawns control bridge", async () => {
  const tmp = makeTempDir();
  const tokenPath = path.join(tmp, "diag.token");
  let spawned = 0;
  const bridge = await startHostDiagBridge({
    port: 0,
    tokenPath,
    tunnelHost: "wisp.baby",
    promptConsentImpl: async () => ({ approved: false, deniedReason: "user_denied", backend: "zenity" }),
    spawnControlImpl: () => {
      spawned += 1;
      return { pid: 12345, kill() {}, on() {} };
    },
  });
  try {
    const handler = createHostDiagHandler({ port: bridge.port, controlPort: 19997, tokenPath, allowSshFallback: false });
    const res = await handler("host_diag_request_control", {
      reason: "Test denial",
      durationMin: 10,
      notifyDesktop: false,
    });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.approved, false);
    assert.equal(parsed.controlEnabled, false);
    assert.equal(parsed.deniedReason, "user_denied");
    assert.equal(spawned, 0);
  } finally {
    await bridge.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("diag_request_control_dialog approved spawns managed bridge and revoke stops it", async () => {
  const tmp = makeTempDir();
  const tokenPath = path.join(tmp, "diag.token");
  let spawnedArgs = null;
  let killed = false;
  const bridge = await startHostDiagBridge({
    port: 0,
    tokenPath,
    tunnelHost: "wisp.baby",
    promptConsentImpl: async () => ({ approved: true, backend: "zenity" }),
    spawnControlImpl: (opts) => {
      spawnedArgs = opts;
      return {
        pid: 42424,
        kill() {
          killed = true;
        },
        on() {},
      };
    },
  });
  try {
    const handler = createHostDiagHandler({ port: bridge.port, controlPort: 19996, tokenPath, allowSshFallback: false });
    const res = await handler("host_diag_request_control", {
      reason: "Click retry button after consent",
      durationMin: 5,
      notifyDesktop: false,
    });
    const parsed = JSON.parse(res.content[0].text);
    assert.equal(parsed.approved, true);
    assert.equal(parsed.controlEnabled, true);
    assert.equal(parsed.durationMin, 5);
    assert.equal(parsed.pid, 42424);
    assert.ok(parsed.expiresAt);
    assert.deepEqual(spawnedArgs, { controlPort: 19996, tunnelHost: "wisp.baby" });

    const rev = await handler("host_diag_revoke_control", {});
    const revParsed = JSON.parse(rev.content[0].text);
    assert.equal(revParsed.revoked, true);
    assert.equal(revParsed.controlEnabled, false);
    assert.equal(killed, true);
  } finally {
    await bridge.close();
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});

test("installHostDiagBridgeService writes valid systemd user unit and skips devbox", () => {
  const tmp = makeTempDir();
  try {
    const skipped = installHostDiagBridgeService({ homeDir: tmp, platform: "linux", hostname: "devbox" });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.reason, "devbox_host");

    const r1 = installHostDiagBridgeService({
      homeDir: tmp,
      platform: "linux",
      hostname: "host",
      enable: false,
      nodeBin: "/usr/bin/node",
      bridgeScriptPath: "/opt/agentic-patches/patches/host-diag-mcp/bridge.mjs",
      port: 17421,
      tunnelHost: "wisp.baby",
    });
    assert.equal(r1.installed, true);
    assert.equal(r1.enabled, false);
    assert.equal(r1.changed, true);
    assert.equal(r1.serviceName, HOST_DIAG_SERVICE_NAME);
    const unit = fs.readFileSync(r1.unitPath, "utf8");
    assert.ok(unit.includes("ExecStart=/usr/bin/node /opt/agentic-patches/patches/host-diag-mcp/bridge.mjs --port 17421 --tunnel wisp.baby"));
    assert.ok(unit.includes("Restart=always"));
    assert.ok(unit.includes("WantedBy=default.target"));

    const r2 = installHostDiagBridgeService({
      homeDir: tmp,
      platform: "linux",
      hostname: "host",
      enable: false,
      nodeBin: "/usr/bin/node",
      bridgeScriptPath: "/opt/agentic-patches/patches/host-diag-mcp/bridge.mjs",
      port: 17421,
      tunnelHost: "wisp.baby",
    });
    assert.equal(r2.changed, false);
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
});
