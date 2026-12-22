import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  isSuspendedAccountResponse,
  buildCombinedQuotaResponse,
  mergeAvailableModelsQuota,
} = require("../patches/antigravity/accountProxy.js");
const {
  consumeStreamingDsmlText,
  extractDsmlToolCallsFromText,
  createTokenmaxxingManager,
} = require("../patches/antigravity/personaMod.js");

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");

function withIsolatedProfileEnv(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-suspended-toggle-"));
  const home = path.join(root, "home");
  const stateDir = path.join(root, "state");
  const cfgDir = path.join(root, "config");
  const profDir = path.join(stateDir, "profiles", "dingallen47");
  fs.mkdirSync(profDir, { recursive: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(
    path.join(profDir, "jetski-standalone-oauth-token"),
    JSON.stringify({
      email: "dingallen47@gmail.com",
      access_token: "tok-test",
      refresh_token: "ref-test",
      expiry_date: Date.now() + 3600_000,
    })
  );
  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
  };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  return Promise.resolve()
    .then(() => fn({ root, home, profDir, stateDir, cfgDir }))
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(root, { recursive: true, force: true });
    });
}

test("enableProfile clears disabledProfiles, cooldowns, and suspended state", async () => {
  await withIsolatedProfileEnv(async () => {
    const mgr = new AccountProxyManager();
    mgr.disabledProfiles.add("dingallen47");
    mgr.markSuspended("dingallen47", 12 * 3600_000);
    mgr.setCooldown("dingallen47", Date.now() + 600_000);

    const before = mgr.getStatus().profiles.find((p) => p.name === "dingallen47");
    assert.ok(before, "Expected dingallen47 profile in status");
    assert.equal(before.suspended, true);
    assert.equal(before.inPool, false);

    mgr.enableProfile("dingallen47");
    const after = mgr.getStatus().profiles.find((p) => p.name === "dingallen47");
    assert.equal(after.suspended, false);
    assert.equal(after.inPool, true);
    assert.equal(after.inCooldown, false);
  });
});

test("switchProfile clears suspended state when clearCooldown is not false", async () => {
  await withIsolatedProfileEnv(async () => {
    const mgr = new AccountProxyManager();
    mgr.markSuspended("dingallen47", 12 * 3600_000);
    assert.equal(mgr.isSuspendedProfile("dingallen47"), true);

    await mgr.switchProfile("dingallen47", { syncDisk: false });
    assert.equal(mgr.isSuspendedProfile("dingallen47"), false);
  });
});

test("live.js never disables account toggle on suspended and clears suspended optimistically", () => {
  assert.match(LIVE_JS, /toggle\.disabled = inPool \? !canDisable : !canEnable;/);
  assert.doesNotMatch(LIVE_JS, /toggle\.disabled = inPool \? !canDisable : suspended \|\| !canEnable;/);
  assert.match(LIVE_JS, /next \? \{ inPool: true, suspended: false \} : \{ inPool: false, active: false \}/);
  assert.match(LIVE_JS, /if \(inPool && typeof bridge\?\.switchProfile === "function"\)/);
  assert.match(LIVE_JS, /applyOptimisticProfileMutation\(profile, \{ active: true, suspended: false \}\)/);
});

