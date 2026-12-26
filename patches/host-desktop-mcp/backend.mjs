import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const IS_WIN = process.platform === "win32";
export const DEFAULT_BRIDGE_PORT = 17420;
export const DEFAULT_FIREFOX_BIDI_URL = process.env.FIREFOX_BIDI_URL || "http://127.0.0.1:9222";
export const DEFAULT_SCREENSHOT_DIR = path.join(os.tmpdir(), "host-desktop-mcp");
export const DEFAULT_TOKEN_PATH = IS_WIN
  ? path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "agentic-patches",
      "host-desktop-token"
    )
  : path.join(
      os.homedir(),
      ".local",
      "state",
      "agentic-patches",
      "host-desktop-token"
    );

const MAX_RPC_BODY_BYTES = 16 * 1024 * 1024;

export const FEDORA_INPUT_INSTALL_HINT =
  "sudo dnf install -y ydotool wl-clipboard && systemctl --user enable --now ydotool (or run ydotoold)";

export function parsePngDimensions(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) return { width: 0, height: 0 };
  if (buf[0] !== 0x89 || buf[1] !== 0x50 || buf[2] !== 0x4e || buf[3] !== 0x47) {
    return { width: 0, height: 0 };
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20),
  };
}

export function findBinary(names, env = process.env) {
  const list = Array.isArray(names) ? names : [names];
  const pathDirs = [
    ...(env.PATH || "").split(path.delimiter).filter(Boolean),
    "/usr/local/bin",
    "/usr/bin",
    "/bin",
  ];
  const seen = new Set();
  for (const name of list) {
    if (name.includes(path.sep)) {
      try {
        fs.accessSync(name, fs.constants.X_OK);
        return name;
      } catch {
        continue;
      }
    }
    for (const dir of pathDirs) {
      const candidate = path.join(dir, name);
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      try {
        fs.accessSync(candidate, fs.constants.X_OK);
        return candidate;
      } catch {}
    }
  }
  return null;
}

export function detectSessionInfo(env = process.env) {
  if (IS_WIN && !env.WAYLAND_DISPLAY && !env.DISPLAY && !env.XDG_SESSION_TYPE) {
    return {
      hostname: os.hostname(),
      platform: process.platform,
      sessionType: "win32",
      desktopEnv: "Windows",
      display: null,
      waylandDisplay: null,
      hasLocalDisplay: true,
    };
  }
  const waylandDisplay = env.WAYLAND_DISPLAY || "";
  const display = env.DISPLAY || "";
  const xdgSessionType = (env.XDG_SESSION_TYPE || "").toLowerCase();
  const desktopEnv = env.XDG_CURRENT_DESKTOP || env.DESKTOP_SESSION || "";
  const isWayland = Boolean(waylandDisplay) || xdgSessionType === "wayland";
  const isX11 = !isWayland && (Boolean(display) || xdgSessionType === "x11");
  const sessionType = isWayland ? "wayland" : isX11 ? "x11" : "headless";
  const hasLocalDisplay = isWayland || isX11;
  return {
    hostname: os.hostname(),
    platform: process.platform,
    sessionType,
    desktopEnv,
    display: display || null,
    waylandDisplay: waylandDisplay || null,
    hasLocalDisplay,
  };
}

export function detectDesktopBackends(env = process.env) {
  if (IS_WIN) {
    const ps = "powershell.exe";
    return {
      screenshot: { name: "powershell-win32", bin: ps },
      pointer: { name: "powershell-win32", bin: ps },
      keyboard: { name: "powershell-win32", bin: ps },
      clipboard: { name: "powershell-win32", pasteBin: ps, copyBin: ps },
      launcher: { name: "powershell-win32", bin: ps },
      firefox: findBinary(["firefox.exe", "firefox"], env),
    };
  }
  const session = detectSessionInfo(env);
  const isWayland = session.sessionType === "wayland";
  const isKde = /kde|plasma/i.test(session.desktopEnv);

  const screenshotOrder = isWayland
    ? ["spectacle", "grim", "gnome-screenshot", "scrot", "import"]
    : isKde
      ? ["spectacle", "scrot", "import", "gnome-screenshot", "grim"]
      : ["scrot", "import", "spectacle", "gnome-screenshot", "grim"];

  const pointerOrder = isWayland
    ? ["ydotool", "dotool", "xdotool"]
    : ["xdotool", "ydotool", "dotool"];

  const keyboardOrder = isWayland
    ? ["wtype", "ydotool", "dotool", "xdotool"]
    : ["xdotool", "ydotool", "dotool", "wtype"];

  const pick = (order) => {
    for (const name of order) {
      const bin = findBinary(name, env);
      if (bin) return { name, bin };
    }
    return null;
  };

  let clipboard = null;
  if (isWayland) {
    const wlPaste = findBinary("wl-paste", env);
    const wlCopy = findBinary("wl-copy", env);
    if (wlPaste || wlCopy) {
      clipboard = { name: "wl-clipboard", pasteBin: wlPaste, copyBin: wlCopy };
    }
  }
  if (!clipboard) {
    const xclip = findBinary("xclip", env);
    if (xclip) {
      clipboard = { name: "xclip", pasteBin: xclip, copyBin: xclip };
    } else {
      const xsel = findBinary("xsel", env);
      if (xsel) {
        clipboard = { name: "xsel", pasteBin: xsel, copyBin: xsel };
      } else {
        const wlPaste = findBinary("wl-paste", env);
        const wlCopy = findBinary("wl-copy", env);
        if (wlPaste || wlCopy) {
          clipboard = { name: "wl-clipboard", pasteBin: wlPaste, copyBin: wlCopy };
        }
      }
    }
  }

  return {
    screenshot: pick(screenshotOrder),
    pointer: pick(pointerOrder),
    keyboard: pick(keyboardOrder),
    clipboard,
    launcher: pick(["xdg-open", "firefox"]),
    firefox: findBinary("firefox", env),
  };
}

