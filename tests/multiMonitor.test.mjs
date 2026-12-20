import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { patchPreloadJs } from "../core/asar.mjs";
import { syncRuntimePatchDir } from "../patches/antigravity/index.mjs";

const require = createRequire(import.meta.url);
const {
  DEFAULT_MULTI_MONITOR_CONFIG,
  sanitizeMultiMonitorConfig,
  parseHubUrlConversations,
  buildHubUrlForConversations,
  computeMonitorWindowBounds,
  partitionConversations,
  MultiMonitorController,
} = require("../patches/antigravity/multiMonitor.js");

function makeFakeWebContents(initialUrl = "http://127.0.0.1:4321/") {
  const wc = new EventEmitter();
  let url = initialUrl;
  wc.sent = [];
  wc.destroyed = false;
  wc.getURL = () => url;
  wc.setURL = (next) => {
    url = next;
  };
  wc.isDestroyed = () => wc.destroyed;
  wc.send = (channel, payload) => {
    wc.sent.push({ channel, payload });
  };
  return wc;
}

function makeFakeWindow(initialBounds = { x: 100, y: 120, width: 1000, height: 700 }, initialUrl = "http://127.0.0.1:4321/") {
  const win = new EventEmitter();
  const wc = makeFakeWebContents(initialUrl);
  let bounds = { ...initialBounds };
  let maximized = false;
  win.webContents = wc;
  win.destroyed = false;
  win.boundsHistory = [];
  win.forbiddenCalls = [];
  win.unmaximizedCount = 0;
  win.maximizedCount = 0;
  win.isDestroyed = () => win.destroyed;
  win.isMaximized = () => maximized;
  win.setMaximized = (val) => {
    maximized = Boolean(val);
  };
  win.maximize = () => {
    maximized = true;
    win.maximizedCount += 1;
  };
  win.unmaximize = () => {
    maximized = false;
    win.unmaximizedCount += 1;
  };
  win.getBounds = () => ({ ...bounds });
  win.setBounds = (next) => {
    bounds = { ...next };
    win.boundsHistory.push({ ...next });
  };
  win.setAlwaysOnTop = (...args) => win.forbiddenCalls.push(["setAlwaysOnTop", args]);
  win.setFullScreen = (...args) => win.forbiddenCalls.push(["setFullScreen", args]);
  win.setKiosk = (...args) => win.forbiddenCalls.push(["setKiosk", args]);
  win.destroy = () => {
    win.destroyed = true;
    wc.destroyed = true;
    win.emit("closed");
    wc.emit("destroyed");
  };
  return win;
}

function makeFakeElectron(displays) {
  const screen = new EventEmitter();
  let list = displays;
  screen.getAllDisplays = () => list;
  screen.getPrimaryDisplay = () => list.find((d) => d.isPrimary) || list[0];
  screen.setDisplays = (next) => {
    list = next;
  };
  return { screen };
}

test("sanitizeMultiMonitorConfig applies defaults and clamps all numeric and enum fields", () => {
  const def = sanitizeMultiMonitorConfig({});
  assert.deepEqual(def, DEFAULT_MULTI_MONITOR_CONFIG);

  const clampedLow = sanitizeMultiMonitorConfig({
    enabled: "yes",
    workflowMode: "bogus-mode",
    activeMonitor: "tertiary",
    splitRatio: 0.05,
    idleDemoteDelaySec: -20,
    maxPanesPerMonitor: -5,
    windowMarginPx: -10,
    primaryDisplayId: "",
    secondaryDisplayId: 2,
    rearrangeOnChat: false,
  });
  assert.equal(clampedLow.enabled, false);
  assert.equal(clampedLow.workflowMode, "even-split");
  assert.equal(clampedLow.activeMonitor, "primary");
  assert.equal(clampedLow.splitRatio, 0.25);
  assert.equal(clampedLow.idleDemoteDelaySec, 0);
  assert.equal(clampedLow.maxPanesPerMonitor, 0);
  assert.equal(clampedLow.windowMarginPx, 0);
  assert.equal(clampedLow.primaryDisplayId, null);
  assert.equal(clampedLow.secondaryDisplayId, 2);
  assert.equal(clampedLow.rearrangeOnChat, false);

  const clampedHigh = sanitizeMultiMonitorConfig({
    workflowMode: "custom-ratio",
    activeMonitor: "secondary",
    splitRatio: 0.99,
    idleDemoteDelaySec: 9999,
    maxPanesPerMonitor: 4.9,
    windowMarginPx: 120,
    primaryDisplayId: "disp-a",
  });
  assert.equal(clampedHigh.workflowMode, "custom-ratio");
  assert.equal(clampedHigh.activeMonitor, "secondary");
  assert.equal(clampedHigh.splitRatio, 0.75);
  assert.equal(clampedHigh.idleDemoteDelaySec, 600);
  assert.equal(clampedHigh.maxPanesPerMonitor, 4);
  assert.equal(clampedHigh.windowMarginPx, 32);
  assert.equal(clampedHigh.primaryDisplayId, "disp-a");
});

test("parseHubUrlConversations and buildHubUrlForConversations handle deduping, encoding, and focused param", () => {
  assert.deepEqual(
    parseHubUrlConversations("http://127.0.0.1:4321/c/c1+c2+_new+c1+_new+c3?focused=c2"),
    { ids: ["c1", "c2", "_new", "c3"], focusedId: "c2" }
  );

  assert.deepEqual(
    parseHubUrlConversations("/c/alpha%201+beta/?focused=missing"),
    { ids: ["alpha 1", "beta"], focusedId: null }
  );

  assert.deepEqual(parseHubUrlConversations("/"), { ids: [], focusedId: null });
  assert.deepEqual(parseHubUrlConversations(""), { ids: [], focusedId: null });

  assert.equal(
    buildHubUrlForConversations("http://127.0.0.1:4321/", ["c1", "c2", "c1"], "c2"),
    "http://127.0.0.1:4321/c/c1+c2?focused=c2"
  );
  assert.equal(
    buildHubUrlForConversations("http://127.0.0.1:4321", ["c1", "c2"], "not-present"),
    "http://127.0.0.1:4321/c/c1+c2"
  );
  assert.equal(
    buildHubUrlForConversations("http://127.0.0.1:4321", [], "c1"),
    "http://127.0.0.1:4321/"
  );
});

