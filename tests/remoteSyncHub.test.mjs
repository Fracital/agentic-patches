import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  buildSshDiscoveryArgs,
  resolveSshControlPath,
  RemoteSyncClient,
  RemoteSyncHubServer,
  PENDING_VARIANT_MAX_AGE_MS,
  mergeThreadVariantMaps,
  filterIncomingPendingVariant,
  sanitizeIncomingPersonaMod,
} = require("../patches/antigravity/remoteSyncHub.js");

function makeTmpDir(prefix = "rsh-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startJsonServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        close: () => new Promise((res) => server.close(() => res())),
      });
    });
  });
}

test("buildSshDiscoveryArgs enables ControlMaster reuse with per-target ControlPath on POSIX", () => {
  const cp1 = resolveSshControlPath("alice@host-a.example", "/tmp");
  const cp2 = resolveSshControlPath("bob@host-b.example", "/tmp");
  assert.notEqual(cp1, cp2);
  assert.equal(cp1.length < 100, true, "ControlPath must stay short for Unix sockets");

  const args = buildSshDiscoveryArgs({
    destination: "alice@host-a.example",
    controlPath: cp1,
    platform: "linux",
  });
  assert.deepEqual(args.slice(0, 14), [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=6",
    "-o", "ControlMaster=auto",
    "-o", "ControlPersist=120",
    "-o", `ControlPath=${cp1}`,
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=4",
  ]);
  assert.equal(args[14], "--");
  assert.equal(args[15], "alice@host-a.example");
  assert.match(args[16], /sync-hub\.json/);
});

test("buildSshDiscoveryArgs omits ControlMaster on win32 and rejects unsafe destinations", () => {
  const winArgs = buildSshDiscoveryArgs({
    destination: "alice@winbox",
    platform: "win32",
  });
  assert.equal(winArgs.some((a) => a.startsWith("ControlMaster=")), false);
  assert.equal(winArgs.includes("BatchMode=yes"), true);
  assert.equal(winArgs.includes("ConnectTimeout=6"), true);

  assert.throws(() => buildSshDiscoveryArgs({ destination: "-oProxyCommand=evil" }));
});

test("ensureHubInfo persists cache and probes it before falling back to SSH discovery", async (t) => {
  const tmpDir = makeTmpDir();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const cachePath = path.join(tmpDir, "hub-cache.json");

  let sshCalls = 0;
  let validToken = "tok-initial";
  let serverStatus = 200;

  const { port, close } = await startJsonServer((req, res) => {
    if (req.url === "/sync/state") {
      if (req.headers.authorization !== `Bearer ${validToken}`) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Unauthorized" }));
        return;
      }
      res.writeHead(serverStatus, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, rev: 1 }));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  t.after(close);

  const client1 = new RemoteSyncClient({
    destination: "alice@host-a.example",
    cachePath,
    discoverFn: async () => {
      sshCalls += 1;
      return { port, token: validToken, hostName: "host-a" };
    },
    probeFn: async (candidate, timeoutMs) => {
      await client1.performHttpJson(candidate, "GET", "/sync/state", null, timeoutMs);
      return true;
    },
  });
  client1.buildConnectionOption = () => ({ agent: false });
  t.after(() => client1.stop());

  const first = await client1.ensureHubInfo(false);
  assert.equal(first.port, port);
  assert.equal(first.token, "tok-initial");
  assert.equal(sshCalls, 1);
  assert.equal(fs.existsSync(cachePath), true);

  // Simulate restart: new client with empty in-memory hubInfo loads cache and probes over HTTP.
  const client2 = new RemoteSyncClient({
    destination: "alice@host-a.example",
    cachePath,
    discoverFn: async () => {
      sshCalls += 1;
      return { port, token: validToken, hostName: "host-a" };
    },
    probeFn: async (candidate, timeoutMs) => {
      await client2.performHttpJson(candidate, "GET", "/sync/state", null, timeoutMs);
      return true;
    },
  });
  client2.buildConnectionOption = () => ({ agent: false });
  t.after(() => client2.stop());

  const restarted = await client2.ensureHubInfo(false);
  assert.equal(restarted.port, port);
  assert.equal(restarted.token, "tok-initial");
  assert.equal(sshCalls, 1, "HTTP probe hit should skip SSH discovery on restart");

  // forceRediscover with valid cached token still probes HTTP first and skips SSH.
  const forcedOk = await client2.ensureHubInfo(true);
  assert.equal(forcedOk.token, "tok-initial");
  assert.equal(sshCalls, 1, "HTTP probe hit should skip SSH discovery on forceRediscover");

  // Rotating token causes HTTP 401 probe failure and falls back to SSH discovery.
  validToken = "tok-rotated";
  const after401 = await client2.ensureHubInfo(true);
  assert.equal(after401.token, "tok-rotated");
  assert.equal(sshCalls, 2, "401 probe failure must fall back to SSH discovery");
});

