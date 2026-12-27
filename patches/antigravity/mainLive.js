"use strict";

const crypto = require("node:crypto");
const fs = require("node:fs");
const http = require("node:http");
const os = require("node:os");
const path = require("node:path");

const HOT_STATE_FILENAME = "multimonitor-hot.json";
const LOCAL_APPEARANCE_FILENAME = "local-appearance.json";
const HOT_GLOBAL_KEY = "__agyHotMultiMonitor";
const BRIDGE_GLOBAL_NAME = "__agyMmHotBridge";
const BRIDGE_READY_EVENT = "agy-mm-bridge-ready";

let lastRawUrl = "";
let lastSafeHubPath = null;

function isLoopbackUrlPrefix(rawUrl) {
  const len = rawUrl.length;
  if (len < 16) return false;
  const head = rawUrl.slice(0, 20).toLowerCase();
  return (
    head.startsWith("http://127.0.0.1") ||
    head.startsWith("http://localhost") ||
    head.startsWith("https://127.0.0.1") ||
    head.startsWith("https://localhost")
  );
}

function extractSafeHubPath(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return null;
  if (rawUrl === lastRawUrl) return lastSafeHubPath;
  if (!isLoopbackUrlPrefix(rawUrl)) {
    lastRawUrl = rawUrl;
    lastSafeHubPath = null;
    return null;
  }
  let result = null;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
      const pathname = parsed.pathname || "/";
      if (!pathname.startsWith("/onboarding")) {
        result = `${pathname}${parsed.search || ""}`;
      }
    }
  } catch {
    result = null;
  }
  lastRawUrl = rawUrl;
  lastSafeHubPath = result;
  return result;
}

function getAgenticConfigDir() {
  if (process.env.AGENTIC_PATCHES_CONFIG_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR);
  }
  const home = os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "agentic-patches");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "agentic-patches");
}

function getAgenticConfigFile() {
  return path.join(getAgenticConfigDir(), "config.json");
}

function readAgenticConfig() {
  try {
    const cfgPath = getAgenticConfigFile();
    if (!fs.existsSync(cfgPath)) return {};
    const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeFileAtomic(filePath, content, options = { mode: 0o600 }) {
  let tmp = "";
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    fs.writeFileSync(tmp, content, options);
    fs.renameSync(tmp, filePath);
    tmp = "";
    return true;
  } catch {
    return false;
  } finally {
    if (tmp) {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {}
    }
  }
}

function writeAgenticConfig(partial) {
  try {
    const cfgPath = getAgenticConfigFile();
    const cur = readAgenticConfig();
    const next = {
      ...cur,
      ...(partial && typeof partial === "object" ? partial : {}),
    };
    return writeFileAtomic(cfgPath, JSON.stringify(next, null, 2), { mode: 0o600 }) ? next : {};
  } catch {
    return {};
  }
}

const DEFAULT_TAB_COMPLETE_PROXY_PORT = 29413;
const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;
let cachedProxyPortState = { filePath: "", sig: "", port: DEFAULT_TAB_COMPLETE_PROXY_PORT };

function resolveAccountProxyJsonPath() {
  const home = os.homedir();
  const stateDir =
    process.env.AGY_ACCOUNT_STATE_DIR ||
    process.env.AGY_STATE_DIR ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy-account")
      : path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "agy-account"));
  return path.join(stateDir, "proxy.json");
}

function getLiveProxyManagerPort(managerOverride = null) {
  try {
    if (managerOverride && typeof managerOverride === "object") {
      const p = Number(managerOverride.cloudCodePort || managerOverride.port || 0);
      if (Number.isInteger(p) && p > 0 && p < 65536) return p;
    }
    const cache = require.cache || {};
    for (const key of Object.keys(cache)) {
      if (!/[\\/]accountProxy\.js$/i.test(key)) continue;
      const exp = cache[key]?.exports;
      if (exp && typeof exp.getManager === "function") {
        const mgr = exp.getManager();
        const p = Number(mgr?.cloudCodePort || mgr?.port || 0);
        if (Number.isInteger(p) && p > 0 && p < 65536) return p;
      }
    }
  } catch {}
  return 0;
}

async function readAccountProxyPortAsync(opts = {}) {
  // Priority 1: live AccountProxyManager singleton in this process's require.cache
  // (version-independent: works even on an older in-memory accountProxy.js before restart).
  const mgrPort = getLiveProxyManagerPort(opts?.managerOverride || null);
  if (mgrPort > 0) return mgrPort;

  // Priority 2: per-process global published by accountProxy.js on listen.
  const livePort = Number(globalThis.__agyLiveCloudCodePort || 0);
  if (Number.isInteger(livePort) && livePort > 0 && livePort < 65536) {
    return livePort;
  }

  // Priority 3: shared proxy.json discovery file (fallback only).
  const proxyPath = resolveAccountProxyJsonPath();
  try {
    const st = await fs.promises.stat(proxyPath);
    const sig = `${st.mtimeMs}:${st.size}:${st.ino}`;
    if (cachedProxyPortState.filePath === proxyPath && cachedProxyPortState.sig === sig) {
      return cachedProxyPortState.port;
    }
    const raw = await fs.promises.readFile(proxyPath, "utf8");
    const info = JSON.parse(raw);
    const port = Number(info?.port);
    if (Number.isInteger(port) && port > 0 && port < 65536) {
      cachedProxyPortState = { filePath: proxyPath, sig, port };
      return port;
    }
  } catch {}

  // Priority 4: never silently forward to a wrong default port; log loudly.
  try {
    console.error(
      `[MainLive] Unable to resolve live proxy port (checked live manager, globalThis.__agyLiveCloudCodePort, and ${proxyPath}).`
    );
  } catch {}
  if (opts?.strict) return 0;
  return DEFAULT_TAB_COMPLETE_PROXY_PORT;
}

async function forwardTabCompleteToProxy(body) {
  const port = await readAccountProxyPortAsync();
  return new Promise((resolve) => {
    let settled = false;
    const finish = (out) => {
      if (settled) return;
      settled = true;
      resolve(out);
    };
    const payload = Buffer.from(JSON.stringify(body && typeof body === "object" ? body : {}), "utf8");
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/_agy/tab-complete",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(payload.length),
        },
        timeout: 3200,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            finish({ status: res.statusCode || 200, data: parsed });
          } catch {
            finish({ status: 200, data: { suggestion: "", error: "Invalid proxy JSON" } });
          }
        });
        res.on("error", (err) => {
          finish({ status: 200, data: { suggestion: "", error: String(err?.message || err) } });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error("timeout"));
    });
    req.on("error", (err) => {
      finish({ status: 200, data: { suggestion: "", error: String(err?.message || err) } });
    });
    req.write(payload);
    req.end();
  });
}

function isAllowedLoopbackOrigin(origin) {
  if (!origin || typeof origin !== "string") return false;
  try {
    const parsed = new URL(origin);
    return (
      (parsed.protocol === "http:" || parsed.protocol === "https:") &&
      (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost")
    );
  } catch {
    return false;
  }
}

function readJsonBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total <= 1024 * 1024) chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) return resolve({});
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        resolve(parsed && typeof parsed === "object" ? parsed : {});
      } catch {
        resolve({});
      }
    });
    req.on("error", () => resolve({}));
  });
}

function tokensEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  try {
    return crypto.timingSafeEqual(bufA, bufB);
  } catch {
    return false;
  }
}

function buildNativeMenuTemplate(items, onSelect) {
  if (!Array.isArray(items)) return [];
  const out = [];
  for (const raw of items) {
    if (!raw || typeof raw !== "object") continue;
    if (raw.type === "separator") {
      out.push({ type: "separator" });
      continue;
    }
    const entry = {
      label: String(raw.label ?? ""),
    };
    if (raw.type === "checkbox" || raw.type === "radio" || raw.type === "normal" || raw.type === "submenu") {
      entry.type = raw.type;
    }
    if (typeof raw.checked === "boolean") entry.checked = raw.checked;
    if (typeof raw.enabled === "boolean") entry.enabled = raw.enabled;
    if (Array.isArray(raw.submenu)) {
      entry.submenu = buildNativeMenuTemplate(raw.submenu, onSelect);
    } else if (typeof raw.id === "string" && raw.id) {
      const id = raw.id;
      entry.click = () => {
        if (typeof onSelect === "function") onSelect(id);
      };
    }
    out.push(entry);
  }
  return out;
}

function popupNativeContextMenu(electronMod, items, targetWin = null, req = null) {
  const menuApi = electronMod?.Menu;
  if (!menuApi || typeof menuApi.buildFromTemplate !== "function") {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    let settled = false;
    let timer = null;
    const finish = (id) => {
      if (settled) return;
      settled = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      resolve(id || null);
    };
    if (req && typeof req.once === "function") {
      req.once("close", () => finish(null));
    }
    timer = setTimeout(() => finish(null), 60_000);
    timer.unref?.();
    try {
      const template = buildNativeMenuTemplate(items, (id) => finish(id));
      const menu = menuApi.buildFromTemplate(template);
      const popupOpts = { callback: () => finish(null) };
      if (targetWin && !targetWin.isDestroyed?.()) {
        popupOpts.window = targetWin;
      }
      menu.popup(popupOpts);
    } catch {
      finish(null);
    }
  });
}

