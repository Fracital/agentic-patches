"use strict";

const fs = require("fs");
const path = require("path");

const winLedger = require("./winAgentMistakesLedger.js");
const {
  AGENT_MISTAKES_LEDGER_FILENAME,
  PREVENTION_RULES_OPEN_TAG,
  PREVENTION_RULES_CLOSE_TAG,
  formatMistakeLedgerEntry,
  appendMistakeToLedger,
  parseMistakesLedger,
  readMistakesLedger,
  selectRelevantPreventionRules,
  buildPreventionRulesBlock,
  injectPreventionRulesIntoBrief,
} = winLedger;

const POLICER_ROLE = "Policer";
const POLICER_SWARM_NAME = "policer";
const POLICER_DEFAULT_MODEL = "Gemini Helium (Medium)";
const MAX_INHERITED_CONTEXT_CHARS = 1200;

// Concrete defaults chosen from real Antigravity worker turnaround times so
// normal multi-step edits complete undisturbed while wedged workers get cut fast.
const DEFAULT_POLICER_THRESHOLDS = Object.freeze({
  maxElapsedMs: 15 * 60 * 1000,
  maxSilentMs: 3 * 60 * 1000,
  maxNoToolCallsMs: 90 * 1000,
  maxRepeatedFailingActions: 3,
  maxRetryLoopCount: 4,
  maxIdleUnfinishedMs: 60 * 1000,
});

// Bounds keep replacement spawns from causing a spawn storm and align total
// live workers with DEFAULT_SWARM_MAX_FANOUT (6) in personaMod.js.
const DEFAULT_POLICER_LIMITS = Object.freeze({
  minWorkersForAutoSpawn: 2,
  maxReplacementsPerTask: 2,
  maxTotalLiveWorkers: 6,
});

const PROTECTED_ROLE_TOKENS = new Set([
  "coordinator",
  "kali-neon",
  "kalineon",
  "orchestrator",
  "main-worker",
  "main_worker",
  "mainworker",
  "policer",
  "orchestrator-policer",
  "orchestrator_policer",
]);

const LIVE_WORKER_STATES = new Set([
  "working",
  "running",
  "active",
  "waiting",
  "idle",
  "pending",
  "starting",
  "unknown",
]);

const IDLE_WORKER_STATES = new Set(["waiting", "idle", "stopped"]);
const TERMINAL_WORKER_STATES = new Set(["killed", "done", "completed", "finished", "cancelled", "canceled"]);

