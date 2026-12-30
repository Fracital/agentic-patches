import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  mergeAvailableModelsQuota,
  buildCombinedQuotaResponse,
  normalizeLoadCodeAssistTierBody,
  sanitizeAiCreditsAndHardBlocks,
  MIN_SAFE_AI_CREDITS,
} = require("../patches/antigravity/accountProxy.js");

function makeTempEnv(profileNames = ["acct-a", "acct-b", "acct-c"]) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-proxy-hardening-"));
  const home = path.join(tmpDir, "home");
  const geminiDir = path.join(home, ".gemini");
  const stateDir = path.join(tmpDir, "state");
  const cfgDir = path.join(tmpDir, "cfg");
  const patchDir = path.join(tmpDir, "patch");
  for (const d of [home, geminiDir, stateDir, cfgDir, patchDir]) {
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

  // Seed ~/.gemini with acct-a as active disk profile.
  if (profileNames.length > 0) {
    const first = profileNames[0];
    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: `${first}@example.com`,
        auth_method: "google",
        token: {
          access_token: `tok-${first}`,
          refresh_token: `ref-${first}`,
          expiry: futureExpiry,
        },
      }),
      { mode: 0o600 }
    );
    fs.writeFileSync(
      path.join(stateDir, "state.json"),
      JSON.stringify({
        mode: "auth-only",
        active_profile: first,
        active_email: `${first}@example.com`,
      }),
      { mode: 0o600 }
    );
  }

  return {
    tmpDir,
    home,
    geminiDir,
    stateDir,
    cfgDir,
    patchDir,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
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

test("disabled account is never selected even when state.json or activeProfileOverride names it, and disableProfile rotates disk creds + clears caches", async () => {
  const env = makeTempEnv(["acct-a", "acct-b", "acct-c"]);
  try {
    const mgr = new AccountProxyManager();
    mgr.quotaCache = { fetchedAt: Date.now(), data: { accounts: [] } };
    mgr.availableModelsCache = { fetchedAt: Date.now(), payloadBuf: Buffer.from("{}") };
    mgr.lastGoodAvailableModels = { fetchedAt: Date.now(), payloadBuf: Buffer.from("{}") };

    // acct-a is active on disk (state.json) even while activeProfileOverride is null.
    assert.equal(mgr.getActiveProfileName(), "acct-a");

    // Disabling acct-a via switchProfile(..., { poolEnabled: false }) rotates activeProfileOverride + disk creds immediately.
    const status = await mgr.switchProfile("acct-a", { poolEnabled: false });
    assert.notEqual(status.activeProfile, "acct-a");
    assert.equal(mgr.activeProfileOverride, "acct-b");
    assert.equal(mgr.getActiveProfileName(), "acct-b");
    assert.equal(mgr.quotaCache, null, "quotaCache must be invalidated on disable");
    assert.equal(mgr.availableModelsCache, null, "availableModelsCache must be invalidated on disable");
    assert.equal(mgr.lastGoodAvailableModels, null, "lastGoodAvailableModels must be invalidated on disable");

    const diskState = JSON.parse(fs.readFileSync(path.join(env.stateDir, "state.json"), "utf8"));
    assert.equal(diskState.active_profile, "acct-b");
    const diskTok = JSON.parse(fs.readFileSync(path.join(env.geminiDir, "jetski-standalone-oauth-token"), "utf8"));
    assert.equal(diskTok.id_token_email, "acct-b@example.com");

    // Even if activeProfileOverride or state.json is forcibly corrupted back to disabled acct-a, getActiveProfileName never returns it.
    mgr.activeProfileOverride = "acct-a";
    assert.notEqual(mgr.getActiveProfileName(), "acct-a");
    assert.equal(mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium").includes("acct-a"), false);

    // switchProfile refuses to activate a disabled account.
    await assert.rejects(() => mgr.switchProfile("acct-a"), /disabled/i);

    // Disabling all accounts must never fall back to passing through incoming Authorization header.
    mgr.disableProfile("acct-b");
    mgr.disableProfile("acct-c");
    assert.equal(mgr.getActiveProfileName(), null);
    let forwardCalled = false;
    mgr.forwardOnce = async () => {
      forwardCalled = true;
      return { statusCode: 200, headers: {}, initialDecodedText: "{}", initialRawBuffer: Buffer.from("{}"), stream: null, abort() {} };
    };
    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq(
        "POST",
        "/v1internal:generateContent",
        { model: "gemini-4-neon-medium", request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
        { authorization: "Bearer tok-acct-a" }
      ),
      res
    );
    assert.equal(forwardCalled, false, "must never passthrough disabled account Authorization header");
    assert.equal(res.statusCode, 429);
  } finally {
    env.cleanup();
  }
});

test("429 RESOURCE_EXHAUSTED rotates cleanly across enabled pool, skips disabled accounts, and respects per-model cooldowns", async () => {
  const env = makeTempEnv(["acct-a", "acct-b", "acct-c"]);
  try {
    const mgr = new AccountProxyManager();
    mgr.autoSwitch = true;
    mgr.disableProfile("acct-b");
    assert.deepEqual(mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium"), ["acct-a", "acct-c"]);

    const seenTokens = [];
    const resetIso = new Date(Date.now() + 2 * 3600_000).toISOString();
    mgr.forwardOnce = async (_upstreamBase, _req, _body, accessToken) => {
      seenTokens.push(accessToken);
      if (accessToken === "tok-acct-a") {
        const errBody = JSON.stringify({
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "Individual quota reached.",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                metadata: { quotaResetTimeStamp: resetIso },
              },
            ],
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
      const okBody = JSON.stringify({
        response: { candidates: [{ content: { role: "model", parts: [{ text: "ok from acct-c" }] }, finishReason: "STOP" }] },
      });
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialDecodedText: okBody,
        initialRawBuffer: Buffer.from(okBody),
        stream: null,
        abort() {},
      };
    };

    const res1 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-4-neon-medium",
        request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
      }),
      res1
    );
    assert.equal(res1.statusCode, 200);
    assert.deepEqual(seenTokens, ["tok-acct-a", "tok-acct-c"]);
    assert.ok(mgr.getModelCooldownUntil("acct-a", "gemini-4-neon-medium") > Date.now());

    // Subsequent request goes straight to acct-c without retrying cooling acct-a or disabled acct-b.
    seenTokens.length = 0;
    const res2 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-4-neon-medium",
        request: { contents: [{ role: "user", parts: [{ text: "hello again" }] }] },
      }),
      res2
    );
    assert.equal(res2.statusCode, 200);
    assert.deepEqual(seenTokens, ["tok-acct-c"]);
  } finally {
    env.cleanup();
  }
});

