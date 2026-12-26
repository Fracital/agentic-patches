import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const freebuff = require("../patches/antigravity/freebuffProvider.js");
const personaMod = require("../patches/antigravity/personaMod.js");

const REPO_ROOT = path.resolve(import.meta.dirname, "..");

function verifyEd25519Signature(rawPubBase64Url, payload, sigBase64Url) {
  const b64 = (s) => Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4), "base64");
  const rawPub = b64(rawPubBase64Url);
  // Wrap raw 32-byte Ed25519 key in SPKI DER header (RFC 8410)
  const spkiPrefix = Buffer.from("302a300506032b6570032100", "hex");
  const pubKey = crypto.createPublicKey({ key: Buffer.concat([spkiPrefix, rawPub]), format: "der", type: "spki" });
  return crypto.verify(null, Buffer.from(payload, "utf8"), pubKey, b64(sigBase64Url));
}

test("Freebuff Ed25519 device signing, exact CLI headers, and 409 stale retry", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-test-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const calls = [];
    let catalogCallCount = 0;
    let completionCallCount = 0;
    let registeredPubKey = "";

    const mockFetch = async (url, init = {}) => {
      const method = (init.method || "GET").toUpperCase();
      const headers = init.headers || {};
      const body = init.body || "";
      calls.push({ url, method, headers, body });

      if (url.endsWith(freebuff.FREEBUFF_DEVICE_KEYS_PATH)) {
        const parsed = JSON.parse(body);
        registeredPubKey = parsed.publicKey;
        assert.equal(parsed.client, "cli");
        assert.equal(headers.Authorization, "Bearer fb-test-token");
        return new Response(JSON.stringify({ keyId: "dk_test_123" }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        catalogCallCount += 1;
        assert.equal(headers[freebuff.FREEBUFF_CATALOG_PROTOCOL_HEADER], "1");
        assert.equal(headers[freebuff.FREEBUFF_CLIENT_HEADER], "cli");
        assert.equal(headers[freebuff.FREEBUFF_CLIENT_VERSION_HEADER], freebuff.FREEBUFF_CLI_VERSION);
        assert.ok(headers[freebuff.FREEBUFF_CLIENT_ENV_HEADER].startsWith("v1;"));
        const fetchId = catalogCallCount === 1 ? "fetch-1" : "fetch-2";
        const handle = catalogCallCount === 1 ? "fbm1.stale" : "fbm1.fresh";
        return new Response(
          JSON.stringify({
            fetchId,
            refreshAt: new Date(Date.now() + 3600_000).toISOString(),
            rows: [
              {
                key: "google/gemini-3.8-flash",
                handle,
                displayName: "Gemini 3.8 Flash",
                tagline: "Fast coding",
                availability: "always",
                premium: false,
                multimodal: true,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_ADMISSION_PATH)) {
        assert.equal(headers[freebuff.FREEBUFF_MULTI_SESSION_HEADER], "1");
        assert.equal(headers[freebuff.FREEBUFF_PURCHASE_CONTINUITY_HEADER], "1");
        assert.equal(headers[freebuff.FREEBUFF_WALLET_SPEND_LIMIT_HEADER], "session");
        assert.equal(headers[freebuff.FREEBUFF_CATALOG_PROTOCOL_HEADER], "1");
        assert.ok(headers[freebuff.FREEBUFF_INSTANCE_HEADER].startsWith("cli:"));
        assert.ok(headers[freebuff.FREEBUFF_TIMEZONE_HEADER]);
        assert.ok(headers[freebuff.FREEBUFF_DEVICE_SIGNATURE_HEADER]);
        const payload = freebuff.freebuffDeviceSignaturePayload({
          method: "POST",
          pathname: freebuff.FREEBUFF_SESSION_ADMISSION_PATH,
          timestampMs: headers[freebuff.FREEBUFF_DEVICE_TIMESTAMP_HEADER],
          bodySha256: freebuff.bodySha256Hex(null),
          fetchId: headers[freebuff.FREEBUFF_CATALOG_FETCH_HEADER],
        });
        assert.equal(
          verifyEd25519Signature(registeredPubKey, payload, headers[freebuff.FREEBUFF_DEVICE_SIGNATURE_HEADER]),
          true
        );
        return new Response(
          JSON.stringify({
            status: "active",
            instanceId: headers[freebuff.FREEBUFF_INSTANCE_HEADER],
            remainingMs: 3600_000,
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_AGENT_RUNS_PATH)) {
        const parsed = JSON.parse(body);
        assert.equal(parsed.action, "START");
        assert.equal(parsed.agentId, "base2-free");
        assert.equal(headers.Authorization, "Bearer fb-test-token");
        return new Response(JSON.stringify({ runId: "srv-run-1", success: true }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_CHAT_COMPLETIONS_PATH)) {
        completionCallCount += 1;
        const parsed = JSON.parse(body);
        assert.equal(parsed.codebuff_metadata?.cost_mode, "free");
        assert.equal(parsed.codebuff_metadata?.run_id, "srv-run-1");
        assert.ok(parsed.codebuff_metadata?.client_id);
        assert.equal(headers[freebuff.FREEBUFF_CLIENT_HEADER], "cli");
        assert.equal(headers[freebuff.FREEBUFF_CLIENT_VERSION_HEADER], freebuff.FREEBUFF_CLI_VERSION);
        const payload = freebuff.freebuffDeviceSignaturePayload({
          method: "POST",
          pathname: freebuff.FREEBUFF_CHAT_COMPLETIONS_PATH,
          timestampMs: headers[freebuff.FREEBUFF_DEVICE_TIMESTAMP_HEADER],
          bodySha256: freebuff.bodySha256Hex(body),
          fetchId: headers[freebuff.FREEBUFF_CATALOG_FETCH_HEADER],
        });
        assert.equal(
          verifyEd25519Signature(registeredPubKey, payload, headers[freebuff.FREEBUFF_DEVICE_SIGNATURE_HEADER]),
          true
        );
        if (completionCallCount === 1) {
          assert.equal(parsed.model, "fbm1.stale");
          return new Response(JSON.stringify({ error: freebuff.FREEBUFF_CATALOG_STALE_ERROR }), { status: 409 });
        }
        assert.equal(parsed.model, "fbm1.fresh");
        return new Response(JSON.stringify({ id: "cmpl_ok", choices: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const mgr = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      fetchImpl: mockFetch,
    });
    mgr.addAccount({ apiKey: "fb-test-token", userId: "usr-1", email: "test@example.com", setActive: true });
    await mgr.refreshCatalog();
    const { response } = await mgr.fetchChatCompletion({
      model: "google/gemini-3.8-flash",
      messages: [{ role: "user", content: "hi" }],
    });
    assert.equal(response.status, 200);
    assert.equal(catalogCallCount, 2);
    assert.equal(completionCallCount, 2);
    assert.ok(registeredPubKey.length > 10);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff imports manicode credentials.json and supports variant parsing + catalog emission", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-cli-"));
  try {
    const credPath = path.join(dir, "credentials.json");
    fs.writeFileSync(
      credPath,
      JSON.stringify({
        default: {
          id: "u-99",
          name: "Vida",
          email: "vida@example.com",
          authToken: "tok-from-cli",
        },
      })
    );
    const mgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-accounts.json"),
      deviceKeyPath: path.join(dir, "freebuff-device-key.json"),
      cliCredentialsPath: credPath,
    });
    const state = mgr.importFromCliCredentials();
    assert.equal(state.connected, true);
    assert.equal(state.accounts.length, 1);
    assert.equal(state.accounts[0].email, "vida@example.com");

    const parsed = personaMod.parseVariantId("raw@freebuff:google/gemini-3.8-flash");
    assert.deepEqual(parsed, {
      personaId: "raw",
      backend: "freebuff",
      modelId: "google/gemini-3.8-flash",
    });

    const variants = personaMod.buildPersonaVariants([], [], {
      freebuffCatalog: [{ id: "google/gemini-3.8-flash", displayName: "Gemini 3.8 Flash", multimodal: true, premium: false }],
    });
    assert.equal(variants.length, 1);
    assert.equal(variants[0].id, "raw@freebuff:google/gemini-3.8-flash");
    assert.equal(variants[0].backend, "freebuff");
    assert.equal(variants[0].isFree, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("live.js and index.mjs wire Freebuff catalog card, sign-in modal, and runtime asset", () => {
  const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  const indexMjs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/index.mjs"), "utf8");
  assert.match(indexMjs, /"freebuffProvider\.js"/);
  assert.match(liveJs, /FREEBUFF_LOGO_SVG/);
  assert.match(liveJs, /Sign in with Freebuff/);
  assert.match(liveJs, /freebuffPanel\.style\.display = "none";/);
  assert.match(liveJs, /function buildFreebuffModelsCard\(\)/);
  assert.match(liveJs, /title\.textContent = "Freebuff Models";/);
  assert.match(liveJs, /\/_agy\/providers\/freebuff\/enabled-models/);
  assert.match(liveJs, /\/_agy\/providers\/freebuff\/accounts\/import-cli/);
  assert.match(liveJs, /\/_agy\/providers\/freebuff\/accounts\/login-status/);
  assert.match(liveJs, /\/_agy\/providers\/freebuff\/accounts\/login-cancel/);
  assert.doesNotMatch(liveJs, /\bonAdded\b/);
  assert.match(liveJs, /let activePendingOAuth = null;/);
  assert.match(liveJs, /function schedulePendingOAuthPoll\(\)/);
  assert.match(liveJs, /function stopPendingOAuthPoll\(clearState = false\)/);
  assert.match(liveJs, /activePendingOAuthUi = null;/);
  assert.match(liveJs, /if \(providerId === "freebuff"\)/);
  assert.match(liveJs, /\["freebuff", "Freebuff", FREEBUFF_LOGO_SVG\]/);
  assert.match(liveJs, /\["freebuff", FREEBUFF_LOGO_SVG\]/);
  assert.match(liveJs, /raw@\(minimax\|claude\|aistudio\|chatgpt\|opencode\|freebuff\):/);
  assert.match(liveJs, /pickAssets\(pid, `\$\{base\} \$\{mId\}`\)/);
  assert.match(liveJs, /pickModelLogoSvg\("freebuff", `\$\{m\.displayName \|\| m\.name \|\| ""\} \$\{id\}`/);
  assert.match(liveJs, /function clickNonOrchestratorSelectFallback\(popEl\)/);
  assert.match(liveJs, /button\[data-testid="model-selector-trigger"\]/);
  assert.match(liveJs, /\[data-testid="model-selector-scroll-container"\]/);
  assert.match(liveJs, /\[data-testid="model-selector-item"\]/);
  assert.match(liveJs, /if \(prevConvId === "" && !tv\)/);
  assert.match(liveJs, /clickNonOrchestratorSelectFallback\(popEl\)/);
  assert.match(liveJs, /let popupInstantObserver = null;/);
  assert.match(liveJs, /let instantSyncRunning = false;/);
  assert.match(liveJs, /if \(needSettings\) ensureSettingsAccountsTab\(true\);/);
  assert.match(liveJs, /queueMicrotask\(\(\) => \{ enhanceOpenModelDropdown\(\); enhanceOpenUsagePopup\(\); \}\);/);
  const liveCss = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
  assert.match(liveCss, /\[data-testid="model-quota-panel"\] \.overflow-y-auto\.custom-scrollbar > :not\(\.agy-usage-matrix\)/);
  const proxyJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
  assert.match(proxyJs, /pSettings\.pendingNewThreadVariant\?\.activeVariantId/);
});

test("Freebuff browser OAuth flow posts cli/code, polls cli/status, saves account, and refreshes catalog", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-oauth-"));
  try {
    let statusCalls = 0;
    let catalogCalls = 0;
    const mockFetch = async (url, init = {}) => {
      if (url.endsWith(freebuff.FREEBUFF_LOGIN_CODE_PATH)) {
        const body = JSON.parse(init.body || "{}");
        assert.match(body.fingerprintId, /^enhanced-[0-9a-f]{64}$/);
        assert.equal(init.headers[freebuff.FREEBUFF_CLIENT_HEADER], "cli");
        return new Response(
          JSON.stringify({
            loginUrl: "https://codebuff.com/login?auth_code=abc",
            fingerprintHash: "fp-hash-xyz",
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200 }
        );
      }
      if (url.includes(freebuff.FREEBUFF_LOGIN_STATUS_PATH)) {
        statusCalls += 1;
        assert.match(url, /fingerprintHash=fp-hash-xyz/);
        if (statusCalls === 1) {
          return new Response(JSON.stringify({ error: "pending" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            user: {
              id: "usr-oauth-1",
              name: "Vida",
              email: "vida@codebuff.test",
              authToken: "oauth-tok-999",
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        catalogCalls += 1;
        return new Response(
          JSON.stringify({
            fetchId: "fetch-oauth-1",
            rows: [{ key: "google/gemini-3.8-flash", handle: "fbm1.live", displayName: "Gemini 3.8 Flash" }],
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };

    const mgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-accounts.json"),
      deviceKeyPath: path.join(dir, "freebuff-device-key.json"),
      fetchImpl: mockFetch,
    });
    const started = await mgr.startBrowserLogin();
    assert.equal(started.status, "pending");
    assert.equal(started.verificationUriComplete, "https://codebuff.com/login?auth_code=abc");

    const pending = await mgr.pollBrowserLogin();
    assert.equal(pending.status, "pending");

    const done = await mgr.pollBrowserLogin();
    assert.equal(done.status, "success");
    assert.equal(done.user.email, "vida@codebuff.test");
    assert.equal(done.state.connected, true);
    assert.equal(done.state.accounts.length, 1);
    assert.equal(done.state.accounts[0].authMode, "oauth");
    assert.equal(catalogCalls, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff ensureSession deduplicates concurrent fan-out admission calls", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-dedup-"));
  try {
    let admissionCalls = 0;
    const mockFetch = async (url) => {
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-dedup",
            rows: [
              {
                key: "m-ds-fast",
                id: "m-ds-fast",
                handle: "fbm1.ds-fast",
                displayName: "DeepSeek V4.1 Flash Fast",
                availability: "always",
                premium: false,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_DEVICE_KEYS_PATH)) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_ADMISSION_PATH)) {
        admissionCalls += 1;
        await new Promise((r) => setTimeout(r, 25));
        return new Response(
          JSON.stringify({
            instanceId: "cli:shared-instance-1",
            expiresAt: new Date(Date.now() + 600_000).toISOString(),
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };
    const mgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-accounts.json"),
      deviceKeyPath: path.join(dir, "freebuff-device-key.json"),
      fetchImpl: mockFetch,
    });
    mgr.addAccount({ apiKey: "tok-dedup", userId: "u-dedup", label: "Dedup" });
    await mgr.refreshCatalog();
    const acct = mgr.getReadyAccount();
    assert.ok(acct);
    const [s1, s2, s3] = await Promise.all([
      mgr.ensureSession(acct, "m-ds-fast"),
      mgr.ensureSession(acct, "m-ds-fast"),
      mgr.ensureSession(acct, "m-ds-fast"),
    ]);
    assert.equal(admissionCalls, 1);
    assert.equal(s1.instanceId, "cli:shared-instance-1");
    assert.equal(s2.instanceId, "cli:shared-instance-1");
    assert.equal(s3.instanceId, "cli:shared-instance-1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff findMatchingModel ranks DeepSeek-Flash and MiniMax-M4 free models", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-match-"));
  try {
    const mockFetch = async (url) => {
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-match",
            rows: [
              { key: "m-ds-eff", displayName: "DeepSeek V4.1 Flash Efficient", availability: "always", premium: false },
              { key: "m-ds-base", displayName: "DeepSeek V4.1 Flash", availability: "always", premium: false },
              { key: "m-ds-fast", displayName: "DeepSeek V4.1 Flash Fast", availability: "always", premium: false },
              { key: "m-ds-prem", displayName: "DeepSeek V4.1 Pro", availability: "always", premium: true },
              { key: "m-mm4-pro", displayName: "MiniMax M4 Pro", availability: "always", premium: true },
              { key: "m-mm4", displayName: "MiniMax M4", availability: "always", premium: false },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };
    const mgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-accounts.json"),
      deviceKeyPath: path.join(dir, "freebuff-device-key.json"),
      fetchImpl: mockFetch,
    });
    mgr.addAccount({ apiKey: "tok-match", userId: "u-match", label: "Match" });
    await mgr.refreshCatalog();
    const acct = mgr.getReadyAccount();
    assert.equal(mgr.findMatchingModel(acct.id, "DeepSeek-Flash")?.key, "m-ds-fast");
    assert.equal(mgr.findMatchingModel(acct.id, "MiniMax-M4")?.key, "m-mm4");
    assert.equal(mgr.findMatchingModel(acct.id, "MiniMax-M3.1-Flash"), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("handleFreebuffProxyRequest translates Gemini to OpenAI SSE and supports skipWriteOnStatus", async () => {
  const personaMod = require("../patches/antigravity/personaMod.js");
  const makeMockRes = () => {
    const chunks = [];
    const listeners = {};
    return {
      statusCode: 0,
      headers: {},
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead(code, headers = {}) {
        this.statusCode = code;
        this.headers = headers;
        this.headersSent = true;
      },
      write(chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
      },
      end(chunk) {
        if (chunk !== undefined) this.write(chunk);
        this.writableEnded = true;
      },
      on(ev, fn) { listeners[ev] = fn; },
      off(ev) { delete listeners[ev]; },
      removeListener(ev) { delete listeners[ev]; },
      getText() { return chunks.join(""); },
    };
  };

  let capturedOpenAiBody = null;
  const mockMgr = {
    setCooldown() {},
    async fetchChatCompletion(body) {
      capturedOpenAiBody = body;
      const sse = [
        'data: {"id":"c1","object":"chat.completion.chunk","model":"m-ds-fast","choices":[{"index":0,"delta":{"role":"assistant","content":"hi from freebuff"},"finish_reason":null}]}',
        'data: {"id":"c1","object":"chat.completion.chunk","model":"m-ds-fast","choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
        "data: [DONE]",
        "",
      ].join("\n\n");
      return {
        account: { id: "fb_1" },
        session: { handle: "fbm1.ds-fast" },
        response: new Response(sse, { status: 200, headers: { "Content-Type": "text/event-stream" } }),
      };
    },
  };

  const res = makeMockRes();
  const out = await personaMod.handleFreebuffProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
    persona: null,
    modelId: "m-ds-fast",
    freebuffMgr: mockMgr,
    accountId: "fb_1",
    res,
  });
  assert.equal(out.statusCode, 200);
  assert.equal(res.statusCode, 200);
  assert.equal(capturedOpenAiBody.stream, true);
  assert.equal(capturedOpenAiBody.__toolNameMap, undefined);
  assert.ok(Array.isArray(capturedOpenAiBody.messages) && capturedOpenAiBody.messages.length >= 1);
  assert.match(res.getText(), /hi from freebuff/);

  const resSkip = makeMockRes();
  const outSkip = await personaMod.handleFreebuffProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
    persona: null,
    modelId: "m-ds-fast",
    freebuffMgr: {
      setCooldown() {},
      async fetchChatCompletion() {
        return {
          account: { id: "fb_1" },
          session: { handle: "fbm1.ds-fast" },
          response: new Response(JSON.stringify({ error: "rate limited" }), { status: 429 }),
        };
      },
    },
    accountId: "fb_1",
    res: resSkip,
    skipWriteOnStatus: [429],
  });
  assert.equal(outSkip.statusCode, 429);
  assert.equal(outSkip.retryable, true);
  assert.equal(resSkip.headersSent, false);
  assert.equal(resSkip.writableEnded, false);
});

test("Freebuff mints server-side runId via /api/v1/agent-runs and retries once on 400 runId Not Found", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-runid-"));
  try {
    let runCalls = 0;
    let completionCalls = 0;
    const seenRunIds = [];
    const mockFetch = async (url, init = {}) => {
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-run",
            rows: [{ key: "m-ds-fast", handle: "fbm1.ds-fast", displayName: "DeepSeek V4.1 Flash Fast", availability: "always", premium: false }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_DEVICE_KEYS_PATH)) {
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_ADMISSION_PATH)) {
        return new Response(
          JSON.stringify({ instanceId: "cli:run-inst-1", expiresAt: new Date(Date.now() + 600_000).toISOString() }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_AGENT_RUNS_PATH)) {
        runCalls += 1;
        return new Response(JSON.stringify({ runId: `srv-run-${runCalls}`, success: true }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_CHAT_COMPLETIONS_PATH)) {
        completionCalls += 1;
        const body = JSON.parse(init.body || "{}");
        seenRunIds.push(body.codebuff_metadata?.run_id);
        if (completionCalls === 1) {
          return new Response(JSON.stringify({ message: `runId Not Found: ${body.codebuff_metadata?.run_id}` }), { status: 400 });
        }
        return new Response(JSON.stringify({ id: "ok-1", choices: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };
    const mgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-accounts.json"),
      deviceKeyPath: path.join(dir, "freebuff-device-key.json"),
      fetchImpl: mockFetch,
    });
    mgr.addAccount({ apiKey: "tok-run", userId: "u-run", label: "Run" });
    await mgr.refreshCatalog();
    const { response } = await mgr.fetchChatCompletion(
      { model: "m-ds-fast", messages: [{ role: "user", content: "hi" }], stream: false },
      { modelKey: "m-ds-fast" }
    );
    assert.equal(response.status, 200);
    assert.equal(runCalls, 2);
    assert.equal(completionCalls, 2);
    assert.deepEqual(seenRunIds, ["srv-run-1", "srv-run-2"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff fetchUsage parses /api/v1/freebuff/session Freebucks quota and live.js wires usage UI", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-usage-"));
  try {
    let calls = 0;
    const mockFetch = async (url, init = {}) => {
      if (url.endsWith(freebuff.FREEBUFF_SESSION_PATH)) {
        calls += 1;
        assert.equal(init.method, "GET");
        assert.equal(init.headers.Authorization, "Bearer tok-usage");
        return new Response(
          JSON.stringify({
            status: "none",
            accessTier: "limited",
            freebucks: {
              balance: 5,
              daily: {
                limit: 20,
                spent: 15,
                remaining: 5,
                resetAt: "2026-12-22T05:00:00.000Z",
                openHours: [{ amount: 15 }],
              },
              wallet: { balance: 0, monthlyBonus: 0 },
              planId: null,
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };
    const mgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-accounts.json"),
      deviceKeyPath: path.join(dir, "freebuff-device-key.json"),
      fetchImpl: mockFetch,
    });
    mgr.addAccount({ apiKey: "tok-usage", userId: "u-usage", label: "Usage" });
    const u = await mgr.fetchUsage("", { force: true });
    assert.equal(calls, 1);
    assert.equal(u.plan, "Free");
    assert.equal(u.balance, 5);
    assert.equal(u.daily.limit, 20);
    assert.equal(u.daily.spent, 15);
    assert.equal(u.daily.remaining, 5);
    assert.equal(u.daily.remainingFraction, 0.25);
    assert.equal(u.daily.resetTime, "2026-12-22T05:00:00.000Z");
    assert.equal(u.fiveHour.remainingFraction, 0.25);
    assert.equal(u.weekly.label, "0 FB");
    assert.equal(u.weekly.remainingFraction, null);
    assert.equal(mgr.listAccounts().accounts[0].usage.daily.remaining, 5);

    const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
    assert.match(liveJs, /function refreshFreebuffUsageIfStale\(/);
    assert.match(liveJs, /\/_agy\/providers\/freebuff\/usage/);
    assert.match(liveJs, /data-agy-freebuff-usage/);
    assert.match(liveJs, /Re-sign in/);

    // HTTP 401 records authExpired error state with non-dash labels; re-adding the account clears it.
    const errMgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-401.json"),
      deviceKeyPath: path.join(dir, "freebuff-401-dk.json"),
      statePath: path.join(dir, "freebuff-401-state.json"),
      fetchImpl: async () => new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 }),
    });
    errMgr.addAccount({ apiKey: "tok-bad", userId: "u-bad", label: "Bad" });
    await assert.rejects(() => errMgr.fetchUsage("", { force: true }), /HTTP 401/);
    const errAcct = errMgr.listAccounts().accounts[0];
    assert.equal(errAcct.usage.authExpired, true);
    assert.equal(errAcct.plan, "Re-sign in");
    assert.equal(errAcct.usage.fiveHour.label, "Re-sign in");
    assert.equal(errAcct.usage.weekly.label, "HTTP 401");
    errMgr.addAccount({ apiKey: "tok-bad", userId: "u-bad", label: "Bad" });
    assert.equal(errMgr.listAccounts().accounts[0].usage, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff persists session instanceId and last-known usage across restarts and handles 409 purchase_in_use", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-persist-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const statePath = path.join(dir, "freebuff-state.json");
    let admissionCalls = 0;
    let sawTakeoverHeader = "";
    let usageStatus = 200;

    const mockFetch = async (url, init = {}) => {
      const headers = init.headers || {};
      if (url.endsWith(freebuff.FREEBUFF_SESSION_PATH)) {
        if (usageStatus === 503) {
          return new Response("upstream unavailable", { status: 503 });
        }
        if (usageStatus === 401) {
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            status: "active",
            accessTier: "limited",
            freebucks: {
              balance: 8,
              daily: { limit: 20, spent: 12, remaining: 8, resetAt: "2026-12-23T05:00:00.000Z" },
              wallet: { balance: 0, monthlyBonus: 0 },
              planId: null,
              prices: {
                "google/gemini-3.8-flash": 0,
                "deepseek/deepseek-v4.1-flash": 5,
                "deepseek/deepseek-v4.1-flash-fast": 15,
              },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-persisted-1",
            refreshAt: new Date(Date.now() + 3600_000).toISOString(),
            rows: [
              {
                key: "deepseek/deepseek-v4.1-flash-fast",
                handle: "fbm1.ds-fast",
                displayName: "DeepSeek V4.1 Flash Fast",
                availability: "always",
                premium: false,
                multimodal: false,
              },
              {
                key: "deepseek/deepseek-v4.1-flash",
                handle: "fbm1.ds-std",
                displayName: "DeepSeek V4.1 Flash",
                availability: "always",
                premium: false,
                multimodal: false,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_ADMISSION_PATH)) {
        admissionCalls += 1;
        if (admissionCalls === 1) {
          return new Response(
            JSON.stringify({
              status: "purchase_in_use",
              requestedModel: "fbm1.ds-std",
              currentInstanceId: "cli:existing-session-uuid",
            }),
            { status: 409 }
          );
        }
        sawTakeoverHeader = headers[freebuff.FREEBUFF_TAKEOVER_INSTANCE_HEADER] || "";
        return new Response(
          JSON.stringify({
            status: "active",
            instanceId: headers[freebuff.FREEBUFF_INSTANCE_HEADER],
            remainingMs: 3600_000,
          }),
          { status: 200 }
        );
      }
      return new Response("ok", { status: 200 });
    };

    const mgr1 = freebuff.createFreebuffProviderManager({ storePath, deviceKeyPath, statePath, fetchImpl: mockFetch });
    mgr1.addAccount({ apiKey: "tok-p", userId: "u-p", label: "Persist" });
    await mgr1.refreshCatalog();
    await mgr1.fetchUsage("", { force: true });

    // Price table and affordability: 15 FB model is unaffordable with 8 FB remaining, so 5 FB model wins.
    assert.equal(mgr1.getModelPrice("", "deepseek/deepseek-v4.1-flash"), 5);
    assert.equal(mgr1.isModelAffordable("", "deepseek/deepseek-v4.1-flash"), true);
    assert.equal(mgr1.isModelAffordable("", "deepseek/deepseek-v4.1-flash-fast"), false);
    const picked = mgr1.findMatchingModel("", "deepseek-v4.1-flash");
    assert.equal(picked?.key, "deepseek/deepseek-v4.1-flash");

    // Admission recovers from 409 purchase_in_use via takeover header and persists session.
    const acct = mgr1.getRawAccount("");
    const sess1 = await mgr1.ensureSession(acct, "deepseek/deepseek-v4.1-flash");
    assert.equal(admissionCalls, 2);
    assert.equal(sawTakeoverHeader, "cli:existing-session-uuid");
    assert.ok(sess1.instanceId.startsWith("cli:"));
    assert.equal(fs.existsSync(statePath), true);

    // A fresh manager instance (simulating daemon restart) reuses the persisted session without re-admitting.
    const mgr2 = freebuff.createFreebuffProviderManager({ storePath, deviceKeyPath, statePath, fetchImpl: mockFetch });
    const sess2 = await mgr2.ensureSession(mgr2.getRawAccount(""), "deepseek/deepseek-v4.1-flash");
    assert.equal(admissionCalls, 2);
    assert.equal(sess2.instanceId, sess1.instanceId);
    assert.equal(mgr2.getActiveCatalog().fetchId, "fetch-persisted-1");

    // Transient 503 preserves last known usage with stale flag.
    usageStatus = 503;
    await assert.rejects(() => mgr2.fetchUsage("", { force: true }), /HTTP 503/);
    const staleUsage = mgr2.getCachedUsage();
    assert.equal(staleUsage.stale, true);
    assert.equal(staleUsage.daily.remaining, 8);
    assert.equal(staleUsage.fiveHour.remainingFraction, 0.4);

    // 401 surfaces Re-sign in while preserving lastKnownUsage summary in weekly cell.
    usageStatus = 401;
    await assert.rejects(() => mgr2.fetchUsage("", { force: true }), /HTTP 401/);
    const expiredUsage = mgr2.getCachedUsage();
    assert.equal(expiredUsage.authExpired, true);
    assert.equal(expiredUsage.fiveHour.label, "Re-sign in");
    assert.equal(expiredUsage.weekly.label, "8/20 FB");
    assert.equal(expiredUsage.lastKnownUsage.daily.remaining, 8);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff tool surface, role=tool name sanitization, multi-tool SSE flush, and deduped handler", async () => {
  const personaJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/personaMod.js"), "utf8");
  const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  // Deduplicated handleFreebuffProxyRequest and no stray freebuff check inside MiniMax row builder.
  assert.equal((personaJs.match(/async function handleFreebuffProxyRequest\(/g) || []).length, 1);
  const mmRowMatch = liveJs.match(/function buildMinimaxAccountRow[\s\S]*?return row;\n  \}/);
  assert.ok(mmRowMatch);
  assert.doesNotMatch(mmRowMatch[0], /providerId === "freebuff"/);

  // Freebuff tool surface mapping is exported.
  assert.equal(toolCompat.FREEBUFF_TOOL_SURFACE.run_terminal_command, "run_command");
  assert.equal(toolCompat.FREEBUFF_TOOL_SURFACE.str_replace, "edit_file");
  assert.equal(toolCompat.FREEBUFF_TOOL_SURFACE.code_search, "grep_search");

  // Capture translated OpenAI body and stream back out-of-order multi-tool deltas ending at [DONE] without finish_reason.
  let capturedBody = null;
  const fakeMgr = {
    fetchChatCompletion: async (body) => {
      capturedBody = body;
      const sse = [
        'data: {"id":"c1","model":"fbm1.test","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"id":"call_b","type":"function","function":{"name":"read_file","arguments":"{\\"Path\\":"}}]}}]}\n\n',
        'data: {"id":"c2","model":"fbm1.test","choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"call_a","type":"function","function":{"name":"mcp_srv_list","arguments":"{\\"dir\\":\\".\\"}"}}]}}]}\n\n',
        'data: {"id":"c3","model":"fbm1.test","choices":[{"index":0,"delta":{"tool_calls":[{"index":1,"function":{"arguments":"\\"/tmp/a\\"}"}}]}}]}\n\n',
        "data: [DONE]\n\n",
      ].join("");
      return {
        response: new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }),
        account: { id: "fb_1" },
        session: { handle: "fbm1.test" },
      };
    },
  };

  let written = "";
  const fakeRes = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code) {
      this.statusCode = code;
      this.headersSent = true;
    },
    write(chunk) {
      written += String(chunk);
    },
    end(chunk) {
      if (chunk) written += String(chunk);
      this.writableEnded = true;
    },
  };

  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "check files" }] },
        {
          role: "model",
          parts: [{ functionCall: { id: "call_prev", name: "mcp.srv:list", args: { dir: "." } } }],
        },
        {
          role: "user",
          parts: [{ functionResponse: { id: "call_prev", name: "mcp.srv:list", response: { ok: true } } }],
        },
      ],
      tools: [
        {
          functionDeclarations: [
            { name: "mcp.srv:list", description: "List items", parameters: { type: "OBJECT", properties: { dir: { type: "STRING" } } } },
            { name: "read_file", description: "Read file", parameters: { type: "OBJECT", properties: { Path: { type: "STRING" } } } },
          ],
        },
      ],
    },
  };

  const res = await personaMod.handleFreebuffProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj,
    modelId: "google/gemini-3.8-flash",
    freebuffMgr: fakeMgr,
    res: fakeRes,
  });
  assert.equal(res.statusCode, 200);
  assert.ok(capturedBody);
  // Both assistant tool_call and role=tool message names must use the sanitized safe name.
  const assistantToolMsg = capturedBody.messages.find((m) => m.role === "assistant" && Array.isArray(m.tool_calls));
  const toolResultMsg = capturedBody.messages.find((m) => m.role === "tool");
  assert.ok(assistantToolMsg);
  assert.ok(toolResultMsg);
  assert.equal(toolResultMsg.name, assistantToolMsg.tool_calls[0].function.name);
  assert.doesNotMatch(toolResultMsg.name, /[.:]/);
  // Freebuff guidance attached to read_file tool description.
  const readFileTool = capturedBody.tools.find((t) => t.function.name === "read_file");
  assert.match(readFileTool.function.description, /Read missing file context before editing/);

  // Flushed SSE frames must include both tool calls in index order (0 then 1).
  const dataLines = written
    .split("\n")
    .filter((l) => l.startsWith("data:"))
    .map((l) => JSON.parse(l.slice(5).trim()));
  const fcs = dataLines.flatMap((d) =>
    (d.response?.candidates?.[0]?.content?.parts || []).filter((p) => p.functionCall).map((p) => p.functionCall)
  );
  assert.equal(fcs.length, 2);
  assert.equal(fcs[0].id, "call_a");
  assert.equal(fcs[1].id, "call_b");
  assert.equal(fcs[1].name, "read_file");
  assert.deepEqual(fcs[1].args, { Path: "/tmp/a" });
});

test("Freebuff CLI transport reads live credentials without duplicating secret and supports keychain lookup", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-cli-transport-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const credPath = path.join(dir, "credentials.json");
    fs.writeFileSync(
      credPath,
      JSON.stringify({
        default: {
          id: "u-cli-1",
          name: "CLI User",
          email: "cli@example.com",
          tokenStore: "keychain",
        },
      })
    );

    const execStub = (cmd, args) => {
      if (cmd === "secret-tool" && args[0] === "lookup") return "tok-from-keychain\n";
      if (args[0] === "--version") return "0.2.39\n";
      return "";
    };

    const usedAuthHeaders = [];
    const mockFetch = async (url, init = {}) => {
      usedAuthHeaders.push(init.headers?.Authorization || "");
      if (url.endsWith(freebuff.FREEBUFF_SESSION_PATH)) {
        return new Response(
          JSON.stringify({
            status: "active",
            accessTier: "limited",
            freebucks: {
              planId: null,
              daily: { limit: 20, spent: 4, remaining: 16, resetAt: "2026-12-23T05:00:00.000Z" },
              wallet: { balance: 0 },
              prices: { "google/gemini-3.8-flash": 0 },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-cli-1",
            rows: [
              { key: "google/gemini-3.8-flash", handle: "fbm1.cli", displayName: "Gemini 3.8 Flash", availability: "always" },
            ],
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };

    const mgr = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      cliCredentialsPath: credPath,
      cliBinaryPath: "/usr/local/bin/freebuff",
      transport: "cli",
      fetchImpl: mockFetch,
      execFileSyncImpl: execStub,
    });

    const state = mgr.listAccounts();
    assert.equal(state.transport, "cli");
    assert.equal(state.connected, true);
    assert.equal(state.cli.installed, true);
    assert.equal(state.cli.version, "0.2.39");
    assert.equal(state.cli.signedIn, true);
    assert.equal(state.cli.tokenStore, "keychain");
    assert.equal(state.cli.headlessSupported, false);
    assert.equal(state.accounts.length, 1);
    assert.equal(state.accounts[0].cliManaged, true);
    assert.equal(state.accounts[0].authMode, "cli-session");
    // Secret must NOT have been duplicated into freebuff-accounts.json.
    assert.equal(fs.existsSync(storePath), false);

    const usage = await mgr.fetchUsage("", { force: true });
    assert.equal(usage.daily.remaining, 16);
    assert.equal(usage.daily.limit, 20);
    assert.equal(usage.fiveHour.label, "16/20 FB");
    assert.ok(usedAuthHeaders.includes("Bearer tok-from-keychain"));

    const cat = await mgr.refreshCatalog();
    assert.equal(cat.source, "server");
    assert.equal(cat.fetchId, "fetch-cli-1");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff direct mode falls back to live CLI credentials on 401 for usage, catalog, and completions", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-fallback-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const credPath = path.join(dir, "credentials.json");
    fs.writeFileSync(
      credPath,
      JSON.stringify({
        default: {
          id: "u-live",
          name: "Fresh CLI",
          email: "fresh@example.com",
          authToken: "tok-fresh-cli",
        },
      })
    );

    const mockFetch = async (url, init = {}) => {
      const auth = init.headers?.Authorization || "";
      if (auth === "Bearer tok-dead") {
        return new Response(JSON.stringify({ error: "unauthorized", message: "Invalid API key" }), { status: 401 });
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_PATH)) {
        return new Response(
          JSON.stringify({
            status: "active",
            accessTier: "limited",
            freebucks: {
              daily: { limit: 20, spent: 2, remaining: 18, resetAt: "2026-12-23T05:00:00.000Z" },
              wallet: { balance: 5 },
              prices: { "google/gemini-3.8-flash": 0 },
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-fresh",
            rows: [
              { key: "google/gemini-3.8-flash", handle: "fbm1.fresh", displayName: "Gemini 3.8 Flash", availability: "always" },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_DEVICE_KEYS_PATH)) {
        return new Response(JSON.stringify({ keyId: "dk_fresh" }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_ADMISSION_PATH)) {
        return new Response(
          JSON.stringify({ status: "active", instanceId: init.headers[freebuff.FREEBUFF_INSTANCE_HEADER], remainingMs: 3600_000 }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_AGENT_RUNS_PATH)) {
        return new Response(JSON.stringify({ runId: "run-fresh-1" }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_CHAT_COMPLETIONS_PATH)) {
        return new Response(JSON.stringify({ id: "cmpl_fresh", choices: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const mgr = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      cliCredentialsPath: credPath,
      cliBinaryPath: "/usr/local/bin/freebuff",
      transport: "direct",
      fetchImpl: mockFetch,
      execFileSyncImpl: () => "0.2.39\n",
    });

    mgr.addAccount({ apiKey: "tok-dead", email: "dead@example.com", setActive: true });
    const usage = await mgr.fetchUsage("", { force: true });
    assert.equal(usage.daily.remaining, 18);
    assert.equal(usage.wallet.balance, 5);
    assert.equal(usage.viaCliFallback, true);

    const cat = await mgr.refreshCatalog();
    assert.equal(cat.source, "server");
    assert.equal(cat.fetchId, "fetch-fresh");

    const completion = await mgr.fetchChatCompletion({
      model: "google/gemini-3.8-flash",
      messages: [{ role: "user", content: "ping" }],
    });
    assert.equal(completion.response.status, 200);
    assert.equal(completion.transport, "cli");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("accountProxy.js and live.js wire Freebuff transport toggle and post-sign-in usage refresh", () => {
  const proxyJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
  const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  assert.match(proxyJs, /freebuffTransport:\s*"direct"/);
  assert.match(proxyJs, /\/_agy\/providers\/freebuff\/transport/);
  assert.match(proxyJs, /\/_agy\/providers\/freebuff\/accounts\/sync-oauth/);
  assert.match(proxyJs, /fbMgr\.fetchAllUsage\(\{ force: true \}\)/);
  assert.match(liveJs, /data-agy-freebuff-transport/);
  assert.match(liveJs, /\/_agy\/providers\/freebuff\/transport/);
});

test("Freebuff pollBrowserLogin syncs fresh OAuth credentials to CLI store and syncOAuthCredentials refuses dead tokens", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-oauth-sync-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const credPath = path.join(dir, "credentials.json");
    // Pre-populate an unrelated profile key to prove sync preserves it.
    fs.writeFileSync(credPath, JSON.stringify({ otherProfile: { keep: true } }));

    const mockFetch = async (url, init = {}) => {
      if (url.endsWith(freebuff.FREEBUFF_LOGIN_CODE_PATH)) {
        return new Response(
          JSON.stringify({
            loginUrl: "https://www.codebuff.com/login?auth_code=sync-test",
            fingerprintHash: "fp-hash-sync",
            expiresAt: new Date(Date.now() + 300_000).toISOString(),
          }),
          { status: 200 }
        );
      }
      if (url.includes(freebuff.FREEBUFF_LOGIN_STATUS_PATH)) {
        return new Response(
          JSON.stringify({
            user: {
              id: "usr-sync-1",
              name: "Synced User",
              email: "synced@example.com",
              authToken: "tok-oauth-synced",
            },
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        return new Response(
          JSON.stringify({
            fetchId: "fetch-sync-1",
            rows: [{ key: "google/gemini-3.8-flash", handle: "fbm1.sync", displayName: "Gemini 3.8 Flash", availability: "always" }],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_PATH)) {
        if (init.headers?.Authorization === "Bearer tok-dead") {
          return new Response(JSON.stringify({ error: "unauthorized" }), { status: 401 });
        }
        return new Response(
          JSON.stringify({
            status: "active",
            accessTier: "limited",
            freebucks: {
              daily: { limit: 20, spent: 3, remaining: 17, resetAt: "2026-12-23T05:00:00.000Z" },
              wallet: { balance: 0 },
              prices: { "google/gemini-3.8-flash": 0 },
            },
          }),
          { status: 200 }
        );
      }
      return new Response("not found", { status: 404 });
    };

    const mgr = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      cliCredentialsPath: credPath,
      cliBinaryPath: "/usr/local/bin/freebuff",
      fetchImpl: mockFetch,
      execFileSyncImpl: () => "0.2.39\n",
    });

    await mgr.startBrowserLogin();
    const poll = await mgr.pollBrowserLogin();
    assert.equal(poll.status, "success");
    assert.equal(poll.state.cli.signedIn, true);
    assert.equal(poll.state.cli.email, "synced@example.com");
    assert.equal(poll.state.accounts[0].usage.daily.remaining, 17);

    const written = JSON.parse(fs.readFileSync(credPath, "utf8"));
    assert.equal(written.otherProfile.keep, true);
    assert.equal(written.default.authToken, "tok-oauth-synced");
    assert.equal(written.default.email, "synced@example.com");
    assert.equal(written.default.fingerprintHash, "fp-hash-sync");
    if (process.platform !== "win32") assert.equal(fs.statSync(credPath).mode & 0o777, 0o600);

    // Separate manager with a dead token and no CLI credentials must refuse to write dead token to CLI store.
    const deadDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-dead-sync-"));
    try {
      const deadCredPath = path.join(deadDir, "credentials.json");
      const deadMgr = freebuff.createFreebuffProviderManager({
        storePath: path.join(deadDir, "freebuff-accounts.json"),
        deviceKeyPath: path.join(deadDir, "freebuff-device-key.json"),
        cliCredentialsPath: deadCredPath,
        fetchImpl: mockFetch,
        execFileSyncImpl: () => "0.2.39\n",
      });
      deadMgr.addAccount({ apiKey: "tok-dead", email: "dead@example.com", setActive: true });
      const syncRes = await deadMgr.syncOAuthCredentials();
      assert.equal(syncRes.ok, false);
      assert.equal(fs.existsSync(deadCredPath), false);
    } finally {
      fs.rmSync(deadDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff 403 banned/suspended is surfaced as Suspended (not Re-sign in) and openAddAccountModal('freebuff') starts device login", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-banned-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const statePath = path.join(dir, "freebuff-state.json");

    // 1. Server returns HTTP 403 with {"status":"banned"} from /api/v1/freebuff/session.
    const bannedMgr = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      statePath,
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            status: "banned",
            pickerCountryCode: "US",
            countryVerified: false,
            verificationCanChangeAccess: true,
            verificationReason: "eligible",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        ),
    });
    bannedMgr.addAccount({ apiKey: "tok-banned", userId: "u-banned", email: "banned@example.com", setActive: true });
    await assert.rejects(() => bannedMgr.fetchUsage("", { force: true }), /banned/i);
    const bannedAcct = bannedMgr.listAccounts().accounts[0];
    assert.equal(bannedAcct.usage.accountSuspended, true);
    assert.equal(bannedAcct.usage.authExpired, false);
    assert.equal(bannedAcct.usage.suspendedReason, "banned");
    assert.equal(bannedAcct.plan, "Suspended");
    assert.equal(bannedAcct.usage.fiveHour.label, "Suspended");
    assert.equal(bannedAcct.usage.weekly.label, "HTTP 403");

    // 2. Server returns HTTP 403 with {"error":"account_suspended","message":"..."} -> preserves server message.
    const suspMgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-susp.json"),
      deviceKeyPath: path.join(dir, "freebuff-susp-dk.json"),
      statePath: path.join(dir, "freebuff-susp-state.json"),
      fetchImpl: async () =>
        new Response(
          JSON.stringify({
            error: "account_suspended",
            message: "Your account has been suspended for activity that violates the Freebuff terms of service.",
          }),
          { status: 403, headers: { "Content-Type": "application/json" } }
        ),
    });
    suspMgr.addAccount({ apiKey: "tok-susp", userId: "u-susp", email: "susp@example.com", setActive: true });
    await assert.rejects(() => suspMgr.fetchUsage("", { force: true }), /suspended/i);
    const suspAcct = suspMgr.listAccounts().accounts[0];
    assert.equal(suspAcct.usage.accountSuspended, true);
    assert.equal(suspAcct.usage.authExpired, false);
    assert.match(suspAcct.usage.error, /terms of service/i);

    // 3. Generic 403 without banned/suspended body still sets authExpired.
    const genericMgr = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "freebuff-403-generic.json"),
      deviceKeyPath: path.join(dir, "freebuff-403-dk.json"),
      statePath: path.join(dir, "freebuff-403-state.json"),
      fetchImpl: async () => new Response(JSON.stringify({ error: "forbidden" }), { status: 403 }),
    });
    genericMgr.addAccount({ apiKey: "tok-403", userId: "u-403", label: "Generic403", setActive: true });
    await assert.rejects(() => genericMgr.fetchUsage("", { force: true }), /HTTP 403/);
    const genericAcct = genericMgr.listAccounts().accounts[0];
    assert.equal(genericAcct.usage.authExpired, true);
    assert.equal(genericAcct.usage.accountSuspended, false);
    assert.equal(genericAcct.plan, "Re-sign in");

    // 4. live.js handles accountSuspended as Suspended and triggers startDeviceLogin on openAddAccountModal("freebuff").
    const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
    assert.match(liveJs, /fbAcctUsage\?\.accountSuspended/);
    assert.match(
      liveJs,
      /else if \(initialType === "freebuff"\) \{\s*collapseProviderPanels\(\);\s*freebuffBtn\.focus\(\);\s*void startDeviceLogin\("freebuff", "\/_agy\/providers\/freebuff\/accounts\/login-start", \{\}, "Freebuff"\);\s*\}/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff removeAccount clears matching CLI credentials so removed accounts stay gone", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-remove-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const statePath = path.join(dir, "freebuff-state.json");
    const credPath = path.join(dir, "credentials.json");

    // 1. CLI-only account (empty freebuff-accounts.json, entry only in credentials.json).
    fs.writeFileSync(
      credPath,
      JSON.stringify({
        default: {
          id: "u-cli-only",
          name: "CLI Only",
          email: "clionly@example.com",
          authToken: "tok-cli-only",
        },
        otherProfile: { keep: true },
      }),
      { mode: 0o600 }
    );
    const mgr1 = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      statePath,
      cliCredentialsPath: credPath,
    });
    const before1 = mgr1.listAccounts();
    assert.equal(before1.accounts.length, 1);
    assert.equal(before1.accounts[0].cliManaged, true);
    const cliOnlyId = before1.accounts[0].id;

    const after1 = mgr1.removeAccount(cliOnlyId);
    assert.equal(after1.connected, false);
    assert.equal(after1.activeAccountId, "");
    assert.deepEqual(after1.accounts, []);
    assert.equal(after1.cli.signedIn, false);

    const savedCreds1 = JSON.parse(fs.readFileSync(credPath, "utf8"));
    assert.equal(savedCreds1.default, undefined);
    assert.deepEqual(savedCreds1.otherProfile, { keep: true });
    if (process.platform !== "win32") assert.equal(fs.statSync(credPath).mode & 0o777, 0o600);

    // Reloading a fresh manager instance must still see an empty account list.
    const reloaded1 = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      statePath,
      cliCredentialsPath: credPath,
    });
    assert.deepEqual(reloaded1.listAccounts().accounts, []);

    // 2. Stored account synced to credentials.json alongside a second stored account.
    const mgr2 = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      statePath,
      cliCredentialsPath: credPath,
    });
    mgr2.addAccount({ apiKey: "tok-a", userId: "u-a", email: "a@example.com", label: "Acct A", setActive: true });
    mgr2.addAccount({ apiKey: "tok-b", userId: "u-b", email: "b@example.com", label: "Acct B", setActive: false });
    const acctA = mgr2.listAccounts().accounts.find((a) => a.email === "a@example.com");
    const acctB = mgr2.listAccounts().accounts.find((a) => a.email === "b@example.com");
    mgr2.syncAccountToCliCredentials({ apiKey: "tok-a", userId: "u-a", email: "a@example.com", name: "Acct A" });

    const after2 = mgr2.removeAccount(acctA.id);
    assert.equal(after2.accounts.length, 1);
    assert.equal(after2.accounts[0].id, acctB.id);
    assert.equal(after2.activeAccountId, acctB.id);
    const savedCreds2 = JSON.parse(fs.readFileSync(credPath, "utf8"));
    assert.equal(savedCreds2.default, undefined);
    assert.deepEqual(savedCreds2.otherProfile, { keep: true });
    const savedStore2 = JSON.parse(fs.readFileSync(storePath, "utf8"));
    assert.equal(savedStore2.accounts.length, 1);
    assert.equal(savedStore2.accounts[0].id, acctB.id);

    // 3. Direct top-level credentials.json shape.
    const directCredPath = path.join(dir, "direct-credentials.json");
    fs.writeFileSync(
      directCredPath,
      JSON.stringify({
        id: "u-direct",
        name: "Direct User",
        email: "direct@example.com",
        authToken: "tok-direct",
        customFlag: "keep-me",
      }),
      { mode: 0o600 }
    );
    const mgr3 = freebuff.createFreebuffProviderManager({
      storePath: path.join(dir, "direct-accounts.json"),
      deviceKeyPath,
      statePath: path.join(dir, "direct-state.json"),
      cliCredentialsPath: directCredPath,
    });
    const directId = mgr3.listAccounts().accounts[0].id;
    const after3 = mgr3.removeAccount(directId);
    assert.deepEqual(after3.accounts, []);
    const savedDirect = JSON.parse(fs.readFileSync(directCredPath, "utf8"));
    assert.equal(savedDirect.authToken, undefined);
    assert.equal(savedDirect.email, undefined);
    assert.equal(savedDirect.customFlag, "keep-me");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Freebuff 409 freebuff_catalog_stale during session admission and completion refreshes catalog with accountOverride and clears stale sibling sessions", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-freebuff-stale-repro-"));
  try {
    const storePath = path.join(dir, "freebuff-accounts.json");
    const deviceKeyPath = path.join(dir, "freebuff-device-key.json");
    const statePath = path.join(dir, "freebuff-state.json");
    const cliCredPath = path.join(dir, "cli-credentials.json");

    // Scenario A: CLI fallback account (not in store.accounts) hits 409 freebuff_catalog_stale
    // on POST /api/v1/freebuff/session/admission after refreshCatalog returned a stale catalog.
    let catalogFetches = 0;
    let admissionCalls = [];
    let completionCalls = [];
    let registeredCount = 0;

    const staleBody = JSON.stringify({
      error: freebuff.FREEBUFF_CATALOG_STALE_ERROR,
      message: "This model list is out of date. Refresh the model list and try again.",
    });

    const mockFetch = async (url, init = {}) => {
      const headers = init.headers || {};
      const body = init.body || "";

      if (url.endsWith(freebuff.FREEBUFF_DEVICE_KEYS_PATH)) {
        registeredCount += 1;
        return new Response(JSON.stringify({ keyId: "dk_repro_1" }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_MODEL_CATALOG_PATH)) {
        catalogFetches += 1;
        const fetchId = catalogFetches === 1 ? "fetch-stale-1" : "fetch-fresh-2";
        const handle = catalogFetches === 1 ? "fbm1.stale" : "fbm1.fresh";
        return new Response(
          JSON.stringify({
            fetchId,
            refreshAt: new Date(Date.now() + 3600_000).toISOString(),
            rows: [
              {
                key: "deepseek/deepseek-v4.1-flash",
                handle,
                displayName: "DeepSeek V4.1 Flash",
                availability: "always",
                premium: false,
              },
              {
                key: "google/gemini-3.8-flash",
                handle: `${handle}-gemini`,
                displayName: "Gemini 3.8 Flash",
                availability: "always",
                premium: false,
              },
            ],
          }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_SESSION_ADMISSION_PATH)) {
        const fetchId = headers[freebuff.FREEBUFF_CATALOG_FETCH_HEADER] || "";
        const handle = headers[freebuff.FREEBUFF_MODEL_HEADER] || "";
        const instanceId = headers[freebuff.FREEBUFF_INSTANCE_HEADER] || "";
        admissionCalls.push({ fetchId, handle, instanceId });
        if (fetchId !== "fetch-fresh-2") {
          return new Response(staleBody, { status: 409 });
        }
        return new Response(
          JSON.stringify({ status: "active", instanceId, remainingMs: 3600_000 }),
          { status: 200 }
        );
      }
      if (url.endsWith(freebuff.FREEBUFF_AGENT_RUNS_PATH)) {
        return new Response(JSON.stringify({ runId: "srv-run-repro", success: true }), { status: 200 });
      }
      if (url.endsWith(freebuff.FREEBUFF_CHAT_COMPLETIONS_PATH)) {
        const parsed = JSON.parse(body);
        const fetchId = headers[freebuff.FREEBUFF_CATALOG_FETCH_HEADER] || "";
        completionCalls.push({ fetchId, model: parsed.model, clientId: parsed.codebuff_metadata?.client_id });
        if (fetchId !== "fetch-fresh-2") {
          return new Response(staleBody, { status: 409 });
        }
        return new Response(JSON.stringify({ id: "cmpl_repro_ok", choices: [] }), { status: 200 });
      }
      return new Response("not found", { status: 404 });
    };

    const mgr = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      statePath,
      cliCredentialsPath: cliCredPath,
      fetchImpl: mockFetch,
    });

    const overrideAcct = {
      id: "fb_override_only",
      apiKey: "tok-override-only",
      userId: "usr-override",
      email: "override@example.com",
      baseUrl: "https://www.codebuff.com",
      inPool: true,
    };

    // Prime stale catalog for overrideAcct so the first admission sends fetch-stale-1.
    await mgr.refreshCatalog(overrideAcct.id, { accountOverride: overrideAcct, allowCliFallback: false });
    assert.equal(catalogFetches, 1);

    const out = await mgr.fetchChatCompletion(
      { model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "hi" }] },
      { accountId: overrideAcct.id, modelKey: "deepseek/deepseek-v4.1-flash", accountOverride: overrideAcct, allowCliFallback: false }
    );
    assert.equal(out.response.status, 200);
    assert.equal(catalogFetches, 2, "refreshCatalog must re-fetch using accountOverride on 409");
    assert.equal(admissionCalls.length, 2);
    assert.equal(admissionCalls[0].fetchId, "fetch-stale-1");
    assert.equal(admissionCalls[1].fetchId, "fetch-fresh-2");
    assert.equal(admissionCalls[1].handle, "fbm1.fresh");
    assert.equal(admissionCalls[1].instanceId, admissionCalls[0].instanceId, "stale catalog retry must preserve instanceId");
    assert.equal(completionCalls.length, 1);
    assert.equal(completionCalls[0].fetchId, "fetch-fresh-2");
    assert.equal(completionCalls[0].model, "fbm1.fresh");
    assert.ok(registeredCount >= 1);

    // Scenario B: Stale sibling session persisted on disk is invalidated once refreshCatalog updates fetchId,
    // and fetchChatCompletion 409 stale retry keeps accountOverride.
    const saved = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const future = Date.now() + 30 * 60_000;
    saved.sessions[`${overrideAcct.id}|google/gemini-3.8-flash`] = {
      instanceId: "cli:sibling-old",
      fetchId: "fetch-stale-1",
      handle: "fbm1.stale-gemini",
      expiresAtMs: future,
      modelKey: "google/gemini-3.8-flash",
    };
    saved.sessions[`${overrideAcct.id}|deepseek/deepseek-v4.1-flash`] = {
      instanceId: "cli:current-old",
      fetchId: "fetch-stale-1",
      handle: "fbm1.stale",
      expiresAtMs: future,
      modelKey: "deepseek/deepseek-v4.1-flash",
    };
    fs.writeFileSync(statePath, JSON.stringify(saved), { mode: 0o600 });

    const mgr2 = freebuff.createFreebuffProviderManager({
      storePath,
      deviceKeyPath,
      statePath,
      cliCredentialsPath: cliCredPath,
      fetchImpl: mockFetch,
    });
    const beforeCalls = completionCalls.length;
    const beforeAdmits = admissionCalls.length;
    const beforeCatalog = catalogFetches;
    const out2 = await mgr2.fetchChatCompletion(
      { model: "deepseek/deepseek-v4.1-flash", messages: [{ role: "user", content: "hi again" }] },
      { accountId: overrideAcct.id, modelKey: "deepseek/deepseek-v4.1-flash", accountOverride: overrideAcct, allowCliFallback: false }
    );
    assert.equal(out2.response.status, 200);
    assert.ok(catalogFetches > beforeCatalog, "completion 409 must refresh catalog with accountOverride");
    assert.ok(admissionCalls.length > beforeAdmits, "completion 409 must re-admit with refreshed catalog");
    assert.equal(completionCalls.slice(beforeCalls).at(-1).fetchId, "fetch-fresh-2");
    const afterSaved = JSON.parse(fs.readFileSync(statePath, "utf8"));
    assert.equal(
      afterSaved.sessions[`${overrideAcct.id}|google/gemini-3.8-flash`],
      undefined,
      "sibling session with stale fetchId must be evicted after catalog refresh"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
