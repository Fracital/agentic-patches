"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.attachHubPatches = attachHubPatches;
exports.attachMainPatches = attachMainPatches;
exports.prepareLanguageServerSpawn = prepareLanguageServerSpawn;
exports.registerHostStores = registerHostStores;
exports.onHostStoreWrite = onHostStoreWrite;
exports.onRemoteConnected = onRemoteConnected;
exports.onRemoteDisconnected = onRemoteDisconnected;
exports.registerMainStorage = registerMainStorage;
exports.getLastLocalHubPath = getLastLocalHubPath;
exports.registerTrayRuntime = registerTrayRuntime;
exports.toggleTray = toggleTray;
exports.buildTrayActions = buildTrayActions;
exports.reloadMainLive = reloadMainLive;

const crypto = require("crypto");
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
const BACKGROUNDS_JS_PATH = path.join(PATCH_DIR, "backgrounds.js");
const MAIN_LIVE_PATH = path.join(PATCH_DIR, "mainLive.js");
const ACCOUNT_PROXY_PATH = path.join(PATCH_DIR, "accountProxy.js");
const REMOTE_SYNC_HUB_PATH = path.join(PATCH_DIR, "remoteSyncHub.js");
const ECHO_SUPPRESS_TTL_MS = 2500;

const localClientId = `${os.hostname()}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
const activeHubs = new Set();
const cssKeyByContents = new WeakMap();
const hostIdByContents = new WeakMap();
const remoteClientsByHostId = new Map();
const remoteWindowsByHostId = new Map();
const suppressEchoByHostId = new Map();

let registeredHostStores = null;
let registeredMainStorage = null;
let lastLocalHubPath = "/";
let trayRuntime = null;
let mainLiveModule = null;
let mainReloadTimer;
let hubServer = null;
let watcherStarted = false;
let reloadTimer;
let mainPatchesPromise = null;
let proxyModule = null;
let syncHubModule = null;

function getSyncHubModule() {
  if (!syncHubModule) {
    const target = fs.existsSync(REMOTE_SYNC_HUB_PATH)
      ? REMOTE_SYNC_HUB_PATH
      : path.join(__dirname, "remoteSyncHub.js");
    try {
      syncHubModule = require(target);
    } catch (err) {
      console.warn("[CustomPatches] Failed to load remoteSyncHub.js:", err?.message || err);
      return null;
    }
  }
  return syncHubModule;
}

function getProxyManager() {
  if (!proxyModule) {
    const target = fs.existsSync(ACCOUNT_PROXY_PATH)
      ? ACCOUNT_PROXY_PATH
      : path.join(__dirname, "accountProxy.js");
    try {
      proxyModule = require(target);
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

function resolveWindowContents(win) {
  const out = [];
  if (!win) return out;
  try {
    const utils = require("./utils");
    const hubWc = typeof utils?.getHubWebContents === "function" ? utils.getHubWebContents(win) : null;
    if (hubWc && !hubWc.isDestroyed?.()) {
      out.push(hubWc);
    }
  } catch {}
  if (win.webContents && !win.webContents.isDestroyed?.() && !out.includes(win.webContents)) {
    out.push(win.webContents);
  }
  return out;
}

function getRemoteContextForSender(sender) {
  const hostId = sender ? hostIdByContents.get(sender) || null : null;
  const client = hostId ? remoteClientsByHostId.get(hostId) || null : null;
  return { hostId, client };
}

function sendToLiveRemoteWindows(hostId, channel, payload) {
  const wcSet = remoteWindowsByHostId.get(hostId);
  if (!wcSet) return;
  for (const wc of [...wcSet]) {
    if (!wc || wc.isDestroyed?.()) {
      wcSet.delete(wc);
      continue;
    }
    try {
      wc.send(channel, payload);
    } catch {}
  }
}

function hydrateHostStore(hostId, rawChanges) {
  if (!hostId || !rawChanges || typeof rawChanges !== "object") return;
  const mod = getSyncHubModule();
  if (!mod) return;

  const filtered = {};
  for (const [k, v] of Object.entries(rawChanges)) {
    if (mod.isSyncedStorageKey(k)) {
      filtered[k] = v;
    }
  }
  if (Object.keys(filtered).length === 0) return;

  let suppressMap = suppressEchoByHostId.get(hostId);
  if (!suppressMap) {
    suppressMap = new Map();
    suppressEchoByHostId.set(hostId, suppressMap);
  }
  const until = Date.now() + ECHO_SUPPRESS_TTL_MS;
  for (const [k, v] of Object.entries(filtered)) {
    suppressMap.set(k, { until, value: v });
  }

  try {
    const store = registeredHostStores?.get?.(hostId);
    if (store && typeof store.updateItems === "function") {
      store.updateItems(filtered);
    }
  } catch (err) {
    console.warn("[CustomPatches] Failed to hydrate host store:", err?.message || err);
  }
}

function buildOnboardingSuppressionPatch(activeEmail = null) {
  const patch = {
    "agy.onboarding.welcomeModalSeen": "true",
    "jetski.onboarding.cloudResourceDisclosureSeen": "true",
    "agy.workflows.deprecation_banner_dismissed": "true",
    "ide-install-wizard-shown": "true",
    "agy.onboarding.lastLoginIsGcpTos": "false",
  };
  if (typeof activeEmail === "string" && activeEmail.trim()) {
    patch["agy.onboarding.lastLoginUsername"] = activeEmail.trim();
  }
  return patch;
}

function syncOnboardingStorageToStore(store, activeEmail = null) {
  if (!store || typeof store.updateItems !== "function") return;
  try {
    const patch = buildOnboardingSuppressionPatch(activeEmail);
    const existing = typeof store.getItemsSync === "function" ? store.getItemsSync() : null;
    if (existing && typeof existing === "object") {
      if (existing["agy.onboarding.lastLoginIsGcpTos"] === "true") {
        patch["agy.onboarding.lastLoginIsGcpTos"] = "true";
      }
      if (existing.runInBackground === undefined) {
        patch.runInBackground = "true";
      }
      const diff = {};
      for (const [k, v] of Object.entries(patch)) {
        if (existing[k] !== v) diff[k] = v;
      }
      if (Object.keys(diff).length === 0) return;
      void Promise.resolve(store.updateItems(diff)).catch(() => {});
      return;
    }
    void Promise.resolve(store.updateItems(patch)).catch(() => {});
  } catch {}
}

function syncOnboardingStorageEverywhere(activeEmail = null) {
  syncOnboardingStorageToStore(registeredMainStorage, activeEmail);
  if (registeredHostStores && typeof registeredHostStores.values === "function") {
    try {
      for (const store of registeredHostStores.values()) {
        syncOnboardingStorageToStore(store, activeEmail);
      }
    } catch {}
  }
}

function broadcastStateChange(status) {
  for (const entry of [...activeHubs]) {
    const { win, hubContents } = entry;
    if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
      activeHubs.delete(entry);
      continue;
    }
    if (hostIdByContents.has(hubContents)) {
      continue;
    }
    try {
      hubContents.send("agy-account:state-changed", status);
    } catch {}
  }
}

function broadcastLocalSyncEvent(eventPayload, excludeSender = null, targetHostId = null) {
  for (const entry of [...activeHubs]) {
    const { win, hubContents } = entry;
    if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
      activeHubs.delete(entry);
      continue;
    }
    if (excludeSender && hubContents === excludeSender) continue;
    const entryHostId = hostIdByContents.get(hubContents) || null;
    if (entryHostId !== (targetHostId || null)) continue;
    try {
      hubContents.send("agy-sync:event", eventPayload);
    } catch {}
  }
}

function registerIpcHandlers(mgr) {
  try {
    const { ipcMain } = require("electron");
    if (!ipcMain || typeof ipcMain.handle !== "function") return;

    const requireLocalMgr = () => {
      if (!mgr) throw new Error("AccountProxyManager unavailable");
      return mgr;
    };

    const callRemoteOrLocal = async (event, method, route, body, localFn) => {
      const { client } = getRemoteContextForSender(event?.sender);
      if (client) {
        try {
          return await client.callAccount(method, route, body);
        } catch (err) {
          const msg = String(err?.message || err || "");
          if (
            /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|socket|hub|not connected/i.test(msg) &&
            mgr
          ) {
            return localFn();
          }
          throw err;
        }
      }
      return localFn();
    };

    const channels = {
      "agy-account:status": (event) =>
        callRemoteOrLocal(event, "GET", "/account/status", undefined, () => requireLocalMgr().getStatus()),
      "agy-account:usage": (event, opts) => {
        const force = Boolean(opts?.forceRefresh);
        return callRemoteOrLocal(
          event,
          "GET",
          `/account/usage?force=${force ? "1" : "0"}`,
          undefined,
          () => requireLocalMgr().getUsageSummary(force)
        );
      },
      "agy-account:switch": (event, name, opts) =>
        callRemoteOrLocal(event, "POST", "/account/switch", { name, opts: opts || {} }, () =>
          requireLocalMgr().switchProfile(name, opts || {})
        ),
      "agy-account:setAutoSwitch": (event, enabled) =>
        callRemoteOrLocal(event, "POST", "/account/auto-switch", { enabled: Boolean(enabled) }, () =>
          requireLocalMgr().setAutoSwitch(Boolean(enabled))
        ),
      "agy-account:getConfig": (event) =>
        callRemoteOrLocal(event, "GET", "/account/config", undefined, () =>
          requireLocalMgr().getAgenticConfig()
        ),
      "agy-account:saveConfig": (event, partial) =>
        callRemoteOrLocal(event, "POST", "/account/config", partial || {}, () =>
          requireLocalMgr().saveAgenticConfig(partial || {})
        ),
      // Remote profile sync always pulls from the configured SSH server onto the local machine.
      "agy-account:syncRemote": (_event, opts) => requireLocalMgr().syncRemoteProfiles(opts || {}),
      "agy-account:saveLocalProfile": (event, name) =>
        callRemoteOrLocal(event, "POST", "/account/save-local", { name }, () =>
          requireLocalMgr().saveLocalProfile(name)
        ),
      "agy-account:saveAiStudioProfile": (event, name, apiKey, model) =>
        callRemoteOrLocal(event, "POST", "/account/save-aistudio", { name, apiKey, model }, () =>
          requireLocalMgr().saveAiStudioProfile(name, apiKey, model)
        ),
      "agy-account:saveClaudeDesktopProfile": (event, name, opts) =>
        callRemoteOrLocal(event, "POST", "/account/save-claude", { name, ...(opts || {}) }, () =>
          requireLocalMgr().saveClaudeDesktopProfile(name, opts || {})
        ),
      "agy-account:removeProfile": (event, name) =>
        callRemoteOrLocal(event, "POST", "/account/remove", { name }, () =>
          requireLocalMgr().removeProfile(name)
        ),
      "agy-account:enableProfile": (event, name) =>
        callRemoteOrLocal(event, "POST", "/account/enable", { name }, () =>
          requireLocalMgr().enableProfile(name)
        ),
      "agy-account:getIdentity": (event) =>
        callRemoteOrLocal(event, "GET", "/account/identity", undefined, () =>
          requireLocalMgr().getIdentity()
        ),
      "agy-browser:open": async (_event, targetUrl) => {
        const { BrowserWindow } = require("electron");
        const safeUrl =
          typeof targetUrl === "string" && /^https?:\/\//i.test(targetUrl.trim())
            ? targetUrl.trim()
            : "https://aistudio.google.com/apikey";
        const browserWin = new BrowserWindow({
          width: 1280,
          height: 860,
          title: "Antigravity Integrated Browser",
          autoHideMenuBar: true,
          webPreferences: {
            partition: "persist:agy-browser",
            nodeIntegration: false,
            contextIsolation: true,
          },
        });
        const cleanUa = browserWin.webContents
          .getUserAgent()
          .replace(/\s*Electron\/[\d.]+/gi, "")
          .replace(/\s*Antigravity\/[\d.]+/gi, "");
        browserWin.webContents.setUserAgent(cleanUa);
        await browserWin.loadURL(safeUrl);
        browserWin.show();
        browserWin.focus();
        return { ok: true, url: safeUrl };
      },
      "agy-sync:get-state": async (event) => {
        const { client } = getRemoteContextForSender(event?.sender);
        if (client) {
          const state = await client.getState();
          return {
            ...state,
            isRemote: true,
            hostLabel: state?.hostName || client.destination || client.hostId,
            clientId: localClientId,
          };
        }
        return {
          ...(hubServer ? hubServer.getSnapshot() : { storage: {}, drafts: {} }),
          isRemote: false,
          hostLabel: os.hostname(),
          clientId: localClientId,
        };
      },
      "agy-sync:update-draft": async (event, payload) => {
        const draftPayload = {
          ...(payload && typeof payload === "object" ? payload : {}),
          clientId: localClientId,
          clientLabel: os.hostname(),
        };
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        let res;
        if (client) {
          res = await client.updateDraft(draftPayload);
        } else if (hubServer) {
          res = hubServer.receiveDraft(draftPayload);
        } else {
          res = { ok: false };
        }
        const draftEvent = { type: "draft", ...(res?.draft || draftPayload) };
        broadcastLocalSyncEvent(draftEvent, event?.sender || null, hostId || null);
        return res;
      },
      "agy-sync:push-storage": async (event, payload) => {
        const changes =
          payload && typeof payload === "object" && payload.changes && typeof payload.changes === "object"
            ? payload.changes
            : payload && typeof payload === "object"
              ? payload
              : {};
        const { client } = getRemoteContextForSender(event?.sender);
        if (client) {
          return client.pushStorage(changes, localClientId);
        }
        if (hubServer) {
          return hubServer.applyIncomingStorage(changes, localClientId);
        }
        return { ok: false, changes: {} };
      },
    };

    for (const [channel, handler] of Object.entries(channels)) {
      try {
        ipcMain.removeHandler?.(channel);
      } catch {}
      ipcMain.handle(channel, handler);
    }
  } catch (err) {
    console.warn("[CustomPatches] Failed to register IPC handlers:", err?.message || err);
  }
}

function attachMainPatches() {
  if (mainPatchesPromise) return mainPatchesPromise;

  const mgr = getProxyManager();
  const syncMod = getSyncHubModule();
  registerIpcHandlers(mgr);

  if (mgr) {
    mgr.onStateChange((status) => {
      syncOnboardingStorageEverywhere(status?.activeEmail || null);
      broadcastStateChange(status);
      hubServer?.broadcastAccount(status);
    });
  }

  const tasks = [];

  if (syncMod && !hubServer) {
    hubServer = new syncMod.RemoteSyncHubServer({
      accountManager: mgr,
      onLocalStorageUpdate: (changes) => {
        if (registeredMainStorage && typeof registeredMainStorage.updateItems === "function") {
          try {
            registeredMainStorage.updateItems(changes);
          } catch (err) {
            console.warn("[CustomPatches] Failed to update main storage:", err?.message || err);
          }
        }
        broadcastLocalSyncEvent({ type: "storage", changes }, null, null);
      },
    });
    tasks.push(
      hubServer.start().catch((err) => {
        console.warn("[CustomPatches] Sync hub failed to start:", err?.message || err);
      })
    );
  }

  if (mgr) {
    tasks.push(
      mgr
        .ensureStarted()
        .then(() => {
          if (hubServer && mgr.port) {
            hubServer.updateProxyPort(mgr.port);
          }
        })
        .catch((err) => {
          console.warn("[CustomPatches] Account proxy failed to start:", err?.message || err);
        })
    );
  }

  mainPatchesPromise = Promise.all(tasks).then(() => undefined);
  return mainPatchesPromise;
}

function registerHostStores(hostStores) {
  registeredHostStores = hostStores || null;
}

function loadMainLive(forceReload = false) {
  if (!forceReload && mainLiveModule) return mainLiveModule;
  const target = fs.existsSync(MAIN_LIVE_PATH) ? MAIN_LIVE_PATH : path.join(__dirname, "mainLive.js");
  if (!fs.existsSync(target)) return mainLiveModule;
  try {
    const resolved = require.resolve(target);
    if (forceReload && require.cache[resolved]) {
      delete require.cache[resolved];
    }
    const loaded = require(resolved);
    if (loaded && typeof loaded === "object") {
      mainLiveModule = loaded;
    }
  } catch (err) {
    console.warn("[CustomPatches] Failed to load mainLive.js:", err?.message || err);
  }
  return mainLiveModule;
}

function registerTrayRuntime(ctx) {
  trayRuntime = ctx && typeof ctx === "object" ? ctx : null;
  if (trayRuntime) {
    ensureWatcher();
  }
}

function toggleTray() {
  const mod = loadMainLive(false);
  if (mod && typeof mod.toggleTray === "function") {
    try {
      mod.toggleTray(trayRuntime);
      return;
    } catch (err) {
      console.warn("[CustomPatches] mainLive.toggleTray failed:", err?.message || err);
    }
  }
  const utilsMod = trayRuntime?.utilsMod;
  const lsMod = trayRuntime?.lsMod;
  const app = trayRuntime?.app;
  if (!utilsMod || !lsMod) return;
  const wins = (utilsMod.getHubWindows?.() || []).filter((w) => w && !w.isDestroyed?.());
  if (wins.length > 0) {
    for (const w of wins) {
      try {
        w.close();
      } catch {}
    }
  } else {
    utilsMod.showOrCreateWindow?.(lsMod.getLsPort?.() || 0);
    try {
      app?.focus?.({ steal: true });
    } catch {}
  }
}

function buildTrayActions() {
  const mod = loadMainLive(false);
  if (mod && typeof mod.buildTrayActions === "function") {
    try {
      const items = mod.buildTrayActions(trayRuntime);
      if (Array.isArray(items) && items.length > 0) return items;
    } catch (err) {
      console.warn("[CustomPatches] mainLive.buildTrayActions failed:", err?.message || err);
    }
  }
  const app = trayRuntime?.app;
  const appName = typeof app?.getName === "function" ? app.getName() : "Antigravity";
  return [
    { id: "running-agents", label: "No agents running", enabled: false },
    { type: "separator" },
    { label: `Toggle ${appName}`, click: () => toggleTray() },
    { label: "Quit", click: () => app?.quit?.() },
  ];
}

function reloadMainLive() {
  const mod = loadMainLive(true);
  if (!trayRuntime) return false;
  try {
    if (mod && typeof mod.rebuildTray === "function") {
      return Boolean(mod.rebuildTray(trayRuntime));
    }
    if (typeof trayRuntime.trayMod?.createTray === "function") {
      trayRuntime.trayMod.createTray(buildTrayActions(), () => toggleTray());
      return true;
    }
  } catch (err) {
    console.warn("[CustomPatches] Failed to hot-rebuild tray:", err?.message || err);
  }
  return false;
}

function extractSafeHubPath(rawUrl) {
  const mod = loadMainLive(false);
  if (mod && typeof mod.extractSafeHubPath === "function") {
    try {
      return mod.extractSafeHubPath(rawUrl);
    } catch {}
  }
  if (typeof rawUrl !== "string" || !rawUrl) return null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") {
      return null;
    }
    const pathname = parsed.pathname || "/";
    if (pathname.startsWith("/onboarding")) {
      return null;
    }
    return `${pathname}${parsed.search || ""}`;
  } catch {
    return null;
  }
}

function recordLocalHubUrl(hubContents, rawUrl = null) {
  if (!hubContents || hostIdByContents.has(hubContents)) return;
  let candidate = rawUrl;
  if (!candidate) {
    try {
      if (hubContents.isDestroyed?.()) return;
      candidate = typeof hubContents.getURL === "function" ? hubContents.getURL() : "";
    } catch {
      return;
    }
  }
  const safePath = extractSafeHubPath(candidate);
  if (safePath) {
    lastLocalHubPath = safePath;
  }
}

function getLastLocalHubPath() {
  return lastLocalHubPath && lastLocalHubPath.startsWith("/") ? lastLocalHubPath : "/";
}

function registerMainStorage(storageManager) {
  registeredMainStorage = storageManager || null;
  let activeEmail = null;
  try {
    activeEmail = getProxyManager()?.getStatus?.()?.activeEmail || null;
  } catch {}
  syncOnboardingStorageToStore(registeredMainStorage, activeEmail);
}

function onHostStoreWrite(hostId, changes) {
  if (!hostId || !changes || typeof changes !== "object") return;
  const client = remoteClientsByHostId.get(hostId);
  if (!client) return;
  const mod = getSyncHubModule();
  if (!mod) return;

  const now = Date.now();
  const suppressMap = suppressEchoByHostId.get(hostId);
  const filtered = {};

  for (const [k, v] of Object.entries(changes)) {
    if (!mod.isSyncedStorageKey(k)) continue;
    if (suppressMap) {
      const sup = suppressMap.get(k);
      if (sup) {
        if (now > sup.until) {
          suppressMap.delete(k);
        } else if (mod.deepEqual(v, sup.value)) {
          continue;
        }
      }
    }
    filtered[k] = v;
  }

  if (Object.keys(filtered).length === 0) return;
  void client.pushStorage(filtered, localClientId).catch((err) => {
    console.warn("[CustomPatches] Failed to push host store write:", err?.message || err);
  });
}

async function onRemoteConnected({ hostId, destination, socksPort, win, hubInfo } = {}) {
  if (!hostId) return;
  void attachMainPatches();

  const wcs = resolveWindowContents(win);
  const primaryWc = wcs[0] || null;
  if (wcs.length > 0) {
    let wcSet = remoteWindowsByHostId.get(hostId);
    if (!wcSet) {
      wcSet = new Set();
      remoteWindowsByHostId.set(hostId, wcSet);
    }
    for (const wc of wcs) {
      hostIdByContents.set(wc, hostId);
      wcSet.add(wc);
      const removeWindowRef = () => {
        const set = remoteWindowsByHostId.get(hostId);
        if (set) {
          set.delete(wc);
        }
        hostIdByContents.delete(wc);
      };
      win?.once?.("closed", removeWindowRef);
      wc.once?.("destroyed", removeWindowRef);
    }
    if (primaryWc) {
      attachHubPatches(win, primaryWc);
    }
  }

  const mod = getSyncHubModule();
  if (!mod) return;

  const validSocksPort = Number(socksPort) > 0 ? Number(socksPort) : null;
  // Never dial a remote host's loopback port before the SSH SOCKS5 tunnel is up:
  // without socksPort, RemoteSyncClient would hit local 127.0.0.1 and fail with ECONNREFUSED.
  if (destination && !validSocksPort && !hubInfo) {
    return;
  }

  let client = remoteClientsByHostId.get(hostId);
  const needsNewClient =
    !client ||
    (destination && client.destination !== String(destination).trim()) ||
    (validSocksPort && client.socksPort !== validSocksPort);

  if (needsNewClient) {
    if (client) {
      client.stop();
    }
    client = new mod.RemoteSyncClient({ hostId, destination, socksPort: validSocksPort, hubInfo });
    remoteClientsByHostId.set(hostId, client);

    client.onEvent((evt) => {
      if (!evt) return;
      if (evt.type === "storage") {
        const changes = evt.data?.changes;
        if (changes) {
          hydrateHostStore(hostId, changes);
        }
        sendToLiveRemoteWindows(hostId, "agy-sync:event", {
          type: "storage",
          ...(evt.data && typeof evt.data === "object" ? evt.data : {}),
        });
      } else if (evt.type === "draft") {
        sendToLiveRemoteWindows(hostId, "agy-sync:event", {
          type: "draft",
          ...(evt.data && typeof evt.data === "object" ? evt.data : {}),
        });
      } else if (evt.type === "account") {
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", evt.data);
      }
    });

    try {
      await client.start();
    } catch (err) {
      console.warn("[CustomPatches] Remote sync client failed to start:", err?.message || err);
      return;
    }
  }

  try {
    const state = await client.getState();
    if (state?.storage) {
      hydrateHostStore(hostId, state.storage);
    }
    const remoteEmail = state?.accountStatus?.activeEmail || null;
    try {
      const store = registeredHostStores?.get?.(hostId);
      syncOnboardingStorageToStore(store, remoteEmail);
    } catch {}
    if (state?.accountStatus && primaryWc && !primaryWc.isDestroyed?.()) {
      try {
        primaryWc.send("agy-account:state-changed", state.accountStatus);
      } catch {}
    }
    // Automatically mirror the remote host's unified pool (Antigravity OAuth,
    // Google AI Studio keys, and Claude Desktop credentials) onto the local client.
    void client
      .getAccountBundle()
      .then((bundle) => {
        if (!bundle || !bundle.profiles) return;
        const localMgr = getProxyManager();
        if (localMgr && typeof localMgr.applyRemoteCredentialBundle === "function") {
          localMgr.applyRemoteCredentialBundle(bundle, { syncClaude: true });
        }
      })
      .catch(() => {});
  } catch (err) {
    console.warn("[CustomPatches] Initial remote state sync failed:", err?.message || err);
  }
}

function onRemoteDisconnected(hostId) {
  if (!hostId) return;
  const wcSet = remoteWindowsByHostId.get(hostId);
  if (wcSet) {
    for (const wc of [...wcSet]) {
      if (!wc || wc.isDestroyed?.()) {
        wcSet.delete(wc);
      }
    }
    if (wcSet.size > 0) {
      return;
    }
    remoteWindowsByHostId.delete(hostId);
  }

  const client = remoteClientsByHostId.get(hostId);
  if (client) {
    client.stop();
    remoteClientsByHostId.delete(hostId);
  }
  suppressEchoByHostId.delete(hostId);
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
  const bgJs = readTextSafe(BACKGROUNDS_JS_PATH);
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

  if (bgJs) {
    try {
      await hubContents.executeJavaScript(bgJs, true);
    } catch (err) {
      console.warn("[CustomPatches] Failed to inject backgrounds.js:", err?.message || err);
    }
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
      if (filename === "mainLive.js") {
        if (mainReloadTimer) clearTimeout(mainReloadTimer);
        mainReloadTimer = setTimeout(() => {
          mainReloadTimer = undefined;
          reloadMainLive();
        }, 120);
        return;
      }
      if (filename && filename !== "live.css" && filename !== "live.js" && filename !== "backgrounds.js") {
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
  for (const existing of activeHubs) {
    if (existing.hubContents === hubContents) {
      return;
    }
  }
  const entry = { win, hubContents };
  activeHubs.add(entry);
  ensureWatcher();

  const emitWindowVisibility = () => {
    try {
      if (!win || win.isDestroyed?.() || hubContents.isDestroyed?.()) return;
      const visible = Boolean(win.isVisible?.()) && !Boolean(win.isMinimized?.());
      const focused = Boolean(win.isFocused?.());
      hubContents.send("agy-window:visibility", { visible, focused });
    } catch {}
  };
  const onLoad = () => {
    recordLocalHubUrl(hubContents);
    void applyLivePatch(entry).then(emitWindowVisibility);
  };
  const onNav = (_ev, navUrl) => {
    recordLocalHubUrl(hubContents, navUrl);
  };
  const onClose = () => {
    recordLocalHubUrl(hubContents);
  };
  const cleanup = () => {
    activeHubs.delete(entry);
    try {
      if (!hubContents.isDestroyed?.()) {
        hubContents.off?.("dom-ready", onLoad);
        hubContents.off?.("did-finish-load", onLoad);
        hubContents.off?.("did-navigate", onNav);
        hubContents.off?.("did-navigate-in-page", onNav);
      }
      if (win && !win.isDestroyed?.()) {
        win.off?.("close", onClose);
        win.off?.("minimize", emitWindowVisibility);
        win.off?.("restore", emitWindowVisibility);
        win.off?.("hide", emitWindowVisibility);
        win.off?.("show", emitWindowVisibility);
        win.off?.("blur", emitWindowVisibility);
        win.off?.("focus", emitWindowVisibility);
      }
    } catch {}
  };

  hubContents.on("dom-ready", onLoad);
  hubContents.on("did-finish-load", onLoad);
  hubContents.on("did-navigate", onNav);
  hubContents.on("did-navigate-in-page", onNav);
  win?.on?.("close", onClose);
  win?.on?.("minimize", emitWindowVisibility);
  win?.on?.("restore", emitWindowVisibility);
  win?.on?.("hide", emitWindowVisibility);
  win?.on?.("show", emitWindowVisibility);
  win?.on?.("blur", emitWindowVisibility);
  win?.on?.("focus", emitWindowVisibility);
  win?.once?.("closed", cleanup);
  hubContents.once?.("destroyed", cleanup);

  if (typeof hubContents.isLoadingMainFrame === "function" && !hubContents.isLoadingMainFrame()) {
    onLoad();
  }
}
