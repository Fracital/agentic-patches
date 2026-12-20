/**
 * host-diag-mcp backend: strictly read-only, loopback-only authenticated
 * diagnostic RPC collectors + HTTP bridge + client for host troubleshooting.
 */
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

export const DEFAULT_DIAG_BRIDGE_PORT = 17421;
export const DEFAULT_CONTROL_BRIDGE_PORT = 17420;
export const DEFAULT_DIAG_TOKEN_PATH = path.join(
  os.homedir(),
  ".local",
  "state",
  "agentic-patches",
  "host-diag-token"
);

const MAX_OUTPUT_BYTES = 512 * 1024;
const EXEC_TIMEOUT_MS = 6000;
const UNIT_NAME_RE = /^[a-zA-Z0-9@_.-]{1,128}$/;

export const ALLOWED_DIAG_METHODS = new Set([
  "diag_ping",
  "diag_system_health",
  "diag_network",
  "diag_antigravity",
  "diag_logs",
  "diag_services",
  "diag_control_status",
  "diag_notify_control_request",
]);

export const ALLOWED_LOG_SOURCES = new Set([
  "antigravity-main",
  "antigravity-ls",
  "agy-proxy",
  "journal-user-err",
  "dmesg-err",
]);

export function redactSecrets(input) {
  let text = String(input ?? "");
  if (!text) return "";
  // Authorization headers & Bearer tokens
  text = text.replace(/(authorization\s*[:=]\s*bearer\s+)[A-Za-z0-9._~+/=-]+/gi, "$1[REDACTED]");
  text = text.replace(/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi, "$1[REDACTED]");
  // WireGuard private / preshared keys
  text = text.replace(/((?:private|preshared)\s*key\s*[:=]\s*)\S+/gi, "$1[REDACTED]");
  // Common API keys / GitHub tokens / JWTs
  text = text.replace(/\bsk-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED_KEY]");
  text = text.replace(/\bAIza[0-9A-Za-z_-]{16,}\b/g, "[REDACTED_KEY]");
  text = text.replace(/\bgh[pousr]_[A-Za-z0-9]{16,}\b/g, "[REDACTED_KEY]");
  text = text.replace(/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g, "[REDACTED_JWT]");
  // Key-value password / token / secret / api_key assignments
  text = text.replace(
    /((?:password|passwd|secret|api[_-]?key|access[_-]?token|refresh[_-]?token|token)\s*[:=]\s*["']?)[^\s"',;}]+/gi,
    "$1[REDACTED]"
  );
  return text;
}

export function ensureBridgeToken(tokenPath = DEFAULT_DIAG_TOKEN_PATH) {
  const resolved = path.resolve(tokenPath);
  const dir = path.dirname(resolved);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (fs.existsSync(resolved)) {
    const existing = fs.readFileSync(resolved, "utf8").trim();
    if (existing.length >= 32) {
      try {
        fs.chmodSync(resolved, 0o600);
      } catch {}
      return { token: existing, tokenPath: resolved, created: false };
    }
  }
  const token = crypto.randomBytes(32).toString("hex");
  fs.writeFileSync(resolved, `${token}\n`, { mode: 0o600 });
  try {
    fs.chmodSync(resolved, 0o600);
  } catch {}
  return { token, tokenPath: resolved, created: true };
}

export function readBridgeToken(tokenPath = DEFAULT_DIAG_TOKEN_PATH) {
  try {
    const val = fs.readFileSync(path.resolve(tokenPath), "utf8").trim();
    return val.length >= 16 ? val : "";
  } catch {
    return "";
  }
}

export function verifyBearerToken(authHeader, expectedToken) {
  if (!expectedToken || typeof authHeader !== "string") return false;
  const m = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!m) return false;
  const got = Buffer.from(m[1].trim(), "utf8");
  const exp = Buffer.from(expectedToken.trim(), "utf8");
  if (got.length !== exp.length) return false;
  return crypto.timingSafeEqual(got, exp);
}

export async function execReadOnly(bin, args = [], opts = {}) {
  try {
    const { stdout, stderr } = await execFileAsync(bin, args, {
      timeout: opts.timeout || EXEC_TIMEOUT_MS,
      maxBuffer: opts.maxBuffer || MAX_OUTPUT_BYTES,
      windowsHide: true,
    });
    return { ok: true, output: redactSecrets((stdout || "").trim()), stderr: redactSecrets((stderr || "").trim()) };
  } catch (err) {
    const out = redactSecrets(String(err?.stdout || "").trim());
    const errText = redactSecrets(String(err?.stderr || err?.message || err).trim());
    return { ok: false, output: out, error: errText, code: err?.code ?? null };
  }
}

function readTailLines(filePath, maxLines = 40, filterError = false) {
  try {
    if (!fs.existsSync(filePath)) return { exists: false, lines: [] };
    const stat = fs.statSync(filePath);
    const readSize = Math.min(stat.size, 256 * 1024);
    const fd = fs.openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(readSize);
      fs.readSync(fd, buf, 0, readSize, Math.max(0, stat.size - readSize));
      let lines = buf.toString("utf8").split(/\r?\n/).filter((l) => l.length > 0);
      if (filterError) {
        lines = lines.filter((l) => /error|fail|exception|crash|warn|panic|fatal/i.test(l));
      }
      return {
        exists: true,
        sizeBytes: stat.size,
        mtime: stat.mtime.toISOString(),
        lines: lines.slice(-maxLines).map((l) => redactSecrets(l)),
      };
    } finally {
      fs.closeSync(fd);
    }
  } catch (err) {
    return { exists: false, error: redactSecrets(err?.message || String(err)), lines: [] };
  }
}

