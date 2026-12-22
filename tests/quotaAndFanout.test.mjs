import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const accountProxy = require("../patches/antigravity/accountProxy.js");
const modelFallback = require("../patches/antigravity/modelFallback.js");
const personaMod = require("../patches/antigravity/personaMod.js");

const {
  AccountProxyManager,
  isModelUnavailableResponse,
  parseCooldownMs,
  parseGoDurationMs,
  formatQuotaDuration,
  parseQuotaResetInfo,
  resolveNativeRequestModel,
  extractRequestModelFamily,
  DEFAULT_SWARM_MAX_FANOUT,
  MAX_SWARM_MAX_FANOUT,
  resolveSwarmMaxFanout,
  clampSwarmFanoutParts,
  clampSwarmFanoutInGeminiText,
  createSseSwarmClampProcessor,
  wrapResWithSwarmFanoutClamp,
} = accountProxy;

function makeTempDir(prefix = "agy-quota-fanout-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeMockRes() {
  const chunks = [];
  const listeners = new Map();
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return this;
    },
    off(ev, fn) {
      listeners.get(ev)?.delete(fn);
      return this;
    },
    once(ev, fn) {
      const wrap = (...args) => {
        this.off(ev, wrap);
        fn(...args);
      };
      return this.on(ev, wrap);
    },
    emit(ev, ...args) {
      for (const fn of [...(listeners.get(ev) || [])]) fn(...args);
    },
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    write(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      return true;
    },
    end(chunk) {
      if (chunk != null && typeof chunk !== "function") {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
      if (typeof chunk === "function") chunk();
    },
    text() {
      return Buffer.concat(chunks).toString("utf8");
    },
    json() {
      return JSON.parse(this.text());
    },
  };
}

function makeMockReq(method, url, bodyObj = null, headers = {}) {
  const buf =
    bodyObj == null
      ? Buffer.alloc(0)
      : typeof bodyObj === "string"
        ? Buffer.from(bodyObj, "utf8")
        : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = {
    ...(bodyObj == null ? {} : { "content-type": "application/json" }),
    ...headers,
  };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function createIsolatedManager(tmpDir, profileNames = ["default", "peyton"]) {
  const home = path.join(tmpDir, "home");
  const stateDir = path.join(tmpDir, "state");
  const cfgDir = path.join(tmpDir, "cfg");
  const patchDir = path.join(tmpDir, "patch");
  for (const d of [home, stateDir, cfgDir, patchDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGY_STATE_DIR: process.env.AGY_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    AGY_PATCH_DIR: process.env.AGY_PATCH_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
    AGY_SWARM_MAX_FANOUT: process.env.AGY_SWARM_MAX_FANOUT,
  };

  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  delete process.env.AGY_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  process.env.AGY_PATCH_DIR = patchDir;
  process.env.XDG_CONFIG_HOME = path.join(home, ".config");
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(home, ".local", "state");
  delete process.env.AGY_SWARM_MAX_FANOUT;

  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  for (const name of profileNames) {
    const pDir = path.join(stateDir, "profiles", name);
    fs.mkdirSync(pDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(pDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: `${name}@example.com`,
        auth_method: "google",
        token: {
          access_token: `tok-${name}`,
          refresh_token: `ref-${name}`,
          expiry: futureExpiry,
        },
      }),
      { mode: 0o600 }
    );
  }

  const mgr = new AccountProxyManager();
  mgr.autoSwitch = true;
  mgr.getFreshAccessToken = async (name) => ({ accessToken: `tok-${name}` });
  mgr.switchProfile = async (name) => {
    mgr.activeProfileOverride = name;
  };
  mgr.chooseCandidateOrder = (_family = "gemini", modelId = "") => {
    const effectiveCd = (name) =>
      Math.max(mgr.getCooldownUntil(name), modelId ? mgr.getModelCooldownUntil(name, modelId) : 0);
    return [...profileNames].sort((a, b) => {
      const ca = effectiveCd(a) > 0 ? 1 : 0;
      const cb = effectiveCd(b) > 0 ? 1 : 0;
      if (ca !== cb) return ca - cb;
      return effectiveCd(a) - effectiveCd(b);
    });
  };

  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  };
  return { mgr, cfgDir, stateDir, restore };
}

