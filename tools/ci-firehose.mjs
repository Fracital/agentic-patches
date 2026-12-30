#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import { readCosControlApiCreds, cosRequest } from "../patches/cos-mcp/server.mjs";
import {
  formatCosModelLabel,
  resolveCosProjectForRepo,
  auditCommit,
  auditPr,
  reconcileCommitAndPrAudits,
} from "./cos-github-auditor.mjs";

const execFileAsync = promisify(execFile);

export const DEFAULT_CHAT_ID = "63c7b80c-4ae1-44d1-ac1d-c45396c0879d";
export const DEFAULT_COS_CI_MODEL = "gpt-instant-fallback";
export const DEFAULT_COS_CI_EFFORT = "none";
export const REPO_OWNER_AGENT_MAP = Object.freeze({
  holywisp: "0289116f-3f43-449b-8ba4-2c06a6cf31e6",
  powermouse: "3c586f6a-7b0b-4998-8791-7af6fcb7cb60",
  vibeos: "31414e73-8e73-40d9-b95d-77ce295e71c9",
  krunknative: "28171ec9-dc16-491c-af46-8cff947267dc",
  krunkrust: "28171ec9-dc16-491c-af46-8cff947267dc",
  holt: "68cdb519-fb83-46be-a53b-0b61ab8e1fd8",
  cantseegravity: "88edda33-fc71-43da-aced-f88b17c81748",
  darkmatter: "88edda33-fc71-43da-aced-f88b17c81748",
  kewl: "a79114b4-4f17-4e49-b34a-addb9d8079e1",
  estrogen: "0df4535b-796b-4c51-9adf-9059e00c3193",
  fracital: "42f91cd8-5daa-4e65-aa25-aa6c63934075",
  infra: "63c7b80c-4ae1-44d1-ac1d-c45396c0879d",
  "agentic-patches": "63c7b80c-4ae1-44d1-ac1d-c45396c0879d",
});
export const DEFAULT_STATE_DIR = path.join(os.homedir(), ".local", "state", "ci-firehose");
export const DEFAULT_SRC_DIR = path.join(os.homedir(), "src");
export const DEFAULT_ALLOWED_ORGS = ["fracital", "y9x", "rebel10n", "holy-unblocker"];
export const DEFAULT_HOLYWISP_INTERVAL_MS = 15_000;
export const DEFAULT_GH_INTERVAL_MS = 60_000;
export const DEFAULT_INBOX_INTERVAL_MS = 2_000;
export const HOLYWISP_LOG_TAIL_LINES = 20;
export const LOCAL_LOG_TAIL_LINES = 25;

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;
const RED_STATES = new Set(["failure", "failed", "timed_out", "startup_failure", "action_required", "error"]);
const GREEN_STATES = new Set(["success", "passed", "ok"]);
const IGNORED_STATES = new Set(["cancelled", "canceled", "superseded", "skipped", "neutral", "stale"]);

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

export function tailLines(text, maxLines = 20, maxLineLen = 200) {
  const clean = sanitizeAscii(text).trimEnd();
  if (!clean) return [];
  const lines = clean.split("\n");
  const slice = lines.slice(-maxLines);
  return slice.map((line) => (line.length > maxLineLen ? `${line.slice(0, maxLineLen - 3)}...` : line));
}

export function getStatePaths(stateDir = process.env.CI_FIREHOSE_STATE_DIR || DEFAULT_STATE_DIR) {
  return {
    stateDir,
    stateFile: path.join(stateDir, "state.json"),
    eventsFile: path.join(stateDir, "events.jsonl"),
    inboxDir: path.join(stateDir, "inbox"),
    inboxFailedDir: path.join(stateDir, "inbox", "failed"),
  };
}

export function ensureStateDirs(stateDir = process.env.CI_FIREHOSE_STATE_DIR || DEFAULT_STATE_DIR) {
  const paths = getStatePaths(stateDir);
  fs.mkdirSync(paths.stateDir, { recursive: true });
  fs.mkdirSync(paths.inboxDir, { recursive: true });
  return paths;
}

export function createEmptyState() {
  return {
    version: 1,
    seeded: false,
    seededAt: null,
    emittedRunKeys: {},
    tracks: {},
    auditsSeeded: false,
    auditedCommits: {},
    auditedPrs: {},
    updatedAt: null,
  };
}

export function loadState(stateFile) {
  try {
    if (!fs.existsSync(stateFile)) return createEmptyState();
    const raw = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    return {
      version: 1,
      seeded: Boolean(raw.seeded),
      seededAt: raw.seededAt || null,
      emittedRunKeys: raw.emittedRunKeys && typeof raw.emittedRunKeys === "object" ? raw.emittedRunKeys : {},
      tracks: raw.tracks && typeof raw.tracks === "object" ? raw.tracks : {},
      auditsSeeded: Boolean(raw.auditsSeeded),
      auditedCommits: raw.auditedCommits && typeof raw.auditedCommits === "object" ? raw.auditedCommits : {},
      auditedPrs: raw.auditedPrs && typeof raw.auditedPrs === "object" ? raw.auditedPrs : {},
      updatedAt: raw.updatedAt || null,
    };
  } catch {
    return createEmptyState();
  }
}

