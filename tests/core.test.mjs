import { spawnSync } from "node:child_process";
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
  REMOTE_BOOTSTRAP_MARKER,
  REMOTE_MANAGER_MARKER,
  restoreAsarPatch,
  sha256Integrity,
  verifyAsar,
  writeAsar,
} from "../core/asar.mjs";
import { syncPrompts, toAntigravityPrompt, toClaudePrompt } from "../core/prompt-sync.mjs";
import { auditStickers, ensureSticker, loadManifest } from "../core/stickers.mjs";
import { applyAntigravityUserPreferences } from "../patches/antigravity/index.mjs";
import { applyClaudePatches, applyClaudeUserPreferences, getClaudeStatus, restoreClaudePatches } from "../patches/claude/index.mjs";

const require = createRequire(import.meta.url);
const {
  buildCombinedQuotaResponse,
  extractRemoteCredentialBundle,
  AccountProxyManager,
  REMOTE_SYNC_PY,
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
  assert.match(liveCss, /data-agy-single-line/);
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
