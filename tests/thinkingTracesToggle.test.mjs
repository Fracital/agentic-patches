import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const require = createRequire(import.meta.url);

const liveSrc = fs.readFileSync(path.join(repoRoot, "patches/antigravity/live.js"), "utf8");
const liveCss = fs.readFileSync(path.join(repoRoot, "patches/antigravity/live.css"), "utf8");
const cliSrc = fs.readFileSync(path.join(repoRoot, "bin/agentic-patches.mjs"), "utf8");
const customPatches = require(path.join(repoRoot, "patches/antigravity/customPatches.js"));

test("thinkingTraces mod is registered in DEFAULT_MODS, MOD_DEFINITIONS, customPatches, and CLI", () => {
  assert.match(liveSrc, /^\s*thinkingTraces:\s*true,/m);
  assert.match(liveSrc, /id:\s*"thinkingTraces",\s*\n\s*title:\s*"Show Thinking Traces"/);
  assert.ok(customPatches.__KNOWN_MODS.includes("thinkingTraces"));
  assert.match(cliSrc, /"thinkingTraces"/);
});

test("live.js wires thinking trace visibility toggle and composer button", () => {
  assert.match(liveSrc, /const THINKING_TRACES_STYLE_ID = "agy-mod-thinking-traces-style";/);
  assert.match(liveSrc, /const THINKING_TRACES_BTN_ID = "agy-thinking-traces-toggle";/);
  assert.match(liveSrc, /function applyThinkingTracesModState\(\)/);
  assert.match(liveSrc, /function ensureThinkingTracesToggle\(\)/);
  assert.match(liveSrc, /\[data-testid="thinking-collapsible-trigger"\]/);
  assert.match(liveSrc, /\[data-testid="thinking-collapsible-content"\]/);
  assert.match(liveSrc, /setModEnabled\("thinkingTraces", !isModEnabled\("thinkingTraces"\)\)/);
});

test("live.css defines composer button and hide-thinking-traces rules", () => {
  assert.match(liveCss, /\.agy-thinking-traces-btn/);
  assert.match(liveCss, /html\.agy-hide-thinking-traces/);
  assert.match(liveCss, /\[data-testid="thinking-collapsible-trigger"\]/);
  assert.match(liveCss, /\[data-testid="thinking-collapsible-content"\]/);
});