test("formatCooldown formats seconds, minutes, hours, and days cleanly and ticker cleans up", () => {
  const start = LIVE_JS.indexOf("  function formatCooldown(sec) {");
  const end = LIVE_JS.indexOf("  function formatPct(frac) {", start);
  assert.ok(start >= 0 && end > start, "Expected formatCooldown helper block in live.js");
  const formatCooldown = vm.runInNewContext(`${LIVE_JS.slice(start, end)}; formatCooldown`);
  assert.equal(formatCooldown(0), "");
  assert.equal(formatCooldown(45), "45s");
  assert.equal(formatCooldown(125), "2m 5s");
  assert.equal(formatCooldown(120), "2m");
  assert.equal(formatCooldown(3665), "1h 1m 5s");
  assert.equal(formatCooldown(90061), "1d 1h 1m");
  assert.match(LIVE_JS, /function stampCooldownBadge\(el, untilMs/);
  assert.match(LIVE_JS, /const cooldownTickerId = setInterval\(/);
  assert.match(LIVE_JS, /clearInterval\(cooldownTickerId\)/);
});

test("isSuspendedAccountResponse ignores bare 403, HTTP 400, and non-suspension errors", () => {
  assert.equal(isSuspendedAccountResponse(403, ""), false);
  assert.equal(
    isSuspendedAccountResponse(400, '{"error":{"message":"Account suspended"}}'),
    false
  );
  assert.equal(
    isSuspendedAccountResponse(400, '{"error":{"details":[{"violations":[{"description":"bad"}]}]}}'),
    false
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"status":"PERMISSION_DENIED","message":"Transient permission check failed"}}'),
    false
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"details":[{"fieldViolations":[{"field":"model"}]}]}}'),
    false
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"details":[{"reason":"SERVICE_DISABLED"}],"message":"Cloud Code API is disabled"}}'),
    false
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"reason":"SUBSCRIPTION_REQUIRED","message":"not eligible for valid license"}}'),
    false
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"status":"PERMISSION_DENIED","message":"Account suspended"}}'),
    true
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"reason":"ACCOUNT_SUSPENDED"}}'),
    true
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"message":"Your account has been suspended."}}'),
    true
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"message":"Your access to Antigravity has been suspended"}}'),
    true
  );
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"reason":"TERMS_OF_SERVICE_VIOLATION"}}'),
    true
  );
});

test("personaMod strips leaked MiniMax raw tool delimiters in streaming and non-streaming modes", () => {
  const sample =
    'Before.\n]<]minimax[>[]<]minimax[>[cd /tmp && ls]<]minimax[>[]<]minimax[>[25000]<]minimax[>[]<]minimax[>[Read wiring5 final report]<]minimax[>[]<]minimax[>[\nAfter.';
  assert.equal(extractDsmlToolCallsFromText(sample).cleanText, "Before.\n\nAfter.");

  const streamSingle = { inDsml: false, dsmlBuf: "" };
  const s1 = consumeStreamingDsmlText(sample, streamSingle, false);
  const s2 = consumeStreamingDsmlText("", streamSingle, true);
  assert.equal((s1.emitText + s2.emitText).trim(), "Before.\n\nAfter.");

  const streamChunked = { inDsml: false, dsmlBuf: "" };
  let chunkOut = "";
  for (let i = 0; i < sample.length; i += 3) {
    chunkOut += consumeStreamingDsmlText(sample.slice(i, i + 3), streamChunked, false).emitText;
  }
  chunkOut += consumeStreamingDsmlText("", streamChunked, true).emitText;
  assert.equal(chunkOut.trim(), "Before.\n\nAfter.");

  const xmlSample = 'Hi <minimax:tool_call><invoke name="run"></invoke></minimax:tool_call> bye';
  assert.equal(extractDsmlToolCallsFromText(xmlSample).cleanText, "Hi  bye");
  const streamXml = { inDsml: false, dsmlBuf: "" };
  let xmlOut = "";
  for (const ch of xmlSample) {
    xmlOut += consumeStreamingDsmlText(ch, streamXml, false).emitText;
  }
  xmlOut += consumeStreamingDsmlText("", streamXml, true).emitText;
  assert.equal(xmlOut.trim(), "Hi  bye");
});

test("startGoogleOAuthSession builds Google OAuth PKCE URL and live.js uses HTTP fallback", async () => {
  await withIsolatedProfileEnv(async () => {
    const mgr = new AccountProxyManager();
    mgr.port = 29413;
    mgr.extractOAuthClientPairs = () => ({
      clientIds: ["test-client-id.apps.googleusercontent.com"],
      clientSecrets: ["test-client-secret"],
    });
    const res = mgr.startGoogleOAuthSession();
    assert.equal(res.ok, true);
    assert.ok(res.sessionId);
    assert.ok(res.state);
    assert.equal(res.redirectUri, "http://127.0.0.1:29413/oauth2callback");
    assert.ok(res.authUrl.startsWith("https://accounts.google.com/o/oauth2/v2/auth?"));
    assert.match(res.authUrl, /code_challenge_method=S256/);
    assert.match(LIVE_JS, /\/_agy\/providers\/google\/accounts\/login-start/);
    assert.match(LIVE_JS, /\/_agy\/providers\/google\/accounts\/login-poll/);
    assert.match(LIVE_JS, /\/_agy\/providers\/google\/accounts\/login-complete/);
    assert.doesNotMatch(LIVE_JS, /Gemini sign-in bridge is unavailable on this host\./);
  });
});

