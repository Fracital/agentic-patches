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

test("MCP bridge registers chatgpt_prompt, chatgpt_monitor, and claude_monitor with valid schemas", async () => {
  const listResp = await handleRpcMessage({ jsonrpc: "2.0", id: 10, method: "tools/list", params: {} });
  const byName = new Map(listResp.result.tools.map((t) => [t.name, t]));

  for (const toolName of ["chatgpt_prompt", "chatgpt_monitor", "claude_monitor"]) {
    const tool = byName.get(toolName);
    assert.ok(tool, `expected ${toolName} to be registered`);
    assert.equal(typeof tool.description, "string");
    assert.ok(tool.description.length > 0);
    assert.equal(tool.inputSchema.type, "object");
    assert.equal(typeof tool.inputSchema.properties, "object");
  }

  assert.deepEqual(byName.get("chatgpt_prompt").inputSchema.required, ["prompt"]);
  assert.ok(byName.get("chatgpt_prompt").inputSchema.properties.timeout_ms);
  assert.ok(byName.get("chatgpt_prompt").inputSchema.properties.conversation_id);
  assert.ok(byName.get("chatgpt_monitor").inputSchema.properties.limit);
  assert.ok(byName.get("claude_monitor").inputSchema.properties.limit);
});

test("chatgpt_prompt refreshes accessToken from /api/auth/session, parses SSE, and errors cleanly when missing", async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cg-prompt-test-"));
  try {
    // Missing session returns a clear actionable error.
    await assert.rejects(
      () => executeBridgeTool("chatgpt_prompt", { prompt: "hello" }, { homeDir: tmpHome }),
      /ChatGPT web session not configured/
    );

    // Cookie-only session fetches fresh accessToken and streams SSE chunks.
    const cgProfDir = path.join(tmpHome, ".local", "state", "agy-account", "profiles", "chatgpt-cos");
    fs.mkdirSync(cgProfDir, { recursive: true });
    fs.writeFileSync(
      path.join(cgProfDir, "chatgpt_session.json"),
      JSON.stringify({
        type: "chatgpt-web",
        source: "chat-on-steroids",
        email: "vida@example.com",
        accessToken: "",
        cookies: [
          { name: "__Secure-next-auth.session-token", value: "cookie-tok-1", domain: "chatgpt.com", path: "/" },
        ],
        cookieHeader: "__Secure-next-auth.session-token=cookie-tok-1",
        model: "gpt-5",
      })
    );

    const fetchedUrls = [];
    const out = await executeBridgeTool(
      "chatgpt_prompt",
      { prompt: "test stream", conversation_id: "conv-existing", timeout_ms: 45000 },
      {
        homeDir: tmpHome,
        getJsonFn: async (url, headers) => {
          fetchedUrls.push(url);
          assert.equal(url, "https://chatgpt.com/api/auth/session");
          assert.match(headers.Cookie, /__Secure-next-auth\.session-token=cookie-tok-1/);
          return { accessToken: "fresh-jwt-token", user: { email: "vida@example.com" } };
        },
        postJsonFn: async (url, payload, headers, timeoutMs) => {
          assert.equal(url, "https://chatgpt.com/backend-api/conversation");
          assert.equal(headers.Authorization, "Bearer fresh-jwt-token");
          assert.equal(payload.model, "gpt-5");
          assert.equal(payload.conversation_id, "conv-existing");
          assert.equal(timeoutMs, 45000);
          return {
            raw: [
              'data: {"conversation_id":"conv-existing","message":{"id":"msg-10","author":{"role":"assistant"},"content":{"parts":["Hello"]}}}',
              'data: {"conversation_id":"conv-existing","message":{"id":"msg-10","author":{"role":"assistant"},"content":{"parts":["Hello world"]}}}',
              "data: [DONE]",
            ].join("\n"),
          };
        },
      }
    );

    assert.deepEqual(fetchedUrls, ["https://chatgpt.com/api/auth/session"]);
    assert.equal(out.ok, true);
    assert.equal(out.model, "gpt-5");
    assert.equal(out.conversation_id, "conv-existing");
    assert.equal(out.message_id, "msg-10");
    assert.equal(out.response, "Hello world");
    assert.equal(out.chunks, 2);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("chatgpt_monitor and claude_monitor report live usage, conversations, and bridge_status summaries", async () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-monitor-test-"));
  try {
    // Disconnected chatgpt_monitor returns cleanly.
    const disconnected = await executeBridgeTool("chatgpt_monitor", { limit: 5 }, { homeDir: tmpHome });
    assert.equal(disconnected.connected, false);
    assert.equal(disconnected.profile, null);
    assert.deepEqual(disconnected.recentConversations, []);

    // Connected chatgpt_monitor fetches usage and recent conversations.
    const cgProfDir = path.join(tmpHome, ".local", "state", "agy-account", "profiles", "chatgpt-main");
    fs.mkdirSync(cgProfDir, { recursive: true });
    fs.writeFileSync(
      path.join(cgProfDir, "chatgpt_session.json"),
      JSON.stringify({
        type: "chatgpt-web",
        email: "vida-cg@example.com",
        accessToken: "cg-access-tok",
        cookieHeader: "__Secure-next-auth.session-token=sess-tok",
        model: "gpt-5",
      })
    );

    const cgMon = await executeBridgeTool(
      "chatgpt_monitor",
      { limit: 3 },
      {
        homeDir: tmpHome,
        fetchChatGptWebUsageFn: async () => ({
          planTier: "plus",
          email: "vida-cg@example.com",
          remainingFraction: 0.85,
        }),
        getJsonFn: async (url, headers) => {
          assert.equal(url, "https://chatgpt.com/backend-api/conversations?offset=0&limit=3");
          assert.equal(headers.Authorization, "Bearer cg-access-tok");
          return {
            items: [
              { id: "c1", title: "Infra notes", create_time: 100, update_time: 200 },
              { id: "c2", title: "WASM build", create_time: 150, update_time: 250 },
            ],
          };
        },
      }
    );
    assert.equal(cgMon.connected, true);
    assert.equal(cgMon.profile, "chatgpt-main");
    assert.equal(cgMon.email, "vida-cg@example.com");
    assert.equal(cgMon.planType, "plus");
    assert.equal(cgMon.usage.live.remainingFraction, 0.85);
    assert.equal(cgMon.recentConversations.length, 2);
    assert.equal(cgMon.recentConversations[0].id, "c1");

    // claude_monitor reads profiles, pgrep status, usage, and recent conversations without leaking sessionKey.
    const claudeProfDir = path.join(tmpHome, "claude-prof-main");
    fs.mkdirSync(claudeProfDir, { recursive: true });
    fs.writeFileSync(
      path.join(claudeProfDir, "session.json"),
      JSON.stringify({
        sessionKey: "sk-ant-sid01-secret-value",
        lastActiveOrg: "org-uuid-123",
      })
    );

    const clMon = await executeBridgeTool(
      "claude_monitor",
      { limit: 2 },
      {
        homeDir: tmpHome,
        execFn: async (bin) => {
          assert.equal(bin, "pgrep");
          return { stdout: "42424\n", stderr: "" };
        },
        getClaudeDesktopBackendConfigFn: () => ({
          enabled: true,
          hasToken: true,
          oauthToken: "secret-oauth",
          isOAuth: true,
          profileName: "desktop-auto",
        }),
        discoverClaudeDesktopProfilesFn: () => [
          {
            name: "claude-desktop-auto",
            claudeProfileName: "desktop-auto",
            email: "vida@example.com",
            claudeSource: "claude-pool",
            diskActive: true,
            claudeExcluded: false,
            claudeCooldownUntil: 0,
            hasToken: true,
            tokenSourceDir: claudeProfDir,
          },
        ],
        getClaudeDesktopQuotaSnapshotFn: () => ({
          hasAccounts: true,
          frac: 0.72,
          readyCount: 1,
          totalCount: 1,
          resetTime: "2026-12-17T06:00:00.000Z",
          description: "Claude Desktop pool: 1/1 ready",
        }),
        readClaudePlanUsageHistoryFallbackFn: () => ({
          remainingFraction: 0.72,
          utilization: 0.28,
          resetAt: "2026-12-17T06:00:00.000Z",
          org: "org-uuid-123",
          updatedAt: 1797474000000,
        }),
        getJsonFn: async (url, headers) => {
          assert.equal(url, "https://claude.ai/api/organizations/org-uuid-123/chat_conversations");
          assert.match(headers.Cookie, /sessionKey=sk-ant-sid01-secret-value/);
          return [
            { uuid: "cl-1", name: "Bridge design", updated_at: "2026-12-17T02:00:00Z", created_at: "2026-12-17T01:00:00Z" },
            { uuid: "cl-2", name: "Relay debug", updated_at: "2026-12-16T22:00:00Z", created_at: "2026-12-16T21:00:00Z" },
            { uuid: "cl-3", name: "Older chat", updated_at: "2026-12-15T10:00:00Z", created_at: "2026-12-15T09:00:00Z" },
          ];
        },
      }
    );

    assert.equal(clMon.running, true);
    assert.equal(clMon.activeProfile, "desktop-auto");
    assert.equal(clMon.profiles.length, 1);
    assert.equal(clMon.profiles[0].email, "vida@example.com");
    assert.equal("sessionKey" in clMon.profiles[0], false);
    assert.equal(clMon.usage.frac, 0.72);
    assert.equal(clMon.usage.historyFallback.utilization, 0.28);
    assert.equal(clMon.recentConversations.length, 2);
    assert.equal(clMon.recentConversations[0].uuid, "cl-1");

    const statusOut = await executeBridgeTool(
      "bridge_status",
      {},
      {
        homeDir: tmpHome,
        claudeBin: "/fake/claude",
        agyAgentsBin: "/fake/agy-agents",
        checkClaudeRunningFn: async () => true,
        getClaudeDesktopBackendConfigFn: () => ({ enabled: true, hasToken: true, profileName: "desktop-auto" }),
        discoverClaudeDesktopProfilesFn: () => [{ name: "claude-desktop-auto" }],
        getClaudeDesktopQuotaSnapshotFn: () => ({ hasAccounts: true, frac: 0.72, readyCount: 1, totalCount: 1 }),
      }
    );
    assert.equal(statusOut.chatgptMonitor.connected, true);
    assert.equal(statusOut.chatgptMonitor.profile, "chatgpt-main");
    assert.equal(statusOut.claudeMonitor.running, true);
    assert.equal(statusOut.claudeMonitor.activeProfile, "desktop-auto");
    assert.equal(statusOut.claudeMonitor.profileCount, 1);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