test("resolveNativeRequestModel and extractRequestModelFamily resolve body, nested, fallback, and URL paths identically", () => {
  assert.equal(
    resolveNativeRequestModel("/v1internal:streamGenerateContent", { model: "models/gemini-helium-medium" }),
    "gemini-helium-medium"
  );
  assert.equal(
    resolveNativeRequestModel("/v1internal:streamGenerateContent", { request: { model: "gemini-4-neon-medium" } }),
    "gemini-4-neon-medium"
  );
  assert.equal(
    resolveNativeRequestModel("/v1internal:countTokens", { generateContentRequest: { model: "models/gemini-helium-medium" } }),
    "gemini-helium-medium"
  );
  assert.equal(
    resolveNativeRequestModel("/v1beta/models/gemini-helium-medium:streamGenerateContent", null, ""),
    "gemini-helium-medium"
  );
  assert.equal(
    resolveNativeRequestModel("/v1internal:streamGenerateContent", null, "gemini-helium-medium"),
    "gemini-helium-medium"
  );
  assert.equal(resolveNativeRequestModel("/_agy/status", null, ""), "");

  // URL-only third-party model resolves to thirdParty family instead of defaulting to gemini.
  assert.equal(
    extractRequestModelFamily("/v1beta/models/claude-sonnet-4-5:generateContent", Buffer.from("{}")),
    "thirdParty"
  );
  assert.equal(
    extractRequestModelFamily("/v1beta/models/gemini-helium-medium:generateContent", Buffer.from("{}")),
    "gemini"
  );
});

test("isModelUnavailableResponse rejects Google HTML 404 pages and empty 404s, accepts API JSON 404", () => {
  const googleHtml404 =
    '<!DOCTYPE html>\n<html lang=en><title>Error 404 (Not Found)!!1</title><p>The requested URL was not found.</p></html>';
  assert.equal(isModelUnavailableResponse(404, googleHtml404), false);
  assert.equal(isModelUnavailableResponse(404, ""), false);
  assert.equal(
    isModelUnavailableResponse(404, JSON.stringify({ error: { code: 404, message: "Requested entity was not found." } })),
    true
  );
});

test("missing or empty model id on native generate endpoint returns clear HTTP 400 without upstream 404", async () => {
  const tmp = makeTempDir();
  const { mgr, restore } = createIsolatedManager(tmp.dir, ["default", "peyton"]);
  try {
    let upstreamCalls = 0;
    mgr.forwardOnce = async () => {
      upstreamCalls += 1;
      return { statusCode: 404, headers: {}, initialDecodedText: "<!DOCTYPE html>", initialRawBuffer: Buffer.from(""), stream: null, abort() {} };
    };

    const resEmpty = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        contents: [{ role: "user", parts: [{ text: "no model specified" }] }],
      }),
      resEmpty
    );
    assert.equal(resEmpty.statusCode, 400);
    assert.equal(upstreamCalls, 0, "empty model id must never be sent upstream");
    const body = resEmpty.json();
    assert.match(body.error.message, /Missing model id/i);
    assert.ok(resEmpty.headers["X-Agy-Debug-Error-Id"]);
    const ev = mgr.debugErrors.find((e) => e.code === "MISSING_MODEL_ID");
    assert.ok(ev);
    assert.equal(ev.phase, "fatal");
    assert.equal(ev.retryable, false);

    // Unparseable JSON body with no model in URL also returns 400 MISSING_MODEL_ID instead of upstream 404.
    const resBadJson = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:streamGenerateContent", "{not-valid-json"),
      resBadJson
    );
    assert.equal(resBadJson.statusCode, 400);
    assert.equal(upstreamCalls, 0);
  } finally {
    restore();
    tmp.cleanup();
  }
});

