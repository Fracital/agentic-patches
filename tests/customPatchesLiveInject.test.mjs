import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

function createFakeHubContents(initialUrl = "") {
  const listeners = new Map();
  let currentUrl = initialUrl;
  let loading = false;
  const insertedCss = [];
  const executedJs = [];
  let insertCssImpl = async (css) => {
    insertedCss.push(css);
    return `css-${insertedCss.length}`;
  };
  let executeJsImpl = async (js) => {
    executedJs.push(js);
  };

  return {
    session: null,
    isDestroyed: () => false,
    isLoadingMainFrame: () => loading,
    getURL: () => currentUrl,
    setURL(nextUrl) {
      currentUrl = nextUrl;
    },
    setLoading(flag) {
      loading = flag;
    },
    setInsertCssImpl(fn) {
      insertCssImpl = fn;
    },
    setExecuteJsImpl(fn) {
      executeJsImpl = fn;
    },
    insertedCss,
    executedJs,
    insertCSS: (css) => insertCssImpl(css),
    removeInsertedCSS: async () => undefined,
    executeJavaScript: (js, userGesture) => executeJsImpl(js, userGesture),
    send: () => undefined,
    on(event, fn) {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    },
    once(event, fn) {
      const wrapped = (...args) => {
        this.off(event, wrapped);
        fn(...args);
      };
      this.on(event, wrapped);
    },
    off(event, fn) {
      const list = listeners.get(event) || [];
      listeners.set(
        event,
        list.filter((item) => item !== fn)
      );
    },
    emit(event, ...args) {
      for (const fn of [...(listeners.get(event) || [])]) {
        fn(...args);
      }
    },
  };
}

function createFakeWindow() {
  const listeners = new Map();
  return {
    isDestroyed: () => false,
    isVisible: () => true,
    isMinimized: () => false,
    isFocused: () => true,
    on(event, fn) {
      const list = listeners.get(event) || [];
      list.push(fn);
      listeners.set(event, list);
    },
    once(event, fn) {
      const wrapped = (...args) => {
        this.off(event, wrapped);
        fn(...args);
      };
      this.on(event, wrapped);
    },
    off(event, fn) {
      const list = listeners.get(event) || [];
      listeners.set(
        event,
        list.filter((item) => item !== fn)
      );
    },
    emit(event, ...args) {
      for (const fn of [...(listeners.get(event) || [])]) {
        fn(...args);
      }
    },
  };
}

test("isPatchableHubUrl rejects empty, about:blank, and data URLs and accepts http/https", () => {
  const require = createRequire(import.meta.url);
  const cpPath = path.join(repoRoot, "patches", "antigravity", "customPatches.js");
  const customPatches = require(cpPath);

  assert.equal(customPatches.__testIsPatchableHubUrl(""), false);
  assert.equal(customPatches.__testIsPatchableHubUrl("about:blank"), false);
  assert.equal(customPatches.__testIsPatchableHubUrl("data:text/html,hi"), false);
  assert.equal(customPatches.__testIsPatchableHubUrl("http://127.0.0.1:37863/"), true);
  assert.equal(customPatches.__testIsPatchableHubUrl("https://example.com/"), true);
});

