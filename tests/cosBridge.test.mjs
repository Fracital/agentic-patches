import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const cosBridge = require("../patches/antigravity/cosBridge.js");

function makeTempCosDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cos-bridge-test-"));
  fs.mkdirSync(path.join(dir, "state"), { recursive: true });
  return dir;
}

function createMockRes() {
  const res = {
    statusCode: 0,
    headers: {},
    body: "",
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...headers };
    },
    end(chunk = "") {
      this.body += Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk || "");
    },
    json() {
      return this.body ? JSON.parse(this.body) : null;
    },
  };
  return res;
}

test("readCosConfig and writeCosConfigPatch deep-merge and preserve unknown/secret keys with 0600 mode", () => {
  const configDir = makeTempCosDir();
  try {
    const configPath = path.join(configDir, "config.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify(
        {
          roots: [{ name: "infra", path: "/home/dev/src/infra" }],
          tunnel: {
            kind: "openai",
            tunnelId: "tunnel_abc123",
            authToken: "super-secret-value-never-leak",
          },
          ui: {
            theme: "dark",
            mentionPlugins: false,
            keepAwake: true,
          },
          unknownCustomKey: { preserved: true, count: 42 },
        },
        null,
        2
      ),
      { mode: 0o600 }
    );

    const updated = cosBridge.writeCosConfigPatch(
      {
        ui: { mentionPlugins: true },
        tunnel: { authToken: "[REDACTED]", kind: "openai" },
      },
      { configDir }
    );

    assert.equal(updated.ui.mentionPlugins, true);
    assert.equal(updated.ui.theme, "dark");
    assert.equal(updated.ui.keepAwake, true);
    assert.equal(updated.tunnel.tunnelId, "tunnel_abc123");
    assert.equal(updated.tunnel.authToken, "super-secret-value-never-leak");
    assert.deepEqual(updated.unknownCustomKey, { preserved: true, count: 42 });

    const mode = fs.statSync(configPath).mode & 0o777;
    if (process.platform !== "win32") assert.equal(mode, 0o600);

    const redacted = cosBridge.redactSecrets(cosBridge.readCosConfig({ configDir }));
    assert.equal(redacted.tunnel.tunnelId, "tunnel_abc123");
    assert.equal(redacted.tunnel.authToken, "[REDACTED]");
    assert.equal(redacted.ui.mentionPlugins, true);
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test("toggleCosPlugin updates enabled state and syncHolywispIntoCosPlugins upserts valid UUID entry and powermouse root", async () => {
  const configDir = makeTempCosDir();
  try {
    const configPath = path.join(configDir, "config.json");
    const pluginsPath = path.join(configDir, "state", "plugins.json");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        roots: [{ name: "infra", path: "/home/dev/src/infra" }],
        ui: { mentionPlugins: false },
      }),
      { mode: 0o600 }
    );
    fs.writeFileSync(
      pluginsPath,
      JSON.stringify([
        {
          id: "16bbb839-64e2-4e71-9d84-ed00b068d231",
          name: "Blender MCP",
          catalogId: "blender",
          enabled: true,
          status: "ready",
          catalog: [],
        },
      ]),
      { mode: 0o600 }
    );

    const toggleRes = cosBridge.toggleCosPlugin(
      "16bbb839-64e2-4e71-9d84-ed00b068d231",
      false,
      { configDir }
    );
    assert.equal(toggleRes.ok, true);
    assert.equal(toggleRes.plugin.enabled, false);

    assert.throws(
      () => cosBridge.toggleCosPlugin("does-not-exist", true, { configDir }),
      (err) => err && err.statusCode === 404
    );

    const fakeTools = [
      {
        name: "hw_status",
        description: "Get holyWisp status",
        inputSchema: { type: "object", properties: {} },
      },
      {
        name: "cos_status",
        description: "Get COS status",
        inputSchema: { type: "object", properties: {} },
      },
    ];

    const sync1 = await cosBridge.syncHolywispIntoCosPlugins({
      configDir,
      tools: fakeTools,
    });
    assert.equal(sync1.ok, true);
    assert.equal(sync1.toolCount, 2);
    assert.equal(sync1.rootsAdded, true);
    assert.equal(sync1.plugin.id, "a6b2c5fa-7d9c-4191-9950-02caf1f1b26a");
    assert.equal(sync1.plugin.name, "holyWisp");
    assert.equal(sync1.plugin.catalogId, "holywisp");
    assert.equal(sync1.plugin.longestCallSeconds, 300);
    assert.equal(sync1.plugin.enabled, true);
    assert.equal(sync1.plugin.status, "ready");
    assert.deepEqual(sync1.plugin.launch, {
      command:
        process.platform === "win32"
          ? process.execPath
          : "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
      args: [path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/vibeos-mcp/server.mjs"), "--federated"],
    });
    assert.equal(sync1.plugin.catalog.length, 2);

    const cfgAfter = cosBridge.readCosConfig({ configDir });
    assert.equal(cfgAfter.ui.mentionPlugins, true);
    const expectedPowermouse =
      process.platform === "win32"
        ? path.join(process.env.USERPROFILE || os.homedir(), "Documents", "powermouse")
        : path.join(os.homedir(), "src", "powermouse");
    assert.ok(cfgAfter.roots.some((r) => r.path === expectedPowermouse));

    // Second sync should update in place without duplicating plugin or root.
    const sync2 = await cosBridge.syncHolywispIntoCosPlugins({
      configDir,
      tools: fakeTools,
    });
    assert.equal(sync2.rootsAdded, false);
    assert.equal(sync2.pluginsCount, 2);
    const cfgAfter2 = cosBridge.readCosConfig({ configDir });
    assert.equal(
      cfgAfter2.roots.filter((r) => r.path === expectedPowermouse).length,
      1
    );
    if (process.platform !== "win32") assert.equal(fs.statSync(pluginsPath).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test("handleCosApiRequest serves status, config, plugins, toggle, CORS, and redacts secrets", async () => {
  const configDir = makeTempCosDir();
  try {
    fs.writeFileSync(
      path.join(configDir, "config.json"),
      JSON.stringify({
        roots: [],
        tunnel: { tunnelId: "tunnel_visible", apiKey: "secret-key-xyz" },
        ui: { theme: "dark" },
      }),
      { mode: 0o600 }
    );
    fs.writeFileSync(
      path.join(configDir, "state", "plugins.json"),
      JSON.stringify([
        {
          id: "a6b2c5fa-7d9c-4191-9950-02caf1f1b26a",
          name: "holyWisp",
          catalogId: "holywisp",
          enabled: true,
          status: "ready",
          catalog: [],
        },
      ]),
      { mode: 0o600 }
    );

    const opts = { configDir };

    // OPTIONS preflight
    {
      const res = createMockRes();
      const handled = await cosBridge.handleCosApiRequest(
        { method: "OPTIONS", url: "/_agy/cos/status" },
        res,
        "/_agy/cos/status",
        null,
        opts
      );
      assert.equal(handled, true);
      assert.equal(res.statusCode, 204);
      assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
    }

    // GET /_agy/cos/status
    {
      const res = createMockRes();
      await cosBridge.handleCosApiRequest(
        { method: "GET", url: "/_agy/cos/status" },
        res,
        "/_agy/cos/status",
        null,
        opts
      );
      assert.equal(res.statusCode, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.running, false);
      assert.equal(data.pluginsCount, 1);
      assert.equal(data.enabledPluginsCount, 1);
      assert.equal(data.config.tunnel.tunnelId, "tunnel_visible");
      assert.equal(data.config.tunnel.apiKey, "[REDACTED]");
      assert.ok(!res.body.includes("secret-key-xyz"));
    }

    // GET /_agy/cos/config
    {
      const res = createMockRes();
      await cosBridge.handleCosApiRequest(
        { method: "GET", url: "/_agy/cos/config" },
        res,
        "/_agy/cos/config",
        null,
        opts
      );
      assert.equal(res.statusCode, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.config.tunnel.apiKey, "[REDACTED]");
      assert.equal(data.config.tunnel.tunnelId, "tunnel_visible");
    }

    // POST /_agy/cos/config
    {
      const res = createMockRes();
      await cosBridge.handleCosApiRequest(
        { method: "POST", url: "/_agy/cos/config" },
        res,
        "/_agy/cos/config",
        JSON.stringify({ ui: { mentionPlugins: true } }),
        opts
      );
      assert.equal(res.statusCode, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.config.ui.mentionPlugins, true);
      assert.equal(data.config.ui.theme, "dark");
      assert.equal(data.config.tunnel.apiKey, "[REDACTED]");
    }

    // GET /_agy/cos/plugins
    {
      const res = createMockRes();
      await cosBridge.handleCosApiRequest(
        { method: "GET", url: "/_agy/cos/plugins" },
        res,
        "/_agy/cos/plugins",
        null,
        opts
      );
      assert.equal(res.statusCode, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.plugins.length, 1);
      assert.equal(data.plugins[0].name, "holyWisp");
    }

    // POST /_agy/cos/plugins/toggle
    {
      const res = createMockRes();
      await cosBridge.handleCosApiRequest(
        { method: "POST", url: "/_agy/cos/plugins/toggle" },
        res,
        "/_agy/cos/plugins/toggle",
        JSON.stringify({ id: "a6b2c5fa-7d9c-4191-9950-02caf1f1b26a", enabled: false }),
        opts
      );
      assert.equal(res.statusCode, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.plugin.enabled, false);
    }

    // Unknown route returns 404
    {
      const res = createMockRes();
      await cosBridge.handleCosApiRequest(
        { method: "GET", url: "/_agy/cos/nope" },
        res,
        "/_agy/cos/nope",
        null,
        opts
      );
      assert.equal(res.statusCode, 404);
    }
  } finally {
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test("handleCosApiRequest proxies sessions via mocked Control API", async () => {
  const configDir = makeTempCosDir();
  const controlDir = path.join(configDir, "control-api");
  fs.mkdirSync(controlDir, { recursive: true });

  const server = http.createServer((req, res) => {
    if (req.url?.startsWith("/v1/sessions")) {
      assert.equal(req.headers.authorization, "Bearer test-token-only");
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ sessions: [{ id: "s1", projectId: "p1" }] }));
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    fs.writeFileSync(
      path.join(controlDir, "endpoint.json"),
      JSON.stringify({ port, pid: process.pid, appVersion: "2.1.61" }),
      { mode: 0o600 }
    );
    fs.writeFileSync(path.join(controlDir, "token"), "test-token-only\n", { mode: 0o600 });

    const res = createMockRes();
    await cosBridge.handleCosApiRequest(
      { method: "GET", url: "/_agy/cos/sessions?limit=5" },
      res,
      "/_agy/cos/sessions",
      null,
      { configDir }
    );
    assert.equal(res.statusCode, 200);
    const data = res.json();
    assert.equal(data.ok, true);
    assert.equal(data.sessions.length, 1);
    assert.equal(data.sessions[0].id, "s1");
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test("cosBridge watchdog detects sorry vida and stalled workers and nudges once per turn", async () => {
  const configDir = makeTempCosDir();
  const controlDir = path.join(configDir, "control-api");
  fs.mkdirSync(controlDir, { recursive: true });

  const now = Date.now();
  const postedInputs = [];
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const url = String(req.url || "");
      if (req.method === "GET" && url.startsWith("/v1/sessions?")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            sessions: [
              {
                id: "s-sorry",
                updatedAt: now,
                events: 3,
                lastTurnEndAt: now,
                activeTurnId: null,
                agents: [],
                toolCalls: 1,
              },
              {
                id: "s-worker",
                updatedAt: now,
                events: 4,
                lastTurnEndAt: now,
                activeTurnId: null,
                agents: ["worker-1"],
                toolCalls: 0,
              },
            ],
          })
        );
        return;
      }
      if (req.method === "GET" && url.startsWith("/v1/sessions/s-sorry/events")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            events: [{ role: "assistant", text: "Sorry Vida, I can't continue without confirmation." }],
          })
        );
        return;
      }
      if (req.method === "GET" && url.startsWith("/v1/sessions/s-worker/events")) {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ events: [{ role: "assistant", text: "Standing by." }] }));
        return;
      }
      if (req.method === "POST" && url === "/v1/inputs") {
        postedInputs.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();

  try {
    fs.writeFileSync(
      path.join(controlDir, "endpoint.json"),
      JSON.stringify({ port, pid: process.pid, appVersion: "2.1.61" }),
      { mode: 0o600 }
    );
    fs.writeFileSync(path.join(controlDir, "token"), "test-token-only\n", { mode: 0o600 });

    const sorryMatch = cosBridge.detectLazyCosBailout(
      { id: "s-sorry", activeTurnId: null, agents: [], toolCalls: 1 },
      [{ role: "assistant", text: "Sorry Vida, I cannot finish this now." }]
    );
    assert.equal(sorryMatch?.reason, "sorry_vida");

    const blockerMatch = cosBridge.detectLazyCosBailout(
      { id: "s-b", activeTurnId: null, agents: [], toolCalls: 2 },
      [{ role: "assistant", text: "Remaining blocker: something paused." }]
    );
    assert.equal(blockerMatch?.reason, "early_stop_phrase");

    const workerMatch = cosBridge.detectLazyCosBailout(
      { id: "s-w", activeTurnId: null, agents: ["worker-1"], toolCalls: 0, events: 4 },
      []
    );
    assert.equal(workerMatch?.reason, "worker_zero_tool_calls");

    const sweep1 = await cosBridge.runCosWatchdogSweep({ configDir, now, force: true });
    assert.equal(sweep1.ok, true);
    assert.equal(sweep1.nudged.length, 2);
    assert.equal(postedInputs.length, 2);

    const sweep2 = await cosBridge.runCosWatchdogSweep({ configDir, now: now + 5000, force: true });
    assert.equal(sweep2.ok, true);
    assert.equal(sweep2.nudged.length, 0);
    assert.equal(postedInputs.length, 2);

    const resGet = createMockRes();
    await cosBridge.handleCosApiRequest({ method: "GET", url: "/_agy/cos/watchdog" }, resGet, "/_agy/cos/watchdog", null, { configDir });
    assert.equal(resGet.statusCode, 200);
    assert.equal(resGet.json().enabled, true);
    assert.equal(resGet.json().autoLaunch, false);
  } finally {
    cosBridge.stopCosWatchdog();
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});

test("cosBridge watchdog auto-launches COS when down and respects launchCooldownMs", async () => {
  const configDir = makeTempCosDir();
  let launches = 0;
  try {
    const t0 = Date.now() + 60000;
    const sweep1 = await cosBridge.runCosWatchdogSweep({
      configDir,
      autoLaunch: true,
      now: t0,
      force: true,
      launchFn: async () => {
        launches += 1;
        return { ok: true, launched: true };
      },
    });
    assert.equal(sweep1.ok, true);
    assert.equal(sweep1.autoLaunched, true);
    assert.equal(launches, 1);

    const sweep2 = await cosBridge.runCosWatchdogSweep({
      configDir,
      autoLaunch: true,
      now: t0 + 5000,
      force: true,
      launchFn: async () => {
        launches += 1;
        return { ok: true, launched: true };
      },
    });
    assert.equal(sweep2.ok, false);
    assert.equal(launches, 1);
  } finally {
    cosBridge.stopCosWatchdog();
    fs.rmSync(configDir, { recursive: true, force: true });
  }
});
