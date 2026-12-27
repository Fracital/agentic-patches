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

  // Build a real in-memory DOM stub representing the Swarm iframe document (including runtime hive.js .o2-card)
  const injectedStyles = [];
  const o2CardEl = { tagName: "DIV", className: "o2-card" };
  const hiveEl = { tagName: "DIV", id: "hive", children: [o2CardEl] };
  const boardEl = { tagName: "DIV", id: "board", dataset: { testid: "swarm-board" }, children: [hiveEl] };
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
      if (sel === '#board[data-testid="swarm-board"]') return boardEl;
      if (sel === '#board[data-testid="swarm-board"] .o2-card') {
        return boardEl.children.flatMap((c) => c.children || []).find((el) => el.className === "o2-card") || null;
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

  // Parse the ACTUAL injected CSS text and verify opaque --sw-bg, --sw-card (.o2-card), and sticky positioning are preserved
  const blocks = parseCssBlocks(injectedStyles[0].textContent);
  const darkRoot = blocks.find((b) => b.selectors.includes(':root[data-theme="dark"]'));
  const headerRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .header'));
  const toolbarRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .toolbar'));
  const o2CardRule = blocks.find((b) => b.selectors.includes('#board[data-testid="swarm-board"] .o2-card'));
  assert.ok(darkRoot && /^#141418\b/i.test(darkRoot.decls["--sw-bg"] || ""), "dark --sw-bg must be opaque #141418");
  assert.ok(darkRoot && /^#1b1c22\b/i.test(darkRoot.decls["--sw-card"] || ""), "dark --sw-card must be opaque #1b1c22");
  assert.ok(swarmDoc.querySelector('#board[data-testid="swarm-board"] .o2-card') === o2CardEl, "runtime #board > #hive > .o2-card element must exist and match selector");
  assert.ok(o2CardRule && o2CardRule.decls.background?.includes("var(--sw-card)"), "#board[data-testid='swarm-board'] .o2-card must bind opaque --sw-card");
  assert.equal(headerRule?.decls?.position, "sticky");
  assert.equal(headerRule?.decls?.["z-index"], "10");
  assert.equal(toolbarRule?.decls?.position, "sticky");
  assert.equal(toolbarRule?.decls?.["z-index"], "9");
});

test("live.js sidecar opaque theme-change re-assert recovers after a late Hub transparent theme-change post, and dead ensureSwarmSidecarPatcher is removed from customPatches.js", () => {
  const liveSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  const customPatchesSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/customPatches.js"), "utf8");

  // 1. Dead web-contents-created swarm injector must be removed from customPatches.js
  assert.doesNotMatch(customPatchesSrc, /ensureSwarmSidecarPatcher/, "dead ensureSwarmSidecarPatcher must not remain in customPatches.js");

  // 2. Extract and run postOpaqueThemeToSidecarIframe + syncAllSidecarIframesOpaqueTheme against a simulated late Hub transparent post
  const fnMatch = liveSrc.match(/let sidecarThemeSyncBound = false;[\s\S]*?return count;\n  \}/);
  assert.ok(fnMatch, "sidecar opaque theme sync block must exist in live.js");

  const sidecarVars = new Map();
  const applySidecarThemeChange = (msg) => {
    if (msg?.type === "theme-change" && msg?.payload?.cssVariables) {
      for (const [k, v] of Object.entries(msg.payload.cssVariables)) {
        sidecarVars.set(k, v);
      }
    }
  };
  const loadListeners = [];
  const scheduledTimeouts = [];
  const scheduledIntervals = [];
  const fakeIframe = {
    contentWindow: { postMessage: (msg) => applySidecarThemeChange(msg) },
    addEventListener(ev, fn) { if (ev === "load") loadListeners.push(fn); },
  };
  const fakeDoc = {
    documentElement: { classList: { contains: (c) => c === "agy-bg-active" } },
    querySelectorAll: (sel) => (sel === 'iframe[data-testid="sidecar-iframe"]' ? [fakeIframe] : []),
  };
  const sandbox = {
    document: fakeDoc,
    requestAnimationFrame: (fn) => fn(),
    setTimeout: (fn, ms) => { scheduledTimeouts.push({ fn, ms }); return scheduledTimeouts.length; },
    setInterval: (fn, ms) => { scheduledIntervals.push({ fn, ms }); return { unref() {} }; },
    clearInterval() {},
  };
  vm.runInNewContext(`${fnMatch[0]}\nthis.sync = syncAllSidecarIframesOpaqueTheme;`, sandbox);

  sandbox.sync();
  assert.equal(sidecarVars.get("--background"), "#141418");
  assert.ok(loadListeners.length === 1);
  loadListeners[0]();
  assert.ok(scheduledTimeouts.some((t) => t.ms >= 450), "must schedule delayed retry ladder");
  assert.ok(scheduledIntervals.length === 1 && scheduledIntervals[0].ms === 2000, "must schedule 2s re-assert while sidecar is mounted");

  // Simulate late Hub transparent theme-change overwriting --background AFTER initial load
  applySidecarThemeChange({ type: "theme-change", payload: { cssVariables: { "--background": "transparent", "--accent": "#7c3aed" } } });
  assert.equal(sidecarVars.get("--background"), "transparent");

  // Re-assert timer fires -> restores opaque #141418 while preserving --accent
  scheduledIntervals[0].fn();
  assert.equal(sidecarVars.get("--background"), "#141418", "re-assert must restore opaque --background after late Hub post");
  assert.equal(sidecarVars.get("--accent"), "#7c3aed", "partial payload must preserve all other Hub theme variables");
});
