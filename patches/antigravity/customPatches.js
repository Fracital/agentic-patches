"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.attachHubPatches = attachHubPatches;
exports.attachMainPatches = attachMainPatches;
exports.prepareLanguageServerSpawn = prepareLanguageServerSpawn;

const fs = require("fs");
const os = require("os");
const path = require("path");

function resolvePatchDir() {
  if (process.env.AGY_PATCH_DIR) {
    return path.resolve(process.env.AGY_PATCH_DIR);
  }
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "antigravity-patch");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "antigravity-patch");
}

const PATCH_DIR = resolvePatchDir();
const LIVE_CSS_PATH = path.join(PATCH_DIR, "live.css");
const LIVE_JS_PATH = path.join(PATCH_DIR, "live.js");
const ACCOUNT_PROXY_PATH = path.join(PATCH_DIR, "accountProxy.js");

const activeHubs = new Set();
const cssKeyByContents = new WeakMap();
let watcherStarted = false;
let reloadTimer;
let mainPatchesPromise = null;
let proxyModule = null;

function getProxyManager() {
  if (!proxyModule) {
    try {
      proxyModule = require(ACCOUNT_PROXY_PATH);
    } catch (err) {
      console.warn("[CustomPatches] Failed to load accountProxy.js:", err?.message || err);
      return null;
    }
  }
  try {
    return proxyModule.getManager();
  } catch (err) {
    console.warn("[CustomPatches] Failed to get AccountProxyManager:", err?.message || err);
    return null;
  }
}

function broadcastStateChange(status) {
  for (const entry of [...activeHubs]) {
    const { win, hubContents } = entry;
    if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
      activeHubs.delete(entry);
      continue;
    }
    try {
      hubContents.send("agy-account:state-changed", status);
    } catch {}
  }
}

function attachMainPatches() {
  if (mainPatchesPromise) return mainPatchesPromise;

  const mgr = getProxyManager();
  if (!mgr) {
    mainPatchesPromise = Promise.resolve();
    return mainPatchesPromise;
  }

  try {
    const { ipcMain } = require("electron");
    if (ipcMain && typeof ipcMain.handle === "function") {
      const channels = {
        "agy-account:status": () => mgr.getStatus(),
        "agy-account:usage": (_event, opts) => mgr.getUsageSummary(Boolean(opts?.forceRefresh)),
        "agy-account:switch": (_event, name, opts) => mgr.switchProfile(name, opts || {}),
        "agy-account:setAutoSwitch": (_event, enabled) => mgr.setAutoSwitch(Boolean(enabled)),
        "agy-account:getConfig": () => mgr.getAgenticConfig(),
        "agy-account:saveConfig": (_event, partial) => mgr.saveAgenticConfig(partial || {}),
        "agy-account:syncRemote": (_event, opts) => mgr.syncRemoteProfiles(opts || {}),
        "agy-account:saveLocalProfile": (_event, name) => mgr.saveLocalProfile(name),
        "agy-account:removeProfile": (_event, name) => mgr.removeProfile(name),
        "agy-account:enableProfile": (_event, name) => mgr.enableProfile(name),
        "agy-account:getIdentity": () => mgr.getIdentity(),
      };
      for (const [channel, handler] of Object.entries(channels)) {
        try {
          ipcMain.removeHandler?.(channel);
        } catch {}
        ipcMain.handle(channel, handler);
      }
    }
  } catch (err) {
    console.warn("[CustomPatches] Failed to register account IPC handlers:", err?.message || err);
  }

  mgr.onStateChange((status) => {
    broadcastStateChange(status);
  });

  mainPatchesPromise = mgr.ensureStarted().catch((err) => {
    console.warn("[CustomPatches] Account proxy failed to start:", err?.message || err);
  });
  return mainPatchesPromise;
}

function prepareLanguageServerSpawn(spawnArgs, _env) {
  if (!process.env.AGY_LS_BINARY && process.resourcesPath) {
    const binName = process.platform === "win32" ? "language_server.exe" : "language_server";
    const candidate = path.join(process.resourcesPath, "bin", binName);
    if (fs.existsSync(candidate)) {
      process.env.AGY_LS_BINARY = candidate;
    }
  }
  const startPromise = attachMainPatches();
  const mgr = getProxyManager();
  if (!mgr) return startPromise;
  try {
    if (mgr.started) {
      return mgr.prepareLanguageServerSpawnSync(spawnArgs);
    }
    return mgr.prepareLanguageServerSpawn(spawnArgs);
  } catch (err) {
    console.warn("[CustomPatches] prepareLanguageServerSpawn failed:", err?.message || err);
    return startPromise;
  }
}

function readTextSafe(filePath) {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

async function applyLivePatch(entry) {
  const { win, hubContents } = entry;
  if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
    activeHubs.delete(entry);
    return;
  }

  const css = readTextSafe(LIVE_CSS_PATH);
  const js = readTextSafe(LIVE_JS_PATH);

  const prevKey = cssKeyByContents.get(hubContents);
  if (css) {
    try {
      const nextKey = await hubContents.insertCSS(css);
      if (typeof nextKey === "string" && nextKey) {
        cssKeyByContents.set(hubContents, nextKey);
      }
      if (prevKey && prevKey !== nextKey) {
        await hubContents.removeInsertedCSS(prevKey).catch(() => undefined);
      }
    } catch {}
  } else if (prevKey) {
    cssKeyByContents.delete(hubContents);
    await hubContents.removeInsertedCSS(prevKey).catch(() => undefined);
  }

  if (js) {
    try {
      await hubContents.executeJavaScript(js, true);
    } catch (err) {
      console.warn("[CustomPatches] Failed to inject live.js:", err?.message || err);
    }
  }
}

function ensureWatcher() {
  if (watcherStarted) return;
  watcherStarted = true;
  try {
    fs.watch(PATCH_DIR, (_eventType, filename) => {
      if (filename && filename !== "live.css" && filename !== "live.js") {
        return;
      }
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = undefined;
        for (const entry of [...activeHubs]) {
          void applyLivePatch(entry);
        }
      }, 120);
    });
  } catch (err) {
    console.warn("[CustomPatches] Live watcher failed:", err?.message || err);
  }
}

function attachHubPatches(win, hubContents) {
  attachMainPatches();
  if (!hubContents || typeof hubContents.on !== "function") {
    return;
  }
  const entry = { win, hubContents };
  activeHubs.add(entry);
  ensureWatcher();

  const onLoad = () => {
    void applyLivePatch(entry);
  };
  const cleanup = () => {
    activeHubs.delete(entry);
    hubContents.off?.("dom-ready", onLoad);
    hubContents.off?.("did-finish-load", onLoad);
  };

  hubContents.on("dom-ready", onLoad);
  hubContents.on("did-finish-load", onLoad);
  win?.once?.("closed", cleanup);
  hubContents.once?.("destroyed", cleanup);

  if (typeof hubContents.isLoadingMainFrame === "function" && !hubContents.isLoadingMainFrame()) {
    onLoad();
  }
}
