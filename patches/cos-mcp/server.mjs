#!/usr/bin/env node
/**
 * chat-on-steroids MCP server (JSON-RPC 2.0 over stdio).
 * Connects to Chat-on-Steroids's authenticated local Control API
 * (~/.config/chat-on-steroids/control-api/{endpoint.json,token})
 * to inspect sessions, send ChatGPT prompts, and fan out parallel workers.
 */
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const SERVER_INFO = {
  name: "chat-on-steroids",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";

export function getCosConfigDir(homeDir = os.homedir()) {
  if (process.env.CHAT_ON_STEROIDS_CONFIG_DIR) {
    return process.env.CHAT_ON_STEROIDS_CONFIG_DIR;
  }
  return path.join(homeDir, ".config", "chat-on-steroids");
}

export function readCosControlApiCreds(homeDir = os.homedir()) {
  const baseDir = path.join(getCosConfigDir(homeDir), "control-api");
  const endpointPath = path.join(baseDir, "endpoint.json");
  const tokenPath = path.join(baseDir, "token");
  if (!fs.existsSync(endpointPath) || !fs.existsSync(tokenPath)) {
    return null;
  }
  try {
    const endpoint = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
    const token = fs.readFileSync(tokenPath, "utf8").trim();
    if (!endpoint?.port || !token) return null;
    if (endpoint.pid) {
      try {
        process.kill(Number(endpoint.pid), 0);
      } catch (err) {
        if (err?.code === "ESRCH") return null;
      }
    }
    return {
      port: Number(endpoint.port),
      pid: Number(endpoint.pid || 0),
      appVersion: endpoint.appVersion || "",
      startedAt: endpoint.startedAt || "",
      token,
    };
  } catch {
    return null;
  }
}

export function cosRequest(method, route, body = null, opts = {}) {
  const creds = opts.creds || readCosControlApiCreds(opts.homeDir);
  if (!creds) {
    throw new Error(
      "Chat-on-Steroids Control API is not running (missing control-api/endpoint.json). Call cos_launch first or start Chat-on-Steroids."
    );
  }
  const payload = body !== null && body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
  return new Promise((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${creds.token}`,
      Host: `127.0.0.1:${creds.port}`,
    };
    if (payload) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      headers["Content-Length"] = String(payload.length);
    }
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: creds.port,
        path: route,
        method,
        headers,
        timeout: opts.timeoutMs || 30_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let parsed = null;
          try {
            parsed = text ? JSON.parse(text) : {};
          } catch {
            parsed = { raw: text };
          }
          if ((res.statusCode || 500) >= 400) {
            const msg = parsed?.detail || parsed?.error || `HTTP ${res.statusCode}`;
            reject(new Error(`COS ${method} ${route} failed (${res.statusCode}): ${msg}`));
            return;
          }
          resolve(parsed);
        });
      }
    );
    req.on("error", reject);
    req.on("timeout", () => {
      req.destroy();
      reject(new Error(`COS ${method} ${route} timed out`));
    });
    if (payload) req.write(payload);
    req.end();
  });
}

function detectX11Display() {
  if (process.env.DISPLAY) return process.env.DISPLAY;
  try {
    const xs = fs.readdirSync("/tmp/.X11-unix").filter((n) => /^X\d+$/.test(n));
    if (xs.length > 0) return `:${xs[0].slice(1)}`;
  } catch {}
  return ":10";
}

async function launchCos(opts = {}) {
  const existing = readCosControlApiCreds(opts.homeDir);
  if (existing) {
    const health = await cosRequest("GET", "/v1/health", null, { creds: existing }).catch(() => null);
    if (health) return { alreadyRunning: true, creds: { ...existing, token: undefined }, health };
  }
  const appPath =
    opts.appPath || path.join(opts.homeDir || os.homedir(), "Applications", "Chat-On-Steroids-Linux-x64.AppImage");
  if (!fs.existsSync(appPath)) {
    throw new Error(`Chat-on-Steroids launcher not found at ${appPath}`);
  }
  const env = { ...process.env };
  env.DISPLAY = detectX11Display();
  if (!env.XAUTHORITY) {
    const xauth = path.join(opts.homeDir || os.homedir(), ".Xauthority");
    if (fs.existsSync(xauth)) env.XAUTHORITY = xauth;
  }
  const child = spawn(appPath, [], {
    detached: true,
    stdio: "ignore",
    env,
  });
  child.unref();

  const deadline = Date.now() + (opts.waitMs || 45_000);
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 400));
    const creds = readCosControlApiCreds(opts.homeDir);
    if (creds) {
      const health = await cosRequest("GET", "/v1/health", null, { creds }).catch(() => null);
      if (health) return { launched: true, pid: child.pid, port: creds.port, health };
    }
  }
  throw new Error("Launched Chat-on-Steroids, but Control API did not come up within 45s.");
}

export const COS_TOOLS = [
  {
    name: "cos_launch",
    description:
      "Ensure Chat-on-Steroids is running with its authenticated local Control API ready. Call this if other cos_* tools report that COS is not running.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cos_status",
    description:
      "Return Chat-on-Steroids live status, health, connected ChatGPT browser state, projects/roots, and available models.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cos_sessions_list",
    description: "List Chat-on-Steroids sessions (optionally filtered by projectId).",
    inputSchema: {
      type: "object",
      properties: {
        projectId: { type: "string", description: "Optional COS project ID filter." },
        limit: { type: "integer", description: "Max sessions to return (default 20)." },
      },
    },
  },
  {
    name: "cos_session_get",
    description: "Fetch a Chat-on-Steroids session summary and its recent events/messages.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "COS session ID." },
        includeEvents: { type: "boolean", description: "Include GET /v1/sessions/{id}/events (default true)." },
      },
      required: ["sessionId"],
    },
  },
  {
    name: "cos_send",
    description:
      "Send a prompt into a new or existing Chat-on-Steroids ChatGPT session via POST /v1/inputs.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Prompt text to send." },
        sessionId: { type: "string", description: "Existing COS session ID to continue (omit for a new chat)." },
        projectId: { type: "string", description: "Optional COS project ID for a new chat." },
        model: { type: "string", description: "Optional model slug (e.g. gpt-6, gpt-6.3-astra-wm)." },
        reasoningEffort: { type: "string", description: "Optional reasoning effort (low, medium, high, extended)." },
        id: { type: "string", description: "Optional idempotency UUID (auto-generated if omitted)." },
      },
      required: ["text"],
    },
  },
  {
    name: "cos_stop",
    description: "Stop an active Chat-on-Steroids session (POST /v1/sessions/{id}/stop) or cancel an input.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "COS session ID to stop." },
        inputId: { type: "string", description: "Optional input ID to cancel instead of stopping the session." },
      },
    },
  },
  {
    name: "cos_agents_list",
    description: "List Chat-on-Steroids multi-agent runs and active agents (GET /v1/agents).",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "cos_workers_list",
    description: "List workers and reports for a Chat-on-Steroids owner session (GET /v1/workers/{ownerId}).",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner session ID." },
        includeReports: { type: "boolean", description: "Also fetch /reports (default true)." },
      },
      required: ["ownerId"],
    },
  },
  {
    name: "cos_workers_spawn",
    description:
      "Fan out parallel Chat-on-Steroids worker chats under an owner session via POST /v1/workers/{ownerId}/spawn.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner session ID (or conversation ID)." },
        projectId: { type: "string", description: "Optional COS project ID for workspace roots." },
        runId: { type: "string", description: "Optional multi-agent run ID." },
        context: { type: "string", description: "Shared context given to all spawned workers." },
        workers: {
          type: "array",
          description: "List of worker definitions ({ label, task/prompt, model, reasoningEffort, ... }).",
          items: { type: "object" },
        },
      },
      required: ["ownerId", "workers"],
    },
  },
  {
    name: "cos_workers_message",
    description: "Send a message to a spawned Chat-on-Steroids worker via POST /v1/workers/{ownerId}/message.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner session ID." },
        workerId: { type: "string", description: "Target worker ID." },
        text: { type: "string", description: "Message text." },
      },
      required: ["ownerId", "workerId", "text"],
    },
  },
  {
    name: "cos_workers_ack",
    description: "Acknowledge delivered worker reports via POST /v1/workers/{ownerId}/ack.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner session ID." },
        reportIds: { type: "array", items: { type: "string" }, description: "Report IDs to acknowledge." },
      },
      required: ["ownerId"],
    },
  },
];

export async function handleCosToolCall(name, args = {}) {
  switch (name) {
    case "cos_launch":
      return launchCos();
    case "cos_status": {
      const [health, status, models] = await Promise.all([
        cosRequest("GET", "/v1/health"),
        cosRequest("GET", "/v1/status"),
        cosRequest("GET", "/v1/models").catch(() => null),
      ]);
      return { health, status, models };
    }
    case "cos_sessions_list": {
      const params = new URLSearchParams();
      if (args.projectId) params.set("projectId", String(args.projectId));
      if (args.limit) params.set("limit", String(args.limit));
      const qs = params.toString();
      return cosRequest("GET", `/v1/sessions${qs ? `?${qs}` : ""}`);
    }
    case "cos_session_get": {
      const id = encodeURIComponent(String(args.sessionId || ""));
      const session = await cosRequest("GET", `/v1/sessions/${id}`);
      const events =
        args.includeEvents === false ? null : await cosRequest("GET", `/v1/sessions/${id}/events`).catch(() => null);
      return { session, ...(events ? { events } : {}) };
    }
    case "cos_send": {
      const payload = {
        id: String(args.id || crypto.randomUUID()),
        text: String(args.text || ""),
        ...(args.sessionId ? { sessionId: String(args.sessionId) } : {}),
        ...(args.projectId ? { projectId: String(args.projectId) } : {}),
        ...(args.model ? { model: String(args.model) } : {}),
        ...(args.reasoningEffort ? { reasoningEffort: String(args.reasoningEffort) } : {}),
      };
      return cosRequest("POST", "/v1/inputs", payload);
    }
    case "cos_stop": {
      if (args.inputId) {
        return cosRequest("POST", `/v1/inputs/${encodeURIComponent(String(args.inputId))}/cancel`, {});
      }
      if (!args.sessionId) throw new Error("Provide sessionId or inputId");
      return cosRequest("POST", `/v1/sessions/${encodeURIComponent(String(args.sessionId))}/stop`, {});
    }
    case "cos_agents_list":
      return cosRequest("GET", "/v1/agents");
    case "cos_workers_list": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      const workers = await cosRequest("GET", `/v1/workers/${owner}`);
      const reports =
        args.includeReports === false
          ? null
          : await cosRequest("GET", `/v1/workers/${owner}/reports`).catch(() => null);
      return { workers, ...(reports ? { reports } : {}) };
    }
    case "cos_workers_spawn": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      const payload = {
        workers: Array.isArray(args.workers) ? args.workers : [],
        ...(args.projectId ? { projectId: String(args.projectId) } : {}),
        ...(args.runId ? { runId: String(args.runId) } : {}),
        ...(args.context ? { context: String(args.context) } : {}),
      };
      return cosRequest("POST", `/v1/workers/${owner}/spawn`, payload);
    }
    case "cos_workers_message": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      return cosRequest("POST", `/v1/workers/${owner}/message`, {
        workerId: String(args.workerId || ""),
        text: String(args.text || ""),
      });
    }
    case "cos_workers_ack": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      return cosRequest("POST", `/v1/workers/${owner}/ack`, {
        ...(Array.isArray(args.reportIds) ? { reportIds: args.reportIds } : {}),
      });
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function sendJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

export function startMcpStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      return;
    }
    const id = req.id;
    const isNotification = id === undefined || id === null;
    try {
      if (req.method === "initialize") {
        sendJsonRpc({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: PROTOCOL_VERSION,
            capabilities: { tools: {} },
            serverInfo: SERVER_INFO,
          },
        });
        return;
      }
      if (req.method === "notifications/initialized" || isNotification) {
        return;
      }
      if (req.method === "ping") {
        sendJsonRpc({ jsonrpc: "2.0", id, result: {} });
        return;
      }
      if (req.method === "tools/list") {
        sendJsonRpc({ jsonrpc: "2.0", id, result: { tools: COS_TOOLS } });
        return;
      }
      if (req.method === "tools/call") {
        const toolName = req.params?.name;
        const toolArgs = req.params?.arguments || {};
        try {
          const data = await handleCosToolCall(toolName, toolArgs);
          sendJsonRpc({
            jsonrpc: "2.0",
            id,
            result: {
              content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
            },
          });
        } catch (err) {
          sendJsonRpc({
            jsonrpc: "2.0",
            id,
            result: {
              isError: true,
              content: [{ type: "text", text: String(err?.message || err) }],
            },
          });
        }
        return;
      }
      sendJsonRpc({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${req.method}` },
      });
    } catch (err) {
      if (!isNotification) {
        sendJsonRpc({
          jsonrpc: "2.0",
          id,
          error: { code: -32603, message: String(err?.message || err) },
        });
      }
    }
  });
}

const isEntry = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isEntry) {
  startMcpStdioServer();
}
