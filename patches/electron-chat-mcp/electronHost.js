"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const INTEGRATED_BROWSER_PARTITION = "persist:claude-integrated-browser";
const VALID_PROVIDERS = ["claude", "chatgpt", "aistudio"];
const MAX_HTTP_BODY_BYTES = 4 * 1024 * 1024;
const TAB_BAR_HEIGHT = 38;

const PROVIDER_HOME_URLS = {
  claude: "https://claude.ai/new",
  chatgpt: "https://chatgpt.com/",
  aistudio: "https://aistudio.google.com/prompts/new_chat",
};

const PROVIDER_HOST_PATTERNS = {
  claude: /(^|\.)claude\.(ai|com)$/i,
  chatgpt: /(^|\.)(chatgpt\.com|chat\.openai\.com)$/i,
  aistudio: /(^|\.)aistudio\.google\.com$/i,
};

let singletonHost = null;

function resolveStateDir(opts = {}) {
  if (opts.stateDir) return path.resolve(opts.stateDir);
  if (process.env.ELECTRON_CHAT_MCP_STATE_DIR) {
    return path.resolve(process.env.ELECTRON_CHAT_MCP_STATE_DIR);
  }
  const home = opts.homeDir || process.env.HOME || process.env.USERPROFILE || os.homedir();
  if (process.platform === "win32") {
    const base = opts.homeDir
      ? path.join(home, "AppData", "Local")
      : process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return path.join(base, "agentic-patches", "electron-mcp");
  }
  const stateBase = opts.homeDir
    ? path.join(home, ".local", "state")
    : process.env.XDG_STATE_HOME || path.join(home, ".local", "state");
  return path.join(stateBase, "agentic-patches", "electron-mcp");
}

function writeJsonAtomic0600(filePath, obj) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {}
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {}
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function normalizeHandleSimple(raw) {
  if (typeof raw !== "string") return "@default";
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith("@")) cleaned = cleaned.slice(1).trim();
  const slug = cleaned
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-_.]+$/, "")
    .slice(0, 64);
  return `@${slug || "default"}`;
}

function normalizeProvider(raw) {
  const val = String(raw || "claude").trim().toLowerCase();
  if (!VALID_PROVIDERS.includes(val)) {
    throw new Error(`Unsupported provider "${raw}". Expected one of: ${VALID_PROVIDERS.join(", ")}`);
  }
  return val;
}

