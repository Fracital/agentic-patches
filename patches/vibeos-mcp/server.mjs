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

import { execFile, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  BOT_AND_AGENT_TOOL_DEFS,
  isBotOrAgentTool,
  handleBotOrAgentTool,
} from "./bot-tools.mjs";
import {
  createGithubDeployment,
  resolveRepoFromGitDir,
  extractDeployUrlFromOutput,
} from "../../tools/gh-deployments.mjs";

// Ensure local toolchain binaries resolve even when spawned by systemd or Chat On Steroids.
const EXTRA_PATH_DIRS = [
  "/home/dev/.local/bin",
  "/home/dev/.cargo/bin",
  "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin",
];
{
  const parts = String(process.env.PATH || "").split(path.delimiter).filter(Boolean);
  for (const dir of [...EXTRA_PATH_DIRS].reverse()) {
    if (!parts.includes(dir)) parts.unshift(dir);
  }
  process.env.PATH = parts.join(path.delimiter);
}

const SERVER_INFO = {
  name: "vibeos-mcp",
  version: "1.0.0",
  icons: [
    {
      src: "https://holywisp-mcp.int.eli.gift/icon.png",
      mimeType: "image/png",
      sizes: ["669x669"],
    },
  ],
};

const PROTOCOL_VERSION = "2024-11-05";
const DEFAULT_UPSTREAM_TIMEOUT_MS = 8000;
const DEFAULT_UPSTREAM_CACHE_MS = 30000;
const DEFAULT_LIST_TOOLS_TIMEOUT_MS = 5000;

const DEFAULT_FEDERATED_UPSTREAMS = [
  {
    name: "holywisp",
    command: "/home/dev/.local/bin/holywisp",
    args: ["mcp"],
  },
  {
    name: "stomp",
    command: "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
    args: ["/home/dev/src/agentic-patches/patches/stomp-mcp/server.mjs"],
  },
  {
    name: "holt",
    command: "/home/dev/.local/bin/holt-mcp",
    args: [],
  },
  {
    name: "idalib",
    command: "/home/dev/.local/bin/idalib-mcp",
    args: ["--stdio"],
  },
  {
    name: "kali",
    command: "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
    args: ["/home/dev/src/agentic-patches/patches/kali-mcp/server.mjs"],
  },
  {
    name: "host-desktop",
    command: "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
    args: ["/home/dev/src/agentic-patches/patches/host-desktop-mcp/server.mjs"],
  },
  {
    name: "host-diag",
    command: "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
    args: ["/home/dev/src/agentic-patches/patches/host-diag-mcp/server.mjs"],
  },
  {
    name: "electron-chat",
    command: "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
    args: ["/home/dev/src/agentic-patches/patches/electron-chat-mcp/server.mjs"],
  },
  {
    name: "cos",
    command: "/home/dev/.local/opt/node-v24.22.3-linux-x64/bin/node",
    args: ["/home/dev/src/agentic-patches/patches/cos-mcp/server.mjs"],
    env: { DISPLAY: ":10.0" },
  },
];

function resolveConfiguredUpstreams(options = {}) {
  if (Array.isArray(options.upstreams)) return options.upstreams;
  const raw = String(process.env.VIBEOS_MCP_UPSTREAMS || "").trim();
  if (raw === "none" || raw === "off" || raw === "0") return [];
  if (raw) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch {}
  }
  return DEFAULT_FEDERATED_UPSTREAMS;
}

class StdioMcpUpstream {
  constructor(cfg) {
    this.name = String(cfg?.name || "upstream");
    this.command = String(cfg?.command || "");
    this.args = Array.isArray(cfg?.args) ? cfg.args.map(String) : [];
    this.env = cfg?.env && typeof cfg.env === "object" ? cfg.env : {};
    this.timeoutMs = Math.max(1000, Number(cfg?.timeoutMs ?? DEFAULT_UPSTREAM_TIMEOUT_MS));
    this.cacheMs = Math.max(0, Number(cfg?.cacheMs ?? DEFAULT_UPSTREAM_CACHE_MS));
    this.child = null;
    this.rl = null;
    this.initPromise = null;
    this.nextId = 1;
    this.pending = new Map();
    this.tools = [];
    this.toolsFetchedAt = 0;
    this.lastError = "";
  }

  _reset(errMsg) {
    this.initPromise = null;
    this.lastError = errMsg || "";
    const pending = [...this.pending.values()];
    this.pending.clear();
    for (const p of pending) {
      clearTimeout(p.timer);
      p.reject(new Error(errMsg || `${this.name} upstream disconnected`));
    }
    if (this.rl) {
      try { this.rl.close(); } catch {}
      this.rl = null;
    }
    if (this.child) {
      try { this.child.stdin?.destroy?.(); } catch {}
      try { this.child.stdout?.destroy?.(); } catch {}
      try { this.child.stderr?.destroy?.(); } catch {}
      try { this.child.kill("SIGTERM"); } catch {}
      try { this.child.unref?.(); } catch {}
      this.child = null;
    }
  }

  async ensureStarted() {
    if (this.child && !this.child.killed && this.initPromise) {
      return this.initPromise;
    }
    if (!this.command || !fs.existsSync(this.command)) {
      const msg = `upstream binary missing: ${this.command || "(empty)"}`;
      this.lastError = msg;
      throw new Error(msg);
    }
    this.initPromise = new Promise((resolve, reject) => {
      let child;
      try {
        child = spawn(this.command, this.args, {
          env: { ...process.env, ...this.env },
          stdio: ["pipe", "pipe", "pipe"],
        });
      } catch (err) {
        const msg = String(err?.message || err);
        this.lastError = msg;
        this.initPromise = null;
        reject(new Error(msg));
        return;
      }
      this.child = child;
      const rl = readline.createInterface({ input: child.stdout, terminal: false });
      this.rl = rl;
      child.stderr.on("data", () => {});
      child.on("error", (err) => {
        const msg = `${this.name} upstream error: ${String(err?.message || err)}`;
        this._reset(msg);
      });
      child.on("exit", (code) => {
        const msg = `${this.name} upstream exited (code ${code ?? "null"})`;
        this._reset(msg);
      });
      rl.on("line", (line) => {
        const trimmed = String(line || "").trim();
        if (!trimmed || !trimmed.startsWith("{")) return;
        let msg;
        try { msg = JSON.parse(trimmed); } catch { return; }
        if (msg && msg.id !== undefined && this.pending.has(msg.id)) {
          const entry = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          clearTimeout(entry.timer);
          if (msg.error) {
            entry.reject(new Error(msg.error.message || JSON.stringify(msg.error)));
          } else {
            entry.resolve(msg.result);
          }
        }
      });

      this._sendRequest("initialize", {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: `${SERVER_INFO.name}-gateway`, version: SERVER_INFO.version },
      })
        .then(() => {
          try {
            child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized", params: {} })}\n`);
          } catch {}
          this.lastError = "";
          resolve();
        })
        .catch((err) => {
          const msg = `${this.name} initialize failed: ${String(err?.message || err)}`;
          this._reset(msg);
          reject(new Error(msg));
        });
    });
    return this.initPromise;
  }

  _sendRequest(method, params) {
    return new Promise((resolve, reject) => {
      if (!this.child || !this.child.stdin || this.child.stdin.destroyed) {
        reject(new Error(`${this.name} upstream not running`));
        return;
      }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`${this.name} ${method} timed out after ${this.timeoutMs}ms`));
      }, this.timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        this.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
      } catch (err) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(err);
      }
    });
  }

  async listTools(force = false) {
    const now = Date.now();
    if (!force && this.tools.length > 0 && now - this.toolsFetchedAt < this.cacheMs) {
      return this.tools;
    }
    await this.ensureStarted();
    const res = await this._sendRequest("tools/list", {});
    this.tools = Array.isArray(res?.tools) ? res.tools : [];
    this.toolsFetchedAt = Date.now();
    this.lastError = "";
    return this.tools;
  }

  async callTool(name, args) {
    await this.ensureStarted();
    return this._sendRequest("tools/call", { name, arguments: args || {} });
  }

  stop() {
    this._reset("stopped");
  }
}