function buildHotBridgeInjectScript({ baseUrl, token, windowId }) {
  return `(() => {
    const BASE = ${JSON.stringify(baseUrl)};
    const TOKEN = ${JSON.stringify(token)};
    const WIN_ID = ${JSON.stringify(windowId)};
    const prev = window.${BRIDGE_GLOBAL_NAME};
    if (prev && typeof prev._dispose === "function") {
      try { prev._dispose(); } catch {}
    }

    const stateListeners = new Set();
    const applyListeners = new Set();
    const hydrateAckListeners = new Set();
    const conversationListeners = new Set();
    const localAppearanceListeners = new Set();
    let es = null;
    let disposed = false;

    function annotateState(st) {
      if (!st || typeof st !== "object") return st;
      const role =
        WIN_ID !== null &&
        st.secondaryWindowId !== null &&
        st.secondaryWindowId !== undefined &&
        String(st.secondaryWindowId) === String(WIN_ID)
          ? "secondary"
          : "primary";
      return { ...st, windowRole: role };
    }

    function emitState(st) {
      const next = annotateState(st);
      for (const fn of [...stateListeners]) {
        try { fn(next); } catch {}
      }
    }

    function emitApplyPanes(payload) {
      if (!payload || typeof payload !== "object") return;
      for (const fn of [...applyListeners]) {
        try { fn(payload); } catch {}
      }
    }

    function emitHydrateAck(payload) {
      if (!payload || typeof payload !== "object") return;
      for (const fn of [...hydrateAckListeners]) {
        try { fn(payload); } catch {}
      }
    }

    function getWindowOrigin() {
      try {
        return typeof window !== "undefined" &&
          window.location &&
          typeof window.location.origin === "string"
          ? window.location.origin.trim()
          : "";
      } catch {
        return "";
      }
    }

    function matchesWindowOrigin(msg) {
      if (!msg || typeof msg !== "object") return false;
      const winOrigin = getWindowOrigin();
      const msgOrigin = typeof msg.origin === "string" ? msg.origin.trim() : "";
      return msgOrigin === winOrigin;
    }

    function emitConversations(payload) {
      if (!payload || typeof payload !== "object") return;
      try {
        const store = window.__agyConversationStore;
        if (store && typeof store.applySnapshot === "function") {
          const list = Array.isArray(payload.conversations)
            ? payload.conversations
            : Array.isArray(payload.list)
              ? payload.list
              : null;
          if (list !== null) {
            store.applySnapshot(list, payload.rev);
          }
        }
      } catch {}
      for (const fn of [...conversationListeners]) {
        try { fn({ type: "snapshot", ...payload }); } catch {}
      }
    }

    function emitConversationDelta(payload) {
      if (!payload || typeof payload !== "object") return;
      try {
        const store = window.__agyConversationStore;
        if (store && typeof store.applyDelta === "function") {
          const delta = payload.delta !== undefined ? payload.delta : payload;
          store.applyDelta(delta, payload.rev);
        }
      } catch {}
      for (const fn of [...conversationListeners]) {
        try { fn({ type: "delta", ...payload }); } catch {}
      }
    }

    function emitLocalAppearance(payload) {
      if (!payload || typeof payload !== "object") return;
      if (
        payload.senderWindowId !== undefined &&
        payload.senderWindowId !== null &&
        WIN_ID !== null &&
        String(payload.senderWindowId) === String(WIN_ID)
      ) {
        return;
      }
      for (const fn of [...localAppearanceListeners]) {
        try { fn(payload); } catch {}
      }
    }

    function connectSse() {
      if (disposed || typeof EventSource !== "function") return;
      try {
        es = new EventSource(BASE + "/events?token=" + encodeURIComponent(TOKEN));
        es.addEventListener("state", (ev) => {
          try {
            emitState(JSON.parse(ev.data));
          } catch {}
        });
        es.addEventListener("apply-panes", (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (!msg || typeof msg !== "object") return;
            if (
              msg.windowId !== undefined &&
              msg.windowId !== null &&
              WIN_ID !== null &&
              String(msg.windowId) !== String(WIN_ID)
            ) {
              return;
            }
            emitApplyPanes(msg.payload || msg);
          } catch {}
        });
        es.addEventListener("pane-hydrate-ack", (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (!msg || typeof msg !== "object") return;
            if (
              msg.windowId !== undefined &&
              msg.windowId !== null &&
              WIN_ID !== null &&
              String(msg.windowId) !== String(WIN_ID)
            ) {
              return;
            }
            emitHydrateAck(msg.payload || msg);
          } catch {}
        });
        es.addEventListener("conversations", (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (!matchesWindowOrigin(msg)) return;
            emitConversations(msg);
          } catch {}
        });
        es.addEventListener("conversation-delta", (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (!matchesWindowOrigin(msg)) return;
            emitConversationDelta(msg);
          } catch {}
        });
        es.addEventListener("local-appearance", (ev) => {
          try {
            emitLocalAppearance(JSON.parse(ev.data));
          } catch {}
        });
      } catch {}
    }

    async function callApi(method, pathname, body, signal) {
      const headers = {
        Authorization: "Bearer " + TOKEN,
      };
      const init = { method, headers };
      if (signal) {
        init.signal = signal;
      }
      if (body !== undefined) {
        headers["Content-Type"] = "application/json";
        init.body = JSON.stringify(body);
      }
      const res = await fetch(BASE + pathname, init);
      if (!res.ok) {
        throw new Error("Multi-monitor hot bridge HTTP " + res.status);
      }
      const json = await res.json();
      if (pathname === "/state" || json?.config) {
        return annotateState(json);
      }
      return json;
    }

    const bridge = {
      isHotBridge: true,
      getState: () => callApi("GET", "/state"),
      setEnabled: (enabled, opts) =>
        callApi("POST", "/set-enabled", {
          ...(opts && typeof opts === "object" ? opts : {}),
          enabled: Boolean(enabled),
        }),
      updateConfig: (partial) => callApi("POST", "/update-config", partial && typeof partial === "object" ? partial : {}),
      saveConfig: (partial) => callApi("POST", "/update-config", partial && typeof partial === "object" ? partial : {}),
      swapMonitors: () => callApi("POST", "/swap", {}),
      resnap: () => callApi("POST", "/resnap", {}),
      resnapWindows: () => callApi("POST", "/resnap", {}),
      reportActivity: (payload) => callApi("POST", "/report-activity", payload && typeof payload === "object" ? payload : {}),
      reportWindowPanes: (payload) => callApi("POST", "/report-panes", payload && typeof payload === "object" ? payload : {}),
      ackPaneHydrate: (payload) => callApi("POST", "/pane-hydrate-ack", payload && typeof payload === "object" ? payload : {}),
      pinConversation: (conversationId, side) => callApi("POST", "/pin", { conversationId, side }),
      moveConversation: (conversationId, targetSide, opts) =>
        callApi("POST", "/move", {
          conversationId,
          targetSide,
          ...(opts && typeof opts === "object" ? opts : {}),
        }),
      rebalanceNow: () => callApi("POST", "/rebalance", {}),
      showNativeContextMenu: (items, opts) =>
        callApi("POST", "/native-context-menu", {
          windowId: WIN_ID,
          items: Array.isArray(items) ? items : [],
          ...(opts && typeof opts === "object" ? opts : {}),
        }),
      tabComplete: (payload, signal) =>
        callApi("POST", "/tab-complete", payload && typeof payload === "object" ? payload : {}, signal),
      publishConversationDelta: (payload) =>
        callApi("POST", "/conversation-delta", payload && typeof payload === "object" ? payload : {}),
      getLocalAppearance: () => callApi("GET", "/local-appearance"),
      saveLocalAppearance: (partial) =>
        callApi("POST", "/local-appearance", {
          ...(partial && typeof partial === "object" ? partial : {}),
          senderWindowId: WIN_ID,
        }),
      onLocalAppearanceChange: (cb) => {
        if (typeof cb !== "function") return () => {};
        localAppearanceListeners.add(cb);
        return () => localAppearanceListeners.delete(cb);
      },
      onStateChange: (cb) => {
        if (typeof cb !== "function") return () => {};
        stateListeners.add(cb);
        return () => stateListeners.delete(cb);
      },
      onApplyPanes: (cb) => {
        if (typeof cb !== "function") return () => {};
        applyListeners.add(cb);
        return () => applyListeners.delete(cb);
      },
      onPaneHydrateAck: (cb) => {
        if (typeof cb !== "function") return () => {};
        hydrateAckListeners.add(cb);
        return () => hydrateAckListeners.delete(cb);
      },
      onConversationChange: (cb) => {
        if (typeof cb !== "function") return () => {};
        conversationListeners.add(cb);
        return () => conversationListeners.delete(cb);
      },
      _dispatchApplyPanes: emitApplyPanes,
      _dispatchPaneHydrateAck: emitHydrateAck,
      _dispatchConversations: emitConversations,
      _dispatchConversationDelta: emitConversationDelta,
      _dispatchState: emitState,
      _dispose: () => {
        disposed = true;
        stateListeners.clear();
        applyListeners.clear();
        hydrateAckListeners.clear();
        conversationListeners.clear();
        localAppearanceListeners.clear();
        if (es) {
          try { es.close(); } catch {}
          es = null;
        }
      },
    };

    window.${BRIDGE_GLOBAL_NAME} = bridge;
    connectSse();
    try {
      window.dispatchEvent(new CustomEvent(${JSON.stringify(BRIDGE_READY_EVENT)}, { detail: { windowId: WIN_ID } }));
    } catch {}
  })();`;
}

function getHubContentsForWindow(utilsMod, win) {
  if (!win || win.isDestroyed?.()) return null;
  if (typeof utilsMod?.getHubWebContents === "function") {
    try {
      const wc = utilsMod.getHubWebContents(win);
      if (wc && !wc.isDestroyed?.()) return wc;
    } catch {}
  }
  const wc = win.webContents || null;
  return wc && !wc.isDestroyed?.() ? wc : null;
}

function getWindowId(win, wc) {
  if (win && win.id !== undefined && win.id !== null) return win.id;
  if (wc && wc.id !== undefined && wc.id !== null) return wc.id;
  return null;
}