function normalizeToken(value) {
  return String(value || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function cleanSingleLine(value, maxLen = 280) {
  const text = String(value == null ? "" : value)
    .replace(/\r?\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!text) return "";
  if (text.length <= maxLen) return text;
  return `${text.slice(0, Math.max(0, maxLen - 3)).trimEnd()}...`;
}

function parsePositiveInt(raw, fallback, minVal = 1) {
  if (raw === null || raw === undefined || raw === "") return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < minVal) return fallback;
  return Math.floor(n);
}

function resolvePolicerThresholds(overrides = null) {
  const src = overrides && typeof overrides === "object" ? overrides : {};
  return {
    maxElapsedMs: parsePositiveInt(
      src.maxElapsedMs ?? process.env.AGY_POLICER_MAX_ELAPSED_MS,
      DEFAULT_POLICER_THRESHOLDS.maxElapsedMs,
      1000
    ),
    maxSilentMs: parsePositiveInt(
      src.maxSilentMs ?? process.env.AGY_POLICER_MAX_SILENT_MS,
      DEFAULT_POLICER_THRESHOLDS.maxSilentMs,
      1000
    ),
    maxNoToolCallsMs: parsePositiveInt(
      src.maxNoToolCallsMs ?? process.env.AGY_POLICER_MAX_NO_TOOL_CALLS_MS,
      DEFAULT_POLICER_THRESHOLDS.maxNoToolCallsMs,
      1000
    ),
    maxRepeatedFailingActions: parsePositiveInt(
      src.maxRepeatedFailingActions ?? process.env.AGY_POLICER_MAX_REPEATED_FAILS,
      DEFAULT_POLICER_THRESHOLDS.maxRepeatedFailingActions,
      1
    ),
    maxRetryLoopCount: parsePositiveInt(
      src.maxRetryLoopCount ?? process.env.AGY_POLICER_MAX_RETRY_LOOPS,
      DEFAULT_POLICER_THRESHOLDS.maxRetryLoopCount,
      1
    ),
    maxIdleUnfinishedMs: parsePositiveInt(
      src.maxIdleUnfinishedMs ?? process.env.AGY_POLICER_MAX_IDLE_UNFINISHED_MS,
      DEFAULT_POLICER_THRESHOLDS.maxIdleUnfinishedMs,
      1000
    ),
  };
}

function resolvePolicerLimits(overrides = null) {
  const src = overrides && typeof overrides === "object" ? overrides : {};
  return {
    minWorkersForAutoSpawn: parsePositiveInt(
      src.minWorkersForAutoSpawn ?? process.env.AGY_POLICER_MIN_WORKERS,
      DEFAULT_POLICER_LIMITS.minWorkersForAutoSpawn,
      1
    ),
    maxReplacementsPerTask: parsePositiveInt(
      src.maxReplacementsPerTask ?? process.env.AGY_POLICER_MAX_REPLACEMENTS_PER_TASK,
      DEFAULT_POLICER_LIMITS.maxReplacementsPerTask,
      0
    ),
    maxTotalLiveWorkers: parsePositiveInt(
      src.maxTotalLiveWorkers ?? process.env.AGY_POLICER_MAX_LIVE_WORKERS,
      DEFAULT_POLICER_LIMITS.maxTotalLiveWorkers,
      1
    ),
  };
}

function isPolicerWorker(worker) {
  if (!worker || typeof worker !== "object") return false;
  if (worker.isPolicer === true) return true;
  const tokens = [normalizeToken(worker.name), normalizeToken(worker.role), normalizeToken(worker.rosterName)];
  return tokens.some((t) => t === "policer" || t === "orchestrator-policer");
}

function isProtectedWorker(worker) {
  if (!worker || typeof worker !== "object") return false;
  if (worker.isCoordinator === true || worker.isMainWorker === true || worker.isPolicer === true || worker.protected === true) {
    return true;
  }
  const tokens = [
    normalizeToken(worker.name),
    normalizeToken(worker.role),
    normalizeToken(worker.rosterName),
    normalizeToken(worker.id),
  ].filter(Boolean);
  return tokens.some((t) => PROTECTED_ROLE_TOKENS.has(t));
}

function isLiveWorkerState(state) {
  const norm = String(state || "unknown").trim().toLowerCase() || "unknown";
  return LIVE_WORKER_STATES.has(norm);
}

function buildPolicerBrief(opts = {}) {
  const thresholds = resolvePolicerThresholds(opts.thresholds);
  const limits = resolvePolicerLimits(opts.limits);
  const workspaceRoot = cleanSingleLine(opts.workspaceRoot || "<workspace_root>", 240) || "<workspace_root>";
  const mechanism = String(opts.mechanism || "invoke_subagent").trim().toLowerCase() === "swarm" ? "swarm" : "invoke_subagent";
  const killPath =
    mechanism === "swarm"
      ? 'swarm{action: "kill", name: "<worker>"}'
      : 'manage_subagents{Action: "kill", ConversationIds: ["<id>"]} (or swarm{action: "kill", name: "<worker>"} for swarm seats)';

  return [
    "You are the Policer subagent for this orchestrator run.",
    "",
    "Ownership:",
    "- Monitor active worker subagents using observable runtime signals (elapsed time, time since last progress or board post, tool call activity, completion status, repeated failing actions, retry loops, and idle-with-unfinished-task state).",
    "- Evaluate every non-protected active worker against these concrete thresholds:",
    `  - maxElapsedMs: ${thresholds.maxElapsedMs} ms without finishing or posting a result.`,
    `  - maxSilentMs: ${thresholds.maxSilentMs} ms since last progress signal, tool call, or board post.`,
    `  - maxNoToolCallsMs: ${thresholds.maxNoToolCallsMs} ms elapsed with 0 tool calls and no result posted.`,
    `  - maxRepeatedFailingActions: ${thresholds.maxRepeatedFailingActions} repeated identical failing actions.`,
    `  - maxRetryLoopCount: ${thresholds.maxRetryLoopCount} consecutive retries without progress.`,
    `  - maxIdleUnfinishedMs: ${thresholds.maxIdleUnfinishedMs} ms idle/waiting/stopped with task unfinished.`,
    `- Cut any failing worker immediately through the existing kill path: ${killPath}.`,
    "- Before cutting, record an audit reason with worker id, tripped signal, and measured vs threshold numbers.",
    "- Never cut a worker that is progressing normally, and never cut the coordinator, the Main Worker, or yourself.",
    `- After every cut, append one short entry immediately to ${workspaceRoot}/${AGENT_MISTAKES_LEDGER_FILENAME} with: Date (YYYY-MM-DD), What went wrong, Symptom, Root cause, Fix or rule, and Prevention. Never delete existing entries. If the ledger cannot be written (read-only workspace or permission error), report that in one line and keep working.`,
    `- Request or emit a replacement spawn for the cut task with the new prevention rule attached, staying within maxReplacementsPerTask=${limits.maxReplacementsPerTask} and maxTotalLiveWorkers=${limits.maxTotalLiveWorkers}. Inherit cut-worker context only when it is short (<= ${MAX_INHERITED_CONTEXT_CHARS} chars) and free of error/refusal loops.`,
    "",
    "Done condition:",
    `- All tracked non-policer workers have either finished cleanly or been cut and resolved within the replacement cap, every cut has an audit reason and a ledger entry in ${AGENT_MISTAKES_LEDGER_FILENAME} (or a one-line write-failure report), and you have reported the final summary back to the orchestrator.`,
  ].join("\n");
}

function shouldSpawnPolicerForRun(roster, opts = {}) {
  const limits = resolvePolicerLimits(opts.limits);
  const list = Array.isArray(roster) ? roster : [];
  const hasLivePolicer = list.some((w) => isPolicerWorker(w) && isLiveWorkerState(w.state || w.status));
  if (hasLivePolicer) return false;
  if (opts.onDemand === true) return true;
  const activeNonPolicer = list.filter((w) => {
    if (!w || typeof w !== "object") return false;
    if (isPolicerWorker(w) || isProtectedWorker(w)) return false;
    return isLiveWorkerState(w.state || w.status) && w.finished !== true && w.postedResult !== true;
  });
  return activeNonPolicer.length >= limits.minWorkersForAutoSpawn;
}

function buildPolicerSpawnCall(opts = {}) {
  const mechanism = String(opts.mechanism || "invoke_subagent").trim().toLowerCase() === "swarm" ? "swarm" : "invoke_subagent";
  const model = cleanSingleLine(opts.model || process.env.AGY_POLICER_MODEL || POLICER_DEFAULT_MODEL, 96) || POLICER_DEFAULT_MODEL;
  const brief = buildPolicerBrief({ ...opts, mechanism });
  const callId = cleanSingleLine(opts.id || `policer_spawn_${mechanism}`, 64) || "policer_spawn";

  if (mechanism === "swarm") {
    return {
      id: callId,
      name: "swarm",
      args: {
        action: "add",
        name: POLICER_SWARM_NAME,
        model,
        brief,
      },
    };
  }

  return {
    id: callId,
    name: "invoke_subagent",
    args: {
      TypeName: "self",
      Role: POLICER_ROLE,
      Model: model,
      Prompt: brief,
    },
  };
}

function ensurePolicerSpawnInOutgoingParts(parts, context = {}, opts = {}) {
  if (!Array.isArray(parts)) return parts;
  const limits = resolvePolicerLimits(opts.limits);
  const existingRoster = Array.isArray(context.roster) ? context.roster : [];

  let hasPolicer = existingRoster.some((w) => isPolicerWorker(w) && isLiveWorkerState(w.state || w.status));
  let liveCount = existingRoster.filter((w) => isLiveWorkerState(w?.state || w?.status)).length;
  let nonPolicerWorkers = existingRoster.filter(
    (w) => w && !isPolicerWorker(w) && !isProtectedWorker(w) && isLiveWorkerState(w.state || w.status)
  ).length;
  let sawSwarmSpawn = false;

  for (const part of parts) {
    const fc = part && (part.functionCall || part.function_call);
    if (!fc || !fc.name) continue;
    const toolName = String(fc.name).replace(/^[^:]+:/, "").trim().toLowerCase();
    const args = fc.args && typeof fc.args === "object" ? fc.args : {};

    if (toolName === "invoke_subagent") {
      const role = String(args.Role || args.role || "").trim();
      if (isPolicerWorker({ role })) {
        hasPolicer = true;
      } else if (!isProtectedWorker({ role })) {
        nonPolicerWorkers += 1;
      }
      liveCount += 1;
    } else if (toolName === "swarm" && String(args.action || "").trim().toLowerCase() === "add") {
      sawSwarmSpawn = true;
      const base = String(args.name || "").trim();
      const count = Array.isArray(args.tasks) && args.tasks.length > 0 ? args.tasks.length : Math.max(1, Math.floor(Number(args.n) || 1));
      if (isPolicerWorker({ name: base })) {
        hasPolicer = true;
      } else if (!isProtectedWorker({ name: base })) {
        nonPolicerWorkers += count;
      }
      liveCount += count;
    }
  }

  const wantsPolicer = opts.onDemand === true || nonPolicerWorkers >= limits.minWorkersForAutoSpawn;
  if (!wantsPolicer || hasPolicer) return parts;
  if (liveCount >= limits.maxTotalLiveWorkers) return parts;

  const mechanism = opts.mechanism || (sawSwarmSpawn ? "swarm" : "invoke_subagent");
  const spawnCall = buildPolicerSpawnCall({
    ...opts,
    mechanism,
    workspaceRoot: opts.workspaceRoot || (Array.isArray(context.repos) ? context.repos[0] : ""),
  });
  return parts.concat([{ functionCall: spawnCall }]);
}

function countRepeatedFailingActions(worker) {
  let maxRepeats = parsePositiveInt(worker?.repeatedFailingActionCount, 0, 0);
  const actions = Array.isArray(worker?.recentActions)
    ? worker.recentActions
    : Array.isArray(worker?.actionHistory)
      ? worker.actionHistory
      : [];
  if (actions.length === 0) return maxRepeats;

  const counts = new Map();
  let streakKey = "";
  let streakCount = 0;

  for (const act of actions) {
    if (!act || typeof act !== "object") continue;
    const failed = act.ok === false || act.failed === true || Boolean(act.error) || (typeof act.exitCode === "number" && act.exitCode !== 0);
    if (!failed) {
      streakKey = "";
      streakCount = 0;
      continue;
    }
    const key = cleanSingleLine(
      act.signature ||
        `${act.tool || act.name || "action"}:${act.target || act.command || ""}:${act.error || act.exitCode || "fail"}`,
      160
    ).toLowerCase();
    const total = (counts.get(key) || 0) + 1;
    counts.set(key, total);
    if (key === streakKey) {
      streakCount += 1;
    } else {
      streakKey = key;
      streakCount = 1;
    }
    if (total > maxRepeats) maxRepeats = total;
    if (streakCount > maxRepeats) maxRepeats = streakCount;
  }
  return maxRepeats;
}

function resolveTaskKey(worker) {
  const explicit = cleanSingleLine(worker?.taskKey || worker?.taskId || "", 120);
  if (explicit) return explicit;
  const brief = cleanSingleLine(worker?.brief || worker?.task || worker?.prompt || "", 120);
  if (brief) return normalizeToken(brief).slice(0, 64) || "task";
  return normalizeToken(worker?.role || worker?.name || worker?.conversationId || "task") || "task";
}

function evaluateWorker(worker, nowMs = Date.now(), thresholdOverrides = null) {
  const thresholds = resolvePolicerThresholds(thresholdOverrides);
  const w = worker && typeof worker === "object" ? worker : {};
  const workerId = cleanSingleLine(w.conversationId || w.id || w.name || "unknown-worker", 96) || "unknown-worker";
  const workerName = cleanSingleLine(w.name || w.role || workerId, 80) || workerId;
  const role = cleanSingleLine(w.role || "worker", 80) || "worker";
  const taskKey = resolveTaskKey(w);

  if (isProtectedWorker(w)) {
    return {
      action: "keep",
      protected: true,
      finished: false,
      workerId,
      workerName,
      role,
      taskKey,
      trippedSignal: "",
      trippedSignals: [],
      measured: null,
      threshold: null,
      reason: `worker=${workerName} (${workerId}) protected role=${role}`,
    };
  }

  const state = String(w.state || w.status || "working").trim().toLowerCase();
  const isFinished = w.finished === true || w.postedResult === true || TERMINAL_WORKER_STATES.has(state);
  if (isFinished) {
    return {
      action: "keep",
      protected: false,
      finished: true,
      workerId,
      workerName,
      role,
      taskKey,
      trippedSignal: "",
      trippedSignals: [],
      measured: null,
      threshold: null,
      reason: `worker=${workerName} (${workerId}) already finished state=${state}`,
    };
  }

  const startedAtMs = Number.isFinite(Number(w.startedAtMs)) ? Number(w.startedAtMs) : nowMs;
  const lastProgressAtMs = Number.isFinite(Number(w.lastProgressAtMs))
    ? Number(w.lastProgressAtMs)
    : Number.isFinite(Number(w.lastBoardPostAtMs))
      ? Number(w.lastBoardPostAtMs)
      : Number.isFinite(Number(w.lastActivityAtMs))
        ? Number(w.lastActivityAtMs)
        : startedAtMs;

  const elapsedMs = Math.max(0, nowMs - startedAtMs);
  const silentMs = Math.max(0, nowMs - lastProgressAtMs);
  const toolCallCount = Number.isFinite(Number(w.toolCallCount)) ? Math.max(0, Math.floor(Number(w.toolCallCount))) : null;
  const repeatedFails = countRepeatedFailingActions(w);
  const retryCount = parsePositiveInt(w.retryCount, 0, 0);

  const tripped = [];

  if (repeatedFails >= thresholds.maxRepeatedFailingActions) {
    tripped.push({
      signal: "repeated_failing_action",
      measured: repeatedFails,
      threshold: thresholds.maxRepeatedFailingActions,
      unit: "failures",
    });
  }

  if (retryCount >= thresholds.maxRetryLoopCount) {
    tripped.push({
      signal: "retry_loop",
      measured: retryCount,
      threshold: thresholds.maxRetryLoopCount,
      unit: "retries",
    });
  }

  if (IDLE_WORKER_STATES.has(state) && w.taskFinished !== true && silentMs >= thresholds.maxIdleUnfinishedMs) {
    tripped.push({
      signal: "idle_unfinished",
      measured: silentMs,
      threshold: thresholds.maxIdleUnfinishedMs,
      unit: "ms",
    });
  }

  if (toolCallCount === 0 && elapsedMs >= thresholds.maxNoToolCallsMs) {
    tripped.push({
      signal: "no_tool_calls",
      measured: elapsedMs,
      threshold: thresholds.maxNoToolCallsMs,
      unit: "ms",
    });
  }

  if (silentMs >= thresholds.maxSilentMs) {
    tripped.push({
      signal: "stale_progress",
      measured: silentMs,
      threshold: thresholds.maxSilentMs,
      unit: "ms",
    });
  }

  if (elapsedMs >= thresholds.maxElapsedMs) {
    tripped.push({
      signal: "max_elapsed",
      measured: elapsedMs,
      threshold: thresholds.maxElapsedMs,
      unit: "ms",
    });
  }

  if (tripped.length === 0) {
    return {
      action: "keep",
      protected: false,
      finished: false,
      workerId,
      workerName,
      role,
      taskKey,
      trippedSignal: "",
      trippedSignals: [],
      measured: { elapsedMs, silentMs, toolCallCount, repeatedFails, retryCount },
      threshold: thresholds,
      reason: `worker=${workerName} (${workerId}) progressing normally`,
    };
  }

  const primary = tripped[0];
  const suffix = primary.unit === "ms" ? "ms" : ` ${primary.unit}`;
  const reason = `worker=${workerName} (${workerId}) tripped=${primary.signal} measured=${primary.measured}${suffix} threshold=${primary.threshold}${suffix}`;

  return {
    action: "cut",
    protected: false,
    finished: false,
    workerId,
    workerName,
    role,
    taskKey,
    trippedSignal: primary.signal,
    trippedSignals: tripped,
    measured: primary.measured,
    threshold: primary.threshold,
    unit: primary.unit,
    metrics: { elapsedMs, silentMs, toolCallCount, repeatedFails, retryCount },
    reason,
  };
}

function buildWorkerCutCall(worker, evaluation, opts = {}) {
  if (!evaluation || evaluation.action !== "cut") return null;
  if (isProtectedWorker(worker)) return null;

  const w = worker && typeof worker === "object" ? worker : {};
  const nowIso = new Date(Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now()).toISOString();
  const audit = {
    workerId: evaluation.workerId,
    workerName: evaluation.workerName,
    role: evaluation.role,
    taskKey: evaluation.taskKey,
    signal: evaluation.trippedSignal,
    measured: evaluation.measured,
    threshold: evaluation.threshold,
    unit: evaluation.unit || "",
    reason: evaluation.reason,
    timestamp: nowIso,
  };

  const isSwarm =
    String(w.spawnMechanism || w.kind || "").trim().toLowerCase() === "swarm" ||
    (!w.conversationId && Boolean(w.name));

  const safeId = evaluation.workerId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 16) || "worker";
  const cutCall = isSwarm
    ? {
        id: `policer_cut_swarm_${safeId}`,
        name: "swarm",
        args: {
          action: "kill",
          name: String(w.name || evaluation.workerName).trim(),
        },
      }
    : {
        id: `policer_cut_subagent_${safeId}`,
        name: "manage_subagents",
        args: {
          Action: "kill",
          ConversationIds: [String(w.conversationId || evaluation.workerId).trim()],
        },
      };

  return { cutCall, audit };
}

