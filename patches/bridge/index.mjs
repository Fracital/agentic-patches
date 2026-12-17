import {
  ELECTRON_CHAT_MCP_SCRIPT_PATH,
  ELECTRON_CHAT_SERVER_NAME,
  LEGACY_MCP_SERVER_NAMES,
  registerElectronChatMcp,
} from "../electron-chat-mcp/index.mjs";

export const BRIDGE_SCRIPT_PATH = ELECTRON_CHAT_MCP_SCRIPT_PATH;
export { ELECTRON_CHAT_MCP_SCRIPT_PATH, ELECTRON_CHAT_SERVER_NAME, LEGACY_MCP_SERVER_NAMES, registerElectronChatMcp };

/**
 * Legacy entry point retained for callers such as patches/antigravity/index.mjs:
 * registers the single unified electron-chat MCP server and removes legacy entries.
 */
export function registerMcpBridge(opts = {}) {
  return registerElectronChatMcp(opts);
}