function checkLoopbackPort(port, timeoutMs = 800) {
  return new Promise((resolve) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: "/health", method: "GET", timeout: timeoutMs },
      (res) => {
        res.resume();
        resolve({ reachable: true, statusCode: res.statusCode || 0 });
      }
    );
    req.on("timeout", () => {
      req.destroy();
      resolve({ reachable: false, reason: "timeout" });
    });
    req.on("error", (err) => {
      resolve({ reachable: false, reason: err?.code || String(err?.message || err) });
    });
    req.end();
  });
}

export async function collectDiagPing() {
  return {
    ok: true,
    mode: "diag-only",
    hostname: os.hostname(),
    platform: os.platform(),
    arch: os.arch(),
    release: os.release(),
    uptimeSec: Math.round(os.uptime()),
    loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
    user: os.userInfo().username,
    timestamp: new Date().toISOString(),
  };
}

export async function collectSystemHealth() {
  const [uptime, mem, disk, ps, zram] = await Promise.all([
    execReadOnly("uptime"),
    execReadOnly("free", ["-m"]),
    execReadOnly("df", ["-h"]),
    execReadOnly("ps", ["-eo", "pid,ppid,pcpu,pmem,rss,comm", "--sort=-rss"]),
    execReadOnly("zramctl"),
  ]);
  let swaps = "";
  try {
    swaps = redactSecrets(fs.readFileSync("/proc/swaps", "utf8").trim());
  } catch {}
  return {
    ok: true,
    hostname: os.hostname(),
    timestamp: new Date().toISOString(),
    uptime: uptime.output || uptime.error,
    memoryMb: mem.output || mem.error,
    swaps,
    zram: zram.ok ? zram.output : "unavailable",
    disk: disk.output || disk.error,
    topProcessesByRss: (ps.output || "").split("\n").slice(0, 16).join("\n"),
  };
}

export async function collectNetworkDiag() {
  const [addrs, routes, listeners, wg] = await Promise.all([
    execReadOnly("ip", ["-4", "addr"]),
    execReadOnly("ip", ["-4", "route"]),
    execReadOnly("ss", ["-tlnp"]),
    execReadOnly("wg", ["show"]),
  ]);
  let resolv = "";
  try {
    resolv = redactSecrets(fs.readFileSync("/etc/resolv.conf", "utf8").trim());
  } catch {}
  return {
    ok: true,
    hostname: os.hostname(),
    timestamp: new Date().toISOString(),
    addresses: addrs.output || addrs.error,
    routes: routes.output || routes.error,
    listeningTcp: listeners.output || listeners.error,
    resolvConf: resolv,
    wireguard: wg.ok ? redactSecrets(wg.output) : "wg unavailable or permission denied",
  };
}

