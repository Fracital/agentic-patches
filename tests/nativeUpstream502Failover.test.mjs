import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  SHORT_RATE_LIMIT_MAX_RETRIES,
  NATIVE_UNHEALTHY_COOLDOWN_MS,
  NATIVE_NETWORK_BACKOFF_BASE_MS,
  NATIVE_NETWORK_BACKOFF_MAX_MS,
  DEFAULT_NATIVE_UPSTREAM_TIMEOUT_MS,
  GENERATE_NATIVE_UPSTREAM_BASE_TIMEOUT_MS,
  MAX_NATIVE_UPSTREAM_TIMEOUT_MS,
  NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS,
  NATIVE_HTTP_AGENT,
  NATIVE_HTTPS_AGENT,
  computeNativeNetworkBackoffMs,
  computeNativeUpstreamTimeoutMs,
} = require("../patches/antigravity/accountProxy.js");

function createIsolatedEnv(profileSpecs = ["acct-a", "acct-b", "acct-c"]) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-native-502-"));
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

function makeGenerateReq(model = "gemini-4-neon-medium") {
  const bodyObj = {
    model,
    request: {
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
    },
  };
  const body = Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Object.assign(Readable.from([body]), {
    method: "POST",
    url: `/v1internal:streamGenerateContent?alt=sse`,
    headers: {
      "content-type": "application/json",
      "x-agy-conversation-id": "conv-502-test",
    },
  });
  return { req, body };
}

test("socket hang up marks account unhealthy, backs off, and fails over to a different account", async () => {
  const env = createIsolatedEnv(["acct-a", "acct-b", "acct-c"]);
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    mgr.activeProfileOverride = "acct-a";
    mgr.autoSwitch = true;

    const triedAccounts = [];
    const backoffWaits = [];
    mgr.waitWithDisconnectAbort = async (_res, ms) => {
      backoffWaits.push(ms);
      return true;
    };
    mgr.forwardOnce = async (_base, _req, _body, accessToken) => {
      const account = accessToken.replace(/^tok-/, "");
      triedAccounts.push(account);
      if (account === "acct-a") {
        return { networkError: "socket hang up" };
      }
      if (account === "acct-b") {
        return { networkError: "Upstream timeout" };
      }
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialRawBuffer: Buffer.from(JSON.stringify({ ok: true, account }), "utf8"),
        initialDecodedText: JSON.stringify({ ok: true, account }),
        stream: null,
        abort() {},
      };
    };

    const { req } = makeGenerateReq();
    const res = makeMockRes();
    await mgr.handleProxyRequest("https://daily-cloudcode-pa.googleapis.com", req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(triedAccounts, ["acct-a", "acct-b", "acct-c"]);
    assert.ok(mgr.getCooldownUntil("acct-a") > Date.now(), "acct-a should be marked unhealthy");
    assert.ok(mgr.getCooldownUntil("acct-b") > Date.now(), "acct-b should be marked unhealthy");
    assert.equal(mgr.getCooldownUntil("acct-c"), 0, "acct-c succeeded and should stay healthy");

    // Backoff grows across consecutive network failures
    assert.deepEqual(backoffWaits, [
      computeNativeNetworkBackoffMs(0),
      computeNativeNetworkBackoffMs(1),
    ]);
    assert.ok(backoffWaits[1] > backoffWaits[0]);

    // Subsequent candidate selection skips unhealthy acct-a and acct-b
    const nextOrder = mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium");
    assert.equal(nextOrder[0], "acct-c");

    // Debug errors carry the real failing accounts with UPSTREAM_NETWORK_ERROR and no empty-account HTTP_502
    const errs = mgr.getDebugErrors({ conversationId: "conv-502-test" });
    assert.equal(errs.length, 2);
    assert.equal(errs[0].account, "acct-b");
    assert.equal(errs[0].code, "UPSTREAM_NETWORK_ERROR");
    assert.equal(errs[1].account, "acct-a");
    assert.equal(errs[1].code, "UPSTREAM_NETWORK_ERROR");
  } finally {
    env.restore();
  }
});

