import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");

test("live.js locks local model switches for 4s against stale host/state reverts", () => {
  assert.match(LIVE_JS_SRC, /const LOCAL_MODEL_SWITCH_GRACE_MS = 4000;/);
  assert.match(LIVE_JS_SRC, /const lastLocalModelSwitchByConv = new Map\(\);/);
  assert.match(LIVE_JS_SRC, /function recordLocalModelSwitch\(convId, activeVariantId, thinkingLevel = ""\)/);
  assert.match(LIVE_JS_SRC, /function getFreshLocalModelSwitch\(convId\)/);
  assert.match(LIVE_JS_SRC, /const localSwitch = typeof getFreshLocalModelSwitch === "function" \? getFreshLocalModelSwitch\(cid\) : null;/);
  assert.match(LIVE_JS_SRC, /recordLocalModelSwitch\(optimisticConvId, nextAv, nextTl\);/);
  assert.match(LIVE_JS_SRC, /recordLocalModelSwitch\(optConvId, targetId, optThinking\);/);
  assert.match(LIVE_JS_SRC, /recordLocalModelSwitch\(curConvId, "", ""\);/);
  assert.match(LIVE_JS_SRC, /suppressNativePersonaClearUntil = Date\.now\(\) \+ 1200;/);
});

test("live.js schedules bounded, user-interruptible scroll-to-bottom on chat resume", () => {
  assert.match(LIVE_JS_SRC, /function findActiveChatScrollContainer\(\)/);
  assert.match(LIVE_JS_SRC, /function scheduleResumeScrollToBottom\(convId\)/);
  assert.match(LIVE_JS_SRC, /const delays = \[0, 120, 350, 700, 1200\];/);
  assert.match(LIVE_JS_SRC, /scroller\.scrollTop = scroller\.scrollHeight;/);
  assert.match(LIVE_JS_SRC, /window\.addEventListener\?\.\("wheel", onUserInterrupt/);
  assert.match(LIVE_JS_SRC, /window\.addEventListener\?\.\("touchstart", onUserInterrupt/);
  assert.match(LIVE_JS_SRC, /window\.addEventListener\?\.\("pointerdown", onUserInterrupt/);
  assert.match(LIVE_JS_SRC, /window\.addEventListener\?\.\("keydown", onUserKeyInterrupt/);
  assert.match(LIVE_JS_SRC, /if \(nextConvId && convChanged\) \{\s*scheduleResumeScrollToBottom\(nextConvId\);/);
});
