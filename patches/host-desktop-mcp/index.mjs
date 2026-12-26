import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const HOST_DESKTOP_MCP_SCRIPT_PATH = path.join(__dirname, "server.mjs");
export const HOST_DESKTOP_BRIDGE_SCRIPT_PATH = path.join(__dirname, "bridge.mjs");

function upsertMcpServerInFile(filePath, serverName, entry) {
  let obj = {};
  const existed = fs.existsSync(filePath);
  if (existed) {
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

/** Register host-desktop-mcp in Antigravity and (if present) Claude Desktop MCP configs. */
export function registerHostDesktopMcp(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const scriptPath = opts.scriptPath || HOST_DESKTOP_MCP_SCRIPT_PATH;
  const entry = {
    command: opts.nodeBin || process.execPath || "node",
    args: [scriptPath],
  };

  const agyPath = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  const claudePath = path.join(homeDir, ".config", "Claude", "claude_desktop_config.json");
  const results = [upsertMcpServerInFile(agyPath, "host-desktop-mcp", entry)];
  if (opts.includeClaude !== false && fs.existsSync(claudePath)) {
    results.push(upsertMcpServerInFile(claudePath, "host-desktop-mcp", entry));
  }
  return { serverName: "host-desktop-mcp", scriptPath, results };
}
