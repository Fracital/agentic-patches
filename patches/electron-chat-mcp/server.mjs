#!/usr/bin/env node
/**
 * Unified Electron-backed MCP server (JSON-RPC 2.0 over stdio).
 *
 * Drives Claude Desktop's live claude.ai frontend plus ChatGPT and Google AI Studio
 * inside Claude Desktop's integrated Electron browser (WebContentsView), organized
 * by persistent per-thread / per-project @alias handles.
 *
 * Also retains lightweight local Antigravity conversation bridge tools (agy-agents).
 * Never writes non-JSONRPC output to stdout.
 */
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  discoverClaudeX11Displays,
  inspectClaudeDesktopDisplay,
  planClaudeDesktopLaunch,
} from "../claude/desktopLaunch.mjs";
import {
  DEFAULT_PROVIDER,
  HandleStore,
  VALID_PROVIDERS,
  normalizeHandle,
  normalizeProvider,
  resolveElectronMcpStateDir,
} from "./handleStore.mjs";

export const SERVER_INFO = {
  name: "electron-chat",
  version: "1.0.0",
};

export const PROTOCOL_VERSION = "2024-11-05";

const DEFAULT_CLAUDE_BIN = "/usr/lib/claude-desktop/claude";
const DEFAULT_LAUNCH_TIMEOUT_MS = 25000;
const DEFAULT_CHAT_TIMEOUT_MS = 120000;

export const ELECTRON_CHAT_TOOLS = [
  {
    name: "handle_bind",
    description:
      "Create or update a persistent @alias handle (e.g. @fracital, @holywisp) bound to a project directory, owner conversation ID, and default provider (claude, chatgpt, aistudio).",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Handle alias (e.g. @fracital or fracital). Optional if project_dir is given.",
        },
        project_dir: {
          type: "string",
          description: "Optional project directory path associated with this handle.",
        },
        owner_conversation_id: {
          type: "string",
          description: "Optional owner Antigravity/agent conversation UUID.",
        },
        default_provider: {
          type: "string",
          enum: ["claude", "chatgpt", "aistudio"],
          description: "Default chat provider for this handle (default: claude).",
        },
      },
    },
  },
  {
    name: "handle_list",
    description:
      "List all registered @alias handles and their persistent thread bindings, optionally filtered by project_dir.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: {
          type: "string",
          description: "Optional project directory filter.",
        },
      },
    },
  },
  {
    name: "handle_inspect",
    description:
      "Inspect a single @alias handle, its persistent Claude/ChatGPT/AI Studio thread bindings, and recent message summary count.",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Handle alias (e.g. @fracital).",
        },
      },
      required: ["handle"],
    },
  },
  {
    name: "handle_reset",
    description:
      "Clear saved thread binding(s) and close corresponding Electron browser tab(s) for a handle while keeping the handle registered.",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Handle alias (e.g. @fracital).",
        },
        provider: {
          type: "string",
          enum: ["claude", "chatgpt", "aistudio", "all"],
          description: "Provider thread to reset, or all (default: all).",
        },
      },
      required: ["handle"],
    },
  },
  {
    name: "handle_release",
    description:
      "Delete a @alias handle record from disk and close its Electron browser tabs.",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Handle alias to release (e.g. @fracital).",
        },
      },
      required: ["handle"],
    },
  },
  {
    name: "chat_send",
    description:
      "Send a message to a handle's dedicated persistent thread in Claude Desktop (claude.ai) or Claude's integrated Electron browser (ChatGPT / Google AI Studio).",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Target @alias handle (e.g. @fracital). Optional if project_dir is provided.",
        },
        project_dir: {
          type: "string",
          description: "Optional project directory used to resolve or bind a handle automatically.",
        },
        message: {
          type: "string",
          description: "Prompt text to send.",
        },
        provider: {
          type: "string",
          enum: ["claude", "chatgpt", "aistudio"],
          description: "Provider to route to (defaults to handle's default_provider).",
        },
        model: {
          type: "string",
          description: "Optional model label hint.",
        },
        new_thread: {
          type: "boolean",
          description: "If true, starts a fresh conversation instead of resuming the handle's saved thread URL.",
        },
        timeout_ms: {
          type: "integer",
          description: "Optional response timeout in milliseconds (default 120000).",
        },
        show_browser: {
          type: "boolean",
          description: "If true, surfaces the Electron browser tab visibly while sending.",
        },
        sender: {
          type: "string",
          description: "Optional sender label recorded in the handle's message log.",
        },
      },
      required: ["message"],
    },
  },
  {
    name: "chat_read",
    description:
      "Read persisted handle message history and optionally live visible turns from the Electron tab for a handle.",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Target @alias handle (e.g. @fracital).",
        },
        provider: {
          type: "string",
          enum: ["claude", "chatgpt", "aistudio"],
          description: "Optional provider filter.",
        },
        limit: {
          type: "integer",
          description: "Maximum number of messages/turns to return (default 20).",
        },
        live: {
          type: "boolean",
          description: "If true, also query live turns from the Electron browser tab (default true when provider is specified).",
        },
      },
      required: ["handle"],
    },
  },
  {
    name: "chat_open",
    description:
      "Focus and visibly display Claude Desktop or its integrated Electron browser tab for a handle and provider (e.g. to inspect a thread or complete login).",
    inputSchema: {
      type: "object",
      properties: {
        handle: {
          type: "string",
          description: "Target @alias handle (e.g. @fracital).",
        },
        provider: {
          type: "string",
          enum: ["claude", "chatgpt", "aistudio"],
          description: "Provider tab to focus (defaults to handle's default_provider).",
        },
      },
      required: ["handle"],
    },
  },
  {
    name: "electron_status",
    description:
      "Inspect the Electron host daemon, Claude Desktop frontend, integrated browser tabs, active handles, and auth states.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "antigravity_list",
    description: "List active Antigravity agent conversations across projects on this host via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "antigravity_send",
    description: "Send a live message from Claude Desktop or another agent into an Antigravity conversation via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: { type: "string", description: "Target Antigravity conversation UUID." },
        message: { type: "string", description: "Message text to deliver." },
        from: { type: "string", description: "Optional sender label (default: claude-desktop)." },
      },
      required: ["conversation_id", "message"],
    },
  },
  {
    name: "antigravity_inspect",
    description: "Inspect the live state and recent activity of an Antigravity conversation via agy-agents.",
    inputSchema: {
      type: "object",
      properties: {
        conversation_id: { type: "string", description: "Target Antigravity conversation UUID." },
      },
      required: ["conversation_id"],
    },
  },
];

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function findExecutable(name, fallbacks = []) {
  const pathDirs = (process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of [...pathDirs, ...fallbacks]) {
    const candidate = path.join(dir, name);
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return candidate;
    } catch {}
  }
  return null;
}