function extractThreadId(provider, rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  try {
    const parsed = new URL(rawUrl);
    const pathname = parsed.pathname || "";
    if (provider === "claude") {
      const m = /\/chat\/([0-9a-zA-Z_-]{6,})/.exec(pathname);
      return m ? m[1] : null;
    }
    if (provider === "chatgpt") {
      const m = /\/c\/([0-9a-zA-Z_-]{6,})/.exec(pathname);
      return m ? m[1] : null;
    }
    if (provider === "aistudio") {
      const m = /\/prompts\/([^/?#]+)/.exec(pathname);
      if (m && m[1] && m[1] !== "new_chat") return m[1];
      return null;
    }
  } catch {}
  return null;
}

function isProviderUrl(provider, rawUrl) {
  if (!rawUrl || typeof rawUrl !== "string") return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return PROVIDER_HOST_PATTERNS[provider].test(host);
  } catch {
    return false;
  }
}

function detectAuthOrChallengeFromUrl(provider, rawUrl, title = "") {
  const url = String(rawUrl || "");
  const lowerUrl = url.toLowerCase();
  const lowerTitle = String(title || "").toLowerCase();

  if (
    lowerUrl.includes("/cdn-cgi/challenge-platform") ||
    lowerUrl.includes("challenges.cloudflare.com") ||
    lowerTitle.includes("just a moment") ||
    lowerTitle.includes("attention required") ||
    lowerTitle.includes("verify you are human")
  ) {
    return {
      blocked: true,
      reason: "challenge_required",
      message: `${provider} presented a human-verification challenge. Complete it in the visible Electron browser tab, then retry.`,
    };
  }

  if (
    lowerUrl.includes("accounts.google.com") ||
    lowerUrl.includes("auth.openai.com") ||
    lowerUrl.includes("auth0.openai.com") ||
    lowerUrl.includes("/auth/login") ||
    lowerUrl.includes("/u/login") ||
    (provider === "claude" && (/\/login(\/|\?|$)/i.test(lowerUrl) || /\/onboarding(\/|\?|$)/i.test(lowerUrl)))
  ) {
    return {
      blocked: true,
      reason: "login_required",
      message: `${provider} requires sign-in. Sign in inside the visible Electron browser tab, then retry.`,
    };
  }

  return { blocked: false, reason: null, message: null };
}

/** Build renderer JS that inspects provider DOM state (auth gates, challenge, composer, streaming, turns). */
function buildInspectDomScript(provider) {
  return `(function(){
  var provider = ${JSON.stringify(provider)};
  var url = String(window.location && window.location.href || "");
  var title = String(document.title || "");
  var bodyText = (document.body && document.body.innerText ? document.body.innerText : "").slice(0, 4000);
  var lowerText = bodyText.toLowerCase();

  var hasChallenge = Boolean(
    document.querySelector('iframe[src*="challenges.cloudflare.com"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], #challenge-running, .cf-turnstile, [data-sitekey]') ||
    lowerText.indexOf("verify you are human") !== -1 ||
    lowerText.indexOf("checking if the site connection is secure") !== -1
  );

  function firstVisible(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (!el) continue;
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
        if (rect.width > 0 && rect.height > 0) return el;
      }
    }
    return null;
  }

  var composerSelectors = provider === "claude"
    ? ['div.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'fieldset [contenteditable="true"]', 'textarea']
    : provider === "chatgpt"
    ? ['#prompt-textarea', 'div#prompt-textarea[contenteditable="true"]', 'textarea[data-id="root"]', '[role="textbox"][contenteditable="true"]']
    : ['ms-autosize-textarea textarea', 'textarea[aria-label*="prompt" i]', 'textarea[aria-label*="Type something" i]', 'textarea[placeholder*="Type something" i]', 'footer textarea', '[contenteditable="true"][role="textbox"]'];

  var composer = firstVisible(composerSelectors);

  var stopSelectors = provider === "claude"
    ? ['button[aria-label*="Stop" i]', 'button[data-testid="stop-button"]', '[data-is-streaming="true"]']
    : provider === "chatgpt"
    ? ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]', '.result-streaming']
    : ['button[aria-label*="Stop" i]', 'button.stop-button', 'mat-progress-bar', '.generating'];

  var isStreaming = Boolean(firstVisible(stopSelectors));

  var turnSelectors = provider === "claude"
    ? ['[data-testid="chat-message-text"]', '.font-claude-response', '.font-claude-message']
    : provider === "chatgpt"
    ? ['[data-message-author-role="assistant"] .markdown', '[data-message-author-role="assistant"]']
    : ['ms-chat-turn[data-turn-role="Model"] .turn-content', 'ms-chat-turn .model-prompt-container', '.chat-turn-container.model .turn-content'];

  var turns = [];
  for (var t = 0; t < turnSelectors.length; t++) {
    var nodes = document.querySelectorAll(turnSelectors[t]);
    if (nodes && nodes.length > 0) {
      for (var n = 0; n < nodes.length; n++) {
        var txt = (nodes[n].innerText || nodes[n].textContent || "").trim();
        if (txt) turns.push(txt);
      }
      if (turns.length > 0) break;
    }
  }

  var loginGate = false;
  if (!composer) {
    if (provider === "claude") {
      loginGate = lowerText.indexOf("continue with email") !== -1 || lowerText.indexOf("sign in to claude") !== -1 || lowerText.indexOf("continue with google") !== -1;
    } else if (provider === "chatgpt") {
      loginGate = Boolean(document.querySelector('[data-testid="login-button"], a[href*="/auth/login"]')) || lowerText.indexOf("log in") !== -1 && lowerText.indexOf("sign up") !== -1;
    } else if (provider === "aistudio") {
      loginGate = lowerText.indexOf("sign in") !== -1 && lowerText.indexOf("google ai studio") !== -1;
    }
  }

  var modelText = null;
  var modelEl = firstVisible(
    provider === "claude"
      ? ['[data-testid="model-selector-dropdown"]', 'button[aria-label*="model" i]']
      : provider === "chatgpt"
      ? ['[data-testid="model-switcher-dropdown-button"]', 'button[aria-label*="Model selector" i]']
      : ['ms-model-selector button', '.model-selector-card', '[aria-label*="Select model" i]']
  );
  if (modelEl) {
    modelText = (modelEl.innerText || modelEl.textContent || "").replace(/\\s+/g, " ").trim().slice(0, 80) || null;
  }

  return {
    url: url,
    title: title,
    hasChallenge: hasChallenge,
    loginGate: loginGate,
    hasComposer: Boolean(composer),
    isStreaming: isStreaming,
    assistantCount: turns.length,
    latestReply: turns.length > 0 ? turns[turns.length - 1] : "",
    turns: turns.slice(-40),
    model: modelText
  };
})();`;
}

/** Build renderer JS that writes the prompt into the provider's composer and triggers Send/Run. */
function buildSubmitPromptScript(provider, promptText) {
  return `(async function(){
  var provider = ${JSON.stringify(provider)};
  var text = ${JSON.stringify(String(promptText || ""))};

  function firstVisible(selectors) {
    for (var i = 0; i < selectors.length; i++) {
      var list = document.querySelectorAll(selectors[i]);
      for (var j = 0; j < list.length; j++) {
        var el = list[j];
        if (!el) continue;
        var rect = el.getBoundingClientRect ? el.getBoundingClientRect() : { width: 1, height: 1 };
        if (rect.width > 0 && rect.height > 0) return el;
      }
    }
    return null;
  }

  var composerSelectors = provider === "claude"
    ? ['div.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'fieldset [contenteditable="true"]', 'textarea']
    : provider === "chatgpt"
    ? ['#prompt-textarea', 'div#prompt-textarea[contenteditable="true"]', 'textarea[data-id="root"]', '[role="textbox"][contenteditable="true"]']
    : ['ms-autosize-textarea textarea', 'textarea[aria-label*="prompt" i]', 'textarea[aria-label*="Type something" i]', 'textarea[placeholder*="Type something" i]', 'footer textarea', '[contenteditable="true"][role="textbox"]'];

  var composer = firstVisible(composerSelectors);
  if (!composer) {
    return { ok: false, reason: "composer_not_found" };
  }

  composer.focus();
  var tag = String(composer.tagName || "").toUpperCase();
  if (tag === "TEXTAREA" || tag === "INPUT") {
    var proto = tag === "TEXTAREA" ? window.HTMLTextAreaElement.prototype : window.HTMLInputElement.prototype;
    var setter = Object.getOwnPropertyDescriptor(proto, "value");
    if (setter && setter.set) {
      setter.set.call(composer, text);
    } else {
      composer.value = text;
    }
    composer.dispatchEvent(new Event("input", { bubbles: true }));
    composer.dispatchEvent(new Event("change", { bubbles: true }));
  } else {
    try {
      document.execCommand("selectAll", false, null);
      document.execCommand("insertText", false, text);
    } catch (_e) {
      composer.textContent = text;
    }
    if ((composer.innerText || composer.textContent || "").trim() !== text.trim()) {
      composer.textContent = text;
    }
    composer.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
  }

  await new Promise(function(r){ setTimeout(r, 120); });

  var sendSelectors = provider === "claude"
    ? ['button[aria-label*="Send" i]', 'button[data-testid="send-button"]', 'fieldset button[type="button"]:not([disabled])']
    : provider === "chatgpt"
    ? ['button[data-testid="send-button"]', 'button[aria-label*="Send" i]']
    : ['button[aria-label="Run"]', 'button.run-button', 'run-button button', 'button[type="submit"]'];

  var sendBtn = null;
  for (var attempt = 0; attempt < 10; attempt++) {
    var candidate = firstVisible(sendSelectors);
    if (candidate && !candidate.disabled && candidate.getAttribute("aria-disabled") !== "true") {
      sendBtn = candidate;
      break;
    }
    await new Promise(function(r){ setTimeout(r, 80); });
  }

  if (sendBtn) {
    sendBtn.click();
    return { ok: true, method: "click" };
  }

  // Keyboard fallback: Ctrl+Enter for AI Studio, Enter for Claude/ChatGPT.
  var keyOpts = {
    key: "Enter",
    code: "Enter",
    keyCode: 13,
    which: 13,
    bubbles: true,
    cancelable: true,
    ctrlKey: provider === "aistudio"
  };
  composer.dispatchEvent(new KeyboardEvent("keydown", keyOpts));
  composer.dispatchEvent(new KeyboardEvent("keyup", keyOpts));
  return { ok: true, method: "keyboard" };
})();`;
}

function buildTabBarHtml(tabs, activeTabKey) {
  const safeTabs = tabs.map((t) => ({
    key: t.key,
    label: `${t.handle}:${t.provider}`,
    active: t.key === activeTabKey,
    authRequired: t.authState === "auth_required",
  }));
  const buttons = safeTabs
    .map((t) => {
      const bg = t.active ? "#3b3454" : "#22202c";
      const border = t.authRequired ? "#f59e0b" : t.active ? "#a78bfa" : "#38344a";
      const dot = t.authRequired ? " [auth]" : "";
      const safeKey = encodeURIComponent(t.key);
      return `<button onclick="location.hash='switch=${safeKey}'" style="background:${bg};color:#f5f3ff;border:1px solid ${border};border-radius:6px;padding:4px 10px;font:12px/1.2 system-ui,sans-serif;cursor:pointer;white-space:nowrap;">${t.label}${dot}</button>`;
    })
    .join("");
  return `<!doctype html><html><body style="margin:0;padding:0 10px;height:${TAB_BAR_HEIGHT}px;background:#16151d;color:#e5e7eb;display:flex;align-items:center;gap:8px;overflow-x:auto;border-bottom:1px solid #2e2b3d;box-sizing:border-box;">
<span style="font:600 11px/1 system-ui,sans-serif;color:#a78bfa;letter-spacing:0.04em;white-space:nowrap;">ELECTRON CHAT</span>
<div style="display:flex;align-items:center;gap:6px;flex:1;overflow-x:auto;">${buttons}</div>
<button onclick="location.hash='hide=1'" style="background:#2b2738;color:#e5e7eb;border:1px solid #433e59;border-radius:6px;padding:4px 10px;font:12px/1.2 system-ui,sans-serif;cursor:pointer;white-space:nowrap;">Back to Claude</button>
</body></html>`;
}

function safeTimingEqual(a, b) {
  const bufA = Buffer.from(String(a || ""), "utf8");
  const bufB = Buffer.from(String(b || ""), "utf8");
  if (bufA.length !== bufB.length || bufA.length === 0) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitForLoad(wc, timeoutMs = 15000) {
  return new Promise((resolve) => {
    if (!wc || wc.isDestroyed?.()) {
      resolve(false);
      return;
    }
    if (typeof wc.isLoading === "function" && !wc.isLoading()) {
      resolve(true);
      return;
    }
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try {
        wc.removeListener?.("did-finish-load", onFinish);
        wc.removeListener?.("did-stop-loading", onFinish);
        wc.removeListener?.("did-fail-load", onFail);
        wc.removeListener?.("destroyed", onFail);
      } catch {}
      resolve(ok);
    };
    const onFinish = () => finish(true);
    const onFail = () => finish(false);
    const timer = setTimeout(() => finish(true), timeoutMs);
    timer.unref?.();
    try {
      wc.once?.("did-finish-load", onFinish);
      wc.once?.("did-stop-loading", onFinish);
      wc.once?.("did-fail-load", onFail);
      wc.once?.("destroyed", onFail);
    } catch {
      finish(true);
    }
  });
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_HTTP_BODY_BYTES) {
        reject(new Error("Request body too large"));
        try {
          req.destroy();
        } catch {}
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("Invalid JSON request body"));
      }
    });
    req.on("error", reject);
  });
}