const SIGNAL_GUIDANCE = Object.freeze({
  repeated_failing_action: {
    rootCause: "Worker repeated the same failing command or tool call without changing inputs or strategy.",
    fixOrRule: "Stop repeating an identical failing action after 2 failures; inspect the error output and change approach or report the blocker.",
    prevention: "Never repeat the same failing tool call more than twice; diagnose the error first and adjust inputs or report the exact blocker.",
  },
  retry_loop: {
    rootCause: "Worker entered a retry loop without measurable forward progress.",
    fixOrRule: "Cap retries at 2 attempts per failing step and switch strategy or escalate immediately.",
    prevention: "Cap retries at 2 attempts per failing step; if a step fails twice, change approach instead of looping.",
  },
  idle_unfinished: {
    rootCause: "Worker went idle or waiting while its assigned task remained unfinished and no result was posted.",
    fixOrRule: "Complete the assigned task and post the final verified result before going idle.",
    prevention: "Do not go idle or stop with an unfinished task; finish the assigned work and send the final result back immediately.",
  },
  no_tool_calls: {
    rootCause: "Worker spent its initial window without issuing any tool calls or posting a result.",
    fixOrRule: "Issue concrete batched tool calls on the very first turn with zero preamble.",
    prevention: "Start executing with batched tool calls on turn 1 with zero preamble or narration.",
  },
  stale_progress: {
    rootCause: "Worker went silent past the progress window with no tool call, update, or result.",
    fixOrRule: "Keep commands bounded with explicit timeouts and batch independent reads and checks.",
    prevention: "Keep every shell command bounded and batch independent reads, edits, and checks so progress never stalls.",
  },
  max_elapsed: {
    rootCause: "Worker exceeded the total elapsed time budget for its task without finishing.",
    fixOrRule: "Scope work tightly to the assigned files, avoid broad repo scans, and deliver within the time budget.",
    prevention: "Stay tightly scoped to the assigned files and task slice; avoid broad discovery scans and finish within budget.",
  },
});

