import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const COS_MCP_SCRIPT_PATH = path.join(__dirname, "server.mjs");

function upsertMcpServerInFile(filePath, serverName, entry) {
  let obj = {};
  if (fs.existsSync(filePath)) {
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
  if (prev === next) return { filePath, updated: false };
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

/** Register chat-on-steroids MCP in Antigravity and Claude Desktop MCP configs. */
export function registerCosMcp(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const scriptPath = opts.scriptPath || COS_MCP_SCRIPT_PATH;
  const entry = {
    command: opts.nodeBin || process.execPath || "node",
    args: [scriptPath],
  };

  const agyPath = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  const claudePath = path.join(homeDir, ".config", "Claude", "claude_desktop_config.json");
  const results = [upsertMcpServerInFile(agyPath, "chat-on-steroids", entry)];
  if (opts.includeClaude !== false && fs.existsSync(claudePath)) {
    results.push(upsertMcpServerInFile(claudePath, "chat-on-steroids", entry));
  }
  return { serverName: "chat-on-steroids", scriptPath, results };
}
