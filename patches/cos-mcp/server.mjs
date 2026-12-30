#!/usr/bin/env node
/**
 * chat-on-steroids MCP server (JSON-RPC 2.0 over stdio).
 * Connects to Chat-on-Steroids's authenticated local Control API
 * (~/.config/chat-on-steroids/control-api/{endpoint.json,token})
 * to inspect sessions, stream thoughts/tool calls over SSE, send prompts,
 * and fan out parallel workers.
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
  version: "1.1.0",
};

const PROTOCOL_VERSION = "2024-11-05";

export const DEFAULT_COS_MODEL = "gpt-instant-fallback";
export const DEFAULT_COS_REASONING_EFFORT = "none";

const COS_RESERVED_ROOT_NAMES = new Set(["skills"]);
const COS_ROOT_NAME_RE = /^[a-z0-9][a-z0-9._-]*$/;
const COS_ROOT_NAME_MAX = 32;

const LOG_LEVEL_RANK = {
  debug: 0,
  info: 1,
  notice: 2,
  warning: 3,
  error: 4,
  critical: 5,
  alert: 6,
  emergency: 7,
};

const VALID_EVENT_KINDS = new Set([
  "session_start",
  "user_message",
  "assistant_message",
  "native_image",
  "progress",
  "page_tool",
  "turn_start",
  "turn_end",
  "chat_error",
  "tool_call",
  "note",
  "agent_message",
  "handoff",
]);

export function getCosConfigDir(homeDir = os.homedir()) {
  const envDir = process.env.CHAT_ON_STEROIDS_CONFIG_DIR || process.env.COS_CONFIG_DIR;
  if (typeof envDir === "string" && envDir.trim()) {
    return path.resolve(envDir.trim());
  }
  return path.join(homeDir, ".config", "chat-on-steroids");
}

export function normalizeCosRootName(raw, existingNames = new Set()) {
  const used = new Set(
    [...existingNames]
      .filter((v) => typeof v === "string" && v.length > 0)
      .map((v) => v.toLowerCase())
  );
  // COS rootSchema requires /^[a-z0-9][a-z0-9._-]*$/ with max length 32.
  let slug = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-._]+$/, "");
  if (!slug) slug = "project";
  if (COS_RESERVED_ROOT_NAMES.has(slug)) slug = `${slug}-folder`;
  const base = slug.slice(0, COS_ROOT_NAME_MAX);
  let candidate = base;
  for (let n = 2; COS_RESERVED_ROOT_NAMES.has(candidate) || used.has(candidate); n += 1) {
    const tail = `-${n}`;
    candidate = `${base.slice(0, Math.max(1, COS_ROOT_NAME_MAX - tail.length))}${tail}`;
  }
  return candidate;
}

/**
 * Prevent COS loadConfig() from resetting all user settings to conservative recovery
 * defaults when config.json contains an invalid root name (uppercase, spaces, >32 chars,
 * reserved name, or case-insensitive duplicate). Never overwrites invalid JSON.
 */
export function sanitizeCosConfigFile(configDir = getCosConfigDir()) {
  const configPath = path.join(configDir, "config.json");
  if (!fs.existsSync(configPath)) return { repaired: false, reason: "missing" };
  let raw;
  let cfg;
  try {
    raw = fs.readFileSync(configPath, "utf8");
    cfg = JSON.parse(raw.replace(/^\uFEFF/, ""));
  } catch {
    return { repaired: false, reason: "invalid_json" };
  }
  if (!cfg || typeof cfg !== "object" || !Array.isArray(cfg.roots)) {
    return { repaired: false, reason: "no_roots" };
  }

  const seen = new Set();
  const fixes = [];
  const nextRoots = cfg.roots.map((root, index) => {
    if (!root || typeof root !== "object" || typeof root.name !== "string") return root;
    const name = root.name;
    const lower = name.toLowerCase();
    const valid =
      name.length >= 1 &&
      name.length <= COS_ROOT_NAME_MAX &&
      COS_ROOT_NAME_RE.test(name) &&
      !COS_RESERVED_ROOT_NAMES.has(name) &&
      !seen.has(lower);
    if (valid) {
      seen.add(lower);
      return root;
    }
    const fixed = normalizeCosRootName(name, seen);
    seen.add(fixed.toLowerCase());
    fixes.push({ index, from: name, to: fixed });
    return { ...root, name: fixed };
  });

  if (fixes.length === 0) return { repaired: false };

  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const backupPath = `${configPath}.pre-sanitize-${stamp}`;
  fs.writeFileSync(backupPath, raw, { mode: 0o600 });
  const nextCfg = { ...cfg, roots: nextRoots };
  const tmpPath = `${configPath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(nextCfg, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, configPath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
  return { repaired: true, fixes, backupPath };
}

function parseCosEndpointUrl(rawEndpoint) {
  const raw = String(rawEndpoint || "").trim();
  if (!raw) return null;
  const normalized = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const parsed = new URL(normalized);
    const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
    if (!parsed.hostname || !Number.isFinite(port) || port <= 0) return null;
    return {
      protocol: parsed.protocol,
      host: parsed.hostname,
      port,
      baseUrl: `${parsed.protocol}//${parsed.hostname}:${port}`,
    };
  } catch {
    return null;
  }
}

function isLoopbackHost(host) {
  const h = String(host || "").trim().toLowerCase();
  return !h || h === "127.0.0.1" || h === "localhost" || h === "::1" || h === "[::1]";
}

export function readCosControlApiCreds(homeDir = os.homedir()) {
  const baseDir = path.join(getCosConfigDir(homeDir), "control-api");
  const endpointPath = path.join(baseDir, "endpoint.json");
  const tokenPath = path.join(baseDir, "token");

  const envEndpointRaw = (process.env.COS_CONTROL_API_ENDPOINT || process.env.COS_CONTROL_API_URL || "").trim();
  if (envEndpointRaw) {
    const parsed = parseCosEndpointUrl(envEndpointRaw);
    if (!parsed) return null;
    let token = (process.env.COS_CONTROL_API_TOKEN || "").trim();
    if (!token && process.env.COS_CONTROL_API_TOKEN_FILE) {
      try {
        token = fs.readFileSync(process.env.COS_CONTROL_API_TOKEN_FILE.trim(), "utf8").trim();
      } catch {}
    }
    if (!token && fs.existsSync(tokenPath)) {
      try {
        token = fs.readFileSync(tokenPath, "utf8").trim();
      } catch {}
    }
    if (!token) return null;
    return {
      host: parsed.host,
      port: parsed.port,
      baseUrl: parsed.baseUrl,
      pid: 0,
      appVersion: "",
      startedAt: "",
      token,
      remote: true,
    };
  }

  if (!fs.existsSync(endpointPath) || !fs.existsSync(tokenPath)) {
    return null;
  }
  try {
    const endpoint = JSON.parse(fs.readFileSync(endpointPath, "utf8"));
    const token = fs.readFileSync(tokenPath, "utf8").trim();
    const port = Number(endpoint?.port);
    if (!port || !token) return null;
    const host =
      typeof endpoint.host === "string" && endpoint.host.trim() ? endpoint.host.trim() : "127.0.0.1";
    const remote = Boolean(endpoint.remote) || !isLoopbackHost(host);
    if (endpoint.pid && !remote) {
      try {
        process.kill(Number(endpoint.pid), 0);
      } catch (err) {
        if (err?.code === "ESRCH") return null;
      }
    }
    return {
      host,
      port,
      baseUrl: `http://${host}:${port}`,
      pid: Number(endpoint.pid || 0),
      appVersion: endpoint.appVersion || "",
      startedAt: endpoint.startedAt || "",
      token,
      remote,
    };
  } catch {
    return null;
  }
}