// Linux evdev keycodes (from linux/input-event-codes.h) for ydotool key chords.
const EVDEV_KEYCODES = {
  escape: 1,
  esc: 1,
  "1": 2,
  "2": 3,
  "3": 4,
  "4": 5,
  "5": 6,
  "6": 7,
  "7": 8,
  "8": 9,
  "9": 10,
  "0": 11,
  minus: 12,
  "-": 12,
  equal: 13,
  "=": 13,
  backspace: 14,
  tab: 15,
  q: 16,
  w: 17,
  e: 18,
  r: 19,
  t: 20,
  y: 21,
  u: 22,
  i: 23,
  o: 24,
  p: 25,
  "[": 26,
  "]": 27,
  return: 28,
  enter: 28,
  ctrl: 29,
  control: 29,
  a: 30,
  s: 31,
  d: 32,
  f: 33,
  g: 34,
  h: 35,
  j: 36,
  k: 37,
  l: 38,
  ";": 39,
  "'": 40,
  "`": 41,
  shift: 42,
  "\\": 43,
  z: 44,
  x: 45,
  c: 46,
  v: 47,
  b: 48,
  n: 49,
  m: 50,
  ",": 51,
  ".": 52,
  "/": 53,
  alt: 56,
  option: 56,
  space: 57,
  " ": 57,
  f1: 59,
  f2: 60,
  f3: 61,
  f4: 62,
  f5: 63,
  f6: 64,
  f7: 65,
  f8: 66,
  f9: 67,
  f10: 68,
  f11: 87,
  f12: 88,
  home: 102,
  up: 103,
  arrowup: 103,
  pageup: 104,
  page_up: 104,
  left: 105,
  arrowleft: 105,
  right: 106,
  arrowright: 106,
  end: 107,
  down: 108,
  arrowdown: 108,
  pagedown: 109,
  page_down: 109,
  insert: 110,
  delete: 111,
  super: 125,
  meta: 125,
  cmd: 125,
  command: 125,
};

const XDOTOOL_KEY_MAP = {
  enter: "Return",
  return: "Return",
  esc: "Escape",
  escape: "Escape",
  tab: "Tab",
  backspace: "BackSpace",
  delete: "Delete",
  space: "space",
  up: "Up",
  arrowup: "Up",
  down: "Down",
  arrowdown: "Down",
  left: "Left",
  arrowleft: "Left",
  right: "Right",
  arrowright: "Right",
  home: "Home",
  end: "End",
  pageup: "Page_Up",
  page_up: "Page_Up",
  pagedown: "Page_Down",
  page_down: "Page_Down",
  ctrl: "ctrl",
  control: "ctrl",
  alt: "alt",
  option: "alt",
  shift: "shift",
  super: "super",
  meta: "super",
  cmd: "super",
  command: "super",
};

export function parseDesktopKeyChord(chord) {
  const parts = String(chord || "")
    .split("+")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new Error("key is required");

  const modifiers = [];
  for (let i = 0; i < parts.length - 1; i++) {
    const lower = parts[i].toLowerCase();
    if (lower === "ctrl" || lower === "control") modifiers.push("ctrl");
    else if (lower === "alt" || lower === "option") modifiers.push("alt");
    else if (lower === "shift") modifiers.push("shift");
    else if (lower === "super" || lower === "meta" || lower === "cmd" || lower === "command") {
      modifiers.push("super");
    } else {
      throw new Error(`Unknown modifier in key chord: ${parts[i]}`);
    }
  }

  const rawKey = parts[parts.length - 1];
  const lowerKey = rawKey.toLowerCase();
  const xKey = XDOTOOL_KEY_MAP[lowerKey] || rawKey;
  const evdevKey = EVDEV_KEYCODES[lowerKey] ?? null;
  const evdevMods = modifiers.map((m) => EVDEV_KEYCODES[m]);

  return {
    raw: String(chord),
    modifiers,
    key: rawKey,
    xKey,
    xdotoolChord: [...modifiers, xKey].join("+"),
    evdevMods,
    evdevKey,
  };
}

function runWithStdin(bin, args, input, opts = {}) {
  const timeoutMs = opts.timeoutMs || 15000;
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      stdio: ["pipe", "pipe", "pipe"],
      env: opts.env || process.env,
    });
    let stdout = "";
    let stderr = "";
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGKILL");
      } catch {}
      reject(new Error(`${path.basename(bin)} timed out after ${timeoutMs}ms`));
    }, timeoutMs);

    child.stdout.on("data", (d) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new Error(`${path.basename(bin)} exited with code ${code}: ${stderr.trim() || stdout.trim()}`));
      }
    });
    if (input !== undefined && input !== null) {
      child.stdin.write(input);
    }
    child.stdin.end();
  });
}

async function probeScreenGeometry(env = process.env) {
  const outputs = [];
  if (IS_WIN) {
    try {
      const { stdout } = await execFileAsync(
        "powershell.exe",
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.Screen]::AllScreens | ForEach-Object { \"$($_.Bounds.Width)x$($_.Bounds.Height)\" }",
        ],
        { timeout: 3000, env, windowsHide: true }
      );
      for (const line of String(stdout || "").split(/\r?\n/)) {
        const m = line.trim().match(/^(\d+)x(\d+)$/);
        if (m) outputs.push({ width: Number(m[1]), height: Number(m[2]), source: "win32-screen" });
      }
    } catch {}
    return {
      width: outputs[0]?.width ?? null,
      height: outputs[0]?.height ?? null,
      outputs,
    };
  }
  const kscreen = findBinary("kscreen-doctor", env);
  if (kscreen) {
    try {
      const { stdout } = await execFileAsync(kscreen, ["-o"], { timeout: 1500, env });
      const clean = stdout.replace(/\x1b\[[0-9;]*m/g, "");
      const matches = clean.matchAll(/(\d+)x(\d+)@\d+\*/g);
      for (const m of matches) {
        outputs.push({ width: Number(m[1]), height: Number(m[2]), source: "kscreen-doctor" });
      }
    } catch {}
  }
  if (outputs.length === 0) {
    const wlr = findBinary("wlr-randr", env);
    if (wlr) {
      try {
        const { stdout } = await execFileAsync(wlr, [], { timeout: 1500, env });
        const matches = stdout.matchAll(/(\d+)x(\d+)\s+px.*\(current\)/g);
        for (const m of matches) {
          outputs.push({ width: Number(m[1]), height: Number(m[2]), source: "wlr-randr" });
        }
      } catch {}
    }
  }
  if (outputs.length === 0 && env.DISPLAY) {
    const xrandr = findBinary("xrandr", env);
    if (xrandr) {
      try {
        const { stdout } = await execFileAsync(xrandr, ["--current"], { timeout: 1500, env });
        const matches = stdout.matchAll(/\s(\d+)x(\d+)\s+[0-9.]+\*/g);
        for (const m of matches) {
          outputs.push({ width: Number(m[1]), height: Number(m[2]), source: "xrandr" });
        }
      } catch {}
    }
  }
  return {
    width: outputs[0]?.width ?? null,
    height: outputs[0]?.height ?? null,
    outputs,
  };
}

