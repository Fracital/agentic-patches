import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(ROOT, "patches", "antigravity", "live.js");
const LIVE_CSS_PATH = path.join(ROOT, "patches", "antigravity", "live.css");
const ACCOUNT_PROXY_PATH = path.join(ROOT, "patches", "antigravity", "accountProxy.js");

const require = createRequire(import.meta.url);

test("live.css makes #agy-setup-backdrop and native auth backdrops non-blocking", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.match(css, /#agy-setup-backdrop\s*\{[^}]*pointer-events:\s*none\s*!important/s);
  assert.match(css, /#agy-setup-modal\s*\{[^}]*pointer-events:\s*auto\s*!important/s);
  assert.match(css, /\[data-agy-nonblocking-auth="1"\]\s*\{[^}]*pointer-events:\s*none\s*!important/s);
});

test("live.js guards auth status snapshots, suppresses Signing in on devbox overlays, and caches GetUserStatus models", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /function applyStatusSnapshot\(/);
  assert.match(src, /AUTH_STATE_GRACE_MS/);
  assert.match(src, /data-agy-hidden-auth-overlay/);
  assert.match(src, /data-agy-nonblocking-auth/);
  assert.match(src, /USER_STATUS_CACHE_TTL_MS/);
  assert.match(src, /hasPopulatedUserStatusModels/);
  assert.match(src, /if \(!latestConfig \|\| !latestStatus\) return;/);

  // Verify the auth overlay regex matches "Signing in on devbox" and does not match normal text.
  const reMatch = src.match(/const AUTH_OVERLAY_RE =\s*\n\s*(\/[^;]+\/i);/);
  assert.ok(reMatch, "AUTH_OVERLAY_RE should be defined in live.js");
  const authRe = vm.runInNewContext(reMatch[1]);
  assert.equal(authRe.test("Signing in on devbox"), true);
  assert.equal(authRe.test("Signing in on devbox..."), true);
  assert.equal(authRe.test("Finish this sign-in on devbox?"), true);
  assert.equal(authRe.test("Continue with Google"), true);
  assert.equal(authRe.test("Normal workspace editor content"), false);
});