test("computeMonitorWindowBounds handles dual monitors, taskbar awareness, margins, and single-monitor split", () => {
  const displays = [
    {
      id: 1,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 28, width: 1920, height: 1012 },
    },
    {
      id: 2,
      isPrimary: false,
      bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
      workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
    },
  ];

  const dualWorkArea = computeMonitorWindowBounds(displays, {
    taskbarAware: true,
    windowMarginPx: 8,
  });
  assert.equal(dualWorkArea.singleMonitorSplit, false);
  assert.deepEqual(dualWorkArea.primaryBounds, { x: 8, y: 36, width: 1904, height: 996 });
  assert.deepEqual(dualWorkArea.secondaryBounds, { x: 1928, y: 8, width: 2544, height: 1384 });

  const dualFullBounds = computeMonitorWindowBounds(displays, {
    taskbarAware: false,
    windowMarginPx: 0,
    primaryDisplayId: 2,
    secondaryDisplayId: 1,
  });
  assert.deepEqual(dualFullBounds.primaryBounds, { x: 1920, y: 0, width: 2560, height: 1440 });
  assert.deepEqual(dualFullBounds.secondaryBounds, { x: 0, y: 0, width: 1920, height: 1080 });

  const singleSplit = computeMonitorWindowBounds([displays[0]], {
    taskbarAware: true,
    windowMarginPx: 4,
    allowSingleMonitorSplit: true,
  });
  assert.equal(singleSplit.singleMonitorSplit, true);
  assert.deepEqual(singleSplit.primaryBounds, { x: 4, y: 32, width: 952, height: 1004 });
  assert.deepEqual(singleSplit.secondaryBounds, { x: 964, y: 32, width: 952, height: 1004 });

  const singleNoSplit = computeMonitorWindowBounds([displays[0]], {
    taskbarAware: true,
    windowMarginPx: 0,
    allowSingleMonitorSplit: false,
  });
  assert.equal(singleNoSplit.singleMonitorSplit, false);
  assert.equal(singleNoSplit.secondaryBounds, null);
  assert.deepEqual(singleNoSplit.primaryBounds, { x: 0, y: 28, width: 1920, height: 1012 });

  const empty = computeMonitorWindowBounds([], {});
  assert.equal(empty.primaryBounds, null);
  assert.equal(empty.secondaryBounds, null);
});

test("partitionConversations supports all 4 workflow modes, pinnedSide, idle demotion, and maxPanesPerMonitor", () => {
  const now = 1_000_000;
  const allIds = ["a", "b", "c", "d", "e"];

  const even = partitionConversations({
    allIds,
    config: { workflowMode: "even-split" },
    now,
  });
  assert.deepEqual(even.primaryIds, ["a", "b", "c"]);
  assert.deepEqual(even.secondaryIds, ["d", "e"]);

  const ratio = partitionConversations({
    allIds: ["a", "b", "c", "d"],
    config: { workflowMode: "custom-ratio", splitRatio: 0.75 },
    now,
  });
  assert.deepEqual(ratio.primaryIds, ["a", "b", "c"]);
  assert.deepEqual(ratio.secondaryIds, ["d"]);

  const ratioTwo = partitionConversations({
    allIds: ["a", "b"],
    config: { workflowMode: "custom-ratio", splitRatio: 0.75 },
    now,
  });
  assert.deepEqual(ratioTwo.primaryIds, ["a"]);
  assert.deepEqual(ratioTwo.secondaryIds, ["b"]);

  const focusedPrimary = partitionConversations({
    allIds: ["a", "b", "c"],
    activityMap: {
      b: { lastChatAt: now - 2000 },
      a: { lastFocusAt: now - 10_000 },
    },
    config: { workflowMode: "focused-primary", activeMonitor: "secondary" },
    now,
  });
  assert.deepEqual(focusedPrimary.secondaryIds, ["b"]);
  assert.deepEqual(focusedPrimary.primaryIds, ["a", "c"]);

  const activeInactive = partitionConversations({
    allIds: ["run", "chat", "stale", "focused", "pinSec"],
    activityMap: {
      run: { runState: "RUN_STATE_RUNNING", lastChatAt: now - 120_000 },
      chat: { lastChatAt: now - 10_000 },
      stale: { lastChatAt: now - 90_000 },
      focused: { lastFocusAt: now - 5_000 },
      pinSec: { runState: "RUN_STATE_RUNNING", pinnedSide: "secondary" },
    },
    config: {
      workflowMode: "active-vs-inactive",
      activeMonitor: "primary",
      rearrangeOnChat: true,
      rearrangeOnIdle: true,
      idleDemoteDelaySec: 30,
      pinFocusedToActive: true,
    },
    now,
  });
  assert.deepEqual(activeInactive.primaryIds, ["run", "chat", "focused"]);
  assert.deepEqual(activeInactive.secondaryIds, ["stale", "pinSec"]);

  const capped = partitionConversations({
    allIds: ["r1", "r2", "r3", "i1"],
    activityMap: {
      r1: { runState: "RUN_STATE_RUNNING" },
      r2: { runState: "RUN_STATE_CANCELLING" },
      r3: { runState: "RUN_STATE_RUNNING" },
    },
    config: {
      workflowMode: "active-vs-inactive",
      maxPanesPerMonitor: 2,
    },
    now,
  });
  assert.deepEqual(capped.primaryIds, ["r1", "r2"]);
  assert.deepEqual(capped.secondaryIds, ["i1", "r3"]);

  const idleKeepFocused = partitionConversations({
    allIds: ["f1", "other"],
    activityMap: {
      f1: { lastFocusAt: now - 500_000 },
    },
    config: {
      workflowMode: "active-vs-inactive",
      rearrangeOnIdle: false,
      pinFocusedToActive: true,
    },
    now,
  });
  assert.deepEqual(idleKeepFocused.primaryIds, ["f1"]);
  assert.deepEqual(idleKeepFocused.secondaryIds, ["other"]);
});

