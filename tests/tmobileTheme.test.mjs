import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const themePresets = require("../patches/antigravity/themePresets.js");

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("tmobile-card preset has obsidian/magenta/platinum tokens, recommendedBg, and WCAG AA contrast", () => {
  const preset = themePresets.resolvePreset("tmobile-card");
  assert.equal(preset.name, "tmobile-card");
  assert.equal(preset.bg, "#05000a");
  assert.equal(preset.accent, "#d6006c");
  assert.equal(preset.fg, "#ececef");
  assert.equal(preset.recommendedBg, "tmobile-velvet");
  assert.equal(preset.light, false);
  for (const surface of [preset.bg, preset.sidebar, preset.card, preset.composerBg]) {
    const ratio = themePresets.contrastRatio(preset.fg, surface);
    assert.ok(ratio >= 4.5, `expected contrast >= 4.5 on ${surface}, got ${ratio.toFixed(2)}`);
  }
});

test("backgrounds.js defines tmobile-velvet in OPTIONS, GLSL SHADERS, and WGSL_SHADERS", () => {
  const bgSrc = fs.readFileSync(path.join(ROOT, "patches/antigravity/backgrounds.js"), "utf8");
  assert.ok(bgSrc.includes('id: "tmobile-velvet"'));
  const glslIdx = bgSrc.indexOf("const SHADERS = {");
  const wgslIdx = bgSrc.indexOf("const WGSL_SHADERS = {");
  assert.ok(glslIdx >= 0 && wgslIdx > glslIdx);
  const glslSection = bgSrc.slice(glslIdx, wgslIdx);
  const wgslSection = bgSrc.slice(wgslIdx);
  assert.ok(glslSection.includes('"tmobile-velvet": `${FRAG_HEADER}'));
  assert.ok(wgslSection.includes('"tmobile-velvet": `${WGSL_HEADER}'));
});

test("live.js has tmobile-velvet preview gradient and activates preset.recommendedBg on click", () => {
  const liveSrc = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.js"), "utf8");
  assert.ok(liveSrc.includes('"tmobile-velvet":'));
  assert.ok(liveSrc.includes("if (preset.recommendedBg)"));
});