test("accountProxy.js stamps statusSeq/statusAt, intercepts passthrough 401/403, and falls back to lastGoodAvailableModels", () => {
  const src = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
  assert.match(src, /this\.lastGoodAvailableModels\s*=\s*null/);
  assert.match(src, /statusSeq:\s*this\.statusSeq \|\| 0/);
  assert.match(src, /X-Agy-Models-Cache":\s*"fallback"/);
  assert.match(src, /Never relay 401\/403 to language_server/);

  const mod = require(ACCOUNT_PROXY_PATH);
  const { AccountProxyManager } = mod;
  assert.equal(typeof AccountProxyManager, "function");

  const mgr = new AccountProxyManager();
  const s0 = mgr.getStatus();
  assert.equal(typeof s0.statusSeq, "number");
  assert.equal(typeof s0.statusAt, "number");

  let emitted = null;
  const unsub = mgr.onStateChange((st) => {
    emitted = st;
  });
  mgr.emitStateChange();
  unsub();
  assert.ok(emitted, "emitStateChange should notify listeners");
  assert.equal(emitted.statusSeq, s0.statusSeq + 1);

  // Verify respondAccountUnavailable serves cached models on :fetchAvailableModels instead of 429.
  const sampleBuf = Buffer.from(JSON.stringify({ models: { "gemini-4-neon": { displayName: "Neon" } } }), "utf8");
  mgr.lastGoodAvailableModels = {
    fetchedAt: Date.now(),
    payloadBuf: sampleBuf,
    lockEnabled: true,
  };
  let statusCode = 0;
  let headers = {};
  let body = null;
  const fakeRes = {
    writeHead(code, hdrs) {
      statusCode = code;
      headers = hdrs;
    },
    end(buf) {
      body = buf;
    },
  };
  mgr.respondAccountUnavailable({ url: "/v1internal:fetchAvailableModels" }, fakeRes);
  assert.equal(statusCode, 200);
  assert.equal(headers["X-Agy-Models-Cache"], "fallback");
  assert.deepEqual(body, sampleBuf);
});

test("accountProxy.js guards statusSeq, unlocked fallback, cache invalidation gen, and disconnect cleanup", async () => {
  const { EventEmitter } = await import("node:events");
  const http = await import("node:http");
  const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
  const mgr = new AccountProxyManager();

  // 1. statusSeq increments on markSuspended, setCooldown, and emitStateChange without listeners.
  const seq0 = mgr.statusSeq;
  mgr.markSuspended("test-acct-1", 60_000);
  assert.equal(mgr.statusSeq, seq0 + 1);
  mgr.setCooldown("test-acct-2", Date.now() + 30_000);
  assert.equal(mgr.statusSeq, seq0 + 2);
  let getStatusCalls = 0;
  const origGetStatus = mgr.getStatus.bind(mgr);
  mgr.getStatus = () => {
    getStatusCalls += 1;
    return origGetStatus();
  };
  assert.equal(mgr.emitStateChange(), null);
  assert.equal(mgr.statusSeq, seq0 + 3);
  assert.equal(getStatusCalls, 0, "emitStateChange with no listeners should not run getStatus");
  const snap = mgr.emitStateChange(true);
  assert.equal(getStatusCalls, 1);
  assert.equal(snap.statusSeq, seq0 + 4);
  mgr.getStatus = origGetStatus;

  // 2. respondAccountUnavailable must not leak unlocked cached models when neonModelLock is enabled.
  mgr.getAgenticConfig = () => ({ mods: { neonModelLock: true } });
  mgr.lastGoodAvailableModels = {
    fetchedAt: Date.now(),
    payloadBuf: Buffer.from(JSON.stringify({ models: { "gemini-4-carbon": {} } }), "utf8"),
    lockEnabled: false,
  };
  let statusCode = 0;
  const fakeRes = {
    writeHead(code) {
      statusCode = code;
    },
    end() {},
  };
  mgr.respondAccountUnavailable({ url: "/v1internal:fetchAvailableModels" }, fakeRes);
  assert.equal(statusCode, 429);

  // 3. invalidateAvailableModelsCache bumps generation and clears in-flight pointers.
  const gen0 = mgr.availableModelsGen;
  mgr.availableModelsCache = { fetchedAt: Date.now(), payloadBuf: Buffer.from("{}") };
  mgr.availableModelsInFlight = Promise.resolve(null);
  mgr.availableModelsInFlightMeta = { lockEnabled: true, configMtimeMs: 0, gen: gen0 };
  mgr.invalidateAvailableModelsCache();
  assert.equal(mgr.availableModelsGen, gen0 + 1);
  assert.equal(mgr.availableModelsCache, null);
  assert.equal(mgr.availableModelsInFlight, null);
  assert.equal(mgr.availableModelsInFlightMeta, null);

  // 4. waitWithDisconnectAbort cancels immediately on res close; commitUpstreamResponse aborts on destroyed res.
  const resEmitter = new EventEmitter();
  resEmitter.destroyed = false;
  resEmitter.writableEnded = false;
  const waitPromise = mgr.waitWithDisconnectAbort(resEmitter, 10_000);
  resEmitter.emit("close");
  assert.equal(await waitPromise, false);

  let aborted = false;
  mgr.commitUpstreamResponse(
    { destroyed: true, writableEnded: false },
    {
      statusCode: 200,
      headers: {},
      abort() {
        aborted = true;
      },
    }
  );
  assert.equal(aborted, true);

  // 5. forwardOnce aborts upstream immediately when clientRes closes before response arrives.
  let serverSawClose = false;
  const hangingServer = http.createServer((_req, serverRes) => {
    serverRes.on("close", () => {
      serverSawClose = true;
    });
  });
  await new Promise((resolve) => hangingServer.listen(0, "127.0.0.1", resolve));
  const { port } = hangingServer.address();
  try {
    const clientRes = new EventEmitter();
    clientRes.destroyed = false;
    clientRes.writableEnded = false;
    const fwdPromise = mgr.forwardOnce(
      `http://127.0.0.1:${port}`,
      { url: "/v1internal:streamGenerateContent", method: "POST", headers: {} },
      Buffer.from("{}", "utf8"),
      null,
      { clientRes }
    );
    setTimeout(() => clientRes.emit("close"), 20);
    const result = await fwdPromise;
    assert.equal(result.networkError, "Client disconnected");
    await new Promise((r) => setTimeout(r, 30));
    assert.equal(serverSawClose, true);
  } finally {
    hangingServer.closeAllConnections?.();
    await new Promise((resolve) => hangingServer.close(resolve));
  }
});