export function createUpstreamFederation(configs = []) {
  const upstreams = configs.map((c) => new StdioMcpUpstream(c));
  const routeMap = new Map();

  return {
    upstreams,
    async listAllTools(reservedNames = new Set(), force = false) {
      routeMap.clear();
      const merged = [];
      const statuses = [];
      await Promise.all(
        upstreams.map(async (u) => {
          let timer = null;
          try {
            const tools = await Promise.race([
              u.listTools(force),
              new Promise((_, reject) => {
                timer = setTimeout(
                  () => reject(new Error(`${u.name} tools/list timed out after ${DEFAULT_LIST_TOOLS_TIMEOUT_MS}ms`)),
                  DEFAULT_LIST_TOOLS_TIMEOUT_MS
                );
              }),
            ]);
            const entries = [];
            for (const t of tools) {
              if (!t || !t.name) continue;
              const origName = String(t.name);
              const exposedName =
                reservedNames.has(origName) || routeMap.has(origName)
                  ? `${u.name}_${origName}`
                  : origName;
              routeMap.set(exposedName, { upstream: u, origName });
              entries.push({ ...t, name: exposedName });
            }
            merged.push(...entries);
            statuses.push({ name: u.name, ok: true, tool_count: entries.length, error: "" });
          } catch (err) {
            statuses.push({
              name: u.name,
              ok: false,
              tool_count: 0,
              error: String(err?.message || err),
            });
          } finally {
            if (timer) clearTimeout(timer);
          }
        })
      );
      statuses.sort((a, b) => a.name.localeCompare(b.name));
      return { tools: merged, statuses };
    },
    hasTool(name) {
      return routeMap.has(String(name || ""));
    },
    async callTool(name, args) {
      const target = routeMap.get(String(name || ""));
      if (!target) throw new Error(`Unknown federated tool: ${name}`);
      return target.upstream.callTool(target.origName, args);
    },
    stop() {
      for (const u of upstreams) u.stop();
    },
  };
}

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
const OAUTH_TOKEN_TTL_SEC = 30 * 86400;
const DEFAULT_TOOL_TIMEOUT_MS = 15000;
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
  {
    name: "vibeos_quick_open",
    description:
      "Return an existing matching vibeOS session or create a new one in a single call. Avoids manual session_id juggling when reuse is true (the default).",
    inputSchema: {
      type: "object",
      properties: {
        label: { type: "string", description: "Optional session label to match or assign." },
        kind: { type: "string", description: "Session kind: vm or desktop. Defaults to vm when preset is set, otherwise desktop." },
        preset: { type: "string", description: "Built-in VM preset name (msdos, winxp, win98) or snapshot path." },
        reuse: { type: "boolean", description: "Reuse an existing matching session when available. Default true." },
      },
    },
  },
  {
    name: "vibeos_batch_input",
    description:
      "Send a sequence of desktop input steps in one call via /v1/sessions/{id}/batch, automatically falling back to sequential /v1/sessions/{id}/input calls if /batch returns 404.",
    inputSchema: {
      type: "object",
      properties: {
        session_id: { type: "string", description: "The desktop session id." },
        steps: {
          type: "array",
          description: "Ordered list of input steps to execute.",
          items: {
            type: "object",
            properties: {
              action: { type: "string", description: "Action: click, move, type, key, wheel, or wait." },
              x: { type: "integer", description: "X coordinate for click and move." },
              y: { type: "integer", description: "Y coordinate for click and move." },
              text: { type: "string", description: "Text to type for type action." },
              key: { type: "string", description: "Key chord for key action (for example ctrl+t)." },
              value: { type: "string", description: "Alternative field for key or type value." },
              button: { type: "integer", description: "Mouse button for click. Default 1." },
              delay_ms: { type: "integer", description: "Optional delay in milliseconds after this step." },
            },
            required: ["action"],
          },
        },
      },
      required: ["session_id", "steps"],
    },
  },
  {
    name: "vibeos_env_job",
    description:
      "Submit a shell job to /v1/jobs with an optional environment id (env_id), working directory, timeout_ms, and optional wait: true to wait for completion and return the log.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The shell command line to run." },
        env_id: { type: "string", description: "Optional environment id to pass to /v1/jobs." },
        cwd: { type: "string", description: "Optional working directory." },
        timeout_ms: { type: "integer", description: "Optional timeout in milliseconds (default 300000 when waiting)." },
        wait: { type: "boolean", description: "When true, wait for the job to finish and return its state, exit code and log." },
      },
      required: ["command"],
    },
  },
  {
    name: "vibeos_bash",
    description:
      "Run a bash command inside a project's repo directory (project), a holyWisp dev environment (env_id or isolated: true), or directly on devbox (/home/dev/src default cwd). Safe for concurrent calls across projects. Stdout and stderr are capped at 256 KiB.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The bash command line to execute." },
        project: { type: "string", description: "Optional project name (vibeos, holywisp, infra, powermouse, krunkrust, krunknative, fracital, systemya, website2, agentic-patches, estrogen, estrohelp, kewl, abstract, wispbaby, holt, etc.). Sets cwd to that repo or selects the env_id when isolated is true." },
        isolated: { type: "boolean", description: "When true, run inside holywisp env exec <env_id || project> for sandbox isolation. Default false." },
        env_id: { type: "string", description: "Optional holyWisp dev environment id matching ^[a-zA-Z0-9._-]+$." },
        cwd: { type: "string", description: "Optional explicit working directory. Overrides project cwd." },
        timeout_ms: { type: "integer", description: "Optional timeout in milliseconds. Default 25000, max 40000 (keeps synchronous HTTP MCP calls under ChatGPT's ~45s timeout; use vibeos_job_submit for longer commands)." },
      },
      required: ["command"],
    },
  },
  {
    name: "vibeos_fs_read",
    description:
      "Read a text file under /home/dev/src, /tmp, or /home/dev/.gemini/config/plugins with optional 1-indexed line range. Accepts a relative path when project is set. Refuses secret/token/key files.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path, or path relative to project repo root." },
        project: { type: "string", description: "Optional project name used to resolve relative path." },
        start_line: { type: "integer", description: "Optional 1-indexed start line." },
        end_line: { type: "integer", description: "Optional 1-indexed end line (inclusive)." },
      },
      required: ["path"],
    },
  },
  {
    name: "vibeos_fs_write",
    description:
      "Write a text file under /home/dev/src or /tmp (creates parent dirs). Accepts a relative path when project is set. Refuses secret/token/key files.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path, or path relative to project repo root." },
        project: { type: "string", description: "Optional project name used to resolve relative path." },
        content: { type: "string", description: "Full file content." },
        overwrite: { type: "boolean", description: "Whether to overwrite an existing file. Default true." },
      },
      required: ["path", "content"],
    },
  },
  {
    name: "vibeos_fs_edit",
    description:
      "Perform exact string replacement in a text file under /home/dev/src or /tmp. Accepts a relative path when project is set. Fails cleanly if target is not found. Refuses secret/token/key files.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "Absolute path, or path relative to project repo root." },
        project: { type: "string", description: "Optional project name used to resolve relative path." },
        target: { type: "string", description: "Exact existing text to replace." },
        replacement: { type: "string", description: "Replacement text." },
      },
      required: ["path", "target", "replacement"],
    },
  },
  {
    name: "vibeos_fs_search",
    description:
      "Search files with ripgrep (/usr/bin/rg) under a project repo, /home/dev/src, /tmp, or /home/dev/.gemini/config/plugins.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Ripgrep search pattern." },
        project: { type: "string", description: "Optional project name. Defaults search root to that repo." },
        path: { type: "string", description: "Explicit root path to search. Overrides project." },
        glob: { type: "string", description: "Optional ripgrep --glob filter." },
        max_results: { type: "integer", description: "Optional max matches per file (--max-count). Default 50." },
      },
      required: ["query"],
    },
  },
  {
    name: "vibeos_git",
    description:
      "Run read-only git inspection (status, diff, log, branch, show) on a repository under /home/dev/src or /tmp. Pass either project or repo_path.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Optional project name (vibeos, holywisp, infra, powermouse, krunkrust, etc.)." },
        repo_path: { type: "string", description: "Explicit path to the git repository. Optional when project is set." },
        action: { type: "string", description: "One of: status, diff, log, branch, show." },
        args: { type: "array", items: { type: "string" }, description: "Optional extra safe read-only args." },
      },
      required: ["action"],
    },
  },
  {
    name: "vibeos_estrogen",
    description:
      "Run @sysce/estrogen formatting, linting, tidying, checking, verification, or version directly from the repo binary (or inside a holyWisp env). Never invokes npm.",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", description: "One of: fmt, lint, tidy, check, verify, version. Default check." },
        project: { type: "string", description: "Optional project name to select repo_path." },
        repo_path: { type: "string", description: "Optional explicit repository path. Overrides project." },
        env_id: { type: "string", description: "Optional holyWisp dev environment id." },
        args: { type: "array", items: { type: "string" }, description: "Optional extra CLI arguments for estrogen." },
      },
    },
  },
  {
    name: "vibeos_batch",
    description:
      "Execute multiple holyWisp, vibeOS, or federated tool calls in a single MCP round-trip, sequentially or in parallel (up to 1000 calls per batch).",
    inputSchema: {
      type: "object",
      properties: {
        calls: {
          type: "array",
          minItems: 1,
          maxItems: 1000,
          description: "Ordered list of tool calls to execute.",
          items: {
            type: "object",
            properties: {
              id: { type: "string", description: "Optional caller-supplied label echoed in the result item." },
              tool: { type: "string", description: "Tool name to invoke (any vibeos_* or federated tool)." },
              arguments: { type: "object", description: "Arguments passed to the tool." },
            },
            required: ["tool"],
          },
        },
        mode: {
          type: "string",
          enum: ["sequential", "parallel"],
          description: "Execution mode. Default sequential.",
        },
        concurrency: {
          type: "integer",
          minimum: 1,
          maximum: 32,
          description: "Max concurrent calls in parallel mode. Default 8.",
        },
        stop_on_error: {
          type: "boolean",
          description: "Stop executing remaining calls on first failure. Default true for sequential, false for parallel.",
        },
        project: {
          type: "string",
          description: "Optional default project inherited by sub-calls whose arguments.project is unset.",
        },
        max_output_chars_per_call: {
          type: "integer",
          minimum: 256,
          maximum: 200000,
          description: "Cap text output length per sub-call result. Default 16000.",
        },
      },
      required: ["calls"],
    },
  },
  {
    name: "vibeos_ci_firehose",
    description:
      "Inspect the local failed-CI firehose via /home/dev/.local/bin/ci-firehose (status or tail).",
    inputSchema: {
      type: "object",
      properties: {
        action: { type: "string", description: "status or tail. Default status." },
        lines: { type: "integer", description: "Number of lines for tail action. Default 40." },
      },
    },
  },
  {
    name: "vibeos_git_commit",
    description:
      "Stage files and create an SSH-signed git commit as master (David Reed, ~/.ssh/id_projects_rsa). Refuses em/en dashes and AI attribution trailers.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Optional project name." },
        repo_path: { type: "string", description: "Optional explicit repo path. Overrides project." },
        message: { type: "string", description: "Commit message (plain ASCII, no AI attribution)." },
        files: { type: "array", items: { type: "string" }, description: "Optional explicit file paths to git add." },
        all_tracked: { type: "boolean", description: "When true (and files omitted), run git add -u." },
        sign: { type: "boolean", description: "SSH-sign commit with ~/.ssh/id_projects_rsa. Default true." },
      },
      required: ["message"],
    },
  },
  {
    name: "vibeos_git_push",
    description:
      "Push commits or tags as e9x using master's SSH/gh credentials. Refuses github2/jail-github2 remotes and raw --force.",
    inputSchema: {
      type: "object",
      properties: {
        project: { type: "string", description: "Optional project name." },
        repo_path: { type: "string", description: "Optional explicit repo path. Overrides project." },
        remote: { type: "string", description: "Remote name. Default origin." },
        branch: { type: "string", description: "Optional branch or refspec to push." },
        tags: { type: "boolean", description: "Push tags (--tags)." },
        set_upstream: { type: "boolean", description: "Pass --set-upstream (-u)." },
        force_with_lease: { type: "boolean", description: "Pass --force-with-lease." },
        dry_run: { type: "boolean", description: "Pass --dry-run to verify without mutating remote." },
      },
    },
  },
  {
    name: "vibeos_publish",
    description:
      "Publish packages, GitHub releases, Cloudflare Pages, or pm.eli.gift deployments using master's credentials. Never invokes npm.",
    inputSchema: {
      type: "object",
      properties: {
        target: { type: "string", description: "One of: npm, gh-release, pages, pm-deploy." },
        project: { type: "string", description: "Optional project name." },
        repo_path: { type: "string", description: "Optional explicit repo path. Overrides project." },
        tag: { type: "string", description: "Release tag for gh-release." },
        title: { type: "string", description: "Release title for gh-release." },
        notes: { type: "string", description: "Release notes for gh-release." },
        files: { type: "array", items: { type: "string" }, description: "Release asset files for gh-release." },
        dry_run: { type: "boolean", description: "Run dry-run / draft mode where supported." },
        args: { type: "array", items: { type: "string" }, description: "Optional extra CLI arguments." },
      },
      required: ["target"],
    },
  },
  ...BOT_AND_AGENT_TOOL_DEFS,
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
export async function callSessionTool(name, args = {}, ctx = {}) {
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
    case "vibeos_quick_open": {
      const label = a.label !== undefined && a.label !== null ? String(a.label).trim() : "";
      const explicitKind = a.kind !== undefined && a.kind !== null ? String(a.kind).trim() : "";
      const preset = a.preset !== undefined && a.preset !== null ? String(a.preset).trim() : "";
      const reuse = a.reuse !== false;

      if (reuse) {
        const listRes = await serviceFetch("/sessions", { method: "GET" });
        if (!listRes.ok) throw serviceError(listRes, "listing sessions for quick_open");
        const sessions = Array.isArray(listRes.json?.sessions) ? listRes.json.sessions : [];
        const match = sessions.find((s) => {
          if (!s || typeof s !== "object") return false;
          if (label && String(s.label || "") !== label) return false;
          if (explicitKind && String(s.kind || "") !== explicitKind) return false;
          if (preset && String(s.preset || "") !== preset) return false;
          return true;
        });
        if (match) {
          return { ...match, reused: true };
        }
      }

      const kind = explicitKind || (preset ? "vm" : "desktop");
      const body = { owner: OWNER_ID, kind };
      if (label) body.label = label;
      if (preset) body.preset = preset;
      const createRes = await serviceFetch("/sessions", { method: "POST", body });
      if (!createRes.ok) throw serviceError(createRes, "creating session for quick_open");
      return { ...(createRes.json || {}), reused: false };
    }
    case "vibeos_batch_input": {
      const id = requireString(a.session_id, "session_id");
      if (!Array.isArray(a.steps) || a.steps.length === 0) {
        throw new Error("steps must be a non-empty array");
      }
      const steps = a.steps;
      const batchRes = await serviceFetch(`/sessions/${encodeURIComponent(id)}/batch`, {
        method: "POST",
        body: { owner: OWNER_ID, steps },
      });
      if (batchRes.ok) {
        return batchRes.json;
      }
      if (batchRes.status !== 404) {
        throw serviceError(batchRes, "sending batch input");
      }

      // Automatic sequential fallback to /v1/sessions/{id}/input when /batch is not available.
      const results = [];
      for (let i = 0; i < steps.length; i += 1) {
        const step = steps[i] && typeof steps[i] === "object" ? steps[i] : {};
        const action = String(step.action || "").trim();
        if (!action) {
          throw new Error(`step ${i} is missing action`);
        }
        const delayMs = step.delay_ms !== undefined ? Math.max(0, Number(step.delay_ms)) : 0;
        if (action === "wait" || action === "delay" || action === "sleep") {
          if (delayMs > 0) await sleep(delayMs);
          results.push({ step: i, action, ok: true, delay_ms: delayMs });
          continue;
        }
        const body = { action, owner: OWNER_ID };
        if (step.value !== undefined) body.value = String(step.value);
        else if (step.text !== undefined) body.value = String(step.text);
        else if (step.key !== undefined) body.value = String(step.key);
        if (step.x !== undefined) body.x = Number(step.x);
        if (step.y !== undefined) body.y = Number(step.y);
        if (step.button !== undefined) body.button = Number(step.button);
        if (step.delta !== undefined) body.delta = Number(step.delta);

        const stepRes = await serviceFetch(`/sessions/${encodeURIComponent(id)}/input`, {
          method: "POST",
          body,
        });
        if (!stepRes.ok) {
          throw serviceError(stepRes, `sending batch input step ${i}`);
        }
        results.push({ step: i, action, ok: true, result: stepRes.json });
        if (delayMs > 0) {
          await sleep(delayMs);
        }
      }
      return {
        session_id: id,
        fallback: true,
        completed: results.length,
        results,
      };
    }
    case "vibeos_env_job": {
      const body = { command: requireString(a.command, "command"), owner: OWNER_ID };
      if (a.env_id !== undefined && a.env_id !== null && String(a.env_id).trim()) {
        body.env_id = String(a.env_id).trim();
      }
      if (a.cwd !== undefined && a.cwd !== null && String(a.cwd).trim()) {
        body.cwd = String(a.cwd).trim();
      }
      if (a.timeout_ms !== undefined && a.timeout_ms !== null) {
        body.timeout_ms = Math.max(1, Number(a.timeout_ms));
      }
      const res = await serviceFetch("/jobs", { method: "POST", body });
      if (!res.ok) throw serviceError(res, "queueing the env job");
      const job = res.json;
      if (!a.wait) {
        return job;
      }
      const timeoutMs = Math.max(100, Number(a.timeout_ms ?? 300000));
      const deadline = Date.now() + timeoutMs;
      let state = job;
      let finished = ["done", "failed", "cancelled"].includes(String(state?.state || ""));
      while (!finished && Date.now() < deadline) {
        const statusRes = await serviceFetch(`/jobs/${encodeURIComponent(job.job_id)}`, {
          method: "GET",
        });
        if (!statusRes.ok) break;
        state = statusRes.json;
        if (["done", "failed", "cancelled"].includes(String(state?.state || ""))) {
          finished = true;
          break;
        }
        const remaining = deadline - Date.now();
        if (remaining <= 0) break;
        await sleep(Math.min(500, remaining));
      }
      const logRes = await serviceFetch(`/jobs/${encodeURIComponent(job.job_id)}/log`, {
        method: "GET",
        accept: "text/plain",
      });
      return {
        job_id: job.job_id,
        env_id: body.env_id ?? state?.env_id ?? job?.env_id ?? null,
        state: state?.state ?? null,
        exit_code: state?.exit_code ?? null,
        elapsed_ms: state?.elapsed_ms ?? null,
        timed_out: !finished,
        log: logRes.text ?? "",
      };
    }
    case "vibeos_bash": {
      const command = requireString(a.command, "command");
      const timeoutMs = Math.min(40000, Math.max(1000, Number(a.timeout_ms ?? 25000)));
      const rawEnvId = a.env_id !== undefined && a.env_id !== null ? String(a.env_id).trim() : "";
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const targetEnv = rawEnvId || (a.isolated === true && rawProject ? rawProject.toLowerCase() : "");
      if (targetEnv) {
        if (!/^[a-zA-Z0-9._-]+$/.test(targetEnv)) {
          throw new Error("env_id must match ^[a-zA-Z0-9._-]+$");
        }
        return runExecFile(
          "/home/dev/.local/bin/holywisp",
          ["env", "exec", targetEnv, "--", "/bin/bash", "-lc", command],
          { timeoutMs }
        );
      }
      const cwd = a.cwd !== undefined && a.cwd !== null && String(a.cwd).trim()
        ? resolveAllowedPath(String(a.cwd).trim(), FS_READ_ROOTS, { allowSecret: true })
        : (rawProject ? resolveProjectPath(rawProject) : "/home/dev/src");
      return runExecFile("/bin/bash", ["-lc", command], { cwd, timeoutMs });
    }
    case "vibeos_fs_read": {
      const filePath = resolveAllowedPath(resolveProjectRelativePath(requireString(a.path, "path"), a.project), FS_READ_ROOTS);
      const text = fs.readFileSync(filePath, "utf8");
      const lines = text.split(/\r?\n/);
      const start = a.start_line !== undefined ? Math.max(1, Number(a.start_line)) : 1;
      const end = a.end_line !== undefined ? Math.min(lines.length, Math.max(start, Number(a.end_line))) : lines.length;
      const slice = lines.slice(start - 1, end);
      const numbered = slice.map((line, i) => `${start + i}: ${line}`).join("\n");
      const truncated = numbered.length > MAX_EXEC_OUTPUT_BYTES;
      return {
        path: filePath,
        total_lines: lines.length,
        start_line: start,
        end_line: end,
        truncated,
        content: truncated ? numbered.slice(0, MAX_EXEC_OUTPUT_BYTES) : numbered,
      };
    }
    case "vibeos_fs_write": {
      const filePath = resolveAllowedPath(resolveProjectRelativePath(requireString(a.path, "path"), a.project), FS_WRITE_ROOTS);
      const content = typeof a.content === "string" ? a.content : String(a.content ?? "");
      const overwrite = a.overwrite !== false;
      if (!overwrite && fs.existsSync(filePath)) {
        throw new Error(`file already exists and overwrite is false: ${filePath}`);
      }
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, content, "utf8");
      return { ok: true, path: filePath, bytes: Buffer.byteLength(content, "utf8") };
    }
    case "vibeos_fs_edit": {
      const filePath = resolveAllowedPath(resolveProjectRelativePath(requireString(a.path, "path"), a.project), FS_WRITE_ROOTS);
      const target = typeof a.target === "string" ? a.target : "";
      if (!target) throw new Error("target is required");
      const replacement = typeof a.replacement === "string" ? a.replacement : String(a.replacement ?? "");
      const original = fs.readFileSync(filePath, "utf8");
      const idx = original.indexOf(target);
      if (idx === -1) {
        throw new Error(`target string not found in ${filePath}`);
      }
      const count = original.split(target).length - 1;
      const updated = original.split(target).join(replacement);
      fs.writeFileSync(filePath, updated, "utf8");
      return { ok: true, path: filePath, replacements: count };
    }
    case "vibeos_fs_search": {
      const query = requireString(a.query, "query");
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const root = a.path !== undefined && a.path !== null && String(a.path).trim()
        ? resolveAllowedPath(resolveProjectRelativePath(String(a.path).trim(), rawProject), FS_READ_ROOTS, { allowSecret: true })
        : (rawProject ? resolveProjectPath(rawProject) : "/home/dev/src");
      const maxResults = Math.min(500, Math.max(1, Number(a.max_results ?? 50)));
      const rgArgs = ["-n", "--no-heading", "--max-count", String(maxResults)];
      if (a.glob !== undefined && a.glob !== null && String(a.glob).trim()) {
        rgArgs.push("--glob", String(a.glob).trim());
      }
      rgArgs.push("--", query, root);
      return runExecFile("/usr/bin/rg", rgArgs, { timeoutMs: 30000 });
    }
    case "vibeos_git": {
      const rawRepo = a.repo_path !== undefined && a.repo_path !== null ? String(a.repo_path).trim() : "";
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const repoPath = rawRepo
        ? resolveAllowedPath(rawRepo, FS_WRITE_ROOTS, { allowSecret: true })
        : resolveProjectPath(requireString(rawProject, "project or repo_path"));
      const action = requireString(a.action, "action").toLowerCase();
      if (!["status", "diff", "log", "branch", "show"].includes(action)) {
        throw new Error(`unsupported git action: ${action} (allowed: status, diff, log, branch, show)`);
      }
      const extraArgs = Array.isArray(a.args) ? a.args.map(String) : [];
      for (const arg of extraArgs) {
        if (/^(--exec|--upload-pack|--receive-pack|--output|-c|--config-env|--ext-diff|--textconv)/i.test(arg)) {
          throw new Error(`refused unsafe git flag: ${arg}`);
        }
      }
      return runExecFile("git", ["-C", repoPath, action, ...extraArgs], { timeoutMs: 30000 });
    }
    case "vibeos_estrogen": {
      const action = String(a.action || "check").trim().toLowerCase();
      if (!["fmt", "lint", "tidy", "check", "verify", "version"].includes(action)) {
        throw new Error(`unsupported estrogen action: ${action} (allowed: fmt, lint, tidy, check, verify, version)`);
      }
      const extraArgs = Array.isArray(a.args) ? a.args.map(String) : [];
      const cliArgs = action === "version" ? ["--version", ...extraArgs] : [action, ...extraArgs];
      const rawEnvId = a.env_id !== undefined && a.env_id !== null ? String(a.env_id).trim() : "";
      if (rawEnvId) {
        if (!/^[a-zA-Z0-9._-]+$/.test(rawEnvId)) {
          throw new Error("env_id must match ^[a-zA-Z0-9._-]+$");
        }
        return runExecFile(
          "/home/dev/.local/bin/holywisp",
          ["env", "exec", rawEnvId, "--", "estrogen", ...cliArgs],
          { timeoutMs: 120000 }
        );
      }
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const repoPath = a.repo_path !== undefined && a.repo_path !== null && String(a.repo_path).trim()
        ? resolveAllowedPath(String(a.repo_path).trim(), FS_WRITE_ROOTS, { allowSecret: true })
        : (rawProject ? resolveProjectPath(rawProject) : "/home/dev/src/vibeos");
      const bin = resolveEstrogenBinary(repoPath);
      if (!bin) {
        throw new Error("estrogen binary not found in repo or known fallback paths");
      }
      const res = await runExecFile(bin, cliArgs, { cwd: repoPath, timeoutMs: 120000 });
      return { binary: bin, cwd: repoPath, action, ...res };
    }
    case "vibeos_batch": {
      const calls = Array.isArray(a.calls) ? a.calls : null;
      if (!calls || calls.length === 0) {
        throw new Error("calls must be a non-empty array");
      }
      if (calls.length > 1000) {
        throw new Error("calls exceeds max batch size of 1000");
      }
      const mode = String(a.mode || "sequential").trim().toLowerCase() === "parallel" ? "parallel" : "sequential";
      const concurrency = Math.min(32, Math.max(1, Number(a.concurrency ?? 8) || 8));
      const stopOnError = typeof a.stop_on_error === "boolean" ? a.stop_on_error : mode === "sequential";
      const defaultProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const maxChars = Math.min(200000, Math.max(256, Number(a.max_output_chars_per_call ?? 16000) || 16000));
      const batchStarted = Date.now();
      const results = new Array(calls.length);
      let completed = 0;
      let succeeded = 0;
      let failed = 0;
      let stoppedEarly = false;

      const runOne = async (index) => {
        const spec = calls[index] && typeof calls[index] === "object" ? calls[index] : {};
        const id = spec.id !== undefined ? String(spec.id) : undefined;
        const subTool = String(spec.tool || "").trim();
        const t0 = Date.now();
        if (!subTool) {
          return { index, ...(id !== undefined ? { id } : {}), tool: "", ok: false, isError: true, elapsed_ms: 0, text: "Error: tool is required" };
        }
        if (subTool === "vibeos_batch") {
          return {
            index,
            ...(id !== undefined ? { id } : {}),
            tool: subTool,
            ok: false,
            isError: true,
            elapsed_ms: 0,
            text: "Error: nested vibeos_batch is not allowed",
          };
        }
        const subArgs = spec.arguments && typeof spec.arguments === "object" ? { ...spec.arguments } : {};
        if (defaultProject && subArgs.project === undefined) {
          subArgs.project = defaultProject;
        }
        const out = await invokeSingleTool(subTool, subArgs, ctx);
        const rawText = (Array.isArray(out?.content) ? out.content : [])
          .map((c) => (c?.type === "text" ? String(c.text ?? "") : `[${String(c?.type || "item")}]`))
          .join("\n");
        const truncated = rawText.length > maxChars;
        const text = truncated ? `${rawText.slice(0, maxChars)}\n...<truncated ${rawText.length - maxChars} chars>` : rawText;
        const isError = Boolean(out?.isError);
        return {
          index,
          ...(id !== undefined ? { id } : {}),
          tool: subTool,
          ok: !isError,
          isError,
          elapsed_ms: Date.now() - t0,
          ...(truncated ? { truncated: true } : {}),
          text,
        };
      };

      if (mode === "sequential") {
        for (let i = 0; i < calls.length; i += 1) {
          const item = await runOne(i);
          results[i] = item;
          completed += 1;
          if (item.ok) succeeded += 1;
          else {
            failed += 1;
            if (stopOnError && i < calls.length - 1) {
              stoppedEarly = true;
              break;
            }
          }
        }
      } else {
        let nextIndex = 0;
        const worker = async () => {
          while (true) {
            if (stopOnError && failed > 0) {
              stoppedEarly = true;
              return;
            }
            const idx = nextIndex++;
            if (idx >= calls.length) return;
            const item = await runOne(idx);
            results[idx] = item;
            completed += 1;
            if (item.ok) succeeded += 1;
            else failed += 1;
          }
        };
        const poolSize = Math.min(concurrency, calls.length);
        await Promise.all(Array.from({ length: poolSize }, () => worker()));
      }

      return {
        ok: failed === 0,
        mode,
        total: calls.length,
        completed,
        succeeded,
        failed,
        stopped_early: stoppedEarly,
        elapsed_ms: Date.now() - batchStarted,
        results: results.filter((r) => r !== undefined),
      };
    }
    case "vibeos_ci_firehose": {
      const action = String(a.action || "status").trim().toLowerCase();
      if (action === "tail") {
        const lines = Math.min(500, Math.max(1, Number(a.lines ?? 40)));
        return runExecFile("/home/dev/.local/bin/ci-firehose", ["tail", "-n", String(lines)], { timeoutMs: 15000 });
      }
      if (action === "status") {
        return runExecFile("/home/dev/.local/bin/ci-firehose", ["status"], { timeoutMs: 15000 });
      }
      throw new Error(`unsupported ci-firehose action: ${action} (allowed: status, tail)`);
    }
    case "vibeos_git_commit": {
      const message = requireString(a.message, "message");
      if (/[\u2013\u2014]/.test(message)) {
        throw new Error("commit message must not contain em or en dashes");
      }
      if (/(co-authored-by:|generated with)/i.test(message)) {
        throw new Error("commit message must not contain AI attribution trailers");
      }
      const rawRepo = a.repo_path !== undefined && a.repo_path !== null ? String(a.repo_path).trim() : "";
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const repoPath = rawRepo
        ? resolveAllowedPath(rawRepo, FS_WRITE_ROOTS, { allowSecret: true })
        : resolveProjectPath(requireString(rawProject, "project or repo_path"));
      if (Array.isArray(a.files) && a.files.length > 0) {
        const addRes = await runExecFile("git", ["-C", repoPath, "add", "--", ...a.files.map(String)], { timeoutMs: 30000 });
        if (!addRes.ok) {
          throw new Error(`git add failed: ${addRes.stderr || addRes.stdout}`);
        }
      } else if (a.all_tracked === true) {
        const addRes = await runExecFile("git", ["-C", repoPath, "add", "-u"], { timeoutMs: 30000 });
        if (!addRes.ok) {
          throw new Error(`git add -u failed: ${addRes.stderr || addRes.stdout}`);
        }
      }
      const sign = a.sign !== false;
      const commitArgs = ["-C", repoPath];
      if (sign) {
        commitArgs.push(
          "-c", "commit.gpgsign=true",
          "-c", "gpg.format=ssh",
          "-c", `user.signingkey=${path.join(os.homedir(), ".ssh", "id_projects_rsa")}`,
          "commit", "-S", "-m", message
        );
      } else {
        commitArgs.push("-c", "commit.gpgsign=false", "commit", "-m", message);
      }
      const res = await runExecFile("git", commitArgs, { timeoutMs: 30000 });
      let sha = null;
      let signature = null;
      if (res.ok) {
        const shaRes = await runExecFile("git", ["-C", repoPath, "rev-parse", "--short", "HEAD"], { timeoutMs: 10000 });
        if (shaRes.ok) sha = shaRes.stdout.trim();
        const sigRes = await runExecFile("git", ["-C", repoPath, "log", "-1", "--pretty=format:%G?"], { timeoutMs: 10000 });
        if (sigRes.ok) signature = sigRes.stdout.trim();
      }
      return { ...res, repo_path: repoPath, signed: sign, sha, signature };
    }
    case "vibeos_git_push": {
      const rawRepo = a.repo_path !== undefined && a.repo_path !== null ? String(a.repo_path).trim() : "";
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const repoPath = rawRepo
        ? resolveAllowedPath(rawRepo, FS_WRITE_ROOTS, { allowSecret: true })
        : resolveProjectPath(requireString(rawProject, "project or repo_path"));
      const remote = String(a.remote || "origin").trim();
      if (!/^[a-zA-Z0-9._-]+$/.test(remote)) {
        throw new Error("invalid remote name");
      }
      const urlRes = await runExecFile("git", ["-C", repoPath, "remote", "get-url", remote], { timeoutMs: 10000 });
      if (!urlRes.ok) {
        throw new Error(`failed to resolve remote ${remote}: ${urlRes.stderr || urlRes.stdout}`);
      }
      const remoteUrl = urlRes.stdout.trim();
      if (/github2|jail-github2/i.test(remoteUrl)) {
        throw new Error(`refused push to non-e9x remote (${remoteUrl}); switch remote to github.com`);
      }
      const pushArgs = ["-C", repoPath, "push"];
      if (a.set_upstream === true) pushArgs.push("--set-upstream");
      if (a.tags === true) pushArgs.push("--tags");
      if (a.force_with_lease === true) pushArgs.push("--force-with-lease");
      if (a.dry_run === true) pushArgs.push("--dry-run");
      pushArgs.push(remote);
      if (a.branch !== undefined && a.branch !== null && String(a.branch).trim()) {
        pushArgs.push(String(a.branch).trim());
      }
      const res = await runExecFile("git", pushArgs, { timeoutMs: 60000 });
      return { ...res, remote, remote_url: remoteUrl };
    }
    case "vibeos_publish": {
      const target = requireString(a.target, "target").toLowerCase();
      const rawRepo = a.repo_path !== undefined && a.repo_path !== null ? String(a.repo_path).trim() : "";
      const rawProject = a.project !== undefined && a.project !== null ? String(a.project).trim() : "";
      const repoPath = rawRepo
        ? resolveAllowedPath(rawRepo, FS_WRITE_ROOTS, { allowSecret: true })
        : (rawProject ? resolveProjectPath(rawProject) : "/home/dev/src/holyWisp");
      const extraArgs = Array.isArray(a.args) ? a.args.map(String) : [];
      let publishRes;
      let deployEnv = "production";
      let fallbackUrl = "";
      if (target === "npm") {
        deployEnv = "npm";
        const cliArgs = ["npm", "publish"];
        if (a.dry_run === true) cliArgs.push("--dry-run");
        cliArgs.push(...extraArgs);
        publishRes = await runExecFile("/home/dev/.local/bin/holywisp", cliArgs, { cwd: repoPath, timeoutMs: 120000 });
      } else if (target === "gh-release") {
        deployEnv = "github-release";
        const tag = requireString(a.tag, "tag");
        const ghArgs = ["release", "create", tag];
        if (a.title) ghArgs.push("--title", String(a.title));
        if (a.notes) ghArgs.push("--notes", String(a.notes));
        if (a.dry_run === true) ghArgs.push("--draft");
        if (Array.isArray(a.files)) {
          for (const f of a.files) ghArgs.push(String(f));
        }
        ghArgs.push(...extraArgs);
        publishRes = await runExecFile("gh", ghArgs, { cwd: repoPath, timeoutMs: 120000 });
      } else if (target === "pages") {
        deployEnv = "cloudflare-pages";
        publishRes = await runExecFile("/home/dev/.local/bin/holywisp", ["cf", "pages", ...extraArgs], { cwd: repoPath, timeoutMs: 120000 });
      } else if (target === "pm-deploy") {
        deployEnv = "pm.eli.gift";
        fallbackUrl = "https://pm.eli.gift";
        publishRes = await runExecFile("/home/dev/.local/bin/holywisp", ["pm-deploy", ...extraArgs], { cwd: repoPath, timeoutMs: 120000 });
      } else {
        throw new Error(`unsupported publish target: ${target} (allowed: npm, gh-release, pages, pm-deploy)`);
      }
      if (a.dry_run !== true && a.record_deployment !== false) {
        try {
          const info = await resolveRepoFromGitDir(repoPath);
          if (info && info.repo && info.ref) {
            const envUrl = extractDeployUrlFromOutput(`${publishRes.stdout || ""}\n${publishRes.stderr || ""}`, fallbackUrl);
            const payload = { kind: target };
            if (info.pkgName) payload.package = info.pkgName;
            if (info.pkgVersion) payload.version = info.pkgVersion;
            const ghDep = await createGithubDeployment({
              repo: info.repo,
              ref: info.ref,
              environment: deployEnv,
              environmentUrl: envUrl,
              state: publishRes.ok ? "success" : "failure",
              description: `${target}${info.pkgName ? ` ${info.pkgName}` : ""}${info.pkgVersion ? `@${info.pkgVersion}` : ""}`,
              payload,
            });
            publishRes.github_deployment = ghDep;
          }
        } catch (depErr) {
          publishRes.github_deployment = { ok: false, error: String(depErr?.message || depErr) };
        }
      }
      return publishRes;
    }
    default:
      if (isBotOrAgentTool(name)) {
        return handleBotOrAgentTool(name, a, { auth: ctx?.auth });
      }
      throw new Error(`Unknown tool: ${name}`);
  }
}

