#!/usr/bin/env node
/**
 * vibeos-mcp: the chatgpt.com facing MCP server for the cloud vibeOS session
 * service.
 *
 * It exposes the session service (vibe-sess, loopback HTTP with a bearer
 * token) to a remote MCP client such as ChatGPT. The tool catalogue is read
 * live from GET /v1/tools on every tools/list, so a tool that the service
 * adds or drops shows up here without a code change.
 *
 * Two transports:
 *   - stdio: the Antigravity and Claude Desktop path, the same shape as
 *     patches/stomp-mcp/server.mjs and patches/host-desktop-mcp/server.mjs.
 *   - HTTP: the chatgpt.com path. It serves the streamable HTTP MCP endpoint
 *     at /mcp, the OAuth 2.1 discovery and token routes ChatGPT needs, and a
 *     connector manifest at /.well-known/mcp.json.
 *
 * The token never appears in a log line, a response body or an error
 * message. It lives in a file with mode 0600.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

const SERVER_INFO = {
  name: "vibeos-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";

const DEFAULT_BASE_URL = "http://127.0.0.1:8798/v1";
const DEFAULT_TOKEN_FILE = path.join(
  os.homedir(),
  ".config",
  "vibe-sess",
  "token"
);
const DEFAULT_STATE_DIR = path.join(
  os.homedir(),
  ".local",
  "state",
  "vibeos-mcp"
);
const DEFAULT_HTTP_HOST = "127.0.0.1";
const DEFAULT_HTTP_PORT = 8799;
const OAUTH_CODE_TTL_MS = 10 * 60 * 1000;
const OAUTH_TOKEN_TTL_SEC = 3600;
const DEFAULT_TOOL_TIMEOUT_MS = 120000;
const MAX_BODY_BYTES = 32 * 1024 * 1024;

// The identity the plugin acts as. The session service keys its leases and
// its job ownership by this name, so every request carries it.
const OWNER_ID = process.env.VIBEOS_OWNER || "vida";

function resolveBaseUrl() {
  const raw =
    process.env.VIBEOS_BASE_URL ||
    process.env.VIBE_SESS_URL ||
    "http://127.0.0.1:8798/v1";
  return raw.replace(/\/+$/, "");
}

function resolveTokenFile() {
  return (
    process.env.VIBEOS_TOKEN_FILE || process.env.VIBE_SESS_TOKEN_FILE || DEFAULT_TOKEN_FILE
  );
}

/**
 * The bearer token, read from the environment first and then from the token
 * file. The file is created with mode 0600 when it is missing, and its
 * contents are never printed.
 */
function loadToken() {
  const env = String(process.env.VIBEOS_TOKEN || process.env.VIBE_SESS_TOKEN || "").trim();
  if (env) return env;
  const file = resolveTokenFile();
  try {
    const text = fs.readFileSync(file, "utf8").trim();
    if (text) return text;
  } catch {
    // No token file yet: fall through to the empty token.
  }
  return "";
}

function writeTokenFile(token) {
  const file = resolveTokenFile();
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  fs.writeFileSync(tmp, `${token}\n`, { mode: 0o600 });
  fs.renameSync(tmp, file);
  try {
    fs.chmodSync(file, 0o600);
  } catch {}
  return file;
}

function timingSafeEquals(a, b) {
  const bufA = Buffer.from(String(a ?? ""), "utf8");
  const bufB = Buffer.from(String(b ?? ""), "utf8");
  if (bufA.length !== bufB.length) return false;
  let diff = 0;
  for (let i = 0; i < bufA.length; i += 1) diff |= bufA[i] ^ bufB[i];
  return diff === 0;
}

function readRawBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function sendJson(res, status, payload, headers = {}) {
  const body = Buffer.from(`${JSON.stringify(payload)}\n`, "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    ...headers,
  });
  res.end(body);
}

function sendText(res, status, text, contentType = "text/plain; charset=utf-8") {
  const body = Buffer.from(String(text), "utf8");
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": body.length,
  });
  res.end(body);
}

function applyCors(res, origin) {
  res.setHeader("Access-Control-Allow-Origin", origin || "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Content-Type, Authorization, Mcp-Session-Id, MCP-Protocol-Version, Last-Event-ID"
  );
  res.setHeader("Access-Control-Expose-Headers", "Mcp-Session-Id, WWW-Authenticate");
}

/**
 * One call to the session service.
 *
 * Returns the parsed JSON body and the HTTP status. A non 2xx status comes
 * back as an error object rather than a thrown exception, so the caller can
 * report the service's own message.
 */
