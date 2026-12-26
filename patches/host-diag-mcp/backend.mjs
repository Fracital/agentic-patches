/**
 * host-diag-mcp backend: strictly read-only, loopback-only authenticated
 * diagnostic RPC collectors + HTTP bridge + client for host troubleshooting.
 */
import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);
const __diagDir = path.dirname(fileURLToPath(import.meta.url));
const CONTROL_BRIDGE_SCRIPT_PATH = path.resolve(__diagDir, "..", "host-desktop-mcp", "bridge.mjs");

const IS_WIN = process.platform === "win32";
export const DEFAULT_DIAG_BRIDGE_PORT = 17421;
export const DEFAULT_CONTROL_BRIDGE_PORT = 17420;
export const DEFAULT_DIAG_TOKEN_PATH = IS_WIN
  ? path.join(
      process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"),
      "agentic-patches",
      "host-diag-token"
    )
  : path.join(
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
  "diag_request_control_dialog",
  "diag_revoke_control",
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
  if (IS_WIN) {
    const [osInfo, disk, ps] = await Promise.all([
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "$o = Get-CimInstance Win32_OperatingSystem; $up = (Get-Date) - $o.LastBootUpTime; \"Uptime: $($up.Days)d $($up.Hours)h $($up.Minutes)m`nTotalMB: $([math]::Round($o.TotalVisibleMemorySize/1024)) FreeMB: $([math]::Round($o.FreePhysicalMemory/1024))\"",
      ]),
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-PSDrive -PSProvider FileSystem | Select-Object Name,@{N='UsedGB';E={[math]::Round($_.Used/1GB,2)}},@{N='FreeGB';E={[math]::Round($_.Free/1GB,2)}} | Format-Table -AutoSize | Out-String",
      ]),
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-Process | Sort-Object WorkingSet64 -Descending | Select-Object -First 15 Id,ProcessName,@{N='RSS_MB';E={[math]::Round($_.WorkingSet64/1MB,1)}},CPU | Format-Table -AutoSize | Out-String",
      ]),
    ]);
    return {
      ok: true,
      hostname: os.hostname(),
      timestamp: new Date().toISOString(),
      uptime: `up ${Math.round(os.uptime())}s`,
      memoryMb: osInfo.output || osInfo.error,
      swaps: "N/A (Windows pagefile)",
      zram: "unavailable",
      disk: disk.output || disk.error,
      topProcessesByRss: ps.output || ps.error,
    };
  }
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
  if (IS_WIN) {
    const [addrs, routes, listeners, dns] = await Promise.all([
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-NetIPAddress -AddressFamily IPv4 | Select-Object InterfaceAlias,IPAddress,PrefixLength | Format-Table -AutoSize | Out-String",
      ]),
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-NetRoute -AddressFamily IPv4 | Select-Object -First 25 DestinationPrefix,NextHop,InterfaceAlias,RouteMetric | Format-Table -AutoSize | Out-String",
      ]),
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-NetTCPConnection -State Listen | Select-Object LocalAddress,LocalPort,OwningProcess | Sort-Object LocalPort | Format-Table -AutoSize | Out-String",
      ]),
      execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "Get-DnsClientServerAddress -AddressFamily IPv4 | Where-Object { $_.ServerAddresses } | Select-Object InterfaceAlias,ServerAddresses | Format-Table -AutoSize | Out-String",
      ]),
    ]);
    return {
      ok: true,
      hostname: os.hostname(),
      timestamp: new Date().toISOString(),
      addresses: addrs.output || addrs.error,
      routes: routes.output || routes.error,
      listeningTcp: listeners.output || listeners.error,
      resolvConf: dns.output || dns.error,
      wireguard: "wg unavailable on win32",
    };
  }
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
  const searchBases = IS_WIN
    ? [
        path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs"),
        process.env.ProgramFiles || "C:\\Program Files",
      ]
    : [path.join(home, "Applications"), "/opt"];
  const lsBinName = IS_WIN ? "language_server.exe" : "language_server";
  for (const base of searchBases) {
    try {
      if (!fs.existsSync(base)) continue;
      for (const entry of fs.readdirSync(base)) {
        if (!/antigravity/i.test(entry)) continue;
        const dir = path.join(base, entry);
        const asar = path.join(dir, "resources", "app.asar");
        const asarOrig = `${asar}.orig`;
        const ls = path.join(dir, "resources", "bin", lsBinName);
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

  const patchDir = IS_WIN
    ? path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "antigravity-patch")
    : path.join(home, ".local", "share", "antigravity-patch");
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

  const logsDir = IS_WIN
    ? path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Antigravity", "logs")
    : path.join(home, ".config", "Antigravity", "logs");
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
  const logsDir = IS_WIN
    ? path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Antigravity", "logs")
    : path.join(home, ".config", "Antigravity", "logs");
  if (source === "antigravity-main") {
    return { ok: true, source, ...readTailLines(path.join(logsDir, "main.log"), lines, false) };
  }
  if (source === "antigravity-ls") {
    return { ok: true, source, ...readTailLines(path.join(logsDir, "language_server.log"), lines, false) };
  }
  if (IS_WIN) {
    if (source === "dmesg-err" || source === "journal-user-err") {
      const logName = source === "dmesg-err" ? "System" : "Application";
      const r = await execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-WinEvent -FilterHashtable @{LogName='${logName}'; Level=1,2} -MaxEvents ${lines} -ErrorAction SilentlyContinue | Format-Table TimeCreated,ProviderName,Message -Wrap | Out-String`,
      ]);
      return { ok: r.ok, source, lines: (r.output || r.error || "").split(/\r?\n/) };
    }
    return { ok: false, source, lines: [`Log source "${source}" is systemd/Linux-only (current platform: win32)`] };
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
  if (IS_WIN) {
    const failed = await execReadOnly("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      "Get-Service | Where-Object { $_.StartType -eq 'Automatic' -and $_.Status -ne 'Running' } | Select-Object -First 25 Name,Status,DisplayName | Format-Table -AutoSize | Out-String",
    ]);
    const out = {
      ok: true,
      hostname: os.hostname(),
      timestamp: new Date().toISOString(),
      userFailed: "N/A on win32",
      systemFailed: failed.output || failed.error,
    };
    const unitRaw = typeof params?.unit === "string" ? params.unit.trim() : "";
    if (unitRaw) {
      if (!UNIT_NAME_RE.test(unitRaw)) {
        throw new Error(`Invalid systemd unit name: ${unitRaw}`);
      }
      const status = await execReadOnly("powershell.exe", [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Get-Service -Name '${unitRaw}' -ErrorAction SilentlyContinue | Format-List Name,DisplayName,Status,StartType | Out-String`,
      ]);
      out.unit = unitRaw;
      out.unitStatus = status.output || status.error;
    }
    return out;
  }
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
  if (IS_WIN) {
    const psReason = reason.replace(/'/g, "''");
    const res = await execReadOnly("powershell.exe", [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      `Add-Type -AssemblyName System.Windows.Forms; $n = New-Object System.Windows.Forms.NotifyIcon; $n.Icon = [System.Drawing.SystemIcons]::Information; $n.Visible = $true; $n.ShowBalloonTip(5000, '${summary}', '${psReason}', [System.Windows.Forms.ToolTipIcon]::Info); Start-Sleep -Milliseconds 300; $n.Dispose()`,
    ]);
    return {
      ok: true,
      notified: res.ok,
      note: res.ok ? "Windows desktop notification displayed (control NOT enabled automatically)." : res.error || "PowerShell notification failed",
    };
  }
  const res = await execReadOnly("notify-send", ["-u", "normal", summary, reason]);
  return {
    ok: true,
    notified: res.ok,
    note: res.ok ? "Desktop notification displayed (control NOT enabled automatically)." : res.error || "notify-send unavailable",
  };
}