function resolveCosTarget(creds) {
  if (creds?.baseUrl) {
    const parsed = parseCosEndpointUrl(creds.baseUrl);
    if (parsed) return parsed;
  }
  const host = typeof creds?.host === "string" && creds.host.trim() ? creds.host.trim() : "127.0.0.1";
  const port = Number(creds?.port);
  return { protocol: "http:", host, port, baseUrl: `http://${host}:${port}` };
}

export function cosRequest(method, route, body = null, opts = {}) {
  const creds = opts.creds || readCosControlApiCreds(opts.homeDir);
  if (!creds) {
    throw new Error(
      "Chat-on-Steroids Control API is not running (missing control-api/endpoint.json). Enable controlApi.enabled + allowActions in Chat-on-Steroids config.json, start COS, or set COS_CONTROL_API_ENDPOINT + COS_CONTROL_API_TOKEN (or COS_CONFIG_DIR)."
    );
  }
  const target = resolveCosTarget(creds);
  const payload = body !== null && body !== undefined ? Buffer.from(JSON.stringify(body), "utf8") : null;
  return new Promise((resolve, reject) => {
    const headers = {
      Authorization: `Bearer ${creds.token}`,
      Host: `${target.host}:${target.port}`,
    };
    if (payload) {
      headers["Content-Type"] = "application/json; charset=utf-8";
      headers["Content-Length"] = String(payload.length);
    }
    const req = http.request(
      {
        hostname: target.host,
        port: target.port,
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
            const err = new Error(`COS ${method} ${route} failed (${res.statusCode}): ${msg}`);
            err.statusCode = res.statusCode;
            err.cosError = parsed?.error || null;
            err.cosDetail = parsed?.detail || null;
            reject(err);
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

export function detectX11Display(x11Dir = "/tmp/.X11-unix") {
  if (process.env.DISPLAY) return process.env.DISPLAY;
  try {
    const sockets = fs
      .readdirSync(x11Dir)
      .filter((n) => /^X\d+$/.test(n))
      .map((name) => {
        const num = Number(name.slice(1));
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(path.join(x11Dir, name)).mtimeMs;
        } catch {}
        return { name, num, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs || b.num - a.num);
    if (sockets.length > 0) return `:${sockets[0].num}`;
  } catch {}
  return ":10";
}

async function launchCos(opts = {}) {
  const existing = readCosControlApiCreds(opts.homeDir);
  if (existing) {
    const health = await cosRequest("GET", "/v1/health", null, { creds: existing }).catch(() => null);
    if (health) return { alreadyRunning: true, creds: { ...existing, token: undefined }, health };
  }
  const configDir = getCosConfigDir(opts.homeDir);
  const configRepair = sanitizeCosConfigFile(configDir);

  const appPath =
    opts.appPath || path.join(opts.homeDir || os.homedir(), "Applications", "Chat-On-Steroids-Linux-x64.AppImage");
  if (!fs.existsSync(appPath)) {
    throw new Error(`Chat-on-Steroids launcher not found at ${appPath}`);
  }
  const env = { ...process.env };
  env.DISPLAY = detectX11Display();
  env.GTK_USE_PORTAL = "0";
  if (!env.XAUTHORITY) {
    const xauth = path.join(opts.homeDir || os.homedir(), ".Xauthority");
    if (fs.existsSync(xauth)) env.XAUTHORITY = xauth;
  }
  if (typeof process.getuid === "function") {
    const userBus = `/run/user/${process.getuid()}/bus`;
    if (fs.existsSync(userBus)) {
      env.DBUS_SESSION_BUS_ADDRESS = `unix:path=${userBus}`;
    }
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
      if (health) {
        return {
          launched: true,
          pid: child.pid,
          port: creds.port,
          display: env.DISPLAY,
          ...(configRepair.repaired ? { configRepair } : {}),
          health,
        };
      }
    }
  }
  throw new Error("Launched Chat-on-Steroids, but Control API did not come up within 45s.");
}

// ---------------------------------------------------------------------------
// COS event stream translation -> Antigravity-integrated thoughts & tool calls
// ---------------------------------------------------------------------------

function extractTextField(val) {
  if (val === null || val === undefined) return { text: "", chars: 0, truncated: false };
  if (typeof val === "string") return { text: val, chars: val.length, truncated: false };
  if (typeof val === "object" && typeof val.text === "string") {
    return {
      text: val.text,
      chars: Number.isFinite(val.chars) ? val.chars : val.text.length,
      truncated: Boolean(val.truncated),
    };
  }
  const text = String(val);
  return { text, chars: text.length, truncated: false };
}

function tryParseJson(text) {
  if (typeof text !== "string") return text;
  const trimmed = text.trim();
  if (!trimmed || (trimmed[0] !== "{" && trimmed[0] !== "[")) return text;
  try {
    return JSON.parse(trimmed);
  } catch {
    return text;
  }
}

function clipOneLine(text, max = 140) {
  const flat = String(text || "").replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  return `${flat.slice(0, Math.max(1, max - 3))}...`;
}

function clipBlock(text, max = 1200) {
  const s = String(text || "").trim();
  if (s.length <= max) return s;
  return `${s.slice(0, max)}\n... [truncated ${s.length - max} chars]`;
}

function parseKindsParam(kinds) {
  if (!kinds) return null;
  const list = Array.isArray(kinds)
    ? kinds.map((k) => String(k).trim()).filter(Boolean)
    : String(kinds)
        .split(",")
        .map((k) => k.trim())
        .filter(Boolean);
  const valid = list.filter((k) => VALID_EVENT_KINDS.has(k));
  return valid.length > 0 ? valid.join(",") : null;
}

export function formatCosEventSummary(event) {
  if (!event || typeof event !== "object") return "event";
  const kind = event.kind || "event";
  switch (kind) {
    case "page_tool":
      return `[thought:page_tool] ${clipOneLine(event.label || "")}`;
    case "progress":
      return `[thought:progress] ${clipOneLine(extractTextField(event.message).text)}`;
    case "note":
      return `[note] ${clipOneLine(extractTextField(event.message).text)}`;
    case "tool_call": {
      const t = event.tool || {};
      const dur = Number.isFinite(t.durationMs) ? `, ${t.durationMs}ms` : "";
      const title = t.summary?.title || clipOneLine(extractTextField(t.args).text, 80);
      return `[tool_call] ${t.name || "tool"} (${t.outcome || "unknown"}${dur})${title ? `: ${clipOneLine(title, 100)}` : ""}`;
    }
    case "assistant_message": {
      const state = event.final ? "final" : event.state || "streaming";
      const msg = extractTextField(event.message).text;
      return `[assistant:${state}] ${clipOneLine(msg, 120)}`;
    }
    case "user_message":
      return `[user] ${clipOneLine(extractTextField(event.message).text, 120)}`;
    case "agent_message":
      return `[worker ${event.from || "?"} -> ${event.to || "?"}] ${clipOneLine(extractTextField(event.message).text, 120)}`;
    case "chat_error":
      return `[error:${event.reason || "chat_error"}] ${clipOneLine(extractTextField(event.message).text, 120)}`;
    case "turn_start":
      return `[turn_start] ${event.turnId || ""}${event.detail ? ` (${clipOneLine(event.detail, 80)})` : ""}`.trim();
    case "turn_end":
      return `[turn_end] ${event.outcome || "done"}${event.detail ? `: ${clipOneLine(event.detail, 80)}` : ""}`;
    case "handoff":
      return `[handoff] ${event.reason || "compacted"} (${event.chars || 0} chars)`;
    case "session_start":
      return `[session_start] ${clipOneLine(event.title || "", 100)}`;
    case "native_image":
      return `[image] ${event.width || "?"}x${event.height || "?"} (${event.previewStatus || "unknown"})`;
    default:
      return `[${kind}]`;
  }
}

export function renderTimelineMarkdown(translated) {
  const lines = [];
  for (const item of translated.timeline || []) {
    switch (item.type) {
      case "thought":
        lines.push(`> **Thought** (${item.kind}): ${item.summary}`);
        break;
      case "tool_call": {
        const t = item.data || {};
        const dur = Number.isFinite(t.durationMs) ? `, ${t.durationMs}ms` : "";
        lines.push(`### Tool: \`${t.name || "tool"}\` (${t.status || "unknown"}${dur})`);
        if (t.summary?.title) lines.push(`- Summary: ${t.summary.title}`);
        if (t.summary?.detail) lines.push(`- Detail: ${t.summary.detail}`);
        if (t.argsRaw) {
          lines.push("```json");
          lines.push(clipBlock(t.argsRaw, 600));
          lines.push("```");
        }
        if (t.result) {
          lines.push("```text");
          lines.push(clipBlock(t.result, 1000));
          lines.push("```");
        }
        if (Array.isArray(t.changes) && t.changes.length > 0) {
          const changeStr = t.changes
            .map((c) => `\`${c.path}\` (+${c.added || 0}/-${c.removed || 0})`)
            .join(", ");
          lines.push(`- Changes: ${changeStr}`);
        }
        break;
      }
      case "worker": {
        const w = item.data || {};
        lines.push(`### Worker \`${w.from || "?"}\` -> \`${w.to || "?"}\` (${w.delivery || "sent"})`);
        if (w.text) lines.push(clipBlock(w.text, 1500));
        break;
      }
      case "assistant": {
        const m = item.data || {};
        const tag = m.final ? "final" : m.state || "draft";
        const modelSuffix = m.model ? ` [${m.model}]` : "";
        lines.push(`### Assistant (${tag})${modelSuffix}`);
        if (m.text) lines.push(clipBlock(m.text, 4000));
        break;
      }
      case "user": {
        const m = item.data || {};
        lines.push("### User");
        if (m.text) lines.push(clipBlock(m.text, 2000));
        break;
      }
      case "error": {
        const e = item.data || {};
        lines.push(`### Error (${e.reason || "chat_error"}${e.blocking ? ", blocking" : ""})`);
        if (e.message) lines.push(e.message);
        break;
      }
      case "turn_start":
        lines.push(`--- Turn started (\`${item.data?.turnId || "unknown"}\`) ---`);
        break;
      case "turn_end":
        lines.push(
          `--- Turn ended: ${item.data?.outcome || "completed"}${item.data?.detail ? ` (${item.data.detail})` : ""} ---`
        );
        break;
      case "handoff":
        lines.push(`> **Handoff**: ${item.summary}`);
        break;
      default:
        if (item.summary) lines.push(`- ${item.summary}`);
        break;
    }
  }
  return lines.join("\n\n");
}

export function translateCosEvents(events = [], opts = {}) {
  // Deduplicate by seq and sort chronologically.
  const bySeq = new Map();
  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || typeof ev !== "object") continue;
    const key = ev.seq !== undefined && ev.seq !== null ? `seq:${ev.seq}` : `idx:${bySeq.size}`;
    bySeq.set(key, ev);
  }
  const ordered = [...bySeq.values()].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0));

  const thoughts = [];
  const toolCalls = [];
  const messages = [];
  const messageIndexByKey = new Map();
  const workers = [];
  const errors = [];
  const turns = [];
  const turnById = new Map();
  const handoffs = [];
  const timeline = [];
  const timelineIndexByMsgKey = new Map();

  let lastSeq = 0;
  let lastTurnOutcome = null;
  let sawTurnEnd = false;

  for (const ev of ordered) {
    if (Number.isFinite(ev.seq) && ev.seq > lastSeq) lastSeq = ev.seq;
    const kind = ev.kind;

    switch (kind) {
      case "progress":
      case "note": {
        const extracted = extractTextField(ev.message);
        const item = {
          seq: ev.seq,
          time: ev.time,
          kind,
          turnId: ev.turnId || null,
          agent: ev.agent || null,
          text: extracted.text,
          truncated: extracted.truncated,
        };
        thoughts.push(item);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind,
          type: "thought",
          title: kind === "progress" ? "Thinking" : "Note",
          summary: extracted.text,
          data: item,
        });
        break;
      }

      case "page_tool": {
        const label = String(ev.label || "").trim();
        const item = {
          seq: ev.seq,
          time: ev.time,
          kind: "page_tool",
          turnId: ev.turnId || null,
          agent: ev.agent || null,
          text: label,
          truncated: false,
        };
        thoughts.push(item);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "page_tool",
          type: "thought",
          title: "Reasoning step",
          summary: label,
          data: item,
        });
        break;
      }

      case "tool_call": {
        const t = ev.tool || {};
        const argsField = extractTextField(t.args);
        const resultField = extractTextField(t.result);
        const item = {
          seq: ev.seq,
          time: ev.time,
          turnId: ev.turnId || null,
          agent: ev.agent || null,
          callId: t.callId || null,
          name: t.name || "unknown",
          status: t.outcome || "unknown",
          durationMs: Number.isFinite(t.durationMs) ? t.durationMs : null,
          attribution: t.attribution || null,
          summary: t.summary || null,
          args: tryParseJson(argsField.text),
          argsRaw: argsField.text,
          argsTruncated: argsField.truncated,
          result: resultField.text,
          resultTruncated: resultField.truncated,
          changes: Array.isArray(t.changes) ? t.changes : [],
        };
        toolCalls.push(item);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "tool_call",
          type: "tool_call",
          title: item.name,
          summary: formatCosEventSummary(ev),
          data: item,
        });
        break;
      }

      case "user_message":
      case "assistant_message": {
        const role = kind === "user_message" ? "user" : "assistant";
        const extracted = extractTextField(ev.message);
        const msgKey = ev.messageId
          ? `${role}:${ev.messageId}`
          : ev.position !== undefined
            ? `${role}:pos:${ev.position}`
            : `${role}:seq:${ev.seq}`;
        const item = {
          seq: ev.seq,
          position: ev.position ?? ev.seq,
          time: ev.time,
          role,
          turnId: ev.turnId || null,
          messageId: ev.messageId || null,
          model: ev.resolvedModel || ev.model || null,
          text: extracted.text,
          truncated: extracted.truncated,
          ...(role === "assistant"
            ? { final: Boolean(ev.final), state: ev.state || (ev.final ? "final" : "streaming") }
            : { inputId: ev.inputId || null, inputDelivery: ev.inputDelivery || null }),
        };
        const timelineEntry = {
          seq: ev.seq,
          time: ev.time,
          kind,
          type: role,
          title: role === "assistant" ? "Assistant" : "User",
          summary: clipOneLine(extracted.text, 160),
          data: item,
        };
        // Collapse streaming revisions of the same messageId in place.
        if (messageIndexByKey.has(msgKey)) {
          messages[messageIndexByKey.get(msgKey)] = item;
          timeline[timelineIndexByMsgKey.get(msgKey)] = timelineEntry;
        } else {
          messageIndexByKey.set(msgKey, messages.length);
          messages.push(item);
          timelineIndexByMsgKey.set(msgKey, timeline.length);
          timeline.push(timelineEntry);
        }
        break;
      }

      case "agent_message": {
        const extracted = extractTextField(ev.message);
        const item = {
          seq: ev.seq,
          time: ev.time,
          messageId: ev.messageId || null,
          from: ev.from || null,
          to: ev.to || null,
          delivery: ev.delivery || null,
          text: extracted.text,
          truncated: extracted.truncated,
        };
        workers.push(item);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "agent_message",
          type: "worker",
          title: `${item.from || "worker"} -> ${item.to || "prime"}`,
          summary: clipOneLine(extracted.text, 160),
          data: item,
        });
        break;
      }

      case "chat_error": {
        const extracted = extractTextField(ev.message);
        const item = {
          seq: ev.seq,
          time: ev.time,
          turnId: ev.turnId || null,
          agent: ev.agent || null,
          message: extracted.text,
          recoverable: Boolean(ev.recoverable),
          blocking: Boolean(ev.blocking),
          retryAt: ev.retryAt ?? null,
          reason: ev.reason || null,
        };
        errors.push(item);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "chat_error",
          type: "error",
          title: item.reason || "Error",
          summary: extracted.text,
          data: item,
        });
        break;
      }

      case "turn_start": {
        const turnId = ev.turnId || `turn-${ev.seq}`;
        const turn = {
          turnId,
          startedAt: ev.time || null,
          endedAt: null,
          outcome: "running",
          detail: ev.detail || null,
          reason: null,
        };
        turnById.set(turnId, turn);
        turns.push(turn);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "turn_start",
          type: "turn_start",
          title: "Turn started",
          summary: formatCosEventSummary(ev),
          data: { turnId, detail: ev.detail || null },
        });
        break;
      }

      case "turn_end": {
        sawTurnEnd = true;
        lastTurnOutcome = ev.outcome || "completed";
        const turnId = ev.turnId || null;
        if (turnId && turnById.has(turnId)) {
          const turn = turnById.get(turnId);
          turn.endedAt = ev.time || null;
          turn.outcome = lastTurnOutcome;
          turn.detail = ev.detail || turn.detail;
          turn.reason = ev.reason || null;
        } else {
          turns.push({
            turnId,
            startedAt: null,
            endedAt: ev.time || null,
            outcome: lastTurnOutcome,
            detail: ev.detail || null,
            reason: ev.reason || null,
          });
        }
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "turn_end",
          type: "turn_end",
          title: "Turn ended",
          summary: formatCosEventSummary(ev),
          data: { turnId, outcome: lastTurnOutcome, detail: ev.detail || null, reason: ev.reason || null },
        });
        break;
      }

      case "handoff": {
        const item = {
          seq: ev.seq,
          time: ev.time,
          handoffId: ev.handoffId || null,
          chars: ev.chars || 0,
          reason: ev.reason || null,
        };
        handoffs.push(item);
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: "handoff",
          type: "handoff",
          title: "Handoff",
          summary: formatCosEventSummary(ev),
          data: item,
        });
        break;
      }

      case "session_start":
      case "native_image":
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind,
          type: kind,
          title: kind,
          summary: formatCosEventSummary(ev),
          data: ev,
        });
        break;

      default:
        timeline.push({
          seq: ev.seq,
          time: ev.time,
          kind: kind || "unknown",
          type: "event",
          title: kind || "event",
          summary: formatCosEventSummary(ev),
          data: ev,
        });
        break;
    }
  }

  const assistantMsgs = messages.filter((m) => m.role === "assistant");
  const finalAssistant = [...assistantMsgs].reverse().find((m) => m.final) || assistantMsgs[assistantMsgs.length - 1];
  const latestAssistantText = finalAssistant?.text || "";
  const turnCompleted = sawTurnEnd || Boolean(finalAssistant?.final);

  const result = {
    eventCount: ordered.length,
    lastSeq,
    thoughts,
    toolCalls,
    messages,
    workers,
    errors,
    turns,
    handoffs,
    latestAssistantText,
    turnCompleted,
    lastTurnOutcome,
    timeline,
    timelineMarkdown: "",
  };
  result.timelineMarkdown = renderTimelineMarkdown(result);
  if (opts.includeRaw) result.rawEvents = ordered;
  return result;
}