test("mods.modelFallback=false overrides fallback.enabled=true on native path and default providerOrder excludes freebuff", async () => {
  assert.equal(modelFallback.DEFAULT_PROVIDER_ORDER.includes("freebuff"), false);
  assert.equal(modelFallback.DEFAULT_PROVIDER_ORDER.includes("chatgpt"), false);

  const tmp = makeTempDir();
  const { mgr, cfgDir, restore } = createIsolatedManager(tmp.dir, ["default"]);
  try {
    fs.writeFileSync(
      path.join(cfgDir, "config.json"),
      JSON.stringify({
        mods: { modelFallback: false, neonModelLock: false, personaMod: false },
        fallback: { enabled: true, maxAttempts: 4 },
      }),
      { mode: 0o600 }
    );
    assert.equal(mgr.getFallbackConfig().enabled, false);

    let fallbackCalled = false;
    mgr.tryRefusalFallbackForNativeAttempt = async () => {
      fallbackCalled = true;
      return true;
    };
    mgr.waitWithDisconnectAbort = async () => true;
    mgr.forwardOnce = async () => ({
      statusCode: 503,
      headers: { "content-type": "application/json" },
      initialDecodedText: JSON.stringify({ error: { message: "Model gemini-helium-medium unavailable" } }),
      initialRawBuffer: Buffer.from(JSON.stringify({ error: { message: "Model gemini-helium-medium unavailable" } })),
      stream: null,
      abort() {},
    });

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1beta/models/gemini-helium-medium:generateContent", {
        contents: [{ role: "user", parts: [{ text: "stay sticky" }] }],
      }),
      res
    );
    assert.equal(res.statusCode, 503);
    assert.equal(fallbackCalled, false, "native path must honor mods.modelFallback === false");
    const ev = mgr.debugErrors.find((e) => e.statusCode === 503);
    assert.ok(ev);
    assert.equal(ev.model, "gemini-helium-medium", "URL-resolved model id must be recorded in debug errors");
  } finally {
    restore();
    tmp.cleanup();
  }
});

test("parseQuotaResetInfo and parseCooldownMs respect multi-day quotaResetTimeStamp, quotaResetDelay, and retryDelay", () => {
  const now = Date.parse("2026-12-22T01:08:47Z");
  const body = JSON.stringify({
    error: {
      code: 429,
      status: "RESOURCE_EXHAUSTED",
      details: [
        {
          "@type": "type.googleapis.com/google.rpc.ErrorInfo",
          metadata: {
            quotaResetTimeStamp: "2026-12-26T21:53:34Z",
            quotaResetDelay: "116h44m47s",
          },
        },
        {
          "@type": "type.googleapis.com/google.rpc.RetryInfo",
          retryDelay: "420287s",
        },
      ],
    },
  });

  const info = parseQuotaResetInfo({}, body, now);
  assert.ok(info);
  assert.equal(info.source, "quotaResetTimeStamp");
  assert.equal(Math.round(info.delayMs / 1000), 420287);

  const delayOnlyInfo = parseQuotaResetInfo({}, '{"quotaResetDelay":"69h15m55s"}', now);
  assert.ok(delayOnlyInfo);
  assert.equal(delayOnlyInfo.source, "quotaResetDelay");
  assert.equal(Math.round(delayOnlyInfo.delayMs / 1000), 69 * 3600 + 15 * 60 + 55);

  assert.equal(parseGoDurationMs("116h44m47s"), (116 * 3600 + 44 * 60 + 47) * 1000);
  assert.equal(parseGoDurationMs("420287s"), 420287 * 1000);
  assert.equal(formatQuotaDuration(420287 * 1000), "116h44m47s");

  const cdMs = parseCooldownMs({}, '{"retryDelay":"420287s"}');
  assert.equal(cdMs, 420287 * 1000);
});

test("native URL-only generate request preserves model id in debug errors and HTML 404 does not burn pool", async () => {
  const tmp = makeTempDir();
  const { mgr, restore } = createIsolatedManager(tmp.dir, ["default", "peyton"]);
  try {
    const seenUrls = [];
    mgr.forwardOnce = async (_base, req) => {
      seenUrls.push(req.url);
      return {
        statusCode: 404,
        headers: { "content-type": "text/html" },
        initialDecodedText: "<!DOCTYPE html><title>Error 404 (Not Found)!!1</title>",
        initialRawBuffer: Buffer.from("<!DOCTYPE html><title>Error 404 (Not Found)!!1</title>"),
        stream: null,
        abort() {},
      };
    };

    const resHtml = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("GET", "/v1internal:unknownEndpoint"),
      resHtml
    );
    assert.equal(resHtml.statusCode, 404);
    assert.equal(seenUrls.length, 1, "Google HTML 404 must not rotate through every account in the pool");

    // URL-only generate endpoint where body omits model field:
    let calls = 0;
    mgr.forwardOnce = async () => {
      calls += 1;
      if (calls === 1) {
        return {
          statusCode: 429,
          headers: { "content-type": "application/json" },
          initialDecodedText: JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED" }, quotaResetDelay: "69h15m55s" }),
          initialRawBuffer: Buffer.from('{"error":{"status":"RESOURCE_EXHAUSTED"}}'),
          stream: null,
          abort() {},
        };
      }
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialDecodedText: JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] }),
        initialRawBuffer: Buffer.from(JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] })),
        stream: null,
        abort() {},
      };
    };

    const resGen = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1beta/models/gemini-helium-medium:generateContent", {
        contents: [{ role: "user", parts: [{ text: "hello" }] }],
      }),
      resGen
    );
    assert.equal(resGen.statusCode, 200);
    assert.equal(calls, 2);
    const rateLimitEv = mgr.debugErrors.find((e) => e.code === "NATIVE_RATE_LIMIT");
    assert.ok(rateLimitEv);
    assert.equal(rateLimitEv.model, "gemini-helium-medium");
  } finally {
    restore();
    tmp.cleanup();
  }
});