function unpackBiDiRemoteValue(rv) {
  if (!rv || typeof rv !== "object") return rv;
  switch (rv.type) {
    case "undefined":
      return undefined;
    case "null":
      return null;
    case "boolean":
    case "number":
    case "string":
      return rv.value;
    case "bigint":
      return String(rv.value);
    case "array":
      return Array.isArray(rv.value) ? rv.value.map(unpackBiDiRemoteValue) : [];
    case "object": {
      const out = {};
      if (Array.isArray(rv.value)) {
        for (const [k, v] of rv.value) {
          const key = typeof k === "string" ? k : String(unpackBiDiRemoteValue(k));
          out[key] = unpackBiDiRemoteValue(v);
        }
      }
      return out;
    }
    default:
      return "value" in rv ? rv.value : `[${rv.type}]`;
  }
}

export class FirefoxBiDiClient {
  constructor(opts = {}) {
    this.baseUrl = (opts.baseUrl || DEFAULT_FIREFOX_BIDI_URL).replace(/\/+$/, "");
    this.ws = null;
    this._nextId = 1;
    this._pending = new Map();
    this._connectPromise = null;
    this._sessionReady = false;
  }

  _buildWsUrl() {
    const u = new URL(this.baseUrl);
    const proto = u.protocol === "https:" ? "wss:" : "ws:";
    const basePath = u.pathname && u.pathname !== "/" ? u.pathname.replace(/\/+$/, "") : "";
    return `${proto}//${u.host}${basePath}/session`;
  }

  async isReachable(timeoutMs = 400) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(`${this.baseUrl}/status`, { signal: controller.signal });
      return res.ok || res.status === 404 || res.status === 405;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  _reset(reason) {
    const err = new Error(reason || "Firefox BiDi WebSocket disconnected");
    for (const p of this._pending.values()) {
      clearTimeout(p.timer);
      p.reject(err);
    }
    this._pending.clear();
    this.ws = null;
    this._sessionReady = false;
  }

  async ensureConnected() {
    if (this.ws && this.ws.readyState === WebSocket.OPEN && this._sessionReady) {
      return;
    }
    if (this._connectPromise) return this._connectPromise;
    this._connectPromise = this._connect().finally(() => {
      this._connectPromise = null;
    });
    return this._connectPromise;
  }