function parsePinnedTabShortcutInput(input) {
  if (!input || typeof input !== "object") return -1;
  if (
    input.type !== "keyDown" ||
    !input.alt ||
    input.control ||
    input.meta ||
    input.shift ||
    input.isAutoRepeat
  ) {
    return -1;
  }
  if (typeof input.code === "string" && /^(?:Digit|Numpad)[0-9]$/.test(input.code)) {
    const d = Number(input.code.slice(-1));
    return d === 0 ? 9 : d - 1;
  }
  if (typeof input.key === "string" && /^[0-9]$/.test(input.key)) {
    const d = Number(input.key);
    return d === 0 ? 9 : d - 1;
  }
  return -1;
}

function attachPinnedTabShortcutListener(wc, trackedMap) {
  if (!wc || wc.isDestroyed?.() || typeof wc.on !== "function") return null;
  if (trackedMap && trackedMap.has(wc)) return trackedMap.get(wc);
  const onBeforeInput = (event, input) => {
    const idx = parsePinnedTabShortcutInput(input);
    if (idx < 0 || idx > 9) return;
    if (typeof event?.preventDefault === "function") {
      try {
        event.preventDefault();
      } catch {}
    }
    if (wc.isDestroyed?.() || typeof wc.executeJavaScript !== "function") return;
    try {
      void Promise.resolve(
        wc.executeJavaScript(
          "window.__agyActivatePinnedTabIndex && window.__agyActivatePinnedTabIndex(" + idx + ")",
          true
        )
      ).catch(() => {});
    } catch {}
  };
  const cleanup = () => {
    if (trackedMap && !trackedMap.delete(wc)) return;
    try {
      if (typeof wc.off === "function") {
        wc.off("before-input-event", onBeforeInput);
        wc.off("destroyed", cleanup);
      } else if (typeof wc.removeListener === "function") {
        wc.removeListener("before-input-event", onBeforeInput);
        wc.removeListener("destroyed", cleanup);
      }
    } catch {}
  };
  wc.on("before-input-event", onBeforeInput);
  wc.once?.("destroyed", cleanup);
  if (trackedMap) trackedMap.set(wc, cleanup);
  return cleanup;
}

function disposeHotMultiMonitor() {
  const existing = globalThis[HOT_GLOBAL_KEY];
  if (!existing) return;
  globalThis[HOT_GLOBAL_KEY] = null;
  try {
    existing.dispose();
  } catch {}
}

