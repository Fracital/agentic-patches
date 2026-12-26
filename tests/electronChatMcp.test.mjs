import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import EventEmitter from "node:events";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  HandleStore,
  MAX_MESSAGES,
  deriveHandleFromProjectDir,
  normalizeHandle,
} from "../patches/electron-chat-mcp/handleStore.mjs";
import {
  ELECTRON_CHAT_MCP_SCRIPT_PATH,
  ELECTRON_CHAT_SERVER_NAME,
  registerElectronChatMcp,
} from "../patches/electron-chat-mcp/index.mjs";
import {
  ELECTRON_CHAT_TOOLS,
  executeTool,
  handleRpcMessage,
  selectDisplayForElectronLaunch,
} from "../patches/electron-chat-mcp/server.mjs";
import { syncClaudeRuntimeFiles } from "../patches/claude/index.mjs";

const require = createRequire(import.meta.url);
const {
  INTEGRATED_BROWSER_PARTITION,
  createElectronChatHost,
  detectAuthOrChallengeFromUrl,
  extractThreadId,
} = require("../patches/electron-chat-mcp/electronHost.js");
const { loadElectronChatHostModule } = require("../patches/claude/claudeCustomPatches.js");

function mkTmpDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

/** Create a deterministic mock Electron runtime simulating Claude Desktop + WebContentsView tabs. */
function createMockElectron({ supportWebContentsView = true, behaviorByProvider = {} } = {}) {
  const defaultSession = { name: "defaultSession" };
  const partitionSessions = new Map();
  const createdViews = [];
  const createdWindows = [];

  class MockWebContents extends EventEmitter {
    constructor(webPreferences = {}) {
      super();
      this.webPreferences = webPreferences;
      this._url = "about:blank";
      this._title = "";
      this._destroyed = false;
      this._loading = false;
      this.loadHistory = [];
      this.submittedPrompts = [];
      this._state = {
        turns: [],
        pollCount: 0,
        streamingPollsLeft: 0,
        pendingReply: null,
        pendingThreadUrl: null,
        authMode: null, // null | "login" | "challenge"
      };
    }

    isDestroyed() {
      return this._destroyed;
    }

    isLoading() {
      return this._loading;
    }

    getURL() {
      return this._url;
    }

    getTitle() {
      return this._title;
    }

    close() {
      if (this._destroyed) return;
      this._destroyed = true;
      this.emit("destroyed");
    }

    async loadURL(url) {
      this._url = url;
      this.loadHistory.push(url);
      this._loading = false;
      const provider = url.includes("chatgpt.com")
        ? "chatgpt"
        : url.includes("aistudio.google.com")
        ? "aistudio"
        : url.includes("claude.ai")
        ? "claude"
        : null;
      this._provider = provider;
      const behavior = provider ? behaviorByProvider[provider] : null;
      if (behavior?.redirectUrl) {
        this._url = behavior.redirectUrl;
      }
      if (behavior?.title) {
        this._title = behavior.title;
      } else if (provider) {
        this._title = `${provider} thread`;
      }
      if (behavior?.authMode) {
        this._state.authMode = behavior.authMode;
      }
      this.emit("did-finish-load");
    }

    async executeJavaScript(script) {
      const provider = this._provider || "claude";
      const behavior = behaviorByProvider[provider] || {};

      // Submit script detection
      if (script.includes("composer_not_found")) {
        const m = /var text = ("(?:[^"\\]|\\.)*");/.exec(script);
        const promptText = m ? JSON.parse(m[1]) : "";
        this.submittedPrompts.push(promptText);
        this._state.streamingPollsLeft = behavior.streamingPolls ?? 1;
        this._state.pendingReply =
          typeof behavior.replyFn === "function"
            ? behavior.replyFn(promptText, this._url, this.submittedPrompts.length)
            : `Reply from ${provider}: ${promptText}`;
        if (behavior.assignThreadUrl) {
          this._state.pendingThreadUrl = behavior.assignThreadUrl(this.submittedPrompts.length, this._url);
        } else if (provider === "claude" && !this._url.includes("/chat/")) {
          this._state.pendingThreadUrl = `https://claude.ai/chat/claude-conv-${this.submittedPrompts.length}`;
        } else if (provider === "chatgpt" && !this._url.includes("/c/")) {
          this._state.pendingThreadUrl = `https://chatgpt.com/c/chatgpt-conv-${this.submittedPrompts.length}`;
        } else if (provider === "aistudio" && this._url.includes("/new_chat")) {
          this._state.pendingThreadUrl = `https://aistudio.google.com/prompts/aistudio-prompt-${this.submittedPrompts.length}`;
        }
        return { ok: true, method: "click" };
      }

      // Inspect DOM script
      if (this._state.authMode === "challenge") {
        return {
          url: this._url,
          title: "Just a moment...",
          hasChallenge: true,
          loginGate: false,
          hasComposer: false,
          isStreaming: false,
          assistantCount: 0,
          latestReply: "",
          turns: [],
          model: null,
        };
      }
      if (this._state.authMode === "login") {
        return {
          url: this._url,
          title: "Sign in",
          hasChallenge: false,
          loginGate: true,
          hasComposer: false,
          isStreaming: false,
          assistantCount: 0,
          latestReply: "",
          turns: [],
          model: null,
        };
      }

      let isStreaming = false;
      if (this._state.pendingReply !== null) {
        if (this._state.streamingPollsLeft > 0) {
          this._state.streamingPollsLeft -= 1;
          isStreaming = true;
        } else {
          this._state.turns.push(this._state.pendingReply);
          if (this._state.pendingThreadUrl) {
            this._url = this._state.pendingThreadUrl;
            this._state.pendingThreadUrl = null;
          }
          this._state.pendingReply = null;
        }
      }

      return {
        url: this._url,
        title: this._title || `${provider} chat`,
        hasChallenge: false,
        loginGate: false,
        hasComposer: true,
        isStreaming,
        assistantCount: this._state.turns.length,
        latestReply: this._state.turns.at(-1) || "",
        turns: [...this._state.turns],
        model: behavior.model || `${provider}-default-model`,
      };
    }
  }

  class MockWebContentsView {
    constructor(opts = {}) {
      this.webPreferences = opts.webPreferences || {};
      this.webContents = new MockWebContents(this.webPreferences);
      this.bounds = null;
      createdViews.push(this);
    }
    setBounds(b) {
      this.bounds = b;
    }
  }

  class MockBrowserWindow extends EventEmitter {
    constructor(opts = {}) {
      super();
      this.opts = opts;
      this.webContents = new MockWebContents(opts.webPreferences || {});
      this._destroyed = false;
      this.shown = Boolean(opts.show);
      this.focused = false;
      this.childViews = new Set();
      this.contentView = supportWebContentsView
        ? {
            addChildView: (v) => this.childViews.add(v),
            removeChildView: (v) => this.childViews.delete(v),
          }
        : null;
      createdWindows.push(this);
    }
    isDestroyed() {
      return this._destroyed;
    }
    show() {
      this.shown = true;
    }
    hide() {
      this.shown = false;
    }
    focus() {
      this.focused = true;
    }
    close() {
      this._destroyed = true;
      this.webContents.close();
      this.emit("closed");
    }
    getContentBounds() {
      return { x: 0, y: 0, width: 1280, height: 860 };
    }
    static getAllWindows() {
      return createdWindows.filter((w) => !w.isDestroyed());
    }
  }

  // Create a mock main Claude Desktop BrowserWindow.
  const mainWindow = new MockBrowserWindow({ show: true, title: "Claude" });
  mainWindow.webContents._url = "https://claude.ai/new";
  mainWindow.webContents._provider = "claude";

  const app = new EventEmitter();

  const electron = {
    app,
    BrowserWindow: MockBrowserWindow,
    ...(supportWebContentsView ? { WebContentsView: MockWebContentsView } : {}),
    session: {
      defaultSession,
      fromPartition: (name) => {
        if (!partitionSessions.has(name)) {
          partitionSessions.set(name, { name });
        }
        return partitionSessions.get(name);
      },
    },
    webContents: {
      getAllWebContents: () => [
        mainWindow.webContents,
        ...createdViews.map((v) => v.webContents),
        ...createdWindows.map((w) => w.webContents),
      ].filter((wc) => !wc.isDestroyed()),
    },
  };

  return { electron, mainWindow, createdViews, createdWindows, defaultSession, partitionSessions };
}

