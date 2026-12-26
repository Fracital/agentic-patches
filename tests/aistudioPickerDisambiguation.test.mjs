import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LIVE_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const PERSONA_PATH = path.join(REPO_ROOT, "patches/antigravity/personaMod.js");
const LIVE_SRC = fs.readFileSync(LIVE_PATH, "utf8");

function loadLabelHelpers() {
  const start = LIVE_SRC.indexOf("  function humanizeModelId(");
  const end = LIVE_SRC.indexOf("  function getProviderModelLabel(");
  assert.ok(start > 0 && end > start, "could not locate humanizeModelId/label helper block in live.js");
  const snippet = LIVE_SRC.slice(start, end);
  return vm.runInNewContext(
    `(() => {\n${snippet}\nreturn { humanizeModelId, buildProviderModelLabelMap, describeEmptyProviderCatalog };\n})()`,
    { Date }
  );
}

const LIVE_AISTUDIO_CATALOG_29 = [
  { id: "gemini-helium-tiered-high", label: "Gemini Helium (High)" },
  { id: "gemini-4-neon-xhigh", label: "Gemini Neon (XHigh)" },
  { id: "gemini-4-hydrogen-low", label: "Gemini Hydrogen (Low)" },
  { id: "gemini-2.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
  { id: "gemini-3.8-flash-tiered", label: "gemini-3.8-flash-tiered" },
  { id: "gemini-helium-xhigh", label: "Gemini Helium (XHigh)" },
  { id: "gemini-3.1-flash-image", label: "Gemini 3.1 Flash Image" },
  { id: "gemini-4-carbon-high", label: "Gemini Carbon (High)" },
  { id: "gemini-2.5-flash-thinking", label: "Gemini 3.5 Flash Lite" },
  { id: "gemini-4-neon-low", label: "Gemini Neon (Low)" },
  { id: "gemini-4-carbon-medium", label: "Gemini Carbon (Medium)" },
  { id: "gemini-helium-low", label: "Gemini Helium (Low)" },
  { id: "gemini-4-hydrogen-medium", label: "Gemini Hydrogen (Medium)" },
  { id: "gemini-4-hydrogen-high", label: "Gemini Hydrogen (High)" },
  { id: "gemini-4-hydrogen-tiered-high", label: "Gemini Hydrogen (High)" },
  { id: "gemini-helium-high", label: "Gemini Helium (High)" },
  { id: "gemini-nano-banana-3", label: "Nano Banana 3" },
  { id: "gemini-3-flash", label: "Gemini 3 Flash" },
  { id: "gemini-4-hydrogen-tiered-xhigh", label: "Gemini Hydrogen (XHigh)" },
  { id: "gemini-4-neon-high", label: "Gemini Neon (High)" },
  { id: "gemini-4-hydrogen-xhigh", label: "Gemini Hydrogen (XHigh)" },
  { id: "gemini-3.1-flash-lite", label: "Gemini 3.1 Flash Lite" },
  { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash Lite" },
  { id: "gemini-4-carbon-low", label: "Gemini Carbon (Low)" },
  { id: "gemini-4-hydrogen-sonar", label: "gemini-4-hydrogen-sonar" },
  { id: "gemini-4-neon-medium", label: "Gemini Neon (Medium)" },
  { id: "gemini-2.5-flash", label: "Gemini 3.5 Flash Lite" },
  { id: "gemini-helium-medium", label: "Gemini Helium (Medium)" },
  { id: "gemini-helium-tiered-xhigh", label: "Gemini Helium (XHigh)" },
];

test("buildProviderModelLabelMap produces 29 unique labels for colliding AI Studio catalog", () => {
  const { buildProviderModelLabelMap } = loadLabelHelpers();
  const labelMap = buildProviderModelLabelMap("aistudio", LIVE_AISTUDIO_CATALOG_29);
  assert.equal(labelMap.size, 29);

  const labels = LIVE_AISTUDIO_CATALOG_29.map((m) => labelMap.get(m.id));
  const uniqueLabels = new Set(labels.map((s) => s.toLowerCase()));
  assert.equal(
    uniqueLabels.size,
    29,
    `expected 29 distinct labels, got ${uniqueLabels.size}: ${JSON.stringify(labels)}`
  );

  // Flash Lite collision group resolves to distinct accurate version/variant labels
  assert.equal(labelMap.get("gemini-2.5-flash"), "Gemini 2.5 Flash");
  assert.equal(labelMap.get("gemini-2.5-flash-lite"), "Gemini 2.5 Flash Lite");
  assert.equal(labelMap.get("gemini-2.5-flash-thinking"), "Gemini 2.5 Flash Thinking");
  assert.equal(labelMap.get("gemini-3.5-flash-lite"), "Gemini 3.5 Flash Lite");

  // Helium/Hydrogen High and XHigh collision groups distinguish tiered vs base with clean casing
  assert.equal(labelMap.get("gemini-helium-high"), "Gemini Helium High");
  assert.equal(labelMap.get("gemini-helium-tiered-high"), "Gemini Helium Tiered High");
  assert.equal(labelMap.get("gemini-helium-xhigh"), "Gemini Helium XHigh");
  assert.equal(labelMap.get("gemini-helium-tiered-xhigh"), "Gemini Helium Tiered XHigh");
  assert.equal(labelMap.get("gemini-4-hydrogen-high"), "Gemini 4 Hydrogen High");
  assert.equal(labelMap.get("gemini-4-hydrogen-tiered-high"), "Gemini 4 Hydrogen Tiered High");
  assert.equal(labelMap.get("gemini-4-hydrogen-xhigh"), "Gemini 4 Hydrogen XHigh");
  assert.equal(labelMap.get("gemini-4-hydrogen-tiered-xhigh"), "Gemini 4 Hydrogen Tiered XHigh");

  // Raw-id fallback labels are humanized cleanly
  assert.equal(labelMap.get("gemini-3.8-flash-tiered"), "Gemini 3.8 Flash Tiered");
  assert.equal(labelMap.get("gemini-4-hydrogen-sonar"), "Gemini 4 Hydrogen Sonar");

  // Non-colliding upstream labels stay intact
  assert.equal(labelMap.get("gemini-nano-banana-3"), "Nano Banana 3");
  assert.equal(labelMap.get("gemini-4-neon-xhigh"), "Gemini Neon (XHigh)");
});

test("buildProviderModelLabelMap falls back to raw id when humanized labels still collide", () => {
  const { buildProviderModelLabelMap } = loadLabelHelpers();
  const labelMap = buildProviderModelLabelMap("aistudio", [
    { id: "org-a/my-model", label: "My Model" },
    { id: "org-b/my-model", label: "My Model" },
  ]);
  assert.equal(labelMap.get("org-a/my-model"), "My Model (org-a/my-model)");
  assert.equal(labelMap.get("org-b/my-model"), "My Model (org-b/my-model)");
});

test("describeEmptyProviderCatalog reports upstream errors, cooldowns, and never says Not connected", () => {
  const { describeEmptyProviderCatalog } = loadLabelHelpers();

  const errMsg = describeEmptyProviderCatalog("aistudio", {
    connected: true,
    catalogErrorStatus: 403,
    catalogError: "TOS_VIOLATION: account disabled",
    accounts: [{ inPool: true }],
  });
  assert.match(errMsg, /403/);
  assert.match(errMsg, /TOS_VIOLATION/);
  assert.doesNotMatch(errMsg, /not connected/i);

  const coolMsg = describeEmptyProviderCatalog("aistudio", {
    connected: true,
    accounts: [{ inPool: true, cooldownUntilMs: Date.now() + 45_000 }],
  });
  assert.match(coolMsg, /cooling down/i);
  assert.match(coolMsg, /\d+s/);
  assert.doesNotMatch(coolMsg, /not connected/i);

  const fallbackMsg = describeEmptyProviderCatalog("aistudio", {
    connected: true,
    accounts: [{ inPool: true }],
  });
  assert.match(fallbackMsg, /Connected to AI Studio/i);
  assert.doesNotMatch(fallbackMsg, /not connected/i);
});

test("live.js keeps disconnected providers absent and renders/opens connected empty-catalog providers", () => {
  assert.match(
    LIVE_SRC,
    /const isConnected = Boolean\(hasPooled \|\| entry\?\.connected\);/,
    "providerGroups loop must compute isConnected"
  );
  assert.match(
    LIVE_SRC,
    /if \(pModels\.length === 0 && !isConnected\) continue;/,
    "providerGroups loop must keep disconnected empty providers absent and show connected empty ones"
  );
  assert.match(
    LIVE_SRC,
    /emptyRow\.setAttribute\("data-agy-provider-empty", providerId\);/,
    "openProviderFamilyFlyout must render truthful empty-state row for connected provider with no models"
  );
  assert.match(
    LIVE_SRC,
    /if \(!hasModels\) \{\s*openProviderFamilyFlyout\(row, providerId, title, models, logoSvg, pop\);\s*return;\s*\}/,
    "clicking a connected empty provider row must open its submenu"
  );
  assert.match(
    LIVE_SRC,
    /buildProviderModelLabelMap\(providerId, modelList\)/,
    "openProviderFamilyFlyout must disambiguate model labels"
  );
  // Ensure openProviderFamilyFlyout no longer bails out on empty models
  const flyStart = LIVE_SRC.indexOf("const openProviderFamilyFlyout =");
  const flySlice = LIVE_SRC.slice(flyStart, flyStart + 420);
  assert.doesNotMatch(flySlice, /models\.length === 0\) return;/);
});

test("personaMod createAiStudioProviderManager tracks catalogError on HTTP 403 and clears it on success", async () => {
  const personaMod = require(PERSONA_PATH);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ais-cat-err-"));
  const storePath = path.join(tmpDir, "aistudio-accounts.json");
  let mode = "error403";
  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      fetchImpl: async () => {
        if (mode === "error403") {
          return {
            ok: false,
            status: 403,
            text: async () => JSON.stringify({ error: { message: "TOS_VIOLATION" } }),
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
      email: "test@example.com",
      accessToken: "ya29.test",
      refreshToken: "1//test",
    });

    await mgr.refreshModels();
    const errState = mgr.listAccounts();
    assert.equal(errState.connected, true);
    assert.equal(errState.catalog.length, 0);
    assert.equal(errState.catalogErrorStatus, 403);
    assert.equal(errState.catalogError, "TOS_VIOLATION");

    mode = "ok";
    await mgr.refreshModels();
    const okState = mgr.listAccounts();
    assert.equal(okState.catalog.length, 1);
    assert.equal(okState.catalogError, undefined);
    assert.equal(okState.catalogErrorStatus, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("personaMod createAiStudioProviderManager OAuth calls generativelanguage without X-Aicode-Account-Track", async () => {
  const personaMod = require(PERSONA_PATH);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ais-gl-oauth-"));
  const storePath = path.join(tmpDir, "aistudio-accounts.json");
  const seen = [];
  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      fetchImpl: async (url, opts) => {
        seen.push({ url, method: opts?.method, headers: opts?.headers || {} });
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
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
        };
      },
    });
    mgr.addOAuthAccount({
      email: "test@example.com",
      accessToken: "ya29.test",
      refreshToken: "1//test",
    });

    await mgr.refreshModels();
    const state = mgr.listAccounts();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://alkalimakersuite-pa.clients6.google.com/v1beta/models");
    assert.equal(seen[0].method, "GET");
    assert.equal(seen[0].headers.Authorization, "Bearer ya29.test");
    assert.equal(seen[0].headers["X-Aicode-Account-Track"], undefined);
    assert.equal(state.connected, true);
    assert.equal(state.catalog.length, 2);
    assert.equal(state.catalogError, undefined);
    assert.equal(state.catalogErrorStatus, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("personaMod returns actionable message on 403 ACCESS_TOKEN_SCOPE_INSUFFICIENT and clears error on valid OAuth relink", async () => {
  const personaMod = require(PERSONA_PATH);
  const { describeEmptyProviderCatalog } = loadLabelHelpers();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ais-scope-403-"));
  const storePath = path.join(tmpDir, "aistudio-accounts.json");
  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      fetchImpl: async (url, opts) => {
        if (opts?.headers?.Authorization === "Bearer ya29.goodscope") {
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
        }
        return {
          ok: false,
          status: 403,
          text: async () =>
            JSON.stringify({
              error: {
                code: 403,
                message: "Request had insufficient authentication scopes.",
                status: "PERMISSION_DENIED",
                details: [
                  {
                    "@type": "type.googleapis.com/google.rpc.ErrorInfo",
                    reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT",
                  },
                ],
              },
            }),
        };
      },
    });
    mgr.addOAuthAccount({
      email: "user@example.com",
      accessToken: "ya29.badscope",
      refreshToken: "1//badscope",
    });

    await mgr.refreshModels();
    const errState = mgr.listAccounts();
    assert.equal(errState.catalog.length, 0);
    assert.equal(errState.catalogErrorStatus, 403);
    assert.equal(errState.catalogErrorCode, "reauth_required");
    assert.match(errState.catalogError, /Request had insufficient authentication scopes\./);
    assert.match(errState.catalogError, /aistudio\.google\.com/);
    assert.doesNotMatch(errState.catalogError, /https:\/\/aistudio\.google\.com\/app\/apikey/);
    assert.match(errState.catalogError, /Settings -> Accounts/);

    const displayText = describeEmptyProviderCatalog("aistudio", errState);
    assert.match(displayText, /HTTP 403/);
    assert.doesNotMatch(displayText, /https:\/\/aistudio\.google\.com\/app\/apikey/);
    assert.match(displayText, /aistudio\.google\.com/);

    // Re-linking with a valid OAuth token clears the stale scope error and loads models.
    mgr.addOAuthAccount({ email: "user@example.com", accessToken: "ya29.goodscope", setActive: true });
    assert.equal(mgr.listAccounts().catalogError, undefined);
    await mgr.refreshModels();
    const okState = mgr.listAccounts();
    assert.equal(okState.catalog.length, 1);
    assert.equal(okState.catalogError, undefined);
    assert.equal(okState.catalogErrorCode, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("personaMod refreshes expired AI Studio OAuth token proactively and persists new token", async () => {
  const personaMod = require(PERSONA_PATH);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ais-refresh-ok-"));
  const storePath = path.join(tmpDir, "aistudio-accounts.json");
  const nowMs = 1_800_000_000_000;
  const calls = [];
  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      now: () => nowMs,
      oauthTokenUrl: "https://oauth2.googleapis.com/token",
      fetchImpl: async (url, opts) => {
        calls.push({ url, method: opts?.method, body: opts?.body || "", auth: opts?.headers?.Authorization || "" });
        if (url === "https://oauth2.googleapis.com/token") {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              access_token: "ya29.refreshed",
              expires_in: 3600,
              refresh_token: "1//rotated",
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            models: [
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                supportedGenerationMethods: ["generateContent"],
              },
            ],
          }),
        };
      },
    });
    mgr.addOAuthAccount({
      email: "exp@example.com",
      accessToken: "ya29.expired",
      refreshToken: "1//old",
      clientId: "test-client-id.apps.googleusercontent.com",
      clientSecret: "test-secret",
      expiresAtMs: nowMs - 10_000,
    });

    await mgr.refreshModels();
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "https://oauth2.googleapis.com/token");
    assert.match(calls[0].body, /grant_type=refresh_token/);
    assert.match(calls[0].body, /refresh_token=1%2F%2Fold/);
    assert.equal(calls[1].auth, "Bearer ya29.refreshed");

    const saved = JSON.parse(fs.readFileSync(storePath, "utf8"));
    assert.equal(saved.accounts[0].accessToken, "ya29.refreshed");
    assert.equal(saved.accounts[0].refreshToken, "1//rotated");
    assert.equal(saved.accounts[0].expiresAtMs, nowMs + 3_600_000);
    assert.equal(mgr.listAccounts().catalog.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("personaMod retries AI Studio models on HTTP 401 after refresh and reports reauth_required on refresh failure", async () => {
  const personaMod = require(PERSONA_PATH);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-ais-refresh-401-"));
  const storePath = path.join(tmpDir, "aistudio-accounts.json");
  let refreshShouldFail = false;
  let modelsAttempts = 0;
  try {
    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      oauthTokenUrl: "https://oauth2.googleapis.com/token",
      fetchImpl: async (url, opts) => {
        if (url === "https://oauth2.googleapis.com/token") {
          if (refreshShouldFail) {
            return {
              ok: false,
              status: 400,
              json: async () => ({ error: "invalid_grant", error_description: "Token has been expired or revoked." }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ access_token: "ya29.after401", expires_in: 3600 }),
          };
        }
        modelsAttempts += 1;
        if (opts?.headers?.Authorization === "Bearer ya29.stale") {
          return { ok: false, status: 401, text: async () => JSON.stringify({ error: { message: "UNAUTHENTICATED" } }) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            models: [{ name: "models/gemini-2.5-flash", displayName: "Gemini 2.5 Flash", supportedGenerationMethods: ["generateContent"] }],
          }),
        };
      },
    });
    mgr.addOAuthAccount({
      email: "r401@example.com",
      accessToken: "ya29.stale",
      refreshToken: "1//valid",
      expiresAtMs: Date.now() + 600_000,
    });

    await mgr.refreshModels();
    assert.equal(modelsAttempts, 2);
    assert.equal(mgr.listAccounts().catalog.length, 1);

    // Now simulate failed refresh on an expired token.
    refreshShouldFail = true;
    mgr.addOAuthAccount({
      email: "r401@example.com",
      accessToken: "ya29.dead",
      refreshToken: "1//revoked",
      expiresAtMs: Date.now() - 5_000,
    });
    await mgr.refreshModels();
    const failState = mgr.listAccounts();
    assert.equal(failState.catalog.length, 0);
    assert.equal(failState.catalogErrorCode, "reauth_required");
    assert.match(failState.catalogError, /refresh failed/i);
    assert.match(failState.catalogError, /Token has been expired or revoked/);
    assert.doesNotMatch(failState.catalogError, /https:\/\/aistudio\.google\.com\/app\/apikey/);
    assert.match(failState.catalogError, /Sign in again with Google in Settings -> Accounts/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live.js provides OAuth sign-in affordance and removes API key UI for AI Studio scope errors", () => {
  assert.doesNotMatch(LIVE_SRC, /openAddAccountModal\("aistudio-key"\)/);
  assert.doesNotMatch(LIVE_SRC, /data-agy-aistudio-add-key/);
  assert.doesNotMatch(LIVE_SRC, /Needs API key/);
  assert.doesNotMatch(LIVE_SRC, /initialType === "aistudio-key"/);
  assert.match(LIVE_SRC, /data-agy-aistudio-signin/);
  assert.match(LIVE_SRC, /Sign in with Google/);
});
