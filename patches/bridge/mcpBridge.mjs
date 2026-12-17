#!/usr/bin/env node
/**
 * Two-way MCP bridge (JSON-RPC 2.0 over stdio) connecting:
 *   - Antigravity <-> Claude Desktop / Claude Code CLI (`claude_prompt`)
 *   - Antigravity / Claude <-> Google AI Studio Gemini API (`ai_studio_prompt`)
 *   - Claude Desktop / external <-> Antigravity conversations (`antigravity_list`, `antigravity_send`, `antigravity_inspect`)
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import https from "node:https";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  UnifiedProviderBackend,
  loadSharedProviderSettings,
  resolveGoalApiKey,
} from "./providerBackend.mjs";
import { createOpenCodeBackend } from "./openCodeBackend.mjs";
import {
  aiStudioContents,
  appendVisibleHistory,
  createStickyThreadStore,
} from "./stickyThreads.mjs";

const require = createRequire(import.meta.url);
const {
  AI_STUDIO_WEB_RPC_URL,
  CHATGPT_AUTH_SESSION_URL,
  buildAiStudioWebHeaders,
  buildCookieHeaderFromList,
  buildMakerSuiteRpcPayload,
  discoverChatOnSteroidsSession,
  discoverClaudeDesktopProfiles,
  extractAiStudioSapisid,
  fetchChatGptSentinelHeaders,
  fetchChatGptWebUsage,
  findFirstChatGptWebSession,
  getChatGptWebQuotaSnapshot,
  getClaudeDesktopBackendConfig,
  getClaudeDesktopQuotaSnapshot,
  parseMakerSuiteRpcResponse,
  readClaudePlanUsageHistoryFallback,
} = require("../antigravity/accountProxy.js");

const CHATGPT_CONVERSATION_URL = "https://chatgpt.com/backend-api/conversation";
const CHATGPT_CONVERSATIONS_URL = "https://chatgpt.com/backend-api/conversations";
const CLAUDE_API_BASE = "https://claude.ai/api";
const BROWSER_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SERVER_INFO = {
  name: "agentic-bridge",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";

export const BRIDGE_TOOLS = [
  {
    name: "claude_prompt",
    description:
      "Send a prompt to Claude Desktop / Claude Code CLI on this host and return the response plus session_id for multi-turn follow-ups.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt to send to Claude." },
        model: { type: "string", description: "Optional model alias or full ID (e.g. opus, sonnet, haiku)." },
        cwd: { type: "string", description: "Optional working directory for Claude." },
        project_dir: { type: "string", description: "Sticky Chat On Steroids project folder." },
        session_id: { type: "string", description: "Optional Claude session ID to resume." },
        allow_edits: {
          type: "boolean",
          description: "If true, allows file edits and shell execution via --dangerously-skip-permissions. Default false (read-only).",
        },
        timeout_ms: { type: "integer", description: "Optional timeout in milliseconds (default 180000)." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "ai_studio_prompt",
    description:
      "Send a prompt directly to Google AI Studio using a captured web session (aistudio_session.json in the unified account pool).",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt to send to Gemini via Google AI Studio." },
        model: { type: "string", description: "Gemini model ID (default from config or gemini-2.5-pro)." },
        system_instruction: { type: "string", description: "Optional system instruction." },
        temperature: { type: "number", description: "Optional sampling temperature (0.0 to 2.0)." },
        project_dir: { type: "string", description: "COS project folder for a persistent thread." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "chatgpt_prompt",
    description:
      "Send a prompt to ChatGPT (chatgpt.com) using the active ChatGPT web session and stream the SSE response back.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt to send to ChatGPT." },
        model: { type: "string", description: "ChatGPT model slug, selected from the signed-in account catalog." },
        thinking_effort: {
          type: "string",
          description: "Optional reasoning level supported by that model, usually standard or extended.",
        },
        conversation_id: { type: "string", description: "Optional ChatGPT conversation ID to continue." },
        parent_message_id: { type: "string", description: "Optional parent message UUID for follow-up turns." },
        timeout_ms: { type: "integer", description: "Optional timeout in milliseconds (default 120000)." },
        project_dir: { type: "string", description: "COS project folder for a persistent thread." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "provider_catalog",
    description:
      "Discover available model catalogs from connected native providers and the OpenCode free tier.",
    inputSchema: {
      type: "object",
      properties: {
        provider: {
          type: "string",
          enum: ["all", "antigravity", "claude", "aistudio", "chatgpt", "opencode", "goal"],
          description: "Provider to query, or all for the unified model catalog.",
        },
        force_refresh: { type: "boolean", description: "Fetch from providers even when cached models exist." },
        include_all_free: { type: "boolean", description: "Include every verified free OpenCode model instead of the recommended shortlist." },
      },
    },
  },
  {
    name: "provider_status",
    description: "Inspect unified AI provider account state, preferred models, workspace roots and desktop MCP registrations.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "provider_prompt",
    description: "Send a prompt using the unified native provider backend (including the configured COS goal/OpenRouter endpoint).",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["chatgpt", "claude", "aistudio", "antigravity", "opencode", "goal"] },
        prompt: { type: "string" },
        model: { type: "string" },
        thinking_effort: { type: "string" },
        conversation_id: { type: "string" },
        session_id: { type: "string" },
        cwd: { type: "string" },
        project_dir: { type: "string", description: "Project folder; match against Chat On Steroids roots." },
        sticky: { type: "boolean", description: "Reuse the project thread, enabled when project_dir or cwd is supplied." },
        timeout_ms: { type: "integer" },
      },
      required: ["provider", "prompt"],
    },
  },
  {
    name: "project_prompt",
    description:
      "Resume or create a provider thread attached to a Chat On Steroids project folder. Native Claude, ChatGPT and OpenCode threads retain their context; AI Studio reuses bounded visible history.",
    inputSchema: {
      type: "object",
      properties: {
        provider: { type: "string", enum: ["claude", "chatgpt", "aistudio", "opencode", "goal", "antigravity"] },
        project_dir: { type: "string", description: "Local folder associated with a Chat On Steroids project root." },
        prompt: { type: "string" },
        model: { type: "string" },
        thinking_effort: { type: "string" },
        session_id: { type: "string" },
        conversation_id: { type: "string" },
        parent_message_id: { type: "string" },
        timeout_ms: { type: "integer" },
        allow_edits: { type: "boolean" },
      },
      required: ["provider", "project_dir", "prompt"],
    },
  },
  {
    name: "project_threads",
    description:
      "Inspect per-provider sticky session bindings for a Chat On Steroids project folder, excluding conversation text and credentials.",
    inputSchema: {
      type: "object",
      properties: { project_dir: { type: "string" } },
      required: ["project_dir"],
    },
  },
  {
    name: "project_bind",
    description:
      "Associate a folder with sticky threads, and optionally register that folder as a project root in Chat On Steroids.",
    inputSchema: {
      type: "object",
      properties: {
        project_dir: { type: "string" },
        name: { type: "string", description: "Display name for a new COS root." },
        register_cos_root: { type: "boolean" },
      },
      required: ["project_dir"],
    },
  },
  {
    name: "opencode_prompt",
    description: "Use the native OpenCode session API and its free models through the local OpenCode server.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string", description: "OpenCode model ID such as deepseek-v4.1-flash-free." },
        session_id: { type: "string", description: "Existing session ID to continue." },
        project_dir: { type: "string", description: "Sticky Chat On Steroids project folder." },
        timeout_ms: { type: "integer", description: "Timeout for local OpenCode processing." },
      },
      required: ["prompt"],
    },
  },
  {
    name: "opencode_sessions",
    description: "List OpenCode native sessions and their IDs to inspect or share context.",
    inputSchema: {
      type: "object",
      properties: {
        limit: { type: "integer", description: "Maximum sessions to return (default 20)." },
      },
    },
  },
  {
    name: "opencode_context",
    description: "Read user and assistant visible text from an OpenCode session, excluding internal reasoning and tool inputs.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string" },
        max_chars: { type: "integer", description: "Maximum transcript characters returned (default 24000)." },
      },
      required: ["session_id"],
    },
  },
  {
    name: "opencode_handoff",
    description:
      "Share context from one OpenCode session with Claude, ChatGPT, AI Studio, Antigravity, or another OpenCode agent.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string", description: "Source OpenCode session." },
        target: { type: "string", enum: ["claude", "chatgpt", "aistudio", "antigravity", "opencode", "goal"] },
        instruction: { type: "string", description: "Task for the receiving agent." },
        target_session_id: { type: "string" },
        target_model: { type: "string" },
        max_chars: { type: "integer" },
        preview_only: { type: "boolean", description: "Return assembled context without sending it." },
      },
      required: ["session_id", "target", "instruction"],
    },
  },
  {
    name: "goal_prompt",
    description: "Send a prompt through the configured COS goal provider using OpenAI-compatible chat completions.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string" },
        model: { type: "string" },
        reasoning_effort: { type: "string" },
        timeout_ms: { type: "integer" },
      },
      required: ["prompt"],
    },
  },
  {
    name: "chatgpt_monitor",
    description:
      "Monitor the active ChatGPT web session, live account/usage limits, and recent conversations.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Maximum number of recent conversations to fetch (default 10, max 50).",
        },
      },
    },
  },
  {
    name: "claude_monitor",
    description:
      "Monitor Claude Desktop status, account pool profiles, plan usage limits, and recent conversations.",
    inputSchema: {
      type: "object",
      properties: {
        limit: {
          type: "integer",
          description: "Maximum number of recent conversations to fetch (default 10, max 50).",
        },
      },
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
  {
    name: "bridge_status",
    description:
      "Report availability of claude CLI, agy-agents, Google AI Studio, ChatGPT, and Claude Desktop monitor summaries (without exposing secrets).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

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

function getProfileSearchRoots(homeDir = os.homedir()) {
  const roots = [];
  if (process.env.AGY_ACCOUNT_STATE_DIR && homeDir === os.homedir()) {
    roots.push(path.join(path.resolve(process.env.AGY_ACCOUNT_STATE_DIR), "profiles"));
  }
  roots.push(path.join(homeDir, ".local", "state", "agy-account", "profiles"));
  roots.push(path.join(homeDir, ".local", "share", "agy-account", "profiles"));
  return [...new Set(roots)];
}

export function loadAiStudioConfig(homeDir = os.homedir()) {
  const candidates = [
    path.join(homeDir, ".config", "agentic-patches", "config.json"),
    path.join(homeDir, ".local", "state", "agy-account", "config.json"),
  ];
  let fileCfg = {};
  for (const cfgPath of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"))?.aiStudio;
      if (parsed && typeof parsed === "object" && (parsed.model || parsed.mode)) {
        fileCfg = parsed;
        break;
      }
    } catch {}
  }

  let session = null;
  for (const profilesDir of getProfileSearchRoots(homeDir)) {
    try {
      if (!fs.existsSync(profilesDir)) continue;
      for (const ent of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const sf = path.join(profilesDir, ent.name, "aistudio_session.json");
        if (!fs.existsSync(sf)) continue;
        const parsed = JSON.parse(fs.readFileSync(sf, "utf8"));
        const sapisid = extractAiStudioSapisid(parsed);
        if (parsed && sapisid) {
          const cookies = Array.isArray(parsed.cookies) ? parsed.cookies : [];
          const cookieHeader =
            (typeof parsed.cookieHeader === "string" && parsed.cookieHeader.trim()) ||
            buildCookieHeaderFromList(cookies);
          session = {
            type: "aistudio-web",
            email: typeof parsed.email === "string" ? parsed.email.trim() : "",
            cookies,
            cookieHeader,
            sapisid,
            clientKey: typeof parsed.clientKey === "string" ? parsed.clientKey.trim() : "",
            authUser: String(parsed.authUser || "0").trim() || "0",
            model: (typeof parsed.model === "string" && parsed.model.trim()) || "gemini-2.5-pro",
            capturedAt: parsed.capturedAt || null,
          };
          break;
        }
      }
      if (session) break;
    } catch {}
  }

  const model = (fileCfg.model || session?.model || process.env.AI_STUDIO_MODEL || "gemini-2.5-pro").trim();
  return {
    authMode: "web-session",
    email: session?.email || null,
    model,
    mode: fileCfg.mode === "always" ? "always" : "fallback",
    session,
    configured: Boolean(session),
  };
}

export function loadChatGptConfig(homeDir = os.homedir(), deps = {}) {
  let session = null;
  let profile = null;

  if (deps.chatgptSession !== undefined) {
    session = deps.chatgptSession || null;
    profile = session?.profile || session?.source || (session?.filePath ? path.basename(path.dirname(session.filePath)) : null);
  } else {
    for (const profilesDir of getProfileSearchRoots(homeDir)) {
      try {
        if (!fs.existsSync(profilesDir)) continue;
        for (const ent of fs.readdirSync(profilesDir, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const sf = path.join(profilesDir, ent.name, "chatgpt_session.json");
          if (!fs.existsSync(sf)) continue;
          const parsed = JSON.parse(fs.readFileSync(sf, "utf8"));
          const accessToken = typeof parsed?.accessToken === "string" ? parsed.accessToken.trim() : "";
          const cookies = Array.isArray(parsed?.cookies) ? parsed.cookies : [];
          const cookieHeader =
            (typeof parsed?.cookieHeader === "string" && parsed.cookieHeader.trim()) ||
            buildCookieHeaderFromList(cookies);
          const hasSessionCookie =
            cookieHeader.includes("__Secure-next-auth.session-token") ||
            cookies.some((c) => typeof c?.name === "string" && c.name.startsWith("__Secure-next-auth.session-token"));
          if (parsed && (accessToken || hasSessionCookie)) {
            profile = ent.name;
            session = {
              type: "chatgpt-web",
              source: typeof parsed.source === "string" ? parsed.source : "chatgpt-web",
              profile: ent.name,
              filePath: sf,
              email: typeof parsed.email === "string" ? parsed.email.trim() : "",
              accessToken,
              cookies,
              cookieHeader,
              model: (typeof parsed.model === "string" && parsed.model.trim()) || "gpt-4o",
              availableModels: Array.isArray(parsed.availableModels) ? parsed.availableModels : [],
              usage: parsed.usage && typeof parsed.usage === "object" ? parsed.usage : null,
              capturedAt: parsed.capturedAt || null,
            };
            break;
          }
        }
        if (session) break;
      } catch {}
    }

    if (!session && homeDir === os.homedir()) {
      try {
        const findFn = deps.findFirstChatGptWebSessionFn || findFirstChatGptWebSession;
        const discoverFn = deps.discoverChatOnSteroidsSessionFn || discoverChatOnSteroidsSession;
        const discovered = findFn() || discoverFn();
        if (discovered) {
          profile =
            discovered.profile ||
            (discovered.filePath ? path.basename(path.dirname(discovered.filePath)) : null) ||
            discovered.source ||
            "chatgpt-cos";
          session = { ...discovered, profile };
        }
      } catch {}
    }
  }

  const saved = deps.agenticConfig !== undefined
    ? deps.agenticConfig
    : (() => {
        try {
          const configBase = process.env.AGENTIC_PATCHES_CONFIG_DIR ||
            path.join(homeDir, ".config", "agentic-patches");
          return JSON.parse(fs.readFileSync(path.join(configBase, "config.json"), "utf8"));
        } catch {
          return {};
        }
      })();
  const prefModel = typeof saved?.chatgpt?.model === "string" ? saved.chatgpt.model.trim() : "";
  const prefEffort = typeof saved?.chatgpt?.thinkingEffort === "string"
    ? saved.chatgpt.thinkingEffort.trim()
    : "";
  return {
    authMode: "web-session",
    profile,
    email: session?.email || null,
    model: prefModel || session?.model || "gpt-6",
    thinkingEffort: prefEffort,
    session,
    configured: Boolean(session),
  };
}

export function createChatGptSseParser() {
  let buffer = "";
  let text = "";
  let conversationId = null;
  let messageId = null;
  let chunks = 0;

  function processLine(rawLine) {
    const trimmed = rawLine.trim();
    if (!trimmed.startsWith("data:")) return;
    const payload = trimmed.slice(5).trim();
    if (!payload || payload === "[DONE]") return;
    let evt;
    try {
      evt = JSON.parse(payload);
    } catch {
      return;
    }
    if (!evt || typeof evt !== "object") return;
    if (evt.conversation_id) conversationId = String(evt.conversation_id);
    if (evt.v && typeof evt.v === "object" && evt.v.conversation_id) {
      conversationId = String(evt.v.conversation_id);
    }

    const msg = evt.message || (evt.v && typeof evt.v === "object" ? evt.v.message : null);
    if (msg && msg.author?.role === "assistant") {
      if (msg.id) messageId = String(msg.id);
      const parts = msg?.content?.parts;
      if (Array.isArray(parts)) {
        const joined = parts.filter((p) => typeof p === "string").join("");
        if (joined) {
          text = joined;
          chunks += 1;
        }
      }
      return;
    }

    if (evt.o === "append" && typeof evt.v === "string" && (!evt.p || evt.p.includes("/content/parts"))) {
      text += evt.v;
      chunks += 1;
      return;
    }
    if (evt.o === "patch" && Array.isArray(evt.v)) {
      for (const op of evt.v) {
        if (op?.o === "append" && typeof op.v === "string" && (!op.p || op.p.includes("/content/parts"))) {
          text += op.v;
          chunks += 1;
        }
      }
      return;
    }
    if (typeof evt.v === "string" && !evt.o && !evt.p) {
      text += evt.v;
      chunks += 1;
    }
  }

  return {
    push(chunk) {
      buffer += typeof chunk === "string" ? chunk : Buffer.from(chunk).toString("utf8");
      const lines = buffer.split(/\r?\n/);
      buffer = lines.pop() ?? "";
      for (const line of lines) {
        processLine(line);
      }
    },
    finish() {
      if (buffer) {
        processLine(buffer);
        buffer = "";
      }
      return {
        text,
        conversation_id: conversationId,
        message_id: messageId,
        chunks,
      };
    },
  };
}

export function parseChatGptSseResponse(rawText) {
  const parser = createChatGptSseParser();
  parser.push(String(rawText || ""));
  return parser.finish();
}

function runExecFile(bin, args, opts = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(bin, args, {
      cwd: opts.cwd || process.cwd(),
      stdio: ["ignore", "pipe", "pipe"],
      env: { ...process.env, ...(opts.env || {}) },
    });
    const outChunks = [];
    const errChunks = [];
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill("SIGTERM");
      } catch {}
      reject(new Error(`Command timed out after ${opts.timeoutMs || 180000}ms`));
    }, opts.timeoutMs || 180000);

    child.stdout.on("data", (c) => outChunks.push(c));
    child.stderr.on("data", (c) => errChunks.push(c));
    child.on("error", (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stdout = Buffer.concat(outChunks).toString("utf8");
      const stderr = Buffer.concat(errChunks).toString("utf8");
      if (code !== 0) {
        reject(new Error((stderr || stdout || `Exited with code ${code}`).trim()));
        return;
      }
      resolve({ stdout, stderr });
    });
  });
}

function httpsPostJson(urlStr, payload, extraHeaders = {}, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...extraHeaders,
          "Content-Length": String(body.length),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            const cleaned = raw.replace(/^\)\]\}'\s*/, "");
            try {
              resolve(JSON.parse(cleaned));
            } catch {
              resolve({ raw });
            }
          } else {
            const err = new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 400)}`);
            err.statusCode = res.statusCode;
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Upstream web session request timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

function httpsGetJson(urlStr, extraHeaders = {}, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "GET",
        headers: {
          Accept: "application/json",
          "Accept-Encoding": "identity",
          ...extraHeaders,
        },
        timeout: timeoutMs,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const raw = Buffer.concat(chunks).toString("utf8");
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            try {
              resolve(JSON.parse(raw));
            } catch {
              resolve({ raw });
            }
          } else {
            const err = new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 400)}`);
            err.statusCode = res.statusCode;
            reject(err);
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Upstream GET request timed out")));
    req.on("error", reject);
    req.end();
  });
}

