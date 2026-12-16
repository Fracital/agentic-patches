import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { registerMcpBridge } from "../patches/bridge/index.mjs";
import { BRIDGE_TOOLS, executeBridgeTool, handleRpcMessage } from "../patches/bridge/mcpBridge.mjs";

test("MCP bridge exposes initialize, tools/list, and two-way tool calls", async () => {
  const initResp = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
  assert.equal(initResp.result.serverInfo.name, "agentic-bridge");

  const listResp = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
  const names = listResp.result.tools.map((t) => t.name);
  assert.deepEqual(names, BRIDGE_TOOLS.map((t) => t.name));
  assert.ok(names.includes("claude_prompt"));
  assert.ok(names.includes("ai_studio_prompt"));
  assert.ok(names.includes("antigravity_list"));
  assert.ok(names.includes("antigravity_send"));

  const calls = [];
  const fakeExec = async (bin, args) => {
    calls.push({ bin, args });
    if (bin === "/fake/claude") {
      return { stdout: JSON.stringify({ result: "hello from claude", session_id: "sess-123" }), stderr: "" };
    }
    return { stdout: "Delivered to abc", stderr: "" };
  };

  const claudeOut = await executeBridgeTool(
    "claude_prompt",
    { prompt: "review this", model: "opus" },
    { claudeBin: "/fake/claude", execFn: fakeExec }
  );
  assert.equal(claudeOut.result, "hello from claude");
  assert.equal(claudeOut.session_id, "sess-123");
  assert.ok(calls[0].args.includes("--permission-mode"));

  const agyOut = await executeBridgeTool(
    "antigravity_send",
    { conversation_id: "conv-1", message: "ping", from: "claude" },
    { agyAgentsBin: "/fake/agy-agents", execFn: fakeExec }
  );
  assert.equal(agyOut.delivered, true);
  assert.equal(calls[1].args[0], "send");
  assert.equal(calls[1].args[1], "conv-1");
  assert.match(calls[1].args[2], /\[Bridge from claude\] ping/);

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bridge-test-"));
  try {
    fs.mkdirSync(path.join(tmpHome, ".local", "state", "agy-account"), { recursive: true });
    fs.writeFileSync(
      path.join(tmpHome, ".local", "state", "agy-account", "config.json"),
      JSON.stringify({ aiStudio: { apiKey: "AIzaFakeKey123", model: "gemini-2.5-pro" } })
    );
    const aiOut = await executeBridgeTool(
      "ai_studio_prompt",
      { prompt: "say hi" },
      {
        homeDir: tmpHome,
        postJsonFn: async (url, payload) => {
          assert.match(url, /gemini-2\.5-pro:generateContent/);
          assert.equal(payload.contents[0].parts[0].text, "say hi");
          return { candidates: [{ content: { parts: [{ text: "hi from gemini" }] } }] };
        },
      }
    );
    assert.equal(aiOut.text, "hi from gemini");

    // Verify registerMcpBridge preserves existing servers and is idempotent.
    const agyMcp = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
    fs.mkdirSync(path.dirname(agyMcp), { recursive: true });
    fs.writeFileSync(agyMcp, JSON.stringify({ mcpServers: { "ida-pro-mcp": { url: "http://127.0.0.1:13337/mcp" } } }));

    const reg1 = registerMcpBridge({ homeDir: tmpHome, scriptPath: "/opt/mcpBridge.mjs" });
    assert.equal(reg1.results.every((r) => r.updated), true);
    const agyJson = JSON.parse(fs.readFileSync(agyMcp, "utf8"));
    assert.ok(agyJson.mcpServers["ida-pro-mcp"]);
    assert.deepEqual(agyJson.mcpServers["agentic-bridge"].args, ["/opt/mcpBridge.mjs"]);

    const reg2 = registerMcpBridge({ homeDir: tmpHome, scriptPath: "/opt/mcpBridge.mjs" });
    assert.equal(reg2.results.every((r) => !r.updated), true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