export async function collectAntigravityDiag() {
  const home = os.homedir();
  const installs = [];
  for (const base of [path.join(home, "Applications"), "/opt"]) {
    try {
      if (!fs.existsSync(base)) continue;
      for (const entry of fs.readdirSync(base)) {
        if (!/antigravity/i.test(entry)) continue;
        const dir = path.join(base, entry);
        const asar = path.join(dir, "resources", "app.asar");
        const asarOrig = `${asar}.orig`;
        const ls = path.join(dir, "resources", "bin", "language_server");
        const lsOrig = `${ls}.orig`;
        installs.push({
          dir,
          hasAsar: fs.existsSync(asar),
          hasAsarOrig: fs.existsSync(asarOrig),
          hasLs: fs.existsSync(ls),
          hasLsOrig: fs.existsSync(lsOrig),
        });
      }
    } catch {}
  }

  const patchDir = path.join(home, ".local", "share", "antigravity-patch");
  const patchFiles = [];
  try {
    if (fs.existsSync(patchDir)) {
      for (const name of fs.readdirSync(patchDir).sort()) {
        if (!/\.(js|css|mjs)$/.test(name)) continue;
        const st = fs.statSync(path.join(patchDir, name));
        patchFiles.push({ name, sizeBytes: st.size, mtime: st.mtime.toISOString() });
      }
    }
  } catch {}

  const mcpServers = [];
  const mcpPath = path.join(home, ".gemini", "config", "mcp_config.json");
  try {
    if (fs.existsSync(mcpPath)) {
      const parsed = JSON.parse(fs.readFileSync(mcpPath, "utf8"));
      const servers = parsed?.mcpServers && typeof parsed.mcpServers === "object" ? parsed.mcpServers : {};
      for (const [name, cfg] of Object.entries(servers)) {
        mcpServers.push({
          name,
          command: typeof cfg?.command === "string" ? cfg.command : "",
          script: Array.isArray(cfg?.args) && typeof cfg.args[0] === "string" ? cfg.args[0] : "",
        });
      }
    }
  } catch {}

  const logsDir = path.join(home, ".config", "Antigravity", "logs");
  return {
    ok: true,
    hostname: os.hostname(),
    timestamp: new Date().toISOString(),
    installs,
    patchDir,
    patchFiles,
    mcpServers,
    mainLogErrors: readTailLines(path.join(logsDir, "main.log"), 30, true),
    languageServerErrors: readTailLines(path.join(logsDir, "language_server.log"), 30, true),
  };
}

export async function collectLogsDiag(params = {}) {
  const source = String(params?.source || "antigravity-main").trim();
  if (!ALLOWED_LOG_SOURCES.has(source)) {
    throw new Error(`Invalid log source "${source}". Allowed: ${Array.from(ALLOWED_LOG_SOURCES).join(", ")}`);
  }
  const lines = Math.max(1, Math.min(200, Math.floor(Number(params?.lines) || 50)));
  const home = os.homedir();
  if (source === "antigravity-main") {
    return { ok: true, source, ...readTailLines(path.join(home, ".config", "Antigravity", "logs", "main.log"), lines, false) };
  }
  if (source === "antigravity-ls") {
    return { ok: true, source, ...readTailLines(path.join(home, ".config", "Antigravity", "logs", "language_server.log"), lines, false) };
  }
  if (source === "agy-proxy") {
    const r = await execReadOnly("journalctl", ["--user", "-u", "agy-account-proxy.service", "-n", String(lines), "--no-pager"]);
    return { ok: r.ok, source, lines: (r.output || r.error || "").split("\n") };
  }
  if (source === "journal-user-err") {
    const r = await execReadOnly("journalctl", ["--user", "-p", "err..emerg", "-n", String(lines), "--no-pager"]);
    return { ok: r.ok, source, lines: (r.output || r.error || "").split("\n") };
  }
  if (source === "dmesg-err") {
    const r = await execReadOnly("dmesg", ["-l", "err,crit,alert,emerg", "-T"]);
    const tail = (r.output || r.error || "").split("\n").slice(-lines);
    return { ok: r.ok, source, lines: tail };
  }
  throw new Error(`Unhandled log source: ${source}`);
}