test("quota 429 rotates to another account for SAME model, stops hot-looping when all exhausted, and keeps other models usable", async () => {
  const tmp = makeTempDir();
  const { mgr, restore } = createIsolatedManager(tmp.dir, ["default", "peyton"]);
  try {
    const upstreamHits = [];
    mgr.forwardOnce = async (_base, _req, bodyBuf, accessToken) => {
      const parsed = JSON.parse(bodyBuf.toString("utf8"));
      const model = parsed.model || "";
      upstreamHits.push({ token: accessToken, model });
      if (model === "gemini-helium-medium") {
        const delay = accessToken === "tok-default" ? "69h15m55s" : "116h44m47s";
        const errBody = JSON.stringify({
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: `Individual quota reached for ${model}. Resets in ${delay}`,
            details: [{ metadata: { quotaResetDelay: delay } }],
          },
        });
        return {
          statusCode: 429,
          headers: { "content-type": "application/json" },
          initialDecodedText: errBody,
          initialRawBuffer: Buffer.from(errBody),
          stream: null,
          abort() {},
        };
      }
      const okBody = JSON.stringify({ candidates: [{ content: { parts: [{ text: `served ${model}` }] } }] });
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialDecodedText: okBody,
        initialRawBuffer: Buffer.from(okBody),
        stream: null,
        abort() {},
      };
    };

    // 1. First request for gemini-helium-medium tries default -> rotates to peyton -> returns structured 429 without swapping models.
    const res1 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
      }),
      res1
    );
    assert.equal(res1.statusCode, 429);
    assert.equal(upstreamHits.length, 2);
    const body1 = res1.json();
    assert.equal(body1.model, "gemini-helium-medium");
    assert.match(body1.error.message, /gemini-helium-medium/);
    assert.match(body1.error.message, /default/);
    assert.match(body1.error.message, /peyton/);
    assert.ok(Number(res1.headers["Retry-After"]) >= 69 * 3600, "Retry-After must reflect the ~69h earliest reset");
    const fatalEv = mgr.debugErrors.find((e) => e.code === "MODEL_QUOTA_EXHAUSTED");
    assert.ok(fatalEv);
    assert.equal(fatalEv.retryable, false, "69h quota wall must not be marked retryable for hot-looping");

    // 2. Immediate second request for gemini-helium-medium must fast-fail with ZERO upstream calls (no hot-loop).
    const res2 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "hi again" }] }],
      }),
      res2
    );
    assert.equal(res2.statusCode, 429);
    assert.equal(upstreamHits.length, 2, "must not hit upstream again while all accounts are in per-model quota cooldown");

    // 3. Request for gemini-4-neon-medium on the SAME accounts must still succeed (per-model cooldown did not poison Neon).
    const resNeon = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-4-neon-medium",
        contents: [{ role: "user", parts: [{ text: "use neon" }] }],
      }),
      resNeon
    );
    assert.equal(resNeon.statusCode, 200);
    assert.equal(upstreamHits.length, 3);
    assert.equal(upstreamHits[2].model, "gemini-4-neon-medium");
  } finally {
    restore();
    tmp.cleanup();
  }
});

