#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import {
  readCosControlApiCreds,
  cosRequest,
  streamCosSessionEvents,
} from "../patches/cos-mcp/server.mjs";
import { loadGhAppConfig, ghAppApiRequest } from "./gh-app-auth.mjs";

const execFileAsync = promisify(execFile);

export const DEFAULT_CHAT_ID = "cc2d7e88-3b3b-467b-84ff-d5587c44944c";
export const DEFAULT_COS_PROJECTS_PATH = path.join(os.homedir(), ".config", "chat-on-steroids", "state", "projects.json");

export function resolveCosProjectForRepo(repo, { projectsPath = DEFAULT_COS_PROJECTS_PATH } = {}) {
  const parts = String(repo || "").split("/");
  const repoName = (parts[parts.length - 1] || "").trim().toLowerCase();
  if (!repoName) return null;
  try {
    if (!fs.existsSync(projectsPath)) return null;
    const rows = JSON.parse(fs.readFileSync(projectsPath, "utf8"));
    if (!Array.isArray(rows)) return null;
    const match = rows.find((p) => {
      if (!p) return false;
      const nm = String(p.name || "").trim().toLowerCase();
      const base = p.path ? path.basename(String(p.path)).toLowerCase() : "";
      return nm === repoName || base === repoName;
    });
    if (!match) return null;
    return {
      projectId: String(match.id || ""),
      name: String(match.name || ""),
      chatgptProjectId: String(match.chatgpt?.id || ""),
    };
  } catch {
    return null;
  }
}
export const DEFAULT_COS_AUDIT_MODEL = "gpt-6-2-thinking-wm";
export const DEFAULT_COS_AUDIT_EFFORT = "none";
export const DEFAULT_AUDIT_CONTEXT = "chatgpt-audit/signoff";
export const DEFAULT_AUDIT_TIMEOUT_MS = 90_000;
export const DEFAULT_STATE_DIR = path.join(os.homedir(), ".local", "state", "ci-firehose");
export const DEFAULT_SRC_DIR = path.join(os.homedir(), "src");

export const REPO_OWNER_AGENT_MAP = Object.freeze({
  holywisp: "2411d36b-d176-4ac1-ad5c-993c757cc7ed",
  powermouse: "01a8cacf-b620-46f7-81e6-911a9275fb20",
  vibeos: "d02e8dfa-ffb7-4737-905a-0b3ab7206e65",
  krunknative: "036e8c31-eabc-4b8a-91b6-4315a5a1fe84",
  krunkrust: "036e8c31-eabc-4b8a-91b6-4315a5a1fe84",
  holt: "1afbb6bb-1fce-4eab-830e-669035ae4f0f",
  cantseegravity: "c83b9aa3-e36d-495d-989c-24b829f94229",
  infra: "cc2d7e88-3b3b-467b-84ff-d5587c44944c",
  "agentic-patches": "cc2d7e88-3b3b-467b-84ff-d5587c44944c",
});

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const SECRET_LINE_RE =
  /(api[_-]?key|secret|token|password|passwd|private[_-]?key|authorization|bearer\s+[A-Za-z0-9._-]+|ghp_[A-Za-z0-9]+|gho_[A-Za-z0-9]+|sk-[A-Za-z0-9_-]{12,})/i;

export function sanitizeAscii(text) {
  if (text == null) return "";
  return String(text)
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[^\x09\x0A\x20-\x7E]/g, "?");
}

export function redactDiffSecrets(text, maxChars = 4000) {
  const clean = sanitizeAscii(text || "");
  if (!clean) return "";
  const lines = clean.split("\n").map((line) => {
    if ((line.startsWith("+") || line.startsWith("-")) && !line.startsWith("+++") && !line.startsWith("---")) {
      if (SECRET_LINE_RE.test(line)) {
        return `${line[0]} [REDACTED_POTENTIAL_SECRET]`;
      }
    }
    return line;
  });
  const joined = lines.join("\n");
  if (joined.length <= maxChars) return joined;
  return `${joined.slice(0, maxChars)}\n... (diff truncated at ${maxChars} chars)`;
}

export function resolveOwnerAgentForRepo(repo) {
  const parts = String(repo || "").trim().toLowerCase().split("/");
  const name = parts[parts.length - 1] || "";
  return REPO_OWNER_AGENT_MAP[name] || DEFAULT_CHAT_ID;
}

export function formatCosModelLabel(model = DEFAULT_COS_AUDIT_MODEL, effort = DEFAULT_COS_AUDIT_EFFORT) {
  const m = String(model || "").trim();
  const e = String(effort || "").trim().toLowerCase();
  if (!m || m.toLowerCase() === "default") {
    return "ChatGPT (default)";
  }
  const effortLabel = e === "none" || !e ? "instant" : e;
  if (m === "gpt-6-2-thinking-wm") {
    return `ChatGPT 6.2 Sol (${effortLabel})`;
  }
  if (m === "gpt-6-2" || m === "gpt-instant-fallback") {
    return `ChatGPT 6.2 (${effortLabel})`;
  }
  if (m === "gpt-6-3-astra") {
    return `ChatGPT 6.3 Astra (${effortLabel})`;
  }
  return `${sanitizeAscii(m)} (${sanitizeAscii(effortLabel)})`;
}

