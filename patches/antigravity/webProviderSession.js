"use strict";

const { spawn } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const net = require("net");
const os = require("os");
const path = require("path");

let realBrowserAuth = null;
try {
  realBrowserAuth = require("./realBrowserAuth.js");
} catch {
  realBrowserAuth = null;
}

const DEFAULT_PROVIDERS = Object.freeze(["gemini", "chatgpt"]);

const DEFAULT_URLS = Object.freeze({
  gemini: "https://gemini.google.com",
  chatgpt: "https://chatgpt.com",
});

const DEFAULT_USER_DATA_DIR = path.join(
  os.homedir(),
  ".local",
  "share",
  "agentic-patches",
  "web-sessions"
);

const DEFAULT_LAUNCH_TIMEOUT_MS = 30_000;
const DEFAULT_NAVIGATE_TIMEOUT_MS = 20_000;
const DEFAULT_CDP_CALL_TIMEOUT_MS = 15_000;
const DEFAULT_AUTH_TIMEOUT_MS = 120_000;
const DEFAULT_AUTH_POLL_MS = 500;
const DEFAULT_PROMPT_TIMEOUT_MS = 60_000;
const DEFAULT_KILL_GRACE_MS = 2_000;

const PROVIDER_NAME_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

// Track live spawned browser child processes so process exit never leaves orphans.
const activeChildProcesses = new Set();
let exitCleanupRegistered = false;

function registerExitCleanup() {
  if (exitCleanupRegistered) return;
  exitCleanupRegistered = true;
  process.once("exit", () => {
    for (const child of activeChildProcesses) {
      try {
        if (child && child.exitCode === null && !child.killed) {
          child.kill("SIGKILL");
        }
      } catch {}
    }
    activeChildProcesses.clear();
  });
}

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
    if (!name || typeof name !== "string") continue;
    for (const dir of dirs) {
      const candidate = path.join(dir, name);
      if (isExecutableFile(candidate)) return candidate;
    }
  }
  return null;
}

/**
 * Detect a real Chromium or Chrome binary installed on this host.
 * Checks explicit browserBin override first, then environment variables,
 * then PATH lookup (chromium, chromium-browser, google-chrome, google-chrome-stable),
 * then realBrowserAuth system/Playwright discovery.
 */