function runExecFile(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(
      bin,
      args,
      {
        encoding: "utf8",
        timeout: opts.timeoutMs || 30000,
        maxBuffer: 4 * 1024 * 1024,
        env: opts.env || process.env,
      },
      (err, stdout, stderr) => {
        if (err) {
          const detail = (stderr || stdout || err.message || String(err)).trim();
          reject(new Error(`${path.basename(bin)} failed: ${detail}`));
          return;
        }
        resolve({ stdout: String(stdout || ""), stderr: String(stderr || "") });
      }
    );
  });
}

function readEndpointFile(stateDir) {
  const endpointPath = path.join(stateDir, "endpoint.json");
  if (!fs.existsSync(endpointPath)) return null;
  try {
    const parsed = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
    if (
      parsed &&
      typeof parsed.port === "number" &&
      parsed.port > 0 &&
      typeof parsed.token === "string" &&
      parsed.token.length >= 16
    ) {
      return {
        ...parsed,
        host: parsed.host || "127.0.0.1",
        url: parsed.url || `http://${parsed.host || "127.0.0.1"}:${parsed.port}`,
        endpointPath,
      };
    }
  } catch {}
  return null;
}

function httpJsonRequest({ host = "127.0.0.1", port, method = "GET", pathname = "/", token, body, timeoutMs = 15000 }) {
  return new Promise((resolve, reject) => {
    const payload = body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
    const req = http.request(
      {
        host,
        port,
        method,
        path: pathname,
        timeout: timeoutMs,
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: "application/json",
          ...(payload
            ? {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Length": payload.length,
              }
            : {}),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = raw ? JSON.parse(raw) : {};
          } catch {
            parsed = { ok: false, raw };
          }
          resolve({ statusCode: res.statusCode || 0, data: parsed });
        });
      }
    );
    req.on("timeout", () => {
      req.destroy(new Error(`Control API request timed out after ${timeoutMs}ms (${method} ${pathname})`));
    });
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function probeEndpoint(ep, requestFn = httpJsonRequest) {
  if (!ep) return null;
  try {
    const res = await requestFn({
      host: ep.host || "127.0.0.1",
      port: ep.port,
      method: "GET",
      pathname: "/health",
      token: ep.token,
      timeoutMs: 2500,
    });
    if (res.statusCode === 200 && res.data && res.data.ok) {
      return { endpoint: ep, health: res.data };
    }
  } catch {}
  return null;
}