function logLevelForCosEvent(event) {
  switch (event?.kind) {
    case "chat_error":
      return event.blocking ? "error" : "warning";
    case "tool_call": {
      const outcome = event.tool?.outcome;
      if (outcome && outcome !== "ok" && outcome !== "success" && outcome !== "completed") {
        return "warning";
      }
      return "info";
    }
    case "note":
    case "turn_start":
    case "turn_end":
      return "debug";
    default:
      return "info";
  }
}

/**
 * Consume COS SSE stream GET /v1/sessions/{id}/events/stream with automatic reconnect
 * on COS max_duration frames and clean stop conditions.
 */
export async function streamCosSessionEvents(sessionId, opts = {}) {
  const creds = opts.creds || readCosControlApiCreds(opts.homeDir);
  if (!creds) {
    throw new Error(
      "Chat-on-Steroids Control API is not running (missing control-api/endpoint.json). Call cos_launch first or start Chat-on-Steroids."
    );
  }

  const timeoutMs = Number.isFinite(opts.timeoutMs) ? Math.max(500, opts.timeoutMs) : 60_000;
  const idleTimeoutMs = Number.isFinite(opts.idleTimeoutMs) && opts.idleTimeoutMs > 0 ? opts.idleTimeoutMs : 0;
  const maxEvents = Number.isFinite(opts.maxEvents) ? Math.max(1, opts.maxEvents) : 500;
  const stopOnTurnEnd = opts.stopOnTurnEnd !== false;
  const kindsCsv = parseKindsParam(opts.kinds);
  const deadline = Date.now() + timeoutMs;

  let nextFrom = Number.isFinite(opts.from) ? Math.max(0, Math.floor(opts.from)) : 0;
  const collected = [];
  let stopReason = "timeout";
  let progressCount = 0;

  const notifyEvent = (ev) => {
    progressCount += 1;
    if (typeof opts.onEvent === "function") {
      try {
        opts.onEvent(ev, progressCount);
      } catch {}
    }
    if (typeof opts.emitProgress === "function") {
      opts.emitProgress(progressCount, undefined, formatCosEventSummary(ev));
    }
    if (typeof opts.emitLog === "function") {
      opts.emitLog(logLevelForCosEvent(ev), {
        sessionId,
        seq: ev.seq,
        kind: ev.kind,
        summary: formatCosEventSummary(ev),
        ...(ev.turnId ? { turnId: ev.turnId } : {}),
        ...(ev.tool ? { tool: { name: ev.tool.name, outcome: ev.tool.outcome, durationMs: ev.tool.durationMs } } : {}),
      });
    }
  };

  // Optional input status poller when waiting on a freshly posted input.
  const checkInputFailure = async () => {
    if (!opts.inputId) return null;
    try {
      const res = await cosRequest("GET", "/v1/inputs?limit=50", null, { creds, timeoutMs: 5_000 });
      const row = (res?.inputs || []).find((i) => i.id === opts.inputId);
      if (!row) return null;
      if (row.state === "failed" || row.state === "cancelled") {
        return {
          state: row.state,
          error: row.error || `Input ${row.state}`,
          input: row,
        };
      }
    } catch {}
    return null;
  };

  while (Date.now() < deadline && collected.length < maxEvents) {
    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      stopReason = "timeout";
      break;
    }

    const params = new URLSearchParams();
    params.set("from", String(nextFrom));
    if (kindsCsv) params.set("kinds", kindsCsv);
    const route = `/v1/sessions/${encodeURIComponent(sessionId)}/events/stream?${params.toString()}`;

    const attempt = await new Promise((resolve, reject) => {
      let settled = false;
      let activeReq = null;
      let idleTimer = null;
      let inputPollTimer = null;
      let hardTimer = null;

      const finish = (outcome) => {
        if (settled) return;
        settled = true;
        if (idleTimer) clearTimeout(idleTimer);
        if (inputPollTimer) clearInterval(inputPollTimer);
        if (hardTimer) clearTimeout(hardTimer);
        if (activeReq && !activeReq.destroyed) {
          try {
            activeReq.destroy();
          } catch {}
        }
        resolve(outcome);
      };

      const armIdle = () => {
        if (!idleTimeoutMs) return;
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = setTimeout(() => finish({ done: true, reason: "idle_timeout" }), idleTimeoutMs);
        if (idleTimer.unref) idleTimer.unref();
      };

      hardTimer = setTimeout(() => finish({ done: true, reason: "timeout" }), remainingMs);
      if (hardTimer.unref) hardTimer.unref();

      if (opts.inputId) {
        inputPollTimer = setInterval(async () => {
          const failure = await checkInputFailure();
          if (failure) {
            finish({ done: true, reason: `input_${failure.state}`, inputFailure: failure });
          }
        }, 1500);
        if (inputPollTimer.unref) inputPollTimer.unref();
      }

      const target = resolveCosTarget(creds);
      activeReq = http.request(
        {
          hostname: target.host,
          port: target.port,
          path: route,
          method: "GET",
          headers: {
            Authorization: `Bearer ${creds.token}`,
            Host: `${target.host}:${target.port}`,
            Accept: "text/event-stream",
          },
        },
        (res) => {
          if ((res.statusCode || 500) >= 400) {
            const chunks = [];
            res.on("data", (c) => chunks.push(c));
            res.on("end", () => {
              const raw = Buffer.concat(chunks).toString("utf8");
              let parsed = null;
              try {
                parsed = raw ? JSON.parse(raw) : {};
              } catch {}
              finish({
                done: false,
                httpStatus: res.statusCode,
                error: parsed?.detail || parsed?.error || `HTTP ${res.statusCode}`,
              });
            });
            return;
          }

          armIdle();
          res.setEncoding("utf8");
          let buffer = "";
          let frameEvent = "";
          let frameId = "";
          let frameDataLines = [];

          const dispatchFrame = () => {
            if (frameDataLines.length === 0 && !frameEvent && !frameId) return;
            const rawData = frameDataLines.join("\n");
            const evName = frameEvent;
            frameEvent = "";
            frameId = "";
            frameDataLines = [];
            if (!rawData) return;

            let parsed;
            try {
              parsed = JSON.parse(rawData);
            } catch {
              return;
            }

            if (evName === "end") {
              const reason = parsed?.reason || "stream_end";
              if (reason === "max_duration") {
                finish({ done: false, reconnect: true, reason });
              } else {
                finish({ done: true, reason });
              }
              return;
            }

            if (Number.isFinite(parsed.seq)) {
              nextFrom = Math.max(nextFrom, parsed.seq + 1);
            }
            collected.push(parsed);
            armIdle();
            notifyEvent(parsed);

            if (collected.length >= maxEvents) {
              finish({ done: true, reason: "max_events" });
              return;
            }
            if (stopOnTurnEnd && parsed.kind === "turn_end") {
              finish({ done: true, reason: "turn_end" });
              return;
            }
            if (stopOnTurnEnd && parsed.kind === "chat_error" && parsed.blocking) {
              finish({ done: true, reason: "chat_error" });
            }
          };

          res.on("data", (chunk) => {
            if (settled) return;
            buffer += chunk;
            let nlIdx = buffer.indexOf("\n");
            while (nlIdx >= 0) {
              let line = buffer.slice(0, nlIdx);
              buffer = buffer.slice(nlIdx + 1);
              if (line.endsWith("\r")) line = line.slice(0, -1);

              if (line === "") {
                dispatchFrame();
                if (settled) return;
              } else if (line.startsWith(":")) {
                // SSE comment / keep-alive
              } else if (line.startsWith("event:")) {
                frameEvent = line.slice(6).trim();
              } else if (line.startsWith("id:")) {
                frameId = line.slice(3).trim();
              } else if (line.startsWith("data:")) {
                frameDataLines.push(line.slice(5).trimStart());
              }
              nlIdx = buffer.indexOf("\n");
            }
          });

          res.on("end", () => {
            dispatchFrame();
            finish({ done: true, reason: "eof" });
          });

          res.on("error", (err) => {
            if (!settled) {
              settled = true;
              if (idleTimer) clearTimeout(idleTimer);
              if (inputPollTimer) clearInterval(inputPollTimer);
              if (hardTimer) clearTimeout(hardTimer);
              reject(err);
            }
          });
        }
      );

      activeReq.on("error", (err) => {
        if (!settled) {
          settled = true;
          if (idleTimer) clearTimeout(idleTimer);
          if (inputPollTimer) clearInterval(inputPollTimer);
          if (hardTimer) clearTimeout(hardTimer);
          reject(err);
        }
      });
      activeReq.end();
    });

    if (attempt.inputFailure) {
      const translated = translateCosEvents(collected, { includeRaw: opts.includeRaw });
      return {
        sessionId,
        stopReason: attempt.reason,
        inputError: attempt.inputFailure.error,
        inputState: attempt.inputFailure.state,
        nextFrom,
        ...translated,
      };
    }

    if (attempt.httpStatus === 404 && opts.waitForSession) {
      // Brand-new chat session may not be created on disk yet right after POST /v1/inputs.
      const failure = await checkInputFailure();
      if (failure) {
        const translated = translateCosEvents(collected, { includeRaw: opts.includeRaw });
        return {
          sessionId,
          stopReason: `input_${failure.state}`,
          inputError: failure.error,
          inputState: failure.state,
          nextFrom,
          ...translated,
        };
      }
      const waitStep = Math.min(350, Math.max(0, deadline - Date.now()));
      if (waitStep <= 0) {
        stopReason = "session_not_found";
        break;
      }
      await new Promise((r) => setTimeout(r, waitStep));
      continue;
    }

    if (attempt.httpStatus === 503) {
      // COS busy (too many journal reads/streams); retry briefly.
      const waitStep = Math.min(400, Math.max(0, deadline - Date.now()));
      if (waitStep <= 0) {
        stopReason = "busy";
        break;
      }
      await new Promise((r) => setTimeout(r, waitStep));
      continue;
    }

    if (attempt.httpStatus && attempt.httpStatus >= 400) {
      throw new Error(`COS GET ${route} failed (${attempt.httpStatus}): ${attempt.error}`);
    }

    if (attempt.reconnect) {
      continue;
    }

    stopReason = attempt.reason || "eof";
    break;
  }

  const translated = translateCosEvents(collected, { includeRaw: opts.includeRaw });
  return {
    sessionId,
    stopReason,
    nextFrom,
    ...translated,
  };
}