export async function promptControlConsent({
  reason = "Agent requested interactive desktop control access.",
  durationMin = 15,
  timeoutMs = 60_000,
} = {}) {
  const safeReason = redactSecrets(String(reason || "")).trim().slice(0, 320);
  const clampedMin = Math.max(1, Math.min(60, Math.round(Number(durationMin) || 15)));
  const title = "Antigravity Desktop Control Request";
  const body =
    `An Antigravity agent is requesting interactive desktop control for up to ${clampedMin} minutes.\n\n` +
    `Reason: ${safeReason}\n\n` +
    `Allow launching host-desktop-mcp bridge (127.0.0.1:${DEFAULT_CONTROL_BRIDGE_PORT})?`;

  if (IS_WIN) {
    const psTitle = title.replace(/'/g, "''");
    const psBody = body.replace(/'/g, "''");
    const res = await execReadOnly(
      "powershell.exe",
      [
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        `Add-Type -AssemblyName System.Windows.Forms; $r = [System.Windows.Forms.MessageBox]::Show('${psBody}', '${psTitle}', [System.Windows.Forms.MessageBoxButtons]::YesNo, [System.Windows.Forms.MessageBoxIcon]::Question); if ($r -eq [System.Windows.Forms.DialogResult]::Yes) { exit 0 } else { exit 1 }`,
      ],
      { timeout: timeoutMs }
    );
    if (res.ok) return { approved: true, backend: "powershell-messagebox" };
    return { approved: false, deniedReason: "user_denied", backend: "powershell-messagebox" };
  }

  const candidates = [
    {
      bin: "zenity",
      args: [
        "--question",
        `--title=${title}`,
        `--text=${body}`,
        "--ok-label=Approve Control",
        "--cancel-label=Deny",
        "--width=440",
      ],
    },
    {
      bin: "kdialog",
      args: [
        "--title",
        title,
        "--yesno",
        body,
        "--yes-label",
        "Approve Control",
        "--no-label",
        "Deny",
      ],
    },
    {
      bin: "yad",
      args: [
        "--question",
        `--title=${title}`,
        `--text=${body}`,
        "--button=Deny:1",
        "--button=Approve Control:0",
        "--width=440",
      ],
    },
  ];

  for (const cand of candidates) {
    const res = await new Promise((resolve) => {
      let settled = false;
      const done = (val) => {
        if (settled) return;
        settled = true;
        resolve(val);
      };
      let child;
      try {
        child = spawn(cand.bin, cand.args, {
          stdio: "ignore",
          env: process.env,
        });
      } catch (err) {
        done({ missing: err?.code === "ENOENT", error: err?.message || String(err) });
        return;
      }
      const timer = setTimeout(() => {
        try {
          child.kill("SIGTERM");
        } catch {}
        done({ timeout: true });
      }, timeoutMs);
      child.on("error", (err) => {
        clearTimeout(timer);
        done({ missing: err?.code === "ENOENT", error: err?.message || String(err) });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        done({ code });
      });
    });
    if (res.missing) continue;
    if (res.timeout) {
      return { approved: false, deniedReason: "timeout", backend: cand.bin };
    }
    if (res.code === 0) {
      return { approved: true, backend: cand.bin };
    }
    return { approved: false, deniedReason: "user_denied", backend: cand.bin };
  }

  return { approved: false, deniedReason: "no_dialog_backend", backend: null };
}

function defaultSpawnControlBridge({ controlPort = DEFAULT_CONTROL_BRIDGE_PORT, tunnelHost = "" } = {}) {
  const args = [CONTROL_BRIDGE_SCRIPT_PATH, "--port", String(controlPort)];
  if (tunnelHost) {
    args.push("--tunnel", tunnelHost);
  }
  return spawn(process.execPath, args, {
    stdio: "ignore",
    env: process.env,
  });
}

function createControlSessionManager({
  tunnelHost = "",
  promptConsentImpl = promptControlConsent,
  spawnControlImpl = defaultSpawnControlBridge,
} = {}) {
  let active = null;

  const clearTimer = (sess) => {
    if (sess && sess.timer) {
      clearTimeout(sess.timer);
      sess.timer = null;
    }
  };

  const stopSession = (sess) => {
    if (!sess) return false;
    clearTimer(sess);
    if (active === sess) active = null;
    try {
      if (sess.child && typeof sess.child.kill === "function") {
        sess.child.kill("SIGTERM");
      }
    } catch {}
    return true;
  };

  return {
    getState() {
      if (!active) return { active: false };
      return {
        active: true,
        controlPort: active.controlPort,
        expiresAt: new Date(active.expiresAtMs).toISOString(),
        durationMin: active.durationMin,
        pid: active.child?.pid || null,
        tunnelHost: active.tunnelHost || "",
      };
    },
    async requestControlDialog({ reason = "", durationMin = 15, controlPort = DEFAULT_CONTROL_BRIDGE_PORT } = {}) {
      const safeReason = redactSecrets(String(reason || "")).trim();
      if (!safeReason) throw new Error("reason is required for diag_request_control_dialog");
      const clampedMin = Math.max(1, Math.min(60, Math.round(Number(durationMin) || 15)));
      const clampedPort =
        Number.isInteger(Number(controlPort)) && Number(controlPort) >= 1 && Number(controlPort) <= 65535
          ? Number(controlPort)
          : DEFAULT_CONTROL_BRIDGE_PORT;

      const consent = await promptConsentImpl({ reason: safeReason, durationMin: clampedMin });
      if (!consent?.approved) {
        return {
          ok: true,
          approved: false,
          controlEnabled: false,
          deniedReason: consent?.deniedReason || "user_denied",
          backend: consent?.backend || null,
          reason: safeReason,
        };
      }

      if (active) {
        stopSession(active);
      }
      const child = spawnControlImpl({ controlPort: clampedPort, tunnelHost });
      const expiresAtMs = Date.now() + clampedMin * 60_000;
      const sess = {
        child,
        controlPort: clampedPort,
        durationMin: clampedMin,
        expiresAtMs,
        tunnelHost,
        timer: null,
      };
      sess.timer = setTimeout(() => {
        stopSession(sess);
      }, clampedMin * 60_000);
      if (typeof sess.timer.unref === "function") sess.timer.unref();
      active = sess;

      if (child && typeof child.on === "function") {
        child.on("exit", () => {
          clearTimer(sess);
          if (active === sess) active = null;
        });
      }

      let starting = false;
      const waitUntil = Date.now() + 4000;
      let ready = false;
      while (Date.now() < waitUntil) {
        const probe = await checkLoopbackPort(clampedPort, 250);
        if (probe.reachable) {
          ready = true;
          break;
        }
        await new Promise((r) => setTimeout(r, 200));
      }
      if (!ready) starting = true;

      return {
        ok: true,
        approved: true,
        controlEnabled: true,
        backend: consent.backend || null,
        controlPort: clampedPort,
        durationMin: clampedMin,
        expiresAt: new Date(expiresAtMs).toISOString(),
        pid: child?.pid || null,
        starting,
      };
    },
    revoke() {
      const wasActive = Boolean(active);
      if (active) stopSession(active);
      return { ok: true, revoked: wasActive, controlEnabled: false };
    },
  };
}

export async function dispatchDiagMethod(method, params = {}, context = {}) {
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
    case "diag_request_control_dialog": {
      const mgr = context?.controlSession || createControlSessionManager(context);
      return mgr.requestControlDialog(params);
    }
    case "diag_revoke_control": {
      const mgr = context?.controlSession || null;
      return mgr ? mgr.revoke() : { ok: true, revoked: false, controlEnabled: false };
    }
    default:
      throw new Error(`Unsupported diagnostic method: ${method}`);
  }
}

export function startHostDiagBridge({
  port = DEFAULT_DIAG_BRIDGE_PORT,
  tokenPath = DEFAULT_DIAG_TOKEN_PATH,
  tunnelHost = "",
  promptConsentImpl = promptControlConsent,
  spawnControlImpl = defaultSpawnControlBridge,
} = {}) {
  const { token, tokenPath: resolvedTokenPath, created } = ensureBridgeToken(tokenPath);
  const controlSession = createControlSessionManager({
    tunnelHost,
    promptConsentImpl,
    spawnControlImpl,
  });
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
          const result = await dispatchDiagMethod(method, parsed?.params || {}, { controlSession, tunnelHost });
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
        close: () => {
          controlSession.revoke();
          return new Promise((r) => server.close(() => r()));
        },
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

  async call(method, params = {}, { timeoutMs = 10000 } = {}) {
    const res = await this._request("POST", "/rpc", { method, params }, timeoutMs);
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
