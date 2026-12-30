"use strict";

const { spawn, execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");
const readline = require("readline");

const IS_WIN = process.platform === "win32";
const WIN_LOCAL_APP = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
const DEFAULT_COS_APP_PATH = IS_WIN
  ? path.join(WIN_LOCAL_APP, "Programs", "Chat On Steroids", "Chat On Steroids.exe")
  : "/home/dev/Applications/Chat-On-Steroids-Linux-x64.AppImage";
const DEFAULT_NODE_BIN = IS_WIN
  ? (process.execPath && /node\.exe$/i.test(process.execPath) ? process.execPath : "node")
  : "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node";
const DEFAULT_VIBEOS_MCP_PATH = IS_WIN
  ? path.resolve(__dirname, "..", "vibeos-mcp", "server.mjs")
  : "/home/dev/src/agentic-patches/patches/vibeos-mcp/server.mjs";
const DEFAULT_HOLYWISP_MCP_URL = "http://127.0.0.1:8799/mcp";
const DEFAULT_DISPLAY = ":10.0";

const HOLYWISP_PLUGIN_ID = "a6b2c5fa-7d9c-4191-9950-02caf1f1b26a";
const HOLYWISP_PLUGIN_NAME = "holyWisp";
const HOLYWISP_PLUGIN_CATALOG_ID = "holywisp";
const POWERMOUSE_ROOT_PATH = IS_WIN
  ? process.env.POWERMOUSE_ROOT_PATH || path.join(process.env.USERPROFILE || os.homedir(), "Documents", "powermouse")
  : "/home/dev/src/powermouse";
const POWERMOUSE_ROOT_NAME = "powermouse";

const SECRET_KEY_RE = /token|secret|key|cookie|auth|pass/i;
const REDACTED_PLACEHOLDER = "[REDACTED]";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
};

function getCosConfigDir(opts = {}) {
  if (opts && typeof opts.configDir === "string" && opts.configDir.trim()) {
    return path.resolve(opts.configDir.trim());
  }
  const envDir = process.env.CHAT_ON_STEROIDS_CONFIG_DIR || process.env.COS_CONFIG_DIR;
  if (typeof envDir === "string" && envDir.trim()) {
    return path.resolve(envDir.trim());
  }
  const home = (opts && opts.homeDir) || process.env.HOME || process.env.USERPROFILE || os.homedir();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "chat-on-steroids");
  }
  return path.join(home, ".config", "chat-on-steroids");
}

function getCosPaths(opts = {}) {
  const configDir = getCosConfigDir(opts);
  const controlApiDir = path.join(configDir, "control-api");
  return {
    configDir,
    configPath: path.join(configDir, "config.json"),
    stateDir: path.join(configDir, "state"),
    pluginsPath: path.join(configDir, "state", "plugins.json"),
    controlApiDir,
    endpointPath: path.join(controlApiDir, "endpoint.json"),
    tokenPath: path.join(controlApiDir, "token"),
    appPath:
      (opts && opts.appPath) ||
      process.env.COS_APPIMAGE_PATH ||
      DEFAULT_COS_APP_PATH,
  };
}

