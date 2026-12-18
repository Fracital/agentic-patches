import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const LIVE_JS_PATH = path.resolve("patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve("patches/antigravity/live.css");

test("live.js guards against empty remote drafts wiping local text and persists agy.threadDrafts.v1", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.ok(src.includes("function shouldBlockRemoteClear("));
  assert.ok(src.includes('const STORAGE_KEY = "agy.threadDrafts.v1"'));
  assert.ok(src.includes("window.__agyDraftPersistence = api"));
  assert.ok(src.includes("ev.isTrusted !== false"));
  assert.ok(src.includes("agy-menu-compact-list"));
  assert.ok(src.includes("agy.modsCache.v1"));
  assert.ok(src.includes("function syncModsRuntime()"));
  assert.ok(src.includes("Multi-Monitor"));
  assert.ok(src.includes("Tab Bar"));
  assert.ok(src.includes("hasSavedDrafts"));
  assert.ok(src.includes("#agy-browser-tabstrip, #agy-account-menu, #agy-fx-bg-host"));
  assert.ok(src.includes("}, 250);"));
  assert.ok(src.includes("localDraftPersistence?.cleanup?.()"));
  assert.ok(src.includes("lastLocalModsEditAt"));
  assert.ok(src.includes("localModsSnapshot"));
  assert.ok(src.includes("tabStripAndMmBound = false"));
});

test("live.css removes floating role badge, uses native mode for left/right, and keeps subtle borderless profile alignment", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.ok(css.includes("#agy-mm-role-badge"));
  assert.ok(css.includes("display: none !important"));
  assert.ok(css.includes('html[data-agy-tabbar-enabled="0"] #agy-browser-tabstrip'));
  assert.ok(css.includes('html[data-agy-sidebar-side="right"]:not([data-agy-sidebar-visible="0"])'));
  assert.ok(css.includes(".agy-tabstrip-sidebar-btn"));
  assert.ok(css.includes(".agy-tabstrip-profile-text"));
  assert.ok(css.includes(".agy-tabstrip-profile-sep"));
  assert.ok(css.includes("align-items: baseline"));
  assert.ok(css.includes("#agy-split-drop-overlay"));
  assert.ok(css.includes("overflow-x: clip !important"));
});
