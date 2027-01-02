import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaModPath = process.env.MM_PERSONA_MOD_PATH || path.resolve(import.meta.dirname, "../patches/antigravity/personaMod.js");
const personaMod = require(personaModPath);

function makeTmpDir(prefix = "mm-rel-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    authPath: path.join(dir, "minimax-auth.json"),
    accountsPath: path.join(dir, "minimax-accounts.json"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function makeMockRes() {
  const out = {
    statusCode: 0,
    headers: {},
    body: "",
    chunks: [],
    headersSent: false,
    writableEnded: false,
    destroyed: false,
  };
  out.writeHead = (code, h = {}) => {
    out.statusCode = code;
    out.headers = { ...h };
    out.headersSent = true;
  };
  out.write = (chunk) => {
    const s = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk);
    out.chunks.push(s);
    out.body += s;
  };
  out.end = (chunk) => {
    if (chunk !== undefined) out.write(chunk);
    out.writableEnded = true;
  };
  out.on = () => {};
  out.off = () => {};
  out.removeListener = () => {};
  return out;
}

const simpleGeminiBody = () => ({
  request: {
    contents: [{ role: "user", parts: [{ text: "hello" }] }],
  },
});

// Loop 2: Error classification, metadata, and 2013 diagnostic isolation
test("classifyMinimaxError classifies 403, 405 WAF, 408/5xx/529, ALB 400, and transport errors", () => {
  const forbidden = personaMod.classifyMinimaxError(403, '{"error":"forbidden"}');
  assert.equal(forbidden.kind, "auth_forbidden");
  assert.equal(forbidden.retryable, true);
  assert.equal(forbidden.defaultCooldownMs, 0);

  const waf = personaMod.classifyMinimaxError(405, "<!doctype html><html><body>errors.aliyun.com</body></html>");
  assert.equal(waf.kind, "waf_blocked");
  assert.equal(waf.code, "WAF_405");
  assert.equal(waf.retryable, true);

  const alb = personaMod.classifyMinimaxError(400, "<html><head><title>400 Bad Request</title></head><center>ALB</center></html>");
  assert.equal(alb.kind, "alb_400");
  assert.equal(alb.code, "ALB_400");
  assert.equal(alb.retryable, true);

  for (const s of [408, 500, 502, 503, 504, 529]) {
    const c = personaMod.classifyMinimaxError(s, "");
    assert.equal(c.kind, "server_error", `expected server_error for ${s}`);
    assert.equal(c.code, `HTTP_${s}`);
    assert.equal(c.defaultCooldownMs, 0);
    assert.equal(c.retryable, true);
  }

  const overloaded = personaMod.classifyMinimaxError(500, '{"error":{"type":"overloaded_error"}}');
  assert.equal(overloaded.kind, "server_error");
  assert.equal(overloaded.retryable, true);

  const resetErr = Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
  const net = personaMod.classifyMinimaxError(0, "", resetErr);
  assert.equal(net.kind, "network_error");
  assert.equal(net.code, "ECONNRESET");
  assert.equal(net.retryable, true);
  assert.equal(net.defaultCooldownMs, 0);

  const timeoutErr = Object.assign(new Error("operation timed out"), { name: "TimeoutError" });
  assert.equal(personaMod.isTransientMinimaxTransportError(timeoutErr), true);
  assert.equal(personaMod.isRetryableMinimaxStatus(503), true);
  assert.equal(personaMod.isRetryableMinimaxStatus(400), false);
});

test("handleMinimaxProxyRequest emits classified metadata even when status is not in skipWriteOnStatus", async () => {
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_test",
    res,
    skipWriteOnStatus: [],
    usageLogPath: null,
    fetchImpl: async () => ({
      ok: false,
      status: 503,
      headers: { get: (k) => (k.toLowerCase() === "retry-after" ? "7" : "") },
      text: async () => '{"error":{"type":"overloaded_error","message":"busy"}}',
    }),
  });
  assert.equal(result.statusCode, 503);
  assert.equal(result.retryable, true);
  assert.equal(result.errorKind, "server_error");
  assert.equal(result.errorCode, "HTTP_503");
  assert.equal(result.retryAfterMs, 7_000);
  const parsed = JSON.parse(res.body);
  assert.equal(parsed.errorKind, "server_error");
  assert.equal(parsed.errorCode, "HTTP_503");
});

