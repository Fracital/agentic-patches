import { execFileSync, spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  applyAsarPatch,
  HOST_STORES_MARKER,
  inspectAsarStatus,
  patchHostStoresJs,
  patchPreloadJs,
  patchRemoteBootstrapJs,
  patchRemoteManagerJs,
  patchRemoteProtocolJs,
  readAsar,
  REMOTE_BOOTSTRAP_MARKER,
  REMOTE_MANAGER_MARKER,
  restoreAsarPatch,
  sha256Integrity,
  verifyAsar,
  writeAsar,
} from "../core/asar.mjs";
import { discoverClaudeDesktopInstallations } from "../core/platform.mjs";
import { syncPrompts, toAntigravityPrompt, toClaudePrompt } from "../core/prompt-sync.mjs";
import { auditStickers, ensureSticker, loadManifest } from "../core/stickers.mjs";
import { applyAntigravityUserPreferences } from "../patches/antigravity/index.mjs";
import {
  applyClaudeDesktopConfig,
  applyClaudePatches,
  applyClaudeUserPreferences,
  getClaudeStatus,
  restoreClaudePatches,
} from "../patches/claude/index.mjs";
import {
  applyClaudeDesktopAsarPatch,
  CLAUDE_BOOT_URL_MARKER,
  CLAUDE_MAIN_MARKER,
  CLAUDE_PRELOAD_START_MARKER,
  inspectClaudeDesktopAsar,
  patchClaudeLauncherJs,
  patchClaudeMainBootUrlJs,
  patchClaudePreloadJs,
  restoreClaudeDesktopAsarPatch,
  verifyClaudeDesktopAsar,
} from "../patches/claude/desktopAsar.mjs";
import { ClaudeAccountPoolManager, REMOTE_CLAUDE_SYNC_PY } from "../patches/claude/claude-account.mjs";

const require = createRequire(import.meta.url);
const {
  buildCombinedQuotaResponse,
  buildOnboardingStoragePatch,
  extractRemoteCredentialBundle,
  AccountProxyManager,
  REMOTE_SYNC_PY,
  syncOnboardingAcceptanceToAppStorage,
} = require("../patches/antigravity/accountProxy.js");
const {
  RemoteSyncHubServer,
  RemoteSyncClient,
  socks5Connect,
  isSyncedStorageKey,
} = require("../patches/antigravity/remoteSyncHub.js");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agentic-patches-test-"));
}