/** Pick the best X11 display for Claude Desktop, falling back to Xvfb when headless. */
export function selectDisplayForElectronLaunch(opts = {}) {
  const discoverFn = opts.discoverDisplaysFn || discoverClaudeX11Displays;
  const inspectFn = opts.inspectDisplayFn || inspectClaudeDesktopDisplay;
  const planFn = opts.planLaunchFn || planClaudeDesktopLaunch;
  const envDisplay = opts.display !== undefined ? opts.display : process.env.DISPLAY;

  const discovered = discoverFn({ display: envDisplay });
  const candidates = [...new Set([envDisplay, ":11", ":10", ...discovered].filter(Boolean))];
  const existingSockets = [];
  for (const disp of candidates) {
    const m = /^:(\d+)/.exec(String(disp).trim());
    if (!m) continue;
    const socketPath = `/tmp/.X11-unix/X${m[1]}`;
    if (opts.skipSocketCheck || fs.existsSync(socketPath)) {
      existingSockets.push(`:${m[1]}`);
    }
  }

  for (const disp of existingSockets) {
    const inspection = inspectFn({ display: disp });
    const plan = planFn({
      inspection,
      executable: opts.claudeDesktopBin || DEFAULT_CLAUDE_BIN,
    });
    if (!plan.blocked) {
      return { display: disp, plan, xvfb: false };
    }
  }

  if (existingSockets.length > 0) {
    const first = existingSockets[0];
    const inspection = inspectFn({ display: first });
    const plan = planFn({
      inspection,
      executable: opts.claudeDesktopBin || DEFAULT_CLAUDE_BIN,
    });
    return { display: first, plan, xvfb: false };
  }

  // Headless fallback: check if Xvfb is installed.
  const xvfbBin = opts.xvfbBin !== undefined ? opts.xvfbBin : findExecutable("Xvfb", ["/usr/bin"]);
  if (xvfbBin) {
    let chosenNum = 99;
    while (chosenNum < 140 && fs.existsSync(`/tmp/.X11-unix/X${chosenNum}`)) {
      chosenNum += 1;
    }
    return {
      display: `:${chosenNum}`,
      plan: {
        action: "normal",
        blocked: false,
        executable: opts.claudeDesktopBin || DEFAULT_CLAUDE_BIN,
        args: [],
      },
      xvfb: true,
      xvfbBin,
    };
  }

  return {
    display: envDisplay || null,
    plan: {
      action: "blocked",
      blocked: true,
      executable: opts.claudeDesktopBin || DEFAULT_CLAUDE_BIN,
      reason: "No active X11 display (:11/:10) and Xvfb is not available",
    },
    xvfb: false,
  };
}

async function ensureElectronEndpoint(stateDir, deps = {}) {
  const requestFn = deps.httpRequestFn || httpJsonRequest;
  const existing = readEndpointFile(stateDir);
  const alive = await probeEndpoint(existing, requestFn);
  if (alive) {
    return alive;
  }

  if (deps.autoLaunch === false) {
    throw new Error(
      `Electron chat host is not running (no live endpoint in ${path.join(stateDir, "endpoint.json")}). Start Claude Desktop or enable autoLaunch.`
    );
  }

  const launchFn = deps.launchElectronFn || defaultLaunchElectron;
  await launchFn({
    stateDir,
    claudeDesktopBin: deps.claudeDesktopBin || process.env.CLAUDE_DESKTOP_BIN || DEFAULT_CLAUDE_BIN,
    display: deps.display,
  });

  const launchTimeoutMs = Math.max(1000, Number(deps.launchTimeoutMs) || DEFAULT_LAUNCH_TIMEOUT_MS);
  const deadline = Date.now() + launchTimeoutMs;
  while (Date.now() < deadline) {
    const ep = readEndpointFile(stateDir);
    const ready = await probeEndpoint(ep, requestFn);
    if (ready) {
      return ready;
    }
    await sleep(300);
  }

  throw new Error(
    `Timed out after ${launchTimeoutMs}ms waiting for Claude Desktop Electron host endpoint at ${path.join(stateDir, "endpoint.json")}. Ensure Claude Desktop is patched with electronHost.js.`
  );
}