test("HandleStore normalizes @aliases, writes 0600 atomic JSON, bounds history, and serializes per-handle locks", async (t) => {
  const stateDir = mkTmpDir("electron-mcp-store-");
  const projA = mkTmpDir("electron-mcp-proj-fracital-");
  const projB = mkTmpDir("electron-mcp-proj-holywisp-");
  t.after(() => {
    for (const d of [stateDir, projA, projB]) fs.rmSync(d, { recursive: true, force: true });
  });

  assert.deepEqual(normalizeHandle("Fracital"), { handle: "@fracital", slug: "fracital" });
  assert.deepEqual(normalizeHandle("  @holy_wisp  "), { handle: "@holy_wisp", slug: "holy_wisp" });
  assert.throws(() => normalizeHandle("../evil"), /path separators/);
  assert.throws(() => normalizeHandle("@@@"), /empty|letters/);

  const derived = deriveHandleFromProjectDir(projA);
  assert.ok(derived.handle.startsWith("@electron-mcp-proj-fracital-"));

  const store = new HandleStore({ stateDir });
  const bound = store.bind({
    handle: "fracital",
    projectDir: projA,
    ownerConversationId: "conv-owner-1",
    defaultProvider: "chatgpt",
  });
  assert.equal(bound.handle, "@fracital");
  assert.equal(bound.slug, "fracital");
  assert.equal(bound.defaultProvider, "chatgpt");
  assert.equal(bound.ownerConversationId, "conv-owner-1");

  const handleFile = path.join(stateDir, "handles", "fracital.json");
  assert.ok(fs.existsSync(handleFile));
  if (process.platform !== "win32") assert.equal(fs.statSync(handleFile).mode & 0o777, 0o600);

  // Project dir auto-resolution matches nested subdirectory to bound @fracital handle.
  const nested = path.join(projA, "apps", "web");
  fs.mkdirSync(nested, { recursive: true });
  assert.equal(store.resolveHandle({ projectDir: nested }).handle, "@fracital");

  // Thread updates and bounded message log.
  store.updateThread("@fracital", "chatgpt", {
    url: "https://chatgpt.com/c/abc12345",
    conversationId: "abc12345",
    title: "Fracital proxy work",
    model: "gpt-5",
    incrementMessageCount: true,
  });
  for (let i = 0; i < MAX_MESSAGES + 15; i += 1) {
    store.appendMessage("@fracital", {
      provider: "chatgpt",
      sender: "antigravity",
      prompt: `Prompt ${i}`,
      reply: `Reply ${i}`,
      status: "ok",
    });
  }
  const after = store.get("@fracital");
  assert.equal(after.messages.length, MAX_MESSAGES);
  assert.equal(after.messages[0].promptSummary, "Prompt 15");
  assert.equal(after.threads.chatgpt.messageCount, 1);

  // Per-handle mutex: same handle serializes strictly, different handles overlap in parallel.
  const events = [];
  let inFlightA = 0;
  let maxOverlapA = 0;
  let inFlightGlobal = 0;
  let maxGlobalOverlap = 0;

  const task = (handle, label, delayMs) =>
    store.withHandleLock(handle, async () => {
      inFlightGlobal += 1;
      maxGlobalOverlap = Math.max(maxGlobalOverlap, inFlightGlobal);
      if (handle === "@fracital") {
        inFlightA += 1;
        maxOverlapA = Math.max(maxOverlapA, inFlightA);
      }
      events.push(`start:${label}`);
      await new Promise((r) => setTimeout(r, delayMs));
      events.push(`end:${label}`);
      if (handle === "@fracital") inFlightA -= 1;
      inFlightGlobal -= 1;
    });

  await Promise.all([
    task("@fracital", "f1", 35),
    task("@fracital", "f2", 20),
    task("@holywisp", "h1", 35),
  ]);
  assert.equal(maxOverlapA, 1, "same handle must serialize strictly");
  assert.equal(maxGlobalOverlap, 2, "different handles must run in parallel");
  assert.ok(events.indexOf("end:f1") < events.indexOf("start:f2"));

  // Filter list by projectDir, reset single provider, and release.
  store.bind({ handle: "@holywisp", projectDir: projB, defaultProvider: "claude" });
  assert.equal(store.list().length, 2);
  assert.equal(store.list({ projectDir: nested }).length, 1);
  assert.equal(store.list({ projectDir: nested })[0].handle, "@fracital");

  const resetRec = store.reset("@fracital", "chatgpt");
  assert.equal(resetRec.threads.chatgpt.url, null);
  assert.equal(resetRec.threads.chatgpt.messageCount, 0);

  const rel = store.release("@fracital");
  assert.equal(rel.released, true);
  assert.equal(store.get("@fracital"), null);
});

