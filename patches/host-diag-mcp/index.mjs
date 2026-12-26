import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HOST_DIAG_MCP_SCRIPT_PATH = path.join(__dirname, "server.mjs");
export const HOST_DIAG_BRIDGE_SCRIPT_PATH = path.join(__dirname, "bridge.mjs");
export const HOST_DIAG_SERVICE_NAME = "agy-host-diag-bridge.service";
export const HOST_DIAG_DEFAULT_TUNNEL = "dev@wisp.baby";
export const HOST_DIAG_DEFAULT_PORT = 17421;

export function detectDefaultDiagTunnelHost(homeDir = os.homedir()) {
  try {
    const sshCfgPath = path.join(homeDir, ".ssh", "config");
    if (fs.existsSync(sshCfgPath)) {
      const raw = fs.readFileSync(sshCfgPath, "utf8");
      if (/^\s*Host\s+(?:[^\n]*\s)?devbox(?:\s|$)/im.test(raw)) {
        return "devbox";
      }
    }
  } catch {}
  return HOST_DIAG_DEFAULT_TUNNEL;
}

function upsertMcpServerInFile(filePath, serverName, entry) {
  let obj = {};
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      obj = (process.platform === "win32" ? (raw.trim() ? JSON.parse(raw) : {}) : JSON.parse(raw)) || {};
    } catch {
      return { filePath, updated: false, reason: "invalid_json" };
    }
  }
  if (!obj.mcpServers || typeof obj.mcpServers !== "object" || Array.isArray(obj.mcpServers)) {
    obj.mcpServers = {};
  }
  const prev = JSON.stringify(obj.mcpServers[serverName] || null);
  const next = JSON.stringify(entry);
  if (prev === next) {
    return { filePath, updated: false };
  }
  obj.mcpServers[serverName] = entry;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
  return { filePath, updated: true };
}

/** Register host-diag-mcp in Antigravity and (if present) Claude Desktop MCP configs. */
export function registerHostDiagMcp(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const scriptPath = opts.scriptPath || HOST_DIAG_MCP_SCRIPT_PATH;
  const entry = {
    command: opts.nodeBin || process.execPath || "node",
    args: [scriptPath],
  };

  const agyPath = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  const claudePath = path.join(homeDir, ".config", "Claude", "claude_desktop_config.json");
  const results = [upsertMcpServerInFile(agyPath, "host-diag-mcp", entry)];
  if (opts.includeClaude !== false && fs.existsSync(claudePath)) {
    results.push(upsertMcpServerInFile(claudePath, "host-diag-mcp", entry));
  }
  return { serverName: "host-diag-mcp", scriptPath, results };
}

function buildServiceUnitContent({
  nodeBin = process.execPath || "node",
  bridgeScriptPath = HOST_DIAG_BRIDGE_SCRIPT_PATH,
  port = HOST_DIAG_DEFAULT_PORT,
  tunnelHost = HOST_DIAG_DEFAULT_TUNNEL,
} = {}) {
  const execArgs = [nodeBin, bridgeScriptPath, "--port", String(port)];
  if (tunnelHost) execArgs.push("--tunnel", String(tunnelHost));
  const execLine = execArgs.map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a)).join(" ");
  return `[Unit]
Description=Antigravity Host Diagnostic Bridge (read-only loopback 127.0.0.1:${port})
After=network-online.target graphical-session.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${execLine}
Restart=always
RestartSec=5
StandardOutput=journal
StandardError=journal

[Install]
WantedBy=default.target
`;
}

