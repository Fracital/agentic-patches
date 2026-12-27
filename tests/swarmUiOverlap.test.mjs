import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { EventEmitter } from "node:events";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SWARM_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/swarm.css");
const MAIN_LIVE_PATH = path.join(REPO_ROOT, "patches/antigravity/mainLive.js");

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

test("mainLive.installSwarmIframeCssPatcher injects swarm.css ONLY into plugin:// child iframes containing #board[data-testid='swarm-board'] and keeps sticky headers opaque", async () => {
  const mainLive = require(MAIN_LIVE_PATH);
  assert.equal(typeof mainLive.installSwarmIframeCssPatcher, "function");
  assert.equal(typeof mainLive.injectSwarmCssIntoPluginFrames, "function");

  // Build a real in-memory DOM stub representing the Swarm iframe document
  const injectedStyles = [];
  const swarmDoc = {
    head: {
      appendChild(el) {
        injectedStyles.push(el);
        return el;
      },
    },
    getElementById(id) {
      return injectedStyles.find((s) => s.id === id) || null;
    },
    createElement(tag) {
      return { tagName: tag.toUpperCase(), id: "", textContent: "" };
    },
    querySelector(sel) {
      if (sel === '#board[data-testid="swarm-board"]') {
        return { id: "board", dataset: { testid: "swarm-board" } };
      }
      return null;
    },
  };

  let hubFrameExecCalls = 0;
  let pluginFrameExecCalls = 0;
  const hubMainFrame = {
    url: "https://antigravity.internal/hub",
    async executeJavaScript() {
      hubFrameExecCalls += 1;
      return false;
    },
  };
  const swarmPluginFrame = {
    url: "plugin://swarm-sidecar/index.html",
    async executeJavaScript(code) {
      pluginFrameExecCalls += 1;
      return vm.runInNewContext(code, { document: swarmDoc });
    },
  };
  hubMainFrame.framesInSubtree = [hubMainFrame, swarmPluginFrame];

  const wc = new EventEmitter();
  wc.isDestroyed = () => false;
  wc.mainFrame = hubMainFrame;

  const mockApp = new EventEmitter();
  const mockElectron = {
    app: mockApp,
    webContents: { getAllWebContents: () => [] },
  };

  // Install patcher and simulate Electron creating a Hub webContents with a plugin:// Swarm iframe
  const ok = mainLive.installSwarmIframeCssPatcher(mockElectron, SWARM_CSS_PATH);
  assert.equal(ok, true);
  mockApp.emit("web-contents-created", {}, wc);
  wc.emit("did-frame-finish-load");
  await new Promise((r) => setTimeout(r, 30));

  // Verify Hub main frame was NEVER touched and plugin:// Swarm iframe received <style id="agy-swarm-fix">
  assert.equal(hubFrameExecCalls, 0, "main Hub frame must NOT be executed by Swarm iframe patcher");
  assert.ok(pluginFrameExecCalls >= 1, "plugin:// Swarm iframe must receive executeJavaScript injection");
  assert.equal(injectedStyles.length, 1, "exactly one <style id='agy-swarm-fix'> must be injected (idempotent)");
  assert.equal(injectedStyles[0].id, "agy-swarm-fix");

  // Parse the ACTUAL injected CSS text and verify opaque --sw-bg + sticky positioning are preserved
  const blocks = parseCssBlocks(injectedStyles[0].textContent);
  const darkRoot = blocks.find((b) => b.selectors.includes(':root[data-theme="dark"]'));
  const headerRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .header'));
  const toolbarRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .toolbar'));
  assert.ok(darkRoot && /^#141418\b/i.test(darkRoot.decls["--sw-bg"] || ""), "dark --sw-bg must be opaque #141418");
  assert.equal(headerRule?.decls?.position, "sticky");
  assert.equal(headerRule?.decls?.["z-index"], "10");
  assert.equal(toolbarRule?.decls?.position, "sticky");
  assert.equal(toolbarRule?.decls?.["z-index"], "9");
});
