import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const { syncRuntimePatchDir } = await import(`file://${path.join(REPO_ROOT, "patches/antigravity/index.mjs").replace(/\\/g, "/")}`);

function countStr(haystack, needle) {
  let c = 0, p = 0;
  while ((p = haystack.indexOf(needle, p)) !== -1) { c++; p += needle.length; }
  return c;
}

test("syncRuntimePatchDir builds a deduplicated live.js with fixed tabStrip.js and askUserQuestion.js", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-durable-rebuild-"));
  try {
    syncRuntimePatchDir(tmpDir);
    const livePath = path.join(tmpDir, "live.js");
    assert.equal(fs.existsSync(livePath), true, "expected live.js in rebuilt patch dir");
    const live = fs.readFileSync(livePath, "utf8");

    // Exactly one copy of tabStrip.js, containing all pinned-conversation fix markers.
    assert.equal(countStr(live, 'const STORAGE_KEY = "agy.tabStrip.v1";'), 1, "expected exactly 1 tabStrip.js copy");
    assert.ok(live.includes("NON_PINNED_SECTION_HEADINGS"), "missing NON_PINNED_SECTION_HEADINGS");
    assert.ok(live.includes("isNonPinnedSectionLabel"), "missing isNonPinnedSectionLabel");
    assert.ok(live.includes("droppedStale"), "missing droppedStale");

    // Exactly one copy of askUserQuestion.js, containing all 5 UI/state features and no completedQuestionIds.clear().
    assert.equal(countStr(live, "window.__agyAskUserQuestion ="), 1, "expected exactly 1 askUserQuestion.js copy");
    assert.ok(live.includes("fullQuestion"), "missing fullQuestion");
    assert.ok(live.includes("Submit answer"), "missing Submit answer");
    assert.ok(live.includes("agy-clarify-question-tooltip"), "missing agy-clarify-question-tooltip");
    assert.ok(live.includes("ANSWER_ENTRY_KIND"), "missing ANSWER_ENTRY_KIND");
    assert.equal(live.includes("completedQuestionIds.clear()"), false, "must not call completedQuestionIds.clear()");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