test("single-account upstream timeout retries same account and model with bounded backoff, no cooldown, and truthful 502 error body", async () => {
  const env = createIsolatedEnv(["acct-only"]);
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    mgr.activeProfileOverride = "acct-only";
    mgr.autoSwitch = true;

    const backoffWaits = [];
    let forwardCalls = 0;
    mgr.waitWithDisconnectAbort = async (_res, ms) => {
      backoffWaits.push(ms);
      return true;
    };
    mgr.forwardOnce = async () => {
      forwardCalls += 1;
      return {
        networkError: "Upstream timeout after 5012ms (limit 240000ms, stage=connect, host=daily-cloudcode-pa.googleapis.com)",
        networkDiag: {
          stage: "connect",
          host: "daily-cloudcode-pa.googleapis.com",
          path: "/v1internal:streamGenerateContent",
          method: "POST",
          timeoutMs: 240000,
          elapsedMs: 5012,
          reqBodyBytes: 128,
          errorCode: "ETIMEDOUT",
        },
      };
    };

    const { req } = makeGenerateReq("gemini-4-hydrogen-medium");
    const res = makeMockRes();
    await mgr.handleProxyRequest("https://daily-cloudcode-pa.googleapis.com", req, res);

    assert.equal(res.statusCode, 502);
    assert.equal(forwardCalls, SHORT_RATE_LIMIT_MAX_RETRIES + 1, "must retry same account up to SHORT_RATE_LIMIT_MAX_RETRIES");
    assert.equal(backoffWaits.length, SHORT_RATE_LIMIT_MAX_RETRIES);
    assert.equal(mgr.getCooldownUntil("acct-only"), 0, "transient single-account timeout must not set account cooldown");
    assert.equal(
      mgr.getModelCooldownUntil("acct-only", "gemini-4-hydrogen-medium"),
      0,
      "transient single-account timeout must not set model cooldown"
    );

    const payload = res.json();
    assert.equal(payload.code, "UPSTREAM_NETWORK_ERROR");
    assert.equal(payload.account, "acct-only");
    assert.equal(payload.model, "gemini-4-hydrogen-medium");
    assert.equal(payload.attempts, SHORT_RATE_LIMIT_MAX_RETRIES + 1);
    assert.equal(payload.diag?.host, "daily-cloudcode-pa.googleapis.com");
    assert.equal(payload.diag?.stage, "connect");
    assert.equal(payload.diag?.elapsedMs, 5012);
    assert.ok(payload.error.includes("Upstream timeout"));

    const errs = mgr.getDebugErrors({ conversationId: "conv-502-test" });
    assert.equal(errs.length, SHORT_RATE_LIMIT_MAX_RETRIES + 1);
    assert.equal(errs[0].phase, "fatal");
    assert.equal(errs[0].code, "UPSTREAM_NETWORK_ERROR");
    assert.equal(errs[0].account, "acct-only");
    assert.equal(errs[0].diag?.host, "daily-cloudcode-pa.googleapis.com");
    assert.equal(errs[1].phase, "retry");
    assert.equal(errs[2].phase, "retry");
    assert.ok(res.headers["X-Agy-Debug-Error-Id"], "response should include debug error id header");
  } finally {
    env.restore();
  }
});