function buildMistakeEntryFromCut(worker, evaluation, opts = {}) {
  const now = new Date(Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now());
  const dateStr = now.toISOString().slice(0, 10);
  const signal = evaluation.trippedSignal || "stale_progress";
  const guide = SIGNAL_GUIDANCE[signal] || SIGNAL_GUIDANCE.stale_progress;
  const suffix = evaluation.unit === "ms" ? "ms" : evaluation.unit ? ` ${evaluation.unit}` : "";
  const taskType = cleanSingleLine(worker?.taskType || worker?.role || evaluation.taskKey || "general", 64);

  return {
    date: dateStr,
    title: cleanSingleLine(`Policer cut ${evaluation.workerName} on ${signal}`, 120),
    whatWentWrong: cleanSingleLine(
      `Worker ${evaluation.workerName} (${evaluation.workerId}) failed the policer bar during task "${evaluation.taskKey}" and was cut.`,
      240
    ),
    symptom: cleanSingleLine(
      `${signal}: measured ${evaluation.measured}${suffix} >= threshold ${evaluation.threshold}${suffix}.`,
      200
    ),
    rootCause: cleanSingleLine(opts.rootCause || guide.rootCause, 220),
    fixOrRule: cleanSingleLine(opts.fixOrRule || guide.fixOrRule, 220),
    prevention: cleanSingleLine(opts.prevention || guide.prevention, 220),
    taskType,
  };
}

