import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const modelFallback = require("../patches/antigravity/modelFallback.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function withIsolatedEnv(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-aistudio-iso-"));
  const home = path.join(root, "home");
  const stateDir = path.join(root, "state");
  const cfgDir = path.join(root, "config");
  const profDir = path.join(stateDir, "profiles", "native-user");
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(profDir, { recursive: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(
    path.join(profDir, "jetski-standalone-oauth-token"),
    JSON.stringify({
      email: "native-user@example.com",
      access_token: "ya29.native-only-token",
      refresh_token: "1//native-refresh",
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
    .then(() => fn({ root, home, stateDir, cfgDir, profDir }))
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(root, { recursive: true, force: true });
    });
}

test("AI Studio account with local suspended flags remains usable for AI Studio requests", async () => {
  await withIsolatedEnv(async ({ cfgDir }) => {
    const storePath = path.join(cfgDir, "aistudio-accounts.json");
    const seeded = {
      version: 1,
      activeId: "as_suspended_1",
      cliAutoImported: false,
      accounts: [
        {
          id: "as_suspended_1",
          label: "AI Studio (suspended-user@example.com)",
          authMode: "oauth",
          source: "google-oauth",
          accessToken: "ya29.aistudio-suspended-local",
          refreshToken: "1//ais-refresh",
          apiKey: "",
          email: "suspended-user@example.com",
          accountId: "suspended-user@example.com",
          projectId: "aicode-consumers",
          inPool: true,
          suspended: true,
          suspendedUntilMs: Date.now() + 3600_000,
          status: "suspended",
          cooldownUntilMs: 0,
          updatedAtMs: Date.now(),
        },
      ],
    };
    fs.writeFileSync(storePath, JSON.stringify(seeded, null, 2), { mode: 0o600 });

    const proxy = new AccountProxyManager();
    // Even if a native profile with the same name is marked suspended in AccountProxyManager,
    // AI Studio account selection must remain unaffected.
    proxy.markSuspended("native-user", 15 * 60_000);
    proxy.markSuspended("as_suspended_1", 15 * 60_000);

    const aisMgr = proxy.getAiStudioProviderManager();
    const state = aisMgr.listAccounts();
    assert.equal(state.connected, true);
    assert.equal(state.accounts.length, 1);
    assert.equal(state.accounts[0].id, "as_suspended_1");

    const candidates = aisMgr.getCandidates();
    assert.equal(candidates.length, 1);
    assert.equal(candidates[0].id, "as_suspended_1");
    assert.equal(candidates[0].accessToken, "ya29.aistudio-suspended-local");
  });
});

test("modelFallback never auto-selects AI Studio for non-AI-Studio requests", () => {
  assert.equal(modelFallback.DEFAULT_PROVIDER_ORDER.includes("aistudio"), false);

  const available = {
    kaliCandidates: [
      {
        provider: "kali",
        backend: "aistudio",
        modelId: "gemini-2.5-pro",
        personaId: "kali-neon",
        variantId: "kali-neon@aistudio:gemini-2.5-pro",
      },
      {
        provider: "kali",
        backend: "minimax",
        modelId: "MiniMax-M3.1-Flash",
        personaId: "kali-helium",
        variantId: "kali-helium@minimax:MiniMax-M3.1-Flash",
      },
    ],
    providerCandidates: {
      aistudio: [
        {
          provider: "aistudio",
          backend: "aistudio",
          modelId: "gemini-2.5-pro",
          personaId: "raw",
          variantId: "raw@aistudio:gemini-2.5-pro",
        },
      ],
      claude: [
        {
          provider: "claude",
          backend: "claude",
          modelId: "claude-sonnet-4-6",
          personaId: "raw",
          variantId: "raw@claude:claude-sonnet-4-6",
        },
      ],
      minimax: [
        {
          provider: "minimax",
          backend: "minimax",
          modelId: "MiniMax-M3.1-Flash",
          personaId: "raw",
          variantId: "raw@minimax:MiniMax-M3.1-Flash",
        },
      ],
    },
  };

  for (const reqProvider of ["native", "claude", "minimax", "opencode", "chatgpt", "freebuff"]) {
    const chain = modelFallback.buildFallbackChain({
      requested: { provider: reqProvider, backend: reqProvider, modelId: "test-model" },
      available,
      config: {
        enabled: true,
        maxAttempts: 6,
        providerOrder: ["requested", "kali", "aistudio", "claude", "minimax"],
      },
    });
    assert.equal(
      chain.some((c) => c.provider === "aistudio" || c.backend === "aistudio"),
      false,
      `Expected ${reqProvider} fallback chain to exclude aistudio`
    );
  }

  // An explicit AI Studio request stays allowed to use AI Studio.
  const aisChain = modelFallback.buildFallbackChain({
    requested: { provider: "aistudio", backend: "aistudio", modelId: "gemini-2.5-pro" },
    available,
    config: { enabled: true, maxAttempts: 4 },
  });
  assert.equal(aisChain[0].provider, "aistudio");
  assert.equal(aisChain[0].backend, "aistudio");
});

test("AI Studio store is strictly isolated from all other providers and vice versa", async () => {
  await withIsolatedEnv(async ({ cfgDir }) => {
    const proxy = new AccountProxyManager();
    const aisMgr = proxy.getAiStudioProviderManager();
    const claudeMgr = proxy.getClaudeProviderManager();
    const ocMgr = proxy.getOpencodeProviderManager();
    const cgMgr = proxy.getChatGptProviderManager();
    const fbMgr = proxy.getFreebuffProviderManager();

    // Prevent auto-import from reading host ~/.claude/.credentials.json during this test.
    fs.writeFileSync(
      path.join(cfgDir, "claude-providers.json"),
      JSON.stringify({ version: 1, activeId: "", cliAutoImported: true, accounts: [] }, null, 2),
      { mode: 0o600 }
    );

    const aisAcct = aisMgr.addOAuthAccount({
      email: "aistudio-only@example.com",
      accessToken: "ya29.aistudio-only-token",
      refreshToken: "1//ais-only",
      projectId: "aicode-consumers",
      setActive: true,
    });
    const claudeAcct = claudeMgr.addApiKey({
      label: "Claude Only Key",
      apiKey: "sk-ant-only-test",
      setActive: true,
    });

    assert.deepEqual(
      aisMgr.getCandidates().map((a) => a.id),
      [aisAcct.id]
    );
    assert.deepEqual(
      claudeMgr.getCandidates().map((a) => a.id),
      [claudeAcct.id]
    );
    assert.equal(ocMgr.getCandidates().length, 0);
    assert.equal(cgMgr.getCandidates().length, 0);
    assert.equal(fbMgr.getReadyAccount(), null);

    // Native Antigravity candidate selection must only return native-user.
    const nativeOrder = proxy.chooseCandidateOrder("gemini", "gemini-2.5-pro");
    assert.equal(nativeOrder.includes("native-user"), true);
    assert.equal(nativeOrder.includes(aisAcct.id), false);
    assert.equal(nativeOrder.includes("aistudio-only@example.com"), false);

    // Providers state payload puts the AI Studio account only under aistudio.
    const state = proxy.buildProvidersStatePayload();
    assert.deepEqual(
      state.aistudio.accounts.map((a) => a.id),
      [aisAcct.id]
    );
    for (const other of ["claude", "opencode", "chatgpt", "freebuff"]) {
      const list = Array.isArray(state[other]?.accounts) ? state[other].accounts : [];
      assert.equal(
        list.some((a) => a.id === aisAcct.id || a.email === "aistudio-only@example.com"),
        false,
        `AI Studio account leaked into ${other}.accounts`
      );
    }

    // Tab-complete fallback must never invoke AI Studio.
    const accountProxySrc = fs.readFileSync(
      path.resolve(import.meta.dirname, "../patches/antigravity/accountProxy.js"),
      "utf8"
    );
    const tcStart = accountProxySrc.indexOf("async tryTabCompleteFastProviderFallback");
    const tcEnd = accountProxySrc.indexOf("async handleTabComplete", tcStart);
    const tcSlice = accountProxySrc.slice(tcStart, tcEnd > tcStart ? tcEnd : tcStart + 6000);
    assert.doesNotMatch(tcSlice, /getAiStudioProviderManager|handleAiStudioProxyRequest/);
  });
});
