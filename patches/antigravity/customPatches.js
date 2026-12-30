"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.attachHubPatches = attachHubPatches;
exports.attachMainPatches = attachMainPatches;
exports.prepareLanguageServerSpawn = prepareLanguageServerSpawn;
exports.applyLanguageServerGoEnv = applyLanguageServerGoEnv;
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
exports.reloadRemoteSyncHub = reloadRemoteSyncHub;
exports.configureElectronGpuFlags = configureElectronGpuFlags;
exports.mergeCredentialBundles = mergeCredentialBundles;
exports.syncRemoteAccountBundleFromClient = syncRemoteAccountBundleFromClient;
exports.mergeAccountStatuses = mergeAccountStatuses;
exports.__testApplyLivePatch = applyLivePatch;
exports.isPatchesDisabled = isPatchesDisabled;
exports.__stripPersonaCustomModels = stripPersonaCustomModels;
exports.__resetPatchesGateForTests = resetPatchesGateForTests;
exports.__testIsPatchableHubUrl = isPatchableHubUrl;
exports.__testLoadLivePatchBundle = loadLivePatchBundle;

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
const COS_UI_JS_PATH = path.join(PATCH_DIR, "cosUi.js");
const MAIN_LIVE_PATH = path.join(PATCH_DIR, "mainLive.js");
const ACCOUNT_PROXY_PATH = path.join(PATCH_DIR, "accountProxy.js");
const REAL_BROWSER_AUTH_PATH = path.join(PATCH_DIR, "realBrowserAuth.js");
const REMOTE_SYNC_HUB_PATH = path.join(PATCH_DIR, "remoteSyncHub.js");
const MULTI_MONITOR_PATH = path.join(PATCH_DIR, "multiMonitor.js");
const ECHO_SUPPRESS_TTL_MS = 2500;

// Every mod id the Mods settings page can toggle. When all of them are false the patches stand down
// completely so Antigravity runs as stock. tests/modsMapping.test.mjs keeps this in sync with live.js.
const KNOWN_MODS = [
  "accountSwitcher",
  "neonModelLock",
  "darcyIdentity",
  "customTheme",
  "snowEffect",
  "onboardingBypass",
  "instantSettings",
  "multiMonitor",
  "browserTabBar",
  "tabAutocomplete",
  "personaMod",
  "modelFallback",
  "orchestratorQuotaFallback",
  "tokenmaxxing",
  "voiceAgent",
];
exports.__KNOWN_MODS = KNOWN_MODS;

function resolveAgenticConfigFile() {
  if (process.env.AGENTIC_PATCHES_CONFIG_DIR) {
    return path.join(path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR), "config.json");
  }
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "agentic-patches", "config.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches", "config.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "agentic-patches", "config.json");
}

/**
 * Decide once per process whether the patches should do anything. The language_server spawn args and
 * the account proxy cannot change after launch, so the answer is cached and a restart applies a change.
 * Override with AGY_PATCHES_DISABLED=1 (force off) or =0 (force on).
 */
let patchesGateCache = null;
function getPatchesGate() {
  if (patchesGateCache) return patchesGateCache;
  let gate = { disabled: false, reason: "" };
  const envFlag = String(process.env.AGY_PATCHES_DISABLED || "").trim();
  if (envFlag === "1") {
    gate = { disabled: true, reason: "AGY_PATCHES_DISABLED=1" };
  } else if (envFlag !== "0") {
    try {
      const cfg = JSON.parse(fs.readFileSync(resolveAgenticConfigFile(), "utf8"));
      if (cfg && cfg.patchesEnabled === false) {
        gate = { disabled: true, reason: "patchesEnabled is false" };
      } else if (cfg?.mods && typeof cfg.mods === "object" && KNOWN_MODS.every((id) => cfg.mods[id] === false)) {
        gate = { disabled: true, reason: "all mods are off" };
      }
    } catch {}
  }
  patchesGateCache = gate;
  return gate;
}

function isPatchesDisabled() {
  return getPatchesGate().disabled;
}

function resetPatchesGateForTests() {
  patchesGateCache = null;
}

let stockAuthRestored = false;

/**
 * Drop the persona/MiniMax `custom_models_config` block the patched UI saved into the LS state file.
 * A stock model picker cannot run those entries and fails when one is selected.
 * Returns the new text, or null when there is nothing to remove.
 */
function stripPersonaCustomModels(pbtxt) {
  const text = String(pbtxt || "");
  const start = /^custom_models_config:\s*\{/m.exec(text);
  if (!start) return null;
  let i = start.index + start[0].length;
  let depth = 1;
  let inStr = false;
  for (; i < text.length && depth > 0; i += 1) {
    const c = text[i];
    if (inStr) {
      if (c === "\\") i += 1;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === "{") depth += 1;
    else if (c === "}") depth -= 1;
  }
  if (depth !== 0) return null;
  if (!/persona:|minimax/i.test(text.slice(start.index, i))) return null;
  let end = i;
  if (text[end] === "\r") end += 1;
  if (text[end] === "\n") end += 1;
  return text.slice(0, start.index) + text.slice(end);
}

function scrubStockModelState() {
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const file = path.join(home, ".gemini", "antigravity", "antigravity_state.pbtxt");
  try {
    if (!fs.existsSync(file)) return false;
    const next = stripPersonaCustomModels(fs.readFileSync(file, "utf8"));
    if (next === null) return false;
    fs.copyFileSync(file, `${file}.bak-agy-stock-${Date.now()}`);
    fs.writeFileSync(file, next, { mode: 0o600 });
    return true;
  } catch (err) {
    console.warn("[CustomPatches] Failed to scrub persona models:", err?.message || err);
    return false;
  }
}
/** Stock mode needs a real login in ~/.gemini, not the proxy's placeholder token. */
function restoreStockAuthOnce() {
  if (stockAuthRestored) return;
  stockAuthRestored = true;
  scrubStockModelState();
  try {
    const target = fs.existsSync(ACCOUNT_PROXY_PATH) ? ACCOUNT_PROXY_PATH : path.join(__dirname, "accountProxy.js");
    const res = require(target).restoreStockSessionToken?.();
    console.warn(`[CustomPatches] Patches are off (${getPatchesGate().reason}); stock auth: ${res?.action || "n/a"}${res?.from ? ` from ${res.from}` : ""}`);
  } catch (err) {
    console.warn("[CustomPatches] Failed to restore stock auth:", err?.message || err);
  }
}

const localClientId = `${os.hostname()}-${process.pid}-${crypto.randomBytes(4).toString("hex")}`;
const activeHubs = new Set();
const cssKeyByContents = new WeakMap();
const hostIdByContents = new WeakMap();
const cspRelaxedSessions = new WeakSet();
let gpuFlagsConfigured = false;

/**
 * Enable WebGPU, GPU rasterization, and zero-copy compositing before Electron's
 * app.whenReady() resolves. Skips Vulkan by default unless AGY_ENABLE_VULKAN=1
 * to avoid crashes on Linux Wayland/X11 systems without a working Vulkan ICD.
 */
function configureElectronGpuFlags(electronApp = null) {
  if (gpuFlagsConfigured) return false;
  if (isPatchesDisabled()) return false;
  let app = electronApp;
  if (!app) {
    try {
      app = require("electron")?.app || null;
    } catch {
      return false;
    }
  }
  if (!app || !app.commandLine || typeof app.commandLine.appendSwitch !== "function") {
    return false;
  }
  try {
    if (typeof app.isReady === "function" && app.isReady()) {
      return false;
    }
  } catch {
    return false;
  }
  gpuFlagsConfigured = true;
  try {
    app.commandLine.appendSwitch("enable-unsafe-webgpu");
    app.commandLine.appendSwitch("enable-gpu-rasterization");
    app.commandLine.appendSwitch("enable-zero-copy");
    app.commandLine.appendSwitch("ignore-gpu-blocklist");
    const existingFeatures =
      typeof app.commandLine.getSwitchValue === "function"
        ? String(app.commandLine.getSwitchValue("enable-features") || "")
        : "";
    const featureSet = new Set(
      existingFeatures
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean)
    );
    featureSet.add("CanvasOopRasterization");
    if (process.env.AGY_ENABLE_VULKAN === "1") {
      featureSet.add("Vulkan");
    }
    app.commandLine.appendSwitch("enable-features", [...featureSet].join(","));
    return true;
  } catch (err) {
    console.warn("[CustomPatches] Failed to configure Electron GPU flags:", err?.message || err);
    return false;
  }
}

configureElectronGpuFlags();

function ensureBlobWorkerCspForSession(electronSession) {
  if (!electronSession || cspRelaxedSessions.has(electronSession)) return;
  if (typeof electronSession.webRequest?.onHeadersReceived !== "function") return;
  cspRelaxedSessions.add(electronSession);
  try {
    // Scope to document navigations only: worker-src CSP does not apply to subresources
    // (scripts, stylesheets, images, XHR/fetch), avoiding main-process IPC on every local asset.
    electronSession.webRequest.onHeadersReceived(
      {
        urls:
          process.platform === "win32"
            ? ["http://127.0.0.1/*", "http://localhost/*", "https://127.0.0.1/*", "https://localhost/*"]
            : ["http://127.0.0.1/*", "http://localhost/*"],
        types: ["mainFrame", "subFrame"],
      },
      (details, callback) => {
        const headers = details?.responseHeaders;
        if (!headers || typeof headers !== "object") {
          callback({});
          return;
        }
        let modified = false;
        let nextHeaders = null;
        for (const key of Object.keys(headers)) {
          if (key.toLowerCase() !== "content-security-policy") continue;
          const rawVal = headers[key];
          const values = Array.isArray(rawVal) ? rawVal : [String(rawVal)];
          let keyModified = false;
          const updated = values.map((policy) => {
            if (typeof policy !== "string" || !policy.trim()) return policy;
            if (/\bworker-src\b/i.test(policy)) {
              if (/\bworker-src\b[^;]*\bblob:/i.test(policy)) return policy;
              keyModified = true;
              return policy.replace(/(\bworker-src\b)/i, "$1 blob:");
            }
            keyModified = true;
            return `${policy.replace(/;\s*$/, "")}; worker-src 'self' blob:`;
          });
          if (keyModified) {
            if (!nextHeaders) nextHeaders = { ...headers };
            nextHeaders[key] = updated;
            modified = true;
          }
        }
        callback(modified ? { responseHeaders: nextHeaders } : {});
      }
    );
  } catch {}
}

const remoteClientsByHostId = new Map();
const remoteWindowsByHostId = new Map();
const suppressEchoByHostId = new Map();
const remoteBundleSyncTimersByHostId = new Map();
const remoteBundleSyncInFlightByHostId = new Map();
const remoteFallbackSyncAtByHostId = new Map();
const knownRemoteDestinationsByHostId = new Map();
const remoteDebugErrorsByHostId = new Map();
const REMOTE_DEBUG_ERROR_MAX_ENTRIES = 200;
const REMOTE_BUNDLE_SYNC_INTERVAL_MS = 5 * 60 * 1000;
const REMOTE_FALLBACK_SYNC_COOLDOWN_MS = 30 * 1000;

function ingestRemoteDebugError(hostId, event) {
  if (!event || typeof event !== "object") return;
  const key = hostId || "__default__";
  let list = remoteDebugErrorsByHostId.get(key);
  if (!list) {
    list = [];
    remoteDebugErrorsByHostId.set(key, list);
  }
  const id = typeof event.id === "string" && event.id.trim() ? event.id.trim() : "";
  if (id) {
    const idx = list.findIndex((e) => e && e.id === id);
    if (idx !== -1) list.splice(idx, 1);
  }
  list.push(event);
  while (list.length > REMOTE_DEBUG_ERROR_MAX_ENTRIES) {
    list.shift();
  }
}

function getCachedRemoteDebugErrors(hostId = null) {
  if (hostId && remoteDebugErrorsByHostId.has(hostId)) {
    return remoteDebugErrorsByHostId.get(hostId).slice().reverse();
  }
  const out = [];
  for (const list of remoteDebugErrorsByHostId.values()) {
    for (let i = list.length - 1; i >= 0; i -= 1) {
      out.push(list[i]);
    }
  }
  return out;
}

function clearCachedRemoteDebugErrors(hostId = null) {
  if (hostId) {
    remoteDebugErrorsByHostId.delete(hostId);
  } else {
    remoteDebugErrorsByHostId.clear();
  }
}

function mergeDebugErrorEvents(sources = [], { limit = 50, conversationId = "" } = {}) {
  const mod = getSyncHubModule();
  if (mod && typeof mod.mergeDebugErrors === "function") {
    return mod.mergeDebugErrors(sources, { limit, conversationId });
  }
  const filterConv = String(conversationId || "").trim();
  const maxLimit = Math.max(1, Math.min(REMOTE_DEBUG_ERROR_MAX_ENTRIES, Number(limit) || 50));
  const byId = new Map();
  const anonymous = [];
  let order = 0;
  for (const list of sources) {
    if (!Array.isArray(list)) continue;
    for (const ev of list) {
      if (!ev || typeof ev !== "object") continue;
      if (filterConv && ev.conversationId !== filterConv && ev.trajectoryId !== filterConv) {
        continue;
      }
      const parsedTs = Date.parse(ev.at || "");
      const ts = Number.isFinite(parsedTs) ? parsedTs : 0;
      const id = typeof ev.id === "string" && ev.id.trim() ? ev.id.trim() : "";
      if (id) {
        if (!byId.has(id)) byId.set(id, { ev, ts, order: order++ });
      } else {
        anonymous.push({ ev, ts, order: order++ });
      }
    }
  }
  const combined = [...byId.values(), ...anonymous];
  combined.sort((a, b) => (b.ts !== a.ts ? b.ts - a.ts : a.order - b.order));
  return combined.slice(0, maxLimit).map((item) => item.ev);
}

function resolveDebugErrorRemoteClient(senderCtx) {
  if (senderCtx?.client) {
    return { hostId: senderCtx.hostId || senderCtx.client.hostId || null, client: senderCtx.client };
  }
  for (const [hid, c] of remoteClientsByHostId.entries()) {
    if (c) return { hostId: hid, client: c };
  }
  return { hostId: null, client: null };
}

async function handleDebugErrorsProxyApi({
  apiPath,
  method,
  body,
  senderCtx,
  forwardLocal,
  mgr,
} = {}) {
  let limit = 50;
  let conversationId = "";
  let qs = "";
  try {
    const urlObj = new URL(apiPath || "/_agy/debug-errors", "http://127.0.0.1");
    const rawLimit = urlObj.searchParams.get("limit");
    if (rawLimit !== null && rawLimit !== "") {
      const parsedLimit = Number.parseInt(rawLimit, 10);
      if (Number.isFinite(parsedLimit)) limit = parsedLimit;
    }
    conversationId = urlObj.searchParams.get("conversationId") || "";
    qs = urlObj.search || "";
  } catch {}

  const { hostId: activeHostId, client: activeClient } = resolveDebugErrorRemoteClient(senderCtx);

  if (method === "POST") {
    let parsedBody = body;
    if (typeof body === "string") {
      try {
        parsedBody = JSON.parse(body);
      } catch {
        parsedBody = {};
      }
    }
    const isClear = parsedBody && parsedBody.action === "clear";
    if (isClear) {
      clearCachedRemoteDebugErrors(activeHostId);
      const localTask =
        typeof forwardLocal === "function"
          ? forwardLocal(mgr?.cloudCodePort || 29413, { "x-agy-remote-forwarded": "1" })
          : Promise.resolve({ __agyProxyApi: true, ok: true, status: 200, data: { ok: true, cleared: true }, error: null });
      const remoteTask =
        activeClient && typeof activeClient.requestJson === "function"
          ? activeClient
              .requestJson("POST", "/sync/debug-errors/clear", {}, { timeoutMs: 4500, retryOnAuth: false })
              .catch(() => null)
          : Promise.resolve(null);
      const [localRes] = await Promise.all([localTask, remoteTask]);
      if (localRes && localRes.ok) return localRes;
      if (activeClient) {
        return { __agyProxyApi: true, ok: true, status: 200, data: { ok: true, cleared: true }, error: null };
      }
      return localRes;
    }
  }

  const localRes =
    typeof forwardLocal === "function"
      ? await forwardLocal(mgr?.cloudCodePort || 29413, {})
      : { __agyProxyApi: true, ok: false, status: 503, data: null, error: "Local proxy unavailable" };

  if (method !== "GET") {
    return localRes;
  }

  const localEvents = Array.isArray(localRes?.data?.events) ? localRes.data.events : [];
  const cachedRemote = activeClient ? getCachedRemoteDebugErrors(activeHostId) : getCachedRemoteDebugErrors();
  if (!activeClient && cachedRemote.length === 0) {
    return localRes;
  }

  let fetchedRemote = [];
  if (activeClient && typeof activeClient.requestJson === "function") {
    try {
      const remoteRes = await activeClient.requestJson(
        "GET",
        `/sync/debug-errors${qs}`,
        null,
        { timeoutMs: 4500, retryOnAuth: false }
      );
      if (Array.isArray(remoteRes?.events)) {
        fetchedRemote = remoteRes.events;
        for (let i = fetchedRemote.length - 1; i >= 0; i -= 1) {
          ingestRemoteDebugError(activeHostId, fetchedRemote[i]);
        }
      }
    } catch {}
  }

  const merged = mergeDebugErrorEvents([fetchedRemote, cachedRemote, localEvents], {
    limit,
    conversationId,
  });
  return {
    __agyProxyApi: true,
    ok: true,
    status: 200,
    data: { ok: true, count: merged.length, events: merged },
    error: null,
  };
}