function isPlainObject(value) {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

function writeJsonAtomic(filePath, data, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`;
  const serialized = `${JSON.stringify(data, null, 2)}\n`;
  try {
    fs.writeFileSync(tmpPath, serialized, { encoding: "utf8", mode });
    fs.chmodSync(tmpPath, mode);
    fs.renameSync(tmpPath, filePath);
    try {
      fs.chmodSync(filePath, mode);
    } catch {}
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
    throw err;
  }
}

function readJsonFile(filePath, fallback = null) {
  if (!fs.existsSync(filePath)) return fallback;
  const raw = fs.readFileSync(filePath, "utf8").replace(/^\uFEFF/, "");
  if (!raw.trim()) return fallback;
  return JSON.parse(raw);
}

function deepMergeConfig(target, patch) {
  if (!isPlainObject(target)) target = {};
  if (!isPlainObject(patch)) return target;
  const out = { ...target };
  for (const [k, v] of Object.entries(patch)) {
    // Prevent a UI saving a redacted config snapshot from clobbering raw secrets.
    if (v === REDACTED_PLACEHOLDER && SECRET_KEY_RE.test(k)) {
      continue;
    }
    if (isPlainObject(v) && isPlainObject(out[k])) {
      out[k] = deepMergeConfig(out[k], v);
    } else {
      out[k] = v;
    }
  }
  return out;
}

function redactSecrets(value, keyName = "") {
  if (value === null || value === undefined) return value;
  if (typeof value === "boolean" || typeof value === "number") return value;
  if (typeof value === "string") {
    if (keyName && SECRET_KEY_RE.test(keyName) && value.length > 0) {
      return REDACTED_PLACEHOLDER;
    }
    return value;
  }
  if (Array.isArray(value)) {
    // Keep metadata arrays like credentialKeys readable; recurse objects inside arrays.
    return value.map((item) => (isPlainObject(item) || Array.isArray(item) ? redactSecrets(item) : item));
  }
  if (isPlainObject(value)) {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = redactSecrets(v, k);
    }
    return out;
  }
  return value;
}

function readCosConfig(opts = {}) {
  const { configPath } = getCosPaths(opts);
  const parsed = readJsonFile(configPath, {});
  return isPlainObject(parsed) ? parsed : {};
}

function writeCosConfigPatch(patch, opts = {}) {
  if (!isPlainObject(patch)) {
    const err = new Error("Config patch must be a JSON object");
    err.statusCode = 400;
    throw err;
  }
  const { configPath } = getCosPaths(opts);
  const existing = readCosConfig(opts);
  const merged = deepMergeConfig(existing, patch);
  writeJsonAtomic(configPath, merged, 0o600);
  return merged;
}

function readCosPlugins(opts = {}) {
  const { pluginsPath } = getCosPaths(opts);
  const parsed = readJsonFile(pluginsPath, []);
  if (Array.isArray(parsed)) return parsed;
  if (isPlainObject(parsed) && Array.isArray(parsed.plugins)) return parsed.plugins;
  return [];
}

function writeCosPlugins(plugins, opts = {}) {
  const { pluginsPath } = getCosPaths(opts);
  const list = Array.isArray(plugins) ? plugins : [];
  writeJsonAtomic(pluginsPath, list, 0o600);
  return list;
}

function toggleCosPlugin(id, enabled, opts = {}) {
  const targetId = String(id || "").trim();
  if (!targetId) {
    const err = new Error("Plugin id is required");
    err.statusCode = 400;
    throw err;
  }
  const plugins = readCosPlugins(opts);
  const idx = plugins.findIndex(
    (p) => p && (p.id === targetId || p.catalogId === targetId)
  );
  if (idx === -1) {
    const err = new Error(`Plugin not found: ${targetId}`);
    err.statusCode = 404;
    throw err;
  }
  const updatedPlugin = {
    ...plugins[idx],
    enabled: Boolean(enabled),
  };
  const nextPlugins = plugins.slice();
  nextPlugins[idx] = updatedPlugin;
  writeCosPlugins(nextPlugins, opts);
  return { ok: true, plugin: updatedPlugin, plugins: nextPlugins };
}

function normalizeToolEntry(tool) {
  if (!tool || typeof tool !== "object" || typeof tool.name !== "string" || !tool.name.trim()) {
    return null;
  }
  const entry = {
    name: tool.name.trim(),
    description: typeof tool.description === "string" ? tool.description : "",
    inputSchema: isPlainObject(tool.inputSchema)
      ? tool.inputSchema
      : { type: "object", properties: {} },
  };
  if (isPlainObject(tool.outputSchema)) {
    entry.outputSchema = tool.outputSchema;
  }
  return entry;
}

function fetchToolsViaHttp(mcpUrl, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    let parsedUrl;
    try {
      parsedUrl = new URL(mcpUrl || DEFAULT_HOLYWISP_MCP_URL);
    } catch (err) {
      reject(err);
      return;
    }
    const payload = Buffer.from(
      JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
      "utf8"
    );
    const req = http.request(
      {
        hostname: parsedUrl.hostname,
        port: parsedUrl.port ? Number(parsedUrl.port) : 80,
        path: `${parsedUrl.pathname}${parsedUrl.search}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json, text/event-stream",
          "Content-Length": String(payload.length),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          if ((res.statusCode || 500) >= 400) {
            reject(new Error(`HTTP ${res.statusCode}`));
            return;
          }
          const raw = Buffer.concat(chunks).toString("utf8").trim();
          let body = null;
          try {
            body = JSON.parse(raw);
          } catch {
            // Handle SSE data: frame if server returns text/event-stream.
            for (const line of raw.split(/\r?\n/)) {
              if (line.startsWith("data:")) {
                try {
                  body = JSON.parse(line.slice(5).trim());
                  break;
                } catch {}
              }
            }
          }
          const tools = body?.result?.tools;
          if (!Array.isArray(tools) || tools.length === 0) {
            reject(new Error("Empty tools/list response"));
            return;
          }
          resolve(tools);
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error("HTTP tools/list timed out"));
    });
    req.write(payload);
    req.end();
  });
}

function fetchToolsViaStdio(opts = {}) {
  const nodeBin = opts.nodePath || DEFAULT_NODE_BIN;
  const serverScript = opts.vibeosMcpPath || DEFAULT_VIBEOS_MCP_PATH;
  const timeoutMs = Number.isFinite(opts.stdioTimeoutMs) ? opts.stdioTimeoutMs : 20_000;

  return new Promise((resolve, reject) => {
    if (!fs.existsSync(nodeBin)) {
      reject(new Error(`node binary not found: ${nodeBin}`));
      return;
    }
    if (!fs.existsSync(serverScript)) {
      reject(new Error(`vibeos-mcp server not found: ${serverScript}`));
      return;
    }
    let settled = false;
    const childEnv = IS_WIN
      ? { ...process.env }
      : { ...process.env, DISPLAY: process.env.DISPLAY || DEFAULT_DISPLAY };
    const child = spawn(nodeBin, [serverScript, "--federated"], {
      env: childEnv,
      stdio: ["pipe", "pipe", "pipe"],
    });
    const rl = readline.createInterface({ input: child.stdout, terminal: false });
    const finish = (err, tools) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try { rl.close(); } catch {}
      try { child.kill("SIGTERM"); } catch {}
      if (err) reject(err);
      else resolve(tools);
    };
    const timer = setTimeout(() => {
      finish(new Error(`vibeos-mcp stdio tools/list timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    if (timer.unref) timer.unref();

    child.stderr.on("data", () => {});
    child.on("error", (err) => finish(err));
    child.on("exit", (code) => {
      if (!settled) {
        finish(new Error(`vibeos-mcp stdio exited early with code ${code ?? "null"}`));
      }
    });

    rl.on("line", (line) => {
      const trimmed = String(line || "").trim();
      if (!trimmed.startsWith("{")) return;
      let msg;
      try { msg = JSON.parse(trimmed); } catch { return; }
      if (msg.id === 1) {
        try {
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`
          );
          child.stdin.write(
            `${JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} })}\n`
          );
        } catch (err) {
          finish(err);
        }
      } else if (msg.id === 2) {
        if (msg.error) {
          finish(new Error(msg.error.message || "stdio tools/list failed"));
          return;
        }
        const tools = Array.isArray(msg?.result?.tools) ? msg.result.tools : [];
        finish(null, tools);
      }
    });

    try {
      child.stdin.write(
        `${JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2024-11-05",
            capabilities: {},
            clientInfo: { name: "cos-bridge", version: "1.0.0" },
          },
        })}\n`
      );
    } catch (err) {
      finish(err);
    }
  });
}