async function serviceFetch(pathname, { method = "GET", body = null, accept = "application/json" } = {}) {
  const base = resolveBaseUrl();
  const url = `${base}${pathname}`;
  const headers = { Accept: accept };
  const token = loadToken();
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== null) headers["Content-Type"] = "application/json";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), DEFAULT_TOOL_TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      method,
      headers,
      body: body === null ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const contentType = String(res.headers.get("content-type") || "");
    if (!contentType.includes("application/json")) {
      // The screenshot route answers with PNG bytes, so the body is kept as
      // bytes and handed back base64 encoded.
      const buf = Buffer.from(await res.arrayBuffer());
      return {
        ok: res.ok,
        status: res.status,
        contentType,
        text: buf.toString("utf8"),
        base64: buf.toString("base64"),
        json: null,
      };
    }
    const text = await res.text();
    let json = null;
    try {
      json = JSON.parse(text);
    } catch {}
    return { ok: res.ok, status: res.status, contentType, text, json };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      contentType: "",
      text: "",
      json: null,
      error: err?.name === "AbortError" ? "the session service timed out" : String(err?.message || err),
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The tool catalogue, read live from the service.
 *
 * The shape is exactly what the service returns: an array of objects with
 * name, description and inputSchema. Nothing is renamed and nothing is
 * dropped: a tool that the service does not have is not offered here, and a
 * tool the service adds appears on the next tools/list.
 */
export async function fetchToolCatalogue(fetchImpl = serviceFetch) {
  const res = await fetchImpl("/tools", { method: "GET" });
  if (!res.ok || !res.json) {
    const message =
      (res.json && res.json.error && res.json.error.message) ||
      res.error ||
      `the session service answered ${res.status} on /v1/tools`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  const items = Array.isArray(res.json.tools) ? res.json.tools : [];
  return {
    tools: items.map((t) => ({
      name: String(t.name || ""),
      description: String(t.description || ""),
      inputSchema: t.inputSchema && typeof t.inputSchema === "object" ? t.inputSchema : { type: "object" },
    })),
    count: Number(res.json.count ?? items.length),
    source: String(res.json.source || ""),
  };
}

/**
 * The MCP tool definitions this server exposes.
 *
 * Every catalogue entry becomes one MCP tool, with the service's own JSON
 * Schema as the input schema. The session, job and desktop surfaces are
 * reached through the same tools plus the dedicated helpers below.
 */
export async function buildToolDefinitions(fetchImpl = serviceFetch) {
  const catalogue = await fetchToolCatalogue(fetchImpl);
  const defs = catalogue.tools.map((t) => ({
    name: t.name,
    description: t.description,
    inputSchema: t.inputSchema,
  }));
  for (const extra of SESSION_TOOL_DEFINITIONS) {
    defs.push(extra);
  }
  return defs;
}

/**
 * The tools that wrap the session, job and desktop routes the service
 * exposes next to the tool catalogue. They are named so they cannot collide
 * with a catalogue tool: the service's tools are snake_case and start with
 * vm_, dbg_, app_ or instance_.
 */
export const SESSION_TOOL_DEFINITIONS = [
  {
    name: "vibeos_session_create",
    description:
      "Create a vibeOS session. kind 'vm' needs a preset (or snapshot path); kind 'desktop' opens the real vibeOS desktop guest at width x height.",
    inputSchema: {
      type: "object",
      properties: {
        kind: { type: "string", description: "vm or desktop. Default vm." },
        preset: { type: "string", description: "Built-in preset name (msdos, winxp, win98) or a snapshot path, for a vm session." },
        snapshot: { type: "string", description: "Snapshot path for a vm session." },
        width: { type: "integer", description: "Desktop width in pixels. Default 1280." },
        height: { type: "integer", description: "Desktop height in pixels. Default 800." },
      },
    },
  },
  {
    name: "vibeos_session_list",
    description: "List every live vibeOS session with its kind, preset, size and age.",
    inputSchema: { type: "object", properties: {} },
  },
  {
    name: "vibeos_session_get",
    description: "Show one vibeOS session by id.",
    inputSchema: {
      type: "object",
      properties: { session_id: { type: "string", description: "The session id." } },
      required: ["session_id"],
    },
  },
  {
    name: "vibeos_session_destroy",
    description: "Destroy a vibeOS session and release its lease.",
    inputSchema: {
      type: "object",
      properties: { session_id: { type: "string", description: "The session id." } },
      required: ["session_id"],
    },
  },
  {
    name: "vibeos_session_lease",
    description:
      "Take or release the exclusive lease on a session. Take it with action 'acquire', release it with action 'release'. The lease keeps two agents from driving one framebuffer at once.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string", description: "The session id." },
        action: { type: "string", description: "acquire or release. Default acquire." },
        ttl_secs: { type: "integer", description: "Lease lifetime in seconds. Default 300." },
      },
      required: ["session_id"],
    },
  },
  {
    name: "vibeos_session_screenshot",
    description: "Take a PNG screenshot of a vibeOS session. The image comes back as an MCP image content block.",
    inputSchema: {
      type: "object",
      properties: { session_id: { type: "string", description: "The session id." } },
      required: ["session_id"],
    },
  },
  {
    name: "vibeos_desktop_input",
    description:
      "Drive a desktop session: action 'key' (for example 'ctrl+t'), 'type' (text), 'click' (x, y, button) or 'move' (x, y).",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string", description: "The desktop session id." },
        action: { type: "string", description: "key, type, click or move." },
        value: { type: "string", description: "The key chord or the text to type." },
        x: { type: "integer", description: "X coordinate for click and move." },
        y: { type: "integer", description: "Y coordinate for click and move." },
        button: { type: "integer", description: "Mouse button for click. Default 1." },
      },
      required: ["session_id", "action"],
    },
  },
  {
    name: "vibeos_job_submit",
    description:
      "Queue a shell command on the devbox and run it. The job runs in the background; poll vibeos_job_status and vibeos_job_log for the result.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command line to run." },
        cwd: { type: "string", description: "The working directory. Default the vibeOS repo root." },
      },
      required: ["command"],
    },
  },
  {
    name: "vibeos_job_submit_and_wait",
    description:
      "Queue a shell command on the devbox and wait for it to finish. Returns the job state and the tail of its log.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command line to run." },
        cwd: { type: "string", description: "The working directory. Default the vibeOS repo root." },
        timeout_secs: { type: "integer", description: "How long to wait in seconds. Default 300." },
      },
      required: ["command"],
    },
  },
  {
    name: "vibeos_job_status",
    description: "Show one queued devbox job: its state, exit code and elapsed time.",
    inputSchema: {
      type: "object",
      properties: { job_id: { type: "string", description: "The job id." } },
      required: ["job_id"],
    },
  },
  {
    name: "vibeos_job_log",
    description: "Read the log of one queued devbox job.",
    inputSchema: {
      type: "object",
      properties: { job_id: { type: "string", description: "The job id." } },
      required: ["job_id"],
    },
  },
  {
    name: "vibeos_job_cancel",
    description: "Cancel a running devbox job.",
    inputSchema: {
      type: "object",
      properties: { job_id: { type: "string", description: "The job id." } },
      required: ["job_id"],
    },
  },
  {
    name: "vibeos_health",
    description: "Check the vibeOS session service and the vibeBox daemon behind it.",
    inputSchema: { type: "object", properties: {} },
  },
];

