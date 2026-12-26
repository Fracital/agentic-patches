// COS dispatch for the agent-mail responder.
//
// The shared auditor helper (tools/cos-github-auditor.mjs) is built for audit
// runs: it wants a JSON verdict, it drops to the "default" model when the
// model picker reports an error, and it does not tolerate the 429 that COS
// returns when the events endpoint is polled faster than its rate limit.
// The responder needs plain assistant prose, the model it asked for, and
// patience with that rate limit, so it has its own dispatch here.
//
// Two COS facts this file works around, both measured on this box:
//   * GET /v1/models answers 429 rate_limited while the extension is busy.
//     The extension's model picker then has nothing readable and the run
//     fails with "the picker showed nothing readable". So the model list is
//     fetched first, with backoff, and the requested model is checked against
//     it before any input is posted.
//   * GET /v1/sessions/{id}/events is rate limited the same way. The session
//     directory on disk holds the same assistant messages, so the reply is
//     read from there first and the API is only the fallback.
//
// A dispatch that cannot read the assistant text returns ok:false. The caller
// then sends nothing.

import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  readCosControlApiCreds,
  cosRequest,
} from "../patches/cos-mcp/server.mjs";

const DEFAULT_TIMEOUT_MS = 180_000;
const DEFAULT_POLL_INTERVAL_MS = 3000;
const SESSIONS_DIR = path.join(os.homedir(), ".config", "chat-on-steroids", "sessions");

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sanitize(text) {
  return String(text ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/[\u2013\u2014]/g, "-");
}

async function getWithBackoff(path, { creds, attempts = 12, timeoutMs = 15_000, backoffMs = 2500 } = {}) {
  let lastError = null;
  for (let i = 0; i < attempts; i += 1) {
    try {
      return await cosRequest("GET", path, null, { creds, timeoutMs });
    } catch (err) {
      lastError = err;
      const text = String(err?.message || err);
      if (!/rate_limited|429/.test(text)) throw err;
      await sleep(Math.min(backoffMs * (i + 1), 12000));
    }
  }
  throw lastError || new Error(`GET ${path} failed`);
}

// ---------------------------------------------------------- model picker ---

export async function ensureModelAvailable({ model, reasoningEffort, creds }) {
  if (!model || model === "default") {
    return { ok: true, available: true, models: [] };
  }
  let payload;
  try {
    payload = await getWithBackoff("/v1/models", { creds, attempts: 20, backoffMs: 4000 });
  } catch (err) {
    return {
      ok: false,
      available: false,
      error: `the model list could not be read: ${sanitize(String(err?.message || err))}`,
    };
  }
  const models = Array.isArray(payload?.models) ? payload.models : [];
  const entry = models.find((m) => String(m?.id || "").toLowerCase() === String(model).toLowerCase());
  if (!entry) {
    return {
      ok: false,
      available: false,
      error: `the model ${model} is not offered by COS (available: ${models
        .map((m) => m?.id)
        .join(", ")})`,
    };
  }
  const efforts = Array.isArray(entry.efforts) ? entry.efforts : [];
  if (reasoningEffort && reasoningEffort !== "default" && efforts.length && !efforts.includes(reasoningEffort)) {
    return {
      ok: false,
      available: false,
      error: `the model ${model} does not offer the reasoning effort ${reasoningEffort} (offered: ${efforts.join(", ")})`,
    };
  }
  return { ok: true, available: true, models, label: entry.label };
}

// ------------------------------------------------------------ reply read ---

export function readAnswerFromDisk(sessionId) {
  const dir = path.join(SESSIONS_DIR, sessionId);
  const msgsDir = path.join(dir, "messages");
  if (fs.existsSync(msgsDir)) {
    let answer = "";
    const files = fs
      .readdirSync(msgsDir)
      .filter((name) => name.endsWith(".json"))
      .map((name) => {
        try {
          return JSON.parse(fs.readFileSync(path.join(msgsDir, name), "utf8"));
        } catch {
          return null;
        }
      })
      .filter(Boolean)
      .sort((a, b) => Number(a.time || 0) - Number(b.time || 0));
    for (const msg of files) {
      if (String(msg.kind || "") !== "assistant_message") continue;
      const text = msg?.message?.text;
      if (typeof text === "string" && text.trim()) answer = text.trim();
    }
    if (answer) return answer;
  }
  const metaFile = path.join(dir, "meta.json");
  if (fs.existsSync(metaFile)) {
    try {
      const meta = JSON.parse(fs.readFileSync(metaFile, "utf8"));
      const line = String(meta.lastAnswerLine || "").trim();
      if (line) return line;
    } catch {}
  }
  return "";
}