test("single-account transient upstream timeout recovers on retry with same account and model", async () => {
  const env = createIsolatedEnv(["acct-only"]);
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    mgr.activeProfileOverride = "acct-only";
    mgr.autoSwitch = true;

    const backoffWaits = [];
    let calls = 0;
    mgr.waitWithDisconnectAbort = async (_res, ms) => {
      backoffWaits.push(ms);
      return true;
    };
    mgr.forwardOnce = async () => {
      calls += 1;
      if (calls === 1) {
        return {
          networkError: "Upstream timeout after 6000ms (limit 240000ms, stage=connect, host=daily-cloudcode-pa.googleapis.com)",
          networkDiag: { stage: "connect", host: "daily-cloudcode-pa.googleapis.com", elapsedMs: 6000, timeoutMs: 240000 },
        };
      }
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialRawBuffer: Buffer.from(JSON.stringify({ candidates: [{ content: { parts: [{ text: "recovered" }] } }] }), "utf8"),
        initialDecodedText: '{"candidates":[{"content":{"parts":[{"text":"recovered"}]}}]}',
        stream: null,
        abort() {},
      };
    };

    const { req } = makeGenerateReq("gemini-4-hydrogen-medium");
    const res = makeMockRes();
    await mgr.handleProxyRequest("https://daily-cloudcode-pa.googleapis.com", req, res);

    assert.equal(res.statusCode, 200);
    assert.equal(calls, 2);
    assert.equal(backoffWaits.length, 1);
    assert.equal(mgr.getCooldownUntil("acct-only"), 0);
    assert.ok(res.text().includes("recovered"));
  } finally {
    env.restore();
  }
});

test("single-account empty HTTP 502 retries same account and synthesizes truthful error body when exhausted", async () => {
  const env = createIsolatedEnv(["acct-only"]);
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    mgr.activeProfileOverride = "acct-only";
    mgr.autoSwitch = true;

    let calls = 0;
    mgr.waitWithDisconnectAbort = async () => true;
    mgr.forwardOnce = async () => {
      calls += 1;
      return {
        statusCode: 502,
        headers: { "content-type": "text/plain" },
        initialRawBuffer: Buffer.alloc(0),
        initialDecodedText: "",
        stream: null,
        upstreamHost: "daily-cloudcode-pa.googleapis.com",
        elapsedMs: 320,
        abort() {},
      };
    };

    const { req } = makeGenerateReq("gemini-4-hydrogen-medium");
    const res = makeMockRes();
    await mgr.handleProxyRequest("https://daily-cloudcode-pa.googleapis.com", req, res);

    assert.equal(res.statusCode, 502);
    assert.equal(calls, SHORT_RATE_LIMIT_MAX_RETRIES + 1);
    const payload = res.json();
    assert.equal(payload.code, "HTTP_502");
    assert.equal(payload.account, "acct-only");
    assert.equal(payload.diag?.host, "daily-cloudcode-pa.googleapis.com");
    assert.equal(payload.diag?.elapsedMs, 320);
  } finally {
    env.restore();
  }
});

test("dedicated native upstream agents disable Node v24 globalAgent 5s timeout cliff", () => {
  assert.equal(NATIVE_HTTP_AGENT.keepAlive, false);
  assert.equal(NATIVE_HTTP_AGENT.options.timeout, undefined);
  assert.equal(NATIVE_HTTPS_AGENT.keepAlive, true);
  assert.equal(NATIVE_HTTPS_AGENT.options.timeout, NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS);
  assert.ok(NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS >= 30_000);
});

test("forwardOnce real timeout populates connectTimeoutMs, timeoutMs, stage, host, and elapsedMs in diag", async () => {
  const hangingServer = http.createServer((_req, _res) => {
    // Intentionally never respond so forwardOnce hits its explicit timeout.
  });
  await new Promise((resolve) => hangingServer.listen(0, "127.0.0.1", resolve));
  try {
    const port = hangingServer.address().port;
    const mgr = new AccountProxyManager({ port: 0 });
    const result = await mgr.forwardOnce(
      `http://127.0.0.1:${port}`,
      { url: "/v1internal:streamGenerateContent?alt=sse", method: "POST", headers: {} },
      Buffer.from('{"model":"gemini-4-neon-medium"}', "utf8"),
      "tok-test",
      { timeoutMs: 80 }
    );
    assert.ok(result.networkError && result.networkError.includes("Upstream timeout"));
    assert.ok(result.networkError.includes(`127.0.0.1:${port}`));
    assert.equal(result.networkDiag?.host, `127.0.0.1:${port}`);
    assert.equal(result.networkDiag?.timeoutMs, 80);
    assert.equal(result.networkDiag?.connectTimeoutMs, 80);
    assert.ok(result.networkDiag?.stage === "headers" || result.networkDiag?.stage === "connect");
    assert.ok(Number.isFinite(result.networkDiag?.elapsedMs) && result.networkDiag.elapsedMs >= 60);
  } finally {
    hangingServer.closeAllConnections?.();
    await new Promise((resolve) => hangingServer.close(resolve));
  }
});