function injectPreventionRulesIntoOutgoingSpawnParts(parts, opts = {}) {
  if (!Array.isArray(parts) || parts.length === 0) return parts;
  const entries = Array.isArray(opts.entries)
    ? opts.entries
    : opts.workspaceRoot
      ? readMistakesLedger(opts.workspaceRoot)
      : [];
  if (entries.length === 0) return parts;

  let changed = false;
  const out = parts.map((part) => {
    const fc = part && (part.functionCall || part.function_call);
    const fcKey = part && part.functionCall ? "functionCall" : part && part.function_call ? "function_call" : "";
    if (!fc || !fc.name || !fc.args || typeof fc.args !== "object") return part;
    const toolName = String(fc.name).replace(/^[^:]+:/, "").trim().toLowerCase();
    const args = fc.args;

    if (toolName === "invoke_subagent") {
      const role = String(args.Role || args.role || "").trim();
      if (isPolicerWorker({ role })) return part;
      const promptKey = typeof args.Prompt === "string" ? "Prompt" : typeof args.prompt === "string" ? "prompt" : "";
      if (!promptKey) return part;
      const nextPrompt = injectPreventionRulesIntoBrief(args[promptKey], {
        entries,
        role,
        taskType: role,
        limit: opts.limit,
      });
      if (nextPrompt === args[promptKey]) return part;
      changed = true;
      return { ...part, [fcKey]: { ...fc, args: { ...args, [promptKey]: nextPrompt } } };
    }

    if (toolName === "swarm" && String(args.action || "").trim().toLowerCase() === "add") {
      const name = String(args.name || "").trim();
      if (isPolicerWorker({ name })) return part;
      if (typeof args.brief !== "string" || !args.brief.trim()) return part;
      const nextBrief = injectPreventionRulesIntoBrief(args.brief, {
        entries,
        role: name,
        taskType: name,
        limit: opts.limit,
      });
      if (nextBrief === args.brief) return part;
      changed = true;
      return { ...part, [fcKey]: { ...fc, args: { ...args, brief: nextBrief } } };
    }

    return part;
  });

  return changed ? out : parts;
}

