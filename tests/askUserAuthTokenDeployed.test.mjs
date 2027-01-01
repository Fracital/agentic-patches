import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const MAIN_CUSTOM_PATCHES = path.join(localAppData, "antigravity-patch", "customPatches.js");
const REF_CUSTOM_PATCHES = path.join(localAppData, "antigravity-patch-antigravity-ref", "customPatches.js");
const MAIN_APP_ASAR = path.join(localAppData, "Programs", "antigravity", "resources", "app.asar");

function readAsarEntryText(asarPath, relPath) {
  const raw = fs.readFileSync(asarPath);
  const headerSize = raw.readUInt32LE(12);
  const header = JSON.parse(raw.subarray(16, 16 + headerSize).toString("utf8"));
  const dataOffset = 8 + raw.readUInt32LE(4);
  const parts = relPath.split("/");
  let node = header;
  for (const part of parts) {
    node = node?.files?.[part];
    if (!node) return null;
  }
  if (node.unpacked || "link" in node) return null;
  const off = dataOffset + Number(node.offset);
  return raw.subarray(off, off + Number(node.size)).toString("utf8");
}

function assertAskUserAuthTokenInjectedSource(src, label) {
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

function assertAskUserAuthTokenInjected(filePath, label) {
  if (!fs.existsSync(filePath)) return;
  assertAskUserAuthTokenInjectedSource(fs.readFileSync(filePath, "utf8"), label);
}

test("deployed MAIN customPatches.js injects x-agy-ask-user-token for /_agy/ask-user IPC calls", () => {
  assertAskUserAuthTokenInjected(MAIN_CUSTOM_PATCHES, "MAIN");
});

test("deployed MAIN app.asar dist/customPatches.js injects x-agy-ask-user-token for /_agy/ask-user IPC calls", () => {
  if (!fs.existsSync(MAIN_APP_ASAR)) return;
  const src = readAsarEntryText(MAIN_APP_ASAR, "dist/customPatches.js");
  assert.ok(src !== null, "MAIN app.asar must contain dist/customPatches.js");
  assertAskUserAuthTokenInjectedSource(src, "MAIN app.asar dist/");
  assert.ok(
    src.includes("__agySupportsAskUserAuth = true"),
    "MAIN app.asar dist/customPatches.js must advertise __agySupportsAskUserAuth = true",
  );
});

test("deployed REF customPatches.js injects x-agy-ask-user-token for /_agy/ask-user IPC calls", () => {
  assertAskUserAuthTokenInjected(REF_CUSTOM_PATCHES, "REF");
});