test("writeMinimax2013Diagnostic respects writeDisk:false and captures safe structural metadata", () => {
  const tmp = makeTmpDir("mm-diag-");
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  try {
    process.env.AGY_ACCOUNT_STATE_DIR = tmp.dir;
    const summary = personaMod.writeMinimax2013Diagnostic(
      {
        model: "DeepSeek-Flash",
        max_tokens: 4096,
        thinking: { type: "adaptive" },
        tool_choice: { type: "auto" },
        system: [{ type: "text", text: "secret-system-text", cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      },
      "anthropic",
      '{"error":{"message":"invalid params, 400 (2013)"}}',
      { authMode: "oauth", writeDisk: false }
    );
    assert.equal(summary.model, "DeepSeek-Flash");
    assert.equal(summary.authMode, "oauth");
    assert.equal(summary.maxTokens, 4096);
    assert.equal(summary.hasThinking, true);
    assert.equal(summary.toolChoiceType, "auto");
    assert.equal(summary.hasCacheControl, true);
    assert.equal(JSON.stringify(summary).includes("secret-system-text"), false);
    assert.equal(fs.existsSync(path.join(tmp.dir, "minimax-2013-last.json")), false);
  } finally {
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    tmp.cleanup();
  }
});

// Loop 3: OAuth expiry, refresh lock race, token clobbering, and transient 400 handling
test("deduplicateAccounts preserves higher-expiresAtMs refreshToken when duplicate has newer updatedAtMs", () => {
  const tmp = makeTmpDir("mm-dedup-");
  try {
    const nowMs = Date.now();
    const store = {
      version: 1,
      activeId: "acct_1",
      accounts: [
        {
          id: "acct_1",
          accountId: "shared_uid",
          region: "en",
          authMode: "oauth",
          accessToken: "fresh_access",
          refreshToken: "fresh_refresh",
          expiresAtMs: nowMs + 4 * 3_600_000,
          updatedAtMs: nowMs - 10_000,
          inPool: true,
        },
        {
          id: "acct_2",
          accountId: "shared_uid",
          region: "en",
          authMode: "oauth",
          accessToken: "stale_access",
          refreshToken: "stale_refresh",
          expiresAtMs: nowMs + 30_000,
          updatedAtMs: nowMs,
          inPool: true,
          plan: "Token Plan Max",
        },
      ],
    };
    fs.writeFileSync(tmp.accountsPath, JSON.stringify(store));
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    const exported = mgr.exportAccountsBundle();
    assert.equal(exported.accounts.length, 1);
    assert.equal(exported.accounts[0].refreshToken, "fresh_refresh");
    assert.equal(exported.accounts[0].accessToken, "fresh_access");
    assert.equal(exported.accounts[0].plan, "Token Plan Max");
  } finally {
    tmp.cleanup();
  }
});

test("OAuth refresh HTTP 400 temporarily_unavailable does not poison account as auth_expired", async () => {
  const tmp = makeTmpDir("mm-oauth400-");
  try {
    const nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: "temporarily_unavailable", error_description: "backend busy" }),
      }),
    });
    const a1 = mgr.addOrUpdateAccount({
      label: "Transient400",
      region: "en",
      authMode: "oauth",
      accessToken: "old_tok",
      refreshToken: "valid_ref",
      expiresAtMs: nowMs - 1_000,
      setActive: true,
    });
    const cands = await mgr.getCandidateAccounts("en");
    assert.equal(cands.length, 0);
    const listed = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(listed.authExpired, false);
    assert.equal(listed.cooldownReason, "rate_limit");
    assert.ok(listed.cooldownUntilMs - nowMs <= 15_000);
  } finally {
    tmp.cleanup();
  }
});

test("OAuth refresh returns transient busy error when another live process holds lock", async () => {
  const tmp = makeTmpDir("mm-lockbusy-");
  try {
    const nowMs = Date.now();
    let fetchCalls = 0;
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
      refreshLockTimeoutMs: 120,
      fetchImpl: async () => {
        fetchCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: "new_tok",
            refresh_token: "new_ref",
            expires_in: 3600,
            token_type: "Bearer",
          }),
        };
      },
    });
    const a1 = mgr.addOrUpdateAccount({
      label: "LockedAcct",
      region: "en",
      authMode: "oauth",
      accessToken: "exp_tok",
      refreshToken: "single_use_ref",
      expiresAtMs: nowMs - 1_000,
      setActive: true,
    });
    const lockPath = path.join(tmp.dir, `.minimax-refresh-${a1.id}.lock`);
    fs.writeFileSync(lockPath, "99999");

    const cands = await mgr.getCandidateAccounts("en");
    assert.equal(cands.length, 0);
    assert.equal(fetchCalls, 0);
    const listed = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(listed.authExpired, false);
    assert.equal(listed.cooldownReason, "rate_limit");
  } finally {
    tmp.cleanup();
  }
});