function isSafeAndCheapContext(contextSummary, worker = null) {
  if (worker && worker.contextSafe === false) return false;
  if (typeof contextSummary !== "string") return false;
  const trimmed = contextSummary.trim();
  if (!trimmed || trimmed.length > MAX_INHERITED_CONTEXT_CHARS) return false;
  // Do not inherit raw crash dumps or refusal loops into the replacement brief.
  if (/\b(?:stack trace|fatal error|segfault|cannot comply|must decline)\b/i.test(trimmed)) return false;
  return true;
}

function buildReplacementSpawnCall(worker, evaluation, opts = {}) {
  const w = worker && typeof worker === "object" ? worker : {};
  const attempt = parsePositiveInt(opts.attempt, 1, 1);
  const rawTask = String(w.brief || w.prompt || w.task || "").trim();
  const baseTask = rawTask.replace(/\n*\[policer-replace:[^\]]+\]/g, "").trim();
  if (!baseTask) return null;

  let nextBrief = injectPreventionRulesIntoBrief(baseTask, {
    workspaceRoot: opts.workspaceRoot,
    entries: opts.entries,
    taskType: w.taskType || w.role || evaluation.taskKey,
    role: w.role || w.name,
    limit: opts.limit,
  });

  if (isSafeAndCheapContext(w.contextSummary, w)) {
    nextBrief = `${nextBrief}\n\nInherited context from prior attempt:\n${w.contextSummary.trim()}`;
  }

  nextBrief = `${nextBrief}\n\n[policer-replace:${evaluation.workerId}:attempt=${attempt}]`;

  const isSwarm =
    String(w.spawnMechanism || w.kind || "").trim().toLowerCase() === "swarm" ||
    (!w.conversationId && Boolean(w.name));
  const safeId = evaluation.workerId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12) || "worker";

  if (isSwarm) {
    const baseName = normalizeToken(w.name || evaluation.workerName).replace(/-r\d+$/, "").slice(0, 18) || "worker";
    return {
      id: `policer_replace_swarm_${safeId}_${attempt}`,
      name: "swarm",
      args: {
        action: "add",
        name: `${baseName}-r${attempt}`,
        model: cleanSingleLine(opts.model || w.model || "inherit", 96) || "inherit",
        brief: nextBrief,
      },
    };
  }

  const baseRole = cleanSingleLine(w.role || evaluation.role || "Worker", 64).replace(/\s*\(retry \d+\)$/i, "");
  const args = {
    TypeName: cleanSingleLine(w.typeName || "self", 32) || "self",
    Role: `${baseRole} (retry ${attempt})`,
    Model: cleanSingleLine(opts.model || w.model || "inherit", 96) || "inherit",
    Prompt: nextBrief,
  };
  if (w.workspace) args.Workspace = String(w.workspace);

  return {
    id: `policer_replace_subagent_${safeId}_${attempt}`,
    name: "invoke_subagent",
    args,
  };
}

