import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  SHORT_MODEL_RATE_LIMIT_MAX_MS,
  SHORT_RATE_LIMIT_MAX_RETRIES,
  computeShortRateLimitBackoffMs,
  parseGoDurationMs,
  parseQuotaResetInfo,
} = require("../patches/antigravity/accountProxy.js");

function createIsolatedEnv(profileSpecs = ["default", "peyton", "carollisa"]) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-helium-quota-"));
  const home = path.join(tmpDir, "home");
  const stateDir = path.join(tmpDir, "state");
  const cfgDir = path.join(tmpDir, "cfg");
  const patchDir = path.join(tmpDir, "patch");
  for (const d of [home, stateDir, cfgDir, patchDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  const envKeys = [
    "HOME",
    "USERPROFILE",
    "AGY_ACCOUNT_STATE_DIR",
    "AGY_STATE_DIR",
    "AGENTIC_PATCHES_CONFIG_DIR",
    "AGY_PATCH_DIR",
    "XDG_CONFIG_HOME",
    "XDG_DATA_HOME",
    "XDG_STATE_HOME",
    "AGY_UPSTREAM_CLOUD_CODE",
  ];
  const prev = {};
  for (const k of envKeys) prev[k] = process.env[k];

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
  for (const spec of profileSpecs) {
    const name = typeof spec === "string" ? spec : spec.name;
    const email = typeof spec === "string" ? `${name}@example.com` : spec.email;
    const pDir = path.join(stateDir, "profiles", name);
    fs.mkdirSync(pDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(pDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: email,
        auth_method: "consumer",
        token: {
          access_token: `tok-${name}`,
          refresh_token: `ref-${name}`,
          expiry: futureExpiry,
        },
      }),
      { mode: 0o600 }
    );
  }

  const restore = () => {
    for (const k of envKeys) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  return { tmpDir, stateDir, restore };
}

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    on() {},
    off() {},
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

test("getUsageSummary uses per-model cooldowns instead of global poisoning when partial quota or 3p quota remains", async () => {
  const env = createIsolatedEnv(["default", "peyton", "partial", "carollisa"]);
  const now = Date.now();
  const resetGemDefault = new Date(now + 69 * 3600_000).toISOString();
  const reset3pDefault = new Date(now + 71 * 3600_000).toISOString();
  const resetGemPeyton = new Date(now + 116 * 3600_000).toISOString();
  const reset5hPartial = new Date(now + 4 * 3600_000).toISOString();
  const resetWeekCarollisa = new Date(now + 150 * 3600_000).toISOString();

  const upstream = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || "");
    const tok = auth.replace(/^Bearer\s+/i, "");
    const reply = (obj) => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify(obj));
    };
    if (req.url === "/v1internal:loadCodeAssist") {
      return reply({ currentTier: { id: "ultra-tier" } });
    }
    if (req.url === "/v1internal:retrieveUserQuotaSummary") {
      if (tok === "tok-default") {
        // Both Gemini and 3p exhausted -> global cooldown allowed at earliest reset
        return reply({
          groups: [
            {
              displayName: "Gemini Models",
              buckets: [
                { bucketId: "gemini-weekly", remainingFraction: 0, disabled: false, resetTime: resetGemDefault },
                { bucketId: "gemini-5h", remainingFraction: 0.99, disabled: true, resetTime: reset5hPartial },
              ],
            },
            {
              displayName: "Claude and GPT models",
              buckets: [
                { bucketId: "3p-weekly", remainingFraction: 0, disabled: false, resetTime: reset3pDefault },
                { bucketId: "3p-5h", remainingFraction: 1, disabled: true, resetTime: null },
              ],
            },
          ],
        });
      }
      if (tok === "tok-peyton") {
        // Gemini weekly exhausted, but Claude 3p still has 48% -> must NOT poison peyton globally
        return reply({
          groups: [
            {
              displayName: "Gemini Models",
              buckets: [
                { bucketId: "gemini-weekly", remainingFraction: 0, disabled: false, resetTime: resetGemPeyton },
                { bucketId: "gemini-5h", remainingFraction: 0.99, disabled: true, resetTime: reset5hPartial },
              ],
            },
            {
              displayName: "Claude and GPT models",
              buckets: [
                { bucketId: "3p-weekly", remainingFraction: 0.48, disabled: false, resetTime: resetWeekCarollisa },
                { bucketId: "3p-5h", remainingFraction: 1, disabled: false, resetTime: null },
              ],
            },
          ],
        });
      }
      if (tok === "tok-partial") {
        // Only ONE non-disabled Gemini bucket is 0% while another non-disabled Gemini bucket is 0.8 -> NO global cooldown
        return reply({
          groups: [
            {
              displayName: "Gemini Models",
              buckets: [
                { bucketId: "gemini-5h", remainingFraction: 0, disabled: false, resetTime: reset5hPartial },
                { bucketId: "gemini-weekly", remainingFraction: 0.8, disabled: false, resetTime: resetWeekCarollisa },
              ],
            },
          ],
        });
      }
      return reply({
        groups: [
          {
            displayName: "Gemini Models",
            buckets: [
              { bucketId: "gemini-weekly", remainingFraction: 0.82, disabled: false, resetTime: resetWeekCarollisa },
              { bucketId: "gemini-5h", remainingFraction: 0.97, disabled: false, resetTime: reset5hPartial },
            ],
          },
        ],
      });
    }
    if (req.url === "/v1internal:retrieveUserQuota") {
      if (tok === "tok-default") {
        return reply({
          buckets: [
            { modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetGemDefault },
            { modelId: "claude-opus-5-5-medium", remainingFraction: 1, resetTime: reset5hPartial },
          ],
        });
      }
      if (tok === "tok-peyton") {
        return reply({
          buckets: [
            { modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetGemPeyton },
            { modelId: "claude-opus-5-5-medium", remainingFraction: 1, resetTime: reset5hPartial },
          ],
        });
      }
      if (tok === "tok-partial") {
        return reply({
          buckets: [
            { modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: reset5hPartial },
            { modelId: "gemini-4-neon-medium", remainingFraction: 0.75, resetTime: resetWeekCarollisa },
          ],
        });
      }
      return reply({
        buckets: [
          { modelId: "gemini-helium-medium", remainingFraction: 0.97, resetTime: reset5hPartial },
          { modelId: "gemini-4-neon-medium", remainingFraction: 0.97, resetTime: reset5hPartial },
        ],
      });
    }
    res.writeHead(404);
    res.end("{}");
  });

  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  try {
    process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${upstream.address().port}`;
    const mgr = new AccountProxyManager();
    // Seed a stale global cooldown on peyton (simulating old bug)
    mgr.setCooldown("peyton", Date.parse(resetGemPeyton));

    await mgr.getUsageSummary(true);

    // 1. peyton must NOT have a global cooldown because Claude 3p still has 48%,
    //    but MUST have a per-model cooldown on gemini-helium-medium until resetGemPeyton.
    assert.equal(mgr.getCooldownUntil("peyton"), 0, "peyton must not stay globally poisoned when Claude 3p has quota");
    assert.equal(mgr.getModelCooldownUntil("peyton", "gemini-helium-medium"), Date.parse(resetGemPeyton));
    assert.equal(mgr.getModelCooldownUntil("peyton", "claude-opus-5-5-medium"), 0);

    // 2. partial must NOT have a global cooldown (not all non-disabled Gemini buckets are 0%),
    //    must have per-model cooldown ONLY on helium, and keep neon clear.
    assert.equal(mgr.getCooldownUntil("partial"), 0);
    assert.equal(mgr.getModelCooldownUntil("partial", "gemini-helium-medium"), Date.parse(reset5hPartial));
    assert.equal(mgr.getModelCooldownUntil("partial", "gemini-4-neon-medium"), 0);

    // 3. default has ALL non-disabled Gemini + 3p buckets at 0%, so both model cooldowns and global cooldown apply.
    assert.equal(mgr.getModelCooldownUntil("default", "gemini-helium-medium"), Date.parse(resetGemDefault));
    assert.equal(mgr.getModelCooldownUntil("default", "claude-opus-5-5-medium"), Date.parse(reset3pDefault));
    assert.equal(mgr.getCooldownUntil("default"), Date.parse(resetGemDefault));

    // 4. carollisa has positive Helium quota and ranks #1 for gemini-helium-medium.
    assert.equal(mgr.getCooldownUntil("carollisa"), 0);
    assert.equal(mgr.getModelCooldownUntil("carollisa", "gemini-helium-medium"), 0);
    const heliumOrder = mgr.chooseCandidateOrder("gemini", "gemini-helium-medium");
    assert.equal(heliumOrder[0], "carollisa");
    // For neon, both carollisa and partial have positive per-model quota ahead of exhausted default/peyton.
    const neonOrder = mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium");
    assert.ok(neonOrder.slice(0, 2).includes("carollisa"));
    assert.ok(neonOrder.slice(0, 2).includes("partial"));
    // For thirdParty (Claude), peyton and carollisa rank ahead of exhausted default.
    const claudeOrder = mgr.chooseCandidateOrder("thirdParty", "claude-opus-5-5-medium");
    assert.ok(claudeOrder.indexOf("peyton") < claudeOrder.indexOf("default"));
  } finally {
    await new Promise((r) => upstream.close(r));
    env.restore();
  }
});

test("chooseCandidateOrder uses per-model remainingFraction when choosing accounts for a specific model", () => {
  const env = createIsolatedEnv(["acct-neon-only", "acct-helium-ok"]);
  try {
    const mgr = new AccountProxyManager();
    mgr.activeProfileOverride = "acct-neon-only";
    mgr.quotaCache = {
      fetchedAt: Date.now(),
      data: {
        accounts: [
          {
            name: "acct-neon-only",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ remainingFraction: 0.9, disabled: false }] }],
            models: [
              { modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: new Date(Date.now() + 3600_000).toISOString() },
              { modelId: "gemini-4-neon-medium", remainingFraction: 0.9, resetTime: null },
            ],
          },
          {
            name: "acct-helium-ok",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ remainingFraction: 0.5, disabled: false }] }],
            models: [
              { modelId: "gemini-helium-medium", remainingFraction: 0.85, resetTime: null },
              { modelId: "gemini-4-neon-medium", remainingFraction: 0, resetTime: new Date(Date.now() + 3600_000).toISOString() },
            ],
          },
        ],
      },
    };

    assert.deepEqual(
      mgr.chooseCandidateOrder("gemini", "gemini-helium-medium"),
      ["acct-helium-ok", "acct-neon-only"]
    );
    assert.deepEqual(
      mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium"),
      ["acct-neon-only", "acct-helium-ok"]
    );
  } finally {
    env.restore();
  }
});

test("429 transient 2s burst retries without poisoning cooldown or quotaCache, while 3p 429 sets model cooldown only", async () => {
  const env = createIsolatedEnv(["acct-only"]);
  try {
    const mgr = new AccountProxyManager();
    mgr.getFreshAccessToken = async (name) => ({ accessToken: `tok-${name}` });
    mgr.switchProfile = async (name) => {
      mgr.activeProfileOverride = name;
    };
    mgr.waitWithDisconnectAbort = async () => true;
    const seededCache = {
      fetchedAt: Date.now(),
      data: {
        accounts: [
          {
            name: "acct-only",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ remainingFraction: 0.9, disabled: false }] }],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0.9, resetTime: null }],
          },
        ],
      },
    };
    mgr.quotaCache = seededCache;

    // 1. Transient 2s burst must retry cleanly and NOT set a 5s cooldown or wipe quotaCache.
    let burstCalls = 0;
    mgr.forwardOnce = async () => {
      burstCalls += 1;
      if (burstCalls === 1) {
        const body = JSON.stringify({
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "Too many concurrent requests",
            details: [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "2s" }],
          },
        });
        return {
          statusCode: 429,
          headers: { "content-type": "application/json" },
          initialDecodedText: body,
          initialRawBuffer: Buffer.from(body),
          stream: null,
          abort() {},
        };
      }
      const ok = JSON.stringify({ candidates: [{ content: { parts: [{ text: "ok" }] } }] });
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialDecodedText: ok,
        initialRawBuffer: Buffer.from(ok),
        stream: null,
        abort() {},
      };
    };

    const resBurst = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "burst" }] }],
      }),
      resBurst
    );
    assert.equal(resBurst.statusCode, 200);
    assert.equal(burstCalls, 2);
    assert.equal(mgr.getCooldownUntil("acct-only"), 0, "2s burst must not set global cooldown");
    assert.equal(mgr.getModelCooldownUntil("acct-only", "gemini-helium-medium"), 0, "2s burst must not set model cooldown");
    assert.equal(mgr.quotaCache, seededCache, "2s burst must not wipe quotaCache");

    // 2. Third-party 429 must set per-model cooldown (not skipped by !isThirdPartyLimit),
    //    must NOT set global cooldown, and must NOT silently swap to Gemini.
    let tpCalls = 0;
    mgr.forwardOnce = async () => {
      tpCalls += 1;
      const body = JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "5-hour third-party usage limit reached. Switch to Gemini models or wait. Resets in 30m.",
        },
      });
      return {
        statusCode: 429,
        headers: { "content-type": "application/json" },
        initialDecodedText: body,
        initialRawBuffer: Buffer.from(body),
        stream: null,
        abort() {},
      };
    };

    const resTp = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "claude-sonnet-5-5-medium",
        contents: [{ role: "user", parts: [{ text: "hi claude" }] }],
      }),
      resTp
    );
    assert.equal(resTp.statusCode, 429);
    assert.equal(tpCalls, 1);
    assert.equal(mgr.getCooldownUntil("acct-only"), 0, "3p 429 must not poison global cooldown");
    assert.ok(
      mgr.getModelCooldownUntil("acct-only", "claude-sonnet-5-5-medium") > Date.now() + 25 * 60_000,
      "3p 429 must record ~30m per-model cooldown"
    );
    assert.equal(mgr.getModelCooldownUntil("acct-only", "gemini-helium-medium"), 0, "3p 429 must not poison helium");
    const tpJson = resTp.json();
    assert.equal(tpJson.model, "claude-sonnet-5-5-medium");
    assert.ok(
      tpJson.error.details.some((d) => d["@type"] === "type.googleapis.com/google.rpc.RetryInfo" && d.retryDelay),
      "respondModelQuotaExhausted should include RetryInfo"
    );
  } finally {
    env.restore();
  }
});

test("forwardOnce buffers full multi-line JSON error body when HTTP 429 returns Content-Type: text/event-stream", async () => {
  const env = createIsolatedEnv(["exhausted", "healthy"]);
  const resetTs = new Date(Date.now() + 116 * 3600_000).toISOString();
  const pretty429 = JSON.stringify(
    {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: "Individual quota reached. Resets in 116h0m0s.",
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: "QUOTA_EXHAUSTED",
            metadata: {
              quotaResetTimeStamp: resetTs,
              quotaResetDelay: "116h0m0s",
            },
          },
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay: "417600s",
          },
        ],
      },
    },
    null,
    2
  );

  const seenTokens = [];
  const upstream = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || "");
    seenTokens.push(auth);
    if (auth === "Bearer tok-exhausted") {
      // Send multi-line JSON with text/event-stream header across multiple chunks.
      res.writeHead(429, { "Content-Type": "text/event-stream; charset=utf-8" });
      const lines = pretty429.split("\n");
      res.write(lines.slice(0, 2).join("\n") + "\n");
      setTimeout(() => {
        res.end(lines.slice(2).join("\n"));
      }, 10);
      return;
    }
    res.writeHead(200, { "Content-Type": "text/event-stream; charset=utf-8" });
    res.end('data: {"response":{"candidates":[{"content":{"parts":[{"text":"hello from healthy"}]}}]}}\n\n');
  });

  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  try {
    const mgr = new AccountProxyManager();
    mgr.activeProfileOverride = "exhausted";
    mgr.getFreshAccessToken = async (name) => ({ accessToken: `tok-${name}` });
    mgr.switchProfile = async (name) => {
      mgr.activeProfileOverride = name;
    };

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      `http://127.0.0.1:${upstream.address().port}`,
      makeMockReq("POST", "/v1internal:streamGenerateContent?alt=sse", {
        model: "gemini-helium-medium",
        request: { contents: [{ role: "user", parts: [{ text: "test sse 429" }] }] },
      }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(seenTokens, ["Bearer tok-exhausted", "Bearer tok-healthy"]);
    assert.match(res.text(), /hello from healthy/);
    // Must have parsed the FULL multi-line SSE 429 body and persisted the 116h per-model cooldown
    // without setting a global cooldown.
    assert.equal(mgr.getCooldownUntil("exhausted"), 0, "model 429 must not set global cooldown");
    const modelCd = mgr.getModelCooldownUntil("exhausted", "gemini-helium-medium");
    assert.ok(
      Math.abs(modelCd - Date.parse(resetTs)) < 5_000,
      `expected 116h model cooldown near ${resetTs}, got ${new Date(modelCd).toISOString()}`
    );
  } finally {
    await new Promise((r) => upstream.close(r));
    env.restore();
  }
});