async function defaultLaunchElectron({ stateDir, claudeDesktopBin, display }) {
  if (!fs.existsSync(claudeDesktopBin)) {
    throw new Error(`Claude Desktop binary not found at ${claudeDesktopBin}`);
  }
  const selection = selectDisplayForElectronLaunch({ claudeDesktopBin, display });
  if (selection.plan?.blocked) {
    throw new Error(selection.plan.reason || "Claude Desktop launch blocked by display preflight");
  }

  if (selection.xvfb && selection.xvfbBin) {
    const xvfbChild = spawn(
      selection.xvfbBin,
      [selection.display, "-screen", "0", "1280x860x24", "-nolisten", "tcp"],
      {
        stdio: "ignore",
        detached: true,
      }
    );
    xvfbChild.unref();
    await sleep(400);
  }

  const env = {
    ...process.env,
    ...(selection.display ? { DISPLAY: selection.display } : {}),
    ELECTRON_CHAT_MCP_STATE_DIR: stateDir,
  };
  const child = spawn(selection.plan.executable || claudeDesktopBin, selection.plan.args || [], {
    env,
    stdio: "ignore",
    detached: true,
  });
  child.unref();
}

function summarizeHandleRecord(rec) {
  return {
    handle: rec.handle,
    slug: rec.slug,
    projectDir: rec.projectDir,
    ownerConversationId: rec.ownerConversationId,
    defaultProvider: rec.defaultProvider,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
    threads: rec.threads,
    messageCount: Array.isArray(rec.messages) ? rec.messages.length : 0,
  };
}