export function installHostDiagBridgeService(opts = {}) {
  const platform = opts.platform || process.platform;
  const hostname = opts.hostname || os.hostname();
  if (platform !== "linux") {
    return { installed: false, skipped: true, reason: "unsupported_platform" };
  }
  if (!opts.force && hostname === "devbox") {
    return { installed: false, skipped: true, reason: "devbox_host" };
  }

  const homeDir = opts.homeDir || os.homedir();
  const unitDir = path.join(homeDir, ".config", "systemd", "user");
  const unitPath = path.join(unitDir, HOST_DIAG_SERVICE_NAME);
  const port = Number(opts.port) || HOST_DIAG_DEFAULT_PORT;
  const tunnelHost = opts.tunnelHost !== undefined ? opts.tunnelHost : detectDefaultDiagTunnelHost(homeDir);
  const nodeBin = opts.nodeBin || process.execPath || "node";
  const bridgeScriptPath = opts.bridgeScriptPath || HOST_DIAG_BRIDGE_SCRIPT_PATH;

  const unitContent = buildServiceUnitContent({ nodeBin, bridgeScriptPath, port, tunnelHost });
  fs.mkdirSync(unitDir, { recursive: true });
  let prevContent = null;
  try {
    if (fs.existsSync(unitPath)) prevContent = fs.readFileSync(unitPath, "utf8");
  } catch {}
  const changed = prevContent !== unitContent;
  if (changed) {
    fs.writeFileSync(unitPath, unitContent, { mode: 0o644 });
  }

  const shouldEnable = opts.enable !== false;
  if (!shouldEnable) {
    return { installed: true, enabled: false, changed, serviceName: HOST_DIAG_SERVICE_NAME, unitPath };
  }

  try {
    execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
    execFileSync("systemctl", ["--user", "enable", "--now", HOST_DIAG_SERVICE_NAME], { stdio: "ignore" });
    if (changed) {
      execFileSync("systemctl", ["--user", "restart", HOST_DIAG_SERVICE_NAME], { stdio: "ignore" });
    }
    return { installed: true, enabled: true, changed, serviceName: HOST_DIAG_SERVICE_NAME, unitPath };
  } catch (err) {
    return {
      installed: true,
      enabled: false,
      changed,
      serviceName: HOST_DIAG_SERVICE_NAME,
      unitPath,
      error: String(err?.message || err),
    };
  }
}

export function uninstallHostDiagBridgeService(opts = {}) {
  if (process.platform !== "linux") {
    return {
      uninstalled: false,
      skipped: true,
      reason: `systemd user service is Linux-only (current platform: ${process.platform})`,
      serviceName: HOST_DIAG_SERVICE_NAME,
    };
  }
  const homeDir = opts.homeDir || os.homedir();
  const unitPath = path.join(homeDir, ".config", "systemd", "user", HOST_DIAG_SERVICE_NAME);
  try {
    if (opts.disable !== false) {
      try {
        execFileSync("systemctl", ["--user", "disable", "--now", HOST_DIAG_SERVICE_NAME], { stdio: "ignore" });
      } catch {}
    }
    const existed = fs.existsSync(unitPath);
    if (existed) fs.unlinkSync(unitPath);
    if (opts.disable !== false) {
      try {
        execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
      } catch {}
    }
    return { uninstalled: true, removedUnit: existed, serviceName: HOST_DIAG_SERVICE_NAME, unitPath };
  } catch (err) {
    return { uninstalled: false, error: String(err?.message || err), serviceName: HOST_DIAG_SERVICE_NAME, unitPath };
  }
}

export function getHostDiagBridgeServiceStatus(opts = {}) {
  if (process.platform !== "linux") {
    return {
      serviceName: HOST_DIAG_SERVICE_NAME,
      exists: false,
      active: "unsupported",
      enabled: "unsupported",
      skipped: true,
      reason: `systemd user service is Linux-only (current platform: ${process.platform})`,
    };
  }
  const homeDir = opts.homeDir || os.homedir();
  const unitPath = path.join(homeDir, ".config", "systemd", "user", HOST_DIAG_SERVICE_NAME);
  const exists = fs.existsSync(unitPath);
  let active = "unknown";
  let enabled = "unknown";
  try {
    active = execFileSync("systemctl", ["--user", "is-active", HOST_DIAG_SERVICE_NAME], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch (err) {
    active = String(err?.stdout || "inactive").trim() || "inactive";
  }
  try {
    enabled = execFileSync("systemctl", ["--user", "is-enabled", HOST_DIAG_SERVICE_NAME], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
  } catch (err) {
    enabled = String(err?.stdout || "disabled").trim() || "disabled";
  }
  return { serviceName: HOST_DIAG_SERVICE_NAME, unitPath, exists, active, enabled };
}