test("parseGoDurationMs and parseQuotaResetInfo handle fractional durations, days, ms, message text, and Retry-After", () => {
  const now = Date.parse("2026-12-22T01:27:00Z");
  assert.equal(parseGoDurationMs("68h57m41.462906486s"), Math.round((68 * 3600 + 57 * 60 + 41.462906486) * 1000));
  assert.equal(parseGoDurationMs("248261.462906486s"), Math.round(248261.462906486 * 1000));
  assert.equal(parseGoDurationMs("2d4h30m"), (2 * 86400 + 4 * 3600 + 30 * 60) * 1000);
  assert.equal(parseGoDurationMs("500ms"), 500);

  const msgOnly = parseQuotaResetInfo({}, '{"error":{"message":"Individual quota reached. Resets in 98h44m52s."}}', now);
  assert.ok(msgOnly);
  assert.equal(msgOnly.source, "messageResetDelay");
  assert.equal(Math.round(msgOnly.delayMs / 1000), 98 * 3600 + 44 * 60 + 52);

  const capHeader = parseQuotaResetInfo({ "Retry-After": "3600" }, "", now);
  assert.ok(capHeader);
  assert.equal(capHeader.delayMs, 3600 * 1000);
});

test("Rule 1: short (<5m) or missing-reset 429 retries same account and model with 1-3s backoff and never creates model cooldown", async () => {
  const env = createIsolatedEnv(["default", "dingallen47", "peyton", "carollisa"]);
  try {
    const now = Date.now();
    const resetDefault = new Date(now + 68 * 3600_000).toISOString();
    const resetDing = new Date(now + 98 * 3600_000).toISOString();
    const resetPeyton = new Date(now + 115 * 3600_000).toISOString();
    const resetCarolWeek = new Date(now + 160 * 3600_000).toISOString();
    const resetCarol5h = new Date(now + 4 * 3600_000).toISOString();

    const mgr = new AccountProxyManager();
    mgr.activeProfileOverride = "carollisa";
    mgr.getFreshAccessToken = async (name) => ({ accessToken: `tok-${name}` });
    mgr.switchProfile = async (name) => {
      mgr.activeProfileOverride = name;
    };
    const recordedWaits = [];
    mgr.waitWithDisconnectAbort = async (_res, ms) => {
      recordedWaits.push(ms);
      return true;
    };

    // Three accounts are weekly-exhausted for days; carollisa has healthy 81% weekly and 94% 5h quota.
    mgr.setModelCooldown("default", "gemini-helium-medium", Date.parse(resetDefault), { source: "quota_sync" });
    mgr.setModelCooldown("dingallen47", "gemini-helium-medium", Date.parse(resetDing), { source: "quota_sync" });
    mgr.setModelCooldown("peyton", "gemini-helium-medium", Date.parse(resetPeyton), { source: "quota_sync" });
    mgr.quotaCache = {
      fetchedAt: now,
      data: {
        accounts: [
          {
            name: "default",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetDefault },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 1, disabled: true, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetDefault }],
          },
          {
            name: "dingallen47",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetDing },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.98, disabled: true, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetDing }],
          },
          {
            name: "peyton",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetPeyton },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 1, disabled: true, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetPeyton }],
          },
          {
            name: "carollisa",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.80759543, disabled: false, resetTime: resetCarolWeek },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.9368604, disabled: false, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0.87, resetTime: resetCarol5h }],
          },
        ],
      },
    };

    assert.equal(SHORT_MODEL_RATE_LIMIT_MAX_MS, 5 * 60_000);
    assert.equal(SHORT_RATE_LIMIT_MAX_RETRIES, 2);
    assert.ok(computeShortRateLimitBackoffMs(0, null, null) >= 1_000 && computeShortRateLimitBackoffMs(0, null, null) <= 3_000);
    assert.ok(computeShortRateLimitBackoffMs(1, null, null) >= 1_000 && computeShortRateLimitBackoffMs(1, null, null) <= 3_000);

    // 1. Missing reset window with "Resource has been exhausted (e.g. check quota)." retries carollisa twice and succeeds on attempt 3.
    const seen1 = [];
    mgr.forwardOnce = async (_base, _req, bodyBuf, tok) => {
      const parsed = JSON.parse(bodyBuf.toString("utf8"));
      seen1.push({ tok, model: parsed.model });
      if (seen1.length <= 2) {
        const err = JSON.stringify({
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "Resource has been exhausted (e.g. check quota).",
          },
        });
        return {
          statusCode: 429,
          headers: { "content-type": "application/json" },
          initialDecodedText: err,
          initialRawBuffer: Buffer.from(err),
          stream: null,
          abort() {},
        };
      }
      const ok = JSON.stringify({ candidates: [{ content: { parts: [{ text: "carol 200" }] } }] });
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialDecodedText: ok,
        initialRawBuffer: Buffer.from(ok),
        stream: null,
        abort() {},
      };
    };

    const resMissing = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "ping" }] }],
      }),
      resMissing
    );
    assert.equal(resMissing.statusCode, 200);
    assert.deepEqual(seen1, [
      { tok: "tok-carollisa", model: "gemini-helium-medium" },
      { tok: "tok-carollisa", model: "gemini-helium-medium" },
      { tok: "tok-carollisa", model: "gemini-helium-medium" },
    ]);
    assert.equal(recordedWaits.length, 2);
    for (const w of recordedWaits) {
      assert.ok(w >= 1_000 && w <= 3_000, `expected 1-3s backoff, got ${w}ms`);
    }
    assert.equal(mgr.getModelCooldownUntil("carollisa", "gemini-helium-medium"), 0);
    assert.equal(mgr.getCooldownUntil("carollisa"), 0);

    // 2. Short 60s upstream quotaResetTimeStamp ("in 1m0s") retries same account and never sets a model cooldown.
    recordedWaits.length = 0;
    const seen2 = [];
    const short60sTs = new Date(Date.now() + 60_000).toISOString();
    mgr.forwardOnce = async (_base, _req, bodyBuf, tok) => {
      const parsed = JSON.parse(bodyBuf.toString("utf8"));
      seen2.push({ tok, model: parsed.model });
      if (seen2.length === 1) {
        const err = JSON.stringify({
          error: {
            code: 429,
            status: "RESOURCE_EXHAUSTED",
            message: "You have exhausted your capacity on this model. Your quota will reset after 60s.",
            details: [
              {
                "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                metadata: {
                  quotaResetTimeStamp: short60sTs,
                  quotaResetDelay: "1m0s",
                },
              },
            ],
          },
        });
        return {
          statusCode: 429,
          headers: { "content-type": "application/json" },
          initialDecodedText: err,
          initialRawBuffer: Buffer.from(err),
          stream: null,
          abort() {},
        };
      }
      const ok = JSON.stringify({ candidates: [{ content: { parts: [{ text: "recovered after 60s window" }] } }] });
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialDecodedText: ok,
        initialRawBuffer: Buffer.from(ok),
        stream: null,
        abort() {},
      };
    };

    const resShort60 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "ping 60s" }] }],
      }),
      resShort60
    );
    assert.equal(resShort60.statusCode, 200);
    assert.equal(seen2.length, 2);
    assert.equal(seen2[0].tok, "tok-carollisa");
    assert.equal(seen2[1].tok, "tok-carollisa");
    assert.equal(recordedWaits.length, 1);
    assert.ok(recordedWaits[0] >= 1_000 && recordedWaits[0] <= 3_000);
    assert.equal(mgr.getModelCooldownUntil("carollisa", "gemini-helium-medium"), 0);
    assert.equal(
      mgr.getCachedQuotaScoreForModel("carollisa", "gemini-helium-medium", "gemini"),
      0.87,
      "short 60s 429 must not zero carollisa in quotaCache"
    );
  } finally {
    env.restore();
  }
});