test("refreshing unpooled account does not overwrite legacy authPath when healthy active account exists", async () => {
  const tmp = makeTmpDir("mm-unpooled-");
  try {
    const nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: "unpooled_new",
          refresh_token: "unpooled_ref_new",
          expires_in: 3600,
          token_type: "Bearer",
        }),
      }),
    });
    mgr.addOrUpdateAccount({
      label: "ActivePooled",
      region: "en",
      authMode: "oauth",
      accessToken: "active_tok",
      refreshToken: "active_ref",
      expiresAtMs: nowMs + 7_200_000,
      inPool: true,
      setActive: true,
    });
    fs.writeFileSync(
      tmp.authPath,
      JSON.stringify({ accessToken: "active_tok", refreshToken: "active_ref", expiresAtMs: nowMs + 7_200_000 })
    );
    const unpooled = mgr.addOrUpdateAccount({
      label: "Unpooled",
      region: "en",
      authMode: "oauth",
      accessToken: "old_unpooled",
      refreshToken: "old_unpooled_ref",
      expiresAtMs: nowMs + 60_000,
      inPool: false,
    });
    await mgr.refreshExpiringAccounts("en", 3_600_000);
    const legacy = JSON.parse(fs.readFileSync(tmp.authPath, "utf8"));
    assert.equal(legacy.accessToken, "active_tok");
    const updatedUnpooled = mgr.exportAccountsBundle().accounts.find((a) => a.id === unpooled.id);
    assert.equal(updatedUnpooled.accessToken, "unpooled_new");
  } finally {
    tmp.cleanup();
  }
});

test("refreshMinimaxOAuthToken treats HTTP 200 error body without access_token as error code", async () => {
  await assert.rejects(
    () =>
      personaMod.refreshMinimaxOAuthToken({
        region: "en",
        refreshToken: "bad_ref",
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          json: async () => ({ error: "invalid_grant", error_description: "revoked" }),
        }),
      }),
    (err) => err.code === "invalid_grant" && err.statusCode === 400
  );
});

// Loop 4: Cooldown state machine, inPool failover, authExpired stickiness, and getPoolStatus
test("markAccountCooldown does not let lower-severity cooldown mask auth_expired", () => {
  const tmp = makeTmpDir("mm-sticky-auth-");
  try {
    const nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    const a1 = mgr.addOrUpdateAccount({
      label: "Dead",
      region: "en",
      authMode: "oauth",
      accessToken: "dead_tok",
      refreshToken: "dead_ref",
      expiresAtMs: nowMs - 10_000,
      setActive: true,
    });
    mgr.markAccountCooldown(a1.id, 60 * 60_000, { reason: "auth_expired", detail: "invalid_grant" });
    mgr.markAccountCooldown(a1.id, 10_000, { reason: "tpm_limit" });
    mgr.markAccountCooldown(a1.id, 30 * 60_000, { reason: "quota_exhausted" });
    const s = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(s.authExpired, true);
    assert.equal(s.cooldownReason, "auth_expired");
    assert.ok(s.cooldownUntilMs - nowMs >= 60 * 60_000);
  } finally {
    tmp.cleanup();
  }
});

test("markAccountCooldown respects Retry-After up to 60s for rate_limit while capping tpm_limit at 15s", () => {
  const tmp = makeTmpDir("mm-rl-cap-");
  try {
    const nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    const a1 = mgr.addOrUpdateAccount({
      label: "A1",
      region: "en",
      authMode: "oauth",
      accessToken: "tok_1",
      refreshToken: "ref_1",
      expiresAtMs: nowMs + 3_600_000,
      setActive: true,
    });
    const a2 = mgr.addOrUpdateAccount({
      label: "A2",
      region: "en",
      authMode: "oauth",
      accessToken: "tok_2",
      refreshToken: "ref_2",
      expiresAtMs: nowMs + 3_600_000,
    });
    mgr.markAccountCooldown(a1.id, 45_000, { reason: "rate_limit" });
    mgr.markAccountCooldown(a2.id, 45_000, { reason: "tpm_limit" });
    const accts = mgr.listAccounts("en").accounts;
    assert.equal(accts.find((a) => a.id === a1.id).cooldownUntilMs - nowMs, 45_000);
    assert.equal(accts.find((a) => a.id === a2.id).cooldownUntilMs - nowMs, 15_000);
  } finally {
    tmp.cleanup();
  }
});