test("forwardOnce rejects empty HTTP 200 generate response as retryable network error instead of returning an empty model turn", async () => {
  const env = createIsolatedEnv(["acct-only"]);
  let reqCount = 0;
  const server = http.createServer((_req, res) => {
    reqCount += 1;
    if (reqCount === 1) {
      res.writeHead(200, { "content-type": "text/event-stream" });
      res.end();
      return;
    }
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.end('data: {"response":{"candidates":[{"content":{"role":"model","parts":[{"text":"real-output"}]}}]}}\n\n');
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const port = server.address().port;
    const mgr = new AccountProxyManager({ port: 0 });
    mgr.activeProfileOverride = "acct-only";
    mgr.autoSwitch = true;
    mgr.waitWithDisconnectAbort = async () => true;

    const { req } = makeGenerateReq("gemini-4-neon-medium");
    const res = makeMockRes();
    await mgr.handleProxyRequest(`http://127.0.0.1:${port}`, req, res);

    assert.equal(reqCount, 2, "empty 200 SSE response should be retried");
    assert.equal(res.statusCode, 200);
    assert.ok(res.text().includes("real-output"), "retry should deliver real model text");
  } finally {
    server.close();
    env.restore();
  }
});

test("unconfigured-host passthrough network error returns full structured diag envelope matching multi-account path", async () => {
  const env = createIsolatedEnv([]);
  const hangingServer = http.createServer((_req, _res) => {});
  await new Promise((resolve) => hangingServer.listen(0, "127.0.0.1", resolve));
  try {
    const port = hangingServer.address().port;
    const mgr = new AccountProxyManager({ port: 0 });
    const origForward = mgr.forwardOnce.bind(mgr);
    mgr.forwardOnce = (base, req, body, tok, opts = {}) => origForward(base, req, body, tok, { ...opts, timeoutMs: 80 });

    const { req } = makeGenerateReq("gemini-4-neon-medium");
    const res = makeMockRes();
    await mgr.handleProxyRequest(`http://127.0.0.1:${port}`, req, res);

    assert.equal(res.statusCode, 502);
    const payload = res.json();
    assert.equal(payload.code, "UPSTREAM_NETWORK_ERROR");
    assert.equal(payload.model, "gemini-4-neon-medium");
    assert.equal(payload.attempts, 1);
    assert.equal(payload.diag?.host, `127.0.0.1:${port}`);
    assert.equal(payload.diag?.timeoutMs, 80);
    assert.equal(payload.diag?.connectTimeoutMs, 80);
    assert.ok(Number.isFinite(payload.diag?.elapsedMs));

    const errs = mgr.getDebugErrors({ conversationId: "conv-502-test" });
    assert.equal(errs.length, 1);
    assert.equal(errs[0].diag?.host, `127.0.0.1:${port}`);
    assert.equal(errs[0].diag?.timeoutMs, 80);
  } finally {
    hangingServer.closeAllConnections?.();
    await new Promise((resolve) => hangingServer.close(resolve));
    env.restore();
  }
});

test("commitUpstreamResponse JSON swarm-clamp streaming branch destroys downstream on mid-stream abort instead of clean EOF", async () => {
  const env = createIsolatedEnv(["acct-only"]);
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    const upstreamStream = new Readable({ read() {} });
    let destroyErr = null;
    let endedCleanly = false;
    const res = makeMockRes();
    res.end = () => {
      endedCleanly = true;
      res.writableEnded = true;
    };
    res.destroy = (err) => {
      destroyErr = err || new Error("destroyed");
      res.destroyed = true;
    };

    mgr.commitUpstreamResponse(
      res,
      {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialRawBuffer: Buffer.from('{"candidates":[', "utf8"),
        initialDecodedText: '{"candidates":[',
        stream: upstreamStream,
        abort() {},
      },
      { clampSwarmFanout: true }
    );

    upstreamStream.emit("error", new Error("upstream reset mid-json"));
    assert.equal(endedCleanly, false, "must not call res.end() on mid-stream JSON error");
    assert.ok(destroyErr && /upstream reset mid-json/.test(destroyErr.message));
  } finally {
    env.restore();
  }
});

