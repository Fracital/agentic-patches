import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

function countStr(haystack, needle) {
  let c = 0, p = 0;
  while ((p = haystack.indexOf(needle, p)) !== -1) { c++; p += needle.length; }
  return c;
}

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