test("setAccountInPool advances activeId to healthy non-expired pooled account", () => {
  const tmp = makeTmpDir("mm-inpool-");
  try {
    const nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    const a1 = mgr.addOrUpdateAccount({
      label: "Active",
      region: "en",
      authMode: "oauth",
      accessToken: "t1",
      refreshToken: "r1",
      expiresAtMs: nowMs + 3_600_000,
      setActive: true,
    });
    const aDead = mgr.addOrUpdateAccount({
      label: "Dead",
      region: "en",
      authMode: "oauth",
      accessToken: "t2",
      refreshToken: "r2",
      expiresAtMs: nowMs + 3_600_000,
    });
    mgr.markAccountCooldown(aDead.id, 60 * 60_000, { reason: "auth_expired" });
    const aGood = mgr.addOrUpdateAccount({
      label: "Good",
      region: "en",
      authMode: "oauth",
      accessToken: "t3",
      refreshToken: "r3",
      expiresAtMs: nowMs + 3_600_000,
    });
    const after = mgr.setAccountInPool(a1.id, false);
    assert.equal(after.activeAccountId, aGood.id);
  } finally {
    tmp.cleanup();
  }
});

test("getPoolStatus reports auth_expired after cooldown lapses and no_pooled_accounts when empty", () => {
  const tmp = makeTmpDir("mm-poolstat-");
  try {
    let nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    assert.equal(mgr.getPoolStatus("en").reason, "no_pooled_accounts");

    const a1 = mgr.addOrUpdateAccount({
      label: "DeadNoQuota",
      region: "en",
      authMode: "oauth",
      accessToken: "t1",
      refreshToken: "r1",
      expiresAtMs: nowMs - 1_000,
      setActive: true,
    });
    mgr.markAccountCooldown(a1.id, 60 * 60_000, { reason: "auth_expired" });
    nowMs += 2 * 60 * 60_000;
    const status = mgr.getPoolStatus("en");
    assert.equal(status.readyCount, 0);
    assert.equal(status.authExpiredCount, 1);
    assert.equal(status.reason, "auth_expired");
  } finally {
    tmp.cleanup();
  }
});

// Loop 5: TTFB timeout, stream idle timeout, transient 5xx/ECONNRESET retry, retry error propagation
test("handleMinimaxProxyRequest retries once uncompressed on ECONNRESET and succeeds", async () => {
  const calls = [];
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_reset",
    forceGzip: true,
    transientRetryDelayMs: 5,
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) => {
      calls.push({ headers: opts.headers, isBuf: Buffer.isBuffer(opts.body) });
      if (calls.length === 1) {
        throw Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" });
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "msg_1",
          model: "MiniMax-M4",
          content: [{ type: "text", text: "recovered" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 5, output_tokens: 2 },
        }),
      };
    },
  });
  assert.equal(calls.length, 2);
  assert.equal(calls[0].headers["Content-Encoding"], "gzip");
  assert.equal(calls[1].headers["Content-Encoding"], undefined);
  assert.equal(calls[1].headers.Connection, "close");
  assert.equal(result.statusCode, 200);
  assert.equal(res.statusCode, 200);
});

test("handleMinimaxProxyRequest retries once on transient HTTP 503 and succeeds", async () => {
  let count = 0;
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_503",
    transientRetryDelayMs: 5,
    res,
    usageLogPath: null,
    fetchImpl: async () => {
      count += 1;
      if (count === 1) {
        return {
          ok: false,
          status: 503,
          headers: { get: () => "" },
          text: async () => "service unavailable",
        };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "msg_2",
          model: "MiniMax-M4",
          content: [{ type: "text", text: "ok" }],
          stop_reason: "end_turn",
          usage: { input_tokens: 4, output_tokens: 1 },
        }),
      };
    },
  });
  assert.equal(count, 2);
  assert.equal(result.statusCode, 200);
});

test("handleMinimaxProxyRequest enforces TTFB timeout and returns 504 network_error", async () => {
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_ttfb",
    requestTimeoutMs: 40,
    maxTransientRetries: 0,
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) =>
      new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      }),
  });
  assert.equal(result.statusCode, 504);
  assert.equal(result.retryable, true);
  assert.equal(result.networkError, true);
  assert.equal(result.errorKind, "network_error");
  assert.equal(res.statusCode, 504);
});