const MAX_EXEC_OUTPUT_BYTES = 256 * 1024;
const FS_READ_ROOTS = ["/home/dev/src", "/tmp", "/home/dev/.gemini/config/plugins"];
const FS_WRITE_ROOTS = ["/home/dev/src", "/tmp"];
const PROJECT_REPOS = {
  vibeos: "/home/dev/src/vibeos",
  holywisp: "/home/dev/src/holyWisp",
  cantseegravity: "/home/dev/src/cantseegravity",
  infra: "/home/dev/src/infra",
  powermouse: "/home/dev/src/powermouse",
  krunkrust: "/home/dev/src/KrunkRust",
  krunknative: "/home/dev/src/KrunkNative",
  fracital: "/home/dev/src/fracital",
  "cloaks-fracital": "/home/dev/src/cloaks-fracital",
  systemya: "/home/dev/src/SystemYA",
  website2: "/home/dev/src/website2",
  "agentic-patches": "/home/dev/src/agentic-patches",
  estrogen: "/home/dev/src/estrogen",
  estrohelp: "/home/dev/src/estrohelp",
  kewl: "/home/dev/src/kewl",
  abstract: "/home/dev/src/abstract",
  abstractv2: "/home/dev/src/abstractv2",
  "abstract v2": "/home/dev/src/abstractv2",
  poppytroppy: "/home/dev/src/poppytroppy",
  stompv1: "/home/dev/src/stompV1",
  stomp: "/home/dev/src/stompV1",
  specifications: "/home/dev/src/specifications",
  wispbaby: "/home/dev/src/wisp.baby",
  "wisp.baby": "/home/dev/src/wisp.baby",
  holt: "/home/dev/src/holt",
  flyinggorilla: "/home/dev/src/FlyingGorilla",
  "flying gorilla": "/home/dev/src/FlyingGorilla",
  "tor.app": "/home/dev/src/tor.app",
  vk6: "/home/dev/src/vk6",
};

