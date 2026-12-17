"use strict";

const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");

const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_TIMEOUT_MS = 90_000;
const CDP_DISCOVERY_TIMEOUT_MS = 15_000;

/**
 * Resolve a usable X11 DISPLAY. The Antigravity Electron main process that
 * spawns the sign-in browser can run without DISPLAY set (its children keep
 * one), which makes the spawned Chrome open on no visible X server and the
 * sign-in modal hang. Picking the user's live display keeps the window visible.
 */
function resolveActiveDisplay() {
  if (process.platform !== "linux") return null;
  const envDisplay = typeof process.env.DISPLAY === "string" ? process.env.DISPLAY.trim() : "";
  if (envDisplay) return envDisplay;
  try {
    const uid = typeof process.getuid === "function" ? process.getuid() : null;
    const entries = fs
      .readdirSync("/tmp/.X11-unix", { withFileTypes: true })
      .filter((d) => /^X\d+$/.test(d.name))
      .map((d) => {
        const full = path.join("/tmp/.X11-unix", d.name);
        let st = null;
        try {
          st = fs.statSync(full);
        } catch {
          return null;
        }
        if (uid !== null && st.uid !== uid) return null;
        return { display: `:${d.name.slice(1)}`, mtimeMs: st.mtimeMs || 0 };
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (entries.length > 0) return entries[0].display;
  } catch {}
  return ":0";
}

const DEFAULT_ANTIGRAVITY_OAUTH_SCOPES = [
  "openid",
  "https://www.googleapis.com/auth/userinfo.email",
  "https://www.googleapis.com/auth/userinfo.profile",
  "https://www.googleapis.com/auth/cloud-platform",
  "https://www.googleapis.com/auth/cclog",
  "https://www.googleapis.com/auth/experimentsandconfigs",
];

function isExecutableFile(filePath) {
  if (!filePath || typeof filePath !== "string") return false;
  try {
    const st = fs.statSync(filePath);
    if (!st.isFile()) return false;
    if (process.platform === "win32") return true;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function findInPath(binNames) {
  const envPath = process.env.PATH || "";
  const dirs = envPath.split(path.delimiter).filter(Boolean);
  for (const name of binNames) {
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

function findPatchrightOrPlaywrightChromium() {
  // Check installed patchright npm package if resolvable.
  try {
    const pr = require("patchright");
    const exe = pr?.chromium?.executablePath?.();
    if (exe && isExecutableFile(exe)) return exe;
  } catch {}

  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const roots = [];
  if (process.env.PLAYWRIGHT_BROWSERS_PATH && process.env.PLAYWRIGHT_BROWSERS_PATH !== "0") {
    roots.push(path.resolve(process.env.PLAYWRIGHT_BROWSERS_PATH));
  }
  if (process.platform === "darwin") {
    roots.push(path.join(home, "Library", "Caches", "ms-playwright"));
  } else if (process.platform === "win32") {
    roots.push(path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "ms-playwright"));
  } else {
    roots.push(path.join(process.env.XDG_CACHE_HOME || path.join(home, ".cache"), "ms-playwright"));
  }

  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    let entries = [];
    try {
      entries = fs
        .readdirSync(root, { withFileTypes: true })
        .filter((d) => d.isDirectory() && /^chromium-\d+/i.test(d.name))
        .map((d) => d.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }));
    } catch {
      continue;
    }
    for (const dirName of entries) {
      const base = path.join(root, dirName);
      const relCandidates =
        process.platform === "darwin"
          ? [
              path.join("chrome-mac", "Chromium.app", "Contents", "MacOS", "Chromium"),
              path.join("chrome-mac-arm64", "Chromium.app", "Contents", "MacOS", "Chromium"),
            ]
          : process.platform === "win32"
            ? [path.join("chrome-win", "chrome.exe"), path.join("chrome-win64", "chrome.exe")]
            : [path.join("chrome-linux", "chrome"), path.join("chrome-linux64", "chrome")];
      for (const rel of relCandidates) {
        const candidate = path.join(base, rel);
        if (isExecutableFile(candidate)) return candidate;
      }
    }
  }
  return null;
}

function findSystemChromeBinary() {
  if (process.platform === "darwin") {
    const macCandidates = [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
      "/Applications/Brave Browser.app/Contents/MacOS/Brave Browser",
      "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
    ];
    for (const p of macCandidates) {
      if (isExecutableFile(p)) return p;
    }
    return null;
  }

  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const progFiles = process.env.PROGRAMFILES || "C:\\Program Files";
    const progFiles86 = process.env["PROGRAMFILES(X86)"] || "C:\\Program Files (x86)";
    const winCandidates = [
      path.join(localAppData, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(progFiles, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(progFiles86, "Google", "Chrome", "Application", "chrome.exe"),
      path.join(localAppData, "Chromium", "Application", "chrome.exe"),
      path.join(localAppData, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      path.join(progFiles, "BraveSoftware", "Brave-Browser", "Application", "brave.exe"),
      path.join(progFiles86, "Microsoft", "Edge", "Application", "msedge.exe"),
      path.join(progFiles, "Microsoft", "Edge", "Application", "msedge.exe"),
    ];
    for (const p of winCandidates) {
      if (isExecutableFile(p)) return p;
    }
    return null;
  }

  const fromPath = findInPath([
    "google-chrome-stable",
    "google-chrome",
    "chromium",
    "chromium-browser",
    "brave-browser",
    "microsoft-edge-stable",
    "microsoft-edge",
  ]);
  if (fromPath) return fromPath;

  const linuxCandidates = [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/local/bin/google-chrome-stable",
    "/usr/local/bin/google-chrome",
    "/opt/google/chrome/chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
    "/usr/bin/brave-browser",
    "/usr/local/bin/brave-browser",
    "/opt/brave.com/brave/brave",
    "/usr/bin/microsoft-edge-stable",
    "/usr/bin/microsoft-edge",
  ];
  for (const p of linuxCandidates) {
    if (isExecutableFile(p)) return p;
  }
  return null;
}

/**
 * Discover a real Chrome/Chromium or Patchright Chromium binary.
 * Prefers explicit override, then Patchright/Playwright Chromium if installed,
 * then system Chrome/Chromium/Brave/Edge. Never returns Electron.
 */
function findRealBrowserBinary(opts = {}) {
  const override = opts.browserPath || process.env.AGY_AUTH_BROWSER || process.env.CHROME_PATH;
  if (override && isExecutableFile(override)) return override;

  if (opts.preferSystem) {
    return findSystemChromeBinary() || findPatchrightOrPlaywrightChromium();
  }
  return findPatchrightOrPlaywrightChromium() || findSystemChromeBinary();
}

function resolveBrowserAuthProfileDir(provider = "default") {
  const safeProvider =
    String(provider || "default")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-") || "default";
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const stateBase =
    process.env.AGY_ACCOUNT_STATE_DIR ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy-account")
      : path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "agy-account"));
  return path.join(stateBase, "browser-auth", safeProvider);
}

/**
 * Build Chrome launch flags that omit --enable-automation and --headless so
 * Google OAuth treats the session as a normal user-launched Chrome browser.
 */
function buildChromeLaunchArgs(profileDir, targetUrl, opts = {}) {
  const args = [
    `--user-data-dir=${profileDir}`,
    "--no-sandbox",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-blink-features=AutomationControlled",
    `--window-size=${opts.windowSize || "1180,840"}`,
  ];
  if (opts.enableCdp !== false) {
    args.push("--remote-debugging-port=0");
  }
  if (targetUrl) {
    args.push(targetUrl);
  }
  return args;
}

function deduplicateCookies(rawCookies) {
  const seen = new Map();
  for (const c of Array.isArray(rawCookies) ? rawCookies : []) {
    if (!c || !c.name || typeof c.value !== "string") continue;
    const key = `${c.name}|${c.domain || ""}|${c.path || "/"}`;
    seen.set(key, {
      name: String(c.name),
      value: String(c.value),
      domain: String(c.domain || ""),
      path: String(c.path || "/"),
      secure: Boolean(c.secure),
      httpOnly: Boolean(c.httpOnly),
    });
  }
  return [...seen.values()];
}

function buildCookieHeader(cookies) {
  const byName = new Map();
  for (const c of Array.isArray(cookies) ? cookies : []) {
    if (!c?.name) continue;
    byName.set(c.name, c.value);
  }
  return [...byName.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function filterCookiesForProvider(provider, allCookies) {
  const list = Array.isArray(allCookies) ? allCookies : [];
  if (provider === "aistudio") {
    return deduplicateCookies(
      list.filter((c) => {
        const d = String(c?.domain || "").toLowerCase();
        return d === "google.com" || d === ".google.com" || d.endsWith(".google.com");
      })
    );
  }
  if (provider === "chatgpt") {
    return deduplicateCookies(
      list.filter((c) => {
        const d = String(c?.domain || "").toLowerCase();
        return (
          d === "chatgpt.com" ||
          d === ".chatgpt.com" ||
          d.endsWith(".chatgpt.com") ||
          d === "openai.com" ||
          d === ".openai.com" ||
          d.endsWith(".openai.com")
        );
      })
    );
  }
  return deduplicateCookies(list);
}

function extractAiStudioSapisid(cookies) {
  const byName = new Map((Array.isArray(cookies) ? cookies : []).map((c) => [c.name, c.value]));
  return byName.get("SAPISID") || byName.get("__Secure-3PAPISID") || byName.get("__Secure-1PAPISID") || "";
}

function hasAiStudioAuthCookies(cookies) {
  return Boolean(extractAiStudioSapisid(cookies));
}

function hasChatGptAuthCookies(cookies) {
  const list = Array.isArray(cookies) ? cookies : [];
  const hasNextAuth = list.some(
    (c) =>
      c?.name === "__Secure-next-auth.session-token" ||
      String(c?.name || "").startsWith("__Secure-next-auth.session-token.")
  );
  if (hasNextAuth) return true;
  const hasOaiDid = list.some((c) => c?.name === "oai-did" && Boolean(c.value));
  const hasSessionHint = list.some(
    (c) => c?.name === "__Host-next-auth.csrf-token" || c?.name === "_puid" || c?.name === "oai-sc"
  );
  return hasOaiDid && hasSessionHint;
}

/**
 * Accept JSON browser cookie exports, Netscape cookies.txt, and Cookie headers.
 * Keep only the target provider's cookies so a saved session never includes
 * unrelated sites from a whole-browser export.
 */
function parseImportedCookies(input, provider) {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  if (!["aistudio", "chatgpt"].includes(normalizedProvider)) {
    throw new Error("Unsupported cookie import provider");
  }
  let data = input;
  if (typeof data === "string") {
    const raw = data.trim();
    if (!raw) throw new Error("Cookie import is empty");
    if (/^[\[{]/.test(raw)) {
      try {
        data = JSON.parse(raw);
      } catch {
        throw new Error("Cookie import is not valid JSON");
      }
    } else if (/^# Netscape HTTP Cookie File|^#HttpOnly_|\t/.test(raw)) {
      data = raw.split(/\r?\n/).map((line) => {
        if (!line || (line.startsWith("#") && !line.startsWith("#HttpOnly_"))) return null;
        const fields = line.replace(/^#HttpOnly_/, "").split("\t");
        if (fields.length < 7) return null;
        return {
          domain: fields[0],
          path: fields[2] || "/",
          secure: fields[3] === "TRUE",
          name: fields[5],
          value: fields.slice(6).join("\t"),
        };
      }).filter(Boolean);
    } else {
      const cookieString = raw.replace(/^Cookie:\s*/i, "");
      const domain = normalizedProvider === "aistudio" ? ".google.com" : ".chatgpt.com";
      data = cookieString.split(";").map((part) => {
        const equal = part.indexOf("=");
        return equal > 0 ? { domain, path: "/", name: part.slice(0, equal).trim(), value: part.slice(equal + 1).trim() } : null;
      }).filter(Boolean);
    }
  }
  const list = Array.isArray(data)
    ? data
    : Array.isArray(data?.cookies) && data.cookies.length
      ? data.cookies
      : typeof data?.cookieHeader === "string"
        ? parseImportedCookies(data.cookieHeader, normalizedProvider)
        : [];
  return filterCookiesForProvider(normalizedProvider, list);
}

async function buildImportedWebSession(provider, input, opts = {}) {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  let parsed = input;
  if (typeof input === "string" && /^[\[{]/.test(input.trim())) {
    try {
      parsed = JSON.parse(input);
    } catch {
      throw new Error("Cookie import is not valid JSON");
    }
  }
  const cookies = parseImportedCookies(parsed, normalizedProvider);
  const cookieHeader = buildCookieHeader(cookies);
  if (!cookies.length || !cookieHeader) {
    throw new Error("Cookie import has no cookies for the selected provider");
  }

  if (normalizedProvider === "aistudio") {
    const sapisid = extractAiStudioSapisid(cookies);
    if (!sapisid) throw new Error("Google AI Studio cookie import needs SAPISID");
    return {
      cookies,
      cookieHeader,
      sapisid,
      email: String(parsed?.email || "").trim(),
      authUser: String(parsed?.authUser || "0").trim() || "0",
      clientKey: String(parsed?.clientKey || "").trim(),
      availableModels: Array.isArray(parsed?.availableModels) ? parsed.availableModels : [],
    };
  }

  let accessToken = typeof parsed?.accessToken === "string" ? parsed.accessToken.trim() : "";
  let email = typeof parsed?.email === "string" ? parsed.email.trim() : "";
  if (!accessToken) {
    const fetchSession = typeof opts.fetchSession === "function"
      ? opts.fetchSession
      : async () => {
          const response = await httpsJsonRequest("https://chatgpt.com/api/auth/session", {
            headers: { Cookie: cookieHeader, Accept: "application/json" },
            timeoutMs: 8000,
          });
          return response.statusCode === 200 ? response.json : null;
        };
    let session = null;
    try {
      session = await fetchSession(cookieHeader);
    } catch {}
    accessToken = typeof session?.accessToken === "string" ? session.accessToken.trim() : "";
    if (!email) email = typeof session?.user?.email === "string" ? session.user.email.trim() : "";
  }
  if (!accessToken) {
    throw new Error("ChatGPT cookies did not yield an access token. Sign in with Chrome or import a session JSON with accessToken.");
  }
  return {
    cookies,
    cookieHeader,
    accessToken,
    email,
    availableModels: Array.isArray(parsed?.availableModels) ? parsed.availableModels : [],
  };
}

function httpGetJson(urlStr, timeoutMs = 5000) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
        } catch (err) {
          reject(err);
        }
      });
    });
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy(new Error(`HTTP timeout: ${urlStr}`));
    });
  });
}