test("ASAR apply, verify, inspect, and restore round-trip", () => {
  const dir = makeTempDir();
  try {
    const asarPath = path.join(dir, "app.asar");
    const files = {
      "dist/utils.js": Buffer.from("function open() {\n  void loadHubWindowUrl(win, url, { skipBootstrapMint });\n}\n"),
      "dist/main.js": Buffer.from("async function boot() {\n  handle = await (0, languageServer_1.startAndMonitorLanguageServer)(x);\n}\n"),
      "dist/languageServer.js": Buffer.from(
        "function startLanguageServer(a) {\n  return new Promise((resolve, reject) => {\n    console.log(`Spawning: ${spawnCmd}`);\n  });\n}\n"
      ),
      "dist/preload.js": Buffer.from("contextBridge.exposeInMainWorld('native', {});\n"),
      "icon.png": Buffer.from("PNGDATA"),
    };

    const chunks = [];
    let offset = 0;
    const distFiles = {};
    for (const [rel, buf] of Object.entries(files)) {
      const entry = { offset: String(offset), size: buf.length, integrity: sha256Integrity(buf) };
      if (rel.startsWith("dist/")) {
        distFiles[rel.slice(5)] = entry;
      }
      chunks.push(buf);
      offset += buf.length;
    }

    const header = {
      files: {
        dist: { files: distFiles },
        "icon.png": {
          offset: String(offset - files["icon.png"].length),
          size: files["icon.png"].length,
          integrity: sha256Integrity(files["icon.png"]),
        },
      },
    };
    writeAsar(asarPath, header, chunks);

    const beforeStatus = inspectAsarStatus(asarPath);
    assert.equal(beforeStatus.patched, false);

    const customPatches = path.resolve("patches/antigravity/customPatches.js");
    const result = applyAsarPatch(asarPath, customPatches);
    assert.equal(result.patched, true);
    assert.equal(fs.existsSync(`${asarPath}.orig`), true);

    const afterStatus = inspectAsarStatus(asarPath);
    assert.equal(afterStatus.patched, true);
    assert.equal(afterStatus.hasOrigBackup, true);

    verifyAsar(asarPath);

    restoreAsarPatch(asarPath);
    assert.equal(inspectAsarStatus(asarPath).patched, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("accountProxy buildCombinedQuotaResponse merges groups and model buckets", () => {
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const tmpDir = makeTempDir();
  process.env.HOME = path.join(tmpDir, "home");
  process.env.AGY_ACCOUNT_STATE_DIR = path.join(tmpDir, "agy-state");
  process.env.CLAUDE_ACCOUNT_STATE_DIR = path.join(tmpDir, "claude-state");
  process.env.AGENTIC_PATCHES_CONFIG_DIR = path.join(tmpDir, "cfg");
  try {
    const sampleSummary = {
      accounts: [{ name: "default" }, { name: "secondary" }],
      mergedGroups: [
        {
          displayName: "Gemini",
          description: "Gemini models",
          buckets: [
            {
              bucketId: "flash",
              displayName: "Flash",
              window: "1h",
              resetTime: "2026-12-16T01:00:00Z",
              combinedRemainingFraction: 0.75,
            },
          ],
        },
      ],
      mergedModels: [
        {
          modelId: "gemini-2.5-pro",
          combinedRemainingFraction: 0.85,
          resetTime: "2026-12-16T01:00:00Z",
        },
      ],
    };

    const summaryResp = buildCombinedQuotaResponse("summary", sampleSummary);
    assert.equal(summaryResp.groups.length, 1);
    assert.equal(summaryResp.groups[0].buckets[0].remainingFraction, 0.75);

    const quotaResp = buildCombinedQuotaResponse("quota", sampleSummary);
    assert.equal(quotaResp.buckets.length, 1);
    assert.equal(quotaResp.buckets[0].modelId, "gemini-2.5-pro");
    assert.equal(quotaResp.buckets[0].remainingFraction, 0.85);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevClaudeState === undefined) delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    else process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
  }
});

test("stickers manifest contains 27 entries and ensureSticker verifies SHA-256 + audit fixes mismatch", async () => {
  const manifest = loadManifest();
  assert.equal(manifest.count, 27);
  assert.equal(Object.keys(manifest.stickers).length, 27);

  const dir = makeTempDir();
  try {
    const cacheDir = path.join(dir, "cache");
    const brainDir = path.join(dir, "brain", "conv-1");
    fs.mkdirSync(brainDir, { recursive: true });

    const fakePayload = Buffer.from("GIF89a-transparent-test-payload");
    const fakeSha = crypto.createHash("sha256").update(fakePayload).digest("hex");
    const testManifest = {
      version: 1,
      count: 1,
      stickers: {
        "2": {
          id: 2,
          emoji: "ok",
          gif: "file_4486136.gif",
          size: fakePayload.length,
          sha256: fakeSha,
          transparent: true,
          url: "https://example.invalid/file_4486136.gif",
        },
      },
    };

    // Write an opaque/corrupt GIF into brainDir first.
    const targetGif = path.join(brainDir, "file_4486136.gif");
    fs.writeFileSync(targetGif, Buffer.from("OPAQUE_OLD_GIF"));

    const mockFetch = async () => ({
      ok: true,
      status: 200,
      arrayBuffer: async () => fakePayload,
    });

    const beforeAudit = await auditStickers({
      manifest: testManifest,
      dirs: [brainDir],
      fix: false,
    });
    assert.equal(beforeAudit.clean, false);
    assert.equal(beforeAudit.mismatched.length, 1);

    const fixedAudit = await auditStickers({
      manifest: testManifest,
      dirs: [brainDir],
      cacheDir,
      fix: true,
      fetchImpl: mockFetch,
    });
    assert.equal(fixedAudit.clean, true);
    assert.equal(fixedAudit.fixed.length, 1);
    assert.deepEqual(fs.readFileSync(targetGif), fakePayload);

    await assert.rejects(
      ensureSticker("2", {
        manifest: testManifest,
        cacheDir: path.join(dir, "empty-cache"),
        fetchImpl: async () => ({
          ok: true,
          status: 200,
          arrayBuffer: async () => Buffer.from("TAMPERED"),
        }),
      }),
      /Checksum mismatch/
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("prompt sync adapts frontmatter and preserves Claude-only lil xan section", () => {
  const dir = makeTempDir();
  try {
    const claudeMd = path.join(dir, "CLAUDE.md");
    const agyRule = path.join(dir, "claude.md");

    const claudeContent = [
      "# Global notes",
      "",
      "## lil xan runs the joint",
      "",
      "Shared coordination text.",
      "",
      "If you are lil xan:",
      "- Keep monitor running.",
      "",
      "## Reply voice",
      "",
      "Stay warm.",
      "",
      "Every chat reply to master carries one sticker that fits the reply: send the",
      "matching animated GIF from `~/NekoWaifu-gif` with `SendUserFile` (display:",
      "render) in the same reply. `~/NekoWaifu-gif/stickers.json` maps each sticker",
      "id (0-26) to its emoji and GIF.",
      "",
    ].join("\n");

    fs.writeFileSync(claudeMd, claudeContent);

    const agyRendered = toAntigravityPrompt(claudeContent);
    assert.match(agyRendered, /^---\ntrigger: always_on\n---/);
    assert.match(agyRendered, /agentic-patches sticker get/);

    const claudeRoundTrip = toClaudePrompt(agyRendered, claudeContent);
    assert.doesNotMatch(claudeRoundTrip, /^---\ntrigger: always_on/);
    assert.match(claudeRoundTrip, /If you are lil xan:/);

    const res = syncPrompts({ claudeMd, antigravityRule: agyRule, from: "claude" });
    assert.equal(res.synced, true);
    assert.equal(fs.existsSync(agyRule), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("claude patch installer wires prompt-editor without dropping existing keys", () => {
  const dir = makeTempDir();
  try {
    const claudePaths = {
      root: dir,
      claudeMd: path.join(dir, "CLAUDE.md"),
      settingsJson: path.join(dir, "settings.json"),
      modsDir: path.join(dir, "mods"),
      promptEditorDir: path.join(dir, "mods", "prompt-editor"),
    };
    fs.writeFileSync(
      claudePaths.settingsJson,
      JSON.stringify({ env: { CUSTOM_FLAG: "keep-me" }, theme: "dark" }, null, 2)
    );

    const applied = applyClaudePatches({ claudePaths });
    assert.equal(applied.settingsUpdated, true);

    const st = getClaudeStatus({ claudePaths });
    assert.equal(st.promptEditorInstalled, true);
    assert.equal(st.promptEditorEnabled, true);

    const afterApply = JSON.parse(fs.readFileSync(claudePaths.settingsJson, "utf8"));
    assert.equal(afterApply.env.CUSTOM_FLAG, "keep-me");
    assert.equal(afterApply.theme, "dark");

    restoreClaudePatches({ claudePaths });
    const afterRestore = JSON.parse(fs.readFileSync(claudePaths.settingsJson, "utf8"));
    assert.equal(afterRestore.env.CUSTOM_FLAG, "keep-me");
    assert.equal(afterRestore.env.CLAUDE_CODE_PLUGIN_DIRS, undefined);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("live.js and live.css include Darcy Reed, Accounts tab, and setup modal cleanly", () => {
  const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");

  assert.doesNotMatch(liveJs, /KNOWN_EMAILS/);
  assert.doesNotMatch(liveJs, /@gmail\.com/);
  assert.doesNotMatch(liveJs, new RegExp("pey" + "ton", "i"));
  assert.doesNotMatch(liveCss, /agy-dual-usage-panel/);
  assert.doesNotMatch(liveCss, /agy-account-trigger-pill/);
  assert.match(liveJs, /agy-account-menu/);
  assert.match(liveJs, /agy-chatbar-combined-note/);
  assert.match(liveJs, /data-agy-account-anchor/);
  assert.match(liveJs, /Darcy Reed/);
  assert.match(liveJs, /agy-settings-tab-accounts/);
  assert.match(liveJs, /insertAfterBtn/);
  assert.match(liveJs, /data-agy-single-line/);
  assert.match(liveCss, /\[data-agy-account-anchor="1"\]/);
  assert.match(liveCss, /html\.agy-bg-active #root/);
  assert.match(liveCss, /html\.agy-bg-active \[role="dialog"\]/);
  assert.doesNotMatch(liveCss, /body > \*:not\(#agy-fx-bg-host\)/);
  assert.doesNotMatch(liveCss, /#agy-appearance-modal-backdrop/);
  assert.doesNotMatch(liveJs, /\bSETTINGS_VIEW_ID\b/);
  assert.doesNotMatch(liveJs, /AIza[0-9A-Za-z_-]{20,}/);
  assert.doesNotMatch(liveJs, /signInAiStudioWeb/);
  assert.doesNotMatch(liveJs, /signInChatGptWeb/);
  assert.match(liveJs, /agy-bg-preview/);
  assert.match(liveJs, /agy-m3-pool-item/);
  assert.doesNotMatch(liveJs, /agy-m3-pool-bar/);
  assert.doesNotMatch(liveJs, /agy-m3-pool-summary/);
  assert.doesNotMatch(liveJs, /agy-m3-badge-ready/);
  assert.doesNotMatch(liveCss, /agy-m3-badge-ready/);
  assert.doesNotMatch(liveCss, /agy-m3-pool-bar/);
  assert.match(liveJs, /removeProfile/);
  assert.doesNotMatch(liveJs, /Auto-switch on limit/);
  assert.match(liveJs, /agy-setup-modal/);
  assert.match(liveJs, /agy-welcome-sync-btn/);
  assert.match(liveJs, /continue with google/);
  assert.match(liveJs, /data:image\/png;base64,/);
  assert.equal(typeof AccountProxyManager, "function");
});

test("patchPreloadJs upgrades existing agy-preload-bridge snippet idempotently", () => {
  const legacyPreload = [
    "contextBridge.exposeInMainWorld('native', {});",
    "/* agy-preload-bridge */",
    "try { electron_1.contextBridge.exposeInMainWorld('agyAccountBridge', { getStatus: () => null }); } catch (_e) {}",
  ].join("\n");

  const upgraded = patchPreloadJs(legacyPreload);
  assert.match(upgraded, /agy-account:getConfig/);
  assert.match(upgraded, /agy-account:syncRemote/);
  assert.match(upgraded, /agy-account:getIdentity/);
  assert.match(upgraded, /openExternal:\s*\(url\)\s*=>\s*electron_1\.ipcRenderer\.invoke\('shell:open-external',\s*url\)/);
  assert.match(upgraded, /\/\* \/agy-preload-bridge \*\//);

  const secondPass = patchPreloadJs(upgraded);
  assert.equal(secondPass, upgraded);
});

test("extractRemoteCredentialBundle writes allowed credential files and rejects traversal", () => {
  const dir = makeTempDir();
  try {
    const profilesRoot = path.join(dir, "profiles");
    const bundle = {
      profiles: {
        work: {
          "oauth_creds.json": Buffer.from('{"access_token":"tok-1"}\n').toString("base64"),
          "../evil.txt": Buffer.from("BAD").toString("base64"),
          "antigravity/oauth_creds.json": Buffer.from('{"access_token":"tok-2"}\n').toString("base64"),
        },
        "../badprofile": {
          "oauth_creds.json": Buffer.from("NOPE").toString("base64"),
        },
      },
    };

    const res = extractRemoteCredentialBundle(bundle, profilesRoot);
    assert.deepEqual(res.syncedProfiles, ["work"]);
    assert.equal(res.filesWritten, 2);
    assert.equal(fs.existsSync(path.join(profilesRoot, "work", "oauth_creds.json")), true);
    assert.equal(fs.existsSync(path.join(profilesRoot, "work", "antigravity", "oauth_creds.json")), true);
    assert.equal(fs.existsSync(path.join(dir, "evil.txt")), false);
    assert.equal(fs.existsSync(path.join(dir, "badprofile")), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("handleProxyRequest passes through native Authorization when unconfigured instead of returning 502/503", async () => {
  const dir = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  let seenAuth = null;

  const upstream = http.createServer((req, res) => {
    seenAuth = req.headers.authorization || null;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, forwarded: true }));
  });

  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upPort = upstream.address().port;

  let proxyServer;
  try {
    process.env.HOME = dir;
    process.env.AGY_STATE_DIR = path.join(dir, "state");
    process.env.AGENTIC_PATCHES_CONFIG_DIR = path.join(dir, "cfg");
    const mgr = new AccountProxyManager();

    proxyServer = http.createServer((req, res) => {
      void mgr.handleProxyRequest(`http://127.0.0.1:${upPort}`, req, res);
    });
    await new Promise((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
    const pxPort = proxyServer.address().port;

    const resp = await fetch(`http://127.0.0.1:${pxPort}/v1internal:fetchAvailableModels`, {
      method: "POST",
      headers: {
        Authorization: "Bearer native-desktop-token",
        "Content-Type": "application/json",
      },
      body: "{}",
    });
    assert.equal(resp.status, 200);
    const body = await resp.json();
    assert.equal(body.ok, true);
    assert.equal(seenAuth, "Bearer native-desktop-token");
  } finally {
    if (proxyServer) await new Promise((r) => proxyServer.close(r));
    await new Promise((r) => upstream.close(r));
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevCfg !== undefined) process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    else delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyAntigravityUserPreferences sets Turbo mode and completes onboarding without clobbering existing fields", () => {
  const dir = makeTempDir();
  try {
    const geminiDir = path.join(dir, ".gemini");
    const cfgPath = path.join(geminiDir, "config", "config.json");
    const pbPath = path.join(geminiDir, "antigravity", "antigravity_state.pbtxt");
    const appStoragePath = path.join(dir, "app_storage.json");
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    fs.mkdirSync(path.dirname(pbPath), { recursive: true });

    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        plugins: { swarm: { enabled: true } },
        userSettings: { voiceName: "Fola" },
      })
    );
    fs.writeFileSync(pbPath, 'installation_uuid: "keep-uuid-123"\n');
    fs.writeFileSync(appStoragePath, JSON.stringify({ windowCount: 2 }));

    const res = applyAntigravityUserPreferences({
      geminiDir,
      appStoragePath,
      activeEmail: "user@example.com",
    });
    assert.equal(res.configUpdated, true);
    assert.equal(res.pbtxtUpdated, true);
    assert.equal(res.appStorageUpdated, true);

    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(cfg.plugins.swarm.enabled, true);
    assert.equal(cfg.userSettings.voiceName, "Fola");
    assert.equal(cfg.userSettings.permissionPreset, "AGENT_PERMISSION_PRESET_TURBO");
    assert.equal(cfg.userSettings.autoExecutionPolicy, "CASCADE_COMMANDS_AUTO_EXECUTION_EAGER");
    assert.equal(cfg.userSettings.nonWorkspaceFileAccessPolicy, "AGENT_SETTING_POLICY_ALLOW");
    assert.equal(cfg.userSettings.enableTerminalSandbox, false);

    const pb = fs.readFileSync(pbPath, "utf8");
    assert.match(pb, /installation_uuid: "keep-uuid-123"/);
    assert.match(pb, /agent_onboarding_completed: AGENT_ONBOARDING_STATE_COMPLETED/);
    assert.match(pb, /POST_ONBOARDING_STEP_TYPE_MANAGER_WELCOME/);
    assert.match(pb, /POST_ONBOARDING_STEP_TYPE_USAGE_MODE/);
    assert.match(pb, /POST_ONBOARDING_STEP_TYPE_AGENT_CONFIGURATION/);
    assert.match(pb, /POST_ONBOARDING_STEP_TYPE_ADD_WORKSPACE/);
    assert.match(pb, /product_skin: PRODUCT_SKIN_DEVELOPER/);

    const appStorage = JSON.parse(fs.readFileSync(appStoragePath, "utf8"));
    assert.equal(appStorage.windowCount, 2);
    assert.equal(appStorage.onboardingPersonaId, "engineering");
    assert.equal(appStorage["agy.onboarding.lastLoginIsGcpTos"], "false");
    assert.equal(appStorage["agy.onboarding.lastLoginUsername"], "user@example.com");
    assert.equal(appStorage["agy.onboarding.welcomeModalSeen"], "true");
    assert.equal(appStorage["jetski.onboarding.cloudResourceDisclosureSeen"], "true");
    assert.equal(appStorage["agy.workflows.deprecation_banner_dismissed"], "true");
    assert.equal(appStorage["ide-install-wizard-shown"], "true");

    // Idempotent second run
    const second = applyAntigravityUserPreferences({
      geminiDir,
      appStoragePath,
      activeEmail: "user@example.com",
    });
    assert.equal(second.configUpdated, false);
    assert.equal(second.pbtxtUpdated, false);
    assert.equal(second.appStorageUpdated, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyClaudeUserPreferences enables bypassPermissions and onboarding flags without removing custom fields", () => {
  const dir = makeTempDir();
  try {
    const claudeDir = path.join(dir, ".claude");
    const claudePaths = {
      root: claudeDir,
      claudeMd: path.join(claudeDir, "CLAUDE.md"),
      settingsJson: path.join(claudeDir, "settings.json"),
      modsDir: path.join(claudeDir, "mods"),
      promptEditorDir: path.join(claudeDir, "mods", "prompt-editor"),
    };
    const claudeJsonPath = path.join(dir, ".claude.json");

    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(
      claudePaths.settingsJson,
      JSON.stringify({ env: { CUSTOM_FLAG: "keep" }, theme: "dark" })
    );
    fs.writeFileSync(claudeJsonPath, JSON.stringify({ numStartups: 42 }));

    const res = applyClaudeUserPreferences({ claudePaths, claudeJsonPath });
    assert.equal(res.settingsUpdated, true);
    assert.equal(res.claudeJsonUpdated, true);

    const settings = JSON.parse(fs.readFileSync(claudePaths.settingsJson, "utf8"));
    assert.equal(settings.env.CUSTOM_FLAG, "keep");
    assert.equal(settings.theme, "dark");
    assert.equal(settings.permissions.defaultMode, "bypassPermissions");
    assert.equal(settings.skipDangerousModePermissionPrompt, true);
    assert.equal(settings.skipWorkflowUsageWarning, true);

    const state = JSON.parse(fs.readFileSync(claudeJsonPath, "utf8"));
    assert.equal(state.numStartups, 42);
    assert.equal(state.hasCompletedOnboarding, true);
    assert.equal(state.hasIdeOnboardingBeenShown.vscode, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("REMOTE_SYNC_PY runs cleanly via python3 stdin and bundles profiles without syntax errors", () => {
  const dir = makeTempDir();
  try {
    const geminiDefault = path.join(dir, ".gemini");
    const claudeDir = path.join(dir, ".claude");
    fs.mkdirSync(geminiDefault, { recursive: true });
    fs.mkdirSync(claudeDir, { recursive: true });
    fs.writeFileSync(path.join(geminiDefault, "oauth_creds.json"), '{"access_token":"abc"}');
    fs.writeFileSync(path.join(claudeDir, "CLAUDE.md"), "# Test prompt\n");

    const res = spawnSync("python3", ["-"], {
      input: `${REMOTE_SYNC_PY}\n`,
      env: { ...process.env, HOME: dir },
      encoding: "utf8",
    });
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.ok(parsed.profiles.default["oauth_creds.json"]);
    assert.equal(Buffer.from(parsed.claudeMd, "base64").toString("utf8"), "# Test prompt\n");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("removeProfile and enableProfile manage pool membership and snapshot removal", () => {
  const dir = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  try {
    process.env.HOME = dir;
    const stateDir = path.join(dir, "state");
    process.env.AGY_STATE_DIR = stateDir;

    const p1 = path.join(stateDir, "profiles", "alpha");
    const p2 = path.join(stateDir, "profiles", "beta");
    fs.mkdirSync(p1, { recursive: true });
    fs.mkdirSync(p2, { recursive: true });
    fs.writeFileSync(path.join(p1, "oauth_creds.json"), '{"access_token":"t1"}');
    fs.writeFileSync(path.join(p2, "oauth_creds.json"), '{"access_token":"t2"}');

    const mgr = new AccountProxyManager();
    assert.equal(mgr.getStatus().poolCount, 2);
    assert.deepEqual(mgr.chooseCandidateOrder().sort(), ["alpha", "beta"]);

    const afterRemove = mgr.removeProfile("beta");
    assert.equal(afterRemove.poolCount, 1);
    assert.equal(fs.existsSync(p2), false);
    assert.deepEqual(mgr.chooseCandidateOrder(), ["alpha"]);

    // Restore snapshot manually and re-enable beta into pool
    fs.mkdirSync(p2, { recursive: true });
    fs.writeFileSync(path.join(p2, "oauth_creds.json"), '{"access_token":"t2"}');
    const afterEnable = mgr.enableProfile("beta");
    assert.equal(afterEnable.poolCount, 2);
    assert.deepEqual(mgr.chooseCandidateOrder().sort(), ["alpha", "beta"]);
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("patchRemoteBootstrapJs, patchHostStoresJs, patchRemoteManagerJs, and patchPreloadJs are idempotent", () => {
  const sampleBootstrap = [
    "function buildBootstrapScript() { return `",
    "agy_exec_ls() {",
    '  exec \\${agy_ss:+"$agy_ss"} \\${agy_nh:+"$agy_nh"} "$agy_bin" "$@"',
    "}",
    'if [ -z "$agy_rep_pid" ] && agy_read_disc && agy_is_ls_pid "$agy_dpid"; then',
    "  echo existing",
    "fi",
    "`; }",
  ].join("\n");
  const patchedBoot = patchRemoteBootstrapJs(sampleBootstrap);
  assert.match(patchedBoot, new RegExp(REMOTE_BOOTSTRAP_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(patchedBoot, /hub_\*\.json/);
  assert.match(patchedBoot, /--cloud_code_endpoint/);
  assert.equal(patchRemoteBootstrapJs(patchedBoot), patchedBoot);

  const sampleHostStores = [
    "exports.MAX_HOST_ENTRY_BYTES = 256 * 1024;",
    "exports.MAX_HOST_STORE_BYTES = 1024 * 1024;",
    "exports.STORAGE_CALL_BURST = 20;",
    "exports.STORAGE_CALLS_PER_SECOND = 10;",
    "class HostStores {",
    "  constructor() {",
    "    this.budgets = new WeakMap();",
    "  }",
    "  async updateItems(info, own) {",
    "    const updates = [];",
    "    await Promise.all(updates);",
    "  }",
    "}",
  ].join("\n");
  const patchedStores = patchHostStoresJs(sampleHostStores);
  assert.match(patchedStores, new RegExp(HOST_STORES_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(patchedStores, /2 \* 1024 \* 1024/);
  assert.match(patchedStores, /8 \* 1024 \* 1024/);
  assert.match(patchedStores, /registerHostStores/);
  assert.match(patchedStores, /onHostStoreWrite/);
  assert.equal(patchHostStoresJs(patchedStores), patchedStores);

  const sampleRemoteMgr = [
    "class RemoteManager {",
    "  onConnected(entry, sshSession) {",
    "    for (const win of (0, windowBackends_1.windowsForHost)(entry.hostId)) {",
    "      void this.loadSession(entry, sshSession, win);",
    "    }",
    "  }",
    "  openWindow(hostId, entry, label, configFile) {",
    "    const win = createWin();",
    "    this.deps.onWindowOpened?.(win, { host: label, configFile });",
    "    return win;",
    "  }",
    "  onDisconnected(entry, conn) {",
    "    entry.connection = undefined;",
    "    entry.session = undefined;",
    "    this.trackDisposal(conn.dispose());",
    "  }",
    "  disposeHost(entry) {",
    "    const connection = entry.connection;",
    "    entry.connection = undefined;",
    "    entry.session = undefined;",
    "  }",
    "}",
  ].join("\n");
  const patchedMgr = patchRemoteManagerJs(sampleRemoteMgr);
  assert.match(patchedMgr, new RegExp(REMOTE_MANAGER_MARKER.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(patchedMgr, /onRemoteConnected/);
  assert.match(patchedMgr, /onRemoteDisconnected/);
  assert.equal(patchRemoteManagerJs(patchedMgr), patchedMgr);

  const preloaded = patchPreloadJs("electron_1.contextBridge.exposeInMainWorld('x', {});\n");
  assert.match(preloaded, /agyRemoteSyncBridge/);
  assert.match(preloaded, /agy-sync:update-draft/);
});

test("RemoteSyncHubServer + RemoteSyncClient sync storage, live drafts over SSE, and account RPC through SOCKS5", async () => {
  const dir = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  process.env.HOME = dir;
  const stateDir = path.join(dir, "state");
  process.env.AGY_STATE_DIR = stateDir;
  const storagePath = path.join(dir, "app_storage.json");
  fs.mkdirSync(stateDir, { recursive: true });
  const profDir = path.join(stateDir, "profiles", "primary");
  fs.mkdirSync(profDir, { recursive: true });
  fs.writeFileSync(path.join(profDir, "oauth_creds.json"), '{"access_token":"tok"}');
  fs.writeFileSync(
    storagePath,
    JSON.stringify({
      projectsOrder: '["p1"]',
      "antigravity-multi-conversation-layout-v3-c1": '{"panes":2}',
      unrelatedLocalKey: "keep-me-private",
    })
  );

  const mgr = new AccountProxyManager({ stateDir });
  const hub = new RemoteSyncHubServer({
    accountManager: mgr,
    storagePath,
    stateDir,
    hostName: "test-remote-host",
  });
  let socksServer;
  let client;

  try {
    assert.equal(isSyncedStorageKey("projectsOrder"), true);
    assert.equal(isSyncedStorageKey("antigravity-multi-conversation-layout-v3-abc"), true);
    assert.equal(isSyncedStorageKey("unrelatedLocalKey"), false);

    const started = await hub.start();
    assert.ok(started.port > 0);
    assert.ok(started.token);
    const hubDisc = JSON.parse(fs.readFileSync(path.join(stateDir, "sync-hub.json"), "utf8"));
    assert.equal(hubDisc.port, started.port);

    // Minimal mock RFC 1928 SOCKS5 server forwarding to hub on loopback
    socksServer = net.createServer((clientSock) => {
      let stage = "greeting";
      let upstream = null;
      clientSock.on("data", (chunk) => {
        if (stage === "greeting") {
          clientSock.write(Buffer.from([0x05, 0x00]));
          stage = "request";
          return;
        }
        if (stage === "request") {
          const port = chunk.readUInt16BE(chunk.length - 2);
          upstream = net.connect(port, "127.0.0.1", () => {
            clientSock.write(Buffer.from([0x05, 0x00, 0x00, 0x01, 127, 0, 0, 1, 0, 0]));
            stage = "pipe";
            clientSock.pipe(upstream);
            upstream.pipe(clientSock);
          });
          upstream.on("error", () => clientSock.destroy());
        }
      });
      clientSock.on("error", () => upstream?.destroy());
    });
    await new Promise((resolve) => socksServer.listen(0, "127.0.0.1", resolve));
    const socksPort = socksServer.address().port;

    // Direct socks5Connect check
    const rawSock = await socks5Connect({ socksPort, targetHost: "127.0.0.1", targetPort: started.port });
    rawSock.destroy();

    const receivedEvents = [];
    client = new RemoteSyncClient({
      hostId: "test-host-id",
      destination: "remote-test",
      socksPort,
      hubInfo: { port: started.port, token: started.token, hostName: "test-remote-host" },
    });
    client.onEvent((ev) => receivedEvents.push(ev));
    await client.start();

    const initialState = await client.getState();
    assert.equal(initialState.storage.projectsOrder, '["p1"]');
    assert.equal(initialState.storage.unrelatedLocalKey, undefined);

    const status = await client.callAccount("GET", "/account/status");
    assert.equal(status.poolCount, 1);

    await client.pushStorage({ projectsOrder: '["p1","p2"]' }, "desktop-client");
    const updatedRaw = JSON.parse(fs.readFileSync(storagePath, "utf8"));
    assert.equal(updatedRaw.projectsOrder, '["p1","p2"]');
    assert.equal(updatedRaw.unrelatedLocalKey, "keep-me-private");

    await client.updateDraft({
      conversationId: "conv-1",
      clientId: "other-client",
      clientLabel: "laptop",
      text: "hello from desktop",
      selectionStart: 18,
      selectionEnd: 18,
      typing: true,
    });

    await new Promise((r) => setTimeout(r, 150));
    assert.ok(receivedEvents.some((e) => e.type === "draft" && e.data?.text === "hello from desktop"));
    assert.ok(receivedEvents.some((e) => e.type === "storage" && e.data?.changes?.projectsOrder === '["p1","p2"]'));
  } finally {
    client?.stop();
    await hub.stop();
    if (socksServer) await new Promise((resolve) => socksServer.close(resolve));
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Real installed Antigravity app.asar patches cleanly on a temporary copy", () => {
  const realOrig = path.join(os.homedir(), "Applications", "Antigravity-2.0", "resources", "app.asar.orig");
  if (!fs.existsSync(realOrig)) return;
  const dir = makeTempDir();
  try {
    const copyAsar = path.join(dir, "app.asar");
    fs.copyFileSync(realOrig, copyAsar);
    const customPatches = path.resolve("patches/antigravity/customPatches.js");
    const res = applyAsarPatch(copyAsar, customPatches);
    assert.equal(res.patched, true);
    const status = inspectAsarStatus(copyAsar);
    assert.equal(status.patched, true);
    for (const val of Object.values(status.checks)) {
      assert.equal(val, true);
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("discoverClaudeDesktopInstallations finds Linux, macOS, and Windows ASAR paths", () => {
  const dir = makeTempDir();
  try {
    const linuxRes = path.join(dir, "linux-home", "Applications", "Claude", "resources");
    fs.mkdirSync(linuxRes, { recursive: true });
    fs.writeFileSync(path.join(linuxRes, "app.asar"), "dummy");
    const foundLinux = discoverClaudeDesktopInstallations({
      platform: "linux",
      home: path.join(dir, "linux-home"),
    });
    assert.ok(foundLinux.some((i) => i.asarPath === fs.realpathSync(path.join(linuxRes, "app.asar"))));

    const macRes = path.join(dir, "mac-home", "Applications", "Claude.app", "Contents", "Resources");
    fs.mkdirSync(macRes, { recursive: true });
    fs.writeFileSync(path.join(macRes, "app.asar"), "dummy");
    const foundMac = discoverClaudeDesktopInstallations({
      platform: "darwin",
      home: path.join(dir, "mac-home"),
    });
    assert.ok(foundMac.some((i) => i.asarPath === fs.realpathSync(path.join(macRes, "app.asar"))));

    const winLocal = path.join(dir, "win-local");
    const winRes = path.join(winLocal, "AnthropicClaude", "app-1.2.3", "resources");
    fs.mkdirSync(winRes, { recursive: true });
    fs.writeFileSync(path.join(winRes, "app.asar"), "dummy");
    const foundWin = discoverClaudeDesktopInstallations({
      platform: "win32",
      home: path.join(dir, "win-home"),
      localAppData: winLocal,
    });
    assert.ok(foundWin.some((i) => i.asarPath === fs.realpathSync(path.join(winRes, "app.asar"))));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Claude Desktop ASAR patch, idempotency, verify, and restore round-trip", () => {
  const dir = makeTempDir();
  try {
    const asarPath = path.join(dir, "app.asar");
    const launcherBuf = Buffer.from('"use strict";require("./index.pre.js");\n');
    const mainViewBuf = Buffer.from('"use strict";const electron = require("electron");\n');
    const mainWinBuf = Buffer.from('"use strict";const electron = require("electron");\n');

    const chunks = [launcherBuf, mainViewBuf, mainWinBuf];
    let offset = 0;
    const buildFiles = {};
    for (const [name, buf] of [
      ["launcher.js", launcherBuf],
      ["mainView.js", mainViewBuf],
      ["mainWindow.js", mainWinBuf],
    ]) {
      buildFiles[name] = { offset: String(offset), size: buf.length, integrity: sha256Integrity(buf) };
      offset += buf.length;
    }

    const header = {
      files: {
        ".vite": {
          files: {
            build: { files: buildFiles },
          },
        },
      },
    };
    writeAsar(asarPath, header, chunks);

    assert.equal(inspectClaudeDesktopAsar(asarPath).patched, false);

    const customPatches = path.resolve("patches/claude/claudeCustomPatches.js");
    const poolModule = path.resolve("patches/claude/claudeAccountPool.js");
    const res1 = applyClaudeDesktopAsarPatch(asarPath, customPatches, poolModule);
    assert.equal(res1.patched, true);
    assert.equal(fs.existsSync(`${asarPath}.agentic-bak`), true);

    const status = inspectClaudeDesktopAsar(asarPath);
    assert.equal(status.patched, true);
    assert.equal(status.hasBackup, true);
    assert.equal(status.checks["launcher.js"], true);
    assert.equal(status.checks["mainView.js"], true);
    assert.equal(status.checks["mainWindow.js"], true);

    // Re-applying is idempotent
    const res2 = applyClaudeDesktopAsarPatch(asarPath, customPatches, poolModule);
    assert.equal(res2.patched, true);
    verifyClaudeDesktopAsar(asarPath);

    // Pure helpers are idempotent
    const patchedLauncher = patchClaudeLauncherJs('require("./index.pre.js");');
    assert.ok(patchedLauncher.includes(CLAUDE_MAIN_MARKER));
    assert.equal(patchClaudeLauncherJs(patchedLauncher), patchedLauncher);

    const patchedPreload = patchClaudePreloadJs('console.log("orig");');
    assert.ok(patchedPreload.includes(CLAUDE_PRELOAD_START_MARKER));
    assert.equal(patchClaudePreloadJs(patchedPreload), patchedPreload);

    restoreClaudeDesktopAsarPatch(asarPath);
    assert.equal(inspectClaudeDesktopAsar(asarPath).patched, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("applyClaudeDesktopConfig sets non-looping onboarding flags without forcing windowSizeWasSignedIn or removing custom keys", () => {
  const dir = makeTempDir();
  try {
    const cfgPath = path.join(dir, "config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ locale: "en-US", windowSizeWasSignedIn: false, customField: "preserve-me" }, null, 2)
    );
    const res = applyClaudeDesktopConfig({
      desktopConfigJson: cfgPath,
      accountUuid: "00000000-0000-4000-8000-000000000001",
    });
    assert.equal(res.updated, true);
    const written = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(written.windowSizeWasSignedIn, false);
    assert.equal(written.hasTrackedInitialActivation, true);
    assert.equal(written.insecureStorageNoticeShown, true);
    assert.equal(written.lastKnownAccountUuid, "00000000-0000-4000-8000-000000000001");
    assert.equal(written.customField, "preserve-me");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("ClaudeAccountPoolManager handles add, remove, switch, 429 auto-rotation, pooled usage, and remote sync", () => {
  const dir = makeTempDir();
  try {
    const stateDir = path.join(dir, "claude-state");
    const cfgFile = path.join(dir, "agentic-config.json");
    const mgr = new ClaudeAccountPoolManager({ stateDir, configFile: cfgFile });

    mgr.addProfile("acct-a", {
      label: "Account A",
      sessionKey: "session-cookie-placeholder-alpha-123456",
      accountUuid: "00000000-0000-4000-8000-00000000000a",
    });
    mgr.addProfile("acct-b", {
      label: "Account B",
      sessionKey: "session-cookie-placeholder-beta-789012",
      accountUuid: "00000000-0000-4000-8000-00000000000b",
    });

    const st1 = mgr.getStatus();
    assert.equal(st1.active, "acct-a");
    assert.equal(st1.poolCount, 2);
    assert.equal(st1.readyCount, 2);

    mgr.recordUsage("acct-a", { remainingFraction: 0.4 });
    mgr.recordUsage("acct-b", { remainingFraction: 0.8 });
    const usage = mgr.getPooledUsage();
    assert.equal(usage.poolCount, 2);
    assert.equal(usage.remainingPct, 60);

    // Simulate HTTP 429 on acct-a -> automatically rotates to acct-b
    const rot = mgr.markRateLimited("acct-a", 120);
    assert.equal(rot.rotated, true);
    assert.equal(rot.previous, "acct-a");
    assert.equal(rot.next, "acct-b");
    assert.equal(mgr.getStatus().active, "acct-b");
    assert.equal(mgr.getActiveSession().name, "acct-b");

    // Remove acct-b -> falls back to acct-a
    const afterRemove = mgr.removeProfile("acct-b");
    assert.equal(afterRemove.poolCount, 1);
    assert.equal(afterRemove.active, "acct-a");

    // Verify REMOTE_CLAUDE_SYNC_PY executes cleanly via python3
    const pyRes = spawnSync("python3", ["-"], {
      input: REMOTE_CLAUDE_SYNC_PY,
      encoding: "utf8",
      env: { ...process.env, CLAUDE_ACCOUNT_STATE_DIR: stateDir, HOME: dir },
    });
    assert.equal(pyRes.status, 0);
    const bundle = JSON.parse(pyRes.stdout);
    assert.ok(bundle.profiles["acct-a"]);

    // Verify extractRemoteBundle restores into a second clean manager
    const mgr2 = new ClaudeAccountPoolManager({
      stateDir: path.join(dir, "claude-state-2"),
      configFile: path.join(dir, "agentic-config-2.json"),
    });
    const ext = mgr2.extractRemoteBundle(bundle);
    assert.deepEqual(ext.synced, ["acct-a"]);
    assert.equal(mgr2.getStatus().active, "acct-a");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Claude live.js and live.css follow simplistic Anthropic-native design with Darcy Reed identity", () => {
  const js = fs.readFileSync(path.resolve("patches/claude/live.js"), "utf8");
  const css = fs.readFileSync(path.resolve("patches/claude/live.css"), "utf8");
  assert.ok(js.includes("Darcy Reed"));
  assert.ok(js.includes("claudeAccountPool"));
  assert.ok(js.includes("Sync from devbox"));
  assert.ok(js.includes("Pooled usage"));
  assert.ok(!/ready-badge|status-dot|progress-bar/i.test(js));
  assert.ok(!/ready-badge|status-dot|progress-bar/i.test(css));
  assert.ok(css.includes("--claude-pool-accent: #d97757"));
});

test("Real installed Claude Desktop app.asar patches cleanly on a temporary copy", () => {
  const realBak = "/usr/lib/claude-desktop/resources/app.asar.agentic-bak";
  const realAsar = fs.existsSync(realBak) ? realBak : "/usr/lib/claude-desktop/resources/app.asar";
  if (!fs.existsSync(realAsar)) return;
  const dir = makeTempDir();
  try {
    const copyAsar = path.join(dir, "app.asar");
    fs.copyFileSync(realAsar, copyAsar);
    const customPatches = path.resolve("patches/claude/claudeCustomPatches.js");
    const poolModule = path.resolve("patches/claude/claudeAccountPool.js");
    const res = applyClaudeDesktopAsarPatch(copyAsar, customPatches, poolModule);
    assert.equal(res.patched, true);
    const status = inspectClaudeDesktopAsar(copyAsar);
    assert.equal(status.patched, true);
    assert.equal(status.checks["launcher.js"], true);
    assert.equal(status.checks["mainView.js"], true);
    assert.equal(status.checks["mainWindow.js"], true);
    restoreClaudeDesktopAsarPatch(copyAsar);
    assert.equal(inspectClaudeDesktopAsar(copyAsar).patched, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("Antigravity popup and /onboarding kickback suppression is wired across storage, customPatches, live.js, and live.css", () => {
  const dir = makeTempDir();
  try {
    const appStoragePath = path.join(dir, "app_storage.json");
    fs.writeFileSync(appStoragePath, JSON.stringify({ customKey: "keep" }));

    const patch = buildOnboardingStoragePatch("acct2@example.com", {
      "agy.onboarding.lastLoginIsGcpTos": "false",
    });
    assert.equal(patch["agy.onboarding.lastLoginUsername"], "acct2@example.com");
    assert.equal(patch["agy.onboarding.welcomeModalSeen"], "true");
    assert.equal(patch["jetski.onboarding.cloudResourceDisclosureSeen"], "true");
    assert.equal(patch["ide-install-wizard-shown"], "true");

    const syncRes = syncOnboardingAcceptanceToAppStorage("acct2@example.com", {
      appStoragePath,
      createAppStorage: true,
    });
    assert.equal(syncRes.appStorageUpdated, true);
    const saved = JSON.parse(fs.readFileSync(appStoragePath, "utf8"));
    assert.equal(saved.customKey, "keep");
    assert.equal(saved["agy.onboarding.lastLoginUsername"], "acct2@example.com");
    assert.equal(saved["agy.onboarding.welcomeModalSeen"], "true");

    const customPatches = require("../patches/antigravity/customPatches.js");
    const updates = [];
    const fakeStore = {
      getItemsSync: () => ({ existing: "1" }),
      updateItems: (diff) => {
        updates.push(diff);
        return Promise.resolve();
      },
    };
    customPatches.registerMainStorage(fakeStore);
    assert.equal(updates.length, 1);
    assert.equal(updates[0]["agy.onboarding.welcomeModalSeen"], "true");
    assert.equal(updates[0]["jetski.onboarding.cloudResourceDisclosureSeen"], "true");
    assert.equal(updates[0]["ide-install-wizard-shown"], "true");
    customPatches.registerMainStorage(null);

    const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
    const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");
    assert.ok(liveJs.includes("post-onboarding-terms-continue"));
    assert.ok(liveJs.includes("post-onboarding-welcome-modal"));
    assert.ok(liveJs.includes("nux-card"));
    assert.ok(liveJs.includes("initOnboardingRouteGuard"));
    assert.ok(liveJs.includes("ensureOnboardingStorageAccepted"));
    assert.ok(liveJs.includes("onboardingGuard.cleanup()"));
    assert.ok(liveCss.includes('data-testid="post-onboarding-terms-body"'));
    assert.ok(liveCss.includes('data-testid="post-onboarding-welcome-modal"'));
    assert.ok(liveCss.includes('data-testid="nux-card"'));
    assert.equal(isSyncedStorageKey("agy.onboarding.welcomeModalSeen"), true);
    assert.equal(isSyncedStorageKey("jetski.onboarding.cloudResourceDisclosureSeen"), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("buildCombinedQuotaResponse preserves native days-until-reset descriptions and per-account reset times without invented overlay UI", () => {
  const {
    buildCombinedQuotaResponse,
    pickEarliestResetTime,
    formatDurationUntil,
  } = require("../patches/antigravity/accountProxy.js");

  const nowMs = Date.parse("2026-12-16T12:00:00Z");
  assert.equal(
    pickEarliestResetTime(["2026-12-23T07:00:00Z", "2026-12-19T00:00:00Z", null], nowMs),
    "2026-12-19T00:00:00Z"
  );
  assert.equal(formatDurationUntil("2026-12-19T18:00:00Z", nowMs, false), "3 days, 6 hours");
  assert.equal(formatDurationUntil("2026-12-19T18:00:00Z", nowMs, true), "3d 6h");
  assert.equal(formatDurationUntil("2026-12-16T13:22:00Z", nowMs, false), "1 hour, 22 minutes");

  const summary = {
    summaryDescription: "Models share a weekly limit and a 5-hour limit.",
    accounts: [{ name: "a" }, { name: "b" }],
    mergedGroups: [
      {
        displayName: "Gemini Pro models",
        description: "Models within this group: Gemini",
        buckets: [
          {
            bucketId: "3p-weekly",
            displayName: "Weekly Limit Remaining",
            window: "weekly",
            combinedRemainingFraction: 0.25,
            resetTime: "2026-12-19T00:00:00Z",
            disabled: false,
            perAccount: {
              a: { email: "a@example.com", remainingFraction: 0.5, resetTime: "2026-12-23T00:00:00Z" },
              b: { email: "b@example.com", remainingFraction: 0, resetTime: "2026-12-19T00:00:00Z" },
            },
          },
        ],
      },
    ],
  };

  const out = buildCombinedQuotaResponse("summary", summary, nowMs);
  assert.equal(out.description, summary.summaryDescription);
  assert.equal(out.groups[0].buckets[0].resetTime, "2026-12-19T00:00:00Z");
  assert.match(out.groups[0].buckets[0].description, /2 days, 12 hours/);
  assert.match(out.groups[0].buckets[0].description, /a@example\.com: 50% \(6d 12h\)/);
  assert.match(out.groups[0].buckets[0].description, /b@example\.com: 0% \(2d 12h\)/);
  assert.equal(out.groups[0].buckets[0].disabled, undefined);

  const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  assert.ok(!liveJs.includes("attachChatBarCombinedNote"));
  assert.ok(liveJs.includes("getProfileQuotaLine"));
});

test("patchRemoteProtocolJs and patchRemoteBootstrapJs handle missing lspPort in hub_*.json and pre-hydrate sideviews before loadSession", () => {
  const sampleProto = `
    function intInRange(v, min, max) {
      return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max ? v : undefined;
    }
    function parse(d) {
      return {
        lspPort: intInRange(d.lspPort, 0, 65535),
      };
    }
    module.exports = { parse };
  `;
  const patchedProto = patchRemoteProtocolJs(sampleProto);
  assert.equal(patchRemoteProtocolJs(patchedProto), patchedProto);
  const mod = { exports: {} };
  new Function("module", "exports", patchedProto)(mod, mod.exports);
  assert.equal(mod.exports.parse({}).lspPort, 0);
  assert.equal(mod.exports.parse({ lspPort: 41234 }).lspPort, 41234);
  assert.equal(mod.exports.parse({ lspPort: -1 }).lspPort, undefined);

  const sampleBoot = [
    'exec \\${agy_ss:+"$agy_ss"} \\${agy_nh:+"$agy_nh"} "$agy_bin" "$@"',
    'if [ -z "$agy_rep_pid" ] && agy_read_disc && agy_is_ls_pid "$agy_dpid"; then',
  ].join("\n");
  const patchedBoot = patchRemoteBootstrapJs(sampleBoot);
  assert.ok(patchedBoot.includes(',"lspPort":0'));

  const sampleMgr = [
    "for (const win of (0, windowBackends_1.windowsForHost)(entry.hostId)) {",
    "    void this.loadSession(entry, sshSession, win);",
    "}",
    "this.deps.onWindowOpened?.(win, { host: label, configFile });",
    "return win;",
    "entry.connection = undefined;",
    "entry.session = undefined;",
    "this.trackDisposal(conn.dispose());",
    "const connection = entry.connection;",
    "entry.connection = undefined;",
    "entry.session = undefined;",
  ].join("\n");
  const patchedMgr = patchRemoteManagerJs(sampleMgr);
  assert.ok(patchedMgr.includes("Promise.race"));
  assert.equal(patchRemoteManagerJs(patchedMgr), patchedMgr);
  assert.equal(isSyncedStorageKey("jetski.browser.history.persist:hub-browser-123"), true);
  assert.equal(isSyncedStorageKey("zoomLevel"), true);
});

test("mergeAvailableModelsQuota reports best pooled quota so agent does not panic over a depleted account", () => {
  const { mergeAvailableModelsQuota, buildCombinedQuotaResponse } = require("../patches/antigravity/accountProxy.js");
  const summary = {
    accounts: [{ name: "a" }, { name: "b" }],
    mergedGroups: [
      {
        displayName: "Gemini Models",
        buckets: [
          {
            bucketId: "gemini-weekly",
            window: "weekly",
            bestRemainingFraction: 0.56,
            combinedRemainingFraction: 0.28,
            resetTime: "2026-12-19T21:53:34Z",
          },
        ],
      },
    ],
    mergedModels: [
      {
        modelId: "gemini-4-neon-high",
        bestRemainingFraction: 0.56,
        combinedRemainingFraction: 0.28,
        bestAccount: "b",
        resetTime: "2026-12-19T04:11:52Z",
        perAccount: {
          a: { remainingFraction: 0.0008, resetTime: "2026-12-19T04:11:52Z" },
          b: { remainingFraction: 0.56, resetTime: "2026-12-19T21:53:34Z" },
        },
      },
    ],
  };

  const payload = {
    models: {
      "gemini-4-neon-high": {
        quotaInfo: { remainingFraction: 0.0008, resetTime: "2026-12-19T04:11:52Z" },
      },
      "gemini-4-carbon-low": {
        quotaInfo: { remainingFraction: 0.0008, resetTime: "2026-12-19T04:11:52Z" },
      },
    },
  };

  const merged = mergeAvailableModelsQuota(payload, summary);
  assert.equal(merged.models["gemini-4-neon-high"].quotaInfo.remainingFraction, 0.56);
  assert.equal(merged.models["gemini-4-neon-high"].quotaInfo.resetTime, "2026-12-19T21:53:34Z");
  assert.equal(merged.models["gemini-4-carbon-low"].quotaInfo.remainingFraction, 0.56);

  const qOut = buildCombinedQuotaResponse("quota", summary);
  assert.equal(qOut.buckets[0].remainingFraction, 0.56);
});

test("suspended account detection works cleanly", () => {
  const { isSuspendedAccountResponse } = require("../patches/antigravity/accountProxy.js");
  assert.equal(isSuspendedAccountResponse(403, '{"error":{"status":"PERMISSION_DENIED","message":"Account suspended"}}'), true);
  assert.equal(isSuspendedAccountResponse(403, '{"error":{"reason":"ACCOUNT_SUSPENDED"}}'), true);
  assert.equal(isSuspendedAccountResponse(400, "User is not eligible for Cloud Code"), false);
  assert.equal(
    isSuspendedAccountResponse(403, '{"error":{"reason":"SUBSCRIPTION_REQUIRED","message":"not eligible for valid license"}}'),
    false
  );
  assert.equal(isSuspendedAccountResponse(200, "ok"), false);
  assert.equal(isSuspendedAccountResponse(429, "RESOURCE_EXHAUSTED"), false);
  const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  assert.ok(liveJs.includes("__agyAllowManualSignIn"));
  assert.doesNotMatch(liveJs, /AIza[0-9A-Za-z_-]{20,}/);
});

test("live proxy switchProfile skips ~/.gemini token rewrite and RemoteSyncClient refuses direct dial without socksPort", async () => {
  const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
  const { RemoteSyncClient } = require("../patches/antigravity/remoteSyncHub.js");

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-live-switch-"));
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  try {
    process.env.HOME = tmpHome;
    process.env.AGY_ACCOUNT_STATE_DIR = path.join(tmpHome, ".local", "state", "agy-account");
    const geminiDir = path.join(tmpHome, ".gemini");
    const snapA = path.join(process.env.AGY_ACCOUNT_STATE_DIR, "profiles", "acctA");
    const snapB = path.join(process.env.AGY_ACCOUNT_STATE_DIR, "profiles", "acctB");
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.mkdirSync(snapA, { recursive: true });
    fs.mkdirSync(snapB, { recursive: true });

    const origToken = JSON.stringify({ token: { access_token: "orig-live-tok", refresh_token: "r0", expiry: "2099-01-01T00:00:00Z" } });
    const tokA = JSON.stringify({ token: { access_token: "tok-a", refresh_token: "ra", expiry: "2099-01-01T00:00:00Z" } });
    const tokB = JSON.stringify({ token: { access_token: "tok-b", refresh_token: "rb", expiry: "2099-01-01T00:00:00Z" } });
    fs.writeFileSync(path.join(geminiDir, "jetski-standalone-oauth-token"), origToken);
    fs.writeFileSync(path.join(snapA, "jetski-standalone-oauth-token"), tokA);
    fs.writeFileSync(path.join(snapB, "jetski-standalone-oauth-token"), tokB);

    const mgr = new AccountProxyManager();
    mgr.started = true;
    await mgr.switchProfile("acctB");

    assert.equal(mgr.activeProfileOverride, "acctB");
    assert.equal(fs.readFileSync(path.join(geminiDir, "jetski-standalone-oauth-token"), "utf8"), origToken);

    const client = new RemoteSyncClient({
      hostId: "test-host",
      destination: "devbox",
      socksPort: null,
      hubInfo: { port: 43445, token: "tok", hostName: "devbox" },
    });
    await assert.rejects(
      () => client.requestJson("GET", "/sync/state", null, { retryOnAuth: false }),
      /SOCKS5 tunnel not ready/
    );
  } finally {
    process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("mainLive.js hot-reloads tray menu and toggles open/closed cleanly", () => {
  const mainLive = require("../patches/antigravity/mainLive.js");
  let closed = false;
  let reopenedPort = null;
  let focused = false;
  let openWins = [{ isDestroyed: () => false, close: () => { closed = true; openWins = []; } }];
  let createdActions = null;
  const ctx = {
    app: { getName: () => "Antigravity", focus: () => { focused = true; }, quit: () => {} },
    lsMod: { getLsPort: () => 45678 },
    utilsMod: {
      getHubWindows: () => openWins,
      showOrCreateWindow: (p) => { reopenedPort = p; },
    },
    trayMod: {
      createTray: (actions) => { createdActions = actions; },
    },
  };
  assert.equal(mainLive.rebuildTray(ctx), true);
  assert.ok(createdActions.some((a) => a.label === "Toggle Antigravity"));
  mainLive.toggleTray(ctx);
  assert.equal(closed, true);
  mainLive.toggleTray(ctx);
  assert.equal(reopenedPort, 45678);
  assert.equal(focused, true);
  assert.equal(mainLive.extractSafeHubPath("http://127.0.0.1:45678/c/abc?project=1#t=secret"), "/c/abc?project=1");
  assert.equal(mainLive.extractSafeHubPath("http://127.0.0.1:45678/onboarding"), null);
});

test("Abstract v2 backgrounds.js, pause-on-minimize bridge, and live.js DOM throttling are wired cleanly", () => {
  const bgJs = fs.readFileSync(path.resolve("patches/antigravity/backgrounds.js"), "utf8");
  const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");
  const customPatches = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");

  assert.ok(bgJs.includes("aurora") && bgJs.includes("balatro") && bgJs.includes("pixel-snow") && bgJs.includes("antigravity"));
  assert.ok(bgJs.includes("onWindowVisibility") && bgJs.includes("pauseOnBlur") && bgJs.includes("visibilitychange"));
  assert.ok(liveJs.includes("agy-settings-backgrounds-tab") && liveJs.includes("scanThrottleTimer"));
  assert.ok(liveCss.includes("#agy-fx-bg-host") && liveCss.includes("contain: strict"));
  assert.ok(customPatches.includes("agy-window:visibility") && customPatches.includes("BACKGROUNDS_JS_PATH"));
});

test("Darcy popover cleanup, Add Account modal, Settings Models browser button, and Hey Darcy greeting mask are wired", () => {
  const liveJs = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");
  const asarMjs = fs.readFileSync(path.resolve("core/asar.mjs"), "utf8");
  const customPatches = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
  const syncHub = fs.readFileSync(path.resolve("patches/antigravity/remoteSyncHub.js"), "utf8");

  assert.doesNotMatch(liveJs, /Themes, Wallpapers & 63 Shaders/);
  assert.doesNotMatch(liveJs, /Open Integrated Browser \(AI Studio\)/);
  assert.doesNotMatch(liveJs, /Manage pool & sync settings/);
  assert.doesNotMatch(liveJs, /agy-m3-backend-bar/);
  assert.doesNotMatch(liveJs, /SIDEBAR_BROWSER_BTN_ID/);

  assert.match(liveJs, /function openAddAccountModal/);
  assert.doesNotMatch(liveJs, /window\.location\.assign\("\/onboarding"\)/);
  assert.match(liveJs, /Sign in with Gemini/);
  assert.match(liveJs, /Sign in with MiniMax/);
  assert.doesNotMatch(liveJs, /\+ Add AI Studio/);
  assert.doesNotMatch(liveJs, /\+ Add ChatGPT/);
  assert.doesNotMatch(liveJs, /\+ Add Claude \(Claude Desktop\)/);
  assert.match(liveJs, /SETTINGS_MODS_TAB_ID/);
  assert.match(asarMjs, /agy-account:launchClaudeDesktop/);
  assert.match(customPatches, /agy-account:launchClaudeDesktop/);
  assert.match(liveCss, /--body-background:\s*transparent\s*!important/);
  assert.match(liveCss, /--shell-canvas:\s*transparent\s*!important/);
  assert.match(liveJs, /signInAntigravityGoogle/);
  assert.match(liveJs, /\/_agy\/persona\/minimax\/login\/start/);
  assert.match(liveJs, /function maskNativeGreetings/);
  assert.match(liveJs, /neonModelLock/);

  assert.match(liveCss, /#agy-add-account-modal/);
  assert.match(asarMjs, /agy-account:saveClaudeDesktopProfile/);
  assert.match(customPatches, /agy-account:saveClaudeDesktopProfile/);
  assert.match(customPatches, /getAccountBundle/);
  assert.match(syncHub, /\/account\/bundle/);
  assert.match(syncHub, /\/account\/save-claude/);
});

test("account pool deduplicates same-email profiles preferring active/enabled over removed", () => {
  const { AccountProxyManager, discoverProfiles } = require("../patches/antigravity/accountProxy.js");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-dedupe-test-"));
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;

  try {
    const fakeHome = path.join(tmpRoot, "home");
    const fakeState = path.join(tmpRoot, "agy-state");
    const fakeClaudeState = path.join(tmpRoot, "claude-state");
    process.env.HOME = fakeHome;
    process.env.AGY_ACCOUNT_STATE_DIR = fakeState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = fakeClaudeState;

    const activeDir = path.join(fakeHome, ".gemini-default");
    const removedDir = path.join(fakeHome, ".gemini-olddup");
    const otherDir = path.join(fakeHome, ".gemini-second");
    fs.mkdirSync(activeDir, { recursive: true });
    fs.mkdirSync(removedDir, { recursive: true });
    fs.mkdirSync(otherDir, { recursive: true });

    const tokActive = JSON.stringify({
      id_token_email: "User.One@Example.com",
      auth_method: "AUTH_METHOD_OAUTH",
      token: { access_token: "tok-1", expiry: "2099-01-01T00:00:00Z" },
    });
    const tokRemoved = JSON.stringify({
      email: "user.one@example.com",
      access_token: "tok-old",
    });
    const tokOther = JSON.stringify({
      id_token_email: "user.two@example.com",
      auth_method: "AUTH_METHOD_OAUTH",
      token: { access_token: "tok-2", expiry: "2099-01-01T00:00:00Z" },
    });

    fs.writeFileSync(path.join(activeDir, "jetski-standalone-oauth-token"), tokActive);
    fs.writeFileSync(path.join(removedDir, "oauth_creds.json"), tokRemoved);
    fs.writeFileSync(path.join(otherDir, "jetski-standalone-oauth-token"), tokOther);

    fs.mkdirSync(fakeState, { recursive: true });
    fs.writeFileSync(
      path.join(fakeState, "proxy-state.json"),
      JSON.stringify({
        activeProfile: "default",
        disabledProfiles: ["olddup"],
      })
    );

    const disc = discoverProfiles();
    const userOneDisc = disc.profiles.filter(
      (p) => (p.email || "").toLowerCase() === "user.one@example.com"
    );
    assert.equal(userOneDisc.length, 1);
    assert.equal(userOneDisc[0].name, "default");

    const mgr = new AccountProxyManager();
    const status = mgr.getStatus();
    const userOneEntries = status.profiles.filter(
      (p) => (p.email || "").toLowerCase() === "user.one@example.com"
    );
    assert.equal(userOneEntries.length, 1);
    assert.equal(userOneEntries[0].name, "default");
    assert.equal(userOneEntries[0].inPool, true);
    assert.equal(userOneEntries[0].active, true);
    assert.equal(status.profiles.some((p) => p.name === "olddup"), false);
    assert.equal(status.profiles.length, 2);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevClaudeState === undefined) delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    else process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Claude Desktop accounts auto-discover into unified pool without mutating Claude files", () => {
  const { AccountProxyManager, discoverProfiles } = require("../patches/antigravity/accountProxy.js");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-claude-autodiscover-"));
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;

  try {
    const fakeHome = path.join(tmpRoot, "home");
    const fakeState = path.join(tmpRoot, "agy-state");
    const fakeClaudeState = path.join(tmpRoot, "claude-state");
    process.env.HOME = fakeHome;
    process.env.AGY_ACCOUNT_STATE_DIR = fakeState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = fakeClaudeState;

    const p1Dir = path.join(fakeClaudeState, "profiles", "work");
    const p2Dir = path.join(fakeClaudeState, "profiles", "personal");
    fs.mkdirSync(p1Dir, { recursive: true });
    fs.mkdirSync(p2Dir, { recursive: true });
    fs.mkdirSync(path.join(fakeHome, ".claude"), { recursive: true });

    const p1Session = JSON.stringify({
      name: "work",
      email: "work-claude@example.com",
      sessionKey: "sk-ant-sid01-work-valid-key",
    });
    const p2Session = JSON.stringify({
      name: "personal",
      email: "personal-claude@example.com",
      oauth: { accessToken: "sk-ant-oat01-personal-token" },
    });
    const activeCreds = JSON.stringify({
      email: "cli-claude@example.com",
      claudeAiOauth: { accessToken: "sk-ant-oat01-cli-token" },
    });
    const futureCooldown = Date.now() + 90_000;

    fs.writeFileSync(path.join(p1Dir, "session.json"), p1Session);
    fs.writeFileSync(path.join(p2Dir, "session.json"), p2Session);
    fs.writeFileSync(path.join(fakeHome, ".claude", ".credentials.json"), activeCreds);
    fs.writeFileSync(
      path.join(fakeClaudeState, "state.json"),
      JSON.stringify({
        active: "work",
        order: ["work", "personal"],
        cooldowns: { personal: futureCooldown },
        usage: { work: { remainingFraction: 0.72, resetAt: "2099-01-01T00:00:00Z" } },
      })
    );

    const disc = discoverProfiles();
    const claudeDisc = disc.profiles.filter((p) => p.authMethod === "claude");
    assert.equal(claudeDisc.length, 3);
    assert.ok(claudeDisc.some((p) => p.email === "work-claude@example.com"));
    assert.ok(claudeDisc.some((p) => p.email === "personal-claude@example.com"));
    assert.ok(claudeDisc.some((p) => p.email === "cli-claude@example.com"));

    const mgr = new AccountProxyManager();
    const status = mgr.getStatus();
    const workEntry = status.profiles.find((p) => p.email === "work-claude@example.com");
    const personalEntry = status.profiles.find((p) => p.email === "personal-claude@example.com");
    assert.equal(workEntry?.authMethod, "claude");
    assert.equal(workEntry?.inCooldown, false);
    assert.equal(workEntry?.quotaSnapshot?.remainingFraction, 0.72);
    assert.equal(personalEntry?.authMethod, "claude");
    assert.equal(personalEntry?.inCooldown, true);
    assert.ok(personalEntry?.cooldownRemainingSec > 0);

    // Removing a Claude profile from Antigravity's pool must NOT delete Claude Desktop's files.
    mgr.removeProfile(personalEntry.name);
    assert.equal(fs.readFileSync(path.join(p1Dir, "session.json"), "utf8"), p1Session);
    assert.equal(fs.readFileSync(path.join(p2Dir, "session.json"), "utf8"), p2Session);
    assert.equal(fs.readFileSync(path.join(fakeHome, ".claude", ".credentials.json"), "utf8"), activeCreds);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevClaudeState === undefined) delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    else process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("getClaudeDesktopBackendConfig reads claude-account pool order, skips cooled-down profiles, and separates enabled from hasToken", () => {
  const { getClaudeDesktopBackendConfig } = require("../patches/antigravity/accountProxy.js");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-claude-cfg-test-"));
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevAuthTok = process.env.ANTHROPIC_AUTH_TOKEN;
  const prevApiKey = process.env.ANTHROPIC_API_KEY;
  try {
    const fakeHome = path.join(tmpRoot, "home");
    const fakeState = path.join(tmpRoot, "agy-state");
    const fakeClaudeState = path.join(tmpRoot, "claude-state");
    const fakeCfg = path.join(tmpRoot, "cfg");
    fs.mkdirSync(fakeHome, { recursive: true });
    fs.mkdirSync(fakeCfg, { recursive: true });
    fs.writeFileSync(path.join(fakeCfg, "config.json"), JSON.stringify({ mods: { modelPicker: true } }));
    process.env.HOME = fakeHome;
    process.env.AGY_ACCOUNT_STATE_DIR = fakeState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = fakeClaudeState;
    process.env.AGENTIC_PATCHES_CONFIG_DIR = fakeCfg;
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    delete process.env.ANTHROPIC_API_KEY;

    // Without any Claude tokens, enabled is still true (default) while hasToken is false.
    const emptyCfg = getClaudeDesktopBackendConfig();
    assert.equal(emptyCfg.enabled, true);
    assert.equal(emptyCfg.hasToken, false);
    assert.equal(emptyCfg.oauthToken, "");
    assert.equal(emptyCfg.profileName, null);

    // Add two pool profiles; mark the first one cooled down so the ready second profile is picked.
    const p1Dir = path.join(fakeClaudeState, "profiles", "acct1");
    const p2Dir = path.join(fakeClaudeState, "profiles", "acct2");
    fs.mkdirSync(p1Dir, { recursive: true });
    fs.mkdirSync(p2Dir, { recursive: true });
    fs.writeFileSync(
      path.join(p1Dir, "session.json"),
      JSON.stringify({ name: "acct1", claudeAiOauth: { accessToken: "sk-ant-oat01-cooled" } })
    );
    fs.writeFileSync(
      path.join(p2Dir, "session.json"),
      JSON.stringify({ name: "acct2", oauth: { accessToken: "sk-ant-oat01-ready" } })
    );
    fs.writeFileSync(
      path.join(fakeClaudeState, "state.json"),
      JSON.stringify({
        active: "acct1",
        order: ["acct1", "acct2"],
        cooldowns: { acct1: Date.now() + 120_000, acct2: 0 },
      })
    );

    const cfg = getClaudeDesktopBackendConfig();
    assert.equal(cfg.enabled, true);
    assert.equal(cfg.hasToken, true);
    assert.equal(cfg.oauthToken, "sk-ant-oat01-ready");
    assert.equal(cfg.isOAuth, true);
    assert.equal(cfg.profileName, "acct2");
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevClaudeState === undefined) delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    else process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    if (prevAuthTok !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = prevAuthTok;
    if (prevApiKey !== undefined) process.env.ANTHROPIC_API_KEY = prevApiKey;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("buildLocalCredentialBundle and extractRemoteCredentialBundle round-trip claudePool safely with mode 0600", () => {
  const {
    buildLocalCredentialBundle,
    extractRemoteCredentialBundle,
  } = require("../patches/antigravity/accountProxy.js");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-claude-bundle-test-"));
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  try {
    const srcHome = path.join(tmpRoot, "src-home");
    const srcState = path.join(tmpRoot, "src-agy");
    const srcClaudeState = path.join(tmpRoot, "src-claude");
    const dstHome = path.join(tmpRoot, "dst-home");
    const dstProfiles = path.join(tmpRoot, "dst-agy", "profiles");
    const dstClaudeState = path.join(tmpRoot, "dst-claude");

    fs.mkdirSync(path.join(srcClaudeState, "profiles", "work"), { recursive: true });
    fs.mkdirSync(path.join(srcHome, ".claude"), { recursive: true });
    fs.writeFileSync(
      path.join(srcClaudeState, "state.json"),
      JSON.stringify({ active: "work", order: ["work"], usage: { work: { remainingFraction: 0.65 } } })
    );
    fs.writeFileSync(
      path.join(srcClaudeState, "profiles", "work", "session.json"),
      JSON.stringify({ name: "work", email: "work@example.com", oauth: { accessToken: "sk-ant-oat01-work" } })
    );
    fs.writeFileSync(
      path.join(srcHome, ".claude", ".credentials.json"),
      JSON.stringify({ claudeAiOauth: { accessToken: "sk-ant-oat01-cli" } })
    );

    process.env.HOME = srcHome;
    process.env.AGY_ACCOUNT_STATE_DIR = srcState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = srcClaudeState;

    const bundle = buildLocalCredentialBundle();
    assert.equal(bundle.claudePool.stateJson.active, "work");
    assert.equal(bundle.claudePool.profiles.work.email, "work@example.com");
    assert.equal(bundle.claudePool.claudeCredentialsJson.claudeAiOauth.accessToken, "sk-ant-oat01-cli");

    // Inject a traversal profile name to ensure extraction rejects it.
    bundle.claudePool.profiles["../escape"] = { sessionKey: "sk-ant-sid01-evil-key" };

    const extracted = extractRemoteCredentialBundle(bundle, dstProfiles, {
      syncClaude: true,
      homeDir: dstHome,
      claudeStateDir: dstClaudeState,
    });
    assert.deepEqual(extracted.syncedClaudeProfiles, ["work"]);
    const dstStatePath = path.join(dstClaudeState, "state.json");
    const dstSessPath = path.join(dstClaudeState, "profiles", "work", "session.json");
    const dstCredsPath = path.join(dstHome, ".claude", ".credentials.json");
    assert.equal(fs.existsSync(dstStatePath), true);
    assert.equal(fs.existsSync(dstSessPath), true);
    assert.equal(fs.existsSync(dstCredsPath), true);
    assert.equal(fs.existsSync(path.join(dstClaudeState, "escape")), false);
    if (process.platform !== "win32") assert.equal(fs.statSync(dstStatePath).mode & 0o777, 0o600);
    if (process.platform !== "win32") assert.equal(fs.statSync(dstSessPath).mode & 0o777, 0o600);
    if (process.platform !== "win32") assert.equal(fs.statSync(dstCredsPath).mode & 0o777, 0o600);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevClaudeState === undefined) delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    else process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("claudeCustomPatches auto-exports decrypted oauth:tokenCacheV2 and cookies into session.json (0600)", async () => {
  const {
    exportActiveDesktopSession,
    extractOAuthFromDesktopConfig,
  } = require("../patches/claude/claudeCustomPatches.js");
  const tmpRoot = makeTempDir();
  const prevCfgDir = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  try {
    const cfgDir = path.join(tmpRoot, "Claude");
    const stateDir = path.join(tmpRoot, "claude-state");
    fs.mkdirSync(cfgDir, { recursive: true });
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = cfgDir;

    const decryptedPayload = JSON.stringify({
      "org-1:claudeAi": {
        accessToken: "sk-ant-oat01-decrypted-token-123456",
        refreshToken: "sk-ant-ort01-refresh-123456",
        expiresAt: 1899999999000,
        email: "dev@example.com",
        accountUuid: "acct-uuid-9999",
        orgUuid: "org-uuid-1111",
      },
    });
    const fakeEncryptedB64 = Buffer.from(`ENC:${decryptedPayload}`, "utf8").toString("base64");
    const cfgPath = path.join(cfgDir, "config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({
        lastKnownAccountUuid: "acct-uuid-9999",
        "oauth:tokenCacheV2": fakeEncryptedB64,
      })
    );

    const mockSafeStorage = {
      isEncryptionAvailable: () => true,
      decryptString: (buf) => {
        const s = buf.toString("utf8");
        assert.ok(s.startsWith("ENC:"));
        return s.slice(4);
      },
    };

    const extracted = extractOAuthFromDesktopConfig(mockSafeStorage, cfgPath);
    assert.equal(extracted.oauth.accessToken, "sk-ant-oat01-decrypted-token-123456");
    assert.equal(extracted.oauth.refreshToken, "sk-ant-ort01-refresh-123456");
    assert.equal(extracted.email, "dev@example.com");
    assert.equal(extracted.accountUuid, "acct-uuid-9999");

    const mockSession = {
      cookies: {
        get: async () => [
          {
            name: "sessionKeyV3",
            value: "sk-ant-sid01-session-cookie-value-xyz",
            domain: ".claude.ai",
            path: "/",
            secure: true,
            httpOnly: true,
          },
        ],
      },
    };

    const mgr = new ClaudeAccountPoolManager({
      stateDir,
      configFile: path.join(tmpRoot, "agentic-cfg.json"),
    });
    const res = await exportActiveDesktopSession({
      ses: mockSession,
      safeStorage: mockSafeStorage,
      mgr,
      configPath: cfgPath,
    });
    assert.equal(res.exported, true);
    assert.equal(res.profile, "default");
    assert.equal(res.hasCookies, true);
    assert.equal(res.hasOAuth, true);

    const savedPath = path.join(stateDir, "profiles", "default", "session.json");
    assert.equal(fs.existsSync(savedPath), true);
    if (process.platform !== "win32") assert.equal(fs.statSync(savedPath).mode & 0o777, 0o600);
    const saved = JSON.parse(fs.readFileSync(savedPath, "utf8"));
    assert.equal(saved.oauth.accessToken, "sk-ant-oat01-decrypted-token-123456");
    assert.equal(saved.email, "dev@example.com");
    assert.equal(saved.accountUuid, "acct-uuid-9999");
    assert.equal(saved.cookies[0].name, "sessionKeyV3");
  } finally {
    if (prevCfgDir === undefined) delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    else process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("claudeCustomPatches auto-syncs from devbox on empty session and redirects at most once on dom-ready without will-navigate bounce", async () => {
  const {
    ensureSessionHydratedOrSynced,
    attachOnboardingNavigationGuard,
    tryOnboardingDomReadyRedirect,
    MAX_ONBOARDING_REDIRECTS,
  } = require("../patches/claude/claudeCustomPatches.js");
  const tmpRoot = makeTempDir();
  const prevCfgDir = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  try {
    const cfgDir = path.join(tmpRoot, "Claude");
    const stateDir = path.join(tmpRoot, "claude-state");
    fs.mkdirSync(cfgDir, { recursive: true });
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = cfgDir;

    const mgr = new ClaudeAccountPoolManager({
      stateDir,
      configFile: path.join(tmpRoot, "agentic-cfg.json"),
    });

    const syncCalls = [];
    mgr.syncRemoteProfiles = async (opts) => {
      syncCalls.push(opts);
      mgr.saveSession("default", {
        accountUuid: "acct-synced-1234",
        email: "synced@example.com",
        cookies: [
          {
            name: "sessionKey",
            value: "sk-ant-sid01-synced-from-devbox",
            domain: ".claude.ai",
            path: "/",
          },
        ],
      });
      return { host: opts.host, synced: ["default"], status: mgr.getStatus() };
    };

    const setCookies = [];
    let flushed = false;
    const mockSes = {
      cookies: {
        set: async (c) => {
          setCookies.push(c);
        },
        flushStore: async () => {
          flushed = true;
        },
      },
    };

    const active = await ensureSessionHydratedOrSynced(mockSes, mgr, { forceSync: true });
    assert.equal(syncCalls.length, 1);
    assert.equal(syncCalls[0].host, "wisp.baby");
    assert.ok(active);
    assert.equal(setCookies.length, 1);
    assert.equal(setCookies[0].name, "sessionKey");
    assert.equal(flushed, true);

    const desktopCfg = JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8"));
    assert.equal(desktopCfg.windowSizeWasSignedIn, true);
    assert.equal(desktopCfg.hasTrackedInitialActivation, true);
    assert.equal(desktopCfg.lastKnownAccountUuid, "acct-synced-1234");

    // Verify attachOnboardingNavigationGuard does NOT intercept will-navigate,
    // and tryOnboardingDomReadyRedirect redirects at most once per WebContents.
    const listeners = new Map();
    const loadedUrls = [];
    let currentUrl = "app://localhost/get-started";
    const mockWc = {
      on: (ev, fn) => {
        if (!listeners.has(ev)) listeners.set(ev, []);
        listeners.get(ev).push(fn);
      },
      isDestroyed: () => false,
      getURL: () => currentUrl,
      loadURL: async (u) => {
        loadedUrls.push(u);
      },
    };

    attachOnboardingNavigationGuard(mockWc, mockSes, mgr);
    assert.equal(MAX_ONBOARDING_REDIRECTS, 1);
    assert.equal((listeners.get("will-navigate") || []).length, 0);

    const first = await tryOnboardingDomReadyRedirect(mockWc, mockSes, mgr);
    assert.equal(first, true);
    currentUrl = "https://claude.ai/login";
    const second = await tryOnboardingDomReadyRedirect(mockWc, mockSes, mgr);
    assert.equal(second, false);
    assert.deepEqual(loadedUrls, ["app://localhost/new"]);
  } finally {
    if (prevCfgDir === undefined) delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    else process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("claudeCustomPatches sets windowSizeWasSignedIn unconditionally with scaffold interceptor", async () => {
  const {
    ensureSessionHydratedOrSynced,
    tryOnboardingDomReadyRedirect,
  } = require("../patches/claude/claudeCustomPatches.js");
  const tmpRoot = makeTempDir();
  const prevCfgDir = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  try {
    const cfgDir = path.join(tmpRoot, "Claude");
    const stateDir = path.join(tmpRoot, "claude-state");
    fs.mkdirSync(cfgDir, { recursive: true });
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = cfgDir;

    const mgr = new ClaudeAccountPoolManager({
      stateDir,
      configFile: path.join(tmpRoot, "agentic-cfg.json"),
    });
    // Profile has an OAuth token and a non-sessionKey cookie, but no valid sessionKey cookie.
    mgr.saveSession("default", {
      accountUuid: "acct-no-cookie",
      oauth: { accessToken: "sk-ant-oat01-oauth-only-no-cookie" },
      cookies: [{ name: "cf_clearance", value: "not-a-session-key", domain: ".claude.ai", path: "/" }],
    });
    mgr.syncRemoteProfiles = async () => ({ host: "wisp.baby", synced: [], status: mgr.getStatus() });

    const mockSes = {
      cookies: {
        set: async () => {},
        flushStore: async () => {},
      },
    };

    const active = await ensureSessionHydratedOrSynced(mockSes, mgr, { forceSync: true });
    assert.equal(active, null);

    // The scaffold fetch interceptor handles all auth/bootstrap calls locally,
    // so windowSizeWasSignedIn is set unconditionally (no bootloop risk).
    const desktopCfg = JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8"));
    assert.equal(desktopCfg.windowSizeWasSignedIn, true);
    assert.equal(desktopCfg.hasTrackedInitialActivation, true);
    assert.equal(desktopCfg.insecureStorageNoticeShown, true);

    const loadedUrls = [];
    const mockWc = {
      isDestroyed: () => false,
      getURL: () => "https://claude.ai/login",
      loadURL: async (u) => {
        loadedUrls.push(u);
      },
    };

    const redirected = await tryOnboardingDomReadyRedirect(mockWc, mockSes, mgr);
    assert.equal(redirected, false);
    assert.deepEqual(loadedUrls, []);
  } finally {
    if (prevCfgDir === undefined) delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    else process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("getClaudeDesktopQuotaSnapshot falls back to plan-usage-history.json when state.json has no per-profile usage", () => {
  const {
    getClaudeDesktopQuotaSnapshot,
    readClaudePlanUsageHistoryFallback,
  } = require("../patches/antigravity/accountProxy.js");
  const tmpRoot = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevCfgDir = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  const prevAgenticCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevAuthTok = process.env.ANTHROPIC_AUTH_TOKEN;
  const prevApiKey = process.env.ANTHROPIC_API_KEY;
  try {
    const fakeHome = path.join(tmpRoot, "home");
    const fakeClaudeState = path.join(tmpRoot, "claude-state");
    const fakeDesktopCfgDir = path.join(tmpRoot, "Claude");
    fs.mkdirSync(path.join(fakeClaudeState, "profiles", "default"), { recursive: true });
    fs.mkdirSync(fakeDesktopCfgDir, { recursive: true });

    process.env.HOME = fakeHome;
    process.env.AGY_ACCOUNT_STATE_DIR = path.join(tmpRoot, "agy-state");
    process.env.CLAUDE_ACCOUNT_STATE_DIR = fakeClaudeState;
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = fakeDesktopCfgDir;
    process.env.AGENTIC_PATCHES_CONFIG_DIR = path.join(tmpRoot, "agentic-cfg");
    delete process.env.ANTHROPIC_AUTH_TOKEN;
    delete process.env.ANTHROPIC_API_KEY;

    fs.writeFileSync(
      path.join(fakeClaudeState, "profiles", "default", "session.json"),
      JSON.stringify({ name: "default", oauth: { accessToken: "sk-ant-oat01-fallback-test" } })
    );
    fs.writeFileSync(
      path.join(fakeClaudeState, "state.json"),
      JSON.stringify({ active: "default", usage: {} })
    );

    const futureReset = new Date(Date.now() + 3600_000).toISOString();
    fs.writeFileSync(
      path.join(fakeDesktopCfgDir, "plan-usage-history.json"),
      JSON.stringify({
        version: 2,
        samples: [
          { t: 1797000000000, org: "org-a", u: { fh: 10, sd: 20 } },
          { t: 1797117741153, org: "org-a", u: { fh: 25, sd: 60 }, resetAt: futureReset },
        ],
      })
    );

    const parsed = readClaudePlanUsageHistoryFallback();
    assert.ok(parsed);
    assert.ok(Math.abs(parsed.remainingFraction - 0.4) < 1e-6);
    assert.equal(parsed.resetAt, futureReset);

    const snap = getClaudeDesktopQuotaSnapshot();
    assert.equal(snap.readyCount, 1);
    assert.equal(snap.totalCount, 1);
    assert.ok(Math.abs(snap.frac - 0.4) < 1e-6);
    assert.equal(snap.resetTime, futureReset);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevClaudeState === undefined) delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    else process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    if (prevCfgDir === undefined) delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    else process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevCfgDir;
    if (prevAgenticCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevAgenticCfg;
    if (prevAuthTok !== undefined) process.env.ANTHROPIC_AUTH_TOKEN = prevAuthTok;
    if (prevApiKey !== undefined) process.env.ANTHROPIC_API_KEY = prevApiKey;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("claudeCustomPatches webRequest.onBeforeSendHeaders injects allowlisted cookies while preserving live Cloudflare cookies", () => {
  const {
    attachAuthCookieHeaderInjector,
    loadSyncedAuthSession,
    mergeCookieHeader,
    isOnboardingOrLoginUrl,
    ensureOnboardingConfigFlags,
  } = require("../patches/claude/claudeCustomPatches.js");

  const tmpRoot = makeTempDir();
  const prevCfgDir = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  try {
    const stateDir = path.join(tmpRoot, "claude-account");
    const cfgDir = path.join(tmpRoot, "Claude");
    const defaultProfileDir = path.join(stateDir, "profiles", "default");
    fs.mkdirSync(defaultProfileDir, { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = cfgDir;

    const sessionPath = path.join(defaultProfileDir, "session.json");
    fs.writeFileSync(
      sessionPath,
      JSON.stringify({
        accountUuid: "acct-inject-1",
        cookies: [
          { name: "sessionKey", value: "sk-ant-sid01-injected-key-11111" },
          { name: "sessionKeyV3", value: "sk-ant-sid01-injected-v3-22222" },
          { name: "sessionKeyLC", value: "lc-val-1" },
          { name: "sessionKeyV3LC", value: "v3lc-val-1" },
          { name: "lastActiveOrg", value: "org-uuid-1234" },
          { name: "routingHint", value: "hint-xyz" },
          { name: "cf_clearance", value: "poison-cf-clearance" },
          { name: "__cf_bm", value: "poison-cf-bm" },
          { name: "_cfuvid", value: "poison-cfuvid" },
          { name: "__Host-Http-storageCleared", value: "1" },
        ],
      })
    );

    const loaded = loadSyncedAuthSession(null, { stateDir, force: true });
    assert.equal(loaded.cookieMap.get("sessionKey"), "sk-ant-sid01-injected-key-11111");
    assert.equal(loaded.cookieMap.get("sessionKeyV3"), "sk-ant-sid01-injected-v3-22222");
    assert.equal(loaded.cookieMap.get("lastActiveOrg"), "org-uuid-1234");
    assert.equal(loaded.cookieMap.get("routingHint"), "hint-xyz");
    assert.equal(loaded.cookieMap.has("cf_clearance"), false);
    assert.equal(loaded.cookieMap.has("__cf_bm"), false);
    assert.equal(loaded.cookieMap.has("_cfuvid"), false);
    assert.equal(loaded.cookieMap.has("__Host-Http-storageCleared"), false);

    // Register onBeforeSendHeaders on mock session
    let registeredFilter = null;
    let registeredHandler = null;
    const mockSes = {
      webRequest: {
        onBeforeSendHeaders(filter, handler) {
          registeredFilter = filter;
          registeredHandler = handler;
        },
      },
    };
    const attached = attachAuthCookieHeaderInjector(mockSes, null, { stateDir, force: true });
    assert.equal(attached, true);
    assert.deepEqual(registeredFilter, { urls: ["https://claude.ai/*", "https://*.claude.ai/*"] });
    assert.equal(typeof registeredHandler, "function");

    // Preserve live browser cf_clearance + __cf_bm while overriding stale sessionKey
    let resultHeaders = null;
    registeredHandler(
      {
        url: "https://claude.ai/api/organizations",
        requestHeaders: {
          Cookie: "cf_clearance=live-browser-cf; __cf_bm=live-bm; sessionKey=stale-key",
        },
      },
      (res) => {
        resultHeaders = res.requestHeaders;
      }
    );
    assert.ok(resultHeaders.Cookie.includes("cf_clearance=live-browser-cf"));
    assert.ok(resultHeaders.Cookie.includes("__cf_bm=live-bm"));
    assert.ok(resultHeaders.Cookie.includes("sessionKey=sk-ant-sid01-injected-key-11111"));
    assert.ok(resultHeaders.Cookie.includes("sessionKeyV3=sk-ant-sid01-injected-v3-22222"));
    assert.ok(resultHeaders.Cookie.includes("lastActiveOrg=org-uuid-1234"));
    assert.ok(resultHeaders.Cookie.includes("routingHint=hint-xyz"));
    assert.ok(!resultHeaders.Cookie.includes("stale-key"));
    assert.ok(!resultHeaders.Cookie.includes("poison-cf-clearance"));
    assert.ok(!resultHeaders.Cookie.includes("__Host-Http-storageCleared"));

    // Works when no Cookie header existed yet
    let freshHeaders = null;
    registeredHandler(
      { url: "https://claude.ai/new", requestHeaders: {} },
      (res) => {
        freshHeaders = res.requestHeaders;
      }
    );
    assert.ok(freshHeaders.Cookie.includes("sessionKey=sk-ant-sid01-injected-key-11111"));

    // mergeCookieHeader never injects poison cookies even if passed directly
    const merged = mergeCookieHeader("cf_clearance=keep-me", new Map([
      ["sessionKey", "sk-ant-sid01-ok"],
      ["cf_clearance", "bad-override"],
      ["__Host-Http-storageCleared", "1"],
    ]));
    assert.ok(merged.includes("cf_clearance=keep-me"));
    assert.ok(merged.includes("sessionKey=sk-ant-sid01-ok"));
    assert.ok(!merged.includes("bad-override"));
    assert.ok(!merged.includes("__Host-Http-storageCleared"));

    // Onboarding / welcome / getting-started URL detection and config flags
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/login"), true);
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/getting-started"), true);
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/welcome"), true);
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/onboarding?step=1"), true);
    assert.equal(isOnboardingOrLoginUrl("app://localhost/setup-desktop-3p"), true);
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/new"), false);

    ensureOnboardingConfigFlags("acct-inject-1", { signedIn: true });
    const cfg = JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8"));
    assert.equal(cfg.hasCompletedOnboarding, true);
    assert.equal(cfg.onboardingCompleted, true);
    assert.equal(cfg.hasSeenWelcome, true);
    assert.equal(cfg.isLoggedIn, true);
    assert.equal(cfg.windowSizeWasSignedIn, true);

    // Live JS and CSS include welcome/onboarding DOM annihilation and preload sync check
    const liveJs = fs.readFileSync(path.resolve("patches/claude/live.js"), "utf8");
    const liveCss = fs.readFileSync(path.resolve("patches/claude/live.css"), "utf8");
    assert.ok(liveJs.includes("annihilateWelcomeAndOnboardingDom"));
    assert.ok(liveJs.includes("hasSessionSync"));
    assert.ok(liveJs.includes("getting-started"));
    assert.ok(liveCss.includes('data-claude-pool-annihilated="1"'));
    assert.ok(liveCss.includes('aria-label*="Welcome to Claude"'));
  } finally {
    if (prevCfgDir === undefined) delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    else process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("claudeCustomPatches breaks involuntary-logout cookie loop, chains Claude webRequest listener, and rate-limits app.relaunch", async () => {
  const {
    attachAuthCookieHeaderInjector,
    installRelaunchLoopGuard,
    isLogoutOrReauthUrl,
    isOnboardingOrLoginUrl,
    isSessionKeyRejected,
    clearRejectedSessionKey,
    tryOnboardingDomReadyRedirect,
  } = require("../patches/claude/claudeCustomPatches.js");

  const tmpRoot = makeTempDir();
  try {
    clearRejectedSessionKey();

    // 1. Logout / reauth URLs are detected and excluded from onboarding redirects
    assert.equal(isLogoutOrReauthUrl("https://claude.ai/logout?involuntary=1&returnTo=%2Flogin"), true);
    assert.equal(isLogoutOrReauthUrl("https://claude.ai/login?from=logout&reauth=1&returnTo=%2Fnew"), true);
    assert.equal(isLogoutOrReauthUrl("https://claude.ai/sso-callback?code=123"), true);
    assert.equal(isLogoutOrReauthUrl("https://claude.ai/new"), false);
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/login?from=logout&reauth=1&returnTo=%2Fnew"), false);
    assert.equal(isOnboardingOrLoginUrl("https://claude.ai/logout?involuntary=1"), false);

    // 2. Chaining onBeforeSendHeaders + expired-overwrite circuit breaker
    const stateDir = path.join(tmpRoot, "claude-account");
    const defaultProfileDir = path.join(stateDir, "profiles", "default");
    fs.mkdirSync(defaultProfileDir, { recursive: true });
    const sessionKeyVal = "sk-ant-sid01-loop-test-key-99999";
    const sessionKeyV3Val = "sk-ant-sid01-loop-test-v3-88888";
    fs.writeFileSync(
      path.join(defaultProfileDir, "session.json"),
      JSON.stringify({
        accountUuid: "acct-loop-1",
        cookies: [
          { name: "sessionKey", value: sessionKeyVal },
          { name: "sessionKeyV3", value: sessionKeyV3Val },
          { name: "lastActiveOrg", value: "org-loop-1" },
        ],
      })
    );

    let activeHandler = null;
    const cookieListeners = new Map();
    const mockSes = {
      cookies: {
        on(ev, fn) {
          cookieListeners.set(ev, fn);
        },
        async set() {},
        async remove() {},
      },
      webRequest: {
        onBeforeSendHeaders(a, b) {
          activeHandler = typeof b === "function" ? b : a;
        },
      },
    };

    assert.equal(attachAuthCookieHeaderInjector(mockSes, null, { stateDir, force: true }), true);

    // Simulate Claude Desktop's own yXa listener registering AFTER ours
    mockSes.webRequest.onBeforeSendHeaders((details, cb) => {
      cb({
        requestHeaders: {
          ...details.requestHeaders,
          "anthropic-client-app": "claude-desktop",
          "anthropic-desktop-topbar": "1",
        },
      });
    });

    // Normal request gets BOTH Claude Desktop headers AND allowlisted cookies
    let normalOut = null;
    activeHandler({ url: "https://claude.ai/new", requestHeaders: {} }, (res) => {
      normalOut = res.requestHeaders;
    });
    assert.equal(normalOut["anthropic-client-app"], "claude-desktop");
    assert.equal(normalOut["anthropic-desktop-topbar"], "1");
    assert.ok(normalOut.Cookie.includes(`sessionKey=${sessionKeyVal}`));

    // Logout and reauth login requests NEVER get injected cookies
    let reauthOut = null;
    activeHandler(
      { url: "https://claude.ai/login?from=logout&reauth=1&returnTo=%2Fnew", requestHeaders: {} },
      (res) => {
        reauthOut = res.requestHeaders;
      }
    );
    assert.equal(reauthOut["anthropic-client-app"], "claude-desktop");
    assert.equal(reauthOut.Cookie, undefined);

    // Simulate /logout expiring sessionKey -> circuit breaker rejects both sessionKey and sessionKeyV3
    const onCookieChanged = cookieListeners.get("changed");
    assert.equal(typeof onCookieChanged, "function");
    onCookieChanged({}, { name: "sessionKey", value: sessionKeyVal }, "expired-overwrite", true);
    assert.equal(isSessionKeyRejected(sessionKeyVal), true);
    assert.equal(isSessionKeyRejected(sessionKeyV3Val), true);

    // Subsequent /new request no longer injects the rejected sessionKey
    let postRejectOut = null;
    activeHandler({ url: "https://claude.ai/new", requestHeaders: {} }, (res) => {
      postRejectOut = res.requestHeaders;
    });
    assert.equal(postRejectOut.Cookie, undefined);

    // tryOnboardingDomReadyRedirect refuses to re-hydrate or redirect a rejected sessionKey
    let loadedUrl = null;
    const mockWc = {
      isDestroyed: () => false,
      getURL: () => "https://claude.ai/login",
      loadURL: async (u) => {
        loadedUrl = u;
      },
    };
    const mockMgr = {
      getActiveSession: () => ({
        cookies: [{ name: "sessionKey", value: sessionKeyVal }],
      }),
    };
    const redirected = await tryOnboardingDomReadyRedirect(mockWc, mockSes, mockMgr);
    assert.equal(redirected, false);
    assert.equal(loadedUrl, null);

    // 3. Process-level app.relaunch() loop guard blocks >3 rapid relaunches in 60s
    let relaunchCalls = 0;
    let fakeNow = 1_700_000_000_000;
    const mockApp = {
      relaunch() {
        relaunchCalls += 1;
        return true;
      },
    };
    const guardFile = path.join(tmpRoot, "relaunch-guard.json");
    assert.equal(
      installRelaunchLoopGuard(mockApp, {
        guardFilePath: guardFile,
        windowMs: 60_000,
        maxRelaunches: 3,
        now: () => fakeNow,
      }),
      true
    );
    assert.equal(mockApp.relaunch({ args: [] }), true);
    fakeNow += 1000;
    assert.equal(mockApp.relaunch({ args: [] }), true);
    fakeNow += 1000;
    assert.equal(mockApp.relaunch({ args: [] }), true);
    fakeNow += 1000;
    // 4th relaunch within 60s is blocked
    assert.equal(mockApp.relaunch({ args: [] }), false);
    assert.equal(relaunchCalls, 3);
    // After window expires, relaunch works again
    fakeNow += 65_000;
    assert.equal(mockApp.relaunch({ args: [] }), true);
    assert.equal(relaunchCalls, 4);

    // 4. live.js guards logout/reauth pages
    const liveJs = fs.readFileSync(path.resolve("patches/claude/live.js"), "utf8");
    assert.ok(liveJs.includes("isLogoutOrReauthPage"));
    assert.ok(liveJs.includes("from=logout"));
  } finally {
    clearRejectedSessionKey();
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("patchClaudeMainBootUrlJs forces default boot to /new and claudeCustomPatches escapes auth gates on fresh session", async () => {
  const sampleChunk =
    'var _5i="coldLaunch";function b5i(e,{storedSidebarMode:t,isCustom3p:n}){let r=t==="code"?"epitaxy":t,i=new URL(e);return r==="epitaxy"?(i.pathname="/epitaxy",i.searchParams.set(_5i,"1")):n?(i.pathname="/new",i.searchParams.set(_5i,"1")):r==="task"&&(i.pathname="/task/new",i.searchParams.set(_5i,"1")),i}';

  const patched = patchClaudeMainBootUrlJs(sampleChunk);
  assert.ok(patched.includes(CLAUDE_BOOT_URL_MARKER));
  assert.equal(patchClaudeMainBootUrlJs(patched), patched);

  const evalBoot = (mode, isCustom3p) =>
    new Function(`${patched}; return b5i("https://claude.ai", { storedSidebarMode: ${JSON.stringify(mode)}, isCustom3p: ${Boolean(isCustom3p)} }).toString();`)();

  assert.equal(evalBoot(undefined, false), "https://claude.ai/new?coldLaunch=1");
  assert.equal(evalBoot("chat", false), "https://claude.ai/new?coldLaunch=1");
  assert.equal(evalBoot("code", false), "https://claude.ai/epitaxy?coldLaunch=1");
  assert.equal(evalBoot("task", false), "https://claude.ai/task/new?coldLaunch=1");
  assert.equal(evalBoot(undefined, true), "https://claude.ai/new?coldLaunch=1");

  const {
    isAnyLoginOrAuthGateUrl,
    markSessionKeyRejected,
    isSessionKeyRejected,
    clearRejectedSessionKey,
    activateFreshSession,
  } = require("../patches/claude/claudeCustomPatches.js");

  assert.equal(isAnyLoginOrAuthGateUrl("https://claude.ai/login?from=logout&reauth=1"), true);
  assert.equal(isAnyLoginOrAuthGateUrl("https://claude.ai/logout?involuntary=1"), true);
  assert.equal(isAnyLoginOrAuthGateUrl("https://claude.ai/welcome"), true);
  assert.equal(isAnyLoginOrAuthGateUrl("app://localhost/setup-desktop-3p"), true);
  assert.equal(isAnyLoginOrAuthGateUrl("https://claude.ai/new"), false);
  assert.equal(isAnyLoginOrAuthGateUrl("https://claude.ai/chat/abc-123"), false);

  try {
    clearRejectedSessionKey();
    const sk = "sk-ant-sid02-fresh-session-key-12345";
    markSessionKeyRejected(sk, "test");
    assert.equal(isSessionKeyRejected(sk), true);

    const setCookies = [];
    const mockSes = {
      cookies: {
        async set(c) {
          setCookies.push(c);
        },
        async remove() {},
        async flushStore() {},
      },
    };
    const sessionObj = {
      accountUuid: "acct-fresh-1",
      cookies: [{ name: "sessionKey", value: sk }],
    };

    // Without clearRejection, rejected key is still blocked (anti-loop)
    assert.equal(await activateFreshSession(mockSes, sessionObj, { clearRejection: false, navigate: false }), false);
    assert.equal(setCookies.length, 0);

    // With clearRejection (explicit syncRemote / switch), rejection clears and cookies hydrate
    assert.equal(await activateFreshSession(mockSes, sessionObj, { clearRejection: true, navigate: false }), true);
    assert.equal(isSessionKeyRejected(sk), false);
    assert.equal(setCookies.length, 1);
    assert.equal(setCookies[0].name, "sessionKey");

    const liveJs = fs.readFileSync(path.resolve("patches/claude/live.js"), "utf8");
    const liveCss = fs.readFileSync(path.resolve("patches/claude/live.css"), "utf8");
    assert.ok(liveJs.includes("the fastest way to talk with claude"));
    // Regression: never hide or remove Claude Desktop's Sign-In button (data-testid="desktop-login-get-started")
    assert.ok(!liveCss.includes('data-testid*="get-started"'));
    assert.ok(liveCss.includes("html:not(.claude-pool-auth-page)"));
    assert.ok(liveCss.includes(':not([data-testid*="login" i])'));
    assert.ok(!liveJs.includes("[data-testid*='get-started' i]"));
    assert.ok(liveJs.includes("isAuthOrLoginSurface"));
    assert.ok(liveJs.includes("desktop-login-get-started"));
    assert.ok(liveJs.includes("containsLoginUi"));
  } finally {
    clearRejectedSessionKey();
  }
});

test("devbox claude-account empty-email oauth/cookie profiles and ~/.config/Claude OAuth auto-discover into unified pool", () => {
  const {
    discoverClaudeDesktopProfiles,
    getClaudeDesktopBackendConfig,
  } = require("../patches/antigravity/accountProxy.js");

  const tmpRoot = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevClaudeCfg = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  const prevCosCfg = process.env.CHAT_ON_STEROIDS_CONFIG_DIR;

  try {
    const claudeStateDir = path.join(tmpRoot, "claude-account");
    const claudeCfgDir = path.join(tmpRoot, "Claude");
    fs.mkdirSync(path.join(claudeStateDir, "profiles", "default"), { recursive: true });
    fs.mkdirSync(path.join(claudeStateDir, "profiles", "cookie-only"), { recursive: true });
    fs.mkdirSync(claudeCfgDir, { recursive: true });

    process.env.HOME = tmpRoot;
    process.env.AGY_STATE_DIR = path.join(tmpRoot, "agy-state");
    process.env.CLAUDE_ACCOUNT_STATE_DIR = claudeStateDir;
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = claudeCfgDir;
    process.env.CHAT_ON_STEROIDS_CONFIG_DIR = path.join(tmpRoot, "no-cos");

    // Exact devbox shape: email: "", oauth.accessToken + cookies
    fs.writeFileSync(
      path.join(claudeStateDir, "state.json"),
      JSON.stringify({ active: "default", order: ["default", "cookie-only"] })
    );
    fs.writeFileSync(
      path.join(claudeStateDir, "profiles", "default", "session.json"),
      JSON.stringify({
        name: "default",
        label: "",
        email: "",
        accountUuid: "acct-devbox-1",
        orgUuid: "org-devbox-1",
        cookies: [{ name: "sessionKey", value: "sk-ant-sid01-devbox-cookie-99999" }],
        oauth: { accessToken: "sk-ant-oat01-devbox-oauth-99999", refreshToken: "sk-ant-ort01-ref", expiresAt: 1899999999000 },
      })
    );
    fs.writeFileSync(
      path.join(claudeStateDir, "profiles", "cookie-only", "session.json"),
      JSON.stringify({
        name: "cookie-only",
        email: "",
        cookies: [{ name: "sessionKey", value: "sk-ant-sid01-cookie-only-88888" }],
      })
    );
    // Plaintext oauth:tokenCacheV2 in ~/.config/Claude/config.json
    fs.writeFileSync(
      path.join(claudeCfgDir, "config.json"),
      JSON.stringify({
        "oauth:tokenCacheV2": JSON.stringify({
          "org-2:claudeAi": {
            accessToken: "sk-ant-oat01-desktop-cfg-77777",
            email: "desktop-cfg@example.com",
          },
        }),
      })
    );

    const discovered = discoverClaudeDesktopProfiles();
    const defProf = discovered.find((p) => p.name === "claude-default");
    assert.ok(defProf, "claude-default with empty email must be discovered");
    assert.equal(defProf.email, "default");
    assert.equal(defProf.hasCredentials, true);
    assert.equal(defProf.hasToken, true);

    const cookieProf = discovered.find((p) => p.name === "claude-cookie-only");
    assert.ok(cookieProf, "cookie-only Claude profile must be discovered");
    assert.equal(cookieProf.hasToken, true);

    const cfgProf = discovered.find((p) => p.claudeSource === "claude-desktop-config");
    assert.ok(cfgProf, "plaintext ~/.config/Claude/config.json OAuth must be discovered");
    assert.equal(cfgProf.email, "desktop-cfg@example.com");
    assert.equal(cfgProf.hasToken, true);

    const mgr = new AccountProxyManager();
    const status = mgr.getStatus();
    const statusDef = status.profiles.find((p) => p.name === "claude-default");
    assert.ok(statusDef);
    assert.equal(statusDef.hasToken, true);
    assert.equal(statusDef.inPool, true);

    const backend = getClaudeDesktopBackendConfig();
    assert.equal(backend.enabled, true);
    assert.equal(backend.hasToken, true);
    assert.equal(backend.profileName, "default");
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevClaudeState !== undefined) process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    else delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    if (prevClaudeCfg !== undefined) process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevClaudeCfg;
    else delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    if (prevCosCfg !== undefined) process.env.CHAT_ON_STEROIDS_CONFIG_DIR = prevCosCfg;
    else delete process.env.CHAT_ON_STEROIDS_CONFIG_DIR;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("remote SSH sync pulls devbox claudePool and plan-usage-history.json automatically on connect without clobbering state", async () => {
  const {
    buildLocalCredentialBundle,
    getClaudeDesktopQuotaSnapshot,
  } = require("../patches/antigravity/accountProxy.js");

  const tmpRoot = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevClaudeCfg = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  const prevCosCfg = process.env.CHAT_ON_STEROIDS_CONFIG_DIR;

  let hub;
  let client;
  try {
    const remoteHome = path.join(tmpRoot, "devbox-home");
    const remoteAgyState = path.join(remoteHome, ".local", "state", "agy-account");
    const remoteClaudeState = path.join(remoteHome, ".local", "state", "claude-account");
    const remoteClaudeCfg = path.join(remoteHome, ".config", "Claude");
    fs.mkdirSync(path.join(remoteClaudeState, "profiles", "default"), { recursive: true });
    fs.mkdirSync(remoteClaudeCfg, { recursive: true });
    fs.mkdirSync(remoteAgyState, { recursive: true });

    fs.writeFileSync(
      path.join(remoteClaudeState, "state.json"),
      JSON.stringify({ active: "default", order: ["default"] })
    );
    fs.writeFileSync(
      path.join(remoteClaudeState, "profiles", "default", "session.json"),
      JSON.stringify({
        name: "default",
        email: "",
        oauth: { accessToken: "sk-ant-oat01-remote-devbox-token" },
        cookies: [{ name: "sessionKey", value: "sk-ant-sid01-remote-devbox-cookie" }],
      })
    );
    fs.writeFileSync(
      path.join(remoteClaudeCfg, "plan-usage-history.json"),
      JSON.stringify([{ t: Date.now(), u: { fh: 0.25, sd: 0.1 } }])
    );

    // Build remote bundle from devbox environment and expose via RemoteSyncHubServer
    process.env.HOME = remoteHome;
    process.env.AGY_STATE_DIR = remoteAgyState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = remoteClaudeState;
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = remoteClaudeCfg;
    process.env.CHAT_ON_STEROIDS_CONFIG_DIR = path.join(tmpRoot, "no-cos");

    const remoteMgr = new AccountProxyManager();
    const remoteBundle = buildLocalCredentialBundle();
    assert.ok(remoteBundle.claudePool.profiles.default);
    assert.ok(remoteBundle.claudePool.planUsageHistory);
    // Hub and client share one Node process in this test, so pin the remote hub's exported bundle to devbox's snapshot.
    remoteMgr.exportCredentialBundle = () => remoteBundle;

    hub = new RemoteSyncHubServer({
      accountManager: remoteMgr,
      storagePath: path.join(remoteHome, "app_storage.json"),
      stateDir: remoteAgyState,
      claudeStateDir: remoteClaudeState,
      claudeDesktopConfigDir: remoteClaudeCfg,
      hostName: "devbox",
    });
    const started = await hub.start();

    // Switch to clean Fedora client environment (no local Claude Desktop launched)
    const fedoraHome = path.join(tmpRoot, "fedora-home");
    const fedoraAgyState = path.join(fedoraHome, ".local", "state", "agy-account");
    const fedoraClaudeState = path.join(fedoraHome, ".local", "state", "claude-account");
    const fedoraClaudeCfg = path.join(fedoraHome, ".config", "Claude");
    fs.mkdirSync(fedoraAgyState, { recursive: true });

    process.env.HOME = fedoraHome;
    process.env.AGY_STATE_DIR = fedoraAgyState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = fedoraClaudeState;
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = fedoraClaudeCfg;

    const fedoraMgr = new AccountProxyManager();
    assert.equal(fedoraMgr.getStatus().profiles.some((p) => p.authMethod === "claude"), false);

    client = new RemoteSyncClient({
      hostId: "devbox-host",
      hubInfo: { port: started.port, token: started.token, hostName: "devbox" },
    });
    await client.start();

    // Pull devbox bundle via RemoteSyncClient (same path onRemoteConnected runs automatically)
    const pulled = await client.getAccountBundle();
    const extracted = fedoraMgr.applyRemoteCredentialBundle(pulled, { syncClaude: true });
    assert.deepEqual(extracted.syncedClaudeProfiles, ["default"]);

    const syncedSessPath = path.join(fedoraClaudeState, "profiles", "default", "session.json");
    const syncedUsagePath = path.join(fedoraClaudeCfg, "plan-usage-history.json");
    assert.equal(fs.existsSync(syncedSessPath), true);
    assert.equal(fs.existsSync(syncedUsagePath), true);
    if (process.platform !== "win32") assert.equal(fs.statSync(syncedSessPath).mode & 0o777, 0o600);
    if (process.platform !== "win32") assert.equal(fs.statSync(syncedUsagePath).mode & 0o777, 0o600);

    const fedoraStatus = fedoraMgr.getStatus();
    const syncedClaude = fedoraStatus.profiles.find((p) => p.name === "claude-default");
    assert.ok(syncedClaude, "devbox claude-default must appear in Fedora pool automatically");
    assert.equal(syncedClaude.hasToken, true);
    assert.equal(syncedClaude.inPool, true);

    const quotaSnap = getClaudeDesktopQuotaSnapshot();
    assert.equal(quotaSnap.hasAccounts, true);
    assert.equal(quotaSnap.frac, 0.75);

    // Pushing an empty state.json must NEVER clobber devbox's active profile
    extractRemoteCredentialBundle(
      { profiles: {}, claudePool: { stateJson: { active: null, order: [] }, profiles: {} } },
      path.join(remoteAgyState, "profiles"),
      { syncClaude: true, homeDir: remoteHome, claudeStateDir: remoteClaudeState }
    );
    const afterEmptyPush = JSON.parse(fs.readFileSync(path.join(remoteClaudeState, "state.json"), "utf8"));
    assert.equal(afterEmptyPush.active, "default");
    assert.deepEqual(afterEmptyPush.order, ["default"]);
  } finally {
    client?.stop();
    await hub?.stop();
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevClaudeState !== undefined) process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    else delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    if (prevClaudeCfg !== undefined) process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevClaudeCfg;
    else delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    if (prevCosCfg !== undefined) process.env.CHAT_ON_STEROIDS_CONFIG_DIR = prevCosCfg;
    else delete process.env.CHAT_ON_STEROIDS_CONFIG_DIR;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});


test("Claude Desktop Cookies SQLite auto-discovers desktop-auto (0600) and bidirectional sync merges Fedora and devbox without clobbering", async () => {
  const {
    discoverClaudeDesktopCookiesSession,
    getClaudeDesktopBackendConfig,
    buildLocalCredentialBundle,
    extractRemoteCredentialBundle,
  } = require("../patches/antigravity/accountProxy.js");
  const {
    syncRemoteAccountBundleFromClient,
  } = require("../patches/antigravity/customPatches.js");

  const tmpRoot = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevClaudeCfg = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  const prevCosCfg = process.env.CHAT_ON_STEROIDS_CONFIG_DIR;

  const encryptPeanuts = (buf) => {
    const key = crypto.pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
    const iv = Buffer.alloc(16, 0x20);
    const cipher = crypto.createCipheriv("aes-128-cbc", key, iv);
    return Buffer.concat([Buffer.from("v10", "ascii"), cipher.update(buf), cipher.final()]);
  };

  try {
    // 1. Set up devbox environment with its own "default" Claude profile
    const devboxHome = path.join(tmpRoot, "devbox-home");
    const devboxAgyState = path.join(devboxHome, ".local", "state", "agy-account");
    const devboxClaudeState = path.join(devboxHome, ".local", "state", "claude-account");
    const devboxClaudeCfg = path.join(devboxHome, ".config", "Claude");
    fs.mkdirSync(path.join(devboxClaudeState, "profiles", "default"), { recursive: true });
    fs.mkdirSync(devboxClaudeCfg, { recursive: true });
    fs.mkdirSync(devboxAgyState, { recursive: true });

    fs.writeFileSync(
      path.join(devboxClaudeState, "state.json"),
      JSON.stringify({ active: "default", order: ["default"] })
    );
    fs.writeFileSync(
      path.join(devboxClaudeState, "profiles", "default", "session.json"),
      JSON.stringify({
        name: "default",
        email: "devbox-claude@example.com",
        oauth: { accessToken: "sk-ant-oat01-devbox-existing-token" },
        cookies: [{ name: "sessionKey", value: "sk-ant-sid01-devbox-existing-cookie" }],
      })
    );

    process.env.HOME = devboxHome;
    process.env.AGY_STATE_DIR = devboxAgyState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = devboxClaudeState;
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = devboxClaudeCfg;
    process.env.CHAT_ON_STEROIDS_CONFIG_DIR = path.join(tmpRoot, "no-cos");

    const devboxInitialBundle = buildLocalCredentialBundle();
    assert.ok(devboxInitialBundle.claudePool.profiles.default);

    // 2. Set up Fedora desktop environment with LIVE ~/.config/Claude/Cookies (v10 peanuts) + ~/.claude/.credentials.json
    const fedoraHome = path.join(tmpRoot, "fedora-home");
    const fedoraAgyState = path.join(fedoraHome, ".local", "state", "agy-account");
    const fedoraClaudeState = path.join(fedoraHome, ".local", "state", "claude-account");
    const fedoraClaudeCfg = path.join(fedoraHome, ".config", "Claude");
    fs.mkdirSync(fedoraClaudeCfg, { recursive: true });
    fs.mkdirSync(fedoraAgyState, { recursive: true });
    fs.mkdirSync(path.join(fedoraHome, ".claude"), { recursive: true });

    // Encrypt sessionKey with Chromium 130+ 32-byte host_key hash prefix, and lastActiveOrg/routingHint normally
    const domainPrefix = crypto.createHash("sha256").update(".claude.ai").digest();
    const encSessionKey = encryptPeanuts(
      Buffer.concat([domainPrefix, Buffer.from("sk-ant-sid01-fedora-live-desktop-cookie", "utf8")])
    );
    const encLastActiveOrg = encryptPeanuts(Buffer.from("org-uuid-fedora-1234", "utf8"));
    const encRoutingHint = encryptPeanuts(Buffer.from("us-east-1-hint", "utf8"));

    const cookiesDbPath = path.join(fedoraClaudeCfg, "Cookies");
    const initPy = [
      "import sqlite3, sys",
      "con = sqlite3.connect(sys.argv[1])",
      "con.execute('CREATE TABLE cookies (host_key TEXT, name TEXT, path TEXT, is_secure INTEGER, is_httponly INTEGER, value TEXT, encrypted_value BLOB)')",
      "con.execute('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?)', ('.claude.ai', 'sessionKey', '/', 1, 1, '', bytes.fromhex(sys.argv[2])))",
      "con.execute('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?)', ('.claude.ai', 'lastActiveOrg', '/', 1, 0, '', bytes.fromhex(sys.argv[3])))",
      "con.execute('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?)', ('.claude.ai', 'routingHint', '/', 1, 0, '', bytes.fromhex(sys.argv[4])))",
      "con.execute('INSERT INTO cookies VALUES (?, ?, ?, ?, ?, ?, ?)', ('.claude.ai', 'cf_clearance', '/', 1, 1, 'ignore-cf', b''))",
      "con.commit()",
      "con.close()",
    ].join("\n");
    const pyRes = spawnSync(
      "python3",
      [
        "-c",
        initPy,
        cookiesDbPath,
        encSessionKey.toString("hex"),
        encLastActiveOrg.toString("hex"),
        encRoutingHint.toString("hex"),
      ],
      { encoding: "utf8" }
    );
    assert.equal(pyRes.status, 0, pyRes.stderr);

    fs.writeFileSync(
      path.join(fedoraHome, ".claude", ".credentials.json"),
      JSON.stringify({
        email: "fedora-cli@example.com",
        claudeAiOauth: { accessToken: "sk-ant-oat01-fedora-cli-token" },
      })
    );

    process.env.HOME = fedoraHome;
    process.env.AGY_STATE_DIR = fedoraAgyState;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = fedoraClaudeState;
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = fedoraClaudeCfg;

    // Auto-discover on boot with zero manual "Add Claude" clicks
    const autoSess = discoverClaudeDesktopCookiesSession({ force: true });
    assert.ok(autoSess, "Claude Desktop Cookies session must auto-discover");
    assert.equal(autoSess.sessionKey, "sk-ant-sid01-fedora-live-desktop-cookie");
    assert.equal(autoSess.lastActiveOrg, "org-uuid-fedora-1234");
    assert.equal(autoSess.routingHint, "us-east-1-hint");
    assert.equal(autoSess.cookies.some((c) => c.name === "cf_clearance"), false);

    const autoSessPath = path.join(fedoraClaudeState, "profiles", "desktop-auto", "session.json");
    assert.equal(fs.existsSync(autoSessPath), true);
    if (process.platform !== "win32") assert.equal(fs.statSync(autoSessPath).mode & 0o777, 0o600);

    const fedoraMgr = new AccountProxyManager();
    const fedoraPreStatus = fedoraMgr.getStatus();
    const autoProfile = fedoraPreStatus.profiles.find((p) => p.name === "claude-desktop-auto");
    assert.ok(autoProfile, "claude-desktop-auto must appear in unified pool automatically");
    assert.equal(autoProfile.hasToken, true);

    const backendCfg = getClaudeDesktopBackendConfig();
    assert.equal(backendCfg.hasToken, true);
    assert.equal(backendCfg.oauthToken, "sk-ant-sid01-fedora-live-desktop-cookie");

    // 3. Bidirectional sync via syncRemoteAccountBundleFromClient: pull devbox -> local, merge & push local -> devbox
    let pushedToDevbox = null;
    const mockClient = {
      async getAccountBundle() {
        return devboxInitialBundle;
      },
      async pushAccountBundle(bundle) {
        pushedToDevbox = bundle;
        return extractRemoteCredentialBundle(bundle, path.join(devboxAgyState, "profiles"), {
          syncClaude: true,
          homeDir: devboxHome,
          claudeStateDir: devboxClaudeState,
          claudeConfigDir: devboxClaudeCfg,
        });
      },
    };

    await syncRemoteAccountBundleFromClient("devbox-host", mockClient, {
      localManager: fedoraMgr,
    });

    // Fedora now has BOTH devbox's "default" and its own "desktop-auto"
    assert.equal(fs.existsSync(path.join(fedoraClaudeState, "profiles", "default", "session.json")), true);
    assert.equal(fs.existsSync(path.join(fedoraClaudeState, "profiles", "desktop-auto", "session.json")), true);
    const fedoraPostStatus = fedoraMgr.getStatus();
    assert.ok(fedoraPostStatus.profiles.some((p) => p.name === "claude-default"));
    assert.ok(fedoraPostStatus.profiles.some((p) => p.name === "claude-desktop-auto"));

    // devbox received the merged push and now ALSO has BOTH "default" AND Fedora's "desktop-auto" + .credentials.json
    assert.ok(pushedToDevbox, "syncRemoteAccountBundleFromClient must push merged local bundle to devbox");
    const devboxDefault = JSON.parse(
      fs.readFileSync(path.join(devboxClaudeState, "profiles", "default", "session.json"), "utf8")
    );
    const devboxDesktopAuto = JSON.parse(
      fs.readFileSync(path.join(devboxClaudeState, "profiles", "desktop-auto", "session.json"), "utf8")
    );
    assert.equal(devboxDefault.oauth.accessToken, "sk-ant-oat01-devbox-existing-token");
    assert.equal(devboxDesktopAuto.sessionKey, "sk-ant-sid01-fedora-live-desktop-cookie");
    assert.equal(devboxDesktopAuto.lastActiveOrg, "org-uuid-fedora-1234");
    assert.equal(
      fs.statSync(path.join(devboxClaudeState, "profiles", "desktop-auto", "session.json")).mode & 0o777,
      0o600
    );
    const devboxCliCreds = JSON.parse(
      fs.readFileSync(path.join(devboxHome, ".claude", ".credentials.json"), "utf8")
    );
    assert.equal(devboxCliCreds.claudeAiOauth.accessToken, "sk-ant-oat01-fedora-cli-token");

    // 4. Verify extractRemoteCredentialBundle NEVER overwrites valid profiles with empty/missing ones
    extractRemoteCredentialBundle(
      {
        profiles: { "claude-desktop": { "claude_credentials.json": "" } },
        claudePool: {
          stateJson: { active: null, order: [] },
          profiles: {
            default: { name: "default", email: "" },
            "desktop-auto": {},
          },
          claudeCredentialsJson: {},
        },
      },
      path.join(devboxAgyState, "profiles"),
      {
        syncClaude: true,
        homeDir: devboxHome,
        claudeStateDir: devboxClaudeState,
        claudeConfigDir: devboxClaudeCfg,
      }
    );

    const devboxDefaultAfter = JSON.parse(
      fs.readFileSync(path.join(devboxClaudeState, "profiles", "default", "session.json"), "utf8")
    );
    const devboxAutoAfter = JSON.parse(
      fs.readFileSync(path.join(devboxClaudeState, "profiles", "desktop-auto", "session.json"), "utf8")
    );
    const devboxCredsAfter = JSON.parse(
      fs.readFileSync(path.join(devboxHome, ".claude", ".credentials.json"), "utf8")
    );
    assert.equal(devboxDefaultAfter.oauth.accessToken, "sk-ant-oat01-devbox-existing-token");
    assert.equal(devboxAutoAfter.sessionKey, "sk-ant-sid01-fedora-live-desktop-cookie");
    assert.equal(devboxCredsAfter.claudeAiOauth.accessToken, "sk-ant-oat01-fedora-cli-token");
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevClaudeState !== undefined) process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    else delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    if (prevClaudeCfg !== undefined) process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevClaudeCfg;
    else delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    if (prevCosCfg !== undefined) process.env.CHAT_ON_STEROIDS_CONFIG_DIR = prevCosCfg;
    else delete process.env.CHAT_ON_STEROIDS_CONFIG_DIR;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("agy-account CLI runs when invoked through a symlink and daemon proxy preserves discovery against desktop clobber", async () => {
  const { execFileSync } = await import("node:child_process");
  const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
  const { RemoteSyncHubServer } = require("../patches/antigravity/remoteSyncHub.js");

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-daemon-fix-"));
  const stateDir = path.join(tmpRoot, "state");
  const storagePath = path.join(tmpRoot, "app_storage.json");
  const linkPath = path.join(tmpRoot, "agy-account-link");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(storagePath, "{}\n");
  fs.symlinkSync(path.resolve("patches/antigravity/agy-account.mjs"), linkPath);

  const prevState = process.env.AGY_STATE_DIR;
  const prevPort = process.env.AGY_PROXY_PORT;
  try {
    process.env.AGY_STATE_DIR = stateDir;
    const out = execFileSync(process.execPath, [linkPath, "status"], {
      env: { ...process.env, AGY_STATE_DIR: stateDir },
      encoding: "utf8",
    });
    assert.match(out, /Active profile:/);

    const daemonPid = process.ppid > 1 ? process.ppid : process.pid + 999999;
    const proxyFile = path.join(stateDir, "proxy.json");
    const hubFile = path.join(stateDir, "sync-hub.json");
    fs.writeFileSync(
      proxyFile,
      JSON.stringify({ pid: daemonPid, port: 29413, daemon: true, updatedAt: Date.now() })
    );
    fs.writeFileSync(
      hubFile,
      JSON.stringify({ pid: daemonPid, port: 29414, token: "abc", proxyPort: 29413, daemon: true, updatedAt: Date.now() })
    );

    const desktopMgr = new AccountProxyManager();
    const desktopHub = new RemoteSyncHubServer({
      accountManager: desktopMgr,
      storagePath,
      stateDir,
      daemon: false,
    });
    try {
      await desktopMgr.ensureStarted({ daemon: false });
      await desktopHub.start();
      desktopHub.updateProxyPort(desktopMgr.port);

      if (daemonPid === process.ppid) {
        const proxyAfter = JSON.parse(fs.readFileSync(proxyFile, "utf8"));
        const hubAfter = JSON.parse(fs.readFileSync(hubFile, "utf8"));
        assert.equal(proxyAfter.pid, daemonPid);
        assert.equal(proxyAfter.port, 29413);
        assert.equal(proxyAfter.daemon, true);
        assert.equal(hubAfter.pid, daemonPid);
        assert.equal(hubAfter.port, 29414);
        assert.equal(hubAfter.daemon, true);
      }
    } finally {
      await desktopHub.stop();
      await desktopMgr.stop();
    }

    const probeSrv = (await import("node:net")).createServer();
    const freePort = await new Promise((resolve, reject) => {
      probeSrv.once("error", reject);
      probeSrv.listen(0, "127.0.0.1", () => {
        const p = probeSrv.address().port;
        probeSrv.close(() => resolve(p));
      });
    });
    const daemonMgr = new AccountProxyManager();
    try {
      const info = await daemonMgr.ensureStarted({ daemon: true, preferredPort: freePort });
      assert.equal(info.cloudCodePort, freePort);
      const written = JSON.parse(fs.readFileSync(proxyFile, "utf8"));
      assert.equal(written.pid, process.pid);
      assert.equal(written.port, freePort);
      assert.equal(written.daemon, true);
    } finally {
      await daemonMgr.stop();
    }
  } finally {
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevPort !== undefined) process.env.AGY_PROXY_PORT = prevPort;
    else delete process.env.AGY_PROXY_PORT;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("patchRemoteBootstrapJs checks live /proc/net/tcp proxy port before attaching to persistent LS", () => {
  const sampleBootstrap = [
    "function buildBootstrapScript() { return `",
    "agy_exec_ls() {",
    '  exec \\${agy_ss:+"$agy_ss"} \\${agy_nh:+"$agy_nh"} "$agy_bin" "$@"',
    "}",
    'if [ -z "$agy_rep_pid" ] && agy_read_disc && agy_is_ls_pid "$agy_dpid"; then',
    "  echo existing",
    "fi",
    "`; }",
  ].join("\n");
  const patchedBoot = patchRemoteBootstrapJs(sampleBootstrap);
  assert.match(patchedBoot, /\/proc\/net\/tcp/);
  assert.match(patchedBoot, /agy_rep_pid=\$agy_dpid/);
  assert.match(patchedBoot, /agy_rep_ver=\$agy_dver/);
  assert.equal(patchRemoteBootstrapJs(patchedBoot), patchedBoot);
});

test("accountProxy gates synthetic ChatGPT/Claude/AI Studio models behind modelHijack/modelPicker mods and sends Antigravity consumer headers", async () => {
  const {
    AccountProxyManager,
    mergeAvailableModelsQuota,
    buildCombinedQuotaResponse,
  } = require("../patches/antigravity/accountProxy.js");

  const tmpRoot = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE;
  const prevClaudeState = process.env.CLAUDE_ACCOUNT_STATE_DIR;
  const prevClaudeCfg = process.env.CLAUDE_DESKTOP_CONFIG_DIR;
  const prevCosCfg = process.env.CHAT_ON_STEROIDS_CONFIG_DIR;

  let fakeUpstream = null;
  let mgr = null;
  try {
    const fakeHome = path.join(tmpRoot, "home");
    const stateDir = path.join(tmpRoot, "agy-state");
    const cfgDir = path.join(tmpRoot, "cfg");
    fs.mkdirSync(path.join(fakeHome, ".gemini"), { recursive: true });
    fs.mkdirSync(path.join(stateDir, "profiles", "acct-a"), { recursive: true });
    fs.mkdirSync(path.join(stateDir, "profiles", "chatgpt-cos"), { recursive: true });
    fs.mkdirSync(path.join(stateDir, "profiles", "aistudio-1"), { recursive: true });
    fs.mkdirSync(cfgDir, { recursive: true });

    fs.writeFileSync(
      path.join(cfgDir, "config.json"),
      JSON.stringify({ mods: { accountSwitcher: true, modelHijack: false, modelPicker: false } })
    );
    fs.writeFileSync(
      path.join(stateDir, "profiles", "acct-a", "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: "acct-a@example.com",
        auth_method: "consumer",
        unified: true,
        token: {
          access_token: "ya29.real-ding-token",
          refresh_token: "1//rt-ding",
          expiry: new Date(Date.now() + 3600_000).toISOString(),
        },
      })
    );
    fs.writeFileSync(
      path.join(stateDir, "profiles", "chatgpt-cos", "chatgpt_session.json"),
      JSON.stringify({
        cookieHeader: "__Secure-next-auth.session-token=fake",
        accessToken: "cg-fake-tok",
        availableModels: [{ id: "gpt-6", label: "GPT-6" }],
      })
    );
    fs.writeFileSync(
      path.join(stateDir, "profiles", "aistudio-1", "aistudio_session.json"),
      JSON.stringify({ cookieHeader: "SAPISID=fake" })
    );

    process.env.HOME = fakeHome;
    process.env.AGY_STATE_DIR = stateDir;
    process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
    process.env.CLAUDE_ACCOUNT_STATE_DIR = path.join(tmpRoot, "claude-state");
    process.env.CLAUDE_DESKTOP_CONFIG_DIR = path.join(tmpRoot, "claude-cfg");
    process.env.CHAT_ON_STEROIDS_CONFIG_DIR = path.join(tmpRoot, "cos-cfg");

    const seenHeaders = [];
    let failModels = false;
    fakeUpstream = http.createServer((req, res) => {
      seenHeaders.push({
        url: req.url,
        ua: req.headers["user-agent"],
        track: req.headers["x-aicode-account-track"],
        auth: req.headers["authorization"],
      });
      if (req.url === "/v1internal:fetchAvailableModels") {
        if (failModels) {
          res.writeHead(403, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: { code: 403, status: "PERMISSION_DENIED" } }));
          return;
        }
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            models: {
              "gemini-4-carbon-high": { displayName: "Gemini 4 Carbon (High)", quotaInfo: { remainingFraction: 1 } },
              "claude-opus-5-5-high": { displayName: "Claude Opus 5.5 (High)", quotaInfo: { remainingFraction: 0.9 } },
            },
          })
        );
        return;
      }
      if (req.url === "/v1internal:retrieveUserQuotaSummary") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            groups: [
              {
                displayName: "Gemini",
                buckets: [{ bucketId: "gemini-weekly", displayName: "Weekly", window: "weekly", remainingFraction: 1 }],
              },
            ],
          })
        );
        return;
      }
      if (req.url === "/v1internal:retrieveUserQuota") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ buckets: [{ modelId: "gemini-4-carbon-high", remainingFraction: 1 }] }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ cloudaicompanionProject: "aicode-consumers" }));
    });
    await new Promise((resolve) => fakeUpstream.listen(0, "127.0.0.1", resolve));
    const upPort = fakeUpstream.address().port;
    process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${upPort}`;

    mgr = new AccountProxyManager();
    // With modelHijack OFF, chooseCandidateOrder must ONLY include Antigravity profiles
    assert.deepEqual(mgr.chooseCandidateOrder(), ["acct-a"]);

    // Direct helper calls with mods OFF must NOT inject fake gpt-* models or ChatGPT/Claude Desktop groups
    const mergedOff = mergeAvailableModelsQuota(
      {
        models: {
          "gemini-4-carbon-high": { quotaInfo: { remainingFraction: 1 } },
          "claude-opus-5-5-high": { quotaInfo: { remainingFraction: 0.9 } },
        },
      },
      {
        accounts: [{ name: "acct-a" }, { name: "chatgpt-cos", authMethod: "chatgpt" }],
        mergedGroups: [
          { displayName: "Gemini", buckets: [{ bucketId: "g", combinedRemainingFraction: 1 }] },
          { displayName: "ChatGPT (Web)", buckets: [{ bucketId: "cg", combinedRemainingFraction: 1 }] },
          { displayName: "Claude Desktop", buckets: [{ bucketId: "cd", combinedRemainingFraction: 0 }] },
        ],
        mergedModels: [],
      }
    );
    assert.equal(Object.keys(mergedOff.models).some((k) => /^gpt-/i.test(k)), false);
    assert.equal(mergedOff.models["claude-opus-5-5-high"].quotaInfo.remainingFraction, 0.9);

    const quotaOff = buildCombinedQuotaResponse("summary", {
      accounts: [{ name: "acct-a" }, { name: "chatgpt-cos", authMethod: "chatgpt" }],
      mergedGroups: [
        { displayName: "Gemini", buckets: [{ bucketId: "g", combinedRemainingFraction: 1 }] },
        { displayName: "ChatGPT (Web)", buckets: [{ bucketId: "cg", combinedRemainingFraction: 1 }] },
        { displayName: "Claude Desktop", buckets: [{ bucketId: "cd", combinedRemainingFraction: 0 }] },
      ],
    });
    assert.deepEqual(quotaOff.groups.map((g) => g.displayName), ["Gemini"]);

    // Proxy request from curl UA must normalize UA, send X-Aicode-Account-Track: consumer, and return real Gemini models only
    const info = await mgr.ensureStarted();
    const res = await fetch(`http://127.0.0.1:${info.cloudCodePort}/v1internal:fetchAvailableModels`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "curl/8.14.1" },
      body: "{}",
    });
    assert.equal(res.status, 200);
    const body = await res.json();
    assert.ok(body.models["gemini-4-carbon-high"], "real Gemini model must be returned");
    assert.equal(Object.keys(body.models).some((k) => /^gpt-/i.test(k)), false, "no fake gpt-* models when mods are off");
    const fetchHit = seenHeaders.find((h) => h.url === "/v1internal:fetchAvailableModels");
    assert.match(fetchHit.ua, /^antigravity\//i);
    assert.equal(fetchHit.track, "consumer");
    assert.equal(fetchHit.auth, "Bearer ya29.real-ding-token");

    // When Google fetchAvailableModels returns 403 and mods are OFF, proxy masks 403 (serves last-good
    // fallback or empty catalog so the app never signs out) and must NOT synthesize fake ChatGPT models.
    failModels = true;
    mgr.availableModelsCache = null;
    const resFallback = await fetch(`http://127.0.0.1:${info.cloudCodePort}/v1internal:fetchAvailableModels`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "curl/8.14.1" },
      body: "{}",
    });
    assert.equal(resFallback.status, 200, "per-account 403 must be masked via last-good fallback so the app never signs out");
    assert.equal(resFallback.headers.get("x-agy-models-cache"), "fallback");
    const fallbackBody = await resFallback.json();
    assert.equal(Object.keys(fallbackBody.models || {}).some((k) => /^gpt-/i.test(k)), false);

    mgr.lastGoodAvailableModels = null;
    const resFail = await fetch(`http://127.0.0.1:${info.cloudCodePort}/v1internal:fetchAvailableModels`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "User-Agent": "curl/8.14.1" },
      body: "{}",
    });
    assert.equal(resFail.status, 200, "per-account 403 must still be masked with empty models when no fallback exists");
    const failBody = await resFail.json();
    assert.deepEqual(failBody.models, {});
  } finally {
    if (mgr) await mgr.stop().catch(() => {});
    if (fakeUpstream) await new Promise((resolve) => fakeUpstream.close(resolve));
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevCfg !== undefined) process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    else delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    if (prevUpstream !== undefined) process.env.AGY_UPSTREAM_CLOUD_CODE = prevUpstream;
    else delete process.env.AGY_UPSTREAM_CLOUD_CODE;
    if (prevClaudeState !== undefined) process.env.CLAUDE_ACCOUNT_STATE_DIR = prevClaudeState;
    else delete process.env.CLAUDE_ACCOUNT_STATE_DIR;
    if (prevClaudeCfg !== undefined) process.env.CLAUDE_DESKTOP_CONFIG_DIR = prevClaudeCfg;
    else delete process.env.CLAUDE_DESKTOP_CONFIG_DIR;
    if (prevCosCfg !== undefined) process.env.CHAT_ON_STEROIDS_CONFIG_DIR = prevCosCfg;
    else delete process.env.CHAT_ON_STEROIDS_CONFIG_DIR;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("syncActiveProfileToDisk never calls legacy CLI or clobbers other profiles, and persistRefreshedToken blocks email mismatch", async () => {
  const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

  const tmpRoot = makeTempDir();
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_STATE_DIR;
  const prevCli = process.env.AGY_ACCOUNT_CLI;
  try {
    const fakeHome = path.join(tmpRoot, "home");
    const stateDir = path.join(tmpRoot, "agy-state");
    const geminiDir = path.join(fakeHome, ".gemini");
    const jeepDir = path.join(stateDir, "profiles", "acct-b");
    const dingDir = path.join(stateDir, "profiles", "acct-a");
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.mkdirSync(jeepDir, { recursive: true });
    fs.mkdirSync(dingDir, { recursive: true });

    // Create a poison legacy CLI script that would overwrite acct-b if called
    const poisonCli = path.join(tmpRoot, "fake-agy-account");
    const poisonMarker = path.join(tmpRoot, "cli-was-called");
    fs.writeFileSync(poisonCli, `#!/bin/sh\ntouch "${poisonMarker}"\nexit 1\n`, { mode: 0o755 });

    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: "acct-c@example.com",
        auth_method: "consumer",
        token: { access_token: "tok-ghost", refresh_token: "rt-ghost" },
      })
    );
    fs.writeFileSync(
      path.join(jeepDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: "acct-b@example.com",
        auth_method: "consumer",
        token: { access_token: "tok-jeep", refresh_token: "rt-jeep" },
      })
    );
    fs.writeFileSync(
      path.join(dingDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: "acct-a@example.com",
        auth_method: "consumer",
        token: { access_token: "tok-ding", refresh_token: "rt-ding" },
      })
    );
    fs.writeFileSync(
      path.join(stateDir, "state.json"),
      JSON.stringify({ mode: "auth-only", active_profile: "acct-b" })
    );

    process.env.HOME = fakeHome;
    process.env.AGY_STATE_DIR = stateDir;
    process.env.AGY_ACCOUNT_CLI = poisonCli;

    const mgr = new AccountProxyManager();
    const res = await mgr.syncActiveProfileToDisk("acct-a");
    assert.equal(res.syncedDisk, true);
    assert.equal(res.via, "native-fs");
    assert.equal(fs.existsSync(poisonMarker), false, "legacy CLI must never be executed");

    // ~/.gemini now has acct-a, and acct-b snapshot was NOT overwritten with acct-c
    const liveDisk = JSON.parse(fs.readFileSync(path.join(geminiDir, "jetski-standalone-oauth-token"), "utf8"));
    const jeepDisk = JSON.parse(fs.readFileSync(path.join(jeepDir, "jetski-standalone-oauth-token"), "utf8"));
    assert.equal(liveDisk.id_token_email, "acct-a@example.com");
    assert.equal(jeepDisk.id_token_email, "acct-b@example.com");

    // persistRefreshedToken must refuse to overwrite acct-b with a token belonging to acct-c@example.com
    const ghostJwtPayload = Buffer.from(JSON.stringify({ email: "acct-c@example.com" })).toString("base64url");
    mgr.persistRefreshedToken(
      {
        name: "acct-b",
        email: "acct-b@example.com",
        snapshotDir: jeepDir,
        profileDir: null,
      },
      {
        format: "jetski",
        filePath: path.join(jeepDir, "jetski-standalone-oauth-token"),
        obj: jeepDisk,
      },
      {
        access_token: "tok-corrupt",
        expires_in: 3600,
        id_token: `hdr.${ghostJwtPayload}.sig`,
      }
    );
    const jeepAfter = JSON.parse(fs.readFileSync(path.join(jeepDir, "jetski-standalone-oauth-token"), "utf8"));
    assert.equal(jeepAfter.token.access_token, "tok-jeep", "mismatched email refresh must not clobber profile");
    assert.equal(jeepAfter.id_token_email, "acct-b@example.com");
  } finally {
    if (prevHome !== undefined) process.env.HOME = prevHome;
    if (prevState !== undefined) process.env.AGY_STATE_DIR = prevState;
    else delete process.env.AGY_STATE_DIR;
    if (prevCli !== undefined) process.env.AGY_ACCOUNT_CLI = prevCli;
    else delete process.env.AGY_ACCOUNT_CLI;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("removeProfile disables all same-email siblings and logged-in dirs and resists remote sync resurrection", () => {
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-rm-siblings-"));
  const stateDir = path.join(tmpRoot, ".local", "state", "agy-account");
  const tok = (email) =>
    JSON.stringify({
      token: { access_token: "ya29.mock", refresh_token: "1//mock", expiry: "2030-01-01T00:00:00Z" },
      auth_method: "consumer",
      id_token_email: email,
    });
  try {
    process.env.HOME = tmpRoot;
    process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
    fs.mkdirSync(path.join(tmpRoot, ".gemini-dup"), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, ".gemini-dup", "jetski-standalone-oauth-token"), tok("dup@example.com"));
    for (const name of ["acct-1", "acct-2", "dup"]) {
      const d = path.join(stateDir, "profiles", name);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "jetski-standalone-oauth-token"), tok("dup@example.com"));
    }
    const keepDir = path.join(stateDir, "profiles", "keep");
    fs.mkdirSync(keepDir, { recursive: true });
    fs.writeFileSync(path.join(keepDir, "jetski-standalone-oauth-token"), tok("keep@example.com"));

    const mgr = new AccountProxyManager();
    const removedSt = mgr.removeProfile("dup");
    assert.equal(removedSt.profiles.filter((p) => p.inPool && p.email === "dup@example.com").length, 0);
    assert.ok(removedSt.disabledEmails.includes("antigravity:dup@example.com"));
    assert.equal(removedSt.profiles.filter((p) => p.inPool && p.email === "keep@example.com").length, 1);

    mgr.applyRemoteCredentialBundle({
      profiles: {
        dup: { "jetski-standalone-oauth-token": Buffer.from(tok("dup@example.com")).toString("base64") },
      },
    });
    const afterSync = mgr.getStatus();
    assert.equal(afterSync.profiles.filter((p) => p.inPool && p.email === "dup@example.com").length, 0);

    const restored = mgr.enableProfile("dup");
    assert.equal(restored.profiles.filter((p) => p.inPool && p.email === "dup@example.com").length, 1);
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("neonModelLock locks picker to Orchestrator, Gemini Neon Medium/Low, and Claude Sonnet Medium/Low while preserving tiered execution", () => {
  const {
    applyNeonModelLockToAvailableModels,
    rewriteLockedGenerateBody,
  } = require("../patches/antigravity/accountProxy.js");

  const sample = {
    defaultAgentModelId: "gemini-4-carbon-medium",
    commandModelIds: ["gemini-3-flash"],
    imageGenerationModelIds: ["gemini-nano-banana-3"],
    tieredModelIds: {
      flash: ["gemini-4-hydrogen-tiered-high", "gemini-3.8-flash-tiered"],
    },
    models: {
      "gemini-4-neon-medium": { displayName: "Gemini 4 Neon (Medium)", recommended: true },
      "gemini-4-neon-low": { displayName: "Gemini 4 Neon (Low)", recommended: true },
      "gemini-4-neon-high": { displayName: "Gemini 4 Neon (High)", recommended: true },
      "gemini-4-neon-xhigh": { displayName: "Gemini 4 Neon (XHigh)", recommended: true },
      "gemini-4-hydrogen-medium": { displayName: "Gemini 4 Hydrogen (Medium)", recommended: true },
      "gemini-4-hydrogen-tiered-high": { displayName: "Gemini 4 Hydrogen (High)" },
      "gemini-4-orchestrator-medium": { displayName: "Gemini 4 Orchestrator (Medium)", recommended: true },
      "gemini-4-orchestrator-high": { displayName: "Gemini 4 Orchestrator (High)", recommended: true },
      "gemini-4-carbon-medium": { displayName: "Gemini 4 Carbon (Medium)", recommended: true },
      "claude-sonnet-5-5-medium": { displayName: "Claude Sonnet 5.5 (Medium)", recommended: true },
      "claude-sonnet-5-5-low": { displayName: "Claude Sonnet 5.5 (Low)", recommended: true },
      "claude-sonnet-5-5-high": { displayName: "Claude Sonnet 5.5 (High)", recommended: true },
      "claude-opus-5-5-high": { displayName: "Claude Opus 5.5 (High)", recommended: true },
      "gemini-3-flash": { displayName: "Gemini 3 Flash", recommended: true },
      "gemini-nano-banana-3": { displayName: "Nano Banana 3" },
    },
    agentModelSorts: [
      {
        displayName: "Recommended",
        groups: [
          {
            modelIds: [
              "gemini-4-carbon-medium",
              "claude-opus-5-5-high",
              "claude-sonnet-5-5-high",
              "claude-sonnet-5-5-low",
              "claude-sonnet-5-5-medium",
              "gemini-4-hydrogen-medium",
              "gemini-4-neon-high",
              "gemini-4-neon-xhigh",
              "gemini-4-neon-low",
              "gemini-4-neon-medium",
              "gemini-4-orchestrator-medium",
              "gemini-4-orchestrator-high",
            ],
          },
        ],
      },
    ],
    groupedModels: {
      "gemini-4-carbon": { displayName: "Gemini 4 Carbon" },
      "gemini-4-neon": {
        displayName: "Gemini 4 Neon",
        supportedThinkingLevels: [
          { thinkingSuffix: "low", thinkingDisplayName: "Low" },
          { thinkingSuffix: "medium", thinkingDisplayName: "Medium" },
          { thinkingSuffix: "high", thinkingDisplayName: "High" },
          { thinkingSuffix: "xhigh", thinkingDisplayName: "Extra High" },
        ],
      },
      "claude-sonnet-5-5": {
        displayName: "Claude Sonnet 5.5",
        supportedThinkingLevels: [
          { thinkingSuffix: "low", thinkingDisplayName: "Low" },
          { thinkingSuffix: "medium", thinkingDisplayName: "Medium" },
          { thinkingSuffix: "high", thinkingDisplayName: "High" },
        ],
      },
      "gemini-4-hydrogen": { displayName: "Gemini 4 Hydrogen" },
      "claude-opus-5-5": { displayName: "Claude Opus 5.5" },
    },
  };

  const locked = applyNeonModelLockToAvailableModels(sample);
  assert.equal(locked.defaultAgentModelId, "gemini-4-neon-medium");
  assert.ok(locked.models["gemini-4-neon-medium"]);
  assert.ok(locked.models["gemini-4-neon-low"]);
  assert.ok(locked.models["claude-sonnet-5-5-medium"]);
  assert.ok(locked.models["claude-sonnet-5-5-low"]);
  assert.ok(locked.models["gemini-4-orchestrator-medium"]);
  assert.ok(locked.models["gemini-4-orchestrator-high"]);
  assert.notEqual(locked.models["gemini-4-orchestrator-high"].isInternal, true, "non-Helium orchestrators stay visible under neonModelLock");
  assert.equal(locked.models["gemini-4-orchestrator-high"].isRecommended, false);
  assert.ok(locked.models["gemini-4-hydrogen-tiered-high"], "tiered orchestrator helper model must be preserved");
  assert.ok(locked.models["gemini-3-flash"], "utility models must be preserved");
  assert.ok(locked.models["gemini-nano-banana-3"], "image generation models must be preserved");
  for (const blockedId of [
    "gemini-4-neon-high",
    "gemini-4-neon-xhigh",
    "gemini-4-carbon-medium",
    "claude-sonnet-5-5-high",
    "claude-opus-5-5-high",
  ]) {
    assert.ok(locked.models[blockedId], `${blockedId} must stay in models catalog for key resolution`);
    assert.equal(locked.models[blockedId].isInternal, true, `${blockedId} must be marked isInternal`);
    assert.equal(locked.models[blockedId].isRecommended, false, `${blockedId} must not be recommended`);
  }
  assert.ok(locked.models["gemini-4-hydrogen-medium"]);

  assert.deepEqual(locked.agentModelSorts[0].groups[0].modelIds, [
    "gemini-4-neon-medium",
    "gemini-4-orchestrator-medium",
    "gemini-4-orchestrator-high",
    "gemini-4-neon-low",
    "claude-sonnet-5-5-medium",
    "claude-sonnet-5-5-low",
    "gemini-4-hydrogen-medium",
  ]);
  assert.deepEqual(Object.keys(locked.groupedModels).sort(), ["claude-sonnet-5-5", "gemini-4-hydrogen", "gemini-4-neon"]);
  assert.deepEqual(
    locked.groupedModels["gemini-4-neon"].supportedThinkingLevels.map((l) => l.thinkingSuffix),
    ["low", "medium"]
  );
  assert.deepEqual(
    locked.groupedModels["claude-sonnet-5-5"].supportedThinkingLevels.map((l) => l.thinkingSuffix),
    ["low", "medium"]
  );

  const blockedBody = Buffer.from(
    JSON.stringify({ model: "gemini-4-carbon-high", request: { model: "gemini-4-neon-high" } })
  );
  const rewritten = JSON.parse(rewriteLockedGenerateBody("/v1internal:streamGenerateContent?alt=sse", blockedBody).toString("utf8"));
  assert.equal(rewritten.model, "gemini-4-neon-medium");
  assert.equal(rewritten.request.model, "gemini-4-neon-medium");

  const sonnetHighBody = Buffer.from(JSON.stringify({ model: "models/claude-sonnet-5-5-high" }));
  const loweredSonnet = JSON.parse(
    rewriteLockedGenerateBody("/v1internal:streamGenerateContent?alt=sse", sonnetHighBody).toString("utf8")
  );
  assert.equal(loweredSonnet.model, "models/claude-sonnet-5-5-medium");

  const sonnetMedBody = Buffer.from(JSON.stringify({ model: "claude-sonnet-5-5-medium" }));
  const keptSonnet = JSON.parse(
    rewriteLockedGenerateBody("/v1internal:streamGenerateContent?alt=sse", sonnetMedBody).toString("utf8")
  );
  assert.equal(keptSonnet.model, "claude-sonnet-5-5-medium");

  const tieredBody = Buffer.from(JSON.stringify({ model: "gemini-4-hydrogen-tiered-high" }));
  const keptTiered = JSON.parse(
    rewriteLockedGenerateBody("/v1internal:streamGenerateContent?alt=sse", tieredBody).toString("utf8")
  );
  assert.equal(keptTiered.model, "gemini-4-hydrogen-tiered-high");

  const utilBody = Buffer.from(JSON.stringify({ model: "gemini-3.5-flash-lite" }));
  const keptUtil = JSON.parse(rewriteLockedGenerateBody("/v1internal:generateContent", utilBody).toString("utf8"));
  assert.equal(keptUtil.model, "gemini-3.5-flash-lite");
});

test("chooseCandidateOrder prioritizes positive-quota accounts ahead of exhausted, errored, or stale-cooldown accounts", () => {
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-quota-order-"));
  const stateDir = path.join(tmpRoot, ".local", "state", "agy-account");
  const tok = (email) =>
    JSON.stringify({
      token: { access_token: "ya29.mock", refresh_token: "1//mock", expiry: "2030-01-01T00:00:00Z" },
      auth_method: "consumer",
      id_token_email: email,
    });
  try {
    process.env.HOME = tmpRoot;
    process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
    for (const [name, email] of [
      ["acct-zero-week", "zero-week@example.com"],
      ["acct-zero-5h", "zero-5h@example.com"],
      ["acct-403", "no-license@example.com"],
      ["acct-good", "good@example.com"],
    ]) {
      const d = path.join(stateDir, "profiles", name);
      fs.mkdirSync(d, { recursive: true });
      fs.writeFileSync(path.join(d, "jetski-standalone-oauth-token"), tok(email));
    }
    const mgr = new AccountProxyManager();
    mgr.activeProfileOverride = "acct-zero-week";
    mgr.cooldowns.set("acct-good", Date.now() + 1800_000);
    mgr.quotaCache = {
      fetchedAt: Date.now(),
      data: {
        accounts: [
          {
            name: "acct-zero-week",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ remainingFraction: 0 }, { remainingFraction: 1 }] }],
          },
          {
            name: "acct-zero-5h",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ remainingFraction: 0.74 }, { remainingFraction: 0 }] }],
          },
          {
            name: "acct-403",
            error: "Quota request failed (HTTP 403)",
            groups: [],
          },
          {
            name: "acct-good",
            error: null,
            groups: [{ displayName: "Gemini Models", buckets: [{ remainingFraction: 0.73 }, { remainingFraction: 0.05 }] }],
          },
        ],
      },
    };
    const order = mgr.chooseCandidateOrder();
    assert.equal(order[0], "acct-good", "positive-quota account must rank first even with stale cooldown");
    assert.equal(order[order.length - 1], "acct-403", "errored account must rank last");
  } finally {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("respondAccountUnavailable never relays 401/403 and fakes a healthy loadCodeAssist so the app never signs the user out", () => {
  const mgr = new AccountProxyManager();
  const run = (url) => {
    const out = { code: 0, body: "" };
    const res = {
      writeHead: (c) => { out.code = c; },
      end: (b) => { out.body = b.toString("utf8"); },
    };
    mgr.respondAccountUnavailable({ url }, res);
    return { code: out.code, json: JSON.parse(out.body) };
  };
  const la = run("/v1internal:loadCodeAssist");
  assert.equal(la.code, 200);
  assert.equal(la.json.currentTier.id, "free-tier");
  const gen = run("/v1internal:streamGenerateContent?alt=sse");
  assert.equal(gen.code, 429);
  assert.equal(gen.json.error.status, "RESOURCE_EXHAUSTED");
});

function loadRingHelpers() {
  const src = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const a = src.indexOf("// agy-ring-helpers:start");
  const b = src.indexOf("// agy-ring-helpers:end");
  assert.ok(a > 0 && b > a, "ring helper markers present in live.js");
  return new Function(
    `${src.slice(a, b)}\nreturn { RING_COLUMNS, RING_CIRCUMFERENCE, ringStateForFraction, findRingBucket };`
  )();
}

test("ring helpers map remaining fractions to level, percent and arc length", () => {
  const { ringStateForFraction, RING_CIRCUMFERENCE, RING_COLUMNS } = loadRingHelpers();
  assert.deepEqual(
    RING_COLUMNS.map((c) => c.id),
    ["gemini-5h", "gemini-weekly", "3p-5h", "3p-weekly"]
  );
  const full = ringStateForFraction(1);
  assert.equal(full.level, "ok");
  assert.equal(full.pct, 100);
  assert.ok(Math.abs(full.dash - RING_CIRCUMFERENCE) < 0.02);
  assert.equal(ringStateForFraction(0.5).level, "ok");
  assert.equal(ringStateForFraction(0.35).level, "warn");
  assert.equal(ringStateForFraction(0.35).pct, 35);
  assert.equal(ringStateForFraction(0.19).level, "low");
  const empty = ringStateForFraction(0);
  assert.equal(empty.level, "low");
  assert.equal(empty.dash, 0);
  assert.equal(ringStateForFraction(7).pct, 100);
  assert.equal(ringStateForFraction(-3).pct, 0);
  for (const bad of [null, undefined, NaN, "0.5"]) {
    const st = ringStateForFraction(bad);
    assert.equal(st.known, false);
    assert.equal(st.level, "unknown");
    assert.equal(st.pct, null);
  }
});

test("findRingBucket picks Gemini vs Claude group buckets by id, then by window", () => {
  const { findRingBucket, RING_COLUMNS } = loadRingHelpers();
  const acct = {
    name: "a",
    groups: [
      {
        displayName: "Gemini Models",
        buckets: [
          { bucketId: "gemini-5h", window: "5h", remainingFraction: 0.4 },
          { bucketId: "gemini-weekly", window: "weekly", remainingFraction: 0.9 },
        ],
      },
      {
        displayName: "Claude and GPT models",
        buckets: [{ bucketId: "3p-5h", window: "5h", remainingFraction: 0.1 }, { window: "weekly", remainingFraction: 0.7 }],
      },
    ],
  };
  const by = Object.fromEntries(RING_COLUMNS.map((c) => [c.id, findRingBucket(acct, c)]));
  assert.equal(by["gemini-5h"].remainingFraction, 0.4);
  assert.equal(by["gemini-weekly"].remainingFraction, 0.9);
  assert.equal(by["3p-5h"].remainingFraction, 0.1);
  assert.equal(by["3p-weekly"].remainingFraction, 0.7);
  assert.equal(findRingBucket({ groups: [] }, RING_COLUMNS[0]), null);
});

test("account switcher UI wires rows, rings, auto-switch and the full Accounts tab", () => {
  const js = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const css = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");
  assert.doesNotMatch(js, /\u2014|\u2013|[\u2018\u2019\u201C\u201D]/);
  // Per-row controls and ring header columns
  for (const needle of ["buildAccountRow", "buildAccountHeaderRow", "agy-acct-toggle", "agy-acct-delete", "agy-acct-badge--suspended", "Suspended"]) {
    assert.ok(js.includes(needle), `live.js has ${needle}`);
  }
  assert.match(js, /window\.confirm\(/);
  assert.match(js, /toggle\.disabled = inPool \? !canDisable : !canEnable;/);
  // Auto-switch is in the dropdown header and in the Accounts view, both via the bridge
  assert.match(js, /menuHead\.className = "agy-menu-compact-head"/);
  assert.match(js, /autoRow\.appendChild\(buildAutoSwitchControl/);
  assert.match(js, /bridge\.setAutoSwitch\(Boolean\(next\)\)/);
  assert.match(js, /latestStatus\?\.autoSwitch !== false/);
  // Accounts tab is present and renders the shared rows plus sync controls
  assert.match(js, /SETTINGS_TAB_ID = "agy-settings-tab-accounts"/);
  assert.match(js, /ACCOUNTS_VIEW_ID = "agy-settings-accounts-view"/);
  assert.match(js, /function renderAccountsViewContent/);
  assert.match(js, /renderUnifiedProviderAccounts\(container/);
  assert.match(js, /renderAccountRows\(list/);
  assert.match(js, /addAntigravityAccountFlow\(\)/);
  assert.match(js, /Sync with server/);
  assert.match(css, /\.agy-ring--unknown/);
  assert.match(css, /\.agy-acct-head \{[^}]*position: sticky/);
  // Bridge plumbing for auto-switch and non-destructive disable, local and over the hub
  const cp = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
  const hub = fs.readFileSync(path.resolve("patches/antigravity/remoteSyncHub.js"), "utf8");
  const asar = fs.readFileSync(path.resolve("core/asar.mjs"), "utf8");
  assert.match(cp, /"agy-account:setAutoSwitch"/);
  assert.match(cp, /"agy-account:disableProfile"/);
  assert.match(hub, /\/account\/auto-switch/);
  assert.match(hub, /\/account\/disable/);
  assert.match(asar, /setAutoSwitch: \(enabled\)/);
  assert.match(asar, /disableProfile: \(name\)/);
});

function makeTwoAccountProxy(prefix) {
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const stateDir = path.join(tmpRoot, ".local", "state", "agy-account");
  process.env.HOME = tmpRoot;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  for (const [name, email, access] of [
    ["acct-a", "a@example.com", "ya29.token-a"],
    ["acct-b", "b@example.com", "ya29.token-b"],
  ]) {
    const d = path.join(stateDir, "profiles", name);
    fs.mkdirSync(d, { recursive: true });
    fs.writeFileSync(
      path.join(d, "jetski-standalone-oauth-token"),
      JSON.stringify({
        token: { access_token: access, refresh_token: "1//mock", expiry: "2030-01-01T00:00:00Z" },
        auth_method: "consumer",
        id_token_email: email,
      })
    );
  }
  const mgr = new AccountProxyManager();
  mgr.activeProfileOverride = "acct-a";
  const restore = () => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  };
  return { mgr, restore };
}

test("autoSwitch=false routes only to the selected account, and enabled accounts rank normally when on", () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-autoswitch-order-");
  try {
    assert.equal(mgr.autoSwitch, true);
    assert.deepEqual(mgr.chooseCandidateOrder().sort(), ["acct-a", "acct-b"]);
    mgr.setAutoSwitch(false);
    assert.equal(mgr.getStatus().autoSwitch, false);
    assert.deepEqual(mgr.chooseCandidateOrder(), ["acct-a"]);
    // Cooldown on the selected account must not promote another account
    mgr.cooldowns.set("acct-a", Date.now() + 600_000);
    assert.deepEqual(mgr.chooseCandidateOrder(), ["acct-a"]);
    mgr.cooldowns.clear();
    // Clicking another row makes it the only routed account
    mgr.activeProfileOverride = "acct-b";
    assert.deepEqual(mgr.chooseCandidateOrder(), ["acct-b"]);
    // A suspended selected account yields no candidate instead of falling back
    mgr.markSuspended("acct-b");
    assert.deepEqual(mgr.chooseCandidateOrder(), []);
    const st = mgr.getStatus();
    assert.equal(st.profiles.find((p) => p.name === "acct-b").suspended, true);
    assert.equal(st.profiles.find((p) => p.name === "acct-a").suspended, false);
  } finally {
    restore();
  }
});

test("disableProfile toggles pool membership without deleting the saved login, removeProfile deletes it", () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-disable-profile-");
  try {
    const snap = (n) => path.join(process.env.AGY_ACCOUNT_STATE_DIR, "profiles", n);
    const off = mgr.disableProfile("acct-b");
    assert.equal(off.profiles.find((p) => p.name === "acct-b").inPool, false);
    assert.equal(fs.existsSync(snap("acct-b")), true);
    assert.deepEqual(mgr.chooseCandidateOrder(), ["acct-a"]);
    const on = mgr.enableProfile("acct-b");
    assert.equal(on.profiles.find((p) => p.name === "acct-b").inPool, true);
    assert.deepEqual(mgr.chooseCandidateOrder().sort(), ["acct-a", "acct-b"]);
    mgr.removeProfile("acct-b");
    assert.equal(fs.existsSync(snap("acct-b")), false);
  } finally {
    restore();
  }
});

test("switchProfile poolEnabled opt toggles pool membership for live-only bridges", async () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-pool-opt-");
  try {
    const off = await mgr.switchProfile("acct-b", { poolEnabled: false });
    assert.equal(off.profiles.find((p) => p.name === "acct-b").inPool, false);
    const on = await mgr.switchProfile("acct-b", { poolEnabled: true });
    assert.equal(on.profiles.find((p) => p.name === "acct-b").inPool, true);
  } finally {
    restore();
  }
});

test("autoSwitch=false never fails over to another account and never relays 403 from the selected one", async () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-autoswitch-proxy-");
  const seen = [];
  let mode = "429";
  const upstream = http.createServer((req, res) => {
    seen.push(req.headers.authorization);
    if (mode === "403") {
      res.writeHead(403, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { status: "PERMISSION_DENIED", message: "forbidden" } }));
    } else {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { status: "RESOURCE_EXHAUSTED", message: "quota" } }));
    }
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const proxy = http.createServer((req, res) => {
    void mgr.handleProxyRequest(`http://127.0.0.1:${upstream.address().port}`, req, res);
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  try {
    mgr.setAutoSwitch(false);
    const hit = (model = "gemini-4-neon-medium") =>
      fetch(`http://127.0.0.1:${proxy.address().port}/v1internal:streamGenerateContent?alt=sse`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ model }),
      });
    const r429 = await hit("gemini-4-neon-medium");
    await r429.arrayBuffer();
    assert.equal(r429.status, 429);
    assert.deepEqual([...new Set(seen)], ["Bearer ya29.token-a"], "only the selected account is used");
    assert.equal(mgr.activeProfileOverride, "acct-a", "active account is not switched away");
    mode = "403";
    // Use a sibling model not in per-model cooldown from the 429 above so upstream 403 is actually exercised.
    const r403 = await hit("gemini-4-neon-low");
    await r403.arrayBuffer();
    assert.notEqual(r403.status, 403, "403 is never relayed to the app");
    assert.notEqual(r403.status, 401);
    assert.equal(seen.length, 2, "upstream 403 path was exercised on selected account only");
    assert.deepEqual([...new Set(seen)], ["Bearer ya29.token-a"], "still no failover after 403");
  } finally {
    await new Promise((r) => proxy.close(r));
    await new Promise((r) => upstream.close(r));
    restore();
  }
});

test("fetchAvailableModels caches without blocking on quota fan-out and switchProfile preserves quotaCache", async () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-models-cache-");
  let fetchModelsHits = 0;
  let quotaHits = 0;
  const upstream = http.createServer((req, res) => {
    if (req.url === "/v1internal:fetchAvailableModels") {
      fetchModelsHits += 1;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          models: {
            "gemini-4-neon-medium": { displayName: "Gemini 4 Neon (Medium)" },
            "gemini-4-helium-medium": { displayName: "Gemini 4 Helium (Medium)" },
            "claude-sonnet-5-5-medium": { displayName: "Claude Sonnet 5.5 (Medium)" },
            "gemini-pro-orchestrator-neon": { displayName: "Orchestrator (Neon)" },
          },
        })
      );
      return;
    }
    quotaHits += 1;
    setTimeout(() => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ groups: [] }));
    }, 250);
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${upstream.address().port}`;
  const proxy = http.createServer((req, res) => {
    void mgr.handleProxyRequest(`http://127.0.0.1:${upstream.address().port}`, req, res);
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  try {
    const t0 = Date.now();
    const r1 = await fetch(`http://127.0.0.1:${proxy.address().port}/v1internal:fetchAvailableModels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    const elapsed1 = Date.now() - t0;
    assert.equal(r1.status, 200);
    assert.equal(r1.headers.get("x-agy-models-cache"), "miss");
    assert.ok(elapsed1 < 180, `fetchAvailableModels should not block on slow quota summary (${elapsed1}ms)`);
    await r1.json();

    const r2 = await fetch(`http://127.0.0.1:${proxy.address().port}/v1internal:fetchAvailableModels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    });
    assert.equal(r2.status, 200);
    assert.equal(r2.headers.get("x-agy-models-cache"), "hit");
    assert.equal(fetchModelsHits, 1, "cached fetchAvailableModels must not re-hit upstream");

    // Seed quotaCache and ensure switchProfile updates active in-place without wiping quotaCache.
    mgr.quotaCache = {
      fetchedAt: Date.now(),
      data: {
        activeProfile: "acct-a",
        accounts: [
          { name: "acct-a", active: true, groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0 }] }] },
          { name: "acct-b", active: false, groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.9 }] }] },
        ],
      },
    };
    await mgr.switchProfile("acct-b");
    assert.ok(mgr.quotaCache?.data?.accounts, "switchProfile must preserve quotaCache");
    assert.equal(mgr.getCachedGeminiQuotaScore("acct-a"), 0);
    assert.equal(mgr.getCachedGeminiQuotaScore("acct-b"), 0.9);

    const toggledOff = await mgr.switchProfile("__auto_switch__", { autoSwitch: false });
    assert.equal(toggledOff.autoSwitch, false);
    const toggledOn = await mgr.switchProfile("__auto_switch__", { autoSwitch: true });
    assert.equal(toggledOn.autoSwitch, true);
    assert.ok(quotaHits >= 0);
  } finally {
    delete process.env.AGY_UPSTREAM_CLOUD_CODE;
    await new Promise((r) => proxy.close(r));
    await new Promise((r) => upstream.close(r));
    restore();
  }
});

test("RemoteSyncClient rediscovers hub port after SOCKS5 reply code 5 or ESOCKS5 error", async () => {
  const { RemoteSyncClient } = require("../patches/antigravity/remoteSyncHub.js");
  let discoverCalls = 0;
  const client = new RemoteSyncClient({
    destination: "devbox",
    socksPort: 1080,
    cachePath: null,
    hubInfo: { port: 31111, token: "old-tok" },
    discoverFn: async () => {
      discoverCalls += 1;
      return { port: 29414, token: "new-tok" };
    },
  });
  const seenCalls = [];
  client.performHttpJson = async (hub, method, reqPath) => {
    seenCalls.push({ port: hub.port, reqPath });
    if (hub.port === 31111) {
      const err = new Error("SOCKS5 CONNECT failed with reply code 5");
      err.code = "ESOCKS5";
      throw err;
    }
    return { port: hub.port, method, reqPath, ok: true };
  };
  const res = await client.requestJson("GET", "/account/status");
  assert.equal(res.ok, true);
  assert.equal(res.port, 29414);
  assert.deepEqual(seenCalls, [
    { port: 31111, reqPath: "/account/status" },
    { port: 31111, reqPath: "/sync/state" },
    { port: 29414, reqPath: "/account/status" },
  ]);
  assert.equal(discoverCalls, 1);
});

test("third-party 5h usage limit 429 rotates to another account for same model and stays sticky when all exhausted without global cooldown poisoning", async () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-3p-fallback-");
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const cfgDir = makeTempDir("agy-3p-cfg-");
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  let blockSecondAccount = false;
  const seen = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      const auth = req.headers.authorization || "";
      seen.push({ auth, model: parsed.model });
      if (parsed.model === "claude-sonnet-5-5-medium" && (auth === "Bearer ya29.token-a" || blockSecondAccount)) {
        res.writeHead(429, { "Content-Type": "application/json" });
        res.end(
          JSON.stringify({
            error: {
              code: 429,
              status: "RESOURCE_EXHAUSTED",
              message:
                "5-hour third-party usage limit reached. Switch to Gemini models or wait for your limit to reset. Resets in 30m.",
            },
          })
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, model: parsed.model, auth }));
    });
  });
  await new Promise((r) => upstream.listen(0, "127.0.0.1", r));
  const proxy = http.createServer((req, res) => {
    void mgr.handleProxyRequest(`http://127.0.0.1:${upstream.address().port}`, req, res);
  });
  await new Promise((r) => proxy.listen(0, "127.0.0.1", r));
  try {
    // 1. With another account available, 5h third-party 429 rotates to acct-b on the SAME model without global cooldown poisoning.
    const respRotate = await fetch(`http://127.0.0.1:${proxy.address().port}/v1internal:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-5-5-medium" }),
    });
    assert.equal(respRotate.status, 200);
    const bodyRotate = await respRotate.json();
    assert.equal(bodyRotate.model, "claude-sonnet-5-5-medium");
    assert.equal(bodyRotate.auth, "Bearer ya29.token-b");
    assert.deepEqual(seen, [
      { auth: "Bearer ya29.token-a", model: "claude-sonnet-5-5-medium" },
      { auth: "Bearer ya29.token-b", model: "claude-sonnet-5-5-medium" },
    ]);
    assert.equal(mgr.getCooldownUntil("acct-a"), 0, "third-party limit must not put acct-a in global Gemini cooldown");
    assert.ok(
      mgr.getModelCooldownUntil("acct-a", "claude-sonnet-5-5-medium") > Date.now() + 25 * 60_000,
      "third-party limit must record per-model cooldown on acct-a"
    );

    // 2. When the remaining account also hits 5h third-party 429 with default sticky config, do not silently swap to Gemini.
    blockSecondAccount = true;
    const respExhausted = await fetch(`http://127.0.0.1:${proxy.address().port}/v1internal:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ model: "claude-sonnet-5-5-medium" }),
    });
    assert.equal(respExhausted.status, 429);
    const bodyExhausted = await respExhausted.json();
    assert.equal(bodyExhausted.model, "claude-sonnet-5-5-medium");
    assert.equal(seen.some((entry) => entry.model !== "claude-sonnet-5-5-medium"), false, "selected model must remain sticky");
    assert.equal(mgr.getCooldownUntil("acct-b"), 0, "third-party limit must not put acct-b in global Gemini cooldown");
    assert.ok(
      mgr.getModelCooldownUntil("acct-b", "claude-sonnet-5-5-medium") > Date.now() + 25 * 60_000,
      "third-party limit must record per-model cooldown on acct-b"
    );
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(cfgDir, { recursive: true, force: true });
    await new Promise((r) => proxy.close(r));
    await new Promise((r) => upstream.close(r));
    restore();
  }
});

test("chooseCandidateOrder('thirdParty') ranks by Claude/GPT quota ahead of higher-Gemini accounts with 0% 3p quota", () => {
  const { mgr, restore } = makeTwoAccountProxy("agy-3p-order-");
  try {
    mgr.quotaCache = {
      fetchedAt: Date.now(),
      data: {
        activeProfile: "acct-a",
        accounts: [
          {
            name: "acct-a",
            groups: [
              { displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", remainingFraction: 0.95 }] },
              { displayName: "Claude and GPT models", buckets: [{ bucketId: "3p-5h", remainingFraction: 0 }] },
            ],
          },
          {
            name: "acct-b",
            groups: [
              { displayName: "Gemini Models", buckets: [{ bucketId: "gemini-5h", remainingFraction: 0.4 }] },
              { displayName: "Claude and GPT models", buckets: [{ bucketId: "3p-5h", remainingFraction: 0.8 }] },
            ],
          },
        ],
      },
    };
    assert.deepEqual(mgr.chooseCandidateOrder("gemini"), ["acct-a", "acct-b"]);
    assert.deepEqual(mgr.chooseCandidateOrder("thirdParty"), ["acct-b", "acct-a"]);
  } finally {
    restore();
  }
});

test("mergeAccountStatuses guarantees only one Antigravity profile keeps active: true after switch", () => {
  const { mergeAccountStatuses } = require("../patches/antigravity/customPatches.js");
  const merged = mergeAccountStatuses(
    {
      activeProfile: "acct-b",
      activeEmail: "b@example.com",
      profiles: [
        { name: "acct-a", email: "a@example.com", hasCredentials: true, inPool: true, active: false },
        { name: "acct-b", email: "b@example.com", hasCredentials: true, inPool: true, active: true },
      ],
    },
    {
      activeProfile: "acct-a",
      activeEmail: "a@example.com",
      profiles: [
        { name: "acct-a", email: "a@example.com", hasCredentials: true, inPool: true, active: true },
        { name: "acct-b", email: "b@example.com", hasCredentials: true, inPool: true, active: false },
      ],
    }
  );
  const activeAntigravity = merged.profiles.filter((p) => p.active);
  assert.equal(activeAntigravity.length, 1);
  assert.equal(activeAntigravity[0].name, "acct-b");
});

test("agy-chrome-cdp.sh passes bash -n, writes DevToolsActivePort atomically, and detaches stdin", () => {
  const scriptPath = path.resolve("patches/antigravity/agy-chrome-cdp.sh");
  assert.ok(fs.existsSync(scriptPath));
  const src = fs.readFileSync(scriptPath, "utf8");
  assert.match(src, /DevToolsActivePort/);
  assert.match(src, /os\.replace\(tmp,\s*out_path\)/);
  assert.match(src, /<\/dev\/null/);
  assert.match(src, /--remote-debugging-address=127\.0\.0\.1/);
  const check = execFileSync("bash", ["-n", scriptPath], { encoding: "utf8" });
  assert.equal(check, "");
});

test("patchRemoteBootstrapJs skips older hub_*.json servers via agy_ver_lt and emits valid POSIX sh", () => {
  const sampleBootstrap = [
    "function sh(strings, ...values) {",
    "  let out = '';",
    "  for (const [i, chunk] of strings.raw.entries()) {",
    "    out += chunk.replace(/\\\\\\$\\{/g, () => '${');",
    "    if (i < values.length) out += values[i];",
    "  }",
    "  return out;",
    "}",
    "function buildBootstrapScript(agy_version) {",
    "  return sh`",
    "agy_main() {",
    "  agy_version=${agy_version}",
    "  agy_daemon=$TMP_DAEMON",
    "  agy_nl='\n'",
    "  agy_tick=1",
    "  agy_hb=30",
    "  agy_rep_pid=",
    "  agy_uiboot=",
    "  if [ -z \"$agy_rep_pid\" ] && agy_read_disc && agy_is_ls_pid \"$agy_dpid\"; then",
    "    agy_emit FALLBACK \"$agy_version\"",
    "  fi",
    "}",
    "agy_exec_ls() {",
    '  exec \\${agy_ss:+"$agy_ss"} \\${agy_nh:+"$agy_nh"} "$agy_bin" "$@"',
    "}",
    "`;",
    "}",
  ].join("\n");

  const patched = patchRemoteBootstrapJs(sampleBootstrap);
  assert.match(patched, /agy_ver_lt\(\)/);
  assert.match(patched, /agy_jstr "\$agy_hj" lsVersion/);
  assert.equal(patchRemoteBootstrapJs(patched), patched);

  const buildFn = new Function(`${patched}; return buildBootstrapScript;`)();
  const rendered242 = buildFn("2.42.0");
  const shSyntax = spawnSync("/bin/sh", ["-n"], { input: rendered242, encoding: "utf8" });
  assert.equal(shSyntax.status, 0, shSyntax.stderr);

  const startIdx = rendered242.indexOf('if [ -z "$agy_rep_pid" ] && [ "${AGY_SSH_ISOLATED_LS:-0}" != "1" ]; then');
  const endIdx = rendered242.indexOf('if [ -z "$agy_rep_pid" ] && agy_read_disc && agy_is_ls_pid "$agy_dpid"; then');
  assert.ok(startIdx !== -1 && endIdx > startIdx);
  const hubSnippetSh = rendered242.slice(startIdx, endIdx);

  const verCases = [
    ["2.41.1", "2.42.0", 0],
    ["2.9.0", "2.10.0", 0],
    ["2.41", "2.41.1", 0],
    ["2.41.08", "2.41.9", 0],
    ["2.42.0", "2.42.0", 1],
    ["2.42.1", "2.42.0", 1],
    ["2.41.3", "0.0.0", 1],
    ["0.0.0", "2.42.0", 1],
    ["dev-1", "2.42.0", 1],
    ["2.41.3", "dev-1", 1],
  ];
  const verMatch = rendered242.match(/agy_ver_lt\(\)\s*\{[\s\S]*?\n    \}/);
  assert.ok(verMatch, "agy_ver_lt function missing from rendered script");
  for (const [a, b, expected] of verCases) {
    const res = spawnSync("/bin/sh", ["-c", `${verMatch[0]}\nagy_ver_lt "$1" "$2"`, "sh", a, b], {
      encoding: "utf8",
    });
    assert.equal(res.status, expected, `agy_ver_lt(${a}, ${b}) expected ${expected}, got ${res.status} (${res.stderr})`);
  }

  const tmpDir = makeTempDir();
  try {
    fs.writeFileSync(
      path.join(tmpDir, "hub_41669.json"),
      JSON.stringify({
        pid: process.pid,
        httpsPort: 46825,
        httpPort: 41669,
        lsVersion: "2.41.1",
        csrfToken: "tok-123",
      })
    );

    const runHubCase = (clientVersion) => {
      const driver = [
        `agy_version=${clientVersion}`,
        `agy_daemon='${tmpDir}'`,
        "agy_appdir=antigravity",
        "agy_rep_pid=",
        "agy_uiboot=",
        "agy_tick=1",
        "agy_hb=30",
        "agy_nl='\n'",
        "agy_emit() { printf '%s:%s\\n' \"$1\" \"$2\"; }",
        "agy_is_ls_pid() { [ \"$1\" = \"$$\" ] || kill -0 \"$1\" 2>/dev/null; }",
        "agy_read_disc() { return 0; }",
        "agy_dpid=999999",
        "sleep() { return 1; }",
        "agy_jnum() {",
        "  agy_v=$(node -e \"const o=JSON.parse(process.argv[1]); process.stdout.write(String(o[process.argv[2]] ?? ''))\" \"$1\" \"$2\")",
        "  [ -n \"$agy_v\" ]",
        "}",
        "agy_jstr() { agy_jnum \"$1\" \"$2\"; }",
        "run_case() {",
        hubSnippetSh,
        "  echo 'REACHED_FALLBACK'",
        "}",
        "run_case",
      ].join("\n");
      const res = spawnSync("/bin/sh", ["-c", driver], { encoding: "utf8" });
      assert.equal(res.status, 0, res.stderr);
      return res.stdout;
    };

    const out242 = runHubCase("2.42.0");
    assert.doesNotMatch(out242, /^READY:/m);
    assert.match(out242, /REACHED_FALLBACK/);

    const out2411 = runHubCase("2.41.1");
    assert.match(out2411, /^READY:\{.*"lspPort":0\}/m);
    assert.doesNotMatch(out2411, /REACHED_FALLBACK/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const realOrigAsar = "/home/dev/Applications/Antigravity-2.0/resources/app.asar.orig";
  if (fs.existsSync(realOrigAsar)) {
    const parsed = readAsar(realOrigAsar);
    const readAsarText = (relPath) => {
      let node = parsed.header;
      for (const part of relPath.split("/")) node = node?.files?.[part];
      assert.ok(node, `missing ${relPath} in ${realOrigAsar}`);
      const off = parsed.dataOffset + Number(node.offset);
      return parsed.raw.subarray(off, off + Number(node.size)).toString("utf8");
    };
    const asarCache = new Map();
    const customRequire = (id) => {
      if (!id.startsWith(".")) return require(id);
      const rel = path.posix.normalize(path.posix.join("dist/remote", `${id}.js`));
      if (asarCache.has(rel)) return asarCache.get(rel);
      const mod = { exports: {} };
      asarCache.set(rel, mod.exports);
      new Function("module", "exports", "require", readAsarText(rel))(mod, mod.exports, customRequire);
      asarCache.set(rel, mod.exports);
      return mod.exports;
    };
    const origSrc = readAsarText("dist/remote/bootstrapScript.js");
    const patchedReal = patchRemoteBootstrapJs(origSrc);
    const realBootMod = { exports: {} };
    new Function("module", "exports", "require", patchedReal)(realBootMod, realBootMod.exports, customRequire);
    const realSh = realBootMod.exports.buildBootstrapScript({
      marker: "0123456789abcdef0123456789abcdef",
      version: "2.42.0",
      appDataDir: "antigravity",
      discoveryFileName: customRequire("./bootstrapProtocol").discoveryFileNameFor("test"),
      artifacts: {
        x64: { url: "https://example.com/x64.tar.gz" },
        arm64: { url: "https://example.com/arm64.tar.gz" },
      },
      lsArgs: [
        "--app_data_dir",
        "antigravity",
        "--override_ide_version",
        "2.42.0",
        "--workspace_id",
        "test",
        "--csrf_token",
        "tok",
      ],
    });
    const realCheck = spawnSync("/bin/sh", ["-n"], { input: realSh, encoding: "utf8" });
    assert.equal(realCheck.status, 0, realCheck.stderr);
  }
});