test("ensureHubInfo falls back to SSH when cached hub probe fails with connection error", async (t) => {
  const tmpDir = makeTmpDir();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const cachePath = path.join(tmpDir, "hub-cache.json");
  fs.writeFileSync(
    cachePath,
    JSON.stringify({ port: 19999, token: "stale-tok", hostName: "host-b" })
  );

  let sshCalls = 0;
  let probeCalls = 0;
  const client = new RemoteSyncClient({
    destination: "bob@host-b.example",
    cachePath,
    discoverFn: async () => {
      sshCalls += 1;
      return { port: 29414, token: "fresh-tok", hostName: "host-b" };
    },
    probeFn: async () => {
      probeCalls += 1;
      const err = new Error("connect ECONNREFUSED 127.0.0.1:19999");
      err.code = "ECONNREFUSED";
      throw err;
    },
  });
  t.after(() => client.stop());

  const info = await client.ensureHubInfo(false);
  assert.equal(probeCalls, 1);
  assert.equal(sshCalls, 1);
  assert.equal(info.port, 29414);
  assert.equal(info.token, "fresh-tok");
});

test("POST /sync/conversation-delta bumps rev and broadcasts conversation-delta over /sync/events", async (t) => {
  const tmpDir = makeTmpDir();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const hub = new RemoteSyncHubServer({
    stateDir: tmpDir,
    storagePath: path.join(tmpDir, "app_storage.json"),
    hostName: "test-host",
  });
  hub.token = "secret-delta-tok";
  const startRev = hub.rev;

  const { port, close } = await startJsonServer((req, res) => {
    void hub.handleRequest(req, res);
  });
  t.after(close);

  // Connect an SSE subscriber to /sync/events.
  const sseChunks = [];
  const sseDone = new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/sync/events",
        method: "GET",
        headers: {
          Authorization: "Bearer secret-delta-tok",
          Accept: "text/event-stream",
        },
      },
      (res) => {
        assert.equal(res.statusCode, 200);
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          sseChunks.push(chunk);
          const joined = sseChunks.join("");
          if (joined.includes("event: conversation-delta")) {
            req.destroy();
            resolve(joined);
          }
        });
        res.on("error", () => {});
      }
    );
    req.on("error", (err) => {
      if (!sseChunks.join("").includes("event: conversation-delta")) {
        reject(err);
      }
    });
    req.end();
  });

  // Wait briefly for SSE hello frame so the client is registered.
  await new Promise((r) => setTimeout(r, 40));

  const client = new RemoteSyncClient({
    hubInfo: { port, token: "secret-delta-tok" },
    cachePath: null,
  });
  t.after(() => client.stop());

  const resp = await client.publishConversationDelta({
    conversationId: "conv-123",
    clientId: "win-1",
    kind: "append",
    delta: { text: "hello" },
  });
  assert.equal(resp.ok, true);
  assert.equal(resp.rev, startRev + 1);
  assert.equal(hub.rev, startRev + 1);
  assert.equal(resp.event.conversationId, "conv-123");
  assert.equal(resp.event.kind, "append");

  const sseBody = await sseDone;
  assert.match(sseBody, /event: conversation-delta/);
  assert.match(sseBody, /"conversationId":"conv-123"/);
  assert.match(sseBody, new RegExp(`"rev":${startRev + 1}`));

  // Missing conversationId returns 400.
  await assert.rejects(
    () => client.publishConversationDelta({ delta: { text: "bad" } }),
    (err) => err && err.statusCode === 400
  );
});

function parseSseFrames(raw) {
  const frames = [];
  const blocks = raw.split("\n\n");
  for (const block of blocks) {
    if (!block.trim()) continue;
    let id = null;
    let event = "message";
    const dataLines = [];
    for (const line of block.split("\n")) {
      if (line.startsWith(":")) continue;
      const idx = line.indexOf(":");
      const field = idx === -1 ? line : line.slice(0, idx);
      let val = idx === -1 ? "" : line.slice(idx + 1);
      if (val.startsWith(" ")) val = val.slice(1);
      if (field === "id") id = val;
      else if (field === "event") event = val;
      else if (field === "data") dataLines.push(val);
    }
    if (dataLines.length > 0) {
      frames.push({ id, event, data: JSON.parse(dataLines.join("\n")) });
    }
  }
  return frames;
}

