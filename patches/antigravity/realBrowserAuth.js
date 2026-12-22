"use strict";

const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");

const DEFAULT_TIMEOUT_MS = 90_000;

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

function resolveBrowserAuthProfileDir(provider = "antigravity") {
  const safeProvider =
    String(provider || "antigravity")
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9._-]+/g, "-") || "antigravity";
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const stateBase =
    process.env.AGY_ACCOUNT_STATE_DIR ||
    (process.platform === "win32"
      ? path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy-account")
      : path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "agy-account"));
  return path.join(stateBase, "browser-auth", safeProvider);
}

/**
 * Build Chrome launch flags that omit --enable-automation so Google and OpenAI
 * treat the session as a normal Chrome browser. Supports headless mode
 * (--headless=new) for persistent background provider sessions and an explicit
 * or ephemeral CDP port.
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
  if (opts.headless === true) {
    args.push("--headless=new", "--disable-gpu");
  }
  if (Number.isInteger(opts.cdpPort) && opts.cdpPort > 0) {
    args.push(`--remote-debugging-port=${opts.cdpPort}`);
  } else if (opts.enableCdp) {
    args.push("--remote-debugging-port=0");
  }
  if (targetUrl) {
    args.push(targetUrl);
  }
  return args;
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
  const headless = opts.headless === true;
  const args = buildChromeLaunchArgs(profileDir, url, {
    headless,
    enableCdp: Boolean(opts.enableCdp),
    cdpPort: opts.cdpPort,
    windowSize: opts.windowSize,
  });
  // Force a visible DISPLAY when launching a visible window so it never opens on a dead X server.
  const display = headless ? null : resolveActiveDisplay();
  const child = spawn(browserPath, args, {
    stdio: ["ignore", "ignore", "pipe"],
    detached: false,
    env: { ...process.env, ...(display ? { DISPLAY: display } : {}) },
  });
  return {
    child,
    browserPath,
    profileDir,
    headless,
    close: () => terminateChildProcess(child),
  };
}

const activeProviderBrowsers =
  globalThis.__agyActiveProviderBrowsers instanceof Map
    ? globalThis.__agyActiveProviderBrowsers
    : (globalThis.__agyActiveProviderBrowsers = new Map());

async function probeCdpEndpoint(baseUrl, timeoutMs = 2000) {
  const clean = String(baseUrl || "").trim().replace(/\/+$/, "");
  if (!clean) return null;
  try {
    const resp = await fetch(`${clean}/json/version`, {
      signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined,
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      cdpBaseUrl: clean,
      wsEndpoint: String(data?.webSocketDebuggerUrl || ""),
      browser: String(data?.Browser || ""),
    };
  } catch {
    return null;
  }
}

function getProviderBrowserSession(provider) {
  const key = String(provider || "antigravity").trim().toLowerCase() || "antigravity";
  return activeProviderBrowsers.get(key) || null;
}

async function closeProviderBrowserSession(provider) {
  const key = String(provider || "antigravity").trim().toLowerCase() || "antigravity";
  const entry = activeProviderBrowsers.get(key);
  if (!entry) return false;
  activeProviderBrowsers.delete(key);
  if (typeof entry.close === "function") {
    await entry.close().catch(() => {});
  }
  return true;
}

/**
 * Ensure a reusable real Chrome/Chromium browser session with CDP is running
 * for a web provider (geminiweb, chatgpt, aistudio). Runs in headless mode by
 * default (--headless=new) and supports headless: false when a visible window
 * is needed for interactive sign-in, sharing the same persistent profile dir.
 */