test("handleMinimaxProxyRequest enforces SSE streamIdleTimeoutMs and reports wroteAnyData", async () => {
  const res = makeMockRes();
  const stream = new ReadableStream({
    start() {
      // intentionally hang with no chunks
    },
  });
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_idle",
    streamIdleTimeoutMs: 40,
    res,
    usageLogPath: null,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      headers: { get: () => "text/event-stream" },
      body: stream,
    }),
  });
  assert.equal(result.statusCode, 500);
  assert.equal(result.wroteAnyData, false);
  assert.match(String(result.streamError), /idle timeout/i);
});

test("handleMinimaxProxyRequest surfaces network error during 2013/context retry instead of stale 400", async () => {
  let n = 0;
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_retry_err",
    res,
    usageLogPath: null,
    fetchImpl: async () => {
      n += 1;
      if (n === 1) {
        return {
          ok: false,
          status: 400,
          headers: { get: () => "" },
          text: async () => "invalid params, context window exceeds limit (2013)",
        };
      }
      throw Object.assign(new Error("socket hang up"), { code: "ECONNRESET" });
    },
  });
  assert.equal(result.statusCode, 502);
  assert.equal(result.networkError, true);
  assert.equal(result.errorKind, "network_error");
  assert.equal(result.retryable, true);
});

// Loop 6: authMode routing guard, 2013 structural hardening, and timeout propagation
test("handleMinimaxProxyRequest does not fall through to OpenAI apiKey when authMode is oauth without accessToken", async () => {
  let called = false;
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "",
    apiKey: "should_not_be_used",
    res,
    skipWriteOnStatus: [401],
    usageLogPath: null,
    fetchImpl: async () => {
      called = true;
      return { ok: true, status: 200, json: async () => ({}) };
    },
  });
  assert.equal(called, false);
  assert.equal(result.statusCode, 401);
  assert.equal(result.retryable, true);
  assert.equal(result.errorKind, "auth_error");
  assert.equal(result.errorCode, "missing_access_token");
  assert.equal(res.headersSent, false);
});

test("sanitizeUpstreamBodyFor2013 enforces non-empty user-leading messages, valid max_tokens, and drops non-stream stream_options", () => {
  const anth = personaMod.sanitizeUpstreamBodyFor2013(
    {
      model: "MiniMax-M4",
      max_tokens: 0,
      thinking: { type: "adaptive" },
      messages: [{ role: "assistant", content: [{ type: "text", text: "hi" }] }],
    },
    "anthropic"
  );
  assert.equal(anth.max_tokens, 4096);
  assert.equal(anth.thinking, undefined);
  assert.equal(anth.messages[0].role, "user");

  const oai = personaMod.sanitizeUpstreamBodyFor2013(
    {
      model: "MiniMax-M4",
      stream: false,
      stream_options: { include_usage: true },
      max_tokens: -5,
      messages: [],
    },
    "openai"
  );
  assert.equal(oai.max_tokens, 4096);
  assert.equal(oai.stream_options, undefined);
  assert.equal(oai.messages.length, 1);
  assert.equal(oai.messages[0].role, "user");
});

test("handleMinimaxProxyRequest times out hung ALB 400 retry instead of stalling forever", async () => {
  let n = 0;
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_alb_to",
    requestTimeoutMs: 40,
    maxTransientRetries: 0,
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) => {
      n += 1;
      if (n === 1) {
        return {
          ok: false,
          status: 400,
          headers: { get: () => "" },
          text: async () => "<html><head><title>400 Bad Request</title></head><center>ALB</center></html>",
        };
      }
      return new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    },
  });
  assert.equal(n, 2);
  assert.equal(result.statusCode, 504);
  assert.equal(result.networkError, true);
  assert.equal(result.errorKind, "network_error");
  assert.equal(result.retryable, true);
});