test("MultiMonitorController manages lifecycle, bounds, unmaximize, settle guard, display events, and syncCloseMerge", () => {
  const displays = [
    {
      id: 1,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    },
    {
      id: 2,
      isPrimary: false,
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
    },
  ];
  const fakeElectron = makeFakeElectron(displays);
  const primaryWin = makeFakeWindow(
    { x: 100, y: 100, width: 1200, height: 800 },
    "http://127.0.0.1:4321/c/c1+c2?focused=c1"
  );
  primaryWin.setMaximized(true);

  let spawnedWin = null;
  let spawnOpts = null;
  let savedConfig = {};
  const transientCalls = [];
  const broadcasts = [];

  const utilsMod = {
    createWindow: (url, _arg2, opts) => {
      spawnOpts = { url, opts };
      spawnedWin = makeFakeWindow({ x: 200, y: 200, width: 900, height: 700 }, url);
      return spawnedWin;
    },
    getHubWebContents: (win) => win.webContents,
  };
  const windowStateMod = {
    setTransientWindowBoundsActive: (win, active) => {
      transientCalls.push({ win, active });
    },
  };

  const ctrl = new MultiMonitorController({
    electron: fakeElectron,
    utilsMod,
    windowStateMod,
    loadConfig: () => savedConfig,
    saveConfig: (partial) => {
      savedConfig = { ...savedConfig, ...partial };
    },
    broadcastFn: (st) => broadcasts.push(st),
  });

  ctrl.init();
  ctrl.attachWindow(primaryWin, primaryWin.webContents);

  const enabledState = ctrl.setEnabled(true);
  assert.equal(enabledState.enabled, true);
  assert.equal(savedConfig.multiMonitor.enabled, true);
  assert.ok(spawnedWin);
  assert.equal(spawnOpts.opts.cascade, false);
  assert.equal(spawnOpts.opts.titleSuffix, " (Monitor 2)");
  assert.equal(primaryWin.unmaximizedCount >= 1, true);
  assert.deepEqual(primaryWin.getBounds(), { x: 0, y: 0, width: 1920, height: 1040 });
  assert.deepEqual(spawnedWin.getBounds(), { x: 1920, y: 0, width: 1920, height: 1040 });
  assert.deepEqual(primaryWin.forbiddenCalls, []);
  assert.deepEqual(spawnedWin.forbiddenCalls, []);
  assert.ok(transientCalls.some((c) => c.win === primaryWin && c.active === true));
  assert.ok(transientCalls.some((c) => c.win === spawnedWin && c.active === true));
  assert.equal(ctrl.idleTimer, null);
  ctrl.updateConfig({ workflowMode: "active-vs-inactive", rearrangeOnIdle: true });
  assert.ok(ctrl.idleTimer !== null);

  // Settle guard skips rapid automatic reconcile, force bypasses it.
  const epochBefore = ctrl.reconcileEpoch;
  ctrl.reportActivity({ conversationId: "c2", runState: "RUN_STATE_RUNNING" });
  assert.equal(ctrl.reconcileEpoch, epochBefore);

  ctrl.pinConversation("c2", "primary");
  assert.equal(ctrl.reconcileEpoch, epochBefore + 1);
  assert.ok(ctrl.getState().partition.primaryIds.includes("c2"));

  ctrl.moveConversation("c1", "secondary");
  assert.ok(ctrl.getState().partition.secondaryIds.includes("c1"));

  // Display metric changes resnap live windows.
  fakeElectron.screen.setDisplays([
    {
      id: 1,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1600, height: 900 },
      workArea: { x: 0, y: 0, width: 1600, height: 860 },
    },
  ]);
  fakeElectron.screen.emit("display-metrics-changed");
  assert.deepEqual(primaryWin.getBounds(), { x: 0, y: 0, width: 800, height: 860 });
  assert.deepEqual(spawnedWin.getBounds(), { x: 800, y: 0, width: 800, height: 860 });

  // Closing secondary window merges panes back and restores primary pre-split bounds.
  spawnedWin.destroy();
  const mergedState = ctrl.getState();
  assert.equal(mergedState.enabled, false);
  assert.equal(ctrl.idleTimer, null);
  assert.deepEqual(primaryWin.getBounds(), { x: 100, y: 100, width: 1200, height: 800 });
  assert.ok(transientCalls.some((c) => c.win === primaryWin && c.active === false));
  const mergeMsg = primaryWin.webContents.sent.find(
    (m) => m.channel === "agy-multimonitor:apply-panes" && m.payload?.merged === true
  );
  assert.ok(mergeMsg);
  assert.deepEqual(mergeMsg.payload.ids.sort(), ["c1", "c2"]);

  ctrl.dispose();
});

test("MultiMonitorController swapMonitors swaps activeMonitor and display IDs in even-split mode", () => {
  const displays = [
    {
      id: 10,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1080 },
    },
    {
      id: 20,
      isPrimary: false,
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1920, y: 0, width: 1920, height: 1080 },
    },
  ];
  const ctrl = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { workflowMode: "even-split", activeMonitor: "primary" } }),
    saveConfig: () => {},
  });
  ctrl.init();
  const swapped = ctrl.swapMonitors();
  assert.equal(swapped.config.activeMonitor, "secondary");
  assert.equal(swapped.config.primaryDisplayId, 20);
  assert.equal(swapped.config.secondaryDisplayId, 10);
  ctrl.dispose();
});

test("patchPreloadJs exposes window.agyMultiMonitorBridge with all required channels idempotently", () => {
  const src = "electron_1.contextBridge.exposeInMainWorld('native', {});\n";
  const patched = patchPreloadJs(src);

  assert.match(patched, /agyMultiMonitorBridge/);
  const requiredChannels = [
    "agy-multimonitor:get-state",
    "agy-multimonitor:set-enabled",
    "agy-multimonitor:update-config",
    "agy-multimonitor:swap",
    "agy-multimonitor:resnap",
    "agy-multimonitor:report-activity",
    "agy-multimonitor:report-panes",
    "agy-multimonitor:pin",
    "agy-multimonitor:move",
    "agy-multimonitor:rebalance",
    "agy-multimonitor:state",
    "agy-multimonitor:apply-panes",
  ];
  for (const ch of requiredChannels) {
    assert.ok(patched.includes(ch), `missing channel ${ch}`);
  }
  assert.equal(patchPreloadJs(patched), patched);
});

