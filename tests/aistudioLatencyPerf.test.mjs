import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const PERSONA_PATH = path.join(REPO_ROOT, "patches/antigravity/personaMod.js");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");

const personaMod = require(PERSONA_PATH);
const { AccountProxyManager, discoverProfiles, rewriteLockedGenerateBody } = require(ACCOUNT_PROXY_PATH);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("AI Studio refreshModels({ respectCache: true }) reuses catalog within 60s TTL and cools down errors for 30s with zero upstream fetches", async () => {
  const dir = makeTempDir("agy-ais-cat-cache-");
  const storePath = path.join(dir, "aistudio-accounts.json");
  let fakeNow = 1_700_000_000_000;
  let fetchCount = 0;
  let failMode = false;

  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      now: () => fakeNow,
      fetchImpl: async () => {
        fetchCount += 1;
        if (failMode) {
          return {
            ok: false,
            status: 401,
            text: async () => JSON.stringify({ error: { message: "UNAUTHENTICATED" } }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            models: [
              {
                name: "models/gemini-2.5-flash",
                displayName: "Gemini 2.5 Flash",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
        };
      },
    });

    mgr.addOAuthAccount({
      email: "cache@example.com",
      accessToken: "ya29.valid",
      refreshToken: "",
      expiresAtMs: fakeNow + 3_600_000,
    });

    // First call fetches upstream.
    await mgr.refreshModels({ respectCache: true });
    assert.equal(fetchCount, 1);
    assert.equal(mgr.listAccounts().catalog.length, 1);

    // Second call within 60s window performs 0 upstream fetches.
    fakeNow += 10_000;
    await mgr.refreshModels({ respectCache: true });
    assert.equal(fetchCount, 1, "expected 0 upstream fetches within 60s TTL");

    // Explicit refreshModels() without respectCache still forces a live fetch.
    await mgr.refreshModels();
    assert.equal(fetchCount, 2);

    // Error cooldown: after failure, respectCache skips upstream for 30s.
    failMode = true;
    await mgr.refreshModels();
    assert.equal(fetchCount, 3);
    assert.equal(mgr.listAccounts().catalog.length, 0);
    assert.equal(mgr.listAccounts().catalogErrorStatus, 401);

    fakeNow += 5_000;
    await mgr.refreshModels({ respectCache: true });
    assert.equal(fetchCount, 3, "expected 0 upstream fetches during 30s error cooldown");

    // Account mutation invalidates cooldown so relinking immediately fetches.
    failMode = false;
    mgr.addOAuthAccount({
      email: "cache@example.com",
      accessToken: "ya29.relinked",
      refreshToken: "",
      expiresAtMs: fakeNow + 3_600_000,
    });
    await mgr.refreshModels({ respectCache: true });
    assert.equal(fetchCount, 4, "expected immediate fetch after account relink");
    assert.equal(mgr.listAccounts().catalog.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("getFreshAccessToken caches valid disk tokens on first read so subsequent calls skip discoverProfiles and disk reads", async () => {
  const proxy = Object.create(AccountProxyManager.prototype);
  proxy.tokenCache = new Map();
  proxy.refreshInFlight = new Map();
  let discoverCalls = 0;
  let readCalls = 0;
  const futureExpiry = Date.now() + 30 * 60_000;

  proxy.discoverProfiles = () => {
    discoverCalls += 1;
    return {
      profiles: [{ name: "primary", email: "user@example.com", hasCredentials: true }],
    };
  };
  proxy.readProfileTokenRecord = () => {
    readCalls += 1;
    return {
      format: "oauth",
      obj: {
        access_token: "ya29.disk-valid",
        refresh_token: "1//refresh",
        expiry_date: futureExpiry,
      },
    };
  };

  const first = await proxy.getFreshAccessToken("primary", false);
  assert.equal(first.accessToken, "ya29.disk-valid");
  assert.equal(discoverCalls, 1);
  assert.equal(readCalls, 1);

  for (let i = 0; i < 10; i += 1) {
    const next = await proxy.getFreshAccessToken("primary", false);
    assert.equal(next.accessToken, "ya29.disk-valid");
  }
  assert.equal(discoverCalls, 1, "expected 0 extra discoverProfiles calls after caching valid disk token");
  assert.equal(readCalls, 1, "expected 0 extra readProfileTokenRecord calls after caching valid disk token");
});

test("discoverProfiles hits cache when disabledProfiles/disabledEmails Sets and activeProfile are passed", () => {
  const disabledProfiles = new Set(["disabled-a"]);
  const disabledEmails = new Set(["disabled@example.com"]);

  const first = discoverProfiles({ disabledProfiles, disabledEmails, activeProfile: "default" });
  const second = discoverProfiles({ disabledProfiles, disabledEmails, activeProfile: "default" });
  assert.strictEqual(second, first, "expected identical cached result object for matching Set/activeProfile options");

  const different = discoverProfiles({
    disabledProfiles: new Set(["disabled-b"]),
    disabledEmails,
    activeProfile: "default",
  });
  assert.notStrictEqual(different, first, "expected cache miss when disabledProfiles contents change");
});

test("rewriteLockedGenerateBody skips full-buffer scan for allowed models and still preserves thoughtSignature bypass for disallowed models", () => {
  const allowedObj = {
    model: "gemini-4-neon-medium",
    request: {
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
      generationConfig: { thinkingConfig: { thinkingLevel: "MEDIUM" } },
    },
  };
  const allowedBuf = Buffer.from(JSON.stringify(allowedObj), "utf8");
  const outAllowed = rewriteLockedGenerateBody("/v1internal:streamGenerateContent", allowedBuf, {
    pathname: "/v1internal:streamGenerateContent",
    parsed: allowedObj,
  });
  assert.strictEqual(outAllowed, allowedBuf);

  const disallowedWithSig = {
    model: "gemini-4-neon-high",
    request: {
      contents: [{ role: "model", parts: [{ text: "hi", thoughtSignature: "abc123" }] }],
    },
  };
  const sigBuf = Buffer.from(JSON.stringify(disallowedWithSig), "utf8");
  const outSig = rewriteLockedGenerateBody("/v1internal:streamGenerateContent", sigBuf, {
    pathname: "/v1internal:streamGenerateContent",
    parsed: disallowedWithSig,
  });
  assert.strictEqual(outSig, sigBuf, "expected thoughtSignature to keep disallowed model untouched");

  const disallowedNoSig = {
    model: "gemini-4-neon-high",
    request: {
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
    },
  };
  const noSigBuf = Buffer.from(JSON.stringify(disallowedNoSig), "utf8");
  const outRewritten = rewriteLockedGenerateBody("/v1internal:streamGenerateContent", noSigBuf, {
    pathname: "/v1internal:streamGenerateContent",
    parsed: disallowedNoSig,
  });
  assert.notStrictEqual(outRewritten, noSigBuf);
  assert.equal(JSON.parse(outRewritten.toString("utf8")).model, "gemini-4-neon-medium");
});

test("AI Studio HTTP 403 scope error and HTTP 401 session expiry emit actionable remediation strings", async () => {
  const dir = makeTempDir("agy-ais-err-msg-");
  const storePath = path.join(dir, "aistudio-accounts.json");
  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      fetchImpl: async () => ({
        ok: false,
        status: 401,
        text: async () => JSON.stringify({ error: { message: "Request had invalid authentication credentials." } }),
      }),
    });
    mgr.addBrowserSessionAccount({
      email: "sess@example.com",
      cookies: { SAPISID: "s1", SID: "s2" },
      webApiKey: "AIzaFake",
    });
    await mgr.refreshModels();
    const st = mgr.listAccounts();
    assert.equal(st.catalogErrorStatus, 401);
    assert.equal(st.catalogErrorCode, "reauth_required");
    assert.match(st.catalogError, /Settings -> Accounts -> Sign in with AI Studio at aistudio\.google\.com/);

    const makeRes = () => {
      let status = 0;
      let body = "";
      return {
        headersSent: false,
        writableEnded: false,
        destroyed: false,
        writeHead(code) {
          status = code;
          this.headersSent = true;
        },
        end(chunk) {
          body += chunk ? String(chunk) : "";
          this.writableEnded = true;
        },
        get status() {
          return status;
        },
        get json() {
          return JSON.parse(body || "{}");
        },
      };
    };

    const res403 = makeRes();
    await personaMod.handleAiStudioProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
      persona: null,
      modelId: "gemini-3.8-flash",
      authMode: "oauth",
      accessToken: "ya29.badscope",
      res: res403,
      fetchImpl: async () => ({
        ok: false,
        status: 403,
        headers: new Headers(),
        text: async () =>
          JSON.stringify({
            error: {
              code: 403,
              message: "Request had insufficient authentication scopes.",
              details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }],
            },
          }),
      }),
    });
    assert.equal(res403.status, 403);
    assert.match(res403.json.error, /ACCESS_TOKEN_SCOPE_INSUFFICIENT/);
    assert.match(res403.json.error, /https:\/\/www\.googleapis\.com\/auth\/generative-language/);
    assert.match(res403.json.error, /Settings -> Accounts/);

    const res401 = makeRes();
    await personaMod.handleAiStudioProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
      persona: null,
      modelId: "gemini-3.8-flash",
      authMode: "oauth",
      accessToken: "ya29.expired",
      res: res401,
      fetchImpl: async () => ({
        ok: false,
        status: 401,
        headers: new Headers(),
        text: async () => JSON.stringify({ error: { code: 401, status: "UNAUTHENTICATED" } }),
      }),
    });
    assert.equal(res401.status, 401);
    assert.match(res401.json.error, /HTTP 401 UNAUTHENTICATED/);
    assert.match(res401.json.error, /Settings -> Accounts -> Sign in with AI Studio/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