function httpsJsonRequest(urlStr, opts = {}) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const req = https.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || 443,
        path: parsed.pathname + parsed.search,
        method: opts.method || "GET",
        headers: opts.headers || {},
        timeout: opts.timeoutMs || 15_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = JSON.parse(raw);
          } catch {}
          resolve({ statusCode: res.statusCode || 0, json, raw });
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => req.destroy(new Error(`HTTPS timeout: ${urlStr}`)));
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

/**
 * Minimal CDP WebSocket client using Node's built-in global WebSocket, with a
 * raw RFC 6455 loopback fallback for older Electron/Node runtimes.
 */
class CdpClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;
    this.ws = null;
    this.rawSocket = null;
    this.rawBuf = Buffer.alloc(0);
  }

  connect() {
    if (typeof globalThis.WebSocket === "function") {
      return this._connectNative();
    }
    return this._connectRaw();
  }

  _connectNative() {
    return new Promise((resolve, reject) => {
      const ws = new globalThis.WebSocket(this.wsUrl);
      this.ws = ws;
      let opened = false;
      ws.addEventListener("open", () => {
        opened = true;
        resolve(this);
      });
      ws.addEventListener("error", (ev) => {
        const err = new Error(ev?.message || `CDP WebSocket error: ${this.wsUrl}`);
        if (!opened) reject(err);
        this._rejectAll(err);
      });
      ws.addEventListener("close", () => {
        this.closed = true;
        this._rejectAll(new Error("CDP WebSocket closed"));
      });
      ws.addEventListener("message", (ev) => {
        this._handleMessage(String(ev.data || ""));
      });
    });
  }

  _connectRaw() {
    return new Promise((resolve, reject) => {
      const parsed = new URL(this.wsUrl);
      const key = crypto.randomBytes(16).toString("base64");
      const req = http.request({
        hostname: parsed.hostname,
        port: Number(parsed.port) || 80,
        path: parsed.pathname + parsed.search,
        headers: {
          Connection: "Upgrade",
          Upgrade: "websocket",
          "Sec-WebSocket-Key": key,
          "Sec-WebSocket-Version": "13",
        },
      });
      req.on("upgrade", (_res, socket, head) => {
        this.rawSocket = socket;
        if (head && head.length) {
          this.rawBuf = Buffer.concat([this.rawBuf, head]);
          this._drainRawFrames();
        }
        socket.on("data", (chunk) => {
          this.rawBuf = Buffer.concat([this.rawBuf, chunk]);
          this._drainRawFrames();
        });
        socket.on("close", () => {
          this.closed = true;
          this._rejectAll(new Error("CDP socket closed"));
        });
        socket.on("error", (err) => {
          this.closed = true;
          this._rejectAll(err);
        });
        resolve(this);
      });
      req.on("error", reject);
      req.end();
    });
  }

  _drainRawFrames() {
    while (this.rawBuf.length >= 2) {
      const first = this.rawBuf[0];
      const second = this.rawBuf[1];
      const opcode = first & 0x0f;
      const masked = (second & 0x80) !== 0;
      let len = second & 0x7f;
      let offset = 2;
      if (len === 126) {
        if (this.rawBuf.length < 4) return;
        len = this.rawBuf.readUInt16BE(2);
        offset = 4;
      } else if (len === 127) {
        if (this.rawBuf.length < 10) return;
        len = Number(this.rawBuf.readBigUInt64BE(2));
        offset = 10;
      }
      const maskBytes = masked ? 4 : 0;
      if (this.rawBuf.length < offset + maskBytes + len) return;
      let payload = this.rawBuf.subarray(offset + maskBytes, offset + maskBytes + len);
      if (masked) {
        const mask = this.rawBuf.subarray(offset, offset + 4);
        const unmasked = Buffer.alloc(len);
        for (let i = 0; i < len; i++) unmasked[i] = payload[i] ^ mask[i & 3];
        payload = unmasked;
      }
      this.rawBuf = this.rawBuf.subarray(offset + maskBytes + len);
      if (opcode === 0x8) {
        this.close();
        return;
      }
      if (opcode === 0x9) {
        this._sendRawFrame(0x0a, payload);
        continue;
      }
      if (opcode === 0x1) {
        this._handleMessage(payload.toString("utf8"));
      }
    }
  }

  _sendRawFrame(opcode, payloadBuf) {
    if (!this.rawSocket || this.rawSocket.destroyed) return;
    const len = payloadBuf.length;
    const mask = crypto.randomBytes(4);
    let header;
    if (len < 126) {
      header = Buffer.alloc(2);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | len;
    } else if (len < 65536) {
      header = Buffer.alloc(4);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 126;
      header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.alloc(10);
      header[0] = 0x80 | opcode;
      header[1] = 0x80 | 127;
      header.writeBigUInt64BE(BigInt(len), 2);
    }
    const masked = Buffer.alloc(len);
    for (let i = 0; i < len; i++) masked[i] = payloadBuf[i] ^ mask[i & 3];
    this.rawSocket.write(Buffer.concat([header, mask, masked]));
  }

  _handleMessage(raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (msg && typeof msg.id === "number" && this.pending.has(msg.id)) {
      const { resolve, reject, timer } = this.pending.get(msg.id);
      this.pending.delete(msg.id);
      clearTimeout(timer);
      if (msg.error) {
        reject(new Error(msg.error.message || JSON.stringify(msg.error)));
      } else {
        resolve(msg.result);
      }
    }
  }

  _rejectAll(err) {
    for (const { reject, timer } of this.pending.values()) {
      clearTimeout(timer);
      reject(err);
    }
    this.pending.clear();
  }

  send(method, params = {}, timeoutMs = 10_000) {
    if (this.closed) {
      return Promise.reject(new Error("CDP client is closed"));
    }
    const id = this.nextId++;
    const payload = JSON.stringify({ id, method, params });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP timeout: ${method}`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        if (this.ws) {
          this.ws.send(payload);
        } else if (this.rawSocket) {
          this._sendRawFrame(0x1, Buffer.from(payload, "utf8"));
        } else {
          throw new Error("CDP client not connected");
        }
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  close() {
    this.closed = true;
    this._rejectAll(new Error("CDP client closed"));
    try {
      if (this.ws) this.ws.close();
    } catch {}
    try {
      if (this.rawSocket) this.rawSocket.destroy();
    } catch {}
  }
}

function terminateChildProcess(child) {
  if (!child || child.exitCode !== null || child.killed) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(killTimer);
      resolve();
    };
    child.once("exit", finish);
    try {
      child.kill("SIGTERM");
    } catch {
      finish();
      return;
    }
    const killTimer = setTimeout(() => {
      try {
        if (child.exitCode === null) child.kill("SIGKILL");
      } catch {}
      finish();
    }, 2000);
  });
}

function waitForCdpEndpoint(child, profileDir, timeoutMs = CDP_DISCOVERY_TIMEOUT_MS) {
  return new Promise((resolve, reject) => {
    let settled = false;
    let stderrBuf = "";
    const activePortPath = path.join(profileDir, "DevToolsActivePort");

    const finish = (err, result) => {
      if (settled) return;
      settled = true;
      clearInterval(pollTimer);
      clearTimeout(timeoutTimer);
      if (err) reject(err);
      else resolve(result);
    };

    const parseWsUrl = (wsUrl) => {
      try {
        const u = new URL(wsUrl);
        if (u.protocol !== "ws:" || !["127.0.0.1", "localhost", "[::1]"].includes(u.hostname)) return null;
        return { wsUrl, port: Number(u.port) || 0 };
      } catch {
        return null;
      }
    };

    const onStderr = (chunk) => {
      stderrBuf += chunk.toString("utf8");
      const m = stderrBuf.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        const parsed = parseWsUrl(m[1].trim());
        if (parsed) finish(null, parsed);
      }
    };

    if (child.stderr) {
      child.stderr.on("data", onStderr);
    }

    child.once("exit", (code) => {
      finish(new Error(`Browser exited before DevTools endpoint was ready (code ${code})`));
    });
    child.once("error", (err) => {
      finish(err);
    });

    const pollTimer = setInterval(() => {
      try {
        if (!fs.existsSync(activePortPath)) return;
        const lines = fs
          .readFileSync(activePortPath, "utf8")
          .split(/\r?\n/)
          .map((l) => l.trim())
          .filter(Boolean);
        const port = Number(lines[0]);
        const wsPath = lines[1] || "";
        if (Number.isInteger(port) && port > 0 && wsPath.startsWith("/")) {
          finish(null, { wsUrl: `ws://127.0.0.1:${port}${wsPath}`, port });
        }
      } catch {}
    }, 150);

    const timeoutTimer = setTimeout(() => {
      finish(new Error("Timed out waiting for Chrome DevToolsActivePort"));
    }, timeoutMs);
  });
}