test("electronHost drives Claude, ChatGPT, and AI Studio over authenticated loopback HTTP with persistent tabs", async (t) => {
  const stateDir = mkTmpDir("electron-mcp-host-");
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

  const mock = createMockElectron({
    supportWebContentsView: true,
    behaviorByProvider: {
      claude: { streamingPolls: 1, model: "Opus 5.5" },
      chatgpt: { streamingPolls: 1, model: "gpt-5" },
      aistudio: { streamingPolls: 1, model: "gemini-2.5-pro" },
    },
  });

  const host = createElectronChatHost(mock.electron, {
    stateDir,
    pollIntervalMs: 20,
    settleMs: 50,
  });
  const ep = await host.start();
  t.after(() => host.stop());

  // Verify endpoint.json written with 0600 permissions.
  const epFile = path.join(stateDir, "endpoint.json");
  assert.ok(fs.existsSync(epFile));
  if (process.platform !== "win32") assert.equal(fs.statSync(epFile).mode & 0o777, 0o600);
  assert.equal(ep.host, "127.0.0.1");

  // Unauthenticated request MUST be rejected with 401.
  const unauthStatus = await new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${ep.port}/health`, (res) => {
      res.resume();
      resolve(res.statusCode);
    });
    req.on("error", reject);
  });
  assert.equal(unauthStatus, 401);

  const deps = { stateDir, autoLaunch: false, settleMs: 50 };

  // Bind @fracital and send turns to Claude, ChatGPT, and AI Studio.
  await executeTool("handle_bind", { handle: "@fracital", default_provider: "claude" }, deps);

  const cl1 = await executeTool("chat_send", { handle: "@fracital", message: "hello claude" }, deps);
  assert.equal(cl1.ok, true);
  assert.equal(cl1.provider, "claude");
  assert.equal(cl1.reply, "Reply from claude: hello claude");
  assert.equal(cl1.conversationId, "claude-conv-1");
  assert.equal(cl1.url, "https://claude.ai/chat/claude-conv-1");
  assert.equal(cl1.threadReused, false);
  assert.equal(cl1.messageCount, 1);

  // Second Claude turn reuses the saved thread URL.
  const cl2 = await executeTool("chat_send", { handle: "@fracital", message: "follow up claude" }, deps);
  assert.equal(cl2.ok, true);
  assert.equal(cl2.threadReused, true);
  assert.equal(cl2.conversationId, "claude-conv-1");
  assert.equal(cl2.messageCount, 2);

  // ChatGPT turn opens persistent WebContentsView using persist:claude-integrated-browser session.
  const cg1 = await executeTool(
    "chat_send",
    { handle: "@fracital", provider: "chatgpt", message: "hello chatgpt", show_browser: true },
    deps
  );
  assert.equal(cg1.ok, true);
  assert.equal(cg1.provider, "chatgpt");
  assert.equal(cg1.conversationId, "chatgpt-conv-1");
  assert.equal(cg1.url, "https://chatgpt.com/c/chatgpt-conv-1");
  assert.ok(mock.partitionSessions.has(INTEGRATED_BROWSER_PARTITION));
  assert.ok(mock.mainWindow.childViews.size >= 2, "expected tab bar + active WebContentsView docked in mainWindow");

  // AI Studio turn captures promptId and persists thread.
  const ai1 = await executeTool(
    "chat_send",
    { handle: "@fracital", provider: "aistudio", message: "hello gemini" },
    deps
  );
  assert.equal(ai1.ok, true);
  assert.equal(ai1.provider, "aistudio");
  assert.equal(ai1.promptId, "aistudio-prompt-1");
  assert.equal(ai1.url, "https://aistudio.google.com/prompts/aistudio-prompt-1");

  // chat_read returns persisted messages + live turns.
  const readRes = await executeTool("chat_read", { handle: "@fracital", provider: "claude", limit: 10 }, deps);
  assert.equal(readRes.ok, true);
  assert.equal(readRes.messages.length, 2);
  assert.equal(readRes.live.ok, true);
  assert.equal(readRes.live.turns.length, 2);

  // chat_open focuses and surfaces the AI Studio tab.
  const openRes = await executeTool("chat_open", { handle: "@fracital", provider: "aistudio" }, deps);
  assert.equal(openRes.ok, true);
  assert.equal(openRes.surfaced, true);

  // electron_status reports daemon, tabs, and handle metadata.
  const st = await executeTool("electron_status", {}, deps);
  assert.equal(st.daemonRunning, true);
  assert.equal(st.daemon.hostMode, "web-contents-view");
  assert.equal(st.daemon.tabsCount, 3);
  assert.equal(st.handlesCount, 1);

  // handle_reset closes only chatgpt tab and clears its saved thread.
  const resetRes = await executeTool("handle_reset", { handle: "@fracital", provider: "chatgpt" }, deps);
  assert.equal(resetRes.ok, true);
  assert.deepEqual(resetRes.tabsClosed, ["@fracital:chatgpt"]);
  assert.equal(resetRes.record.threads.chatgpt.url, null);
  assert.equal(resetRes.record.threads.claude.conversationId, "claude-conv-1");

  // handle_release deletes handle and closes remaining tabs.
  const relRes = await executeTool("handle_release", { handle: "@fracital" }, deps);
  assert.equal(relRes.ok, true);
  assert.equal(relRes.released, true);
  assert.equal(relRes.tabsClosed.length, 2);
});

test("electronHost detects login and anti-bot challenges, surfaces tab visibly, and returns auth_required without hanging", async (t) => {
  const stateDir = mkTmpDir("electron-mcp-auth-");
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

  const mock = createMockElectron({
    supportWebContentsView: false, // also exercises BrowserWindow fallback mode!
    behaviorByProvider: {
      chatgpt: { redirectUrl: "https://auth.openai.com/u/login", authMode: "login", title: "Log in" },
      aistudio: { authMode: "challenge", title: "Just a moment..." },
    },
  });

  const host = createElectronChatHost(mock.electron, {
    stateDir,
    pollIntervalMs: 20,
    settleMs: 50,
  });
  await host.start();
  t.after(() => host.stop());

  const deps = { stateDir, autoLaunch: false, settleMs: 50 };

  const loginRes = await executeTool(
    "chat_send",
    { handle: "@vibeos", provider: "chatgpt", message: "test login gate" },
    deps
  );
  assert.equal(loginRes.ok, false);
  assert.equal(loginRes.status, "auth_required");
  assert.equal(loginRes.reason, "login_required");
  const cgWin = mock.createdWindows.find((w) => w.webContents.getURL().includes("auth.openai.com"));
  assert.ok(cgWin, "fallback BrowserWindow should be created");
  assert.equal(cgWin.shown, true, "tab window must be surfaced visibly for manual sign-in");
  assert.equal(cgWin.focused, true);

  const challengeRes = await executeTool(
    "chat_send",
    { handle: "@vibeos", provider: "aistudio", message: "test challenge" },
    deps
  );
  assert.equal(challengeRes.ok, false);
  assert.equal(challengeRes.status, "auth_required");
  assert.equal(challengeRes.reason, "challenge_required");

  // Helper unit checks for URL extraction & auth detection.
  assert.equal(extractThreadId("claude", "https://claude.ai/chat/12345678-abcd"), "12345678-abcd");
  assert.equal(extractThreadId("chatgpt", "https://chatgpt.com/c/99999999-beef"), "99999999-beef");
  assert.equal(extractThreadId("aistudio", "https://aistudio.google.com/prompts/1AbCdEfGh"), "1AbCdEfGh");
  assert.equal(extractThreadId("aistudio", "https://aistudio.google.com/prompts/new_chat"), null);
  assert.equal(detectAuthOrChallengeFromUrl("chatgpt", "https://chatgpt.com/cdn-cgi/challenge-platform/x").reason, "challenge_required");
});

test("MCP JSON-RPC 2.0 stdio subprocess outputs only valid JSON-RPC frames and drives live control loop", async (t) => {
  const stateDir = mkTmpDir("electron-mcp-stdio-");
  t.after(() => fs.rmSync(stateDir, { recursive: true, force: true }));

  const mock = createMockElectron({
    supportWebContentsView: true,
    behaviorByProvider: {
      claude: { streamingPolls: 1 },
    },
  });
  const host = createElectronChatHost(mock.electron, {
    stateDir,
    pollIntervalMs: 15,
    settleMs: 40,
  });
  await host.start();
  t.after(() => host.stop());

  const child = spawn(process.execPath, [ELECTRON_CHAT_MCP_SCRIPT_PATH], {
    env: {
      ...process.env,
      ELECTRON_CHAT_MCP_STATE_DIR: stateDir,
    },
    stdio: ["pipe", "pipe", "pipe"],
  });
  t.after(() => {
    try {
      child.kill();
    } catch {}
  });

  const pending = new Map();
  let stdoutBuf = "";
  const rawLines = [];
  child.stdout.on("data", (chunk) => {
    stdoutBuf += chunk.toString("utf8");
    let idx;
    while ((idx = stdoutBuf.indexOf("\n")) !== -1) {
      const line = stdoutBuf.slice(0, idx).trim();
      stdoutBuf = stdoutBuf.slice(idx + 1);
      if (!line) continue;
      rawLines.push(line);
      const parsed = JSON.parse(line);
      if (parsed.id !== undefined && pending.has(parsed.id)) {
        const resolve = pending.get(parsed.id);
        pending.delete(parsed.id);
        resolve(parsed);
      }
    }
  });

  let nextId = 1;
  const rpc = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      const timer = setTimeout(() => reject(new Error(`RPC timeout for ${method}`)), 5000);
      pending.set(id, (msg) => {
        clearTimeout(timer);
        resolve(msg);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    });

  const init = await rpc("initialize", {});
  assert.equal(init.result.serverInfo.name, "electron-chat");

  const list = await rpc("tools/list", {});
  assert.deepEqual(
    list.result.tools.map((tool) => tool.name),
    ELECTRON_CHAT_TOOLS.map((tool) => tool.name)
  );

  const bindResp = await rpc("tools/call", {
    name: "handle_bind",
    arguments: { handle: "@infra", default_provider: "claude" },
  });
  assert.equal(bindResp.result.isError, false);
  assert.equal(JSON.parse(bindResp.result.content[0].text).handle, "@infra");

  const sendResp = await rpc("tools/call", {
    name: "chat_send",
    arguments: { handle: "@infra", message: "ping from stdio" },
  });
  assert.equal(sendResp.result.isError, false);
  const sendData = JSON.parse(sendResp.result.content[0].text);
  assert.equal(sendData.ok, true);
  assert.equal(sendData.reply, "Reply from claude: ping from stdio");

  const statusResp = await rpc("tools/call", { name: "electron_status", arguments: {} });
  const statusData = JSON.parse(statusResp.result.content[0].text);
  assert.equal(statusData.daemonRunning, true);
  assert.equal(statusData.handlesCount, 1);

  assert.equal(rawLines.length, 5, "every stdout line must be a JSON-RPC response with zero noise");
});

test("registerElectronChatMcp installs unified electron-chat, removes legacy servers, and syncClaudeRuntimeFiles installs electronHost.js", async (t) => {
  const tmpHome = mkTmpDir("electron-mcp-reg-");
  const tmpPatchDir = mkTmpDir("electron-mcp-patchdir-");
  t.after(() => {
    for (const d of [tmpHome, tmpPatchDir]) fs.rmSync(d, { recursive: true, force: true });
  });

  const agyPath = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
  const claudePath = path.join(tmpHome, ".config", "Claude", "claude_desktop_config.json");
  fs.mkdirSync(path.dirname(agyPath), { recursive: true });
  fs.mkdirSync(path.dirname(claudePath), { recursive: true });

  fs.writeFileSync(
    agyPath,
    JSON.stringify({
      mcpServers: {
        "ida-pro-mcp": { url: "http://127.0.0.1:13337/mcp" },
        "agentic-bridge": { command: "node", args: ["/old/mcpBridge.mjs"] },
        "chat-on-steroids": { command: "node", args: ["/old/cos.mjs"] },
      },
    })
  );
  fs.writeFileSync(
    claudePath,
    JSON.stringify({
      coworkUserFilesPath: "/home/dev/Claude",
      mcpServers: {
        "stomp-mcp": { command: "node", args: ["/opt/stomp.mjs"] },
        "agentic-bridge": { command: "node", args: ["/old/mcpBridge.mjs"] },
        "chat-on-steroids": { command: "node", args: ["/old/cos.mjs"] },
      },
    })
  );

  const reg1 = registerElectronChatMcp({ homeDir: tmpHome });
  assert.equal(reg1.serverName, ELECTRON_CHAT_SERVER_NAME);
  assert.equal(reg1.results.length, 2);
  assert.equal(reg1.results.every((r) => r.updated), true);

  const agyJson = JSON.parse(fs.readFileSync(agyPath, "utf8"));
  assert.ok(agyJson.mcpServers["ida-pro-mcp"], "unrelated servers must be preserved");
  assert.equal("agentic-bridge" in agyJson.mcpServers, false);
  assert.equal("chat-on-steroids" in agyJson.mcpServers, false);
  assert.deepEqual(agyJson.mcpServers["electron-chat"].args, [ELECTRON_CHAT_MCP_SCRIPT_PATH]);

  const claudeJson = JSON.parse(fs.readFileSync(claudePath, "utf8"));
  assert.equal(claudeJson.coworkUserFilesPath, "/home/dev/Claude");
  assert.ok(claudeJson.mcpServers["stomp-mcp"]);
  assert.equal("agentic-bridge" in claudeJson.mcpServers, false);
  assert.equal("chat-on-steroids" in claudeJson.mcpServers, false);
  assert.deepEqual(claudeJson.mcpServers["electron-chat"].args, [ELECTRON_CHAT_MCP_SCRIPT_PATH]);

  // Second registration is a clean no-op.
  const reg2 = registerElectronChatMcp({ homeDir: tmpHome });
  assert.equal(reg2.results.every((r) => !r.updated), true);

  // Runtime sync installs electronHost.js and claudeCustomPatches loads it cleanly.
  const syncRes = syncClaudeRuntimeFiles(tmpPatchDir);
  assert.ok(fs.existsSync(path.join(tmpPatchDir, "electronHost.js")));
  assert.ok(syncRes.updated.some((p) => p.endsWith("electronHost.js")));
  const loadedHost = loadElectronChatHostModule({ patchDir: tmpPatchDir });
  assert.equal(typeof loadedHost?.attachElectronChatHost, "function");

  // Display selection picks a non-blocked X11 display or falls back to Xvfb.
  const picked = selectDisplayForElectronLaunch({
    display: ":11",
    skipSocketCheck: true,
    discoverDisplaysFn: () => [":11", ":10"],
    inspectDisplayFn: ({ display }) => ({ status: "no-running-instance", targetDisplay: display, processes: [], windows: [], unverifiedDisplays: [] }),
    planLaunchFn: ({ inspection, executable }) => ({ action: "normal", blocked: false, executable, args: [], diagnosis: inspection }),
  });
  assert.equal(picked.display, ":11");
  assert.equal(picked.plan.blocked, false);

  // Antigravity bridge tools remain functional.
  const agyResp = await handleRpcMessage(
    {
      jsonrpc: "2.0",
      id: 99,
      method: "tools/call",
      params: { name: "antigravity_send", arguments: { conversation_id: "c-1", message: "hi", from: "electron-chat" } },
    },
    {
      agyAgentsBin: "/fake/agy-agents",
      execFn: async (bin, args) => {
        assert.equal(bin, "/fake/agy-agents");
        assert.equal(args[0], "send");
        assert.equal(args[1], "c-1");
        assert.match(args[2], /\[Bridge from electron-chat\] hi/);
        return { stdout: "ok", stderr: "" };
      },
    }
  );
  assert.equal(agyResp.result.isError, false);
  assert.equal(JSON.parse(agyResp.result.content[0].text).delivered, true);
});