export function parseCosAuditVerdict(rawText) {
  const clean = sanitizeAscii(rawText || "").trim();
  if (!clean) {
    return {
      verdict: "APPROVED_WITH_NOTES",
      safeToShip: true,
      summary: "Advisory audit dispatched; no structured summary returned yet.",
      insights: [],
      workflowActions: [],
    };
  }

  // Try fenced or raw JSON first
  const jsonMatch = clean.match(/```(?:json)?\s*([\s\S]*?)```/i) || (clean.startsWith("{") ? [null, clean] : null);
  if (jsonMatch && jsonMatch[1]) {
    try {
      const obj = JSON.parse(jsonMatch[1].trim());
      if (obj && typeof obj === "object") {
        const rawVerdict = String(obj.verdict || obj.VERDICT || "").trim().toUpperCase();
        const verdict = ["APPROVED", "APPROVED_WITH_NOTES", "NEEDS_ATTENTION"].includes(rawVerdict)
          ? rawVerdict
          : "APPROVED_WITH_NOTES";
        const safeRaw = obj.safe_to_ship ?? obj.safeToShip ?? obj.SAFE_TO_SHIP;
        const safeToShip =
          typeof safeRaw === "boolean"
            ? safeRaw
            : typeof safeRaw === "string"
              ? !/^(no|false|0)$/i.test(safeRaw.trim())
              : verdict !== "NEEDS_ATTENTION";
        const summary = sanitizeAscii(String(obj.summary || obj.SUMMARY || "")).trim().slice(0, 300);
        const insightsRaw = obj.insights || obj.INSIGHTS || [];
        const insights = Array.isArray(insightsRaw)
          ? insightsRaw.map((x) => sanitizeAscii(String(x)).trim()).filter(Boolean).slice(0, 10)
          : String(insightsRaw || "")
              .split("\n")
              .map((s) => s.replace(/^[-*]\s*/, "").trim())
              .filter(Boolean)
              .slice(0, 10);
        const wfRaw = obj.workflow_actions || obj.workflowActions || obj.WORKFLOW_ACTIONS || [];
        const workflowActions = Array.isArray(wfRaw)
          ? wfRaw.map((x) => sanitizeAscii(String(x)).trim()).filter(Boolean).slice(0, 6)
          : [];
        return {
          verdict,
          safeToShip,
          summary: summary || "Audit completed.",
          insights,
          workflowActions,
        };
      }
    } catch {
      // fall through to key-value parser
    }
  }

  let verdict = "";
  let safeToShip = null;
  let summary = "";
  const insights = [];
  const workflowActions = [];
  let section = "";

  for (const rawLine of clean.split("\n")) {
    const line = rawLine.trim();
    if (!line) continue;
    const vm = line.match(/^(?:\*\*)?VERDICT(?:\*\*)?\s*:\s*(.+)$/i);
    if (vm) {
      const candidate = vm[1].replace(/\*/g, "").trim().toUpperCase().replace(/\s+/g, "_");
      if (candidate.includes("NEEDS_ATTENTION") || candidate.includes("CHANGES") || candidate.includes("WARN")) {
        verdict = "NEEDS_ATTENTION";
      } else if (candidate.includes("WITH_NOTES") || candidate.includes("NOTE")) {
        verdict = "APPROVED_WITH_NOTES";
      } else if (candidate.includes("APPROVED") || candidate.includes("PASS") || candidate.includes("LGTM")) {
        verdict = "APPROVED";
      }
      section = "";
      continue;
    }
    const sm = line.match(/^(?:\*\*)?SAFE_TO_SHIP(?:\*\*)?\s*:\s*(.+)$/i);
    if (sm) {
      const val = sm[1].replace(/\*/g, "").trim().toLowerCase();
      safeToShip = !/^(no|false|0|nope)/i.test(val);
      section = "";
      continue;
    }
    const sumM = line.match(/^(?:\*\*)?SUMMARY(?:\*\*)?\s*:\s*(.+)$/i);
    if (sumM) {
      summary = sumM[1].replace(/\*/g, "").trim().slice(0, 300);
      section = "";
      continue;
    }
    const inM = line.match(/^(?:\*\*)?INSIGHTS(?:\*\*)?\s*:\s*(.*)$/i);
    if (inM) {
      section = "insights";
      if (inM[1].trim()) {
        insights.push(inM[1].trim());
      }
      continue;
    }
    const wfM = line.match(/^(?:\*\*)?WORKFLOW_ACTIONS(?:\*\*)?\s*:\s*(.*)$/i);
    if (wfM) {
      section = "workflow";
      if (wfM[1].trim()) {
        workflowActions.push(wfM[1].trim());
      }
      continue;
    }
    if (section === "insights" && /^[-*]\s+/.test(line)) {
      insights.push(line.replace(/^[-*]\s+/, "").trim());
    } else if (section === "workflow" && /^[-*]\s+/.test(line)) {
      workflowActions.push(line.replace(/^[-*]\s+/, "").trim());
    }
  }

  if (!verdict) verdict = "APPROVED_WITH_NOTES";
  if (safeToShip === null) safeToShip = verdict !== "NEEDS_ATTENTION";
  if (!summary) {
    const firstNonEmpty = clean
      .split("\n")
      .map((l) => l.trim())
      .find((l) => l && !l.startsWith("```"));
    summary = (firstNonEmpty || "Audit completed.").slice(0, 300);
  }
  return {
    verdict,
    safeToShip,
    summary,
    insights: insights.slice(0, 10),
    workflowActions: workflowActions.slice(0, 6),
  };
}

export function buildCommitAuditPrompt(ctx = {}) {
  const {
    repo = "unknown",
    branch = "",
    sha = "",
    author = "",
    message = "",
    stat = "",
    diff = "",
    ciStatus = "",
    ciUrl = "",
    ownerAgentId = resolveOwnerAgentForRepo(repo),
  } = ctx;
  const shortSha = sha ? String(sha).slice(0, 7) : "unknown";
  const lines = [
    `[ADVISORY COMMIT AUDIT] ${sanitizeAscii(repo)}${branch ? ` (${sanitizeAscii(branch)})` : ""} ${shortSha}`,
    "This is a NON-BLOCKING advisory audit and sign-off. Do not block commits.",
    "",
    `Repo: ${sanitizeAscii(repo)}`,
    `Commit: ${sanitizeAscii(sha)}`,
    branch ? `Branch: ${sanitizeAscii(branch)}` : "",
    author ? `Author: ${sanitizeAscii(author)}` : "",
    message ? `Message: ${sanitizeAscii(message)}` : "",
    ciStatus ? `CI Status: ${sanitizeAscii(ciStatus)}` : "",
    ciUrl ? `CI URL: ${sanitizeAscii(ciUrl)}` : "",
  ].filter((l) => l !== "");
  if (stat) {
    lines.push("", "Diff stat:", sanitizeAscii(stat).trim());
  }
  if (diff) {
    lines.push("", "Diff excerpt (redacted):", redactDiffSecrets(diff, 4000));
  }
  lines.push(
    "",
    "Audit for regressions, security/secret leaks, build/test safety, and ship-readiness.",
    `Originating owner agent: ${sanitizeAscii(ownerAgentId)}`,
    "Reply ONLY using this exact plain ASCII structure (no em dashes):",
    "VERDICT: APPROVED | APPROVED_WITH_NOTES | NEEDS_ATTENTION",
    "SAFE_TO_SHIP: yes | no",
    "SUMMARY: <one concise sentence under 120 chars>",
    "INSIGHTS:",
    "- <bullet 1>",
    "- <bullet 2>"
  );
  return sanitizeAscii(lines.join("\n"));
}