export const COS_TOOLS = [
  {
    name: "cos_launch",
    description:
      "Ensure Chat-on-Steroids is running with its authenticated local Control API ready. Sanitizes invalid root names in config.json before starting.",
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
        projectId: { type: "string", description: "Optional COS project ID filter (applied client-side)." },
        limit: { type: "integer", description: "Max sessions to return (1-50, default 20)." },
        cursor: { type: "string", description: "Optional pagination cursor from previous response." },
      },
    },
  },
  {
    name: "cos_session_get",
    description:
      "Fetch a Chat-on-Steroids session summary and translated events (thoughts, toolCalls, messages, workers, timeline, timelineMarkdown).",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "COS session ID." },
        live: { type: "boolean", description: "Include live turn/control state (?live=1, default false)." },
        includeEvents: { type: "boolean", description: "Include GET /v1/sessions/{id}/events (default true)." },
        limit: { type: "integer", description: "Max recent events to fetch (1-100, default 50)." },
        includeRaw: { type: "boolean", description: "Include raw COS events alongside translated data (default false)." },
      },
      required: ["sessionId"],
    },
  },
  {
    name: "cos_session_events",
    description:
      "Read a COS session's events (GET /v1/sessions/{id}/events) and translate them into Antigravity-structured thoughts, toolCalls, messages, workers, timeline, and timelineMarkdown.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "COS session ID." },
        from: { type: "integer", description: "Start sequence number (cannot combine with before/after)." },
        before: { type: "integer", description: "Return events before this history position." },
        after: { type: "integer", description: "Return events after this history position." },
        limit: { type: "integer", description: "Max events to return (1-100, default 50)." },
        kinds: {
          type: "array",
          items: { type: "string" },
          description:
            "Optional event kind filter (progress, page_tool, note, tool_call, assistant_message, user_message, agent_message, chat_error, turn_start, turn_end, handoff, session_start, native_image).",
        },
        includeRaw: { type: "boolean", description: "Include raw event objects (default false)." },
      },
      required: ["sessionId"],
    },
  },
  {
    name: "cos_session_watch",
    description:
      "Stream live COS session events over SSE (GET /v1/sessions/{id}/events/stream), emitting MCP progress/logging notifications in real time and returning structured thoughts, toolCalls, messages, workers, timeline, and timelineMarkdown.",
    inputSchema: {
      type: "object",
      properties: {
        sessionId: { type: "string", description: "COS session ID to watch." },
        from: { type: "integer", description: "Starting sequence number (default 0, or current tail if fromTail is true)." },
        fromTail: { type: "boolean", description: "Start watching from the current end of the session instead of seq 0 (default false)." },
        kinds: {
          type: "array",
          items: { type: "string" },
          description: "Optional event kind filter.",
        },
        stopOnTurnEnd: { type: "boolean", description: "Stop streaming when turn_end or blocking chat_error arrives (default true)." },
        timeoutMs: { type: "integer", description: "Max wall-clock watch duration in ms (default 60000)." },
        idleTimeoutMs: { type: "integer", description: "Optional idle timeout in ms after the last event." },
        maxEvents: { type: "integer", description: "Max events to collect before returning (default 500)." },
        includeRaw: { type: "boolean", description: "Include raw event objects (default false)." },
      },
      required: ["sessionId"],
    },
  },
  {
    name: "cos_send",
    description:
      "Send a prompt into a new or existing Chat-on-Steroids ChatGPT session via POST /v1/inputs. Pass wait:true or stream:true to stream SSE events live (emitting MCP progress/log notifications) and return structured thoughts, toolCalls, messages, workers, and timelineMarkdown.",
    inputSchema: {
      type: "object",
      properties: {
        text: { type: "string", description: "Prompt text to send." },
        sessionId: { type: "string", description: "Existing COS session ID to continue (omit for a new chat)." },
        projectId: { type: "string", description: "Optional COS project ID for a new chat." },
        model: {
          type: "string",
          description:
            "Optional model slug (defaults to gpt-instant-fallback; pass 'default' to omit model/reasoningEffort overrides).",
        },
        reasoningEffort: {
          type: "string",
          description:
            "Optional reasoning effort (defaults to none for instant replies when model is not 'default').",
        },
        interrupt: { type: "boolean", description: "Allow interrupting an active turn in the target session." },
        id: { type: "string", description: "Optional idempotency UUID (auto-generated lowercase if omitted)." },
        wait: { type: "boolean", description: "Wait for the turn to complete via SSE and return translated thoughts, toolCalls, messages, and timeline (default false)." },
        stream: { type: "boolean", description: "Stream SSE events live with MCP progress/log notifications until turn end (implies wait)." },
        timeoutMs: { type: "integer", description: "Max wait/stream duration in ms (default 120000)." },
        kinds: { type: "array", items: { type: "string" }, description: "Optional event kinds to stream when waiting." },
        includeRaw: { type: "boolean", description: "Include raw events when wait/stream is true (default false)." },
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
        turnId: { type: "string", description: "Optional active turn ID (auto-resolved from session if omitted)." },
        inputId: { type: "string", description: "Optional input ID to cancel instead of stopping the session." },
        dismissUnconfirmed: { type: "boolean", description: "Optional flag when cancelling an unconfirmed input." },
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
        runId: { type: "string", description: "Optional multi-agent run ID." },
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
        ownerId: { type: "string", description: "Owner session ID (UUID)." },
        projectId: { type: "string", description: "Optional COS project ID for workspace roots." },
        runId: { type: "string", description: "Optional multi-agent run ID." },
        context: { type: "string", description: "Shared context given to all spawned workers." },
        workers: {
          type: "array",
          description: "List of worker definitions ({ label?, task } or { label?, prompt }).",
          items: { type: "object" },
        },
      },
      required: ["ownerId", "workers"],
    },
  },
  {
    name: "cos_workers_message",
    description: "Send a message to one or more spawned Chat-on-Steroids workers via POST /v1/workers/{ownerId}/message.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner session ID (UUID)." },
        runId: { type: "string", description: "Optional multi-agent run ID." },
        workerId: { type: "string", description: "Target worker ID (e.g. worker-1) when sending a single message." },
        text: { type: "string", description: "Message text when using workerId." },
        label: { type: "string", description: "Optional label when using workerId." },
        messages: {
          type: "array",
          description: "Batch of messages ({ to: 'worker-1', text, label? }).",
          items: { type: "object" },
        },
      },
      required: ["ownerId"],
    },
  },
  {
    name: "cos_workers_ack",
    description: "Acknowledge delivered worker reports via POST /v1/workers/{ownerId}/ack.",
    inputSchema: {
      type: "object",
      properties: {
        ownerId: { type: "string", description: "Owner session ID (UUID)." },
        runId: { type: "string", description: "Optional multi-agent run ID." },
        messageIds: { type: "array", items: { type: "string" }, description: "Report message IDs to acknowledge." },
        reportIds: { type: "array", items: { type: "string" }, description: "Alias for messageIds." },
      },
      required: ["ownerId"],
    },
  },
];