async function resolveHolywispTools(opts = {}) {
  if (Array.isArray(opts.tools)) {
    return { tools: opts.tools, source: "injected" };
  }
  if (typeof opts.fetchTools === "function") {
    const tools = await opts.fetchTools();
    return { tools: Array.isArray(tools) ? tools : [], source: "custom" };
  }
  const mcpUrl = opts.mcpUrl || DEFAULT_HOLYWISP_MCP_URL;
  try {
    const tools = await fetchToolsViaHttp(mcpUrl, opts.httpTimeoutMs || 3000);
    return { tools, source: "http" };
  } catch {}
  const tools = await fetchToolsViaStdio(opts);
  return { tools, source: "stdio" };
}

function ensurePowermouseRootAndMentionPlugins(opts = {}) {
  const cfg = readCosConfig(opts);
  const roots = Array.isArray(cfg.roots) ? cfg.roots.slice() : [];
  const hasPowermouse = roots.some(
    (r) =>
      r &&
      typeof r === "object" &&
      (r.path === POWERMOUSE_ROOT_PATH || String(r.name || "").toLowerCase() === POWERMOUSE_ROOT_NAME)
  );
  let rootsChanged = false;
  if (!hasPowermouse) {
    roots.push({ name: POWERMOUSE_ROOT_NAME, path: POWERMOUSE_ROOT_PATH });
    rootsChanged = true;
  }
  const patch = {
    ui: { mentionPlugins: true },
    ...(rootsChanged ? { roots } : {}),
  };
  writeCosConfigPatch(patch, opts);
  return { rootsAdded: rootsChanged };
}

async function syncHolywispIntoCosPlugins(opts = {}) {
  const { tools: rawTools, source } = await resolveHolywispTools(opts);
  const catalog = rawTools.map(normalizeToolEntry).filter(Boolean);
  const plugins = readCosPlugins(opts);
  const idx = plugins.findIndex(
    (p) => p && (p.id === HOLYWISP_PLUGIN_ID || p.catalogId === HOLYWISP_PLUGIN_CATALOG_ID)
  );
  const existing = idx >= 0 && isPlainObject(plugins[idx]) ? plugins[idx] : {};
  const nodeBin = opts.nodePath || DEFAULT_NODE_BIN;
  const serverScript = opts.vibeosMcpPath || DEFAULT_VIBEOS_MCP_PATH;

  const entry = {
    ...existing,
    id: HOLYWISP_PLUGIN_ID,
    name: HOLYWISP_PLUGIN_NAME,
    catalogId: HOLYWISP_PLUGIN_CATALOG_ID,
    launch: {
      command: nodeBin,
      args: [serverScript, "--federated"],
    },
    longestCallSeconds: 300,
    enabled: true,
    status: "ready",
    catalog,
    config: isPlainObject(existing.config) ? existing.config : {},
    credentialKeys: Array.isArray(existing.credentialKeys) ? existing.credentialKeys : [],
    disabledTools: Array.isArray(existing.disabledTools) ? existing.disabledTools : [],
    fields: Array.isArray(existing.fields) ? existing.fields : [],
    installedAt: Number.isFinite(existing.installedAt) ? existing.installedAt : Date.now(),
  };

  const nextPlugins = plugins.slice();
  if (idx >= 0) nextPlugins[idx] = entry;
  else nextPlugins.push(entry);
  writeCosPlugins(nextPlugins, opts);

  const cfgUpdate = ensurePowermouseRootAndMentionPlugins(opts);
  return {
    ok: true,
    plugin: entry,
    toolCount: catalog.length,
    source,
    rootsAdded: cfgUpdate.rootsAdded,
    pluginsCount: nextPlugins.length,
  };
}

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err && err.code === "EPERM";
  }
}

function parseCosEndpointUrl(rawEndpoint) {
  const raw = String(rawEndpoint || "").trim();
  if (!raw) return null;
  const normalized = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const parsed = new URL(normalized);
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
    if (!parsed.hostname || !Number.isFinite(port) || port <= 0) return null;
    return {
      host: parsed.hostname,
      port,
      baseUrl: `${parsed.protocol}//${parsed.hostname}:${port}`,
    };
  } catch {
    return null;
  }
}