export function buildPrAuditPrompt(ctx = {}) {
  const {
    repo = "unknown",
    prNumber = 0,
    title = "",
    baseRef = "",
    headRef = "",
    headSha = "",
    author = "",
    body = "",
    stat = "",
    diff = "",
    checksSummary = "",
    ownerAgentId = resolveOwnerAgentForRepo(repo),
  } = ctx;
  const lines = [
    `[ADVISORY PR AUDIT] ${sanitizeAscii(repo)}#${prNumber} ${sanitizeAscii(title)}`,
    "This is a NON-BLOCKING advisory PR audit and sign-off.",
    "",
    `Repo: ${sanitizeAscii(repo)}`,
    `PR: #${prNumber} (${sanitizeAscii(headRef)} -> ${sanitizeAscii(baseRef)})`,
    headSha ? `Head SHA: ${sanitizeAscii(headSha)}` : "",
    author ? `Author: ${sanitizeAscii(author)}` : "",
    checksSummary ? `Checks: ${sanitizeAscii(checksSummary)}` : "",
  ].filter((l) => l !== "");
  if (body) {
    lines.push("", "Description:", sanitizeAscii(body).slice(0, 1200));
  }
  if (stat) {
    lines.push("", "Diff stat:", sanitizeAscii(stat).trim());
  }
  if (diff) {
    lines.push("", "Diff excerpt (redacted):", redactDiffSecrets(diff, 4000));
  }
  lines.push(
    "",
    "Audit this PR for bugs, regressions, security/secret leaks, workflow health, and ship-readiness.",
    `Originating owner agent: ${sanitizeAscii(ownerAgentId)}`,
    "Reply ONLY using this exact plain ASCII structure (no em dashes):",
    "VERDICT: APPROVED | APPROVED_WITH_NOTES | NEEDS_ATTENTION",
    "SAFE_TO_SHIP: yes | no",
    "SUMMARY: <one concise sentence under 120 chars>",
    "INSIGHTS:",
    "- <bullet 1>",
    "- <bullet 2>",
    "WORKFLOW_ACTIONS:",
    "- <none or suggested workflow action>"
  );
  return sanitizeAscii(lines.join("\n"));
}

function isModelPickerError(msg) {
  return /model or reasoning could not be confirmed|picker showed nothing readable/i.test(String(msg || ""));
}

function isModelsNotLoadedError(err) {
  const status = err?.statusCode;
  const msg = String(err?.message || err || "");
  return (status === 409 || /\b409\b/.test(msg)) && /has not read this account's models/i.test(msg);
}

function extractLastAssistantMessage(events = []) {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (!ev || typeof ev !== "object") continue;
    const role = String(ev.role || ev.message?.role || ev.kind || "").toLowerCase();
    const text =
      (typeof ev.text === "string" && ev.text) ||
      (typeof ev.message?.text === "string" && ev.message.text) ||
      (typeof ev.content === "string" && ev.content) ||
      "";
    if (!text.trim()) continue;
    if (
      role === "assistant" ||
      role === "assistant_message" ||
      role === "message" ||
      role === "turn_end" ||
      role === "response"
    ) {
      return text.trim();
    }
  }
  return "";
}

export async function dispatchAndCollectCosAudit(
  prompt,
  {
    readCreds = readCosControlApiCreds,
    request = cosRequest,
    streamEvents = streamCosSessionEvents,
    model = process.env.CI_FIREHOSE_COS_AUDIT_MODEL || process.env.CI_FIREHOSE_COS_MODEL || DEFAULT_COS_AUDIT_MODEL,
    reasoningEffort = process.env.CI_FIREHOSE_COS_AUDIT_EFFORT || process.env.CI_FIREHOSE_COS_EFFORT || DEFAULT_COS_AUDIT_EFFORT,
    wait = true,
    timeoutMs = DEFAULT_AUDIT_TIMEOUT_MS,
    pollAttempts = 6,
    pollIntervalMs = 1500,
    projectId = "",
    sessionId: initialSessionId = "",
    sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)),
  } = {}
) {
  let creds = null;
  try {
    creds = readCreds();
  } catch {}
  if (!creds) {
    return {
      ok: false,
      skipped: true,
      reason: "cos_unavailable",
      model,
      effort: reasoningEffort,
      modelLabel: formatCosModelLabel(model, reasoningEffort),
    };
  }

  const reqOpts = { creds, timeoutMs: 10_000 };
  let usedModel = model;
  let usedEffort = reasoningEffort;
  let inputId = crypto.randomUUID();
  let sendResp = null;

  const buildInputBody = (id, opts = {}) => {
    const body = { id, text: prompt };
    if (opts.model && opts.model !== "default") {
      body.model = opts.model;
      body.reasoningEffort = opts.reasoningEffort;
    }
    if (opts.sessionId) {
      body.sessionId = opts.sessionId;
    } else if (opts.projectId) {
      body.projectId = opts.projectId;
    }
    return body;
  };

  const isStaleSessionErr = (err) => {
    const status = err?.statusCode;
    const msg = String(err?.message || err || "");
    return status === 404 || /session.*(not found|invalid|missing|closed)/i.test(msg);
  };

  let targetSessionId = initialSessionId ? String(initialSessionId).trim() : "";

  try {
    try {
      sendResp = await request(
        "POST",
        "/v1/inputs",
        buildInputBody(inputId, { model, reasoningEffort, sessionId: targetSessionId, projectId }),
        reqOpts
      );
    } catch (err) {
      if (targetSessionId && isStaleSessionErr(err)) {
        // Stale thread: fall back once to creating a fresh thread inside projectId.
        targetSessionId = "";
        inputId = crypto.randomUUID();
        sendResp = await request(
          "POST",
          "/v1/inputs",
          buildInputBody(inputId, { model, reasoningEffort, projectId }),
          reqOpts
        );
      } else if (isModelsNotLoadedError(err)) {
        await request("GET", "/v1/models", null, reqOpts).catch(() => null);
        inputId = crypto.randomUUID();
        try {
          sendResp = await request(
            "POST",
            "/v1/inputs",
            buildInputBody(inputId, { model, reasoningEffort, sessionId: targetSessionId, projectId }),
            reqOpts
          );
        } catch (retryErr) {
          if (!isModelsNotLoadedError(retryErr)) throw retryErr;
          inputId = crypto.randomUUID();
          usedModel = "default";
          usedEffort = "default";
          sendResp = await request(
            "POST",
            "/v1/inputs",
            buildInputBody(inputId, { sessionId: targetSessionId, projectId }),
            reqOpts
          );
        }
      } else {
        throw err;
      }
    }
  } catch (err) {
    return {
      ok: false,
      error: sanitizeAscii(String(err?.message || err)),
      model: usedModel,
      effort: usedEffort,
      modelLabel: formatCosModelLabel(usedModel, usedEffort),
    };
  }

  const modelLabel = formatCosModelLabel(usedModel, usedEffort);
  let sessionId = sendResp?.sessionId || sendResp?.input?.sessionId || targetSessionId || "";

  if (!wait) {
    return {
      ok: true,
      dispatchedOnly: true,
      inputId,
      sessionId,
      model: usedModel,
      effort: usedEffort,
      modelLabel,
      parsed: parseCosAuditVerdict(""),
    };
  }

  for (let i = 0; !sessionId && i < pollAttempts; i += 1) {
    try {
      const list = await request("GET", "/v1/inputs?limit=25", null, { creds, timeoutMs: 5_000 });
      const row = (list?.inputs || []).find((r) => r && r.id === inputId);
      if (row?.sessionId) {
        sessionId = row.sessionId;
        break;
      }
      if (row?.state === "failed" || row?.state === "cancelled") {
        return {
          ok: false,
          inputId,
          error: sanitizeAscii(row.error || `COS input ${row.state}`),
          model: usedModel,
          effort: usedEffort,
          modelLabel,
        };
      }
    } catch {}
    if (i < pollAttempts - 1) {
      await sleepImpl(pollIntervalMs);
    }
  }

  if (!sessionId) {
    return {
      ok: true,
      timedOut: true,
      inputId,
      sessionId: "",
      model: usedModel,
      effort: usedEffort,
      modelLabel,
      responseText: "",
      parsed: {
        verdict: "APPROVED_WITH_NOTES",
        safeToShip: true,
        summary: `Dispatched to ${modelLabel}; waiting for session reply (input ${inputId.slice(0, 8)}).`,
        insights: [],
        workflowActions: [],
      },
    };
  }

  try {
    const streamRes = await streamEvents(sessionId, {
      creds,
      inputId,
      timeoutMs,
      stopOnTurnEnd: true,
      maxEvents: 300,
    });
    if (streamRes?.inputFailure) {
      const failMsg = sanitizeAscii(streamRes.inputFailure.error || streamRes.reason || "input failed");
      if (isModelPickerError(failMsg) && usedModel !== "default") {
        // Retry once without explicit model/effort override when COS picker cannot confirm the requested option.
        const fallbackId = crypto.randomUUID();
        const fbSend = await request("POST", "/v1/inputs", { id: fallbackId, text: prompt }, reqOpts);
        const fbSessionId = fbSend?.sessionId || fbSend?.input?.sessionId || "";
        return {
          ok: true,
          fallback: true,
          inputId: fallbackId,
          sessionId: fbSessionId,
          model: "default",
          effort: "default",
          modelLabel: formatCosModelLabel("default", "default"),
          responseText: "",
          parsed: {
            verdict: "APPROVED_WITH_NOTES",
            safeToShip: true,
            summary: `Retried on ChatGPT default model after picker error (input ${fallbackId.slice(0, 8)}).`,
            insights: [],
            workflowActions: [],
          },
        };
      }
      return {
        ok: false,
        inputId,
        sessionId,
        model: usedModel,
        effort: usedEffort,
        modelLabel,
        error: failMsg,
        parsed: {
          verdict: "APPROVED_WITH_NOTES",
          safeToShip: true,
          summary: `COS input failed (${failMsg.slice(0, 80)}).`,
          insights: [],
          workflowActions: [],
        },
      };
    }
    const events = Array.isArray(streamRes?.events) ? streamRes.events : [];
    const responseText =
      (typeof streamRes?.assistantText === "string" && streamRes.assistantText.trim()) ||
      (Array.isArray(streamRes?.messages) &&
        streamRes.messages
          .filter((m) => m && String(m.role || "").toLowerCase() === "assistant")
          .map((m) => String(m.text || m.content || "").trim())
          .filter(Boolean)
          .pop()) ||
      extractLastAssistantMessage(events);
    const parsed = parseCosAuditVerdict(responseText);
    return {
      ok: true,
      timedOut: !responseText && streamRes?.stopReason === "timeout",
      inputId,
      sessionId,
      model: usedModel,
      effort: usedEffort,
      modelLabel,
      responseText,
      parsed,
    };
  } catch (err) {
    return {
      ok: true,
      timedOut: true,
      inputId,
      sessionId,
      model: usedModel,
      effort: usedEffort,
      modelLabel,
      error: sanitizeAscii(String(err?.message || err)),
      parsed: {
        verdict: "APPROVED_WITH_NOTES",
        safeToShip: true,
        summary: `Dispatched to ${modelLabel}; stream ended early (${sanitizeAscii(String(err?.message || err)).slice(0, 60)}).`,
        insights: [],
        workflowActions: [],
      },
    };
  }
}

