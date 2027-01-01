import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const MAIN_LIVE_JS = path.join(localAppData, "antigravity-patch", "live.js");
const REF_LIVE_JS = path.join(localAppData, "antigravity-patch-antigravity-ref", "live.js");

function assertLiveJsBootstrapsAskUserPolling(filePath, label) {
  if (!fs.existsSync(filePath)) return;
  const src = fs.readFileSync(filePath, "utf8");
  assert.ok(
    src.includes("function ensureAskUserQuestionUi()"),
    `${label} live.js must define ensureAskUserQuestionUi()`,
  );
  assert.ok(
    src.includes("ensureAskUserQuestionUi();"),
    `${label} live.js must invoke ensureAskUserQuestionUi()`,
  );
  assert.ok(
    src.includes("mod.startAskUserPolling?.("),
    `${label} live.js must start ask-user polling via mod.startAskUserPolling`,
  );
  assert.ok(
    !/window\.__agyDiscoveredProxyPort\s*=\s*\d+/.test(src),
    `${label} live.js must not hardcode a stale window.__agyDiscoveredProxyPort literal`,
  );
}

test("deployed MAIN live.js bootstraps ask_user_question polling without hardcoded stale port", () => {
  assertLiveJsBootstrapsAskUserPolling(MAIN_LIVE_JS, "MAIN");
});

test("deployed REF live.js bootstraps ask_user_question polling without hardcoded stale port", () => {
  assertLiveJsBootstrapsAskUserPolling(REF_LIVE_JS, "REF");
});
