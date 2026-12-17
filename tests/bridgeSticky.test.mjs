import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { BRIDGE_TOOLS, executeBridgeTool, handleRpcMessage } from "../patches/bridge/mcpBridge.mjs";
import { StickyThreadStore } from "../patches/bridge/stickyThreads.mjs";

function fixture(t) {
  const homeDir = fs.mkdtempSync(path.join(os.tmpdir(), "bridge-sticky-test-"));
  t.after(() => fs.rmSync(homeDir, { recursive: true, force: true }));
  const root = path.join(homeDir, "projects", "primary");
  const nested = path.join(root, "apps", "frontend");
  const otherRoot = path.join(homeDir, "projects", "another");
  const unregistered = path.join(homeDir, "projects", "unregistered");
  const config = path.join(homeDir, "cos-test", "config.json");
  const stateDir = path.join(homeDir, "isolated-sticky-state");
  for (const dir of [nested, otherRoot, unregistered, path.dirname(config)]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  fs.writeFileSync(config, JSON.stringify({
    roots: [
      { name: "Primary COS project", path: root },
      { name: "Other COS project", path: otherRoot },
    ],
    ui: { testPreference: "retained", nested: { visible: true } },
    goal: { enabled: false, model: "unrelated" },
  }, null, 2) + "\n", { mode: 0o600 });

  const store = new StickyThreadStore({ homeDir, cosConfigFile: config, stateDir });
  return {
    homeDir, root, nested, otherRoot, unregistered, config, stateDir, store,
    deps: {
      homeDir,
      cosConfigFile: config,
      stickyStateDir: stateDir,
      stickyStore: store,
      // Tests never spawn any real executable or contact provider endpoints.
      claudeBin: "/fake/claude",
      agyAgentsBin: "/fake/agy-agents",
      getClaudeDesktopBackendConfigFn: () => ({ profileName: "fake-claude-profile" }),
    },
  };
}

function fakeAiStudioSession(env) {
  const profileDir = path.join(env.homeDir, ".local", "state", "agy-account", "profiles", "test-ai-studio");
  fs.mkdirSync(profileDir, { recursive: true });
  fs.writeFileSync(path.join(profileDir, "aistudio_session.json"), JSON.stringify({
    type: "aistudio-web",
    email: "studio@example.test",
    sapisid: "synthetic-cookie-not-a-real-credential",
    cookieHeader: "SAPISID=synthetic-cookie-not-a-real-credential",
    model: "gemini-2.5-pro",
  }), { mode: 0o600 });
}

test("project_prompt Claude first continues local project, then resumes stored session", async (t) => {
  const env = fixture(t);
  const calls = [];
  const deps = {
    ...env.deps,
    execFn: async (binary, args, options) => {
      calls.push({ binary, args, options });
      return {
        stdout: JSON.stringify({
          result: calls.length === 1 ? "First answer" : "Follow-up answer",
          session_id: "claude-native-session-100",
        }),
        stderr: "",
      };
    },
  };
  const initial = await executeBridgeTool("project_prompt", {
    project_dir: env.nested,
    provider: "claude",
    prompt: "First instruction",
    model: "sonnet",
  }, deps);
  assert.equal(initial.result, "First answer");
  assert.equal(initial.session_id, "claude-native-session-100");
  assert.equal(initial.sticky, true);
  assert.equal(initial.thread_reused, false);
  assert.deepEqual(initial.project, {
    name: "Primary COS project",
    path: fs.realpathSync(env.root),
    cosBound: true,
  });
  assert.equal(calls[0].binary, "/fake/claude");
  assert.equal(calls[0].options.cwd, fs.realpathSync(env.root));
  assert.ok(calls[0].args.includes("--continue"));
  assert.ok(!calls[0].args.includes("--resume"));

  const followup = await executeBridgeTool("project_prompt", {
    project_dir: env.root, provider: "claude", prompt: "Continue the work",
  }, deps);
  assert.equal(followup.result, "Follow-up answer");
  assert.equal(followup.thread_reused, true);
  const resume = calls[1].args.indexOf("--resume");
  assert.notEqual(resume, -1);
  assert.equal(calls[1].args[resume + 1], "claude-native-session-100");
  assert.ok(!calls[1].args.includes("--continue"));
  assert.equal(env.store.read(env.root, "claude", "fake-claude-profile").thread.sessionId,
    "claude-native-session-100");
});

test("ChatGPT sticky conversations reuse parent message and remain account-isolated", async (t) => {
  const env = fixture(t);
  let identity = "account-A@example.test";
  const requests = [];
  const returned = [
    { text: "Answer A1", conversation_id: "conversation-A", message_id: "message-A1", chunks: 1 },
    { text: "Answer A2", conversation_id: "conversation-A", message_id: "message-A2", chunks: 1 },
    { text: "Answer B1", conversation_id: "conversation-B", message_id: "message-B1", chunks: 1 },
    { text: "Answer A3", conversation_id: "conversation-A", message_id: "message-A3", chunks: 1 },
  ];
  const deps = {
    ...env.deps,
    chatgptSession: {
      source: "fake-test",
      profile: "test-profile",
      email: "not-used@example.test",
      accessToken: "synthetic-access-token",
      cookieHeader: "",
      model: "gpt-6",
    },
    projectAccountIdentityFn: (provider) => provider === "chatgpt" ? identity : "default",
    postSseFn: async (url, payload, headers) => {
      assert.equal(url, "https://chatgpt.com/backend-api/conversation");
      assert.equal(headers.Authorization, "Bearer synthetic-access-token");
      requests.push(payload);
      return returned[requests.length - 1];
    },
  };

  const first = await executeBridgeTool("project_prompt", {
    provider: "chatgpt", project_dir: env.nested, prompt: "Start A", model: "gpt-6",
  }, deps);
  assert.equal(first.sticky, true);
  assert.equal(first.thread_reused, false);
  assert.equal(first.conversation_id, "conversation-A");
  assert.equal(first.message_id, "message-A1");
  assert.equal(requests[0].conversation_id, undefined);

  const again = await executeBridgeTool("project_prompt", {
    provider: "chatgpt", project_dir: env.root, prompt: "Continue A",
  }, deps);
  assert.equal(again.thread_reused, true);
  assert.equal(requests[1].conversation_id, "conversation-A");
  assert.equal(requests[1].parent_message_id, "message-A1");

  identity = "account-B@example.test";
  const otherAccount = await executeBridgeTool("project_prompt", {
    provider: "chatgpt", project_dir: env.root, prompt: "Start B",
  }, deps);
  assert.equal(otherAccount.thread_reused, false);
  assert.equal(requests[2].conversation_id, undefined);
  assert.notEqual(requests[2].parent_message_id, "message-A2");

  identity = "account-A@example.test";
  const resumed = await executeBridgeTool("project_prompt", {
    provider: "chatgpt", project_dir: env.root, prompt: "Continue original A",
  }, deps);
  assert.equal(resumed.thread_reused, true);
  assert.equal(requests[3].conversation_id, "conversation-A");
  assert.equal(requests[3].parent_message_id, "message-A2");
  assert.equal(env.store.read(env.root, "chatgpt", "account-A@example.test").thread.conversationId,
    "conversation-A");
  assert.equal(env.store.read(env.root, "chatgpt", "account-B@example.test").thread.conversationId,
    "conversation-B");
  assert.equal(env.store.status(env.root).providers.chatgpt.length, 2);
});

test("ChatGPT project threads never leak a previous project's conversation", async (t) => {
  const env = fixture(t);
  const requests = [];
  const deps = {
    ...env.deps,
    chatgptSession: { profile: "test", email: "shared@example.test", accessToken: "synthetic-token", model: "gpt-6" },
    postSseFn: async (_url, payload) => {
      requests.push(payload);
      const index = requests.length;
      return { text: `answer-${index}`, conversation_id: `conv-${index}`,
        message_id: `msg-${index}`, chunks: 1 };
    },
  };
  await executeBridgeTool("project_prompt", {
    provider: "chatgpt", project_dir: env.root, prompt: "Alpha",
  }, deps);
  const beta = await executeBridgeTool("project_prompt", {
    provider: "chatgpt", project_dir: env.otherRoot, prompt: "Beta",
  }, deps);
  assert.equal(beta.thread_reused, false);
  assert.equal(requests[1].conversation_id, undefined);
  assert.equal(env.store.read(env.root, "chatgpt", "shared@example.test").thread.conversationId, "conv-1");
  assert.equal(env.store.read(env.otherRoot, "chatgpt", "shared@example.test").thread.conversationId, "conv-2");
});

test("AI Studio sticky flow transmits actual user/model history roles and bounds history", async (t) => {
  const env = fixture(t);
  fakeAiStudioSession(env);
  const requests = [];
  const deps = {
    ...env.deps,
    postJsonFn: async (url, payload) => {
      assert.match(url, /MakerSuiteService\/GenerateContent/);
      requests.push(payload);
      const reply = requests.length === 1 ? "First assistant response" : "Second assistant response";
      return { candidates: [{ content: { parts: [{ text: reply }] } }] };
    },
  };
  const first = await executeBridgeTool("project_prompt", {
    provider: "aistudio", project_dir: env.nested, prompt: "First user question",
  }, deps);
  assert.equal(first.text, "First assistant response");
  assert.equal(first.thread_reused, false);
  assert.equal(requests[0].contents.length, 1);
  assert.equal(requests[0].contents[0].role, "user");
  assert.match(requests[0].contents[0].parts[0].text, /\[agentic-bridge: first message of this project thread\]/);
  assert.match(requests[0].contents[0].parts[0].text, /First user question$/);
  const next = await executeBridgeTool("project_prompt", {
    provider: "aistudio", project_dir: env.root, prompt: "Second user question",
  }, deps);
  assert.equal(next.thread_reused, true);
  assert.deepEqual(requests[1].contents.map(({ role, parts }) => [role, parts[0].text]), [
    ["user", "First user question"],
    ["model", "First assistant response"],
    ["user", "Second user question"],
  ]);
  const persisted = env.store.read(env.root, "aistudio", "studio@example.test").thread;
  assert.deepEqual(persisted.history.map(({ role }) => role), ["user", "model", "user", "model"]);

  env.store.save(env.root, "aistudio", "studio@example.test", {
    history: Array.from({ length: 100 }, (_, index) => ({
      role: index % 2 ? "model" : "user", text: "history".repeat(4_000),
    })),
  });
  await executeBridgeTool("project_prompt", {
    provider: "aistudio", project_dir: env.root, prompt: "After bounded history",
  }, deps);
  const sent = requests.at(-1).contents;
  assert.ok(sent.length <= 31, "at most 30 visible prior turns and one new prompt");
  assert.ok(sent.reduce((total, item) => total + item.parts[0].text.length, 0) <=
    48_000 + "After bounded history".length, "AI Studio request has a bounded text budget");
  assert.equal(sent.at(-1).role, "user");
  assert.equal(sent.at(-1).parts[0].text, "After bounded history");
});

test("OpenCode reuses latest session matching the exact COS root, never another directory", async (t) => {
  const env = fixture(t);
  const catalogCalls = [];
  const prompts = [];
  const deps = {
    ...env.deps,
    openCodeBackend: {
      listSessions: async (query) => {
        catalogCalls.push(query);
        return {
          data: [
            { id: "wrong-directory", location: { directory: env.otherRoot }, time: { updated: 10000 } },
            { id: "older-root-session", location: { directory: env.root }, time: { updated: 100 } },
            { id: "latest-root-session", location: { directory: env.root }, time: { updated: 150 } },
          ],
        };
      },
      sendPrompt: async (params) => {
        prompts.push(params);
        return { sessionId: params.sessionId ?? "new", reply: "OpenCode answer",
          status: "completed", completed: true };
      },
    },
  };
  const first = await executeBridgeTool("project_prompt", {
    provider: "opencode", project_dir: env.nested, prompt: "Read project", model: "deepseek-v4.1-flash-free",
  }, deps);
  assert.equal(first.sticky, true);
  assert.equal(first.thread_reused, true);
  assert.equal(first.session_id, "latest-root-session");
  assert.equal(first.response, "OpenCode answer");
  assert.equal(catalogCalls.length, 1);
  assert.equal(catalogCalls[0].directory, fs.realpathSync(env.root));
  assert.equal(prompts[0].sessionId, "latest-root-session");
  assert.deepEqual(prompts[0].model, {
    providerID: "opencode", id: "deepseek-v4.1-flash-free",
  });
  assert.equal(prompts[0].location.directory, fs.realpathSync(env.root));

  const resumed = await executeBridgeTool("project_prompt", {
    provider: "opencode", project_dir: env.root, prompt: "Continue project",
  }, deps);
  assert.equal(resumed.thread_reused, true);
  assert.equal(prompts[1].sessionId, "latest-root-session");
  assert.equal(catalogCalls.length, 1, "stored provider session must bypass discovery");
  assert.equal(env.store.read(env.root, "opencode").thread.sessionId, "latest-root-session");
});

test("OpenCode creates a new sticky session when no sessions match the COS project", async (t) => {
  const env = fixture(t);
  const created = [];
  const backend = {
    listSessions: async () => ({
      data: [{ id: "other-only", location: { directory: env.otherRoot }, time: { updated: 500 } }],
    }),
    sendPrompt: async (params) => {
      created.push(params);
      return { sessionId: "created-for-primary", reply: "Created", completed: true,
        status: "completed" };
    },
  };
  const deps = { ...env.deps, openCodeBackend: backend };
  const first = await executeBridgeTool("project_prompt", {
    provider: "opencode", project_dir: env.nested, prompt: "Start new",
  }, deps);
  assert.equal(first.thread_reused, false);
  assert.equal(created[0].sessionId, undefined);
  assert.equal(first.session_id, "created-for-primary");
  assert.equal(env.store.read(env.root, "opencode").thread.sessionId, "created-for-primary");

  const second = await executeBridgeTool("project_prompt", {
    provider: "opencode", project_dir: env.root, prompt: "Continue new",
  }, deps);
  assert.equal(second.thread_reused, true);
  assert.equal(created[1].sessionId, "created-for-primary");
});

test("provider_prompt project_dir delegates to sticky flow, while sticky:false opts out", async (t) => {
  const env = fixture(t);
  const calls = [];
  const deps = {
    ...env.deps,
    execFn: async (_bin, cliArgs, options) => {
      calls.push({ cliArgs, options });
      return { stdout: JSON.stringify({ result: "done", session_id: "sticky-session" }) };
    },
  };
  const routed = await executeBridgeTool("provider_prompt", {
    provider: "claude", prompt: "Sticky work", project_dir: env.nested,
  }, deps);
  assert.equal(routed.sticky, true);
  assert.equal(routed.project.path, env.root);
  assert.ok(calls[0].cliArgs.includes("--continue"));
  assert.equal(calls[0].options.cwd, env.root);
  const resumed = await executeBridgeTool("provider_prompt", {
    provider: "claude", prompt: "Sticky follow-up", project_dir: env.root,
  }, deps);
  assert.equal(resumed.sticky, true);
  const at = calls[1].cliArgs.indexOf("--resume");
  assert.equal(calls[1].cliArgs[at + 1], "sticky-session");

  const optOut = await executeBridgeTool("provider_prompt", {
    provider: "claude", prompt: "One-shot", project_dir: env.root, sticky: false,
  }, deps);
  assert.equal(optOut.sticky, undefined);
  assert.ok(!calls[2].cliArgs.includes("--continue"));
  assert.ok(!calls[2].cliArgs.includes("--resume"));
});

test("project_bind and project_threads preserve settings, register roots only when asked, and hide history", async (t) => {
  const env = fixture(t);
  const tools = BRIDGE_TOOLS.map(({ name }) => name);
  for (const name of ["project_bind", "project_threads", "project_prompt"]) {
    assert.ok(tools.includes(name), `MCP tool ${name} must be discoverable`);
  }
  const configBefore = fs.readFileSync(env.config, "utf8");
  const passive = await executeBridgeTool("project_bind", {
    project_dir: env.unregistered,
    name: "New user project",
  }, env.deps);
  assert.equal(passive.project.cosBound, false);
  assert.equal(fs.readFileSync(env.config, "utf8"), configBefore);

  const registered = await executeBridgeTool("project_bind", {
    project_dir: env.unregistered, register_cos_root: true, name: "New user project",
  }, env.deps);
  assert.equal(registered.project.cosBound, true);
  assert.equal(registered.project.name, "New user project");
  assert.equal(registered.project.path, fs.realpathSync(env.unregistered));
  const configAfter = JSON.parse(fs.readFileSync(env.config, "utf8"));
  assert.equal(configAfter.roots.length, 3);
  assert.deepEqual(configAfter.ui, { testPreference: "retained", nested: { visible: true } });
  assert.deepEqual(configAfter.goal, { enabled: false, model: "unrelated" });
  assert.equal(fs.statSync(env.config).mode & 0o777, 0o600);
  const registeredAgain = await executeBridgeTool("project_bind", {
    project_dir: env.unregistered, register_cos_root: true, name: "Other name",
  }, env.deps);
  assert.equal(registeredAgain.project.name, "New user project");
  assert.equal(JSON.parse(fs.readFileSync(env.config, "utf8")).roots.length, 3);

  env.store.save(env.unregistered, "aistudio", "synthetic-account", {
    sessionId: "studio-sess",
    model: "gemini-2.5-pro",
    history: [{ role: "user", text: "private conversation text" }],
  });
  const response = await handleRpcMessage({
    jsonrpc: "2.0", id: 42, method: "tools/call",
    params: { name: "project_threads", arguments: { project_dir: env.unregistered } },
  }, env.deps);
  assert.equal(response.result.isError, false);
  const status = JSON.parse(response.result.content[0].text);
  assert.equal(status.project.name, "New user project");
  assert.equal(status.providers.aistudio[0].historyTurns, 1);
  assert.equal(status.providers.aistudio[0].lastModel, "gemini-2.5-pro");
  assert.ok(!JSON.stringify(status).includes("private conversation text"));
});

test("project_prompt rejects malformed input before hitting provider transports", async (t) => {
  const env = fixture(t);
  let called = false;
  const deps = {
    ...env.deps,
    execFn: async () => { called = true; throw new Error("should never be called"); },
  };
  await assert.rejects(executeBridgeTool("project_prompt", {
    provider: "claude", project_dir: env.root, prompt: "  ",
  }, deps), /prompt is required/);
  await assert.rejects(executeBridgeTool("project_prompt", {
    provider: "made-up", project_dir: env.root, prompt: "hi",
  }, deps), /Unknown project thread provider/);
  await assert.rejects(executeBridgeTool("project_prompt", {
    provider: "claude", prompt: "hi",
  }, deps), /project_dir is required/);
  await assert.rejects(executeBridgeTool("project_prompt", {
    provider: "antigravity", project_dir: env.root, prompt: "hi",
  }, deps), /Choose an Antigravity conversation_id/);
  assert.equal(called, false);
});

test("provider failures do not persist a fake sticky session", async (t) => {
  const env = fixture(t);
  const deps = {
    ...env.deps,
    execFn: async () => ({
      stdout: JSON.stringify({ is_error: true, result: "failed generation", session_id: "must-not-save" }),
    }),
  };
  const failure = await executeBridgeTool("project_prompt", {
    provider: "claude", project_dir: env.root, prompt: "Provider fails",
  }, deps);
  assert.equal(failure.is_error, true);
  assert.equal(failure.sticky, undefined);
  assert.equal(env.store.read(env.root, "claude", "fake-claude-profile").thread, null);
});