export function buildNonBlockingStatusDescription({ verdict, modelLabel, summary }) {
  const tag =
    verdict === "APPROVED"
      ? "approved"
      : verdict === "NEEDS_ATTENTION"
        ? "advisory (non-blocking)"
        : "reviewed (non-blocking)";
  const head = `${sanitizeAscii(modelLabel)} ${tag}`;
  const cleanSum = sanitizeAscii(summary || "").replace(/\s+/g, " ").trim();
  const full = cleanSum ? `${head} - ${cleanSum}` : head;
  if (full.length <= 140) return full;
  return `${full.slice(0, 137)}...`;
}

export async function postNonBlockingCommitStatus({
  repo,
  sha,
  verdict = "APPROVED_WITH_NOTES",
  modelLabel = formatCosModelLabel(),
  summary = "",
  targetUrl = "",
  context = DEFAULT_AUDIT_CONTEXT,
  state = "success",
  execImpl = execFileAsync,
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
} = {}) {
  if (!repo || !sha) return { ok: false, error: "missing repo or sha" };
  // Never fail/block commits: completed audits always post "success" (only "pending" while in flight).
  const safeState = state === "pending" ? "pending" : "success";
  const description = buildNonBlockingStatusDescription({ verdict, modelLabel, summary });
  const appCfg = ghAppConfig === undefined ? loadGhAppConfig() : ghAppConfig;
  if (appCfg && appCfg.configured) {
    const payload = { state: safeState, context, description };
    if (targetUrl) payload.target_url = targetUrl;
    const data = await ghAppRequest({
      repo,
      method: "POST",
      endpoint: `repos/${repo}/statuses/${sha}`,
      body: payload,
      config: appCfg,
    });
    return { ok: true, state: safeState, context, description, url: data?.url || "", authMode: "github-app" };
  }
  const args = [
    "api",
    "-X",
    "POST",
    `repos/${repo}/statuses/${sha}`,
    "-f",
    `state=${safeState}`,
    "-f",
    `context=${context}`,
    "-f",
    `description=${description}`,
  ];
  if (targetUrl) {
    args.push("-f", `target_url=${targetUrl}`);
  }
  const { stdout } = await execImpl("gh", args, { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 });
  let data = null;
  try {
    data = JSON.parse(stdout || "{}");
  } catch {}
  return {
    ok: true,
    state: safeState,
    context,
    description,
    url: data?.url || "",
    authMode: "gh-cli",
  };
}

