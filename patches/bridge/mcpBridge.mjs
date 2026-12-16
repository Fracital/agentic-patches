#!/usr/bin/env node
/**
 * Two-way MCP bridge (JSON-RPC 2.0 over stdio) connecting:
 *   - Antigravity <-> Claude Desktop / Claude Code CLI (`claude_prompt`)
 *   - Antigravity / Claude <-> Google AI Studio Gemini API (`ai_studio_prompt`)
 *   - Claude Desktop / external <-> Antigravity conversations (`antigravity_list`, `antigravity_send`, `antigravity_inspect`)
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import https from "node:https";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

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
      "Send a prompt directly to Google AI Studio (Gemini API) using GEMINI_API_KEY or the aiStudio config in ~/.local/state/agy-account/config.json.",
    inputSchema: {
      type: "object",
      properties: {
        prompt: { type: "string", description: "Prompt to send to Gemini via Google AI Studio." },
        model: { type: "string", description: "Gemini model ID (default from config or gemini-2.5-pro)." },
        system_instruction: { type: "string", description: "Optional system instruction." },
        temperature: { type: "number", description: "Optional sampling temperature (0.0 to 2.0)." },
      },
      required: ["prompt"],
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
    description: "Report availability of claude CLI, agy-agents, and Google AI Studio credentials (without exposing secrets).",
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

export function loadAiStudioConfig(homeDir = os.homedir()) {
  const candidates = [
    path.join(process.env.XDG_CONFIG_HOME || path.join(homeDir, ".config"), "agentic-patches", "config.json"),
    path.join(homeDir, ".local", "state", "agy-account", "config.json"),
  ];
  let fileCfg = {};
  for (const cfgPath of candidates) {
    try {
      const parsed = JSON.parse(fs.readFileSync(cfgPath, "utf8"))?.aiStudio;
      if (parsed && typeof parsed === "object" && (parsed.apiKey || parsed.model)) {
        fileCfg = parsed;
        if (parsed.apiKey) break;
      }
    } catch {}
  }
  let apiKey = (process.env.GEMINI_API_KEY || process.env.GOOGLE_AI_STUDIO_API_KEY || fileCfg.apiKey || "").trim();
  let model = (fileCfg.model || process.env.AI_STUDIO_MODEL || "gemini-2.5-pro").trim();
  if (!apiKey) {
    const profilesDir = path.join(homeDir, ".local", "state", "agy-account", "profiles");
    try {
      for (const ent of fs.readdirSync(profilesDir, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const kf = path.join(profilesDir, ent.name, "aistudio_key.json");
        if (!fs.existsSync(kf)) continue;
        const parsed = JSON.parse(fs.readFileSync(kf, "utf8"));
        if (typeof parsed?.apiKey === "string" && parsed.apiKey.trim()) {
          apiKey = parsed.apiKey.trim();
          if (typeof parsed.model === "string" && parsed.model.trim()) model = parsed.model.trim();
          break;
        }
      }
    } catch {}
  }
  return { apiKey, model, mode: fileCfg.mode === "always" ? "always" : "fallback", configured: Boolean(apiKey) };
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

function httpsPostJson(urlStr, payload, timeoutMs = 120000) {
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
            try {
              resolve(JSON.parse(raw));
            } catch {
              resolve({ raw });
            }
          } else {
            reject(new Error(`Google AI Studio HTTP ${res.statusCode}: ${raw.slice(0, 400)}`));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Google AI Studio request timed out")));
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

export async function executeBridgeTool(name, args = {}, deps = {}) {
  const execFn = deps.execFn || runExecFile;
  const postJsonFn = deps.postJsonFn || httpsPostJson;
  const homeDir = deps.homeDir || os.homedir();
  const claudeBin =
    deps.claudeBin !== undefined
      ? deps.claudeBin
      : findExecutable("claude", [path.join(homeDir, ".local", "bin"), "/usr/local/bin"]);
  const agyAgentsBin =
    deps.agyAgentsBin !== undefined
      ? deps.agyAgentsBin
      : findExecutable("agy-agents", [path.join(homeDir, "bin"), path.join(homeDir, ".local", "share", "antigravity-patch")]);

  if (name === "bridge_status") {
    const ai = loadAiStudioConfig(homeDir);
    return {
      claudeCliAvailable: Boolean(claudeBin),
      claudeCliPath: claudeBin,
      agyAgentsAvailable: Boolean(agyAgentsBin),
      agyAgentsPath: agyAgentsBin,
      aiStudioConfigured: ai.configured,
      aiStudioDefaultModel: ai.model,
    };
  }

  if (name === "claude_prompt") {
    if (!claudeBin) throw new Error("claude CLI not found on PATH or ~/.local/bin/claude");
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("prompt is required");
    const cliArgs = ["-p", prompt, "--output-format", "json"];
    if (args.model) cliArgs.push("--model", String(args.model));
    if (args.session_id) cliArgs.push("--resume", String(args.session_id));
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
    if (!ai.apiKey) {
      throw new Error("Google AI Studio API key not configured. Set GEMINI_API_KEY or configure aiStudio in Antigravity Accounts.");
    }
    const prompt = String(args.prompt || "").trim();
    if (!prompt) throw new Error("prompt is required");
    const model = String(args.model || ai.model || "gemini-2.5-pro").replace(/^models\//, "");
    const payload = {
      contents: [{ role: "user", parts: [{ text: prompt }] }],
    };
    if (args.system_instruction) {
      payload.systemInstruction = { parts: [{ text: String(args.system_instruction) }] };
    }
    if (args.temperature !== undefined && Number.isFinite(Number(args.temperature))) {
      payload.generationConfig = { temperature: Number(args.temperature) };
    }
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(ai.apiKey)}`;
    const data = await postJsonFn(url, payload);
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p?.text || "").join("");
    return {
      model,
      text,
      usageMetadata: data?.usageMetadata || null,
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