test("syncRuntimePatchDir copies multiMonitor.js and prepends available live deps", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-sync-test-"));
  try {
    const res = syncRuntimePatchDir(dir);
    assert.equal(res.patchDir, dir);
    assert.equal(fs.existsSync(path.join(dir, "multiMonitor.js")), true);
    assert.equal(fs.existsSync(path.join(dir, "live.js")), true);
    const liveBundle = fs.readFileSync(path.join(dir, "live.js"), "utf8");
    const themeSrcPath = path.resolve("patches/antigravity/themePresets.js");
    if (fs.existsSync(themeSrcPath)) {
      const themeHead = fs.readFileSync(themeSrcPath, "utf8").slice(0, 40);
      assert.ok(liveBundle.includes(themeHead));
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("sanitizeMultiMonitorConfig accepts UI field aliases and splitRatio percentage", () => {
  const cfg = sanitizeMultiMonitorConfig({
    enabled: true,
    splitRatio: 60,
    promoteOnChat: false,
    demoteOnIdle: false,
    idleGraceSeconds: 90,
    promoteOnFocus: false,
    edgeMarginPx: 12,
    mergeOnSecondaryClose: false,
  });
  assert.equal(cfg.splitRatio, 0.6);
  assert.equal(cfg.rearrangeOnChat, false);
  assert.equal(cfg.rearrangeOnIdle, false);
  assert.equal(cfg.idleDemoteDelaySec, 90);
  assert.equal(cfg.pinFocusedToActive, false);
  assert.equal(cfg.windowMarginPx, 12);
  assert.equal(cfg.syncCloseMerge, false);
});

test("closing primary window transitions cleanly back to normal single-window mode on survivor", () => {
  const makeWin = (id, url) => {
    const handlers = new Map();
    const sent = [];
    const bounds = { x: 0, y: 0, width: 1000, height: 700 };
    let title = "Antigravity";
    const wc = {
      id,
      isDestroyed: () => false,
      getURL: () => url,
      on: (e, fn) => { handlers.set(e, fn); },
      off: () => {},
      once: (e, fn) => { handlers.set(e, fn); },
      send: (ch, payload) => { sent.push({ ch, payload }); },
    };
    const win = {
      id,
      webContents: wc,
      isDestroyed: () => false,
      isMaximized: () => false,
      getBounds: () => ({ ...bounds }),
      setBounds: (b) => Object.assign(bounds, b),
      setTitle: (t) => { title = t; },
      getTitle: () => title,
      once: () => {},
      off: () => {},
      _sent: sent,
    };
    return { win, wc };
  };

  const p = makeWin(1, "http://127.0.0.1:4000/c/c1?focused=c1");
  const s = makeWin(2, "http://127.0.0.1:4000/c/c2?focused=c2");
  const mm = new MultiMonitorController({
    electron: {
      screen: {
        getAllDisplays: () => [
          { id: 10, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
        ],
        getPrimaryDisplay: () => ({ id: 10 }),
      },
    },
  });
  mm.attachWindow(p.win, p.wc);
  mm.attachWindow(s.win, s.wc);
  mm.setEnabled(true);
  assert.equal(p.win.getTitle(), "Antigravity - Monitor 1 (Main)");
  assert.equal(s.win.getTitle(), "Antigravity - Monitor 2 (Secondary)");

  // Closing primary should promote secondary and merge into normal single-window mode.
  mm.detachWindow(p.win);
  const st = mm.getState();
  assert.equal(st.enabled, false);
  assert.equal(st.windows.primary.id, 2);
  assert.equal(st.windows.secondary, null);
  assert.equal(s.win.getTitle(), "Antigravity");
  const merged = s.win._sent.at(-1);
  assert.equal(merged.ch, "agy-multimonitor:apply-panes");
  assert.equal(merged.payload.merged, true);
  assert.equal(merged.payload.role, "primary");
  assert.ok(merged.payload.ids.includes("c1"));
  assert.ok(merged.payload.ids.includes("c2"));
  mm.dispose();
});

test("mainLive hot multi-monitor loopback bridge serves state, updates config, and cleans up", async () => {
  const mainLive = require(path.resolve("patches/antigravity/mainLive.js"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hot-mm-test-"));
  fs.copyFileSync(
    path.resolve("patches/antigravity/multiMonitor.js"),
    path.join(tmpDir, "multiMonitor.js")
  );
  let saved = {};
  const injected = [];
  const win = {
    id: 42,
    isDestroyed: () => false,
    isMaximized: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    setBounds: () => {},
    setTitle: () => {},
    once: () => {},
    off: () => {},
    webContents: {
      id: 42,
      isDestroyed: () => false,
      getURL: () => "http://127.0.0.1:4123/c/chat-a",
      on: () => {},
      off: () => {},
      once: () => {},
      send: () => {},
      executeJavaScript: (code) => { injected.push(code); return Promise.resolve(); },
    },
  };
  const service = mainLive.createHotMultiMonitorService(
    {
      utilsMod: { getHubWindows: () => [win], getHubWebContents: (w) => w.webContents },
      lsMod: { getLsPort: () => 4123 },
      app: { on: () => {}, off: () => {} },
    },
    {
      patchDir: tmpDir,
      electron: {
        screen: {
          getAllDisplays: () => [
            { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
          ],
          getPrimaryDisplay: () => ({ id: 1 }),
        },
      },
      loadConfig: () => saved,
      saveConfig: (p) => { saved = { ...saved, ...p }; },
      writeStateFile: true,
    }
  );
  try {
    const { baseUrl, port } = await service.readyPromise;
    assert.ok(port > 0);
    assert.equal(injected.length >= 1, true);
    assert.ok(injected.some((s) => s.includes("__agyMmHotBridge")));

    // State file must NOT expose bearer token.
    const stateFile = JSON.parse(fs.readFileSync(path.join(tmpDir, mainLive.HOT_STATE_FILENAME), "utf8"));
    assert.equal(stateFile.port, port);
    assert.equal(stateFile.token, undefined);

    // Rejects unauthorized requests.
    const unauth = await fetch(`${baseUrl}/state`);
    assert.equal(unauth.status, 401);

    // Accepts authenticated GET /state and POST /update-config.
    const headers = {
      Authorization: `Bearer ${service.getToken()}`,
      "Content-Type": "application/json",
    };
    const res = await fetch(`${baseUrl}/state`, { headers });
    assert.equal(res.status, 200);
    const json = await res.json();
    assert.equal(json.primaryWindowId, 42);
    assert.equal(json.windowRoleLabels.primary, "Monitor 1 (Main)");

    const upd = await fetch(`${baseUrl}/update-config`, {
      method: "POST",
      headers,
      body: JSON.stringify({ workflowMode: "even-split", splitRatio: 60 }),
    });
    assert.equal(upd.status, 200);
    const updJson = await upd.json();
    assert.equal(updJson.config.workflowMode, "even-split");
    assert.equal(updJson.config.splitRatio, 0.6);
  } finally {
    service.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("multiMonitor splits only live open panes across both monitors, ignores closed chats, and merges back on disable", () => {
  const makeWin = (id, url) => {
    const sent = [];
    let closed = false;
    let title = "Antigravity";
    const wc = {
      id,
      isDestroyed: () => closed,
      getURL: () => url,
      on: () => {},
      off: () => {},
      once: () => {},
      send: (ch, payload) => { sent.push({ ch, payload }); },
    };
    return {
      id,
      webContents: wc,
      isDestroyed: () => closed,
      isMaximized: () => false,
      getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
      setBounds: () => {},
      setTitle: (t) => { title = t; },
      getTitle: () => title,
      close: () => { closed = true; },
      once: () => {},
      off: () => {},
      _sent: sent,
    };
  };

  const p = makeWin(1, "http://127.0.0.1:4000/c/a+b+c+d?focused=a");
  let createdWin = null;
  const mm = new MultiMonitorController({
    electron: {
      screen: {
        getAllDisplays: () => [
          { id: 10, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
          { id: 20, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
        ],
        getPrimaryDisplay: () => ({ id: 10 }),
      },
    },
    utilsMod: {
      createWindow: (url) => {
        createdWin = makeWin(2, url);
        return createdWin;
      },
      getHubWebContents: (w) => w.webContents,
    },
  });

  mm.attachWindow(p, p.webContents);
  // Seed 20 unrelated closed chats in activityMap.
  for (let i = 0; i < 20; i += 1) {
    mm.reportActivity({ conversationId: `closed-${i}`, runState: "RUN_STATE_RUNNING" });
  }
  mm.setEnabled(true);
  const st = mm.getState();
  // Default even-split mode divides the 4 live panes evenly in order (a, b on M1; c, d on M2).
  assert.deepEqual([...st.partition.allIds].sort(), ["a", "b", "c", "d"]);
  assert.deepEqual(st.partition.primaryIds, ["a", "b"]);
  assert.deepEqual(st.partition.secondaryIds, ["c", "d"]);
  assert.ok(createdWin);

  // Explicit active-vs-inactive keeps focused "a" on primary and idle chats on secondary.
  const activeSt = mm.updateConfig({ workflowMode: "active-vs-inactive" });
  assert.ok(activeSt.partition.primaryIds.includes("a"));
  assert.ok(activeSt.partition.secondaryIds.includes("b"));
  assert.ok(activeSt.partition.secondaryIds.includes("c"));
  assert.ok(activeSt.partition.secondaryIds.includes("d"));

  // Switching to even-split divides the 4 live panes evenly (2 on primary, 2 on secondary).
  const evenSt = mm.updateConfig({ workflowMode: "even-split" });
  assert.equal(evenSt.partition.primaryIds.length, 2);
  assert.equal(evenSt.partition.secondaryIds.length, 2);
  assert.deepEqual([...evenSt.partition.primaryIds, ...evenSt.partition.secondaryIds].sort(), ["a", "b", "c", "d"]);

  // Disabling merges all 4 panes back onto Monitor 1 and closes Monitor 2.
  mm.setEnabled(false);
  assert.equal(createdWin.isDestroyed(), true);
  const lastPrimary = p._sent.at(-1);
  assert.equal(lastPrimary.payload.merged, true);
  assert.deepEqual([...lastPrimary.payload.ids].sort(), ["a", "b", "c", "d"]);
  mm.dispose();
});

test("multiMonitor never dismantles Monitor 1 when createWindow fails", () => {
  const sent = [];
  const p = {
    id: 1,
    isDestroyed: () => false,
    isMaximized: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    setBounds: () => {},
    setTitle: () => {},
    once: () => {},
    off: () => {},
    webContents: {
      id: 1,
      isDestroyed: () => false,
      getURL: () => "http://127.0.0.1:4000/c/a+b?focused=a",
      on: () => {},
      off: () => {},
      once: () => {},
      send: (ch, payload) => { sent.push({ ch, payload }); },
    },
  };
  const mm = new MultiMonitorController({
    electron: {
      screen: {
        getAllDisplays: () => [
          { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
        ],
        getPrimaryDisplay: () => ({ id: 1 }),
      },
    },
    utilsMod: {
      createWindow: () => null,
      getHubWebContents: (w) => w.webContents,
    },
  });
  mm.attachWindow(p, p.webContents);
  mm.setEnabled(true);
  assert.equal(sent.length, 0);
  mm.dispose();
});

test("resnapWindows maximizes both windows on multi-display with windowMarginPx 0", () => {
  const displays = [
    {
      id: 1,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    },
    {
      id: 2,
      isPrimary: false,
      bounds: { x: 1920, y: 0, width: 2560, height: 1440 },
      workArea: { x: 1920, y: 0, width: 2560, height: 1400 },
    },
  ];
  const primaryWin = makeFakeWindow({ x: 100, y: 100, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/a+b?focused=a");
  const secondaryWin = makeFakeWindow({ x: 200, y: 200, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/b?focused=b");
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, windowMarginPx: 0 } }),
    saveConfig: () => {},
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);

  mm.resnapWindows();
  assert.deepEqual(primaryWin.getBounds(), { x: 0, y: 0, width: 1920, height: 1040 });
  assert.deepEqual(secondaryWin.getBounds(), { x: 1920, y: 0, width: 2560, height: 1400 });
  assert.equal(primaryWin.boundsHistory.length, 1);
  assert.equal(secondaryWin.boundsHistory.length, 1);
  assert.equal(primaryWin.maximizedCount, 1);
  assert.equal(secondaryWin.maximizedCount, 1);
  assert.equal(primaryWin.isMaximized(), true);
  assert.equal(secondaryWin.isMaximized(), true);

  // Moving a maximized window onto the other display unmaximizes before setBounds and re-maximizes.
  mm.updateConfig({ primaryDisplayId: 2, secondaryDisplayId: 1 });
  assert.equal(primaryWin.unmaximizedCount, 1);
  assert.equal(secondaryWin.unmaximizedCount, 1);
  assert.deepEqual(primaryWin.getBounds(), { x: 1920, y: 0, width: 2560, height: 1400 });
  assert.deepEqual(secondaryWin.getBounds(), { x: 0, y: 0, width: 1920, height: 1040 });
  mm.dispose();
});

test("resnapWindows does not maximize on single-monitor 50/50 split", () => {
  const displays = [
    {
      id: 1,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    },
  ];
  const primaryWin = makeFakeWindow({ x: 50, y: 50, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/a+b?focused=a");
  const secondaryWin = makeFakeWindow({ x: 150, y: 150, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/b?focused=b");
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, windowMarginPx: 0, allowSingleMonitorSplit: true } }),
    saveConfig: () => {},
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);

  const st = mm.resnapWindows();
  assert.equal(st.singleMonitorSplit, true);
  assert.deepEqual(primaryWin.getBounds(), { x: 0, y: 0, width: 960, height: 1040 });
  assert.deepEqual(secondaryWin.getBounds(), { x: 960, y: 0, width: 960, height: 1040 });
  assert.equal(primaryWin.maximizedCount, 0);
  assert.equal(secondaryWin.maximizedCount, 0);
  mm.dispose();
});

test("resnapWindows does not maximize on multi-display when windowMarginPx > 0", () => {
  const displays = [
    {
      id: 1,
      isPrimary: true,
      bounds: { x: 0, y: 0, width: 1920, height: 1080 },
      workArea: { x: 0, y: 0, width: 1920, height: 1040 },
    },
    {
      id: 2,
      isPrimary: false,
      bounds: { x: 1920, y: 0, width: 1920, height: 1080 },
      workArea: { x: 1920, y: 0, width: 1920, height: 1040 },
    },
  ];
  const primaryWin = makeFakeWindow({ x: 50, y: 50, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/a+b?focused=a");
  const secondaryWin = makeFakeWindow({ x: 150, y: 150, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/b?focused=b");
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, windowMarginPx: 8 } }),
    saveConfig: () => {},
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);

  mm.resnapWindows();
  assert.deepEqual(primaryWin.getBounds(), { x: 8, y: 8, width: 1904, height: 1024 });
  assert.deepEqual(secondaryWin.getBounds(), { x: 1928, y: 8, width: 1904, height: 1024 });
  assert.equal(primaryWin.maximizedCount, 0);
  assert.equal(secondaryWin.maximizedCount, 0);
  mm.dispose();
});

test("did-navigate-in-page never hijacks navigation in multi-monitor mode", () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:4000/c/a?focused=a");
  const secondaryWin = makeFakeWindow({ x: 1920, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:4000/");
  const applied = [];
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, workflowMode: "even-split" } }),
    saveConfig: () => {},
    sendApplyPanesFn: (entry, payload) => applied.push({ role: entry.role, ids: payload.ids, reason: payload.reason }),
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);
  primaryWin.webContents.emit("did-navigate-in-page", {}, "http://127.0.0.1:4000/c/a+b?focused=b");
  assert.equal(applied.length, 0);
  mm.dispose();
});

test("SSH secondary window inherits partition, --agy-backend=ssh, registers remote backend, and splits pinnedIds", () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:51234/c/p1?focused=p1");
  const registered = [];
  let spawnArgs = null;
  const backendInfo = { kind: "ssh", hostId: "host-devbox", label: "devbox" };
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: false } }),
    saveConfig: () => {},
    windowBackendsMod: {
      remoteBackendOfWindow: (win) => (win === primaryWin ? backendInfo : undefined),
      registerRemoteWindow: (win, info) => registered.push({ win, info }),
    },
    utilsMod: {
      createWindow: (url, _storage, opts) => {
        spawnArgs = { url, opts };
        return makeFakeWindow({ x: 1920, y: 0, width: 1920, height: 1040 }, url);
      },
      getHubWebContents: (w) => w.webContents,
    },
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  const st = mm.setEnabled(true, { pinnedIds: ["p1", "p2", "p3", "p4"] });
  assert.equal(spawnArgs.opts.partition, "persist:ssh-host-devbox");
  assert.deepEqual(spawnArgs.opts.additionalArguments, ["--agy-backend=ssh"]);
  assert.equal(spawnArgs.opts.builtInBrowser, false);
  assert.ok(spawnArgs.url.startsWith("http://127.0.0.1:51234/c/p3+p4"));
  assert.equal(registered.length, 1);
  assert.deepEqual(registered[0].info, backendInfo);
  assert.deepEqual(st.partition.primaryIds, ["p1", "p2"]);
  assert.deepEqual(st.partition.secondaryIds, ["p3", "p4"]);

  // Origin change clears stale pinned/known IDs from previous host.
  mm._recordOriginFromUrl("http://127.0.0.1:60000/");
  assert.deepEqual(mm.pinnedOrder, []);
  assert.deepEqual(mm.knownIds, []);
  mm.dispose();
});

test("background idle-timer and activity reconciles never yank Monitor 1 off / (New Conversation)", () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:4000/c/old1?focused=old1");
  const secondaryWin = makeFakeWindow({ x: 1920, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:4000/c/old2?focused=old2");
  const applied = [];
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, workflowMode: "active-vs-inactive" } }),
    saveConfig: () => {},
    sendApplyPanesFn: (entry, payload) => applied.push({ role: entry.role, ids: payload.ids, reason: payload.reason }),
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);
  // User clicks + New Conversation (navigates Monitor 1 to /).
  primaryWin.webContents.emit("did-navigate-in-page", {}, "http://127.0.0.1:4000/");
  applied.length = 0;
  mm._reconcile({ force: false, reason: "idle-timer" });
  mm._reconcile({ force: false, reason: "activity" });
  assert.equal(applied.some((e) => e.role === "primary"), false);
  mm.dispose();
});

test("MultiMonitorController stamps windowRole via executeJavaScript and computes swapMonitors", () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
  ];
  const pExec = [];
  const sExec = [];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 960, height: 1040 }, "http://127.0.0.1:4000/c/a");
  const secondaryWin = makeFakeWindow({ x: 960, y: 0, width: 960, height: 1040 }, "http://127.0.0.1:4000/c/b");
  primaryWin.webContents.executeJavaScript = (js) => { pExec.push(js); return Promise.resolve(); };
  secondaryWin.webContents.executeJavaScript = (js) => { sExec.push(js); return Promise.resolve(); };
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, workflowMode: "even-split", allowSingleMonitorSplit: true } }),
    saveConfig: () => {},
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);
  assert.ok(pExec.some((js) => js.includes('window.__agyWindowRole="primary"')));
  assert.ok(sExec.some((js) => js.includes('window.__agyWindowRole="secondary"')));
  assert.equal(mm.getState().swapMonitors, false);

  const swapped = mm.swapMonitors();
  assert.equal(swapped.config.swapMonitors, true);
  assert.equal(swapped.swapMonitors, true);
  assert.ok(swapped.bounds.primary.x > swapped.bounds.secondary.x);
  assert.ok(sExec.at(-1).includes('"swapMonitors":true'));
  mm.dispose();
});