function isLoopbackHost(host) {
  const h = String(host || "").trim().toLowerCase();
  return !h || h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

function readCosControlApiCreds(opts = {}) {
  const { endpointPath, tokenPath } = getCosPaths(opts);
  const envEndpointRaw =
    (opts && opts.endpoint) ||
    process.env.COS_CONTROL_API_ENDPOINT ||
    process.env.COS_CONTROL_API_URL ||
    "";
  if (String(envEndpointRaw).trim()) {
    const parsed = parseCosEndpointUrl(envEndpointRaw);
    if (!parsed) return null;
    let token = String((opts && opts.token) || process.env.COS_CONTROL_API_TOKEN || "").trim();
    if (!token && process.env.COS_CONTROL_API_TOKEN_FILE) {
      try {
        token = fs.readFileSync(process.env.COS_CONTROL_API_TOKEN_FILE.trim(), "utf8").trim();
      } catch {}
    }
    if (!token && fs.existsSync(tokenPath)) {
      try {
        token = fs.readFileSync(tokenPath, "utf8").trim();
      } catch {}
    }
    if (!token) return null;
    return {
      host: parsed.host,
      port: parsed.port,
      baseUrl: parsed.baseUrl,
      pid: 0,
      appVersion: "",
      startedAt: "",
      token,
      remote: true,
    };
  }

  if (!fs.existsSync(endpointPath) || !fs.existsSync(tokenPath)) return null;
  try {
    const endpoint = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
    const token = fs.readFileSync(tokenPath, "utf8").trim();
    const port = Number(endpoint && endpoint.port);
    if (!port || !token) return null;
    const host =
      typeof endpoint.host === "string" && endpoint.host.trim() ? endpoint.host.trim() : "127.0.0.1";
    const remote = Boolean(endpoint.remote) || !isLoopbackHost(host);
    if (endpoint.pid && !remote && !isPidAlive(endpoint.pid)) return null;
    return {
      host,
      port,
      baseUrl: `http://${host}:${port}`,
      pid: Number(endpoint.pid || 0),
      appVersion: endpoint.appVersion || "",
      startedAt: endpoint.startedAt || "",
      token,
      remote,
    };
  } catch {
    return null;
  }
}

function cosControlRequest(method, route, body = null, opts = {}) {
  const creds = opts.creds || readCosControlApiCreds(opts);
  if (!creds) {
    const err = new Error(
      "Chat-on-Steroids Control API is not running (missing or stale control-api/endpoint.json). Enable controlApi.enabled + allowActions in Chat-on-Steroids config.json, or set COS_CONTROL_API_ENDPOINT + COS_CONTROL_API_TOKEN (or COS_CONFIG_DIR)."
    );
    err.statusCode = 503;
    throw err;
  }
  const host = typeof creds.host === "string" && creds.host.trim() ? creds.host.trim() : "127.0.0.1";
  const payload =
    body !== null && body !== undefined
      ? Buffer.from(JSON.stringify(body), "utf8")
      : null;
  return new Promise((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${creds.token}`,
      Host: `${host}:${creds.port}`,
    };
    if (payload) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      headers["Content-Length"] = String(payload.length);
    }
    const req = http.request(
      {
        hostname: host,
        port: creds.port,
        path: route,
        method,
        headers,
        timeout: opts.timeoutMs || 15_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = {};
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          if ((res.statusCode || 500) >= 400) {
            const msg = parsed?.detail || parsed?.error || `HTTP ${res.statusCode}`;
            const err = new Error(`COS ${method} ${route} failed (${res.statusCode}): ${msg}`);
            err.statusCode = res.statusCode;
            reject(err);
            return;
          }
          resolve(parsed);
        });
      }
    );
    req.on("error", (err) => {
      err.statusCode = err.statusCode || 502;
      reject(err);
    });
    req.on("timeout", () => {
      req.destroy();
      const err = new Error(`COS ${method} ${route} timed out`);
      err.statusCode = 504;
      reject(err);
    });
    if (payload) req.write(payload);
    req.end();
  });
}

async function getCosStatus(opts = {}) {
  const paths = getCosPaths(opts);
  const creds = readCosControlApiCreds(opts);
  const config = readCosConfig(opts);
  const plugins = readCosPlugins(opts);
  const enabledPluginsCount = plugins.filter((p) => p && p.enabled).length;

  let running = false;
  let health = null;
  let status = null;
  let models = null;

  if (creds) {
    try {
      const [h, s, m] = await Promise.all([
        cosControlRequest("GET", "/v1/health", null, { creds, timeoutMs: 3000 }),
        cosControlRequest("GET", "/v1/status", null, { creds, timeoutMs: 3000 }).catch(() => null),
        cosControlRequest("GET", "/v1/models", null, { creds, timeoutMs: 3000 }).catch(() => null),
      ]);
      running = true;
      health = h;
      status = s;
      models = m;
    } catch {
      running = false;
    }
  }

  return {
    ok: true,
    running,
    appExists: fs.existsSync(paths.appPath),
    appPath: paths.appPath,
    port: creds ? creds.port : null,
    pid: creds ? creds.pid : null,
    appVersion: creds ? creds.appVersion : "",
    startedAt: creds ? creds.startedAt : "",
    health,
    status: status ? redactSecrets(status) : null,
    models,
    pluginsCount: plugins.length,
    enabledPluginsCount,
    config: redactSecrets(config),
  };
}

async function launchCos(opts = {}) {
  const paths = getCosPaths(opts);
  const existing = readCosControlApiCreds(opts);
  if (existing) {
    const health = await cosControlRequest("GET", "/v1/health", null, {
      creds: existing,
      timeoutMs: 3000,
    }).catch(() => null);
    if (health) {
      return {
        ok: true,
        alreadyRunning: true,
        port: existing.port,
        pid: existing.pid,
        health,
      };
    }
  }

  if (!fs.existsSync(paths.appPath)) {
    const err = new Error(`Chat-on-Steroids launcher not found at ${paths.appPath}`);
    err.statusCode = 404;
    throw err;
  }

  const env = { ...process.env };
  if (!IS_WIN) {
    const display = opts.display || process.env.DISPLAY || DEFAULT_DISPLAY;
    env.DISPLAY = display;
    env.GTK_USE_PORTAL = "0";
    const home = opts.homeDir || process.env.HOME || os.homedir();
    if (!env.XAUTHORITY) {
      const xauth = path.join(home, ".Xauthority");
      if (fs.existsSync(xauth)) env.XAUTHORITY = xauth;
    }
    if (typeof process.getuid === "function") {
      const userBus = `/run/user/${process.getuid()}/bus`;
      if (fs.existsSync(userBus)) {
        env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${userBus}`;
      }
    }
  }

  const child = spawn(paths.appPath, [], {
    detached: true,
    stdio: "ignore",
    env,
  });
  child.unref();

  if (opts.wait === false) {
    return {
      ok: true,
      launched: true,
      pid: child.pid,
      display,
    };
  }

  const waitMs = Number.isFinite(opts.waitMs) ? opts.waitMs : 30_000;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400));
    const creds = readCosControlApiCreds(opts);
    if (creds) {
      const health = await cosControlRequest("GET", "/v1/health", null, {
        creds,
        timeoutMs: 2500,
      }).catch(() => null);
      if (health) {
        return {
          ok: true,
          launched: true,
          pid: child.pid || creds.pid,
          port: creds.port,
          display,
          health,
        };
      }
    }
  }

  return {
    ok: true,
    launched: true,
    pending: true,
    pid: child.pid,
    display,
    message: `Launched Chat-on-Steroids; Control API not ready after ${waitMs}ms.`,
  };
}