exports.mergeDebugErrorEvents = mergeDebugErrorEvents;
exports.ingestRemoteDebugError = ingestRemoteDebugError;
exports.getCachedRemoteDebugErrors = getCachedRemoteDebugErrors;
exports.clearCachedRemoteDebugErrors = clearCachedRemoteDebugErrors;
exports.handleDebugErrorsProxyApi = handleDebugErrorsProxyApi;

function discoverSshConfigDevboxHost() {
  try {
    const h = String(os.hostname() || "").trim().toLowerCase();
    if (h === "devbox" || h.startsWith("devbox.")) return null;
    const sshCfgPath = path.join(os.homedir(), ".ssh", "config");
    if (!fs.existsSync(sshCfgPath)) return null;
    const raw = fs.readFileSync(sshCfgPath, "utf8");
    if (/^\s*Host\s+(?:[^\n]*\s)?devbox(?:\s|$)/im.test(raw)) {
      return "devbox";
    }
  } catch {}
  return null;
}

function resolveAutoSshSyncTarget(hostId, client, mgr) {
  if (client?.destination) {
    return { hostId: hostId || client.hostId || client.destination, destination: String(client.destination).trim() };
  }
  if (hostId && knownRemoteDestinationsByHostId.has(hostId)) {
    return { hostId, destination: knownRemoteDestinationsByHostId.get(hostId) };
  }
  for (const [hid, dest] of knownRemoteDestinationsByHostId.entries()) {
    if (dest) return { hostId: hid, destination: dest };
  }
  for (const [hid, c] of remoteClientsByHostId.entries()) {
    if (c?.destination) return { hostId: hid, destination: String(c.destination).trim() };
  }
  try {
    const configuredHost = String(mgr?.getAgenticConfig?.()?.remoteSync?.host || "").trim();
    if (configuredHost) {
      return { hostId: hostId || configuredHost, destination: configuredHost };
    }
  } catch {}
  const sshDevbox = discoverSshConfigDevboxHost();
  if (sshDevbox) {
    return { hostId: hostId || sshDevbox, destination: sshDevbox };
  }
  return null;
}

function statusMissingClaude(st) {
  const profiles = Array.isArray(st?.profiles) ? st.profiles : [];
  const hasClaude = profiles.some(
    (p) => p && (p.hasCredentials || p.hasToken) && String(p.authMethod || p.type || "").toLowerCase() === "claude"
  );
  return !hasClaude;
}

let registeredHostStores = null;
let registeredMainStorage = null;
let lastLocalHubPath = "/";
let trayRuntime = null;
let mainLiveModule = null;
let mainLiveChecked = false;
let mainReloadTimer;
let livePatchCache = null;
let livePatchRevision = 0;
let hubServer = null;
let watcherStarted = false;
let reloadTimer;
let mainPatchesPromise = null;
let proxyModule = null;
let realBrowserAuthModule = null;
let syncHubModule = null;
let remoteSyncReloadTimer;
let hubServerOpts = null;
let multiMonitorModule = null;
let multiMonitorController = null;
let multiMonitorReloadTimer;

function getRealBrowserAuthModule() {
  if (realBrowserAuthModule) return realBrowserAuthModule;
  const target = fs.existsSync(REAL_BROWSER_AUTH_PATH)
    ? REAL_BROWSER_AUTH_PATH
    : path.join(__dirname, "realBrowserAuth.js");
  try {
    realBrowserAuthModule = require(target);
    return realBrowserAuthModule;
  } catch {
    throw new Error("Real browser sign-in is unavailable. Re-apply agentic-patches and restart Antigravity.");
  }
}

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

function getAgenticConfigFilePath() {
  if (process.env.AGENTIC_PATCHES_CONFIG_DIR) {
    return path.join(path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR), "config.json");
  }
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "agentic-patches", "config.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches", "config.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "agentic-patches", "config.json");
}