test("MultiMonitorController.setEnabled with replaceKnown distributes only pinnedIds across both monitors", () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/stale-1");
  const secondaryWin = makeFakeWindow({ x: 1920, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/stale-2");
  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: false, workflowMode: "even-split" } }),
    saveConfig: () => {},
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);
  mm.pinConversation("stale-1", "secondary");

  const st = mm.setEnabled(true, { pinnedIds: ["p1", "p2", "p3", "p4"], replaceKnown: true });
  assert.equal(st.enabled, true);
  assert.deepEqual(mm.pinnedOrder, ["p1", "p2", "p3", "p4"]);
  const pIds = st.partition.primaryIds || [];
  const sIds = st.partition.secondaryIds || [];
  const combined = [...pIds, ...sIds].sort();
  assert.deepEqual(combined, ["p1", "p2", "p3", "p4"]);
  assert.equal(pIds.length, 2);
  assert.equal(sIds.length, 2);
  mm.dispose();
});

test("boundsAck verifies win.getBounds() on moved/resize before maximizing (without relying on !this.electron)", () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:4000/c/a");
  primaryWin.setMaximized(true);

  const secondaryWin = makeFakeWindow({ x: 100, y: 100, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/b");
  let actualSecBounds = { x: 100, y: 100, width: 1000, height: 700 };
  // Simulate async WM move: setBounds records the call without immediately updating getBounds().
  secondaryWin.getBounds = () => ({ ...actualSecBounds });
  secondaryWin.setBounds = (next) => {
    secondaryWin.boundsHistory.push({ ...next });
  };

  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    boundsAckFallbackMs: 5000,
    boundsAckMaxRetries: 2,
    loadConfig: () => ({ multiMonitor: { enabled: true, windowMarginPx: 0 } }),
    saveConfig: () => {},
  });
  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.attachWindow(secondaryWin, secondaryWin.webContents);

  mm.resnapWindows();
  assert.equal(secondaryWin.maximizedCount, 0);
  assert.equal(secondaryWin.boundsHistory.length, 1);
  assert.equal(mm._pendingBoundsAcks.size, 1);

  // Stale moved event triggers a bounded retry without maximizing.
  secondaryWin.emit("moved");
  assert.equal(secondaryWin.maximizedCount, 0);
  assert.equal(secondaryWin.boundsHistory.length, 2);

  // Once the WM commits the target bounds and fires resize, maximize proceeds and cleans up.
  actualSecBounds = { x: 1920, y: 0, width: 1920, height: 1040 };
  secondaryWin.emit("resize");
  assert.equal(secondaryWin.maximizedCount, 1);
  assert.equal(secondaryWin.isMaximized(), true);
  assert.equal(mm._pendingBoundsAcks.size, 0);

  mm.dispose();
});

