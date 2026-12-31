import test from "node:test";
import assert from "node:assert/strict";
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