export function extractAssistantText(events = []) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (!ev || typeof ev !== "object") continue;
    const kind = String(ev.kind || ev.role || ev.type || "").toLowerCase();
    const text =
      (typeof ev.text === "string" && ev.text) ||
      (typeof ev.message?.text === "string" && ev.message.text) ||
      (typeof ev.content === "string" && ev.content) ||
      "";
    if (!String(text).trim()) continue;
    if (kind.includes("assistant") || kind === "message" || kind === "response") {
      return String(text).trim();
    }
  }
  return "";
}

// -------------------------------------------------------------- dispatch ---

export async function dispatchReply(
  prompt,
  {
    model = process.env.AGENT_MAIL_MODEL || "gpt-6-2",
    reasoningEffort = process.env.AGENT_MAIL_REASONING_EFFORT || "none",
    timeoutMs = DEFAULT_TIMEOUT_MS,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    creds = null,
    request = cosRequest,
  } = {}
) {
  let apiCreds = creds;
  if (!apiCreds) {
    try {
      apiCreds = readCosControlApiCreds();
    } catch (err) {
      return { ok: false, error: `cos credentials unavailable: ${sanitize(String(err?.message || err))}` };
    }
  }
  if (!apiCreds) {
    return { ok: false, error: "cos credentials unavailable" };
  }

  const modelCheck = await ensureModelAvailable({ model, reasoningEffort, creds: apiCreds });
  if (!modelCheck.ok) {
    return { ok: false, error: modelCheck.error, stage: "model-picker" };
  }

  const inputId = crypto.randomUUID();
  const body = { id: inputId, text: String(prompt) };
  if (model && model !== "default") body.model = model;
  if (reasoningEffort && reasoningEffort !== "default") body.reasoningEffort = reasoningEffort;

  let sent;
  try {
    sent = await request("POST", "/v1/inputs", body, { creds: apiCreds, timeoutMs: 20_000 });
  } catch (err) {
    return { ok: false, error: sanitize(String(err?.message || err)), stage: "post", inputId };
  }

  const sessionId = sent?.input?.sessionId || sent?.sessionId || inputId;
  const deadline = Date.now() + timeoutMs;
  let lastState = "";
  let assistant = "";

  while (Date.now() < deadline) {
    await sleep(pollIntervalMs);
    try {
      const list = await getWithBackoff("/v1/inputs?limit=25", { creds: apiCreds, attempts: 4 });
      const row = (list?.inputs || []).find((r) => r && r.id === inputId);
      if (row) {
        const state = String(row.state || "");
        if (state && state !== lastState) {
          lastState = state;
          if (state === "failed" || state === "cancelled") {
            return {
              ok: false,
              error: sanitize(row.error || `input ${state}`),
              stage: "input-state",
              inputId,
              sessionId,
            };
          }
        }
      }
    } catch {
      // The inputs list is a convenience; the session directory is the source.
    }

    assistant = readAnswerFromDisk(sessionId);
    if (assistant) break;

    try {
      const ev = await getWithBackoff(
        `/v1/sessions/${encodeURIComponent(sessionId)}/events?limit=80`,
        { creds: apiCreds, attempts: 3, backoffMs: 4000 }
      );
      const text = extractAssistantText(ev?.events || ev?.messages || []);
      if (text) {
        assistant = text;
        break;
      }
    } catch {
      // Rate limited; the next poll tries again.
    }
  }

  if (!assistant) {
    return {
      ok: false,
      error: `no assistant text within ${timeoutMs}ms (input ${inputId.slice(0, 8)}, session ${sessionId.slice(0, 8)})`,
      stage: "no-response",
      inputId,
      sessionId,
    };
  }
  return {
    ok: true,
    inputId,
    sessionId,
    model,
    effort: reasoningEffort,
    modelLabel: modelCheck.label
      ? `${modelCheck.label} (${reasoningEffort === "none" ? "instant" : reasoningEffort})`
      : undefined,
    responseText: assistant,
  };
}