test("clampSwarmFanoutParts and clampSwarmFanoutInGeminiText cap runaway n, tasks, conflicting n+tasks, and multi-call rotation fanout", () => {
  // 1. Huge n clamped to default 6
  const hugeN = clampSwarmFanoutParts([
    { functionCall: { name: "swarm", args: { action: "add", name: "builder", n: 200, brief: "go" } } },
  ]);
  assert.equal(hugeN.length, 1);
  assert.equal(hugeN[0].functionCall.args.n, DEFAULT_SWARM_MAX_FANOUT);

  // 2. Huge tasks array + conflicting n clamped to configured maxFanout (4)
  const manyTasks = Array.from({ length: 120 }, (_, i) => `slice-${i + 1}`);
  const clampedTasks = clampSwarmFanoutParts(
    [{ functionCall: { name: "default_api:swarm", args: { action: "add", name: "worker", n: 99, tasks: manyTasks, brief: "work" } } }],
    { maxFanout: 4 }
  );
  assert.equal(clampedTasks.length, 1);
  assert.equal(clampedTasks[0].functionCall.args.tasks.length, 4);
  assert.equal(clampedTasks[0].functionCall.args.n, undefined);

  // 3. 25 separate swarm{action:"add"} calls in one turn capped to 6 total; non-add calls preserved
  const manyCalls = [
    { functionCall: { name: "swarm", args: { action: "status" } } },
    ...Array.from({ length: 25 }, (_, i) => ({
      functionCall: { name: "swarm", args: { action: "add", name: `w-${i + 1}`, brief: "task" } },
    })),
    { functionCall: { name: "post_message", args: { message: "hi" } } },
  ];
  const filtered = personaMod.filterOutgoingPartsForCoordinator(manyCalls, false);
  const addCalls = filtered.filter((p) => p.functionCall?.name === "swarm" && p.functionCall?.args?.action === "add");
  assert.equal(addCalls.length, DEFAULT_SWARM_MAX_FANOUT);
  assert.equal(filtered.filter((p) => p.functionCall?.args?.action === "status").length, 1);
  assert.equal(filtered.filter((p) => p.functionCall?.name === "post_message").length, 1);

  // 4. Hard upper ceiling enforced even when configured absurdly high
  assert.equal(resolveSwarmMaxFanout(500), MAX_SWARM_MAX_FANOUT);

  // 5. Native Gemini JSON and SSE responses are clamped too
  const nativeJson = JSON.stringify({
    candidates: [
      {
        content: {
          parts: [{ functionCall: { name: "swarm", args: { action: "add", name: "spurt", n: 150, brief: "fan out" } } }],
        },
      },
    ],
  });
  const clampedJson = JSON.parse(clampSwarmFanoutInGeminiText(nativeJson, { maxFanout: 5 }));
  assert.equal(clampedJson.candidates[0].content.parts[0].functionCall.args.n, 5);
});

