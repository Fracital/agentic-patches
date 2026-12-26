import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const BG_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../patches/antigravity/backgrounds.js"
);
const src = fs.readFileSync(BG_PATH, "utf8");

test("DEFAULT_CONFIG.pauseOnBlur defaults to false and sanitizeConfig respects explicit true only", () => {
  assert.match(src, /pauseOnBlur:\s*false,/);
  assert.match(src, /pauseOnBlur:\s*src\.pauseOnBlur === true,/);
});

test("isPaused does not freeze shaders on prefersReducedMotion", () => {
  const start = src.indexOf("function isPaused()");
  const end = src.indexOf("function pauseFor(");
  assert.ok(start >= 0 && end > start);
  const body = src.slice(start, end);
  assert.ok(!body.includes("prefersReducedMotion"));
});

test("syncPointerListener attaches for custom wallpapers too and onPointerMove recovers stale blur", () => {
  const syncStart = src.indexOf("function syncPointerListener()");
  const syncEnd = src.indexOf("function clearWorkerReadyTimer()");
  assert.ok(syncStart >= 0 && syncEnd > syncStart);
  const syncBody = src.slice(syncStart, syncEnd);
  assert.ok(!syncBody.includes('opt.shader !== "wallpaper"'));

  const moveStart = src.indexOf("function onPointerMove(ev)");
  assert.ok(moveStart >= 0 && syncStart > moveStart);
  const moveBody = src.slice(moveStart, syncStart);
  assert.ok(moveBody.includes("if (!windowFocused && !document.hidden)"));
  assert.ok(moveBody.includes("windowFocused = true;"));
  assert.ok(src.includes("function applyWallpaperParallax()"));
});