function createHotMultiMonitorService(ctx, opts = {}) {
  const patchDir = opts.patchDir || __dirname;
  const electronMod = opts.electron || (() => {
    try {
      return require("electron");
    } catch {
      return null;
    }
  })();
  const loadConfig = typeof opts.loadConfig === "function" ? opts.loadConfig : readAgenticConfig;
  const saveConfig = typeof opts.saveConfig === "function" ? opts.saveConfig : writeAgenticConfig;
  const writeStateFile = opts.writeStateFile !== false;
  const utilsMod = ctx?.utilsMod || null;
  const lsMod = ctx?.lsMod || null;
  const app = ctx?.app || null;
  let windowBackendsMod = ctx?.windowBackendsMod || null;
  let remoteWindowSecurityMod = ctx?.remoteWindowSecurityMod || null;
  if (!windowBackendsMod || !remoteWindowSecurityMod) {
    try {
      const appPath = typeof app?.getAppPath === "function" ? app.getAppPath() : "";
      if (appPath) {
        if (!windowBackendsMod) {
          try {
            windowBackendsMod = require(path.join(appPath, "dist", "remote", "windowBackends.js"));
          } catch {}
        }
        if (!remoteWindowSecurityMod) {
          try {
            remoteWindowSecurityMod = require(path.join(appPath, "dist", "remote", "remoteWindowSecurity.js"));
          } catch {}
        }
      }
    } catch {}
  }

  const mmPath = path.join(patchDir, "multiMonitor.js");
  if (!fs.existsSync(mmPath)) {
    return null;
  }
  let mmMod;
  try {
    const resolved = require.resolve(mmPath);
    if (require.cache[resolved]) {
      delete require.cache[resolved];
    }
    mmMod = require(resolved);
  } catch (err) {
    console.warn("[MainLive] Failed to load multiMonitor.js:", err?.message || err);
    return null;
  }
  if (typeof mmMod?.MultiMonitorController !== "function") {
    return null;
  }

  const token = crypto.randomBytes(24).toString("hex");
  const sseClients = new Set();
  const hookedWebContents = new Map();
  const pinnedTabShortcutContents = new Map();
  const pendingAttachTimers = new Set();
  let server = null;
  let baseUrl = "";
  let port = 0;
  let disposed = false;
  const lastConversationsSnapshot = new Map();
  const appearancePath = path.join(patchDir, LOCAL_APPEARANCE_FILENAME);
  let localAppearance = {};
  try {
    if (fs.existsSync(appearancePath)) {
      const parsed = JSON.parse(fs.readFileSync(appearancePath, "utf8"));
      if (parsed && typeof parsed === "object") {
        localAppearance = parsed;
      }
    }
  } catch {}

  const writeSseFrame = (res, frame) => {
    if (!res || res.destroyed || res.writableEnded || (res.writableLength || 0) > MAX_SSE_BACKPRESSURE_BYTES) {
      sseClients.delete(res);
      try { res?.destroy?.(); } catch {}
      return;
    }
    try {
      res.write(frame);
    } catch {
      sseClients.delete(res);
      try { res.destroy?.(); } catch {}
    }
  };

  const writeSseEvent = (res, eventName, data) => {
    writeSseFrame(res, `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
  };

  const broadcastSse = (eventName, data) => {
    if (sseClients.size === 0) return;
    const frame = `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
    for (const res of [...sseClients]) {
      writeSseFrame(res, frame);
    }
  };

  const publishConversationEvent = (eventName, payload, eventOrigin) => {
    if (!payload || typeof payload !== "object") return false;
    const resolvedOrigin =
      typeof eventOrigin === "string" && eventOrigin.trim()
        ? eventOrigin.trim()
        : typeof payload.origin === "string" && payload.origin.trim()
          ? payload.origin.trim()
          : "";
    const stampedPayload = {
      ...payload,
      origin: resolvedOrigin,
    };
    if (eventName === "conversations") {
      lastConversationsSnapshot.set(resolvedOrigin, stampedPayload);
    }
    broadcastSse(eventName, stampedPayload);
    return true;
  };

  const injectBridgeIntoWindow = (win) => {
    if (disposed || !baseUrl) return;
    const wc = getHubContentsForWindow(utilsMod, win);
    if (!wc || typeof wc.executeJavaScript !== "function") return;
    const windowId = getWindowId(win, wc);
    const script = buildHotBridgeInjectScript({ baseUrl, token, windowId });
    try {
      void Promise.resolve(wc.executeJavaScript(script, true)).catch(() => {});
    } catch {}
  };

  const controller = new mmMod.MultiMonitorController({
    electron: electronMod,
    utilsMod,
    lsMod,
    windowBackendsMod,
    remoteWindowSecurityMod,
    loadConfig,
    saveConfig,
    broadcastFn: (state) => {
      broadcastSse("state", state);
    },
    sendApplyPanesFn: (entry, payload) => {
      const windowId = getWindowId(entry?.win, entry?.hubContents);
      broadcastSse("apply-panes", { windowId, payload });
      const wc = entry?.hubContents;
      if (wc && !wc.isDestroyed?.() && typeof wc.executeJavaScript === "function") {
        const js = `window.${BRIDGE_GLOBAL_NAME}?._dispatchApplyPanes?.(${JSON.stringify(payload)});`;
        try {
          void Promise.resolve(wc.executeJavaScript(js, true)).catch(() => {});
        } catch {}
      }
    },
    onHydrateAckFn: (entry, payload) => {
      const windowId = getWindowId(entry?.win, entry?.hubContents);
      broadcastSse("pane-hydrate-ack", { windowId, payload });
      const wc = entry?.hubContents;
      if (wc && !wc.isDestroyed?.() && typeof wc.executeJavaScript === "function") {
        const js = `window.${BRIDGE_GLOBAL_NAME}?._dispatchPaneHydrateAck?.(${JSON.stringify(payload)});`;
        try {
          void Promise.resolve(wc.executeJavaScript(js, true)).catch(() => {});
        } catch {}
      }
    },
    log: (...args) => console.warn(...args),
  });

  const handleHttpRequest = async (req, res) => {
    const origin = req.headers.origin;
    if (isAllowedLoopbackOrigin(origin)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Headers", "Authorization, Content-Type");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    }

    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    let urlObj;
    try {
      urlObj = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      res.writeHead(400, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Bad request" }));
      return;
    }

    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    const queryToken = urlObj.pathname === "/events" ? String(urlObj.searchParams.get("token") || "") : "";
    if (!tokensEqual(bearer || queryToken, token)) {
      res.writeHead(401, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "Unauthorized" }));
      return;
    }

    if (req.method === "GET" && urlObj.pathname === "/events") {
      res.writeHead(200, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache, no-transform",
        Connection: "keep-alive",
      });
      res.write(": ok\n\n");
      sseClients.add(res);
      writeSseEvent(res, "state", controller.getState());
      const clientOrigin =
        typeof origin === "string" && origin.trim()
          ? origin.trim()
          : String(urlObj.searchParams.get("origin") || "").trim();
      if (clientOrigin) {
        const snap = lastConversationsSnapshot.get(clientOrigin);
        if (snap) {
          writeSseEvent(res, "conversations", snap);
        }
      } else {
        for (const snap of lastConversationsSnapshot.values()) {
          writeSseEvent(res, "conversations", snap);
        }
      }
      if (Object.keys(localAppearance).length > 0) {
        writeSseEvent(res, "local-appearance", localAppearance);
      }
      const cleanupSse = () => {
        sseClients.delete(res);
      };
      req.on("close", cleanupSse);
      res.on("close", cleanupSse);
      res.on("error", cleanupSse);
      return;
    }

    const sendJson = (status, data) => {
      if (res.headersSent || res.destroyed || res.writableEnded) return;
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(data));
    };

    try {
      if (req.method === "GET" && urlObj.pathname === "/state") {
        sendJson(200, controller.getState());
        return;
      }
      if (req.method === "GET" && urlObj.pathname === "/local-appearance") {
        sendJson(200, localAppearance);
        return;
      }
      if (req.method === "GET" && urlObj.pathname === "/cos-embedded/status") {
        try {
          const cosEmb = require(path.join(patchDir, "cosEmbedded.js"));
          sendJson(200, { ok: true, status: cosEmb.getEmbeddedCosStatus() });
        } catch (err) {
          sendJson(500, { ok: false, error: String(err?.message || err) });
        }
        return;
      }

      if (req.method === "POST") {
        const body = await readJsonBody(req);
        switch (urlObj.pathname) {
          case "/set-enabled":
            sendJson(200, controller.setEnabled(Boolean(body.enabled), body));
            return;
          case "/update-config":
            sendJson(200, controller.updateConfig(body));
            return;
          case "/swap":
            sendJson(200, controller.swapMonitors());
            return;
          case "/resnap":
            sendJson(200, controller.resnapWindows());
            return;
          case "/report-activity":
            sendJson(200, controller.reportActivity(body));
            return;
          case "/report-panes":
            sendJson(200, controller.reportWindowPanes(body));
            return;
          case "/pane-hydrate-ack":
            sendJson(200, controller.ackPaneHydrate(body));
            return;
          case "/pin":
            sendJson(200, controller.pinConversation(body.conversationId, body.side));
            return;
          case "/move":
            sendJson(
              200,
              controller.moveConversation(
                body.conversationId,
                body.targetSide
              )
            );
            return;
          case "/rebalance":
            sendJson(200, controller.rebalanceNow());
            return;
          case "/native-context-menu": {
            const menuApi = electronMod?.Menu;
            if (!menuApi || typeof menuApi.buildFromTemplate !== "function") {
              sendJson(501, { ok: false, error: "Native Menu unavailable" });
              return;
            }
            const items = Array.isArray(body.items) ? body.items : [];
            let targetWin = null;
            const winId = body.windowId !== undefined && body.windowId !== null ? String(body.windowId) : "";
            const candidateWins = [];
            try {
              const hubWins = utilsMod?.getHubWindows?.();
              if (Array.isArray(hubWins)) candidateWins.push(...hubWins);
            } catch {}
            try {
              const allWins = electronMod?.BrowserWindow?.getAllWindows?.();
              if (Array.isArray(allWins)) candidateWins.push(...allWins);
            } catch {}
            if (winId) {
              for (const w of candidateWins) {
                if (!w || w.isDestroyed?.()) continue;
                const wc = getHubContentsForWindow(utilsMod, w);
                if (String(getWindowId(w, wc)) === winId) {
                  targetWin = w;
                  break;
                }
              }
            }
            if (!targetWin) {
              try {
                const focused = electronMod?.BrowserWindow?.getFocusedWindow?.();
                if (focused && !focused.isDestroyed?.()) targetWin = focused;
              } catch {}
            }
            if (!targetWin) {
              targetWin = candidateWins.find((w) => w && !w.isDestroyed?.()) || null;
            }
            const clickedId = await popupNativeContextMenu(electronMod, items, targetWin, req);
            if (!res.writableEnded) {
              sendJson(200, { ok: true, clickedId });
            }
            return;
          }
          case "/tab-complete": {
            const proxied = await forwardTabCompleteToProxy(body);
            sendJson(proxied.status, proxied.data);
            return;
          }
          case "/conversation-delta": {
            const eventName =
              body.event === "conversations" ||
              body.type === "snapshot" ||
              (Array.isArray(body.conversations) && body.delta === undefined && body.type !== "delta")
                ? "conversations"
                : "conversation-delta";
            const eventOrigin =
              typeof body.origin === "string" && body.origin.trim()
                ? body.origin.trim()
                : typeof origin === "string" && origin.trim()
                  ? origin.trim()
                  : "";
            publishConversationEvent(eventName, body, eventOrigin);
            sendJson(200, { ok: true, event: eventName, origin: eventOrigin });
            return;
          }
          case "/local-appearance": {
            const next = { ...localAppearance };
            if (body.theme && typeof body.theme === "object") next.theme = body.theme;
            if (body.background && typeof body.background === "object") next.background = body.background;
            if (body.mods && typeof body.mods === "object") next.mods = body.mods;
            next.updatedAt = Date.now();
            if (body.senderWindowId !== undefined) next.senderWindowId = body.senderWindowId;
            localAppearance = next;
            if (opts.writeStateFile !== false) {
              writeFileAtomic(appearancePath, JSON.stringify(localAppearance, null, 2), { mode: 0o600 });
            }
            broadcastSse("local-appearance", localAppearance);
            sendJson(200, localAppearance);
            return;
          }
          case "/cos-embedded/start": {
            try {
              const cosEmb = require(path.join(patchDir, "cosEmbedded.js"));
              const resOut = cosEmb.startEmbeddedCos({
                appImagePath: body.appImagePath,
                targetDir: body.targetDir,
                userDataDir: body.userDataDir,
                force: body.force === true,
                electron: electronMod || undefined,
              });
              sendJson(resOut.ok ? 200 : 500, {
                ok: resOut.ok,
                alreadyStarted: Boolean(resOut.alreadyStarted),
                error: resOut.error || null,
                status: resOut.status,
              });
            } catch (err) {
              sendJson(500, { ok: false, error: String(err?.message || err) });
            }
            return;
          }
          case "/cos-embedded/stop": {
            try {
              const cosEmb = require(path.join(patchDir, "cosEmbedded.js"));
              sendJson(200, cosEmb.stopEmbeddedCos());
            } catch (err) {
              sendJson(500, { ok: false, error: String(err?.message || err) });
            }
            return;
          }
          default:
            break;
        }
      }
      sendJson(404, { error: "Not found" });
    } catch (err) {
      sendJson(500, { error: String(err?.message || err) });
    }
  };

  server = http.createServer((req, res) => {
    void handleHttpRequest(req, res);
  });

  const attachWindowAndHook = (win) => {
    if (disposed || !win || win.isDestroyed?.()) return;
    const wc = getHubContentsForWindow(utilsMod, win);
    if (!wc || wc.isDestroyed?.()) return;
    controller.attachWindow(win, wc);
    attachPinnedTabShortcutListener(wc, pinnedTabShortcutContents);
    if (!hookedWebContents.has(wc)) {
      const onLoad = () => injectBridgeIntoWindow(win);
      const cleanup = () => {
        if (!hookedWebContents.delete(wc)) return;
        try {
          if (typeof wc.off === "function") {
            wc.off("dom-ready", onLoad);
            wc.off("did-finish-load", onLoad);
            wc.off("destroyed", cleanup);
          } else if (typeof wc.removeListener === "function") {
            wc.removeListener("dom-ready", onLoad);
            wc.removeListener("did-finish-load", onLoad);
            wc.removeListener("destroyed", cleanup);
          }
        } catch {}
        try {
          if (typeof win.off === "function") {
            win.off("closed", cleanup);
          } else if (typeof win.removeListener === "function") {
            win.removeListener("closed", cleanup);
          }
        } catch {}
      };
      if (typeof wc.on === "function") {
        wc.on("dom-ready", onLoad);
        wc.on("did-finish-load", onLoad);
        wc.once?.("destroyed", cleanup);
      }
      win.once?.("closed", cleanup);
      hookedWebContents.set(wc, cleanup);
    }
    if (baseUrl) {
      injectBridgeIntoWindow(win);
    }
  };

  const onBrowserWindowCreated = (_event, win) => {
    if (disposed) return;
    const timer = setTimeout(() => {
      pendingAttachTimers.delete(timer);
      attachWindowAndHook(win);
    }, 60);
    timer.unref?.();
    pendingAttachTimers.add(timer);
  };

  if (app && typeof app.on === "function") {
    app.on("browser-window-created", onBrowserWindowCreated);
  }

  const readyPromise = new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      server.removeListener("error", reject);
      if (disposed) {
        try {
          server.close();
        } catch {}
        return resolve({ port: 0, baseUrl: "" });
      }
      const addr = server.address();
      port = addr && typeof addr === "object" ? addr.port : 0;
      baseUrl = `http://127.0.0.1:${port}`;
      server.unref?.();
      controller.init();

      const wins = typeof utilsMod?.getHubWindows === "function" ? utilsMod.getHubWindows() : [];
      if (Array.isArray(wins)) {
        for (const win of wins) {
          attachWindowAndHook(win);
        }
      }

      if (writeStateFile && port > 0) {
        const statePath = path.join(patchDir, HOT_STATE_FILENAME);
        const payload = JSON.stringify({
          port,
          pid: process.pid,
          startedAt: new Date().toISOString(),
        });
        writeFileAtomic(statePath, payload, { mode: 0o600 });
      }

      resolve({ port, baseUrl });
    });
  });

  const handle = {
    controller,
    server,
    readyPromise,
    getPort: () => port,
    getBaseUrl: () => baseUrl,
    getToken: () => token,
    broadcastSse,
    publishConversations: (payload) => publishConversationEvent("conversations", payload),
    publishConversationDelta: (payload) => publishConversationEvent("conversation-delta", payload),
    dispose: () => {
      if (disposed) return;
      disposed = true;
      if (app && typeof app.off === "function") {
        try {
          app.off("browser-window-created", onBrowserWindowCreated);
        } catch {}
      } else if (app && typeof app.removeListener === "function") {
        try {
          app.removeListener("browser-window-created", onBrowserWindowCreated);
        } catch {}
      }
      for (const timer of pendingAttachTimers) {
        clearTimeout(timer);
      }
      pendingAttachTimers.clear();
      for (const cleanup of [...hookedWebContents.values()]) {
        try {
          cleanup();
        } catch {}
      }
      hookedWebContents.clear();
      for (const cleanup of [...pinnedTabShortcutContents.values()]) {
        try {
          cleanup();
        } catch {}
      }
      pinnedTabShortcutContents.clear();
      for (const res of [...sseClients]) {
        try {
          res.end();
        } catch {}
        try {
          res.destroy?.();
        } catch {}
      }
      sseClients.clear();
      try {
        controller.dispose();
      } catch {}
      try {
        server.close();
        server.closeAllConnections?.();
      } catch {}
    },
  };

  return handle;
}

