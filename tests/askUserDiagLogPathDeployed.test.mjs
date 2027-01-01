import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const MAIN_LIVE_JS = path.join(localAppData, "antigravity-patch", "live.js");
const REF_LIVE_JS = path.join(localAppData, "antigravity-patch-antigravity-ref", "live.js");

export function assertDerivedDiagLogPath(src, label) {
  assert.ok(
    src.includes("function resolveAskUserDiagLogPath()"),
    `${label} live.js must define resolveAskUserDiagLogPath()`,
  );
  assert.ok(
    src.includes("const ASK_USER_DIAG_LOG_PATH = resolveAskUserDiagLogPath();"),
    `${label} live.js must assign ASK_USER_DIAG_LOG_PATH via resolveAskUserDiagLogPath()`,
  );
  assert.ok(
    !/antigravity-patch-antigravity-ref[\\/]+ask-user-diagnostics\.log/i.test(src),
    `${label} live.js must not hardcode the REF diagnostics log path`,
  );
  assert.ok(
    !src.includes("54004"),
    `${label} live.js must not contain hardcoded stale proxy port 54004`,
  );
}

test("deployed MAIN live.js uses derived per-machine diagnostics log path without port 54004", () => {
  if (!fs.existsSync(MAIN_LIVE_JS)) return;
  assertDerivedDiagLogPath(fs.readFileSync(MAIN_LIVE_JS, "utf8"), "MAIN");
});

test("deployed REF live.js uses derived per-machine diagnostics log path without port 54004", () => {
  if (!fs.existsSync(REF_LIVE_JS)) return;
  assertDerivedDiagLogPath(fs.readFileSync(REF_LIVE_JS, "utf8"), "REF");
});
