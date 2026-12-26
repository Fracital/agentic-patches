import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ELECTRON_CHAT_MCP_SCRIPT_PATH = path.join(__dirname, "server.mjs");
export const ELECTRON_HOST_SCRIPT_PATH = path.join(__dirname, "electronHost.js");
export const ELECTRON_CHAT_SERVER_NAME = "electron-chat";
export const LEGACY_MCP_SERVER_NAMES = ["chat-on-steroids", "agentic-bridge"];

function syncUnifiedMcpEntryInFile(filePath, serverName, entry, removeLegacyNames = []) {
  let obj = {};
  if (fs.existsSync(filePath)) {
    try {
      const raw = fs.readFileSync(filePath, "utf8");
      obj = (process.platform === "win32" ? (raw.trim() ? JSON.parse(raw) : {}) : JSON.parse(raw)) || {};
    } catch {
      return { filePath, updated: false, removed: [], reason: "invalid_json" };
    }
  }
  if (!obj.mcpServers || typeof obj.mcpServers !== "object" || Array.isArray(obj.mcpServers)) {
    obj.mcpServers = {};
  }

  let changed = false;
  const removed = [];
  for (const legacyName of removeLegacyNames) {
    if (legacyName && legacyName !== serverName && legacyName in obj.mcpServers) {
      delete obj.mcpServers[legacyName];
      removed.push(legacyName);
      changed = true;
    }
  }

  const prev = JSON.stringify(obj.mcpServers[serverName] || null);
  const next = JSON.stringify(entry);
  if (prev !== next) {
    obj.mcpServers[serverName] = entry;
    changed = true;
  }

  if (!changed) {
    return { filePath, updated: false, removed: [] };
  }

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
  return { filePath, updated: true, removed };
}

/**
 * Register the single unified electron-chat MCP server in Antigravity and Claude Desktop
 * configs and prune legacy chat-on-steroids and agentic-bridge entries.
 */
export function registerElectronChatMcp(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const serverName = opts.serverName || ELECTRON_CHAT_SERVER_NAME;
  const scriptPath = opts.scriptPath || ELECTRON_CHAT_MCP_SCRIPT_PATH;
  const removeLegacy = opts.removeLegacy !== false ? LEGACY_MCP_SERVER_NAMES : [];
  const entry = {
    command: opts.nodeBin || process.execPath || "node",
    args: [scriptPath],
  };

  const agyPath = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  const claudePath = path.join(homeDir, ".config", "Claude", "claude_desktop_config.json");

  const targets = [agyPath];
  if (opts.includeClaude !== false) {
    targets.push(claudePath);
  }

  const results = [];
  for (const target of targets) {
    results.push(syncUnifiedMcpEntryInFile(target, serverName, entry, removeLegacy));
  }

  return {
    serverName,
    scriptPath,
    removedLegacyNames: removeLegacy,
    results,
  };
}