  async _connect() {
    const wsUrl = this._buildWsUrl();
    const ws = new WebSocket(wsUrl);
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        try {
          ws.close();
        } catch {}
        reject(
          new Error(
            `Firefox WebDriver BiDi not reachable at ${this.baseUrl} (timed out connecting to ${wsUrl}). Start Firefox with: firefox --remote-debugging-port 9222`
          )
        );
      }, 5000);

      ws.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true }
      );
      ws.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(
            new Error(
              `Firefox WebDriver BiDi not reachable at ${this.baseUrl}. Start Firefox with: firefox --remote-debugging-port 9222`
            )
          );
        },
        { once: true }
      );
    });

    this.ws = ws;
    ws.addEventListener("message", (ev) => {
      let msg;
      try {
        const str = typeof ev.data === "string" ? ev.data : Buffer.from(ev.data).toString("utf8");
        msg = JSON.parse(str);
      } catch {
        return;
      }
      if (msg.id !== undefined) {
        const pending = this._pending.get(msg.id);
        if (pending) {
          this._pending.delete(msg.id);
          clearTimeout(pending.timer);
          if (msg.type === "error" || msg.error) {
            const errMsg = msg.message || msg.error || "BiDi error";
            pending.reject(new Error(`Firefox BiDi ${pending.method}: ${errMsg}`));
          } else {
            pending.resolve(msg.result || {});
          }
        }
      }
    });
    ws.addEventListener("close", () => {
      if (this.ws === ws) this._reset("Firefox BiDi WebSocket closed");
    });

    try {
      await this._sendRaw("session.new", { capabilities: {} }, 5000);
    } catch (err) {
      // If a BiDi session is already active on this remote-debugging-port, proceed.
      if (!/already|maximum/i.test(err?.message || "")) {
        throw err;
      }
    }
    this._sessionReady = true;
  }

  _sendRaw(method, params = {}, timeoutMs = 15000) {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return Promise.reject(new Error("Firefox BiDi WebSocket is not open"));
    }
    const id = this._nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this._pending.delete(id);
        reject(new Error(`Firefox BiDi ${method} timed out after ${timeoutMs}ms`));
      }, timeoutMs);
      this._pending.set(id, { method, resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async send(method, params = {}, timeoutMs = 15000) {
    await this.ensureConnected();
    return this._sendRaw(method, params, timeoutMs);
  }

  async listTabs() {
    const tree = await this.send("browsingContext.getTree", {});
    const tabs = [];
    const walk = (nodes, parent = null) => {
      for (const node of nodes || []) {
        tabs.push({
          context: node.context,
          url: node.url || "",
          parent: parent || node.parent || null,
          childrenCount: Array.isArray(node.children) ? node.children.length : 0,
        });
        if (Array.isArray(node.children) && node.children.length > 0) {
          walk(node.children, node.context);
        }
      }
    };
    walk(tree.contexts || []);
    return { tabs, count: tabs.length };
  }

  async _resolveContext(context) {
    if (context) return context;
    const { tabs } = await this.listTabs();
    const top = tabs.find((t) => !t.parent) || tabs[0];
    if (!top) throw new Error("No open Firefox browsing contexts found");
    return top.context;
  }

  async navigate({ context, url, wait = "complete" } = {}) {
    if (!url) throw new Error("url is required");
    const ctx = await this._resolveContext(context);
    const res = await this.send("browsingContext.navigate", { context: ctx, url, wait }, 30000);
    return { context: ctx, url: res.url || url, navigation: res.navigation || null };
  }

  async screenshot({ context, path: outPath, includeImage = true, screenshotDir = DEFAULT_SCREENSHOT_DIR } = {}) {
    const ctx = await this._resolveContext(context);
    const res = await this.send("browsingContext.captureScreenshot", { context: ctx }, 20000);
    const base64 = res.data || "";
    const buf = Buffer.from(base64, "base64");
    const dims = parsePngDimensions(buf);
    const targetPath =
      outPath ||
      path.join(screenshotDir, `firefox-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.png`);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, buf);
    return {
      meta: {
        context: ctx,
        path: targetPath,
        width: dims.width,
        height: dims.height,
        bytes: buf.length,
        source: "firefox-bidi",
      },
      imageBase64: includeImage !== false ? base64 : null,
    };
  }

  async evaluate({ context, expression, awaitPromise = true } = {}) {
    if (!expression) throw new Error("expression is required");
    const ctx = await this._resolveContext(context);
    const res = await this.send(
      "script.evaluate",
      {
        expression,
        target: { context: ctx },
        awaitPromise: awaitPromise !== false,
        resultOwnership: "none",
      },
      20000
    );
    if (res.type === "exception") {
      const text = res.exceptionDetails?.text || "JavaScript exception";
      throw new Error(`Firefox eval exception: ${text}`);
    }
    return {
      context: ctx,
      type: res.result?.type || "undefined",
      value: unpackBiDiRemoteValue(res.result),
    };
  }

  async click({ context, selector, x, y } = {}) {
    const ctx = await this._resolveContext(context);
    if (selector) {
      const expr = `(() => {
        const el = document.querySelector(${JSON.stringify(selector)});
        if (!el) return { found: false };
        el.scrollIntoView({ block: "center", inline: "center" });
        if (typeof el.focus === "function") el.focus();
        el.click();
        const r = el.getBoundingClientRect();
        return {
          found: true,
          tag: el.tagName,
          text: (el.innerText || el.textContent || "").trim().slice(0, 120),
          rect: { x: Math.round(r.x), y: Math.round(r.y), width: Math.round(r.width), height: Math.round(r.height) }
        };
      })()`;
      const out = await this.evaluate({ context: ctx, expression: expr, awaitPromise: false });
      if (!out.value?.found) {
        throw new Error(`Element not found for selector: ${selector}`);
      }
      return { context: ctx, mode: "selector", selector, ...out.value };
    }

    if (typeof x !== "number" || typeof y !== "number") {
      throw new Error("Provide either selector or numeric (x, y) coordinates");
    }

    const px = Math.round(x);
    const py = Math.round(y);
    await this.send("input.performActions", {
      context: ctx,
      actions: [
        {
          type: "pointer",
          id: "mouse",
          parameters: { pointerType: "mouse" },
          actions: [
            { type: "pointerMove", x: px, y: py, duration: 0 },
            { type: "pointerDown", button: 0 },
            { type: "pointerUp", button: 0 },
          ],
        },
      ],
    });
    return { context: ctx, mode: "coordinates", x: px, y: py };
  }

  async type({ context, text, selector, clear = false, submit = false } = {}) {
    if (typeof text !== "string") throw new Error("text is required");
    const ctx = await this._resolveContext(context);
    const expr = `(() => {
      const el = ${selector ? `document.querySelector(${JSON.stringify(selector)})` : "document.activeElement"};
      if (!el) return { found: false };
      if (typeof el.focus === "function") el.focus();
      if ("value" in el) {
        el.value = ${clear ? JSON.stringify(text) : `(el.value || "") + ${JSON.stringify(text)}`};
        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
      } else if (el.isContentEditable) {
        el.textContent = ${clear ? JSON.stringify(text) : `(el.textContent || "") + ${JSON.stringify(text)}`};
        el.dispatchEvent(new Event("input", { bubbles: true }));
      }
      return { found: true, tag: el.tagName };
    })()`;
    const out = await this.evaluate({ context: ctx, expression: expr, awaitPromise: false });
    if (!out.value?.found) {
      throw new Error(selector ? `Element not found for selector: ${selector}` : "No active element");
    }
    if (submit) {
      await this.send("input.performActions", {
        context: ctx,
        actions: [
          {
            type: "key",
            id: "keyboard",
            actions: [
              { type: "keyDown", value: "\uE007" },
              { type: "keyUp", value: "\uE007" },
            ],
          },
        ],
      });
    }
    return { context: ctx, typed: text.length, submit: Boolean(submit), tag: out.value.tag };
  }

  close() {
    if (this.ws) {
      try {
        this.ws.close();
      } catch {}
    }
    this._reset("Client closed");
  }
}

export class HostDesktopBackend {
  constructor(opts = {}) {
    this.env = opts.env || process.env;
    this.screenshotDir = opts.screenshotDir || DEFAULT_SCREENSHOT_DIR;
    this.firefox = new FirefoxBiDiClient({ baseUrl: opts.firefoxBiDiUrl || DEFAULT_FIREFOX_BIDI_URL });
  }

  _requirePointer() {
    const backends = detectDesktopBackends(this.env);
    if (!backends.pointer) {
      throw new Error(
        `No desktop pointer backend found (checked ydotool, dotool, xdotool). On Fedora install: ${FEDORA_INPUT_INSTALL_HINT}`
      );
    }
    return backends.pointer;
  }

  _requireKeyboard() {
    const backends = detectDesktopBackends(this.env);
    if (!backends.keyboard) {
      throw new Error(
        `No desktop keyboard backend found (checked wtype, ydotool, dotool, xdotool). On Fedora install: ${FEDORA_INPUT_INSTALL_HINT}`
      );
    }
    return backends.keyboard;
  }