async function evaluateInPageTarget(port, urlMatcher, expression) {
  if (!port) return null;
  let targets = [];
  try {
    targets = await httpGetJson(`http://127.0.0.1:${port}/json/list`, 4000);
  } catch {
    return null;
  }
  const page = (Array.isArray(targets) ? targets : []).find(
    (t) => t && t.type === "page" && t.webSocketDebuggerUrl && urlMatcher(String(t.url || ""))
  );
  if (!page) return null;
  const pageClient = new CdpClient(page.webSocketDebuggerUrl);
  try {
    await pageClient.connect();
    const res = await pageClient.send(
      "Runtime.evaluate",
      {
        expression,
        awaitPromise: true,
        returnByValue: true,
      },
      10_000
    );
    return res?.result?.value ?? null;
  } catch {
    return null;
  } finally {
    pageClient.close();
  }
}

const AISTUDIO_META_EXPR = `(() => {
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

const CHATGPT_SESSION_EXPR = `fetch("/api/auth/session", { credentials: "include" })
  .then((r) => (r.ok ? r.json() : null))
  .catch(() => null)`;

function buildChatGptModelsExpr(accessToken) {
  return `fetch("/backend-api/models", {
    credentials: "include",
    headers: { Authorization: "Bearer " + ${JSON.stringify(accessToken)}, Accept: "application/json" }
  }).then((r) => (r.ok ? r.json() : null))
    .then((d) => Array.isArray(d?.models) ? d.models.map((m) => ({ id: m?.slug || "", label: m?.title || m?.slug || "" })).filter((m) => m.id) : [])
    .catch(() => [])`;
}

/**
 * Open a URL in a real Chrome/Chromium or Patchright browser with an isolated
 * profile and without automation flags.
 */
function openUrlInRealBrowser(url, opts = {}) {
  const browserPath = findRealBrowserBinary(opts);
  if (!browserPath) {
    throw new Error("No real Chrome, Chromium, or Patchright browser binary found");
  }
  const profileDir = opts.profileDir || resolveBrowserAuthProfileDir(opts.provider || "antigravity");
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
  const args = buildChromeLaunchArgs(profileDir, url, {
    enableCdp: Boolean(opts.enableCdp),
    windowSize: opts.windowSize,
  });
  // Force a visible DISPLAY so the window never opens on a dead X server.
  const display = resolveActiveDisplay();
  const child = spawn(browserPath, args, {
    stdio: ["ignore", "ignore", "pipe"],
    detached: false,
    env: { ...process.env, ...(display ? { DISPLAY: display } : {}) },
  });
  return {
    child,
    browserPath,
    profileDir,
    close: () => terminateChildProcess(child),
  };
}

/**
 * Launch a real Chrome/Chromium browser for interactive web sign-in (Google AI
 * Studio or ChatGPT), poll CDP cookies every 1.5s, and return the captured
 * session once authenticated.
 */
async function signInWithRealBrowser(provider, opts = {}) {
  const normalizedProvider = String(provider || "").trim().toLowerCase();
  if (normalizedProvider !== "aistudio" && normalizedProvider !== "chatgpt") {
    throw new Error(`Unsupported real browser auth provider: ${provider}`);
  }
  const browserPath = findRealBrowserBinary(opts);
  if (!browserPath) {
    throw new Error("No visible browser available for sign-in; paste cookies instead.");
  }
  // Force a visible DISPLAY so the window never opens on a dead X server.
  const display = resolveActiveDisplay();
  if (process.platform === "linux" && !display) {
    throw new Error("No visible browser available for sign-in; paste cookies instead.");
  }

  const targetUrl =
    opts.targetUrl ||
    (normalizedProvider === "aistudio" ? "https://aistudio.google.com/prompts/new_chat" : "https://chatgpt.com");
  const profileDir = opts.profileDir || resolveBrowserAuthProfileDir(normalizedProvider);
  fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });

  // Remove any stale DevToolsActivePort from a previous crashed run.
  const activePortPath = path.join(profileDir, "DevToolsActivePort");
  try {
    if (fs.existsSync(activePortPath)) fs.unlinkSync(activePortPath);
  } catch {}

  const args = buildChromeLaunchArgs(profileDir, targetUrl, {
    enableCdp: true,
    windowSize: opts.windowSize,
  });
  const child = spawn(browserPath, args, {
    stdio: ["ignore", "pipe", "pipe"],
    detached: false,
    env: { ...process.env, ...(display ? { DISPLAY: display } : {}) },
  });

  let cdp = null;
  let browserClosed = false;
  child.once("exit", () => {
    browserClosed = true;
  });

  try {
    const { wsUrl, port } = await waitForCdpEndpoint(child, profileDir);
    cdp = new CdpClient(wsUrl);
    await cdp.connect();

    let userAgent = "";
    try {
      const ver = await cdp.send("Browser.getVersion", {}, 5000);
      if (typeof ver?.userAgent === "string") userAgent = ver.userAgent;
    } catch {
      try {
        const ver = await httpGetJson(`http://127.0.0.1:${port}/json/version`, 4000);
        if (typeof ver?.["User-Agent"] === "string") userAgent = ver["User-Agent"];
      } catch {}
    }

    const pollIntervalMs = Number(opts.pollIntervalMs) > 0 ? Number(opts.pollIntervalMs) : DEFAULT_POLL_INTERVAL_MS;
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS;
    const deadline = Date.now() + timeoutMs;

    while (!browserClosed && Date.now() < deadline) {
      try {
        const cookieResp = await cdp.send("Storage.getCookies", {}, 6000);
        const rawCookies = Array.isArray(cookieResp?.cookies) ? cookieResp.cookies : [];
        const cookies = filterCookiesForProvider(normalizedProvider, rawCookies);
        const cookieHeader = buildCookieHeader(cookies);

        let pageUrls = [];
        try {
          const targetResp = await cdp.send("Target.getTargets", {}, 4000);
          pageUrls = (Array.isArray(targetResp?.targetInfos) ? targetResp.targetInfos : [])
            .filter((t) => t && t.type === "page")
            .map((t) => String(t.url || ""));
        } catch {}

        if (normalizedProvider === "aistudio" && hasAiStudioAuthCookies(cookies)) {
          const sapisid = extractAiStudioSapisid(cookies);
          const onAiStudio = pageUrls.some(
            (u) => /^https:\/\/aistudio\.google\.com\//i.test(u) && !/accounts\.google\.com/i.test(u)
          );
          const captured = {
            cookies,
            cookieHeader,
            userAgent,
            sapisid,
            email: "",
            clientKey: "",
            authUser: "0",
            availableModels: [],
            browserPath,
            profileDir,
          };
          if (onAiStudio) {
            const meta = await evaluateInPageTarget(
              port,
              (u) => /^https:\/\/aistudio\.google\.com\//i.test(u) && !/accounts\.google\.com/i.test(u),
              AISTUDIO_META_EXPR
            );
            if (meta && typeof meta === "object") {
              captured.email = String(meta.email || "").trim();
              captured.clientKey = String(meta.clientKey || "").trim();
              captured.authUser = String(meta.authUser || "0").trim() || "0";
              if (Array.isArray(meta.availableModels)) {
                captured.availableModels = meta.availableModels
                  .filter((id) => typeof id === "string" && id.trim())
                  .map((id) => ({ id: id.trim(), label: id.trim() }));
              }
            }
            return captured;
          }
        }

        if (normalizedProvider === "chatgpt") {
          const onChatGpt = pageUrls.some(
            (u) => /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//i.test(u) && !/auth0?\.openai\.com/i.test(u)
          );
          if (onChatGpt) {
            const sessionData = await evaluateInPageTarget(
              port,
              (u) => /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//i.test(u) && !/auth0?\.openai\.com/i.test(u),
              CHATGPT_SESSION_EXPR
            );
            const accessToken =
              typeof sessionData?.accessToken === "string" ? sessionData.accessToken.trim() : "";
            const email =
              (typeof sessionData?.user?.email === "string" && sessionData.user.email.trim()) ||
              (typeof sessionData?.user?.name === "string" && sessionData.user.name.trim()) ||
              "";
            if (accessToken) {
              let availableModels = [];
              try {
                const pageModels = await evaluateInPageTarget(
                  port,
                  (u) => /^https:\/\/(chatgpt\.com|chat\.openai\.com)\//i.test(u),
                  buildChatGptModelsExpr(accessToken)
                );
                if (Array.isArray(pageModels) && pageModels.length > 0) {
                  availableModels = pageModels;
                }
              } catch {}
              return {
                cookies,
                cookieHeader,
                userAgent,
                accessToken,
                email,
                availableModels,
                browserPath,
                profileDir,
              };
            }
          }
          // A cookie alone cannot be saved by accountProxy as a ChatGPT account.
          // Keep polling for an actual access token, even if cookies are present.
        }
      } catch {
        if (browserClosed) break;
      }

      await new Promise((r) => setTimeout(r, pollIntervalMs));
    }

    if (browserClosed) {
      throw new Error(
        `Browser closed before ${normalizedProvider === "aistudio" ? "Google AI Studio" : "ChatGPT"} session was captured`
      );
    }
    throw new Error(
      `Timed out waiting for ${normalizedProvider === "aistudio" ? "Google AI Studio" : "ChatGPT"} sign-in and session capture`
    );
  } finally {
    if (cdp) {
      try {
        await cdp.send("Browser.close", {}, 2000);
      } catch {}
      cdp.close();
    }
    await terminateChildProcess(child);
  }
}