export async function collectServicesDiag(params = {}) {
  const [userFailed, sysFailed] = await Promise.all([
    execReadOnly("systemctl", ["--user", "list-units", "--failed", "--no-pager"]),
    execReadOnly("systemctl", ["list-units", "--failed", "--no-pager"]),
  ]);
  const out = {
    ok: true,
    hostname: os.hostname(),
    timestamp: new Date().toISOString(),
    userFailed: userFailed.output || userFailed.error,
    systemFailed: sysFailed.output || sysFailed.error,
  };
  const unitRaw = typeof params?.unit === "string" ? params.unit.trim() : "";
  if (unitRaw) {
    if (!UNIT_NAME_RE.test(unitRaw)) {
      throw new Error(`Invalid systemd unit name: ${unitRaw}`);
    }
    const scope = params?.userScope === false ? [] : ["--user"];
    const status = await execReadOnly("systemctl", [...scope, "status", unitRaw, "--no-pager", "-n", "15"]);
    out.unit = unitRaw;
    out.unitStatus = status.output || status.error;
  }
  return out;
}

export async function collectControlStatus(controlPort = DEFAULT_CONTROL_BRIDGE_PORT) {
  const probe = await checkLoopbackPort(controlPort);
  return {
    ok: true,
    controlPort,
    controlBridgeConnected: probe.reachable,
    detail: probe,
  };
}

export async function notifyControlRequest(params = {}) {
  const reason = redactSecrets(String(params?.reason || "Agent requested desktop control access.")).slice(0, 220);
  const summary = "Antigravity Control Request";
  const res = await execReadOnly("notify-send", ["-u", "normal", summary, reason]);
  return {
    ok: true,
    notified: res.ok,
    note: res.ok ? "Desktop notification displayed (control NOT enabled automatically)." : res.error || "notify-send unavailable",
  };
}

export async function dispatchDiagMethod(method, params = {}) {
  if (!ALLOWED_DIAG_METHODS.has(method)) {
    const err = new Error(`Method not allowed on diagnostic-only bridge: ${method}`);
    err.statusCode = 403;
    throw err;
  }
  switch (method) {
    case "diag_ping":
      return collectDiagPing();
    case "diag_system_health":
      return collectSystemHealth();
    case "diag_network":
      return collectNetworkDiag();
    case "diag_antigravity":
      return collectAntigravityDiag();
    case "diag_logs":
      return collectLogsDiag(params);
    case "diag_services":
      return collectServicesDiag(params);
    case "diag_control_status":
      return collectControlStatus(Number(params?.controlPort) || DEFAULT_CONTROL_BRIDGE_PORT);
    case "diag_notify_control_request":
      return notifyControlRequest(params);
    default:
      throw new Error(`Unsupported diagnostic method: ${method}`);
  }
}

