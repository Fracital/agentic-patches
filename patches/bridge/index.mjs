import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const BRIDGE_SCRIPT_PATH = path.join(__dirname, "mcpBridge.mjs");

function upsertMcpServerInFile(filePath, serverName, entry) {
  let obj = {};
  const existed = fs.existsSync(filePath);
  if (existed) {
    try {
      obj = JSON.parse(fs.readFileSync(filePath, "utf8")) || {};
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

/** Register the two-way agentic-bridge MCP server in Antigravity and Claude Desktop configs. */
export function registerMcpBridge(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const scriptPath = opts.scriptPath || BRIDGE_SCRIPT_PATH;
  const entry = {
    command: process.execPath || "node",
    args: [scriptPath],
  };

  const targets = [
    path.join(homeDir, ".gemini", "config", "mcp_config.json"),
    path.join(homeDir, ".config", "Claude", "claude_desktop_config.json"),
  ];

  const results = [];
  for (const target of targets) {
    results.push(upsertMcpServerInFile(target, "agentic-bridge", entry));
  }
  return { serverName: "agentic-bridge", scriptPath, results };
}