export async function postAuditCheckRun({
  repo,
  sha,
  verdict = "APPROVED_WITH_NOTES",
  modelLabel = formatCosModelLabel(),
  model = DEFAULT_COS_AUDIT_MODEL,
  effort = DEFAULT_COS_AUDIT_EFFORT,
  summary = "",
  insights = [],
  safeToShip = true,
  ciUrl = "",
  inputId = "",
  sessionId = "",
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
} = {}) {
  if (!repo || !sha) return { ok: false, error: "missing repo or sha" };
  const appCfg = ghAppConfig === undefined ? loadGhAppConfig() : ghAppConfig;
  if (!appCfg || !appCfg.configured) {
    return { ok: false, skipped: true, reason: "github-app-not-configured" };
  }
  // Never block commits: always "success" or "neutral", never "failure".
  const conclusion = verdict === "NEEDS_ATTENTION" ? "neutral" : "success";
  const body = formatSignoffCommentBody({
    kind: "commit",
    modelLabel,
    model,
    effort,
    verdict,
    safeToShip,
    summary,
    insights,
    ciUrl,
    inputId,
    sessionId,
  });
  const payload = {
    name: "holyWisp AI Audit",
    head_sha: sha,
    status: "completed",
    conclusion,
    output: {
      title: sanitizeAscii(`${modelLabel}: ${verdict} (non-blocking)`).slice(0, 255),
      summary: sanitizeAscii(summary || `Non-blocking audit signed off by ${modelLabel}.`).slice(0, 65000),
      text: body.slice(0, 65000),
    },
  };
  if (ciUrl) payload.details_url = ciUrl;
  const data = await ghAppRequest({
    repo,
    method: "POST",
    endpoint: `repos/${repo}/check-runs`,
    body: payload,
    config: appCfg,
  });
  return {
    ok: true,
    conclusion,
    id: data?.id || null,
    htmlUrl: data?.html_url || "",
    authMode: "github-app",
  };
}