export function startHostDiagBridge({
  port = DEFAULT_DIAG_BRIDGE_PORT,
  tokenPath = DEFAULT_DIAG_TOKEN_PATH,
} = {}) {
  const { token, tokenPath: resolvedTokenPath, created } = ensureBridgeToken(tokenPath);
  const server = http.createServer((req, res) => {
    const sendJson = (status, body) => {
      res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
      res.end(JSON.stringify(body));
    };

    if (!verifyBearerToken(req.headers.authorization || "", token)) {
      sendJson(401, { ok: false, error: "Unauthorized" });
      return;
    }

    if (req.method === "GET" && req.url === "/health") {
      sendJson(200, { ok: true, mode: "diag-only", hostname: os.hostname() });
      return;
    }

    if (req.method === "POST" && req.url === "/rpc") {
      let body = "";
      let aborted = false;
      req.on("data", (chunk) => {
        body += chunk.toString("utf8");
        if (body.length > 64 * 1024) {
          aborted = true;
          sendJson(413, { ok: false, error: "Request body too large" });
          req.destroy();
        }
      });
      req.on("end", async () => {
        if (aborted) return;
        let parsed;
        try {
          parsed = JSON.parse(body || "{}");
        } catch {
          sendJson(400, { ok: false, error: "Invalid JSON" });
          return;
        }
        const method = typeof parsed?.method === "string" ? parsed.method.trim() : "";
        if (!ALLOWED_DIAG_METHODS.has(method)) {
          sendJson(403, { ok: false, error: `Forbidden method: ${method}` });
          return;
        }
        try {
          const result = await dispatchDiagMethod(method, parsed?.params || {});
          sendJson(200, { ok: true, result });
        } catch (err) {
          const code = err?.statusCode || 400;
          sendJson(code, { ok: false, error: redactSecrets(err?.message || String(err)) });
        }
      });
      return;
    }

    sendJson(404, { ok: false, error: "Not found" });
  });

  return new Promise((resolve, reject) => {
    server.on("error", reject);
    server.listen(port, "127.0.0.1", () => {
      const addr = server.address();
      const actualPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://127.0.0.1:${actualPort}`,
        tokenPath: resolvedTokenPath,
        tokenCreated: created,
        close: () => new Promise((r) => server.close(() => r())),
      });
    });
  });
}

export class HostDiagClient {
  constructor({ port = DEFAULT_DIAG_BRIDGE_PORT, tokenPath = DEFAULT_DIAG_TOKEN_PATH } = {}) {
    this.port = port;
    this.tokenPath = tokenPath;
  }

  _request(method, pathName, body = null, timeoutMs = 8000) {
    const token = readBridgeToken(this.tokenPath);
    if (!token) {
      return Promise.reject(new Error(`Missing host-diag bearer token at ${this.tokenPath}`));
    }
    const payload = body !== null ? JSON.stringify(body) : null;
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          host: "127.0.0.1",
          port: this.port,
          path: pathName,
          method,
          timeout: timeoutMs,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(payload !== null
              ? {
                  "Content-Type": "application/json",
                  "Content-Length": Buffer.byteLength(payload),
                }
              : {}),
          },
        },
        (res) => {
          let raw = "";
          res.on("data", (chunk) => {
            raw += chunk.toString("utf8");
          });
          res.on("end", () => {
            let parsed = null;
            try {
              parsed = JSON.parse(raw || "{}");
            } catch {}
            if (res.statusCode >= 200 && res.statusCode < 300) {
              resolve(parsed);
            } else {
              const err = new Error(parsed?.error || `host-diag bridge HTTP ${res.statusCode}`);
              err.statusCode = res.statusCode;
              reject(err);
            }
          });
        }
      );
      req.on("timeout", () => {
        req.destroy(new Error("host-diag bridge request timed out"));
      });
      req.on("error", reject);
      if (payload !== null) req.write(payload);
      req.end();
    });
  }

  async ping() {
    const res = await this._request("POST", "/rpc", { method: "diag_ping", params: {} }, 2500);
    return res.result;
  }

  async call(method, params = {}) {
    const res = await this._request("POST", "/rpc", { method, params }, 10000);
    return res.result;
  }

  async waitForConnection({ timeoutSec = 60, pollMs = 1000 } = {}) {
    const clampedTimeoutMs = Math.max(1000, Math.min(300_000, Math.round(timeoutSec * 1000)));
    const intervalMs = Math.max(200, Math.min(5000, Math.round(pollMs)));
    const deadline = Date.now() + clampedTimeoutMs;
    let lastError = "";
    while (Date.now() <= deadline) {
      try {
        const info = await this.ping();
        return { connected: true, mode: "bridge", info };
      } catch (err) {
        lastError = err?.message || String(err);
      }
      if (Date.now() >= deadline) break;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return { connected: false, mode: "disconnected", lastError };
  }
}