const MCP_INSTRUCTIONS = [
  "All holyWisp tools operate on devbox and edge as owner vida using her real credentials.",
  "Always infer project from the active ChatGPT Project or user prompt and pass project (e.g. vibeos, holywisp, infra, powermouse, krunkrust, krunknative, fracital, cloaks-fracital, systemya, website2, agentic-patches, estrogen, estrohelp, kewl, abstract, abstractv2, wisp.baby, holt, poppytroppy, flyinggorilla, stompv1, specifications) on vibeos_bash, vibeos_fs_*, vibeos_git, vibeos_git_commit, vibeos_git_push, vibeos_publish, and vibeos_estrogen calls so concurrent chats target their respective repos without colliding.",
  "Use vibeos_git_commit for SSH-signed commits as master (David Reed, ~/.ssh/id_projects_rsa; no AI attribution or em/en dashes), vibeos_git_push to push as e9x (refuses github2), and vibeos_publish for npm/gh-release/pages/pm-deploy.",
  "Use hw_env_* tools (or isolated: true / env_id on vibeos_bash) for isolated holyWisp dev environments.",
  "Pass label: '<project>' to vibeos_quick_open so each project gets its own VM session and lease.",
  "Use vibeos_batch to execute up to 1000 sequential or parallel tool calls in a single MCP round-trip (pass top-level project so every sub-call inherits it without collisions).",
  "Use gh_bot_read_ci to read any holywisp-ci or GitHub Actions failure (logs + failing commit diff) in one call, gh_bot_post_comment / gh_bot_post_check to post replies and non-blocking sign-offs directly as holywisp-bot[bot] (no COS needed), gh_bot_workflow to rerun/dispatch workflows, and gh_bot_audit_batch for multi-repo audits.",
  "Use agy_agents_list, agy_agents_get, agy_agents_send, agy_agents_broadcast, and gh_bot_dispatch_followups (strictly locked to owner vida only) to report directly back to repo owner sessions (by repo name or UUID) without going through lil xan.",
  "Use gh_bot_record_deployment to post Wrangler-style GitHub Deployments with public URLs and metadata for holyWisp deploys, npm publishes, Cloudflare Pages, and pm.eli.gift package deployments (vibeos_publish records them automatically).",
  "To open chatgpt.com in vibeBrowser and start a new session using vida's persistent signed-in profile, call stomp_open(id='chatgpt', url='https://chatgpt.com/', userDataDir='/home/dev/.local/state/stomp-mcp/profiles/chatgpt', headful=true) and drive it with stomp_click, stomp_type, stomp_key, and stomp_screenshot.",
  "Keep each synchronous vibeos_bash or vibeos_batch call under 25s (ChatGPT drops HTTP MCP connections around 45-60s): for multi-hundred-commit audits, builds, or long scans, chunk into small ranges (25-50 commits per call) or use vibeos_job_submit + vibeos_job_status/vibeos_job_log.",
  "Never invoke npm; use vibeos_estrogen, vibeos_publish(target='npm'), node, cargo, holywisp, or vibebox directly.",
].join(" ");