/** Execute one unified Electron Chat MCP tool call. */
export async function executeTool(name, args = {}, deps = {}) {
  const homeDir = deps.homeDir || os.homedir();
  const stateDir =
    deps.stateDir ||
    resolveElectronMcpStateDir(deps.homeDir ? { homeDir: deps.homeDir } : {});
  const store = deps.handleStore || new HandleStore({ stateDir, homeDir });
  const requestFn = deps.httpRequestFn || httpJsonRequest;
  const rawExecFn = deps.execFn || runExecFile;
  const execFn = (bin, execArgs, execOpts) => {
    if (/\.mjs$/i.test(String(bin || ""))) {
      return rawExecFn(process.execPath, [bin, ...(execArgs || [])], execOpts);
    }
    if (process.platform === "win32" && /\.(?:cmd|bat)$/i.test(String(bin || ""))) {
      return rawExecFn(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", bin, ...(execArgs || [])], execOpts);
    }
    return rawExecFn(bin, execArgs, execOpts);
  };
  const winLocalApp = process.env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
  const agyAgentsBin =
    deps.agyAgentsBin !== undefined
      ? deps.agyAgentsBin
      : process.platform === "win32"
        ? (findExecutable("agy-agents.mjs", [
            path.join(winLocalApp, "antigravity-patch"),
            path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "antigravity"),
          ]) ||
          findExecutable("agy-agents.cmd", [
            path.join(winLocalApp, "agentic-patches", "bin"),
            path.join(winLocalApp, "antigravity-patch"),
          ]))
        : findExecutable("agy-agents", [
            path.join(homeDir, "bin"),
            path.join(homeDir, ".local", "bin"),
            path.join(homeDir, ".local", "share", "antigravity-patch"),
          ]);

  if (name === "handle_bind") {
    const bound = store.bind({
      handle: args.handle,
      projectDir: args.project_dir,
      ownerConversationId: args.owner_conversation_id,
      defaultProvider: args.default_provider,
    });
    return {
      ok: true,
      handle: bound.handle,
      record: summarizeHandleRecord(bound),
    };
  }

  if (name === "handle_list") {
    const items = store.list({ projectDir: args.project_dir });
    return {
      ok: true,
      count: items.length,
      handles: items.map(summarizeHandleRecord),
    };
  }

  if (name === "handle_inspect") {
    if (!args.handle) throw new Error("handle is required");
    const { handle } = normalizeHandle(args.handle);
    const rec = store.get(handle);
    if (!rec) {
      return {
        ok: false,
        exists: false,
        handle,
        message: `Handle ${handle} is not registered. Use handle_bind or chat_send to create it.`,
      };
    }
    return {
      ok: true,
      exists: true,
      record: summarizeHandleRecord(rec),
      recentMessages: rec.messages.slice(-10),
    };
  }

  if (name === "handle_reset") {
    if (!args.handle) throw new Error("handle is required");
    const { handle } = normalizeHandle(args.handle);
    const targetProvider = args.provider ? String(args.provider).trim().toLowerCase() : "all";
    if (targetProvider !== "all" && !VALID_PROVIDERS.includes(targetProvider)) {
      throw new Error(`Unsupported provider "${args.provider}". Expected one of: ${VALID_PROVIDERS.join(", ")}, all`);
    }
    return store.withHandleLock(handle, async () => {
      const updated = store.reset(handle, targetProvider);
      let tabsClosed = [];
      const existingEp = readEndpointFile(stateDir);
      const alive = await probeEndpoint(existingEp, requestFn);
      if (alive) {
        try {
          const resp = await requestFn({
            host: alive.endpoint.host,
            port: alive.endpoint.port,
            method: "POST",
            pathname: "/tab/close",
            token: alive.endpoint.token,
            body: { handle, provider: targetProvider },
            timeoutMs: 5000,
          });
          if (Array.isArray(resp.data?.closed)) {
            tabsClosed = resp.data.closed;
          }
        } catch {}
      }
      return {
        ok: true,
        handle: updated.handle,
        resetProvider: targetProvider,
        tabsClosed,
        record: summarizeHandleRecord(updated),
      };
    });
  }

  if (name === "handle_release") {
    if (!args.handle) throw new Error("handle is required");
    const { handle } = normalizeHandle(args.handle);
    return store.withHandleLock(handle, async () => {
      const res = store.release(handle);
      let tabsClosed = [];
      const existingEp = readEndpointFile(stateDir);
      const alive = await probeEndpoint(existingEp, requestFn);
      if (alive) {
        try {
          const resp = await requestFn({
            host: alive.endpoint.host,
            port: alive.endpoint.port,
            method: "POST",
            pathname: "/tab/close",
            token: alive.endpoint.token,
            body: { handle, provider: "all" },
            timeoutMs: 5000,
          });
          if (Array.isArray(resp.data?.closed)) {
            tabsClosed = resp.data.closed;
          }
        } catch {}
      }
      return {
        ok: true,
        ...res,
        tabsClosed,
      };
    });
  }

  if (name === "chat_send") {
    const message = String(args.message || "").trim();
    if (!message) throw new Error("message is required");

    const resolved = store.resolveHandle({
      handle: args.handle,
      projectDir: args.project_dir,
    });
    const handle = resolved.handle;

    return store.withHandleLock(handle, async () => {
      const rec = store.ensure(handle, {
        projectDir: args.project_dir,
        defaultProvider: args.provider || DEFAULT_PROVIDER,
      });
      const provider = normalizeProvider(args.provider, rec.defaultProvider || DEFAULT_PROVIDER);
      const newThread = args.new_thread === true;
      const priorThread = rec.threads[provider];
      const threadUrl = !newThread && priorThread?.url ? priorThread.url : null;
      const timeoutMs = Math.max(1000, Math.min(600000, Number(args.timeout_ms) || DEFAULT_CHAT_TIMEOUT_MS));
      const sender = typeof args.sender === "string" && args.sender.trim() ? args.sender.trim() : "agent";

      const { endpoint } = await ensureElectronEndpoint(stateDir, deps);
      const httpRes = await requestFn({
        host: endpoint.host,
        port: endpoint.port,
        method: "POST",
        pathname: "/chat/send",
        token: endpoint.token,
        body: {
          handle,
          provider,
          message,
          threadUrl,
          model: args.model || priorThread?.model || null,
          newThread,
          timeoutMs,
          showBrowser: args.show_browser === true,
          ...(deps.settleMs ? { settleMs: deps.settleMs } : {}),
        },
        timeoutMs: timeoutMs + 15000,
      });

      if (httpRes.statusCode !== 200) {
        throw new Error(httpRes.data?.error || `Electron control API returned HTTP ${httpRes.statusCode}`);
      }

      const payload = httpRes.data || {};
      if (payload.status === "auth_required") {
        store.appendMessage(handle, {
          provider,
          sender,
          prompt: message,
          reply: payload.message || "Authentication required",
          status: "auth_required",
          url: payload.url || threadUrl || null,
        });
        return {
          ok: false,
          status: "auth_required",
          reason: payload.reason || "login_required",
          handle,
          provider,
          url: payload.url || null,
          title: payload.title || null,
          message: payload.message || `${provider} requires authentication in the visible Electron browser tab.`,
        };
      }

      if (!payload.ok) {
        store.appendMessage(handle, {
          provider,
          sender,
          prompt: message,
          reply: payload.message || payload.error || "Send failed",
          status: payload.status || "error",
          url: payload.url || threadUrl || null,
        });
        return {
          ok: false,
          status: payload.status || "error",
          handle,
          provider,
          url: payload.url || threadUrl || null,
          message: payload.message || payload.error || "Chat send failed",
        };
      }

      const updated = store.updateThread(handle, provider, {
        url: payload.url || threadUrl || null,
        title: payload.title || priorThread?.title || null,
        model: payload.model || args.model || priorThread?.model || null,
        ...(provider === "aistudio"
          ? { promptId: payload.promptId || priorThread?.promptId || null }
          : { conversationId: payload.conversationId || priorThread?.conversationId || null }),
        incrementMessageCount: true,
      });
      store.appendMessage(handle, {
        provider,
        sender,
        prompt: message,
        reply: payload.reply || "",
        status: payload.status || "ok",
        url: payload.url || threadUrl || null,
      });

      const savedThread = updated.threads[provider];
      return {
        ok: true,
        status: payload.status || "ok",
        handle,
        provider,
        reply: payload.reply || "",
        url: savedThread.url,
        ...(provider === "aistudio"
          ? { promptId: savedThread.promptId }
          : { conversationId: savedThread.conversationId }),
        title: savedThread.title,
        model: savedThread.model,
        threadReused: Boolean(threadUrl),
        messageCount: savedThread.messageCount,
        durationMs: payload.durationMs ?? null,
      };
    });
  }

  if (name === "chat_read") {
    if (!args.handle) throw new Error("handle is required");
    const { handle } = normalizeHandle(args.handle);
    const provider = args.provider ? normalizeProvider(args.provider) : null;
    const limit = Math.max(1, Math.min(100, Math.floor(Number(args.limit) || 20)));
    const history = store.readMessages(handle, { provider, limit });
    if (!history) {
      return {
        ok: false,
        exists: false,
        handle,
        message: `Handle ${handle} is not registered.`,
      };
    }

    let live = null;
    const wantLive = args.live === true || (args.live !== false && Boolean(provider));
    if (wantLive) {
      const targetProvider = provider || history.defaultProvider || DEFAULT_PROVIDER;
      const existingEp = readEndpointFile(stateDir);
      const alive = await probeEndpoint(existingEp, requestFn);
      if (alive) {
        try {
          const threadUrl = history.threads[targetProvider]?.url || null;
          const resp = await requestFn({
            host: alive.endpoint.host,
            port: alive.endpoint.port,
            method: "POST",
            pathname: "/chat/read",
            token: alive.endpoint.token,
            body: { handle, provider: targetProvider, threadUrl, limit },
            timeoutMs: 20000,
          });
          if (resp.statusCode === 200) {
            live = resp.data;
          }
        } catch (err) {
          live = { ok: false, error: err?.message || String(err) };
        }
      }
    }

    return {
      ok: true,
      ...history,
      ...(live ? { live } : {}),
    };
  }

  if (name === "chat_open") {
    if (!args.handle) throw new Error("handle is required");
    const { handle } = normalizeHandle(args.handle);
    return store.withHandleLock(handle, async () => {
      const rec = store.ensure(handle);
      const provider = normalizeProvider(args.provider, rec.defaultProvider || DEFAULT_PROVIDER);
      const threadUrl = rec.threads[provider]?.url || null;
      const { endpoint } = await ensureElectronEndpoint(stateDir, deps);
      const resp = await requestFn({
        host: endpoint.host,
        port: endpoint.port,
        method: "POST",
        pathname: "/chat/open",
        token: endpoint.token,
        body: { handle, provider, threadUrl },
        timeoutMs: 20000,
      });
      if (resp.statusCode !== 200) {
        throw new Error(resp.data?.error || `Electron control API returned HTTP ${resp.statusCode}`);
      }
      return {
        ok: Boolean(resp.data?.ok),
        handle,
        provider,
        ...resp.data,
      };
    });
  }

  if (name === "electron_status") {
    const handles = store.list().map(summarizeHandleRecord);
    const ep = readEndpointFile(stateDir);
    const alive = await probeEndpoint(ep, requestFn);
    let daemonStatus = null;
    if (alive) {
      try {
        const resp = await requestFn({
          host: alive.endpoint.host,
          port: alive.endpoint.port,
          method: "GET",
          pathname: "/status",
          token: alive.endpoint.token,
          timeoutMs: 5000,
        });
        if (resp.statusCode === 200) {
          daemonStatus = resp.data;
        }
      } catch {}
    }
    return {
      ok: true,
      stateDir,
      endpointFile: path.join(stateDir, "endpoint.json"),
      daemonRunning: Boolean(alive),
      endpoint: alive
        ? {
            host: alive.endpoint.host,
            port: alive.endpoint.port,
            pid: alive.endpoint.pid,
            display: alive.endpoint.display || null,
            startedAt: alive.endpoint.startedAt || null,
          }
        : null,
      daemon: daemonStatus,
      handlesCount: handles.length,
      handles,
      agyAgentsAvailable: Boolean(agyAgentsBin),
    };
  }

  if (name === "antigravity_list") {
    if (!agyAgentsBin) throw new Error("agy-agents not found on PATH or ~/bin/agy-agents");
    const { stdout } = await execFn(agyAgentsBin, ["list"], { timeoutMs: 30000 });
    return { output: stdout.trim() };
  }

  if (name === "antigravity_send") {
    if (!agyAgentsBin) throw new Error("agy-agents not found on PATH or ~/bin/agy-agents");
    const cid = String(args.conversation_id || "").trim();
    const msg = String(args.message || "").trim();
    if (!cid || !msg) throw new Error("conversation_id and message are required");
    const sender = String(args.from || "claude-desktop").trim();
    const formatted = `[Bridge from ${sender}] ${msg}`;
    const { stdout } = await execFn(agyAgentsBin, ["send", cid, formatted], { timeoutMs: 30000 });
    return { delivered: true, conversation_id: cid, output: stdout.trim() };
  }

  if (name === "antigravity_inspect") {
    if (!agyAgentsBin) throw new Error("agy-agents not found on PATH or ~/bin/agy-agents");
    const cid = String(args.conversation_id || "").trim();
    if (!cid) throw new Error("conversation_id is required");
    const { stdout } = await execFn(agyAgentsBin, ["inspect", cid], { timeoutMs: 30000 });
    return { conversation_id: cid, output: stdout.trim() };
  }

  throw new Error(`Unknown tool: ${name}`);
}

/** Handle a single MCP JSON-RPC 2.0 request message. */
export async function handleRpcMessage(msg, deps = {}) {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;

  if (method === "notifications/initialized" || method === "notifications/cancelled") {
    return null;
  }

  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    return {
      jsonrpc: "2.0",
      id,
      result: { tools: ELECTRON_CHAT_TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const out = await executeTool(toolName, toolArgs, deps);
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: JSON.stringify(out, null, 2) }],
          isError: false,
        },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          content: [{ type: "text", text: `Error: ${err?.message || String(err)}` }],
          isError: true,
        },
      };
    }
  }

  if (id === undefined) return null;
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${method}` },
  };
}

/** Start the MCP JSON-RPC 2.0 stdio server loop (never writes non-JSONRPC to stdout). */
export function startStdioServer(deps = {}) {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    void handleRpcMessage(parsed, deps).then((resp) => {
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    });
  });
  return rl;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer();
}
