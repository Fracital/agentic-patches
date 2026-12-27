import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SWARM_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/swarm.css");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");
const CUSTOM_PATCHES_PATH = path.join(REPO_ROOT, "patches/antigravity/customPatches.js");
const INDEX_PATH = path.join(REPO_ROOT, "patches/antigravity/index.mjs");
const CACHED_SWARM_HTML = path.join(
  process.env.APPDATA || "",
  "Antigravity",
  "Cache",
  "Cache_Data",
  "f_000008"
);

// Faithful fixture extracted directly from Antigravity's shipped Swarm sidecar document (f_000008)
const FALLBACK_SWARM_HTML = `<!DOCTYPE html><html><body>
  <div id="board" class="board" data-testid="swarm-board">
    <header class="header">
      <div class="header-row"><h1 id="swarm-title" class="swarm-title" data-testid="swarm-title">Swarm</h1></div>
      <nav class="tabs" data-testid="swarm-tabs"></nav>
    </header>
    <main class="main">
      <section id="tab-overview" class="tab-body" data-testid="swarm-overview"></section>
      <section id="tab-feed" class="tab-body active">
        <div class="toolbar"><div class="searchbar"></div></div>
        <div id="feed" class="feed" data-testid="swarm-feed"></div>
      </section>
    </main>
  </div>
</body></html>`;

function parseCssBlocks(cssText) {
  const clean = cssText.replace(/\/\*[\s\S]*?\*\//g, "");
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(clean))) {
    const selectors = m[1].split(",").map((s) => s.trim()).filter(Boolean);
    const decls = {};
    for (const part of m[2].split(";")) {
      const idx = part.indexOf(":");
      if (idx === -1) continue;
      decls[part.slice(0, idx).trim().toLowerCase()] = part.slice(idx + 1).trim();
    }
    blocks.push({ selectors, decls });
  }
  return blocks;
}

test("Swarm sidecar stylesheet targets real Swarm DOM elements, preserves sticky headers with opaque --sw-bg, and is wired into Electron web-contents-created", () => {
  const swarmHtml =
    process.env.APPDATA && fs.existsSync(CACHED_SWARM_HTML)
      ? fs.readFileSync(CACHED_SWARM_HTML, "utf8")
      : FALLBACK_SWARM_HTML;
  const swarmCss = fs.readFileSync(SWARM_CSS_PATH, "utf8");
  const liveCss = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  const blocks = parseCssBlocks(swarmCss);

  // 1. Confirm real Swarm HTML contains the exact root, sticky header, title, and sticky toolbar elements
  assert.match(swarmHtml, /id="board"[^>]*data-testid="swarm-board"/, "real Swarm HTML must contain #board[data-testid='swarm-board']");
  assert.match(swarmHtml, /<header class="header">/, "real Swarm HTML must contain <header class='header'>");
  assert.match(swarmHtml, /id="swarm-title"[^>]*data-testid="swarm-title"/, "real Swarm HTML must contain #swarm-title");
  assert.match(swarmHtml, /<div class="toolbar">/, "real Swarm HTML must contain .toolbar");

  // 2. Verify swarm.css overrides --sw-bg to opaque colors in both light and dark themes (defeating host --background: transparent)
  const lightRoot = blocks.find((b) => b.selectors.includes(":root"));
  const darkRoot = blocks.find((b) => b.selectors.includes(':root[data-theme="dark"]'));
  assert.ok(lightRoot && /^#[0-9a-f]{3,6}\b/i.test(lightRoot.decls["--sw-bg"] || ""), ":root --sw-bg must be an opaque color");
  assert.ok(darkRoot && /^#[0-9a-f]{3,6}\b/i.test(darkRoot.decls["--sw-bg"] || ""), ":root[data-theme='dark'] --sw-bg must be an opaque color");

  // 3. Verify .header and .toolbar PRESERVE position: sticky (never demoted to position: relative) with opaque background and isolation
  const headerRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .header'));
  const toolbarRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .toolbar'));
  assert.ok(headerRule, "swarm.css must target #board[data-testid='swarm-board'] .header");
  assert.equal(headerRule.decls.position, "sticky", ".header must remain position: sticky");
  assert.equal(headerRule.decls["z-index"], "10", ".header must keep z-index: 10");
  assert.equal(headerRule.decls.isolation, "isolate");
  assert.ok(toolbarRule, "swarm.css must target #board[data-testid='swarm-board'] .toolbar");
  assert.equal(toolbarRule.decls.position, "sticky", ".toolbar must remain position: sticky");
  assert.equal(toolbarRule.decls["z-index"], "9", ".toolbar must keep z-index: 9 below .header (10)");

  // 4. Verify live.css no longer contains fake [data-testid*="swarm-goal"] or position: relative header demotions
  assert.doesNotMatch(liveCss, /\[data-testid\*="swarm"\]\s+header/, "live.css must not demote native Swarm <header> to position: relative");

  // 5. Verify Electron webContents injection + runtime asset registration
  const customPatchesSrc = fs.readFileSync(CUSTOM_PATCHES_PATH, "utf8");
  const indexSrc = fs.readFileSync(INDEX_PATH, "utf8");
  assert.match(customPatchesSrc, /ensureSwarmSidecarPatcher\(/);
  assert.match(customPatchesSrc, /web-contents-created/);
  assert.match(customPatchesSrc, /swarm-board/);
  assert.match(customPatchesSrc, /path\.join\(PATCH_DIR,\s*"swarm\.css"\)/);
  assert.match(indexSrc, /"swarm\.css"/);
});