test("Rule 2: only a real >=5m upstream quotaResetTimeStamp creates a per-model cooldown, expiring at that exact timestamp", async () => {
  const env = createIsolatedEnv(["acct-exact"]);
  try {
    const mgr = new AccountProxyManager();
    mgr.getFreshAccessToken = async (name) => ({ accessToken: `tok-${name}` });
    mgr.switchProfile = async (name) => {
      mgr.activeProfileOverride = name;
    };
    mgr.waitWithDisconnectAbort = async () => true;

    const exactResetIso = new Date(Date.now() + 2 * 3600_000 + 17_345).toISOString();
    const exactResetMs = Date.parse(exactResetIso);
    mgr.forwardOnce = async () => {
      const err = JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: "Individual quota reached.",
          details: [
            {
              "@type": "type.googleapis.com/google.rpc.ErrorInfo",
              metadata: {
                quotaResetTimeStamp: exactResetIso,
                quotaResetDelay: "2h0m17s",
              },
            },
          ],
        },
      });
      return {
        statusCode: 429,
        headers: { "content-type": "application/json" },
        initialDecodedText: err,
        initialRawBuffer: Buffer.from(err),
        stream: null,
        abort() {},
      };
    };

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "exact reset check" }] }],
      }),
      res
    );
    assert.equal(res.statusCode, 429);
    assert.equal(
      mgr.getModelCooldownUntil("acct-exact", "gemini-helium-medium"),
      exactResetMs,
      "per-model cooldown must match upstream quotaResetTimeStamp to the exact millisecond"
    );
  } finally {
    env.restore();
  }
});

