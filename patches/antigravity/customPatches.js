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
exports.configureElectronGpuFlags = configureElectronGpuFlags;
exports.mergeCredentialBundles = mergeCredentialBundles;
exports.syncRemoteAccountBundleFromClient = syncRemoteAccountBundleFromClient;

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
const REAL_BROWSER_AUTH_PATH = path.join(PATCH_DIR, "realBrowserAuth.js");
const STICKY_THREADS_PATH = path.join(PATCH_DIR, "stickyThreads.mjs");
const REMOTE_SYNC_HUB_PATH = path.join(PATCH_DIR, "remoteSyncHub.js");
const ECHO_SUPPRESS_TTL_MS = 2500;

function getCosProjectRootsFile() {
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "chat-on-steroids", "config.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "chat-on-steroids", "config.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "chat-on-steroids", "config.json");
}

function readCosProjectRoots() {
  try {
    const data = JSON.parse(fs.readFileSync(getCosProjectRootsFile(), "utf8"));
    return (Array.isArray(data.roots) ? data.roots : [])
      .filter((root) => typeof root?.path === "string" && typeof root?.name === "string")
      .map((root) => ({ path: root.path, name: root.name }));
  } catch {
    return [];
  }
}

async function getStickyStore() {
  const { pathToFileURL } = require("url");
  const module = await import(pathToFileURL(STICKY_THREADS_PATH).href);
  return new module.StickyThreadStore({
    homeDir: os.homedir(),
    cosConfigFile: getCosProjectRootsFile(),
  });
}