function detectBrowserBinary(browserBin) {
  const candidates = [
    browserBin,
    process.env.AGY_WEB_PROVIDER_BROWSER,
    process.env.AGY_AUTH_BROWSER,
    process.env.CHROME_PATH,
  ];
  for (const raw of candidates) {
    if (!raw || typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    if (trimmed.includes(path.sep) || (process.platform === "win32" && trimmed.includes("/"))) {
      if (isExecutableFile(trimmed)) return path.resolve(trimmed);
    } else {
      const resolved = findInPath([trimmed]);
      if (resolved) return resolved;
    }
  }

  const fromPath = findInPath([
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
  ]);
  if (fromPath) return fromPath;

  if (realBrowserAuth && typeof realBrowserAuth.findRealBrowserBinary === "function") {
    return realBrowserAuth.findRealBrowserBinary({ preferSystem: true }) || null;
  }

  return null;
}

/**
 * Resolve a live X11 DISPLAY on Linux when launching a visible sign-in window
 * from a background/Electron process that may lack DISPLAY in its environment.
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
        try {
          const st = fs.statSync(full);
          if (uid !== null && st.uid !== uid) return null;
          return { display: `:${d.name.slice(1)}`, mtimeMs: st.mtimeMs || 0 };
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => b.mtimeMs - a.mtimeMs);
    if (entries.length > 0) return entries[0].display;
  } catch {}
  return ":0";
}

function sanitizeProviderName(provider) {
  if (typeof provider !== "string") {
    throw new Error("Provider name must be a non-empty string.");
  }
  const normalized = provider.trim().toLowerCase();
  if (
    !normalized ||
    normalized.includes("..") ||
    normalized.includes("/") ||
    normalized.includes("\\") ||
    normalized.includes("\0") ||
    !PROVIDER_NAME_RE.test(normalized)
  ) {
    throw new Error(`Invalid provider name: ${JSON.stringify(provider)}`);
  }
  return normalized;
}

function resolveProviderProfileDir(rootUserDataDir, provider) {
  const safeProvider = sanitizeProviderName(provider);
  const root = path.resolve(String(rootUserDataDir || DEFAULT_USER_DATA_DIR));
  const target = path.resolve(root, safeProvider);
  if (!target.startsWith(root + path.sep)) {
    throw new Error(`Resolved profile directory escapes userDataDir for provider ${safeProvider}`);
  }
  return target;
}

function resolveProviderMetaPath(rootUserDataDir, provider) {
  const safeProvider = sanitizeProviderName(provider);
  const root = path.resolve(String(rootUserDataDir || DEFAULT_USER_DATA_DIR));
  const target = path.resolve(root, `${safeProvider}.session.json`);
  if (!target.startsWith(root + path.sep)) {
    throw new Error(`Resolved metadata path escapes userDataDir for provider ${safeProvider}`);
  }
  return target;
}

function writeJsonAtomic0600(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpName = `${path.basename(filePath)}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
  const tmpPath = path.join(dir, tmpName);
  const payload = JSON.stringify(data, null, 2) + "\n";
  try {
    fs.writeFileSync(tmpPath, payload, { encoding: "utf8", mode: 0o600 });
    fs.chmodSync(tmpPath, 0o600);
    fs.renameSync(tmpPath, filePath);
    fs.chmodSync(filePath, 0o600);
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function withTimeout(promise, timeoutMs, message) {
  const ms = Math.max(1, Number(timeoutMs) || 1);
  let timer = null;
  return Promise.race([
    Promise.resolve(promise).finally(() => {
      if (timer) clearTimeout(timer);
    }),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(message)), ms);
    }),
  ]);
}

function allocateFreeLoopbackPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      const port = addr && typeof addr === "object" ? addr.port : 0;
      srv.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

function terminateChildProcess(child, graceMs = DEFAULT_KILL_GRACE_MS) {
  if (!child) return Promise.resolve();
  activeChildProcesses.delete(child);
  if (child.exitCode !== null || child.killed) return Promise.resolve();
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
    }, graceMs);
  });
}

function cdpCall(ws, method, params = {}, timeoutMs = DEFAULT_CDP_CALL_TIMEOUT_MS) {
  const id = Math.floor(Math.random() * 1_000_000_000) + 1;
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.removeEventListener("message", onMsg);
      reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const onMsg = (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (msg.id !== id || settled) return;
      settled = true;
      clearTimeout(timer);
      ws.removeEventListener("message", onMsg);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    };
    ws.addEventListener("message", onMsg);
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (err) {
      settled = true;
      clearTimeout(timer);
      ws.removeEventListener("message", onMsg);
      reject(err);
    }
  });
}

async function openCdpWebSocket(wsUrl, timeoutMs = 10_000) {
  if (typeof WebSocket !== "function") {
    throw new Error("Node WebSocket client is unavailable for CDP browser session.");
  }
  const ws = new WebSocket(wsUrl);
  await new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        ws.close();
      } catch {}
      reject(new Error(`CDP WebSocket connect timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    ws.onopen = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(new Error(`CDP WebSocket connect error: ${String(err?.message || "connection failed")}`));
    };
  });
  return ws;
}

function buildChromeCdpArgs({ profileDir, port, headless, initialUrl }) {
  const args = [
    `--user-data-dir=${profileDir}`,
    `--remote-debugging-port=${port}`,
    "--remote-debugging-address=127.0.0.1",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-blink-features=AutomationControlled",
    "--disable-dev-shm-usage",
    "--password-store=basic",
    "--window-size=1280,900",
  ];
  if (headless) {
    args.push("--headless=new", "--disable-gpu", "--mute-audio");
  }
  args.push(initialUrl || "about:blank");
  return args;
}

/**
 * Default real browser launcher: spawns Chrome/Chromium with an isolated
 * --user-data-dir and --remote-debugging-port on loopback, then attaches via CDP.
 */
async function launchRealChromeSession({
  provider,
  browserBin,
  userDataDir,
  headless = true,
  url = "about:blank",
  timeoutMs = DEFAULT_LAUNCH_TIMEOUT_MS,
}) {
  const resolvedBin = detectBrowserBinary(browserBin);
  if (!resolvedBin) {
    throw new Error(
      `No real Chrome or Chromium binary found for provider ${provider}. Set browserBin or CHROME_PATH.`
    );
  }

  fs.mkdirSync(userDataDir, { recursive: true, mode: 0o700 });
  // Remove stale lock files left by a previously crashed Chrome instance.
  for (const lockName of ["SingletonLock", "SingletonCookie", "SingletonSocket"]) {
    const lockPath = path.join(userDataDir, lockName);
    try {
      if (fs.existsSync(lockPath)) fs.unlinkSync(lockPath);
    } catch {}
  }

  const port = await allocateFreeLoopbackPort();
  const cdpBaseUrl = `http://127.0.0.1:${port}`;
  const args = buildChromeCdpArgs({
    profileDir: userDataDir,
    port,
    headless,
    initialUrl: headless ? "about:blank" : url || "about:blank",
  });

  const env = { ...process.env };
  if (!headless && process.platform === "linux") {
    const display = resolveActiveDisplay();
    if (display) env.DISPLAY = display;
  }

  registerExitCleanup();
  const child = spawn(resolvedBin, args, {
    stdio: ["ignore", "ignore", "pipe"],
    detached: false,
    env,
  });
  activeChildProcesses.add(child);
  child.once("exit", () => {
    activeChildProcesses.delete(child);
  });

  let stderrTail = "";
  if (child.stderr) {
    child.stderr.on("data", (chunk) => {
      stderrTail = (stderrTail + String(chunk)).slice(-2048);
    });
  }

  let ws = null;
  const deadline = Date.now() + Math.max(2_000, Number(timeoutMs) || DEFAULT_LAUNCH_TIMEOUT_MS);

  try {
    let target = null;
    while (Date.now() < deadline) {
      if (child.exitCode !== null) {
        throw new Error(
          `Browser exited early (code ${child.exitCode}) while starting CDP for ${provider}${
            stderrTail.trim() ? `: ${stderrTail.trim()}` : ""
          }`
        );
      }
      try {
        const listResp = await fetch(`${cdpBaseUrl}/json/list`, {
          signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(1_500) : undefined,
        });
        if (listResp.ok) {
          const targets = await listResp.json();
          if (Array.isArray(targets)) {
            target = targets.find((t) => t.type === "page" && t.webSocketDebuggerUrl) || null;
            if (!target) {
              const createResp = await fetch(`${cdpBaseUrl}/json/new?about:blank`, {
                method: "PUT",
                signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(1_500) : undefined,
              });
              if (createResp.ok) {
                const created = await createResp.json();
                if (created && created.webSocketDebuggerUrl) target = created;
              }
            }
            if (target) break;
          }
        }
      } catch {}
      await sleep(150);
    }

    if (!target || !target.webSocketDebuggerUrl) {
      throw new Error(`Timed out waiting for Chrome CDP endpoint on ${cdpBaseUrl} (${provider})`);
    }

    const remainingMs = Math.max(1_000, deadline - Date.now());
    ws = await openCdpWebSocket(target.webSocketDebuggerUrl, remainingMs);
    await cdpCall(ws, "Page.enable", {}, Math.min(remainingMs, DEFAULT_CDP_CALL_TIMEOUT_MS));
    await cdpCall(ws, "Network.enable", {}, Math.min(remainingMs, DEFAULT_CDP_CALL_TIMEOUT_MS));

    let closed = false;
    const sessionId = `${provider}-${crypto.randomBytes(6).toString("hex")}`;

    const handle = {
      sessionId,
      pid: child.pid || null,
      headless: Boolean(headless),
      cdpUrl: cdpBaseUrl,
      browserBin: resolvedBin,
      isAlive() {
        return !closed && child.exitCode === null && !child.killed && ws && ws.readyState === 1;
      },
      async navigate(targetUrl, opts = {}) {
        const navTimeout = Number(opts.timeoutMs) || DEFAULT_NAVIGATE_TIMEOUT_MS;
        await cdpCall(ws, "Page.navigate", { url: String(targetUrl) }, navTimeout);
      },
      async evaluate(expression, opts = {}) {
        const evalTimeout = Number(opts.timeoutMs) || DEFAULT_CDP_CALL_TIMEOUT_MS;
        const res = await cdpCall(
          ws,
          "Runtime.evaluate",
          {
            expression: String(expression),
            returnByValue: true,
            awaitPromise: true,
          },
          evalTimeout
        );
        if (res?.exceptionDetails) {
          throw new Error(
            `Page evaluation failed: ${res.exceptionDetails.text || "uncaught exception"}`
          );
        }
        return res?.result?.value;
      },
      async getUrl() {
        const val = await handle.evaluate("String(location.href || '')");
        return typeof val === "string" ? val : "";
      },
      async getCookies(urls) {
        const params = Array.isArray(urls) && urls.length > 0 ? { urls } : {};
        const res = await cdpCall(ws, "Network.getCookies", params, DEFAULT_CDP_CALL_TIMEOUT_MS);
        return Array.isArray(res?.cookies) ? res.cookies : [];
      },
      async close() {
        if (closed) return;
        closed = true;
        try {
          if (ws && ws.readyState === 1) {
            await cdpCall(ws, "Browser.close", {}, 1_500).catch(() => {});
          }
        } catch {}
        try {
          ws.close();
        } catch {}
        await terminateChildProcess(child);
      },
    };

    if (headless && url && url !== "about:blank") {
      const navRemaining = Math.max(1_000, deadline - Date.now());
      await handle.navigate(url, { timeoutMs: navRemaining });
    }

    return handle;
  } catch (err) {
    if (ws) {
      try {
        ws.close();
      } catch {}
    }
    await terminateChildProcess(child);
    throw err;
  }
}

function buildAuthProbeExpression(provider) {
  if (provider === "gemini") {
    return `(() => {
      const url = String(location.href || "");
      const loginRedirect = /accounts\\.google\\.com|ServiceLogin|\\/v3\\/signin|\\/challenge\\//i.test(url);
      if (loginRedirect) {
        return { url, signedIn: false, evidence: "redirected_to_google_signin", accountEmail: null };
      }
      const hasInput = Boolean(
        document.querySelector('rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"], textarea')
      );
      const acctNode = document.querySelector(
        'a[aria-label*="Google Account" i], button[aria-label*="Google Account" i], img[aria-label*="Google Account" i], [data-ogsr-up]'
      );
      const acctLabel = acctNode ? String(acctNode.getAttribute("aria-label") || "") : "";
      const emailMatch = acctLabel.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}/);
      const accountEmail = emailMatch ? emailMatch[0] : null;
      const signInBtn = document.querySelector('a[href*="accounts.google.com/ServiceLogin"], a[aria-label="Sign in"]');
      if (hasInput && (acctNode || !signInBtn)) {
        return {
          url,
          signedIn: true,
          evidence: acctNode ? "gemini_input_and_account_badge" : "gemini_prompt_input",
          accountEmail,
        };
      }
      if (acctNode) {
        return { url, signedIn: true, evidence: "google_account_badge", accountEmail };
      }
      return { url, signedIn: false, evidence: signInBtn ? "signin_button_present" : "awaiting_gemini_dom", accountEmail: null };
    })()`;
  }

  if (provider === "chatgpt") {
    return `(() => {
      const url = String(location.href || "");
      const loginRedirect = /auth\\.openai\\.com|auth0\\.openai\\.com|\\/(auth\\/login|auth\\/signin)/i.test(url);
      if (loginRedirect) {
        return { url, signedIn: false, evidence: "redirected_to_openai_signin", accountEmail: null };
      }
      const profileBtn = document.querySelector(
        'button[data-testid="profile-button"], [data-testid="accounts-profile-button"], nav[aria-label="Chat history"]'
      );
      const promptInput = document.querySelector(
        '#prompt-textarea, div[contenteditable="true"][id="prompt-textarea"], textarea[data-id="root"]'
      );
      const loginBtn = document.querySelector('button[data-testid="login-button"], a[href*="/auth/login"]');
      const label = profileBtn ? String(profileBtn.getAttribute("aria-label") || profileBtn.textContent || "") : "";
      const emailMatch = label.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\\.[a-zA-Z]{2,}/);
      const accountEmail = emailMatch ? emailMatch[0] : null;
      if (profileBtn) {
        return { url, signedIn: true, evidence: "chatgpt_profile_or_history", accountEmail };
      }
      if (promptInput && !loginBtn) {
        return { url, signedIn: true, evidence: "chatgpt_prompt_input", accountEmail };
      }
      return { url, signedIn: false, evidence: loginBtn ? "login_button_present" : "awaiting_chatgpt_dom", accountEmail: null };
    })()`;
  }

  return `(() => {
    const url = String(location.href || "");
    const loginRedirect = /accounts\\.google\\.com|auth\\.openai\\.com|\\/(login|signin)(\\?|$|\\/#)/i.test(url);
    if (loginRedirect) {
      return { url, signedIn: false, evidence: "redirected_to_signin", accountEmail: null };
    }
    const ready = document.readyState === "complete" && Boolean(document.body && document.body.innerText.trim());
    return { url, signedIn: ready, evidence: ready ? "page_loaded_without_signin_redirect" : "loading", accountEmail: null };
  })()`;
}

function buildSendPromptExpression(provider, promptText) {
  const serialized = JSON.stringify(String(promptText));
  if (provider === "gemini") {
    return `(() => {
      const ed = document.querySelector('rich-textarea [contenteditable="true"], div.ql-editor[contenteditable="true"]');
      if (ed) {
        ed.focus();
        ed.textContent = ${serialized};
        ed.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${serialized} }));
        const btn = document.querySelector('button[aria-label*="Send" i]:not([disabled]), button.send-button:not([disabled])');
        if (btn) { btn.click(); return "button"; }
        ed.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
        return "enter";
      }
      const ta = document.querySelector("textarea");
      if (ta) {
        ta.focus();
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        if (setter) setter.call(ta, ${serialized});
        else ta.value = ${serialized};
        ta.dispatchEvent(new Event("input", { bubbles: true }));
        const btn = document.querySelector('button[aria-label*="Send" i]:not([disabled]), button.send-button:not([disabled])');
        if (btn) { btn.click(); return "button"; }
        ta.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
        return "enter";
      }
      return "none";
    })()`;
  }

  if (provider === "chatgpt") {
    return `(() => {
      const el = document.querySelector('#prompt-textarea, div[contenteditable="true"][id="prompt-textarea"], textarea[data-id="root"], textarea');
      if (!el) return "none";
      el.focus();
      if (el.tagName === "TEXTAREA") {
        const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
        if (setter) setter.call(el, ${serialized});
        else el.value = ${serialized};
        el.dispatchEvent(new Event("input", { bubbles: true }));
      } else {
        el.textContent = ${serialized};
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${serialized} }));
      }
      const btn = document.querySelector('button[data-testid="send-button"]:not([disabled]), button[aria-label*="Send" i]:not([disabled])');
      if (btn) { btn.click(); return "button"; }
      el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
      return "enter";
    })()`;
  }

  return `(() => {
    const el = document.querySelector('textarea, [contenteditable="true"]');
    if (!el) return "none";
    el.focus();
    if (el.tagName === "TEXTAREA") {
      el.value = ${serialized};
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } else {
      el.textContent = ${serialized};
      el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${serialized} }));
    }
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true }));
    return "enter";
  })()`;
}

function buildReadReplyExpression(provider) {
  if (provider === "gemini") {
    return `(() => {
      const nodes = document.querySelectorAll("model-response .markdown, message-content .markdown, .response-content");
      const last = nodes[nodes.length - 1];
      const text = last ? String(last.innerText || last.textContent || "").trim() : "";
      const streaming = Boolean(document.querySelector('button[aria-label*="Stop" i], mat-progress-bar'));
      return { count: nodes.length, text, streaming };
    })()`;
  }

  if (provider === "chatgpt") {
    return `(() => {
      const nodes = document.querySelectorAll('[data-message-author-role="assistant"] .markdown, [data-message-author-role="assistant"]');
      const last = nodes[nodes.length - 1];
      const text = last ? String(last.innerText || last.textContent || "").trim() : "";
      const streaming = Boolean(document.querySelector('button[data-testid="stop-button"], button[aria-label*="Stop" i]'));
      return { count: nodes.length, text, streaming };
    })()`;
  }

  return `(() => {
    const nodes = document.querySelectorAll('[data-message-author-role="assistant"], .assistant-message, .markdown');
    const last = nodes[nodes.length - 1];
    const text = last ? String(last.innerText || last.textContent || "").trim() : "";
    return { count: nodes.length, text, streaming: false };
  })()`;
}

function hasProviderAuthCookies(provider, cookies) {
  if (!Array.isArray(cookies) || cookies.length === 0) return false;
  if (provider === "gemini") {
    return cookies.some(
      (c) =>
        c &&
        typeof c.name === "string" &&
        (c.name === "__Secure-1PSID" || c.name === "SAPISID" || c.name === "SID") &&
        Boolean(c.value)
    );
  }
  if (provider === "chatgpt") {
    return cookies.some(
      (c) =>
        c &&
        typeof c.name === "string" &&
        (c.name === "__Secure-next-auth.session-token" || c.name === "__Secure-next-auth.session-token.0") &&
        Boolean(c.value)
    );
  }
  return false;
}

function cloneCookies(cookies) {
  if (!Array.isArray(cookies)) return [];
  return cookies.map((c) => (c && typeof c === "object" ? { ...c } : c));
}

function createWebProviderSessions(options = {}) {
  const headlessDefault = options.headless !== undefined ? Boolean(options.headless) : true;
  const rootUserDataDir = path.resolve(String(options.userDataDir || DEFAULT_USER_DATA_DIR));
  const rawProviders =
    Array.isArray(options.providers) && options.providers.length > 0
      ? options.providers
      : DEFAULT_PROVIDERS;
  const providerList = [];
  for (const raw of rawProviders) {
    const safe = sanitizeProviderName(raw);
    if (!providerList.includes(safe)) providerList.push(safe);
  }

  const defaultUrls = {};
  const inputDefaultUrls =
    options.defaultUrl && typeof options.defaultUrl === "object" ? options.defaultUrl : {};
  for (const p of providerList) {
    defaultUrls[p] = String(inputDefaultUrls[p] || DEFAULT_URLS[p] || "about:blank");
  }

  const launcherFn =
    typeof options.launcher === "function"
      ? options.launcher
      : options.launcher && typeof options.launcher.launch === "function"
        ? (args) => options.launcher.launch(args)
        : launchRealChromeSession;

  const detectedBrowserBin =
    typeof options.browserBin === "string" && options.browserBin.trim() && options.launcher
      ? options.browserBin.trim()
      : detectBrowserBinary(options.browserBin);

  const launchTimeoutDefaultMs =
    Number(options.launchTimeoutMs) > 0 ? Number(options.launchTimeoutMs) : DEFAULT_LAUNCH_TIMEOUT_MS;

  const states = new Map();
  const activeHandles = new Map();

  for (const p of providerList) {
    states.set(p, {
      provider: p,
      signedIn: false,
      url: defaultUrls[p],
      accountEmail: null,
      lastCheckedAt: null,
      sessionId: null,
      cookies: [],
      error: null,
      headless: null,
    });
  }

  function assertProvider(provider) {
    const safe = sanitizeProviderName(provider);
    if (!states.has(safe)) {
      throw new Error(`Unknown provider ${JSON.stringify(safe)}. Configured: ${providerList.join(", ")}`);
    }
    return safe;
  }

  function isHandleAlive(handle) {
    if (!handle) return false;
    if (typeof handle.isAlive === "function") {
      try {
        return Boolean(handle.isAlive());
      } catch {
        return false;
      }
    }
    return true;
  }

  async function safeCloseHandle(handle) {
    if (!handle) return;
    try {
      if (typeof handle.close === "function") {
        await withTimeout(handle.close(), DEFAULT_KILL_GRACE_MS + 1_000, "Browser close timed out");
        return;
      }
    } catch {}
    try {
      if (typeof handle.kill === "function") {
        await handle.kill();
      }
    } catch {}
  }

  function buildSessionDescriptor(provider) {
    const safe = assertProvider(provider);
    const st = states.get(safe);
    const handle = activeHandles.get(safe) || null;
    return {
      provider: safe,
      sessionId: st.sessionId,
      signedIn: Boolean(st.signedIn),
      cookies: cloneCookies(st.cookies),
      userDataDir: resolveProviderProfileDir(rootUserDataDir, safe),
      url: st.url,
      accountEmail: st.accountEmail || null,
      lastCheckedAt: st.lastCheckedAt,
      active: isHandleAlive(handle),
      headless: st.headless,
      error: st.error,
    };
  }

  function getState() {
    const providersOut = {};
    for (const p of providerList) {
      const st = states.get(p);
      providersOut[p] = {
        signedIn: Boolean(st.signedIn),
        url: st.url,
        ...(st.accountEmail ? { accountEmail: st.accountEmail } : {}),
        lastCheckedAt: st.lastCheckedAt,
        sessionId: st.sessionId,
        error: st.error,
      };
    }
    return {
      headless: headlessDefault,
      browserBin: detectedBrowserBin,
      userDataDir: rootUserDataDir,
      providers: providersOut,
    };
  }

  function getSession(provider) {
    return buildSessionDescriptor(provider);
  }

  function saveSession(provider) {
    const safe = assertProvider(provider);
    const st = states.get(safe);
    const profileDir = resolveProviderProfileDir(rootUserDataDir, safe);
    const metaPath = resolveProviderMetaPath(rootUserDataDir, safe);
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    const record = {
      version: 1,
      provider: safe,
      sessionId: st.sessionId,
      signedIn: Boolean(st.signedIn),
      url: st.url,
      accountEmail: st.accountEmail || null,
      lastCheckedAt: st.lastCheckedAt,
      cookies: cloneCookies(st.cookies),
      userDataDir: profileDir,
      savedAt: Date.now(),
    };
    writeJsonAtomic0600(metaPath, record);
    return record;
  }

  function loadSession(provider) {
    const safe = assertProvider(provider);
    const metaPath = resolveProviderMetaPath(rootUserDataDir, safe);
    if (!fs.existsSync(metaPath)) return null;
    let parsed;
    try {
      parsed = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    } catch (err) {
      throw new Error(`Failed to parse session metadata for ${safe}: ${err.message}`);
    }
    if (!parsed || typeof parsed !== "object") return null;
    const st = states.get(safe);
    st.sessionId = typeof parsed.sessionId === "string" ? parsed.sessionId : st.sessionId;
    st.signedIn = Boolean(parsed.signedIn);
    st.url = typeof parsed.url === "string" && parsed.url ? parsed.url : defaultUrls[safe];
    st.accountEmail = typeof parsed.accountEmail === "string" && parsed.accountEmail ? parsed.accountEmail : null;
    st.lastCheckedAt = Number.isFinite(parsed.lastCheckedAt) ? parsed.lastCheckedAt : null;
    st.cookies = cloneCookies(parsed.cookies);
    st.error = null;
    return buildSessionDescriptor(safe);
  }

  // Hydrate persisted metadata on creation without launching any browser.
  for (const p of providerList) {
    try {
      loadSession(p);
    } catch {}
  }

  async function launchProviderHandle(safe, { headless, url, timeoutMs }) {
    const profileDir = resolveProviderProfileDir(rootUserDataDir, safe);
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    const effectiveTimeout = Number(timeoutMs) > 0 ? Number(timeoutMs) : launchTimeoutDefaultMs;

    let launchedHandle = null;
    let timedOut = false;
    const launchPromise = Promise.resolve()
      .then(() =>
        launcherFn({
          provider: safe,
          browserBin: detectedBrowserBin,
          userDataDir: profileDir,
          headless: Boolean(headless),
          url,
          timeoutMs: effectiveTimeout,
        })
      )
      .then(async (handle) => {
        launchedHandle = handle;
        if (timedOut) {
          await safeCloseHandle(handle);
          return null;
        }
        return handle;
      });

    let handle;
    try {
      handle = await withTimeout(
        launchPromise,
        effectiveTimeout,
        `Browser launch timed out after ${effectiveTimeout}ms for provider ${safe}`
      );
    } catch (err) {
      timedOut = true;
      if (launchedHandle) {
        await safeCloseHandle(launchedHandle);
      }
      throw err;
    }

    if (!handle || typeof handle !== "object") {
      throw new Error(`Browser launcher returned invalid handle for provider ${safe}`);
    }

    try {
      if (typeof handle.navigate === "function" && url) {
        await withTimeout(
          handle.navigate(url, { timeoutMs: effectiveTimeout }),
          effectiveTimeout,
          `Initial navigation timed out after ${effectiveTimeout}ms for provider ${safe}`
        );
      }
    } catch (err) {
      await safeCloseHandle(handle);
      throw err;
    }

    return handle;
  }

  async function close(provider) {
    const safe = assertProvider(provider);
    const handle = activeHandles.get(safe);
    activeHandles.delete(safe);
    const st = states.get(safe);
    st.headless = null;
    if (handle) {
      await safeCloseHandle(handle);
    }
  }

  async function closeAll() {
    const providersToClose = Array.from(activeHandles.keys());
    await Promise.all(providersToClose.map((p) => close(p)));
  }

  async function ensureSession(provider, opts = {}) {
    const safe = assertProvider(provider);
    const st = states.get(safe);
    const targetHeadless = opts.headless !== undefined ? Boolean(opts.headless) : headlessDefault;
    const targetUrl = String(opts.url || defaultUrls[safe]);
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : launchTimeoutDefaultMs;

    const existing = activeHandles.get(safe);
    if (existing && isHandleAlive(existing) && st.headless === targetHeadless) {
      if (opts.url && typeof existing.navigate === "function") {
        await withTimeout(
          existing.navigate(targetUrl, { timeoutMs }),
          timeoutMs,
          `Navigation timed out after ${timeoutMs}ms for provider ${safe}`
        );
      }
      if (typeof existing.getUrl === "function") {
        const liveUrl = await existing.getUrl().catch(() => "");
        if (liveUrl) st.url = liveUrl;
      }
      if (typeof existing.getCookies === "function") {
        const liveCookies = await existing.getCookies([st.url]).catch(() => null);
        if (Array.isArray(liveCookies)) st.cookies = cloneCookies(liveCookies);
      }
      return buildSessionDescriptor(safe);
    }

    if (existing) {
      await close(safe);
    }

    try {
      const handle = await launchProviderHandle(safe, {
        headless: targetHeadless,
        url: targetUrl,
        timeoutMs,
      });
      activeHandles.set(safe, handle);
      st.sessionId = handle.sessionId || `${safe}-${crypto.randomBytes(6).toString("hex")}`;
      st.headless = targetHeadless;
      st.error = null;
      if (typeof handle.getUrl === "function") {
        const liveUrl = await handle.getUrl().catch(() => "");
        st.url = liveUrl || targetUrl;
      } else {
        st.url = targetUrl;
      }
      if (typeof handle.getCookies === "function") {
        const liveCookies = await handle.getCookies([st.url]).catch(() => null);
        if (Array.isArray(liveCookies)) st.cookies = cloneCookies(liveCookies);
      }
      return buildSessionDescriptor(safe);
    } catch (err) {
      st.error = String(err?.message || err);
      throw err;
    }
  }

  async function probeAuthOnce(safe, handle) {
    let url = "";
    if (typeof handle.getUrl === "function") {
      try {
        url = String((await handle.getUrl()) || "");
      } catch {}
    }

    let cookies = null;
    if (typeof handle.getCookies === "function") {
      try {
        const got = await handle.getCookies(url ? [url] : undefined);
        if (Array.isArray(got)) cookies = got;
      } catch {}
    }

    let evalResult = null;
    if (typeof handle.checkAuth === "function") {
      evalResult = await handle.checkAuth(safe);
    } else if (typeof handle.evaluate === "function") {
      evalResult = await handle.evaluate(buildAuthProbeExpression(safe));
    }

    const resolvedUrl =
      (evalResult && typeof evalResult.url === "string" && evalResult.url) || url || states.get(safe).url;
    const accountEmail =
      evalResult && typeof evalResult.accountEmail === "string" && evalResult.accountEmail.trim()
        ? evalResult.accountEmail.trim()
        : null;

    if (evalResult && typeof evalResult === "object" && typeof evalResult.signedIn === "boolean") {
      return {
        signedIn: evalResult.signedIn,
        url: resolvedUrl,
        evidence: String(evalResult.evidence || (evalResult.signedIn ? "dom_authenticated" : "dom_unauthenticated")),
        accountEmail,
        cookies,
      };
    }

    const cookieAuth = hasProviderAuthCookies(safe, cookies);
    return {
      signedIn: cookieAuth,
      url: resolvedUrl,
      evidence: cookieAuth ? "auth_cookie_present" : "unauthenticated",
      accountEmail,
      cookies,
    };
  }

  async function waitForAuth(provider, opts = {}) {
    const safe = assertProvider(provider);
    const st = states.get(safe);
    const handle = activeHandles.get(safe);
    if (!handle || !isHandleAlive(handle)) {
      throw new Error(`No active browser session for provider ${safe}. Call ensureSession or openVisibleSignIn first.`);
    }

    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_AUTH_TIMEOUT_MS;
    const pollMs = Math.max(10, Number(opts.pollMs) > 0 ? Number(opts.pollMs) : DEFAULT_AUTH_POLL_MS);
    const deadline = Date.now() + timeoutMs;

    let lastUrl = st.url;
    let lastEvidence = "pending";

    while (Date.now() <= deadline) {
      if (!isHandleAlive(handle)) {
        st.signedIn = false;
        st.lastCheckedAt = Date.now();
        st.error = "Browser closed before authentication completed";
        return { signedIn: false, url: lastUrl, evidence: "browser_closed" };
      }

      try {
        const probe = await probeAuthOnce(safe, handle);
        lastUrl = probe.url || lastUrl;
        lastEvidence = probe.evidence || lastEvidence;
        st.url = lastUrl;
        st.lastCheckedAt = Date.now();
        if (Array.isArray(probe.cookies)) {
          st.cookies = cloneCookies(probe.cookies);
        }
        if (probe.signedIn) {
          st.signedIn = true;
          st.accountEmail = probe.accountEmail || st.accountEmail;
          st.error = null;
          return {
            signedIn: true,
            url: lastUrl,
            evidence: lastEvidence,
            ...(st.accountEmail ? { accountEmail: st.accountEmail } : {}),
          };
        }
      } catch (err) {
        lastEvidence = `probe_error:${String(err?.message || err)}`;
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await sleep(Math.min(pollMs, remaining));
    }

    st.signedIn = false;
    st.lastCheckedAt = Date.now();
    st.error = `Timed out waiting for ${safe} authentication after ${timeoutMs}ms`;
    return { signedIn: false, url: lastUrl, evidence: lastEvidence };
  }

  async function openVisibleSignIn(provider, opts = {}) {
    const safe = assertProvider(provider);
    const st = states.get(safe);
    const targetUrl = String(opts.url || defaultUrls[safe]);
    const launchTimeoutMs =
      Number(opts.launchTimeoutMs) > 0 ? Number(opts.launchTimeoutMs) : launchTimeoutDefaultMs;
    const authTimeoutMs =
      Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_AUTH_TIMEOUT_MS;
    const pollMs = Number(opts.pollMs) > 0 ? Number(opts.pollMs) : DEFAULT_AUTH_POLL_MS;

    // Close any active headless instance because Chrome locks userDataDir per profile.
    await close(safe);

    const handle = await launchProviderHandle(safe, {
      headless: false,
      url: targetUrl,
      timeoutMs: launchTimeoutMs,
    });
    activeHandles.set(safe, handle);
    st.sessionId = handle.sessionId || `${safe}-${crypto.randomBytes(6).toString("hex")}`;
    st.headless = false;
    st.url = targetUrl;
    st.error = null;

    try {
      const authResult = await waitForAuth(safe, {
        timeoutMs: authTimeoutMs,
        pollMs,
      });

      if (authResult.signedIn) {
        if (typeof handle.getCookies === "function") {
          const liveCookies = await handle.getCookies([st.url]).catch(() => null);
          if (Array.isArray(liveCookies)) st.cookies = cloneCookies(liveCookies);
        }
        saveSession(safe);
      }

      return {
        signedIn: Boolean(authResult.signedIn),
        url: authResult.url,
        evidence: authResult.evidence,
        ...(st.accountEmail ? { accountEmail: st.accountEmail } : {}),
        session: buildSessionDescriptor(safe),
      };
    } finally {
      await close(safe);
    }
  }

  async function runPrompt(provider, prompt, opts = {}) {
    const safe = assertProvider(provider);
    const promptText = typeof prompt === "string" ? prompt.trim() : "";
    if (!promptText) {
      throw new Error(`Cannot send empty prompt to provider ${safe}.`);
    }
    const timeoutMs = Number(opts.timeoutMs) > 0 ? Number(opts.timeoutMs) : DEFAULT_PROMPT_TIMEOUT_MS;
    const pollMs = Math.max(25, Number(opts.pollMs) > 0 ? Number(opts.pollMs) : 250);
    const startedAt = Date.now();

    await ensureSession(safe, { timeoutMs: Math.min(timeoutMs, launchTimeoutDefaultMs) });
    const handle = activeHandles.get(safe);
    if (!handle || !isHandleAlive(handle)) {
      throw new Error(`Browser session for provider ${safe} is not active.`);
    }

    if (typeof handle.runPrompt === "function") {
      const direct = await withTimeout(
        handle.runPrompt(promptText, { timeoutMs }),
        timeoutMs,
        `Prompt timed out after ${timeoutMs}ms for provider ${safe}`
      );
      return {
        provider: safe,
        text: typeof direct === "string" ? direct : String(direct?.text || ""),
        url: (typeof direct === "object" && direct?.url) || states.get(safe).url,
        durationMs: Date.now() - startedAt,
      };
    }

    if (typeof handle.evaluate !== "function") {
      throw new Error(`Browser handle for provider ${safe} does not support DOM evaluation.`);
    }

    const authCheck = await probeAuthOnce(safe, handle);
    if (!authCheck.signedIn && /redirected_to_/.test(String(authCheck.evidence || ""))) {
      throw new Error(`Provider ${safe} is redirected to sign-in (${authCheck.url}). Sign in first.`);
    }

    const before = (await handle.evaluate(buildReadReplyExpression(safe))) || { count: 0, text: "" };
    const beforeCount = Number(before.count) || 0;
    const beforeText = String(before.text || "");

    const submitMode = await handle.evaluate(buildSendPromptExpression(safe, promptText));
    if (submitMode === "none") {
      throw new Error(`Prompt input element not found on ${safe} page (${authCheck.url}).`);
    }

    const deadline = startedAt + timeoutMs;
    let lastText = "";
    let stablePolls = 0;

    while (Date.now() < deadline) {
      if (!isHandleAlive(handle)) {
        throw new Error(`Browser closed while waiting for ${safe} reply.`);
      }
      const snap = (await handle.evaluate(buildReadReplyExpression(safe))) || {};
      const count = Number(snap.count) || 0;
      const text = String(snap.text || "").trim();
      const streaming = Boolean(snap.streaming);
      const hasNewReply = text && (count > beforeCount || text !== beforeText);

      if (hasNewReply) {
        if (!streaming && text === lastText) {
          stablePolls += 1;
          if (stablePolls >= 2) {
            return {
              provider: safe,
              text,
              url: states.get(safe).url,
              durationMs: Date.now() - startedAt,
            };
          }
        } else {
          lastText = text;
          stablePolls = 0;
        }
      }

      const remaining = deadline - Date.now();
      if (remaining <= 0) break;
      await sleep(Math.min(pollMs, remaining));
    }

    if (lastText) {
      return {
        provider: safe,
        text: lastText,
        url: states.get(safe).url,
        durationMs: Date.now() - startedAt,
      };
    }

    throw new Error(`Timed out waiting for ${safe} assistant reply after ${timeoutMs}ms.`);
  }

  return {
    getState,
    getSession,
    ensureSession,
    openVisibleSignIn,
    waitForAuth,
    saveSession,
    loadSession,
    close,
    closeAll,
    runPrompt,
  };
}

module.exports = {
  DEFAULT_PROVIDERS,
  DEFAULT_URLS,
  DEFAULT_USER_DATA_DIR,
  createWebProviderSessions,
  detectBrowserBinary,
  sanitizeProviderName,
  resolveProviderProfileDir,
  resolveProviderMetaPath,
  buildChromeCdpArgs,
  buildAuthProbeExpression,
};