// Loop 7: Concurrent OAuth refresh coalescing and mixed 3-account failover stress test
test("concurrent getCandidateAccounts calls coalesce single-use OAuth refresh to one upstream call", async () => {
  const tmp = makeTmpDir("mm-coalesce-");
  try {
    const nowMs = Date.now();
    let refreshCalls = 0;
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
      fetchImpl: async () => {
        refreshCalls += 1;
        await new Promise((r) => setTimeout(r, 30));
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: "coalesced_tok",
            refresh_token: "coalesced_ref",
            expires_in: 3600,
            token_type: "Bearer",
          }),
        };
      },
    });
    mgr.addOrUpdateAccount({
      label: "Coalesced",
      region: "en",
      authMode: "oauth",
      accessToken: "stale_tok",
      refreshToken: "single_ref",
      expiresAtMs: nowMs - 5_000,
      setActive: true,
    });
    const results = await Promise.all([
      mgr.getCandidateAccounts("en"),
      mgr.getCandidateAccounts("en"),
      mgr.getCandidateAccounts("en"),
      mgr.getCandidateAccounts("en"),
      mgr.getCandidateAccounts("en"),
    ]);
    assert.equal(refreshCalls, 1);
    for (const r of results) {
      assert.equal(r.length, 1);
      assert.equal(r[0].accessToken, "coalesced_tok");
    }
  } finally {
    tmp.cleanup();
  }
});

test("mixed pool rotates cleanly across auth_expired, 2056 quota_exhausted, 1039 tpm_limit, and healthy account", async () => {
  const tmp = makeTmpDir("mm-mixed-pool-");
  try {
    let nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    const aDead = mgr.addOrUpdateAccount({
      label: "Dead",
      region: "en",
      authMode: "oauth",
      accessToken: "dead",
      refreshToken: "dead_ref",
      expiresAtMs: nowMs - 1_000,
      setActive: true,
    });
    const aQuota = mgr.addOrUpdateAccount({
      label: "Quota",
      region: "en",
      authMode: "oauth",
      accessToken: "quota",
      refreshToken: "quota_ref",
      expiresAtMs: nowMs + 3_600_000,
    });
    const aTpm = mgr.addOrUpdateAccount({
      label: "Tpm",
      region: "en",
      authMode: "oauth",
      accessToken: "tpm",
      refreshToken: "tpm_ref",
      expiresAtMs: nowMs + 3_600_000,
    });
    const aOk = mgr.addOrUpdateAccount({
      label: "Ok",
      region: "en",
      authMode: "oauth",
      accessToken: "ok",
      refreshToken: "ok_ref",
      expiresAtMs: nowMs + 3_600_000,
    });
    const aUnpooled = mgr.addOrUpdateAccount({
      label: "Unpooled",
      region: "en",
      authMode: "oauth",
      accessToken: "unpooled",
      refreshToken: "unpooled_ref",
      expiresAtMs: nowMs + 3_600_000,
      inPool: false,
    });

    mgr.markAccountCooldown(aDead.id, 60 * 60_000, { reason: "auth_expired" });
    assert.equal(mgr.listAccounts("en").activeAccountId, aQuota.id);

    mgr.markAccountCooldown(aQuota.id, 30 * 60_000, { reason: "quota_exhausted" });
    assert.equal(mgr.listAccounts("en").activeAccountId, aTpm.id);

    mgr.markAccountCooldown(aTpm.id, 12_000, { reason: "tpm_limit" });
    assert.equal(mgr.listAccounts("en").activeAccountId, aOk.id);

    const cands = await mgr.getCandidateAccounts("en");
    assert.deepEqual(cands.map((c) => c.id), [aOk.id]);
    assert.equal(cands.some((c) => c.id === aUnpooled.id), false);

    // Lower-severity mark cannot mask aDead's auth_expired status.
    mgr.markAccountCooldown(aDead.id, 10_000, { reason: "tpm_limit" });
    assert.equal(mgr.listAccounts("en").accounts.find((a) => a.id === aDead.id).cooldownReason, "auth_expired");

    // After TPM window lapses, both aOk (active) and aTpm are eligible.
    nowMs += 13_000;
    const candsAfter = await mgr.getCandidateAccounts("en");
    assert.deepEqual(candsAfter.map((c) => c.id), [aOk.id, aTpm.id]);
  } finally {
    tmp.cleanup();
  }
});

test("handleMinimaxProxyRequest handles mixed 502 + WAF 405 timeout uniformly as 504 network_error", async () => {
  let n = 0;
  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify(simpleGeminiBody()),
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_waf_to",
    requestTimeoutMs: 40,
    maxTransientRetries: 0,
    enableWafStageCache: false,
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) => {
      n += 1;
      if (n === 1) {
        return {
          ok: false,
          status: 405,
          headers: { get: () => "" },
          text: async () => "<!doctype html><html><body>errors.aliyun.com</body></html>",
        };
      }
      return new Promise((_resolve, reject) => {
        opts.signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })));
      });
    },
  });
  assert.equal(n, 2);
  assert.equal(result.statusCode, 504);
  assert.equal(result.errorKind, "network_error");
  assert.equal(result.retryable, true);
});