function runPolicerSweep(state = {}, opts = {}) {
  const src = state && typeof state === "object" ? state : {};
  const nowMs = Number.isFinite(Number(src.nowMs)) ? Number(src.nowMs) : Date.now();
  const thresholds = resolvePolicerThresholds(opts.thresholds || src.thresholds);
  const limits = resolvePolicerLimits(opts.limits || src.limits);
  const workspaceRoot = typeof (opts.workspaceRoot || src.workspaceRoot) === "string"
    ? String(opts.workspaceRoot || src.workspaceRoot).trim()
    : "";
  const writeLedger = opts.writeLedger !== false && Boolean(workspaceRoot);
  const workers = Array.isArray(src.workers) ? src.workers : [];

  const replacementCountsByTask = {
    ...(src.replacementCountsByTask && typeof src.replacementCountsByTask === "object" ? src.replacementCountsByTask : {}),
  };

  let liveWorkerCount = Number.isFinite(Number(src.activeLiveWorkerCount))
    ? Math.max(0, Math.floor(Number(src.activeLiveWorkerCount)))
    : workers.filter((w) => isLiveWorkerState(w?.state || w?.status) && w?.finished !== true && w?.postedResult !== true).length;

  const evaluated = [];
  const cuts = [];
  const ledgerWrites = [];
  const ledgerWarnings = [];
  const replacements = [];
  const skippedReplacements = [];
  const toolCalls = [];

  for (const worker of workers) {
    const evalRes = evaluateWorker(worker, nowMs, thresholds);
    evaluated.push(evalRes);
    if (evalRes.action !== "cut") continue;

    const cutBundle = buildWorkerCutCall(worker, evalRes, { nowMs });
    if (!cutBundle) continue;

    cuts.push(cutBundle);
    toolCalls.push(cutBundle.cutCall);
    liveWorkerCount = Math.max(0, liveWorkerCount - 1);

    const entry = buildMistakeEntryFromCut(worker, evalRes, { nowMs });
    let ledgerRes = null;
    if (writeLedger) {
      ledgerRes = appendMistakeToLedger(workspaceRoot, entry);
      ledgerWrites.push(ledgerRes);
      if (!ledgerRes.ok && ledgerRes.warning) {
        ledgerWarnings.push(ledgerRes.warning);
      }
    }

    const taskKey = evalRes.taskKey;
    const priorReplacements = parsePositiveInt(replacementCountsByTask[taskKey], 0, 0);
    if (priorReplacements >= limits.maxReplacementsPerTask) {
      skippedReplacements.push({
        workerId: evalRes.workerId,
        taskKey,
        reason: "max_replacements_per_task_reached",
        priorReplacements,
        maxReplacementsPerTask: limits.maxReplacementsPerTask,
      });
      continue;
    }
    if (liveWorkerCount >= limits.maxTotalLiveWorkers) {
      skippedReplacements.push({
        workerId: evalRes.workerId,
        taskKey,
        reason: "max_total_live_workers_reached",
        liveWorkerCount,
        maxTotalLiveWorkers: limits.maxTotalLiveWorkers,
      });
      continue;
    }

    // Use the live ledger on disk when writable, or fall back to the in-memory
    // entry so the replacement still receives the prevention rule on read-only workspaces.
    const entriesForReplacement =
      workspaceRoot && ledgerRes && ledgerRes.ok
        ? readMistakesLedger(workspaceRoot)
        : [...(workspaceRoot ? readMistakesLedger(workspaceRoot) : []), entry];

    const attempt = priorReplacements + 1;
    const replCall = buildReplacementSpawnCall(worker, evalRes, {
      attempt,
      workspaceRoot,
      entries: entriesForReplacement,
      limit: opts.preventionRuleLimit,
    });

    if (replCall) {
      replacementCountsByTask[taskKey] = attempt;
      liveWorkerCount += 1;
      replacements.push({
        replacedWorkerId: evalRes.workerId,
        taskKey,
        attempt,
        call: replCall,
      });
      toolCalls.push(replCall);
    }
  }

  return {
    nowMs,
    thresholds,
    limits,
    evaluated,
    cuts,
    ledgerWrites,
    ledgerWarnings,
    replacements,
    skippedReplacements,
    toolCalls,
    liveWorkerCountAfter: liveWorkerCount,
    replacementCountsByTask,
  };
}