test("attachHubPatches skips unnavigated blank WebContents and recovers after a hung navigation", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-custom-patches-test-"));
  const prevPatchDir = process.env.AGY_PATCH_DIR;
  const prevStateDir = process.env.AGY_STATE_DIR;
  const prevAcctStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  process.env.AGY_PATCH_DIR = tmpDir;
  process.env.AGY_STATE_DIR = tmpDir;
  process.env.AGY_ACCOUNT_STATE_DIR = tmpDir;
  fs.writeFileSync(path.join(tmpDir, "live.css"), "body { color: hotpink; }\n", "utf8");
  fs.writeFileSync(path.join(tmpDir, "live.js"), "window.__agyTestLoaded = true;\n", "utf8");

  const require = createRequire(import.meta.url);
  const cpPath = path.join(repoRoot, "patches", "antigravity", "customPatches.js");
  const apPath = path.join(repoRoot, "patches", "antigravity", "accountProxy.js");
  const rshPath = path.join(repoRoot, "patches", "antigravity", "remoteSyncHub.js");
  const mmPath = path.join(repoRoot, "patches", "antigravity", "multiMonitor.js");
  const mlPath = path.join(repoRoot, "patches", "antigravity", "mainLive.js");
  const prevAp = require.cache[apPath];
  const prevRsh = require.cache[rshPath];
  const prevMm = require.cache[mmPath];
  const prevMl = require.cache[mlPath];
  // Stub the patch dir copies too, since customPatches prefers PATCH_DIR when present.
  const stubbedTmpPaths = [];
  for (const name of ["accountProxy.js", "remoteSyncHub.js", "multiMonitor.js", "mainLive.js"]) {
    const p = path.join(tmpDir, name);
    fs.writeFileSync(p, "module.exports = {};\n", "utf8");
    stubbedTmpPaths.push(p);
  }
  const fakeMgr = {
    started: true,
    cloudCodePort: 44257,
    ensureStarted: async () => {},
    getAgenticConfig: () => ({}),
    setRemoteSyncClient: () => {},
    onStateChange: () => () => {},
    on: () => {},
  };
  for (const p of [apPath, path.join(tmpDir, "accountProxy.js")]) {
    require.cache[p] = {
      id: p,
      filename: p,
      loaded: true,
      exports: { getManager: () => fakeMgr },
    };
  }
  for (const p of [rshPath, path.join(tmpDir, "remoteSyncHub.js")]) {
    require.cache[p] = {
      id: p,
      filename: p,
      loaded: true,
      exports: {
        resolveStateDir: () => tmpDir,
        RemoteSyncHubServer: class {
          async start() {}
          broadcastAccount() {}
          updateProxyPort() {}
        },
      },
    };
  }
  for (const p of [mmPath, path.join(tmpDir, "multiMonitor.js")]) {
    require.cache[p] = {
      id: p,
      filename: p,
      loaded: true,
      exports: { MultiMonitorController: class { init() {} attachWindow() {} detachWindow() {} getState() { return {}; } } },
    };
  }
  for (const p of [mlPath, path.join(tmpDir, "mainLive.js")]) {
    require.cache[p] = {
      id: p,
      filename: p,
      loaded: true,
      exports: {},
    };
  }
  delete require.cache[require.resolve(cpPath)];
  const customPatches = require(cpPath);

  const win = createFakeWindow();
  const hubContents = createFakeHubContents("");

  try {
    customPatches.attachHubPatches(win, hubContents);
    await new Promise((r) => setTimeout(r, 30));

    // Must not inject live.css or live.js into an unnavigated empty WebContents before loadHubWindowUrl runs.
    assert.equal(hubContents.insertedCss.length, 0);
    assert.equal(hubContents.executedJs.some((s) => s.includes("__agyTestLoaded")), false);

    // Simulate a first navigation whose insertCSS hangs indefinitely (e.g., cancelled mid-navigation).
    hubContents.setInsertCssImpl(() => new Promise(() => {}));
    hubContents.setURL("http://127.0.0.1:41234/");
    hubContents.emit("did-start-navigation", {}, "http://127.0.0.1:41234/", false, true);
    hubContents.emit("dom-ready");
    await new Promise((r) => setTimeout(r, 30));

    // A subsequent main-frame navigation must reset applyChain so later loads are not wedged.
    hubContents.setInsertCssImpl(async (css) => {
      hubContents.insertedCss.push(css);
      return `css-${hubContents.insertedCss.length}`;
    });
    hubContents.setURL("http://127.0.0.1:41234/c/thread-1");
    hubContents.emit("did-start-navigation", {}, "http://127.0.0.1:41234/c/thread-1", false, true);
    hubContents.emit("dom-ready");
    await new Promise((r) => setTimeout(r, 80));

    assert.equal(hubContents.insertedCss.length, 1);
    assert.equal(hubContents.executedJs.some((s) => s.includes("__agyTestLoaded")), true);
  } finally {
    win.emit("closed");
    delete require.cache[require.resolve(cpPath)];
    if (prevAp) require.cache[apPath] = prevAp;
    else delete require.cache[apPath];
    if (prevRsh) require.cache[rshPath] = prevRsh;
    else delete require.cache[rshPath];
    if (prevMm) require.cache[mmPath] = prevMm;
    else delete require.cache[mmPath];
    if (prevMl) require.cache[mlPath] = prevMl;
    else delete require.cache[mlPath];
    if (prevPatchDir === undefined) delete process.env.AGY_PATCH_DIR;
    else process.env.AGY_PATCH_DIR = prevPatchDir;
    if (prevStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateDir;
    if (prevAcctStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevAcctStateDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
