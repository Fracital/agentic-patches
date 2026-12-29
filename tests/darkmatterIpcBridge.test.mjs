import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  DarkmatterIpcBridge,
  DM_IPC_ROLE,
} = require("../patches/antigravity/darkmatterIpcBridge.js");
const { RemoteSyncHubServer } = require("../patches/antigravity/remoteSyncHub.js");

const DAEMON_BIN = "/home/user/src/CantSeeGravity/build/darkmatter-daemon";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(fn, timeoutMs = 4000, stepMs = 40) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await fn()) return true;
    await sleep(stepMs);
  }
  return false;
}

function httpJson(port, method, reqPath, headers = {}, body = null) {
  return new Promise((resolve, reject) => {
    const rawBody = body ? JSON.stringify(body) : "";
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path: reqPath,
        headers: {
          Host: `127.0.0.1:${port}`,
          ...(rawBody ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(rawBody) } : {}),
          ...headers,
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {}
          resolve({ status: res.statusCode, text, json, headers: res.headers });
        });
      }
    );
    req.on("error", reject);
    if (rawBody) req.write(rawBody);
    req.end();
  });
}

test("DarkmatterIpcBridge syncs real Antigravity RemoteSyncHubServer with C11 darkmatter-daemon over hardened Unix IPC", async (t) => {
  if (!fs.existsSync(DAEMON_BIN)) {
    t.skip(`darkmatter-daemon binary missing at ${DAEMON_BIN}`);
    return;
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "dm-ipc-node-"));
  const stateDir = path.join(tmpDir, "daemon-state");
  const agStateDir = path.join(tmpDir, "ag-state");
  const storagePath = path.join(tmpDir, "storage.json");
  fs.mkdirSync(stateDir, { mode: 0o700, recursive: true });
  fs.mkdirSync(agStateDir, { mode: 0o700, recursive: true });
  fs.writeFileSync(storagePath, JSON.stringify({ pinned_conversations_order: ["conv-alpha"] }), { mode: 0o600 });

  const ipcSock = path.join(stateDir, "ipc.sock");
  const ipcKeyPath = path.join(stateDir, "ipc.key");
  const daemonPort = 39000 + Math.floor(Math.random() * 10000);

  const child = spawn(
    DAEMON_BIN,
    [
      "--listen", `127.0.0.1:${daemonPort}`,
      "--ag-hub", "127.0.0.1:29414",
      "--state-dir", stateDir,
      "--ipc-sock", ipcSock,
      "--ipc-key", ipcKeyPath,
      "--name", "node-ipc-test",
    ],
    { stdio: ["ignore", "pipe", "pipe"] }
  );

  let hub = null;
  let rogue = null;
  let sseReq = null;
  try {
    const ready = await waitFor(async () => {
      try {
        const res = await httpJson(daemonPort, "GET", "/v1/sync/health");
        return res.status === 200 && fs.existsSync(ipcSock) && fs.existsSync(ipcKeyPath);
      } catch {
        return false;
      }
    }, 5000);
    assert.equal(ready, true, "darkmatter-daemon did not become ready");

    // 1. Rogue bridge with wrong key must fail closed.
    rogue = new DarkmatterIpcBridge({
      socketPath: ipcSock,
      ipcKey: crypto.randomBytes(32),
      role: DM_IPC_ROLE.AG_BRIDGE,
      reconnectMinMs: 10_000,
    });
    rogue.start();
    await sleep(250);
    assert.equal(rogue.isConnected(), false, "rogue IPC bridge with wrong key must not connect");
    rogue.stop();
    rogue = null;

    // 2. Start real RemoteSyncHubServer wired to darkmatter-daemon over hardened IPC.
    hub = new RemoteSyncHubServer({
      storagePath,
      stateDir: agStateDir,
      darkmatterIpcSocketPath: ipcSock,
      darkmatterIpcKeyPath: ipcKeyPath,
      disableDarkmatterIpc: false,
    });
    await hub.start();

    const ipcUp = await waitFor(() => Boolean(hub.darkmatterIpc && hub.darkmatterIpc.isConnected()), 4000);
    assert.equal(ipcUp, true, "RemoteSyncHubServer IPC bridge must authenticate and connect");

    // 3. Enroll a web/phone bearer token via QR mint/redeem.
    const mint = await httpJson(daemonPort, "POST", "/api/sync/qr-code", { "X-CSG-CSRF": "1" }, {});
    assert.equal(mint.status, 200);
    const redeem = await httpJson(
      daemonPort,
      "POST",
      "/api/sync/qr-redeem",
      {},
      { enroll_code: mint.json.enroll_code, device_id: "phone-test-1" }
    );
    assert.equal(redeem.status, 200);
    const token = redeem.json.token;
    assert.ok(token && token.startsWith("dm1."));

    // 4. Snapshot received over IPC immediately on connect (no token leaked).
    const snapOk = await waitFor(async () => {
      const s = await httpJson(daemonPort, "GET", "/v1/sync/snapshot", { Authorization: `Bearer ${token}` });
      return s.status === 200 && s.json?.agIpcConnected === true && s.json?.snapshot?.storage?.pinned_conversations_order?.[0] === "conv-alpha";
    }, 3000);
    assert.equal(snapOk, true, "GET /v1/sync/snapshot must return live Antigravity snapshot");
    const snapRes = await httpJson(daemonPort, "GET", "/v1/sync/snapshot", { Authorization: `Bearer ${token}` });
    assert.equal(snapRes.text.includes(hub.token), false, "snapshot must never leak hub token");

    // 5. Open SSE stream and verify real-time delta push from RemoteSyncHubServer -> C11 daemon -> SSE.
    const sseChunks = [];
    await new Promise((resolve, reject) => {
      sseReq = http.request(
        {
          host: "127.0.0.1",
          port: daemonPort,
          method: "GET",
          path: "/v1/sync/events",
          headers: {
            Host: `127.0.0.1:${daemonPort}`,
            Authorization: `Bearer ${token}`,
          },
        },
        (res) => {
          assert.equal(res.statusCode, 200);
          res.on("data", (chunk) => sseChunks.push(chunk.toString("utf8")));
          resolve();
        }
      );
      sseReq.on("error", reject);
      sseReq.end();
    });

    await sleep(100);
    hub.publishConversationDelta({
      conversationId: "conv-alpha",
      kind: "turn_append",
      delta: { text: "hello realtime phone" },
    });

    const sawDelta = await waitFor(() => sseChunks.join("").includes("hello realtime phone"), 3000);
    assert.equal(sawDelta, true, "SSE client must receive live Antigravity conversation delta");

    // 6. Bidirectional command: phone/web updates Antigravity draft & storage over /v1/sync/ag/command.
    const cmdDraft = await httpJson(
      daemonPort,
      "POST",
      "/v1/sync/ag/command",
      { Authorization: `Bearer ${token}` },
      { action: "draft", conversationId: "conv-alpha", text: "typed from phone", typing: true, seq: 1 }
    );
    assert.equal(cmdDraft.status, 200);
    assert.equal(cmdDraft.json?.ok, true);
    assert.equal(hub.getActiveDrafts()["conv-alpha"]?.text, "typed from phone");

    const cmdStorage = await httpJson(
      daemonPort,
      "POST",
      "/v1/sync/ag/command",
      { Authorization: `Bearer ${token}` },
      { action: "storage", changes: { pinned_conversations_order: ["conv-alpha", "conv-beta"] } }
    );
    assert.equal(cmdStorage.status, 200);
    assert.deepEqual(hub.lastSyncedSnapshot.pinned_conversations_order, ["conv-alpha", "conv-beta"]);
  } finally {
    try { sseReq?.destroy(); } catch {}
    try { rogue?.stop(); } catch {}
    try { await hub?.stop(); } catch {}
    child.kill("SIGTERM");
    await new Promise((resolve) => child.once("exit", resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