function readSseUntil(port, token, reqPath, extraHeaders, predicate, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    let raw = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      req.destroy();
      reject(new Error(`Timed out waiting for SSE frames on ${reqPath}; got: ${raw}`));
    }, timeoutMs);
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method: "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "text/event-stream",
          ...extraHeaders,
        },
      },
      (res) => {
        if (res.statusCode !== 200) {
          clearTimeout(timer);
          settled = true;
          reject(new Error(`Unexpected SSE status ${res.statusCode}`));
          return;
        }
        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          raw += chunk;
          const frames = parseSseFrames(raw);
          if (!settled && predicate(frames, raw)) {
            settled = true;
            clearTimeout(timer);
            req.destroy();
            resolve({ frames, raw });
          }
        });
        res.on("error", () => {});
      }
    );
    req.on("error", (err) => {
      if (!settled) {
        settled = true;
        clearTimeout(timer);
        reject(err);
      }
    });
    req.end();
  });
}

test("SSE frames include id: <rev> and replay missed deltas in order for ?sinceRev= and Last-Event-ID", async (t) => {
  const tmpDir = makeTmpDir();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const hub = new RemoteSyncHubServer({
    stateDir: tmpDir,
    storagePath: path.join(tmpDir, "app_storage.json"),
    hostName: "replay-host",
  });
  hub.token = "replay-tok";

  const { port, close } = await startJsonServer((req, res) => {
    void hub.handleRequest(req, res);
  });
  t.after(close);

  // Publish 5 deltas with no connected SSE clients; ring buffer must still record them.
  for (let i = 1; i <= 5; i += 1) {
    hub.publishConversationDelta({
      conversationId: "conv-replay",
      kind: "append",
      delta: { seq: i },
    });
  }
  assert.equal(hub.rev, 5);

  // ?sinceRev=2 replays revs 3, 4, 5 in exact order with id: <rev>.
  const byQuery = await readSseUntil(
    port,
    "replay-tok",
    "/sync/events?sinceRev=2",
    {},
    (frames) => frames.length >= 4
  );
  assert.match(byQuery.raw, /^id: 5\nevent: hello\n/);
  assert.equal(byQuery.frames[0].event, "hello");
  assert.equal(byQuery.frames[0].id, "5");
  assert.deepEqual(
    byQuery.frames.slice(1).map((f) => [f.event, f.id, f.data.rev, f.data.delta.seq]),
    [
      ["conversation-delta", "3", 3, 3],
      ["conversation-delta", "4", 4, 4],
      ["conversation-delta", "5", 5, 5],
    ]
  );

  // Last-Event-ID: 0 replays all 5 frames (sinceRev + 1 === oldestRev === 1).
  const byHeader = await readSseUntil(
    port,
    "replay-tok",
    "/sync/events",
    { "Last-Event-ID": "0" },
    (frames) => frames.length >= 6
  );
  assert.deepEqual(
    byHeader.frames.slice(1).map((f) => f.data.rev),
    [1, 2, 3, 4, 5]
  );
});

test("out-of-window sinceRev emits event: resync with rev and oldestRev", async (t) => {
  const tmpDir = makeTmpDir();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const hub = new RemoteSyncHubServer({
    stateDir: tmpDir,
    storagePath: path.join(tmpDir, "app_storage.json"),
    hostName: "resync-host",
  });
  hub.token = "resync-tok";

  const { port, close } = await startJsonServer((req, res) => {
    void hub.handleRequest(req, res);
  });
  t.after(close);

  // Push 70 deltas into the 64-entry ring buffer -> holds revs 7..70.
  for (let i = 1; i <= 70; i += 1) {
    hub.publishConversationDelta({
      conversationId: "conv-overflow",
      kind: "append",
      delta: { seq: i },
    });
  }
  assert.equal(hub.rev, 70);
  assert.equal(hub.deltaRing.length, 64);

  // sinceRev=5 fell behind oldestRev=7 -> must emit event: resync.
  const resyncRes = await readSseUntil(
    port,
    "resync-tok",
    "/sync/events?sinceRev=5",
    {},
    (frames) => frames.some((f) => f.event === "resync")
  );
  const resyncFrame = resyncRes.frames.find((f) => f.event === "resync");
  assert.equal(resyncFrame.id, "70");
  assert.deepEqual(resyncFrame.data, { rev: 70, oldestRev: 7 });

  // Boundary: sinceRev=6 means first missed rev is 7 === oldestRev -> replays 7..70 without resync.
  const boundaryRes = await readSseUntil(
    port,
    "resync-tok",
    "/sync/events",
    { "Last-Event-ID": "6" },
    (frames) => frames.length >= 65
  );
  assert.equal(boundaryRes.frames.some((f) => f.event === "resync"), false);
  assert.equal(boundaryRes.frames[1].data.rev, 7);
  assert.equal(boundaryRes.frames[64].data.rev, 70);
});