test("boundsAck fallback timer retries and maximizes when WM emits no moved/resize events", async () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const secondaryWin = makeFakeWindow({ x: 100, y: 100, width: 1000, height: 700 }, "http://127.0.0.1:4000/c/b");
  secondaryWin.getBounds = () => ({ x: 100, y: 100, width: 1000, height: 700 });
  secondaryWin.setBounds = (next) => {
    secondaryWin.boundsHistory.push({ ...next });
  };

  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    boundsAckFallbackMs: 20,
    boundsAckMaxRetries: 1,
    loadConfig: () => ({ multiMonitor: { enabled: true, windowMarginPx: 0 } }),
    saveConfig: () => {},
  });
  mm.attachWindow(secondaryWin, secondaryWin.webContents);
  mm._applyBounds(secondaryWin, { x: 1920, y: 0, width: 1920, height: 1040 }, { maximize: true });
  assert.equal(secondaryWin.maximizedCount, 0);

  await new Promise((r) => setTimeout(r, 90));
  assert.equal(secondaryWin.maximizedCount, 1);
  assert.equal(secondaryWin.boundsHistory.length, 2);
  assert.equal(mm._pendingBoundsAcks.size, 0);

  mm.dispose();
});

test("epoch-tagged pane-hydrate-ack ignores stale epochs, retries after post-load auth redirect, and cancels on matching ack", async () => {
  const displays = [
    { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
    { id: 2, isPrimary: false, bounds: { x: 1920, y: 0, width: 1920, height: 1080 }, workArea: { x: 1920, y: 0, width: 1920, height: 1040 } },
  ];
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1920, height: 1040 }, "http://127.0.0.1:4000/c/c1+c2?focused=c1");
  let secondaryWin = null;
  const applied = [];
  const acks = [];

  const mm = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    hydrateAckTimeoutMs: 25,
    hydrateAckMaxRetries: 3,
    loadConfig: () => ({ multiMonitor: { enabled: false, workflowMode: "even-split" } }),
    saveConfig: () => {},
    sendApplyPanesFn: (entry, payload) => {
      applied.push({ role: entry.role, epoch: payload.epoch, ids: [...payload.ids], reason: payload.reason });
    },
    onHydrateAckFn: (entry, payload) => {
      acks.push({ role: entry.role, ...payload });
    },
    utilsMod: {
      createWindow: (url) => {
        secondaryWin = makeFakeWindow({ x: 1920, y: 0, width: 1920, height: 1040 }, url);
        return secondaryWin;
      },
      getHubWebContents: (w) => w.webContents,
    },
  });

  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.setEnabled(true);
  assert.ok(secondaryWin);

  // Simulate post-load auth redirect to /onboarding then / after did-finish-load.
  secondaryWin.webContents.setURL("http://127.0.0.1:4000/onboarding");
  secondaryWin.webContents.emit("did-finish-load");
  const secSentBeforeRetry = applied.filter((e) => e.role === "secondary");
  assert.ok(secSentBeforeRetry.length >= 1);
  const currentEpoch = secSentBeforeRetry.at(-1).epoch;

  // Stale ack from an older epoch must NOT cancel the pending hydrate retry.
  mm.ackPaneHydrate({ role: "secondary", epoch: currentEpoch - 1, ids: ["c2"] });
  assert.equal(acks.length, 0);

  // Wait for the hydrate retry timer to fire after redirect.
  await new Promise((r) => setTimeout(r, 45));
  const secSentAfterRetry = applied.filter((e) => e.role === "secondary");
  assert.ok(secSentAfterRetry.length > secSentBeforeRetry.length);
  const retryEpoch = secSentAfterRetry.at(-1).epoch;
  assert.ok(retryEpoch > currentEpoch);

  // Matching epoch ack cancels further retries and notifies onHydrateAckFn.
  secondaryWin.webContents.setURL("http://127.0.0.1:4000/c/c2?focused=c2");
  mm.ackPaneHydrate({ role: "secondary", epoch: retryEpoch, ids: ["c2"] });
  assert.equal(acks.length, 1);
  assert.equal(acks[0].epoch, retryEpoch);
  assert.equal(acks[0].acked, true);

  const countAtAck = applied.filter((e) => e.role === "secondary").length;
  await new Promise((r) => setTimeout(r, 60));
  assert.equal(applied.filter((e) => e.role === "secondary").length, countAtAck);

  mm.dispose();
});

