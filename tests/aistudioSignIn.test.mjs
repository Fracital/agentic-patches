import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
const LIVE_JS_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/live.js");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-aistudio-signin-"));
}

test("createAiStudioProviderManager exposes honest manual_key browser login flow", () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const mgr = personaMod.createAiStudioProviderManager({ storePath });

    const started = mgr.startBrowserLogin();
    assert.equal(started.ok, true);
    assert.equal(started.status, "manual_key");
    assert.equal(started.mode, "manual_key");
    assert.equal(started.authUrl, "https://aistudio.google.com/app/apikey");
    assert.equal(started.verificationUri, "https://aistudio.google.com/app/apikey");
    assert.match(started.instructions, /aistudio\.google\.com\/app\/apikey/);

    const polledBefore = mgr.pollBrowserLogin();
    assert.equal(polledBefore.status, "manual_key");
    assert.equal(polledBefore.connected, false);
    assert.equal(polledBefore.accounts.length, 0);
    assert.deepEqual(polledBefore.catalog, []);

    const cancelled = mgr.cancelBrowserLogin();
    assert.equal(cancelled.status, "cancelled");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createAiStudioProviderManager stores API key with 0600 mode, deduplicates, and rejects empty key", () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const mgr = personaMod.createAiStudioProviderManager({ storePath });

    assert.throws(
      () => mgr.addApiKey({ label: "Empty", apiKey: "   " }),
      (err) => err.statusCode === 400 && /API key is required/i.test(err.message)
    );

    const first = mgr.addApiKey({ label: "Studio Primary", apiKey: "AIzaTestFixtureKey001", setActive: true });
    assert.equal(first.label, "Studio Primary");
    assert.equal(first.authMode, "api-key");
    assert.equal(first.hasToken, true);
    assert.equal(first.active, true);

    const mode = fs.statSync(storePath).mode & 0o777;
    assert.equal(mode, 0o600);

    const polledAfter = mgr.pollBrowserLogin();
    assert.equal(polledAfter.connected, true);
    assert.equal(polledAfter.activeAccountId, first.id);
    assert.equal(polledAfter.accounts.length, 1);

    // Re-adding the same key updates instead of duplicating.
    const dup = mgr.addApiKey({ label: "Studio Renamed", apiKey: "AIzaTestFixtureKey001", setActive: true });
    assert.equal(dup.id, first.id);
    assert.equal(mgr.listAccounts().accounts.length, 1);
    assert.equal(mgr.listAccounts().accounts[0].label, "Studio Renamed");

    mgr.removeAccount(first.id);
    assert.equal(mgr.listAccounts().connected, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createAiStudioProviderManager.refreshModels sends x-goog-api-key and filters generateContent models", async () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const seen = [];
    const stubFetch = async (url, opts) => {
      seen.push({ url, headers: opts?.headers || {} });
      return {
        ok: true,
        async json() {
          return {
            models: [
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                displayName: "Embedding",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          };
        },
      };
    };

    const mgr = personaMod.createAiStudioProviderManager({ storePath, fetchImpl: stubFetch });
    mgr.addApiKey({ label: "Studio 1", apiKey: "AIzaStubKeyForModels" });

    const catalog = await mgr.refreshModels();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://generativelanguage.googleapis.com/v1beta/models");
    assert.equal(seen[0].headers["x-goog-api-key"], "AIzaStubKeyForModels");
    assert.deepEqual(
      catalog.map((m) => m.id),
      ["gemini-2.5-pro"]
    );
    const activeAcct = mgr.listAccounts().accounts[0];
    mgr.removeAccount(activeAcct.id);
    assert.deepEqual(mgr.listAccounts().catalog, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live.js AI Studio sign-in launches Google OAuth browser flow, polls, handles cancel, and keeps manual key fallback", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /const AISTUDIO_API_KEYS_URL = "https:\/\/aistudio\.google\.com\/app\/apikey";/);
  assert.match(src, /aisLoginBtn\.textContent = "Sign in with Google";/);
  assert.match(src, /generativelanguage\.googleapis\.com/);
  assert.doesNotMatch(src, /daily-cloudcode-pa\.googleapis\.com/);
  assert.match(src, /const launchAiStudioBrowserFlow = async \(\) => \{/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-start", \{ method: "POST" \}\)/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-poll"/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-cancel"/);
  assert.match(src, /openExternalAuthUrl\(targetUrl\);/);
  assert.match(src, /aisLoginBtn\.addEventListener\("click", \(\) => \{\s*void launchAiStudioBrowserFlow\(\);/);
  assert.match(
    src,
    /aistudioBtn\.addEventListener\("click", \(\) => \{\s*const open = aistudioPanel\.style\.display === "flex";\s*collapseProviderPanels\(\);\s*if \(!open\) \{\s*aistudioPanel\.style\.display = "flex";\s*void launchAiStudioBrowserFlow\(\);/
  );
  assert.match(src, /aisKeyCancelBtn\.addEventListener\("click"/);
  assert.match(src, /Paste an AI Studio API key \(AIza\.\.\.\) first\./);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/add-key"/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/models", \{ method: "POST" \}\)/);
  assert.match(src, /aisKeySaveBtn\.disabled = false;\s*\}\s*\}\);/);
  assert.doesNotMatch(src, /activeDeviceFlow\s*=\s*"aistudio"|kind\s*===\s*"aistudio"/);
});

test("createAiStudioProviderManager OAuth mode stores token, fetches models from generativelanguage, and proxies with Bearer", async () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const seen = [];
    const stubFetch = async (url, opts) => {
      seen.push({ url, method: opts?.method, headers: opts?.headers || {}, body: opts?.body || "" });
      if (url.endsWith("/v1beta/models")) {
        return {
          ok: true,
          async json() {
            return {
              models: [
                {
                  name: "models/gemini-2.5-flash",
                  displayName: "Gemini 2.5 Flash",
                  inputTokenLimit: 1048576,
                  outputTokenLimit: 65536,
                  supportedGenerationMethods: ["generateContent", "countTokens"],
                },
                {
                  name: "models/text-embedding-004",
                  displayName: "Text Embedding 004",
                  supportedGenerationMethods: ["embedContent"],
                },
              ],
            };
          },
        };
      }
      return {
        ok: true,
        async json() {
          return {
            candidates: [{ content: { role: "model", parts: [{ text: "OK" }] }, finishReason: "STOP" }],
            usageMetadata: { promptTokenCount: 5, candidatesTokenCount: 1, totalTokenCount: 6 },
          };
        },
      };
    };

    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      fetchImpl: stubFetch,
      startOAuthSession: () => ({ ok: true, sessionId: "sid-1", state: "st-1", authUrl: "https://accounts.google.com/o/oauth2/v2/auth?state=st-1" }),
      pollOAuthSession: ({ state }) => ({ status: state === "st-1" ? "pending" : "expired" }),
      cancelOAuthSession: () => {},
    });

    const started = mgr.startBrowserLogin();
    assert.equal(started.ok, true);
    assert.equal(started.status, "oauth_browser");
    assert.equal(started.mode, "oauth_browser");
    assert.equal(started.backend, "generativelanguage");

    const acct = mgr.addOAuthAccount({
      email: "user@example.com",
      accessToken: "ya29.test-oauth-token",
      refreshToken: "1//test-refresh",
    });
    assert.equal(acct.authMode, "oauth");
    assert.equal(acct.backend, "generativelanguage");
    assert.equal(acct.email, "user@example.com");
    assert.equal(fs.statSync(storePath).mode & 0o777, 0o600);

    const catalog = await mgr.refreshModels();
    assert.deepEqual(
      catalog.map((m) => m.id),
      ["gemini-2.5-flash"]
    );
    assert.equal(seen[0].url, "https://generativelanguage.googleapis.com/v1beta/models");
    assert.equal(seen[0].method, "GET");
    assert.equal(seen[0].headers.Authorization, "Bearer ya29.test-oauth-token");

    let wroteBody = "";
    const fakeRes = {
      statusCode: 0,
      headersSent: false,
      writableEnded: false,
      writeHead(code) { this.statusCode = code; this.headersSent = true; },
      end(chunk) { wroteBody += String(chunk || ""); this.writableEnded = true; },
    };
    const proxyRes = await personaMod.handleAiStudioProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] })),
      persona: null,
      modelId: "gemini-2.5-flash",
      authMode: "oauth",
      accessToken: "ya29.test-oauth-token",
      res: fakeRes,
      fetchImpl: stubFetch,
    });
    assert.equal(proxyRes.statusCode, 200);
    assert.equal(seen[1].url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent");
    assert.equal(seen[1].headers.Authorization, "Bearer ya29.test-oauth-token");
    assert.equal(seen[1].headers["x-goog-api-key"], undefined);
    const sentPayload = JSON.parse(seen[1].body);
    assert.equal(sentPayload.contents[0].parts[0].text, "hi");
    assert.equal(sentPayload.request, undefined);
    const parsedOut = JSON.parse(wroteBody);
    assert.equal(parsedOut.response.candidates[0].content.parts[0].text, "OK");

    // Stream request uses streamGenerateContent?alt=sse on generativelanguage.googleapis.com
    const streamRes = {
      statusCode: 0,
      headersSent: false,
      writableEnded: false,
      chunks: [],
      writeHead(code) { this.statusCode = code; this.headersSent = true; },
      write(chunk) { this.chunks.push(String(chunk || "")); },
      end(chunk) { if (chunk) this.chunks.push(String(chunk)); this.writableEnded = true; },
    };
    const stubStreamFetch = async (url, opts) => {
      seen.push({ url, method: opts?.method, headers: opts?.headers || {}, body: opts?.body || "" });
      return {
        ok: true,
        async text() {
          return 'data: {"candidates":[{"content":{"role":"model","parts":[{"text":"hi"}]}}]}\n\n';
        },
      };
    };
    const sRes = await personaMod.handleAiStudioProxyRequest({
      reqUrl: "/v1internal:streamGenerateContent?alt=sse",
      reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] })),
      persona: null,
      modelId: "gemini-2.5-flash",
      authMode: "oauth",
      accessToken: "ya29.test-oauth-token",
      res: streamRes,
      fetchImpl: stubStreamFetch,
    });
    assert.equal(sRes.statusCode, 200);
    assert.equal(
      seen[2].url,
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:streamGenerateContent?alt=sse"
    );
    assert.equal(seen[2].headers.Authorization, "Bearer ya29.test-oauth-token");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("accountProxy wires /_agy/providers/aistudio/accounts/login-{start,poll,cancel}", async () => {
  const tmpDir = makeTempDir();
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevStateDir = process.env.AGY_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;
  process.env.AGY_STATE_DIR = tmpDir;

  const callRoute = async (routePath) => {
    const req = Readable.from([]);
    req.method = "POST";
    req.url = routePath;
    req.headers = {};
    req.socket = { remoteAddress: "127.0.0.1" };
    const chunks = [];
    const res = {
      statusCode: 0,
      headers: {},
      headersSent: false,
      writableEnded: false,
      writeHead(code, hdrs) {
        this.statusCode = code;
        this.headers = { ...this.headers, ...(hdrs || {}) };
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        this.writableEnded = true;
      },
      getJson() {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      },
    };
    await mgr.handleProvidersApiRequest(routePath, req, res, Buffer.alloc(0));
    return res;
  };

  let mgr;
  try {
    mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    const startRes = await callRoute("/_agy/providers/aistudio/accounts/login-start");
    assert.equal(startRes.statusCode, 200);
    const startJson = startRes.getJson();
    assert.equal(startJson.ok, true);
    assert.equal(startJson.status, "oauth_browser");
    assert.equal(startJson.mode, "oauth_browser");
    assert.equal(startJson.backend, "generativelanguage");
    assert.match(startJson.authUrl, /^https:\/\/accounts\.google\.com\/o\/oauth2\/v2\/auth\?/);
    assert.match(decodeURIComponent(startJson.authUrl), /generative-language/);
    assert.ok(startJson.state);

    const pollReq = Readable.from([Buffer.from(JSON.stringify({ state: startJson.state, sessionId: startJson.sessionId }))]);
    pollReq.method = "POST";
    pollReq.url = "/_agy/providers/aistudio/accounts/login-poll";
    pollReq.headers = { "content-type": "application/json" };
    pollReq.socket = { remoteAddress: "127.0.0.1" };
    const pollChunks = [];
    const pollResObj = {
      statusCode: 0,
      headers: {},
      headersSent: false,
      writableEnded: false,
      writeHead(code, hdrs) { this.statusCode = code; this.headers = { ...this.headers, ...(hdrs || {}) }; this.headersSent = true; },
      end(chunk) { if (chunk != null) pollChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk))); this.writableEnded = true; },
    };
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/aistudio/accounts/login-poll",
      pollReq,
      pollResObj,
      Buffer.from(JSON.stringify({ state: startJson.state, sessionId: startJson.sessionId }))
    );
    assert.equal(pollResObj.statusCode, 200);
    const pollJson = JSON.parse(Buffer.concat(pollChunks).toString("utf8"));
    assert.equal(pollJson.status, "pending");
    assert.equal(pollJson.connected, false);
    assert.deepEqual(pollJson.catalog, []);

    const cancelRes = await callRoute("/_agy/providers/aistudio/accounts/login-cancel");
    assert.equal(cancelRes.statusCode, 200);
    assert.equal(cancelRes.getJson().status, "cancelled");
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    if (prevStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startGoogleOAuthSession defaults to antigravity and persists pending sessions across manager restarts", () => {
  const tmpDir = makeTempDir();
  const prevStateDir = process.env.AGY_STATE_DIR;
  const prevCid = process.env.AGY_OAUTH_CLIENT_ID;
  const prevCsec = process.env.AGY_OAUTH_CLIENT_SECRET;
  process.env.AGY_STATE_DIR = tmpDir;
  process.env.AGY_OAUTH_CLIENT_ID = "1071006060591-testfixture.apps.googleusercontent.com";
  process.env.AGY_OAUTH_CLIENT_SECRET = "GOCSPX-testfixturesecret0000000000";
  try {
    const mgr1 = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    mgr1.port = 29413;
    const agyStarted = mgr1.startGoogleOAuthSession();
    assert.equal(agyStarted.ok, true);
    assert.equal(mgr1.findGoogleOAuthSession({ state: agyStarted.state }).purpose, "antigravity");
    assert.equal(agyStarted.redirectUri, "http://127.0.0.1:29413/oauth2callback");

    const aisStarted = mgr1.startGoogleOAuthSession({ purpose: "aistudio" });
    assert.equal(aisStarted.ok, true);
    assert.equal(mgr1.findGoogleOAuthSession({ state: aisStarted.state }).purpose, "aistudio");

    const sessionsFile = path.join(tmpDir, "google-oauth-sessions.json");
    assert.equal(fs.existsSync(sessionsFile), true);
    assert.equal(fs.statSync(sessionsFile).mode & 0o777, 0o600);

    // Simulate a proxy restart or second instance handling /oauth2callback.
    const mgr2 = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    const recoveredAgy = mgr2.findGoogleOAuthSession({ state: agyStarted.state });
    const recoveredAis = mgr2.findGoogleOAuthSession({ state: aisStarted.state });
    assert.ok(recoveredAgy);
    assert.equal(recoveredAgy.purpose, "antigravity");
    assert.equal(recoveredAgy.sessionId, agyStarted.sessionId);
    assert.ok(recoveredAis);
    assert.equal(recoveredAis.purpose, "aistudio");
    assert.equal(recoveredAis.sessionId, aisStarted.sessionId);
  } finally {
    if (prevStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateDir;
    if (prevCid === undefined) delete process.env.AGY_OAUTH_CLIENT_ID;
    else process.env.AGY_OAUTH_CLIENT_ID = prevCid;
    if (prevCsec === undefined) delete process.env.AGY_OAUTH_CLIENT_SECRET;
    else process.env.AGY_OAUTH_CLIENT_SECRET = prevCsec;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("completeGoogleOAuthCode uses httpRequest (not undefined httpsRequest) and completes aistudio OAuth", async () => {
  const accountProxySrc = fs.readFileSync(
    path.resolve(import.meta.dirname, "../patches/antigravity/accountProxy.js"),
    "utf8"
  );
  assert.doesNotMatch(accountProxySrc, /\bhttpsRequest\s*\(/);

  const tmpDir = makeTempDir();
  const prevStateDir = process.env.AGY_STATE_DIR;
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevCid = process.env.AGY_OAUTH_CLIENT_ID;
  const prevCsec = process.env.AGY_OAUTH_CLIENT_SECRET;
  process.env.AGY_STATE_DIR = tmpDir;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;
  process.env.AGY_OAUTH_CLIENT_ID = "1071006060591-testfixture.apps.googleusercontent.com";
  process.env.AGY_OAUTH_CLIENT_SECRET = "GOCSPX-testfixturesecret0000000000";
  try {
    const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    mgr.port = 29413;
    const started = mgr.startGoogleOAuthSession({ purpose: "aistudio" });
    const calls = [];
    const fakeHttp = async (url, opts) => {
      calls.push({ url, method: opts?.method || "GET", body: opts?.body || "" });
      if (url === "https://oauth2.googleapis.com/token") {
        return {
          statusCode: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({
            access_token: "ya29.fake-access",
            refresh_token: "1//fake-refresh",
            expires_in: 3600,
          })),
        };
      }
      if (url === "https://www.googleapis.com/oauth2/v2/userinfo") {
        return {
          statusCode: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ email: "fixture@example.com" })),
        };
      }
      if (url.endsWith("/v1internal:loadCodeAssist")) {
        return {
          statusCode: 200,
          headers: {},
          body: Buffer.from(JSON.stringify({ cloudaicompanionProject: "fixture-proj-123" })),
        };
      }
      throw new Error(`unexpected url: ${url}`);
    };
    const done = await mgr.completeGoogleOAuthCode({
      state: started.state,
      code: "4/0fake-auth-code",
      httpRequestImpl: fakeHttp,
    });
    assert.equal(done.ok, true);
    assert.equal(done.purpose, "aistudio");
    assert.equal(done.email, "fixture@example.com");
    assert.equal(done.backend, "generativelanguage");
    assert.equal(fs.existsSync(path.join(tmpDir, "proxy-state.json")), false);
    assert.equal(fs.existsSync(path.join(tmpDir, "profiles")), false);
    assert.match(accountProxySrc, /cbResult\?\.purpose === "aistudio"/);
    assert.match(accountProxySrc, /AI Studio account linked/);
    assert.match(accountProxySrc, /aisInitial\.connected && \(!Array\.isArray\(aisInitial\.catalog\) \|\| aisInitial\.catalog\.length === 0\)/);
    const liveSrc = fs.readFileSync(LIVE_JS_PATH, "utf8");
    assert.doesNotMatch(liveSrc, /\brefreshProvidersState\s*\(/);
    assert.doesNotMatch(liveSrc, /\brenderProvidersSection\s*\(/);
    assert.match(liveSrc, /if \(!cachedProvidersState\)\s*\{\s*void ensureProvidersStateLoaded\(\)\.then\(\(\) => enhanceOpenModelDropdown\(true\)\);/);
    assert.match(liveSrc, /cachedProvidersState\?\.aistudio\?\.connected === true/);
    assert.deepEqual(
      calls.map((c) => c.url),
      [
        "https://oauth2.googleapis.com/token",
        "https://www.googleapis.com/oauth2/v2/userinfo",
      ]
    );
    const saved = JSON.parse(fs.readFileSync(path.join(tmpDir, "google-oauth-sessions.json"), "utf8"));
    assert.equal(saved[started.state].status, "complete");
    assert.equal(saved[started.state].codeVerifier, "");
    assert.equal(saved[started.state].clientSecret, "");
    assert.equal(mgr.findGoogleOAuthSession({ state: started.state }).status, "complete");

    // Non-2xx token exchange surfaces Google's error and error_description.
    const startedErr = mgr.startGoogleOAuthSession({ purpose: "aistudio" });
    await assert.rejects(
      () =>
        mgr.completeGoogleOAuthCode({
          state: startedErr.state,
          code: "4/0bad-code",
          httpRequestImpl: async () => ({
            statusCode: 400,
            headers: {},
            body: Buffer.from(JSON.stringify({ error: "invalid_grant", error_description: "Malformed auth code." })),
          }),
        }),
      /HTTP 400: invalid_grant: Malformed auth code\./
    );
  } finally {
    if (prevStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateDir;
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    if (prevCid === undefined) delete process.env.AGY_OAUTH_CLIENT_ID;
    else process.env.AGY_OAUTH_CLIENT_ID = prevCid;
    if (prevCsec === undefined) delete process.env.AGY_OAUTH_CLIENT_SECRET;
    else process.env.AGY_OAUTH_CLIENT_SECRET = prevCsec;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