/**
 * Runs one catalogue tool against the service.
 *
 * The call goes to POST /v1/tools/{name} with the arguments as the body.
 * The service accepts either {"arguments": {...}} or the bare object; the
 * bare object is used here, which is the shape the service parses at
 * src/routes.rs:62.
 */
export async function callServiceTool(name, args = {}) {
  const res = await serviceFetch(`/tools/${encodeURIComponent(name)}`, {
    method: "POST",
    body: args && typeof args === "object" ? args : {},
  });
  if (!res.ok) {
    const message =
      (res.json && res.json.error && res.json.error.message) ||
      res.error ||
      `the session service answered ${res.status}`;
    const err = new Error(message);
    err.status = res.status;
    throw err;
  }
  return res.json;
}

/**
 * Runs one of the session, job and desktop helpers.
 */
export async function callSessionTool(name, args = {}) {
  const a = args && typeof args === "object" ? args : {};
  switch (name) {
    case "vibeos_health": {
      const res = await serviceFetch("/health", { method: "GET" });
      if (!res.ok) {
        return { ok: false, status: res.status, error: res.error || `the service answered ${res.status}` };
      }
      return res.json;
    }
    case "vibeos_session_create": {
      const body = { owner: OWNER_ID };
      if (a.kind) body.kind = String(a.kind);
      if (a.preset) body.preset = String(a.preset);
      if (a.snapshot) body.snapshot = String(a.snapshot);
      if (a.width !== undefined) body.width = Number(a.width);
      if (a.height !== undefined) body.height = Number(a.height);
      const res = await serviceFetch("/sessions", { method: "POST", body });
      if (!res.ok) throw serviceError(res, "creating the session");
      return res.json;
    }
    case "vibeos_session_list": {
      const res = await serviceFetch("/sessions", { method: "GET" });
      if (!res.ok) throw serviceError(res, "listing the sessions");
      return res.json;
    }
    case "vibeos_session_get": {
      const id = requireString(a.session_id, "session_id");
      const res = await serviceFetch(`/sessions/${encodeURIComponent(id)}`, { method: "GET" });
      if (!res.ok) throw serviceError(res, "reading the session");
      return res.json;
    }
    case "vibeos_session_destroy": {
      const id = requireString(a.session_id, "session_id");
      const res = await serviceFetch(`/sessions/${encodeURIComponent(id)}`, {
        method: "DELETE",
        body: { owner: OWNER_ID },
      });
      if (!res.ok) throw serviceError(res, "destroying the session");
      return res.json;
    }
    case "vibeos_session_lease": {
      const id = requireString(a.session_id, "session_id");
      const action = String(a.action || "acquire").toLowerCase();
      if (action === "release") {
        const res = await serviceFetch(`/sessions/${encodeURIComponent(id)}/lease`, {
          method: "DELETE",
          body: { owner: OWNER_ID },
        });
        if (!res.ok) throw serviceError(res, "releasing the lease");
        return res.json;
      }
      const body = { owner: OWNER_ID };
      if (a.ttl_secs !== undefined) body.ttl_secs = Number(a.ttl_secs);
      const res = await serviceFetch(`/sessions/${encodeURIComponent(id)}/lease`, {
        method: "POST",
        body,
      });
      if (!res.ok) throw serviceError(res, "acquiring the lease");
      return res.json;
    }
    case "vibeos_session_screenshot": {
      const id = requireString(a.session_id, "session_id");
      const res = await serviceFetch(`/sessions/${encodeURIComponent(id)}/screenshot.png`, {
        method: "GET",
        accept: "image/png",
      });
      if (!res.ok) throw serviceError(res, "taking the screenshot");
      return {
        pngBase64: res.base64 || "",
        contentType: res.contentType || "image/png",
        sessionId: id,
      };
    }
    case "vibeos_desktop_input": {
      const id = requireString(a.session_id, "session_id");
      const body = { action: String(a.action || ""), owner: OWNER_ID };
      if (a.value !== undefined) body.value = String(a.value);
      if (a.x !== undefined) body.x = Number(a.x);
      if (a.y !== undefined) body.y = Number(a.y);
      if (a.button !== undefined) body.button = Number(a.button);
      const res = await serviceFetch(`/sessions/${encodeURIComponent(id)}/input`, {
        method: "POST",
        body,
      });
      if (!res.ok) throw serviceError(res, "sending the input");
      return res.json;
    }
    case "vibeos_job_submit": {
      const body = { command: requireString(a.command, "command"), owner: OWNER_ID };
      if (a.cwd) body.cwd = String(a.cwd);
      const res = await serviceFetch("/jobs", { method: "POST", body });
      if (!res.ok) throw serviceError(res, "queueing the job");
      return res.json;
    }
    case "vibeos_job_submit_and_wait": {
      const body = { command: requireString(a.command, "command"), owner: OWNER_ID };
      if (a.cwd) body.cwd = String(a.cwd);
      const res = await serviceFetch("/jobs", { method: "POST", body });
      if (!res.ok) throw serviceError(res, "queueing the job");
      const job = res.json;
      const timeoutSec = Math.max(1, Number(a.timeout_secs ?? 300));
      const deadline = Date.now() + timeoutSec * 1000;
      let state = job;
      while (Date.now() < deadline) {
        const statusRes = await serviceFetch(`/jobs/${encodeURIComponent(job.job_id)}`, {
          method: "GET",
        });
        if (!statusRes.ok) break;
        state = statusRes.json;
        if (["done", "failed", "cancelled"].includes(String(state.state))) break;
        await sleep(1000);
      }
      const logRes = await serviceFetch(`/jobs/${encodeURIComponent(job.job_id)}/log`, {
        method: "GET",
        accept: "text/plain",
      });
      return {
        job_id: job.job_id,
        state: state.state,
        exit_code: state.exit_code ?? null,
        elapsed_ms: state.elapsed_ms ?? null,
        log: logRes.text ?? "",
      };
    }
    case "vibeos_job_status": {
      const id = requireString(a.job_id, "job_id");
      const res = await serviceFetch(`/jobs/${encodeURIComponent(id)}`, { method: "GET" });
      if (!res.ok) throw serviceError(res, "reading the job");
      return res.json;
    }
    case "vibeos_job_log": {
      const id = requireString(a.job_id, "job_id");
      const res = await serviceFetch(`/jobs/${encodeURIComponent(id)}/log`, {
        method: "GET",
        accept: "text/plain",
      });
      if (!res.ok) throw serviceError(res, "reading the job log");
      return { job_id: id, log: res.text ?? "" };
    }
    case "vibeos_job_cancel": {
      const id = requireString(a.job_id, "job_id");
      const res = await serviceFetch(`/jobs/${encodeURIComponent(id)}/cancel`, {
        method: "POST",
        body: { owner: OWNER_ID },
      });
      if (!res.ok) throw serviceError(res, "cancelling the job");
      return res.json;
    }
    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

function serviceError(res, what) {
  const message =
    (res.json && res.json.error && res.json.error.message) || res.error || `the session service answered ${res.status}`;
  const err = new Error(`${what} failed: ${message}`);
  err.status = res.status;
  return err;
}

function requireString(value, field) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`${field} is required`);
  return text;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * The catalogue cache.
 *
 * A tools/call has to know the service's tool list to reject a tool the
 * service does not have, so the list is fetched once and kept for a short
 * while. The cache is what makes the binding dynamic: a tool the service
 * adds shows up after the cache expires, and one it drops disappears.
 */
const catalogueCache = new Map();
const CATALOGUE_TTL_MS = 15000;

/**
 * The tool names the service currently offers.
 */
export async function currentCatalogueNames(fetchImpl = serviceFetch) {
  const key = fetchImpl === serviceFetch ? "default" : "custom";
  const hit = catalogueCache.get(key);
  const now = Date.now();
  if (hit && now - hit.at < CATALOGUE_TTL_MS) {
    return hit.names;
  }
  const catalogue = await fetchToolCatalogue(fetchImpl);
  const names = new Set(catalogue.tools.map((t) => t.name));
  catalogueCache.set(key, { at: now, names });
  return names;
}

/**
 * Runs one tool call and turns the result into MCP content.
 */
export async function executeVibeosTool(name, args = {}, ctx = {}) {
  const toolName = String(name || "");
  if (toolName.startsWith("vibeos_")) {
    return formatResult(await callSessionTool(toolName, args));
  }
  // A catalogue tool is one the service really has. A name it does not have
  // is refused rather than forwarded.
  const names = ctx.catalogueNames || (await currentCatalogueNames(ctx.fetchImpl));
  if (!names.has(toolName)) {
    throw new Error(`Unknown tool: ${toolName}`);
  }
  return formatResult(await callServiceTool(toolName, args));
}

/**
 * Turns a tool result into MCP content blocks.
 *
 * A screenshot comes back as an image block with the PNG bytes. Everything
 * else comes back as JSON text.
 */
function formatResult(result) {
  if (result && typeof result === "object" && typeof result.pngBase64 === "string") {
    return [
      { type: "text", text: `Screenshot for session ${result.sessionId || ""}`.trim() },
      { type: "image", data: result.pngBase64, mimeType: result.contentType || "image/png" },
    ];
  }
  return [{ type: "text", text: JSON.stringify(result, null, 2) }];
}

/**
 * The MCP request handler, shared by the stdio and the HTTP transports.
 */
export async function handleRpcMessage(msg, ctx = {}) {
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
    try {
      const tools = await buildToolDefinitions(ctx.fetchImpl);
      return { jsonrpc: "2.0", id, result: { tools } };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        error: {
          code: -32000,
          message: `the vibeOS session service is not reachable: ${err?.message || String(err)}`,
        },
      };
    }
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const toolArgs = params?.arguments || {};
    try {
      const content = await executeVibeosTool(toolName, toolArgs, ctx);
      return { jsonrpc: "2.0", id, result: { content, isError: false } };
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

  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Unknown method: ${method}` },
  };
}

/**
 * The stdio transport, the shape Antigravity and Claude Desktop use.
 */
export function startStdioServer() {
  const rl = readline.createInterface({ input: process.stdin, terminal: false });
  const pending = new Set();
  rl.on("line", (line) => {
    const trimmed = String(line || "").trim();
    if (!trimmed) return;
    let parsed;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      return;
    }
    // The tools/list call reads the catalogue over HTTP, so the reply is
    // slower than the line. The pending set keeps the process alive until
    // every reply is written.
    const work = handleRpcMessage(parsed, {}).then((resp) => {
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  });
  rl.on("close", () => {
    if (pending.size === 0) {
      process.exit(0);
      return;
    }
    Promise.allSettled([...pending]).then(() => process.exit(0));
  });
}

/**
 * The OAuth 2.1 side ChatGPT needs before it will call a remote MCP server.
 *
 * The owner token is the same bearer token the session service uses. The
 * authorize page asks for it, so a connector can be pointed at this server
 * without pasting a long lived secret into chatgpt.com.
 */
function createOAuthState(token) {
  const codes = new Map();
  const accessTokens = new Map();
  const refreshTokens = new Map();
  const clients = new Map();

  function randomToken() {
    return crypto.randomBytes(32).toString("hex");
  }

  function base64UrlSha256(value) {
    return crypto.createHash("sha256").update(String(value)).digest("base64url");
  }

  return {
    clients,
    randomToken,
    base64UrlSha256,
    codes,
    accessTokens,
    refreshTokens,
    isOwnerToken(candidate) {
      return timingSafeEquals(candidate, token);
    },
    validAccessToken(candidate) {
      if (!candidate) return false;
      if (timingSafeEquals(candidate, token)) return true;
      const entry = accessTokens.get(candidate);
      if (!entry) return false;
      if (Date.now() > entry.expiresAt) {
        accessTokens.delete(candidate);
        return false;
      }
      return true;
    },
  };
}

function renderAuthorizeForm(body, errorMessage) {
  const fields = [
    "client_id",
    "redirect_uri",
    "state",
    "code_challenge",
    "code_challenge_method",
    "response_type",
    "scope",
  ]
    .map(
      (name) =>
        `<input type="hidden" name="${name}" value="${escapeHtml(String(body?.[name] ?? ""))}" />`
    )
    .join("\n");
  const banner = errorMessage
    ? `<p class="err">${escapeHtml(errorMessage)}</p>`
    : "<p>Enter the vibeOS owner token to authorize this connector.</p>";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>vibeOS MCP connector authorization</title>
<style>
body { font-family: system-ui, sans-serif; background: #0c0908; color: #f3ece7; margin: 0; }
main { max-width: 34rem; margin: 12vh auto; padding: 2rem; }
h1 { font-size: 1.35rem; }
input[type=text], input[type=password] { width: 100%; padding: .6rem; background: #161110; color: #f3ece7; border: 1px solid #3a2f2b; }
button { margin-top: 1rem; padding: .6rem 1.2rem; }
.err { color: #ff9b8a; }
</style>
</head>
<body>
<main>
<h1>vibeOS MCP connector</h1>
${banner}
<form method="POST" action="/oauth/authorize">
${fields}
<label for="owner_token">Owner token</label>
<input id="owner_token" type="password" name="owner_token" autocomplete="off" />
<button type="submit">Authorize</button>
</form>
</main>
</body>
</html>`;
}

function escapeHtml(value) {
  return String(value)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/**
 * The HTTP transport: the chatgpt.com path.
 */
export function createHttpServer(options = {}) {
  const host = options.host || process.env.VIBEOS_HTTP_HOST || DEFAULT_HTTP_HOST;
  const port = Number(options.port ?? process.env.VIBEOS_HTTP_PORT ?? DEFAULT_HTTP_PORT);
  const token = options.token || loadToken();
  const oauth = createOAuthState(token);
  const stateDir = options.stateDir || DEFAULT_STATE_DIR;
  let server = null;
  let boundPort = port;

  const configuredPublicUrl = String(
    options.publicUrl || process.env.VIBEOS_PUBLIC_URL || ""
  )
    .trim()
    .replace(/\/+$/, "");

  function publicUrl(req) {
    if (configuredPublicUrl) return configuredPublicUrl;
    const hostHeader = String(req.headers["x-forwarded-host"] || req.headers.host || `${host}:${boundPort}`);
    const isLoopback = /^(127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/i.test(hostHeader);
    const forwardedProto = String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim();
    const proto = forwardedProto || (isLoopback ? "http" : "https");
    return `${proto}://${hostHeader}`;
  }

  function extractAuthToken(req, parsedUrl) {
    const auth = String(req.headers.authorization || "");
    if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
    const q = parsedUrl.searchParams.get("token");
    return q ? q.trim() : "";
  }

  async function handleRequest(req, res) {
    const parsedUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const pathname = parsedUrl.pathname;
    const method = (req.method || "GET").toUpperCase();
    const base = publicUrl(req);

    applyCors(res, req.headers.origin);
    if (method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    // The connector manifest, the file a chatgpt.com connector points at.
    if (method === "GET" && (pathname === "/.well-known/mcp.json" || pathname === "/mcp.json")) {
      return sendJson(res, 200, {
        mcpServers: {
          "vibeos": {
            type: "streamable-http",
            url: `${base}/mcp`,
          },
        },
        name: "vibeOS",
        description: "The vibeOS session service: vibeBox guests, desktop guests and devbox jobs.",
        version: SERVER_INFO.version,
      });
    }

    // OAuth 2.1 discovery.
    if (method === "GET" && pathname === "/.well-known/oauth-protected-resource") {
      return sendJson(res, 200, {
        resource: `${base}/mcp`,
        authorization_servers: [base],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
      });
    }
    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-authorization-server" ||
        pathname === "/.well-known/openid-configuration")
    ) {
      return sendJson(res, 200, {
        issuer: base,
        authorization_endpoint: `${base}/oauth/authorize`,
        token_endpoint: `${base}/oauth/token`,
        registration_endpoint: `${base}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
      });
    }

    // Dynamic client registration (RFC 7591).
    if (method === "POST" && pathname === "/oauth/register") {
      const raw = await readRawBody(req);
      const text = raw.toString("utf8");
      let body = {};
      try {
        body = text.trim() ? JSON.parse(text) : {};
      } catch {
        body = {};
      }
      const clientId = `mcp_${crypto.randomBytes(12).toString("hex")}`;
      oauth.clients.set(clientId, {
        client_id: clientId,
        client_name: String(body.client_name || "Remote MCP Client"),
        redirect_uris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [],
        created_at: Math.floor(Date.now() / 1000),
      });
      return sendJson(res, 201, {
        client_id: clientId,
        client_name: String(body.client_name || "Remote MCP Client"),
        redirect_uris: Array.isArray(body.redirect_uris) ? body.redirect_uris : [],
        token_endpoint_auth_method: "none",
      });
    }

    // The authorize page.
    if (method === "GET" && pathname === "/oauth/authorize") {
      const body = Object.fromEntries(parsedUrl.searchParams.entries());
      return sendText(res, 200, renderAuthorizeForm(body, ""), "text/html; charset=utf-8");
    }

    if (method === "POST" && pathname === "/oauth/authorize") {
      const raw = await readRawBody(req);
      let body = {};
      try {
        body = Object.fromEntries(new URLSearchParams(raw.toString("utf8")).entries());
      } catch {
        body = {};
      }
      if (!oauth.isOwnerToken(String(body.owner_token || "").trim())) {
        if (String(req.headers.accept || "").includes("application/json")) {
          return sendJson(res, 403, {
            error: "access_denied",
            error_description: "Invalid owner token",
          });
        }
        return sendText(res, 403, renderAuthorizeForm(body, "Invalid owner token."), "text/html; charset=utf-8");
      }
      const redirectUri = String(body.redirect_uri || "").trim();
      const codeChallenge = String(body.code_challenge || "").trim();
      const clientId = String(body.client_id || "").trim();
      const state = String(body.state || "");
      if (!redirectUri) {
        return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri required" });
      }
      let parsedRedirect;
      try {
        parsedRedirect = new URL(redirectUri);
      } catch {
        return sendJson(res, 400, { error: "invalid_request", error_description: "Invalid redirect_uri" });
      }
      if (parsedRedirect.protocol !== "https:" && parsedRedirect.protocol !== "http:") {
        return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri must be http/https" });
      }
      if (!codeChallenge || String(body.code_challenge_method || "") !== "S256") {
        return sendJson(res, 400, { error: "invalid_request", error_description: "PKCE S256 required" });
      }
      const registered = oauth.clients.get(clientId);
      if (registered && registered.redirect_uris.length > 0 && !registered.redirect_uris.includes(redirectUri)) {
        return sendJson(res, 400, { error: "invalid_request", error_description: "redirect_uri not registered" });
      }
      const code = crypto.randomBytes(24).toString("hex");
      oauth.codes.set(code, {
        clientId,
        redirectUri,
        codeChallenge,
        scope: String(body.scope || "mcp"),
        expiresAt: Date.now() + OAUTH_CODE_TTL_MS,
      });
      parsedRedirect.searchParams.set("code", code);
      if (state) parsedRedirect.searchParams.set("state", state);
      if (String(req.headers.accept || "").includes("application/json")) {
        return sendJson(res, 200, { code, state, redirect_uri: parsedRedirect.toString() });
      }
      res.writeHead(302, { Location: parsedRedirect.toString() });
      res.end();
      return undefined;
    }

    if (method === "POST" && pathname === "/oauth/token") {
      const raw = await readRawBody(req);
      const contentType = String(req.headers["content-type"] || "");
      let body = {};
      try {
        if (contentType.includes("application/json")) {
          const text = raw.toString("utf8");
          body = text.trim() ? JSON.parse(text) : {};
        } else {
          body = Object.fromEntries(new URLSearchParams(raw.toString("utf8")).entries());
        }
      } catch {
        body = {};
      }
      const grantType = String(body.grant_type || "");
      if (grantType === "authorization_code") {
        const code = String(body.code || "");
        const verifier = String(body.code_verifier || "");
        const redirectUri = String(body.redirect_uri || "");
        const clientId = String(body.client_id || "");
        const entry = oauth.codes.get(code);
        oauth.codes.delete(code);
        if (!entry || Date.now() > entry.expiresAt) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "Invalid or expired code" });
        }
        if (entry.clientId && clientId && entry.clientId !== clientId) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "client_id mismatch" });
        }
        if (entry.redirectUri !== redirectUri) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "redirect_uri mismatch" });
        }
        if (!verifier) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "code_verifier required" });
        }
        if (!timingSafeEquals(oauth.base64UrlSha256(verifier), entry.codeChallenge)) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "PKCE verification failed" });
        }
        const accessToken = oauth.randomToken();
        const refreshToken = oauth.randomToken();
        oauth.accessTokens.set(accessToken, {
          clientId: entry.clientId,
          scope: entry.scope,
          expiresAt: Date.now() + OAUTH_TOKEN_TTL_SEC * 1000,
        });
        oauth.refreshTokens.set(refreshToken, { clientId: entry.clientId, scope: entry.scope });
        return sendJson(res, 200, {
          access_token: accessToken,
          token_type: "Bearer",
          expires_in: OAUTH_TOKEN_TTL_SEC,
          refresh_token: refreshToken,
          scope: entry.scope,
        });
      }
      if (grantType === "refresh_token") {
        const refresh = String(body.refresh_token || "");
        const entry = oauth.refreshTokens.get(refresh);
        if (!entry) {
          return sendJson(res, 400, { error: "invalid_grant", error_description: "Unknown refresh token" });
        }
        const accessToken = oauth.randomToken();
        oauth.accessTokens.set(accessToken, {
          clientId: entry.clientId,
          scope: entry.scope,
          expiresAt: Date.now() + OAUTH_TOKEN_TTL_SEC * 1000,
        });
        return sendJson(res, 200, {
          access_token: accessToken,
          token_type: "Bearer",
          expires_in: OAUTH_TOKEN_TTL_SEC,
          scope: entry.scope,
        });
      }
      return sendJson(res, 400, { error: "unsupported_grant_type", error_description: grantType });
    }

    // The MCP endpoint itself.
    if (pathname === "/mcp") {
      const presented = extractAuthToken(req, parsedUrl);
      if (!oauth.validAccessToken(presented)) {
        return sendJson(
          res,
          401,
          { error: "unauthorized", message: "Valid Bearer token required" },
          { "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }
        );
      }
      if (method === "GET") {
        // The streamable HTTP transport keeps the stream open; ChatGPT posts
        // instead, so the GET here answers with the empty event stream.
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
        });
        res.write(": connected\n\n");
        const keepalive = setInterval(() => {
          try {
            res.write(": ping\n\n");
          } catch {
            clearInterval(keepalive);
          }
        }, 25000);
        req.on("close", () => clearInterval(keepalive));
        return undefined;
      }
      if (method === "POST") {
        const raw = await readRawBody(req);
        let parsed = null;
        try {
          parsed = JSON.parse(raw.toString("utf8"));
        } catch {
          return sendJson(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
        }
        const resp = await handleRpcMessage(parsed, {});
        if (!resp) {
          res.writeHead(202, { "Content-Type": "application/json" });
          res.end();
          return undefined;
        }
        return sendJson(res, 200, resp);
      }
      if (method === "DELETE") {
        res.writeHead(204);
        res.end();
        return undefined;
      }
      return sendJson(res, 405, { error: "method_not_allowed" });
    }

    // A small status page, handy from a shell.
    return sendJson(res, 200, {
      ok: true,
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      base_url: resolveBaseUrl(),
      token_configured: Boolean(token),
      state_dir: stateDir,
    });
  }

  return {
    async start() {
      if (!server) {
        server = http.createServer((req, res) => {
          handleRequest(req, res).catch((err) => {
            if (!res.headersSent) {
              sendJson(res, 500, { error: "internal_error", message: String(err?.message || err) });
            } else {
              res.end();
            }
          });
        });
        await new Promise((resolve, reject) => {
          server.once("error", reject);
          server.listen(port, host, () => {
            server.removeListener("error", reject);
            const addr = server.address();
            boundPort = addr && typeof addr === "object" ? addr.port : port;
            resolve();
          });
        });
      }
      return this.getState();
    },
    async stop() {
      if (server) {
        const srv = server;
        server = null;
        await new Promise((resolve) => srv.close(() => resolve()));
      }
      return this.getState();
    },
    getState() {
      return {
        name: SERVER_INFO.name,
        version: SERVER_INFO.version,
        host,
        port: boundPort,
        localUrl: `http://${host}:${boundPort}`,
        mcpPath: "/mcp",
        baseUrl: resolveBaseUrl(),
        tokenConfigured: Boolean(token),
        tokenMasked: token ? `${token.slice(0, 4)}...${token.slice(-2)}` : "",
      };
    },
    handleRequest,
  };
}

/**
 * The CLI: `node server.mjs serve` runs the HTTP transport, `node server.mjs
 * token` prints the token, `node server.mjs tools` lists the catalogue.
 */
async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0] || "stdio";
  if (cmd === "serve") {
    const portArg = argv.indexOf("--port");
    const hostArg = argv.indexOf("--host");
    const publicUrlArg = argv.indexOf("--public-url");
    const server = createHttpServer({
      port: portArg !== -1 ? Number(argv[portArg + 1]) : undefined,
      host: hostArg !== -1 ? argv[hostArg + 1] : undefined,
      publicUrl: publicUrlArg !== -1 ? argv[publicUrlArg + 1] : undefined,
    });
    await server.start();
    const state = server.getState();
    process.stdout.write(`${JSON.stringify(state, null, 2)}\n`);
    return;
  }
  if (cmd === "token") {
    const token = loadToken();
    if (!token) {
      const fresh = crypto.randomBytes(32).toString("hex");
      writeTokenFile(fresh);
      process.stdout.write(`${fresh}\n`);
      return;
    }
    process.stdout.write(`${token}\n`);
    return;
  }
  if (cmd === "tools") {
    const catalogue = await fetchToolCatalogue();
    process.stdout.write(`${JSON.stringify(catalogue, null, 2)}\n`);
    return;
  }
  if (cmd === "health") {
    const res = await serviceFetch("/health", { method: "GET" });
    process.stdout.write(`${JSON.stringify(res.json ?? { status: res.status, error: res.error }, null, 2)}\n`);
    return;
  }
  startStdioServer();
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    process.stderr.write(`vibeos-mcp: ${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