test("enhanceOpenUsagePopup uses compact per-account matrix without emails or PII", () => {
  const start = LIVE_JS.indexOf("  function enhanceOpenUsagePopup() {");
  const end = LIVE_JS.indexOf("  function buildPersonaModCard() {", start);
  assert.ok(start >= 0 && end > start);
  const body = LIVE_JS.slice(start, end);
  assert.match(body, /agy-usage-matrix/);
  assert.match(body, /agy-usage-acct-dot/);
  assert.match(body, /agy-usage-acct-plan/);
  assert.doesNotMatch(body, /getProfileDisplayLabel\(/);
  assert.doesNotMatch(body, /acct\.label \|\| acct\.userName \|\| acct\.email/);
  assert.doesNotMatch(body, /acct\.label \|\| acct\.email \|\| acct\.name/);
  assert.match(body, /"G 5h", "G Wk", "C 5h", "C Wk"/);
  assert.match(body, /"5h", "Wk"/);
  assert.match(body, /brand:\s*"Gemini"/);
  assert.match(body, /brand:\s*"MiniMax"/);
  assert.match(body, /brand:\s*"Claude"/);
  assert.match(body, /brand:\s*"DeepSeek"/);
  assert.match(body, /brand:\s*"ChatGPT"/);
  assert.match(body, /brand:\s*"OpenCode"/);
});

test("resolveGoogleOAuthClient prefers 1071006060591 clientId over index 1 when oauth_client_match.json is missing", async () => {
  await withIsolatedProfileEnv(async () => {
    const mgr = new AccountProxyManager();
    mgr.extractOAuthClientPairs = () => ({
      clientIds: [
        "30060185654-aaa.apps.googleusercontent.com",
        "884354919052-ineligible.apps.googleusercontent.com",
        "914179992604-bbb.apps.googleusercontent.com",
        "1071006060591-real.apps.googleusercontent.com",
      ],
      clientSecrets: ["sec0", "sec1"],
    });
    const pair = mgr.resolveGoogleOAuthClient();
    assert.equal(pair.clientId, "1071006060591-real.apps.googleusercontent.com");
    assert.equal(pair.clientSecret, "sec1");
  });
});

test("buildCombinedQuotaResponse and mergeAvailableModelsQuota use cumulative quota and chooseCandidateOrder prefers non-cooling accounts", async () => {
  const summary = {
    accounts: [{ name: "a" }, { name: "b" }],
    mergedGroups: [
      {
        displayName: "Gemini",
        description: "",
        buckets: [
          {
            bucketId: "weekly",
            displayName: "Weekly",
            window: "weekly",
            bestRemainingFraction: 0.5,
            combinedRemainingFraction: 0.45,
            cumulativeRemainingFraction: 0.9,
            perAccount: {
              a: { remainingFraction: 0.4 },
              b: { remainingFraction: 0.5 },
            },
          },
        ],
      },
    ],
    mergedModels: [
      {
        modelId: "gemini-4-neon-medium",
        bestRemainingFraction: 0.5,
        combinedRemainingFraction: 0.25,
        cumulativeRemainingFraction: 0.9,
      },
    ],
  };

  const summaryResp = buildCombinedQuotaResponse("summary", summary, Date.now());
  assert.equal(summaryResp.groups[0].buckets[0].remainingFraction, 0.9);

  const quotaResp = buildCombinedQuotaResponse("quota", summary, Date.now());
  assert.equal(quotaResp.buckets[0].remainingFraction, 0.9);

  const modelsPayload = {
    models: {
      "gemini-4-neon-medium": {
        quotaInfo: { remainingFraction: 0.1 },
      },
    },
  };
  const merged = mergeAvailableModelsQuota(modelsPayload, summary);
  assert.equal(merged.models["gemini-4-neon-medium"].quotaInfo.remainingFraction, 0.9);

  await withIsolatedProfileEnv(async ({ stateDir }) => {
    const freshDir = path.join(stateDir, "profiles", "fresh-acct");
    fs.mkdirSync(freshDir, { recursive: true });
    fs.writeFileSync(
      path.join(freshDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        email: "fresh@gmail.com",
        access_token: "tok-fresh",
        refresh_token: "ref-fresh",
        expiry_date: Date.now() + 3600_000,
      })
    );
    const mgr = new AccountProxyManager();
    mgr.setCooldown("dingallen47", Date.now() + 3600_000);
    mgr.getCachedQuotaScoreForFamily = (name) => (name === "dingallen47" ? 0.8 : null);
    const order = mgr.chooseCandidateOrder("gemini");
    assert.equal(order[0], "fresh-acct");
    assert.equal(order[1], "dingallen47");
  });
});