test("Rule 3: chooseCandidateOrder ranks healthy group-quota accounts ahead of far-future weekly-exhausted accounts even after transient 429 or short model window", () => {
  const env = createIsolatedEnv(["default", "dingallen47", "peyton", "carollisa"]);
  try {
    const now = Date.now();
    const resetDefault = new Date(now + 68 * 3600_000).toISOString();
    const resetDing = new Date(now + 98 * 3600_000).toISOString();
    const resetPeyton = new Date(now + 115 * 3600_000).toISOString();
    const resetCarolWeek = new Date(now + 160 * 3600_000).toISOString();
    const resetCarol5h = new Date(now + 4 * 3600_000).toISOString();

    const mgr = new AccountProxyManager();
    // Even if activeProfileOverride points at a weekly-exhausted account (peyton), carollisa must rank first.
    mgr.activeProfileOverride = "peyton";
    mgr.setModelCooldown("default", "gemini-helium-medium", Date.parse(resetDefault), { source: "quota_sync" });
    mgr.setModelCooldown("dingallen47", "gemini-helium-medium", Date.parse(resetDing), { source: "quota_sync" });
    mgr.setModelCooldown("peyton", "gemini-helium-medium", Date.parse(resetPeyton), { source: "quota_sync" });

    // Cold-cache check on an unlisted Gemini model (e.g. gemini-pro-orchestrator-neon):
    // carollisa has 0 Gemini model cooldowns while default/dingallen47/peyton have active Gemini model cooldowns.
    const coldUnlistedOrder = mgr.chooseCandidateOrder("gemini", "gemini-pro-orchestrator-neon");
    assert.equal(coldUnlistedOrder[0], "carollisa");

    // Warm quotaCache check:
    mgr.quotaCache = {
      fetchedAt: now,
      data: {
        accounts: [
          {
            name: "default",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetDefault }] }],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetDefault }],
          },
          {
            name: "dingallen47",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetDing }] }],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetDing }],
          },
          {
            name: "peyton",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetPeyton }] }],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetPeyton }],
          },
          {
            name: "carollisa",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { window: "weekly", remainingFraction: 0.81, disabled: false, resetTime: resetCarolWeek },
                  { window: "5h", remainingFraction: 0.94, disabled: false, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0.87, resetTime: resetCarol5h }],
          },
        ],
      },
    };

    assert.equal(mgr.chooseCandidateOrder("gemini", "gemini-helium-medium")[0], "carollisa");

    // Even if carollisa gets a 20-minute individual-model cooldown while holding 81% weekly group quota,
    // carollisa still ranks ahead of default/dingallen47/peyton whose weekly group quota is 0%.
    mgr.setModelCooldown("carollisa", "gemini-helium-medium", now + 20 * 60_000, { source: "upstream_429" });
    const orderDuringShortModelWindow = mgr.chooseCandidateOrder("gemini", "gemini-helium-medium");
    assert.deepEqual(orderDuringShortModelWindow, ["carollisa", "default", "dingallen47", "peyton"]);
  } finally {
    env.restore();
  }
});