  async screenInfo() {
    const session = detectSessionInfo(this.env);
    const backends = detectDesktopBackends(this.env);
    const [screen, ffReachable] = await Promise.all([
      session.hasLocalDisplay ? probeScreenGeometry(this.env) : Promise.resolve({ width: null, height: null, outputs: [] }),
      this.firefox.isReachable(400),
    ]);
    return {
      ...session,
      screen,
      backends: {
        screenshot: backends.screenshot?.name || null,
        pointer: backends.pointer?.name || null,
        keyboard: backends.keyboard?.name || null,
        clipboard: backends.clipboard?.name || null,
        launcher: backends.launcher?.name || null,
        firefox: Boolean(backends.firefox),
      },
      firefoxBiDi: {
        url: this.firefox.baseUrl,
        reachable: ffReachable,
      },
    };
  }

  async screenshot({ path: outPath, includeImage = true } = {}) {
    const session = detectSessionInfo(this.env);
    const backends = detectDesktopBackends(this.env);
    if (!backends.screenshot) {
      throw new Error(
        "No screenshot backend found (checked spectacle, grim, gnome-screenshot, scrot, import). On Fedora KDE install: sudo dnf install -y spectacle"
      );
    }
    const targetPath =
      outPath ||
      path.join(this.screenshotDir, `desktop-${Date.now()}-${crypto.randomBytes(3).toString("hex")}.png`);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });

    const { name, bin } = backends.screenshot;
    if (name === "powershell-win32") {
      const psPath = targetPath.replace(/'/g, "''");
      await execFileAsync(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Add-Type -AssemblyName System.Windows.Forms,System.Drawing; $b = [System.Windows.Forms.SystemInformation]::VirtualScreen; $bmp = New-Object System.Drawing.Bitmap($b.Width, $b.Height); $g = [System.Drawing.Graphics]::FromImage($bmp); $g.CopyFromScreen($b.Location, [System.Drawing.Point]::Empty, $b.Size); $bmp.Save('${psPath}', [System.Drawing.Imaging.ImageFormat]::Png); $g.Dispose(); $bmp.Dispose()`,
        ],
        { timeout: 15000, env: this.env, windowsHide: true }
      );
    } else if (name === "spectacle") {
      await execFileAsync(bin, ["-b", "-n", "-o", targetPath], { timeout: 15000, env: this.env });
    } else if (name === "grim") {
      await execFileAsync(bin, [targetPath], { timeout: 15000, env: this.env });
    } else if (name === "gnome-screenshot") {
      await execFileAsync(bin, ["-f", targetPath], { timeout: 15000, env: this.env });
    } else if (name === "scrot") {
      await execFileAsync(bin, [targetPath], { timeout: 15000, env: this.env });
    } else if (name === "import") {
      await execFileAsync(bin, ["-window", "root", targetPath], { timeout: 15000, env: this.env });
    }

    const buf = fs.readFileSync(targetPath);
    const dims = parsePngDimensions(buf);
    return {
      meta: {
        path: targetPath,
        width: dims.width,
        height: dims.height,
        bytes: buf.length,
        backend: name,
        sessionType: session.sessionType,
      },
      imageBase64: includeImage !== false ? buf.toString("base64") : null,
    };
  }

  async move({ x, y } = {}) {
    if (typeof x !== "number" || typeof y !== "number") {
      throw new Error("numeric x and y are required");
    }
    const px = Math.round(x);
    const py = Math.round(y);
    const { name, bin } = this._requirePointer();
    if (name === "powershell-win32") {
      await execFileAsync(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Add-Type -Namespace Win32 -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y);'; [Win32.Mouse]::SetCursorPos(${px}, ${py}) | Out-Null`,
        ],
        { timeout: 10000, env: this.env, windowsHide: true }
      );
    } else if (name === "ydotool") {
      await execFileAsync(bin, ["mousemove", "--absolute", "-x", String(px), "-y", String(py)], {
        timeout: 10000,
        env: this.env,
      });
    } else if (name === "dotool") {
      await runWithStdin(bin, [], `mouseto ${px} ${py}\n`, { env: this.env });
    } else if (name === "xdotool") {
      await execFileAsync(bin, ["mousemove", "--sync", String(px), String(py)], {
        timeout: 10000,
        env: this.env,
      });
    }
    return { ok: true, backend: name, x: px, y: py };
  }

  async click({ x, y, button = "left", clicks = 1 } = {}) {
    if (typeof x !== "number" || typeof y !== "number") {
      throw new Error("numeric x and y are required");
    }
    const px = Math.round(x);
    const py = Math.round(y);
    const count = Math.max(1, Math.min(3, Number(clicks) || 1));
    const btn = String(button || "left").toLowerCase();
    if (!["left", "right", "middle"].includes(btn)) {
      throw new Error(`Unsupported button: ${button}`);
    }

    const { name, bin } = this._requirePointer();
    if (name === "powershell-win32") {
      const down = btn === "left" ? "0x0002" : btn === "right" ? "0x0008" : "0x0020";
      const up = btn === "left" ? "0x0004" : btn === "right" ? "0x0010" : "0x0040";
      await execFileAsync(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Add-Type -Namespace Win32 -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);'; [Win32.Mouse]::SetCursorPos(${px}, ${py}) | Out-Null; for ($i=0; $i -lt ${count}; $i++) { [Win32.Mouse]::mouse_event(${down}, 0, 0, 0, [UIntPtr]::Zero); [Win32.Mouse]::mouse_event(${up}, 0, 0, 0, [UIntPtr]::Zero) }`,
        ],
        { timeout: 10000, env: this.env, windowsHide: true }
      );
    } else if (name === "ydotool") {
      const code = btn === "left" ? "0xC0" : btn === "right" ? "0xC1" : "0xC2";
      await execFileAsync(bin, ["mousemove", "--absolute", "-x", String(px), "-y", String(py)], {
        timeout: 10000,
        env: this.env,
      });
      await execFileAsync(bin, ["click", "--repeat", String(count), code], {
        timeout: 10000,
        env: this.env,
      });
    } else if (name === "dotool") {
      const lines = [`mouseto ${px} ${py}`];
      for (let i = 0; i < count; i++) lines.push(`click ${btn}`);
      await runWithStdin(bin, [], `${lines.join("\n")}\n`, { env: this.env });
    } else if (name === "xdotool") {
      const xbtn = btn === "left" ? "1" : btn === "middle" ? "2" : "3";
      await execFileAsync(
        bin,
        ["mousemove", "--sync", String(px), String(py), "click", "--repeat", String(count), xbtn],
        { timeout: 10000, env: this.env }
      );
    }
    return { ok: true, backend: name, x: px, y: py, button: btn, clicks: count };
  }

  async drag({ x1, y1, x2, y2 } = {}) {
    if ([x1, y1, x2, y2].some((v) => typeof v !== "number")) {
      throw new Error("numeric x1, y1, x2, y2 are required");
    }
    const ax = Math.round(x1);
    const ay = Math.round(y1);
    const bx = Math.round(x2);
    const by = Math.round(y2);
    const { name, bin } = this._requirePointer();
    if (name === "powershell-win32") {
      await execFileAsync(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Add-Type -Namespace Win32 -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern bool SetCursorPos(int X, int Y); [DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, uint dwData, UIntPtr dwExtraInfo);'; [Win32.Mouse]::SetCursorPos(${ax}, ${ay}) | Out-Null; [Win32.Mouse]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero); Start-Sleep -Milliseconds 30; [Win32.Mouse]::SetCursorPos(${bx}, ${by}) | Out-Null; Start-Sleep -Milliseconds 30; [Win32.Mouse]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)`,
        ],
        { timeout: 10000, env: this.env, windowsHide: true }
      );
    } else if (name === "ydotool") {
      await execFileAsync(bin, ["mousemove", "--absolute", "-x", String(ax), "-y", String(ay)], {
        timeout: 10000,
        env: this.env,
      });
      await execFileAsync(bin, ["click", "0x40"], { timeout: 10000, env: this.env });
      await execFileAsync(bin, ["mousemove", "--absolute", "-x", String(bx), "-y", String(by)], {
        timeout: 10000,
        env: this.env,
      });
      await execFileAsync(bin, ["click", "0x80"], { timeout: 10000, env: this.env });
    } else if (name === "dotool") {
      await runWithStdin(
        bin,
        [],
        `mouseto ${ax} ${ay}\nbuttondown left\nmouseto ${bx} ${by}\nbuttonup left\n`,
        { env: this.env }
      );
    } else if (name === "xdotool") {
      await execFileAsync(
        bin,
        ["mousemove", "--sync", String(ax), String(ay), "mousedown", "1", "mousemove", "--sync", String(bx), String(by), "mouseup", "1"],
        { timeout: 10000, env: this.env }
      );
    }
    return { ok: true, backend: name, x1: ax, y1: ay, x2: bx, y2: by };
  }

  async scroll({ x, y, deltaY } = {}) {
    if (typeof deltaY !== "number" || deltaY === 0) {
      throw new Error("non-zero numeric deltaY is required");
    }
    const { name, bin } = this._requirePointer();
    if (typeof x === "number" && typeof y === "number") {
      await this.move({ x, y });
    }
    const steps = Math.max(1, Math.min(20, Math.round(Math.abs(deltaY) / 100) || 1));
    const wheelDir = deltaY > 0 ? -steps : steps;
    if (name === "powershell-win32") {
      const wheelDelta = (deltaY > 0 ? -120 : 120) * steps;
      await execFileAsync(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          `Add-Type -Namespace Win32 -Name Mouse -MemberDefinition '[DllImport("user32.dll")] public static extern void mouse_event(uint dwFlags, uint dx, uint dy, int dwData, UIntPtr dwExtraInfo);'; [Win32.Mouse]::mouse_event(0x0800, 0, 0, ${wheelDelta}, [UIntPtr]::Zero)`,
        ],
        { timeout: 10000, env: this.env, windowsHide: true }
      );
    } else if (name === "ydotool") {
      await execFileAsync(bin, ["mousemove", "--wheel", "-x", "0", "-y", String(wheelDir)], {
        timeout: 10000,
        env: this.env,
      });
    } else if (name === "dotool") {
      await runWithStdin(bin, [], `wheel ${wheelDir}\n`, { env: this.env });
    } else if (name === "xdotool") {
      const xbtn = deltaY > 0 ? "5" : "4";
      await execFileAsync(bin, ["click", "--repeat", String(steps), xbtn], {
        timeout: 10000,
        env: this.env,
      });
    }
    return { ok: true, backend: name, x: x ?? null, y: y ?? null, deltaY, steps };
  }

  async type({ text, submit = false } = {}) {
    if (typeof text !== "string") throw new Error("text is required");
    const { name, bin } = this._requireKeyboard();
    if (name === "powershell-win32") {
      const escaped = text.replace(/[+^%~(){}[\]]/g, "{$0}") + (submit ? "{ENTER}" : "");
      await runWithStdin(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Add-Type -AssemblyName System.Windows.Forms; $t = [Console]::In.ReadToEnd(); [System.Windows.Forms.SendKeys]::SendWait($t)",
        ],
        escaped,
        { env: this.env }
      );
    } else if (name === "wtype") {
      const args = ["--", text];
      await execFileAsync(bin, args, { timeout: 15000, env: this.env });
      if (submit) {
        await execFileAsync(bin, ["-k", "Return"], { timeout: 10000, env: this.env });
      }
    } else if (name === "ydotool") {
      await execFileAsync(bin, ["type", "--", text], { timeout: 15000, env: this.env });
      if (submit) {
        await execFileAsync(bin, ["key", "28:1", "28:0"], { timeout: 10000, env: this.env });
      }
    } else if (name === "dotool") {
      const script = submit ? `type ${text}\nkey enter\n` : `type ${text}\n`;
      await runWithStdin(bin, [], script, { env: this.env });
    } else if (name === "xdotool") {
      await execFileAsync(bin, ["type", "--clearmodifiers", "--", text], {
        timeout: 15000,
        env: this.env,
      });
      if (submit) {
        await execFileAsync(bin, ["key", "--clearmodifiers", "Return"], {
          timeout: 10000,
          env: this.env,
        });
      }
    }
    return { ok: true, backend: name, typed: text.length, submit: Boolean(submit) };
  }

  async key({ key } = {}) {
    const parsed = parseDesktopKeyChord(key);
    const { name, bin } = this._requireKeyboard();
    if (name === "powershell-win32") {
      const sendKeysMap = {
        Return: "{ENTER}",
        Escape: "{ESC}",
        Tab: "{TAB}",
        BackSpace: "{BS}",
        Delete: "{DEL}",
        space: " ",
        Up: "{UP}",
        Down: "{DOWN}",
        Left: "{LEFT}",
        Right: "{RIGHT}",
        Home: "{HOME}",
        End: "{END}",
        Page_Up: "{PGUP}",
        Page_Down: "{PGDN}",
      };
      const modPrefix = parsed.modifiers
        .map((m) => (m === "ctrl" ? "^" : m === "alt" ? "%" : m === "shift" ? "+" : ""))
        .join("");
      const keyToken = sendKeysMap[parsed.xKey] || (/^f\d{1,2}$/i.test(parsed.key) ? `{${parsed.key.toUpperCase()}}` : parsed.key);
      const seq = `${modPrefix}${keyToken}`;
      await runWithStdin(
        bin,
        [
          "-NoProfile",
          "-NonInteractive",
          "-Command",
          "Add-Type -AssemblyName System.Windows.Forms; $k = [Console]::In.ReadToEnd(); [System.Windows.Forms.SendKeys]::SendWait($k)",
        ],
        seq,
        { env: this.env }
      );
    } else if (name === "wtype") {
      const args = [];
      for (const m of parsed.modifiers) {
        const wmod = m === "super" ? "logo" : m;
        args.push("-M", wmod);
      }
      args.push("-k", parsed.xKey);
      for (const m of [...parsed.modifiers].reverse()) {
        const wmod = m === "super" ? "logo" : m;
        args.push("-m", wmod);
      }
      await execFileAsync(bin, args, { timeout: 10000, env: this.env });
    } else if (name === "ydotool") {
      if (parsed.evdevKey === null) {
        throw new Error(`Unsupported key for ydotool evdev mapping: ${parsed.key}`);
      }
      const seq = [
        ...parsed.evdevMods.map((c) => `${c}:1`),
        `${parsed.evdevKey}:1`,
        `${parsed.evdevKey}:0`,
        ...[...parsed.evdevMods].reverse().map((c) => `${c}:0`),
      ];
      await execFileAsync(bin, ["key", ...seq], { timeout: 10000, env: this.env });
    } else if (name === "dotool") {
      await runWithStdin(bin, [], `key ${parsed.xdotoolChord}\n`, { env: this.env });
    } else if (name === "xdotool") {
      await execFileAsync(bin, ["key", "--clearmodifiers", parsed.xdotoolChord], {
        timeout: 10000,
        env: this.env,
      });
    }
    return { ok: true, backend: name, key: parsed.raw, chord: parsed.xdotoolChord };
  }

  async clipboardGet() {
    const backends = detectDesktopBackends(this.env);
    if (!backends.clipboard?.pasteBin) {
      throw new Error(
        "No clipboard backend found (checked wl-paste, xclip, xsel). On Fedora install: sudo dnf install -y wl-clipboard"
      );
    }
    const { name, pasteBin } = backends.clipboard;
    let stdout = "";
    if (name === "powershell-win32") {
      ({ stdout } = await execFileAsync(
        pasteBin,
        ["-NoProfile", "-NonInteractive", "-Command", "$v = Get-Clipboard -Raw; if ($null -ne $v) { [Console]::Out.Write($v) }"],
        { timeout: 5000, env: this.env, windowsHide: true }
      ));
    } else if (name === "wl-clipboard") {
      ({ stdout } = await execFileAsync(pasteBin, ["--no-newline"], { timeout: 5000, env: this.env }));
    } else if (name === "xclip") {
      ({ stdout } = await execFileAsync(pasteBin, ["-o", "-selection", "clipboard"], {
        timeout: 5000,
        env: this.env,
      }));
    } else if (name === "xsel") {
      ({ stdout } = await execFileAsync(pasteBin, ["-ob"], { timeout: 5000, env: this.env }));
    }
    return { ok: true, backend: name, text: stdout };
  }

  async clipboardSet({ text } = {}) {
    if (typeof text !== "string") throw new Error("text is required");
    const backends = detectDesktopBackends(this.env);
    if (!backends.clipboard?.copyBin) {
      throw new Error(
        "No clipboard backend found (checked wl-copy, xclip, xsel). On Fedora install: sudo dnf install -y wl-clipboard"
      );
    }
    const { name, copyBin } = backends.clipboard;
    if (name === "powershell-win32") {
      await runWithStdin(
        copyBin,
        ["-NoProfile", "-NonInteractive", "-Command", "$t = [Console]::In.ReadToEnd(); Set-Clipboard -Value $t"],
        text,
        { env: this.env }
      );
    } else if (name === "wl-clipboard") {
      await runWithStdin(copyBin, [], text, { env: this.env });
    } else if (name === "xclip") {
      await runWithStdin(copyBin, ["-i", "-selection", "clipboard"], text, { env: this.env });
    } else if (name === "xsel") {
      await runWithStdin(copyBin, ["-ib"], text, { env: this.env });
    }
    return { ok: true, backend: name, bytes: Buffer.byteLength(text, "utf8") };
  }

  async openUrl({ url, browser } = {}) {
    if (!url || typeof url !== "string") throw new Error("url is required");
    const backends = detectDesktopBackends(this.env);
    const useFirefox = browser === "firefox";
    const bin = useFirefox ? backends.firefox : backends.launcher?.bin;
    if (!bin) {
      throw new Error(
        useFirefox
          ? "firefox binary not found in PATH."
          : "No URL launcher found (checked xdg-open, firefox)."
      );
    }
    const { name: launcherName } = backends.launcher || {};
    if (!useFirefox && launcherName === "powershell-win32") {
      const psUrl = url.replace(/'/g, "''");
      const child = spawn(bin, ["-NoProfile", "-NonInteractive", "-Command", `Start-Process '${psUrl}'`], {
        detached: true,
        stdio: "ignore",
        env: this.env,
        windowsHide: true,
      });
      child.unref();
      return { ok: true, launcher: "powershell-win32", url, pid: child.pid || null };
    }
    const child = spawn(bin, [url], {
      detached: true,
      stdio: "ignore",
      env: this.env,
    });
    child.unref();
    return { ok: true, launcher: path.basename(bin), url, pid: child.pid || null };
  }

  async executeTool(name, args = {}) {
    switch (name) {
      case "desktop_screen_info":
        return { data: await this.screenInfo() };
      case "desktop_screenshot":
        return { screenshot: await this.screenshot(args) };
      case "desktop_click":
        return { data: await this.click(args) };
      case "desktop_move":
        return { data: await this.move(args) };
      case "desktop_drag":
        return { data: await this.drag(args) };
      case "desktop_scroll":
        return { data: await this.scroll(args) };
      case "desktop_type":
        return { data: await this.type(args) };
      case "desktop_key":
        return { data: await this.key(args) };
      case "desktop_clipboard_get":
        return { data: await this.clipboardGet() };
      case "desktop_clipboard_set":
        return { data: await this.clipboardSet(args) };
      case "desktop_open_url":
        return { data: await this.openUrl(args) };
      case "firefox_list_tabs":
        return { data: await this.firefox.listTabs() };
      case "firefox_navigate":
        return { data: await this.firefox.navigate(args) };
      case "firefox_screenshot":
        return { screenshot: await this.firefox.screenshot({ ...args, screenshotDir: this.screenshotDir }) };
      case "firefox_eval":
        return { data: await this.firefox.evaluate(args) };
      case "firefox_click":
        return { data: await this.firefox.click(args) };
      case "firefox_type":
        return { data: await this.firefox.type(args) };
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  }

  shutdown() {
    this.firefox.close();
  }
}

export function ensureBridgeToken(tokenPath = DEFAULT_TOKEN_PATH) {
  const dir = path.dirname(tokenPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(tokenPath)) {
    const existing = fs.readFileSync(tokenPath, "utf8").trim();
    if (existing.length >= 16) {
      try {
        fs.chmodSync(tokenPath, 0o600);
      } catch {}
      return { token: existing, tokenPath, created: false };
    }
  }
  const token = crypto.randomBytes(32).toString("hex");
  const tmp = `${tokenPath}.tmp.${process.pid}.${crypto.randomBytes(3).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, tokenPath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
  return { token, tokenPath, created: true };
}

export function readBridgeToken(tokenPath = DEFAULT_TOKEN_PATH, env = process.env) {
  if (env.HOST_DESKTOP_BRIDGE_TOKEN) {
    return env.HOST_DESKTOP_BRIDGE_TOKEN.trim();
  }
  try {
    const raw = fs.readFileSync(tokenPath, "utf8").trim();
    return raw || null;
  } catch {
    return null;
  }
}

export function constantTimeTokenEqual(provided, expected) {
  if (typeof provided !== "string" || typeof expected !== "string" || !provided || !expected) {
    return false;
  }
  const a = crypto.createHash("sha256").update(provided, "utf8").digest();
  const b = crypto.createHash("sha256").update(expected, "utf8").digest();
  return crypto.timingSafeEqual(a, b);
}

export async function startHostDesktopBridge(opts = {}) {
  const port = opts.port !== undefined ? Number(opts.port) : DEFAULT_BRIDGE_PORT;
  const tokenPath = opts.tokenPath || DEFAULT_TOKEN_PATH;
  const { token, created } = ensureBridgeToken(tokenPath);
  const backend = opts.backend || new HostDesktopBackend(opts);

  const server = http.createServer(async (req, res) => {
    const sendJson = (status, body) => {
      const payload = JSON.stringify(body);
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": Buffer.byteLength(payload),
        "Cache-Control": "no-store",
      });
      res.end(payload);
    };

    if (req.method === "GET" && req.url === "/health") {
      sendJson(200, { ok: true, service: "host-desktop-bridge", version: "1.0.0" });
      return;
    }

    if (req.method !== "POST" || req.url !== "/rpc") {
      sendJson(404, { ok: false, error: "Not found" });
      return;
    }

    const authHeader = String(req.headers.authorization || "");
    const bearer = authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (!constantTimeTokenEqual(bearer, token)) {
      sendJson(401, { ok: false, error: "Unauthorized" });
      return;
    }

    let bodyRaw = "";
    try {
      bodyRaw = await new Promise((resolve, reject) => {
        const chunks = [];
        let size = 0;
        req.on("data", (chunk) => {
          size += chunk.length;
          if (size > MAX_RPC_BODY_BYTES) {
            reject(new Error("Request body too large"));
            req.destroy();
            return;
          }
          chunks.push(chunk);
        });
        req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
        req.on("error", reject);
      });
    } catch (err) {
      sendJson(413, { ok: false, error: err?.message || "Failed to read request body" });
      return;
    }

    let parsed;
    try {
      parsed = JSON.parse(bodyRaw);
    } catch {
      sendJson(400, { ok: false, error: "Invalid JSON body" });
      return;
    }

    const toolName = parsed?.tool;
    const toolArgs = parsed?.args || {};
    if (!toolName || typeof toolName !== "string") {
      sendJson(400, { ok: false, error: "Missing tool name" });
      return;
    }

    try {
      const result = await backend.executeTool(toolName, toolArgs);
      sendJson(200, { ok: true, result });
    } catch (err) {
      sendJson(500, { ok: false, error: err?.message || String(err) });
    }
  });

  // Always bind strictly to 127.0.0.1, never 0.0.0.0.
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", resolve);
  });

  const addr = server.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;
  return {
    server,
    backend,
    host: "127.0.0.1",
    port: actualPort,
    url: `http://127.0.0.1:${actualPort}`,
    tokenPath,
    tokenCreated: created,
    close: () =>
      new Promise((resolve) => {
        backend.shutdown();
        server.close(() => resolve());
      }),
  };
}