function decodeJwtEmail(idToken) {
  try {
    if (typeof idToken !== "string") return "";
    const parts = idToken.split(".");
    if (parts.length !== 3) return "";
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof claims?.email === "string" ? claims.email.trim() : "";
  } catch {
    return "";
  }
}

/**
 * Run a Google OAuth 2.0 loopback flow in a real Chrome/Chromium/Patchright
 * browser, exchange the authorization code for tokens, and fetch the user's
 * email from Google's userinfo endpoint.
 */
async function runGoogleOAuthLoopback(opts = {}) {
  const clientId = String(opts.clientId || "").trim();
  const clientSecret = String(opts.clientSecret || "").trim();
  if (!clientId || !clientSecret) {
    throw new Error("Google OAuth requires clientId and clientSecret");
  }
  const scopes =
    Array.isArray(opts.scopes) && opts.scopes.length > 0 ? opts.scopes : DEFAULT_ANTIGRAVITY_OAUTH_SCOPES;
  const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_TIMEOUT_MS;
  const tokenUrl = opts.tokenUrl || process.env.AGY_OAUTH_TOKEN_URL || "https://oauth2.googleapis.com/token";
  const userInfoUrl = opts.userInfoUrl || "https://www.googleapis.com/oauth2/v2/userinfo";
  const authBaseUrl = opts.authUrl || "https://accounts.google.com/o/oauth2/v2/auth";

  const state = crypto.randomBytes(16).toString("hex");
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");

  let server = null;
  let browserHandle = null;

  try {
    const callbackPromise = new Promise((resolve, reject) => {
      let settled = false;
      let exitGraceTimer = null;

      const finish = (err, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        if (exitGraceTimer) clearTimeout(exitGraceTimer);
        if (err) reject(err);
        else resolve(val);
      };

      const timeoutTimer = setTimeout(() => {
        finish(new Error("Timed out waiting for Google OAuth callback"));
      }, timeoutMs);

      server = http.createServer((req, res) => {
        try {
          const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
          if (reqUrl.pathname !== "/oauth2callback") {
            res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            res.end("Not found");
            return;
          }
          const errParam = reqUrl.searchParams.get("error");
          const returnedState = reqUrl.searchParams.get("state");
          const code = reqUrl.searchParams.get("code");

          if (errParam) {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              "<!doctype html><html><body style='font-family:sans-serif;padding:32px'><h2>Sign-in cancelled</h2><p>You can close this window.</p></body></html>"
            );
            const safeCode = /^[a-z_]{1,40}$/i.test(errParam) ? errParam : "rejected";
            finish(new Error(`Google OAuth error: ${safeCode}`));
            return;
          }
          if (!code || returnedState !== state) {
            res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
            res.end(
              "<!doctype html><html><body style='font-family:sans-serif;padding:32px'><h2>Invalid OAuth callback</h2><p>State mismatch or missing authorization code.</p></body></html>"
            );
            finish(new Error("Google OAuth state mismatch or missing code"));
            return;
          }

          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
          res.end(
            "<!doctype html><html><body style='font-family:sans-serif;padding:32px'><h2>Google sign-in complete</h2><p>Returning to Antigravity. You can close this window.</p></body></html>"
          );
          finish(null, { code });
        } catch (err) {
          finish(err);
        }
      });

      server.on("error", (err) => finish(err));

      server.listen(0, "127.0.0.1", () => {
        const addr = server.address();
        const port = typeof addr === "object" && addr ? addr.port : 0;
        const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;

        const authParams = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectUri,
          response_type: "code",
          scope: scopes.join(" "),
          access_type: "offline",
          prompt: "select_account consent",
          state,
          code_challenge: codeChallenge,
          code_challenge_method: "S256",
        });
        const fullAuthUrl = `${authBaseUrl}?${authParams.toString()}`;

        try {
          if (typeof opts.openUrl === "function") {
            opts.openUrl(fullAuthUrl, redirectUri);
          } else {
            browserHandle = openUrlInRealBrowser(fullAuthUrl, {
              browserPath: opts.browserPath,
              profileDir: opts.profileDir,
              provider: opts.provider || "antigravity",
              enableCdp: false,
            });
            browserHandle.child.once("exit", () => {
              if (!settled) {
                exitGraceTimer = setTimeout(() => {
                  finish(new Error("Browser closed before Google OAuth completed"));
                }, 1500);
              }
            });
          }
        } catch (err) {
          finish(err);
        }
      });
    });

    const { code } = await callbackPromise;
    const addr = server.address();
    const port = typeof addr === "object" && addr ? addr.port : 0;
    const redirectUri = `http://127.0.0.1:${port}/oauth2callback`;

    const tokenBody = new URLSearchParams({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      grant_type: "authorization_code",
      redirect_uri: redirectUri,
      code_verifier: codeVerifier,
    }).toString();

    const tokenResp = await httpsJsonRequest(tokenUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "Content-Length": String(Buffer.byteLength(tokenBody)),
      },
      body: tokenBody,
    });

    if (tokenResp.statusCode < 200 || tokenResp.statusCode >= 300 || !tokenResp.json?.access_token) {
      const rawCode = String(tokenResp.json?.error || "");
      const safeCode = /^[a-z_]{1,40}$/i.test(rawCode) ? rawCode : "rejected";
      throw new Error(`Google OAuth token exchange failed (${safeCode}, HTTP ${tokenResp.statusCode})`);
    }

    const tok = tokenResp.json;
    const expiresIn = Number(tok.expires_in) || 3599;
    const expiryDate = Date.now() + expiresIn * 1000;

    let email = "";
    try {
      const infoResp = await httpsJsonRequest(userInfoUrl, {
        method: "GET",
        headers: {
          Authorization: `Bearer ${tok.access_token}`,
          Accept: "application/json",
        },
      });
      if (infoResp.statusCode >= 200 && infoResp.statusCode < 300 && typeof infoResp.json?.email === "string") {
        email = infoResp.json.email.trim();
      }
    } catch {}
    if (!email && tok.id_token) {
      email = decodeJwtEmail(tok.id_token);
    }

    return {
      access_token: tok.access_token,
      refresh_token: tok.refresh_token || "",
      expiry_date: expiryDate,
      token_type: tok.token_type || "Bearer",
      scope: tok.scope || scopes.join(" "),
      id_token: tok.id_token || "",
      email,
    };
  } finally {
    if (server) {
      try {
        server.close();
      } catch {}
    }
    if (browserHandle) {
      await browserHandle.close();
    }
  }
}

module.exports = {
  DEFAULT_ANTIGRAVITY_OAUTH_SCOPES,
  findRealBrowserBinary,
  findPatchrightOrPlaywrightChromium,
  findSystemChromeBinary,
  resolveBrowserAuthProfileDir,
  buildChromeLaunchArgs,
  deduplicateCookies,
  buildCookieHeader,
  parseImportedCookies,
  buildImportedWebSession,
  filterCookiesForProvider,
  extractAiStudioSapisid,
  hasAiStudioAuthCookies,
  hasChatGptAuthCookies,
  openUrlInRealBrowser,
  signInWithRealBrowser,
  runGoogleOAuthLoopback,
  CdpClient,
};