export function saveState(stateFile, state) {
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  state.updatedAt = new Date().toISOString();
  // Prune old dedupe keys if map ever grows huge (>5000 entries)
  const keys = Object.keys(state.emittedRunKeys || {});
  if (keys.length > 5000) {
    keys.sort((a, b) => {
      const ta = String(state.emittedRunKeys[a]?.at || "");
      const tb = String(state.emittedRunKeys[b]?.at || "");
      return ta.localeCompare(tb);
    });
    for (const k of keys.slice(0, keys.length - 4000)) {
      delete state.emittedRunKeys[k];
    }
  }
  const tmp = `${stateFile}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  fs.renameSync(tmp, stateFile);
}

export function appendEvent(eventsFile, event) {
  fs.mkdirSync(path.dirname(eventsFile), { recursive: true });
  fs.appendFileSync(eventsFile, `${JSON.stringify(event)}\n`, "utf8");
}

export function readTailEvents(eventsFile, count = 20) {
  if (!fs.existsSync(eventsFile)) return [];
  const raw = fs.readFileSync(eventsFile, "utf8").trim();
  if (!raw) return [];
  const lines = raw.split("\n").slice(-Math.max(1, count));
  const events = [];
  for (const line of lines) {
    try {
      events.push(JSON.parse(line));
    } catch {
      events.push({ raw: line });
    }
  }
  return events;
}

export function makeTrackKey(source, repo, workflowOrBranch) {
  return `${source}:${repo}:${workflowOrBranch}`;
}

export function makeDedupeKey(source, repo, workflowOrBranch, runId) {
  return `${source}:${repo}:${workflowOrBranch}:${runId}`;
}

export function normalizeOutcome(state, conclusion) {
  const c = String(conclusion || "").toLowerCase().trim();
  const s = String(state || "").toLowerCase().trim();
  if (RED_STATES.has(c) || RED_STATES.has(s)) return "red";
  if (GREEN_STATES.has(c) || GREEN_STATES.has(s)) return "green";
  if (IGNORED_STATES.has(c) || IGNORED_STATES.has(s)) return "ignored";
  return "pending";
}

export function parseGithubRemote(remoteUrl, allowedOrgs = DEFAULT_ALLOWED_ORGS) {
  if (!remoteUrl) return null;
  const trimmed = String(remoteUrl).trim();
  const m = trimmed.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/i);
  if (!m) return null;
  const owner = m[1];
  const repo = m[2];
  if (allowedOrgs && allowedOrgs.length > 0) {
    const allowedSet = new Set(allowedOrgs.map((o) => o.toLowerCase()));
    if (!allowedSet.has(owner.toLowerCase())) return null;
  }
  return `${owner}/${repo}`;
}

export async function discoverGithubRepos({
  srcDir = DEFAULT_SRC_DIR,
  envRepos = process.env.CI_FIREHOSE_REPOS || "",
  allowedOrgs = DEFAULT_ALLOWED_ORGS,
} = {}) {
  const explicit = String(envRepos || "")
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (explicit.length > 0) {
    const seen = new Map();
    for (const r of explicit) {
      const key = r.toLowerCase();
      if (!seen.has(key)) seen.set(key, r);
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }

  const seen = new Map();
  if (!fs.existsSync(srcDir)) return [];
  let entries;
  try {
    entries = fs.readdirSync(srcDir, { withFileTypes: true });
  } catch {
    return [];
  }

  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const repoDir = path.join(srcDir, ent.name);
    if (!fs.existsSync(path.join(repoDir, ".git"))) continue;
    try {
      const { stdout } = await execFileAsync("git", ["-C", repoDir, "remote", "get-url", "origin"], {
        timeout: 5000,
      });
      const slug = parseGithubRemote(stdout, allowedOrgs);
      if (slug) {
        const key = slug.toLowerCase();
        if (!seen.has(key)) seen.set(key, slug);
      }
    } catch {
      // Ignore repos without an origin remote
    }
  }
  return [...seen.values()].sort((a, b) => a.localeCompare(b));
}

function toTimestampMs(val) {
  if (typeof val === "number" && Number.isFinite(val)) {
    // Unix seconds vs milliseconds
    return val > 1e12 ? val : val * 1000;
  }
  if (typeof val === "string" && val.trim()) {
    const parsed = Date.parse(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return 0;
}

export function parseHolywispRuns(payload) {
  const data = typeof payload === "string" ? JSON.parse(payload) : payload;
  const runs = Array.isArray(data?.runs) ? data.runs : Array.isArray(data) ? data : [];
  const latestByBranch = new Map();

  for (const run of runs) {
    if (!run || typeof run !== "object") continue;
    const repo = String(run.repo || run.slug || "").trim();
    const branch = String(run.branch || "unknown").trim();
    const runId = String(run.id || "").trim();
    if (!repo || !runId) continue;

    const status = String(run.status || "").toLowerCase();
    const outcome = normalizeOutcome(run.state, run.conclusion);
    // Only consider completed runs with a red or green outcome for latest state tracking
    if (status && status !== "completed" && outcome === "pending") continue;
    if (outcome !== "red" && outcome !== "green") continue;

    const workflowOrBranch = branch;
    const trackKey = makeTrackKey("holywisp", repo, workflowOrBranch);
    const createdMs = toTimestampMs(run.createdAt);
    const finishedMs = toTimestampMs(run.finishedAt);

    const existing = latestByBranch.get(trackKey);
    if (
      !existing ||
      createdMs > existing._createdMs ||
      (createdMs === existing._createdMs && finishedMs > existing._finishedMs) ||
      (createdMs === existing._createdMs && finishedMs === existing._finishedMs && runId > existing.runId)
    ) {
      const steps = Array.isArray(run.stepResults) && run.stepResults.length > 0 ? run.stepResults : run.steps || [];
      const failedStep = steps.find((st) => RED_STATES.has(String(st?.status || "").toLowerCase()));
      latestByBranch.set(trackKey, {
        source: "holywisp",
        repo,
        branch,
        workflowOrBranch,
        trackKey,
        runId,
        dedupeKey: makeDedupeKey("holywisp", repo, workflowOrBranch, runId),
        outcome,
        state: String(run.state || run.conclusion || ""),
        conclusion: String(run.conclusion || run.state || ""),
        sha: String(run.sha || ""),
        step: failedStep?.name || "",
        exitCode: failedStep?.exitCode ?? null,
        error: sanitizeAscii(run.error || ""),
        url: String(run.url || run.targetUrl || ""),
        createdAt: createdMs ? new Date(createdMs).toISOString() : "",
        _createdMs: createdMs,
        _finishedMs: finishedMs,
      });
    }
  }

  return [...latestByBranch.values()].map(({ _createdMs, _finishedMs, ...obs }) => obs);
}

export function parseGhRuns(repo, payload) {
  const runs = typeof payload === "string" ? JSON.parse(payload) : payload;
  if (!Array.isArray(runs)) return [];
  const latestByTrack = new Map();

  for (const run of runs) {
    if (!run || typeof run !== "object") continue;
    const runId = String(run.databaseId || run.id || "").trim();
    const workflow = String(run.workflowName || "workflow").trim();
    const branch = String(run.headBranch || "unknown").trim();
    if (!runId) continue;

    const status = String(run.status || "").toLowerCase();
    const outcome = normalizeOutcome(status, run.conclusion);
    if (status && status !== "completed") continue;
    if (outcome !== "red" && outcome !== "green") continue;

    const workflowOrBranch = `${workflow}@${branch}`;
    const trackKey = makeTrackKey("gh", repo, workflowOrBranch);
    const createdMs = toTimestampMs(run.createdAt);
    const numId = Number(runId) || 0;

    const existing = latestByTrack.get(trackKey);
    if (
      !existing ||
      createdMs > existing._createdMs ||
      (createdMs === existing._createdMs && numId > existing._numId)
    ) {
      latestByTrack.set(trackKey, {
        source: "gh",
        repo,
        branch,
        workflow,
        workflowOrBranch,
        trackKey,
        runId,
        dedupeKey: makeDedupeKey("gh", repo, workflowOrBranch, runId),
        outcome,
        state: String(run.status || ""),
        conclusion: String(run.conclusion || ""),
        sha: String(run.headSha || ""),
        step: "",
        exitCode: null,
        error: "",
        url: String(run.url || ""),
        createdAt: run.createdAt ? String(run.createdAt) : "",
        _createdMs: createdMs,
        _numId: numId,
      });
    }
  }

  return [...latestByTrack.values()].map(({ _createdMs, _numId, ...obs }) => obs);
}

export function formatAlertMessage(event) {
  const kind = event.type === "green" ? "CI GREEN" : "CI RED";
  const shortSha = event.sha ? String(event.sha).slice(0, 7) : "";
  const lines = [];

  if (event.type === "green") {
    lines.push(`[${kind}] ${event.source} ${event.repo} ${event.workflowOrBranch} recovered (run ${event.runId})`);
    const meta = [];
    if (shortSha) meta.push(`sha: ${shortSha}`);
    if (event.prevRedRunId) meta.push(`prev red: ${event.prevRedRunId}`);
    if (meta.length > 0) lines.push(meta.join(" | "));
    if (event.url) lines.push(`url: ${event.url}`);
    return sanitizeAscii(lines.join("\n"));
  }

  const headerParts = [`[${kind}]`, event.source, event.repo, event.workflowOrBranch];
  if (event.runId) headerParts.push(`(run ${event.runId})`);
  lines.push(headerParts.join(" "));

  const meta = [];
  if (shortSha) meta.push(`sha: ${shortSha}`);
  if (event.step) {
    meta.push(event.exitCode != null ? `step: ${event.step} (exit ${event.exitCode})` : `step: ${event.step}`);
  } else if (event.exitCode != null) {
    meta.push(`exit: ${event.exitCode}`);
  }
  if (event.conclusion && event.conclusion !== "failure") {
    meta.push(`conclusion: ${event.conclusion}`);
  }
  if (event.error) {
    meta.push(`error: ${sanitizeAscii(event.error)}`);
  }
  if (meta.length > 0) lines.push(meta.join(" | "));
  if (event.url) lines.push(`url: ${event.url}`);

  const logTail = Array.isArray(event.logTail)
    ? event.logTail
    : event.logTail
      ? tailLines(String(event.logTail), LOCAL_LOG_TAIL_LINES)
      : [];
  if (logTail.length > 0) {
    lines.push("log tail:");
    for (const l of logTail) {
      lines.push(`  ${sanitizeAscii(l)}`);
    }
  }

  return sanitizeAscii(lines.join("\n"));
}

export function resolveOwnerAgentForRepo(repo) {
  const raw = String(repo || "").trim().toLowerCase();
  const shortName = raw.includes("/") ? raw.split("/").pop() : raw;
  return REPO_OWNER_AGENT_MAP[shortName] || DEFAULT_CHAT_ID;
}

export function resolveLocalRepoPath(repo, srcRoot = DEFAULT_SRC_DIR) {
  const raw = String(repo || "").trim();
  if (!raw || !srcRoot || !fs.existsSync(srcRoot)) return "";
  const shortName = raw.includes("/") ? raw.split("/").pop() : raw;
  if (!shortName) return "";
  const exact = path.join(srcRoot, shortName);
  if (fs.existsSync(exact) && fs.statSync(exact).isDirectory()) return exact;
  try {
    const lower = shortName.toLowerCase();
    for (const entry of fs.readdirSync(srcRoot, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.toLowerCase() === lower) {
        return path.join(srcRoot, entry.name);
      }
    }
  } catch {}
  return "";
}

export async function collectRepoGitContext(event, { execFile: runExecFile = execFileAsync, srcRoot = DEFAULT_SRC_DIR } = {}) {
  const repoPath = resolveLocalRepoPath(event?.repo, srcRoot);
  if (!repoPath) return { repoPath: "", recentCommits: "", commitStat: "" };
  const ref = event?.sha && /^[0-9a-f]{6,64}$/i.test(String(event.sha)) ? String(event.sha) : "HEAD";
  let recentCommits = "";
  let commitStat = "";
  try {
    const { stdout } = await runExecFile("git", ["-C", repoPath, "log", "-n", "8", "--oneline", ref], {
      timeout: 5_000,
      maxBuffer: 512 * 1024,
    });
    recentCommits = sanitizeAscii(stdout || "").trim();
  } catch {}
  try {
    const { stdout } = await runExecFile("git", ["-C", repoPath, "show", "--stat", "--oneline", "-n", "1", ref], {
      timeout: 5_000,
      maxBuffer: 512 * 1024,
    });
    commitStat = sanitizeAscii(stdout || "").trim();
  } catch {}
  return { repoPath, recentCommits, commitStat };
}

export function buildCosCiTriagePrompt(
  event,
  { repoPath = "", recentCommits = "", commitStat = "", ownerAgentId = DEFAULT_CHAT_ID } = {}
) {
  const lines = [
    `CI FAILURE TRIAGE: ${sanitizeAscii(event?.repo || "")} ${sanitizeAscii(event?.workflowOrBranch || "")}`,
    `source: ${sanitizeAscii(event?.source || "")} | runId: ${sanitizeAscii(event?.runId || "")} | sha: ${sanitizeAscii(event?.sha || "")}`,
  ];
  if (event?.step) {
    lines.push(
      event.exitCode != null
        ? `step: ${sanitizeAscii(event.step)} (exit ${event.exitCode})`
        : `step: ${sanitizeAscii(event.step)}`
    );
  }
  if (event?.error) lines.push(`error: ${sanitizeAscii(event.error)}`);
  if (event?.url) lines.push(`url: ${sanitizeAscii(event.url)}`);
  if (repoPath) lines.push(`localRepo: ${sanitizeAscii(repoPath)}`);
  lines.push(`ownerAgentId: ${sanitizeAscii(ownerAgentId || DEFAULT_CHAT_ID)}`);

  const logTail = Array.isArray(event?.logTail) ? event.logTail : [];
  if (logTail.length > 0) {
    lines.push("", "Log tail:");
    for (const l of logTail) lines.push(`  ${sanitizeAscii(l)}`);
  }
  if (commitStat) {
    lines.push("", "Failing commit stat:", commitStat);
  }
  if (recentCommits) {
    lines.push("", "Recent commits leading up to this failure:", recentCommits);
  }

  lines.push(
    "",
    "Instructions:",
    "1. Analyze what caused this CI failure, any prior commits or issues leading up to it, and the exact file/line/change responsible.",
    "2. If it is a clean, scoped fix you can verify locally, fix it directly: verify locally before pushing, never use npm, keep /home/dev/src/holyWisp pure C11, make SSH-signed commits as David Reed (plain ASCII, no AI attribution), and push as e9x.",
    `3. If the working tree has unrelated active edits or requires deeper domain ownership, hand off your root-cause analysis and exact fix instructions directly to the owning agent via agy_agents_send (or agy-agents send) ${sanitizeAscii(ownerAgentId || DEFAULT_CHAT_ID)} "<analysis and fix instructions>"`,
    `4. Report your findings and outcome directly to the owning agent (${sanitizeAscii(ownerAgentId || DEFAULT_CHAT_ID)}). Only notify lil xan (${DEFAULT_CHAT_ID}) when ownerAgentId is ${DEFAULT_CHAT_ID} or for host/infra-wide outages.`
  );
  return sanitizeAscii(lines.join("\n"));
}

function isModelsNotLoadedError(err) {
  const status = err?.statusCode;
  const msg = String(err?.message || err || "");
  return (status === 409 || /\b409\b/.test(msg)) && /has not read this account's models/i.test(msg);
}

export async function defaultDispatchCosTriage(
  event,
  {
    readCreds = readCosControlApiCreds,
    request = cosRequest,
    collectGit = collectRepoGitContext,
    model = process.env.CI_FIREHOSE_COS_MODEL || DEFAULT_COS_CI_MODEL,
    reasoningEffort = process.env.CI_FIREHOSE_COS_EFFORT || DEFAULT_COS_CI_EFFORT,
  } = {}
) {
  const toggle = String(process.env.CI_FIREHOSE_COS_TRIAGE ?? "1").trim().toLowerCase();
  if (toggle === "0" || toggle === "false" || toggle === "off") {
    return { ok: false, skipped: true, reason: "disabled" };
  }
  let creds = null;
  try {
    creds = readCreds();
  } catch {}
  if (!creds) {
    return { ok: false, skipped: true, reason: "cos_unavailable" };
  }
  try {
    const gitCtx = await collectGit(event);
    const ownerAgentId = resolveOwnerAgentForRepo(event?.repo);
    const resolvedProject = resolveCosProjectForRepo(event?.repo);
    const projectId = resolvedProject?.projectId || "";
    const text = buildCosCiTriagePrompt(event, { ...gitCtx, ownerAgentId });
    const reqOpts = { creds, timeoutMs: 10_000 };
    const inputId = crypto.randomUUID();
    const isProjectErr = (err) => {
      const s = err?.statusCode;
      return Boolean(projectId) && (s === 500 || s === 400 || s === 404);
    };
    const buildPayload = (id, { useModel = true, useProject = true } = {}) => {
      const p = { id, text };
      if (useModel && model && model !== "default") {
        p.model = model;
        p.reasoningEffort = reasoningEffort;
      }
      if (useProject && projectId) p.projectId = projectId;
      return p;
    };
    try {
      const resp = await request("POST", "/v1/inputs", buildPayload(inputId), reqOpts);
      return {
        ok: true,
        inputId,
        sessionId: resp?.sessionId || resp?.input?.sessionId || "",
        projectId,
        model,
        reasoningEffort,
        ownerAgentId,
      };
    } catch (err) {
      if (isProjectErr(err)) {
        // Retry once without projectId when COS returns 500/400/404 on project routing.
        const noProjInputId = crypto.randomUUID();
        const resp = await request("POST", "/v1/inputs", buildPayload(noProjInputId, { useProject: false }), reqOpts);
        return {
          ok: true,
          inputId: noProjInputId,
          sessionId: resp?.sessionId || resp?.input?.sessionId || "",
          projectId: "",
          model,
          reasoningEffort,
          ownerAgentId,
          droppedProjectId: true,
        };
      }
      if (!isModelsNotLoadedError(err)) throw err;
      await request("GET", "/v1/models", null, reqOpts).catch(() => null);
      const retryInputId = crypto.randomUUID();
      try {
        const resp = await request("POST", "/v1/inputs", buildPayload(retryInputId), reqOpts);
        return {
          ok: true,
          inputId: retryInputId,
          sessionId: resp?.sessionId || resp?.input?.sessionId || "",
          projectId,
          model,
          reasoningEffort,
          ownerAgentId,
          modelsRefreshed: true,
        };
      } catch (retryErr) {
        if (!isModelsNotLoadedError(retryErr)) throw retryErr;
        const fallbackInputId = crypto.randomUUID();
        const resp = await request("POST", "/v1/inputs", buildPayload(fallbackInputId, { useModel: false }), reqOpts);
        return {
          ok: true,
          inputId: fallbackInputId,
          sessionId: resp?.sessionId || resp?.input?.sessionId || "",
          projectId,
          model: "default",
          reasoningEffort: "default",
          ownerAgentId,
          modelsRefreshed: true,
          fallback: true,
        };
      }
    }
  } catch (err) {
    return { ok: false, error: sanitizeAscii(String(err?.message || err)) };
  }
}

export async function defaultSendChat(message, { chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID } = {}) {
  const cleanMsg = sanitizeAscii(message);
  await execFileAsync(
    "agy-agents",
    ["send", "--raw", "--title", "CI Firehose", chatId, cleanMsg],
    { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
  );
  return { ok: true, chatId };
}

export async function defaultFetchHolywispRuns() {
  const { stdout } = await execFileAsync("holywisp", ["ci", "runs"], {
    timeout: 20_000,
    maxBuffer: 50 * 1024 * 1024,
  });
  return parseHolywispRuns(stdout);
}

export async function defaultFetchHolywispLogs(runId) {
  try {
    const { stdout, stderr } = await execFileAsync("holywisp", ["ci", "logs", String(runId)], {
      timeout: 15_000,
      maxBuffer: 10 * 1024 * 1024,
    });
    return tailLines(stdout || stderr || "", HOLYWISP_LOG_TAIL_LINES);
  } catch {
    return [];
  }
}

export async function defaultFetchGhRunsForRepo(repo) {
  try {
    const { stdout } = await execFileAsync(
      "gh",
      [
        "run",
        "list",
        "-R",
        repo,
        "-L",
        "5",
        "--json",
        "databaseId,workflowName,headBranch,headSha,status,conclusion,createdAt,url",
      ],
      { timeout: 20_000, maxBuffer: 5 * 1024 * 1024 }
    );
    return parseGhRuns(repo, stdout);
  } catch {
    return [];
  }
}

export async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function worker() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await fn(items[idx], idx);
    }
  }
  const workers = Array.from({ length: Math.min(limit, items.length) }, () => worker());
  await Promise.all(workers);
  return results;
}

export async function fetchAllGhRuns(repos, { fetchRepo = defaultFetchGhRunsForRepo, concurrency = 5 } = {}) {
  const perRepo = await mapWithConcurrency(repos, concurrency, (repo) => fetchRepo(repo));
  return perRepo.flat();
}

export async function reconcileObservations(
  state,
  observations,
  {
    seedOnly = false,
    dryRun = false,
    fetchLogs = defaultFetchHolywispLogs,
    sendChat = defaultSendChat,
    dispatchCosTriage = undefined,
    eventsFile = null,
    chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
    now = () => new Date().toISOString(),
  } = {}
) {
  const effectiveDispatchCos =
    dispatchCosTriage !== undefined
      ? dispatchCosTriage
      : sendChat === defaultSendChat
        ? defaultDispatchCosTriage
        : null;
  const emitted = [];
  const seeded = [];

  for (const obs of observations) {
    const prev = state.tracks[obs.trackKey] || null;

    if (obs.outcome === "red") {
      const alreadyEmitted = Boolean(state.emittedRunKeys[obs.dedupeKey]);
      if (seedOnly) {
        if (!alreadyEmitted) {
          state.emittedRunKeys[obs.dedupeKey] = { type: "red", seeded: true, at: now() };
          seeded.push(obs);
        }
        state.tracks[obs.trackKey] = {
          source: obs.source,
          repo: obs.repo,
          branch: obs.branch || "",
          workflowOrBranch: obs.workflowOrBranch,
          runId: obs.runId,
          status: "red",
          conclusion: obs.conclusion || obs.state || "failure",
          sha: obs.sha || "",
          step: obs.step || "",
          exitCode: obs.exitCode ?? null,
          error: obs.error || "",
          url: obs.url || "",
          createdAt: obs.createdAt || now(),
          emittedRed: Boolean(prev?.emittedRed),
          lastRedRunId: obs.runId,
          updatedAt: now(),
        };
        continue;
      }

      if (!alreadyEmitted) {
        let logTail = obs.logTail || [];
        if (logTail.length === 0 && obs.source === "holywisp" && fetchLogs) {
          logTail = await fetchLogs(obs.runId);
        }
        const event = {
          ts: now(),
          type: "red",
          source: obs.source,
          repo: obs.repo,
          branch: obs.branch || "",
          workflowOrBranch: obs.workflowOrBranch,
          trackKey: obs.trackKey,
          runId: obs.runId,
          dedupeKey: obs.dedupeKey,
          sha: obs.sha || "",
          step: obs.step || "",
          exitCode: obs.exitCode ?? null,
          conclusion: obs.conclusion || obs.state || "failure",
          error: obs.error || "",
          url: obs.url || "",
          logTail,
        };
        let msg = formatAlertMessage(event);
        if (!dryRun) {
          if (typeof effectiveDispatchCos === "function") {
            const cosResult = await effectiveDispatchCos(event).catch((err) => ({
              ok: false,
              error: sanitizeAscii(String(err?.message || err)),
            }));
            event.cosTriage = cosResult;
            if (cosResult?.ok) {
              const label = formatCosModelLabel(
                cosResult.model || DEFAULT_COS_CI_MODEL,
                cosResult.reasoningEffort || DEFAULT_COS_CI_EFFORT
              );
              msg += `\nai triage: ${label} dispatched (input ${cosResult.inputId})`;
            } else if (cosResult?.skipped) {
              msg += `\nai triage: skipped (${cosResult.reason || "unavailable"})`;
            } else if (cosResult?.error) {
              msg += `\nai triage: error (${sanitizeAscii(cosResult.error)})`;
            }
          }
          await sendChat(msg, { chatId });
          const ownerChatId = resolveOwnerAgentForRepo(event.repo);
          if (ownerChatId && ownerChatId !== chatId) {
            await sendChat(msg, { chatId: ownerChatId }).catch(() => {});
          }
          if (eventsFile) appendEvent(eventsFile, event);
          state.emittedRunKeys[obs.dedupeKey] = { type: "red", at: event.ts };
        }
        emitted.push({ event, message: msg });
      }

      state.tracks[obs.trackKey] = {
        source: obs.source,
        repo: obs.repo,
        branch: obs.branch || "",
        workflowOrBranch: obs.workflowOrBranch,
        runId: obs.runId,
        status: "red",
        conclusion: obs.conclusion || obs.state || "failure",
        sha: obs.sha || "",
        step: obs.step || "",
        exitCode: obs.exitCode ?? null,
        error: obs.error || "",
        url: obs.url || "",
        createdAt: obs.createdAt || now(),
        emittedRed: !dryRun ? true : Boolean(prev?.emittedRed),
        lastRedRunId: obs.runId,
        updatedAt: now(),
      };
    } else if (obs.outcome === "green") {
      const greenDedupeKey = `${obs.dedupeKey}:green`;
      const wasEmittedRed = Boolean(prev?.emittedRed);
      const alreadyEmittedGreen = Boolean(state.emittedRunKeys[greenDedupeKey]);

      if (!seedOnly && wasEmittedRed && !alreadyEmittedGreen) {
        const event = {
          ts: now(),
          type: "green",
          source: obs.source,
          repo: obs.repo,
          branch: obs.branch || "",
          workflowOrBranch: obs.workflowOrBranch,
          trackKey: obs.trackKey,
          runId: obs.runId,
          dedupeKey: greenDedupeKey,
          prevRedRunId: prev?.lastRedRunId || prev?.runId || "",
          sha: obs.sha || "",
          conclusion: "success",
          url: obs.url || "",
        };
        const msg = formatAlertMessage(event);
        if (!dryRun) {
          await sendChat(msg, { chatId });
          if (eventsFile) appendEvent(eventsFile, event);
          state.emittedRunKeys[greenDedupeKey] = { type: "green", at: event.ts };
        }
        emitted.push({ event, message: msg });
      }

      state.tracks[obs.trackKey] = {
        source: obs.source,
        repo: obs.repo,
        branch: obs.branch || "",
        workflowOrBranch: obs.workflowOrBranch,
        runId: obs.runId,
        status: "green",
        conclusion: "success",
        sha: obs.sha || "",
        step: "",
        exitCode: 0,
        error: "",
        url: obs.url || "",
        createdAt: obs.createdAt || now(),
        emittedRed: false,
        lastRedRunId: prev?.lastRedRunId || "",
        updatedAt: now(),
      };
    }
  }

  return { emitted, seeded };
}

export function normalizeLocalInput(input, now = () => new Date().toISOString()) {
  const repo = sanitizeAscii(input.repo || "local").trim();
  const step = sanitizeAscii(input.step || "command").trim();
  const branch = sanitizeAscii(input.branch || "").trim();
  const exitCode = input.exitCode != null ? Number(input.exitCode) : input.exit != null ? Number(input.exit) : 1;
  const rawState = String(input.state || (exitCode === 0 ? "success" : "failure")).toLowerCase();
  const outcome = normalizeOutcome(rawState, rawState) === "green" ? "green" : "red";
  const workflowOrBranch = branch ? `${step}@${branch}` : step;
  const runId = String(input.runId || `${Date.now()}-${crypto.randomBytes(3).toString("hex")}`);
  const trackKey = makeTrackKey("local", repo, workflowOrBranch);
  const dedupeKey = makeDedupeKey("local", repo, workflowOrBranch, runId);

  let logTail = [];
  if (Array.isArray(input.logTail)) {
    logTail = input.logTail.slice(-LOCAL_LOG_TAIL_LINES).map((l) => sanitizeAscii(l));
  } else if (typeof input.log === "string" && input.log.trim()) {
    const candidate = input.log.trim();
    if (!candidate.includes("\n") && candidate.length < 512 && fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      logTail = tailLines(fs.readFileSync(candidate, "utf8"), LOCAL_LOG_TAIL_LINES);
    } else {
      logTail = tailLines(candidate, LOCAL_LOG_TAIL_LINES);
    }
  }

  return {
    source: "local",
    repo,
    branch,
    workflowOrBranch,
    trackKey,
    runId,
    dedupeKey,
    outcome,
    state: outcome === "green" ? "success" : "failure",
    conclusion: outcome === "green" ? "success" : "failure",
    sha: sanitizeAscii(input.sha || "").trim(),
    step,
    exitCode: Number.isFinite(exitCode) ? exitCode : 1,
    error: sanitizeAscii(input.error || "").trim(),
    url: sanitizeAscii(input.url || "").trim(),
    logTail,
    createdAt: input.ts || now(),
  };
}

export async function emitLocalEvent(
  input,
  {
    stateDir = process.env.CI_FIREHOSE_STATE_DIR || DEFAULT_STATE_DIR,
    sendChat = defaultSendChat,
    chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
    noChat = false,
    now = () => new Date().toISOString(),
  } = {}
) {
  const paths = ensureStateDirs(stateDir);
  const state = loadState(paths.stateFile);
  const obs = normalizeLocalInput(input, now);

  const sender = noChat ? async () => ({ ok: true, skipped: true }) : sendChat;
  const { emitted } = await reconcileObservations(state, [obs], {
    seedOnly: false,
    dryRun: false,
    sendChat: sender,
    eventsFile: paths.eventsFile,
    chatId,
    now,
  });

  saveState(paths.stateFile, state);
  return { obs, emitted };
}

export async function processInboxDir({
  stateDir = process.env.CI_FIREHOSE_STATE_DIR || DEFAULT_STATE_DIR,
  sendChat = defaultSendChat,
  chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
  dryRun = false,
  now = () => new Date().toISOString(),
} = {}) {
  const paths = ensureStateDirs(stateDir);
  let files;
  try {
    files = fs
      .readdirSync(paths.inboxDir)
      .filter((f) => f.endsWith(".json"))
      .sort();
  } catch {
    return { processed: 0, emitted: [], failed: 0 };
  }

  if (files.length === 0) return { processed: 0, emitted: [], failed: 0 };

  const state = loadState(paths.stateFile);
  const allEmitted = [];
  let processed = 0;
  let failed = 0;

  for (const file of files) {
    const full = path.join(paths.inboxDir, file);
    try {
      const st = fs.statSync(full);
      if (!st.isFile()) continue;
      const raw = JSON.parse(fs.readFileSync(full, "utf8"));
      const obs = normalizeLocalInput(raw, now);
      const { emitted } = await reconcileObservations(state, [obs], {
        seedOnly: false,
        dryRun,
        sendChat,
        eventsFile: paths.eventsFile,
        chatId,
        now,
      });
      allEmitted.push(...emitted);
      processed += 1;
      if (!dryRun) {
        fs.unlinkSync(full);
      }
    } catch {
      failed += 1;
      if (!dryRun) {
        fs.mkdirSync(paths.inboxFailedDir, { recursive: true });
        try {
          fs.renameSync(full, path.join(paths.inboxFailedDir, `${Date.now()}-${file}`));
        } catch {}
      }
    }
  }

  if (!dryRun) {
    saveState(paths.stateFile, state);
  }
  return { processed, emitted: allEmitted, failed };
}

export async function runWrapCommand(
  cmdArgs,
  {
    repo,
    step = "",
    branch = "",
    sha = "",
    url = "",
    stateDir = process.env.CI_FIREHOSE_STATE_DIR || DEFAULT_STATE_DIR,
    sendChat = defaultSendChat,
    chatId = process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID,
    noChat = false,
    streamOutput = true,
  } = {}
) {
  if (!Array.isArray(cmdArgs) || cmdArgs.length === 0) {
    throw new Error("wrap requires a command after --");
  }
  const effectiveStep = step || cmdArgs.join(" ").slice(0, 60);
  const chunks = [];
  let bufferedBytes = 0;
  const maxCaptureBytes = 512 * 1024;

  const exitCode = await new Promise((resolve, reject) => {
    const child = spawn(cmdArgs[0], cmdArgs.slice(1), {
      stdio: ["inherit", "pipe", "pipe"],
    });
    const onData = (targetStream) => (chunk) => {
      if (streamOutput) targetStream.write(chunk);
      chunks.push(chunk);
      bufferedBytes += chunk.length;
      while (bufferedBytes > maxCaptureBytes && chunks.length > 1) {
        const dropped = chunks.shift();
        bufferedBytes -= dropped.length;
      }
    };
    child.stdout.on("data", onData(process.stdout));
    child.stderr.on("data", onData(process.stderr));
    child.on("error", reject);
    child.on("close", (code, signal) => {
      if (code != null) resolve(code);
      else if (signal) resolve(128);
      else resolve(1);
    });
  });

  const combined = Buffer.concat(chunks).toString("utf8");
  const logTail = tailLines(combined, LOCAL_LOG_TAIL_LINES);

  if (exitCode !== 0) {
    await emitLocalEvent(
      {
        repo: repo || path.basename(process.cwd()),
        step: effectiveStep,
        branch,
        sha,
        url,
        exitCode,
        state: "failure",
        logTail,
      },
      { stateDir, sendChat, chatId, noChat }
    );
  } else {
    // Emit recovery only if this local track was previously emitted red
    const paths = ensureStateDirs(stateDir);
    const state = loadState(paths.stateFile);
    const workflowOrBranch = branch ? `${effectiveStep}@${branch}` : effectiveStep;
    const trackKey = makeTrackKey("local", repo || path.basename(process.cwd()), workflowOrBranch);
    if (state.tracks[trackKey]?.emittedRed) {
      await emitLocalEvent(
        {
          repo: repo || path.basename(process.cwd()),
          step: effectiveStep,
          branch,
          sha,
          url,
          exitCode: 0,
          state: "success",
        },
        { stateDir, sendChat, chatId, noChat }
      );
    }
  }

  return { exitCode, logTail };
}

export function getCurrentRedTracks(state) {
  return Object.values(state.tracks || {})
    .filter((t) => t && t.status === "red")
    .sort((a, b) => {
      const s = String(a.source).localeCompare(String(b.source));
      if (s !== 0) return s;
      const r = String(a.repo).localeCompare(String(b.repo));
      if (r !== 0) return r;
      return String(a.workflowOrBranch).localeCompare(String(b.workflowOrBranch));
    });
}

export function formatStatusReport(redTracks, meta = {}) {
  const lines = [];
  const header = `CI Firehose status: ${redTracks.length} red track(s)`;
  lines.push(header);
  if (meta.reposChecked != null) {
    lines.push(`sources: holywisp + gh (${meta.reposChecked} repos) + local`);
  }
  if (redTracks.length === 0) {
    lines.push("All tracked CI runs are green.");
    return lines.join("\n");
  }
  for (const t of redTracks) {
    const shortSha = t.sha ? String(t.sha).slice(0, 7) : "-";
    const detail = [
      `[${t.source}]`,
      `${t.repo}`,
      `${t.workflowOrBranch}`,
      `run=${t.runId}`,
      `sha=${shortSha}`,
      t.step ? `step=${t.step}` : "",
      t.exitCode != null ? `exit=${t.exitCode}` : "",
      t.error ? `err="${sanitizeAscii(t.error)}"` : "",
      t.url ? t.url : "",
    ]
      .filter(Boolean)
      .join(" ");
    lines.push(`  - ${detail}`);
  }
  return lines.join("\n");
}

function parseFlags(argv) {
  const flags = {};
  const positional = [];
  let dashDash = null;
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--") {
      dashDash = argv.slice(i + 1);
      break;
    }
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
    } else if (a === "-n" && argv[i + 1] !== undefined) {
      flags.n = argv[++i];
    } else if (a === "-h") {
      flags.help = true;
    } else {
      positional.push(a);
    }
  }
  return { flags, positional, dashDash };
}

function printHelp() {
  console.log(
    [
      "Usage: ci-firehose <command> [options]",
      "",
      "Commands:",
      "  status [--json] [--cached]                    Show all currently red runs",
      "  scan [--once] [--emit] [--emit-existing]      Poll all sources once",
      "  watch [--emit-existing]                       Run continuous daemon",
      "  emit --repo <r> --step <s> --exit <c> [...]   Record and emit a local event",
      "  wrap --repo <r> [--step <s>] -- <cmd...>      Run command and emit on failure",
      "  tail [-n 20] [--json]                         Show recent events from events.jsonl",
      "",
      "Env:",
      `  CI_FIREHOSE_CHAT_ID    Target Antigravity chat (default ${DEFAULT_CHAT_ID})`,
      `  CI_FIREHOSE_STATE_DIR  State directory (default ${DEFAULT_STATE_DIR})`,
      "  CI_FIREHOSE_REPOS      Optional comma/space list of owner/repo for GH Actions",
    ].join("\n")
  );
}

async function runFullScan({
  stateDir,
  emit = false,
  emitExisting = false,
  chatId,
  dryRun = false,
}) {
  const paths = ensureStateDirs(stateDir);
  const state = loadState(paths.stateFile);
  const repos = await discoverGithubRepos();

  const [hwObs, ghObs] = await Promise.all([
    defaultFetchHolywispRuns().catch(() => []),
    fetchAllGhRuns(repos).catch(() => []),
  ]);

  const seedOnly = emit ? !state.seeded && !emitExisting : false;
  const effectiveDryRun = !emit || dryRun;

  const { emitted, seeded } = await reconcileObservations(state, [...hwObs, ...ghObs], {
    seedOnly,
    dryRun: effectiveDryRun,
    fetchLogs: defaultFetchHolywispLogs,
    sendChat: defaultSendChat,
    eventsFile: paths.eventsFile,
    chatId,
  });

  if (emit && !dryRun) {
    if (!state.seeded) {
      state.seeded = true;
      state.seededAt = new Date().toISOString();
    }
    saveState(paths.stateFile, state);
  }

  const inboxRes = await processInboxDir({
    stateDir,
    sendChat: defaultSendChat,
    chatId,
    dryRun: effectiveDryRun,
  });

  // Reload state if inbox updated it
  const finalState = !effectiveDryRun ? loadState(paths.stateFile) : state;
  return {
    repos,
    hwCount: hwObs.length,
    ghCount: ghObs.length,
    emitted: [...emitted, ...inboxRes.emitted],
    seeded,
    inboxProcessed: inboxRes.processed,
    redTracks: getCurrentRedTracks(finalState),
  };
}

async function runWatch({
  stateDir,
  chatId,
  emitExisting = false,
  holywispIntervalMs = DEFAULT_HOLYWISP_INTERVAL_MS,
  ghIntervalMs = DEFAULT_GH_INTERVAL_MS,
  inboxIntervalMs = DEFAULT_INBOX_INTERVAL_MS,
}) {
  const paths = ensureStateDirs(stateDir);
  let state = loadState(paths.stateFile);
  let running = true;
  let hwBusy = false;
  let ghBusy = false;
  let inboxBusy = false;
  let auditBusy = false;
  const auditIntervalMs = Math.max(15_000, Number(process.env.CI_FIREHOSE_AUDIT_INTERVAL_MS) || 60_000);
  const auditsEnabled = !["0", "false", "off"].includes(
    String(process.env.CI_FIREHOSE_AUDIT ?? "1").trim().toLowerCase()
  );

  const log = (msg) => {
    process.stdout.write(`[${new Date().toISOString()}] ci-firehose: ${sanitizeAscii(msg)}\n`);
  };

  // Initial pass: seed historical failures on first boot unless --emit-existing
  const repos = await discoverGithubRepos();
  log(`starting watch (chat=${chatId}, ghRepos=${repos.length}, seeded=${state.seeded})`);

  const seedOnly = !state.seeded && !emitExisting;
  const [hwInit, ghInit] = await Promise.all([
    defaultFetchHolywispRuns().catch((err) => {
      log(`initial holywisp poll error: ${err.message}`);
      return [];
    }),
    fetchAllGhRuns(repos).catch((err) => {
      log(`initial gh poll error: ${err.message}`);
      return [];
    }),
  ]);

  const initRes = await reconcileObservations(state, [...hwInit, ...ghInit], {
    seedOnly,
    dryRun: false,
    fetchLogs: defaultFetchHolywispLogs,
    sendChat: defaultSendChat,
    eventsFile: paths.eventsFile,
    chatId,
  });
  if (!state.seeded) {
    state.seeded = true;
    state.seededAt = new Date().toISOString();
  }
  saveState(paths.stateFile, state);
  log(
    `initial pass complete (hwTracks=${hwInit.length}, ghTracks=${ghInit.length}, seeded=${initRes.seeded.length}, emitted=${initRes.emitted.length})`
  );

  const drainInbox = async () => {
    if (!running || inboxBusy) return;
    inboxBusy = true;
    try {
      const res = await processInboxDir({ stateDir, sendChat: defaultSendChat, chatId });
      if (res.processed > 0 || res.failed > 0) {
        log(`inbox processed=${res.processed} emitted=${res.emitted.length} failed=${res.failed}`);
      }
    } catch (err) {
      log(`inbox error: ${err.message}`);
    } finally {
      inboxBusy = false;
    }
  };

  const pollHolywisp = async () => {
    if (!running || hwBusy) return;
    hwBusy = true;
    try {
      const obs = await defaultFetchHolywispRuns();
      state = loadState(paths.stateFile);
      const res = await reconcileObservations(state, obs, {
        seedOnly: false,
        dryRun: false,
        fetchLogs: defaultFetchHolywispLogs,
        sendChat: defaultSendChat,
        eventsFile: paths.eventsFile,
        chatId,
      });
      saveState(paths.stateFile, state);
      if (res.emitted.length > 0) {
        log(`holywisp emitted ${res.emitted.length} event(s)`);
      }
    } catch (err) {
      log(`holywisp poll error: ${err.message}`);
    } finally {
      hwBusy = false;
    }
  };

  const pollGh = async () => {
    if (!running || ghBusy) return;
    ghBusy = true;
    try {
      const currentRepos = await discoverGithubRepos();
      const obs = await fetchAllGhRuns(currentRepos);
      state = loadState(paths.stateFile);
      const res = await reconcileObservations(state, obs, {
        seedOnly: false,
        dryRun: false,
        fetchLogs: defaultFetchHolywispLogs,
        sendChat: defaultSendChat,
        eventsFile: paths.eventsFile,
        chatId,
      });
      saveState(paths.stateFile, state);
      if (res.emitted.length > 0) {
        log(`gh emitted ${res.emitted.length} event(s)`);
      }
    } catch (err) {
      log(`gh poll error: ${err.message}`);
    } finally {
      ghBusy = false;
    }
  };

  const pollAudits = async () => {
    if (!auditsEnabled || !running || auditBusy) return;
    auditBusy = true;
    try {
      const currentRepos = await discoverGithubRepos();
      const [hwObs, ghObs] = await Promise.all([
        defaultFetchHolywispRuns().catch(() => []),
        fetchAllGhRuns(currentRepos).catch(() => []),
      ]);
      const commitMap = new Map();
      for (const obs of [...hwObs, ...ghObs]) {
        if (!obs || !obs.repo || !obs.sha) continue;
        const k = `${String(obs.repo).toLowerCase()}@${String(obs.sha).toLowerCase()}`;
        if (!commitMap.has(k)) {
          commitMap.set(k, {
            repo: obs.repo,
            sha: obs.sha,
            branch: obs.branch || "",
            ciStatus: obs.outcome || obs.state || "",
            ciUrl: obs.url || "",
          });
        }
      }
      const openPrLists = await mapWithConcurrency(currentRepos, 4, async (repo) => {
        try {
          const { stdout } = await execFileAsync(
            "gh",
            ["pr", "list", "-R", repo, "--state", "open", "-L", "10", "--json", "number,headRefOid"],
            { timeout: 15_000, maxBuffer: 2 * 1024 * 1024 }
          );
          const rows = JSON.parse(stdout || "[]");
          return Array.isArray(rows)
            ? rows
                .filter((r) => r && r.number && r.headRefOid)
                .map((r) => ({ repo, prNumber: r.number, headSha: r.headRefOid }))
            : [];
        } catch {
          return [];
        }
      });
      const prs = openPrLists.flat();
      const auditState = loadState(paths.stateFile);
      const seedAudits = !auditState.auditsSeeded;
      const persistAuditState = (srcState) => {
        const latest = loadState(paths.stateFile);
        latest.auditsSeeded = Boolean(latest.auditsSeeded || srcState.auditsSeeded);
        latest.auditedCommits = { ...(latest.auditedCommits || {}), ...(srcState.auditedCommits || {}) };
        latest.auditedPrs = { ...(latest.auditedPrs || {}), ...(srcState.auditedPrs || {}) };
        latest.cosThreads = { ...(latest.cosThreads || {}), ...(srcState.cosThreads || {}) };
        saveState(paths.stateFile, latest);
      };
      const getRepoThread = (repo) => {
        const repoKey = String(repo || "").toLowerCase();
        const existing = auditState.cosThreads?.[repoKey];
        const proj = resolveCosProjectForRepo(repo);
        return {
          repoKey,
          projectId: existing?.projectId || proj?.projectId || "",
          sessionId: existing?.sessionId || "",
        };
      };
      const recordRepoThread = (repoKey, projectId, sessionId) => {
        if (!repoKey || !sessionId) return;
        auditState.cosThreads = auditState.cosThreads || {};
        auditState.cosThreads[repoKey] = {
          projectId: projectId || "",
          sessionId,
          updatedAt: new Date().toISOString(),
        };
        persistAuditState(auditState);
      };
      const res = await reconcileCommitAndPrAudits(
        auditState,
        { commits: [...commitMap.values()], prs },
        {
          seedOnly: seedAudits,
          dryRun: false,
          auditCommitFn: async (c) => {
            const key = `${String(c.repo).toLowerCase()}@${String(c.sha).toLowerCase()}`;
            auditState.auditedCommits = auditState.auditedCommits || {};
            auditState.auditedCommits[key] = { at: new Date().toISOString(), inFlight: true };
            persistAuditState(auditState);
            const thr = getRepoThread(c.repo);
            const aRes = await auditCommit({
              ...c,
              chatId,
              projectId: thr.projectId,
              sessionId: thr.sessionId,
            });
            recordRepoThread(thr.repoKey, thr.projectId, aRes?.auditRes?.sessionId || "");
            return aRes;
          },
          auditPrFn: async (p) => {
            const key = `${String(p.repo).toLowerCase()}#${p.prNumber}@${String(p.headSha).toLowerCase()}`;
            auditState.auditedPrs = auditState.auditedPrs || {};
            auditState.auditedPrs[key] = { at: new Date().toISOString(), inFlight: true };
            persistAuditState(auditState);
            const thr = getRepoThread(p.repo);
            const pRes = await auditPr({ ...p, chatId });
            recordRepoThread(thr.repoKey, thr.projectId, pRes?.auditRes?.sessionId || "");
            return pRes;
          },
        }
      );
      auditState.auditsSeeded = true;
      persistAuditState(auditState);
      if (res.audited.length > 0 || res.seeded.length > 0) {
        log(`audits seeded=${res.seeded.length} audited=${res.audited.length}`);
      }
    } catch (err) {
      log(`audit poll error: ${err.message}`);
    } finally {
      auditBusy = false;
    }
  };

  await drainInbox();
  void pollAudits();

  const hwTimer = setInterval(pollHolywisp, holywispIntervalMs);
  const ghTimer = setInterval(pollGh, ghIntervalMs);
  const inboxTimer = setInterval(drainInbox, inboxIntervalMs);
  const auditTimer = setInterval(pollAudits, auditIntervalMs);

  let watcher = null;
  try {
    watcher = fs.watch(paths.inboxDir, () => {
      void drainInbox();
    });
  } catch {
    // Fallback to interval polling only
  }

  await new Promise((resolve) => {
    const shutdown = (sig) => {
      if (!running) return;
      running = false;
      log(`received ${sig}, shutting down`);
      clearInterval(hwTimer);
      clearInterval(ghTimer);
      clearInterval(inboxTimer);
      clearInterval(auditTimer);
      try {
        watcher?.close();
      } catch {}
      resolve();
    };
    process.on("SIGTERM", () => shutdown("SIGTERM"));
    process.on("SIGINT", () => shutdown("SIGINT"));
  });
  return 0;
}