async function ensureProviderBrowserSession({
  provider = "antigravity",
  startUrl = "about:blank",
  headless = true,
  cdpBaseUrl = "",
  cdpPort = 0,
  profileDir = "",
  timeoutMs = 12_000,
  windowSize = "1180,840",
} = {}) {
  const key = String(provider || "antigravity").trim().toLowerCase() || "antigravity";
  const resolvedProfileDir = profileDir || resolveBrowserAuthProfileDir(key);

  // If caller provided an explicit CDP URL and it is already alive, reuse it.
  if (cdpBaseUrl) {
    const probed = await probeCdpEndpoint(cdpBaseUrl, 1500);
    if (probed) {
      return {
        provider: key,
        headless,
        profileDir: resolvedProfileDir,
        cdpBaseUrl: probed.cdpBaseUrl,
        wsEndpoint: probed.wsEndpoint,
        reused: true,
        close: async () => {},
      };
    }
  }

  // Reuse an already-launched browser for this provider if alive and matching visibility mode.
  const existing = activeProviderBrowsers.get(key);
  if (existing && existing.child && existing.child.exitCode === null && !existing.child.killed) {
    if (Boolean(existing.headless) === Boolean(headless)) {
      const alive = await probeCdpEndpoint(existing.cdpBaseUrl, 1500);
      if (alive) {
        return { ...existing, wsEndpoint: alive.wsEndpoint || existing.wsEndpoint, reused: true };
      }
    } else {
      // Visibility mode changed (e.g. switching from headless to visible sign-in or back); restart cleanly.
      await closeProviderBrowserSession(key);
    }
  }

  const handle = openUrlInRealBrowser(startUrl, {
    provider: key,
    profileDir: resolvedProfileDir,
    headless: Boolean(headless),
    enableCdp: true,
    cdpPort: Number.isInteger(cdpPort) && cdpPort > 0 ? cdpPort : 0,
    windowSize,
  });

  let detectedPort = Number.isInteger(cdpPort) && cdpPort > 0 ? cdpPort : 0;
  let wsEndpoint = "";
  let stderrBuf = "";
  const onStderr = (chunk) => {
    const text = Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk || "");
    stderrBuf = (stderrBuf + text).slice(-8192);
    const match = stderrBuf.match(/DevTools listening on (ws:\/\/127\.0\.0\.1:(\d+)\/[^\s]+)/i);
    if (match) {
      wsEndpoint = match[1];
      detectedPort = Number(match[2]) || detectedPort;
    }
  };
  if (handle.child && handle.child.stderr) {
    handle.child.stderr.on("data", onStderr);
  }

  const deadline = Date.now() + Math.max(3000, timeoutMs);
  let resolvedBaseUrl = "";
  while (Date.now() < deadline) {
    if (handle.child && handle.child.exitCode !== null) {
      throw new Error(
        `Browser for ${key} exited prematurely (code ${handle.child.exitCode}): ${stderrBuf.trim().slice(0, 300)}`
      );
    }
    if (detectedPort > 0) {
      const candidateUrl = `http://127.0.0.1:${detectedPort}`;
      const probed = await probeCdpEndpoint(candidateUrl, 1000);
      if (probed) {
        resolvedBaseUrl = probed.cdpBaseUrl;
        wsEndpoint = probed.wsEndpoint || wsEndpoint;
        break;
      }
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  if (handle.child && handle.child.stderr) {
    handle.child.stderr.off("data", onStderr);
  }
  if (!resolvedBaseUrl) {
    await handle.close().catch(() => {});
    throw new Error(`Timed out waiting for ${headless ? "headless" : "visible"} Chrome CDP for ${key}.`);
  }

  const session = {
    provider: key,
    headless: Boolean(headless),
    profileDir: resolvedProfileDir,
    browserPath: handle.browserPath,
    cdpBaseUrl: resolvedBaseUrl,
    wsEndpoint,
    child: handle.child,
    reused: false,
    close: async () => {
      if (activeProviderBrowsers.get(key)?.child === handle.child) {
        activeProviderBrowsers.delete(key);
      }
      await handle.close();
    },
  };
  activeProviderBrowsers.set(key, session);
  handle.child.once("exit", () => {
    if (activeProviderBrowsers.get(key)?.child === handle.child) {
      activeProviderBrowsers.delete(key);
    }
  });
  return session;
}

const projectInstructionsInjectedCache =
  globalThis.__agyWebProviderProjectInstructionsCache instanceof Map
    ? globalThis.__agyWebProviderProjectInstructionsCache
    : (globalThis.__agyWebProviderProjectInstructionsCache = new Map());

function resolveProjectRootForInstructions(startDir) {
  const raw = String(startDir || "").trim();
  if (!raw) return "";
  let dir = path.resolve(raw);
  try {
    const st = fs.statSync(dir);
    if (!st.isDirectory()) dir = path.dirname(dir);
  } catch {
    return "";
  }
  for (let i = 0; i < 8; i += 1) {
    for (const marker of ["AGENTS.md", "CLAUDE.md", ".git", "package.json"]) {
      if (fs.existsSync(path.join(dir, marker))) return dir;
    }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return "";
}

/**
 * Load AGENTS.md and CLAUDE.md from the project root and return an instruction
 * prefix once per (conversationId, projectRoot, sha256) so web providers
 * (ChatGPT Web and Gemini Web) receive project instructions without repeating
 * them on every turn.
 */
function buildOncePerProjectInstructionsInjection({
  conversationId = "",
  workspaceDir = "",
  injectedCache = projectInstructionsInjectedCache,
  maxChars = 16_000,
} = {}) {
  const projectRoot = resolveProjectRootForInstructions(workspaceDir);
  if (!projectRoot) return { injected: false, projectRoot: "", hash: "", text: "", files: [] };

  const candidates = [
    { label: "AGENTS.md", filePath: path.join(projectRoot, "AGENTS.md") },
    { label: "CLAUDE.md", filePath: path.join(projectRoot, "CLAUDE.md") },
  ];
  const files = [];
  const chunks = [];
  const hasher = crypto.createHash("sha256");
  for (const c of candidates) {
    try {
      if (fs.existsSync(c.filePath) && fs.statSync(c.filePath).isFile()) {
        const content = fs.readFileSync(c.filePath, "utf8").trim();
        if (!content) continue;
        files.push(c.filePath);
        chunks.push(`# [${c.label}] ${c.filePath}\n\n${content}`);
        hasher.update(`${c.label}\0${c.filePath}\0${content}\0`);
      }
    } catch {}
  }
  if (chunks.length === 0) return { injected: false, projectRoot, hash: "", text: "", files: [] };

  const hash = hasher.digest("hex");
  const cacheKey = `${String(conversationId || "default")}:${projectRoot}`;
  if (injectedCache && injectedCache.get(cacheKey) === hash) {
    return { injected: false, alreadyInjected: true, projectRoot, hash, text: "", files };
  }
  if (injectedCache) {
    injectedCache.set(cacheKey, hash);
    if (injectedCache.size > 500) {
      const firstKey = injectedCache.keys().next().value;
      if (firstKey !== undefined) injectedCache.delete(firstKey);
    }
  }
  let text = chunks.join("\n\n---\n\n");
  if (text.length > maxChars) {
    text = text.slice(0, maxChars) + "\n\n[Project instructions truncated]";
  }
  return { injected: true, alreadyInjected: false, projectRoot, hash, text, files };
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
  openUrlInRealBrowser,
  probeCdpEndpoint,
  ensureProviderBrowserSession,
  getProviderBrowserSession,
  closeProviderBrowserSession,
  resolveProjectRootForInstructions,
  buildOncePerProjectInstructionsInjection,
  runGoogleOAuthLoopback,
};