test("Rule 4 and Rule 5: fatal quota exhaustion only fires when all enabled accounts are genuinely unusable, shows full per-account windows, keeps disabled accounts disabled, and never swaps model", async () => {
  const env = createIsolatedEnv([
    "default",
    "peyton",
    "carollisa",
    { name: "jeepnut1999", email: "jeepnut1999@gmail.com" },
  ]);
  try {
    const now = Date.now();
    const resetDefault = new Date(now + 68 * 3600_000).toISOString();
    const resetPeyton = new Date(now + 115 * 3600_000).toISOString();
    const resetCarolWeek = new Date(now + 160 * 3600_000).toISOString();
    const resetCarol5h = new Date(now + 4 * 3600_000).toISOString();

    const mgr = new AccountProxyManager();
    mgr.disableProfile("jeepnut1999");
    assert.equal(mgr.disabledProfiles.has("jeepnut1999"), true);

    mgr.getFreshAccessToken = async (name) => {
      assert.notEqual(name, "jeepnut1999", "disabled account jeepnut1999 must never be queried");
      return { accessToken: `tok-${name}` };
    };
    mgr.switchProfile = async (name) => {
      assert.notEqual(name, "jeepnut1999", "disabled account jeepnut1999 must never become active");
      mgr.activeProfileOverride = name;
    };
    mgr.waitWithDisconnectAbort = async () => true;

    mgr.setModelCooldown("default", "gemini-helium-medium", Date.parse(resetDefault), { source: "quota_sync" });
    mgr.setModelCooldown("peyton", "gemini-helium-medium", Date.parse(resetPeyton), { source: "quota_sync" });
    mgr.quotaCache = {
      fetchedAt: now,
      data: {
        accounts: [
          {
            name: "default",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetDefault },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 1, disabled: true, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetDefault }],
          },
          {
            name: "peyton",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0, disabled: false, resetTime: resetPeyton },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 1, disabled: true, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0, resetTime: resetPeyton }],
          },
          {
            name: "carollisa",
            error: null,
            groups: [
              {
                displayName: "Gemini Models",
                buckets: [
                  { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.81, disabled: false, resetTime: resetCarolWeek },
                  { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.94, disabled: false, resetTime: resetCarol5h },
                ],
              },
            ],
            models: [{ modelId: "gemini-helium-medium", remainingFraction: 0.87, resetTime: resetCarol5h }],
          },
        ],
      },
    };

    // Part A: If carollisa returns a 60s short rate limit on all 3 attempts, fatal "Quota exhausted across all accounts"
    // must NOT fire; it returns MODEL_RATE_LIMITED with no cooldown on carollisa and full per-account window breakdown.
    let shortAttempts = 0;
    const short60Iso = new Date(Date.now() + 60_000).toISOString();
    mgr.forwardOnce = async (_base, _req, bodyBuf) => {
      shortAttempts += 1;
      const reqJson = JSON.parse(bodyBuf.toString("utf8"));
      assert.equal(reqJson.model, "gemini-helium-medium", "requested model must never be swapped");
      const err = JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          details: [{ metadata: { quotaResetTimeStamp: short60Iso, quotaResetDelay: "1m0s" } }],
        },
      });
      return {
        statusCode: 429,
        headers: { "content-type": "application/json" },
        initialDecodedText: err,
        initialRawBuffer: Buffer.from(err),
        stream: null,
        abort() {},
      };
    };

    const resRateLimited = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "sustained 60s burst" }] }],
      }),
      resRateLimited
    );
    assert.equal(resRateLimited.statusCode, 429);
    assert.equal(shortAttempts, 3, "must attempt carollisa 3 times before surfacing temporary rate limit");
    assert.equal(mgr.getModelCooldownUntil("carollisa", "gemini-helium-medium"), 0);
    const rlBody = resRateLimited.json();
    assert.equal(rlBody.transient, true);
    assert.equal(rlBody.model, "gemini-helium-medium");
    assert.doesNotMatch(rlBody.error.message, /Quota exhausted for model .* across all accounts/);
    assert.match(rlBody.error.message, /Temporarily rate-limited for model gemini-helium-medium/);
    assert.match(rlBody.error.message, /carollisa \(group weekly 81%.*5h 94%.*individual model 87% \(short rate limit .* no model cooldown\), earliest usable /);
    assert.match(rlBody.error.message, /default \(group weekly 0%.*5h 100% \(gated by weekly\), individual model 0% \(cooldown until .*\), earliest usable /);
    assert.doesNotMatch(rlBody.error.message, /jeepnut1999/);
    assert.equal(mgr.disabledProfiles.has("jeepnut1999"), true);

    // Part B: Now carollisa ALSO hits a real 4-hour 5h quota wall -> every enabled account is genuinely unusable,
    // so MODEL_QUOTA_EXHAUSTED fires with full per-account breakdown, while jeepnut1999 remains disabled.
    const carol4hIso = new Date(Date.now() + 4 * 3600_000).toISOString();
    let realExhaustCalls = 0;
    mgr.forwardOnce = async (_base, _req, bodyBuf) => {
      realExhaustCalls += 1;
      const reqJson = JSON.parse(bodyBuf.toString("utf8"));
      assert.equal(reqJson.model, "gemini-helium-medium");
      const err = JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          details: [{ metadata: { quotaResetTimeStamp: carol4hIso, quotaResetDelay: "4h0m0s" } }],
        },
      });
      return {
        statusCode: 429,
        headers: { "content-type": "application/json" },
        initialDecodedText: err,
        initialRawBuffer: Buffer.from(err),
        stream: null,
        abort() {},
      };
    };

    const resExhausted = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-helium-medium",
        contents: [{ role: "user", parts: [{ text: "now truly exhausted" }] }],
      }),
      resExhausted
    );
    assert.equal(resExhausted.statusCode, 429);
    assert.equal(realExhaustCalls, 1, "real 4h quotaResetTimeStamp must not hot-retry");
    assert.equal(mgr.getModelCooldownUntil("carollisa", "gemini-helium-medium"), Date.parse(carol4hIso));
    const exBody = resExhausted.json();
    assert.equal(exBody.transient, false);
    assert.match(exBody.error.message, /Quota exhausted for model gemini-helium-medium across all accounts:/);
    assert.match(exBody.error.message, /group weekly/);
    assert.match(exBody.error.message, /5h /);
    assert.match(exBody.error.message, /individual model/);
    assert.match(exBody.error.message, /earliest usable/);
    assert.doesNotMatch(exBody.error.message, /jeepnut1999/);
    assert.equal(mgr.disabledProfiles.has("jeepnut1999"), true);
  } finally {
    env.restore();
  }
});