test("mainLive hot bridge handles POST /pane-hydrate-ack and broadcasts SSE pane-hydrate-ack", async () => {
  const mainLive = require(path.resolve("patches/antigravity/mainLive.js"));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-hot-mm-ack-test-"));
  fs.copyFileSync(
    path.resolve("patches/antigravity/multiMonitor.js"),
    path.join(tmpDir, "multiMonitor.js")
  );
  const injected = [];
  const win = {
    id: 77,
    isDestroyed: () => false,
    isMaximized: () => false,
    getBounds: () => ({ x: 0, y: 0, width: 1200, height: 800 }),
    setBounds: () => {},
    setTitle: () => {},
    once: () => {},
    off: () => {},
    webContents: {
      id: 77,
      isDestroyed: () => false,
      getURL: () => "http://127.0.0.1:4123/c/chat-a",
      on: () => {},
      off: () => {},
      once: () => {},
      send: () => {},
      executeJavaScript: (code) => { injected.push(code); return Promise.resolve(); },
    },
  };
  const service = mainLive.createHotMultiMonitorService(
    {
      utilsMod: { getHubWindows: () => [win], getHubWebContents: (w) => w.webContents },
      lsMod: { getLsPort: () => 4123 },
      app: { on: () => {}, off: () => {} },
    },
    {
      patchDir: tmpDir,
      electron: {
        screen: {
          getAllDisplays: () => [
            { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
          ],
          getPrimaryDisplay: () => ({ id: 1 }),
        },
      },
      loadConfig: () => ({}),
      saveConfig: () => {},
      writeStateFile: false,
    }
  );
  try {
    const { baseUrl } = await service.readyPromise;
    assert.ok(injected.some((s) => s.includes("pane-hydrate-ack") && s.includes("ackPaneHydrate")));

    // Track a pending hydrate on primary entry so ack triggers broadcast.
    service.controller._trackPendingHydrate(service.controller.primaryEntry, {
      role: "primary",
      epoch: 9,
      ids: ["chat-a"],
      reason: "manual",
    });

    const res = await fetch(`${baseUrl}/pane-hydrate-ack`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${service.getToken()}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ role: "primary", epoch: 9, ids: ["chat-a"] }),
    });
    assert.equal(res.status, 200);
    assert.ok(injected.some((s) => s.includes("_dispatchPaneHydrateAck") && s.includes('"epoch":9')));
  } finally {
    service.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("reportWindowPanes clears pinnedOrder and cancels pending hydrate retry when user manually unsplits", async () => {
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/p1+p2?focused=p1");
  const secondaryWin = makeFakeWindow({ x: 1920, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/p3?focused=p3");
  const applied = [];
  const mm = new MultiMonitorController({
    electron: makeFakeElectron([
      { id: 1, isPrimary: true, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, isPrimary: false, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
    ]),
    utilsMod: {
      createWindow: () => secondaryWin,
      getHubWebContents: (w) => w.webContents,
    },
    hydrateAckTimeoutMs: 40,
    hydrateAckMaxRetries: 3,
    sendApplyPanesFn: (_entry, payload) => applied.push(payload),
  });

  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.setEnabled(true, { pinnedIds: ["p1", "p2", "p3"], replaceKnown: true, workflowMode: "even-split" });
  assert.deepEqual(mm.pinnedOrder, ["p1", "p2", "p3"]);

  // Simulate an active retry timer on primaryEntry and verify manual unsplit clears it + pinnedOrder.
  mm._trackPendingHydrate(mm.primaryEntry, {
    role: "primary",
    epoch: 42,
    ids: ["p1", "p2"],
    reason: "enable",
  });
  mm._scheduleHydrateRetry(mm.primaryEntry);
  assert.ok(mm.primaryEntry._pendingHydrate);
  assert.ok(mm.primaryEntry._secondaryRetryTimer);

  primaryWin.webContents.setURL("http://127.0.0.1:4000/c/p1?focused=p1");
  mm.reportWindowPanes({ role: "primary", ids: ["p1"], focusedId: "p1", pinnedIds: ["p1", "p2", "p3"] });
  assert.deepEqual(mm.pinnedOrder, []);
  assert.equal(mm.primaryEntry._pendingHydrate, null);
  assert.equal(mm.primaryEntry._secondaryRetryTimer, null);
  assert.deepEqual(mm.knownIds, ["p1", "p3"]);

  const countBefore = applied.filter((e) => e.role === "primary").length;
  await new Promise((r) => setTimeout(r, 70));
  assert.equal(applied.filter((e) => e.role === "primary").length, countBefore);

  mm.dispose();
});

test("moveConversation respects pinnedSide in even-split mode and moves unpinned tabs when pinnedOrder is set", () => {
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/p1+p2?focused=p1");
  const secondaryWin = makeFakeWindow({ x: 1920, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/p3?focused=p3");
  const mm = new MultiMonitorController({
    electron: makeFakeElectron([
      { id: 1, isPrimary: true, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, isPrimary: false, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
    ]),
    utilsMod: {
      createWindow: () => secondaryWin,
      getHubWebContents: (w) => w.webContents,
    },
  });

  mm.attachWindow(primaryWin, primaryWin.webContents);
  mm.setEnabled(true, { pinnedIds: ["p1", "p2", "p3"], replaceKnown: true, workflowMode: "even-split" });
  const before = mm.getState().partition;
  assert.deepEqual(before.primaryIds, ["p1", "p2"]);
  assert.deepEqual(before.secondaryIds, ["p3"]);

  // Move p1 to secondary in even-split mode.
  mm.moveConversation("p1", "secondary");
  const after1 = mm.getState().partition;
  assert.ok(after1.secondaryIds.includes("p1"));
  assert.ok(!after1.primaryIds.includes("p1"));

  // Move an unpinned tab onto secondary while pinnedOrder is active.
  mm.moveConversation("unpinned-x", "secondary");
  assert.ok(mm.pinnedOrder.includes("unpinned-x"));
  assert.ok(mm.getState().partition.secondaryIds.includes("unpinned-x"));

  mm.dispose();
});

test("moveConversation with autoEnable: true does not auto-enable multi-monitor when disabled", () => {
  const primaryWin = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/p1+p2?focused=p1");
  let spawnCount = 0;
  const mm = new MultiMonitorController({
    electron: makeFakeElectron([
      { id: 1, isPrimary: true, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, isPrimary: false, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
    ]),
    utilsMod: {
      createWindow: (url) => {
        spawnCount += 1;
        return makeFakeWindow({ x: 1920, y: 0, width: 1200, height: 800 }, url);
      },
      getHubWebContents: (w) => w.webContents,
    },
    loadConfig: () => ({ multiMonitor: { enabled: false, workflowMode: "even-split" } }),
    saveConfig: () => {},
  });

  mm.attachWindow(primaryWin, primaryWin.webContents);
  const st = mm.moveConversation("p2", "secondary", { autoEnable: true });
  assert.equal(st.enabled, false);
  assert.equal(mm.config.enabled, false);
  assert.equal(spawnCount, 0);
  assert.equal(mm.secondaryEntry, null);

  mm.dispose();
});

test("attachWindow refuses a second window with a conflicting origin and does not hijack its role or bounds", () => {
  const localWin = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/local-1?focused=local-1");
  const sshWin = makeFakeWindow({ x: 200, y: 200, width: 1100, height: 750 }, "http://127.0.0.1:51234/c/ssh-1?focused=ssh-1");
  const sshExec = [];
  sshWin.webContents.executeJavaScript = (js) => {
    sshExec.push(js);
    return Promise.resolve();
  };
  const transientCalls = [];
  const mm = new MultiMonitorController({
    electron: makeFakeElectron([
      { id: 1, isPrimary: true, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, isPrimary: false, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
    ]),
    windowStateMod: {
      setTransientWindowBoundsActive: (win, active) => transientCalls.push({ win, active }),
    },
    loadConfig: () => ({ multiMonitor: { enabled: true, workflowMode: "even-split" } }),
    saveConfig: () => {},
  });

  const primaryEntry = mm.attachWindow(localWin, localWin.webContents);
  assert.ok(primaryEntry);
  assert.equal(mm.baseOrigin, "http://127.0.0.1:4000");

  const rejected = mm.attachWindow(sshWin, sshWin.webContents);
  assert.equal(rejected, null);
  assert.equal(mm.secondaryEntry, null);
  assert.equal(mm.entriesByWin.has(sshWin), false);
  assert.equal(mm.baseOrigin, "http://127.0.0.1:4000");
  assert.deepEqual(mm.knownIds, ["local-1"]);
  assert.equal(sshExec.length, 0);
  assert.equal(transientCalls.some((c) => c.win === sshWin), false);
  assert.deepEqual(sshWin.boundsHistory, []);

  mm.dispose();
});

test("setEnabled(false) closes spawnedByMultiMonitor windows but detaches user-opened windows without closing them", () => {
  const displays = [
    { id: 1, isPrimary: true, workArea: { x: 0, y: 0, width: 1920, height: 1080 } },
    { id: 2, isPrimary: false, workArea: { x: 1920, y: 0, width: 1920, height: 1080 } },
  ];

  // Case 1: user-opened secondary window is detached, never closed.
  const primaryA = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/a1?focused=a1");
  const userSec = makeFakeWindow({ x: 1920, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/a2?focused=a2");
  let userSecCloseCalls = 0;
  userSec.close = () => {
    userSecCloseCalls += 1;
    userSec.destroyed = true;
    userSec.webContents.destroyed = true;
  };
  let userSecTitle = "Antigravity";
  userSec.setTitle = (t) => {
    userSecTitle = t;
  };
  const mmA = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    loadConfig: () => ({ multiMonitor: { enabled: true, workflowMode: "even-split" } }),
    saveConfig: () => {},
  });
  mmA.attachWindow(primaryA, primaryA.webContents);
  const userSecEntry = mmA.attachWindow(userSec, userSec.webContents);
  assert.notEqual(userSecEntry.spawnedByMultiMonitor, true);
  mmA.setEnabled(false);
  assert.equal(userSecCloseCalls, 0);
  assert.equal(userSec.isDestroyed(), false);
  assert.equal(mmA.secondaryEntry, null);
  assert.equal(mmA.entriesByWin.has(userSec), false);
  assert.equal(userSecTitle, "Antigravity");
  mmA.dispose();

  // Case 2: multi-monitor spawned secondary window is stamped and closed on disable.
  const primaryB = makeFakeWindow({ x: 0, y: 0, width: 1200, height: 800 }, "http://127.0.0.1:4000/c/b1+b2?focused=b1");
  let spawnedSec = null;
  let spawnedCloseCalls = 0;
  const mmB = new MultiMonitorController({
    electron: makeFakeElectron(displays),
    utilsMod: {
      createWindow: (url) => {
        spawnedSec = makeFakeWindow({ x: 1920, y: 0, width: 1200, height: 800 }, url);
        spawnedSec.close = () => {
          spawnedCloseCalls += 1;
          spawnedSec.destroyed = true;
          spawnedSec.webContents.destroyed = true;
        };
        return spawnedSec;
      },
      getHubWebContents: (w) => w.webContents,
    },
    loadConfig: () => ({ multiMonitor: { enabled: false, workflowMode: "even-split" } }),
    saveConfig: () => {},
  });
  mmB.attachWindow(primaryB, primaryB.webContents);
  mmB.setEnabled(true);
  assert.ok(spawnedSec);
  assert.equal(mmB.secondaryEntry.spawnedByMultiMonitor, true);
  mmB.setEnabled(false);
  assert.equal(spawnedCloseCalls, 1);
  assert.equal(spawnedSec.isDestroyed(), true);
  assert.equal(mmB.secondaryEntry, null);
  mmB.dispose();
});

test("parseHubUrlConversations ignores reserved non-conversation route segments", () => {
  assert.deepEqual(parseHubUrlConversations("/c/new+real-id?focused=new"), {
    ids: ["real-id"],
    focusedId: null,
  });
  assert.deepEqual(parseHubUrlConversations("/c/untitled+settings+abc-123?focused=abc-123"), {
    ids: ["abc-123"],
    focusedId: "abc-123",
  });
});
