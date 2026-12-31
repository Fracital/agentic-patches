import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Readable } from "node:stream";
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
  const os = await import("node:os");
  const isolatedStateDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-auth-overlay-state-"));
  const isolatedCfgDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-auth-overlay-cfg-"));
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGY_ACCOUNT_STATE_DIR = isolatedStateDir;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = isolatedCfgDir;
  const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
  const mgr = new AccountProxyManager();

  try {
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
  let bodyBuf = Buffer.alloc(0);
  const fakeRes = {
    writeHead(code) {
      statusCode = code;
    },
    end(chunk) {
      if (chunk) bodyBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
    },
  };
  mgr.respondAccountUnavailable({ url: "/v1internal:fetchAvailableModels" }, fakeRes);
  assert.equal(statusCode, 200);
  assert.deepEqual(JSON.parse(bodyBuf.toString("utf8")), { models: {} });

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
  let resolveServerReq = null;
  let resolveServerClose = null;
  const serverReqPromise = new Promise((resolve) => {
    resolveServerReq = resolve;
  });
  const serverClosePromise = new Promise((resolve) => {
    resolveServerClose = resolve;
  });
  const hangingServer = http.createServer((serverReq, serverRes) => {
    const markClosed = () => {
      if (serverSawClose) return;
      serverSawClose = true;
      resolveServerClose?.(true);
    };
    serverRes.on("close", markClosed);
    serverReq.on("close", markClosed);
    resolveServerReq?.(true);
  });
  await new Promise((resolve) => hangingServer.listen(0, "127.0.0.1", resolve));
  const { port } = hangingServer.address();
  const waitBounded = (promise, ms, label) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out after ${ms}ms waiting for ${label}`)), ms);
      promise.then(
        (val) => {
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          clearTimeout(timer);
          reject(err);
        }
      );
    });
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
    await waitBounded(serverReqPromise, 2500, "upstream server request arrival");
    clientRes.emit("close");
    const result = await fwdPromise;
    assert.equal(result.networkError, "Client disconnected");
    await waitBounded(serverClosePromise, 2500, "upstream server socket close");
    assert.equal(serverSawClose, true);
  } finally {
    hangingServer.closeAllConnections?.();
    await new Promise((resolve) => hangingServer.close(resolve));
  }
  } finally {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(isolatedStateDir, { recursive: true, force: true });
    fs.rmSync(isolatedCfgDir, { recursive: true, force: true });
  }
});

test("accountProxy :countTokens routes locally for persona:* and non-native threadVariants using toolCompat.estimatePayloadTokens", async () => {
  const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
  const { estimatePayloadTokens } = require(path.join(ROOT, "patches", "antigravity", "toolCompat.js"));
  const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });

  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      headers: {},
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead(code, hdrs = {}) {
        this.statusCode = code;
        this.headers = hdrs;
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
        this.writableEnded = true;
      },
      json() {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      },
    };
  };

  const makeMockReq = (url, bodyObj, headers = {}) => {
    const req = Readable.from([Buffer.from(JSON.stringify(bodyObj), "utf8")]);
    req.method = "POST";
    req.url = url;
    req.headers = headers;
    req.socket = { remoteAddress: "127.0.0.1" };
    return req;
  };

  // 1. Explicit persona:* model routes locally via toolCompat.estimatePayloadTokens.
  const personaPayload = {
    model: "persona:raw@minimax:MiniMax-M4",
    request: {
      contents: [{ role: "user", parts: [{ text: "Estimate these tokens accurately." }] }],
    },
    extraIgnoredWrapperPadding: "x".repeat(4000),
  };
  const res1 = makeMockRes();
  await mgr.handleProxyRequest(
    "http://127.0.0.1:1",
    makeMockReq("/v1internal:countTokens", personaPayload),
    res1
  );
  assert.equal(res1.statusCode, 200);
  const expectedEst1 = estimatePayloadTokens(personaPayload);
  assert.equal(res1.json().totalTokens, expectedEst1);
  assert.ok(expectedEst1 < 200, "should use estimatePayloadTokens instead of raw reqBody.length / 4");

  // 2. Non-native active threadVariants entry routes :countTokens locally even when model is standard Gemini.
  const convId = "conv-non-native-count-1";
  mgr.getPersonaSettings = (cid) => ({
    enabled: true,
    conversationId: cid,
    activeVariantId: cid === convId ? "raw@minimax:MiniMax-M4" : "",
    thinkingLevel: "medium",
    threadVariants: {
      [convId]: { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "medium", updatedAtMs: Date.now() },
    },
    pendingNewThreadVariant: null,
  });
  const threadPayload = {
    model: "gemini-4-neon-medium",
    request: {
      sessionId: convId,
      contents: [{ role: "user", parts: [{ text: "Thread routed to MiniMax backend." }] }],
    },
  };
  const res2 = makeMockRes();
  await mgr.handleProxyRequest(
    "http://127.0.0.1:1",
    makeMockReq("/v1internal:countTokens", threadPayload, { "x-conversation-id": convId }),
    res2
  );
  assert.equal(res2.statusCode, 200);
  assert.equal(res2.json().totalTokens, estimatePayloadTokens(threadPayload));
});

test("accountProxy explicit persona:* preserves thinkingLevel, forwards it to AI Studio, and ignores pendingNewThreadVariant", async () => {
  const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
  const personaMod = require(path.join(ROOT, "patches", "antigravity", "personaMod.js"));
  const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });

  const capturedCalls = [];
  const origHandleAiStudio = personaMod.handleAiStudioProxyRequest;
  personaMod.handleAiStudioProxyRequest = async (opts) => {
    capturedCalls.push({ modelId: opts.modelId, thinkingLevel: opts.thinkingLevel });
    opts.res.writeHead(200, { "Content-Type": "application/json" });
    opts.res.end(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }));
    return { statusCode: 200, modelVersion: opts.modelId };
  };

  let savedConfigCalled = false;
  mgr.saveAgenticConfig = () => {
    savedConfigCalled = true;
  };
  mgr.getAiStudioProviderManager = () => ({
    getCandidates: () => [{ id: "ais-1", apiKey: "test-key" }],
    markCooldown() {},
  });
  // Simulate pendingNewThreadVariant set to a different variant with thinkingLevel "off".
  mgr.getPersonaSettings = () => ({
    enabled: true,
    conversationId: "",
    activeVariantId: "raw@claude:claude-sonnet-4-6",
    thinkingLevel: "off",
    threadVariants: {},
    pendingNewThreadVariant: {
      activeVariantId: "raw@claude:claude-sonnet-4-6",
      thinkingLevel: "off",
      updatedAtMs: Date.now(),
    },
    personaDir: "",
  });

  const makeMockRes = () => ({
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code) {
      this.statusCode = code;
      this.headersSent = true;
    },
    end() {
      this.writableEnded = true;
    },
  });

  const makeMockReq = (url, bodyObj) => {
    const req = Readable.from([Buffer.from(JSON.stringify(bodyObj), "utf8")]);
    req.method = "POST";
    req.url = url;
    req.headers = {};
    req.socket = { remoteAddress: "127.0.0.1" };
    return req;
  };

  try {
    // Call 1: explicit :high suffix
    const res1 = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("/v1internal:generateContent", {
        model: "persona:raw@aistudio:gemini-2.5-pro:high",
        request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
      }),
      res1
    );
    assert.equal(res1.statusCode, 200);
    assert.equal(capturedCalls[0].modelId, "gemini-2.5-pro");
    assert.equal(capturedCalls[0].thinkingLevel, "high");

    // Call 2: no suffix -> falls back to per-model default ("medium"), NOT pendingNewThreadVariant ("off")
    const res2 = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("/v1internal:generateContent", {
        model: "persona:raw@aistudio:gemini-2.5-pro",
        request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
      }),
      res2
    );
    assert.equal(res2.statusCode, 200);
    assert.equal(capturedCalls[1].modelId, "gemini-2.5-pro");
    assert.equal(capturedCalls[1].thinkingLevel, "medium");
    assert.equal(savedConfigCalled, false, "pendingNewThreadVariant must not be consumed by explicit persona:* calls");
  } finally {
    personaMod.handleAiStudioProxyRequest = origHandleAiStudio;
  }
});

test("accountProxy exposes Claude quotaSnapshot in /_agy/providers/state and cached error-tolerant /_agy/providers/chatgpt/usage", async () => {
  const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
  const chatgptCos = require(path.join(ROOT, "patches", "antigravity", "chatgptCos.js"));
  const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });

  // 1. /_agy/providers/state includes claude.quotaSnapshot
  const statePayload = mgr.buildProvidersStatePayload();
  assert.ok(statePayload.claude && typeof statePayload.claude === "object");
  assert.ok(statePayload.claude.quotaSnapshot && typeof statePayload.claude.quotaSnapshot === "object");
  assert.equal(typeof statePayload.claude.quotaSnapshot.remainingFraction, "number");
  assert.equal(typeof statePayload.claude.quotaSnapshot.readyCount, "number");
  assert.equal(typeof statePayload.claude.quotaSnapshot.totalCount, "number");

  // 2. /_agy/providers/chatgpt/usage caches live fetch and stays error-tolerant
  let fetchCalls = 0;
  let shouldThrow = false;
  const origFetchUsage = chatgptCos.fetchChatGptWebUsage;
  chatgptCos.fetchChatGptWebUsage = async () => {
    fetchCalls += 1;
    if (shouldThrow) throw new Error("upstream timeout");
    return { planType: "plus", isActive: true, fetchedAt: "2026-12-19T00:00:00.000Z" };
  };
  mgr.getChatGptProviderManager = () => ({
    listAccounts: () => ({
      activeId: "cg-1",
      accounts: [{ id: "cg-1", label: "Work", email: "u@example.com", planType: "plus", inPool: true, usage: { planType: "plus", cachedFallback: true } }],
    }),
    getCandidates: () => [{ id: "cg-1", accessToken: "tok", updatedAtMs: 1234, usage: { planType: "plus", cachedFallback: true } }],
  });

  const callProvidersApi = async (urlPath, method = "GET", bodyObj = null) => {
    const chunks = [];
    const res = {
      statusCode: 0,
      writeHead(code) { this.statusCode = code; },
      end(chunk) { if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8")); },
    };
    const reqBody = bodyObj ? Buffer.from(JSON.stringify(bodyObj), "utf8") : Buffer.alloc(0);
    await mgr.handleProvidersApiRequest(urlPath.split("?")[0], { method, url: urlPath }, res, reqBody);
    return { statusCode: res.statusCode, json: JSON.parse(Buffer.concat(chunks).toString("utf8")) };
  };

  try {
    const r1 = await callProvidersApi("/_agy/providers/chatgpt/usage", "GET");
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.json.ok, true);
    assert.equal(r1.json.connected, true);
    assert.equal(r1.json.planType, "plus");
    assert.equal(r1.json.cached, false);
    assert.equal(fetchCalls, 1);

    const r2 = await callProvidersApi("/_agy/providers/chatgpt/usage", "GET");
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.json.cached, true);
    assert.equal(fetchCalls, 1, "second call within TTL should hit cache");

    // Force refresh when upstream throws: still returns 200 with fallback usage.
    shouldThrow = true;
    const r3 = await callProvidersApi("/_agy/providers/chatgpt/usage?force=1", "GET");
    assert.equal(r3.statusCode, 200);
    assert.equal(r3.json.ok, true);
    assert.equal(r3.json.usage?.cachedFallback, true);
    assert.match(String(r3.json.error || ""), /upstream timeout/);
    assert.equal(fetchCalls, 2);
  } finally {
    chatgptCos.fetchChatGptWebUsage = origFetchUsage;
  }
});

test("accountProxy handleTabComplete falls back to connected fast provider when no Google account is available", async () => {
  const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
  const personaMod = require(path.join(ROOT, "patches", "antigravity", "personaMod.js"));
  const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });

  mgr.chooseCandidateOrder = () => [];
  mgr.getPersonaSettings = () => ({ region: "en", apiKey: "", apiBaseUrl: "" });
  mgr.getMinimaxLoginManager = () => ({
    getCandidateAccounts: async () => [{ id: "mm-1", authMode: "oauth", accessToken: "tok", region: "en" }],
  });

  const origHandleMinimax = personaMod.handleMinimaxProxyRequest;
  let calledModel = "";
  personaMod.handleMinimaxProxyRequest = async (opts) => {
    calledModel = opts.modelId;
    opts.res.writeHead(200, { "Content-Type": "application/json" });
    opts.res.end(
      JSON.stringify({
        response: {
          candidates: [{ content: { parts: [{ text: "return a + b;" }] } }],
        },
      })
    );
    return { statusCode: 200, modelVersion: opts.modelId };
  };

  try {
    const chunks = [];
    const res = {
      statusCode: 0,
      headersSent: false,
      writeHead(code) { this.statusCode = code; this.headersSent = true; },
      end(chunk) { if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8")); },
    };
    await mgr.handleTabComplete(
      "http://127.0.0.1:1",
      { socket: { remoteAddress: "127.0.0.1" } },
      res,
      Buffer.from(JSON.stringify({ prefix: "function add(a, b) { ", suffix: " }" }), "utf8")
    );
    assert.equal(res.statusCode, 200);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    assert.equal(calledModel, "MiniMax-M3.1-Flash");
    assert.equal(body.model, "MiniMax-M3.1-Flash");
    assert.equal(body.suggestion, "return a + b;");
  } finally {
    personaMod.handleMinimaxProxyRequest = origHandleMinimax;
  }
});

test("live.css and live.js hide and unblur modal-backdrop when suppressing auth overlays", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");

  assert.match(
    css,
    /\[data-agy-nonblocking-auth="1"\]\s*\{[^}]*backdrop-filter:\s*none\s*!important/s
  );
  assert.match(
    css,
    /\[data-agy-nonblocking-auth="1"\]\s*\{[^}]*-webkit-backdrop-filter:\s*none\s*!important/s
  );
  assert.match(css, /\[data-testid="modal-backdrop"\]:has\(~\s*\[data-agy-hidden-auth-overlay="1"\]\)/);
  assert.match(css, /\[data-agy-hidden-auth-backdrop="1"\]/);

  assert.match(js, /data-agy-hidden-auth-backdrop/);
  assert.match(js, /hasVisibleModalDialog/);
  assert.match(js, /isBlurModalBackdrop/);
});

test("live.js prevents duplicate Darcy Reed rows on Settings search and exposes Account Sync Server without cross-server push", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const cpSrc = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "customPatches.js"), "utf8");

  assert.match(js, /btn\.dataset\?\.agyDecoupledCornerAccount === "1"/);
  assert.match(js, /btn\.querySelector\?\.\("\.agy-darcy-inline-avatar"\)/);
  assert.match(js, /function applyClonedNavLabelAndIcon\([\s\S]*?\.agy-darcy-inline-avatar/);
  assert.match(js, /function syncInjectedSettingsTabsSearchFilter\(/);
  assert.match(js, /Account Sync Server/);
  assert.match(js, /Switch server \(save only\)/);
  assert.match(js, /Switch to local only/);
  assert.doesNotMatch(js, /if\s*\(isSetupModal\)\s*\{\s*container\.appendChild\(srcCard\);/);
  assert.match(cpSrc, /localMgr\.getAgenticConfig\?\.\(\)\?\.remoteSync\?\.pushLocal === true/);
});

test("getLsBinaryPath discovers ~/.antigravity-hub-server/bin/<version>/language_server", async () => {
  const os = await import("node:os");
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ls-home-"));
  const prevHome = process.env.HOME;
  const prevLsBin = process.env.AGY_LS_BINARY;
  delete process.env.AGY_LS_BINARY;
  process.env.HOME = tmpHome;
  try {
    const oldDir = path.join(tmpHome, ".antigravity-hub-server", "bin", "2.40.0-x64");
    const newDir = path.join(tmpHome, ".antigravity-hub-server", "bin", "2.43.1-x64");
    fs.mkdirSync(oldDir, { recursive: true });
    fs.mkdirSync(newDir, { recursive: true });
    const binName = process.platform === "win32" ? "language_server.exe" : "language_server";
    fs.writeFileSync(path.join(oldDir, binName), "old");
    const expected = path.join(newDir, binName);
    fs.writeFileSync(expected, "new");
    const { getLsBinaryPath } = require(ACCOUNT_PROXY_PATH);
    assert.equal(getLsBinaryPath(), expected);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevLsBin === undefined) delete process.env.AGY_LS_BINARY;
    else process.env.AGY_LS_BINARY = prevLsBin;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("respondAccountUnavailable returns Orchestrator fallback models when MiniMax is configured", async () => {
  const os = await import("node:os");
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ext-fallback-cfg-"));
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpCfg;
  try {
    fs.writeFileSync(
      path.join(tmpCfg, "minimax-auth.json"),
      JSON.stringify({ accessToken: "mm-test-token" })
    );
    const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
    const mgr = new AccountProxyManager();
    mgr.getAgenticConfig = () => ({ mods: { neonModelLock: true } });
    mgr.lastGoodAvailableModels = null;
    let statusCode = 0;
    let headers = {};
    let bodyBuf = Buffer.alloc(0);
    mgr.respondAccountUnavailable(
      { url: "/v1internal:fetchAvailableModels" },
      {
        writeHead(code, hdrs = {}) {
          statusCode = code;
          headers = hdrs;
        },
        end(chunk) {
          if (chunk) bodyBuf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8");
        },
      }
    );
    assert.equal(statusCode, 200);
    assert.equal(headers["X-Agy-Models-Cache"], "external-fallback");
    const parsed = JSON.parse(bodyBuf.toString("utf8"));
    assert.ok(parsed.models?.["gemini-pro-orchestrator-neon"], "Orchestrator (Neon) should be present");
    assert.ok(parsed.models?.["gemini-4-neon-medium"], "Gemini Neon (Medium) should be present");
    assert.equal(parsed.defaultAgentModelId, "gemini-4-neon-medium");
  } finally {
    if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    fs.rmSync(tmpCfg, { recursive: true, force: true });
  }
});

test("live.js clears body/documentElement pointer-events locks, #root inert, empty overlays, and runs startup sweep", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(js, /document\.body\?\.style\?\.pointerEvents === "none"/);
  assert.match(js, /document\.documentElement\?\.style\?\.pointerEvents === "none"/);
  assert.match(js, /for \(const rootId of \["root", "app"\]\)/);
  assert.match(js, /\[data-radix-dialog-overlay\], \[data-state="open"\]\[aria-hidden="true"\]/);
  assert.match(js, /setTimeout\(\(\) => runDomPass\(true\), 200\)/);
  assert.match(js, /setTimeout\(\(\) => runDomPass\(true\), 1000\)/);
});
