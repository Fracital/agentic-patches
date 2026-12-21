#!/usr/bin/env node
/**
 * stomp-mcp: fast, zero-dependency Chrome DevTools Protocol MCP server
 * (JSON-RPC 2.0 over stdio) backed by a persistent headless Brave/Chromium
 * session pool with automatic crash recovery.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const SERVER_INFO = {
  name: "stomp-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";
const DEFAULT_STOMP_BASE = process.env.STOMP_PROXY_BASE || "https://stomp.fracit.al/";
const DEFAULT_ACCOUNT_PROXY_BASE =
  process.env.AGY_ACCOUNT_PROXY_URL || process.env.STOMP_ACCOUNT_PROXY_URL || "http://127.0.0.1:29413";
const DEFAULT_SCREENSHOT_DIR = "/tmp/stomp-mcp";
const MAX_LOG_ENTRIES = 1000;

const STOMP_SETTINGS_SCHEMA = {
  type: "object",
  description: "STomp / powerMouse settings to seed in localStorage and apply to live UI controls.",
  properties: {
    workerMode: { type: "boolean", description: "Workers mode (stomp-demo:worker-mode / #workerMode)." },
    quickLoad: { type: "boolean", description: "Quick load state resuming (stomp-demo:quick-load / #quickLoad)." },
    tor: { type: "boolean", description: "Route proxied sites through Tor (stomp-demo:tor / #tor)." },
    adblock: { type: "boolean", description: "Built-in content blocker (stomp-demo:adblock / #adblock)." },
    javascript: { type: "boolean", description: "Allow JavaScript on proxied pages (#javascript)." },
    transport: {
      type: "string",
      enum: ["epoxy", "libcurl"],
      description: "Transport backend (stomp-demo:transport / #transport).",
    },
    proxy: {
      type: ["string", "null"],
      description:
        'Upstream proxy/connection string (stomp-demo:proxy), e.g. "http://127.0.0.1:51680", "socks5://host:1080", "wireguard://...", or ""/null for direct.',
    },
    shields: { type: "boolean", description: "Shields enabled (stomp-demo:shields)." },
    noDialing: { type: "boolean", description: "Disable dialing mode (stomp-demo:no-dialing)." },
  },
};

const STOMP_MCP_CLOSED_SHADOW_SCRIPT = `(() => {
  if (window.__stompMcpClosedShadowsHooked) return;
  window.__stompMcpClosedShadowsHooked = true;
  window.__stompMcpClosedShadows = [];
  const orig = Element.prototype.attachShadow;
  if (typeof orig !== 'function') return;
  Element.prototype.attachShadow = function (init) {
    const sr = orig.call(this, init);
    if (init && init.mode === 'closed') {
      window.__stompMcpClosedShadows.push({ host: this, sr });
    }
    return sr;
  };
})();`;

function buildStompSettingsSeedScript(settings = {}) {
  const s = settings && typeof settings === "object" ? settings : {};
  const entries = [];
  if (typeof s.workerMode === "boolean") entries.push(["stomp-demo:worker-mode", s.workerMode ? "1" : "0"]);
  if (typeof s.quickLoad === "boolean") entries.push(["stomp-demo:quick-load", s.quickLoad ? "1" : "0"]);
  if (typeof s.tor === "boolean") entries.push(["stomp-demo:tor", s.tor ? "1" : "0"]);
  if (typeof s.adblock === "boolean") entries.push(["stomp-demo:adblock", s.adblock ? "1" : "0"]);
  if (typeof s.transport === "string" && s.transport) entries.push(["stomp-demo:transport", s.transport]);
  if (typeof s.shields === "boolean") entries.push(["stomp-demo:shields", s.shields ? "1" : "0"]);
  if (typeof s.noDialing === "boolean") entries.push(["stomp-demo:no-dialing", s.noDialing ? "1" : "0"]);
  const hasProxy = Object.prototype.hasOwnProperty.call(s, "proxy");
  const proxyVal = s.proxy == null ? "" : String(s.proxy).trim();
  if (entries.length === 0 && !hasProxy) return "";
  return `(() => {
    try {
      const pairs = ${JSON.stringify(entries)};
      for (const [k, v] of pairs) localStorage.setItem(k, v);
      if (${JSON.stringify(hasProxy)}) {
        const pv = ${JSON.stringify(proxyVal)};
        if (pv) localStorage.setItem("stomp-demo:proxy", pv);
        else localStorage.removeItem("stomp-demo:proxy");
      }
    } catch {}
  })();`;
}

function buildStompSettingsApplyScript(settings = {}) {
  const s = settings && typeof settings === "object" ? settings : {};
  return `(() => {
    const s = ${JSON.stringify(s)};
    const applied = {};
    const toggle = (id, desired) => {
      if (typeof desired !== 'boolean') return;
      const el = document.getElementById(id);
      if (!el) return;
      if (Boolean(el.checked) !== desired) el.click();
      applied[id] = Boolean(el.checked);
    };
    if (typeof s.workerMode === 'boolean') localStorage.setItem('stomp-demo:worker-mode', s.workerMode ? '1' : '0');
    if (typeof s.quickLoad === 'boolean') localStorage.setItem('stomp-demo:quick-load', s.quickLoad ? '1' : '0');
    if (typeof s.tor === 'boolean') localStorage.setItem('stomp-demo:tor', s.tor ? '1' : '0');
    if (typeof s.adblock === 'boolean') localStorage.setItem('stomp-demo:adblock', s.adblock ? '1' : '0');
    if (typeof s.shields === 'boolean') localStorage.setItem('stomp-demo:shields', s.shields ? '1' : '0');
    if (typeof s.noDialing === 'boolean') localStorage.setItem('stomp-demo:no-dialing', s.noDialing ? '1' : '0');
    if (Object.prototype.hasOwnProperty.call(s, 'proxy')) {
      const pv = s.proxy == null ? '' : String(s.proxy).trim();
      if (pv) localStorage.setItem('stomp-demo:proxy', pv);
      else localStorage.removeItem('stomp-demo:proxy');
      applied.proxy = pv || null;
    }
    toggle('tor', s.tor);
    toggle('workerMode', s.workerMode);
    toggle('quickLoad', s.quickLoad);
    toggle('adblock', s.adblock);
    toggle('javascript', s.javascript);
    if (typeof s.transport === 'string' && s.transport) {
      localStorage.setItem('stomp-demo:transport', s.transport);
      const sel = document.getElementById('transport');
      if (sel) {
        sel.value = s.transport;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        applied.transport = sel.value;
      }
    }
    return {
      applied,
      commit: window.BROWSER_CONFIG?.build?.commit ?? null,
      controls: {
        workerMode: document.getElementById('workerMode')?.checked ?? null,
        quickLoad: document.getElementById('quickLoad')?.checked ?? null,
        tor: document.getElementById('tor')?.checked ?? null,
        adblock: document.getElementById('adblock')?.checked ?? null,
        javascript: document.getElementById('javascript')?.checked ?? null,
        transport: document.getElementById('transport')?.value ?? null,
      },
      storage: {
        workerMode: localStorage.getItem('stomp-demo:worker-mode'),
        quickLoad: localStorage.getItem('stomp-demo:quick-load'),
        tor: localStorage.getItem('stomp-demo:tor'),
        adblock: localStorage.getItem('stomp-demo:adblock'),
        transport: localStorage.getItem('stomp-demo:transport'),
        proxy: localStorage.getItem('stomp-demo:proxy'),
        shields: localStorage.getItem('stomp-demo:shields'),
        noDialing: localStorage.getItem('stomp-demo:no-dialing'),
      },
    };
  })()`;
}

export const STOMP_TOOLS = [
  {
    name: "stomp_open",
    description:
      "Open or reuse a named browser session, navigate to a URL, and wait for load. Supports attaching to an already running browser via cdpEndpoint or launching with a persistent userDataDir and optional headful window.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session name (auto-generated if omitted)." },
        url: { type: "string", description: "Target URL to open." },
        width: { type: "integer", description: "Viewport width in pixels (default 1280 for headless)." },
        height: { type: "integer", description: "Viewport height in pixels (default 800 for headless)." },
        cdpEndpoint: {
          type: "string",
          description:
            'Attach to an already running Chromium/Brave browser via CDP HTTP or WebSocket endpoint (e.g. "http://127.0.0.1:9222").',
        },
        userDataDir: {
          type: "string",
          description:
            "Optional persistent browser profile directory so cookies and sign-ins survive across sessions. Never deleted on close.",
        },
        headful: {
          type: "boolean",
          description: "Launch a visible (non-headless) browser window when true (default false).",
        },
        viaStomp: {
          type: "boolean",
          description: "If true, route the URL through https://stomp.fracit.al/ (default false).",
        },
        browserProxy: {
          type: "string",
          description:
            'Optional per-session Chromium proxy server (e.g. "http://127.0.0.1:51680" or "socks5://127.0.0.1:1080").',
        },
        browserProxyBypassList: {
          type: "string",
          description: "Optional proxy bypass list for browserProxy (e.g. '<-loopback>').",
        },
        stompSettings: STOMP_SETTINGS_SCHEMA,
        headers: {
          type: "object",
          description: "Optional extra HTTP request headers as key-value string pairs.",
          additionalProperties: { type: "string" },
        },
        waitUntil: {
          type: "string",
          enum: ["load", "domcontentloaded", "networkidle", "none"],
          description: "Navigation readiness condition (default load).",
        },
        timeoutMs: { type: "integer", description: "Navigation timeout in milliseconds (default 30000)." },
      },
      required: ["url"],
    },
  },
  {
    name: "stomp_navigate",
    description: "Navigate an existing session to a new URL and wait for load or network idle.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        url: { type: "string", description: "Target URL." },
        viaStomp: {
          type: "boolean",
          description: "If true, route the URL through https://stomp.fracit.al/ (default false).",
        },
        stompSettings: STOMP_SETTINGS_SCHEMA,
        waitUntil: {
          type: "string",
          enum: ["load", "domcontentloaded", "networkidle", "none"],
          description: "Navigation readiness condition (default load).",
        },
        timeoutMs: { type: "integer", description: "Navigation timeout in milliseconds (default 30000)." },
      },
      required: ["id", "url"],
    },
  },
  {
    name: "stomp_screenshot",
    description:
      "Capture a PNG screenshot of the viewport, full page, or a CSS selector. Saves to /tmp/stomp-mcp/ (or path) and returns metadata plus an inline image block.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        path: { type: "string", description: "Optional output file path for the PNG." },
        fullPage: { type: "boolean", description: "Capture full scrollable page (default false)." },
        selector: { type: "string", description: "Optional CSS selector to clip the screenshot to." },
        includeImage: {
          type: "boolean",
          description: "Include base64 PNG image content block in MCP response (default true).",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_dom_snapshot",
    description:
      "Return a compact structured DOM summary: URL, title, viewport, headings, visible interactive elements with selectors and bounding boxes, and visible text.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        selector: { type: "string", description: "Optional CSS selector to scope the snapshot." },
        maxElements: { type: "integer", description: "Max interactive elements to return (default 150)." },
        maxTextChars: { type: "integer", description: "Max visible text characters to return (default 4000)." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_click",
    description: "Click an element by CSS selector or click at explicit (x, y) viewport coordinates.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        selector: { type: "string", description: "CSS selector of the element to click." },
        x: { type: "number", description: "Viewport X coordinate (used when selector is omitted)." },
        y: { type: "number", description: "Viewport Y coordinate (used when selector is omitted)." },
        button: { type: "string", enum: ["left", "right", "middle"], description: "Mouse button (default left)." },
        clickCount: { type: "integer", description: "Click count (default 1; use 2 for double-click)." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_type",
    description: "Type text into the focused element or a target CSS selector, with optional clear and Enter submit.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        text: { type: "string", description: "Text to insert." },
        selector: { type: "string", description: "Optional CSS selector to focus before typing." },
        clear: { type: "boolean", description: "If true, clear existing input value before typing (default false)." },
        submit: { type: "boolean", description: "If true, press Enter after typing (default false)." },
      },
      required: ["id", "text"],
    },
  },
  {
    name: "stomp_key",
    description: "Send a keyboard key or key chord (e.g. Escape, Enter, Tab, ArrowDown, Control+k, Shift+Tab).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        key: { type: "string", description: "Key name or chord like Control+k." },
      },
      required: ["id", "key"],
    },
  },
  {
    name: "stomp_eval",
    description: "Evaluate a JavaScript expression in the page context and return its serialized JSON value.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        expression: { type: "string", description: "JavaScript expression to evaluate." },
        awaitPromise: { type: "boolean", description: "Await returned promises (default true)." },
      },
      required: ["id", "expression"],
    },
  },
  {
    name: "stomp_console_logs",
    description: "Return captured console logs, warnings, errors, and uncaught page exceptions.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        clear: { type: "boolean", description: "Clear stored logs after reading (default false)." },
        level: { type: "string", description: "Optional level filter (log, warning, error, info, debug)." },
        onlyVdomWorker: {
          type: "boolean",
          description: "Return only entries tagged from the Stomp [vdomWorker] guest script context (default false).",
        },
        limit: { type: "integer", description: "Maximum number of recent entries to return (default 200)." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_network_log",
    description: "Return captured HTTP requests and responses with status, MIME type, timing, and failure details.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        onlyErrors: { type: "boolean", description: "Return only failed or HTTP >= 400 requests (default false)." },
        clear: { type: "boolean", description: "Clear stored network log after reading (default false)." },
        limit: { type: "integer", description: "Maximum number of recent entries to return (default 200)." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_perf_probe",
    description:
      "Measure live requestAnimationFrame FPS, navigation timing metrics, DOM node count, JS heap usage, and WebGL/WebGPU canvas status.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        sampleMs: {
          type: "integer",
          description: "Duration in milliseconds to sample RAF FPS (default 500, range 100-5000).",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_wait_idle",
    description: "Wait until in-flight network requests drop to zero (or maxInflight) for idleMs continuously.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        idleMs: { type: "integer", description: "Quiet window in milliseconds (default 400)." },
        timeoutMs: { type: "integer", description: "Max wait time in milliseconds (default 10000)." },
        maxInflight: { type: "integer", description: "Max allowed concurrent requests (default 0)." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_wait_screen_change",
    description: "Wait until the rendered viewport (or CSS selector) pixels change relative to the initial capture.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        timeoutMs: { type: "integer", description: "Max wait time in milliseconds (default 5000)." },
        pollMs: { type: "integer", description: "Polling interval in milliseconds (default 120)." },
        selector: { type: "string", description: "Optional CSS selector region to watch." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_list_sessions",
    description: "List active browser sessions and headless browser process metadata.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "stomp_close",
    description: "Close one named session (by id) or all sessions (all: true).",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID to close." },
        all: { type: "boolean", description: "Close all open sessions (default false)." },
      },
    },
  },
  {
    name: "stomp_shadow_inspect",
    description:
      "Inspect the active Stomp ShadowFrame (window.__pmActiveShadow || window.tab?.shadow): url, isLoading, viewport.rootEl dimensions/styles/adoptedStyleSheets, and child iframes.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID on a Stomp page (stomp.fracit.al or fracit.al)." },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_shadow_eval",
    description:
      "Evaluate JavaScript inside the active Stomp ShadowFrame guest VdomWorker via shadow.eval(js) on stomp.fracit.al or fracit.al.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID on a Stomp page." },
        expression: { type: "string", description: "JavaScript source to evaluate in the guest VdomWorker." },
      },
      required: ["id", "expression"],
    },
  },
  {
    name: "stomp_settings",
    description:
      "Read and/or update STomp / powerMouse settings (workerMode, quickLoad, tor, adblock, javascript, transport, proxy, shields, noDialing) on an open session.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Session ID." },
        settings: STOMP_SETTINGS_SCHEMA,
        reload: {
          type: "boolean",
          description: "Reload the page after applying settings (default true when proxy or noDialing changes).",
        },
      },
      required: ["id"],
    },
  },
  {
    name: "stomp_edge_status",
    description:
      "Fetch GET /api/status from a Stomp edge (default https://stomp.fracit.al/api/status) and return page_bundle, pb_gen, uptime, requests, and engine.",
    inputSchema: {
      type: "object",
      properties: {
        baseUrl: {
          type: "string",
          description: "Base URL or full /api/status URL (default https://stomp.fracit.al/api/status).",
        },
        timeoutMs: { type: "integer", description: "HTTP timeout in milliseconds (default 10000)." },
      },
    },
  },
  {
    name: "stomp_account_login",
    description:
      "Run a browser-driven account sign-in through the local account proxy (default http://127.0.0.1:29413) so the OAuth redirect callback is captured server-side. Stops and reports any CAPTCHA, 2FA, or consent gate for the user to complete in the visible browser.",
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          enum: ["google", "chatgpt", "opencode"],
          description: "Account provider to sign in to.",
        },
        cdpEndpoint: {
          type: "string",
          description:
            'Optional CDP HTTP or WebSocket endpoint of an already running browser (e.g. "http://127.0.0.1:9222").',
        },
        userDataDir: {
          type: "string",
          description: "Optional persistent browser profile directory.",
        },
        headful: {
          type: "boolean",
          description: "Launch a visible browser window when spawning a browser (default false).",
        },
        timeoutMs: {
          type: "integer",
          description: "Maximum wait time in milliseconds for OAuth completion (default 120000).",
        },
        sessionId: {
          type: "string",
          description: "Optional browser session ID to reuse or create.",
        },
        proxyBaseUrl: {
          type: "string",
          description: "Optional account proxy base URL override (default http://127.0.0.1:29413).",
        },
      },
      required: ["provider"],
    },
  },
];

export function resolveTargetUrl(url, viaStomp = false, stompBase = DEFAULT_STOMP_BASE) {
  const raw = String(url || "").trim();
  if (!raw) throw new Error("url is required");
  if (!viaStomp) return raw;
  const base = stompBase.endsWith("/") ? stompBase : `${stompBase}/`;
  if (raw.startsWith(base)) return raw;
  return `${base}?url=${encodeURIComponent(raw)}`;
}

export function parsePngDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return { width: 0, height: 0 };
  // PNG signature: 89 50 4E 47 0D 0A 1A 0A, IHDR width at offset 16, height at 20.
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return { width: 0, height: 0 };
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

const SPECIAL_KEYS = {
  enter: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  return: { key: "Enter", code: "Enter", keyCode: 13, text: "\r" },
  escape: { key: "Escape", code: "Escape", keyCode: 27 },
  esc: { key: "Escape", code: "Escape", keyCode: 27 },
  tab: { key: "Tab", code: "Tab", keyCode: 9 },
  backspace: { key: "Backspace", code: "Backspace", keyCode: 8 },
  delete: { key: "Delete", code: "Delete", keyCode: 46 },
  space: { key: " ", code: "Space", keyCode: 32, text: " " },
  arrowup: { key: "ArrowUp", code: "ArrowUp", keyCode: 38 },
  arrowdown: { key: "ArrowDown", code: "ArrowDown", keyCode: 40 },
  arrowleft: { key: "ArrowLeft", code: "ArrowLeft", keyCode: 37 },
  arrowright: { key: "ArrowRight", code: "ArrowRight", keyCode: 39 },
  home: { key: "Home", code: "Home", keyCode: 36 },
  end: { key: "End", code: "End", keyCode: 35 },
  pageup: { key: "PageUp", code: "PageUp", keyCode: 33 },
  pagedown: { key: "PageDown", code: "PageDown", keyCode: 34 },
};

export function parseKeyChord(chord) {
  const parts = String(chord || "")
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("key is required");

  let modifiers = 0;
  let mainPart = parts[parts.length - 1];
  for (let i = 0; i < parts.length - 1; i++) {
    const mod = parts[i].toLowerCase();
    if (mod === "alt" || mod === "option") modifiers |= 1;
    else if (mod === "control" || mod === "ctrl") modifiers |= 2;
    else if (mod === "meta" || mod === "cmd" || mod === "command" || mod === "super") modifiers |= 4;
    else if (mod === "shift") modifiers |= 8;
    else throw new Error(`Unknown modifier in key chord: ${parts[i]}`);
  }

  const lower = mainPart.toLowerCase();
  if (SPECIAL_KEYS[lower]) {
    const spec = SPECIAL_KEYS[lower];
    return {
      modifiers,
      key: spec.key,
      code: spec.code,
      windowsVirtualKeyCode: spec.keyCode,
      text: modifiers === 0 ? spec.text || "" : "",
    };
  }
  if (/^f([1-9]|1[0-2])$/i.test(mainPart)) {
    const n = Number(mainPart.slice(1));
    return {
      modifiers,
      key: `F${n}`,
      code: `F${n}`,
      windowsVirtualKeyCode: 111 + n,
      text: "",
    };
  }
  if (mainPart.length === 1) {
    const upper = mainPart.toUpperCase();
    const isLetter = upper >= "A" && upper <= "Z";
    const isDigit = mainPart >= "0" && mainPart <= "9";
    const code = isLetter ? `Key${upper}` : isDigit ? `Digit${mainPart}` : "";
    const keyCode = isLetter || isDigit ? upper.charCodeAt(0) : mainPart.charCodeAt(0);
    const printable = (modifiers & (1 | 2 | 4)) === 0;
    return {
      modifiers,
      key: mainPart,
      code,
      windowsVirtualKeyCode: keyCode,
      text: printable ? mainPart : "",
    };
  }
  return {
    modifiers,
    key: mainPart,
    code: mainPart,
    windowsVirtualKeyCode: 0,
    text: "",
  };
}

export function findBrowserBinary(env = process.env) {
  const explicit = env.STOMP_MCP_BROWSER;
  if (explicit) {
    try {
      fs.accessSync(explicit, fs.constants.X_OK);
      return explicit;
    } catch {}
  }
  const fixedCandidates = [
    "/usr/local/bin/brave-browser",
    "/usr/bin/brave-browser",
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
  ];
  for (const candidate of fixedCandidates) {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  const names = ["brave-browser", "google-chrome-stable", "google-chrome", "chromium", "chromium-browser"];
  const pathDirs = (env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of pathDirs) {
    for (const name of names) {
      const candidate = path.join(dir, name);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {}
    }
  }
  return null;
}

function formatRemoteObject(arg) {
  if (!arg || typeof arg !== "object") return String(arg);
  if ("value" in arg && arg.value !== undefined) {
    return typeof arg.value === "string" ? arg.value : JSON.stringify(arg.value);
  }
  if (arg.description) return arg.description;
  if (arg.unserializableValue) return arg.unserializableValue;
  return `[${arg.type || "unknown"}]`;
}

function isVdomWorkerEntry(text, url) {
  return /\[vdomWorker\]|vdomWorker/i.test(String(text || "")) || /vdomWorker/i.test(String(url || ""));
}

function tagConsoleEntry(entry) {
  const vdom = isVdomWorkerEntry(entry.text, entry.url);
  if (!vdom) return entry;
  const text = /^\[vdomWorker\]/i.test(entry.text) ? entry.text : `[vdomWorker] ${entry.text}`;
  return { ...entry, tag: "vdomWorker", vdomWorker: true, text };
}

function pushBounded(arr, item, max = MAX_LOG_ENTRIES) {
  arr.push(item);
  if (arr.length > max) {
    arr.splice(0, arr.length - max);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export class StompBrowserPool {
  constructor(opts = {}) {
    this.browserBin = opts.browserBin || null;
    this.screenshotDir = opts.screenshotDir || DEFAULT_SCREENSHOT_DIR;
    this.accountProxyBase = opts.accountProxyBase || DEFAULT_ACCOUNT_PROXY_BASE;
    this.browserHandles = new Map();
    this._defaultHandle = this._createHandleState({
      key: "default",
      attached: false,
      cdpEndpoint: null,
      userDataDir: null,
      headful: false,
    });
    this.browserHandles.set("default", this._defaultHandle);
    this.child = null;
    this.userDataDir = null;
    this.ws = null;
    this.wsUrl = null;
    this.wsOrigin = null;
    this._launchPromise = null;
    this._nextId = 1;
    this._pending = this._defaultHandle.pending;
    this.sessions = new Map();
    this._closing = false;
  }

  _createHandleState(spec) {
    return {
      key: spec.key,
      attached: Boolean(spec.attached),
      cdpEndpoint: spec.cdpEndpoint || null,
      userDataDir: spec.userDataDir || null,
      headful: Boolean(spec.headful),
      activeUserDataDir: null,
      tempUserDataDir: false,
      child: null,
      ws: null,
      wsUrl: null,
      wsOrigin: null,
      launchPromise: null,
      nextId: 1,
      pending: new Map(),
      closing: false,
    };
  }

  _syncDefaultHandleProps() {
    const h = this._defaultHandle;
    this.child = h.child;
    this.userDataDir = h.activeUserDataDir;
    this.ws = h.ws;
    this.wsUrl = h.wsUrl;
    this.wsOrigin = h.wsOrigin;
    this._launchPromise = h.launchPromise;
  }

  _resolveHandleSpec(args = {}) {
    const cdpEndpoint = typeof args.cdpEndpoint === "string" ? args.cdpEndpoint.trim() : "";
    if (cdpEndpoint) {
      return {
        key: `cdp:${cdpEndpoint}`,
        attached: true,
        cdpEndpoint,
        userDataDir: null,
        headful: false,
      };
    }
    const rawUserDataDir = typeof args.userDataDir === "string" ? args.userDataDir.trim() : "";
    const headful = Boolean(args.headful);
    if (rawUserDataDir || headful) {
      const resolvedDir = rawUserDataDir ? path.resolve(rawUserDataDir) : null;
      return {
        key: `profile:${resolvedDir || "temp"}:${headful ? "headful" : "headless"}`,
        attached: false,
        cdpEndpoint: null,
        userDataDir: resolvedDir,
        headful,
      };
    }
    return {
      key: "default",
      attached: false,
      cdpEndpoint: null,
      userDataDir: null,
      headful: false,
    };
  }

  _getOrCreateHandle(spec) {
    let handle = this.browserHandles.get(spec.key);
    if (!handle) {
      handle = this._createHandleState(spec);
      this.browserHandles.set(spec.key, handle);
    }
    return handle;
  }

  _cleanupHandleState(handle, reason) {
    const err = new Error(reason || "Browser disconnected");
    for (const pending of handle.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    handle.pending.clear();
    for (const [sid, sess] of [...this.sessions.entries()]) {
      if (sess.handle !== handle) continue;
      this._rejectSessionPending(sess, err);
      try {
        sess.ws?.close();
      } catch {}
      this.sessions.delete(sid);
    }
    handle.ws = null;
    handle.wsUrl = null;
    handle.wsOrigin = null;
    handle.child = null;
    if (handle.activeUserDataDir && handle.tempUserDataDir) {
      const dir = handle.activeUserDataDir;
      handle.activeUserDataDir = null;
      handle.tempUserDataDir = false;
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
    } else {
      handle.activeUserDataDir = null;
      handle.tempUserDataDir = false;
    }
    if (handle === this._defaultHandle) {
      this._syncDefaultHandleProps();
    }
  }

  _cleanupBrowserState(reason) {
    this._cleanupHandleState(this._defaultHandle, reason);
  }

  _rejectSessionPending(sess, err) {
    for (const pending of sess.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(err);
    }
    sess.pending.clear();
    for (const w of sess.loadWaiters) {
      clearTimeout(w.timer);
      w.reject(err);
    }
    sess.loadWaiters.clear();
  }

  async ensureBrowser() {
    return this.ensureBrowserHandle(this._defaultHandle);
  }

  async ensureBrowserHandle(handle = this._defaultHandle) {
    const isAlive = handle.attached
      ? Boolean(handle.ws && handle.ws.readyState === WebSocket.OPEN)
      : Boolean(handle.ws && handle.ws.readyState === WebSocket.OPEN && handle.child && handle.child.exitCode === null);
    if (isAlive) {
      return handle;
    }
    if (handle.launchPromise) {
      return handle.launchPromise;
    }
    const starter = handle.attached ? () => this._connectAttachedBrowser(handle) : () => this._launchBrowser(handle);
    handle.launchPromise = starter()
      .then(() => handle)
      .finally(() => {
        handle.launchPromise = null;
        if (handle === this._defaultHandle) {
          this._syncDefaultHandleProps();
        }
      });
    if (handle === this._defaultHandle) {
      this._syncDefaultHandleProps();
    }
    return handle.launchPromise;
  }

  async _resolveCdpWebSocketUrl(endpoint, fetchFn = globalThis.fetch) {
    const trimmed = String(endpoint || "").trim();
    if (!trimmed) throw new Error("cdpEndpoint is required");
    if (/^wss?:\/\//i.test(trimmed)) {
      return trimmed;
    }
    const base = trimmed.replace(/\/+$/, "");
    const versionUrl = base.endsWith("/json/version") ? base : `${base}/json/version`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10000);
    try {
      const resp = await fetchFn(versionUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      if (!resp.ok) {
        throw new Error(`CDP endpoint ${versionUrl} returned HTTP ${resp.status}`);
      }
      const data = await resp.json();
      const wsUrl = String(data?.webSocketDebuggerUrl || "").trim();
      if (!wsUrl) {
        throw new Error(`CDP endpoint ${versionUrl} did not return webSocketDebuggerUrl`);
      }
      return wsUrl;
    } finally {
      clearTimeout(timer);
    }
  }

  async _connectAttachedBrowser(handle) {
    handle.closing = false;
    const wsUrl = await this._resolveCdpWebSocketUrl(handle.cdpEndpoint);
    handle.wsUrl = wsUrl;
    handle.wsOrigin = new URL(wsUrl).origin;
    const ws = await this._openWebSocket(wsUrl);
    handle.ws = ws;
    ws.addEventListener("message", (ev) => {
      this._onBrowserMessage(ev.data, handle);
    });
    ws.addEventListener("close", () => {
      if (!this._closing && !handle.closing && handle.ws === ws) {
        this._cleanupHandleState(handle, "Attached DevTools WebSocket closed unexpectedly");
      }
    });
  }

  async _launchBrowser(handle = this._defaultHandle) {
    this._closing = false;
    handle.closing = false;
    const bin = this.browserBin || findBrowserBinary();
    if (!bin) {
      throw new Error(
        "No headless Chromium/Brave binary found. Set STOMP_MCP_BROWSER or install brave-browser/google-chrome/chromium."
      );
    }
    this.browserBin = bin;
    let userDataDir;
    if (handle.userDataDir) {
      userDataDir = handle.userDataDir;
      fs.mkdirSync(userDataDir, { recursive: true });
      handle.tempUserDataDir = false;
    } else {
      userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "stomp-mcp-profile-"));
      handle.tempUserDataDir = true;
    }
    handle.activeUserDataDir = userDataDir;

    const args = [];
    if (!handle.headful) {
      args.push("--headless=new");
    }
    args.push(
      "--no-sandbox",
      "--disable-gpu-sandbox",
      "--disable-dev-shm-usage",
      "--disable-background-networking",
      "--disable-component-update",
      "--password-store=basic",
      "--use-mock-keychain",
      "--disable-background-timer-throttling",
      "--disable-backgrounding-occluded-windows",
      "--disable-renderer-backgrounding",
      "--disable-default-apps",
      "--disable-extensions",
      "--disable-sync",
      "--no-first-run",
      "--mute-audio",
      "--remote-debugging-port=0",
      `--user-data-dir=${userDataDir}`,
      "about:blank"
    );

    const spawnEnv = handle.headful ? { ...process.env } : { ...process.env, DBUS_SESSION_BUS_ADDRESS: "" };
    const child = spawn(bin, args, {
      stdio: ["ignore", "ignore", "pipe"],
      detached: process.platform !== "win32",
      env: spawnEnv,
    });
    handle.child = child;
    if (handle === this._defaultHandle) {
      this._syncDefaultHandleProps();
    }

    const wsUrl = await new Promise((resolve, reject) => {
      let stderrBuf = "";
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try {
          child.kill("SIGKILL");
        } catch {}
        reject(new Error(`Timed out waiting for DevTools endpoint from ${bin}. stderr: ${stderrBuf.slice(-400)}`));
      }, 15000);

      child.stderr.on("data", (chunk) => {
        const text = chunk.toString("utf8");
        stderrBuf += text;
        if (stderrBuf.length > 8192) stderrBuf = stderrBuf.slice(-4096);
        const match = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
        if (match && !settled) {
          settled = true;
          clearTimeout(timer);
          resolve(match[1]);
        }
      });

      child.on("error", (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(err);
      });

      child.on("exit", (code, signal) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(new Error(`Browser exited early (code=${code}, signal=${signal}): ${stderrBuf.slice(-400)}`));
        } else if (!this._closing && !handle.closing && handle.child === child) {
          this._cleanupHandleState(handle, `Browser exited unexpectedly (code=${code}, signal=${signal})`);
        }
      });
    });

    handle.wsUrl = wsUrl;
    handle.wsOrigin = new URL(wsUrl).origin;
    const ws = await this._openWebSocket(wsUrl);
    handle.ws = ws;
    if (handle === this._defaultHandle) {
      this._syncDefaultHandleProps();
    }
    ws.addEventListener("message", (ev) => {
      this._onBrowserMessage(ev.data, handle);
    });
    ws.addEventListener("close", () => {
      if (!this._closing && !handle.closing && handle.ws === ws) {
        this._cleanupHandleState(handle, "DevTools WebSocket closed unexpectedly");
      }
    });
  }

  _openWebSocket(url) {
    const ws = new WebSocket(url);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`Timed out connecting to DevTools WebSocket: ${url}`)), 10000);
      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve(ws);
        },
        { once: true }
      );
      ws.addEventListener(
        "error",
        (ev) => {
          clearTimeout(timer);
          reject(new Error(`DevTools WebSocket error: ${ev?.message || "connection failed"}`));
        },
        { once: true }
      );
    });
  }

  _onBrowserMessage(rawData, handle = this._defaultHandle) {
    let msg;
    try {
      msg = JSON.parse(typeof rawData === "string" ? rawData : Buffer.from(rawData).toString("utf8"));
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const pending = handle.pending.get(msg.id);
      if (pending) {
        handle.pending.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) {
          pending.reject(new Error(`CDP ${pending.method} error: ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          pending.resolve(msg.result || {});
        }
      }
    }
  }

  _onSessionMessage(session, rawData) {
    const str = typeof rawData === "string" ? rawData : Buffer.from(rawData).toString("utf8");
    // High-throughput WebSocket pages (wisp.baby speed test, Wisp relays) emit thousands of
    // base64-encoded webSocketFrame* events per second when Network is enabled, which stalls
    // the tab's CDP socket. Fast-skip them and auto-shed Network tracking on that tab once
    // frame volume spikes (re-enabled automatically on the next navigation).
    if (str.startsWith('{"method":"Network.webSocketFrame')) {
      session.wsFrameEvents = (session.wsFrameEvents || 0) + 1;
      if (session.wsFrameEvents === 64 && session.networkEnabled) {
        session.networkEnabled = false;
        void this.cdpSend("Network.disable", {}, session, 5000).catch(() => {});
      }
      return;
    }
    if (str.startsWith('{"method":"Network.dataReceived"')) {
      return;
    }
    let msg;
    try {
      msg = JSON.parse(str);
    } catch {
      return;
    }
    if (msg.id !== undefined) {
      const pending = session.pending.get(msg.id);
      if (pending) {
        session.pending.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.error) {
          pending.reject(new Error(`CDP ${pending.method} error: ${msg.error.message || JSON.stringify(msg.error)}`));
        } else {
          pending.resolve(msg.result || {});
        }
      }
      return;
    }
    if (msg.method) {
      this._handleSessionEvent(session, msg.method, msg.params || {});
    }
  }

  _handleSessionEvent(session, method, params) {
    if (method === "Page.loadEventFired") {
      for (const waiter of [...session.loadWaiters]) {
        if (waiter.event === "load") {
          session.loadWaiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve();
        }
      }
      return;
    }

    if (method === "Page.domContentEventFired") {
      for (const waiter of [...session.loadWaiters]) {
        if (waiter.event === "domcontentloaded") {
          session.loadWaiters.delete(waiter);
          clearTimeout(waiter.timer);
          waiter.resolve();
        }
      }
      return;
    }

    if (method === "Page.frameNavigated" && params.frame && !params.frame.parentId) {
      session.url = params.frame.url || session.url;
      return;
    }

    if (method === "Runtime.consoleAPICalled") {
      const text = (params.args || []).map(formatRemoteObject).join(" ");
      const frame = params.stackTrace?.callFrames?.[0];
      pushBounded(
        session.consoleLogs,
        tagConsoleEntry({
          ts: Date.now(),
          source: "console",
          level: params.type || "log",
          text,
          url: frame?.url || "",
          line: frame?.lineNumber ?? null,
        })
      );
      return;
    }

    if (method === "Runtime.exceptionThrown") {
      const details = params.exceptionDetails || {};
      const text = details.exception?.description || details.text || "Uncaught exception";
      pushBounded(
        session.consoleLogs,
        tagConsoleEntry({
          ts: Date.now(),
          source: "exception",
          level: "error",
          text,
          url: details.url || "",
          line: details.lineNumber ?? null,
        })
      );
      return;
    }

    if (method === "Log.entryAdded" && params.entry) {
      const e = params.entry;
      pushBounded(
        session.consoleLogs,
        tagConsoleEntry({
          ts: Date.now(),
          source: e.source || "browser",
          level: e.level || "info",
          text: e.text || "",
          url: e.url || "",
          line: e.lineNumber ?? null,
        })
      );
      return;
    }

    if (method === "Network.requestWillBeSent") {
      const reqId = params.requestId;
      session.inflightRequests.add(reqId);
      const entry = {
        requestId: reqId,
        url: params.request?.url || "",
        method: params.request?.method || "GET",
        resourceType: params.type || "Other",
        status: null,
        statusText: "",
        mimeType: "",
        startTs: params.timestamp || 0,
        durationMs: null,
        encodedDataLength: 0,
        failed: false,
        errorText: null,
      };
      session.networkMap.set(reqId, entry);
      pushBounded(session.networkLog, entry);
      return;
    }

    if (method === "Network.responseReceived") {
      const entry = session.networkMap.get(params.requestId);
      if (entry && params.response) {
        entry.status = params.response.status ?? null;
        entry.statusText = params.response.statusText || "";
        entry.mimeType = params.response.mimeType || "";
      }
      return;
    }

    if (method === "Network.loadingFinished") {
      session.inflightRequests.delete(params.requestId);
      const entry = session.networkMap.get(params.requestId);
      if (entry) {
        if (entry.startTs && params.timestamp) {
          entry.durationMs = Math.round((params.timestamp - entry.startTs) * 1000 * 100) / 100;
        }
        entry.encodedDataLength = params.encodedDataLength || 0;
      }
      return;
    }

    if (method === "Network.loadingFailed") {
      session.inflightRequests.delete(params.requestId);
      const entry = session.networkMap.get(params.requestId);
      if (entry) {
        entry.failed = true;
        entry.errorText = params.errorText || "Network error";
        if (entry.startTs && params.timestamp) {
          entry.durationMs = Math.round((params.timestamp - entry.startTs) * 1000 * 100) / 100;
        }
      }
    }
  }

  async cdpSend(method, params = {}, session = null, timeoutMs = 30000, handle = null) {
    const targetHandle = session?.handle || handle || this._defaultHandle;
    await this.ensureBrowserHandle(targetHandle);
    if (session) {
      if (!session.ws || session.ws.readyState !== WebSocket.OPEN) {
        throw new Error(`Session ${session.id} DevTools WebSocket is not open`);
      }
      const id = session.nextId++;
      return new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          session.pending.delete(id);
          reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
        }, timeoutMs);
        session.pending.set(id, { resolve, reject, timer, method });
        try {
          session.ws.send(JSON.stringify({ id, method, params }));
        } catch (err) {
          session.pending.delete(id);
          clearTimeout(timer);
          reject(err);
        }
      });
    }
    if (!targetHandle.ws || targetHandle.ws.readyState !== WebSocket.OPEN) {
      throw new Error("DevTools WebSocket is not open");
    }
    const id = targetHandle.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        targetHandle.pending.delete(id);
        reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      targetHandle.pending.set(id, { resolve, reject, timer, method });
      try {
        targetHandle.ws.send(JSON.stringify({ id, method, params }));
      } catch (err) {
        targetHandle.pending.delete(id);
        clearTimeout(timer);
        reject(err);
      }
    });
  }

  _requireSession(id) {
    const sid = String(id || "").trim();
    if (!sid) throw new Error("id is required");
    const session = this.sessions.get(sid);
    if (!session) throw new Error(`Unknown session: ${sid}`);
    return session;
  }

  _waitForLoadEvent(session, event, timeoutMs) {
    return new Promise((resolve, reject) => {
      const waiter = {
        event,
        resolve,
        reject,
        timer: setTimeout(() => {
          session.loadWaiters.delete(waiter);
          reject(new Error(`Timed out waiting for ${event} after ${timeoutMs}ms`));
        }, timeoutMs),
      };
      session.loadWaiters.add(waiter);
    });
  }

  async _waitNetworkIdle(session, idleMs = 400, timeoutMs = 10000, maxInflight = 0) {
    const start = Date.now();
    let quietSince = session.inflightRequests.size <= maxInflight ? Date.now() : null;
    while (Date.now() - start < timeoutMs) {
      if (session.inflightRequests.size <= maxInflight) {
        if (quietSince === null) quietSince = Date.now();
        if (Date.now() - quietSince >= idleMs) {
          return { idle: true, elapsedMs: Date.now() - start, inflight: session.inflightRequests.size };
        }
      } else {
        quietSince = null;
      }
      await sleep(50);
    }
    return { idle: false, elapsedMs: Date.now() - start, inflight: session.inflightRequests.size };
  }

  async _refreshPageMeta(session) {
    try {
      const res = await this.cdpSend(
        "Runtime.evaluate",
        {
          expression: "({ url: location.href, title: document.title || '' })",
          returnByValue: true,
        },
        session,
        5000
      );
      if (res?.result?.value) {
        session.url = res.result.value.url || session.url;
        session.title = res.result.value.title ?? session.title;
      }
    } catch {}
  }

  async _navigateSession(session, targetUrl, waitUntil = "load", timeoutMs = 30000) {
    const t0 = Date.now();
    if (!session.networkEnabled) {
      session.networkEnabled = true;
      session.wsFrameEvents = 0;
      await this.cdpSend(
        "Network.enable",
        { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 0 },
        session
      );
    }
    let loadPromise = null;
    if (waitUntil === "load" || waitUntil === "networkidle") {
      loadPromise = this._waitForLoadEvent(session, "load", timeoutMs);
    } else if (waitUntil === "domcontentloaded") {
      loadPromise = this._waitForLoadEvent(session, "domcontentloaded", timeoutMs);
    }

    const navRes = await this.cdpSend("Page.navigate", { url: targetUrl }, session, timeoutMs);
    if (navRes.errorText) {
      if (loadPromise) loadPromise.catch(() => {});
      throw new Error(`Navigation failed: ${navRes.errorText}`);
    }

    if (loadPromise) {
      await loadPromise;
    }
    if (waitUntil === "networkidle") {
      const remaining = Math.max(500, timeoutMs - (Date.now() - t0));
      await this._waitNetworkIdle(session, 400, remaining, 0);
    }

    await this._refreshPageMeta(session);
    return {
      id: session.id,
      url: session.url,
      title: session.title,
      loadMs: Date.now() - t0,
    };
  }

  async open(args = {}) {
    const spec = this._resolveHandleSpec(args);
    const handle = this._getOrCreateHandle(spec);
    await this.ensureBrowserHandle(handle);
    const id = String(args.id || `s-${crypto.randomBytes(3).toString("hex")}`).trim();
    const explicitSize = Number(args.width) > 0 || Number(args.height) > 0;
    const width = Number(args.width) > 0 ? Math.round(Number(args.width)) : 1280;
    const height = Number(args.height) > 0 ? Math.round(Number(args.height)) : 800;
    const waitUntil = args.waitUntil || "load";
    const timeoutMs = Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : 30000;
    const targetUrl = resolveTargetUrl(args.url, Boolean(args.viaStomp));

    let session = this.sessions.get(id);
    if (!session) {
      let browserContextId = null;
      const browserProxy = typeof args.browserProxy === "string" ? args.browserProxy.trim() : "";
      if (browserProxy) {
        const ctxParams = { disposeOnDetach: true, proxyServer: browserProxy };
        if (typeof args.browserProxyBypassList === "string" && args.browserProxyBypassList.trim()) {
          ctxParams.proxyBypassList = args.browserProxyBypassList.trim();
        }
        const ctxRes = await this.cdpSend("Target.createBrowserContext", ctxParams, null, 30000, handle);
        browserContextId = ctxRes.browserContextId || null;
      }
      const createParams = { url: "about:blank" };
      if (browserContextId) createParams.browserContextId = browserContextId;
      const { targetId } = await this.cdpSend("Target.createTarget", createParams, null, 30000, handle);
      const pageWs = await this._openWebSocket(`${handle.wsOrigin}/devtools/page/${targetId}`);
      session = {
        id,
        handle,
        attached: handle.attached,
        cdpEndpoint: handle.cdpEndpoint,
        userDataDir: handle.userDataDir,
        headful: handle.headful,
        targetId,
        browserContextId,
        browserProxy: browserProxy || null,
        ws: pageWs,
        nextId: 1,
        pending: new Map(),
        width,
        height,
        url: "about:blank",
        title: "",
        createdAt: Date.now(),
        consoleLogs: [],
        networkLog: [],
        networkMap: new Map(),
        inflightRequests: new Set(),
        loadWaiters: new Set(),
        networkEnabled: true,
        wsFrameEvents: 0,
      };
      pageWs.addEventListener("message", (ev) => {
        this._onSessionMessage(session, ev.data);
      });
      pageWs.addEventListener("close", () => {
        this._rejectSessionPending(session, new Error(`Session ${id} closed`));
        if (this.sessions.get(id) === session) {
          this.sessions.delete(id);
        }
      });
      this.sessions.set(id, session);

      await Promise.all([
        this.cdpSend("Page.enable", {}, session),
        this.cdpSend("Runtime.enable", {}, session),
        this.cdpSend(
          "Network.enable",
          { maxTotalBufferSize: 0, maxResourceBufferSize: 0, maxPostDataSize: 0 },
          session
        ),
        this.cdpSend("Log.enable", {}, session),
      ]);
      await this.cdpSend(
        "Page.addScriptToEvaluateOnNewDocument",
        { source: STOMP_MCP_CLOSED_SHADOW_SCRIPT },
        session
      );
    }

    if (args.stompSettings && typeof args.stompSettings === "object") {
      const seedScript = buildStompSettingsSeedScript(args.stompSettings);
      if (seedScript) {
        await this.cdpSend("Page.addScriptToEvaluateOnNewDocument", { source: seedScript }, session);
      }
    }

    session.width = width;
    session.height = height;
    if ((!session.attached && !session.headful) || explicitSize) {
      await this.cdpSend(
        "Emulation.setDeviceMetricsOverride",
        { width, height, deviceScaleFactor: 1, mobile: false },
        session
      );
    }

    if (args.headers && typeof args.headers === "object") {
      await this.cdpSend("Network.setExtraHTTPHeaders", { headers: args.headers }, session);
    }

    const nav = await this._navigateSession(session, targetUrl, waitUntil, timeoutMs);
    let settingsResult = null;
    if (args.stompSettings && typeof args.stompSettings === "object") {
      const evalRes = await this.cdpSend(
        "Runtime.evaluate",
        { expression: buildStompSettingsApplyScript(args.stompSettings), returnByValue: true },
        session
      );
      settingsResult = evalRes?.result?.value ?? null;
    }
    return {
      ...nav,
      width: session.width,
      height: session.height,
      ...(session.attached ? { attached: true, cdpEndpoint: session.cdpEndpoint } : {}),
      ...(session.userDataDir ? { userDataDir: session.userDataDir } : {}),
      ...(session.headful ? { headful: true } : {}),
      ...(session.browserProxy ? { browserProxy: session.browserProxy } : {}),
      ...(settingsResult ? { settings: settingsResult } : {}),
    };
  }

  async navigate(args = {}) {
    const session = this._requireSession(args.id);
    const targetUrl = resolveTargetUrl(args.url, Boolean(args.viaStomp));
    const waitUntil = args.waitUntil || "load";
    const timeoutMs = Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : 30000;
    if (args.stompSettings && typeof args.stompSettings === "object") {
      const seedScript = buildStompSettingsSeedScript(args.stompSettings);
      if (seedScript) {
        await this.cdpSend("Page.addScriptToEvaluateOnNewDocument", { source: seedScript }, session);
      }
    }
    const nav = await this._navigateSession(session, targetUrl, waitUntil, timeoutMs);
    if (args.stompSettings && typeof args.stompSettings === "object") {
      const evalRes = await this.cdpSend(
        "Runtime.evaluate",
        { expression: buildStompSettingsApplyScript(args.stompSettings), returnByValue: true },
        session
      );
      return { ...nav, settings: evalRes?.result?.value ?? null };
    }
    return nav;
  }

  async settings(args = {}) {
    const session = this._requireSession(args.id);
    const next = args.settings && typeof args.settings === "object" ? args.settings : {};
    const shouldSeed = Object.keys(next).length > 0;
    if (shouldSeed) {
      const seedScript = buildStompSettingsSeedScript(next);
      if (seedScript) {
        await this.cdpSend("Page.addScriptToEvaluateOnNewDocument", { source: seedScript }, session);
      }
    }
    const evalRes = await this.cdpSend(
      "Runtime.evaluate",
      { expression: buildStompSettingsApplyScript(next), returnByValue: true },
      session
    );
    const needsReload =
      Object.prototype.hasOwnProperty.call(next, "proxy") ||
      Object.prototype.hasOwnProperty.call(next, "noDialing");
    const doReload = typeof args.reload === "boolean" ? args.reload : needsReload;
    if (doReload) {
      await this.cdpSend("Page.reload", { ignoreCache: false }, session);
      await this._waitForLoadEvent(session, "load", 20000).catch(() => {});
      await this._refreshPageMeta(session);
      const afterRes = await this.cdpSend(
        "Runtime.evaluate",
        { expression: buildStompSettingsApplyScript({}), returnByValue: true },
        session
      );
      return { reloaded: true, ...(afterRes?.result?.value ?? evalRes?.result?.value ?? {}) };
    }
    return { reloaded: false, ...(evalRes?.result?.value ?? {}) };
  }

  async _capturePngBuffer(session, { fullPage = false, selector = null } = {}) {
    const params = { format: "png" };
    if (selector) {
      const boxRes = await this.cdpSend(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return null;
            el.scrollIntoView({ block: 'center', inline: 'center' });
            const r = el.getBoundingClientRect();
            return { x: r.x + window.scrollX, y: r.y + window.scrollY, width: r.width, height: r.height };
          })()`,
          returnByValue: true,
        },
        session
      );
      const box = boxRes?.result?.value;
      if (!box || box.width <= 0 || box.height <= 0) {
        throw new Error(`Selector not found or has zero size: ${selector}`);
      }
      params.clip = { x: box.x, y: box.y, width: box.width, height: box.height, scale: 1 };
      params.captureBeyondViewport = true;
    } else if (fullPage) {
      const metrics = await this.cdpSend("Page.getLayoutMetrics", {}, session);
      const content = metrics.cssContentSize || metrics.contentSize;
      if (content && content.width > 0 && content.height > 0) {
        params.clip = { x: 0, y: 0, width: content.width, height: content.height, scale: 1 };
        params.captureBeyondViewport = true;
      }
    }
    const shot = await this.cdpSend("Page.captureScreenshot", params, session);
    return { base64: shot.data, buffer: Buffer.from(shot.data, "base64") };
  }

  async screenshot(args = {}) {
    const t0 = Date.now();
    const session = this._requireSession(args.id);
    const { base64, buffer } = await this._capturePngBuffer(session, {
      fullPage: Boolean(args.fullPage),
      selector: args.selector || null,
    });
    const safeId = session.id.replace(/[^a-zA-Z0-9._-]/g, "_");
    const outPath = args.path
      ? path.resolve(String(args.path))
      : path.join(this.screenshotDir, `${safeId}-${Date.now()}.png`);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, buffer);
    await this._refreshPageMeta(session);
    const dims = parsePngDimensions(buffer);
    return {
      meta: {
        id: session.id,
        path: outPath,
        width: dims.width,
        height: dims.height,
        bytes: buffer.length,
        url: session.url,
        title: session.title,
        durationMs: Date.now() - t0,
      },
      imageBase64: args.includeImage === false ? null : base64,
    };
  }

  async domSnapshot(args = {}) {
    const session = this._requireSession(args.id);
    const maxElements = Number(args.maxElements) > 0 ? Math.min(500, Number(args.maxElements)) : 150;
    const maxTextChars = Number(args.maxTextChars) > 0 ? Math.min(30000, Number(args.maxTextChars)) : 4000;
    const scopeSel = args.selector ? JSON.stringify(String(args.selector)) : "null";

    const res = await this.cdpSend(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const scopeSel = ${scopeSel};
          const root = scopeSel ? document.querySelector(scopeSel) : document.body;
          if (!root) return { error: 'Scope selector not found: ' + scopeSel };

          const isVisible = (el) => {
            const style = window.getComputedStyle(el);
            if (!style || style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
            const r = el.getBoundingClientRect();
            return r.width > 0 && r.height > 0;
          };

          const buildSelector = (el) => {
            if (el.id) return '#' + CSS.escape(el.id);
            const parts = [];
            let cur = el;
            while (cur && cur.nodeType === 1 && parts.length < 4) {
              let seg = cur.tagName.toLowerCase();
              if (cur.id) {
                parts.unshift('#' + CSS.escape(cur.id));
                break;
              }
              const name = cur.getAttribute('name');
              if (name) {
                seg += '[name="' + name.replace(/"/g, '\\\\"') + '"]';
                parts.unshift(seg);
                break;
              }
              const parent = cur.parentElement;
              if (parent) {
                const siblings = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
                if (siblings.length > 1) {
                  seg += ':nth-of-type(' + (siblings.indexOf(cur) + 1) + ')';
                }
              }
              parts.unshift(seg);
              cur = parent;
            }
            return parts.join(' > ');
          };

          const headings = [];
          for (const h of root.querySelectorAll('h1,h2,h3,h4,h5,h6')) {
            if (!isVisible(h)) continue;
            const text = (h.innerText || '').trim().replace(/\\s+/g, ' ').slice(0, 160);
            if (!text) continue;
            const r = h.getBoundingClientRect();
            headings.push({
              tag: h.tagName.toLowerCase(),
              text,
              rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
            });
            if (headings.length >= 40) break;
          }

          const interactiveSel = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="textbox"],[tabindex]:not([tabindex="-1"])';
          const interactive = [];
          for (const el of root.querySelectorAll(interactiveSel)) {
            if (!isVisible(el)) continue;
            const r = el.getBoundingClientRect();
            const text = (el.innerText || el.getAttribute('aria-label') || el.getAttribute('title') || '')
              .trim()
              .replace(/\\s+/g, ' ')
              .slice(0, 120);
            const item = {
              tag: el.tagName.toLowerCase(),
              selector: buildSelector(el),
              rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
            };
            if (el.getAttribute('role')) item.role = el.getAttribute('role');
            if (el.type) item.type = el.type;
            if (text) item.text = text;
            if (el.id) item.id = el.id;
            if (el.getAttribute('name')) item.name = el.getAttribute('name');
            if (el.placeholder) item.placeholder = el.placeholder;
            if (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') {
              item.value = el.type === 'password' ? '***' : String(el.value || '').slice(0, 80);
            }
            if (el.tagName === 'A' && el.href) item.href = el.href;
            if (el.disabled) item.disabled = true;
            interactive.push(item);
            if (interactive.length >= ${maxElements}) break;
          }

          const visibleText = (root.innerText || '')
            .replace(/\\r/g, '')
            .replace(/[ \\t]+/g, ' ')
            .replace(/\\n{3,}/g, '\\n\\n')
            .trim()
            .slice(0, ${maxTextChars});

          return {
            url: location.href,
            title: document.title || '',
            viewport: {
              width: window.innerWidth,
              height: window.innerHeight,
              scrollX: Math.round(window.scrollX),
              scrollY: Math.round(window.scrollY),
              scrollWidth: document.documentElement.scrollWidth,
              scrollHeight: document.documentElement.scrollHeight,
            },
            headings,
            interactiveCount: interactive.length,
            interactive,
            visibleText,
          };
        })()`,
        returnByValue: true,
      },
      session
    );
    const val = res?.result?.value;
    if (val?.error) throw new Error(val.error);
    return val;
  }

  async click(args = {}) {
    const session = this._requireSession(args.id);
    let x = Number(args.x);
    let y = Number(args.y);
    const selector = args.selector ? String(args.selector) : null;
    if (selector) {
      const ptRes = await this.cdpSend(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return null;
            el.scrollIntoView({ block: 'center', inline: 'center' });
            const r = el.getBoundingClientRect();
            return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
          })()`,
          returnByValue: true,
        },
        session
      );
      const pt = ptRes?.result?.value;
      if (!pt) throw new Error(`Element not found: ${selector}`);
      x = pt.x;
      y = pt.y;
    }
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      throw new Error("Provide either selector or numeric x and y coordinates");
    }
    const button = args.button || "left";
    const clickCount = Number(args.clickCount) > 0 ? Math.round(Number(args.clickCount)) : 1;
    await this.cdpSend("Input.dispatchMouseEvent", { type: "mouseMoved", x, y }, session);
    await this.cdpSend(
      "Input.dispatchMouseEvent",
      { type: "mousePressed", x, y, button, clickCount },
      session
    );
    await this.cdpSend(
      "Input.dispatchMouseEvent",
      { type: "mouseReleased", x, y, button, clickCount },
      session
    );
    return { clicked: true, x: Math.round(x), y: Math.round(y), selector };
  }

  async type(args = {}) {
    const session = this._requireSession(args.id);
    const text = String(args.text ?? "");
    const selector = args.selector ? String(args.selector) : null;
    if (selector) {
      const focusRes = await this.cdpSend(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const el = document.querySelector(${JSON.stringify(selector)});
            if (!el) return false;
            el.scrollIntoView({ block: 'center', inline: 'center' });
            el.focus();
            if (${Boolean(args.clear)} && ('value' in el)) {
              el.value = '';
              el.dispatchEvent(new Event('input', { bubbles: true }));
            }
            return true;
          })()`,
          returnByValue: true,
        },
        session
      );
      if (!focusRes?.result?.value) {
        throw new Error(`Element not found: ${selector}`);
      }
    }
    if (text.length > 0) {
      await this.cdpSend("Input.insertText", { text }, session);
    }
    if (args.submit) {
      await this.key({ id: session.id, key: "Enter" });
    }
    return { typed: true, length: text.length, selector, submitted: Boolean(args.submit) };
  }

  async key(args = {}) {
    const session = this._requireSession(args.id);
    const parsed = parseKeyChord(args.key);
    await this.cdpSend(
      "Input.dispatchKeyEvent",
      {
        type: parsed.text ? "keyDown" : "rawKeyDown",
        modifiers: parsed.modifiers,
        key: parsed.key,
        code: parsed.code,
        windowsVirtualKeyCode: parsed.windowsVirtualKeyCode,
        nativeVirtualKeyCode: parsed.windowsVirtualKeyCode,
        ...(parsed.text ? { text: parsed.text, unmodifiedText: parsed.text } : {}),
      },
      session
    );
    await this.cdpSend(
      "Input.dispatchKeyEvent",
      {
        type: "keyUp",
        modifiers: parsed.modifiers,
        key: parsed.key,
        code: parsed.code,
        windowsVirtualKeyCode: parsed.windowsVirtualKeyCode,
        nativeVirtualKeyCode: parsed.windowsVirtualKeyCode,
      },
      session
    );
    return { pressed: true, key: String(args.key) };
  }

  async evalJs(args = {}) {
    const session = this._requireSession(args.id);
    const expression = String(args.expression || "");
    if (!expression.trim()) throw new Error("expression is required");
    const res = await this.cdpSend(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: args.awaitPromise !== false,
        returnByValue: true,
      },
      session
    );
    if (res.exceptionDetails) {
      const msg =
        res.exceptionDetails.exception?.description || res.exceptionDetails.text || "JavaScript evaluation error";
      throw new Error(msg);
    }
    return {
      type: res.result?.type || "undefined",
      value: "value" in (res.result || {}) ? res.result.value : res.result?.description ?? null,
    };
  }

  consoleLogs(args = {}) {
    const session = this._requireSession(args.id);
    const limit = Number(args.limit) > 0 ? Number(args.limit) : 200;
    const level = args.level ? String(args.level).toLowerCase() : null;
    let items = session.consoleLogs;
    if (level) {
      items = items.filter((e) => String(e.level).toLowerCase() === level);
    }
    if (args.onlyVdomWorker) {
      items = items.filter((e) => Boolean(e.vdomWorker));
    }
    const sliced = items.slice(-limit);
    if (args.clear) {
      session.consoleLogs.length = 0;
    }
    return {
      id: session.id,
      count: sliced.length,
      vdomWorkerErrors: sliced.filter((e) => e.vdomWorker && e.level === "error").length,
      entries: sliced,
    };
  }

  networkLog(args = {}) {
    const session = this._requireSession(args.id);
    const limit = Number(args.limit) > 0 ? Number(args.limit) : 200;
    let items = session.networkLog;
    if (args.onlyErrors) {
      items = items.filter((e) => e.failed || (e.status !== null && e.status >= 400));
    }
    const sliced = items.slice(-limit).map(({ startTs: _startTs, ...rest }) => rest);
    if (args.clear) {
      session.networkLog.length = 0;
      session.networkMap.clear();
    }
    return {
      id: session.id,
      count: sliced.length,
      inflight: session.inflightRequests.size,
      entries: sliced,
    };
  }

  async perfProbe(args = {}) {
    const session = this._requireSession(args.id);
    const sampleMs = Math.max(100, Math.min(5000, Number(args.sampleMs) || 500));
    const res = await this.cdpSend(
      "Runtime.evaluate",
      {
        expression: `(async () => {
          const sampleMs = ${sampleMs};
          const frames = [];
          await new Promise((resolve) => {
            const start = performance.now();
            let done = false;
            const finish = () => {
              if (done) return;
              done = true;
              resolve();
            };
            setTimeout(finish, sampleMs + 400);
            const step = (ts) => {
              if (done) return;
              frames.push(ts);
              if (ts - start >= sampleMs) finish();
              else requestAnimationFrame(step);
            };
            requestAnimationFrame(step);
          });
          let fps = 0;
          let avgFrameMs = null;
          if (frames.length >= 2) {
            const span = frames[frames.length - 1] - frames[0];
            if (span > 0) {
              fps = Math.round(((frames.length - 1) * 1000 / span) * 10) / 10;
              avgFrameMs = Math.round((span / (frames.length - 1)) * 100) / 100;
            }
          }

          const navEntry = performance.getEntriesByType('navigation')[0] || null;
          const navigation = navEntry
            ? {
                type: navEntry.type,
                ttfbMs: Math.round((navEntry.responseStart - navEntry.requestStart) * 100) / 100,
                domInteractiveMs: Math.round(navEntry.domInteractive * 100) / 100,
                domContentLoadedMs: Math.round(navEntry.domContentLoadedEventEnd * 100) / 100,
                loadEventMs: Math.round(navEntry.loadEventEnd * 100) / 100,
                transferSize: navEntry.transferSize || 0,
              }
            : null;

          const mem = performance.memory
            ? {
                usedJSHeapMB: Math.round((performance.memory.usedJSHeapSize / 1048576) * 100) / 100,
                totalJSHeapMB: Math.round((performance.memory.totalJSHeapSize / 1048576) * 100) / 100,
                heapLimitMB: Math.round((performance.memory.jsHeapSizeLimit / 1048576) * 100) / 100,
              }
            : null;

          const canvases = Array.from(document.querySelectorAll('canvas')).map((c) => {
            const r = c.getBoundingClientRect();
            return {
              id: c.id || null,
              width: c.width,
              height: c.height,
              cssWidth: Math.round(r.width),
              cssHeight: Math.round(r.height),
            };
          });

          let webgl = { supported: false, renderer: null, version: null };
          try {
            const probe = document.createElement('canvas');
            const gl = probe.getContext('webgl2') || probe.getContext('webgl');
            if (gl) {
              const dbg = gl.getExtension('WEBGL_debug_renderer_info');
              webgl = {
                supported: true,
                version: gl.getParameter(gl.VERSION),
                renderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
              };
            }
          } catch {}

          let webgpu = { supported: Boolean(navigator.gpu), adapterAvailable: false };
          if (navigator.gpu && typeof navigator.gpu.requestAdapter === 'function') {
            try {
              const adapter = await Promise.race([
                navigator.gpu.requestAdapter(),
                new Promise((resolve) => setTimeout(() => resolve(null), 250)),
              ]);
              webgpu.adapterAvailable = Boolean(adapter);
            } catch {}
          }

          return {
            url: location.href,
            sampleMs,
            rafFrames: frames.length,
            fps,
            avgFrameMs,
            domNodeCount: document.getElementsByTagName('*').length,
            jsHeap: mem,
            navigation,
            canvasCount: canvases.length,
            canvases: canvases.slice(0, 20),
            webgl,
            webgpu,
          };
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      session,
      sampleMs + 10000
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || "perf probe failed");
    }
    return res.result?.value;
  }

  async waitIdle(args = {}) {
    const session = this._requireSession(args.id);
    const idleMs = Number(args.idleMs) > 0 ? Number(args.idleMs) : 400;
    const timeoutMs = Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : 10000;
    const maxInflight = Number(args.maxInflight) >= 0 ? Number(args.maxInflight) : 0;
    return this._waitNetworkIdle(session, idleMs, timeoutMs, maxInflight);
  }

  async waitScreenChange(args = {}) {
    const session = this._requireSession(args.id);
    const timeoutMs = Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : 5000;
    const pollMs = Math.max(40, Number(args.pollMs) || 120);
    const selector = args.selector || null;

    const hashShot = async () => {
      const { buffer } = await this._capturePngBuffer(session, { selector });
      return crypto.createHash("sha256").update(buffer).digest("hex");
    };

    const start = Date.now();
    const initialHash = await hashShot();
    let polls = 0;
    while (Date.now() - start < timeoutMs) {
      await sleep(pollMs);
      polls++;
      const nextHash = await hashShot();
      if (nextHash !== initialHash) {
        return { changed: true, elapsedMs: Date.now() - start, polls };
      }
    }
    return { changed: false, elapsedMs: Date.now() - start, polls };
  }

  listSessions() {
    const sessions = [];
    for (const s of this.sessions.values()) {
      sessions.push({
        id: s.id,
        url: s.url,
        title: s.title,
        width: s.width,
        height: s.height,
        createdAt: s.createdAt,
        inflightRequests: s.inflightRequests.size,
        consoleCount: s.consoleLogs.length,
        networkCount: s.networkLog.length,
        ...(s.attached ? { attached: true, cdpEndpoint: s.cdpEndpoint } : {}),
        ...(s.userDataDir ? { userDataDir: s.userDataDir } : {}),
        ...(s.headful ? { headful: true } : {}),
      });
    }
    return {
      browserRunning: Boolean(this.child && this.child.exitCode === null && this.ws?.readyState === WebSocket.OPEN),
      browserPid: this.child?.pid || null,
      browserBin: this.browserBin || findBrowserBinary(),
      sessionCount: sessions.length,
      sessions,
    };
  }

  async close(args = {}) {
    if (args.all) {
      const ids = [...this.sessions.keys()];
      for (const id of ids) {
        await this.close({ id });
      }
      return { closed: ids, remaining: this.sessions.size };
    }
    const session = this._requireSession(args.id);
    const handle = session.handle || this._defaultHandle;
    this.sessions.delete(session.id);
    this._rejectSessionPending(session, new Error("Session closed"));
    try {
      session.ws?.close();
    } catch {}
    try {
      await this.cdpSend("Target.closeTarget", { targetId: session.targetId }, null, 5000, handle);
    } catch {}
    if (session.browserContextId) {
      try {
        await this.cdpSend(
          "Target.disposeBrowserContext",
          { browserContextId: session.browserContextId },
          null,
          5000,
          handle
        );
      } catch {}
    }
    return { closed: [session.id], remaining: this.sessions.size };
  }

  async shadowInspect(args = {}) {
    const session = this._requireSession(args.id);
    const res = await this.cdpSend(
      "Runtime.evaluate",
      {
        expression: `(() => {
          const shadow = window.__pmActiveShadow || window.tab?.shadow || null;
          if (!shadow) {
            const closed = Array.isArray(window.__stompMcpClosedShadows) ? window.__stompMcpClosedShadows : [];
            const pickClosed = () => {
              const live = closed.filter((x) => x && x.host && x.host.isConnected && x.sr);
              const pool = live.length > 0 ? live : closed.filter((x) => x && x.sr);
              if (pool.length === 0) return null;
              return pool
                .map((x, idx) => ({
                  x,
                  score:
                    (x.host?.classList?.contains('frame') ? 10000000 : 0) +
                    (x.sr.childElementCount || 0) * 1000 +
                    (x.sr.textContent || '').length +
                    idx * 0.001,
                }))
                .sort((a, b) => b.score - a.score)[0].x;
            };
            const active = pickClosed();
            if (!active) {
              return {
                found: false,
                pageUrl: location.href,
                hasPmActiveShadow: Boolean(window.__pmActiveShadow),
                hasTabShadow: Boolean(window.tab?.shadow),
                closedShadowCount: 0,
              };
            }
            const host = active.host;
            const sr = active.sr;
            const hr = host?.getBoundingClientRect ? host.getBoundingClientRect() : null;
            const sheets = sr?.adoptedStyleSheets || [];
            const iframes = sr?.querySelectorAll
              ? Array.from(sr.querySelectorAll('iframe')).slice(0, 30).map((f) => {
                  const fr = f.getBoundingClientRect();
                  return {
                    id: f.id || null,
                    name: f.name || null,
                    src: f.getAttribute('src') || null,
                    rect: { x: Math.round(fr.x), y: Math.round(fr.y), width: Math.round(fr.width), height: Math.round(fr.height) },
                  };
                })
              : [];
            return {
              found: true,
              pageUrl: location.href,
              source: 'closedShadow',
              closedShadowCount: closed.length,
              host: host
                ? {
                    tag: host.tagName?.toLowerCase() || null,
                    className: host.className || null,
                    rect: hr ? { x: Math.round(hr.x), y: Math.round(hr.y), width: Math.round(hr.width), height: Math.round(hr.height) } : null,
                  }
                : null,
              adoptedStyleSheetsCount: sheets.length,
              childElementCount: sr?.childElementCount ?? null,
              textLen: (sr?.textContent || '').length,
              iframeCount: iframes.length,
              iframes,
            };
          }
          const rootEl = shadow.viewport?.rootEl || null;
          let rootInfo = null;
          let iframes = [];
          if (rootEl) {
            const r = rootEl.getBoundingClientRect ? rootEl.getBoundingClientRect() : null;
            const cs = rootEl instanceof Element ? window.getComputedStyle(rootEl) : null;
            const sr = rootEl.shadowRoot || (rootEl instanceof ShadowRoot ? rootEl : null);
            const sheets = sr?.adoptedStyleSheets || document.adoptedStyleSheets || [];
            rootInfo = {
              tag: rootEl.tagName ? rootEl.tagName.toLowerCase() : rootEl.nodeName,
              id: rootEl.id || null,
              rect: r ? { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) } : null,
              styles: cs
                ? {
                    display: cs.display,
                    visibility: cs.visibility,
                    position: cs.position,
                    overflow: cs.overflow,
                    backgroundColor: cs.backgroundColor,
                  }
                : null,
              hasShadowRoot: Boolean(sr),
              adoptedStyleSheetsCount: sheets.length,
              adoptedStyleRulesCount: Array.from(sheets).reduce((acc, s) => {
                try { return acc + (s.cssRules?.length || 0); } catch { return acc; }
              }, 0),
              childElementCount: (sr || rootEl).childElementCount ?? null,
            };
            const searchRoot = sr || rootEl;
            if (searchRoot.querySelectorAll) {
              iframes = Array.from(searchRoot.querySelectorAll('iframe')).slice(0, 30).map((f) => {
                const fr = f.getBoundingClientRect();
                return {
                  id: f.id || null,
                  name: f.name || null,
                  src: f.getAttribute('src') || null,
                  rect: { x: Math.round(fr.x), y: Math.round(fr.y), width: Math.round(fr.width), height: Math.round(fr.height) },
                };
              });
            }
          }
          return {
            found: true,
            pageUrl: location.href,
            source: window.__pmActiveShadow ? 'window.__pmActiveShadow' : 'window.tab.shadow',
            url: shadow.url ?? null,
            isLoading: Boolean(shadow.isLoading),
            canEval: typeof shadow.eval === 'function',
            rootEl: rootInfo,
            iframeCount: iframes.length,
            iframes,
          };
        })()`,
        returnByValue: true,
      },
      session
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || "shadow inspect failed");
    }
    return res.result?.value;
  }

  async shadowEval(args = {}) {
    const session = this._requireSession(args.id);
    const expression = String(args.expression || "");
    if (!expression.trim()) throw new Error("expression is required");
    const res = await this.cdpSend(
      "Runtime.evaluate",
      {
        expression: `(async () => {
          const shadow = window.__pmActiveShadow || window.tab?.shadow || null;
          if (shadow && typeof shadow.eval === 'function') {
            const value = await shadow.eval(${JSON.stringify(expression)});
            return { url: shadow.url ?? null, source: 'shadow.eval', value };
          }
          const closed = Array.isArray(window.__stompMcpClosedShadows) ? window.__stompMcpClosedShadows : [];
          const pickClosed = () => {
            const live = closed.filter((x) => x && x.host && x.host.isConnected && x.sr);
            const pool = live.length > 0 ? live : closed.filter((x) => x && x.sr);
            if (pool.length === 0) return null;
            return pool
              .map((x, idx) => ({
                x,
                score:
                  (x.host?.classList?.contains('frame') ? 10000000 : 0) +
                  (x.sr.childElementCount || 0) * 1000 +
                  (x.sr.textContent || '').length +
                  idx * 0.001,
              }))
              .sort((a, b) => b.score - a.score)[0].x;
          };
          const active = pickClosed();
          if (!active) {
            throw new Error('No active Stomp ShadowFrame or captured closed ShadowRoot');
          }
          const shadowRoot = active.sr;
          const host = active.host;
          const fn = new Function('shadowRoot', 'host', 'return (async () => (' + ${JSON.stringify(expression)} + '))();');
          const value = await fn(shadowRoot, host);
          return { url: location.href, source: 'closedShadow', value };
        })()`,
        awaitPromise: true,
        returnByValue: true,
      },
      session
    );
    if (res.exceptionDetails) {
      throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || "shadow eval failed");
    }
    return res.result?.value;
  }

  async edgeStatus(args = {}, fetchFn = globalThis.fetch) {
    const rawBase = String(args.baseUrl || DEFAULT_STOMP_BASE).trim();
    const targetUrl = rawBase.endsWith("/api/status")
      ? rawBase
      : `${rawBase.replace(/\/+$/, "")}/api/status`;
    const timeoutMs = Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : 10000;
    const t0 = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const resp = await fetchFn(targetUrl, {
        method: "GET",
        headers: { Accept: "application/json" },
        signal: controller.signal,
      });
      const text = await resp.text();
      let json = null;
      try {
        json = JSON.parse(text);
      } catch {}
      return {
        url: targetUrl,
        status: resp.status,
        ok: resp.ok,
        durationMs: Date.now() - t0,
        page_bundle: json?.page_bundle ?? null,
        pb_gen: json?.pb_gen ?? null,
        uptime: json?.uptime ?? null,
        requests: json?.requests ?? null,
        engine: json?.engine ?? null,
        ...(json ? { raw: json } : { rawText: text.slice(0, 500) }),
      };
    } finally {
      clearTimeout(timer);
    }
  }

  async _detectAuthChallengeGate(sessionId) {
    const session = this.sessions.get(sessionId);
    if (!session) return null;
    try {
      const res = await this.cdpSend(
        "Runtime.evaluate",
        {
          expression: `(() => {
            const href = String(location.href || '');
            const title = String(document.title || '');
            const readyState = String(document.readyState || '');
            const bodyText = String(document.body?.innerText || '').slice(0, 4000);
            const lowerText = bodyText.toLowerCase();
            const lowerTitle = title.toLowerCase();
            const lowerHref = href.toLowerCase();

            if (
              document.querySelector('.g-recaptcha, #recaptcha, iframe[src*="recaptcha"], iframe[title*="reCAPTCHA"]') ||
              lowerHref.includes('/sorry/') ||
              lowerHref.includes('challenge/recaptcha') ||
              lowerHref.includes('recaptcha')
            ) {
              return { kind: 'captcha', url: href, title, readyState, detail: 'reCAPTCHA challenge detected' };
            }
            if (document.querySelector('.h-captcha, iframe[src*="hcaptcha"]') || lowerHref.includes('hcaptcha')) {
              return { kind: 'captcha', url: href, title, readyState, detail: 'hCaptcha challenge detected' };
            }
            if (
              document.querySelector('.cf-turnstile, iframe[src*="challenges.cloudflare.com"], #challenge-form') ||
              lowerHref.includes('challenges.cloudflare.com') ||
              lowerTitle.includes('just a moment')
            ) {
              return { kind: 'turnstile', url: href, title, readyState, detail: 'Cloudflare Turnstile challenge detected' };
            }
            if (
              document.querySelector('[data-altcha], altcha-widget') ||
              lowerTitle.includes('anubis') ||
              lowerText.includes('making sure you are not a bot')
            ) {
              return { kind: 'pow_challenge', url: href, title, readyState, detail: 'Proof-of-work anti-bot challenge detected' };
            }
            if (
              lowerHref.includes('/challenge/') ||
              lowerHref.includes('/signin/v2/challenge') ||
              lowerHref.includes('/signin/challenge') ||
              lowerText.includes('2-step verification') ||
              lowerText.includes("verify it's you") ||
              lowerText.includes('check your phone') ||
              lowerText.includes('enter the code')
            ) {
              return { kind: '2fa', url: href, title, readyState, detail: 'Two-factor or identity verification challenge detected' };
            }
            if (
              lowerHref.includes('/signin/oauth/consent') ||
              lowerHref.includes('/o/oauth2/auth/oauthchooseaccount') ||
              lowerHref.includes('/consent') ||
              (lowerHref.includes('accounts.google.com') &&
                (lowerText.includes('wants to access your google account') ||
                  lowerText.includes('choose an account') ||
                  lowerText.includes('sign in to continue')))
            ) {
              return { kind: 'consent', url: href, title, readyState, detail: 'Account chooser or OAuth consent screen requires user action' };
            }
            if (
              lowerHref.includes('/v3/signin/identifier') ||
              lowerHref.includes('/v3/signin/pwd') ||
              lowerHref.includes('/servicelogin') ||
              lowerHref.includes('/accountchooser') ||
              (document.querySelector('input[type="password"]') && !lowerHref.includes('/oauth2callback'))
            ) {
              return { kind: 'signin', url: href, title, readyState, detail: 'Sign-in form requires user credentials' };
            }
            return null;
          })()`,
          returnByValue: true,
        },
        session,
        5000
      );
      const val = res?.result?.value || null;
      if (!val || val.readyState !== "complete") return null;
      return {
        kind: val.kind,
        url: val.url,
        title: val.title,
        detail: val.detail,
      };
    } catch {
      return null;
    }
  }

  async accountLogin(args = {}, fetchFn = globalThis.fetch) {
    const provider = String(args.provider || "")
      .trim()
      .toLowerCase();
    if (!["google", "chatgpt", "opencode"].includes(provider)) {
      throw new Error(`Unsupported provider: ${provider || "(empty)"}. Expected google, chatgpt, or opencode.`);
    }
    const proxyBase = String(args.proxyBaseUrl || this.accountProxyBase || DEFAULT_ACCOUNT_PROXY_BASE)
      .trim()
      .replace(/\/+$/, "");
    const timeoutMs = Number(args.timeoutMs) > 0 ? Number(args.timeoutMs) : 120000;
    const pollIntervalMs = Number(args.pollIntervalMs) > 0 ? Number(args.pollIntervalMs) : 250;

    const postJson = async (endpointPath, payload = {}, reqTimeoutMs = 15000) => {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), reqTimeoutMs);
      try {
        const resp = await fetchFn(`${proxyBase}${endpointPath}`, {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        const text = await resp.text();
        let json = null;
        try {
          json = JSON.parse(text);
        } catch {}
        return { ok: resp.ok, status: resp.status, json, text };
      } finally {
        clearTimeout(timer);
      }
    };

    const startResp = await postJson(`/_agy/providers/${provider}/accounts/login-start`, {});
    if (!startResp.ok || !startResp.json) {
      return {
        ok: false,
        provider,
        status: "error",
        email: "",
        profileName: "",
        error:
          startResp.json?.error ||
          `Account proxy login-start failed for ${provider} (HTTP ${startResp.status}): ${startResp.text.slice(0, 200)}`,
      };
    }
    const startData = startResp.json;

    if (provider === "opencode") {
      return {
        ok: false,
        provider,
        status: startData.status || "manual_key",
        email: "",
        profileName: "",
        authUrl: startData.authUrl || "https://opencode.ai/auth",
        error:
          startData.instructions ||
          "OpenCode login requires pasting an API key or importing ~/.local/share/opencode/auth.json; browser redirect capture is not supported.",
      };
    }

    if (provider === "chatgpt" && !startData.sessionId && !startData.state) {
      return {
        ok: false,
        provider,
        status: startData.status || "manual_required",
        email: "",
        profileName: "",
        authUrl: startData.authUrl || "https://chatgpt.com/",
        error:
          startData.message ||
          "ChatGPT login does not expose a server-captured OAuth redirect callback; sign in in the visible browser and sync via COS or paste the session.",
      };
    }

    const authUrl = String(startData.authUrl || "").trim();
    if (startData.ok === false || !authUrl) {
      return {
        ok: false,
        provider,
        status: "error",
        email: "",
        profileName: "",
        error: startData.error || `Account proxy login-start did not return an authUrl for ${provider}.`,
      };
    }

    const ownSession = !args.sessionId;
    const usedSessionId = args.sessionId
      ? String(args.sessionId).trim()
      : `login-${provider}-${crypto.randomBytes(3).toString("hex")}`;

    await this.open({
      id: usedSessionId,
      url: authUrl,
      cdpEndpoint: args.cdpEndpoint,
      userDataDir: args.userDataDir,
      headful: Boolean(args.headful),
      waitUntil: "domcontentloaded",
      timeoutMs: Math.min(timeoutMs, 30000),
    });

    const t0 = Date.now();
    const pollPayload = {
      sessionId: startData.sessionId || "",
      state: startData.state || "",
    };

    while (Date.now() - t0 < timeoutMs) {
      const pollResp = await postJson(`/_agy/providers/${provider}/accounts/login-poll`, pollPayload);
      const pollData = pollResp.json || {};
      if (pollResp.ok && pollData.status === "complete") {
        if (ownSession) {
          await this.close({ id: usedSessionId }).catch(() => {});
        }
        return {
          ok: true,
          provider,
          status: "complete",
          sessionId: usedSessionId,
          email: pollData.email || pollData.account?.email || "",
          profileName: pollData.profileName || pollData.account?.label || "",
          error: "",
        };
      }
      if (!pollResp.ok || pollData.status === "error") {
        return {
          ok: false,
          provider,
          status: "error",
          sessionId: usedSessionId,
          email: pollData.email || "",
          profileName: pollData.profileName || "",
          error: pollData.error || `Account proxy login-poll failed (HTTP ${pollResp.status}).`,
        };
      }

      const gate = await this._detectAuthChallengeGate(usedSessionId);
      if (gate) {
        await sleep(Math.min(250, pollIntervalMs));
        const recheck = await postJson(`/_agy/providers/${provider}/accounts/login-poll`, pollPayload);
        if (recheck.ok && recheck.json?.status === "complete") {
          if (ownSession) {
            await this.close({ id: usedSessionId }).catch(() => {});
          }
          return {
            ok: true,
            provider,
            status: "complete",
            sessionId: usedSessionId,
            email: recheck.json.email || "",
            profileName: recheck.json.profileName || "",
            error: "",
          };
        }
        return {
          ok: false,
          provider,
          status: "challenge",
          challenge: gate,
          sessionId: usedSessionId,
          email: "",
          profileName: "",
          error: `Manual action required (${gate.kind}) at ${gate.url}. Complete it in the visible browser.`,
        };
      }

      await sleep(pollIntervalMs);
    }

    return {
      ok: false,
      provider,
      status: "timeout",
      sessionId: usedSessionId,
      email: "",
      profileName: "",
      error: `Timed out after ${timeoutMs}ms waiting for ${provider} login completion.`,
    };
  }

  async _shutdownHandle(handle) {
    handle.closing = true;
    const child = handle.child;
    const ws = handle.ws;
    if (handle.attached) {
      for (const sess of [...this.sessions.values()]) {
        if (sess.handle !== handle) continue;
        try {
          sess.ws?.close();
        } catch {}
        if (ws && ws.readyState === WebSocket.OPEN && sess.targetId) {
          try {
            ws.send(JSON.stringify({ id: handle.nextId++, method: "Target.closeTarget", params: { targetId: sess.targetId } }));
          } catch {}
        }
      }
      if (ws) {
        try {
          ws.close();
        } catch {}
      }
      this._cleanupHandleState(handle, "Server shutdown");
      return;
    }
    if (ws) {
      try {
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify({ id: handle.nextId++, method: "Browser.close", params: {} }));
        }
        ws.close();
      } catch {}
    }
    if (child) {
      try {
        child.stderr?.destroy();
      } catch {}
      if (child.exitCode === null && child.pid) {
        try {
          if (process.platform !== "win32") {
            process.kill(-child.pid, "SIGTERM");
          } else {
            child.kill("SIGTERM");
          }
        } catch {}
        const exited = await Promise.race([
          new Promise((resolve) => child.once("exit", () => resolve(true))),
          sleep(500).then(() => false),
        ]);
        if (!exited && child.exitCode === null) {
          try {
            if (process.platform !== "win32") {
              process.kill(-child.pid, "SIGKILL");
            } else {
              child.kill("SIGKILL");
            }
          } catch {}
        }
      }
      try {
        child.unref();
      } catch {}
    }
    this._cleanupHandleState(handle, "Server shutdown");
  }

  async shutdown() {
    this._closing = true;
    for (const handle of [...this.browserHandles.values()]) {
      await this._shutdownHandle(handle);
    }
  }
}

export async function executeStompTool(name, args = {}, pool) {
  switch (name) {
    case "stomp_open":
      return { data: await pool.open(args) };
    case "stomp_navigate":
      return { data: await pool.navigate(args) };
    case "stomp_screenshot": {
      const { meta, imageBase64 } = await pool.screenshot(args);
      const content = [{ type: "text", text: JSON.stringify(meta, null, 2) }];
      if (imageBase64) {
        content.push({ type: "image", data: imageBase64, mimeType: "image/png" });
      }
      return { content };
    }
    case "stomp_dom_snapshot":
      return { data: await pool.domSnapshot(args) };
    case "stomp_click":
      return { data: await pool.click(args) };
    case "stomp_type":
      return { data: await pool.type(args) };
    case "stomp_key":
      return { data: await pool.key(args) };
    case "stomp_eval":
      return { data: await pool.evalJs(args) };
    case "stomp_console_logs":
      return { data: pool.consoleLogs(args) };
    case "stomp_network_log":
      return { data: pool.networkLog(args) };
    case "stomp_perf_probe":
      return { data: await pool.perfProbe(args) };
    case "stomp_wait_idle":
      return { data: await pool.waitIdle(args) };
    case "stomp_wait_screen_change":
      return { data: await pool.waitScreenChange(args) };
    case "stomp_list_sessions":
      return { data: pool.listSessions() };
    case "stomp_close":
      return { data: await pool.close(args) };
    case "stomp_shadow_inspect":
      return { data: await pool.shadowInspect(args) };
    case "stomp_shadow_eval":
      return { data: await pool.shadowEval(args) };
    case "stomp_settings":
      return { data: await pool.settings(args) };
    case "stomp_edge_status":
      return { data: await pool.edgeStatus(args) };
    case "stomp_account_login":
      return { data: await pool.accountLogin(args) };
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleRpcMessage(msg, pool) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: STOMP_TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const out = await executeStompTool(toolName, toolArgs, pool);
      const content = out.content || [{ type: "text", text: JSON.stringify(out.data, null, 2) }];
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content,
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${err?.message || String(err)}` }],
          isError: true,
        },
      };
    }
  }

  if (id === undefined) return null;
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

function startStdioServer() {
  const pool = new StompBrowserPool();
  const shutdown = () => {
    void pool.shutdown().finally(() => process.exit(0));
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);

  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    void handleRpcMessage(parsed, pool).then((resp) => {
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    });
  });
  rl.on("close", () => {
    void pool.shutdown();
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer();
}
