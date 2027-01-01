import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const MAIN_CUSTOM_PATCHES = path.join(localAppData, "antigravity-patch", "customPatches.js");
const REF_CUSTOM_PATCHES = path.join(localAppData, "antigravity-patch-antigravity-ref", "customPatches.js");

function assertAskUserAuthTokenInjected(filePath, label) {
  if (!fs.existsSync(filePath)) return;
  const src = fs.readFileSync(filePath, "utf8");
  assert.ok(
    src.includes('if (provider === "__agy_proxy_api__")'),
    `${label} customPatches.js must handle __agy_proxy_api__`,
  );
  assert.ok(
    src.includes('apiPath === "/_agy/ask-user" || apiPath.startsWith("/_agy/ask-user/")'),
    `${label} customPatches.js must detect /_agy/ask-user requests`,
  );
  assert.ok(
    src.includes('extraHeaders["x-agy-ask-user-token"] = mgr.askUserAuthToken;'),
    `${label} customPatches.js must inject x-agy-ask-user-token header for /_agy/ask-user IPC requests`,
  );
}

test("deployed MAIN customPatches.js injects x-agy-ask-user-token for /_agy/ask-user IPC calls", () => {
  assertAskUserAuthTokenInjected(MAIN_CUSTOM_PATCHES, "MAIN");
});

test("deployed REF customPatches.js injects x-agy-ask-user-token for /_agy/ask-user IPC calls", () => {
  assertAskUserAuthTokenInjected(REF_CUSTOM_PATCHES, "REF");
});