function findCosPidsViaPgrep() {
  if (process.platform === "win32") {
    try {
      const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq Chat On Steroids.exe", "/FO", "CSV", "/NH"], {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
      });
      return out
        .split(/\r?\n/)
        .map((line) => {
          const cols = line.split('","');
          return cols.length >= 2 ? Number(cols[1].replace(/"/g, "").trim()) : NaN;
        })
        .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
    } catch {
      return [];
    }
  }
  try {
    const out = execFileSync("pgrep", ["-f", "Chat-On-Steroids-Linux-x64\\.AppImage"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return out
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
  } catch {
    return [];
  }
}

async function stopCos(opts = {}) {
  const { endpointPath } = getCosPaths(opts);
  const pids = new Set();
  if (fs.existsSync(endpointPath)) {
    try {
      const ep = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
      const pid = Number(ep?.pid || 0);
      if (Number.isInteger(pid) && pid > 0 && pid !== process.pid && isPidAlive(pid)) {
        pids.add(pid);
      }
    } catch {}
  }
  if (pids.size === 0) {
    for (const pid of findCosPidsViaPgrep()) {
      pids.add(pid);
    }
  }

  if (pids.size === 0) {
    return { ok: true, stopped: false, message: "Chat-on-Steroids is not running." };
  }

  const signaled = [];
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGTERM");
      signaled.push(pid);
    } catch {}
  }

  const waitMs = Number.isFinite(opts.waitMs) ? opts.waitMs : 3000;
  const deadline = Date.now() + waitMs;
  while (Date.now() < deadline) {
    const stillAlive = signaled.some((pid) => isPidAlive(pid));
    if (!stillAlive) break;
    await new Promise((r) => setTimeout(r, 150));
  }

  const remaining = signaled.filter((pid) => isPidAlive(pid));
  if (remaining.length > 0 && opts.force) {
    for (const pid of remaining) {
      try {
        process.kill(pid, "SIGKILL");
      } catch {}
    }
  }

  return {
    ok: true,
    stopped: true,
    signaledPids: signaled,
    remainingPids: signaled.filter((pid) => isPidAlive(pid)),
  };
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    ...CORS_HEADERS,
  });
  res.end(body);
}

