import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function countStr(haystack, needle) {
  let c = 0, p = 0;
  while ((p = haystack.indexOf(needle, p)) !== -1) { c++; p += needle.length; }
  return c;
}

test("selfHealLiveJs repairs hostile overwrite stripping markers and skips clean live.js", () => {
  const { selfHealLiveJs } = require(path.join(REPO_ROOT, "patches/antigravity/liveJsSelfHeal.js"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-self-heal-test-"));
  try {
    fs.copyFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), path.join(tmpDir, "tabStrip.js"));
    fs.copyFileSync(path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js"), path.join(tmpDir, "askUserQuestion.js"));
    // Simulate a hostile overwrite with stale stripped live.js
    const livePath = path.join(tmpDir, "live.js");
    fs.writeFileSync(livePath, '/* agy-model-switcher-fix-v1 */\nwindow.__agyDiscoveredProxyPort = 54004;\n', "utf8");

    const heal1 = selfHealLiveJs(tmpDir);
    assert.equal(heal1.ok, true);
    assert.equal(heal1.repaired, true);
    assert.deepEqual([...heal1.repairedModules].sort(), ["askUserQuestion.js", "tabStrip.js"]);

    const repaired = fs.readFileSync(livePath, "utf8");
    assert.equal(countStr(repaired, 'const STORAGE_KEY = "agy.tabStrip.v1";'), 1);
    assert.ok(repaired.includes("NON_PINNED_SECTION_HEADINGS"));
    assert.ok(repaired.includes("isNonPinnedSectionLabel"));
    assert.ok(repaired.includes("droppedStale"));
    assert.equal(countStr(repaired, "window.__agyAskUserQuestion ="), 1);
    assert.ok(repaired.includes("fullQuestion"));
    assert.ok(repaired.includes("Submit answer"));
    assert.ok(repaired.includes("agy-clarify-question-tooltip"));
    assert.ok(repaired.includes("ANSWER_ENTRY_KIND"));
    assert.equal(repaired.includes("completedQuestionIds.clear()"), false);

    // Port stamp must be preserved byte-identically across self-heal.
    assert.ok(repaired.includes("window.__agyDiscoveredProxyPort = 54004;"), "self-heal must preserve proxy port stamp");

    // Non-corrupted file must NOT be rewritten
    const beforeMtime = fs.statSync(livePath).mtimeMs;
    const heal2 = selfHealLiveJs(tmpDir);
    assert.equal(heal2.ok, true);
    assert.equal(heal2.repaired, false);
    assert.equal(fs.statSync(livePath).mtimeMs, beforeMtime);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("selfHealLiveJs refuses stale standalone sources and preserves live.js", () => {
  const { selfHealLiveJs } = require(path.join(REPO_ROOT, "patches/antigravity/liveJsSelfHeal.js"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-stale-guard-test-"));
  try {
    fs.writeFileSync(path.join(tmpDir, "tabStrip.js"), '(() => { const STORAGE_KEY = "agy.tabStrip.v1"; })();\n', "utf8");
    fs.writeFileSync(path.join(tmpDir, "askUserQuestion.js"), "window.__agyAskUserQuestion = {};\n", "utf8");
    const livePath = path.join(tmpDir, "live.js");
    const orig = "/* agy-model-switcher-fix-v1 */\nwindow.__agyDiscoveredProxyPort = 65432;\n";
    fs.writeFileSync(livePath, orig, "utf8");

    const res = selfHealLiveJs(tmpDir);
    assert.equal(res.ok, true);
    assert.equal(res.repaired, false);
    assert.deepEqual([...res.skippedStaleSources].sort(), ["askUserQuestion.js", "tabStrip.js"]);
    assert.equal(fs.readFileSync(livePath, "utf8"), orig);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("liveJsSelfHeal.js is registered in index.mjs RUNTIME_ASSETS", () => {
  const idx = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/index.mjs"), "utf8");
  assert.ok(idx.includes('"liveJsSelfHeal.js"'), "liveJsSelfHeal.js must be in RUNTIME_ASSETS");
});

test("startSessionSelfHealWatcher repairs a late stale overwrite and preserves the port stamp", async () => {
  const { startSessionSelfHealWatcher, stopSessionSelfHealWatcher } = require(path.join(REPO_ROOT, "patches/antigravity/liveJsSelfHeal.js"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-watch-heal-test-"));
  try {
    fs.copyFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), path.join(tmpDir, "tabStrip.js"));
    fs.copyFileSync(path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js"), path.join(tmpDir, "askUserQuestion.js"));
    const livePath = path.join(tmpDir, "live.js");
    // Start with a clean file so watcher startup is a no-op.
    fs.writeFileSync(livePath, fs.readFileSync(path.join(tmpDir, "tabStrip.js"), "utf8") + "\n;\n" + fs.readFileSync(path.join(tmpDir, "askUserQuestion.js"), "utf8"), "utf8");

    const started = startSessionSelfHealWatcher(tmpDir, { debounceMs: 40 });
    assert.equal(started.started, true);
    assert.equal(started.mode, "fs.watch");

    // Simulate a late parallel-lane rebuild overwriting live.js with a stale bundle + new port.
    fs.writeFileSync(livePath, "/* agy-model-switcher-fix-v1 */\nwindow.__agyDiscoveredProxyPort = 58888;\n", "utf8");
    await new Promise((r) => setTimeout(r, 250));

    const repaired = fs.readFileSync(livePath, "utf8");
    assert.equal(countStr(repaired, 'const STORAGE_KEY = "agy.tabStrip.v1";'), 1);
    assert.ok(repaired.includes("NON_PINNED_SECTION_HEADINGS"));
    assert.equal(countStr(repaired, "window.__agyAskUserQuestion ="), 1);
    assert.ok(repaired.includes("fullQuestion"));
    assert.ok(repaired.includes("Submit answer"));
    assert.ok(repaired.includes("window.__agyDiscoveredProxyPort = 58888;"));
  } finally {
    stopSessionSelfHealWatcher();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("deployed MAIN and REF live.js bundles retain both tabStrip and ask_user fixes without stale duplicates", () => {
  const targets = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch", "live.js"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref", "live.js"),
  ].filter((p) => p && fs.existsSync(p));

  if (targets.length === 0) return;

  for (const livePath of targets) {
    const live = fs.readFileSync(livePath, "utf8");
    // tabStrip fix markers (exactly 1 copy)
    assert.equal(countStr(live, 'const STORAGE_KEY = "agy.tabStrip.v1";'), 1, `${livePath} expected 1 tabStrip copy`);
    assert.ok(live.includes("NON_PINNED_SECTION_HEADINGS"), `${livePath} missing NON_PINNED_SECTION_HEADINGS`);
    assert.ok(live.includes("isNonPinnedSectionLabel"), `${livePath} missing isNonPinnedSectionLabel`);
    assert.ok(live.includes("droppedStale"), `${livePath} missing droppedStale`);

    // ask_user fix markers (exactly 1 copy, no completedQuestionIds.clear())
    assert.equal(countStr(live, "window.__agyAskUserQuestion ="), 1, `${livePath} expected 1 askUserQuestion copy`);
    assert.ok(live.includes("fullQuestion"), `${livePath} missing fullQuestion`);
    assert.ok(live.includes("Submit answer"), `${livePath} missing Submit answer`);
    assert.ok(live.includes("agy-clarify-question-tooltip"), `${livePath} missing agy-clarify-question-tooltip`);
    assert.ok(live.includes("ANSWER_ENTRY_KIND"), `${livePath} missing ANSWER_ENTRY_KIND`);
    assert.equal(live.includes("completedQuestionIds.clear()"), false, `${livePath} must not call completedQuestionIds.clear()`);
  }
});

test("deployed MAIN and REF patch directories contain no leftover .bak backup files", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));

  if (dirs.length === 0) return;

  for (const dir of dirs) {
    const backups = fs.readdirSync(dir).filter((name) => name.endsWith(".bak") || name.includes(".bak-"));
    assert.deepEqual(backups, [], `${dir} contains leftover backup files: ${backups.join(", ")}`);
  }
});

test("deployed MAIN and REF shared owned runtime files match repo HEAD byte-for-byte", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));

  if (dirs.length === 0) return;

  const ownedFiles = [
    "tabStrip.js",
    "askUserQuestion.js",
    "liveJsSelfHeal.js",
    "noSpawnGuard.js",
    "learningLoop.js",
    "winSystemPromptPreamble.js",
  ];

  const sha256 = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex").toUpperCase();

  for (const dir of dirs) {
    for (const name of ownedFiles) {
      const repoFile = path.join(REPO_ROOT, "patches/antigravity", name);
      const deployedFile = path.join(dir, name);
      assert.ok(fs.existsSync(deployedFile), `missing deployed owned file: ${deployedFile}`);
      assert.equal(sha256(deployedFile), sha256(repoFile), `SHA-256 drift for ${deployedFile} vs ${repoFile}`);
    }
    const live = fs.readFileSync(path.join(dir, "live.js"), "utf8");
    assert.equal(countStr(live, 'const STORAGE_KEY = "agy.tabStrip.v1";'), 1, `${dir}/live.js must contain exactly 1 tabStrip copy`);
    assert.equal(countStr(live, "window.__agyAskUserQuestion ="), 1, `${dir}/live.js must contain exactly 1 askUserQuestion copy`);
  }
});