function ensureHotMultiMonitor(ctx) {
  if (!ctx || globalThis.__agyNativeMultiMonitorActive === true) {
    return null;
  }
  disposeHotMultiMonitor();
  const handle = createHotMultiMonitorService(ctx, { patchDir: __dirname });
  if (handle) {
    globalThis[HOT_GLOBAL_KEY] = handle;
    handle.readyPromise.catch((err) => {
      console.warn("[MainLive] Hot multi-monitor bridge failed to listen:", err?.message || err);
    });
  }
  return handle;
}

function toggleTray(ctx) {
  const utilsMod = ctx?.utilsMod;
  const lsMod = ctx?.lsMod;
  const app = ctx?.app;
  if (!utilsMod || !lsMod) return;
  const rawWins = utilsMod.getHubWindows?.();
  let closedAny = false;
  if (Array.isArray(rawWins)) {
    for (let i = 0; i < rawWins.length; i += 1) {
      const w = rawWins[i];
      if (!w || w.isDestroyed?.()) continue;
      closedAny = true;
      try {
        w.close();
      } catch {}
    }
  }
  if (closedAny) return;
  const port = typeof lsMod.getLsPort === "function" ? lsMod.getLsPort() : 0;
  utilsMod.showOrCreateWindow?.(port);
  try {
    app?.focus?.({ steal: true });
  } catch {}
}

function buildTrayActions(ctx) {
  const app = ctx?.app;
  const appName = typeof app?.getName === "function" ? app.getName() : "Antigravity";
  return [
    {
      id: "running-agents",
      label: "No agents running",
      enabled: false,
    },
    { type: "separator" },
    {
      label: `Toggle ${appName}`,
      click: () => toggleTray(ctx),
    },
    {
      label: "Quit",
      click: () => {
        app?.quit?.();
      },
    },
  ];
}

function rebuildTray(ctx) {
  ensureHotMultiMonitor(ctx);
  const trayMod = ctx?.trayMod;
  if (!trayMod || typeof trayMod.createTray !== "function") return false;
  trayMod.createTray(buildTrayActions(ctx), () => toggleTray(ctx));
  return true;
}

function forwardProxyApiHttp(port, opts = {}) {
  return new Promise((resolve) => {
    const targetPort = Number(port || 0);
    const apiPath = typeof opts.apiPath === "string" ? opts.apiPath.trim() : "";
    const method = String(opts.method || "GET").trim().toUpperCase();
    if (!Number.isInteger(targetPort) || targetPort <= 0 || targetPort > 65535) {
      resolve({ __agyProxyApi: true, ok: false, status: 503, data: null, error: "Invalid proxy port" });
      return;
    }
    if (!apiPath.startsWith("/_agy/")) {
      resolve({ __agyProxyApi: true, ok: false, status: 400, data: null, error: "Invalid proxy API path" });
      return;
    }
    let payload = null;
    const headers = {};
    if (apiPath === "/_agy/ask-user" || apiPath.startsWith("/_agy/ask-user/")) {
      if (typeof globalThis.__agyAskUserAuthToken !== "string" || !globalThis.__agyAskUserAuthToken) {
        globalThis.__agyAskUserAuthToken = crypto.randomBytes(24).toString("hex");
      }
      headers["x-agy-ask-user-token"] = globalThis.__agyAskUserAuthToken;
    }
    if (opts.body !== undefined && opts.body !== null && method !== "GET" && method !== "HEAD") {
      try {
        payload = Buffer.from(typeof opts.body === "string" ? opts.body : JSON.stringify(opts.body), "utf8");
        headers["Content-Type"] = "application/json";
        headers["Content-Length"] = String(payload.length);
      } catch (err) {
        resolve({ __agyProxyApi: true, ok: false, status: 400, data: null, error: String(err?.message || err) });
        return;
      }
    }
    let settled = false;
    const finish = (out) => {
      if (settled) return;
      settled = true;
      resolve(out);
    };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: targetPort,
        path: apiPath,
        method,
        headers,
        timeout: 15000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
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
          finish({
            __agyProxyApi: true,
            ok,
            status,
            data,
            error: ok ? null : String(data?.error || `HTTP ${status}`),
          });
        });
        res.on("error", (err) => {
          finish({ __agyProxyApi: true, ok: false, status: 502, data: null, error: String(err?.message || err) });
        });
      }
    );
    req.on("timeout", () => {
      try { req.destroy(); } catch {}
      finish({ __agyProxyApi: true, ok: false, status: 504, data: null, error: "Proxy API timeout" });
    });
    req.on("error", (err) => {
      finish({ __agyProxyApi: true, ok: false, status: 502, data: null, error: String(err?.message || err) });
    });
    if (payload) req.write(payload);
    req.end();
  });
}

function installProxyApiIpcBridge(electronOverride = null, portOverride = null) {
  try {
    const electronMod = electronOverride || require("electron");
    const ipcMain = electronMod?.ipcMain;
    if (!ipcMain || typeof ipcMain.handle !== "function" || typeof ipcMain.removeHandler !== "function") {
      return false;
    }
    const channel = "agy-account:listProviderModels";
    if (
      typeof globalThis.__agyOrigListProviderModelsHandler !== "function" &&
      ipcMain._invokeHandlers &&
      typeof ipcMain._invokeHandlers.get === "function"
    ) {
      const existing = ipcMain._invokeHandlers.get(channel);
      if (typeof existing === "function" && !existing.__agyProxyApiWrapper) {
        globalThis.__agyOrigListProviderModelsHandler = existing;
      }
    }
    const wrappedHandler = async (event, provider, opts) => {
      if (provider === "__agy_native_context_menu__") {
        let senderWin = null;
        try {
          if (event?.sender && typeof electronMod?.BrowserWindow?.fromWebContents === "function") {
            senderWin = electronMod.BrowserWindow.fromWebContents(event.sender);
          }
          if (!senderWin && typeof electronMod?.BrowserWindow?.getFocusedWindow === "function") {
            senderWin = electronMod.BrowserWindow.getFocusedWindow();
          }
        } catch {}
        const clickedId = await popupNativeContextMenu(electronMod, opts?.items || [], senderWin);
        return { ok: true, clickedId };
      }
      if (provider === "__agy_proxy_api__") {
        const reqApiPath = typeof opts?.apiPath === "string" ? opts.apiPath.trim() : "";
        const orig = globalThis.__agyOrigListProviderModelsHandler;
        const isAskUser = reqApiPath === "/_agy/ask-user" || reqApiPath.startsWith("/_agy/ask-user/");
        if (isAskUser) {
          if (typeof orig === "function" && orig.__agySupportsAskUserAuth === true) {
            return orig(event, provider, opts);
          }
          const port = portOverride !== null ? Number(portOverride) : await readAccountProxyPortAsync({ strict: true });
          return forwardProxyApiHttp(port, opts || {});
        }
        if (typeof orig === "function" && orig.__agySupportsProxyApi === true) {
          return orig(event, provider, opts);
        }
        const port = portOverride !== null ? Number(portOverride) : await readAccountProxyPortAsync();
        return forwardProxyApiHttp(port, opts || {});
      }
      const orig = globalThis.__agyOrigListProviderModelsHandler;
      if (typeof orig === "function") {
        return orig(event, provider, opts);
      }
      return { ok: false, models: [] };
    };
    wrappedHandler.__agyProxyApiWrapper = true;
    wrappedHandler.__agySupportsProxyApi = true;
    wrappedHandler.__agySupportsAskUserAuth = true;
    wrappedHandler.__agySupportsNativeContextMenu = true;
    try { ipcMain.removeHandler(channel); } catch {}
    ipcMain.handle(channel, wrappedHandler);
    return true;
  } catch {
    return false;
  }
}

installProxyApiIpcBridge();

const SHARED_LS_DISCOVERY_FILENAME = "ls_14b5b8b4e06bc747.json";

function isPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function mintSharedLsToken(httpPort, csrfToken, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const port = Number(httpPort || 0);
    if (!Number.isInteger(port) || port <= 0 || port > 65535 || !csrfToken) {
      resolve(null);
      return;
    }
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      resolve(val);
    };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: "/auth/mint",
        method: "POST",
        headers: { "x-codeium-csrf-token": String(csrfToken) },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if (res.statusCode !== 200) return finish(null);
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            const tok = typeof parsed?.bootstrapToken === "string" ? parsed.bootstrapToken.trim() : "";
            finish(tok || null);
          } catch {
            finish(null);
          }
        });
        res.on("error", () => finish(null));
      }
    );
    req.on("timeout", () => {
      req.destroy();
      finish(null);
    });
    req.on("error", () => finish(null));
    req.end();
  });
}

