import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const VIBEOS_MCP_SCRIPT_PATH = path.join(__dirname, "server.mjs");
export const VIBEOS_CONNECTOR_PATH = path.join(__dirname, "connector.json");

function upsertMcpServerInFile(filePath, serverName, entry) {
  let obj = {};
  const existed = fs.existsSync(filePath);
  try {
    if (existed) {
      const raw = fs.readFileSync(filePath, "utf8");
      obj = (process.platform === "win32" ? (raw.trim() ? JSON.parse(raw) : {}) : JSON.parse(raw)) || {};
    }
  } catch {
    return { filePath, updated: false, reason: "invalid_json" };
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

/**
 * Register vibeos-mcp in Antigravity and (if present) Claude Desktop MCP configs.
 *
 * The entry carries the session service base URL and the token file, so the
 * server finds the service without the caller passing anything.
 */
export function registerVibeosMcp(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const scriptPath = opts.scriptPath || VIBEOS_MCP_SCRIPT_PATH;
  const entry = {
    command: opts.nodeBin || process.execPath || "node",
    args: [scriptPath],
    env: {
      VIBEOS_BASE_URL: opts.baseUrl || "http://127.0.0.1:8798/v1",
      VIBEOS_TOKEN_FILE:
        opts.tokenFile || path.join(homeDir, ".config", "vibe-sess", "token"),
      VIBEOS_OWNER: opts.owner || "vida",
    },
  };

  const agyPath = path.join(homeDir, ".gemini", "config", "mcp_config.json");
  const claudePath = path.join(homeDir, ".config", "Claude", "claude_desktop_config.json");
  const results = [upsertMcpServerInFile(agyPath, "vibeos-mcp", entry)];
  if (opts.includeClaude !== false && fs.existsSync(claudePath)) {
    results.push(upsertMcpServerInFile(claudePath, "vibeos-mcp", entry));
  }
  return { serverName: "vibeos-mcp", scriptPath, results };
}

/**
 * Return the ChatGPT connector manifest and OAuth discovery URLs for vibeos-mcp.
 */
export function getVibeosConnectorConfig(opts = {}) {
  const host = opts.host || process.env.VIBEOS_HTTP_HOST || "127.0.0.1";
  const port = Number(opts.port ?? process.env.VIBEOS_HTTP_PORT ?? 8799);
  const rawPublic = String(opts.publicUrl || process.env.VIBEOS_PUBLIC_URL || "").trim().replace(/\/+$/, "");
  const template = JSON.parse(fs.readFileSync(VIBEOS_CONNECTOR_PATH, "utf8"));
  const baseUrl = rawPublic || `http://${host}:${port}`;
  return {
    connectorPath: VIBEOS_CONNECTOR_PATH,
    publicUrlConfigured: Boolean(rawPublic),
    mcpUrl: `${baseUrl}/mcp`,
    dashboardUrl: `${baseUrl}/dashboard`,
    manifestUrl: `${baseUrl}/.well-known/mcp.json`,
    oauthProtectedResourceUrl: `${baseUrl}/.well-known/oauth-protected-resource`,
    oauthAuthorizationServerUrl: `${baseUrl}/.well-known/oauth-authorization-server`,
    connector: {
      ...template,
      mcpServers: {
        ...template.mcpServers,
        vibeos: {
          ...(template.mcpServers?.vibeos || {}),
          type: "streamable-http",
          url: rawPublic ? `${rawPublic}/mcp` : template.mcpServers?.vibeos?.url || `${baseUrl}/mcp`,
        },
      },
    },
  };
}
