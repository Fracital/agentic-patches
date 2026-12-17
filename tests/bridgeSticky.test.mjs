import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { BRIDGE_TOOLS, executeBridgeTool, handleRpcMessage } from "../patches/bridge/mcpBridge.mjs";
import { HandleStore } from "../patches/electron-chat-mcp/handleStore.mjs";

function makeFixture(t) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-handle-sticky-"));
  const projA = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-proj-fracital-"));
  const projB = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-proj-holywisp-"));
  t.after(() => {
    for (const d of [stateDir, projA, projB]) fs.rmSync(d, { recursive: true, force: true });
  });

  // Write a synthetic endpoint.json so executeBridgeTool routes through our mock httpRequestFn.
  fs.writeFileSync(
    path.join(stateDir, "endpoint.json"),
    JSON.stringify({
      version: 1,
      host: "127.0.0.1",
      port: 49999,
      url: "http://127.0.0.1:49999",
      token: "synthetic-test-bearer-token-0123456789",
      pid: process.pid,
      display: ":11",
      startedAt: new Date().toISOString(),
    }),
    { mode: 0o600 }
  );

  const store = new HandleStore({ stateDir });
  return { stateDir, projA, projB, store };
}

test("unified handle_bind and chat_send persist per-provider threads and isolate projects cleanly", async (t) => {
  const { stateDir, projA, projB, store } = makeFixture(t);
  const requests = [];
  let seq = 0;

  const httpRequestFn = async ({ method, pathname, body }) => {
    if (method === "GET" && pathname === "/health") {
      return { statusCode: 200, data: { ok: true, pid: process.pid } };
    }
    if (method === "POST" && pathname === "/chat/send") {
      requests.push(body);
      seq += 1;
      const prov = body.provider;
      const url =
        body.threadUrl ||
        (prov === "claude"
          ? `https://claude.ai/chat/cl-${seq}`
          : prov === "chatgpt"
          ? `https://chatgpt.com/c/cg-${seq}`
          : `https://aistudio.google.com/prompts/ai-${seq}`);
      return {
        statusCode: 200,
        data: {
          ok: true,
          status: "ok",
          provider: prov,
          handle: body.handle,
          reply: `reply-${seq}:${body.message}`,
          url,
          ...(prov === "aistudio" ? { promptId: `ai-${seq}` } : { conversationId: `${prov === "claude" ? "cl" : "cg"}-${seq}` }),
          title: `${body.handle} ${prov}`,
          model: body.model || `${prov}-default`,
          durationMs: 12,
        },
      };
    }
    if (method === "POST" && pathname === "/tab/close") {
      return { statusCode: 200, data: { ok: true, closed: [`${body.handle}:${body.provider}`] } };
    }
    return { statusCode: 404, data: { ok: false } };
  };

  const deps = { stateDir, handleStore: store, httpRequestFn, autoLaunch: false };

  // Bind @fracital and @holywisp to separate project directories.
  await executeBridgeTool(
    "handle_bind",
    { handle: "@fracital", project_dir: projA, default_provider: "claude" },
    deps
  );
  await executeBridgeTool(
    "handle_bind",
    { handle: "@holywisp", project_dir: projB, default_provider: "chatgpt" },
    deps
  );

  // Nested subfolder under projA auto-resolves to @fracital.
  const nestedA = path.join(projA, "src", "proxy");
  fs.mkdirSync(nestedA, { recursive: true });

  const firstA = await executeBridgeTool(
    "chat_send",
    { project_dir: nestedA, message: "first fracital turn" },
    deps
  );
  assert.equal(firstA.ok, true);
  assert.equal(firstA.handle, "@fracital");
  assert.equal(firstA.provider, "claude");
  assert.equal(firstA.threadReused, false);
  assert.equal(firstA.url, "https://claude.ai/chat/cl-1");

  // Second turn on @fracital reuses the saved thread URL.
  const secondA = await executeBridgeTool(
    "chat_send",
    { handle: "@fracital", message: "second fracital turn" },
    deps
  );
  assert.equal(secondA.threadReused, true);
  assert.equal(requests[1].threadUrl, "https://claude.ai/chat/cl-1");

  // @holywisp never shares @fracital's thread.
  const firstB = await executeBridgeTool(
    "chat_send",
    { handle: "@holywisp", message: "first holywisp turn" },
    deps
  );
  assert.equal(firstB.provider, "chatgpt");
  assert.equal(firstB.threadReused, false);
  assert.equal(requests[2].threadUrl, null);
  assert.equal(firstB.url, "https://chatgpt.com/c/cg-3");

  // new_thread: true clears threadUrl on send and starts a fresh thread.
  const freshA = await executeBridgeTool(
    "chat_send",
    { handle: "@fracital", provider: "claude", message: "fresh thread", new_thread: true },
    deps
  );
  assert.equal(freshA.threadReused, false);
  assert.equal(requests[3].threadUrl, null);
  assert.equal(requests[3].newThread, true);
});

test("handle_send rejects malformed input and auth_required does not overwrite saved thread URL", async (t) => {
  const { stateDir, store } = makeFixture(t);
  let sentCount = 0;

  const deps = {
    stateDir,
    handleStore: store,
    autoLaunch: false,
    httpRequestFn: async ({ method, pathname, body }) => {
      if (method === "GET" && pathname === "/health") {
        return { statusCode: 200, data: { ok: true } };
      }
      sentCount += 1;
      return {
        statusCode: 200,
        data: {
          ok: false,
          status: "auth_required",
          reason: "login_required",
          provider: body.provider,
          handle: body.handle,
          url: "https://auth.openai.com/u/login",
          message: "Sign in inside the visible Electron browser tab.",
        },
      };
    },
  };

  assert.ok(BRIDGE_TOOLS.some((tool) => tool.name === "chat_send"));

  await assert.rejects(
    () => executeBridgeTool("chat_send", { handle: "@fracital", message: "   " }, deps),
    /message is required/
  );
  assert.equal(sentCount, 0);

  const authRes = await executeBridgeTool(
    "chat_send",
    { handle: "@fracital", provider: "chatgpt", message: "hello" },
    deps
  );
  assert.equal(authRes.ok, false);
  assert.equal(authRes.status, "auth_required");
  assert.equal(store.get("@fracital").threads.chatgpt.url, null);

  const rpcResp = await handleRpcMessage(
    {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "handle_inspect", arguments: { handle: "@fracital" } },
    },
    deps
  );
  assert.equal(rpcResp.result.isError, false);
  const inspected = JSON.parse(rpcResp.result.content[0].text);
  assert.equal(inspected.exists, true);
  assert.equal(inspected.recentMessages[0].status, "auth_required");
});