async function discoverLiveSharedLanguageServer(opts = {}) {
  const daemonDir =
    typeof opts.daemonDir === "string" && opts.daemonDir.trim()
      ? opts.daemonDir.trim()
      : path.join(os.homedir(), ".gemini", "antigravity", "daemon");
  const discPath = path.join(daemonDir, SHARED_LS_DISCOVERY_FILENAME);
  let info = null;
  try {
    info = JSON.parse(await fs.promises.readFile(discPath, "utf8"));
  } catch {
    return null;
  }
  const pid = Number(info?.pid);
  const httpPort = Number(info?.httpPort);
  const csrfToken = typeof info?.csrfToken === "string" ? info.csrfToken.trim() : "";
  if (!Number.isInteger(pid) || pid <= 1 || !isPidAlive(pid)) return null;
  if (!Number.isInteger(httpPort) || httpPort <= 0 || httpPort > 65535) return null;
  if (!csrfToken) return null;
  const bootstrapToken = await mintSharedLsToken(httpPort, csrfToken, opts.timeoutMs || 1500);
  if (!bootstrapToken) return null;
  return { pid, httpPort, csrfToken, bootstrapToken };
}

function findCachedModuleBySuffix(suffix) {
  try {
    for (const [key, mod] of Object.entries(require.cache || {})) {
      if (key.endsWith(suffix) && mod && mod.exports) return mod.exports;
    }
  } catch {}
  return null;
}

function installSharedLsStartupAttach(lsMod, authBootstrapMod, opts = {}) {
  if (!lsMod || typeof lsMod !== "object" || typeof lsMod.startAndMonitorLanguageServer !== "function") {
    return false;
  }
  const discoverFn =
    typeof opts.discoverFn === "function" ? opts.discoverFn : discoverLiveSharedLanguageServer;

  if (!lsMod.startAndMonitorLanguageServer.__agySharedLsWrapped) {
    const origStart = lsMod.startAndMonitorLanguageServer.bind(lsMod);
    const wrappedStart = async function agyStartAndMonitorSharedLs(port, csrf, options = {}) {
      const canAttach =
        (opts.forcePlatform || process.platform) === "linux" &&
        process.env.AGY_DISABLE_SHARED_LS !== "1" &&
        !options?.wsl;
      if (canAttach) {
        const shared = await discoverFn().catch(() => null);
        if (shared && shared.httpPort && shared.csrfToken) {
          authBootstrapMod?.setActiveLanguageServerAuth?.({
            port: shared.httpPort,
            csrfToken: shared.csrfToken,
          });
          globalThis.__agyAttachedSharedLsPid = shared.pid;
          if (typeof options?.onPortChanged === "function") {
            try { options.onPortChanged(shared.httpPort); } catch {}
          }
          const exitPromise = new Promise((resolve) => {
            const iv = setInterval(() => {
              if (!isPidAlive(shared.pid)) {
                clearInterval(iv);
                if (globalThis.__agyAttachedSharedLsPid === shared.pid) {
                  delete globalThis.__agyAttachedSharedLsPid;
                }
                resolve({ code: 0, signal: null, crashStackTrace: "" });
              }
            }, 3000);
            if (typeof iv.unref === "function") iv.unref();
          });
          return { port: shared.httpPort, process: null, exitPromise };
        }
      }
      return origStart(port, csrf, options);
    };
    wrappedStart.__agySharedLsWrapped = true;
    lsMod.startAndMonitorLanguageServer = wrappedStart;
  }

  if (typeof lsMod.stopLanguageServer === "function" && !lsMod.stopLanguageServer.__agySharedLsWrapped) {
    const origStop = lsMod.stopLanguageServer.bind(lsMod);
    globalThis.__agyOrigStopLanguageServer = origStop;
    const wrappedStop = async function agyStopSharedLsGuard(...args) {
      const attachedPid = Number(globalThis.__agyAttachedSharedLsPid || 0);
      if (attachedPid > 1 && isPidAlive(attachedPid)) {
        // Keep the shared agy-hub-ssh language_server alive across Electron window quits.
        return undefined;
      }
      return origStop(...args);
    };
    wrappedStop.__agySharedLsWrapped = true;
    lsMod.stopLanguageServer = wrappedStop;
  }
  return true;
}

const SHARED_LS_REATTACH_INTERVAL_MS = 1500;
const SHARED_LS_REATTACH_MAX_ATTEMPTS = 40;
const SHARED_LS_FAIL_LOAD_DEBOUNCE_MS = 2000;
const ACCOUNT_PROXY_PORT = 29413;

function clearSharedLsReattachTimer() {
  if (globalThis.__agySharedLsReattachTimer) {
    clearInterval(globalThis.__agySharedLsReattachTimer);
    globalThis.__agySharedLsReattachTimer = null;
  }
}

function scheduleSharedLsReattach(opts = {}) {
  const platform = opts.forcePlatform || process.platform;
  if (platform !== "linux" || process.env.AGY_DISABLE_SHARED_LS === "1" || opts.dryRun === true) {
    return null;
  }
  if (globalThis.__agySharedLsReattachTimer) {
    return globalThis.__agySharedLsReattachTimer;
  }
  const pollIntervalMs = Number(opts.pollIntervalMs || SHARED_LS_REATTACH_INTERVAL_MS);
  const maxAttempts = Number(opts.maxAttempts || SHARED_LS_REATTACH_MAX_ATTEMPTS);
  let attempts = 0;
  let inFlight = false;
  const tick = () => {
    if (inFlight) return;
    attempts += 1;
    if (attempts > maxAttempts) {
      clearSharedLsReattachTimer();
      return;
    }
    inFlight = true;
    Promise.resolve()
      .then(() => hotSwitchToSharedLanguageServer(opts))
      .then((res) => {
        if (res?.switched === true || res?.reason === "already_attached") {
          clearSharedLsReattachTimer();
        }
      })
      .catch(() => {})
      .finally(() => {
        inFlight = false;
      });
  };
  const timer = setInterval(tick, pollIntervalMs);
  if (typeof timer.unref === "function") timer.unref();
  globalThis.__agySharedLsReattachTimer = timer;
  return timer;
}

function isLocalHubConnectionRefusedUrl(rawUrl) {
  if (typeof rawUrl !== "string" || !rawUrl) return false;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "http:") return false;
    if (parsed.hostname !== "127.0.0.1" && parsed.hostname !== "localhost") return false;
    const port = Number(parsed.port || 0);
    if (!Number.isInteger(port) || port <= 0 || port === ACCOUNT_PROXY_PORT) return false;
    return true;
  } catch {
    return false;
  }
}

function installSharedLsFailLoadRecovery(appObj, opts = {}) {
  let targetApp = appObj;
  if (!targetApp) {
    try {
      targetApp = require("electron")?.app;
    } catch {
      targetApp = null;
    }
  }
  if (!targetApp || typeof targetApp.on !== "function") return false;
  if (targetApp.__agySharedLsFailLoadInstalled) return true;
  targetApp.__agySharedLsFailLoadInstalled = true;

  const debounceMs = Number(opts.debounceMs || SHARED_LS_FAIL_LOAD_DEBOUNCE_MS);
  const triggerSwitch =
    typeof opts.hotSwitchFn === "function" ? opts.hotSwitchFn : hotSwitchToSharedLanguageServer;
  const triggerReattach =
    typeof opts.reattachFn === "function" ? opts.reattachFn : scheduleSharedLsReattach;
  let lastTriggerMs = 0;

  const handleFailLoad = (_event, errorCode, _errorDescription, validatedURL, isMainFrame) => {
    if (!isMainFrame || errorCode !== -102) return;
    if (!isLocalHubConnectionRefusedUrl(validatedURL)) return;
    const now = Date.now();
    if (now - lastTriggerMs < debounceMs) return;
    lastTriggerMs = now;
    Promise.resolve()
      .then(() => triggerSwitch(opts))
      .then((res) => {
        if (!res?.switched && res?.reason !== "already_attached") {
          triggerReattach(opts);
        }
      })
      .catch(() => {
        triggerReattach(opts);
      });
  };

  targetApp.on("web-contents-created", (_event, wc) => {
    if (!wc || typeof wc.on !== "function" || wc.__agySharedLsFailLoadBound) return;
    wc.__agySharedLsFailLoadBound = true;
    wc.on("did-fail-load", handleFailLoad);
  });
  return true;
}