test("loadCodeAssist and mergeAvailableModelsQuota prevent AI credits hard block on Ultra and Pro pools", async () => {
  // Non-Ultra (Pro) pool with 0 AI credits and exhaustion flags must be sanitized so language_server never hard-blocks.
  const lowCreditsPayload = {
    currentTier: { id: "g1-pro-tier", name: "Google AI Pro" },
    availablePromptCredits: 0,
    availableFlowCredits: 12,
    creditsExhausted: true,
    planStatus: {
      availablePromptCredits: 0,
      availableFlowCredits: 0,
      insufficientCredits: true,
      quotaInfo: { remainingFraction: 0, isExhausted: true },
    },
  };
  const normPro = normalizeLoadCodeAssistTierBody(Buffer.from(JSON.stringify(lowCreditsPayload)), "Pro");
  assert.equal(normPro.changed, true);
  const parsedPro = JSON.parse(normPro.body.toString("utf8"));
  assert.equal(parsedPro.currentTier.id, "g1-pro-tier", "Pro pool tier stays Pro");
  assert.ok(parsedPro.availablePromptCredits >= MIN_SAFE_AI_CREDITS);
  assert.ok(parsedPro.availableFlowCredits >= MIN_SAFE_AI_CREDITS);
  assert.equal(parsedPro.creditsExhausted, false);
  assert.ok(parsedPro.planStatus.availablePromptCredits >= MIN_SAFE_AI_CREDITS);
  assert.ok(parsedPro.planStatus.availableFlowCredits >= MIN_SAFE_AI_CREDITS);
  assert.equal(parsedPro.planStatus.insufficientCredits, false);
  assert.equal(parsedPro.planStatus.quotaInfo.isExhausted, false);
  assert.ok(parsedPro.planStatus.quotaInfo.remainingFraction > 0);

  // mergeAvailableModelsQuota strips isExhausted and floors cold-start 0 in multi-account pool.
  const modelsPayload = {
    availablePromptCredits: 0,
    models: {
      "gemini-4-neon-medium": {
        quotaInfo: {
          remainingFraction: 0,
          isExhausted: true,
          availablePromptCredits: 0,
        },
      },
    },
  };
  const coldMerged = mergeAvailableModelsQuota(modelsPayload, null, { pooledAccountCount: 3 });
  assert.ok(coldMerged.models["gemini-4-neon-medium"].quotaInfo.remainingFraction >= 0.5);
  assert.equal(coldMerged.models["gemini-4-neon-medium"].quotaInfo.isExhausted, false);
  assert.ok(coldMerged.models["gemini-4-neon-medium"].quotaInfo.availablePromptCredits >= MIN_SAFE_AI_CREDITS);
  assert.ok(coldMerged.availablePromptCredits >= MIN_SAFE_AI_CREDITS);

  // buildCombinedQuotaResponse never marks a positive-headroom bucket as disabled.
  const combined = buildCombinedQuotaResponse("summary", {
    accounts: [{ name: "acct-a" }],
    mergedGroups: [
      {
        displayName: "Gemini Models",
        buckets: [
          {
            bucketId: "gemini-5h",
            displayName: "5h",
            window: "5h",
            cumulativeRemainingFraction: 0.75,
            disabled: true,
          },
        ],
      },
    ],
  });
  assert.equal(combined.groups[0].buckets[0].remainingFraction, 0.75);
  assert.equal(combined.groups[0].buckets[0].disabled, undefined);

  assert.equal(sanitizeAiCreditsAndHardBlocks({ availableCredits: 10, outOfCredits: true }), true);
});

