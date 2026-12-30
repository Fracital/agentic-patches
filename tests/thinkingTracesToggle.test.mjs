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
const remoteSyncSrc = fs.readFileSync(path.join(repoRoot, "patches/antigravity/remoteSyncHub.js"), "utf8");
const tabStripSrc = fs.readFileSync(path.join(repoRoot, "patches/antigravity/tabStrip.js"), "utf8");
const customPatches = require(path.join(repoRoot, "patches/antigravity/customPatches.js"));

test("invented thinkingTraces mod is removed everywhere and stale hide state is cleared", () => {
  assert.doesNotMatch(liveSrc, /^\s*thinkingTraces:\s*(?:true|false),/m);
  assert.doesNotMatch(liveSrc, /id:\s*"thinkingTraces"/);
  assert.doesNotMatch(liveSrc, /function applyThinkingTracesModState\(\)/);
  assert.match(liveSrc, /function clearStaleThinkingTracesHide\(\)/);
  assert.ok(!customPatches.__KNOWN_MODS.includes("thinkingTraces"));
  assert.doesNotMatch(cliSrc, /"thinkingTraces"/);
  assert.doesNotMatch(liveCss, /html\.agy-hide-thinking-traces/);
});

test("Surface Backgrounds tabs do not render invented agy-surf-dot spans or styles", () => {
  assert.doesNotMatch(liveSrc, /agy-surf-dot/);
  assert.doesNotMatch(liveCss, /\.agy-surf-dot/);
});

test("SSH: devbox button and wrapper are never left hidden by native settings hiding", () => {
  assert.match(
    liveSrc,
    /if \(el\.dataset\?\.agyRole === "ssh-pill" \|\| \/\^ssh:\\s\*\\S\+\/i\.test\(rawTxt\)\)/
  );
  assert.match(
    liveSrc,
    /wrap\.removeAttribute\("data-agy-hidden-native-settings-wrap"\)/
  );
  assert.match(
    liveCss,
    /\[data-agy-hidden-native-settings-wrap="1"\]:not\(:has\(\[data-agy-role="ssh-pill"\]\)\)/
  );
});

test("remoteSyncHub syncs tabStrip/sidebarOrder keys and broadcasts account SSE on mutations", () => {
  assert.match(remoteSyncSrc, /"agy\.tabStrip\.v1"/);
  assert.match(remoteSyncSrc, /"agy\.sidebarOrder\.v1"/);
  assert.match(remoteSyncSrc, /const broadcastCurrentAccount = \(\) =>/);
  assert.match(remoteSyncSrc, /if \(method === "POST"\) \{\s*broadcastCurrentAccount\(\);\s*\}/);
});

test("tabStrip stamps updatedAt and applies agy:tabstrip-config-sync without feedback loops", () => {
  assert.match(tabStripSrc, /updatedAt:\s*Date\.now\(\)/);
  assert.match(tabStripSrc, /window\.addEventListener\("agy:tabstrip-config-sync",\s*onConfigTabStripSync\)/);
  assert.match(tabStripSrc, /commitState\(incoming,\s*\{\s*persist:\s*false,\s*notify:\s*false\s*\}\)/);
});