export async function handleCosToolCall(name, args = {}, ctx = {}) {
  const reqOpts = {
    ...(ctx.creds ? { creds: ctx.creds } : {}),
    ...(ctx.homeDir ? { homeDir: ctx.homeDir } : {}),
  };

  switch (name) {
    case "cos_launch":
      return launchCos({
        ...(ctx.homeDir ? { homeDir: ctx.homeDir } : {}),
        ...(ctx.appPath ? { appPath: ctx.appPath } : {}),
      });

    case "cos_status": {
      const [health, status, models] = await Promise.all([
        cosRequest("GET", "/v1/health", null, reqOpts),
        cosRequest("GET", "/v1/status", null, reqOpts),
        cosRequest("GET", "/v1/models", null, reqOpts).catch(() => null),
      ]);
      return { health, status, models };
    }

    case "cos_sessions_list": {
      const params = new URLSearchParams();
      const limit = args.limit ? Math.min(50, Math.max(1, Number(args.limit))) : null;
      if (limit) params.set("limit", String(limit));
      if (args.cursor) params.set("cursor", String(args.cursor));
      const qs = params.toString();
      const res = await cosRequest("GET", `/v1/sessions${qs ? `?${qs}` : ""}`, null, reqOpts);
      if (args.projectId && Array.isArray(res?.sessions)) {
        const pid = String(args.projectId);
        return { ...res, sessions: res.sessions.filter((s) => s.projectId === pid) };
      }
      return res;
    }

    case "cos_session_get": {
      const id = encodeURIComponent(String(args.sessionId || ""));
      const liveQs = args.live ? "?live=1" : "";
      const session = await cosRequest("GET", `/v1/sessions/${id}${liveQs}`, null, reqOpts);
      if (args.includeEvents === false) {
        return { session };
      }
      const evParams = new URLSearchParams();
      if (args.limit) evParams.set("limit", String(Math.min(100, Math.max(1, Number(args.limit)))));
      const evQs = evParams.toString();
      const eventsRes = await cosRequest("GET", `/v1/sessions/${id}/events${evQs ? `?${evQs}` : ""}`, null, reqOpts).catch(
        () => null
      );
      if (!eventsRes) return { session };
      const translated = translateCosEvents(eventsRes.events || [], { includeRaw: Boolean(args.includeRaw) });
      return {
        session,
        events: { total: eventsRes.total, nextFrom: eventsRes.nextFrom },
        ...translated,
      };
    }

    case "cos_session_events": {
      const sid = String(args.sessionId || "");
      const id = encodeURIComponent(sid);
      const params = new URLSearchParams();
      if (args.from !== undefined && args.from !== null) params.set("from", String(args.from));
      if (args.before !== undefined && args.before !== null) params.set("before", String(args.before));
      if (args.after !== undefined && args.after !== null) params.set("after", String(args.after));
      if (args.limit !== undefined && args.limit !== null) {
        params.set("limit", String(Math.min(100, Math.max(1, Number(args.limit)))));
      }
      const kindsCsv = parseKindsParam(args.kinds);
      if (kindsCsv) params.set("kinds", kindsCsv);
      const qs = params.toString();
      const res = await cosRequest("GET", `/v1/sessions/${id}/events${qs ? `?${qs}` : ""}`, null, reqOpts);
      const translated = translateCosEvents(res.events || [], { includeRaw: Boolean(args.includeRaw) });
      return {
        sessionId: sid,
        total: res.total,
        nextFrom: res.nextFrom,
        ...translated,
      };
    }

    case "cos_session_watch": {
      const sid = String(args.sessionId || "");
      let from = Number.isFinite(args.from) ? Math.max(0, Math.floor(args.from)) : 0;
      if (args.from === undefined && args.fromTail) {
        const tail = await cosRequest("GET", `/v1/sessions/${encodeURIComponent(sid)}/events?limit=1`, null, reqOpts).catch(
          () => null
        );
        if (tail && Number.isFinite(tail.nextFrom)) from = tail.nextFrom;
      }
      return streamCosSessionEvents(sid, {
        ...reqOpts,
        from,
        kinds: args.kinds,
        stopOnTurnEnd: args.stopOnTurnEnd !== false,
        timeoutMs: Number.isFinite(args.timeoutMs) ? args.timeoutMs : 60_000,
        idleTimeoutMs: Number.isFinite(args.idleTimeoutMs) ? args.idleTimeoutMs : 0,
        maxEvents: Number.isFinite(args.maxEvents) ? args.maxEvents : 500,
        includeRaw: Boolean(args.includeRaw),
        emitProgress: ctx.emitProgress,
        emitLog: ctx.emitLog,
      });
    }

    case "cos_send": {
      const inputId = String(args.id || crypto.randomUUID()).toLowerCase();
      const model = args.model ? String(args.model) : DEFAULT_COS_MODEL;
      const reasoningEffort = args.reasoningEffort
        ? String(args.reasoningEffort)
        : DEFAULT_COS_REASONING_EFFORT;
      const payload = {
        id: inputId,
        text: String(args.text || ""),
        ...(args.sessionId ? { sessionId: String(args.sessionId) } : {}),
        ...(args.projectId ? { projectId: String(args.projectId) } : {}),
        ...(args.interrupt === true ? { interrupt: true } : {}),
        ...(model && model !== "default" ? { model, reasoningEffort } : {}),
      };

      const shouldWait = Boolean(args.wait || args.stream);
      let baselineFrom = 0;
      if (shouldWait && payload.sessionId) {
        const tail = await cosRequest(
          "GET",
          `/v1/sessions/${encodeURIComponent(payload.sessionId)}/events?limit=1`,
          null,
          reqOpts
        ).catch(() => null);
        if (tail && Number.isFinite(tail.nextFrom)) baselineFrom = tail.nextFrom;
      }

      const sent = await cosRequest("POST", "/v1/inputs", payload, reqOpts);
      if (!shouldWait) return sent;

      const targetSessionId =
        payload.sessionId || sent?.input?.deliveredSessionId || sent?.input?.sessionId || inputId;

      if (typeof ctx.emitProgress === "function") {
        ctx.emitProgress(0, undefined, `Sent prompt to COS session ${targetSessionId}; streaming events...`);
      }

      const streamed = await streamCosSessionEvents(targetSessionId, {
        ...reqOpts,
        from: baselineFrom,
        kinds: args.kinds,
        stopOnTurnEnd: true,
        waitForSession: !payload.sessionId,
        inputId,
        timeoutMs: Number.isFinite(args.timeoutMs) ? args.timeoutMs : 120_000,
        includeRaw: Boolean(args.includeRaw),
        emitProgress: ctx.emitProgress,
        emitLog: ctx.emitLog,
      });

      return {
        input: sent?.input || sent,
        ...streamed,
      };
    }

    case "cos_stop": {
      if (args.inputId) {
        const cancelPayload = args.dismissUnconfirmed ? { dismissUnconfirmed: true } : {};
        return cosRequest("POST", `/v1/inputs/${encodeURIComponent(String(args.inputId))}/cancel`, cancelPayload, reqOpts);
      }
      if (!args.sessionId) throw new Error("Provide sessionId or inputId");
      const sid = encodeURIComponent(String(args.sessionId));
      let turnId = args.turnId ? String(args.turnId) : "";
      if (!turnId) {
        const detail = await cosRequest("GET", `/v1/sessions/${sid}`, null, reqOpts).catch(() => null);
        turnId = detail?.session?.activeTurnId || "";
      }
      if (!turnId) {
        throw new Error("No activeTurnId found for session; pass turnId explicitly if a turn is running.");
      }
      return cosRequest("POST", `/v1/sessions/${sid}/stop`, { turnId }, reqOpts);
    }

    case "cos_agents_list":
      return cosRequest("GET", "/v1/agents", null, reqOpts);

    case "cos_workers_list": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      const qs = args.runId ? `?runId=${encodeURIComponent(String(args.runId))}` : "";
      const workers = await cosRequest("GET", `/v1/workers/${owner}${qs}`, null, reqOpts);
      const reports =
        args.includeReports === false
          ? null
          : await cosRequest("GET", `/v1/workers/${owner}/reports${qs}`, null, reqOpts).catch(() => null);
      return { workers, ...(reports ? { reports } : {}) };
    }

    case "cos_workers_spawn": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      const normalizedWorkers = (Array.isArray(args.workers) ? args.workers : []).map((w) => {
        const task = String(w?.task ?? w?.prompt ?? "").trim();
        const label = w?.label ? String(w.label).trim() : undefined;
        return { ...(label ? { label } : {}), task };
      });
      const payload = {
        workers: normalizedWorkers,
        ...(args.projectId ? { projectId: String(args.projectId) } : {}),
        ...(args.runId ? { runId: String(args.runId) } : {}),
        ...(args.context ? { context: String(args.context) } : {}),
      };
      return cosRequest("POST", `/v1/workers/${owner}/spawn`, payload, reqOpts);
    }

    case "cos_workers_message": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      let messages;
      if (Array.isArray(args.messages) && args.messages.length > 0) {
        messages = args.messages.map((m) => ({
          to: String(m.to || m.workerId || ""),
          text: String(m.text || ""),
          ...(m.label ? { label: String(m.label) } : {}),
        }));
      } else {
        messages = [
          {
            to: String(args.workerId || ""),
            text: String(args.text || ""),
            ...(args.label ? { label: String(args.label) } : {}),
          },
        ];
      }
      const payload = {
        ...(args.runId ? { runId: String(args.runId) } : {}),
        messages,
      };
      return cosRequest("POST", `/v1/workers/${owner}/message`, payload, reqOpts);
    }

    case "cos_workers_ack": {
      const owner = encodeURIComponent(String(args.ownerId || ""));
      const ids = Array.isArray(args.messageIds)
        ? args.messageIds
        : Array.isArray(args.reportIds)
          ? args.reportIds
          : [];
      const payload = {
        ...(args.runId ? { runId: String(args.runId) } : {}),
        messageIds: ids.map(String),
      };
      return cosRequest("POST", `/v1/workers/${owner}/ack`, payload, reqOpts);
    }

    default:
      throw new Error(`Unknown tool: ${name}`);
  }
}