function readAgenticConfigFallback() {
  try {
    const cfgPath = getAgenticConfigFilePath();
    if (!fs.existsSync(cfgPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function saveAgenticConfigFallback(partial) {
  try {
    const cfgPath = getAgenticConfigFilePath();
    const cur = readAgenticConfigFallback();
    const next = { ...cur, ...(partial && typeof partial === "object" ? partial : {}) };
    fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
    const tmp = `${cfgPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, JSON.stringify(next, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, cfgPath);
  } catch (err) {
    console.warn("[CustomPatches] Failed to persist multi-monitor config:", err?.message || err);
  }
}

function resolveWindowStateMod() {
  try {
    return require("./windowState");
  } catch {
    return null;
  }
}

function resolveMultiMonitorRuntime() {
  let utilsMod = trayRuntime?.utilsMod || null;
  let lsMod = trayRuntime?.lsMod || null;
  if (!utilsMod) {
    try {
      utilsMod = require("./utils");
    } catch {}
  }
  if (!lsMod) {
    try {
      lsMod = require("./languageServer");
    } catch {}
  }
  return {
    utilsMod,
    lsMod,
    windowStateMod: resolveWindowStateMod(),
  };
}

function getWindowRoleForContents(mm, hubContents) {
  if (!mm || !hubContents) return "primary";
  if (mm.secondaryEntry && mm.secondaryEntry.hubContents === hubContents) {
    return "secondary";
  }
  return "primary";
}

function broadcastMultiMonitorState(state) {
  for (const entry of [...activeHubs]) {
    const { win, hubContents } = entry;
    if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
      activeHubs.delete(entry);
      continue;
    }
    try {
      const windowRole = getWindowRoleForContents(multiMonitorController, hubContents);
      hubContents.send("agy-multimonitor:state", { ...state, windowRole });
    } catch {}
  }
}

function getMultiMonitorController(mgr = null, forceReload = false) {
  if (!forceReload && multiMonitorController) return multiMonitorController;
  const target = fs.existsSync(MULTI_MONITOR_PATH)
    ? MULTI_MONITOR_PATH
    : path.join(__dirname, "multiMonitor.js");
  if (!fs.existsSync(target)) return multiMonitorController;
  try {
    const resolved = require.resolve(target);
    if (forceReload && require.cache[resolved]) {
      delete require.cache[resolved];
    }
    multiMonitorModule = require(resolved);
  } catch (err) {
    console.warn("[CustomPatches] Failed to load multiMonitor.js:", err?.message || err);
    return multiMonitorController;
  }
  if (typeof multiMonitorModule?.MultiMonitorController !== "function") {
    return multiMonitorController;
  }
  if (forceReload && multiMonitorController) {
    try {
      multiMonitorController.dispose();
    } catch {}
    multiMonitorController = null;
  }
  const activeMgr = mgr || getProxyManager();
  let electronMod = null;
  try {
    electronMod = require("electron");
  } catch {}
  const runtime = resolveMultiMonitorRuntime();
  multiMonitorController = new multiMonitorModule.MultiMonitorController({
    electron: electronMod,
    utilsMod: runtime.utilsMod,
    lsMod: runtime.lsMod,
    windowStateMod: runtime.windowStateMod,
    loadConfig: () => {
      if (activeMgr && typeof activeMgr.getAgenticConfig === "function") {
        return activeMgr.getAgenticConfig();
      }
      return readAgenticConfigFallback();
    },
    saveConfig: (partial) => {
      if (activeMgr && typeof activeMgr.saveAgenticConfig === "function") {
        return activeMgr.saveAgenticConfig(partial);
      }
      return saveAgenticConfigFallback(partial);
    },
    broadcastFn: broadcastMultiMonitorState,
    log: (...args) => console.warn(...args),
  });
  return multiMonitorController;
}

function reloadMultiMonitor() {
  try {
    const mm = getMultiMonitorController(getProxyManager(), true);
    if (!mm) return false;
    mm.init();
    for (const entry of [...activeHubs]) {
      if (entry.win?.isDestroyed?.() || entry.hubContents?.isDestroyed?.()) {
        activeHubs.delete(entry);
        continue;
      }
      mm.attachWindow(entry.win, entry.hubContents);
    }
    broadcastMultiMonitorState(mm.getState());
    return true;
  } catch (err) {
    console.warn("[CustomPatches] Failed to hot-reload multiMonitor.js:", err?.message || err);
    return false;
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
  const now = Date.now();
  for (const [sk, entry] of suppressMap.entries()) {
    if (!entry || now > entry.until) suppressMap.delete(sk);
  }
  const until = now + ECHO_SUPPRESS_TTL_MS;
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

function readExternalSyncHubInfo() {
  try {
    const stateDir =
      getSyncHubModule()?.resolveStateDir?.() ||
      path.join(process.env.XDG_STATE_HOME || path.join(os.homedir(), ".local", "state"), "agy-account");
    const syncHubPath = path.join(stateDir, "sync-hub.json");
    if (!fs.existsSync(syncHubPath)) return null;
    const info = JSON.parse(fs.readFileSync(syncHubPath, "utf8"));
    if (!info?.port || !info?.token || !info?.pid || Number(info.pid) === process.pid) return null;
    try {
      process.kill(Number(info.pid), 0);
    } catch (err) {
      if (err?.code === "ESRCH") return null;
    }
    return { port: Number(info.port), token: String(info.token), pid: Number(info.pid) };
  } catch {
    return null;
  }
}

async function forwardDraftToExternalSyncHub(draftPayload) {
  const info = readExternalSyncHubInfo();
  if (!info) return null;
  try {
    const body = Buffer.from(JSON.stringify(draftPayload), "utf8");
    const http = require("node:http");
    return await new Promise((resolve) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: info.port,
          path: "/sync/draft",
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(body.length),
            Authorization: `Bearer ${info.token}`,
          },
          timeout: 2000,
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("error", () => resolve(null));
          res.on("end", () => {
            try {
              resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
            } catch {
              resolve(null);
            }
          });
        }
      );
      req.on("error", () => resolve(null));
      req.on("timeout", () => {
        req.destroy();
        resolve(null);
      });
      req.write(body);
      req.end();
    });
  } catch {
    return null;
  }
}

let externalHubSseTimer = null;
let externalHubSseReq = null;
let externalHubSsePort = 0;

function ensureExternalSyncHubBridge() {
  const info = readExternalSyncHubInfo();
  if (!info) return;
  if (externalHubSseReq && externalHubSsePort === info.port) return;
  if (externalHubSseReq) {
    try {
      externalHubSseReq.destroy();
    } catch {}
    externalHubSseReq = null;
  }
  externalHubSsePort = info.port;
  try {
    const http = require("node:http");
    const resetBridge = () => {
      if (externalHubSseReq === req) {
        externalHubSseReq = null;
        externalHubSsePort = 0;
      }
    };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: info.port,
        path: "/sync/events",
        method: "GET",
        headers: { Authorization: `Bearer ${info.token}` },
      },
      (res) => {
        if ((res.statusCode || 0) !== 200) {
          res.resume();
          resetBridge();
          return;
        }
        const MAX_SSE_BUF_BYTES = 1024 * 1024;
        let buf = "";
        res.on("data", (chunk) => {
          buf += chunk.toString("utf8");
          if (buf.length > MAX_SSE_BUF_BYTES) {
            buf = "";
            try {
              req.destroy();
            } catch {}
            resetBridge();
            return;
          }
          const frames = buf.split("\n\n");
          buf = frames.pop() || "";
          for (const frame of frames) {
            let evType = "";
            let evData = "";
            for (const line of frame.split(/\r?\n/)) {
              if (line.startsWith("event:")) evType = line.slice(6).trim();
              else if (line.startsWith("data:")) evData += line.slice(5).trim();
            }
            if (evType === "draft" && evData) {
              try {
                const draft = JSON.parse(evData);
                if (draft && draft.clientId !== localClientId) {
                  broadcastLocalSyncEvent({ type: "draft", ...draft }, null, null);
                }
              } catch {}
            }
          }
        });
        res.on("end", resetBridge);
        res.on("close", resetBridge);
        res.on("error", resetBridge);
      }
    );
    req.on("error", resetBridge);
    req.end();
    externalHubSseReq = req;
  } catch {
    externalHubSseReq = null;
    externalHubSsePort = 0;
  }
}

function mergeAccountStatuses(remoteSt, localSt) {
  if (!remoteSt) return localSt;
  if (!localSt) return remoteSt;
  const byKey = new Map();
  const normalizeType = (raw) => {
    const s = String(raw || "").trim().toLowerCase();
    if (s === "claude" || s === "opencode") return s;
    return "antigravity";
  };
  const remoteDisabledProfiles = new Set(
    Array.isArray(remoteSt.disabledProfiles) ? remoteSt.disabledProfiles : []
  );
  const localDisabledProfiles = new Set(
    Array.isArray(localSt.disabledProfiles) ? localSt.disabledProfiles : []
  );
  const remoteDisabledEmails = new Set(
    (Array.isArray(remoteSt.disabledEmails) ? remoteSt.disabledEmails : []).map((e) =>
      String(e || "").trim().toLowerCase()
    )
  );
  const localDisabledEmails = new Set(
    (Array.isArray(localSt.disabledEmails) ? localSt.disabledEmails : []).map((e) =>
      String(e || "").trim().toLowerCase()
    )
  );
  const remoteKeys = new Set();
  const keyOf = (p) => {
    const type = normalizeType(p?.authMethod || p?.type);
    const email = String(p?.email || "").trim().toLowerCase();
    const name = String(p?.name || "").trim().toLowerCase();
    return `${type}:${email || name}`;
  };
  const isExplicitlyDisabled = (p, isRemote) => {
    if (!p) return false;
    if (p.inPool === false) return true;
    const dProfiles = isRemote ? remoteDisabledProfiles : localDisabledProfiles;
    const dEmails = isRemote ? remoteDisabledEmails : localDisabledEmails;
    if (p.name && dProfiles.has(p.name)) return true;
    const type = normalizeType(p?.authMethod || p?.type);
    const email = String(p?.email || "").trim().toLowerCase();
    if (email && email.includes("@") && dEmails.has(`${type}:${email}`)) return true;
    return false;
  };
  const addList = (list, isRemote) => {
    if (!Array.isArray(list)) return;
    for (const p of list) {
      if (!p || typeof p !== "object") continue;
      const k = keyOf(p);
      if (isRemote) remoteKeys.add(k);
      const disabled = isExplicitlyDisabled(p, isRemote);
      const normalized = disabled ? { ...p, inPool: false } : { ...p };
      const prev = byKey.get(k);
      if (!prev) {
        const nextEntry = { ...normalized };
        if (Object.prototype.hasOwnProperty.call(normalized, "nickname")) {
          nextEntry.nickname =
            typeof normalized.nickname === "string" && normalized.nickname.trim()
              ? normalized.nickname.trim()
              : null;
        }
        if (Object.prototype.hasOwnProperty.call(normalized, "plan")) {
          nextEntry.plan =
            typeof normalized.plan === "string" && normalized.plan.trim()
              ? normalized.plan.trim()
              : null;
        }
        byKey.set(k, nextEntry);
      } else {
        const pHasCreds = Boolean(normalized.hasCredentials || normalized.hasToken);
        const prevHasCreds = Boolean(prev.hasCredentials || prev.hasToken);
        const mergedNickname =
          (typeof prev.nickname === "string" && prev.nickname.trim()) ||
          (typeof normalized.nickname === "string" && normalized.nickname.trim()) ||
          null;
        const mergedPlan =
          (typeof prev.plan === "string" && prev.plan.trim()) ||
          (typeof normalized.plan === "string" && normalized.plan.trim()) ||
          null;
        // Remote pool state is authoritative so stale local copies neither resurrect removed accounts nor keep re-enabled ones disabled.
        if (!isRemote && remoteKeys.has(k)) {
          const pickNew = Boolean(pHasCreds && !prevHasCreds);
          const merged = pickNew ? { ...prev, ...normalized } : { ...normalized, ...prev };
          merged.inPool = prev.inPool === false ? false : (prev.inPool !== undefined ? prev.inPool : true);
          merged.nickname = mergedNickname;
          merged.plan = mergedPlan;
          byKey.set(k, merged);
        } else {
          const pickNew = Boolean(pHasCreds && !prevHasCreds) || Boolean(normalized.active && !prev.active);
          const merged = pickNew ? { ...prev, ...normalized } : { ...normalized, ...prev };
          if (prev.inPool === false || normalized.inPool === false) merged.inPool = false;
          merged.nickname = mergedNickname;
          merged.plan = mergedPlan;
          byKey.set(k, merged);
        }
      }
    }
  };
  addList(remoteSt.profiles, true);
  addList(localSt.profiles, false);
  const winningActive = remoteSt.activeProfile || localSt.activeProfile || null;
  const winningEmail = String(remoteSt.activeEmail || localSt.activeEmail || "").trim().toLowerCase();
  const mergedProfiles = Array.from(byKey.values()).map((p) => {
    if (!p || typeof p !== "object") return p;
    if (normalizeType(p.authMethod || p.type) !== "antigravity") return p;
    if (!winningActive && !winningEmail) return p;
    const matchesActive =
      p.inPool !== false &&
      ((winningActive && p.name === winningActive) ||
        (!winningActive && winningEmail && String(p.email || "").trim().toLowerCase() === winningEmail));
    return { ...p, active: Boolean(matchesActive) };
  });
  const outDisabledProfiles = new Set();
  const outDisabledEmails = new Set();
  const enabledProfileNames = new Set();
  const enabledEmailKeys = new Set();
  for (const p of mergedProfiles) {
    if (!p || typeof p !== "object") continue;
    const type = normalizeType(p.authMethod || p.type);
    const email = String(p.email || "").trim().toLowerCase();
    const ek = email && email.includes("@") ? `${type}:${email}` : null;
    if (p.inPool === false) {
      if (p.name) outDisabledProfiles.add(p.name);
      if (ek) outDisabledEmails.add(ek);
    } else {
      if (p.name) enabledProfileNames.add(p.name);
      if (ek) enabledEmailKeys.add(ek);
    }
  }
  for (const name of remoteDisabledProfiles) {
    if (!enabledProfileNames.has(name)) outDisabledProfiles.add(name);
  }
  for (const ek of remoteDisabledEmails) {
    if (!enabledEmailKeys.has(ek)) outDisabledEmails.add(ek);
  }
  const mergedPoolCount = mergedProfiles.filter(
    (p) => p && (p.hasCredentials || p.hasToken) && p.inPool !== false
  ).length;
  const activeMergedProfile = mergedProfiles.find((p) => p && p.active) || null;
  const sameActive =
    !winningActive || !localSt.activeProfile || localSt.activeProfile === winningActive;
  const planTierRank = (raw) => {
    const s = String(raw || "").trim().toLowerCase();
    if (!s) return 0;
    if (s.includes("ultra") || s === "g1-ultra-tier") return 5;
    if (s.includes("max")) return 4;
    if (s.includes("pro") || s === "g1-pro-tier") return 3;
    if (s.includes("teams")) return 2;
    if (s.includes("free") || s === "free-tier") return 1;
    return 0;
  };
  const pickBestPlan = (plans) => {
    let best = null;
    let bestRank = 0;
    for (const raw of plans) {
      const s = typeof raw === "string" ? raw.trim() : "";
      if (!s) continue;
      const rank = planTierRank(s);
      if (rank > bestRank || (!best && rank === bestRank)) {
        best = rank === 5 ? "Ultra" : rank === 4 ? "Max" : rank === 3 ? "Pro" : rank === 1 ? "Free" : s;
        bestRank = rank;
      }
    }
    return best;
  };
  const agyProfilePlans = mergedProfiles
    .filter((p) => p && typeof p === "object" && normalizeType(p.authMethod || p.type) === "antigravity" && p.hasCredentials !== false && p.hasToken !== false)
    .map((p) => p.plan);
  const activePlan = pickBestPlan([
    remoteSt.activePlan,
    localSt.activePlan,
    remoteSt.poolPlan,
    localSt.poolPlan,
    activeMergedProfile?.plan,
    ...agyProfilePlans,
  ]);
  return {
    ...localSt,
    ...remoteSt,
    localCloudCodePort: localSt.cloudCodePort || null,
    activePlan,
    disabledProfiles: Array.from(outDisabledProfiles),
    disabledEmails: Array.from(outDisabledEmails),
    profiles: mergedProfiles,
    poolCount: mergedPoolCount,
    claudeUsage: remoteSt.claudeUsage || localSt.claudeUsage || null,
  };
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
            /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EPIPE|socket|hub|not connected|not found|404/i.test(msg) &&
            mgr
          ) {
            return localFn();
          }
          throw err;
        }
      }
      return localFn();
    };

    const resolveAgyStateDir = () => {
      if (process.env.AGY_ACCOUNT_STATE_DIR) {
        return path.resolve(process.env.AGY_ACCOUNT_STATE_DIR);
      }
      if (process.env.AGY_STATE_DIR) {
        return path.resolve(process.env.AGY_STATE_DIR);
      }
      const home = os.homedir();
      if (process.platform === "win32") {
        return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy-account");
      }
      return path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "agy-account");
    };

    const resolveAntigravityOAuthClient = (mgr, stateDir, opts = {}) => {
      const explicitId = String(opts?.clientId || "").trim();
      const explicitSecret = String(opts?.clientSecret || "").trim();
      if (explicitId && explicitSecret) {
        return { clientId: explicitId, clientSecret: explicitSecret };
      }

      let matchData = {};
      try {
        const matchPath = path.join(stateDir, "oauth_client_match.json");
        if (fs.existsSync(matchPath)) {
          matchData = JSON.parse(fs.readFileSync(matchPath, "utf8")) || {};
        }
      } catch {}

      const directId = String(matchData.clientId || matchData.client_id || "").trim();
      const directSecret = String(matchData.clientSecret || matchData.client_secret || "").trim();
      if (directId && directSecret) {
        return { clientId: directId, clientSecret: directSecret };
      }

      const extractor =
        typeof mgr?.extractOAuthClientPairs === "function"
          ? mgr.extractOAuthClientPairs()
          : typeof mgr?.extractOAuthClientsFromBinary === "function"
            ? mgr.extractOAuthClientsFromBinary()
            : null;
      const clientIds = Array.isArray(extractor?.clientIds) ? extractor.clientIds : [];
      const clientSecrets = Array.isArray(extractor?.clientSecrets) ? extractor.clientSecrets : [];
      if (!clientIds.length || !clientSecrets.length) {
        throw new Error("Could not locate Google OAuth client credentials for Antigravity sign-in.");
      }

      const preferredIdx = clientIds.findIndex((id) => String(id).startsWith("1071006060591-"));
      let ci = Number.isInteger(matchData.cidIndex)
        ? matchData.cidIndex
        : preferredIdx >= 0
          ? preferredIdx
          : clientIds.length > 1
            ? 1
            : 0;
      let si = Number.isInteger(matchData.csecIndex) ? matchData.csecIndex : clientSecrets.length > 1 ? 1 : 0;
      if (ci < 0 || ci >= clientIds.length) ci = 0;
      if (si < 0 || si >= clientSecrets.length) si = 0;
      return { clientId: clientIds[ci], clientSecret: clientSecrets[si] };
    };

    const signInAntigravityGoogle = async (_event, opts = {}) => {
      const mgr = requireLocalMgr();
      const stateDir = resolveAgyStateDir();
      const { clientId, clientSecret } = resolveAntigravityOAuthClient(mgr, stateDir, opts);
      const { runGoogleOAuthLoopback } = getRealBrowserAuthModule();
      const tokens = await runGoogleOAuthLoopback({
        clientId,
        clientSecret,
        scopes: Array.isArray(opts?.scopes) && opts.scopes.length > 0 ? opts.scopes : undefined,
        timeoutMs: opts?.timeoutMs,
      });

      const email = String(tokens?.email || "").trim();
      const rawSlug = email
        ? email.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
        : "";
      const profileName = rawSlug || `google-${Date.now()}`;
      const profileDir = path.join(stateDir, "profiles", profileName);
      fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });

      const oauthCreds = {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || "",
        expiry_date: tokens.expiry_date,
        token_type: tokens.token_type || "Bearer",
        scope: tokens.scope || "",
        id_token: tokens.id_token || "",
        email,
      };
      const googleAccounts = {
        active: email,
        old: [],
      };

      const oauthCredsPath = path.join(profileDir, "oauth_creds.json");
      const googleAccountsPath = path.join(profileDir, "google_accounts.json");
      fs.writeFileSync(oauthCredsPath, JSON.stringify(oauthCreds, null, 2) + "\n", { mode: 0o600 });
      fs.chmodSync(oauthCredsPath, 0o600);
      fs.writeFileSync(googleAccountsPath, JSON.stringify(googleAccounts, null, 2) + "\n", { mode: 0o600 });
      fs.chmodSync(googleAccountsPath, 0o600);

      mgr.enableProfile(profileName);
      return mgr.getStatus();
    };

    const channels = {
      "agy-account:status": async (event) => {
        const localSt = mgr ? mgr.getStatus() : null;
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        if (!client) {
          const st = requireLocalMgr().getStatus();
          if (statusMissingClaude(st)) {
            const target = resolveAutoSshSyncTarget(hostId, null, mgr);
            if (target) {
              triggerHeadlessSshBundleFallback(target.hostId, target.destination);
            }
          }
          return st;
        }
        try {
          const remoteSt = await client.callAccount("GET", "/account/status", undefined);
          const merged = mergeAccountStatuses(remoteSt, localSt);
          if (statusMissingClaude(merged)) {
            const target = resolveAutoSshSyncTarget(hostId, client, mgr);
            if (target) {
              triggerHeadlessSshBundleFallback(target.hostId, target.destination);
            }
          }
          return merged;
        } catch (err) {
          if (localSt) {
            if (statusMissingClaude(localSt)) {
              const target = resolveAutoSshSyncTarget(hostId, client, mgr);
              if (target) {
                triggerHeadlessSshBundleFallback(target.hostId, target.destination);
              }
            }
            return localSt;
          }
          throw err;
        }
      },
      "agy-account:usage": async (event, opts) => {
        const force = Boolean(opts?.forceRefresh ?? opts?.force);
        const { client } = getRemoteContextForSender(event?.sender);
        if (!client) return requireLocalMgr().getUsageSummary(force);
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("GET", `/account/usage?force=${force ? "1" : "0"}`, undefined),
          mgr ? mgr.getUsageSummary(force) : Promise.resolve(null),
        ]);
        const remoteVal = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        const localVal = localRes.status === "fulfilled" ? localRes.value : null;
        if (!remoteVal && !localVal) {
          throw remoteRes.reason || localRes.reason || new Error("Usage unavailable");
        }
        return mergeRemoteAndLocalUsage(remoteVal, localVal);
      },
      "agy-account:switch": async (event, name, opts) => {
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        if (!client) {
          const localSt = await requireLocalMgr().switchProfile(name, opts || {});
          hubServer?.broadcastAccount(localSt);
          broadcastStateChange(localSt);
          if (remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/switch", { name, opts: opts || {} })
                .then((rSt) => {
                  const merged = mergeAccountStatuses(rSt, localSt);
                  sendToLiveRemoteWindows(hId, "agy-account:state-changed", merged);
                })
                .catch(() => {});
            }
          }
          return localSt;
        }
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("POST", "/account/switch", { name, opts: opts || {} }),
          mgr ? mgr.switchProfile(name, opts || {}) : Promise.resolve(null),
        ]);
        const remoteSt = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        const localSt = localRes.status === "fulfilled" ? localRes.value : null;
        if (!remoteSt && !localSt) throw remoteRes.reason || localRes.reason;
        const merged = mergeAccountStatuses(remoteSt, localSt);
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", merged);
        broadcastStateChange(merged);
        return merged;
      },
      "agy-account:setAutoSwitch": async (event, enabled) => {
        const next = Boolean(enabled);
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        if (!client) {
          const localSt = await requireLocalMgr().setAutoSwitch(next);
          hubServer?.broadcastAccount(localSt);
          broadcastStateChange(localSt);
          if (remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/auto-switch", { enabled: next })
                .then((rSt) => {
                  const merged = mergeAccountStatuses(rSt, localSt);
                  sendToLiveRemoteWindows(hId, "agy-account:state-changed", merged);
                })
                .catch(() => {});
            }
          }
          return localSt;
        }
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("POST", "/account/auto-switch", { enabled: next }),
          mgr ? Promise.resolve(mgr.setAutoSwitch(next)) : Promise.resolve(null),
        ]);
        const remoteSt = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        const localSt = localRes.status === "fulfilled" ? localRes.value : null;
        if (!remoteSt && !localSt) throw remoteRes.reason || localRes.reason;
        const merged = mergeAccountStatuses(remoteSt, localSt);
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", merged);
        broadcastStateChange(merged);
        return merged;
      },
      "agy-account:getConfig": (event) =>
        callRemoteOrLocal(event, "GET", "/account/config", undefined, () =>
          requireLocalMgr().getAgenticConfig()
        ),
      "agy-account:saveConfig": async (event, partial) => {
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        const result = await callRemoteOrLocal(event, "POST", "/account/config", partial || {}, () =>
          requireLocalMgr().saveAgenticConfig(partial || {})
        );
        if (client && hostId) {
          try {
            const remoteSt = await client.callAccount("GET", "/account/status");
            if (remoteSt) {
              sendToLiveRemoteWindows(hostId, "agy-account:state-changed", remoteSt);
              broadcastStateChange(remoteSt);
            }
          } catch {}
        } else if (!client) {
          try {
            const localSt = mgr?.getStatus?.();
            if (localSt) {
              hubServer?.broadcastAccount(localSt);
              broadcastStateChange(localSt);
            }
          } catch {}
          const hasForwardableKeys = Boolean(
            partial &&
              (partial.personaMod ||
                partial.tabStrip ||
                Array.isArray(partial.sidebarOrder) ||
                partial.mods ||
                partial.accountNicknames ||
                partial.disabledProfiles)
          );
          if (hasForwardableKeys && remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/config", partial)
                .then(() => {
                  if (partial?.personaMod) {
                    void syncRemoteAccountBundleFromClient(hId, rClient, { pushLocal: true });
                  }
                })
                .catch(() => {
                  if (partial?.personaMod) {
                    void syncRemoteAccountBundleFromClient(hId, rClient, { pushLocal: true });
                  }
                });
            }
          }
        }
        return result;
      },
      // Remote profile sync always pulls from the configured SSH server onto the local machine.
      "agy-account:syncRemote": (_event, opts) => requireLocalMgr().syncRemoteProfiles(opts || {}),
      "agy-account:saveLocalProfile": (event, name) =>
        callRemoteOrLocal(event, "POST", "/account/save-local", { name }, () =>
          requireLocalMgr().saveLocalProfile(name)
        ),
      "agy-account:signInAntigravityGoogle": (event, opts = {}) =>
        signInAntigravityGoogle(event, opts),
      "agy-account:saveClaudeDesktopProfile": (event, name, opts) =>
        callRemoteOrLocal(event, "POST", "/account/save-claude", { name, ...(opts || {}) }, () =>
          requireLocalMgr().saveClaudeDesktopProfile(name, opts || {})
        ),
      "agy-account:launchClaudeDesktop": async (event) => {
        try {
          const { spawn } = require("child_process");
          if (process.platform === "darwin") {
            spawn("open", ["-a", "Claude"], { detached: true, stdio: "ignore" }).unref();
          } else if (process.platform === "win32") {
            const exe = path.join(process.env.LOCALAPPDATA || "", "AnthropicClaude", "claude.exe");
            spawn(exe, [], { detached: true, stdio: "ignore" }).unref();
          } else {
            const bins = ["/usr/bin/claude-desktop", "/usr/local/bin/claude-desktop", "claude-desktop"];
            const bin = bins.find((b) => b === "claude-desktop" || fs.existsSync(b)) || "claude-desktop";
            spawn(bin, [], { detached: true, stdio: "ignore" }).unref();
          }
        } catch (err) {
          console.warn("[CustomPatches] Failed to launch Claude Desktop:", err?.message || err);
        }
        try {
          return await callRemoteOrLocal(event, "POST", "/account/save-claude", { name: "claude-desktop" }, () =>
            requireLocalMgr().saveClaudeDesktopProfile("claude-desktop", {})
          );
        } catch {
          return callRemoteOrLocal(event, "GET", "/account/status", null, () => requireLocalMgr().getStatus());
        }
      },
      "agy-account:removeProfile": async (event, name) => {
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        if (!client) {
          const localSt = await requireLocalMgr().removeProfile(name);
          hubServer?.broadcastAccount(localSt);
          broadcastStateChange(localSt);
          if (remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/remove", { name })
                .then((rSt) => {
                  const merged = mergeAccountStatuses(rSt, localSt);
                  sendToLiveRemoteWindows(hId, "agy-account:state-changed", merged);
                })
                .catch(() => {});
            }
          }
          return localSt;
        }
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("POST", "/account/remove", { name }),
          mgr ? Promise.resolve(mgr.removeProfile(name)) : Promise.resolve(null),
        ]);
        const remoteSt = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        const localSt = localRes.status === "fulfilled" ? localRes.value : null;
        if (!remoteSt && !localSt) throw remoteRes.reason || localRes.reason;
        const merged = mergeAccountStatuses(remoteSt, localSt);
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", merged);
        broadcastStateChange(merged);
        return merged;
      },
      "agy-account:disableProfile": async (event, name, emailArg) => {
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        const resolveKnownEmail = () => {
          if (typeof emailArg === "string" && emailArg.includes("@")) return emailArg.trim().toLowerCase();
          try {
            const profiles = mgr?.getStatus?.()?.profiles;
            const match = Array.isArray(profiles) ? profiles.find((p) => p && p.name === name && p.email) : null;
            if (match && typeof match.email === "string" && match.email.includes("@")) {
              return match.email.trim().toLowerCase();
            }
          } catch {}
          return "";
        };
        const knownEmail = resolveKnownEmail();
        const payload = knownEmail ? { name, email: knownEmail } : { name };
        if (!client) {
          const localSt = await requireLocalMgr().disableProfile(name, knownEmail ? { email: knownEmail } : {});
          hubServer?.broadcastAccount(localSt);
          broadcastStateChange(localSt);
          if (remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/disable", payload)
                .then((rSt) => {
                  const merged = mergeAccountStatuses(rSt, localSt);
                  sendToLiveRemoteWindows(hId, "agy-account:state-changed", merged);
                })
                .catch(() => {});
            }
          }
          return localSt;
        }
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("POST", "/account/disable", payload),
          mgr ? Promise.resolve(mgr.disableProfile(name, knownEmail ? { email: knownEmail } : {})) : Promise.resolve(null),
        ]);
        const remoteSt = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        let localSt = localRes.status === "fulfilled" ? localRes.value : null;
        if (mgr && Array.isArray(remoteSt?.profiles)) {
          const remoteMatch = remoteSt.profiles.find((p) => p && p.name === name && typeof p.email === "string" && p.email.includes("@"));
          const remoteEmail = remoteMatch ? remoteMatch.email.trim().toLowerCase() : "";
          if (remoteEmail && remoteEmail !== knownEmail) {
            try { localSt = mgr.disableProfile(remoteEmail, { email: remoteEmail }); } catch {}
          }
        }
        if (!remoteSt && !localSt) throw remoteRes.reason || localRes.reason;
        const merged = mergeAccountStatuses(remoteSt, localSt);
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", merged);
        broadcastStateChange(merged);
        return merged;
      },
      "agy-account:enableProfile": async (event, name, emailArg) => {
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        const resolveKnownEmail = () => {
          if (typeof emailArg === "string" && emailArg.includes("@")) return emailArg.trim().toLowerCase();
          try {
            const profiles = mgr?.getStatus?.()?.profiles;
            const match = Array.isArray(profiles) ? profiles.find((p) => p && p.name === name && p.email) : null;
            if (match && typeof match.email === "string" && match.email.includes("@")) {
              return match.email.trim().toLowerCase();
            }
          } catch {}
          return "";
        };
        const knownEmail = resolveKnownEmail();
        const payload = knownEmail ? { name, email: knownEmail } : { name };
        if (!client) {
          const localSt = await requireLocalMgr().enableProfile(name, knownEmail ? { email: knownEmail } : {});
          hubServer?.broadcastAccount(localSt);
          broadcastStateChange(localSt);
          if (remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/enable", payload)
                .then((rSt) => {
                  const merged = mergeAccountStatuses(rSt, localSt);
                  sendToLiveRemoteWindows(hId, "agy-account:state-changed", merged);
                })
                .catch(() => {});
            }
          }
          return localSt;
        }
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("POST", "/account/enable", payload),
          mgr ? Promise.resolve(mgr.enableProfile(name, knownEmail ? { email: knownEmail } : {})) : Promise.resolve(null),
        ]);
        const remoteSt = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        let localSt = localRes.status === "fulfilled" ? localRes.value : null;
        if (mgr && Array.isArray(remoteSt?.profiles)) {
          const remoteMatch = remoteSt.profiles.find((p) => p && p.name === name && typeof p.email === "string" && p.email.includes("@"));
          const remoteEmail = remoteMatch ? remoteMatch.email.trim().toLowerCase() : "";
          if (remoteEmail && remoteEmail !== knownEmail) {
            try { localSt = mgr.enableProfile(remoteEmail, { email: remoteEmail }); } catch {}
          }
        }
        if (!remoteSt && !localSt) throw remoteRes.reason || localRes.reason;
        const merged = mergeAccountStatuses(remoteSt, localSt);
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", merged);
        broadcastStateChange(merged);
        return merged;
      },
      "agy-account:setNickname": async (event, name, nickname) => {
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        if (!client) {
          const localSt = await requireLocalMgr().setProfileNickname(name, nickname);
          hubServer?.broadcastAccount(localSt);
          broadcastStateChange(localSt);
          if (remoteClientsByHostId.size > 0) {
            for (const [hId, rClient] of remoteClientsByHostId.entries()) {
              void rClient
                .callAccount("POST", "/account/nickname", { name, nickname })
                .then((rSt) => {
                  const merged = mergeAccountStatuses(rSt, localSt);
                  sendToLiveRemoteWindows(hId, "agy-account:state-changed", merged);
                })
                .catch(() => {});
            }
          }
          return localSt;
        }
        const [remoteRes, localRes] = await Promise.allSettled([
          client.callAccount("POST", "/account/nickname", { name, nickname }),
          mgr ? Promise.resolve(mgr.setProfileNickname(name, nickname)) : Promise.resolve(null),
        ]);
        const remoteSt = remoteRes.status === "fulfilled" ? remoteRes.value : null;
        const localSt = localRes.status === "fulfilled" ? localRes.value : null;
        if (!remoteSt && !localSt) throw remoteRes.reason || localRes.reason;
        const merged = mergeAccountStatuses(remoteSt, localSt);
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", merged);
        broadcastStateChange(merged);
        return merged;
      },
      "agy-account:getIdentity": (event) =>
        callRemoteOrLocal(event, "GET", "/account/identity", undefined, () =>
          requireLocalMgr().getIdentity()
        ),
      "agy-account:listProviderModels": async (event, provider, opts) => {
        if (provider === "__agy_native_context_menu__") {
          const ml = loadMainLive();
          let senderWin = null;
          try {
            if (event?.sender && typeof electron?.BrowserWindow?.fromWebContents === "function") {
              senderWin = electron.BrowserWindow.fromWebContents(event.sender);
            }
            if (!senderWin && typeof electron?.BrowserWindow?.getFocusedWindow === "function") {
              senderWin = electron.BrowserWindow.getFocusedWindow();
            }
          } catch {}
          if (ml && typeof ml.popupNativeContextMenu === "function") {
            const clickedId = await ml.popupNativeContextMenu(electron, opts?.items || [], senderWin);
            return { ok: true, clickedId };
          }
          return { ok: false, clickedId: null };
        }
        if (provider === "__agy_proxy_api__") {
          const reqOpts = opts && typeof opts === "object" ? opts : {};
          const apiPath = typeof reqOpts.apiPath === "string" ? reqOpts.apiPath.trim() : "";
          const method = String(reqOpts.method || "GET").trim().toUpperCase();
          if (!apiPath.startsWith("/_agy/")) {
            return { __agyProxyApi: true, ok: false, status: 400, data: null, error: "Invalid proxy API path" };
          }
          const isLoginStart = apiPath.endsWith("/login/start");
          const forwardLocal = (port, extraHeaders = {}) =>
            new Promise((resolve) => {
              const targetPort = Number(port || 0);
              if (!Number.isInteger(targetPort) || targetPort <= 0 || targetPort > 65535) {
                resolve({ __agyProxyApi: true, ok: false, status: 503, data: null, error: "Local proxy unavailable" });
                return;
              }
              let payload = null;
              const headers = { ...extraHeaders };
              if (reqOpts.body !== undefined && reqOpts.body !== null && method !== "GET" && method !== "HEAD") {
                try {
                  payload = Buffer.from(
                    typeof reqOpts.body === "string" ? reqOpts.body : JSON.stringify(reqOpts.body),
                    "utf8"
                  );
                  headers["Content-Type"] = "application/json";
                  headers["Content-Length"] = String(payload.length);
                } catch (err) {
                  resolve({ __agyProxyApi: true, ok: false, status: 400, data: null, error: `HTTP 400: ${String(err?.message || err)}` });
                  return;
                }
              }
              const req = require("node:http").request(
                {
                  hostname: "127.0.0.1",
                  port: targetPort,
                  path: apiPath,
                  method,
                  headers,
                  timeout: isLoginStart ? 10000 : 15000,
                },
                (res) => {
                  const chunks = [];
                  res.on("data", (chunk) => chunks.push(chunk));
                  res.on("error", (err) => {
                    resolve({
                      __agyProxyApi: true,
                      ok: false,
                      status: 502,
                      data: null,
                      error: String(err?.message || err),
                    });
                  });
                  res.on("end", () => {
                    const text = Buffer.concat(chunks).toString("utf8");
                    let data = {};
                    if (text) {
                      try {
                        data = JSON.parse(text);
                      } catch {
                        data = { raw: text };
                      }
                    }
                    const status = Number(res.statusCode || 200);
                    const ok = status >= 200 && status < 300;
                    const errDetail = data?.error ? String(data.error) : "";
                    resolve({
                      __agyProxyApi: true,
                      ok,
                      status,
                      data,
                      error: ok ? null : errDetail ? `HTTP ${status}: ${errDetail}` : `HTTP ${status}`,
                    });
                  });
                }
              );
              req.on("timeout", () => {
                try { req.destroy(); } catch {}
                resolve({ __agyProxyApi: true, ok: false, status: 504, data: null, error: "HTTP 504: Proxy API timeout" });
              });
              req.on("error", (err) => {
                resolve({ __agyProxyApi: true, ok: false, status: 502, data: null, error: String(err?.message || err) });
              });
              if (payload) req.write(payload);
              req.end();
            });

          const senderCtx = getRemoteContextForSender(event?.sender);
          const { client } = senderCtx;
          const apiPathOnly = apiPath.split("?")[0];
          if (apiPathOnly === "/_agy/debug-errors") {
            if (mgr && !mgr.started && typeof mgr.ensureStarted === "function") {
              await mgr.ensureStarted().catch(() => {});
            }
            return handleDebugErrorsProxyApi({
              apiPath,
              method,
              body: reqOpts.body,
              senderCtx,
              forwardLocal,
              mgr,
            });
          }
          let triedRemoteHub = false;
          if (client) {
            let remotePath = null;
            if (apiPath.startsWith("/_agy/persona/")) remotePath = "/account/persona/" + apiPath.slice("/_agy/persona/".length);
            else if (apiPath.startsWith("/_agy/providers/")) remotePath = "/account/providers/" + apiPath.slice("/_agy/providers/".length);
            else if (apiPath.startsWith("/_agy/tokenmaxxing/")) remotePath = "/account/tokenmaxxing/" + apiPath.slice("/_agy/tokenmaxxing/".length);
            if (remotePath) {
              triedRemoteHub = true;
              try {
                const data = await client.callAccount(method, remotePath, reqOpts.body ?? undefined, {
                  timeoutMs: isLoginStart ? 8000 : 6000,
                  retryOnAuth: false,
                });
                return { __agyProxyApi: true, ok: true, status: 200, data, error: null };
              } catch (err) {
                const status = Number(err?.statusCode || 0);
                // Surface upstream HTTP errors from the remote hub immediately instead of retrying locally.
                if (status >= 400 && status < 600 && status !== 404) {
                  const detail = String(err?.message || "").trim();
                  return {
                    __agyProxyApi: true,
                    ok: false,
                    status,
                    data: null,
                    error: detail ? `HTTP ${status}: ${detail}` : `HTTP ${status}`,
                  };
                }
              }
            }
          }
          if (mgr && !mgr.started && typeof mgr.ensureStarted === "function") {
            await mgr.ensureStarted().catch(() => {});
          }
          // Mark already-tried remote calls so accountProxy does not bounce back to the same hub.
          const extraHeaders = triedRemoteHub ? { "x-agy-remote-forwarded": "1" } : {};
          return forwardLocal(mgr?.cloudCodePort || 29413, extraHeaders);
        }
        const prov = encodeURIComponent(String(provider || "antigravity"));
        const force = opts?.forceRefresh ? "&force=1" : "";
        return callRemoteOrLocal(
          event,
          "GET",
          `/account/models?provider=${prov}${force}`,
          undefined,
          () => requireLocalMgr().listProviderModels(provider, opts || {})
        );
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
        } else {
          const extRes = await forwardDraftToExternalSyncHub(draftPayload);
          if (extRes) {
            res = extRes;
          } else if (hubServer) {
            res = hubServer.receiveDraft(draftPayload);
          } else {
            res = { ok: false };
          }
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
      "agy-multimonitor:get-state": (event) => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) return { enabled: false, config: {}, windowRole: "primary" };
        return { ...mm.getState(), windowRole: getWindowRoleForContents(mm, event?.sender) };
      },
      "agy-multimonitor:set-enabled": (_event, enabled, opts) => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.setEnabled(Boolean(enabled), opts && typeof opts === "object" ? opts : {});
      },
      "agy-multimonitor:update-config": (_event, partial) => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.updateConfig(partial && typeof partial === "object" ? partial : {});
      },
      "agy-multimonitor:swap": () => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.swapMonitors();
      },
      "agy-multimonitor:resnap": () => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.resnapWindows();
      },
      "agy-multimonitor:report-activity": (_event, payload) => {
        const mm = getMultiMonitorController(mgr);
        return mm ? mm.reportActivity(payload || {}) : null;
      },
      "agy-multimonitor:report-panes": (_event, payload) => {
        const mm = getMultiMonitorController(mgr);
        return mm ? mm.reportWindowPanes(payload || {}) : null;
      },
      "agy-multimonitor:pin": (_event, conversationId, side) => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.pinConversation(conversationId, side);
      },
      "agy-multimonitor:move": (_event, conversationId, targetSide) => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.moveConversation(conversationId, targetSide);
      },
      "agy-multimonitor:rebalance": () => {
        const mm = getMultiMonitorController(mgr);
        if (!mm) throw new Error("Multi-monitor controller unavailable");
        return mm.rebalanceNow();
      },
    };

    if (channels["agy-account:listProviderModels"]) {
      channels["agy-account:listProviderModels"].__agySupportsProxyApi = true;
    }

    for (const [channel, handler] of Object.entries(channels)) {
      try {
        ipcMain.removeHandler?.(channel);
      } catch {}
      ipcMain.handle(channel, handler);
    }
    globalThis.__agyNativeMultiMonitorActive = true;
  } catch (err) {
    console.warn("[CustomPatches] Failed to register IPC handlers:", err?.message || err);
  }
}

function attachMainPatches() {
  if (mainPatchesPromise) return mainPatchesPromise;
  if (isPatchesDisabled()) {
    restoreStockAuthOnce();
    mainPatchesPromise = Promise.resolve();
    return mainPatchesPromise;
  }

  const mgr = getProxyManager();
  const syncMod = getSyncHubModule();
  registerIpcHandlers(mgr);
  try {
    const ml = loadMainLive();
    let lsMod = null;
    let authBootstrapMod = null;
    try { lsMod = require("./languageServer"); } catch {}
    try { authBootstrapMod = require("./authBootstrap"); } catch {}
    ml?.installSharedLsStartupAttach?.(lsMod, authBootstrapMod);
  } catch (err) {
    console.warn("[CustomPatches] Failed to install shared LS attach:", err?.message || err);
  }
  try {
    getMultiMonitorController(mgr)?.init?.();
  } catch (err) {
    console.warn("[CustomPatches] Failed to initialize multi-monitor controller:", err?.message || err);
  }

  if (mgr) {
    mgr.onStateChange((status) => {
      syncOnboardingStorageEverywhere(status?.activeEmail || null);
      broadcastStateChange(status);
      hubServer?.broadcastAccount(status);
    });
  }

  const tasks = [];

  if (syncMod && !hubServer) {
    const extHub = readExternalSyncHubInfo();
    if (extHub) {
      ensureExternalSyncHubBridge();
      if (!externalHubSseTimer) {
        externalHubSseTimer = setInterval(ensureExternalSyncHubBridge, 5000);
        externalHubSseTimer.unref?.();
      }
    } else {
      hubServerOpts = {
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
      };
      hubServer = new syncMod.RemoteSyncHubServer(hubServerOpts);
      tasks.push(
        hubServer.start().catch((err) => {
          console.warn("[CustomPatches] Sync hub failed to start:", err?.message || err);
        })
      );
    }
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
  if (!forceReload && (mainLiveModule || mainLiveChecked)) return mainLiveModule;
  mainLiveChecked = true;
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
  if (isPatchesDisabled()) return;
  if (trayRuntime) {
    if (multiMonitorController) {
      try {
        multiMonitorController.setRuntime({
          utilsMod: trayRuntime.utilsMod,
          lsMod: trayRuntime.lsMod,
          windowStateMod: resolveWindowStateMod(),
        });
      } catch {}
    }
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
    const anyVisible = wins.some((w) =>
      typeof w.isVisible === "function" ? Boolean(w.isVisible()) && !w.isMinimized?.() : true
    );
    if (anyVisible) {
      for (const w of wins) {
        try {
          if (typeof w.hide === "function") w.hide();
          else w.close?.();
        } catch {}
      }
      return;
    }
    for (const w of wins) {
      try {
        if (w.isMinimized?.()) w.restore?.();
        w.show?.();
        w.focus?.();
      } catch {}
    }
    try {
      app?.focus?.({ steal: true });
    } catch {}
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

function reloadRemoteSyncHub() {
  const target = fs.existsSync(REMOTE_SYNC_HUB_PATH)
    ? REMOTE_SYNC_HUB_PATH
    : path.join(__dirname, "remoteSyncHub.js");
  if (!fs.existsSync(target)) return false;
  try {
    delete require.cache[require.resolve(target)];
    const reloaded = require(target);
    if (!reloaded || typeof reloaded.RemoteSyncHubServer !== "function") {
      return false;
    }
    syncHubModule = reloaded;
    if (hubServer && hubServerOpts) {
      const prevServer = hubServer;
      const mgr = hubServerOpts.accountManager || getProxyManager();
      try {
        prevServer.stop?.();
      } catch {}
      hubServer = new syncHubModule.RemoteSyncHubServer(hubServerOpts);
      Promise.resolve(hubServer.start())
        .then(() => {
          if (hubServer && mgr?.port) {
            hubServer.updateProxyPort?.(mgr.port);
          }
        })
        .catch((err) => {
          console.warn("[CustomPatches] Hot-reloaded sync hub failed to start:", err?.message || err);
        });
    }
    if (typeof syncHubModule.RemoteSyncClient === "function" && remoteClientsByHostId.size > 0) {
      for (const [hostId, prevClient] of [...remoteClientsByHostId.entries()]) {
        const dest = prevClient?.destination;
        if (!dest || typeof prevClient?.stop !== "function") continue;
        try {
          const prevOnEvent = prevClient.onEvent;
          const prevSocksPort = prevClient.socksPort;
          prevClient.stop();
          const nextClient = new syncHubModule.RemoteSyncClient({
            destination: dest,
            socksPort: prevSocksPort,
            onEvent: prevOnEvent,
          });
          remoteClientsByHostId.set(hostId, nextClient);
          if (typeof nextClient.start === "function") {
            void Promise.resolve(nextClient.start()).catch((err) => {
              console.warn("[CustomPatches] Hot-reloaded remoteSyncClient start failed:", err?.message || err);
            });
          }
        } catch (err) {
          console.warn("[CustomPatches] Failed to hot-reload remoteSyncClient:", err?.message || err);
        }
      }
      for (const [hostId, timer] of [...remoteBundleSyncTimersByHostId.entries()]) {
        clearInterval(timer);
        remoteBundleSyncTimersByHostId.delete(hostId);
        if (remoteClientsByHostId.has(hostId)) {
          const periodicTimer = setInterval(() => {
            const active = remoteClientsByHostId.get(hostId);
            if (!active) return;
            void syncRemoteAccountBundleFromClient(hostId, active, { pushLocal: true });
            void syncRemotePatchDirFromClient(hostId, active);
          }, REMOTE_BUNDLE_SYNC_INTERVAL_MS);
          periodicTimer.unref?.();
          remoteBundleSyncTimersByHostId.set(hostId, periodicTimer);
        }
      }
    }
    return true;
  } catch (err) {
    console.warn("[CustomPatches] Failed to hot-reload remoteSyncHub.js:", err?.message || err);
    return false;
  }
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
  if (isPatchesDisabled()) return;
  let activeEmail = null;
  try {
    activeEmail = getProxyManager()?.getStatus?.()?.activeEmail || null;
  } catch {}
  syncOnboardingStorageToStore(registeredMainStorage, activeEmail);
}

function onHostStoreWrite(hostId, changes) {
  if (isPatchesDisabled()) return;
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

function hasSyncableBundleCredentials(bundle) {
  if (!bundle || typeof bundle !== "object") return false;
  const hasProfiles = bundle.profiles && typeof bundle.profiles === "object" && Object.keys(bundle.profiles).length > 0;
  const hasClaudeProfiles =
    (bundle.claudePool?.profiles && Object.keys(bundle.claudePool.profiles).length > 0) ||
    (bundle.claudeProfiles && Object.keys(bundle.claudeProfiles).length > 0);
  const hasClaudeCreds =
    Boolean(bundle.claudePool?.claudeCredentialsJson) ||
    (typeof bundle.claudeCredentials === "string" && bundle.claudeCredentials.length > 0);
  const hasClaudePlanUsage =
    Boolean(bundle.claudePool?.planUsageHistory) ||
    (typeof bundle.claudePlanUsageHistory === "string" && bundle.claudePlanUsageHistory.length > 0);
  const hasMinimaxAccounts =
    bundle.minimaxAccounts && typeof bundle.minimaxAccounts === "object" && Object.keys(bundle.minimaxAccounts).length > 0;
  const hasProviderStores =
    bundle.providerStores && typeof bundle.providerStores === "object" && Object.keys(bundle.providerStores).length > 0;
  const hasPersonaMod =
    bundle.personaMod &&
    typeof bundle.personaMod === "object" &&
    ((bundle.personaMod.threadVariants && Object.keys(bundle.personaMod.threadVariants).length > 0) ||
      (bundle.personaMod.personaBaseModels && Object.keys(bundle.personaMod.personaBaseModels).length > 0) ||
      Boolean(bundle.personaMod.pendingNewThreadVariant));
  return Boolean(
    hasProfiles ||
      hasClaudeProfiles ||
      hasClaudeCreds ||
      hasClaudePlanUsage ||
      hasMinimaxAccounts ||
      hasProviderStores ||
      hasPersonaMod
  );
}

function hasValidClaudeSessionObj(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if (Array.isArray(obj.cookies)) {
    const sk = obj.cookies.find(
      (c) =>
        c &&
        (c.name === "sessionKey" || c.name === "sessionKeyV3") &&
        typeof c.value === "string" &&
        c.value.trim().length > 8
    );
    if (sk) return true;
  }
  if (typeof obj.sessionKey === "string" && obj.sessionKey.trim().length > 8) return true;
  const tok =
    obj?.claudeAiOauth?.accessToken ||
    obj?.oauth?.accessToken ||
    obj?.oauthToken ||
    obj?.accessToken ||
    "";
  return typeof tok === "string" && tok.trim().length > 0;
}

function pickFresherOAuthObj(baseOAuth, overrideOAuth) {
  const bValid = Boolean(baseOAuth && typeof baseOAuth === "object" && String(baseOAuth.accessToken || "").trim());
  const oValid = Boolean(overrideOAuth && typeof overrideOAuth === "object" && String(overrideOAuth.accessToken || "").trim());
  if (!bValid && !oValid) return overrideOAuth || baseOAuth || undefined;
  if (!oValid) return { ...baseOAuth };
  if (!bValid) return { ...overrideOAuth };
  const bExp = Number(baseOAuth.expiresAt ?? baseOAuth.expiresAtMs ?? 0) || 0;
  const oExp = Number(overrideOAuth.expiresAt ?? overrideOAuth.expiresAtMs ?? 0) || 0;
  const newer = oExp >= bExp ? overrideOAuth : baseOAuth;
  const older = newer === overrideOAuth ? baseOAuth : overrideOAuth;
  return {
    ...older,
    ...newer,
    accessToken: String(newer.accessToken || "").trim() || String(older.accessToken || "").trim(),
    refreshToken: String(newer.refreshToken || "").trim() || String(older.refreshToken || "").trim(),
  };
}

function mergeClaudeSessionObj(baseObj, overrideObj) {
  const baseValid = hasValidClaudeSessionObj(baseObj);
  const overrideValid = hasValidClaudeSessionObj(overrideObj);
  if (!baseValid && !overrideValid) return null;
  if (!overrideValid) return { ...baseObj };
  if (!baseValid) return { ...overrideObj };
  const merged = { ...baseObj, ...overrideObj };
  if ((!overrideObj.email || !String(overrideObj.email).trim()) && baseObj.email) {
    merged.email = baseObj.email;
  }
  if ((!overrideObj.label || !String(overrideObj.label).trim()) && baseObj.label) {
    merged.label = baseObj.label;
  }
  if (baseObj.oauth || overrideObj.oauth) {
    merged.oauth = pickFresherOAuthObj(baseObj.oauth, overrideObj.oauth);
  }
  if (baseObj.claudeAiOauth || overrideObj.claudeAiOauth) {
    merged.claudeAiOauth = pickFresherOAuthObj(baseObj.claudeAiOauth, overrideObj.claudeAiOauth);
  }
  if ((!overrideObj.sessionKey || !String(overrideObj.sessionKey).trim()) && baseObj.sessionKey) {
    merged.sessionKey = baseObj.sessionKey;
  }
  if (!overrideObj.lastActiveOrg && baseObj.lastActiveOrg) merged.lastActiveOrg = baseObj.lastActiveOrg;
  if (!overrideObj.routingHint && baseObj.routingHint) merged.routingHint = baseObj.routingHint;
  if ((!Array.isArray(overrideObj.cookies) || overrideObj.cookies.length === 0) && Array.isArray(baseObj.cookies) && baseObj.cookies.length > 0) {
    merged.cookies = baseObj.cookies;
  }
  if ((!overrideObj.cookieHeader || !String(overrideObj.cookieHeader).trim()) && baseObj.cookieHeader) {
    merged.cookieHeader = baseObj.cookieHeader;
  }
  return merged;
}

function mergeCredentialBundles(remoteBundle, localBundle) {
  const remote = remoteBundle && typeof remoteBundle === "object" ? remoteBundle : {};
  const local = localBundle && typeof localBundle === "object" ? localBundle : {};

  const profiles = {};
  for (const src of [remote.profiles, local.profiles]) {
    if (!src || typeof src !== "object") continue;
    for (const [pName, filesMap] of Object.entries(src)) {
      if (!filesMap || typeof filesMap !== "object") continue;
      const bag = { ...(profiles[pName] || {}) };
      for (const [relPath, b64] of Object.entries(filesMap)) {
        if (typeof b64 === "string" && b64.trim().length > 0) {
          bag[relPath] = b64;
        }
      }
      if (Object.keys(bag).length > 0) {
        profiles[pName] = bag;
      }
    }
  }

  const claudePoolProfiles = {};
  const remotePoolProfiles = remote.claudePool?.profiles && typeof remote.claudePool.profiles === "object"
    ? remote.claudePool.profiles
    : {};
  const localPoolProfiles = local.claudePool?.profiles && typeof local.claudePool.profiles === "object"
    ? local.claudePool.profiles
    : {};
  const allClaudeProfileNames = new Set([
    ...Object.keys(remotePoolProfiles),
    ...Object.keys(localPoolProfiles),
  ]);
  for (const pName of allClaudeProfileNames) {
    const mergedSess = mergeClaudeSessionObj(remotePoolProfiles[pName], localPoolProfiles[pName]);
    if (mergedSess) {
      claudePoolProfiles[pName] = mergedSess;
    }
  }

  const claudeProfiles = {};
  for (const src of [remote.claudeProfiles, local.claudeProfiles]) {
    if (!src || typeof src !== "object") continue;
    for (const [pName, b64] of Object.entries(src)) {
      if (typeof b64 !== "string" || !b64.trim()) continue;
      try {
        const parsed = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
        if (hasValidClaudeSessionObj(parsed)) {
          claudeProfiles[pName] = b64;
          const mergedFromB64 = mergeClaudeSessionObj(claudePoolProfiles[pName], parsed);
          if (mergedFromB64) {
            claudePoolProfiles[pName] = mergedFromB64;
          }
        }
      } catch {}
    }
  }
  for (const [pName, sessObj] of Object.entries(claudePoolProfiles)) {
    claudeProfiles[pName] = Buffer.from(JSON.stringify(sessObj, null, 2) + "\n", "utf8").toString("base64");
  }

  const remoteState = remote.claudePool?.stateJson && typeof remote.claudePool.stateJson === "object"
    ? remote.claudePool.stateJson
    : null;
  const localState = local.claudePool?.stateJson && typeof local.claudePool.stateJson === "object"
    ? local.claudePool.stateJson
    : null;
  let mergedStateJson = null;
  if (remoteState || localState || Object.keys(claudePoolProfiles).length > 0) {
    const order = [];
    for (const n of [
      ...(Array.isArray(remoteState?.order) ? remoteState.order : []),
      ...(Array.isArray(localState?.order) ? localState.order : []),
      ...Object.keys(claudePoolProfiles),
    ]) {
      if (typeof n === "string" && n && !order.includes(n)) order.push(n);
    }
    const hasPoolProfiles = Object.keys(claudePoolProfiles).length > 0;
    const isValidActive = (name) => Boolean(name && (!hasPoolProfiles || claudePoolProfiles[name]));
    const remoteActive = typeof remoteState?.active === "string" && remoteState.active.trim() ? remoteState.active.trim() : null;
    const localActive = typeof localState?.active === "string" && localState.active.trim() ? localState.active.trim() : null;
    mergedStateJson = {
      ...(remoteState || {}),
      ...(localState || {}),
      ...(order.length > 0 ? { order } : {}),
      active:
        (isValidActive(remoteActive) ? remoteActive : null) ||
        (isValidActive(localActive) ? localActive : null) ||
        order.find((n) => isValidActive(n)) ||
        order[0] ||
        null,
    };
    if (remoteState?.cooldowns || localState?.cooldowns) {
      mergedStateJson.cooldowns = { ...(remoteState?.cooldowns || {}), ...(localState?.cooldowns || {}) };
    }
    if (remoteState?.usage || localState?.usage) {
      mergedStateJson.usage = { ...(remoteState?.usage || {}), ...(localState?.usage || {}) };
    }
  }

  const localCredsJson = hasValidClaudeSessionObj(local.claudePool?.claudeCredentialsJson)
    ? local.claudePool.claudeCredentialsJson
    : null;
  const remoteCredsJson = hasValidClaudeSessionObj(remote.claudePool?.claudeCredentialsJson)
    ? remote.claudePool.claudeCredentialsJson
    : null;
  const claudeCredentialsJson = localCredsJson || remoteCredsJson || null;
  const claudeCredentials = claudeCredentialsJson
    ? Buffer.from(JSON.stringify(claudeCredentialsJson, null, 2) + "\n", "utf8").toString("base64")
    : (typeof local.claudeCredentials === "string" && local.claudeCredentials.trim()) ||
      (typeof remote.claudeCredentials === "string" && remote.claudeCredentials.trim()) ||
      null;

  const localUsage = local.claudePool?.planUsageHistory;
  const remoteUsage = remote.claudePool?.planUsageHistory;
  const localUsageNonEmpty = Array.isArray(localUsage) ? localUsage.length > 0 : Boolean(localUsage);
  const planUsageHistory = localUsageNonEmpty ? localUsage : remoteUsage || localUsage || null;
  const claudePlanUsageHistory = planUsageHistory
    ? Buffer.from(JSON.stringify(planUsageHistory, null, 2) + "\n", "utf8").toString("base64")
    : (typeof local.claudePlanUsageHistory === "string" && local.claudePlanUsageHistory.trim()) ||
      (typeof remote.claudePlanUsageHistory === "string" && remote.claudePlanUsageHistory.trim()) ||
      null;

  const preserveNonEmptyFields = (older, newer) => {
    const out = { ...older, ...newer };
    for (const field of [
      "token",
      "accessToken",
      "refreshToken",
      "apiKey",
      "cookieHeader",
      "email",
      "userName",
      "accountId",
      "subject",
      "label",
      "planType",
      "login",
      "name",
      "deviceId",
    ]) {
      const nv = newer[field];
      const ov = older[field];
      if ((nv === undefined || nv === null || (typeof nv === "string" && !nv.trim())) && typeof ov === "string" && ov.trim()) {
        out[field] = ov;
      }
    }
    for (const objField of ["quota", "usage"]) {
      if (!newer[objField] && older[objField]) {
        out[objField] = older[objField];
      }
    }
    return out;
  };

  const hasAnyCredValue = (obj) =>
    Boolean(
      obj &&
        typeof obj === "object" &&
        ((typeof obj.token === "string" && obj.token.trim()) ||
          (typeof obj.accessToken === "string" && obj.accessToken.trim()) ||
          (typeof obj.refreshToken === "string" && obj.refreshToken.trim()) ||
          (typeof obj.apiKey === "string" && obj.apiKey.trim()) ||
          (typeof obj.cookieHeader === "string" && obj.cookieHeader.trim()))
    );

  const accountFreshnessTs = (obj) => {
    const upd = Number(obj?.updatedAtMs) || 0;
    const exp = Number(obj?.expiresAtMs) || 0;
    return upd > 0 ? upd : exp;
  };

  const mergeAccountsObject = (remoteObj, localObj) => {
    const rObj = remoteObj && typeof remoteObj === "object" && !Array.isArray(remoteObj) ? remoteObj : null;
    const lObj = localObj && typeof localObj === "object" && !Array.isArray(localObj) ? localObj : null;
    if (!rObj && !lObj) return null;
    if (!rObj) return lObj;
    if (!lObj) return rObj;
    if (!Array.isArray(rObj.accounts) && !Array.isArray(lObj.accounts)) {
      const rTs = accountFreshnessTs(rObj);
      const lTs = accountFreshnessTs(lObj);
      if (lTs > rTs) return preserveNonEmptyFields(rObj, lObj);
      if (rTs > lTs) return preserveNonEmptyFields(lObj, rObj);
      const lHasCred = hasAnyCredValue(lObj);
      const rHasCred = hasAnyCredValue(rObj);
      if (rHasCred && !lHasCred) return preserveNonEmptyFields(lObj, rObj);
      return preserveNonEmptyFields(rObj, lObj);
    }
    const byId = new Map();
    const accountKey = (acct) => {
      if (acct.id && String(acct.id).trim()) return `id:${String(acct.id).trim()}`;
      if (acct.email && String(acct.email).trim()) return `email:${String(acct.email).trim().toLowerCase()}`;
      if (acct.accountId && String(acct.accountId).trim()) return `acct:${String(acct.accountId).trim()}`;
      return "";
    };
    for (const acct of Array.isArray(rObj.accounts) ? rObj.accounts : []) {
      if (!acct || typeof acct !== "object") continue;
      const sk = accountKey(acct);
      if (!sk) continue;
      byId.set(sk, acct);
    }
    for (const acct of Array.isArray(lObj.accounts) ? lObj.accounts : []) {
      if (!acct || typeof acct !== "object") continue;
      const sk = accountKey(acct);
      if (!sk) continue;
      const prev = byId.get(sk);
      if (!prev) {
        byId.set(sk, acct);
      } else {
        const prevTs = accountFreshnessTs(prev);
        const nextTs = accountFreshnessTs(acct);
        const merged =
          nextTs > prevTs
            ? preserveNonEmptyFields(prev, acct)
            : prevTs > nextTs
              ? preserveNonEmptyFields(acct, prev)
              : hasAnyCredValue(acct) && !hasAnyCredValue(prev)
                ? preserveNonEmptyFields(prev, acct)
                : preserveNonEmptyFields(acct, prev);
        if (prev.id) merged.id = prev.id;
        const prevExp = Number(prev.expiresAtMs) || 0;
        const nextExp = Number(acct.expiresAtMs) || 0;
        if ((prev.refreshToken || acct.refreshToken) && (prevExp > 0 || nextExp > 0) && prevExp !== nextExp) {
          const credSrc = nextExp > prevExp ? acct : prev;
          merged.accessToken = credSrc.accessToken || "";
          merged.refreshToken = credSrc.refreshToken || "";
          merged.expiresAtMs = Number(credSrc.expiresAtMs) || 0;
          merged.authExpired = Boolean(credSrc.authExpired);
          merged.authExpiredAtMs = Number(credSrc.authExpiredAtMs) || 0;
          merged.authExpiredReason = typeof credSrc.authExpiredReason === "string" ? credSrc.authExpiredReason : "";
        }
        byId.set(sk, merged);
      }
    }
    const accounts = Array.from(byId.values());
    const hasId = (id) => Boolean(id) && accounts.some((a) => a.id === id);
    const fallbackActiveId = accounts.find((a) => a.inPool !== false)?.id || accounts[0]?.id || "";
    const activeId = hasId(lObj.activeId)
      ? lObj.activeId
      : hasId(rObj.activeId)
        ? rObj.activeId
        : fallbackActiveId;
    const out = { ...rObj, ...lObj, accounts };
    if ("activeId" in rObj || "activeId" in lObj) out.activeId = activeId;
    if ("activeAccountId" in rObj || "activeAccountId" in lObj) {
      out.activeAccountId = hasId(lObj.activeAccountId)
        ? lObj.activeAccountId
        : hasId(rObj.activeAccountId)
          ? rObj.activeAccountId
          : activeId;
    }
    return out;
  };

  const minimaxAccounts = mergeAccountsObject(remote.minimaxAccounts, local.minimaxAccounts);
  let providerStores = null;
  if (
    (remote.providerStores && typeof remote.providerStores === "object") ||
    (local.providerStores && typeof local.providerStores === "object")
  ) {
    providerStores = {};
    const storeNames = new Set([
      ...Object.keys(remote.providerStores && typeof remote.providerStores === "object" ? remote.providerStores : {}),
      ...Object.keys(local.providerStores && typeof local.providerStores === "object" ? local.providerStores : {}),
    ]);
    for (const fname of storeNames) {
      const merged = mergeAccountsObject(remote.providerStores?.[fname], local.providerStores?.[fname]);
      if (merged) providerStores[fname] = merged;
    }
  }

  const mergePersonaMod = (remotePm, localPm) => {
    const rPm = remotePm && typeof remotePm === "object" && !Array.isArray(remotePm) ? remotePm : null;
    const lPm = localPm && typeof localPm === "object" && !Array.isArray(localPm) ? localPm : null;
    if (!rPm && !lPm) return null;

    const mergedThreads = {};
    const applyThreadMap = (src) => {
      if (!src || typeof src !== "object" || Array.isArray(src)) return;
      for (const [k, v] of Object.entries(src)) {
        const key = String(k || "").trim().toLowerCase();
        if (!key || !v || typeof v !== "object") continue;
        const prev = mergedThreads[key];
        const prevTs = Number(prev?.updatedAtMs || 0);
        const nextTs = Number(v.updatedAtMs || 0);
        const av = typeof v.activeVariantId === "string" ? v.activeVariantId.trim() : "";
        const shouldTake =
          !prev ||
          nextTs > prevTs ||
          (nextTs === prevTs && (Boolean(av) || !prev.activeVariantId));
        if (shouldTake) {
          mergedThreads[key] = {
            activeVariantId: av,
            thinkingLevel: av && typeof v.thinkingLevel === "string" ? v.thinkingLevel.trim() : "",
            updatedAtMs: nextTs || prevTs || Date.now(),
          };
        }
      }
    };
    applyThreadMap(rPm?.threadVariants);
    applyThreadMap(lPm?.threadVariants);

    const threadEntries = Object.entries(mergedThreads);
    const prunedThreads =
      threadEntries.length > 200
        ? Object.fromEntries(
            threadEntries
              .sort((a, b) => (Number(b[1]?.updatedAtMs) || 0) - (Number(a[1]?.updatedAtMs) || 0))
              .slice(0, 200)
          )
        : mergedThreads;

    const personaBaseModels = {};
    for (const src of [rPm?.personaBaseModels, lPm?.personaBaseModels]) {
      if (!src || typeof src !== "object" || Array.isArray(src)) continue;
      for (const [k, v] of Object.entries(src)) {
        if (typeof k === "string" && k.trim() && typeof v === "string" && v.trim()) {
          personaBaseModels[k] = v.trim();
        }
      }
    }

    const rPending =
      rPm?.pendingNewThreadVariant && typeof rPm.pendingNewThreadVariant === "object"
        ? rPm.pendingNewThreadVariant
        : null;
    const lPending =
      lPm?.pendingNewThreadVariant && typeof lPm.pendingNewThreadVariant === "object"
        ? lPm.pendingNewThreadVariant
        : null;
    let pendingNewThreadVariant = null;
    if (rPending && lPending) {
      const lTs = Number(lPending.updatedAtMs || 0);
      const rTs = Number(rPending.updatedAtMs || 0);
      if (lTs > rTs) pendingNewThreadVariant = lPending;
      else if (rTs > lTs) pendingNewThreadVariant = rPending;
      else pendingNewThreadVariant = lPending.activeVariantId ? lPending : rPending.activeVariantId ? rPending : lPending;
    } else {
      pendingNewThreadVariant = lPending || rPending || null;
    }

    const mergedOrchThreads = {};
    const applyOrchThreadMap = (src) => {
      if (!src || typeof src !== "object" || Array.isArray(src)) return;
      for (const [k, v] of Object.entries(src)) {
        const key = String(k || "").trim().toLowerCase();
        if (!key || !v || typeof v !== "object") continue;
        const prev = mergedOrchThreads[key];
        const prevTs = Number(prev?.updatedAtMs || 0);
        const nextTs = Number(v.updatedAtMs || 0);
        const av = typeof v.activeVariantId === "string" ? v.activeVariantId.trim() : "";
        const shouldTake =
          !prev ||
          nextTs > prevTs ||
          (nextTs === prevTs && (Boolean(av) || !prev.activeVariantId));
        if (shouldTake) {
          mergedOrchThreads[key] = {
            activeVariantId: av,
            thinkingLevel: av && typeof v.thinkingLevel === "string" ? v.thinkingLevel.trim() : "",
            updatedAtMs: nextTs || prevTs || Date.now(),
          };
        }
      }
    };
    applyOrchThreadMap(rPm?.orchestratorThreadVariants);
    applyOrchThreadMap(lPm?.orchestratorThreadVariants);

    const orchThreadEntries = Object.entries(mergedOrchThreads);
    const prunedOrchThreads =
      orchThreadEntries.length > 200
        ? Object.fromEntries(
            orchThreadEntries
              .sort((a, b) => (Number(b[1]?.updatedAtMs) || 0) - (Number(a[1]?.updatedAtMs) || 0))
              .slice(0, 200)
          )
        : mergedOrchThreads;

    const rOrchPending =
      rPm?.pendingNewThreadOrchestratorVariant && typeof rPm.pendingNewThreadOrchestratorVariant === "object"
        ? rPm.pendingNewThreadOrchestratorVariant
        : null;
    const lOrchPending =
      lPm?.pendingNewThreadOrchestratorVariant && typeof lPm.pendingNewThreadOrchestratorVariant === "object"
        ? lPm.pendingNewThreadOrchestratorVariant
        : null;
    let pendingNewThreadOrchestratorVariant = null;
    if (rOrchPending && lOrchPending) {
      const lTs = Number(lOrchPending.updatedAtMs || 0);
      const rTs = Number(rOrchPending.updatedAtMs || 0);
      if (lTs > rTs) pendingNewThreadOrchestratorVariant = lOrchPending;
      else if (rTs > lTs) pendingNewThreadOrchestratorVariant = rOrchPending;
      else pendingNewThreadOrchestratorVariant = lOrchPending.activeVariantId ? lOrchPending : rOrchPending.activeVariantId ? rOrchPending : lOrchPending;
    } else {
      pendingNewThreadOrchestratorVariant = lOrchPending || rOrchPending || null;
    }

    return {
      threadVariants: prunedThreads,
      orchestratorThreadVariants: prunedOrchThreads,
      personaBaseModels,
      pendingNewThreadVariant,
      pendingNewThreadOrchestratorVariant,
    };
  };

  const personaMod = mergePersonaMod(remote.personaMod, local.personaMod);

  const disabledProfiles = Array.isArray(remote.disabledProfiles)
    ? remote.disabledProfiles
    : Array.isArray(local.disabledProfiles)
      ? local.disabledProfiles
      : undefined;
  const disabledEmails = Array.isArray(remote.disabledEmails)
    ? remote.disabledEmails
    : Array.isArray(local.disabledEmails)
      ? local.disabledEmails
      : undefined;

  return {
    profiles,
    ...(disabledProfiles !== undefined ? { disabledProfiles } : {}),
    ...(disabledEmails !== undefined ? { disabledEmails } : {}),
    claudeMd: local.claudeMd || remote.claudeMd || null,
    claudeCredentials,
    claudeState: mergedStateJson
      ? Buffer.from(JSON.stringify(mergedStateJson, null, 2) + "\n", "utf8").toString("base64")
      : local.claudeState || remote.claudeState || null,
    claudeProfiles,
    claudePlanUsageHistory,
    claudePool: {
      stateJson: mergedStateJson,
      profiles: claudePoolProfiles,
      claudeCredentialsJson,
      planUsageHistory,
    },
    ...(minimaxAccounts ? { minimaxAccounts } : {}),
    ...(providerStores ? { providerStores } : {}),
    ...(personaMod ? { personaMod } : {}),
  };
}

function remoteBundleMissingProviders(bundle) {
  if (!bundle || typeof bundle !== "object") return true;
  const hasClaude =
    (bundle.claudeProfiles && Object.keys(bundle.claudeProfiles).length > 0) ||
    (bundle.claudePool?.profiles && Object.keys(bundle.claudePool.profiles).length > 0);
  return !hasClaude;
}

async function syncRemoteAccountBundleFromClient(hostId, client, { pushLocal = true, localManager = null, destination = null } = {}) {
  if (!hostId || !client) return null;
  const existing = remoteBundleSyncInFlightByHostId.get(hostId);
  if (existing) return existing;

  const task = (async () => {
    const localMgr = localManager || getProxyManager();
    if (!localMgr) return null;
    try {
      // Pull remote host's unified pool (including devbox claudePool and plan-usage-history.json) FIRST
      // so an uninitialized local host can never race with or clobber remote credentials.
      const remoteBundle = await client.getAccountBundle();
      let extracted = null;
      if (
        remoteBundle &&
        (remoteBundle.profiles ||
          remoteBundle.claudePool ||
          remoteBundle.claudeProfiles ||
          remoteBundle.minimaxAccounts ||
          remoteBundle.providerStores ||
          remoteBundle.personaMod)
      ) {
        if (typeof localMgr.applyRemoteCredentialBundle === "function") {
          extracted = localMgr.applyRemoteCredentialBundle(remoteBundle, { syncClaude: true });
          if (extracted && Number(extracted.filesWritten) > 0) {
            try {
              const updated = localMgr.getStatus?.();
              if (updated) {
                sendToLiveRemoteWindows(hostId, "agy-account:state-changed", updated);
                broadcastStateChange(updated);
              }
            } catch {}
          }
        }
      }
      // If the remote hub is an older running process that did not include claudeProfiles
      // in its bundle, also run the SSH disk sync directly so Claude accounts on devbox
      // appear immediately without needing to restart devbox.
      const dest = destination || client.destination || null;
      if (dest && remoteBundleMissingProviders(remoteBundle)) {
        triggerHeadlessSshBundleFallback(hostId, dest);
      }
      const allowPushLocal =
        pushLocal && localMgr.getAgenticConfig?.()?.remoteSync?.pushLocal === true;
      if (allowPushLocal && typeof localMgr.exportCredentialBundle === "function") {
        try {
          const localBundle = localMgr.exportCredentialBundle();
          const mergedBundle = mergeCredentialBundles(remoteBundle, localBundle);
          if (hasSyncableBundleCredentials(mergedBundle)) {
            await client.pushAccountBundle(mergedBundle);
          }
        } catch {}
      }
      return extracted;
    } catch {
      const dest = destination || client.destination || null;
      if (dest) {
        triggerHeadlessSshBundleFallback(hostId, dest);
      }
      return null;
    } finally {
      if (remoteBundleSyncInFlightByHostId.get(hostId) === task) {
        remoteBundleSyncInFlightByHostId.delete(hostId);
      }
    }
  })();

  remoteBundleSyncInFlightByHostId.set(hostId, task);
  return task;
}

function triggerHeadlessSshBundleFallback(hostId, destination) {
  if (!hostId || !destination) return;
  const now = Date.now();
  const lastAt = remoteFallbackSyncAtByHostId.get(hostId) || 0;
  if (now - lastAt < REMOTE_FALLBACK_SYNC_COOLDOWN_MS) return;
  remoteFallbackSyncAtByHostId.set(hostId, now);
  const localMgr = getProxyManager();
  if (localMgr && typeof localMgr.syncRemoteProfiles === "function") {
    void localMgr
      .syncRemoteProfiles({ host: String(destination).trim(), syncClaude: true })
      .then(() => {
        try {
          const updated = localMgr.getStatus();
          if (updated) {
            sendToLiveRemoteWindows(hostId, "agy-account:state-changed", updated);
            broadcastStateChange(updated);
          }
        } catch {}
      })
      .catch((err) => {
        console.warn("[CustomPatches] SSH bundle sync failed:", err?.message || err);
      });
  }
}

const remotePatchSyncInFlightByHostId = new Map();

async function syncRemotePatchDirFromClient(hostId, client) {
  if (!client || process.env.AGY_DISABLE_PATCH_SYNC === "1") return null;
  if (remotePatchSyncInFlightByHostId.has(hostId)) {
    return remotePatchSyncInFlightByHostId.get(hostId);
  }
  const mod = getSyncHubModule();
  if (!mod || typeof mod.syncPatchDirFromRemote !== "function") return null;
  const task = (async () => {
    try {
      const result = await mod.syncPatchDirFromRemote(client, { patchDir: PATCH_DIR });
      if (result?.updated?.length > 0) {
        console.log(
          `[CustomPatches] Synced ${result.updated.length} patch file(s) from ${hostId}: ${result.updated.join(", ")}`
        );
      } else if (result?.failed?.length > 0) {
        console.warn(
          `[CustomPatches] Patch sync from ${hostId} had ${result.failed.length} failure(s): ${result.failed
            .map((f) => `${f.name}:${f.error}`)
            .join(", ")}`
        );
      }
      return result;
    } catch (err) {
      console.warn(`[CustomPatches] Patch sync from ${hostId} failed:`, err?.message || err);
      return null;
    } finally {
      remotePatchSyncInFlightByHostId.delete(hostId);
    }
  })();
  remotePatchSyncInFlightByHostId.set(hostId, task);
  return task;
}

async function onRemoteConnected({ hostId, destination, socksPort, win, hubInfo } = {}) {
  if (!hostId || isPatchesDisabled()) return;
  void attachMainPatches();

  const trimmedDest = destination ? String(destination).trim() : "";
  if (trimmedDest) {
    knownRemoteDestinationsByHostId.set(hostId, trimmedDest);
  }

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
      if (!wcSet.has(wc)) {
        wcSet.add(wc);
        let removed = false;
        const removeWindowRef = () => {
          if (removed) return;
          removed = true;
          const set = remoteWindowsByHostId.get(hostId);
          if (set) {
            set.delete(wc);
            if (set.size === 0) remoteWindowsByHostId.delete(hostId);
          }
          hostIdByContents.delete(wc);
          try {
            if (win && !win.isDestroyed?.()) win.off?.("closed", removeWindowRef);
            if (wc && !wc.isDestroyed?.()) wc.off?.("destroyed", removeWindowRef);
          } catch {}
        };
        win?.once?.("closed", removeWindowRef);
        wc.once?.("destroyed", removeWindowRef);
      }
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
  // Plain SSH disk sync needs no socksPort, so still pull synced accounts immediately.
  if (trimmedDest && !validSocksPort && !hubInfo) {
    triggerHeadlessSshBundleFallback(hostId, trimmedDest);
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
    const prevTimer = remoteBundleSyncTimersByHostId.get(hostId);
    if (prevTimer) {
      clearInterval(prevTimer);
      remoteBundleSyncTimersByHostId.delete(hostId);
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
        // Ignore self-echoed drafts broadcast back from the remote hub over SSE.
        if (evt.data && typeof evt.data === "object" && evt.data.clientId && evt.data.clientId === localClientId) {
          return;
        }
        sendToLiveRemoteWindows(hostId, "agy-sync:event", {
          type: "draft",
          ...(evt.data && typeof evt.data === "object" ? evt.data : {}),
        });
      } else if (evt.type === "debug-error") {
        if (evt.data && typeof evt.data === "object") {
          ingestRemoteDebugError(hostId, evt.data);
        }
        sendToLiveRemoteWindows(hostId, "agy-sync:event", {
          type: "debug-error",
          ...(evt.data && typeof evt.data === "object" ? evt.data : {}),
        });
      } else if (evt.type === "account") {
        const localPort = getProxyManager()?.cloudCodePort || null;
        const enriched = evt.data && typeof evt.data === "object"
          ? { ...evt.data, localCloudCodePort: localPort }
          : evt.data;
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", enriched);
        broadcastStateChange(enriched);
        void syncRemoteAccountBundleFromClient(hostId, client, { pushLocal: false });
      } else if (evt.type === "hello") {
        void syncRemoteAccountBundleFromClient(hostId, client, { pushLocal: true });
        void syncRemotePatchDirFromClient(hostId, client);
      }
    });

    try {
      await client.start();
      if (remoteClientsByHostId.get(hostId) !== client) {
        try { client.stop?.(); } catch {}
        return;
      }
      getProxyManager()?.setRemoteSyncClient?.(client);
    } catch (err) {
      console.warn("[CustomPatches] Remote sync client failed to start:", err?.message || err);
      try { client.stop?.(); } catch {}
      if (remoteClientsByHostId.get(hostId) === client) {
        remoteClientsByHostId.delete(hostId);
      }
      triggerHeadlessSshBundleFallback(hostId, destination);
      return;
    }

    const existingTimer = remoteBundleSyncTimersByHostId.get(hostId);
    if (existingTimer) {
      clearInterval(existingTimer);
      remoteBundleSyncTimersByHostId.delete(hostId);
    }
    const periodicTimer = setInterval(() => {
      const active = remoteClientsByHostId.get(hostId);
      if (!active) return;
      void syncRemoteAccountBundleFromClient(hostId, active, { pushLocal: true });
      void syncRemotePatchDirFromClient(hostId, active);
    }, REMOTE_BUNDLE_SYNC_INTERVAL_MS);
    periodicTimer.unref?.();
    remoteBundleSyncTimersByHostId.set(hostId, periodicTimer);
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
        const localPort = getProxyManager()?.cloudCodePort || null;
        primaryWc.send("agy-account:state-changed", {
          ...state.accountStatus,
          localCloudCodePort: localPort,
        });
      } catch {}
    }
    // Automatically pull devbox's Claude Desktop pool, plan-usage-history, and credentials by default on connect.
    const pulled = await syncRemoteAccountBundleFromClient(hostId, client, { pushLocal: true });
    if (!pulled && destination) {
      triggerHeadlessSshBundleFallback(hostId, destination);
    }
  } catch (err) {
    console.warn("[CustomPatches] Initial remote state sync failed:", err?.message || err);
    triggerHeadlessSshBundleFallback(hostId, destination);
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

  const timer = remoteBundleSyncTimersByHostId.get(hostId);
  if (timer) {
    clearInterval(timer);
    remoteBundleSyncTimersByHostId.delete(hostId);
  }
  remoteBundleSyncInFlightByHostId.delete(hostId);
  remoteFallbackSyncAtByHostId.delete(hostId);

  const client = remoteClientsByHostId.get(hostId);
  if (client) {
    client.stop();
    remoteClientsByHostId.delete(hostId);
  }
  if (remoteClientsByHostId.size === 0) {
    getProxyManager()?.setRemoteSyncClient?.(null);
  }
  suppressEchoByHostId.delete(hostId);
  remoteDebugErrorsByHostId.delete(hostId);
}

const DEFAULT_LS_GOMEMLIMIT = "12GiB";
const DEFAULT_LS_GOGC = "50";
exports.DEFAULT_LS_GOMEMLIMIT = DEFAULT_LS_GOMEMLIMIT;
exports.DEFAULT_LS_GOGC = DEFAULT_LS_GOGC;

/**
 * Inject Go GC bounds into the language_server spawn environment so its heap is
 * reclaimed aggressively before hitting container memory limits / SIGKILL.
 * Existing non-empty values in env or fallbackEnv always take precedence.
 */
function applyLanguageServerGoEnv(env, fallbackEnv = process.env) {
  if (!env || typeof env !== "object") return env;
  const memLimit =
    typeof env.GOMEMLIMIT === "string" && env.GOMEMLIMIT.trim()
      ? env.GOMEMLIMIT.trim()
      : typeof fallbackEnv?.GOMEMLIMIT === "string" && fallbackEnv.GOMEMLIMIT.trim()
        ? fallbackEnv.GOMEMLIMIT.trim()
        : "";
  env.GOMEMLIMIT = memLimit || DEFAULT_LS_GOMEMLIMIT;

  const gogc =
    typeof env.GOGC === "string" && env.GOGC.trim()
      ? env.GOGC.trim()
      : typeof fallbackEnv?.GOGC === "string" && fallbackEnv.GOGC.trim()
        ? fallbackEnv.GOGC.trim()
        : "";
  env.GOGC = gogc || DEFAULT_LS_GOGC;
  return env;
}

function prepareLanguageServerSpawn(spawnArgs, env) {
  if (isPatchesDisabled()) {
    // Leave the stock endpoints, env and workspace flags untouched.
    return attachMainPatches();
  }
  applyLanguageServerGoEnv(env);
  if (!process.env.AGY_LS_BINARY && process.resourcesPath) {
    const binName = process.platform === "win32" ? "language_server.exe" : "language_server";
    const candidate = path.join(process.resourcesPath, "bin", binName);
    if (fs.existsSync(candidate)) {
      process.env.AGY_LS_BINARY = candidate;
    }
  }
  const startPromise = attachMainPatches();
  const mgr = getProxyManager();
  try {
    if (proxyModule && typeof proxyModule.ensureDecoupledSessionToken === "function") {
      proxyModule.ensureDecoupledSessionToken({ force: false });
    }
  } catch {}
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

async function readTextSafeAsync(filePath) {
  try {
    return await fs.promises.readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

const LIVE_JS_DEPS = [
  { file: "domBus.js", marker: "window.__agyDomBus = createDomBus()" },
  { file: "conversationStore.js", marker: "window.__agyConversationStore =" },
  { file: "themePresets.js", marker: "window.__agyThemePresets =" },
  { file: "backgrounds.js", marker: "window.__agyBackgrounds =" },
  { file: "tabStrip.js", marker: "window.__agyTabStrip =" },
  { file: "tabAutocomplete.js", marker: "window.__agyTabAutocomplete =" },
  { file: "multiMonitorUi.js", marker: "window.__agyMultiMonitorUi =" },
  { file: "cosUi.js", marker: "window.__agyCosUi =" },
  { file: "voiceAgentUi.js", marker: "window.__agyVoiceAgentUi =" },
];

async function loadLivePatchBundle(forceRefresh = false) {
  if (!forceRefresh && livePatchCache) {
    return livePatchCache;
  }
  const [css, bgJs, cosUiJs, rawJs] = await Promise.all([
    readTextSafeAsync(LIVE_CSS_PATH),
    readTextSafeAsync(BACKGROUNDS_JS_PATH),
    readTextSafeAsync(COS_UI_JS_PATH),
    readTextSafeAsync(LIVE_JS_PATH),
  ]);
  let js = rawJs;
  // Prepend missing sibling UI modules when raw live.js is copied without syncRuntimePatchDir().
  if (rawJs) {
    const missing = LIVE_JS_DEPS.filter((dep) => !rawJs.includes(dep.marker));
    if (missing.length > 0) {
      const preloaded = {
        "backgrounds.js": bgJs,
        "cosUi.js": cosUiJs,
      };
      const depTexts = await Promise.all(
        missing.map((dep) =>
          Object.prototype.hasOwnProperty.call(preloaded, dep.file)
            ? Promise.resolve(preloaded[dep.file])
            : readTextSafeAsync(path.join(PATCH_DIR, dep.file))
        )
      );
      const parts = [];
      for (const text of depTexts) {
        if (text) {
          parts.push(text, "\n;\n");
        }
      }
      if (parts.length > 0) {
        parts.push(rawJs);
        js = parts.join("");
      }
    }
  }
  livePatchRevision += 1;
  livePatchCache = { css, bgJs, cosUiJs, js, rev: livePatchRevision };
  return livePatchCache;
}

const LIVE_IPC_TIMEOUT_MS = 8000;
const LIVE_JS_TIMEOUT_MS = 25000;
const LIVE_JS_MAX_RETRIES = 2;
const LIVE_JS_RETRY_DELAYS_MS = [1500, 4000];

function clearLiveRetryTimer(entry) {
  if (!entry) return;
  if (entry.liveRetryTimer) {
    clearTimeout(entry.liveRetryTimer);
    entry.liveRetryTimer = null;
  }
}

function withTimeout(promise, ms, label) {
  let timer = null;
  const timeoutPromise = new Promise((_, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`${label} timed out after ${ms}ms`));
    }, ms);
    if (typeof timer.unref === "function") timer.unref();
  });
  return Promise.race([Promise.resolve(promise), timeoutPromise]).finally(() => {
    if (timer) clearTimeout(timer);
  });
}

function isPatchableHubUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === "about:blank") return false;
  return trimmed.startsWith("http://") || trimmed.startsWith("https://");
}

function applyLivePatch(entry, preloadedBundle = null) {
  if (!entry) return Promise.resolve();
  const epoch = entry.navEpoch || 0;
  const next = () => applyLivePatchInner(entry, preloadedBundle, epoch);
  const prev = entry.applyChain || Promise.resolve();
  const chained = prev.then(next, next);
  entry.applyChain = chained;
  return chained;
}

async function applyLivePatchInner(entry, preloadedBundle = null, expectedEpoch = 0) {
  const { win, hubContents } = entry;
  if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
    activeHubs.delete(entry);
    return;
  }
  if (expectedEpoch && entry.navEpoch && entry.navEpoch !== expectedEpoch) {
    return;
  }

  const initialUrl = typeof hubContents.getURL === "function" ? hubContents.getURL() : "";
  if (!isPatchableHubUrl(initialUrl)) {
    return;
  }

  const bundle = preloadedBundle || (await loadLivePatchBundle(false));
  if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
    activeHubs.delete(entry);
    return;
  }
  if (expectedEpoch && entry.navEpoch && entry.navEpoch !== expectedEpoch) {
    return;
  }

  const { css, bgJs, cosUiJs, js, rev } = bundle;
  const currentUrl = typeof hubContents.getURL === "function" ? hubContents.getURL() : "";
  if (!isPatchableHubUrl(currentUrl)) {
    return;
  }
  if (entry.lastAppliedRev === rev && entry.lastAppliedUrl === currentUrl && !preloadedBundle) {
    return;
  }

  const prevKey = cssKeyByContents.get(hubContents);
  if (css) {
    try {
      const nextKey = await withTimeout(hubContents.insertCSS(css), LIVE_IPC_TIMEOUT_MS, "insertCSS");
      if (typeof nextKey === "string" && nextKey) {
        cssKeyByContents.set(hubContents, nextKey);
      }
      if (prevKey && prevKey !== nextKey) {
        await withTimeout(
          hubContents.removeInsertedCSS(prevKey).catch(() => undefined),
          LIVE_IPC_TIMEOUT_MS,
          "removeInsertedCSS"
        ).catch(() => undefined);
      }
    } catch (err) {
      console.warn("[CustomPatches] Failed to inject live.css:", err?.message || err);
    }
  } else if (prevKey) {
    cssKeyByContents.delete(hubContents);
    await withTimeout(
      hubContents.removeInsertedCSS(prevKey).catch(() => undefined),
      LIVE_IPC_TIMEOUT_MS,
      "removeInsertedCSS"
    ).catch(() => undefined);
  }

  if (expectedEpoch && entry.navEpoch && entry.navEpoch !== expectedEpoch) {
    return;
  }

  // Avoid double-executing backgrounds.js when index.mjs already prepended it into live.js.
  if (bgJs && !js.includes("window.__agyBackgrounds =")) {
    try {
      await withTimeout(hubContents.executeJavaScript(bgJs, true), LIVE_IPC_TIMEOUT_MS, "backgrounds.js");
    } catch (err) {
      console.warn("[CustomPatches] Failed to inject backgrounds.js:", err?.message || err);
    }
  }

  // Avoid double-executing cosUi.js when index.mjs already prepended it into live.js.
  if (cosUiJs && !js.includes("window.__agyCosUi =")) {
    try {
      await withTimeout(hubContents.executeJavaScript(cosUiJs, true), LIVE_IPC_TIMEOUT_MS, "cosUi.js");
    } catch (err) {
      console.warn("[CustomPatches] Failed to inject cosUi.js:", err?.message || err);
    }
  }

  let jsApplied = true;
  if (js) {
    try {
      const mgr = getProxyManager();
      if (mgr && !mgr.started && typeof mgr.ensureStarted === "function") {
        await withTimeout(mgr.ensureStarted(), LIVE_IPC_TIMEOUT_MS, "proxy ensureStarted").catch(() => {});
      }
      const localPort = Number(mgr?.cloudCodePort || 0);
      if (Number.isFinite(localPort) && localPort > 0 && localPort <= 65535) {
        await withTimeout(
          hubContents.executeJavaScript(
            `window.__agyPersonaProxyBase = "http://127.0.0.1:${localPort}";`,
            true
          ),
          LIVE_IPC_TIMEOUT_MS,
          "set __agyPersonaProxyBase"
        );
      }
      await withTimeout(hubContents.executeJavaScript(js, true), LIVE_JS_TIMEOUT_MS, "live.js");
    } catch (err) {
      jsApplied = false;
      console.warn("[CustomPatches] Failed to inject live.js:", err?.message || err);
    }
  }
  if (jsApplied) {
    clearLiveRetryTimer(entry);
    entry.liveRetryCount = 0;
    entry.lastAppliedRev = rev;
    entry.lastAppliedUrl = currentUrl;
  } else if (
    !win?.isDestroyed?.() &&
    !hubContents?.isDestroyed?.() &&
    (!expectedEpoch || !entry.navEpoch || entry.navEpoch === expectedEpoch) &&
    isPatchableHubUrl(typeof hubContents.getURL === "function" ? hubContents.getURL() : "")
  ) {
    const attempt = Number(entry.liveRetryCount || 0);
    if (attempt < LIVE_JS_MAX_RETRIES && !entry.liveRetryTimer) {
      const delayMs = LIVE_JS_RETRY_DELAYS_MS[Math.min(attempt, LIVE_JS_RETRY_DELAYS_MS.length - 1)];
      entry.liveRetryCount = attempt + 1;
      entry.liveRetryTimer = setTimeout(() => {
        entry.liveRetryTimer = null;
        if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
          activeHubs.delete(entry);
          return;
        }
        if (expectedEpoch && entry.navEpoch && entry.navEpoch !== expectedEpoch) {
          return;
        }
        void applyLivePatch(entry);
      }, delayMs);
      if (typeof entry.liveRetryTimer.unref === "function") {
        entry.liveRetryTimer.unref();
      }
    }
  }
}

function ensureWatcher() {
  if (watcherStarted) return;
  watcherStarted = true;
  try {
    const watcher = fs.watch(PATCH_DIR, (_eventType, filename) => {
      if (!filename) return;
      if (filename === "mainLive.js") {
        mainLiveChecked = false;
        if (mainReloadTimer) clearTimeout(mainReloadTimer);
        mainReloadTimer = setTimeout(() => {
          mainReloadTimer = undefined;
          reloadMainLive();
        }, 120);
        return;
      }
      if (filename === "multiMonitor.js") {
        if (multiMonitorReloadTimer) clearTimeout(multiMonitorReloadTimer);
        multiMonitorReloadTimer = setTimeout(() => {
          multiMonitorReloadTimer = undefined;
          reloadMultiMonitor();
        }, 120);
        return;
      }
      if (filename === "remoteSyncHub.js") {
        if (remoteSyncReloadTimer) clearTimeout(remoteSyncReloadTimer);
        remoteSyncReloadTimer = setTimeout(() => {
          remoteSyncReloadTimer = undefined;
          reloadRemoteSyncHub();
        }, 120);
        return;
      }
      if (
        filename &&
        filename !== "live.css" &&
        filename !== "live.js" &&
        filename !== "domBus.js" &&
        filename !== "conversationStore.js" &&
        filename !== "themePresets.js" &&
        filename !== "backgrounds.js" &&
        filename !== "tabStrip.js" &&
        filename !== "tabAutocomplete.js" &&
        filename !== "multiMonitorUi.js" &&
        filename !== "cosUi.js" &&
        filename !== "voiceAgentUi.js"
      ) {
        return;
      }
      livePatchCache = null;
      if (reloadTimer) clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        reloadTimer = undefined;
        void loadLivePatchBundle(true).then((bundle) => {
          for (const entry of [...activeHubs]) {
            void applyLivePatch(entry, bundle);
          }
        });
      }, 120);
    });
    if (typeof watcher.unref === "function") watcher.unref();
    watcher.on("error", (err) => {
      watcherStarted = false;
      try {
        watcher.close();
      } catch {}
      console.warn("[CustomPatches] patch dir watcher error:", err?.message || err);
    });
  } catch (err) {
    watcherStarted = false;
    console.warn("[CustomPatches] Live watcher failed:", err?.message || err);
  }
}

function attachHubPatches(win, hubContents) {
  if (isPatchesDisabled()) {
    attachMainPatches();
    return;
  }
  attachMainPatches();
  if (!hubContents || typeof hubContents.on !== "function") {
    return;
  }
  for (const existing of activeHubs) {
    if (existing.hubContents === hubContents) {
      return;
    }
  }
  const entry = {
    win,
    hubContents,
    lastAppliedRev: 0,
    lastAppliedUrl: "",
    navEpoch: 1,
    applyChain: Promise.resolve(),
    liveRetryCount: 0,
    liveRetryTimer: null,
  };
  activeHubs.add(entry);
  ensureBlobWorkerCspForSession(hubContents.session);
  ensureWatcher();
  try {
    getMultiMonitorController(getProxyManager())?.attachWindow?.(win, hubContents);
  } catch {}

  let lastVisState = null;
  const emitWindowVisibility = (force = false) => {
    try {
      if (!win || win.isDestroyed?.() || hubContents.isDestroyed?.()) return;
      const visible = Boolean(win.isVisible?.()) && !Boolean(win.isMinimized?.());
      const focused = Boolean(win.isFocused?.());
      if (!force && lastVisState && lastVisState.visible === visible && lastVisState.focused === focused) {
        return;
      }
      lastVisState = { visible, focused };
      hubContents.send("agy-window:visibility", { visible, focused });
    } catch {}
  };
  const onVisEvent = () => emitWindowVisibility(false);
  const onStartNav = (_ev, _url, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace) {
      clearLiveRetryTimer(entry);
      entry.liveRetryCount = 0;
      entry.navEpoch = (entry.navEpoch || 0) + 1;
      entry.applyChain = Promise.resolve();
      entry.lastAppliedRev = 0;
      entry.lastAppliedUrl = "";
      lastVisState = null;
    }
  };
  const onLoad = () => {
    recordLocalHubUrl(hubContents);
    void applyLivePatch(entry).then(() => emitWindowVisibility(true));
  };
  const onNav = (_ev, navUrl) => {
    recordLocalHubUrl(hubContents, navUrl);
  };
  const onClose = () => {
    recordLocalHubUrl(hubContents);
  };
  let cleanedUp = false;
  const cleanup = () => {
    if (cleanedUp) return;
    cleanedUp = true;
    clearLiveRetryTimer(entry);
    activeHubs.delete(entry);
    try {
      multiMonitorController?.detachWindow?.(win);
    } catch {}
    try {
      if (!hubContents.isDestroyed?.()) {
        hubContents.off?.("did-start-navigation", onStartNav);
        hubContents.off?.("dom-ready", onLoad);
        hubContents.off?.("did-finish-load", onLoad);
        hubContents.off?.("did-navigate", onNav);
        hubContents.off?.("did-navigate-in-page", onNav);
        hubContents.off?.("destroyed", cleanup);
      }
      if (win && !win.isDestroyed?.()) {
        win.off?.("close", onClose);
        win.off?.("closed", cleanup);
        win.off?.("minimize", onVisEvent);
        win.off?.("restore", onVisEvent);
        win.off?.("hide", onVisEvent);
        win.off?.("show", onVisEvent);
        win.off?.("blur", onVisEvent);
        win.off?.("focus", onVisEvent);
      }
    } catch {}
  };

  hubContents.on("did-start-navigation", onStartNav);
  hubContents.on("dom-ready", onLoad);
  hubContents.on("did-finish-load", onLoad);
  hubContents.on("did-navigate", onNav);
  hubContents.on("did-navigate-in-page", onNav);
  win?.on?.("close", onClose);
  win?.on?.("minimize", onVisEvent);
  win?.on?.("restore", onVisEvent);
  win?.on?.("hide", onVisEvent);
  win?.on?.("show", onVisEvent);
  win?.on?.("blur", onVisEvent);
  win?.on?.("focus", onVisEvent);
  win?.once?.("closed", cleanup);
  hubContents.once?.("destroyed", cleanup);

  const initialUrl = typeof hubContents.getURL === "function" ? hubContents.getURL() : "";
  if (
    isPatchableHubUrl(initialUrl) &&
    typeof hubContents.isLoadingMainFrame === "function" &&
    !hubContents.isLoadingMainFrame()
  ) {
    onLoad();
  }
}

function mergeRemoteAndLocalUsage(remoteVal, localVal) {
  if (!remoteVal) return localVal;
  if (!localVal) return remoteVal;
  const hasLiveGroups = (acct) =>
    Boolean(acct && !acct.error && Array.isArray(acct.groups) && acct.groups.length > 0);
  const keyFor = (acct) => {
    const email = String(acct?.email || "").trim().toLowerCase();
    if (email) return `email:${email}`;
    const name = String(acct?.name || "").trim().toLowerCase();
    return name ? `name:${name}` : "";
  };
  const merged = [];
  const idxByKey = new Map();
  const upsert = (acct, preferIncoming) => {
    if (!acct || typeof acct !== "object") return;
    const key = keyFor(acct);
    if (!key) {
      merged.push(acct);
      return;
    }
    if (!idxByKey.has(key)) {
      idxByKey.set(key, merged.length);
      merged.push(acct);
      return;
    }
    const idx = idxByKey.get(key);
    const prev = merged[idx];
    const prevLive = hasLiveGroups(prev);
    const nextLive = hasLiveGroups(acct);
    if (nextLive && !prevLive) {
      merged[idx] = acct;
    } else if (prevLive && !nextLive) {
      merged[idx] = prev;
    } else if (preferIncoming) {
      merged[idx] = acct;
    }
  };
  if (Array.isArray(localVal.accounts)) {
    for (const a of localVal.accounts) upsert(a, false);
  }
  if (Array.isArray(remoteVal.accounts)) {
    for (const a of remoteVal.accounts) upsert(a, true);
  }
  return {
    ...localVal,
    ...remoteVal,
    accounts: merged,
    claudeUsage: remoteVal.claudeUsage || localVal.claudeUsage || null,
  };
}
exports.mergeRemoteAndLocalUsage = mergeRemoteAndLocalUsage;