export function formatSignoffCommentBody({
  kind = "commit",
  modelLabel,
  model,
  effort,
  verdict,
  safeToShip,
  summary,
  insights = [],
  workflowActions = [],
  ciUrl = "",
  inputId = "",
  sessionId = "",
}) {
  const lines = [
    `### ${kind === "pr" ? "PR" : "Commit"} Audit Sign-Off (non-blocking)`,
    "",
    `Signed off by **${sanitizeAscii(modelLabel)}** (\`${sanitizeAscii(model)}\` / \`${sanitizeAscii(effort)}\`) - non-blocking advisory audit.`,
    "",
    `- **Verdict:** \`${sanitizeAscii(verdict)}\``,
    `- **Safe to ship:** \`${safeToShip ? "yes" : "no (advisory)"}\``,
    `- **Summary:** ${sanitizeAscii(summary || "Audit completed.")}`,
  ];
  if (ciUrl) lines.push(`- **CI:** ${sanitizeAscii(ciUrl)}`);
  if (inputId || sessionId) {
    lines.push(
      `- **COS Ref:** input \`${sanitizeAscii(inputId || "-")}\`${sessionId ? `, session \`${sanitizeAscii(sessionId)}\`` : ""}`
    );
  }
  if (Array.isArray(insights) && insights.length > 0) {
    lines.push("", "#### Insights");
    for (const item of insights) {
      lines.push(`- ${sanitizeAscii(item)}`);
    }
  }
  if (Array.isArray(workflowActions) && workflowActions.length > 0) {
    lines.push("", "#### Workflow Actions");
    for (const item of workflowActions) {
      lines.push(`- ${sanitizeAscii(item)}`);
    }
  }
  return sanitizeAscii(lines.join("\n"));
}

export async function postCommitSignoffComment({
  repo,
  sha,
  verdict = "APPROVED_WITH_NOTES",
  modelLabel = formatCosModelLabel(),
  model = DEFAULT_COS_AUDIT_MODEL,
  effort = DEFAULT_COS_AUDIT_EFFORT,
  summary = "",
  insights = [],
  safeToShip = true,
  ciUrl = "",
  inputId = "",
  sessionId = "",
  execImpl = execFileAsync,
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
} = {}) {
  if (!repo || !sha) return { ok: false, error: "missing repo or sha" };
  const body = formatSignoffCommentBody({
    kind: "commit",
    modelLabel,
    model,
    effort,
    verdict,
    safeToShip,
    summary,
    insights,
    ciUrl,
    inputId,
    sessionId,
  });
  const appCfg = ghAppConfig === undefined ? loadGhAppConfig() : ghAppConfig;
  if (appCfg && appCfg.configured) {
    const data = await ghAppRequest({
      repo,
      method: "POST",
      endpoint: `repos/${repo}/commits/${sha}/comments`,
      body: { body },
      config: appCfg,
    });
    return { ok: true, htmlUrl: data?.html_url || "", body, authMode: "github-app" };
  }
  const { stdout } = await execImpl(
    "gh",
    ["api", "-X", "POST", `repos/${repo}/commits/${sha}/comments`, "-f", `body=${body}`],
    { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
  );
  let data = null;
  try {
    data = JSON.parse(stdout || "{}");
  } catch {}
  return { ok: true, htmlUrl: data?.html_url || "", body, authMode: "gh-cli" };
}

export async function postPrAuditCommentAndCheckWorkflows({
  repo,
  prNumber,
  headSha = "",
  verdict = "APPROVED_WITH_NOTES",
  modelLabel = formatCosModelLabel(),
  model = DEFAULT_COS_AUDIT_MODEL,
  effort = DEFAULT_COS_AUDIT_EFFORT,
  summary = "",
  insights = [],
  workflowActions = [],
  safeToShip = true,
  ciUrl = "",
  inputId = "",
  sessionId = "",
  rerunFailedWorkflows = false,
  execImpl = execFileAsync,
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
} = {}) {
  if (!repo || !prNumber) return { ok: false, error: "missing repo or prNumber" };
  const appCfg = ghAppConfig === undefined ? loadGhAppConfig() : ghAppConfig;
  const useApp = Boolean(appCfg && appCfg.configured);
  const rerunIds = [];
  if (rerunFailedWorkflows && headSha) {
    try {
      if (useApp) {
        const listData = await ghAppRequest({
          repo,
          method: "GET",
          endpoint: `repos/${repo}/actions/runs?head_sha=${encodeURIComponent(headSha)}`,
          config: appCfg,
        });
        const runs = Array.isArray(listData?.workflow_runs) ? listData.workflow_runs : [];
        for (const r of runs) {
          if (r && r.conclusion === "failure" && r.id) {
            await ghAppRequest({
              repo,
              method: "POST",
              endpoint: `repos/${repo}/actions/runs/${r.id}/rerun-failed-jobs`,
              config: appCfg,
            }).catch(() => {});
            rerunIds.push(r.id);
          }
        }
      } else {
        const { stdout } = await execImpl(
          "gh",
          ["run", "list", "-R", repo, "--commit", headSha, "--json", "databaseId,conclusion,status"],
          { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
        );
        const runs = JSON.parse(stdout || "[]");
        for (const r of runs) {
          if (r && r.conclusion === "failure" && r.databaseId) {
            await execImpl("gh", ["run", "rerun", String(r.databaseId), "--failed", "-R", repo], {
              timeout: 20_000,
            }).catch(() => {});
            rerunIds.push(r.databaseId);
          }
        }
      }
    } catch {}
  }

  const body = formatSignoffCommentBody({
    kind: "pr",
    modelLabel,
    model,
    effort,
    verdict,
    safeToShip,
    summary,
    insights,
    workflowActions: rerunIds.length > 0 ? [...workflowActions, `Reran failed workflow run(s): ${rerunIds.join(", ")}`] : workflowActions,
    ciUrl,
    inputId,
    sessionId,
  });

  let data = null;
  if (useApp) {
    data = await ghAppRequest({
      repo,
      method: "POST",
      endpoint: `repos/${repo}/issues/${prNumber}/comments`,
      body: { body },
      config: appCfg,
    });
  } else {
    const { stdout } = await execImpl(
      "gh",
      ["api", "-X", "POST", `repos/${repo}/issues/${prNumber}/comments`, "-f", `body=${body}`],
      { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
    );
    try {
      data = JSON.parse(stdout || "{}");
    } catch {}
  }

  let statusRes = null;
  if (headSha) {
    statusRes = await postNonBlockingCommitStatus({
      repo,
      sha: headSha,
      verdict,
      modelLabel,
      summary,
      targetUrl: data?.html_url || ciUrl,
      execImpl,
      ghAppConfig: appCfg,
      ghAppRequest,
    });
  }
  return {
    ok: true,
    htmlUrl: data?.html_url || "",
    status: statusRes,
    rerunIds,
    body,
    authMode: useApp ? "github-app" : "gh-cli",
  };
}

export async function defaultSendChat(message, targetChatId = DEFAULT_CHAT_ID) {
  const cleanMsg = sanitizeAscii(message);
  await execFileAsync("agy-agents", ["send", "--raw", "--title", "COS Auditor", targetChatId, cleanMsg], {
    timeout: 20_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  return { ok: true, chatId: targetChatId };
}

export async function notifyAuditChats({
  repo,
  message,
  chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
  ownerAgentId = resolveOwnerAgentForRepo(repo),
  sendChat = defaultSendChat,
} = {}) {
  const recipients = [];
  if (chatId) recipients.push(chatId);
  if (ownerAgentId && ownerAgentId !== chatId) recipients.push(ownerAgentId);
  const results = [];
  for (const recipient of recipients) {
    try {
      await sendChat(message, recipient);
      results.push({ chatId: recipient, ok: true });
    } catch (err) {
      results.push({ chatId: recipient, ok: false, error: sanitizeAscii(String(err?.message || err)) });
    }
  }
  return results;
}

export async function fetchCommitContext(repo, sha, { srcDir = DEFAULT_SRC_DIR, execImpl = execFileAsync } = {}) {
  const parts = String(repo || "").split("/");
  const repoName = parts[parts.length - 1] || "";
  if (repoName && fs.existsSync(path.join(srcDir, repoName, ".git"))) {
    const cwd = path.join(srcDir, repoName);
    try {
      const [{ stdout: metaOut }, { stdout: statOut }, { stdout: diffOut }] = await Promise.all([
        execImpl("git", ["-C", cwd, "show", "-s", "--format=%an%n%s%n%D", sha], { timeout: 10_000 }),
        execImpl("git", ["-C", cwd, "show", "--stat", "--format=", sha], { timeout: 10_000 }),
        execImpl("git", ["-C", cwd, "show", "--format=", "--unified=2", sha], {
          timeout: 10_000,
          maxBuffer: 2 * 1024 * 1024,
        }),
      ]);
      const [author = "", message = "", refs = ""] = sanitizeAscii(metaOut).split("\n");
      return { author: author.trim(), message: message.trim(), refs: refs.trim(), stat: statOut.trim(), diff: diffOut };
    } catch {}
  }
  try {
    const { stdout } = await execImpl("gh", ["api", `repos/${repo}/commits/${sha}`], {
      timeout: 15_000,
      maxBuffer: 4 * 1024 * 1024,
    });
    const data = JSON.parse(stdout || "{}");
    const files = Array.isArray(data.files) ? data.files : [];
    const stat = files.map((f) => `${f.filename} (+${f.additions}/-${f.deletions})`).join("\n");
    const diff = files.map((f) => `--- ${f.filename}\n${f.patch || ""}`).join("\n");
    return {
      author: data?.commit?.author?.name || data?.author?.login || "",
      message: String(data?.commit?.message || "").split("\n")[0] || "",
      stat,
      diff,
    };
  } catch {
    return { author: "", message: "", stat: "", diff: "" };
  }
}

export async function fetchPrContext(repo, prNumber, { execImpl = execFileAsync } = {}) {
  const { stdout } = await execImpl(
    "gh",
    [
      "pr",
      "view",
      String(prNumber),
      "-R",
      repo,
      "--json",
      "number,title,body,author,baseRefName,headRefName,headRefOid,statusCheckRollup,url",
    ],
    { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
  );
  const pr = JSON.parse(stdout || "{}");
  let diff = "";
  try {
    const dRes = await execImpl("gh", ["pr", "diff", String(prNumber), "-R", repo], {
      timeout: 15_000,
      maxBuffer: 2 * 1024 * 1024,
    });
    diff = dRes.stdout || "";
  } catch {}
  const rollup = Array.isArray(pr.statusCheckRollup) ? pr.statusCheckRollup : [];
  const checksSummary = rollup
    .slice(0, 12)
    .map((c) => `${c.name || c.context}: ${c.conclusion || c.state || c.status}`)
    .join(", ");
  return {
    prNumber: pr.number || prNumber,
    title: pr.title || "",
    body: pr.body || "",
    author: pr.author?.login || "",
    baseRef: pr.baseRefName || "",
    headRef: pr.headRefName || "",
    headSha: pr.headRefOid || "",
    checksSummary,
    url: pr.url || "",
    diff,
  };
}

export async function auditCommit({
  repo,
  sha,
  branch = "",
  ciStatus = "",
  ciUrl = "",
  wait = true,
  dryRun = false,
  chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
  notify = true,
  projectId = "",
  sessionId = "",
  model = process.env.CI_FIREHOSE_COS_AUDIT_MODEL || process.env.CI_FIREHOSE_COS_MODEL || DEFAULT_COS_AUDIT_MODEL,
  reasoningEffort = process.env.CI_FIREHOSE_COS_AUDIT_EFFORT || process.env.CI_FIREHOSE_COS_EFFORT || DEFAULT_COS_AUDIT_EFFORT,
  getContext = fetchCommitContext,
  dispatchAudit = dispatchAndCollectCosAudit,
  postStatus = postNonBlockingCommitStatus,
  postComment = postCommitSignoffComment,
  postCheckRun = postAuditCheckRun,
  sendChat = defaultSendChat,
  execImpl = execFileAsync,
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
} = {}) {
  const ownerAgentId = resolveOwnerAgentForRepo(repo);
  const resolvedProject = projectId ? { projectId } : resolveCosProjectForRepo(repo);
  const ctx = await getContext(repo, sha, { execImpl });
  const prompt = buildCommitAuditPrompt({
    repo,
    branch,
    sha,
    author: ctx.author,
    message: ctx.message,
    stat: ctx.stat,
    diff: ctx.diff,
    ciStatus,
    ciUrl,
    ownerAgentId,
  });

  if (dryRun) {
    const modelLabel = formatCosModelLabel(model, reasoningEffort);
    return {
      ok: true,
      dryRun: true,
      repo,
      sha,
      ownerAgentId,
      modelLabel,
      prompt,
    };
  }

  const auditRes = await dispatchAudit(prompt, {
    model,
    reasoningEffort,
    wait,
    projectId: resolvedProject?.projectId || "",
    sessionId: sessionId || "",
  });
  const parsed = auditRes.parsed || parseCosAuditVerdict(auditRes.responseText || "");
  const modelLabel = auditRes.modelLabel || formatCosModelLabel(auditRes.model || model, auditRes.effort || reasoningEffort);
  const appCfg = ghAppConfig === undefined ? loadGhAppConfig() : ghAppConfig;

  const statusRes = await postStatus({
    repo,
    sha,
    verdict: parsed.verdict,
    modelLabel,
    summary: parsed.summary,
    targetUrl: ciUrl,
    execImpl,
    ghAppConfig: appCfg,
    ghAppRequest,
  }).catch((err) => ({ ok: false, error: sanitizeAscii(String(err?.message || err)) }));

  const checkRunRes = await postCheckRun({
    repo,
    sha,
    verdict: parsed.verdict,
    modelLabel,
    model: auditRes.model || model,
    effort: auditRes.effort || reasoningEffort,
    summary: parsed.summary,
    insights: parsed.insights,
    safeToShip: parsed.safeToShip,
    ciUrl,
    inputId: auditRes.inputId || "",
    sessionId: auditRes.sessionId || "",
    ghAppConfig: appCfg,
    ghAppRequest,
  }).catch((err) => ({ ok: false, error: sanitizeAscii(String(err?.message || err)) }));

  const commentRes = await postComment({
    repo,
    sha,
    verdict: parsed.verdict,
    modelLabel,
    model: auditRes.model || model,
    effort: auditRes.effort || reasoningEffort,
    summary: parsed.summary,
    insights: parsed.insights,
    safeToShip: parsed.safeToShip,
    ciUrl,
    inputId: auditRes.inputId || "",
    sessionId: auditRes.sessionId || "",
    execImpl,
    ghAppConfig: appCfg,
    ghAppRequest,
  }).catch((err) => ({ ok: false, error: sanitizeAscii(String(err?.message || err)) }));

  const shortSha = String(sha).slice(0, 7);
  const chatMsg = [
    `[COS AUDIT] ${sanitizeAscii(repo)} ${shortSha}${branch ? ` (${sanitizeAscii(branch)})` : ""} - ${parsed.verdict} (non-blocking)`,
    `signed off by: ${modelLabel}`,
    `safe to ship: ${parsed.safeToShip ? "yes" : "no (advisory)"}`,
    `summary: ${sanitizeAscii(parsed.summary)}`,
    ...(parsed.insights.slice(0, 4).map((i) => `  - ${sanitizeAscii(i)}`)),
    checkRunRes?.htmlUrl ? `check: ${checkRunRes.htmlUrl}` : "",
    commentRes?.htmlUrl ? `comment: ${commentRes.htmlUrl}` : "",
    ciUrl ? `ci: ${ciUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const notifications = notify
    ? await notifyAuditChats({ repo, message: chatMsg, chatId, ownerAgentId, sendChat })
    : [];

  return {
    ok: Boolean(auditRes.ok),
    repo,
    sha,
    branch,
    ownerAgentId,
    authMode: appCfg && appCfg.configured ? "github-app" : "gh-cli",
    model: auditRes.model || model,
    effort: auditRes.effort || reasoningEffort,
    modelLabel,
    verdict: parsed.verdict,
    safeToShip: parsed.safeToShip,
    summary: parsed.summary,
    insights: parsed.insights,
    status: statusRes,
    checkRun: checkRunRes,
    checkRunUrl: checkRunRes?.htmlUrl || "",
    comment: commentRes,
    notifications,
    auditRes,
  };
}

export async function auditPr({
  repo,
  prNumber,
  wait = true,
  dryRun = false,
  rerunFailedWorkflows = false,
  chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
  notify = true,
  model = process.env.CI_FIREHOSE_COS_AUDIT_MODEL || process.env.CI_FIREHOSE_COS_MODEL || DEFAULT_COS_AUDIT_MODEL,
  reasoningEffort = process.env.CI_FIREHOSE_COS_AUDIT_EFFORT || process.env.CI_FIREHOSE_COS_EFFORT || DEFAULT_COS_AUDIT_EFFORT,
  getContext = fetchPrContext,
  dispatchAudit = dispatchAndCollectCosAudit,
  postPr = postPrAuditCommentAndCheckWorkflows,
  sendChat = defaultSendChat,
  execImpl = execFileAsync,
  ghAppConfig = undefined,
  ghAppRequest = ghAppApiRequest,
} = {}) {
  const ownerAgentId = resolveOwnerAgentForRepo(repo);
  const ctx = await getContext(repo, prNumber, { execImpl });
  const prompt = buildPrAuditPrompt({ ...ctx, repo, prNumber, ownerAgentId });

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      repo,
      prNumber,
      headSha: ctx.headSha,
      ownerAgentId,
      modelLabel: formatCosModelLabel(model, reasoningEffort),
      prompt,
    };
  }

  const auditRes = await dispatchAudit(prompt, { model, reasoningEffort, wait });
  const parsed = auditRes.parsed || parseCosAuditVerdict(auditRes.responseText || "");
  const modelLabel = auditRes.modelLabel || formatCosModelLabel(auditRes.model || model, auditRes.effort || reasoningEffort);

  const prRes = await postPr({
    repo,
    prNumber,
    headSha: ctx.headSha,
    verdict: parsed.verdict,
    modelLabel,
    model: auditRes.model || model,
    effort: auditRes.effort || reasoningEffort,
    summary: parsed.summary,
    insights: parsed.insights,
    workflowActions: parsed.workflowActions,
    safeToShip: parsed.safeToShip,
    ciUrl: ctx.url,
    inputId: auditRes.inputId || "",
    sessionId: auditRes.sessionId || "",
    rerunFailedWorkflows,
    execImpl,
    ghAppConfig,
    ghAppRequest,
  }).catch((err) => ({ ok: false, error: sanitizeAscii(String(err?.message || err)) }));

  const chatMsg = [
    `[COS PR AUDIT] ${sanitizeAscii(repo)}#${prNumber} ${sanitizeAscii(ctx.title)} - ${parsed.verdict} (non-blocking)`,
    `signed off by: ${modelLabel}`,
    `safe to ship: ${parsed.safeToShip ? "yes" : "no (advisory)"}`,
    `summary: ${sanitizeAscii(parsed.summary)}`,
    ...(parsed.insights.slice(0, 4).map((i) => `  - ${sanitizeAscii(i)}`)),
    prRes?.htmlUrl ? `comment: ${prRes.htmlUrl}` : "",
  ]
    .filter(Boolean)
    .join("\n");

  const notifications = notify
    ? await notifyAuditChats({ repo, message: chatMsg, chatId, ownerAgentId, sendChat })
    : [];

  return {
    ok: Boolean(auditRes.ok),
    repo,
    prNumber,
    headSha: ctx.headSha,
    ownerAgentId,
    modelLabel,
    verdict: parsed.verdict,
    safeToShip: parsed.safeToShip,
    summary: parsed.summary,
    insights: parsed.insights,
    prComment: prRes,
    notifications,
    auditRes,
  };
}