export async function handleRpcMessage(req, state = {}) {
  const id = req?.id;
  const isNotification = id === undefined || id === null;
  const sendNotification = typeof state.sendNotification === "function" ? state.sendNotification : () => {};

  if (req?.method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: {
        protocolVersion: PROTOCOL_VERSION,
        capabilities: { tools: {}, logging: {} },
        serverInfo: SERVER_INFO,
      },
    };
  }
  if (req?.method === "notifications/initialized" || isNotification) {
    return null;
  }
  if (req?.method === "ping") {
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (req?.method === "logging/setLevel") {
    const level = String(req?.params?.level || "info").toLowerCase();
    if (level in LOG_LEVEL_RANK) {
      state.minLogLevel = level;
    }
    return { jsonrpc: "2.0", id, result: {} };
  }
  if (req?.method === "tools/list") {
    return { jsonrpc: "2.0", id, result: { tools: COS_TOOLS } };
  }
  if (req?.method === "tools/call") {
    const toolName = req.params?.name;
    const toolArgs = req.params?.arguments || {};
    const progressToken = req.params?._meta?.progressToken;

    const emitProgress = (progress, total, message) => {
      if (progressToken === undefined || progressToken === null) return;
      sendNotification({
        jsonrpc: "2.0",
        method: "notifications/progress",
        params: {
          progressToken,
          progress,
          ...(total !== undefined ? { total } : {}),
          ...(message ? { message } : {}),
        },
      });
    };

    const emitLog = (level, data) => {
      const normalized = level in LOG_LEVEL_RANK ? level : "info";
      const minLevel = state.minLogLevel && state.minLogLevel in LOG_LEVEL_RANK ? state.minLogLevel : "info";
      if (LOG_LEVEL_RANK[normalized] < LOG_LEVEL_RANK[minLevel]) return;
      sendNotification({
        jsonrpc: "2.0",
        method: "notifications/message",
        params: {
          level: normalized,
          logger: "chat-on-steroids",
          data,
        },
      });
    };

    try {
      const data = await handleCosToolCall(toolName, toolArgs, {
        ...(state.creds ? { creds: state.creds } : {}),
        ...(state.homeDir ? { homeDir: state.homeDir } : {}),
        ...(state.appPath ? { appPath: state.appPath } : {}),
        emitProgress,
        emitLog,
      });
      const content = [{ type: "text", text: JSON.stringify(data, null, 2) }];
      if (data && typeof data.timelineMarkdown === "string" && data.timelineMarkdown.trim()) {
        content.push({ type: "text", text: data.timelineMarkdown });
      }
      return {
        jsonrpc: "2.0",
        id,
        result: { content },
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: {
          isError: true,
          content: [{ type: "text", text: String(err?.message || err) }],
        },
      };
    }
  }
  return {
    jsonrpc: "2.0",
    id,
    error: { code: -32601, message: `Method not found: ${req?.method}` },
  };
}

function sendJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

export function startMcpStdioServer() {
  const state = {
    minLogLevel: "info",
    sendNotification: (note) => sendJsonRpc(note),
  };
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
    const id = req?.id;
    const isNotification = id === undefined || id === null;
    try {
      const response = await handleRpcMessage(req, state);
      if (response) sendJsonRpc(response);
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
