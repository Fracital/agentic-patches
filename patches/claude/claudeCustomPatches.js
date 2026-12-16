"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");

function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

function resolvePatchDir() {
  if (process.env.CLAUDE_PATCH_DIR) {
    return path.resolve(process.env.CLAUDE_PATCH_DIR);
  }
  if (process.env.AGENTIC_PATCHES_DATA_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_DATA_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agentic-patches");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "agentic-patches");
}

function resolveDesktopConfigPath() {
  if (process.env.CLAUDE_DESKTOP_CONFIG_DIR) {
    return path.join(path.resolve(process.env.CLAUDE_DESKTOP_CONFIG_DIR), "config.json");
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Claude", "config.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Claude", "config.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude", "config.json");
}

const PATCH_DIR = resolvePatchDir();
const LIVE_CSS_PATH = path.join(PATCH_DIR, "claude-live.css");
const LIVE_JS_PATH = path.join(PATCH_DIR, "claude-live.js");
const POOL_MODULE_PATH = path.join(PATCH_DIR, "claudeAccountPool.js");

const attachedContents = new Set();
const cssKeyByContents = new WeakMap();
const loginRedirectGuard = new WeakMap();

let mainAttached = false;
let poolModule = null;
let watcherStarted = false;
let reloadTimer = null;

function getPoolManager() {
  if (!poolModule) {
    const candidates = [POOL_MODULE_PATH, path.join(__dirname, "claudeAccountPool.js")];
    for (const target of candidates) {
      if (!fs.existsSync(target)) continue;
      try {
        poolModule = require(target);
        break;
      } catch (err) {
        console.warn("[claude-agentic] Failed to load claudeAccountPool.js:", err?.message || err);
      }
    }
  }
  if (!poolModule) return null;
  try {
    return poolModule.getClaudePoolManager();
  } catch (err) {
    console.warn("[claude-agentic] Failed to initialize ClaudeAccountPoolManager:", err?.message || err);
    return null;
  }
}

function ensureOnboardingConfigFlags(accountUuid) {
  const cfgPath = resolveDesktopConfigPath();
  try {
    let cur = {};
    if (fs.existsSync(cfgPath)) {
      cur = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    }
    let changed = false;
    if (cur.windowSizeWasSignedIn !== true) {
      cur.windowSizeWasSignedIn = true;
      changed = true;
    }
    if (cur.hasTrackedInitialActivation !== true) {
      cur.hasTrackedInitialActivation = true;
      changed = true;
    }
    if (cur.insecureStorageNoticeShown !== true) {
      cur.insecureStorageNoticeShown = true;
      changed = true;
    }
    if (accountUuid && cur.lastKnownAccountUuid !== accountUuid) {
      cur.lastKnownAccountUuid = accountUuid;
      changed = true;
    }
    if (changed) {
      fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
      const tmp = `${cfgPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(cur, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, cfgPath);
    }
  } catch {}
}

async function hydrateSessionCookies(ses, sessionObj) {
  if (!ses || !ses.cookies || !sessionObj) return false;
  const cookies = Array.isArray(sessionObj.cookies) ? sessionObj.cookies : [];
  if (cookies.length === 0) return false;

  for (const c of cookies) {
    if (!c || !c.name || !c.value) continue;
    const cookieDetails = {
      url: c.url || "https://claude.ai",
      name: c.name,
      value: c.value,
      domain: c.domain || ".claude.ai",
      path: c.path || "/",
      secure: c.secure !== false,
      httpOnly: Boolean(c.httpOnly),
      sameSite: c.sameSite || "lax",
    };
    if (typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate)) {
      cookieDetails.expirationDate = c.expirationDate;
    }
    try {
      await ses.cookies.set(cookieDetails);
    } catch (err) {
      console.warn("[claude-agentic] Cookie set failed for", c.name, err?.message || err);
    }
  }
  try {
    if (typeof ses.cookies.flushStore === "function") {
      await ses.cookies.flushStore();
    }
  } catch {}
  ensureOnboardingConfigFlags(sessionObj.accountUuid || "");
  return true;
}

async function captureSessionCookies(ses) {
  if (!ses || !ses.cookies) return [];
  const all = await ses.cookies.get({ domain: "claude.ai" });
  return all
    .filter((c) => c && c.name && c.value)
    .map((c) => ({
      url: "https://claude.ai",
      name: c.name,
      value: c.value,
      domain: c.domain || ".claude.ai",
      path: c.path || "/",
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
      sameSite: c.sameSite || "lax",
      ...(typeof c.expirationDate === "number" ? { expirationDate: c.expirationDate } : {}),
    }));
}

function broadcastStateChange(status) {
  for (const wc of [...attachedContents]) {
    if (!wc || wc.isDestroyed?.()) {
      attachedContents.delete(wc);
      continue;
    }
    try {
      wc.send("claude-pool:state-changed", status);
    } catch {}
  }
}

function reloadClaudeWindows() {
  for (const wc of [...attachedContents]) {
    if (!wc || wc.isDestroyed?.()) {
      attachedContents.delete(wc);
      continue;
    }
    try {
      const url = wc.getURL() || "";
      if (url.includes("claude.ai")) {
        if (/\/(login|get-started|onboarding)(\/|\?|$)/i.test(url)) {
          wc.loadURL("https://claude.ai/new").catch(() => {});
        } else {
          wc.reload();
        }
      }
    } catch {}
  }
}

function isTargetClaudeUrl(url) {
  if (!url) return false;
  return (
    url.startsWith("app://localhost") ||
    url.startsWith("https://claude.ai") ||
    url.startsWith("https://preview.claude.ai") ||
    url.startsWith("https://claude.com") ||
    url.startsWith("https://preview.claude.com") ||
    url.startsWith("http://claude.ai") ||
    url.startsWith("file://")
  );
}

async function injectLiveAssets(wc) {
  if (!wc || wc.isDestroyed?.()) return;
  const url = wc.getURL() || "";
  if (!isTargetClaudeUrl(url)) return;

  try {
    if (fs.existsSync(LIVE_CSS_PATH)) {
      const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
      const prevKey = cssKeyByContents.get(wc);
      if (prevKey && typeof wc.removeInsertedCSS === "function") {
        await wc.removeInsertedCSS(prevKey).catch(() => {});
      }
      const key = await wc.insertCSS(css);
      cssKeyByContents.set(wc, key);
    }
  } catch (err) {
    console.warn("[claude-agentic] CSS inject failed:", err?.message || err);
  }

  try {
    if (fs.existsSync(LIVE_JS_PATH)) {
      const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
      await wc.executeJavaScript(js, true);
    }
  } catch (err) {
    console.warn("[claude-agentic] JS inject failed:", err?.message || err);
  }
}

function startLiveWatcher() {
  if (watcherStarted) return;
  watcherStarted = true;
  try {
    fs.mkdirSync(PATCH_DIR, { recursive: true });
    fs.watch(PATCH_DIR, (_event, filename) => {
      if (!filename) return;
      if (filename !== "claude-live.js" && filename !== "claude-live.css") return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        for (const wc of [...attachedContents]) {
          if (!wc || wc.isDestroyed?.()) {
            attachedContents.delete(wc);
            continue;
          }
          void injectLiveAssets(wc);
        }
      }, 160);
    });
  } catch {}
}

function extractHeader(headers, name) {
  if (!headers || typeof headers !== "object") return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return null;
}

function attachRateLimitRotation(ses, mgr) {
  if (!ses || !ses.webRequest || !mgr) return;
  const filter = {
    urls: ["https://claude.ai/api/*", "https://api.anthropic.com/*"],
  };
  let rotating = false;

  ses.webRequest.onCompleted(filter, async (details) => {
    try {
      const status = mgr.getStatus();
      const active = status.active;
      if (!active) return;

      const remHeader = extractHeader(details.responseHeaders, "anthropic-ratelimit-requests-remaining");
      const limHeader = extractHeader(details.responseHeaders, "anthropic-ratelimit-requests-limit");
      const resetHeader = extractHeader(details.responseHeaders, "anthropic-ratelimit-requests-reset");
      if (remHeader !== null && limHeader !== null) {
        const rem = Number(remHeader);
        const lim = Number(limHeader);
        if (Number.isFinite(rem) && Number.isFinite(lim) && lim > 0) {
          mgr.recordUsage(active, {
            remainingFraction: rem / lim,
            resetAt: resetHeader || null,
          });
        }
      }

      if (details.statusCode === 429 && status.autoSwitch && !rotating) {
        rotating = true;
        try {
          const retryRaw = extractHeader(details.responseHeaders, "retry-after");
          const retrySec = retryRaw ? Number(retryRaw) : 300;
          const result = mgr.markRateLimited(active, Number.isFinite(retrySec) && retrySec > 0 ? retrySec : 300);
          if (result.rotated && result.session) {
            await hydrateSessionCookies(ses, result.session);
            broadcastStateChange(result.status);
          }
        } finally {
          setTimeout(() => {
            rotating = false;
          }, 1500);
        }
      }
    } catch {}
  });
}

function registerIpcHandlers(electron, mgr) {
  const { ipcMain, session } = electron;
  if (!ipcMain || typeof ipcMain.handle !== "function" || !mgr) return;

  const handlers = {
    "claude-pool:status": () => mgr.getStatus(),
    "claude-pool:usage": () => mgr.getPooledUsage(),
    "claude-pool:getConfig": () => mgr.getAgenticConfig(),
    "claude-pool:saveConfig": (_ev, partial) => mgr.saveAgenticConfig(partial || {}),
    "claude-pool:getIdentity": () => mgr.getIdentity(),
    "claude-pool:setAutoSwitch": (_ev, enabled) => mgr.setAutoSwitch(Boolean(enabled)),
    "claude-pool:add": async (_ev, name, opts = {}) => {
      const payload = { ...opts };
      if (!payload.sessionKey && !Array.isArray(payload.cookies)) {
        const captured = await captureSessionCookies(session.defaultSession);
        payload.cookies = captured;
      }
      const nextStatus = mgr.addProfile(name || `account-${Date.now()}`, payload);
      const activeSession = mgr.getActiveSession();
      if (activeSession) {
        await hydrateSessionCookies(session.defaultSession, activeSession);
      }
      return nextStatus;
    },
    "claude-pool:remove": async (_ev, name) => {
      const nextStatus = mgr.removeProfile(name, { deleteSnapshot: true });
      const activeSession = mgr.getActiveSession();
      if (activeSession) {
        await hydrateSessionCookies(session.defaultSession, activeSession);
      }
      return nextStatus;
    },
    "claude-pool:switch": async (_ev, name) => {
      const res = mgr.switchProfile(name);
      if (res.session) {
        await hydrateSessionCookies(session.defaultSession, res.session);
        reloadClaudeWindows();
      }
      return res.status;
    },
    "claude-pool:syncRemote": async (_ev, opts = {}) => {
      const res = await mgr.syncRemoteProfiles(opts || {});
      const activeSession = mgr.getActiveSession();
      if (activeSession) {
        await hydrateSessionCookies(session.defaultSession, activeSession);
        reloadClaudeWindows();
      }
      return res;
    },
  };

  for (const [channel, fn] of Object.entries(handlers)) {
    try {
      ipcMain.removeHandler(channel);
    } catch {}
    ipcMain.handle(channel, fn);
  }

  try {
    ipcMain.removeAllListeners("claude-pool:has-session-sync");
  } catch {}
  ipcMain.on("claude-pool:has-session-sync", (event) => {
    try {
      const active = mgr ? mgr.getActiveSession() : null;
      event.returnValue = Boolean(active && Array.isArray(active.cookies) && active.cookies.length > 0);
    } catch {
      event.returnValue = false;
    }
  });
}

function attachMainPatches() {
  if (mainAttached) return;
  mainAttached = true;

  let electron;
  try {
    electron = require("electron");
  } catch {
    return;
  }
  const { app, session } = electron;
  if (!app) return;

  const mgr = getPoolManager();
  if (mgr) {
    mgr.onChange((status) => broadcastStateChange(status));
  }

  const init = async () => {
    registerIpcHandlers(electron, mgr);
    startLiveWatcher();

    if (mgr && session?.defaultSession) {
      const activeSession = mgr.getActiveSession();
      if (activeSession) {
        await hydrateSessionCookies(session.defaultSession, activeSession);
      } else {
        ensureOnboardingConfigFlags("");
      }
      attachRateLimitRotation(session.defaultSession, mgr);
    }
  };

  app.on("web-contents-created", (_ev, wc) => {
    attachedContents.add(wc);
    wc.on("destroyed", () => attachedContents.delete(wc));

    const handleReady = async () => {
      if (!wc || wc.isDestroyed?.()) return;
      const url = wc.getURL() || "";
      const isAppLocal = url.startsWith("app://localhost");
      const isLoginPath = /^https:\/\/(preview\.)?claude\.(ai|com)\/(login|get-started|onboarding)(\/|\?|$)/i.test(url) ||
        /^app:\/\/localhost\/(login|get-started|onboarding)(\/|\?|$)/i.test(url);
      if (isLoginPath && mgr) {
        const activeSession = mgr.getActiveSession();
        const hasCookies = Boolean(activeSession && Array.isArray(activeSession.cookies) && activeSession.cookies.length > 0);
        const attempts = loginRedirectGuard.get(wc) || 0;
        if (hasCookies && attempts < 1 && session?.defaultSession) {
          loginRedirectGuard.set(wc, attempts + 1);
          await hydrateSessionCookies(session.defaultSession, activeSession);
          const dest = isAppLocal ? "app://localhost/new" : "https://claude.ai/new";
          try {
            await wc.loadURL(dest);
            return;
          } catch {}
        }
      }
      await injectLiveAssets(wc);
    };

    wc.on("dom-ready", () => {
      void handleReady();
    });
    wc.on("did-finish-load", () => {
      void injectLiveAssets(wc);
    });
  });

  if (app.isReady()) {
    void init();
  } else {
    app.whenReady().then(() => void init());
  }
}

module.exports = {
  attachMainPatches,
  resolvePatchDir,
  resolveDesktopConfigPath,
  hydrateSessionCookies,
  ensureOnboardingConfigFlags,
};