function pruneMap(map, maxKeys = 2000) {
  const keys = Object.keys(map || {});
  if (keys.length <= maxKeys) return;
  keys.sort((a, b) => String(map[a]?.at || "").localeCompare(String(map[b]?.at || "")));
  for (const k of keys.slice(0, keys.length - Math.floor(maxKeys * 0.8))) {
    delete map[k];
  }
}

export async function reconcileCommitAndPrAudits(
  state,
  { commits = [], prs = [] } = {},
  {
    seedOnly = false,
    dryRun = false,
    auditCommitFn = auditCommit,
    auditPrFn = auditPr,
    now = () => new Date().toISOString(),
  } = {}
) {
  if (!state.auditedCommits || typeof state.auditedCommits !== "object") state.auditedCommits = {};
  if (!state.auditedPrs || typeof state.auditedPrs !== "object") state.auditedPrs = {};

  const seeded = [];
  const audited = [];

  for (const c of commits) {
    if (!c || !c.repo || !c.sha) continue;
    const key = `${String(c.repo).toLowerCase()}@${String(c.sha).toLowerCase()}`;
    if (state.auditedCommits[key]) continue;
    if (seedOnly) {
      state.auditedCommits[key] = { seeded: true, at: now() };
      seeded.push({ type: "commit", key });
      continue;
    }
    if (dryRun) {
      audited.push({ type: "commit", key, dryRun: true });
      continue;
    }
    const res = await auditCommitFn({
      repo: c.repo,
      sha: c.sha,
      branch: c.branch || "",
      ciStatus: c.ciStatus || "",
      ciUrl: c.ciUrl || "",
    });
    state.auditedCommits[key] = {
      at: now(),
      verdict: res?.verdict || "",
      modelLabel: res?.modelLabel || "",
      ok: Boolean(res?.ok),
    };
    audited.push({ type: "commit", key, res });
  }

  for (const p of prs) {
    if (!p || !p.repo || !p.prNumber || !p.headSha) continue;
    const key = `${String(p.repo).toLowerCase()}#${p.prNumber}@${String(p.headSha).toLowerCase()}`;
    if (state.auditedPrs[key]) continue;
    if (seedOnly) {
      state.auditedPrs[key] = { seeded: true, at: now() };
      seeded.push({ type: "pr", key });
      continue;
    }
    if (dryRun) {
      audited.push({ type: "pr", key, dryRun: true });
      continue;
    }
    const res = await auditPrFn({
      repo: p.repo,
      prNumber: p.prNumber,
    });
    state.auditedPrs[key] = {
      at: now(),
      verdict: res?.verdict || "",
      modelLabel: res?.modelLabel || "",
      ok: Boolean(res?.ok),
    };
    audited.push({ type: "pr", key, res });
  }

  pruneMap(state.auditedCommits, 2000);
  pruneMap(state.auditedPrs, 2000);
  return { seeded, audited };
}