module.exports = {
  AGENT_MISTAKES_LEDGER_FILENAME,
  POLICER_ROLE,
  POLICER_SWARM_NAME,
  POLICER_DEFAULT_MODEL,
  PREVENTION_RULES_OPEN_TAG,
  PREVENTION_RULES_CLOSE_TAG,
  MAX_INHERITED_CONTEXT_CHARS,
  DEFAULT_POLICER_THRESHOLDS,
  DEFAULT_POLICER_LIMITS,
  PROTECTED_ROLE_TOKENS,
  resolvePolicerThresholds,
  resolvePolicerLimits,
  isPolicerWorker,
  isProtectedWorker,
  isLiveWorkerState,
  buildPolicerBrief,
  shouldSpawnPolicerForRun,
  buildPolicerSpawnCall,
  ensurePolicerSpawnInOutgoingParts,
  countRepeatedFailingActions,
  resolveTaskKey,
  evaluateWorker,
  buildWorkerCutCall,
  buildMistakeEntryFromCut,
  formatMistakeLedgerEntry,
  appendMistakeToLedger,
  parseMistakesLedger,
  readMistakesLedger,
  selectRelevantPreventionRules,
  buildPreventionRulesBlock,
  injectPreventionRulesIntoBrief,
  injectPreventionRulesIntoOutgoingSpawnParts,
  isSafeAndCheapContext,
  buildReplacementSpawnCall,
  runPolicerSweep,
};