function resolveProjectPath(project) {
  const raw = String(project || "").trim();
  if (!raw) throw new Error("project name is required");
  const key = raw.toLowerCase().replace(/\s+/g, " ");
  if (PROJECT_REPOS[key] && fs.existsSync(PROJECT_REPOS[key])) {
    return PROJECT_REPOS[key];
  }
  const compact = key.replace(/[\s_-]+/g, "");
  if (PROJECT_REPOS[compact] && fs.existsSync(PROJECT_REPOS[compact])) {
    return PROJECT_REPOS[compact];
  }
  if (/^[a-zA-Z0-9._-]+$/.test(raw)) {
    const candidate = path.join("/home/dev/src", raw);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isDirectory()) {
      return candidate;
    }
  }
  throw new Error(`unknown project: ${raw} (known: ${Object.keys(PROJECT_REPOS).join(", ")})`);
}

function resolveProjectRelativePath(rawPath, project) {
  const p = String(rawPath || "").trim();
  if (project !== undefined && project !== null && String(project).trim() && !path.isAbsolute(p)) {
    return path.join(resolveProjectPath(project), p);
  }
  return p;
}
const ESTROGEN_FALLBACK_BINARIES = [
  "/home/dev/src/vibeos/node_modules/.bin/estrogen",
  "/home/dev/src/powermouse/node_modules/.bin/estrogen",
  "/home/dev/src/SystemYA/node_modules/.bin/estrogen",
  "/home/dev/src/fracital/node_modules/.bin/estrogen",
  "/home/dev/src/website2/node_modules/.bin/estrogen",
  "/home/dev/src/abstract/node_modules/.bin/estrogen",
  "/home/dev/src/kewl/node_modules/.bin/estrogen",
];
const SECRET_PATH_PATTERNS = [
  /(^|[\\/])\.env(\.|$)/i,
  /token/i,
  /\.hexlic$/i,
  /secret/i,
  /id_rsa/i,
  /id_ed25519/i,
  /vault-pass/i,
  /secrets\.ya?ml$/i,
];