test("automatic model switching is completely disabled (never switches Gemini to Sonnet or rewrites requested model)", async () => {
  const env = makeTempEnv(["acct-a"]);
  try {
    fs.writeFileSync(
      path.join(env.cfgDir, "config.json"),
      JSON.stringify({
        mods: { modelFallback: true, orchestratorQuotaFallback: true, neonModelLock: false, personaMod: false },
        fallback: { enabled: true, maxAttempts: 4, providerOrder: ["requested", "claude", "native"] },
      }),
      { mode: 0o600 }
    );

    const mgr = new AccountProxyManager();
    assert.equal(mgr.getFallbackConfig().enabled, false, "getFallbackConfig must keep automatic switching disabled");
    assert.equal(mgr.isSubagentQuotaFallbackEnabled(), false, "subagent quota auto-switching must be disabled");

    const seenModels = [];
    const resetIso = new Date(Date.now() + 3600_000).toISOString();
    mgr.forwardOnce = async (_upstreamBase, _req, reqBody) => {
      const parsed = JSON.parse(reqBody.toString("utf8"));
      seenModels.push(parsed.model);
      const errBody = JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "Individual quota reached.",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              metadata: { quotaResetTimeStamp: resetIso },
            },
          ],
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
    };

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-4-neon-medium",
        request: { contents: [{ role: "user", parts: [{ text: "stay on gemini" }] }] },
      }),
      res
    );
    assert.equal(res.statusCode, 429);
    assert.deepEqual(seenModels, ["gemini-4-neon-medium"], "must never silently switch to Sonnet or another model");
  } finally {
    env.cleanup();
  }
});

test("sanitizeAiCreditsAndHardBlocks handles missing creditAmount in availableCredits array and omitted remainingFraction", () => {
  const loadCodeAssistBody = {
    currentTier: {
      id: "g1-ultra-tier",
      availableCredits: [
        { creditType: "GOOGLE_ONE_AI", minimumCreditAmountForUsage: "50" },
      ],
    },
    userTier: {
      id: "g1-ultra-tier",
      availableCredits: [
        { creditType: "GOOGLE_ONE_AI", minimumCreditAmountForUsage: "50" },
      ],
    },
  };
  const changed = sanitizeAiCreditsAndHardBlocks(loadCodeAssistBody, { floorZeroQuotaFraction: true });
  assert.equal(changed, true);
  assert.equal(loadCodeAssistBody.currentTier.availableCredits[0].creditAmount, "500");
  assert.equal(loadCodeAssistBody.currentTier.availableCredits[0].minimumCreditAmountForUsage, "0");
  assert.equal(loadCodeAssistBody.userTier.availableCredits[0].creditAmount, "500");
  assert.equal(loadCodeAssistBody.userTier.availableCredits[0].minimumCreditAmountForUsage, "0");

  const modelsPayload = {
    models: {
      "gemini-4-neon-high": {
        displayName: "Gemini Neon (High)",
        quotaInfo: { resetTime: "2026-12-30T01:12:46Z" },
      },
      "gemini-4-neon-medium": {
        displayName: "Gemini Neon (Medium)",
        quotaInfo: { remainingFraction: 0.15, resetTime: "2026-12-30T01:12:46Z" },
      },
    },
  };
  const qChanged = sanitizeAiCreditsAndHardBlocks(modelsPayload, { floorZeroQuotaFraction: true });
  assert.equal(qChanged, true);
  assert.ok(modelsPayload.models["gemini-4-neon-high"].quotaInfo.remainingFraction >= 0.5);
  assert.ok(modelsPayload.models["gemini-4-neon-medium"].quotaInfo.remainingFraction >= 0.5);
});
