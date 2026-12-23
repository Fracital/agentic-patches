import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const LIVE_JS_PATH = path.resolve(__dirname, "../patches/antigravity/live.js");
const liveJs = fs.readFileSync(LIVE_JS_PATH, "utf8");

test("popupInstantObserver runs enhanceOpenModelDropdown synchronously before paint", () => {
  const obsStart = liveJs.indexOf("popupInstantObserver = new MutationObserver");
  assert.ok(obsStart >= 0, "popupInstantObserver not found");
  const obsEnd = liveJs.indexOf("popupInstantObserver.observe(", obsStart);
  assert.ok(obsEnd > obsStart, "popupInstantObserver.observe not found");
  const body = liveJs.slice(obsStart, obsEnd);

  const timeoutIdx = body.indexOf("setTimeout(");
  const syncIdx = body.indexOf("if (needDropdown)");
  assert.ok(syncIdx >= 0, "synchronous needDropdown block missing");
  assert.ok(timeoutIdx > syncIdx, "needDropdown must run before setTimeout scheduling");

  const syncBlock = body.slice(syncIdx, timeoutIdx);
  assert.match(syncBlock, /enhanceOpenModelDropdown\(\)/);
  assert.match(syncBlock, /syncComposerModelTriggerLabel\(\)/);
  assert.match(syncBlock, /if \(!needUsage && !needSettings\) return;/);

  const trailingBlock = body.slice(timeoutIdx);
  assert.doesNotMatch(
    trailingBlock,
    /enhanceOpenModelDropdown\(/,
    "enhanceOpenModelDropdown must not be deferred into the 16ms setTimeout"
  );
});

test("enhanceOpenModelDropdown uses signature guard and atomic replaceWith swap", () => {
  const fnStart = liveJs.indexOf("function enhanceOpenModelDropdown(");
  assert.ok(fnStart >= 0, "enhanceOpenModelDropdown not found");
  const fnEnd = liveJs.indexOf("let lastMinimaxLimitsFetchAt", fnStart);
  assert.ok(fnEnd > fnStart, "enhanceOpenModelDropdown end marker not found");
  const fnBody = liveJs.slice(fnStart, fnEnd);

  assert.match(
    fnBody,
    /existingList\.getAttribute\("data-agy-persona-list-sig"\) === listSig/,
    "must skip rebuilding when listSig matches"
  );
  assert.match(
    fnBody,
    /listEl\.setAttribute\("data-agy-persona-list-sig", listSig\)/,
    "must stamp listSig on newly built listEl"
  );
  assert.doesNotMatch(
    fnBody,
    /existingList\.remove\(\)/,
    "must not remove existingList before the new listEl is built"
  );
  assert.match(
    fnBody,
    /existingList\.replaceWith\(listEl\)/,
    "must atomically replace existingList with listEl"
  );
});

test("model dropdown pre-warms persona and provider caches at init and on trigger hover/press", () => {
  const idx = liveJs.indexOf("const prewarmModelCaches = () =>");
  assert.ok(idx >= 0, "prewarmModelCaches helper missing");
  const block = liveJs.slice(idx, idx + 800);

  assert.match(block, /ensurePersonaStateLoaded\(\)/);
  assert.match(block, /ensureProvidersStateLoaded\(\)/);
  assert.match(block, /addEventListener\("pointerenter", onModelTriggerPrewarm, true\)/);
  assert.match(block, /addEventListener\("pointerdown", onModelTriggerPrewarm, true\)/);
  assert.match(block, /\n  prewarmModelCaches\(\);/);
});