test("auth gate guard skips Welcome to Antigravity masking, preserves unmounted sign-in button, and stamps antigravity-cli token", () => {
  const proxySrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
  assert.match(proxySrc, /"antigravity-cli\/antigravity-oauth-token-unified"/);
  assert.match(LIVE_JS, /"to antigravity"/);
  assert.match(LIVE_JS, /foundName\.toLowerCase\(\)\.startsWith\("to "\)/);
  assert.match(LIVE_JS, /const shouldSuppressAuthOverlay = workspaceMounted;/);
  assert.match(LIVE_JS, /__agyAuthGateRecoverAttempts/);
  assert.match(LIVE_JS, /agy-auth-gate-escape-btn/);
  assert.match(LIVE_JS, /recoverBtn\.textContent = "Recover"/);
});

test("renderMenu includes Appearance shortcut calling openAppearanceSettingsFromUi", () => {
  assert.match(LIVE_JS, /mkItemBtn\("Appearance",\s*\{\s*onClick:\s*\(\)\s*=>\s*\{\s*closeMenu\(\);\s*openAppearanceSettingsFromUi\(\);\s*\}/);
  assert.match(LIVE_JS, /function openAppearanceSettingsFromUi\(\)/);
});

test("toggle switches use theme-aware primary-foreground thumb when checked and visible checkbox borders", () => {
  const liveCss = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
  assert.match(
    liveCss,
    /\.agy-provider-toggle:checked \+ \.agy-provider-switch-track::after\s*\{[^}]*background:\s*var\(--primary-foreground/
  );
  assert.match(
    liveCss,
    /\.agy-m3-switch\[aria-checked="true"\] \.agy-m3-switch-thumb\s*\{[^}]*background:\s*var\(--primary-foreground/
  );
  assert.match(
    liveCss,
    /\.agy-mm-switch-input:checked \+ \.agy-mm-switch-track \.agy-mm-switch-thumb\s*\{[^}]*background:\s*var\(--primary-foreground/
  );
  assert.match(
    liveCss,
    /\.agy-opencode-model-check\s*\{[^}]*border:\s*1px solid var\(--muted-foreground/
  );
  assert.match(
    liveCss,
    /\.agy-voice-checkbox\s*\{[^}]*border:\s*1px solid var\(--muted-foreground/
  );
});

test("renderMenu includes View Usage submenu populated by enhanceOpenUsagePopup", () => {
  assert.match(LIVE_JS, /mkSubmenuWrap\("View Usage"/);
  assert.match(LIVE_JS, /data-agy-usage-host",\s*"sidebar-menu"/);
  assert.match(LIVE_JS, /\[data-agy-usage-host="sidebar-menu"\], \[data-agy-usage-host="right-sidebar"\]/);
  assert.match(LIVE_JS, /if \(menuOpen\) enhanceOpenUsagePopup\(\);/);
  assert.doesNotMatch(LIVE_JS, /agy-menu-weekly-rings/);
});

test("createTokenmaxxingManager deduplicates nameless config.json duplicate sharing the same deviceId", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tm-dedupe-"));
  try {
    const configPath = path.join(dir, "config.json");
    const accountsPath = path.join(dir, "tokenmaxxing-accounts.json");
    const usageLogPath = path.join(dir, "usage.jsonl");
    fs.writeFileSync(
      configPath,
      JSON.stringify({
        apiUrl: "https://api.tokenmaxxing.sh",
        wwwUrl: "https://tokenmaxxing.sh",
        deviceId: "dev-1",
        token: "tok-old",
      })
    );
    fs.writeFileSync(
      accountsPath,
      JSON.stringify({
        version: 1,
        activeId: "tm_old",
        accounts: [
          {
            id: "tm_named",
            login: "e9x",
            name: "Susshi",
            email: "",
            apiUrl: "https://api.tokenmaxxing.sh",
            wwwUrl: "https://tokenmaxxing.sh",
            deviceId: "dev-1",
            token: "tok-new",
            updatedAtMs: 1000,
          },
          {
            id: "tm_old",
            login: "",
            name: "",
            email: "",
            apiUrl: "https://api.tokenmaxxing.sh",
            wwwUrl: "https://tokenmaxxing.sh",
            deviceId: "dev-1",
            token: "tok-old",
            updatedAtMs: 2000,
          },
        ],
      })
    );
    const mgr = createTokenmaxxingManager({ configPath, accountsPath, usageLogPath });
    const first = mgr.listAccounts();
    assert.equal(first.accounts.length, 1);
    assert.equal(first.accounts[0].id, "tm_named");
    assert.equal(first.accounts[0].login, "e9x");
    assert.equal(first.accounts[0].active, true);

    const second = mgr.listAccounts();
    assert.equal(second.accounts.length, 1);
    assert.equal(second.accounts[0].id, "tm_named");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("accounts list includes persisted Hide PII toggle that masks labels and tooltips across all providers", () => {
  assert.match(LIVE_JS, /const HIDE_ACCOUNT_PII_STORAGE_KEY = "agy-hide-account-pii";/);
  assert.match(LIVE_JS, /function isHideAccountPiiEnabled\(\)/);
  assert.match(LIVE_JS, /function setHideAccountPiiEnabled\(next\)/);
  assert.match(LIVE_JS, /piiControl\.className = "agy-hide-pii-control";/);
  assert.match(LIVE_JS, /piiText\.textContent = "Hide PII";/);
  assert.match(LIVE_JS, /const maskedLabel = getProfileTypeLabel\(profile\) === "Claude Desktop" \? "Claude" : "Gemini";/);
  assert.match(LIVE_JS, /const displayLabel = hidePii \? "MiniMax" : rawDisplayLabel;/);
  assert.match(LIVE_JS, /const displayLabel = hidePii \? "Tokenmaxxing" : \(login \? `@\$\{login\}` : "Tokenmaxxing"\);/);
});

test("GEMINI_LOGO_SVG uses direct paths without clipPath and uniqueLogoSvg scopes agy-gem IDs", () => {
  const gemStart = LIVE_JS.indexOf("  const GEMINI_LOGO_SVG =");
  const gemEnd = LIVE_JS.indexOf("  const MINIMAX_LOGO_DATA_URI =", gemStart);
  assert.ok(gemStart >= 0 && gemEnd > gemStart);
  const gemBlock = LIVE_JS.slice(gemStart, gemEnd);
  assert.doesNotMatch(gemBlock, /<clipPath/);
  assert.doesNotMatch(gemBlock, /<rect /);
  assert.match(gemBlock, /<path d="M12 1C12\.7/);

  const fnStart = LIVE_JS.indexOf("  let logoSvgSeq = 0;");
  const fnEnd = LIVE_JS.indexOf("  const CHECK_ICON_SVG =", fnStart);
  assert.ok(fnStart >= 0 && fnEnd > fnStart);
  const fn = vm.runInNewContext(`${LIVE_JS.slice(gemStart, gemEnd)}\n${LIVE_JS.slice(fnStart, fnEnd)}\n({ GEMINI_LOGO_SVG, uniqueLogoSvg })`);
  const a = fn.uniqueLogoSvg(fn.GEMINI_LOGO_SVG);
  const b = fn.uniqueLogoSvg(fn.GEMINI_LOGO_SVG);
  assert.match(a, /id="agy-gem-r-1"/);
  assert.match(a, /url\(#agy-gem-r-1\)/);
  assert.match(b, /id="agy-gem-r-2"/);
  assert.match(b, /url\(#agy-gem-r-2\)/);
  assert.notEqual(a, b);
});

test("right sidebar includes animated Usage toggle button and collapsible section below Overview", () => {
  const liveCss = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
  assert.match(LIVE_JS, /SIDEBAR_USAGE_BTN_ID = "agy-sidebar-usage-toggle-btn"/);
  assert.match(LIVE_JS, /SIDEBAR_USAGE_SECTION_ID = "agy-sidebar-usage-section"/);
  assert.match(LIVE_JS, /function ensureRightSidebarUsageUi\(\)/);
  assert.match(LIVE_JS, /\[data-agy-usage-host="right-sidebar"\]/);
  assert.match(liveCss, /\.agy-sidebar-usage-collapse\s*\{[^}]*grid-template-rows:\s*0fr/);
  assert.match(liveCss, /#agy-sidebar-usage-section\[data-open="true"\] \.agy-sidebar-usage-collapse\s*\{[^}]*grid-template-rows:\s*1fr/);
});