async function hotSwitchToSharedLanguageServer(opts = {}) {
  const platform = opts.forcePlatform || process.platform;
  if (platform !== "linux" || process.env.AGY_DISABLE_SHARED_LS === "1" || opts.dryRun === true) {
    return { switched: false, reason: "skipped" };
  }
  if (globalThis.__agyHotSwitchSharedLsPromise && !opts.lsMod) {
    return globalThis.__agyHotSwitchSharedLsPromise;
  }
  const pidAliveFn = typeof opts.isPidAliveFn === "function" ? opts.isPidAliveFn : isPidAlive;
  const watchIntervalMs = Number(opts.watchIntervalMs || 3000);
  const run = async () => {
    const authBootstrapMod = opts.authBootstrapMod || findCachedModuleBySuffix("/authBootstrap.js");
    const utilsMod = opts.utilsMod || findCachedModuleBySuffix("/utils.js");
    const lsMod = opts.lsMod || findCachedModuleBySuffix("/languageServer.js");
    if (!authBootstrapMod || !lsMod) {
      return { switched: false, reason: "missing_modules" };
    }
    installSharedLsStartupAttach(lsMod, authBootstrapMod, {
      discoverFn: opts.discoverFn,
      forcePlatform: platform,
    });

    const discoverFn =
      typeof opts.discoverFn === "function" ? opts.discoverFn : discoverLiveSharedLanguageServer;
    const shared = await discoverFn().catch(() => null);
    if (!shared || !shared.httpPort || !shared.csrfToken) {
      return { switched: false, reason: "no_shared_ls" };
    }

    const curPort = Number(authBootstrapMod.getActiveLsPort?.() || 0);
    if (curPort === shared.httpPort && globalThis.__agyAttachedSharedLsPid === shared.pid) {
      return { switched: false, reason: "already_attached", port: shared.httpPort, pid: shared.pid };
    }

    const origStop = globalThis.__agyOrigStopLanguageServer || lsMod.stopLanguageServer;
    authBootstrapMod.setActiveLanguageServerAuth?.({
      port: shared.httpPort,
      csrfToken: shared.csrfToken,
    });

    const windows = typeof utilsMod?.getLocalHubWindows === "function" ? utilsMod.getLocalHubWindows() : [];
    const reloadedUrls = [];
    for (let i = 0; i < windows.length; i += 1) {
      const win = windows[i];
      if (!win || win.isDestroyed?.()) continue;
      const wc =
        (typeof utilsMod?.getHubContentsForWindow === "function"
          ? utilsMod.getHubContentsForWindow(win)
          : null) || win.webContents;
      if (!wc || wc.isDestroyed?.()) continue;
      let pathname = "/";
      let search = "";
      try {
        const curUrl = new URL((typeof wc.getURL === "function" ? wc.getURL() : "") || "http://127.0.0.1/");
        pathname = curUrl.pathname || "/";
        search = curUrl.search || "";
      } catch {}
      const tok =
        i === 0 && shared.bootstrapToken
          ? shared.bootstrapToken
          : (await mintSharedLsToken(shared.httpPort, shared.csrfToken)) || shared.bootstrapToken;
      const nextUrl = `http://127.0.0.1:${shared.httpPort}${pathname}${search}#t=${encodeURIComponent(tok)}`;
      try {
        const loadTarget = typeof wc.loadURL === "function" ? wc : win;
        await Promise.resolve(loadTarget.loadURL(nextUrl));
        reloadedUrls.push(`http://127.0.0.1:${shared.httpPort}${pathname}${search}`);
      } catch {}
    }

    if (reloadedUrls.length === 0 && windows.length > 0) {
      return { switched: false, reason: "reload_failed", port: shared.httpPort, pid: shared.pid };
    }

    const prevChildPid = Number(globalThis.__agyAttachedSharedLsPid || 0);
    if (prevChildPid !== shared.pid && typeof origStop === "function") {
      try {
        lsMod.setIntentionalTermination?.(true);
        await Promise.resolve(origStop());
      } catch {}
    }
    globalThis.__agyAttachedSharedLsPid = shared.pid;
    clearSharedLsReattachTimer();
    if (globalThis.__agySharedLsWatchTimer) {
      clearInterval(globalThis.__agySharedLsWatchTimer);
      globalThis.__agySharedLsWatchTimer = null;
    }
    const reattachOpts = {
      forcePlatform: platform,
      lsMod: opts.lsMod,
      authBootstrapMod: opts.authBootstrapMod,
      utilsMod: opts.utilsMod,
      discoverFn: opts.discoverFn,
      isPidAliveFn: opts.isPidAliveFn,
      pollIntervalMs: opts.pollIntervalMs,
      maxAttempts: opts.maxAttempts,
      watchIntervalMs: opts.watchIntervalMs,
    };
    const watchTimer = setInterval(() => {
      if (!pidAliveFn(shared.pid)) {
        clearInterval(watchTimer);
        if (globalThis.__agySharedLsWatchTimer === watchTimer) {
          globalThis.__agySharedLsWatchTimer = null;
        }
        if (globalThis.__agyAttachedSharedLsPid === shared.pid) {
          delete globalThis.__agyAttachedSharedLsPid;
        }
        scheduleSharedLsReattach(reattachOpts);
      }
    }, watchIntervalMs);
    if (typeof watchTimer.unref === "function") watchTimer.unref();
    globalThis.__agySharedLsWatchTimer = watchTimer;
    return { switched: true, port: shared.httpPort, pid: shared.pid, reloadedUrls };
  };

  if (opts.lsMod) return run();
  const p = run().finally(() => {
    if (globalThis.__agyHotSwitchSharedLsPromise === p) {
      globalThis.__agyHotSwitchSharedLsPromise = null;
    }
  });
  globalThis.__agyHotSwitchSharedLsPromise = p;
  return p;
}

const TRANSIENT_RECONNECT_MAX_ATTEMPTS = 10;
const TRANSIENT_RECONNECT_DELAY_MS = 1500;
const TRANSIENT_RECONNECT_STABLE_MS = 30000;

function isTransientRemoteDisconnectError(err) {
  if (!err || typeof err !== "object") return false;
  const code = typeof err.code === "string" ? err.code.toUpperCase() : "";
  if (code === "CANCELLED" || code === "AUTH_FAILED" || err.userCancelled) {
    return false;
  }
  if (code === "LS_STOPPED") {
    return true;
  }
  const msg = typeof err.message === "string" ? err.message : "";
  return /no server is running|econnrefused|connection refused|econnreset|socket hang up|port changed/i.test(
    msg
  );
}

function formatTransientDisconnectDetail(err, label) {
  const raw = typeof err?.message === "string" ? err.message : String(err || "Connection lost");
  if (err?.reportedByRemote && label && !raw.startsWith(`${label} reported:`)) {
    return `${label} reported: ${raw}`;
  }
  return raw;
}

/**
 * Wraps RemoteManager.prototype so transient LS_STOPPED ("no server is running")
 * or port-change restarts retry automatically on a fixed bounded interval
 * before falling through to the manual "Disconnected from <host>" screen.
 */
function installRemoteTransientReconnectGuard(remoteManagerMod, opts = {}) {
  const proto = remoteManagerMod?.RemoteManager?.prototype;
  if (!proto) return false;
  const maxAttempts =
    Number.isInteger(opts.maxAttempts) && opts.maxAttempts > 0
      ? opts.maxAttempts
      : TRANSIENT_RECONNECT_MAX_ATTEMPTS;
  const delayMs =
    Number.isFinite(opts.delayMs) && opts.delayMs >= 0
      ? opts.delayMs
      : TRANSIENT_RECONNECT_DELAY_MS;
  const stableMs =
    Number.isFinite(opts.stableMs) && opts.stableMs >= 0
      ? opts.stableMs
      : TRANSIENT_RECONNECT_STABLE_MS;
  const setTimeoutFn = typeof opts.setTimeout === "function" ? opts.setTimeout : setTimeout;
  const clearTimeoutFn = typeof opts.clearTimeout === "function" ? opts.clearTimeout : clearTimeout;
  const nowFn = typeof opts.now === "function" ? opts.now : Date.now;
  const logFn = typeof opts.log === "function" ? opts.log : (msg) => console.log(msg);

  const scheduleTransientRetry = (mgr, entry, err, reason) => {
    clearTimeoutFn(entry.reconnectTimer);
    const attempt = (Number(entry.__agyTransientRetries) || 0) + 1;
    entry.__agyTransientRetries = attempt;
    logFn(
      `[Auto-Reconnect] Transient disconnect for ${entry.label || entry.hostId || "remote"} ` +
        `(${reason}); retry ${attempt}/${maxAttempts} in ${delayMs}ms`
    );
    const timer = setTimeoutFn(() => mgr.reconnectNow(entry), delayMs);
    if (timer && typeof timer.unref === "function") timer.unref();
    entry.reconnectTimer = timer;
  };

  if (typeof proto.onDisconnected === "function" && !proto.onDisconnected.__agyTransientReconnectWrapped) {
    const origOnDisconnected = proto.onDisconnected;
    const wrappedOnDisconnected = function agyOnDisconnectedGuard(entry, conn, err) {
      if (
        !entry ||
        entry.disposed ||
        entry.stopPhase === "stopping" ||
        !isTransientRemoteDisconnectError(err)
      ) {
        return origOnDisconnected.call(this, entry, conn, err);
      }
      if (nowFn() - (Number(entry.connectedAt) || 0) >= stableMs) {
        entry.__agyTransientRetries = 0;
      }
      if ((Number(entry.__agyTransientRetries) || 0) >= maxAttempts) {
        return origOnDisconnected.call(this, entry, conn, err);
      }
      const retryErr = Object.assign(Object.create(Object.getPrototypeOf(err) || Object.prototype), err, {
        message: err.message,
        retryable: true,
      });
      const prevReconnectLater = this.reconnectLater;
      this.reconnectLater = (targetEntry) => {
        scheduleTransientRetry(
          this,
          targetEntry,
          err,
          `${err.code || "TRANSIENT"}: ${err.message || ""}`.trim()
        );
      };
      try {
        return origOnDisconnected.call(this, entry, conn, retryErr);
      } finally {
        this.reconnectLater = prevReconnectLater;
      }
    };
    wrappedOnDisconnected.__agyTransientReconnectWrapped = true;
    proto.onDisconnected = wrappedOnDisconnected;
  }

  if (
    typeof proto.reconnectNow === "function" &&
    typeof proto.connectEntry === "function" &&
    !proto.reconnectNow.__agyTransientReconnectWrapped
  ) {
    const origReconnectNow = proto.reconnectNow;
    const wrappedReconnectNow = function agyReconnectNowGuard(entry) {
      if (!entry || entry.disposed) {
        return undefined;
      }
      clearTimeoutFn(entry.reconnectTimer);
      entry.reconnectTimer = undefined;
      let connectPromise;
      try {
        connectPromise = this.connectEntry(entry, { attachOnly: true });
      } catch (err) {
        connectPromise = Promise.reject(err);
      }
      return Promise.resolve(connectPromise).then(
        (result) => {
          entry.__agyTransientRetries = 0;
          return result;
        },
        (err) => {
          const code = typeof err?.code === "string" ? err.code.toUpperCase() : "";
          if (entry.disposed || entry.stopPhase === "stopping" || (code === "CANCELLED" && !err?.userCancelled)) {
            return undefined;
          }
          if (isTransientRemoteDisconnectError(err)) {
            if ((Number(entry.__agyTransientRetries) || 0) < maxAttempts) {
              this.showPage?.(entry, { state: "connecting" });
              scheduleTransientRetry(
                this,
                entry,
                err,
                `${err.code || "TRANSIENT"}: ${err.message || ""}`.trim()
              );
              return undefined;
            }
            this.showPage?.(entry, {
              state: "disconnected",
              detail: formatTransientDisconnectDetail(err, entry.label),
              serverStopped: code === "LS_STOPPED",
            });
            return undefined;
          }
          if (err?.retryable && typeof this.reconnectLater === "function") {
            this.reconnectLater(entry);
            return undefined;
          }
          this.showPage?.(entry, {
            state: "disconnected",
            detail: formatTransientDisconnectDetail(err, entry.label),
            serverStopped: code === "LS_STOPPED",
          });
          return undefined;
        }
      );
    };
    wrappedReconnectNow.__agyTransientReconnectWrapped = true;
    wrappedReconnectNow.__agyOrigReconnectNow = origReconnectNow;
    proto.reconnectNow = wrappedReconnectNow;
  }

  return true;
}

