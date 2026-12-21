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
      if (url.endsWith(freebuff.FREEBUFF_CHAT_COMPLETIONS_PATH)) {
        completionCallCount += 1;
        const parsed = JSON.parse(body);
        assert.equal(parsed.codebuff_metadata?.cost_mode, "free");
        assert.ok(parsed.codebuff_metadata?.run_id);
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