test("upstream HTTP 502 marks account unhealthy, backs off, and fails over to next healthy account", async () => {
  const env = createIsolatedEnv(["acct-a", "acct-b"]);
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    mgr.activeProfileOverride = "acct-a";
    mgr.autoSwitch = true;

    const triedAccounts = [];
    const backoffWaits = [];
    mgr.waitWithDisconnectAbort = async (_res, ms) => {
      backoffWaits.push(ms);
      return true;
    };
    mgr.forwardOnce = async (_base, _req, _body, accessToken) => {
      const account = accessToken.replace(/^tok-/, "");
      triedAccounts.push(account);
      if (account === "acct-a") {
        return {
          statusCode: 502,
          headers: { "content-type": "application/json" },
          initialRawBuffer: Buffer.from('{"error":"bad gateway"}', "utf8"),
          initialDecodedText: '{"error":"bad gateway"}',
          stream: null,
          abort() {},
        };
      }
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialRawBuffer: Buffer.from('{"ok":true}', "utf8"),
        initialDecodedText: '{"ok":true}',
        stream: null,
        abort() {},
      };
    };

    const { req } = makeGenerateReq();
    const res = makeMockRes();
    await mgr.handleProxyRequest("https://daily-cloudcode-pa.googleapis.com", req, res);

    assert.equal(res.statusCode, 200);
    assert.deepEqual(triedAccounts, ["acct-a", "acct-b"]);
    assert.equal(backoffWaits.length, 1);
    assert.ok(mgr.getCooldownUntil("acct-a") >= Date.now() + NATIVE_UNHEALTHY_COOLDOWN_MS - 5000);

    const errs = mgr.getDebugErrors({ conversationId: "conv-502-test" });
    assert.equal(errs.length, 1);
    assert.equal(errs[0].code, "HTTP_502");
    assert.equal(errs[0].account, "acct-a");
    assert.equal(errs[0].phase, "retry");
  } finally {
    env.restore();
  }
});

test("native network backoff grows exponentially and respects cap", () => {
  assert.equal(computeNativeNetworkBackoffMs(0), NATIVE_NETWORK_BACKOFF_BASE_MS);
  assert.equal(computeNativeNetworkBackoffMs(1), NATIVE_NETWORK_BACKOFF_BASE_MS * 2);
  assert.equal(computeNativeNetworkBackoffMs(2), NATIVE_NETWORK_BACKOFF_BASE_MS * 4);
  assert.equal(computeNativeNetworkBackoffMs(10), NATIVE_NETWORK_BACKOFF_MAX_MS);
});

test("native upstream timeout scales for long prompts and respects hard cap", () => {
  assert.equal(
    computeNativeUpstreamTimeoutMs("/v1internal:fetchAvailableModels", 1024),
    DEFAULT_NATIVE_UPSTREAM_TIMEOUT_MS
  );
  const smallGen = computeNativeUpstreamTimeoutMs("/v1internal:streamGenerateContent?alt=sse", 1024);
  assert.ok(smallGen >= GENERATE_NATIVE_UPSTREAM_BASE_TIMEOUT_MS);
  const largeGen = computeNativeUpstreamTimeoutMs("/v1internal:streamGenerateContent", 1024 * 1024);
  assert.ok(largeGen > smallGen);
  assert.ok(largeGen < MAX_NATIVE_UPSTREAM_TIMEOUT_MS);
  const hugeGen = computeNativeUpstreamTimeoutMs("/v1internal:generateContent", 20 * 1024 * 1024);
  assert.equal(hugeGen, MAX_NATIVE_UPSTREAM_TIMEOUT_MS);
});
