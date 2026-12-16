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
    const aiProfDir = path.join(tmpHome, ".local", "state", "agy-account", "profiles", "aistudio-main");
    fs.mkdirSync(aiProfDir, { recursive: true });
    fs.writeFileSync(
      path.join(aiProfDir, "aistudio_session.json"),
      JSON.stringify({
        type: "aistudio-web",
        email: "vida@example.com",
        sapisid: "SAPISID_TEST_VALUE",
        cookies: [
          { name: "SAPISID", value: "SAPISID_TEST_VALUE", domain: ".google.com", path: "/" },
          { name: "__Secure-3PAPISID", value: "P3_TEST_VALUE", domain: ".google.com", path: "/" },
        ],
        cookieHeader: "SAPISID=SAPISID_TEST_VALUE; __Secure-3PAPISID=P3_TEST_VALUE",
        authUser: "0",
        model: "gemini-2.5-pro",
      })
    );

    const cgProfDir = path.join(tmpHome, ".local", "state", "agy-account", "profiles", "chatgpt-main");
    fs.mkdirSync(cgProfDir, { recursive: true });
    fs.writeFileSync(
      path.join(cgProfDir, "chatgpt_session.json"),
      JSON.stringify({
        type: "chatgpt-web",
        email: "vida-cg@example.com",
        accessToken: "eyFakeChatGptToken",
        cookies: [
          { name: "__Secure-next-auth.session-token", value: "sess-tok", domain: "chatgpt.com", path: "/" },
        ],
        cookieHeader: "__Secure-next-auth.session-token=sess-tok",
        model: "gpt-4o",
      })
    );

    const statusOut = await executeBridgeTool(
      "bridge_status",
      {},
      { homeDir: tmpHome, claudeBin: "/fake/claude", agyAgentsBin: "/fake/agy-agents" }
    );
    assert.equal(statusOut.aiStudioAuthMode, "web-session");
    assert.equal(statusOut.aiStudioEmail, "vida@example.com");
    assert.equal(statusOut.aiStudioConfigured, true);
    assert.equal(statusOut.chatgptAuthMode, "web-session");
    assert.equal(statusOut.chatgptEmail, "vida-cg@example.com");
    assert.equal(statusOut.chatgptConfigured, true);

    const aiOut = await executeBridgeTool(
      "ai_studio_prompt",
      { prompt: "say hi" },
      {
        homeDir: tmpHome,
        postJsonFn: async (url, payload, headers) => {
          assert.match(url, /alkalimakersuite-pa\.clients6\.google\.com\/\$rpc\/.*MakerSuiteService\/GenerateContent/);
          assert.match(headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}/);
          assert.match(headers.Authorization, /SAPISID3PHASH \d+_[0-9a-f]{40}/);
          assert.equal(headers.Origin, "https://aistudio.google.com");
          assert.equal(payload.model, "models/gemini-2.5-pro");
          assert.equal(payload.contents[0].parts[0].text, "say hi");
          return { candidates: [{ content: { parts: [{ text: "hi from gemini web" }] } }] };
        },
      }
    );
    assert.equal(aiOut.text, "hi from gemini web");
    assert.equal(aiOut.authMode, "web-session");

    const cgOut = await executeBridgeTool(
      "chatgpt_prompt",
      { prompt: "hello gpt" },
      {
        homeDir: tmpHome,
        postJsonFn: async (url, payload, headers) => {
          assert.equal(url, "https://chatgpt.com/backend-api/conversation");
          assert.equal(headers.Authorization, "Bearer eyFakeChatGptToken");
          assert.match(headers.Cookie, /__Secure-next-auth\.session-token=sess-tok/);
          assert.equal(payload.model, "gpt-4o");
          return {
            raw:
              'data: {"conversation_id":"conv-cg-1","message":{"id":"msg-1","author":{"role":"assistant"},"content":{"parts":["hi from chatgpt"]}}}\n\ndata: [DONE]\n',
          };
        },
      }
    );
    assert.equal(cgOut.text, "hi from chatgpt");
    assert.equal(cgOut.conversation_id, "conv-cg-1");
    assert.equal(cgOut.authMode, "web-session");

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

test("AI Studio request sanitizer and Claude Desktop native tool-call translation work cleanly", async () => {
  const {
    sanitizeAiStudioRequest,
    translateGeminiToAnthropicRequest,
    translateAnthropicToGeminiResponse,
  } = await import("../patches/antigravity/accountProxy.js");

  const sanitized = sanitizeAiStudioRequest({
    model: "gemini-2.5-pro",
    project: "cloud-code-internal",
    session_id: "sess-1",
    contents: [{ role: "user", parts: [{ text: "list files" }] }],
    tools: [{ functionDeclarations: [{ name: "list_dir", parameters: { type: "object", properties: {} } }] }],
  });
  assert.equal("model" in sanitized, false);
  assert.equal("project" in sanitized, false);
  assert.equal("session_id" in sanitized, false);
  assert.equal(sanitized.tools[0].functionDeclarations[0].name, "list_dir");

  const anthReq = translateGeminiToAnthropicRequest({
    model: "claude-opus-4-6",
    request: {
      systemInstruction: { parts: [{ text: "be concise" }] },
      contents: [
        { role: "user", parts: [{ text: "check status" }] },
        { role: "model", parts: [{ functionCall: { id: "call_1", name: "run_cmd", args: { cmd: "uptime" } } }] },
        { role: "user", parts: [{ functionResponse: { id: "call_1", name: "run_cmd", response: { ok: true } } }] },
      ],
      tools: [{ functionDeclarations: [{ name: "run_cmd", description: "run shell", parameters: { type: "object" } }] }],
    },
  });
  assert.equal(anthReq.model, "claude-opus-4-6");
  assert.equal(anthReq.system, "be concise");
  assert.equal(anthReq.tools[0].name, "run_cmd");
  assert.equal(anthReq.messages[1].content[0].type, "tool_use");
  assert.equal(anthReq.messages[2].content[0].type, "tool_result");

  const gemResp = translateAnthropicToGeminiResponse({
    content: [
      { type: "text", text: "checking" },
      { type: "tool_use", id: "toolu_9", name: "run_cmd", input: { cmd: "ls" } },
    ],
    stop_reason: "tool_use",
    usage: { input_tokens: 10, output_tokens: 5 },
  });
  assert.equal(gemResp.response.candidates[0].content.parts[0].text, "checking");
  assert.equal(gemResp.response.candidates[0].content.parts[1].functionCall.name, "run_cmd");
  assert.equal(gemResp.response.usageMetadata.totalTokenCount, 15);
});