if (typeof process !== "undefined" && process.versions?.electron) {
  try {
    installSharedLsFailLoadRecovery();
  } catch {}
  void hotSwitchToSharedLanguageServer().catch(() => {});
  try {
    installRemoteTransientReconnectGuard(findCachedModuleBySuffix("/remote/remoteManager.js"));
  } catch {}
  try {
    installSwarmIframeCssPatcher();
    installLiveProxyPortPatcher();
  } catch {}

  try {
    const voiceAgentMod = require(path.join(__dirname, "voiceAgentMain.js"));
    if (typeof voiceAgentMod?.ensureVoiceAgentBridge === "function") {
      voiceAgentMod.ensureVoiceAgentBridge({
        loadConfig: () => {
          const cfg = readAgenticConfig();
          return cfg && typeof cfg.voiceAgent === "object" ? cfg.voiceAgent : undefined;
        },
        saveConfig: (next) => {
          writeAgenticConfig({ voiceAgent: next });
        },
      });
    }
  } catch (err) {
    try {
      console.warn("[MainLive] voiceAgentMain.js bootstrap skipped:", err?.message || err);
    } catch {}
  }
}

let swarmIframePatcherInstalled = false;

function readSwarmIframeCss(cssPathOverride = "") {
  const candidates = [
    cssPathOverride,
    path.join(__dirname, "swarm.css"),
  ].filter(Boolean);
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const css = fs.readFileSync(p, "utf8");
        if (css && css.trim()) return css;
      }
    } catch {}
  }
  return "";
}

async function injectSwarmCssIntoPluginFrames(wc, cssPathOverride = "") {
  if (!wc || wc.isDestroyed?.()) return 0;
  const frames = wc.mainFrame?.framesInSubtree;
  if (!Array.isArray(frames) || frames.length === 0) return 0;
  const css = readSwarmIframeCss(cssPathOverride);
  if (!css) return 0;
  const injectScript = `(() => {
    try {
      if (!document.querySelector('#board[data-testid="swarm-board"]')) return false;
      let st = document.getElementById('agy-swarm-fix');
      if (!st) {
        st = document.createElement('style');
        st.id = 'agy-swarm-fix';
        (document.head || document.documentElement).appendChild(st);
      }
      st.textContent = ${JSON.stringify(css)};
      return true;
    } catch { return false; }
  })()`;
  let injected = 0;
  for (const frame of frames) {
    if (!frame || typeof frame.executeJavaScript !== "function") continue;
    const url = String(frame.url || "");
    if (!url.startsWith("plugin://")) continue;
    try {
      const ok = await frame.executeJavaScript(injectScript, true);
      if (ok) injected += 1;
    } catch {}
  }
  return injected;
}

function attachSwarmIframeListener(wc, cssPathOverride = "") {
  if (!wc || wc.isDestroyed?.() || typeof wc.on !== "function") return;
  if (wc.__agySwarmIframeListenerBound) return;
  wc.__agySwarmIframeListenerBound = true;
  const onFrameLoad = () => {
    void injectSwarmCssIntoPluginFrames(wc, cssPathOverride);
  };
  wc.on("did-frame-finish-load", onFrameLoad);
  wc.on("dom-ready", onFrameLoad);
  wc.once?.("destroyed", () => {
    try {
      wc.off?.("did-frame-finish-load", onFrameLoad);
      wc.off?.("dom-ready", onFrameLoad);
    } catch {}
  });
  onFrameLoad();
}

function installSwarmIframeCssPatcher(electronOverride = null, cssPathOverride = "") {
  const electronMod = electronOverride || tryRequireElectron();
  if (!electronMod) return false;
  if (!electronOverride && swarmIframePatcherInstalled) return true;
  if (!electronOverride) swarmIframePatcherInstalled = true;
  try {
    if (electronMod.app && typeof electronMod.app.on === "function") {
      electronMod.app.on("web-contents-created", (_ev, wc) => {
        attachSwarmIframeListener(wc, cssPathOverride);
      });
    }
    if (electronMod.webContents && typeof electronMod.webContents.getAllWebContents === "function") {
      for (const wc of electronMod.webContents.getAllWebContents()) {
        attachSwarmIframeListener(wc, cssPathOverride);
      }
    }
    return true;
  } catch {
    return false;
  }
}

let liveProxyPortPatcherInstalled = false;

async function injectLiveProxyPortIntoWebContents(wc, portOverride = null) {
  if (!wc || wc.isDestroyed?.() || typeof wc.executeJavaScript !== "function") return false;
  // Use ONLY an explicit override, this process's live AccountProxyManager instance, or
  // globalThis.__agyLiveCloudCodePort; never fall back to shared proxy.json or 29413.
  const port =
    portOverride !== null
      ? Number(portOverride)
      : getLiveProxyManagerPort() || Number(globalThis.__agyLiveCloudCodePort || 0);
  if (!Number.isInteger(port) || port <= 0 || port >= 65536) return false;
  try {
    await wc.executeJavaScript(
      `window.__agyPersonaProxyBase = "http://127.0.0.1:${port}"; window.__agyDiscoveredProxyPort = ${port};`,
      true
    );
    return true;
  } catch {
    return false;
  }
}

function attachLiveProxyPortListener(wc, portOverride = null) {
  if (!wc || wc.isDestroyed?.() || typeof wc.on !== "function") return;
  if (wc.__agyLiveProxyPortListenerBound) return;
  wc.__agyLiveProxyPortListenerBound = true;
  const onReady = () => {
    void injectLiveProxyPortIntoWebContents(wc, portOverride);
  };
  wc.on("dom-ready", onReady);
  wc.once?.("destroyed", () => {
    try {
      wc.off?.("dom-ready", onReady);
    } catch {}
  });
  onReady();
}

function installLiveProxyPortPatcher(electronOverride = null, portOverride = null) {
  const electronMod = electronOverride || tryRequireElectron();
  if (!electronMod) return false;
  if (!electronOverride && liveProxyPortPatcherInstalled) return true;
  if (!electronOverride) liveProxyPortPatcherInstalled = true;
  try {
    if (electronMod.app && typeof electronMod.app.on === "function") {
      electronMod.app.on("web-contents-created", (_ev, wc) => {
        attachLiveProxyPortListener(wc, portOverride);
      });
    }
    if (electronMod.webContents && typeof electronMod.webContents.getAllWebContents === "function") {
      for (const wc of electronMod.webContents.getAllWebContents()) {
        attachLiveProxyPortListener(wc, portOverride);
      }
    }
    return true;
  } catch {
    return false;
  }
}

module.exports = {
  HOT_STATE_FILENAME,
  LOCAL_APPEARANCE_FILENAME,
  BRIDGE_GLOBAL_NAME,
  BRIDGE_READY_EVENT,
  SHARED_LS_DISCOVERY_FILENAME,
  TRANSIENT_RECONNECT_MAX_ATTEMPTS,
  TRANSIENT_RECONNECT_DELAY_MS,
  extractSafeHubPath,
  getLiveProxyManagerPort,
  readAccountProxyPortAsync,
  forwardProxyApiHttp,
  installProxyApiIpcBridge,
  injectSwarmCssIntoPluginFrames,
  installSwarmIframeCssPatcher,
  injectLiveProxyPortIntoWebContents,
  installLiveProxyPortPatcher,
  discoverLiveSharedLanguageServer,
  installSharedLsStartupAttach,
  scheduleSharedLsReattach,
  installSharedLsFailLoadRecovery,
  hotSwitchToSharedLanguageServer,
  isTransientRemoteDisconnectError,
  installRemoteTransientReconnectGuard,
  toggleTray,
  buildTrayActions,
  rebuildTray,
  parsePinnedTabShortcutInput,
  attachPinnedTabShortcutListener,
  buildHotBridgeInjectScript,
  buildNativeMenuTemplate,
  popupNativeContextMenu,
  ensureHotMultiMonitor,
  disposeHotMultiMonitor,
  createHotMultiMonitorService,
};