async function getUnifiedProviderBackend(manager) {
  const { pathToFileURL } = require("url");
  const configFiles = [
    path.join(os.homedir(), ".gemini", "config", "mcp_config.json"),
    path.join(os.homedir(), ".config", "Claude", "claude_desktop_config.json"),
  ];
  for (const file of configFiles) {
    try {
      const config = JSON.parse(fs.readFileSync(file, "utf8"));
      const args = config?.mcpServers?.["agentic-bridge"]?.args;
      const script = Array.isArray(args) ? args[0] : null;
      if (typeof script !== "string" || path.basename(script) !== "mcpBridge.mjs") continue;
      const backendPath = path.join(path.dirname(script), "providerBackend.mjs");
      if (!fs.existsSync(backendPath)) continue;
      const mod = await import(pathToFileURL(backendPath).href);
      return new mod.UnifiedProviderBackend({ manager });
    } catch {
      // Try the next registered bridge config.
    }
  }
  throw new Error("Unified model backend unavailable; reapply agentic-patches to register the MCP bridge");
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
        urls: ["http://127.0.0.1/*", "http://localhost/*"],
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
const REMOTE_BUNDLE_SYNC_INTERVAL_MS = 5 * 60 * 1000;
const REMOTE_FALLBACK_SYNC_COOLDOWN_MS = 30 * 1000;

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

function statusMissingClaudeOrChatGpt(st) {
  const profiles = Array.isArray(st?.profiles) ? st.profiles : [];
  const hasClaude = profiles.some(
    (p) => p && (p.hasCredentials || p.hasToken) && String(p.authMethod || p.type || "").toLowerCase() === "claude"
  );
  const hasChatGpt = profiles.some(
    (p) => p && (p.hasCredentials || p.hasToken) && String(p.authMethod || p.type || "").toLowerCase() === "chatgpt"
  );
  return !hasClaude || !hasChatGpt;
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

const EMBEDDED_AUTH_POLL_MS = 1200;
const EMBEDDED_AUTH_TIMEOUT_MS = 5 * 60 * 1000;

const EMBEDDED_AISTUDIO_META_EXPR = `(() => {
  let email = "";
  let clientKey = "";
  let authUser = "0";
  const modelSet = new Set();
  try {
    const wiz = window.WIZ_global_data || {};
    if (typeof wiz.oPEP7c === "string" && wiz.oPEP7c.includes("@")) email = wiz.oPEP7c;
    if (wiz.HiPsbb !== undefined && wiz.HiPsbb !== null) authUser = String(wiz.HiPsbb);
    for (const v of Object.values(wiz)) {
      if (typeof v !== "string") continue;
      if (!email && /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}$/.test(v)) email = v;
      if (!clientKey && /^AIza[0-9A-Za-z_-]{30,45}$/.test(v)) clientKey = v;
    }
  } catch {}
  if (!email) {
    try {
      const el = document.querySelector("[aria-label*='@'], [data-email]");
      const attr = el?.getAttribute("data-email") || el?.getAttribute("aria-label") || "";
      const m = attr.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}/);
      if (m) email = m[0];
    } catch {}
  }
  try {
    for (const sc of document.querySelectorAll("script")) {
      const txt = sc.textContent || "";
      if (!clientKey) {
        const m = txt.match(/AIza[0-9A-Za-z_-]{30,45}/);
        if (m) clientKey = m[0];
      }
      const mMatches = txt.match(/models\\/(gemini-[a-z0-9._-]+|gemma-[a-z0-9._-]+|learnlm-[a-z0-9._-]+)/gi);
      if (mMatches) {
        for (const hit of mMatches) {
          const id = hit.replace(/^models\\//i, "");
          if (id && id.length <= 64) modelSet.add(id);
        }
      }
    }
  } catch {}
  try {
    const u = new URL(window.location.href);
    if (u.searchParams.get("authuser")) authUser = u.searchParams.get("authuser");
  } catch {}
  return { email, clientKey, authUser, availableModels: Array.from(modelSet) };
})()`;

async function signInWithEmbeddedBrowser(provider, opts = {}) {
  const { BrowserWindow, session: electronSession } = require("electron");
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  if (normalizedProvider !== "aistudio" && normalizedProvider !== "chatgpt") {
    throw new Error(`Unsupported embedded browser auth provider: ${provider}`);
  }

  const targetUrl = normalizedProvider === "aistudio"
    ? "https://aistudio.google.com/prompts/new_chat"
    : "https://chatgpt.com";
  const partitionName = `persist:agy-auth-${normalizedProvider}`;
  const ses = electronSession.fromPartition(partitionName);

  const cleanUa = ses.getUserAgent()
    .replace(/\s*Electron\/[\d.]+/gi, "")
    .replace(/\s*Antigravity\/[\d.]+/gi, "");

  const win = new BrowserWindow({
    width: 1100,
    height: 820,
    title: normalizedProvider === "aistudio" ? "Sign in to Google AI Studio" : "Sign in to ChatGPT",
    autoHideMenuBar: true,
    webPreferences: {
      partition: partitionName,
      nodeIntegration: false,
      contextIsolation: true,
    },
  });
  win.webContents.setUserAgent(cleanUa);

  return new Promise((resolve, reject) => {
    let closed = false;
    let timer = null;
    let pollHandle = null;

    const cleanup = () => {
      closed = true;
      if (timer) clearTimeout(timer);
      if (pollHandle) clearInterval(pollHandle);
    };

    win.once("closed", () => {
      cleanup();
      reject(new Error(
        `${normalizedProvider === "aistudio" ? "AI Studio" : "ChatGPT"} sign-in window closed before session was captured`
      ));
    });

    timer = setTimeout(() => {
      cleanup();
      if (!win.isDestroyed()) win.close();
      reject(new Error(
        `Timed out waiting for ${normalizedProvider === "aistudio" ? "AI Studio" : "ChatGPT"} sign-in`
      ));
    }, Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : EMBEDDED_AUTH_TIMEOUT_MS);

    const checkAuth = async () => {
      if (closed) return;
      try {
        const allCookies = await ses.cookies.get({});
        const domainFilter = normalizedProvider === "aistudio"
          ? (d) => d === ".google.com" || d === "google.com" || d.endsWith(".google.com")
          : (d) => d === ".chatgpt.com" || d === "chatgpt.com" || d.endsWith(".chatgpt.com") ||
                   d === ".openai.com" || d === "openai.com" || d.endsWith(".openai.com");
        const cookies = allCookies
          .filter((c) => domainFilter(String(c.domain || "").toLowerCase()))
          .map((c) => ({ name: c.name, value: c.value, domain: c.domain, path: c.path || "/", secure: c.secure }));

        const byName = new Map(cookies.map((c) => [c.name, c.value]));
        const cookieHeader = cookies.map((c) => `${c.name}=${c.value}`).join("; ");

        if (normalizedProvider === "aistudio") {
          const sapisid = byName.get("SAPISID") || byName.get("__Secure-3PAPISID") || byName.get("__Secure-1PAPISID") || "";
          if (!sapisid) return;

          const currentUrl = win.webContents.getURL();
          if (!/aistudio\.google\.com/i.test(currentUrl) || /accounts\.google\.com/i.test(currentUrl)) return;

          let meta = {};
          try {
            meta = await win.webContents.executeJavaScript(EMBEDDED_AISTUDIO_META_EXPR, true);
          } catch {}

          cleanup();
          if (!win.isDestroyed()) win.close();
          resolve({
            cookies,
            cookieHeader,
            sapisid,
            email: String(meta?.email || "").trim(),
            clientKey: String(meta?.clientKey || "").trim(),
            authUser: String(meta?.authUser || "0").trim() || "0",
            availableModels: Array.isArray(meta?.availableModels)
              ? meta.availableModels.filter((id) => typeof id === "string" && id.trim()).map((id) => ({ id: id.trim(), label: id.trim() }))
              : [],
          });
        } else {
          const hasAuth = byName.has("__Secure-next-auth.session-token") ||
            cookies.some((c) => String(c.name).startsWith("__Secure-next-auth.session-token."));
          if (!hasAuth) return;

          const currentUrl = win.webContents.getURL();
          if (!/chatgpt\.com/i.test(currentUrl) || /auth0?\.openai\.com/i.test(currentUrl)) return;

          let sessionData = null;
          try {
            sessionData = await win.webContents.executeJavaScript(
              `fetch("/api/auth/session", { credentials: "include" }).then((r) => (r.ok ? r.json() : null)).catch(() => null)`,
              true
            );
          } catch {}

          const accessToken = typeof sessionData?.accessToken === "string" ? sessionData.accessToken.trim() : "";
          if (!accessToken) return;

          const email = (typeof sessionData?.user?.email === "string" && sessionData.user.email.trim()) ||
            (typeof sessionData?.user?.name === "string" && sessionData.user.name.trim()) || "";

          let availableModels = [];
          try {
            availableModels = await win.webContents.executeJavaScript(
              `fetch("/backend-api/models", {
                credentials: "include",
                headers: { Authorization: "Bearer " + ${JSON.stringify(accessToken)}, Accept: "application/json" }
              }).then((r) => (r.ok ? r.json() : null))
                .then((d) => Array.isArray(d?.models) ? d.models.map((m) => ({ id: m?.slug || "", label: m?.title || m?.slug || "" })).filter((m) => m.id) : [])
                .catch(() => [])`,
              true
            );
          } catch {}

          cleanup();
          if (!win.isDestroyed()) win.close();
          resolve({
            cookies,
            cookieHeader,
            accessToken,
            email,
            availableModels: Array.isArray(availableModels) ? availableModels : [],
          });
        }
      } catch (err) {
        if (closed) return;
        console.warn("[CustomPatches] Embedded auth poll error:", err?.message || err);
      }
    };

    win.loadURL(targetUrl).then(() => {
      win.show();
      win.focus();
      pollHandle = setInterval(checkAuth, Number(opts.pollIntervalMs) > 0 ? Number(opts.pollIntervalMs) : EMBEDDED_AUTH_POLL_MS);
    }).catch((err) => {
      cleanup();
      if (!win.isDestroyed()) win.close();
      reject(new Error(`Failed to open sign-in page: ${err?.message || err}`));
    });
  });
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

function readExternalSyncHubInfo() {
  try {
    const syncHubPath = path.join(getAgyAccountStateDir(), "sync-hub.json");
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
            "x-agy-sync-token": info.token,
          },
          timeout: 2000,
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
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
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: info.port,
        path: "/sync/events",
        method: "GET",
        headers: { "x-agy-sync-token": info.token },
      },
      (res) => {
        let buf = "";
        res.on("data", (chunk) => {
          buf += chunk.toString("utf8");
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
        res.on("end", () => {
          externalHubSseReq = null;
          externalHubSsePort = 0;
        });
      }
    );
    req.on("error", () => {
      externalHubSseReq = null;
      externalHubSsePort = 0;
    });
    req.end();
    externalHubSseReq = req;
  } catch {
    externalHubSseReq = null;
    externalHubSsePort = 0;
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

    const webAccountOptions = (opts) =>
      typeof opts === "string" ? { name: opts } : opts && typeof opts === "object" ? opts : {};

    const saveBrowserWebSession = async (event, provider, rawOpts, sessionObj) => {
      const opts = webAccountOptions(rawOpts);
      const isAiStudio = provider === "aistudio";
      const label = isAiStudio ? "Google AI Studio" : "ChatGPT";
      const name = String(opts.name || "").trim();
      const model = typeof opts.model === "string" ? opts.model.trim() : "";
      const session = {
        type: isAiStudio ? "aistudio-web" : "chatgpt-web",
        cookies: sessionObj.cookies,
        cookieHeader: sessionObj.cookieHeader,
        email: sessionObj.email || "",
        availableModels: sessionObj.availableModels || [],
        capturedAt: new Date().toISOString(),
        ...(model ? { model } : {}),
        ...(isAiStudio
          ? {
              sapisid: sessionObj.sapisid,
              clientKey: sessionObj.clientKey || "",
              authUser: sessionObj.authUser || "0",
            }
          : { accessToken: sessionObj.accessToken }),
      };
      if (isAiStudio ? !session.sapisid : !session.accessToken) {
        throw new Error(`${label} sign-in did not produce usable credentials. Try signing in again.`);
      }
      let saved;
      try {
        saved = await callRemoteOrLocal(
          event,
          "POST",
          isAiStudio ? "/account/save-aistudio-web" : "/account/save-chatgpt-web",
          { name, session },
          () =>
            isAiStudio
              ? requireLocalMgr().saveAiStudioWebProfile(name, session)
              : requireLocalMgr().saveChatGptWebProfile(name, session)
        );
      } catch {
        // The payload may contain authentication secrets. Never propagate HTTP
        // errors or remote service diagnostics into renderer-facing messages.
        throw new Error(`${label} session captured but could not be saved to the account pool.`);
      }
      return { ...saved, ok: true, captured: true, email: session.email || saved?.email || "" };
    };

    const realBrowserSignIn = async (event, provider, opts) => {
      const label = provider === "aistudio" ? "Google AI Studio" : "ChatGPT";
      const { signInWithRealBrowser } = getRealBrowserAuthModule();
      let session;
      try {
        session = await signInWithRealBrowser(provider);
      } catch (err) {
        const message = String(err?.message || "");
        if (/No real Chrome, Chromium, or Patchright browser binary found/.test(message)) {
          throw new Error("Chrome, Chromium, or Patchright Chromium was not found. Install one and retry sign-in.");
        }
        if (/Browser closed|Browser exited before|Timed out waiting/i.test(message)) {
          throw new Error(`${label} sign-in failed: ${message.replace(/\([^)]*\)/g, "").trim()}`);
        }
        throw new Error(`${label} could not open or read the Chrome sign-in session. Check the browser and retry.`);
      }
      return saveBrowserWebSession(event, provider, opts, session);
    };

    const embeddedBrowserSignIn = async (event, provider, opts) => {
      const label = provider === "aistudio" ? "Google AI Studio" : "ChatGPT";
      let session;
      try {
        session = await signInWithEmbeddedBrowser(provider, opts);
      } catch (err) {
        const message = String(err?.message || "");
        if (/closed before|Timed out/i.test(message)) {
          throw new Error(`${label} sign-in cancelled: ${message}`);
        }
        throw new Error(`${label} sign-in failed. ${message}`);
      }
      return saveBrowserWebSession(event, provider, opts, session);
    };

    const webBrowserSignIn = async (event, provider, opts = {}) => {
      if (opts?.useEmbeddedBrowser === true) {
        return embeddedBrowserSignIn(event, provider, opts);
      }
      const realAuth = getRealBrowserAuthModule();
      if (typeof realAuth?.findRealBrowserBinary === "function" && !realAuth.findRealBrowserBinary()) {
        return embeddedBrowserSignIn(event, provider, opts);
      }
      return realBrowserSignIn(event, provider, opts);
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

      let ci = Number.isInteger(matchData.cidIndex) ? matchData.cidIndex : clientIds.length > 1 ? 1 : 0;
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

    const importWebCookieFile = async (event, provider, opts) => {
      const { dialog } = require("electron");
      const label = provider === "aistudio" ? "Google AI Studio" : "ChatGPT";
      const chosen = await dialog.showOpenDialog({
        title: `Import ${label} cookie export`,
        properties: ["openFile"],
        filters: [
          { name: "Cookie exports", extensions: ["json", "txt", "cookies"] },
          { name: "All files", extensions: ["*"] },
        ],
      });
      if (chosen.canceled || !chosen.filePaths?.[0]) return { cancelled: true, captured: false };
      let imported;
      try {
        const filePath = chosen.filePaths[0];
        const stat = fs.statSync(filePath);
        if (!stat.isFile() || stat.size > 5 * 1024 * 1024) {
          throw new Error("Cookie export must be a regular file under 5 MB");
        }
        const text = fs.readFileSync(filePath, "utf8");
        imported = await getRealBrowserAuthModule().buildImportedWebSession(provider, text);
      } catch (err) {
        const reason = String(err?.message || "");
        if (/^(Cookie import|Google AI Studio cookie import|ChatGPT cookies)/.test(reason)) {
          throw new Error(reason);
        }
        throw new Error(`Could not read ${label} cookie export. Select a JSON or cookies.txt file.`);
      }
      return saveBrowserWebSession(event, provider, opts, imported);
    };

    const importCookiePaste = async (event, provider, rawOpts) => {
      const opts = webAccountOptions(rawOpts);
      const label = provider === "aistudio" ? "Google AI Studio" : "ChatGPT";
      const text = typeof opts.cookieText === "string" ? opts.cookieText.trim() : "";
      if (!text) {
        throw new Error(`No cookie text provided for ${label}. Paste a Cookie header, JSON array, or Netscape cookies.txt.`);
      }
      let imported;
      try {
        imported = await getRealBrowserAuthModule().buildImportedWebSession(provider, text);
      } catch (err) {
        const reason = String(err?.message || "");
        if (/^(Cookie import|Google AI Studio cookie import|ChatGPT cookies)/.test(reason)) {
          throw new Error(reason);
        }
        throw new Error(`Could not parse pasted ${label} cookies. Use a Cookie header, JSON array, or Netscape cookies.txt format.`);
      }
      return saveBrowserWebSession(event, provider, opts, imported);
    };

    const mergeAccountStatuses = (remoteSt, localSt) => {
      if (!remoteSt) return localSt;
      if (!localSt) return remoteSt;
      const byKey = new Map();
      const keyOf = (p) => {
        const type = String(p?.authMethod || p?.type || "consumer").toLowerCase();
        const email = String(p?.email || "").trim().toLowerCase();
        const name = String(p?.name || "").trim().toLowerCase();
        return `${type}:${email || name}`;
      };
      const addList = (list) => {
        if (!Array.isArray(list)) return;
        for (const p of list) {
          if (!p || typeof p !== "object") continue;
          const k = keyOf(p);
          const prev = byKey.get(k);
          if (!prev) {
            byKey.set(k, { ...p });
          } else {
            const pHasCreds = Boolean(p.hasCredentials || p.hasToken);
            const prevHasCreds = Boolean(prev.hasCredentials || prev.hasToken);
            const pickNew = Boolean(pHasCreds && !prevHasCreds) || Boolean(p.active && !prev.active);
            byKey.set(k, pickNew ? { ...prev, ...p } : { ...p, ...prev });
          }
        }
      };
      addList(remoteSt.profiles);
      addList(localSt.profiles);
      const mergedProfiles = Array.from(byKey.values());
      const mergedPoolCount = mergedProfiles.filter(
        (p) => p && (p.hasCredentials || p.hasToken) && p.inPool !== false
      ).length;
      return {
        ...localSt,
        ...remoteSt,
        profiles: mergedProfiles,
        poolCount: mergedPoolCount,
        chatgptUsage: remoteSt.chatgptUsage || localSt.chatgptUsage || null,
        chatgptModels:
          Array.isArray(remoteSt.chatgptModels) && remoteSt.chatgptModels.length
            ? remoteSt.chatgptModels
            : localSt.chatgptModels || [],
        claudeUsage: remoteSt.claudeUsage || localSt.claudeUsage || null,
      };
    };

    const channels = {
      "agy-account:status": async (event) => {
        const localSt = mgr ? mgr.getStatus() : null;
        const { hostId, client } = getRemoteContextForSender(event?.sender);
        if (!client) {
          const st = requireLocalMgr().getStatus();
          if (statusMissingClaudeOrChatGpt(st)) {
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
          if (statusMissingClaudeOrChatGpt(merged)) {
            const target = resolveAutoSshSyncTarget(hostId, client, mgr);
            if (target) {
              triggerHeadlessSshBundleFallback(target.hostId, target.destination);
            }
          }
          return merged;
        } catch (err) {
          if (localSt) {
            if (statusMissingClaudeOrChatGpt(localSt)) {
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
        if (!remoteVal) return localVal;
        if (!localVal) return remoteVal;
        return {
          ...localVal,
          ...remoteVal,
          chatgptUsage: remoteVal.chatgptUsage || localVal.chatgptUsage || null,
          claudeUsage: remoteVal.claudeUsage || localVal.claudeUsage || null,
        };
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
      "agy-account:saveAiStudioWebProfile": (event, name, sessionObj) =>
        callRemoteOrLocal(event, "POST", "/account/save-aistudio-web", { name, session: sessionObj }, () =>
          requireLocalMgr().saveAiStudioWebProfile(name, sessionObj)
        ),
      "agy-account:pasteAiStudioWeb": (event, opts = {}) =>
        importCookiePaste(event, "aistudio", opts),
      "agy-account:captureAiStudioWeb": (event, opts = {}) =>
        typeof opts?.cookieText === "string" && opts.cookieText.trim()
          ? importCookiePaste(event, "aistudio", opts)
          : importWebCookieFile(event, "aistudio", opts),
      "agy-account:signInAiStudioWeb": (event, opts = {}) =>
        typeof opts?.cookieText === "string" && opts.cookieText.trim()
          ? importCookiePaste(event, "aistudio", opts)
          : webBrowserSignIn(event, "aistudio", opts),
      "agy-account:saveChatGptWebProfile": (event, name, sessionObj) =>
        callRemoteOrLocal(event, "POST", "/account/save-chatgpt-web", { name, session: sessionObj }, () =>
          requireLocalMgr().saveChatGptWebProfile(name, sessionObj)
        ),
      "agy-account:pasteChatGptWeb": (event, opts = {}) =>
        importCookiePaste(event, "chatgpt", opts),
      "agy-account:captureChatGptWeb": (event, opts = {}) =>
        typeof opts?.cookieText === "string" && opts.cookieText.trim()
          ? importCookiePaste(event, "chatgpt", opts)
          : importWebCookieFile(event, "chatgpt", opts),
      "agy-account:signInChatGptWeb": (event, opts = {}) =>
        typeof opts?.cookieText === "string" && opts.cookieText.trim()
          ? importCookiePaste(event, "chatgpt", opts)
          : webBrowserSignIn(event, "chatgpt", opts),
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
      "agy-account:listProviderModels": (event, provider, opts) => {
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
      "agy-account:listUnifiedModels": async (_event, provider, opts = {}) => {
        const backend = await getUnifiedProviderBackend(requireLocalMgr());
        return backend.listModels(provider || "all", {
          forceRefresh: opts?.forceRefresh === true,
          includeAllFree: opts?.includeAllFree === true,
        });
      },
      "agy-project:roots": async () => ({ roots: readCosProjectRoots() }),
      "agy-project:threads": async (_event, selectedFolder) => {
        const roots = readCosProjectRoots();
        const folder = String(selectedFolder || roots[0]?.path || "").trim();
        if (!folder) return { project: null, providers: {} };
        const store = await getStickyStore();
        return store.status(folder);
      },
      "agy-project:bind": async (event, opts = {}) => {
        const { BrowserWindow, dialog } = require("electron");
        let folder = typeof opts?.project_dir === "string" ? opts.project_dir.trim() : "";
        if (!folder) {
          const parent = BrowserWindow.fromWebContents(event.sender);
          const result = await dialog.showOpenDialog(parent, {
            title: "Bind a Chat On Steroids project folder",
            properties: ["openDirectory"],
          });
          if (result.canceled || !result.filePaths?.[0]) return { cancelled: true };
          folder = result.filePaths[0];
        }
        const store = await getStickyStore();
        const project = store.bind(folder, {
          name: opts?.name,
          registerCosRoot: opts?.register_cos_root !== false,
        });
        return { cancelled: false, project, threads: store.status(project.path) };
      },
      "agy-browser:open": async (_event, targetUrl) => {
        const { BrowserWindow } = require("electron");
        const safeUrl =
          typeof targetUrl === "string" && /^https?:\/\//i.test(targetUrl.trim())
            ? targetUrl.trim()
            : "https://aistudio.google.com/prompts/new_chat";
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
    const extHub = readExternalSyncHubInfo();
    if (extHub) {
      ensureExternalSyncHubBridge();
      if (!externalHubSseTimer) {
        externalHubSseTimer = setInterval(ensureExternalSyncHubBridge, 5000);
        externalHubSseTimer.unref?.();
      }
    } else {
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
  return Boolean(hasProfiles || hasClaudeProfiles || hasClaudeCreds || hasClaudePlanUsage);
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
  if (!overrideObj.oauth && baseObj.oauth) merged.oauth = baseObj.oauth;
  if (!overrideObj.claudeAiOauth && baseObj.claudeAiOauth) merged.claudeAiOauth = baseObj.claudeAiOauth;
  if (!overrideObj.sessionKey && baseObj.sessionKey) merged.sessionKey = baseObj.sessionKey;
  if (!overrideObj.lastActiveOrg && baseObj.lastActiveOrg) merged.lastActiveOrg = baseObj.lastActiveOrg;
  if (!overrideObj.routingHint && baseObj.routingHint) merged.routingHint = baseObj.routingHint;
  if ((!Array.isArray(overrideObj.cookies) || overrideObj.cookies.length === 0) && Array.isArray(baseObj.cookies) && baseObj.cookies.length > 0) {
    merged.cookies = baseObj.cookies;
  }
  if (!overrideObj.cookieHeader && baseObj.cookieHeader) merged.cookieHeader = baseObj.cookieHeader;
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
          if (!claudePoolProfiles[pName]) {
            claudePoolProfiles[pName] = parsed;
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
    const remoteActive = typeof remoteState?.active === "string" && remoteState.active.trim() ? remoteState.active.trim() : null;
    const localActive = typeof localState?.active === "string" && localState.active.trim() ? localState.active.trim() : null;
    mergedStateJson = {
      ...(remoteState || {}),
      ...(localState || {}),
      ...(order.length > 0 ? { order } : {}),
      active: remoteActive || localActive || order[0] || null,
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

  return {
    profiles,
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
  };
}

function remoteBundleMissingProviders(bundle) {
  if (!bundle || typeof bundle !== "object") return true;
  const hasClaude =
    (bundle.claudeProfiles && Object.keys(bundle.claudeProfiles).length > 0) ||
    (bundle.claudePool?.profiles && Object.keys(bundle.claudePool.profiles).length > 0);
  const profiles = bundle.profiles && typeof bundle.profiles === "object" ? bundle.profiles : {};
  const hasChatGpt = Object.values(profiles).some(
    (bag) => bag && typeof bag === "object" && typeof bag["chatgpt_session.json"] === "string" && bag["chatgpt_session.json"].length > 0
  );
  return !hasClaude || !hasChatGpt;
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
      if (remoteBundle && (remoteBundle.profiles || remoteBundle.claudePool || remoteBundle.claudeProfiles)) {
        if (typeof localMgr.applyRemoteCredentialBundle === "function") {
          extracted = localMgr.applyRemoteCredentialBundle(remoteBundle, { syncClaude: true });
        }
      }
      // If the remote hub is an older running process that did not include claudeProfiles or
      // chatgpt_session.json in its bundle, also run the SSH disk sync directly so Claude and
      // ChatGPT accounts on devbox appear immediately without needing to restart devbox.
      const dest = destination || client.destination || null;
      if (dest && remoteBundleMissingProviders(remoteBundle)) {
        triggerHeadlessSshBundleFallback(hostId, dest);
      }
      if (pushLocal && typeof localMgr.exportCredentialBundle === "function") {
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

async function onRemoteConnected({ hostId, destination, socksPort, win, hubInfo } = {}) {
  if (!hostId) return;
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
  // Plain SSH disk sync needs no socksPort, so still pull Claude + ChatGPT accounts immediately.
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
        sendToLiveRemoteWindows(hostId, "agy-sync:event", {
          type: "draft",
          ...(evt.data && typeof evt.data === "object" ? evt.data : {}),
        });
      } else if (evt.type === "account") {
        sendToLiveRemoteWindows(hostId, "agy-account:state-changed", evt.data);
        void syncRemoteAccountBundleFromClient(hostId, client, { pushLocal: false });
      } else if (evt.type === "hello") {
        void syncRemoteAccountBundleFromClient(hostId, client, { pushLocal: true });
      }
    });

    try {
      await client.start();
    } catch (err) {
      console.warn("[CustomPatches] Remote sync client failed to start:", err?.message || err);
      triggerHeadlessSshBundleFallback(hostId, destination);
      return;
    }

    const periodicTimer = setInterval(() => {
      void syncRemoteAccountBundleFromClient(hostId, client, { pushLocal: true });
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
        primaryWc.send("agy-account:state-changed", state.accountStatus);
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

async function readTextSafeAsync(filePath) {
  try {
    return await fs.promises.readFile(filePath, "utf8");
  } catch {
    return "";
  }
}

async function loadLivePatchBundle(forceRefresh = false) {
  if (!forceRefresh && livePatchCache) {
    return livePatchCache;
  }
  const [css, bgJs, js] = await Promise.all([
    readTextSafeAsync(LIVE_CSS_PATH),
    readTextSafeAsync(BACKGROUNDS_JS_PATH),
    readTextSafeAsync(LIVE_JS_PATH),
  ]);
  livePatchRevision += 1;
  livePatchCache = { css, bgJs, js, rev: livePatchRevision };
  return livePatchCache;
}

async function applyLivePatch(entry, preloadedBundle = null) {
  const { win, hubContents } = entry;
  if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
    activeHubs.delete(entry);
    return;
  }

  const bundle = preloadedBundle || (await loadLivePatchBundle(false));
  if (win?.isDestroyed?.() || hubContents?.isDestroyed?.()) {
    activeHubs.delete(entry);
    return;
  }

  const { css, bgJs, js, rev } = bundle;
  const currentUrl = typeof hubContents.getURL === "function" ? hubContents.getURL() : "";
  if (entry.lastAppliedRev === rev && entry.lastAppliedUrl === currentUrl && !preloadedBundle) {
    return;
  }
  entry.lastAppliedRev = rev;
  entry.lastAppliedUrl = currentUrl;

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

  // Avoid double-executing backgrounds.js when index.mjs already prepended it into live.js.
  if (bgJs && !js.includes("window.__agyBackgrounds =")) {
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
        mainLiveChecked = false;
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
  const entry = { win, hubContents, lastAppliedRev: 0, lastAppliedUrl: "" };
  activeHubs.add(entry);
  ensureBlobWorkerCspForSession(hubContents.session);
  ensureWatcher();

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
  const cleanup = () => {
    activeHubs.delete(entry);
    try {
      if (!hubContents.isDestroyed?.()) {
        hubContents.off?.("did-start-navigation", onStartNav);
        hubContents.off?.("dom-ready", onLoad);
        hubContents.off?.("did-finish-load", onLoad);
        hubContents.off?.("did-navigate", onNav);
        hubContents.off?.("did-navigate-in-page", onNav);
      }
      if (win && !win.isDestroyed?.()) {
        win.off?.("close", onClose);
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

  if (typeof hubContents.isLoadingMainFrame === "function" && !hubContents.isLoadingMainFrame()) {
    onLoad();
  }
}