function httpsPostSse(urlStr, payload, extraHeaders = {}, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const body = Buffer.from(JSON.stringify(payload), "utf8");
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Accept: "text/event-stream",
          "Accept-Encoding": "identity",
          ...extraHeaders,
          "Content-Length": String(body.length),
        },
        timeout: timeoutMs,
      },
      (res) => {
        const isOk = Boolean(res.statusCode && res.statusCode >= 200 && res.statusCode < 300);
        const contentType = String(res.headers?.["content-type"] || "").toLowerCase();
        if (!isOk || contentType.includes("application/json")) {
          const errChunks = [];
          res.on("data", (c) => errChunks.push(c));
          res.on("end", () => {
            const raw = Buffer.concat(errChunks).toString("utf8");
            if (!isOk) {
              const err = new Error(`HTTP ${res.statusCode}: ${raw.slice(0, 400)}`);
              err.statusCode = res.statusCode;
              reject(err);
              return;
            }
            try {
              const obj = JSON.parse(raw);
              resolve({
                text: obj?.message?.content?.parts?.join("") || obj?.text || "",
                conversation_id: obj?.conversation_id || null,
                message_id: obj?.message?.id || null,
                chunks: 1,
              });
            } catch {
              resolve(parseChatGptSseResponse(raw));
            }
          });
          return;
        }

        const parser = createChatGptSseParser();
        res.on("data", (c) => parser.push(c));
        res.on("end", () => {
          resolve(parser.finish());
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Upstream SSE request timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function resolveChatGptAccessToken(session, opts = {}) {
  const getJsonFn = opts.getJsonFn || httpsGetJson;
  const timeoutMs = opts.timeoutMs || 10000;
  const cookieHeader =
    (typeof session?.cookieHeader === "string" && session.cookieHeader.trim()) ||
    buildCookieHeaderFromList(session?.cookies);
  let accessToken = typeof session?.accessToken === "string" ? session.accessToken.trim() : "";
  let email = typeof session?.email === "string" && session.email.trim() ? session.email.trim() : null;
  let refreshed = false;

  if (cookieHeader && (opts.forceRefresh || !accessToken)) {
    try {
      const authResp = await getJsonFn(
        CHATGPT_AUTH_SESSION_URL,
        {
          Cookie: cookieHeader,
          Accept: "application/json",
          "User-Agent": BROWSER_USER_AGENT,
        },
        timeoutMs
      );
      if (authResp && typeof authResp.accessToken === "string" && authResp.accessToken.trim()) {
        accessToken = authResp.accessToken.trim();
        refreshed = true;
      }
      if (!email && typeof authResp?.user?.email === "string" && authResp.user.email.trim()) {
        email = authResp.user.email.trim();
      }
    } catch (err) {
      if (!accessToken) {
        return { accessToken: "", email, refreshed: false, error: err?.message || String(err) };
      }
    }
  }

  return { accessToken, email, refreshed, error: null };
}

async function checkClaudeDesktopRunning(execFn) {
  try {
    const { stdout } = await execFn("pgrep", ["-f", "-i", "claude-desktop|Claude\\.app|/claude-desktop"], {
      timeoutMs: 3000,
    });
    const pids = String(stdout || "")
      .split(/\r?\n/)
      .map((line) => Number(line.trim()))
      .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== process.pid);
    return pids.length > 0;
  } catch {
    return false;
  }
}

function readClaudeProfileWebAuth(rawProfiles, activeProfileName) {
  if (!Array.isArray(rawProfiles) || rawProfiles.length === 0) return null;
  const ordered = [...rawProfiles].sort((a, b) => {
    const aActive = Boolean(a?.diskActive || (activeProfileName && a?.claudeProfileName === activeProfileName));
    const bActive = Boolean(b?.diskActive || (activeProfileName && b?.claudeProfileName === activeProfileName));
    if (aActive !== bActive) return aActive ? -1 : 1;
    return 0;
  });

  for (const prof of ordered) {
    if (!prof || typeof prof !== "object") continue;
    let sess = null;
    if (prof.tokenSourceDir) {
      try {
        const sessPath = path.join(prof.tokenSourceDir, "session.json");
        if (fs.existsSync(sessPath)) {
          sess = JSON.parse(fs.readFileSync(sessPath, "utf8"));
        }
      } catch {}
    }
    const cookies = Array.isArray(sess?.cookies) ? sess.cookies : [];
    const sessionKey =
      (typeof sess?.sessionKey === "string" && sess.sessionKey.trim()) ||
      (typeof prof.sessionKey === "string" && prof.sessionKey.trim()) ||
      cookies.find((c) => c && (c.name === "sessionKey" || c.name === "sessionKeyV3") && c.value)?.value ||
      "";
    const lastActiveOrg =
      (typeof sess?.lastActiveOrg === "string" && sess.lastActiveOrg.trim()) ||
      (typeof prof.lastActiveOrg === "string" && prof.lastActiveOrg.trim()) ||
      cookies.find((c) => c && c.name === "lastActiveOrg" && c.value)?.value ||
      "";
    if (sessionKey && lastActiveOrg) {
      return { sessionKey: sessionKey.trim(), lastActiveOrg: lastActiveOrg.trim() };
    }
  }
  return null;
}

const INITIAL_CONTEXT_LIMIT = 600;

function buildInitialContextPreamble(project) {
  const name = String(project?.name || "project").slice(0, 80);
  const dir = String(project?.path || project?.directory || "").slice(0, 240);
  const bound = project?.cosBound
    ? "a registered Chat On Steroids project root"
    : "a local working folder";
  const block = [
    "[agentic-bridge: first message of this project thread]",
    `Working directory: ${name} (${dir}), ${bound}.`,
    "Use this as grounding for the whole thread. Answer the request below directly and ask only essential clarifying questions.",
    "--- user request ---",
  ].join("\n");
  return block.slice(0, INITIAL_CONTEXT_LIMIT);
}

export async function executeBridgeTool(name, args = {}, deps = {}) {
  const execFn = deps.execFn || runExecFile;
  const postJsonFn = deps.postJsonFn || httpsPostJson;
  const getJsonFn = deps.getJsonFn || httpsGetJson;
  const homeDir = deps.homeDir || os.homedir();
  const claudeBin =
    deps.claudeBin !== undefined
      ? deps.claudeBin
      : findExecutable("claude", [path.join(homeDir, ".local", "bin"), "/usr/local/bin"]);
  const agyAgentsBin =
    deps.agyAgentsBin !== undefined
      ? deps.agyAgentsBin
      : findExecutable("agy-agents", [path.join(homeDir, "bin"), path.join(homeDir, ".local", "share", "antigravity-patch")]);

  const stickyStore = deps.stickyStore || createStickyThreadStore({
    homeDir,
    ...(deps.stickyStateDir ? { stateDir: deps.stickyStateDir } : {}),
    ...(deps.cosConfigFile ? { cosConfigFile: deps.cosConfigFile } : {}),
  });

  if (name === "project_bind") {
    const folder = String(args.project_dir || "").trim();
    if (!folder) throw new Error("project_dir is required");
    const project = stickyStore.bind(folder, {
      name: args.name,
      registerCosRoot: args.register_cos_root === true,
    });
    return { project, threads: stickyStore.status(project.path).providers };
  }

  if (name === "project_threads") {
    const folder = String(args.project_dir || "").trim();
    if (!folder) throw new Error("project_dir is required");
    return stickyStore.status(folder);
  }

  if (name === "project_prompt") {
    const provider = String(args.provider || "").trim().toLowerCase();
    const folder = String(args.project_dir || args.cwd || "").trim();
    const prompt = String(args.prompt || "").trim();
    if (!folder) throw new Error("project_dir is required for sticky threads");
    if (!prompt) throw new Error("prompt is required");
    if (!["claude", "chatgpt", "aistudio", "opencode", "goal", "antigravity"].includes(provider)) {
      throw new Error("Unknown project thread provider");
    }
    return stickyStore.withLock(folder, provider, async (project) => {
      const aiConfig = provider === "aistudio" ? loadAiStudioConfig(homeDir) : null;
      const cgConfig = provider === "chatgpt" ? loadChatGptConfig(homeDir, deps) : null;
      const claudeConfig = provider === "claude"
        ? (deps.getClaudeDesktopBackendConfigFn || getClaudeDesktopBackendConfig)()
        : null;
      const identity = deps.projectAccountIdentityFn
        ? String(deps.projectAccountIdentityFn(provider, project) || "default")
        : provider === "chatgpt" ? cgConfig?.email || cgConfig?.profile || "default"
          : provider === "aistudio" ? aiConfig?.email || "default"
            : provider === "claude" ? claudeConfig?.profileName || "default"
              : "default";
      const prior = stickyStore.read(project.path, provider, identity).thread;
      const outbound = {
        ...args,
        sticky: false,
        project_dir: project.path,
        cwd: project.path,
      };
      delete outbound.provider;
      const explicitSession = Boolean(args.session_id || args.conversation_id);
      if (provider === "claude") {
        if (!args.session_id && prior?.sessionId) outbound.session_id = prior.sessionId;
        else if (!args.session_id && !prior?.sessionId) outbound.continue_latest = true;
      } else if (provider === "chatgpt") {
        if (!args.conversation_id && prior?.conversationId) {
          outbound.conversation_id = prior.conversationId;
          if (!args.parent_message_id && prior?.parentMessageId) {
            outbound.parent_message_id = prior.parentMessageId;
          }
        }
      } else if (provider === "opencode") {
        if (!args.session_id && prior?.sessionId) outbound.session_id = prior.sessionId;
        if (!outbound.session_id) {
          try {
            const openCode = deps.openCodeBackend || createOpenCodeBackend(deps.openCodeOptions || {});
            const sessions = await openCode.listSessions({ directory: project.path, limit: 30 });
            const matched = (sessions.data || [])
              .filter((item) => item.location?.directory === project.path)
              .sort((a, b) => (b.time?.updated || 0) - (a.time?.updated || 0))[0];
            if (matched?.id) outbound.session_id = matched.id;
          } catch {
            // A missing OpenCode daemon or older list endpoint may require
            // creating a new session; the prompt path reports service errors.
          }
        }
      } else if (provider === "aistudio" || provider === "goal") {
        outbound.history = prior?.history || [];
      } else if (provider === "antigravity") {
        if (!args.conversation_id && prior?.conversationId) {
          outbound.conversation_id = prior.conversationId;
        }
        if (!outbound.conversation_id) {
          throw new Error("Choose an Antigravity conversation_id before binding its thread to this project");
        }
      }

      const isNewThread = !(explicitSession || prior?.sessionId || prior?.conversationId ||
        (prior?.history?.length > 0) || (provider === "opencode" && outbound.session_id));
      // Only the first turn of a new thread gets the grounding preamble; the user's prompt always follows verbatim.
      outbound.prompt = isNewThread ? `${buildInitialContextPreamble(project)}\n${prompt}` : prompt;

      const result = await executeBridgeTool("provider_prompt", { ...outbound, provider }, deps);
      if (result?.is_error === true || result?.ok === false) return result;
      const sessionId = result?.session_id || outbound.session_id || null;
      const conversationId = result?.conversation_id || outbound.conversation_id || null;
      const parentMessageId = result?.message_id || outbound.parent_message_id || null;
      const response = typeof result?.response === "string" ? result.response
        : typeof result?.text === "string" ? result.text
          : typeof result?.result === "string" ? result.result : "";
      const update = {
        ...(sessionId ? { sessionId } : {}),
        ...(conversationId ? { conversationId } : {}),
        ...(parentMessageId ? { parentMessageId } : {}),
        ...(result?.model || args.model ? { model: result?.model || args.model } : {}),
      };
      if (provider === "aistudio" || provider === "goal") {
        update.history = appendVisibleHistory(prior?.history, prompt, response);
      }
      stickyStore.save(project.path, provider, identity, update);
      return {
        ...result,
        sticky: true,
        project: { name: project.name, path: project.path, cosBound: project.cosBound },
        thread_reused: Boolean(explicitSession || prior?.sessionId || prior?.conversationId ||
          (prior?.history?.length > 0) || (provider === "opencode" && outbound.session_id)),
      };
    });
  }

  if (name === "provider_catalog") {
    const provider = String(args.provider || "all").trim().toLowerCase();
    if (!["all", "antigravity", "claude", "aistudio", "chatgpt", "opencode", "goal"].includes(provider)) {
      throw new Error("Unknown provider");
    }
    const opts = {
      forceRefresh: args.force_refresh === true,
      preferCache: args.force_refresh !== true,
      includeAllFree: args.include_all_free === true,
    };
    const catalogFn = deps.providerCatalogFn ||
      ((id, options) => new UnifiedProviderBackend({ homeDir }).listModels(id, options));
    return catalogFn(provider, opts);
  }

  if (name === "provider_status") {
    const fn = deps.providerStatusFn ||
      (() => new UnifiedProviderBackend({ homeDir }).getStatus());
    return fn();
  }

  if (name === "provider_prompt") {
    const provider = String(args.provider || "").toLowerCase();
    if (args.sticky !== false && (args.project_dir || args.cwd)) {
      return executeBridgeTool("project_prompt", {
        ...args,
        provider,
        project_dir: args.project_dir || args.cwd,
      }, deps);
    }
    const route = {
      chatgpt: "chatgpt_prompt",
      claude: "claude_prompt",
      aistudio: "ai_studio_prompt",
      antigravity: "antigravity_send",
      opencode: "opencode_prompt",
      goal: "goal_prompt",
    }[provider];
    if (!route) throw new Error("Unknown provider");
    const params = provider === "antigravity"
      ? { conversation_id: args.conversation_id, message: args.prompt }
      : { ...args };
    delete params.provider;
    return executeBridgeTool(route, params, deps);
  }

  if (["claude_prompt", "chatgpt_prompt", "ai_studio_prompt", "opencode_prompt", "goal_prompt"].includes(name) &&
      args.sticky !== false && (args.project_dir || (name === "claude_prompt" && args.cwd))) {
    const provider = {
      claude_prompt: "claude",
      chatgpt_prompt: "chatgpt",
      ai_studio_prompt: "aistudio",
      opencode_prompt: "opencode",
      goal_prompt: "goal",
    }[name];
    return executeBridgeTool("project_prompt", {
      ...args,
      provider,
      project_dir: args.project_dir || args.cwd,
    }, deps);
  }

  if (["opencode_prompt", "opencode_sessions", "opencode_context", "opencode_handoff"].includes(name)) {
    const openCode = deps.openCodeBackend || createOpenCodeBackend(deps.openCodeOptions || {});
    const maxChars = Math.max(1000, Math.min(100_000, Number(args.max_chars) || 24_000));
    if (name === "opencode_prompt") {
      const prompt = String(args.prompt || "").trim();
      if (!prompt) throw new Error("prompt is required");
      const config = (deps.sharedSettingsFn || loadSharedProviderSettings)({ homeDir });
      const id = typeof args.model === "string" && args.model.trim()
        ? args.model.trim().replace(/^opencode\//, "")
        : config.preferredModels?.opencode || "deepseek-v4.1-flash-free";
      const effort = String(args.thinking_effort || config.opencodeThinkingEffort || "").trim();
      if (effort && !/^[a-z][a-z0-9_-]{0,20}$/i.test(effort)) {
        throw new Error("Invalid OpenCode reasoning level");
      }
      const result = await openCode.sendPrompt({
        sessionId: args.session_id || undefined,
        text: prompt,
        model: { providerID: "opencode", id, ...(effort ? { variant: effort } : {}) },
        ...(args.cwd ? { location: { directory: String(args.cwd) } } : {}),
        timeoutMs: Math.max(1000, Math.min(Number(args.timeout_ms) || 30_000, 300_000)),
      });
      return {
        provider: "opencode",
        model: id,
        ...(effort ? { thinking_effort: effort } : {}),
        session_id: result.sessionId,
        response: result.reply || "",
        queued: result.status === "queued",
        complete: result.completed === true,
      };
    }
    if (name === "opencode_sessions") {
      const result = await openCode.listSessions({
        limit: Math.max(1, Math.min(100, Number(args.limit) || 20)),
      });
      return {
        sessions: result.data.map((s) => ({
          id: s.id,
          title: s.title || "",
          model: s.model || null,
          updated: s.time?.updated || null,
          directory: s.location?.directory || "",
        })),
        next_cursor: result.cursor?.next || null,
      };
    }
    const source = String(args.session_id || "").trim();
    if (!source) throw new Error("session_id is required");
    const context = await openCode.getTranscript(source);
    const transcript = context.transcript.slice(-maxChars);
    if (name === "opencode_context") {
      return {
        session_id: source,
        transcript,
        truncated: context.transcript.length > maxChars,
        complete: context.complete,
        message_count: context.entries.length,
      };
    }
    const target = String(args.target || "").trim().toLowerCase();
    if (!["claude", "chatgpt", "aistudio", "antigravity", "opencode", "goal"].includes(target)) {
      throw new Error("Unknown context handoff destination");
    }
    const instruction = String(args.instruction || "").trim();
    if (!instruction) throw new Error("instruction is required");
    const combined = [
      "Context shared from OpenCode session " + source + ":",
      transcript || "(no visible conversation text)",
      "Receiving agent task:",
      instruction,
    ].join("\n\n");
    if (args.preview_only === true) {
      return {
        preview: true,
        target,
        source_session_id: source,
        prompt: combined,
        truncated: context.transcript.length > maxChars,
      };
    }
    const sent = await executeBridgeTool("provider_prompt", {
      provider: target,
      prompt: combined,
      ...(args.target_model ? { model: args.target_model } : {}),
      ...(args.target_session_id ? {
        ...(target === "chatgpt" || target === "antigravity"
          ? { conversation_id: args.target_session_id }
          : { session_id: args.target_session_id }),
      } : {}),
    }, deps);
    return { target, source_session_id: source, transmitted_chars: combined.length, result: sent };
  }

  if (name === "goal_prompt") {
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("prompt is required");
    const settings = (deps.sharedSettingsFn || loadSharedProviderSettings)({ homeDir });
    const endpoint = settings.goal?.baseUrl;
    if (!endpoint) throw new Error("Configure a goal/OpenRouter provider in Chat On Steroids settings");
    const apiKey = resolveGoalApiKey(settings.goal, { apiKey: deps.goalApiKey });
    if (!apiKey) {
      throw new Error(
        "Goal provider key unavailable. Set OPENROUTER_API_KEY (or CUSTOM_PROVIDER_API_KEY for a custom endpoint)."
      );
    }
    const model = String(args.model || settings.preferredModels?.goal || "").trim();
    if (!model) throw new Error("Choose a goal provider model");
    const reasoningEffort = String(args.reasoning_effort || "").trim();
    if (reasoningEffort && !["low", "medium", "high", "xhigh"].includes(reasoningEffort)) {
      throw new Error("Invalid goal provider reasoning effort");
    }
    const history = Array.isArray(args.history)
      ? appendVisibleHistory(args.history, "", "").map((entry) => ({
          role: entry.role === "model" ? "assistant" : "user",
          content: entry.text,
        }))
      : [];
    const payload = {
      model,
      messages: [...history, { role: "user", content: prompt }],
      ...(reasoningEffort ? { reasoning: { effort: reasoningEffort } } : {}),
      stream: false,
    };
    const data = await postJsonFn(
      `${endpoint}/chat/completions`,
      payload,
      { Authorization: `Bearer ${apiKey}`, Accept: "application/json" },
      Math.max(1000, Math.min(Number(args.timeout_ms) || 120_000, 300_000))
    );
    const content = data?.choices?.[0]?.message?.content;
    return {
      ok: true,
      provider: "goal",
      model: data?.model || model,
      response: typeof content === "string" ? content : Array.isArray(content)
        ? content.filter((c) => c.type === "text").map((c) => c.text || "").join("")
        : "",
      usage: data?.usage || null,
    };
  }

  if (name === "bridge_status") {
    const ai = loadAiStudioConfig(homeDir);
    const cg = loadChatGptConfig(homeDir, deps);
    const cgSnapshot = (deps.getChatGptWebQuotaSnapshotFn || getChatGptWebQuotaSnapshot)(cg.session);
    const claudeBackend = (deps.getClaudeDesktopBackendConfigFn || getClaudeDesktopBackendConfig)();
    const claudeProfiles = (deps.discoverClaudeDesktopProfilesFn || discoverClaudeDesktopProfiles)();
    const claudeQuota = (deps.getClaudeDesktopQuotaSnapshotFn || getClaudeDesktopQuotaSnapshot)();
    const claudeRunning = deps.checkClaudeRunningFn
      ? Boolean(await deps.checkClaudeRunningFn())
      : await checkClaudeDesktopRunning(execFn);
    return {
      claudeCliAvailable: Boolean(claudeBin),
      claudeCliPath: claudeBin,
      agyAgentsAvailable: Boolean(agyAgentsBin),
      agyAgentsPath: agyAgentsBin,
      aiStudioAuthMode: ai.authMode,
      aiStudioEmail: ai.email,
      aiStudioConfigured: ai.configured,
      aiStudioDefaultModel: ai.model,
      chatgptAuthMode: cg.authMode,
      chatgptEmail: cg.email,
      chatgptConfigured: cg.configured,
      chatgptDefaultModel: cg.model,
      chatgptMonitor: {
        connected: cg.configured,
        profile: cg.profile || null,
        email: cg.email || cgSnapshot?.email || null,
        planType: cgSnapshot?.planTier || cg.session?.usage?.planTier || null,
        usage: cgSnapshot,
      },
      claudeMonitor: {
        running: claudeRunning,
        activeProfile: claudeBackend?.profileName || null,
        profileCount: Array.isArray(claudeProfiles) ? claudeProfiles.length : 0,
        usage: claudeQuota,
      },
    };
  }

  if (name === "claude_prompt") {
    if (!claudeBin) throw new Error("claude CLI not found on PATH or ~/.local/bin/claude");
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("prompt is required");
    const cliArgs = ["-p", prompt, "--output-format", "json"];
    if (args.model) cliArgs.push("--model", String(args.model));
    if (args.session_id) cliArgs.push("--resume", String(args.session_id));
    else if (args.continue_latest) cliArgs.push("--continue");
    if (args.allow_edits) {
      cliArgs.push("--dangerously-skip-permissions");
    } else {
      cliArgs.push("--permission-mode", "plan");
    }
    const effectiveCwd = args.cwd ? String(args.cwd) : process.cwd();
    const { stdout } = await execFn(claudeBin, cliArgs, {
      cwd: effectiveCwd,
      timeoutMs: Number(args.timeout_ms) || 180000,
    });
    try {
      const parsed = JSON.parse(stdout.trim());
      return {
        result: parsed.result ?? stdout.trim(),
        session_id: parsed.session_id || null,
        is_error: Boolean(parsed.is_error),
        duration_ms: parsed.duration_ms ?? null,
        total_cost_usd: parsed.total_cost_usd ?? null,
      };
    } catch {
      return { result: stdout.trim(), session_id: null, is_error: false };
    }
  }

  if (name === "ai_studio_prompt") {
    const ai = loadAiStudioConfig(homeDir);
    if (!ai.session) {
      throw new Error(
        "Google AI Studio web session not configured. Open Antigravity Accounts and click Sign in to Google AI Studio."
      );
    }
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("prompt is required");
    const model = String(args.model || ai.model || "gemini-2.5-pro").replace(/^models\//, "");
    const reqObj = {
      model,
      contents: Array.isArray(args.history)
        ? aiStudioContents(args.history, prompt)
        : [{ role: "user", parts: [{ text: prompt }] }],
    };
    if (args.system_instruction) {
      reqObj.systemInstruction = { parts: [{ text: String(args.system_instruction) }] };
    }
    if (args.temperature !== undefined && Number.isFinite(Number(args.temperature))) {
      reqObj.generationConfig = { temperature: Number(args.temperature) };
    }
    const payload = buildMakerSuiteRpcPayload(reqObj, model);
    const headers = buildAiStudioWebHeaders(ai.session);
    let rawResp;
    try {
      rawResp = await postJsonFn(AI_STUDIO_WEB_RPC_URL, payload, headers);
    } catch (err) {
      if (err?.statusCode === 401 || err?.statusCode === 403) {
        throw new Error("AI Studio web session expired: click Sign in to Google AI Studio to refresh");
      }
      throw err;
    }
    const parsed = parseMakerSuiteRpcResponse(rawResp);
    const parts = parsed?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p?.text || "").join("");
    const functionCalls = parts.filter((p) => p?.functionCall).map((p) => p.functionCall);
    return {
      model,
      authMode: "web-session",
      text,
      ...(functionCalls.length > 0 ? { functionCalls } : {}),
      usageMetadata: parsed?.usageMetadata || null,
    };
  }

  if (name === "chatgpt_prompt") {
    const cg = loadChatGptConfig(homeDir, deps);
    if (!cg.session) {
      throw new Error(
        "ChatGPT web session not configured or missing cookies. Open Antigravity Accounts and sign in to ChatGPT, or sign in via chat-on-steroids."
      );
    }
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("prompt is required");
    const model = String(args.model || cg.model || "gpt-6").trim() || "gpt-6";
    const thinkingEffort = String(args.thinking_effort || cg.thinkingEffort || "").trim();
    if (thinkingEffort) {
      const meta = (cg.session?.availableModels || []).find((m) => m?.id === model || m?.slug === model);
      const supported = Array.isArray(meta?.thinkingEfforts)
        ? meta.thinkingEfforts.map((effort) => effort?.id || effort?.thinking_effort || effort)
        : [];
      if (supported.length > 0 && !supported.includes(thinkingEffort)) {
        throw new Error(`Thinking effort "${thinkingEffort}" is unavailable for ${model}; supported: ${supported.join(", ")}`);
      }
      if (!/^[a-z][a-z0-9_-]{1,31}$/i.test(thinkingEffort)) {
        throw new Error("Invalid thinking effort");
      }
    }
    const timeoutMs = Number(args.timeout_ms) || 120000;

    // Fetch a fresh accessToken from /api/auth/session whenever cookies are available
    // (skip live refresh only if a caller injected postJsonFn without getJsonFn and already supplied an accessToken).
    const shouldRefreshToken =
      Boolean(cg.session.cookieHeader) &&
      (Boolean(deps.getJsonFn) || !deps.postJsonFn || !cg.session.accessToken);
    const tokenInfo = shouldRefreshToken
      ? await resolveChatGptAccessToken(cg.session, {
          getJsonFn,
          forceRefresh: true,
          timeoutMs: Math.min(timeoutMs, 15000),
        })
      : { accessToken: cg.session.accessToken || "", email: cg.email, refreshed: false, error: null };

    if (!tokenInfo.accessToken) {
      throw new Error(
        `ChatGPT web session expired: failed to obtain accessToken from ${CHATGPT_AUTH_SESSION_URL}${
          tokenInfo.error ? ` (${tokenInfo.error})` : ""
        }. Refresh your ChatGPT login in Antigravity Accounts or chat-on-steroids.`
      );
    }

    const payload = {
      action: "next",
      messages: [
        {
          id: crypto.randomUUID(),
          author: { role: "user" },
          content: { content_type: "text", parts: [prompt] },
        },
      ],
      parent_message_id: String(args.parent_message_id || crypto.randomUUID()),
      model,
      ...(thinkingEffort ? { thinking_effort: thinkingEffort } : {}),
      ...(args.conversation_id ? { conversation_id: String(args.conversation_id) } : {}),
    };
    const oaiDidCookie = Array.isArray(cg.session?.cookies)
      ? cg.session.cookies.find((c) => c?.name === "oai-did")?.value
      : null;
    const oaiDid = String(oaiDidCookie || crypto.randomUUID());
    const sentinelHeaders =
      !deps.postSseFn && !deps.postJsonFn && typeof fetchChatGptSentinelHeaders === "function"
        ? await fetchChatGptSentinelHeaders(tokenInfo.accessToken, cg.session.cookieHeader || "", oaiDid)
        : {};
    const headers = {
      Authorization: `Bearer ${tokenInfo.accessToken}`,
      Cookie: cg.session.cookieHeader || "",
      Accept: "text/event-stream",
      Origin: "https://chatgpt.com",
      Referer: "https://chatgpt.com/",
      "User-Agent": BROWSER_USER_AGENT,
      ...sentinelHeaders,
    };

    let parsed;
    try {
      if (deps.postSseFn) {
        parsed = await deps.postSseFn(CHATGPT_CONVERSATION_URL, payload, headers, timeoutMs);
      } else if (deps.postJsonFn) {
        const rawResp = await postJsonFn(CHATGPT_CONVERSATION_URL, payload, headers, timeoutMs);
        const sseText = typeof rawResp === "string" ? rawResp : typeof rawResp?.raw === "string" ? rawResp.raw : "";
        parsed = sseText
          ? parseChatGptSseResponse(sseText)
          : {
              text: rawResp?.message?.content?.parts?.join("") || rawResp?.text || "",
              conversation_id: rawResp?.conversation_id || null,
              message_id: rawResp?.message?.id || null,
              chunks: rawResp?.text || rawResp?.message?.content?.parts?.length ? 1 : 0,
            };
      } else {
        parsed = await httpsPostSse(CHATGPT_CONVERSATION_URL, payload, headers, timeoutMs);
      }
    } catch (err) {
      if (err?.statusCode === 401 || err?.statusCode === 403) {
        throw new Error(
          `ChatGPT web session expired (HTTP ${err.statusCode}): refresh your ChatGPT login in Antigravity Accounts or chat-on-steroids.`
        );
      }
      throw err;
    }

    const responseText = parsed?.text || "";
    return {
      ok: true,
      model,
      ...(thinkingEffort ? { thinking_effort: thinkingEffort } : {}),
      authMode: "web-session",
      conversation_id: parsed?.conversation_id || null,
      message_id: parsed?.message_id || null,
      response: responseText,
      text: responseText,
      chunks: Number(parsed?.chunks || 0),
    };
  }

  if (name === "chatgpt_monitor") {
    const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 10)));
    const cg = loadChatGptConfig(homeDir, deps);
    const snapshot = (deps.getChatGptWebQuotaSnapshotFn || getChatGptWebQuotaSnapshot)(cg.session);
    if (!cg.session) {
      return {
        connected: false,
        profile: null,
        email: null,
        planType: null,
        usage: snapshot,
        recentConversations: [],
      };
    }

    const tokenInfo = await resolveChatGptAccessToken(cg.session, {
      getJsonFn,
      forceRefresh: Boolean(cg.session.cookieHeader && !cg.session.accessToken),
      timeoutMs: 10000,
    });
    const sessionForUsage = {
      ...cg.session,
      ...(tokenInfo.accessToken ? { accessToken: tokenInfo.accessToken } : {}),
    };

    let liveUsage = null;
    let liveUsageError = null;
    if (!deps.skipLiveUsage) {
      try {
        const fetchUsageFn = deps.fetchChatGptWebUsageFn || fetchChatGptWebUsage;
        liveUsage = await fetchUsageFn(sessionForUsage, { timeoutMs: 10000 });
      } catch (err) {
        liveUsageError = err?.message || String(err);
      }
    }

    let recentConversations = [];
    let conversationsError = null;
    if (tokenInfo.accessToken) {
      try {
        const convUrl = `${CHATGPT_CONVERSATIONS_URL}?offset=0&limit=${limit}`;
        const convResp = await getJsonFn(
          convUrl,
          {
            Authorization: `Bearer ${tokenInfo.accessToken}`,
            ...(cg.session.cookieHeader ? { Cookie: cg.session.cookieHeader } : {}),
            Accept: "application/json",
            Origin: "https://chatgpt.com",
            Referer: "https://chatgpt.com/",
            "User-Agent": BROWSER_USER_AGENT,
          },
          10000
        );
        const items = Array.isArray(convResp?.items) ? convResp.items : [];
        recentConversations = items.slice(0, limit).map((item) => ({
          id: item?.id || null,
          title: item?.title || "",
          create_time: item?.create_time ?? null,
          update_time: item?.update_time ?? null,
        }));
      } catch (err) {
        conversationsError = err?.message || String(err);
      }
    }

    const planType = liveUsage?.planTier || snapshot?.planTier || cg.session?.usage?.planTier || null;
    const email = liveUsage?.email || tokenInfo.email || cg.email || snapshot?.email || null;
    return {
      connected: true,
      profile: cg.profile || cg.session.source || "chatgpt-web",
      email,
      planType,
      usage: {
        ...snapshot,
        ...(liveUsage ? { live: liveUsage } : {}),
        ...(liveUsageError ? { liveError: liveUsageError } : {}),
      },
      recentConversations,
      ...(conversationsError ? { conversationsError } : {}),
    };
  }

  if (name === "claude_monitor") {
    const limit = Math.max(1, Math.min(50, Math.floor(Number(args.limit) || 10)));
    const running = deps.checkClaudeRunningFn
      ? Boolean(await deps.checkClaudeRunningFn())
      : await checkClaudeDesktopRunning(execFn);
    const backend = (deps.getClaudeDesktopBackendConfigFn || getClaudeDesktopBackendConfig)();
    const rawProfiles = (deps.discoverClaudeDesktopProfilesFn || discoverClaudeDesktopProfiles)();
    const quota = (deps.getClaudeDesktopQuotaSnapshotFn || getClaudeDesktopQuotaSnapshot)();
    const historyFallback = (deps.readClaudePlanUsageHistoryFallbackFn || readClaudePlanUsageHistoryFallback)();

    const profiles = (Array.isArray(rawProfiles) ? rawProfiles : []).map((p) => ({
      name: p.name || p.claudeProfileName || null,
      profileName: p.claudeProfileName || p.name || null,
      email: p.email || null,
      source: p.claudeSource || p.authMethod || "claude",
      active: Boolean(p.diskActive || (backend?.profileName && p.claudeProfileName === backend.profileName)),
      excluded: Boolean(p.claudeExcluded),
      cooldownUntil: Number(p.claudeCooldownUntil || 0) || 0,
      hasToken: Boolean(p.hasToken),
    }));

    const activeProfile =
      backend?.profileName ||
      profiles.find((p) => p.active)?.profileName ||
      profiles[0]?.profileName ||
      null;

    let recentConversations = [];
    let conversationsError = null;
    const webAuth = readClaudeProfileWebAuth(rawProfiles, activeProfile);
    if (webAuth && webAuth.sessionKey && webAuth.lastActiveOrg) {
      try {
        const convUrl = `${CLAUDE_API_BASE}/organizations/${encodeURIComponent(webAuth.lastActiveOrg)}/chat_conversations`;
        const convResp = await getJsonFn(
          convUrl,
          {
            Cookie: `sessionKey=${webAuth.sessionKey}; lastActiveOrg=${webAuth.lastActiveOrg}`,
            Accept: "application/json",
            "User-Agent": BROWSER_USER_AGENT,
          },
          8000
        );
        if (Array.isArray(convResp)) {
          recentConversations = convResp.slice(0, limit).map((c) => ({
            uuid: c?.uuid || c?.id || null,
            name: c?.name || "",
            updated_at: c?.updated_at || null,
            created_at: c?.created_at || null,
          }));
        }
      } catch (err) {
        conversationsError = err?.message || String(err);
      }
    }

    return {
      running,
      activeProfile,
      profiles,
      usage: {
        ...quota,
        enabled: Boolean(backend?.enabled),
        hasToken: Boolean(backend?.hasToken),
        ...(historyFallback ? { historyFallback } : {}),
      },
      recentConversations,
      ...(conversationsError ? { conversationsError } : {}),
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
      result: { tools: BRIDGE_TOOLS },
    };
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const out = await executeBridgeTool(toolName, toolArgs, deps);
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

function startStdioServer() {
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
    void handleRpcMessage(parsed).then((resp) => {
      if (resp) {
        process.stdout.write(`${JSON.stringify(resp)}\n`);
      }
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  startStdioServer();
}