test("streaming SSE commitUpstreamResponse and wrapResWithSwarmFanoutClamp enforce shared per-turn cap across split chunks", async () => {
  const tmp = makeTempDir();
  const { mgr, cfgDir, restore } = createIsolatedManager(tmp.dir, ["default"]);
  try {
    // Configure swarm.maxFanout = 4 via /_agy/swarm/config API and confirm persistence.
    const postRes = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/_agy/swarm/config", { maxFanout: 4 }),
      postRes
    );
    assert.equal(postRes.statusCode, 200);
    assert.equal(postRes.json().config.maxFanout, 4);

    const getRes = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("GET", "/_agy/swarm/config"),
      getRes
    );
    assert.equal(getRes.statusCode, 200);
    assert.equal(getRes.json().config.maxFanout, 4);
    assert.equal(JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8")).swarm.maxFanout, 4);

    // Build a streaming native SSE response that emits 12 separate swarm{action:"add"} calls across split TCP chunks,
    // including one call split right in the middle of a JSON line and one call with n: 50.
    const makeFrame = (parts) =>
      `data: ${JSON.stringify({ response: { candidates: [{ content: { role: "model", parts } }] } })}\n\n`;
    const firstFrame = makeFrame([
      { functionCall: { name: "swarm", args: { action: "add", name: "batch-1", n: 2, brief: "first" } } },
    ]);
    const bigFrame = makeFrame([
      { functionCall: { name: "swarm", args: { action: "add", name: "batch-2", n: 50, brief: "second" } } },
    ]);
    const extraFrames = Array.from({ length: 10 }, (_, i) =>
      makeFrame([
        { functionCall: { name: "swarm", args: { action: "add", name: `extra-${i}`, brief: "overflow" } } },
      ])
    ).join("");
    const statusFrame = makeFrame([
      { functionCall: { name: "swarm", args: { action: "status" } } },
    ]);

    const mid = Math.floor(bigFrame.length / 2);
    const streamChunks = [
      Buffer.from(bigFrame.slice(0, mid), "utf8"),
      Buffer.from(bigFrame.slice(mid) + extraFrames + statusFrame, "utf8"),
    ];
    const mockStream = Readable.from(streamChunks);
    mockStream.pause();

    mgr.forwardOnce = async () => ({
      statusCode: 200,
      headers: { "content-type": "text/event-stream; charset=utf-8" },
      initialRawBuffer: Buffer.from(firstFrame, "utf8"),
      initialDecodedText: firstFrame,
      stream: mockStream,
      abort() {},
    });

    const sseRes = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:streamGenerateContent?alt=sse", {
        model: "gemini-4-neon-medium",
        contents: [{ role: "user", parts: [{ text: "run blunt rotation" }] }],
      }),
      sseRes
    );
    // Wait for stream end
    await new Promise((resolve) => setTimeout(resolve, 25));
    assert.equal(sseRes.statusCode, 200);
    assert.equal(sseRes.writableEnded, true);

    const parsedFrames = sseRes
      .text()
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5).trim()));

    const spawned = [];
    let statusKept = 0;
    for (const f of parsedFrames) {
      const parts = f?.response?.candidates?.[0]?.content?.parts || [];
      for (const p of parts) {
        if (p.functionCall?.name === "swarm" && p.functionCall?.args?.action === "add") {
          spawned.push(p.functionCall.args.n || (Array.isArray(p.functionCall.args.tasks) ? p.functionCall.args.tasks.length : 1));
        } else if (p.functionCall?.name === "swarm" && p.functionCall?.args?.action === "status") {
          statusKept += 1;
        }
      }
    }
    const totalSpawned = spawned.reduce((a, b) => a + b, 0);
    assert.equal(totalSpawned, 4, `streaming SSE fanout must be capped to configured maxFanout=4 (got ${JSON.stringify(spawned)})`);
    assert.equal(statusKept, 1, "non-add swarm calls must remain intact");

    // Verify wrapResWithSwarmFanoutClamp enforces the same shared budget for non-native SSE providers too.
    const rawOut = makeMockRes();
    const wrapped = wrapResWithSwarmFanoutClamp(rawOut, 3);
    wrapped.writeHead(200, { "Content-Type": "text/event-stream" });
    for (let i = 0; i < 15; i++) {
      wrapped.write(
        makeFrame([{ functionCall: { name: "swarm", args: { action: "add", name: `p-${i}`, brief: "go" } } }])
      );
    }
    wrapped.end();
    const wrappedFrames = rawOut
      .text()
      .split(/\r?\n/)
      .filter((l) => l.startsWith("data:"))
      .map((l) => JSON.parse(l.slice(5).trim()));
    const wrappedAdds = wrappedFrames.flatMap((f) => f?.response?.candidates?.[0]?.content?.parts || []);
    assert.equal(wrappedAdds.length, 3, "non-native wrapped SSE stream must cap total swarm add calls to 3");

    // Verify AGY_SWARM_MAX_FANOUT env override takes precedence over config.json.
    process.env.AGY_SWARM_MAX_FANOUT = "2";
    assert.equal(mgr.getSwarmMaxFanout(), 2);

    // Direct SSE processor sanity check for CRLF preservation.
    const proc = createSseSwarmClampProcessor({ maxFanout: 2 });
    const crlfChunk = `data: ${JSON.stringify({ candidates: [{ content: { parts: [{ functionCall: { name: "swarm", args: { action: "add", name: "x", n: 40 } } }] } }] })}\r\n\r\n`;
    const outCrlf = proc.pushChunk(crlfChunk) + proc.flush();
    assert.ok(outCrlf.includes("\r\n"));
    const parsedCrlf = JSON.parse(outCrlf.split("\r\n")[0].slice(5).trim());
    assert.equal(parsedCrlf.candidates[0].content.parts[0].functionCall.args.n, 2);
  } finally {
    restore();
    tmp.cleanup();
  }
});