export async function runCli(argv = process.argv.slice(2)) {
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h" || cmd === "help") {
    printHelp();
    return 0;
  }

  const { flags, dashDash } = parseFlags(argv.slice(1));
  if (flags.help) {
    printHelp();
    return 0;
  }

  const stateDir = String(flags["state-dir"] || process.env.CI_FIREHOSE_STATE_DIR || DEFAULT_STATE_DIR);
  const chatId = String(flags["chat-id"] || process.env.CI_FIREHOSE_CHAT_ID || DEFAULT_CHAT_ID);

  if (cmd === "status") {
    const paths = ensureStateDirs(stateDir);
    if (flags.cached) {
      const state = loadState(paths.stateFile);
      const redTracks = getCurrentRedTracks(state);
      console.log(flags.json ? JSON.stringify(redTracks, null, 2) : formatStatusReport(redTracks));
      return 0;
    }
    const res = await runFullScan({ stateDir, emit: false, chatId, dryRun: true });
    console.log(
      flags.json
        ? JSON.stringify({ redCount: res.redTracks.length, redTracks: res.redTracks, reposChecked: res.repos.length }, null, 2)
        : formatStatusReport(res.redTracks, { reposChecked: res.repos.length })
    );
    return 0;
  }

  if (cmd === "scan") {
    const emit = Boolean(flags.emit);
    const emitExisting = Boolean(flags["emit-existing"]);
    const res = await runFullScan({ stateDir, emit, emitExisting, chatId, dryRun: !emit });
    if (flags.json) {
      console.log(
        JSON.stringify(
          {
            emit,
            reposChecked: res.repos.length,
            hwTracks: res.hwCount,
            ghTracks: res.ghCount,
            seededCount: res.seeded.length,
            emittedCount: res.emitted.length,
            inboxProcessed: res.inboxProcessed,
            redCount: res.redTracks.length,
            redTracks: res.redTracks,
          },
          null,
          2
        )
      );
    } else {
      console.log(formatStatusReport(res.redTracks, { reposChecked: res.repos.length }));
      console.log(
        `scan summary: emit=${emit} seeded=${res.seeded.length} emitted=${res.emitted.length} inbox=${res.inboxProcessed}`
      );
    }
    return 0;
  }

  if (cmd === "watch") {
    const hwSec = Number(flags["holywisp-interval"]) || DEFAULT_HOLYWISP_INTERVAL_MS / 1000;
    const ghSec = Number(flags["gh-interval"]) || DEFAULT_GH_INTERVAL_MS / 1000;
    const inboxSec = Number(flags["inbox-interval"]) || DEFAULT_INBOX_INTERVAL_MS / 1000;
    return runWatch({
      stateDir,
      chatId,
      emitExisting: Boolean(flags["emit-existing"]),
      holywispIntervalMs: Math.max(1000, hwSec * 1000),
      ghIntervalMs: Math.max(5000, ghSec * 1000),
      inboxIntervalMs: Math.max(500, inboxSec * 1000),
    });
  }

  if (cmd === "emit") {
    const repo = flags.repo;
    const step = flags.step;
    const exitVal = flags.exit;
    if (!repo || !step || exitVal === undefined) {
      throw new Error("emit requires --repo <repo> --step <step> --exit <code>");
    }
    const res = await emitLocalEvent(
      {
        repo,
        step,
        exitCode: Number(exitVal),
        branch: flags.branch || "",
        sha: flags.sha || "",
        log: flags.log || "",
        url: flags.url || "",
        state: flags.state || "",
        runId: flags["run-id"] || "",
      },
      { stateDir, chatId, noChat: Boolean(flags["no-chat"]) }
    );
    if (flags.json) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`emitted ${res.obs.outcome} event: ${res.obs.dedupeKey} (sent=${res.emitted.length})`);
    }
    return 0;
  }

  if (cmd === "wrap") {
    if (!dashDash || dashDash.length === 0) {
      throw new Error("wrap requires -- <cmd...>");
    }
    const { exitCode } = await runWrapCommand(dashDash, {
      repo: flags.repo || path.basename(process.cwd()),
      step: flags.step || "",
      branch: flags.branch || "",
      sha: flags.sha || "",
      url: flags.url || "",
      stateDir,
      chatId,
      noChat: Boolean(flags["no-chat"]),
    });
    return exitCode;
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
      chatId,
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
      chatId,
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (cmd === "tail") {
    const count = Number(flags.n) || 20;
    const paths = getStatePaths(stateDir);
    const events = readTailEvents(paths.eventsFile, count);
    if (flags.json) {
      console.log(JSON.stringify(events, null, 2));
      return 0;
    }
    if (events.length === 0) {
      console.log("No events recorded.");
      return 0;
    }
    for (const ev of events) {
      if (ev.raw) {
        console.log(ev.raw);
      } else {
        console.log(
          `${ev.ts || "-"} [${String(ev.type || "event").toUpperCase()}] ${ev.source || "?"} ${ev.repo || "?"} ${ev.workflowOrBranch || ""} run=${ev.runId || "-"} ${ev.error || ev.url || ""}`.trim()
        );
      }
    }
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
  runCli().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`ci-firehose error: ${err?.message || err}`);
      process.exit(1);
    }
  );
}
