import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BRIDGE_SCRIPT_PATH, registerMcpBridge } from "../patches/bridge/index.mjs";
import { BRIDGE_TOOLS, executeBridgeTool, handleRpcMessage } from "../patches/bridge/mcpBridge.mjs";
import { ELECTRON_CHAT_MCP_SCRIPT_PATH } from "../patches/electron-chat-mcp/index.mjs";

test("MCP bridge shim exposes unified electron-chat tools and antigravity_send/list/inspect", async () => {
  const initResp = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(initResp.result.serverInfo.name, "electron-chat");

  const listResp = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const names = listResp.result.tools.map((t) => t.name);
  assert.deepEqual(names, BRIDGE_TOOLS.map((t) => t.name));
  for (const requiredTool of [
    "handle_bind",
    "handle_list",
    "handle_inspect",
    "handle_reset",
    "handle_release",
    "chat_send",
    "chat_read",
    "chat_open",
    "electron_status",
    "antigravity_list",
    "antigravity_send",
    "antigravity_inspect",
  ]) {
    assert.ok(names.includes(requiredTool), `expected ${requiredTool} in unified MCP tools`);
  }

  const calls = [];
  const fakeExec = async (bin, args) => {
    calls.push({ bin, args });
    return { stdout: "Delivered to conv-1", stderr: "" };
  };

  const agyOut = await executeBridgeTool(
    "antigravity_send",
    { conversation_id: "conv-1", message: "ping", from: "claude" },
    { agyAgentsBin: "/fake/agy-agents", execFn: fakeExec }
  );
  assert.equal(agyOut.delivered, true);
  assert.equal(calls[0].args[0], "send");
  assert.equal(calls[0].args[1], "conv-1");
  assert.match(calls[0].args[2], /\[Bridge from claude\] ping/);

  const listOut = await executeBridgeTool(
    "antigravity_list",
    {},
    {
      agyAgentsBin: "/fake/agy-agents",
      execFn: async () => ({ stdout: "conv-1\tinfra\n", stderr: "" }),
    }
  );
  assert.equal(listOut.output, "conv-1\tinfra");

  const inspectOut = await executeBridgeTool(
    "antigravity_inspect",
    { conversation_id: "conv-1" },
    {
      agyAgentsBin: "/fake/agy-agents",
      execFn: async () => ({ stdout: "status: idle", stderr: "" }),
    }
  );
  assert.equal(inspectOut.output, "status: idle");
});

test("registerMcpBridge delegates to registerElectronChatMcp, preserves unrelated servers, and removes legacy bridge/cos slots", () => {
  assert.equal(BRIDGE_SCRIPT_PATH, ELECTRON_CHAT_MCP_SCRIPT_PATH);

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bridge-test-"));
  try {
    const agyMcp = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
    const claudeMcp = path.join(tmpHome, ".config", "Claude", "claude_desktop_config.json");
    fs.mkdirSync(path.dirname(agyMcp), { recursive: true });
    fs.mkdirSync(path.dirname(claudeMcp), { recursive: true });
    fs.writeFileSync(
      agyMcp,
      JSON.stringify({
        mcpServers: {
          "ida-pro-mcp": { url: "http://127.0.0.1:13337/mcp" },
          "agentic-bridge": { command: "node", args: ["/legacy/mcpBridge.mjs"] },
          "chat-on-steroids": { command: "node", args: ["/legacy/cos.mjs"] },
        },
      })
    );
    fs.writeFileSync(
      claudeMcp,
      JSON.stringify({
        mcpServers: {
          "host-desktop-mcp": { command: "node", args: ["/opt/host.mjs"] },
          "agentic-bridge": { command: "node", args: ["/legacy/mcpBridge.mjs"] },
          "chat-on-steroids": { command: "node", args: ["/legacy/cos.mjs"] },
        },
      })
    );

    const reg1 = registerMcpBridge({ homeDir: tmpHome, scriptPath: "/opt/electron-chat-server.mjs" });
    assert.equal(reg1.serverName, "electron-chat");
    assert.equal(reg1.results.every((r) => r.updated), true);

    const agyJson = JSON.parse(fs.readFileSync(agyMcp, "utf8"));
    assert.ok(agyJson.mcpServers["ida-pro-mcp"]);
    assert.equal("agentic-bridge" in agyJson.mcpServers, false);
    assert.equal("chat-on-steroids" in agyJson.mcpServers, false);
    assert.deepEqual(agyJson.mcpServers["electron-chat"].args, ["/opt/electron-chat-server.mjs"]);

    const claudeJson = JSON.parse(fs.readFileSync(claudeMcp, "utf8"));
    assert.ok(claudeJson.mcpServers["host-desktop-mcp"]);
    assert.equal("agentic-bridge" in claudeJson.mcpServers, false);
    assert.equal("chat-on-steroids" in claudeJson.mcpServers, false);
    assert.deepEqual(claudeJson.mcpServers["electron-chat"].args, ["/opt/electron-chat-server.mjs"]);

    const reg2 = registerMcpBridge({ homeDir: tmpHome, scriptPath: "/opt/electron-chat-server.mjs" });
    assert.equal(reg2.results.every((r) => !r.updated), true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("MCP bridge shim validates schemas for all unified tools", async () => {
  const listResp = await handleRpcMessage({ jsonrpc: "2.0", id: 10, method: "tools/list", params: {} });
  const byName = new Map(listResp.result.tools.map((t) => [t.name, t]));

  for (const toolName of ["handle_bind", "chat_send", "chat_read", "chat_open", "electron_status"]) {
    const tool = byName.get(toolName);
    assert.ok(tool, `expected ${toolName} to be registered`);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 0);
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(typeof tool.inputSchema.properties, "object");
  }

  assert.deepEqual(byName.get("chat_send").inputSchema.required, ["message"]);
  assert.ok(byName.get("chat_send").inputSchema.properties.handle);
  assert.ok(byName.get("chat_send").inputSchema.properties.provider);
  assert.ok(byName.get("chat_send").inputSchema.properties.new_thread);
  assert.ok(byName.get("chat_send").inputSchema.properties.show_browser);
});