function readRequestBody(req, reqBody = null) {
  if (reqBody !== null && reqBody !== undefined) {
    if (Buffer.isBuffer(reqBody)) return Promise.resolve(reqBody);
    if (typeof reqBody === "string") return Promise.resolve(Buffer.from(reqBody, "utf8"));
    return Promise.resolve(Buffer.from(JSON.stringify(reqBody), "utf8"));
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function parseJsonBody(req, reqBody = null) {
  const buf = await readRequestBody(req, reqBody);
  if (!buf || buf.length === 0) return {};
  const text = buf.toString("utf8").trim();
  if (!text) return {};
  try {
    return JSON.parse(text);
  } catch {
    const err = new Error("Invalid JSON request body");
    err.statusCode = 400;
    throw err;
  }
}

async function handleCosApiRequest(req, res, pathname, reqBody = null, opts = {}) {
  const route = String(pathname || "").split("?")[0];
  if (!route.startsWith("/_agy/cos/")) {
    return false;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return true;
  }

  const parsedUrl = new URL(req.url || route, "http://127.0.0.1");

  try {
    if (route === "/_agy/cos/status" && req.method === "GET") {
      const status = await getCosStatus(opts);
      sendJson(res, 200, status);
      return true;
    }

    if (route === "/_agy/cos/config" && req.method === "GET") {
      const cfg = readCosConfig(opts);
      sendJson(res, 200, { ok: true, config: redactSecrets(cfg) });
      return true;
    }

    if (route === "/_agy/cos/config" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      const patch = isPlainObject(body.patch) ? body.patch : body;
      const updated = writeCosConfigPatch(patch, opts);
      sendJson(res, 200, { ok: true, config: redactSecrets(updated) });
      return true;
    }

    if (route === "/_agy/cos/plugins" && req.method === "GET") {
      const plugins = readCosPlugins(opts);
      sendJson(res, 200, { ok: true, plugins });
      return true;
    }

    if (route === "/_agy/cos/plugins/toggle" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      const result = toggleCosPlugin(body.id, body.enabled, opts);
      sendJson(res, 200, result);
      return true;
    }

    if (route === "/_agy/cos/plugins/sync-holywisp" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      const result = await syncHolywispIntoCosPlugins({ ...opts, ...body });
      sendJson(res, 200, result);
      return true;
    }

    if (route === "/_agy/cos/launch" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      const result = await launchCos({ ...opts, ...body });
      sendJson(res, 200, result);
      return true;
    }

    if (route === "/_agy/cos/stop" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      const result = await stopCos({ ...opts, ...body });
      sendJson(res, 200, result);
      return true;
    }

    if (route === "/_agy/cos/sessions" && req.method === "GET") {
      const params = new URLSearchParams();
      const limit = parsedUrl.searchParams.get("limit");
      const cursor = parsedUrl.searchParams.get("cursor");
      const projectId = parsedUrl.searchParams.get("projectId");
      if (limit) params.set("limit", limit);
      if (cursor) params.set("cursor", cursor);
      const qs = params.toString();
      const data = await cosControlRequest(
        "GET",
        `/v1/sessions${qs ? `?${qs}` : ""}`,
        null,
        opts
      );
      if (projectId && Array.isArray(data?.sessions)) {
        data.sessions = data.sessions.filter((s) => s.projectId === projectId);
      }
      sendJson(res, 200, { ok: true, ...data });
      return true;
    }

    if ((route === "/_agy/cos/watchdog" || route === "/_agy/cos/watchdog/") && req.method === "GET") {
      sendJson(res, 200, { ok: true, ...getCosWatchdogState() });
      return true;
    }

    if ((route === "/_agy/cos/watchdog" || route === "/_agy/cos/watchdog/") && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      if (typeof body.enabled === "boolean") {
        watchdogState.enabled = body.enabled;
        if (body.enabled) startCosWatchdog(opts);
      }
      if (typeof body.autoLaunch === "boolean") {
        watchdogState.autoLaunch = body.autoLaunch;
      }
      if (Number.isFinite(Number(body.launchCooldownMs)) && Number(body.launchCooldownMs) >= 5000) {
        watchdogState.launchCooldownMs = Number(body.launchCooldownMs);
      }
      if (Number.isFinite(Number(body.cooldownMs)) && Number(body.cooldownMs) >= 1000) {
        watchdogState.cooldownMs = Number(body.cooldownMs);
      }
      if (Number.isFinite(Number(body.maxNudges)) && Number(body.maxNudges) >= 1) {
        watchdogState.maxNudges = Math.floor(Number(body.maxNudges));
      }
      let sweep = null;
      if (body.scanNow === true) {
        sweep = await runCosWatchdogSweep({ ...opts, force: true });
      }
      sendJson(res, 200, {
        ok: true,
        ...getCosWatchdogState(),
        ...(sweep ? { sweep } : {}),
      });
      return true;
    }

    if (route === "/_agy/cos/send" || route === "/_agy/cos/sessions/send") {
      const body = await parseJsonBody(req, reqBody);
      const model = body.model ? String(body.model) : "gpt-instant-fallback";
      const reasoningEffort = body.reasoningEffort ? String(body.reasoningEffort) : "none";
      const payload = {
        id: String(body.id || crypto.randomUUID()).toLowerCase(),
        text: String(body.text || ""),
        ...(body.sessionId ? { sessionId: String(body.sessionId) } : {}),
        ...(body.projectId ? { projectId: String(body.projectId) } : {}),
        ...(body.interrupt === true ? { interrupt: true } : {}),
        ...(model && model !== "default" ? { model, reasoningEffort } : {}),
      };
      const data = await cosControlRequest("POST", "/v1/inputs", payload, opts);
      sendJson(res, 200, { ok: true, ...data });
      return true;
    }

    if (route === "/_agy/cos/sessions/stop" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      if (body.inputId) {
        const cancelPayload = body.dismissUnconfirmed ? { dismissUnconfirmed: true } : {};
        const data = await cosControlRequest(
          "POST",
          `/v1/inputs/${encodeURIComponent(String(body.inputId))}/cancel`,
          cancelPayload,
          opts
        );
        sendJson(res, 200, { ok: true, ...data });
        return true;
      }
      const sessionId = String(body.sessionId || "").trim();
      if (!sessionId) {
        sendJson(res, 400, { ok: false, error: "sessionId or inputId is required" });
        return true;
      }
      const sid = encodeURIComponent(sessionId);
      let turnId = body.turnId ? String(body.turnId) : "";
      if (!turnId) {
        const detail = await cosControlRequest("GET", `/v1/sessions/${sid}`, null, opts).catch(() => null);
        turnId = detail?.session?.activeTurnId || "";
      }
      if (!turnId) {
        sendJson(res, 409, {
          ok: false,
          error: "No activeTurnId found for session; pass turnId explicitly.",
        });
        return true;
      }
      const data = await cosControlRequest(
        "POST",
        `/v1/sessions/${sid}/stop`,
        { turnId },
        opts
      );
      sendJson(res, 200, { ok: true, ...data });
      return true;
    }

    if (route === "/_agy/cos/workers/spawn" && req.method === "POST") {
      const body = await parseJsonBody(req, reqBody);
      const ownerId = String(body.ownerId || "").trim();
      if (!ownerId) {
        sendJson(res, 400, { ok: false, error: "ownerId is required" });
        return true;
      }
      const workers = (Array.isArray(body.workers) ? body.workers : []).map((w) => {
        const task = String(w?.task ?? w?.prompt ?? "").trim();
        const label = w?.label ? String(w.label).trim() : undefined;
        return { ...(label ? { label } : {}), task };
      });
      const payload = {
        workers,
        ...(body.projectId ? { projectId: String(body.projectId) } : {}),
        ...(body.runId ? { runId: String(body.runId) } : {}),
        ...(body.context ? { context: String(body.context) } : {}),
      };
      const data = await cosControlRequest(
        "POST",
        `/v1/workers/${encodeURIComponent(ownerId)}/spawn`,
        payload,
        opts
      );
      sendJson(res, 200, { ok: true, ...data });
      return true;
    }

    sendJson(res, 404, { ok: false, error: `Unknown COS route: ${route}` });
    return true;
  } catch (err) {
    const statusCode = Number.isInteger(err?.statusCode) ? err.statusCode : 500;
    sendJson(res, statusCode, {
      ok: false,
      error: String(err?.message || err),
    });
    return true;
  }
}

const LAZY_BAILOUT_PATTERNS = [
  { name: "sorry_vida", re: /\bsorry\s*,?\s*(vida|master)\b/i },
  {
    name: "refused_to_continue",
    re: /\bi\s*(?:can'?t|cannot|won'?t)\s*(?:execute|run|keep|continue|complete|finish|launch|proceed)\b/i,
  },
  {
    name: "early_stop_phrase",
    re: /\b(?:remaining blocker|extended execution|temporarily unavailable|no new optimization cycle|remains unfinished|i haven'?t completed|unable to continue|the\s+task\s+(?:is\s+still\s+incomplete|remains\s+unfinished)|ending\s+turns\s+prematurely|responding\s+instead\s+of\s+executing|repetitive\s+and\s+unhelpful|contradictory\s+explanations|incorrectly\s+treated|commit\s+and\s+push\s+are\s+pending)\b/i,
  },
];

const DEFAULT_WATCHDOG_RESUME_TEXT =
  "Do not stop or apologize. Resume your assigned task immediately using exec_command (running compound bash commands) or vibeos_batch if available. Finish building, benchmarking, testing, and committing real verified changes now.";

const watchdogState = {
  enabled: true,
  autoLaunch: false,
  launchCooldownMs: 30000,
  lastAutoLaunchAt: 0,
  intervalMs: 8000,
  cooldownMs: 25000,
  maxNudges: 12,
  maxAgeMs: 15 * 60 * 1000,
  timer: null,
  inFlight: false,
  lastSweepAt: null,
  lastSweepError: null,
  sessionsById: new Map(),
  recentNudges: [],
};

function detectLazyCosBailout(session, events = []) {
  if (!session || typeof session !== "object") return null;
  if (session.activeTurnId) return null;
  const list = Array.isArray(events) ? events : [];
  for (let i = list.length - 1; i >= Math.max(0, list.length - 6); i -= 1) {
    const ev = list[i];
    if (!ev || typeof ev !== "object") continue;
    const role = String(ev.role || ev.sender || "").toLowerCase();
    const kind = String(ev.kind || ev.type || "").toLowerCase();
    const isAssistant =
      role === "assistant" ||
      kind.includes("assistant") ||
      kind.includes("final") ||
      kind.includes("turn_end");
    if (!isAssistant && role && role !== "system") continue;
    const text = String(ev.text || ev.content || ev.summary || ev.message || "").trim();
    if (!text) continue;
    for (const pat of LAZY_BAILOUT_PATTERNS) {
      if (pat.re.test(text)) {
        return { reason: pat.name, snippet: text.slice(0, 180) };
      }
    }
  }
  const isWorker = Array.isArray(session.agents) && session.agents.length > 0;
  if (isWorker) {
    if (Number(session.toolCalls || 0) === 0 && Number(session.events || 0) > 0) {
      return { reason: "worker_zero_tool_calls", snippet: "" };
    }
    if (String(session.lastTurnOutcome || "").toLowerCase() === "stalled") {
      return { reason: "worker_stalled", snippet: "" };
    }
  }
  return null;
}

function getCosWatchdogState() {
  return {
    enabled: watchdogState.enabled,
    autoLaunch: watchdogState.autoLaunch,
    launchCooldownMs: watchdogState.launchCooldownMs,
    lastAutoLaunchAt: watchdogState.lastAutoLaunchAt || null,
    running: Boolean(watchdogState.timer),
    intervalMs: watchdogState.intervalMs,
    cooldownMs: watchdogState.cooldownMs,
    maxNudges: watchdogState.maxNudges,
    lastSweepAt: watchdogState.lastSweepAt,
    lastSweepError: watchdogState.lastSweepError,
    totalNudges: watchdogState.recentNudges.length,
    recentNudges: watchdogState.recentNudges.slice(-30),
  };
}

async function runCosWatchdogSweep(opts = {}) {
  if (!watchdogState.enabled && opts.force !== true) {
    return { ok: true, skipped: true, reason: "disabled", nudged: [] };
  }
  if (watchdogState.inFlight) {
    return { ok: true, skipped: true, reason: "in_flight", nudged: [] };
  }
  watchdogState.inFlight = true;
  const now = Number(opts.now ?? Date.now());
  const nudged = [];
  try {
    const listData = await cosControlRequest("GET", "/v1/sessions?limit=25", null, opts);
    const sessions = Array.isArray(listData?.sessions) ? listData.sessions : [];
    for (const session of sessions) {
      const sid = String(session?.id || "").trim();
      if (!sid) continue;
      if (session.activeTurnId) continue;
      const updatedAt = Number(session.updatedAt || session.startedAt || 0);
      if (updatedAt > 0 && now - updatedAt > watchdogState.maxAgeMs) continue;

      let events = [];
      try {
        const evData = await cosControlRequest(
          "GET",
          `/v1/sessions/${encodeURIComponent(sid)}/events?limit=8`,
          null,
          opts
        );
        events = Array.isArray(evData?.events) ? evData.events : [];
      } catch {
        events = [];
      }
      const match = detectLazyCosBailout(session, events);
      if (!match) continue;

      const marker = `${session.updatedAt || 0}:${session.events || 0}:${session.lastTurnEndAt || 0}:${match.reason}`;
      const prev = watchdogState.sessionsById.get(sid) || {
        lastNudgedTurnMarker: "",
        lastNudgedAt: 0,
        count: 0,
      };
      if (prev.lastNudgedTurnMarker === marker) continue;
      if (prev.count >= watchdogState.maxNudges) continue;
      if (prev.lastNudgedAt > 0 && now - prev.lastNudgedAt < watchdogState.cooldownMs) continue;

      try {
        await cosControlRequest(
          "POST",
          "/v1/inputs",
          {
            id: crypto.randomUUID(),
            sessionId: sid,
            text: String(opts.resumeText || DEFAULT_WATCHDOG_RESUME_TEXT),
          },
          opts
        );
      } catch (postErr) {
        const msg = String(postErr?.message || postErr);
        if (postErr?.statusCode === 409 || /session_not_controllable|the chat is answering/i.test(msg)) {
          watchdogState.sessionsById.set(sid, {
            lastNudgedTurnMarker: marker,
            lastNudgedAt: now,
            count: prev.count,
          });
          continue;
        }
        throw postErr;
      }
      const nextEntry = {
        lastNudgedTurnMarker: marker,
        lastNudgedAt: now,
        count: prev.count + 1,
      };
      watchdogState.sessionsById.set(sid, nextEntry);
      const record = {
        ts: new Date(now).toISOString(),
        sessionId: sid,
        agents: Array.isArray(session.agents) ? session.agents : [],
        reason: match.reason,
        nudgeCount: nextEntry.count,
      };
      watchdogState.recentNudges.push(record);
      if (watchdogState.recentNudges.length > 30) {
        watchdogState.recentNudges.splice(0, watchdogState.recentNudges.length - 30);
      }
      nudged.push(record);
    }
    watchdogState.lastSweepAt = new Date(now).toISOString();
    watchdogState.lastSweepError = null;
    return { ok: true, skipped: false, nudged, state: getCosWatchdogState() };
  } catch (err) {
    const errMsg = String(err?.message || err);
    watchdogState.lastSweepAt = new Date(now).toISOString();
    watchdogState.lastSweepError = errMsg;
    const isNotRunning = /not running|ECONNREFUSED|missing or stale/i.test(errMsg);
    if (
      isNotRunning &&
      (typeof opts.autoLaunch === "boolean" ? opts.autoLaunch : watchdogState.autoLaunch) &&
      opts.disableAutoLaunch !== true &&
      now - watchdogState.lastAutoLaunchAt >= watchdogState.launchCooldownMs
    ) {
      watchdogState.lastAutoLaunchAt = now;
      try {
        const launchFn = typeof opts.launchFn === "function" ? opts.launchFn : launchCos;
        await launchFn(opts);
        watchdogState.lastSweepError = null;
        return {
          ok: true,
          skipped: false,
          autoLaunched: true,
          nudged,
          state: getCosWatchdogState(),
        };
      } catch (launchErr) {
        watchdogState.lastSweepError = `auto-launch failed: ${String(launchErr?.message || launchErr)}`;
        return { ok: false, skipped: false, autoLaunched: false, error: watchdogState.lastSweepError, nudged };
      }
    }
    return { ok: false, skipped: false, error: watchdogState.lastSweepError, nudged };
  } finally {
    watchdogState.inFlight = false;
  }
}

function startCosWatchdog(opts = {}) {
  if (Number.isFinite(Number(opts.intervalMs)) && Number(opts.intervalMs) >= 1000) {
    watchdogState.intervalMs = Number(opts.intervalMs);
  }
  if (watchdogState.timer) return getCosWatchdogState();
  watchdogState.timer = setInterval(() => {
    if (!watchdogState.enabled) return;
    void runCosWatchdogSweep(opts).catch(() => {});
  }, watchdogState.intervalMs);
  if (typeof watchdogState.timer.unref === "function") {
    watchdogState.timer.unref();
  }
  return getCosWatchdogState();
}

function stopCosWatchdog() {
  if (watchdogState.timer) {
    clearInterval(watchdogState.timer);
    watchdogState.timer = null;
  }
  return getCosWatchdogState();
}

module.exports = {
  HOLYWISP_PLUGIN_ID,
  HOLYWISP_PLUGIN_NAME,
  HOLYWISP_PLUGIN_CATALOG_ID,
  POWERMOUSE_ROOT_PATH,
  getCosConfigDir,
  getCosPaths,
  redactSecrets,
  readCosConfig,
  writeCosConfigPatch,
  readCosPlugins,
  toggleCosPlugin,
  syncHolywispIntoCosPlugins,
  readCosControlApiCreds,
  getCosStatus,
  launchCos,
  stopCos,
  handleCosApiRequest,
  detectLazyCosBailout,
  getCosWatchdogState,
  runCosWatchdogSweep,
  startCosWatchdog,
  stopCosWatchdog,
};

if (process.env.AGY_COS_DISABLE_WATCHDOG !== "1" && !process.env.NODE_TEST_CONTEXT) {
  startCosWatchdog();
}