function isSecretPath(filePath) {
  const base = path.basename(filePath);
  for (const re of SECRET_PATH_PATTERNS) {
    if (re.test(base) || re.test(filePath)) return true;
  }
  return false;
}

function resolveAllowedPath(rawPath, allowedRoots, opts = {}) {
  const resolved = path.resolve(String(rawPath || ""));
  let effective = resolved;
  if (fs.existsSync(resolved)) {
    try {
      effective = fs.realpathSync(resolved);
    } catch {}
  }
  const ok = allowedRoots.some((root) => {
    const normRoot = path.resolve(root);
    return effective === normRoot || effective.startsWith(`${normRoot}${path.sep}`);
  });
  if (!ok) {
    throw new Error(`path outside allowed roots (${allowedRoots.join(", ")}): ${resolved}`);
  }
  if (!opts.allowSecret && isSecretPath(effective)) {
    throw new Error(`refused access to secret file: ${resolved}`);
  }
  return resolved;
}

function resolveEstrogenBinary(repoPath) {
  const candidates = [];
  if (repoPath) {
    candidates.push(path.join(repoPath, "node_modules", ".bin", "estrogen"));
  }
  const envBin = String(process.env.ESTROGEN_BINARY || "").trim();
  if (envBin) candidates.push(envBin);
  candidates.push(...ESTROGEN_FALLBACK_BINARIES);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {}
  }
  return null;
}

function truncateOutput(text) {
  const str = String(text || "");
  if (Buffer.byteLength(str, "utf8") <= MAX_EXEC_OUTPUT_BYTES) {
    return { text: str, truncated: false };
  }
  return {
    text: Buffer.from(str, "utf8").subarray(0, MAX_EXEC_OUTPUT_BYTES).toString("utf8"),
    truncated: true,
  };
}

function runExecFile(file, args, opts = {}) {
  const timeoutMs = Math.max(1000, Number(opts.timeoutMs ?? 60000));
  const cwd = opts.cwd || undefined;
  return new Promise((resolve) => {
    const started = Date.now();
    execFile(
      file,
      args,
      {
        cwd,
        timeout: timeoutMs,
        maxBuffer: MAX_EXEC_OUTPUT_BYTES * 2,
        encoding: "utf8",
      },
      (err, stdout, stderr) => {
        const out = truncateOutput(stdout);
        const errOut = truncateOutput(stderr);
        const exitCode = err ? (typeof err.code === "number" ? err.code : 1) : 0;
        const timedOut = Boolean(err?.killed);
        const result = {
          ok: !err,
          exit_code: exitCode,
          timed_out: timedOut,
          elapsed_ms: Date.now() - started,
          stdout: out.text,
          stderr: errOut.text,
          truncated: out.truncated || errOut.truncated,
        };
        if (timedOut) {
          result.hint =
            "Command timed out before the synchronous MCP HTTP window closed. Break large work into smaller chunks (e.g., 25-50 commits per call or via vibeos_batch) or run asynchronously with vibeos_job_submit + vibeos_job_status/vibeos_job_log.";
        }
        resolve(result);
      }
    );
  });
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
  if (toolName.startsWith("vibeos_") || isBotOrAgentTool(toolName)) {
    return formatResult(await callSessionTool(toolName, args, ctx));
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
async function invokeSingleTool(toolName, toolArgs, ctx = {}) {
  try {
    if (ctx.federation && typeof ctx.federation.hasTool === "function") {
      if (!ctx.federation.hasTool(toolName)) {
        const baseTools = await buildToolDefinitions(ctx.fetchImpl).catch(() => []);
        const reserved = new Set(baseTools.map((t) => t.name));
        if (!reserved.has(String(toolName || ""))) {
          await ctx.federation.listAllTools(reserved);
        }
      }
      if (ctx.federation.hasTool(toolName)) {
        const fedResult = await ctx.federation.callTool(toolName, toolArgs);
        return {
          content: Array.isArray(fedResult?.content)
            ? fedResult.content
            : formatResult(fedResult),
          isError: Boolean(fedResult?.isError),
        };
      }
    }
    const content = await executeVibeosTool(toolName, toolArgs, ctx);
    return { content, isError: false };
  } catch (err) {
    return {
      content: [{ type: "text", text: `Error: ${err?.message || String(err)}` }],
      isError: true,
    };
  }
}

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
        instructions: MCP_INSTRUCTIONS,
      },
    };
  }

  if (method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }

  if (method === "tools/list") {
    try {
      const baseTools = await buildToolDefinitions(ctx.fetchImpl);
      if (ctx.federation && typeof ctx.federation.listAllTools === "function") {
        const reserved = new Set(baseTools.map((t) => t.name));
        const { tools: fedTools } = await ctx.federation.listAllTools(reserved);
        return { jsonrpc: "2.0", id, result: { tools: [...baseTools, ...fedTools] } };
      }
      return { jsonrpc: "2.0", id, result: { tools: baseTools } };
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
    const result = await invokeSingleTool(toolName, toolArgs, ctx);
    return { jsonrpc: "2.0", id, result };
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
export function startStdioServer(options = {}) {
  const federated = Boolean(options.federated);
  const federation = federated ? createUpstreamFederation(resolveConfiguredUpstreams(options)) : null;
  const ctx = {
    ...(federation ? { federation } : {}),
    auth: {
      owner: OWNER_ID,
      verifiedOwner: String(OWNER_ID || "").trim().toLowerCase() === "vida",
      authMethod: "stdio",
    },
  };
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
    const work = handleRpcMessage(parsed, ctx).then((resp) => {
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    });
    pending.add(work);
    void work.finally(() => pending.delete(work));
  });
  rl.on("close", () => {
    const finish = () => {
      if (federation) federation.stop();
      process.exit(0);
    };
    if (pending.size === 0) {
      finish();
      return;
    }
    Promise.allSettled([...pending]).then(finish);
  });
}

/**
 * The OAuth 2.1 side ChatGPT needs before it will call a remote MCP server.
 *
 * The owner token is the same bearer token the session service uses. The
 * authorize page asks for it, so a connector can be pointed at this server
 * without pasting a long lived secret into chatgpt.com.
 */