/**
 * Create the Electron main-process controller that hosts Claude frontend + integrated
 * WebContentsView browser tabs for ChatGPT and AI Studio behind an authenticated loopback API.
 */
function createElectronChatHost(electron, opts = {}) {
  const stateDir = resolveStateDir(opts);
  const endpointPath = path.join(stateDir, "endpoint.json");
  const token = opts.token || crypto.randomBytes(32).toString("hex");
  const pollIntervalMs = Math.max(20, Number(opts.pollIntervalMs) || 300);
  const defaultSettleMs = Math.max(50, Number(opts.settleMs) || 1200);
  const attachedContents = opts.attachedContents || null;

  const tabs = new Map(); // key = `${handle}:${provider}` -> TabEntry
  const tabLocks = new Map(); // key -> Promise chain
  let server = null;
  let endpoint = null;
  let startedAt = null;
  let browserWindow = null;
  let tabBarView = null;
  let activeVisibleTabKey = null;
  let hostMode = "uninitialized";
  let dockedMainWindow = null;

  function withTabLock(tabKey, fn) {
    const prev = tabLocks.get(tabKey) || Promise.resolve();
    let release;
    const gate = new Promise((r) => {
      release = r;
    });
    const tail = prev.then(() => gate);
    tabLocks.set(tabKey, tail);
    return prev.then(async () => {
      try {
        return await fn();
      } finally {
        release();
        if (tabLocks.get(tabKey) === tail) {
          tabLocks.delete(tabKey);
        }
      }
    });
  }

  function findClaudeMainWindow() {
    try {
      const BW = electron && electron.BrowserWindow;
      if (!BW || typeof BW.getAllWindows !== "function") return null;
      const wins = BW.getAllWindows().filter((w) => w && !w.isDestroyed?.() && w !== browserWindow);
      if (wins.length === 0) return null;
      // Prefer a window whose webContents or child views show claude.ai or app://localhost.
      for (const win of wins) {
        const url = win.webContents?.getURL?.() || "";
        if (url.includes("claude.ai") || url.startsWith("app://")) return win;
      }
      return wins[0];
    } catch {
      return null;
    }
  }

  function findLiveClaudeWebContents() {
    const candidates = [];
    if (attachedContents) {
      for (const wc of attachedContents) {
        if (wc && !wc.isDestroyed?.()) candidates.push(wc);
      }
    }
    try {
      const wcs = electron?.webContents?.getAllWebContents?.() || [];
      for (const wc of wcs) {
        if (wc && !wc.isDestroyed?.() && !candidates.includes(wc)) {
          candidates.push(wc);
        }
      }
    } catch {}
    for (const wc of candidates) {
      const url = wc.getURL?.() || "";
      if (isProviderUrl("claude", url)) return wc;
    }
    return null;
  }

  function getSessionForProvider(provider) {
    try {
      const sesApi = electron && electron.session;
      if (!sesApi) return undefined;
      if (provider === "claude") {
        return sesApi.defaultSession || undefined;
      }
      if (typeof sesApi.fromPartition === "function") {
        return sesApi.fromPartition(INTEGRATED_BROWSER_PARTITION);
      }
      return sesApi.defaultSession || undefined;
    } catch {
      return undefined;
    }
  }

  function canUseWebContentsView() {
    return Boolean(electron && typeof electron.WebContentsView === "function");
  }

  function canDockIntoMainWindow(win) {
    return Boolean(
      canUseWebContentsView() &&
        win &&
        !win.isDestroyed?.() &&
        win.contentView &&
        typeof win.contentView.addChildView === "function" &&
        typeof win.contentView.removeChildView === "function"
    );
  }

  function ensureBrowserContainer() {
    const mainWin = findClaudeMainWindow();
    if (canDockIntoMainWindow(mainWin)) {
      dockedMainWindow = mainWin;
      hostMode = "web-contents-view";
      return { mode: hostMode, win: mainWin };
    }
    if (browserWindow && !browserWindow.isDestroyed?.()) {
      hostMode = canDockIntoMainWindow(browserWindow) ? "browser-window-views" : "browser-window";
      return { mode: hostMode, win: browserWindow };
    }
    const BW = electron && electron.BrowserWindow;
    if (!BW) {
      hostMode = "headless-contents";
      return { mode: hostMode, win: null };
    }
    browserWindow = new BW({
      width: 1220,
      height: 840,
      show: false,
      title: "Claude Integrated Browser (Electron Chat MCP)",
      webPreferences: {
        partition: INTEGRATED_BROWSER_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    browserWindow.on?.("closed", () => {
      browserWindow = null;
      tabBarView = null;
      activeVisibleTabKey = null;
    });
    browserWindow.on?.("resize", () => layoutVisibleViews());
    hostMode = canDockIntoMainWindow(browserWindow) ? "browser-window-views" : "browser-window";
    return { mode: hostMode, win: browserWindow };
  }

  function getContainerBounds(win) {
    try {
      if (win && typeof win.getContentBounds === "function") {
        const b = win.getContentBounds();
        if (b && b.width > 0 && b.height > 0) return b;
      }
    } catch {}
    return { x: 0, y: 0, width: 1200, height: 800 };
  }

  function refreshTabBarHtml() {
    if (!tabBarView || !tabBarView.webContents || tabBarView.webContents.isDestroyed?.()) return;
    const list = [];
    for (const entry of tabs.values()) {
      if (entry.webContents && !entry.webContents.isDestroyed?.()) {
        list.push(entry);
      }
    }
    const html = buildTabBarHtml(list, activeVisibleTabKey);
    try {
      tabBarView.webContents.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`).catch?.(() => {});
    } catch {}
  }

  function ensureTabBarView(win) {
    if (!canDockIntoMainWindow(win)) return null;
    if (tabBarView && tabBarView.webContents && !tabBarView.webContents.isDestroyed?.()) {
      return tabBarView;
    }
    const WCV = electron.WebContentsView;
    tabBarView = new WCV({
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });
    tabBarView.webContents?.on?.("did-navigate-in-page", (_ev, navUrl) => {
      try {
        const hash = String(navUrl || "").split("#")[1] || "";
        if (hash === "hide=1") {
          hideIntegratedOverlay();
        } else if (hash.startsWith("switch=")) {
          const targetKey = decodeURIComponent(hash.slice("switch=".length));
          if (tabs.has(targetKey)) {
            surfaceTab(targetKey);
          }
        }
      } catch {}
    });
    return tabBarView;
  }

  function layoutVisibleViews() {
    if (!activeVisibleTabKey) return;
    const entry = tabs.get(activeVisibleTabKey);
    if (!entry) return;
    const container = ensureBrowserContainer();
    const win = container.win;
    if (!win || win.isDestroyed?.()) return;
    const bounds = getContainerBounds(win);
    if (entry.view && canDockIntoMainWindow(win)) {
      if (tabBarView && typeof tabBarView.setBounds === "function") {
        tabBarView.setBounds({ x: 0, y: 0, width: bounds.width, height: TAB_BAR_HEIGHT });
      }
      if (typeof entry.view.setBounds === "function") {
        entry.view.setBounds({
          x: 0,
          y: TAB_BAR_HEIGHT,
          width: bounds.width,
          height: Math.max(200, bounds.height - TAB_BAR_HEIGHT),
        });
      }
    }
  }

  function hideIntegratedOverlay() {
    const win = dockedMainWindow || browserWindow;
    if (win && !win.isDestroyed?.() && canDockIntoMainWindow(win)) {
      for (const entry of tabs.values()) {
        if (entry.view) {
          try {
            win.contentView.removeChildView(entry.view);
          } catch {}
          entry.visible = false;
        }
      }
      if (tabBarView) {
        try {
          win.contentView.removeChildView(tabBarView);
        } catch {}
      }
    }
    if (browserWindow && !browserWindow.isDestroyed?.()) {
      try {
        browserWindow.hide?.();
      } catch {}
    }
    activeVisibleTabKey = null;
  }

  function surfaceTab(tabKey) {
    const entry = tabs.get(tabKey);
    if (!entry) return false;
    if (entry.window && !entry.window.isDestroyed?.()) {
      entry.visible = true;
      activeVisibleTabKey = tabKey;
      try {
        entry.window.show?.();
        entry.window.focus?.();
      } catch {}
      return true;
    }
    const container = ensureBrowserContainer();
    const win = container.win;
    if (!win || win.isDestroyed?.()) return false;

    if (entry.view && canDockIntoMainWindow(win)) {
      for (const other of tabs.values()) {
        if (other.view && other.key !== tabKey) {
          try {
            win.contentView.removeChildView(other.view);
          } catch {}
          other.visible = false;
        }
      }
      const bar = ensureTabBarView(win);
      if (bar) {
        try {
          win.contentView.addChildView(bar);
        } catch {}
      }
      try {
        win.contentView.addChildView(entry.view);
      } catch {}
      entry.visible = true;
      activeVisibleTabKey = tabKey;
      layoutVisibleViews();
      refreshTabBarHtml();
      try {
        win.show?.();
        win.focus?.();
      } catch {}
      return true;
    }

    if (entry.isSharedMainClaude && win) {
      entry.visible = true;
      activeVisibleTabKey = tabKey;
      try {
        win.show?.();
        win.focus?.();
      } catch {}
      return true;
    }
    return false;
  }

  function createTabEntry(handle, provider) {
    const tabKey = `${handle}:${provider}`;
    const existing = tabs.get(tabKey);
    if (existing && existing.webContents && !existing.webContents.isDestroyed?.()) {
      return existing;
    }

    const ses = getSessionForProvider(provider);
    const webPreferences = {
      ...(ses ? { session: ses } : provider !== "claude" ? { partition: INTEGRATED_BROWSER_PARTITION } : {}),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    };

    let entry = null;

    if (canUseWebContentsView()) {
      const view = new electron.WebContentsView({ webPreferences });
      entry = {
        key: tabKey,
        handle,
        provider,
        view,
        window: null,
        webContents: view.webContents,
        isSharedMainClaude: false,
        visible: false,
        authState: "unknown",
        createdAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
      };
    } else if (provider === "claude") {
      const liveClaudeWc = findLiveClaudeWebContents();
      if (liveClaudeWc) {
        entry = {
          key: tabKey,
          handle,
          provider,
          view: null,
          window: null,
          webContents: liveClaudeWc,
          isSharedMainClaude: true,
          visible: true,
          authState: "unknown",
          createdAt: new Date().toISOString(),
          lastUsedAt: new Date().toISOString(),
        };
      }
    }

    if (!entry && electron && typeof electron.BrowserWindow === "function") {
      const win = new electron.BrowserWindow({
        width: 1180,
        height: 820,
        show: false,
        title: `${handle} (${provider}) - Electron Chat MCP`,
        webPreferences,
      });
      entry = {
        key: tabKey,
        handle,
        provider,
        view: null,
        window: win,
        webContents: win.webContents,
        isSharedMainClaude: false,
        visible: false,
        authState: "unknown",
        createdAt: new Date().toISOString(),
        lastUsedAt: new Date().toISOString(),
      };
    }

    if (!entry) {
      throw new Error(`Electron UI primitives unavailable to open ${provider} tab for ${handle}`);
    }

    entry.webContents?.on?.("destroyed", () => {
      if (tabs.get(tabKey) === entry) {
        tabs.delete(tabKey);
        if (activeVisibleTabKey === tabKey) activeVisibleTabKey = null;
        refreshTabBarHtml();
      }
    });

    tabs.set(tabKey, entry);
    refreshTabBarHtml();
    return entry;
  }

  async function navigateTabIfNeeded(entry, targetUrl, forceNavigate = false) {
    const wc = entry.webContents;
    if (!wc || wc.isDestroyed?.()) {
      throw new Error(`Tab webContents destroyed for ${entry.key}`);
    }
    const currentUrl = wc.getURL?.() || "";
    const sameTarget =
      !forceNavigate &&
      currentUrl &&
      ((targetUrl && currentUrl === targetUrl) ||
        (!targetUrl && isProviderUrl(entry.provider, currentUrl)));
    if (sameTarget) {
      return currentUrl;
    }
    const dest = targetUrl || PROVIDER_HOME_URLS[entry.provider];
    await wc.loadURL(dest);
    await waitForLoad(wc, 15000);
    return wc.getURL?.() || dest;
  }

  async function inspectTab(entry) {
    const wc = entry.webContents;
    if (!wc || wc.isDestroyed?.()) {
      throw new Error(`Tab webContents destroyed for ${entry.key}`);
    }
    const rawUrl = wc.getURL?.() || "";
    const rawTitle = wc.getTitle?.() || "";
    const urlCheck = detectAuthOrChallengeFromUrl(entry.provider, rawUrl, rawTitle);
    if (urlCheck.blocked) {
      entry.authState = "auth_required";
      return {
        url: rawUrl,
        title: rawTitle,
        authRequired: true,
        authReason: urlCheck.reason,
        authMessage: urlCheck.message,
        hasComposer: false,
        isStreaming: false,
        assistantCount: 0,
        latestReply: "",
        turns: [],
        model: null,
      };
    }

    const dom = await wc.executeJavaScript(buildInspectDomScript(entry.provider), true);
    const effectiveUrl = dom?.url || rawUrl;
    const effectiveTitle = dom?.title || rawTitle;
    const postUrlCheck = detectAuthOrChallengeFromUrl(entry.provider, effectiveUrl, effectiveTitle);
    if (postUrlCheck.blocked || dom?.hasChallenge || dom?.loginGate) {
      entry.authState = "auth_required";
      const reason = dom?.hasChallenge || postUrlCheck.reason === "challenge_required"
        ? "challenge_required"
        : "login_required";
      const message =
        reason === "challenge_required"
          ? `${entry.provider} presented a human-verification challenge. Complete it in the visible Electron browser tab, then retry.`
          : `${entry.provider} requires sign-in. Sign in inside the visible Electron browser tab, then retry.`;
      return {
        url: effectiveUrl,
        title: effectiveTitle,
        authRequired: true,
        authReason: reason,
        authMessage: message,
        hasComposer: false,
        isStreaming: false,
        assistantCount: Number(dom?.assistantCount || 0),
        latestReply: String(dom?.latestReply || ""),
        turns: Array.isArray(dom?.turns) ? dom.turns : [],
        model: dom?.model || null,
      };
    }

    entry.authState = dom?.hasComposer ? "ready" : "loading";
    return {
      url: effectiveUrl,
      title: effectiveTitle,
      authRequired: false,
      authReason: null,
      authMessage: null,
      hasComposer: Boolean(dom?.hasComposer),
      isStreaming: Boolean(dom?.isStreaming),
      assistantCount: Number(dom?.assistantCount || 0),
      latestReply: String(dom?.latestReply || ""),
      turns: Array.isArray(dom?.turns) ? dom.turns : [],
      model: dom?.model || null,
    };
  }

  async function sendChat(params = {}) {
    const handle = normalizeHandleSimple(params.handle);
    const provider = normalizeProvider(params.provider);
    const message = String(params.message || "").trim();
    if (!message) {
      throw new Error("message is required");
    }
    const timeoutMs = Math.max(1000, Math.min(600000, Number(params.timeoutMs) || 120000));
    const settleMs = Math.max(50, Math.min(10000, Number(params.settleMs) || defaultSettleMs));
    const newThread = params.newThread === true;
    const threadUrl = !newThread && typeof params.threadUrl === "string" && params.threadUrl.trim()
      ? params.threadUrl.trim()
      : null;
    const showBrowser = params.showBrowser === true;
    const tabKey = `${handle}:${provider}`;

    return withTabLock(tabKey, async () => {
      const startTs = Date.now();
      const entry = createTabEntry(handle, provider);
      entry.lastUsedAt = new Date().toISOString();

      if (showBrowser) {
        surfaceTab(tabKey);
      }

      const targetUrl = newThread
        ? PROVIDER_HOME_URLS[provider]
        : threadUrl || (isProviderUrl(provider, entry.webContents.getURL?.()) ? null : PROVIDER_HOME_URLS[provider]);
      await navigateTabIfNeeded(entry, targetUrl, newThread);

      // Wait for composer or auth gate to appear.
      const readyDeadline = startTs + Math.min(timeoutMs, 25000);
      let preState = await inspectTab(entry);
      while (!preState.authRequired && !preState.hasComposer && Date.now() < readyDeadline) {
        await sleep(pollIntervalMs);
        preState = await inspectTab(entry);
      }

      if (preState.authRequired) {
        surfaceTab(tabKey);
        return {
          ok: false,
          status: "auth_required",
          reason: preState.authReason,
          provider,
          handle,
          url: preState.url,
          title: preState.title,
          message: preState.authMessage,
        };
      }

      if (!preState.hasComposer) {
        surfaceTab(tabKey);
        return {
          ok: false,
          status: "composer_unavailable",
          provider,
          handle,
          url: preState.url,
          title: preState.title,
          message: `Could not locate the ${provider} prompt composer at ${preState.url || targetUrl}. Inspect the Electron tab.`,
        };
      }

      const baselineCount = preState.assistantCount;
      const baselineReply = preState.latestReply;

      const submitted = await entry.webContents.executeJavaScript(
        buildSubmitPromptScript(provider, message),
        true
      );
      if (!submitted || !submitted.ok) {
        surfaceTab(tabKey);
        return {
          ok: false,
          status: "submit_failed",
          provider,
          handle,
          url: entry.webContents.getURL?.() || preState.url,
          message: `Failed to submit prompt to ${provider} (${submitted?.reason || "unknown"})`,
        };
      }

      // Poll until generation produces a new/updated reply and settles after streaming stops.
      const deadline = startTs + timeoutMs;
      let lastReply = "";
      let lastChangedAt = 0;
      let sawActivity = false;
      let latestState = preState;

      while (Date.now() < deadline) {
        await sleep(pollIntervalMs);
        latestState = await inspectTab(entry);

        if (latestState.authRequired) {
          surfaceTab(tabKey);
          return {
            ok: false,
            status: "auth_required",
            reason: latestState.authReason,
            provider,
            handle,
            url: latestState.url,
            title: latestState.title,
            message: latestState.authMessage,
          };
        }

        const hasNewTurn =
          latestState.assistantCount > baselineCount ||
          (latestState.latestReply && latestState.latestReply !== baselineReply);

        if (latestState.isStreaming || hasNewTurn) {
          sawActivity = true;
        }

        if (hasNewTurn && latestState.latestReply !== lastReply) {
          lastReply = latestState.latestReply;
          lastChangedAt = Date.now();
        }

        if (
          sawActivity &&
          !latestState.isStreaming &&
          lastReply &&
          lastChangedAt > 0 &&
          Date.now() - lastChangedAt >= settleMs
        ) {
          const finalUrl = latestState.url || entry.webContents.getURL?.() || "";
          const threadId = extractThreadId(provider, finalUrl);
          return {
            ok: true,
            status: "ok",
            provider,
            handle,
            reply: lastReply,
            url: finalUrl,
            ...(provider === "aistudio"
              ? { promptId: threadId }
              : { conversationId: threadId }),
            title: latestState.title || null,
            model: latestState.model || params.model || null,
            durationMs: Date.now() - startTs,
          };
        }
      }

      // Timed out: return partial text if any arrived, otherwise timeout error.
      const timeoutUrl = latestState?.url || entry.webContents.getURL?.() || "";
      const threadId = extractThreadId(provider, timeoutUrl);
      if (lastReply) {
        return {
          ok: true,
          status: "partial_timeout",
          provider,
          handle,
          reply: lastReply,
          url: timeoutUrl,
          ...(provider === "aistudio"
            ? { promptId: threadId }
            : { conversationId: threadId }),
          title: latestState?.title || null,
          model: latestState?.model || params.model || null,
          durationMs: Date.now() - startTs,
        };
      }
      return {
        ok: false,
        status: "timeout",
        provider,
        handle,
        url: timeoutUrl,
        title: latestState?.title || null,
        message: `Timed out waiting for ${provider} reply after ${timeoutMs}ms`,
      };
    });
  }

  async function readChat(params = {}) {
    const handle = normalizeHandleSimple(params.handle);
    const provider = normalizeProvider(params.provider);
    const limit = Math.max(1, Math.min(40, Math.floor(Number(params.limit) || 10)));
    const threadUrl = typeof params.threadUrl === "string" && params.threadUrl.trim()
      ? params.threadUrl.trim()
      : null;
    const tabKey = `${handle}:${provider}`;

    return withTabLock(tabKey, async () => {
      const existing = tabs.get(tabKey);
      if (!existing && !threadUrl) {
        return {
          ok: true,
          status: "no_active_tab",
          provider,
          handle,
          url: null,
          title: null,
          turns: [],
        };
      }
      const entry = createTabEntry(handle, provider);
      entry.lastUsedAt = new Date().toISOString();
      if (threadUrl) {
        await navigateTabIfNeeded(entry, threadUrl, false);
      }
      const state = await inspectTab(entry);
      if (state.authRequired) {
        surfaceTab(tabKey);
        return {
          ok: false,
          status: "auth_required",
          reason: state.authReason,
          provider,
          handle,
          url: state.url,
          title: state.title,
          message: state.authMessage,
          turns: [],
        };
      }
      const threadId = extractThreadId(provider, state.url);
      return {
        ok: true,
        status: "ok",
        provider,
        handle,
        url: state.url,
        ...(provider === "aistudio" ? { promptId: threadId } : { conversationId: threadId }),
        title: state.title,
        model: state.model,
        isStreaming: state.isStreaming,
        turns: state.turns.slice(-limit),
      };
    });
  }

  async function openChat(params = {}) {
    const handle = normalizeHandleSimple(params.handle);
    const provider = normalizeProvider(params.provider);
    const threadUrl = typeof params.threadUrl === "string" && params.threadUrl.trim()
      ? params.threadUrl.trim()
      : null;
    const tabKey = `${handle}:${provider}`;

    return withTabLock(tabKey, async () => {
      const entry = createTabEntry(handle, provider);
      entry.lastUsedAt = new Date().toISOString();
      const targetUrl = threadUrl || (isProviderUrl(provider, entry.webContents.getURL?.()) ? null : PROVIDER_HOME_URLS[provider]);
      if (targetUrl) {
        await navigateTabIfNeeded(entry, targetUrl, false);
      }
      const surfaced = surfaceTab(tabKey);
      const state = await inspectTab(entry).catch(() => ({
        url: entry.webContents.getURL?.() || targetUrl || PROVIDER_HOME_URLS[provider],
        title: entry.webContents.getTitle?.() || "",
        authRequired: false,
      }));
      return {
        ok: true,
        status: state.authRequired ? "auth_required" : "opened",
        surfaced,
        provider,
        handle,
        url: state.url,
        title: state.title || null,
        authState: entry.authState,
      };
    });
  }

  async function closeTab(params = {}) {
    const handle = normalizeHandleSimple(params.handle);
    const targetProvider = params.provider && params.provider !== "all"
      ? normalizeProvider(params.provider)
      : "all";
    const closed = [];
    for (const [key, entry] of [...tabs.entries()]) {
      if (entry.handle !== handle) continue;
      if (targetProvider !== "all" && entry.provider !== targetProvider) continue;
      if (activeVisibleTabKey === key) {
        hideIntegratedOverlay();
      }
      if (!entry.isSharedMainClaude) {
        try {
          if (entry.window && !entry.window.isDestroyed?.()) {
            entry.window.close?.();
          } else if (entry.webContents && !entry.webContents.isDestroyed?.()) {
            entry.webContents.close?.();
          }
        } catch {}
      }
      tabs.delete(key);
      closed.push(key);
    }
    refreshTabBarHtml();
    return { ok: true, closed };
  }

  function getStatus() {
    const openTabs = [];
    for (const entry of tabs.values()) {
      if (!entry.webContents || entry.webContents.isDestroyed?.()) continue;
      openTabs.push({
        key: entry.key,
        handle: entry.handle,
        provider: entry.provider,
        url: entry.webContents.getURL?.() || null,
        title: entry.webContents.getTitle?.() || null,
        authState: entry.authState,
        visible: Boolean(entry.visible),
        sharedMainClaude: Boolean(entry.isSharedMainClaude),
        lastUsedAt: entry.lastUsedAt,
      });
    }
    const mainWin = findClaudeMainWindow();
    const liveClaudeWc = findLiveClaudeWebContents();
    return {
      ok: true,
      pid: process.pid,
      display: process.env.DISPLAY || null,
      startedAt,
      electronVersion: process.versions?.electron || null,
      hostMode: hostMode === "uninitialized"
        ? canDockIntoMainWindow(mainWin)
          ? "web-contents-view"
          : "browser-window"
        : hostMode,
      integratedBrowserPartition: INTEGRATED_BROWSER_PARTITION,
      mainWindowReady: Boolean(mainWin && !mainWin.isDestroyed?.()),
      claudeFrontendUrl: liveClaudeWc ? liveClaudeWc.getURL?.() || null : null,
      activeVisibleTab: activeVisibleTabKey,
      tabsCount: openTabs.length,
      tabs: openTabs,
      providers: [...VALID_PROVIDERS],
    };
  }

  async function handleHttpRequest(req, res) {
    const sendJson = (statusCode, payload) => {
      const body = JSON.stringify(payload);
      res.writeHead(statusCode, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(body),
        "Cache-Control": "no-store",
      });
      res.end(body);
    };

    const authHeader = String(req.headers.authorization || "");
    const presented = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!safeTimingEqual(presented, token)) {
      sendJson(401, { ok: false, error: "Unauthorized" });
      return;
    }

    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    const pathname = reqUrl.pathname;

    try {
      if (req.method === "GET" && pathname === "/health") {
        const st = getStatus();
        sendJson(200, {
          ok: true,
          pid: st.pid,
          display: st.display,
          startedAt: st.startedAt,
          providers: st.providers,
          electronVersion: st.electronVersion,
          hostMode: st.hostMode,
          tabsCount: st.tabsCount,
          mainWindowReady: st.mainWindowReady,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/status") {
        sendJson(200, getStatus());
        return;
      }

      if (req.method === "POST" && pathname === "/chat/send") {
        const body = await readJsonBody(req);
        const result = await sendChat(body);
        sendJson(200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/chat/read") {
        const body = await readJsonBody(req);
        const result = await readChat(body);
        sendJson(200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/chat/open") {
        const body = await readJsonBody(req);
        const result = await openChat(body);
        sendJson(200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/tab/close") {
        const body = await readJsonBody(req);
        const result = await closeTab(body);
        sendJson(200, result);
        return;
      }

      if (req.method === "POST" && pathname === "/browser/hide") {
        hideIntegratedOverlay();
        sendJson(200, { ok: true });
        return;
      }

      sendJson(404, { ok: false, error: `Not found: ${req.method} ${pathname}` });
    } catch (err) {
      sendJson(500, { ok: false, error: err?.message || String(err) });
    }
  }

  function removeOwnEndpointFile() {
    try {
      if (!fs.existsSync(endpointPath)) return;
      const cur = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
      if (cur && cur.pid === process.pid && cur.token === token) {
        fs.unlinkSync(endpointPath);
      }
    } catch {}
  }

  async function start() {
    if (server && endpoint) return endpoint;
    startedAt = new Date().toISOString();
    server = http.createServer((req, res) => {
      void handleHttpRequest(req, res);
    });

    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(opts.port || 0, "127.0.0.1", () => {
        server.removeListener("error", reject);
        resolve();
      });
    });

    const addr = server.address();
    endpoint = {
      version: 1,
      host: "127.0.0.1",
      port: addr.port,
      url: `http://127.0.0.1:${addr.port}`,
      token,
      pid: process.pid,
      display: process.env.DISPLAY || null,
      startedAt,
    };
    writeJsonAtomic0600(endpointPath, endpoint);

    try {
      electron?.app?.on?.("before-quit", () => {
        void stop();
      });
    } catch {}

    return endpoint;
  }

  async function stop() {
    hideIntegratedOverlay();
    for (const [key, entry] of [...tabs.entries()]) {
      if (!entry.isSharedMainClaude) {
        try {
          if (entry.window && !entry.window.isDestroyed?.()) entry.window.close?.();
          else if (entry.webContents && !entry.webContents.isDestroyed?.()) entry.webContents.close?.();
        } catch {}
      }
      tabs.delete(key);
    }
    if (browserWindow && !browserWindow.isDestroyed?.()) {
      try {
        browserWindow.close?.();
      } catch {}
      browserWindow = null;
    }
    if (server) {
      const s = server;
      server = null;
      await new Promise((resolve) => {
        try {
          s.close(() => resolve());
        } catch {
          resolve();
        }
      });
    }
    removeOwnEndpointFile();
    endpoint = null;
  }

  return {
    start,
    stop,
    getStatus,
    sendChat,
    readChat,
    openChat,
    closeTab,
    hideIntegratedOverlay,
    getEndpoint: () => endpoint,
    endpointPath,
  };
}

/** Idempotent hook called from claudeCustomPatches.js inside Claude Desktop's Electron main process. */
async function attachElectronChatHost(electron, opts = {}) {
  if (singletonHost) {
    return singletonHost.getEndpoint() || (await singletonHost.start());
  }
  const host = createElectronChatHost(electron, opts);
  singletonHost = host;
  try {
    return await host.start();
  } catch (err) {
    singletonHost = null;
    throw err;
  }
}

function getSingletonHost() {
  return singletonHost;
}

module.exports = {
  INTEGRATED_BROWSER_PARTITION,
  PROVIDER_HOME_URLS,
  VALID_PROVIDERS,
  attachElectronChatHost,
  buildInspectDomScript,
  buildSubmitPromptScript,
  createElectronChatHost,
  detectAuthOrChallengeFromUrl,
  extractThreadId,
  getSingletonHost,
  resolveStateDir,
};