test("RemoteSyncClient tracks lastRev and sends Last-Event-ID and ?sinceRev= on reconnect", async (t) => {
  const receivedRequests = [];
  const server = http.createServer((req, res) => {
    receivedRequests.push({
      url: req.url,
      lastEventId: req.headers["last-event-id"] || null,
    });
    res.writeHead(200, {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache",
    });
    if (receivedRequests.length === 1) {
      res.write('id: 4\nevent: conversation-delta\ndata: {"rev":4,"conversationId":"c1"}\n\n');
    } else {
      res.write('id: 5\nevent: conversation-delta\ndata: {"rev":5,"conversationId":"c1"}\n\n');
    }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  t.after(
    () =>
      new Promise((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      })
  );

  const client = new RemoteSyncClient({
    hubInfo: { port, token: "client-tok" },
    cachePath: null,
  });
  t.after(() => client.stop());

  const events = [];
  client.onEvent((evt) => events.push(evt));

  const waitForEvent = (count) =>
    new Promise((resolve) => {
      const check = () => {
        if (events.length >= count) resolve();
        else setTimeout(check, 10);
      };
      check();
    });

  await client.connectSse(false);
  await waitForEvent(1);
  assert.equal(client.lastRev, 4);
  assert.equal(receivedRequests[0].url, "/sync/events");
  assert.equal(receivedRequests[0].lastEventId, null);

  await client.connectSse(false);
  await waitForEvent(2);
  assert.equal(client.lastRev, 5);
  assert.equal(receivedRequests[1].url, "/sync/events?sinceRev=4");
  assert.equal(receivedRequests[1].lastEventId, "4");
});

test("mergeThreadVariantMaps preserves empty tombstone with newer or equal updatedAtMs against older peer pin", () => {
  const local = {
    "conv-cleared": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2000 },
    "conv-tie": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 3000 },
    "conv-old": { activeVariantId: "minimax:m1", thinkingLevel: "high", updatedAtMs: 1000 },
  };
  const incoming = {
    "CONV-CLEARED": { activeVariantId: "minimax:m1", thinkingLevel: "high", updatedAtMs: 1500 },
    "conv-tie": { activeVariantId: "claude:sonnet", thinkingLevel: "medium", updatedAtMs: 3000 },
    "conv-old": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2500 },
  };

  const merged = mergeThreadVariantMaps(local, incoming);
  assert.deepEqual(merged["conv-cleared"], { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2000 });
  assert.deepEqual(merged["conv-tie"], { activeVariantId: "", thinkingLevel: "", updatedAtMs: 3000 });
  assert.deepEqual(merged["conv-old"], { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2500 });
});

test("filterIncomingPendingVariant and sanitizeIncomingPersonaMod drop stale or invalid pending variants", () => {
  const nowMs = 1_700_000_000_000;
  const stale = {
    activeVariantId: "minimax:m1",
    thinkingLevel: "high",
    updatedAtMs: nowMs - PENDING_VARIANT_MAX_AGE_MS - 1,
  };
  const fresh = {
    activeVariantId: "minimax:m2",
    thinkingLevel: "low",
    updatedAtMs: nowMs - 5_000,
  };

  assert.equal(filterIncomingPendingVariant(stale, null, { nowMs }), null);
  assert.equal(filterIncomingPendingVariant({ activeVariantId: "minimax:m1" }, null, { nowMs }), null);
  assert.equal(
    filterIncomingPendingVariant({ activeVariantId: "minimax:m1", updatedAtMs: "bad" }, null, { nowMs }),
    null
  );
  assert.deepEqual(filterIncomingPendingVariant(fresh, null, { nowMs }), fresh);

  const sanitized = sanitizeIncomingPersonaMod(
    {
      threadVariants: {
        "conv-1": { activeVariantId: "minimax:m1", thinkingLevel: "high", updatedAtMs: 1000 },
      },
      orchestratorThreadVariants: {
        "conv-2": { activeVariantId: "claude:opus", thinkingLevel: "high", updatedAtMs: 1000 },
      },
      pendingNewThreadVariant: stale,
      pendingNewThreadOrchestratorVariant: stale,
    },
    {
      threadVariants: {
        "conv-1": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2000 },
      },
      orchestratorThreadVariants: {
        "conv-2": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2000 },
      },
    },
    { nowMs }
  );

  assert.deepEqual(sanitized.threadVariants["conv-1"], { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2000 });
  assert.deepEqual(sanitized.orchestratorThreadVariants["conv-2"], {
    activeVariantId: "",
    thinkingLevel: "",
    updatedAtMs: 2000,
  });
  assert.equal(sanitized.pendingNewThreadVariant, null);
  assert.equal(sanitized.pendingNewThreadOrchestratorVariant, null);
});