function createOAuthState(token, stateDir = null) {
  const codes = new Map();
  const accessTokens = new Map();
  const refreshTokens = new Map();
  const clients = new Map();
  const stateFile = stateDir ? path.join(stateDir, "oauth-state.json") : null;

  if (stateFile) {
    try {
      if (fs.existsSync(stateFile)) {
        const parsed = JSON.parse(fs.readFileSync(stateFile, "utf8"));
        const now = Date.now();
        if (Array.isArray(parsed?.clients)) {
          for (const [k, v] of parsed.clients) clients.set(String(k), v);
        }
        if (Array.isArray(parsed?.accessTokens)) {
          for (const [k, v] of parsed.accessTokens) {
            if (v && typeof v.expiresAt === "number" && v.expiresAt > now) {
              accessTokens.set(String(k), v);
            }
          }
        }
        if (Array.isArray(parsed?.refreshTokens)) {
          for (const [k, v] of parsed.refreshTokens) refreshTokens.set(String(k), v);
        }
      }
    } catch {}
  }

  function save() {
    if (!stateFile) return;
    try {
      fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
      const tmp = `${stateFile}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
      const payload = JSON.stringify({
        clients: [...clients.entries()],
        accessTokens: [...accessTokens.entries()],
        refreshTokens: [...refreshTokens.entries()],
      });
      fs.writeFileSync(tmp, `${payload}\n`, { mode: 0o600 });
      fs.renameSync(tmp, stateFile);
      try { fs.chmodSync(stateFile, 0o600); } catch {}
    } catch {}
  }

  function randomToken() {
    return crypto.randomBytes(32).toString("hex");
  }

  function base64UrlSha256(value) {
    return crypto.createHash("sha256").update(String(value)).digest("base64url");
  }

  return {
    clients,
    save,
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
        save();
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

async function buildDashboardSnapshot(base, tokenConfigured, federation = null) {
  const [healthRes, sessionsRes, toolsRes] = await Promise.all([
    serviceFetch("/health", { method: "GET" }),
    serviceFetch("/sessions", { method: "GET" }),
    serviceFetch("/tools", { method: "GET" }),
  ]);

  const health = healthRes.ok && healthRes.json
    ? { ok: true, status: healthRes.status, ...healthRes.json }
    : {
        ok: false,
        status: healthRes.status,
        error:
          (healthRes.json && healthRes.json.error && healthRes.json.error.message) ||
          healthRes.error ||
          `vibe-sess returned ${healthRes.status}`,
      };

  const sessions =
    sessionsRes.ok && sessionsRes.json && Array.isArray(sessionsRes.json.sessions)
      ? sessionsRes.json.sessions
      : [];
  const sessionsError =
    sessionsRes.ok
      ? null
      : (sessionsRes.json && sessionsRes.json.error && sessionsRes.json.error.message) ||
        sessionsRes.error ||
        `vibe-sess returned ${sessionsRes.status}`;

  const catalogueTools =
    toolsRes.ok && toolsRes.json && Array.isArray(toolsRes.json.tools)
      ? toolsRes.json.tools
      : [];
  const toolsError =
    toolsRes.ok
      ? null
      : (toolsRes.json && toolsRes.json.error && toolsRes.json.error.message) ||
        toolsRes.error ||
        `vibe-sess returned ${toolsRes.status}`;

  const catalogueCount = toolsRes.ok ? Number(toolsRes.json?.count ?? catalogueTools.length) : 0;
  const helperCount = SESSION_TOOL_DEFINITIONS.length;
  let upstreamStatuses = [
    {
      name: "vibe-sess",
      ok: Boolean(health.ok && toolsRes.ok),
      tool_count: catalogueCount + helperCount,
      error: toolsError || (health.ok ? "" : health.error || ""),
    },
  ];
  let federatedToolCount = 0;
  if (federation && typeof federation.listAllTools === "function") {
    const reserved = new Set([
      ...catalogueTools.map((t) => t.name),
      ...SESSION_TOOL_DEFINITIONS.map((t) => t.name),
    ]);
    const fed = await federation.listAllTools(reserved);
    upstreamStatuses = [...upstreamStatuses, ...fed.statuses];
    federatedToolCount = fed.tools.length;
  }
  const totalToolCount = catalogueCount + helperCount + federatedToolCount;

  const mcpUrl = `${base}/mcp`;
  const manifestUrl = `${base}/.well-known/mcp.json`;
  const oauthDiscoveryUrl = `${base}/.well-known/oauth-authorization-server`;
  const oauthProtectedResourceUrl = `${base}/.well-known/oauth-protected-resource`;

  return {
    ok: Boolean(health.ok),
    generated_at: new Date().toISOString(),
    server: {
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      base_url: resolveBaseUrl(),
      token_configured: Boolean(tokenConfigured),
    },
    vibe_sess: health,
    upstreams: upstreamStatuses,
    sessions: {
      count: sessions.length,
      items: sessions,
      error: sessionsError,
    },
    tools: {
      total: totalToolCount,
      catalogue_count: catalogueCount,
      helper_count: helperCount,
      federated_count: federatedToolCount,
      source: toolsRes.ok ? String(toolsRes.json?.source || "") : "",
      error: toolsError,
    },
    oauth: {
      discovery_url: oauthDiscoveryUrl,
      protected_resource_url: oauthProtectedResourceUrl,
      authorization_endpoint: `${base}/oauth/authorize`,
      token_endpoint: `${base}/oauth/token`,
      registration_endpoint: `${base}/oauth/register`,
    },
    chatgpt_connector: {
      mcp_url: mcpUrl,
      manifest_url: manifestUrl,
      oauth_discovery_url: oauthDiscoveryUrl,
      instructions: [
        "Open ChatGPT Settings -> Apps & Connectors -> Create Connector (Developer Mode).",
        `Set the MCP Server URL to ${mcpUrl}.`,
        `Choose OAuth authentication (ChatGPT discovers endpoints from ${oauthDiscoveryUrl}).`,
        "When redirected to /oauth/authorize, enter the vibe-sess owner token from ~/.config/vibe-sess/token.",
        "Start with vibeos_quick_open to reuse or launch a session in one call.",
      ],
    },
  };
}

function renderDashboardHtml(snapshot) {
  const healthBadge = snapshot.vibe_sess.ok
    ? `<span class="badge ok">online</span>`
    : `<span class="badge err">degraded</span>`;
  const daemonOk = snapshot.vibe_sess?.daemon?.ok;
  const daemonText =
    daemonOk === true
      ? `ok (${escapeHtml(snapshot.vibe_sess.daemon.socket || "connected")})`
      : daemonOk === false
        ? `offline (${escapeHtml(snapshot.vibe_sess.daemon.error || "unreachable")})`
        : escapeHtml(snapshot.vibe_sess.error || "unknown");

  const sessionRows = snapshot.sessions.items.length
    ? snapshot.sessions.items
        .map((s) => {
          const id = escapeHtml(s.session_id || s.id || "");
          const kind = escapeHtml(s.kind || "");
          const label = escapeHtml(s.label || "-");
          const preset = escapeHtml(s.preset || "-");
          const owner = escapeHtml(s.owner || "-");
          return `<tr><td><code>${id}</code></td><td>${kind}</td><td>${label}</td><td>${preset}</td><td>${owner}</td></tr>`;
        })
        .join("\n")
    : `<tr><td colspan="5" class="muted">${
        snapshot.sessions.error
          ? escapeHtml(`Error loading sessions: ${snapshot.sessions.error}`)
          : "No active sessions."
      }</td></tr>`;

  const upstreamRows = (Array.isArray(snapshot.upstreams) ? snapshot.upstreams : [])
    .map((u) => {
      const badge = u.ok
        ? `<span class="badge ok">online</span>`
        : `<span class="badge err">error</span>`;
      const detail = u.error ? escapeHtml(u.error) : "-";
      return `<tr><td><code>${escapeHtml(u.name)}</code></td><td>${badge}</td><td>${escapeHtml(u.tool_count)}</td><td class="muted">${detail}</td></tr>`;
    })
    .join("\n");

  const stepsHtml = snapshot.chatgpt_connector.instructions
    .map((line) => `<li>${escapeHtml(line)}</li>`)
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>vibeos-mcp dashboard</title>
<style>
body { font-family: system-ui, sans-serif; background: #0c0908; color: #f3ece7; margin: 0; line-height: 1.5; }
main { max-width: 56rem; margin: 2.5rem auto; padding: 0 1.5rem 3rem; }
header { display: flex; justify-content: space-between; align-items: baseline; border-bottom: 1px solid #2c2320; padding-bottom: .75rem; margin-bottom: 1.5rem; }
h1 { font-size: 1.4rem; margin: 0; }
h2 { font-size: 1.05rem; margin: 1.75rem 0 .6rem; color: #e2d5cc; }
.grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr)); gap: .9rem; }
.card { background: #161110; border: 1px solid #2f2522; border-radius: 6px; padding: .9rem 1rem; }
.label { font-size: .78rem; text-transform: uppercase; letter-spacing: .04em; color: #a79990; }
.value { font-size: 1.25rem; font-weight: 600; margin-top: .25rem; }
.sub { font-size: .82rem; color: #a79990; margin-top: .2rem; word-break: break-all; }
.badge { display: inline-block; padding: .15rem .5rem; border-radius: 999px; font-size: .8rem; font-weight: 600; }
.badge.ok { background: #163522; color: #7ee2a8; }
.badge.err { background: #3b1915; color: #ff9b8a; }
table { width: 100%; border-collapse: collapse; background: #161110; border: 1px solid #2f2522; border-radius: 6px; overflow: hidden; }
th, td { text-align: left; padding: .55rem .75rem; border-bottom: 1px solid #261e1b; font-size: .9rem; }
th { color: #b5a69d; font-weight: 600; background: #1b1513; }
code { background: #211a17; padding: .1rem .35rem; border-radius: 4px; font-size: .86rem; }
.muted { color: #a79990; }
ol { padding-left: 1.25rem; }
li { margin-bottom: .35rem; }
a { color: #f0b38e; }
</style>
</head>
<body>
<main>
<header>
  <div>
    <h1>vibeos-mcp dashboard ${healthBadge}</h1>
    <div class="sub">v${escapeHtml(snapshot.server.version)} | vibe-sess: <code>${escapeHtml(snapshot.server.base_url)}</code></div>
  </div>
  <div class="sub"><a href="/dashboard?format=json">JSON view</a></div>
</header>

<section class="grid">
  <div class="card">
    <div class="label">vibe-sess Health</div>
    <div class="value">${escapeHtml(snapshot.vibe_sess.status || (snapshot.vibe_sess.ok ? "ok" : "error"))}</div>
    <div class="sub">Daemon: ${daemonText}</div>
  </div>
  <div class="card">
    <div class="label">Active Sessions</div>
    <div class="value">${escapeHtml(snapshot.sessions.count)}</div>
    <div class="sub">Live from GET /v1/sessions</div>
  </div>
  <div class="card">
    <div class="label">MCP Tools</div>
    <div class="value">${escapeHtml(snapshot.tools.total)}</div>
    <div class="sub">${escapeHtml(snapshot.tools.catalogue_count)} catalogue + ${escapeHtml(snapshot.tools.helper_count)} helpers</div>
  </div>
  <div class="card">
    <div class="label">Uptime</div>
    <div class="value">${snapshot.vibe_sess.uptime_secs !== undefined ? `${escapeHtml(snapshot.vibe_sess.uptime_secs)}s` : "-"}</div>
    <div class="sub">vibe-sess ${escapeHtml(snapshot.vibe_sess.version || "-")}</div>
  </div>
</section>

<h2>Federated Upstreams</h2>
<table>
  <thead>
    <tr><th>Suite</th><th>Status</th><th>Tools</th><th>Notes</th></tr>
  </thead>
  <tbody>
    ${upstreamRows}
  </tbody>
</table>

<h2>Active Sessions</h2>
<table>
  <thead>
    <tr><th>Session ID</th><th>Kind</th><th>Label</th><th>Preset</th><th>Owner</th></tr>
  </thead>
  <tbody>
    ${sessionRows}
  </tbody>
</table>

<h2>OAuth 2.1 Discovery and Endpoints</h2>
<div class="card">
  <div><strong>MCP Endpoint:</strong> <code>${escapeHtml(snapshot.chatgpt_connector.mcp_url)}</code></div>
  <div><strong>Connector Manifest:</strong> <code>${escapeHtml(snapshot.chatgpt_connector.manifest_url)}</code></div>
  <div><strong>OAuth Discovery URL:</strong> <code>${escapeHtml(snapshot.oauth.discovery_url)}</code></div>
  <div><strong>Protected Resource Metadata:</strong> <code>${escapeHtml(snapshot.oauth.protected_resource_url)}</code></div>
</div>

<h2>ChatGPT Connector Setup</h2>
<div class="card">
  <ol>
    ${stepsHtml}
  </ol>
</div>
</main>
</body>
</html>`;
}

/**
 * The HTTP transport: the chatgpt.com path.
 */
export function createHttpServer(options = {}) {
  const host = options.host || process.env.VIBEOS_HTTP_HOST || DEFAULT_HTTP_HOST;
  const port = Number(options.port ?? process.env.VIBEOS_HTTP_PORT ?? DEFAULT_HTTP_PORT);
  const token = options.token || loadToken();
  const stateDir = options.stateDir || DEFAULT_STATE_DIR;
  const persistOAuth = options.persistOAuth === false ? null : (port !== 0 || options.stateDir ? stateDir : null);
  const oauth = createOAuthState(token, persistOAuth);
  const federation = createUpstreamFederation(resolveConfiguredUpstreams(options));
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

  function extractAuthToken(req) {
    const auth = String(req.headers.authorization || "");
    if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
    return "";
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

    // Public holyWisp logo assets.
    if (
      (method === "GET" || method === "HEAD") &&
      (pathname === "/icon.png" ||
        pathname === "/icon-rounded.png" ||
        pathname === "/logo.png" ||
        pathname === "/favicon.png" ||
        pathname === "/favicon.ico")
    ) {
      const isIco = pathname === "/favicon.ico";
      const fileName = isIco
        ? "favicon.ico"
        : pathname === "/icon-rounded.png"
          ? "icon-rounded.png"
          : "icon.png";
      const filePath = path.join(path.dirname(fileURLToPath(import.meta.url)), fileName);
      if (fs.existsSync(filePath)) {
        const buf = fs.readFileSync(filePath);
        res.writeHead(200, {
          "Content-Type": isIco ? "image/x-icon" : "image/png",
          "Content-Length": buf.length,
          "Cache-Control": "public, max-age=86400",
        });
        res.end(method === "HEAD" ? undefined : buf);
        return;
      }
      res.writeHead(404);
      res.end("not found");
      return;
    }

    // The connector manifest, the file a chatgpt.com connector points at.
    if (method === "GET" && (pathname === "/.well-known/mcp.json" || pathname === "/mcp.json")) {
      const iconUrl = `${base}/icon.png`;
      return sendJson(res, 200, {
        mcpServers: {
          "vibeos": {
            type: "streamable-http",
            url: `${base}/mcp`,
          },
        },
        name: "holyWisp",
        description: "Unified remote MCP gateway for vida: vibeOS/vibeDOS/vibeBox guests, bash/fs/git/estrogen/linting/CI firehose dev tools, holyWisp ops and dev envs, STomp browser automation, Holt tools, IDA Pro headless, Kali recon, host desktop/diag, and electron-chat.",
        version: SERVER_INFO.version,
        logo_uri: iconUrl,
        icon_url: iconUrl,
        icons: [{ src: iconUrl, mimeType: "image/png", sizes: ["669x669"] }],
      });
    }

    // OAuth 2.1 discovery.
    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-protected-resource" ||
        pathname === "/.well-known/oauth-protected-resource/mcp")
    ) {
      const iconUrl = `${base}/icon.png`;
      return sendJson(res, 200, {
        resource: `${base}/mcp`,
        authorization_servers: [base],
        bearer_methods_supported: ["header"],
        scopes_supported: ["mcp"],
        logo_uri: iconUrl,
        icon_url: iconUrl,
      });
    }
    if (
      method === "GET" &&
      (pathname === "/.well-known/oauth-authorization-server" ||
        pathname === "/.well-known/openid-configuration")
    ) {
      const iconUrl = `${base}/icon.png`;
      return sendJson(res, 200, {
        issuer: base,
        authorization_endpoint: `${base}/oauth/authorize`,
        token_endpoint: `${base}/oauth/token`,
        registration_endpoint: `${base}/oauth/register`,
        response_types_supported: ["code"],
        grant_types_supported: ["authorization_code", "refresh_token"],
        code_challenge_methods_supported: ["S256"],
        token_endpoint_auth_methods_supported: ["none", "client_secret_post"],
        logo_uri: iconUrl,
        icon_url: iconUrl,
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
      oauth.save();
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
        oauth.save();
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
        // Rotate refresh token on every use so a replayed token is rejected.
        oauth.refreshTokens.delete(refresh);
        const accessToken = oauth.randomToken();
        const nextRefreshToken = oauth.randomToken();
        oauth.accessTokens.set(accessToken, {
          clientId: entry.clientId,
          scope: entry.scope,
          expiresAt: Date.now() + OAUTH_TOKEN_TTL_SEC * 1000,
        });
        oauth.refreshTokens.set(nextRefreshToken, { clientId: entry.clientId, scope: entry.scope });
        oauth.save();
        return sendJson(res, 200, {
          access_token: accessToken,
          token_type: "Bearer",
          expires_in: OAUTH_TOKEN_TTL_SEC,
          refresh_token: nextRefreshToken,
          scope: entry.scope,
        });
      }
      return sendJson(res, 400, { error: "unsupported_grant_type", error_description: grantType });
    }

    // The MCP endpoint itself.
    if (pathname === "/mcp") {
      if (parsedUrl.searchParams.has("token")) {
        return sendJson(
          res,
          401,
          { error: "unauthorized", message: "Query string tokens are rejected; use Authorization: Bearer header" },
          { "WWW-Authenticate": `Bearer resource_metadata="${base}/.well-known/oauth-protected-resource"` }
        );
      }
      const presented = extractAuthToken(req);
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
        if (typeof keepalive.unref === "function") keepalive.unref();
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
        const startedAt = Date.now();
        const reqAuth = {
          owner: OWNER_ID,
          verifiedOwner: String(OWNER_ID || "").trim().toLowerCase() === "vida",
          authMethod: "bearer",
        };
        if (Array.isArray(parsed)) {
          const responses = [];
          for (const item of parsed) {
            const one = await handleRpcMessage(item, { federation, auth: reqAuth });
            if (one) responses.push(one);
          }
          process.stderr.write(
            `[mcp] batch=${parsed.length} responses=${responses.length} status=${responses.length ? 200 : 202} ms=${Date.now() - startedAt}\n`
          );
          if (responses.length === 0) {
            res.writeHead(202, { "Content-Type": "application/json" });
            res.end();
            return undefined;
          }
          return sendJson(res, 200, responses);
        }
        const resp = await handleRpcMessage(parsed, { federation, auth: reqAuth });
        if (parsed?.method === "tools/call") {
          const isErr = Boolean(resp?.result?.isError || resp?.error);
          process.stderr.write(
            `[mcp] tool=${String(parsed?.params?.name || "")} status=${resp ? 200 : 202} isError=${isErr} ms=${Date.now() - startedAt}\n`
          );
        }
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

    // Live dashboard (HTML by default, JSON via ?format=json, /dashboard.json, or Accept: application/json).
    if (method === "GET" && (pathname === "/dashboard" || pathname === "/dashboard.json")) {
      const snapshot = await buildDashboardSnapshot(base, Boolean(token), federation);
      const accept = String(req.headers.accept || "");
      const wantsJson =
        pathname === "/dashboard.json" ||
        parsedUrl.searchParams.get("format") === "json" ||
        (accept.includes("application/json") && !accept.includes("text/html"));
      if (wantsJson) {
        return sendJson(res, 200, snapshot, { "Cache-Control": "no-store" });
      }
      return sendText(res, 200, renderDashboardHtml(snapshot), "text/html; charset=utf-8");
    }

    // A small status page, handy from a shell.
    return sendJson(res, 200, {
      ok: true,
      name: SERVER_INFO.name,
      version: SERVER_INFO.version,
      base_url: resolveBaseUrl(),
      token_configured: Boolean(token),
      state_dir: stateDir,
      dashboard_url: `${base}/dashboard`,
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
      federation.stop();
      if (server) {
        const srv = server;
        server = null;
        if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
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
  startStdioServer({
    federated: argv.includes("--federated") || process.env.VIBEOS_MCP_FEDERATE === "1",
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    process.stderr.write(`vibeos-mcp: ${err?.message || String(err)}\n`);
    process.exit(1);
  });
}
