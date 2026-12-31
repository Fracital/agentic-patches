"use strict";

const fs = require("fs");
const path = require("path");

const TAB_STORAGE_MARKER = 'const STORAGE_KEY = "agy.tabStrip.v1";';
const TAB_TAIL_MARKER = "window.__agyTabStrip = createBrowserController();";
const ASK_START_MARKER = "(function initAskUserQuestionModule(rootFactory) {";
const ASK_TAIL_MARKER = "    stopAskUserPolling,\n  };\n});";
const ASK_GLOBAL_MARKER = "window.__agyAskUserQuestion =";

function countOccurrences(haystack, needle) {
  let c = 0;
  let p = 0;
  while (true) {
    const idx = haystack.indexOf(needle, p);
    if (idx === -1) break;
    c += 1;
    p = idx + needle.length;
  }
  return c;
}

function findTabStripBlock(text) {
  const idx = text.indexOf(TAB_STORAGE_MARKER);
  if (idx === -1) return null;
  const start = text.lastIndexOf("(() => {", idx);
  const tailIdx = text.indexOf(TAB_TAIL_MARKER, idx);
  if (start === -1 || tailIdx === -1) return null;
  const endRaw = text.indexOf("})();", tailIdx);
  if (endRaw === -1) return null;
  return { start, end: endRaw + "})();".length };
}

function findAskUserBlock(text) {
  const start = text.indexOf(ASK_START_MARKER);
  if (start === -1) return null;
  const tailIdx = text.indexOf(ASK_TAIL_MARKER, start);
  if (tailIdx === -1) return null;
  return { start, end: tailIdx + ASK_TAIL_MARKER.length };
}

function stripAllBlocks(text, finder) {
  let out = text;
  while (true) {
    const range = finder(out);
    if (!range) break;
    out = out.slice(0, range.start) + out.slice(range.end);
  }
  return out;
}

function hasValidTabStripMarkers(text) {
  return (
    typeof text === "string" &&
    text.includes("NON_PINNED_SECTION_HEADINGS") &&
    text.includes("isNonPinnedSectionLabel") &&
    text.includes("droppedStale")
  );
}

function hasValidAskUserMarkers(text) {
  return (
    typeof text === "string" &&
    text.includes("fullQuestion") &&
    text.includes("Submit answer") &&
    text.includes("agy-clarify-question-tooltip") &&
    text.includes("ANSWER_ENTRY_KIND") &&
    !text.includes("completedQuestionIds.clear()")
  );
}

function needsTabStripRepair(text) {
  return countOccurrences(text, TAB_STORAGE_MARKER) !== 1 || !hasValidTabStripMarkers(text);
}

function needsAskUserRepair(text) {
  return countOccurrences(text, ASK_GLOBAL_MARKER) !== 1 || !hasValidAskUserMarkers(text);
}

function selfHealLiveJs(patchDir) {
  try {
    const dir = path.resolve(String(patchDir || __dirname));
    const livePath = path.join(dir, "live.js");
    if (!fs.existsSync(livePath)) {
      return { ok: true, repaired: false, reason: "live-js-missing", skippedStaleSources: [] };
    }

    const origText = fs.readFileSync(livePath, "utf8");
    const fixTab = needsTabStripRepair(origText);
    const fixAsk = needsAskUserRepair(origText);
    if (!fixTab && !fixAsk) {
      return { ok: true, repaired: false, repairedModules: [], skippedStaleSources: [] };
    }

    let nextText = origText;
    const repairedModules = [];
    const skippedStaleSources = [];

    if (fixTab) {
      const tabPath = path.join(dir, "tabStrip.js");
      if (fs.existsSync(tabPath)) {
        const tabSrc = fs.readFileSync(tabPath, "utf8").trimEnd();
        // Stale-source guard: never overwrite live.js with a stale standalone tabStrip.js.
        if (!hasValidTabStripMarkers(tabSrc)) {
          skippedStaleSources.push("tabStrip.js");
        } else {
          const block = findTabStripBlock(nextText);
          if (block && countOccurrences(nextText, TAB_STORAGE_MARKER) === 1) {
            nextText = nextText.slice(0, block.start) + tabSrc + nextText.slice(block.end);
          } else {
            nextText = stripAllBlocks(nextText, findTabStripBlock);
            nextText = tabSrc + "\n\n;\n" + nextText;
          }
          repairedModules.push("tabStrip.js");
        }
      }
    }

    if (fixAsk) {
      const askPath = path.join(dir, "askUserQuestion.js");
      if (fs.existsSync(askPath)) {
        const askSrc = fs.readFileSync(askPath, "utf8").trimEnd();
        // Stale-source guard: never overwrite live.js with a stale standalone askUserQuestion.js.
        if (!hasValidAskUserMarkers(askSrc)) {
          skippedStaleSources.push("askUserQuestion.js");
        } else {
          const block = findAskUserBlock(nextText);
          if (block && countOccurrences(nextText, ASK_START_MARKER) === 1) {
            nextText = nextText.slice(0, block.start) + askSrc + nextText.slice(block.end);
          } else {
            nextText = stripAllBlocks(nextText, findAskUserBlock);
            nextText = askSrc + "\n\n;\n" + nextText;
          }
          repairedModules.push("askUserQuestion.js");
        }
      }
    }

    if (repairedModules.length === 0 || nextText === origText) {
      return { ok: true, repaired: false, repairedModules: [], skippedStaleSources };
    }

    const tmpPath = path.join(dir, `.live.js.heal.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
    try {
      fs.writeFileSync(tmpPath, nextText, "utf8");
      fs.renameSync(tmpPath, livePath);
    } finally {
      try {
        if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
      } catch {
        // Ignore temp cleanup errors.
      }
    }

    return {
      ok: true,
      repaired: true,
      repairedModules,
      skippedStaleSources,
      tabCount: countOccurrences(nextText, TAB_STORAGE_MARKER),
      askCount: countOccurrences(nextText, ASK_GLOBAL_MARKER),
    };
  } catch (err) {
    return { ok: false, repaired: false, error: err?.message || String(err), skippedStaleSources: [] };
  }
}

let boundedTimerHandle = null;

// Strategy (c): bounded in-process re-check timer so a late startup port-stamp writer cannot leave live.js reverted.
function startBoundedSelfHealTimer(patchDir, opts = {}) {
  const intervalMs = Number(opts.intervalMs) > 0 ? Number(opts.intervalMs) : 5000;
  const maxChecks = Number(opts.maxChecks) > 0 ? Number(opts.maxChecks) : 6;
  if (boundedTimerHandle) {
    clearInterval(boundedTimerHandle);
    boundedTimerHandle = null;
  }
  let checks = 0;
  boundedTimerHandle = setInterval(() => {
    checks += 1;
    try {
      selfHealLiveJs(patchDir);
    } catch {}
    if (checks >= maxChecks && boundedTimerHandle) {
      clearInterval(boundedTimerHandle);
      boundedTimerHandle = null;
    }
  }, intervalMs);
  if (typeof boundedTimerHandle.unref === "function") {
    boundedTimerHandle.unref();
  }
  return { started: true, intervalMs, maxChecks };
}

module.exports = {
  selfHealLiveJs,
  startBoundedSelfHealTimer,
  hasValidTabStripMarkers,
  hasValidAskUserMarkers,
  needsTabStripRepair,
  needsAskUserRepair,
  countOccurrences,
};