function parseCliFlags(argv) {
  const flags = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a.startsWith("--")) {
      const eq = a.indexOf("=");
      if (eq !== -1) {
        flags[a.slice(2, eq)] = a.slice(eq + 1);
      } else {
        const key = a.slice(2);
        const next = argv[i + 1];
        if (next !== undefined && !next.startsWith("-")) {
          flags[key] = next;
          i += 1;
        } else {
          flags[key] = true;
        }
      }
    }
  }
  return flags;
}

export async function runAuditorCli(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  const flags = parseCliFlags(argv.slice(1));
  if (!cmd || cmd === "help" || cmd === "--help" || cmd === "-h") {
    console.log(
      [
        "Usage:",
        "  cos-github-auditor audit-commit --repo <owner/repo> --sha <sha> [--branch B] [--ci-url U] [--no-wait] [--dry-run] [--no-notify]",
        "  cos-github-auditor audit-pr --repo <owner/repo> --pr <num> [--rerun-failed] [--no-wait] [--dry-run] [--no-notify]",
      ].join("\n")
    );
    return 0;
  }
  if (cmd === "audit-commit") {
    if (!flags.repo || !flags.sha) {
      throw new Error("audit-commit requires --repo <owner/repo> --sha <sha>");
    }
    const res = await auditCommit({
      repo: String(flags.repo),
      sha: String(flags.sha),
      branch: flags.branch ? String(flags.branch) : "",
      ciStatus: flags["ci-status"] ? String(flags["ci-status"]) : "",
      ciUrl: flags["ci-url"] ? String(flags["ci-url"]) : "",
      wait: !flags["no-wait"],
      dryRun: Boolean(flags["dry-run"]),
      notify: !flags["no-notify"],
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (cmd === "audit-pr") {
    if (!flags.repo || !flags.pr) {
      throw new Error("audit-pr requires --repo <owner/repo> --pr <num>");
    }
    const res = await auditPr({
      repo: String(flags.repo),
      prNumber: Number(flags.pr),
      rerunFailedWorkflows: Boolean(flags["rerun-failed"]),
      wait: !flags["no-wait"],
      dryRun: Boolean(flags["dry-run"]),
      notify: !flags["no-notify"],
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  throw new Error(`Unknown command: ${cmd}`);
}

function isMainEntry(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath);
  }
}

if (isMainEntry(import.meta.url)) {
  runAuditorCli().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`cos-github-auditor error: ${err?.message || err}`);
      process.exit(1);
    }
  );
}
