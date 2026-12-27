import { execFileSync, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { writeJsonAtomic } from "./config.mjs";
import { discoverAntigravityUserPaths, getConfigDir } from "./platform.mjs";
import { acquireGuardLock, isProcessAlive } from "./update-guard.mjs";
import {
  appendEfficiencyEntry,
  appendEfficiencyLog,
  applyAcceptedRulesToPrompt,
  buildManagedLearnedRulesBlock,
  getEfficiencyPaths,
  proposeRuleFromEntry,
  readEfficiencyLedger,
  readEfficiencyState,
  ruleAppliesToPlan,
  writeEfficiencyState,
} from "./efficiency-ledger.mjs";
import {
  computeAgentScorecard,
  detectInefficienciesInTranscript,
  extractToolTimeline,
  findMatchingActiveRule,
  parseTranscriptJsonl,
} from "./efficiency-detectors.mjs";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_ENTRY_PATH = path.resolve(REPO_ROOT, "bin", "agentic-patches.mjs");

const orchestratorPolicer = require(path.join(REPO_ROOT, "patches", "antigravity", "orchestratorPolicer.js"));

export const OVERSEER_TASK_NAME = "AgenticPatchesOverseer";
export const OVERSEER_SYSTEMD_SERVICE_NAME = "agy-overseer.service";
export const AUDITOR_TASK_NAME = "AgenticPatchesBugAuditor";
export const AUDITOR_SYSTEMD_SERVICE_NAME = "agy-bug-auditor.service";

export const DEFAULT_WARMUP_GRACE_MS = 45_000;
export const DEFAULT_MIN_ACTIONS_FOR_DETECTION = 3;
export const DEFAULT_CORROBORATION_SIGNALS = 2;
export const DEFAULT_CORROBORATION_CHECKS = 2;

const PROTECTED_EXTRA_TOKENS = new Set([
  "coordinator",
  "kali-neon",
  "kalineon",
  "orchestrator",
  "main-worker",
  "main_worker",
  "mainworker",
  "policer",
  "overseer",
  "bug-auditor",
  "bug_auditor",
  "auditor",
]);

function normToken(v) {
  return String(v || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function isProtectedFromOverseer(agent, allowList = [], denyList = []) {
  if (!agent || typeof agent !== "object") return true;
  if (orchestratorPolicer.isProtectedWorker(agent)) return true;
  const tokens = [
    normToken(agent.id),
    normToken(agent.name),
    normToken(agent.role),
    normToken(agent.rosterName),
  ].filter(Boolean);
  if (tokens.some((t) => PROTECTED_EXTRA_TOKENS.has(t))) return true;

  const allowSet = new Set((Array.isArray(allowList) ? allowList : []).map(normToken).filter(Boolean));
  const denySet = new Set((Array.isArray(denyList) ? denyList : []).map(normToken).filter(Boolean));
  if (allowSet.size > 0 && tokens.some((t) => allowSet.has(t))) return true;
  if (denySet.size > 0 && tokens.some((t) => denySet.has(t))) return false;
  return false;
}

function isAgentMidWrite(agent, events = []) {
  if (agent?.midWrite === true) return true;
  if (!Array.isArray(events) || events.length === 0) return false;
  const last = events[events.length - 1];
  if (!last || typeof last !== "object") return false;
  if (last.type === "PLANNER_RESPONSE" && Array.isArray(last.tool_calls)) {
    return last.tool_calls.some((tc) => {
      const n = String(tc?.name || "").replace(/^[^:]+:/, "").toLowerCase();
      return n === "edit_file" || n === "write_file" || n === "replace_file_content" || n === "multi_replace_file_content";
    });
  }
  return false;
}

export function getOverseerPaths(configDir = getConfigDir()) {
  const dir = path.resolve(configDir);
  return {
    configDir: dir,
    lockPath: path.join(dir, "overseer.lock.json"),
    statePath: path.join(dir, "overseer-state.json"),
    launcherVbsPath: path.join(dir, "overseer-launcher.vbs"),
    rosterPath: path.join(dir, "swarm-roster.json"),
  };
}

export function getAuditorPaths(configDir = getConfigDir()) {
  const dir = path.resolve(configDir);
  return {
    configDir: dir,
    lockPath: path.join(dir, "auditor.lock.json"),
    statePath: path.join(dir, "auditor-state.json"),
    launcherVbsPath: path.join(dir, "auditor-launcher.vbs"),
  };
}

function readJsonSafe(filePath, fallback = {}) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8")) || fallback;
  } catch {
    return fallback;
  }
}

function normalizePathForCompare(p) {
  if (!p) return "";
  const resolved = path.resolve(String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

/**
 * Resolve which transcript/brain directory the overseer and bug auditor may read.
 * Single code path shared by CLI dry-run, roster, scan, auditor run, and scheduled tasks.
 *
 * Safe default: when no explicit scope is configured via CLI arg, env var, or
 * `<configDir>/config.json` (`transcriptScope`), refuse to scan the shared user brain dir
 * and return `scopedOut: true` with a clear message naming the dir and opt-in instructions.
 */
export function resolveTranscriptScope(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const sharedBrainDir = path.resolve(discoverAntigravityUserPaths().brainDir);
  const configPath = path.join(configDir, "config.json");
  const cfg = readJsonSafe(configPath, {});
  const scopeCfg = cfg && typeof cfg.transcriptScope === "object" && cfg.transcriptScope ? cfg.transcriptScope : {};

  const sameAsShared = (dir) => normalizePathForCompare(dir) === normalizePathForCompare(sharedBrainDir);
  const enableHint =
    `Set transcriptScope.mode="shared" or transcriptScope.brainDir="<dir>" in ${configPath}, ` +
    `run "node bin/agentic-patches.mjs overseer scope --brain-dir <dir>" (or "--scope shared"), ` +
    `or pass --brain-dir <dir> / --scope shared.`;

  if (typeof opts.brainDir === "string" && opts.brainDir.trim()) {
    const dir = path.resolve(opts.brainDir.trim());
    return {
      enabled: true,
      scopedOut: false,
      mode: "explicit_dir",
      source: opts.source || "cli",
      brainDir: dir,
      sharedBrainDir,
      isSharedBrainDir: sameAsShared(dir),
      configPath,
      enableHint,
      message: null,
    };
  }

  const cliScope = typeof opts.scope === "string" ? opts.scope.trim().toLowerCase() : "";
  if (cliScope === "shared") {
    return {
      enabled: true,
      scopedOut: false,
      mode: "shared",
      source: "cli",
      brainDir: sharedBrainDir,
      sharedBrainDir,
      isSharedBrainDir: true,
      configPath,
      enableHint,
      message: null,
    };
  }
  if (cliScope === "scoped_out" || cliScope === "none" || cliScope === "off") {
    return {
      enabled: false,
      scopedOut: true,
      mode: "scoped_out",
      source: "cli",
      brainDir: null,
      sharedBrainDir,
      isSharedBrainDir: false,
      configPath,
      enableHint,
      message: `Scoped out: refusing to scan shared brain dir ${sharedBrainDir} (scope=${cliScope}). To enable, ${enableHint}`,
    };
  }

  const envBrainDir = typeof process.env.AGENTIC_PATCHES_BRAIN_DIR === "string" ? process.env.AGENTIC_PATCHES_BRAIN_DIR.trim() : "";
  if (envBrainDir) {
    const dir = path.resolve(envBrainDir);
    return {
      enabled: true,
      scopedOut: false,
      mode: "explicit_dir",
      source: "env",
      brainDir: dir,
      sharedBrainDir,
      isSharedBrainDir: sameAsShared(dir),
      configPath,
      enableHint,
      message: null,
    };
  }

  if (typeof scopeCfg.brainDir === "string" && scopeCfg.brainDir.trim()) {
    const dir = path.resolve(scopeCfg.brainDir.trim());
    return {
      enabled: true,
      scopedOut: false,
      mode: "explicit_dir",
      source: "config",
      brainDir: dir,
      sharedBrainDir,
      isSharedBrainDir: sameAsShared(dir),
      configPath,
      enableHint,
      message: null,
    };
  }

  const cfgMode = typeof scopeCfg.mode === "string" ? scopeCfg.mode.trim().toLowerCase() : "";
  if (cfgMode === "shared" || scopeCfg.allowSharedBrainDir === true) {
    return {
      enabled: true,
      scopedOut: false,
      mode: "shared",
      source: "config",
      brainDir: sharedBrainDir,
      sharedBrainDir,
      isSharedBrainDir: true,
      configPath,
      enableHint,
      message: null,
    };
  }

  return {
    enabled: false,
    scopedOut: true,
    mode: "scoped_out",
    source: cfgMode === "scoped_out" ? "config" : "default",
    brainDir: null,
    sharedBrainDir,
    isSharedBrainDir: false,
    configPath,
    enableHint,
    message: `Scoped out: refusing to scan shared brain dir ${sharedBrainDir} by default (no explicit transcript scope configured). To enable, ${enableHint}`,
  };
}

/**
 * Persist an explicit `transcriptScope` setting in `<configDir>/config.json`.
 */
export function setTranscriptScope(configDir = getConfigDir(), next = {}) {
  const dir = path.resolve(configDir);
  const configPath = path.join(dir, "config.json");
  const cfg = readJsonSafe(configPath, {});
  const nextCfg = { ...(cfg && typeof cfg === "object" ? cfg : {}) };

  if (next.brainDir) {
    nextCfg.transcriptScope = {
      mode: "explicit_dir",
      brainDir: path.resolve(String(next.brainDir)),
    };
  } else if (next.mode === "shared" || next.allowSharedBrainDir === true) {
    nextCfg.transcriptScope = {
      mode: "shared",
      brainDir: null,
    };
  } else {
    nextCfg.transcriptScope = {
      mode: "scoped_out",
      brainDir: null,
    };
  }

  fs.mkdirSync(dir, { recursive: true });
  writeJsonAtomic(configPath, nextCfg, 0o600);
  return {
    ok: true,
    configPath,
    transcriptScope: resolveTranscriptScope({ configDir: dir }),
  };
}

/**
 * Discover live conversations and swarm workers from real Antigravity transcripts on disk
 * (`brainDir/<convId>/.system_generated/logs/transcript.jsonl`), persisting a machine-readable
 * `swarm-roster.json` snapshot alongside recent efficiency feed entries.
 */
export function buildLiveSwarmRoster(opts = {}) {
  const configDir = opts.configDir || getConfigDir();
  const scope = resolveTranscriptScope({ configDir, brainDir: opts.brainDir, scope: opts.scope });
  const { rosterPath } = getOverseerPaths(configDir);
  if (!scope.enabled) {
    return {
      generatedAt: new Date().toISOString(),
      agentCount: 0,
      agents: [],
      recentEfficiencyFeed: readEfficiencyLedger(configDir).slice(-15),
      snapshotPath: rosterPath,
      scope,
      scopedOut: true,
      message: scope.message,
    };
  }
  const brainDir = scope.brainDir;
  const maxSessions = Math.max(1, Number(opts.maxSessions) || 20);
  const agents = [];
  const seenIds = new Set();

  if (brainDir && fs.existsSync(brainDir)) {
    const dirs = fs
      .readdirSync(brainDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => {
        const full = path.join(brainDir, d.name);
        let mtimeMs = 0;
        try {
          mtimeMs = fs.statSync(full).mtimeMs;
        } catch {}
        return { name: d.name, full, mtimeMs };
      })
      .sort((a, b) => b.mtimeMs - a.mtimeMs)
      .slice(0, maxSessions);

    for (const dir of dirs) {
      const tPath = path.join(dir.full, ".system_generated", "logs", "transcript.jsonl");
      if (!fs.existsSync(tPath)) continue;
      const events = parseTranscriptJsonl(tPath);
      const timeline = extractToolTimeline(events);
      const firstTs = events.find((e) => e?.created_at)?.created_at || "";
      const lastTs = [...events].reverse().find((e) => e?.created_at)?.created_at || "";

      if (!seenIds.has(dir.name)) {
        seenIds.add(dir.name);
        agents.push({
          id: dir.name,
          conversationId: dir.name,
          name: dir.name.slice(0, 12),
          role: "session",
          spawnMechanism: "invoke_subagent",
          state: "working",
          startedAtMs: Date.parse(firstTs) || dir.mtimeMs,
          lastActivityAtMs: Date.parse(lastTs) || dir.mtimeMs,
          actionCount: timeline.length,
          midWrite: isAgentMidWrite({}, events),
          transcriptPath: tPath,
        });
      }

      // Extract swarm seats spawned from coordinator transcripts so the real swarm is visible
      for (const item of timeline) {
        if (item.toolName === "swarm") {
          const act = String(item.args?.action || "").replace(/^"+|"+$/g, "").toLowerCase();
          const name = String(item.args?.name || "").replace(/^"+|"+$/g, "").trim();
          const brief = String(item.args?.brief || "").replace(/^"+|"+$/g, "").trim();
          if (act === "add" && name) {
            const seatId = `swarm:${name}`;
            if (!seenIds.has(seatId)) {
              seenIds.add(seatId);
              agents.push({
                id: seatId,
                name,
                role: name,
                spawnMechanism: "swarm",
                state: "working",
                startedAtMs: item.createdAtMs || dir.mtimeMs,
                lastActivityAtMs: item.createdAtMs || dir.mtimeMs,
                actionCount: 0,
                midWrite: false,
                brief,
                parentConversationId: dir.name,
              });
            }
          } else if (act === "kill" && name) {
            const existing = agents.find((a) => a.id === `swarm:${name}`);
            if (existing) existing.state = "killed";
          }
        }
      }
    }
  }

  const ledgerEntries = readEfficiencyLedger(configDir);
  const recentFeed = ledgerEntries.slice(-15);
  const snapshot = {
    generatedAt: new Date().toISOString(),
    agentCount: agents.length,
    agents,
    recentEfficiencyFeed: recentFeed,
  };

  if (opts.writeSnapshot !== false) {
    fs.mkdirSync(path.dirname(rosterPath), { recursive: true });
    writeJsonAtomic(rosterPath, snapshot, 0o600);
  }

  return {
    ...snapshot,
    snapshotPath: rosterPath,
    scope,
    scopedOut: false,
    message: null,
  };
}

function injectLearnedRulesIntoReplacementBrief(call, configDir, opts = {}) {
  if (!call || !call.args || typeof call.args !== "object") return call;
  const state = readEfficiencyState(configDir);
  const currentPlan = opts.planContext || "";
  const built = buildManagedLearnedRulesBlock(state.rules, {
    maxRules: state.ruleCap,
    currentPlan,
    budgetDegradationLevel: opts.budgetDegradationLevel || "",
  });

  const sections = [];
  if (currentPlan || opts.planBudget) {
    const planLabel = currentPlan || opts.planBudget?.plan || "Pro";
    sections.push(
      [
        "<plan_budget_constraints>",
        `- Plan: ${planLabel}`,
        "- Preserve primary answer quality while eliminating wasted turns, redundant reads, and oversized intermediate tool outputs.",
        "- Batch discovery into turn 1 and produce concrete file edits or deliverables immediately.",
        "</plan_budget_constraints>",
      ].join("\n")
    );
  }
  if (built.selected && built.selected.length > 0) {
    sections.push(
      [
        "<learned_efficiency_rules>",
        ...built.selected.slice(0, 8).map((r) => `- ${r.rule}`),
        "</learned_efficiency_rules>",
      ].join("\n")
    );
  }
  if (sections.length === 0) return call;

  const block = sections.join("\n\n");
  const nextArgs = { ...call.args };
  if (typeof nextArgs.brief === "string" && !nextArgs.brief.includes("<learned_efficiency_rules>")) {
    nextArgs.brief = `${block}\n\n${nextArgs.brief}`;
  } else if (typeof nextArgs.Prompt === "string" && !nextArgs.Prompt.includes("<learned_efficiency_rules>")) {
    nextArgs.Prompt = `${block}\n\n${nextArgs.Prompt}`;
  }
  return { ...call, args: nextArgs };
}

/**
 * Run one serialized Overseer scan over live agents.
 * Hard rules:
 *  - Never terminates coordinator, Main Worker, policer, overseer, auditor, allowList, or midWrite agents.
 *  - Warm-up grace: agents younger than warmupGraceMs OR with < minActionsForDetection actions are exempt.
 *  - Corroboration: requires >= 2 distinct detector signals OR 1 signal sustained across >= 2 consecutive checks.
 *  - Logs every termination/replacement to BOTH AGENT_MISTAKES.md AND EFFICIENCY.md.
 *  - Replacement spawns carry accepted learned rules in their brief.
 */
export function runOverseerScan(opts = {}) {
  const configDir = opts.configDir || getConfigDir();
  const dryRun = Boolean(opts.dryRun);
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const paths = getOverseerPaths(configDir);

  const lock = dryRun
    ? { acquired: true, release: () => {} }
    : acquireGuardLock(paths.lockPath, { role: "overseer" });
  if (!lock.acquired) {
    return {
      ok: false,
      alreadyRunning: true,
      ownerPid: lock.ownerPid,
      lockPath: lock.lockPath,
    };
  }

  try {
    const ovState = readJsonSafe(paths.statePath, {
      pendingSignalsByAgent: {},
      terminationHistory: [],
      lastScanAt: null,
      lastTerminationAt: null,
    });
    const effState = readEfficiencyState(configDir);
    const pendingSignals = { ...(ovState.pendingSignalsByAgent || {}) };

    const warmupGraceMs = Number.isFinite(Number(opts.warmupGraceMs))
      ? Number(opts.warmupGraceMs)
      : DEFAULT_WARMUP_GRACE_MS;
    const minActions = Number.isFinite(Number(opts.minActionsForDetection))
      ? Number(opts.minActionsForDetection)
      : DEFAULT_MIN_ACTIONS_FOR_DETECTION;
    const corroborationSignals = Number.isFinite(Number(opts.corroborationSignals))
      ? Number(opts.corroborationSignals)
      : DEFAULT_CORROBORATION_SIGNALS;
    const corroborationChecks = Number.isFinite(Number(opts.corroborationChecks))
      ? Number(opts.corroborationChecks)
      : DEFAULT_CORROBORATION_CHECKS;

    const scope = resolveTranscriptScope({ configDir, brainDir: opts.brainDir, scope: opts.scope });
    if (!Array.isArray(opts.agents) && !scope.enabled) {
      return {
        ok: true,
        dryRun,
        scopedOut: true,
        scope,
        message: scope.message,
        scannedCount: 0,
        decisions: [],
        terminatedOrReplaced: [],
      };
    }

    const agents = Array.isArray(opts.agents)
      ? opts.agents
      : buildLiveSwarmRoster({ configDir, brainDir: scope.brainDir, scope: opts.scope, writeSnapshot: !dryRun }).agents;

    const decisions = [];
    const terminatedOrReplaced = [];

    for (const agent of agents) {
      const agentId = String(agent?.id || agent?.conversationId || agent?.name || "unknown");
      const agentName = String(agent?.name || agent?.role || agentId);

      if (isProtectedFromOverseer(agent, opts.allowList, opts.denyList)) {
        decisions.push({
          agentId,
          agentName,
          action: "protected",
          reason: "protected role or allow-listed",
        });
        continue;
      }

      const events = Array.isArray(agent.events)
        ? agent.events
        : agent.transcriptPath && fs.existsSync(agent.transcriptPath)
          ? parseTranscriptJsonl(agent.transcriptPath)
          : [];

      if (isAgentMidWrite(agent, events)) {
        decisions.push({
          agentId,
          agentName,
          action: "deferred_mid_write",
          reason: "agent is currently mid-write; refusing to terminate",
        });
        continue;
      }

      const timeline = extractToolTimeline(events);
      const ageMs = Number.isFinite(Number(agent.startedAtMs)) ? Math.max(0, nowMs - Number(agent.startedAtMs)) : null;
      const actionCount = Number.isFinite(Number(agent.actionCount)) ? Number(agent.actionCount) : timeline.length;

      if ((ageMs !== null && ageMs < warmupGraceMs) || actionCount < minActions) {
        decisions.push({
          agentId,
          agentName,
          action: "warmup_grace",
          reason: `exempt during swarm warm-up (ageMs=${ageMs}, actions=${actionCount})`,
        });
        continue;
      }

      const effectivePlanBudget = agent.planBudget || opts.planBudget || null;
      const effectivePlanContext = opts.planContext || effectivePlanBudget?.plan || "any";
      const findings = detectInefficienciesInTranscript(events, {
        agentId,
        agentName,
        allowedPaths: agent.allowedPaths,
        ...(effectivePlanBudget ? { planBudget: effectivePlanBudget } : {}),
      });

      const scorecard = computeAgentScorecard(agentId, events, findings, { planContext: effectivePlanContext });
      effState.scorecards[agentId] = scorecard;

      const distinctCategories = [...new Set(findings.map((f) => f.category))];
      if (distinctCategories.length === 0) {
        delete pendingSignals[agentId];
        decisions.push({
          agentId,
          agentName,
          action: "healthy",
          score: scorecard.score,
          findingsCount: 0,
        });
        continue;
      }

      const prevStreak = pendingSignals[agentId] || { checks: 0, categories: [] };
      const nextChecks = prevStreak.checks + 1;
      const corroboratedBySignals = distinctCategories.length >= corroborationSignals;
      const corroboratedByPersistence = nextChecks >= corroborationChecks;

      if (!corroboratedBySignals && !corroboratedByPersistence) {
        pendingSignals[agentId] = {
          checks: nextChecks,
          categories: distinctCategories,
          lastSeenAt: nowIso,
        };
        decisions.push({
          agentId,
          agentName,
          action: "warn_pending_corroboration",
          checks: nextChecks,
          categories: distinctCategories,
          findings,
        });
        continue;
      }

      const corroborationReason = corroboratedBySignals
        ? `multi_signal (${distinctCategories.length} signals: ${distinctCategories.join(", ")})`
        : "sustained_across_checks";
      const shouldReplace = Boolean(agent.brief || agent.prompt || agent.task);
      const action = shouldReplace ? "replace" : "terminate";
      const primary = findings[0];

      const syntheticEval = {
        action: "cut",
        workerId: agentId,
        workerName: agentName,
        role: agent.role || "worker",
        taskKey: orchestratorPolicer.resolveTaskKey(agent),
        trippedSignal: primary.category,
        measured: findings.length,
        threshold: corroborationSignals,
        unit: "signals",
        reason: `overseer ${action} (${corroborationReason}): ${primary.symptom}`,
      };

      const cutBundle = orchestratorPolicer.buildWorkerCutCall(agent, syntheticEval, { nowMs });
      let replacementCall = null;
      if (shouldReplace) {
        replacementCall = orchestratorPolicer.buildReplacementSpawnCall(agent, syntheticEval, {
          attempt: 1,
          workspaceRoot: opts.workspaceRoot,
        });
        replacementCall = injectLearnedRulesIntoReplacementBrief(replacementCall, configDir, {
          planContext: effectivePlanContext !== "any" ? effectivePlanContext : "",
          planBudget: effectivePlanBudget,
          budgetDegradationLevel: distinctCategories.includes("plan_budget_overrun") ? "conserving" : "",
        });
      }

      const record = {
        timestamp: nowIso,
        agentId,
        agentName,
        action,
        corroborationReason,
        categories: distinctCategories,
        evidence: findings.map((f) => `${f.category}: ${f.evidence}`).join(" | "),
        ruleApplied: primary.rule,
        cutCall: cutBundle?.cutCall || null,
        replacementCall,
      };

      decisions.push(record);
      terminatedOrReplaced.push(record);
      delete pendingSignals[agentId];

      if (!dryRun) {
        // 1. Append to upstream AGENT_MISTAKES.md ledger
        if (opts.workspaceRoot) {
          orchestratorPolicer.appendMistakeToLedger(opts.workspaceRoot, {
            date: nowIso.slice(0, 10),
            title: `Overseer ${action} ${agentName} on ${distinctCategories.join("+")}`,
            whatWentWrong: `Overseer executed ${action} on ${agentName} (${agentId}) after ${corroborationReason}.`,
            symptom: primary.symptom,
            rootCause: primary.rootCause,
            fixOrRule: primary.rule,
            prevention: primary.rule,
            taskType: agent.role || "worker",
          });
        }

        // 2. Append to EFFICIENCY.md ledger
        appendEfficiencyEntry(configDir, {
          timestamp: nowIso,
          agentId,
          agentName,
          category: primary.category,
          planContext: effectivePlanContext,
          symptom: `Overseer ${action}: ${primary.symptom}`,
          evidence: record.evidence,
          rootCause: primary.rootCause,
          rule: primary.rule,
          foldedIntoPrompt: false,
        });

        // 3. Feed rule proposal pipeline
        proposeRuleFromEntry(configDir, {
          category: primary.category,
          planContext: effectivePlanContext,
          planScoped: primary.category === "plan_budget_overrun",
          rule: primary.rule,
          evidence: record.evidence,
          highConfidence: corroboratedBySignals,
        });

        ovState.terminationHistory = [...(ovState.terminationHistory || []), record].slice(-50);
        ovState.lastTerminationAt = nowIso;
        effState.lastTerminationAt = nowIso;
        appendEfficiencyLog(configDir, "WARN", `Overseer ${action} executed`, {
          agentId,
          agentName,
          corroborationReason,
          categories: distinctCategories,
        });
      }
    }

    if (!dryRun) {
      ovState.pendingSignalsByAgent = pendingSignals;
      ovState.lastScanAt = nowIso;
      writeJsonAtomic(paths.statePath, ovState, 0o600);
      writeEfficiencyState(configDir, effState);
    }

    return {
      ok: true,
      dryRun,
      scopedOut: false,
      scope,
      message: null,
      scannedCount: agents.length,
      decisions,
      terminatedOrReplaced,
    };
  } finally {
    lock.release();
  }
}

/**
 * Run the Bug Auditor: inspects recent agent transcripts for runtime errors/crashes,
 * validates patch system health, optionally runs targeted repo tests, and logs unique
 * `category: bug` findings into EFFICIENCY.md + rule proposal pipeline.
 */
export function runBugAuditor(opts = {}) {
  const configDir = opts.configDir || getConfigDir();
  const dryRun = Boolean(opts.dryRun);
  const nowIso = new Date().toISOString();
  const paths = getAuditorPaths(configDir);

  const lock = dryRun
    ? { acquired: true, release: () => {} }
    : acquireGuardLock(paths.lockPath, { role: "bug-auditor" });
  if (!lock.acquired) {
    return {
      ok: false,
      alreadyRunning: true,
      ownerPid: lock.ownerPid,
      lockPath: lock.lockPath,
    };
  }

  try {
    const audState = readJsonSafe(paths.statePath, {
      seenFingerprints: {},
      lastAuditAt: null,
      lastFindingsCount: 0,
    });
    const seen = { ...(audState.seenFingerprints || {}) };
    const findings = [];
    const suppressedByRules = [];
    const effState = readEfficiencyState(configDir);
    const currentPlan = opts.planContext || opts.currentPlan || "";
    const activeRules = (Array.isArray(effState.rules) ? effState.rules : []).filter(
      (r) => r && r.status === "accepted" && ruleAppliesToPlan(r, currentPlan)
    );

    // 1. Inspect recent transcripts for uncaught runtime errors / non-zero failures
    const scope = resolveTranscriptScope({ configDir, brainDir: opts.brainDir, scope: opts.scope });
    const brainDir = scope.enabled ? scope.brainDir : null;
    const maxSessions = Math.max(1, Number(opts.maxSessions) || 10);
    if (brainDir && fs.existsSync(brainDir)) {
      const dirs = fs
        .readdirSync(brainDir, { withFileTypes: true })
        .filter((d) => d.isDirectory())
        .map((d) => {
          const full = path.join(brainDir, d.name);
          let mtimeMs = 0;
          try {
            mtimeMs = fs.statSync(full).mtimeMs;
          } catch {}
          return { name: d.name, full, mtimeMs };
        })
        .sort((a, b) => b.mtimeMs - a.mtimeMs)
        .slice(0, maxSessions);

      for (const dir of dirs) {
        const tPath = path.join(dir.full, ".system_generated", "logs", "transcript.jsonl");
        if (!fs.existsSync(tPath)) continue;
        const events = parseTranscriptJsonl(tPath);
        for (const ev of events) {
          const content = String(ev?.content || "");
          const isBug =
            String(ev?.status || "").toUpperCase() === "ERROR" ||
            /\b(TypeError|ReferenceError|SyntaxError|ERR_MODULE_NOT_FOUND|UnhandledPromiseRejection|AssertionError)\b/.test(
              content
            );
          if (!isBug) continue;
          const snippet = content.replace(/\s+/g, " ").trim().slice(0, 180);
          const fp = crypto.createHash("sha256").update(`transcript:${dir.name}:${snippet}`).digest("hex").slice(0, 16);
          const bugFinding = {
            fingerprint: fp,
            category: "bug",
            planContext: currentPlan || "any",
            agentId: dir.name,
            agentName: `transcript:${dir.name.slice(0, 8)}`,
            symptom: `Runtime error observed in transcript step ${ev.step_index ?? "?"}`,
            evidence: snippet || `status=${ev.status} exit_code=${ev.exit_code}`,
            rootCause: "Uncaught runtime exception or failing test/command recorded in agent session.",
            rule: "Validate module imports, null guards, and schema contracts with unit tests before running live sessions.",
          };
          const matchedRule = findMatchingActiveRule(bugFinding, activeRules);
          if (matchedRule) {
            suppressedByRules.push({ category: "bug", fingerprint: fp, ruleId: matchedRule.id });
            continue;
          }
          findings.push(bugFinding);
        }

        // Also run inefficiency detectors wired with the active learned rule set
        const ineffFindings = detectInefficienciesInTranscript(events, {
          agentId: dir.name,
          agentName: `transcript:${dir.name.slice(0, 8)}`,
          activeRules: effState.rules,
          planContext: currentPlan,
        });
        for (const inf of ineffFindings) {
          const fp = crypto
            .createHash("sha256")
            .update(`ineff:${dir.name}:${inf.category}:${inf.evidence}`)
            .digest("hex")
            .slice(0, 16);
          findings.push({
            fingerprint: fp,
            planContext: currentPlan || inf.planContext || "any",
            ...inf,
          });
        }
      }
    }

    // 2. Patch system health checks (fast, cheap, zero mutation)
    const repoRoot = opts.repoRoot || REPO_ROOT;
    const broadSuitePath = path.join(repoRoot, "tests", "broad-suite.json");
    if (fs.existsSync(broadSuitePath)) {
      try {
        const suiteList = JSON.parse(fs.readFileSync(broadSuitePath, "utf8"));
        if (Array.isArray(suiteList)) {
          const missingEntries = suiteList.filter((rel) => !fs.existsSync(path.join(repoRoot, rel)));
          if (missingEntries.length > 0) {
            const fp = crypto
              .createHash("sha256")
              .update(`missing-tests:${missingEntries.join(",")}`)
              .digest("hex")
              .slice(0, 16);
            findings.push({
              fingerprint: fp,
              category: "bug",
              agentId: "bug-auditor",
              agentName: "Bug Auditor",
              symptom: `Repo bug: tests/broad-suite.json lists ${missingEntries.length} missing test file(s)`,
              evidence: `Missing entries in ${broadSuitePath}: ${missingEntries.join(", ")}`,
              rootCause: "Test files were renamed or removed without updating tests/broad-suite.json; node --test silently ignores missing positional args.",
              rule: "Keep tests/broad-suite.json synchronized with real files on disk whenever test files are added, renamed, or removed.",
            });
          }
        }
      } catch (err) {
        const fp = crypto.createHash("sha256").update(`broad-suite-json-invalid`).digest("hex").slice(0, 16);
        findings.push({
          fingerprint: fp,
          category: "bug",
          agentId: "bug-auditor",
          agentName: "Bug Auditor",
          symptom: "tests/broad-suite.json failed JSON parsing",
          evidence: String(err?.message || err),
          rootCause: "Malformed JSON in tests/broad-suite.json.",
          rule: "Validate JSON test registries before committing changes.",
        });
      }
    }

    // 3. Optional lightweight test probe (disabled when runTests: false so scheduled runs stay cheap)
    let testProbe = null;
    if (opts.runTests === true) {
      const targetTest = opts.testFile || path.join(repoRoot, "tests", "systemPromptPreamble.test.mjs");
      if (fs.existsSync(targetTest)) {
        const res = spawnSync(process.execPath, ["--test", targetTest], {
          cwd: repoRoot,
          encoding: "utf8",
          timeout: 30_000,
        });
        testProbe = { testFile: targetTest, status: res.status };
        if (res.status !== 0) {
          const fp = crypto.createHash("sha256").update(`test-fail:${targetTest}:${res.status}`).digest("hex").slice(0, 16);
          findings.push({
            fingerprint: fp,
            category: "bug",
            agentId: "bug-auditor",
            agentName: "Bug Auditor",
            symptom: `Regression detected in ${path.basename(targetTest)}`,
            evidence: String(res.stderr || res.stdout || "").replace(/\s+/g, " ").trim().slice(0, 220),
            rootCause: "Code change regressed existing test assertions.",
            rule: "Run targeted unit tests before committing or applying patch updates.",
          });
        }
      }
    }

    let newLedgerEntries = 0;
    let newlyAcceptedRules = 0;
    const derivedRules = [];
    for (const f of findings) {
      if (seen[f.fingerprint]) continue;
      if (!dryRun) {
        const entryCategory = f.category || "bug";
        appendEfficiencyEntry(configDir, {
          timestamp: nowIso,
          agentId: f.agentId,
          agentName: f.agentName,
          category: entryCategory,
          planContext: f.planContext || currentPlan || "any",
          symptom: f.symptom,
          evidence: f.evidence,
          rootCause: f.rootCause,
          rule: f.rule,
          foldedIntoPrompt: false,
        });
        const propRes = proposeRuleFromEntry(configDir, {
          category: entryCategory,
          planContext: f.planContext || currentPlan || "any",
          planScoped: Boolean(currentPlan && currentPlan !== "any" && opts.planScopedRules),
          rule: f.rule,
          evidence: f.evidence,
          coversFingerprint: f.fingerprint,
          ...(opts.autoAcceptMistakeRules ? { highConfidence: true, coversCategories: [entryCategory] } : {}),
        });
        derivedRules.push(propRes.rule);
        if (propRes.rule?.status === "accepted") newlyAcceptedRules += 1;
        seen[f.fingerprint] = nowIso;
        newLedgerEntries += 1;
      }
    }

    let promptWriteBack = null;
    if (!dryRun && newlyAcceptedRules > 0 && opts.autoWriteBack !== false) {
      promptWriteBack = applyAcceptedRulesToPrompt(configDir, {
        currentPlan: currentPlan && currentPlan !== "any" ? currentPlan : undefined,
      });
    }

    if (!dryRun && (scope.enabled || findings.length > 0)) {
      audState.seenFingerprints = seen;
      audState.lastAuditAt = nowIso;
      audState.lastFindingsCount = findings.length;
      audState.lastSuppressedCount = suppressedByRules.length;
      if (promptWriteBack?.promptPath) {
        audState.lastPromptWriteBackAt = nowIso;
      }
      writeJsonAtomic(paths.statePath, audState, 0o600);
      const nextEffState = readEfficiencyState(configDir);
      nextEffState.lastAuditAt = nowIso;
      writeEfficiencyState(configDir, nextEffState);
      appendEfficiencyLog(configDir, "INFO", "Bug auditor sweep completed", {
        findingsCount: findings.length,
        newLedgerEntries,
        suppressedByRulesCount: suppressedByRules.length,
        promptWriteBackApplied: Boolean(promptWriteBack?.ok),
      });
    }

    return {
      ok: true,
      dryRun,
      scopedOut: !scope.enabled,
      scope,
      message: scope.enabled ? null : scope.message,
      findingsCount: findings.length,
      newLedgerEntries,
      suppressedByRulesCount: suppressedByRules.length,
      suppressedByRules,
      derivedRules,
      promptWriteBack,
      findings,
      testProbe,
    };
  } finally {
    lock.release();
  }
}

function installPeriodicService(opts = {}) {
  const platform = opts.platform || process.platform;
  const configDir = opts.configDir || getConfigDir();
  const nodeBin = opts.nodeBin || process.execPath || "node";
  const cliPath = opts.cliPath || CLI_ENTRY_PATH;
  const intervalMinutes = Math.max(1, Math.round(Number(opts.scheduleMinutes) || 10));
  const taskName = opts.taskName;
  const systemdName = opts.systemdName;
  const launcherVbsPath = opts.launcherVbsPath;
  const cliArgs = opts.cliArgs;

  if (platform === "win32") {
    fs.mkdirSync(path.dirname(launcherVbsPath), { recursive: true });
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const cmdLine = `${q(nodeBin)} ${[cliPath, ...cliArgs].map(q).join(" ")}`;
    const vbsContent = [
      `' Auto-generated by agentic-patches ${cliArgs.join(" ")}`,
      'Set WshShell = CreateObject("WScript.Shell")',
      `WshShell.Run "${cmdLine.replace(/"/g, '""')}", 0, False`,
      "",
    ].join("\r\n");
    fs.writeFileSync(launcherVbsPath, vbsContent, "utf8");

    const tr = `wscript.exe //B //Nologo "${launcherVbsPath}"`;
    if (opts.dryRun) {
      return {
        installed: true,
        dryRun: true,
        platform: "win32",
        taskName,
        scheduleMinutes: intervalMinutes,
        launcherVbsPath,
        command: tr,
      };
    }

    execFileSync(
      "schtasks.exe",
      ["/Create", "/F", "/SC", "MINUTE", "/MO", String(intervalMinutes), "/TN", taskName, "/TR", tr],
      { stdio: "ignore", timeout: 15_000 }
    );
    return {
      installed: true,
      dryRun: false,
      platform: "win32",
      taskName,
      scheduleMinutes: intervalMinutes,
      launcherVbsPath,
      command: tr,
    };
  }

  if (platform === "linux") {
    const homeDir = opts.homeDir || os.homedir();
    const unitDir = path.join(homeDir, ".config", "systemd", "user");
    const unitPath = path.join(unitDir, systemdName);
    const execLine = [nodeBin, cliPath, ...cliArgs]
      .map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
      .join(" ");
    const unitContent = `[Unit]\nDescription=${taskName}\n\n[Service]\nType=oneshot\nExecStart=${execLine}\n`;
    fs.mkdirSync(unitDir, { recursive: true });
    fs.writeFileSync(unitPath, unitContent, { mode: 0o644 });
    return { installed: true, dryRun: Boolean(opts.dryRun), platform: "linux", serviceName: systemdName, unitPath };
  }

  return { installed: false, skipped: true, reason: `unsupported_platform:${platform}` };
}

function uninstallPeriodicService(opts = {}) {
  const platform = opts.platform || process.platform;
  const { taskName, systemdName, launcherVbsPath } = opts;
  if (platform === "win32") {
    if (!opts.dryRun) {
      try {
        execFileSync("schtasks.exe", ["/Delete", "/F", "/TN", taskName], { stdio: "ignore", timeout: 10_000 });
      } catch {}
    }
    let removedLauncher = false;
    try {
      if (fs.existsSync(launcherVbsPath)) {
        fs.unlinkSync(launcherVbsPath);
        removedLauncher = true;
      }
    } catch {}
    return { uninstalled: true, dryRun: Boolean(opts.dryRun), platform: "win32", taskName, removedLauncher };
  }
  if (platform === "linux") {
    const homeDir = opts.homeDir || os.homedir();
    const unitPath = path.join(homeDir, ".config", "systemd", "user", systemdName);
    const existed = fs.existsSync(unitPath);
    if (existed && !opts.dryRun) fs.unlinkSync(unitPath);
    return { uninstalled: true, dryRun: Boolean(opts.dryRun), platform: "linux", serviceName: systemdName, removedUnit: existed };
  }
  return { uninstalled: false, skipped: true, reason: `unsupported_platform:${platform}` };
}

export function installOverseerService(opts = {}) {
  const paths = getOverseerPaths(opts.configDir || getConfigDir());
  return installPeriodicService({
    ...opts,
    taskName: OVERSEER_TASK_NAME,
    systemdName: OVERSEER_SYSTEMD_SERVICE_NAME,
    launcherVbsPath: paths.launcherVbsPath,
    cliArgs: ["overseer", "scan"],
    scheduleMinutes: opts.scheduleMinutes || 5,
  });
}

export function uninstallOverseerService(opts = {}) {
  const paths = getOverseerPaths(opts.configDir || getConfigDir());
  return uninstallPeriodicService({
    ...opts,
    taskName: OVERSEER_TASK_NAME,
    systemdName: OVERSEER_SYSTEMD_SERVICE_NAME,
    launcherVbsPath: paths.launcherVbsPath,
  });
}

export function installAuditorService(opts = {}) {
  const paths = getAuditorPaths(opts.configDir || getConfigDir());
  return installPeriodicService({
    ...opts,
    taskName: AUDITOR_TASK_NAME,
    systemdName: AUDITOR_SYSTEMD_SERVICE_NAME,
    launcherVbsPath: paths.launcherVbsPath,
    cliArgs: ["auditor", "run"],
    scheduleMinutes: opts.scheduleMinutes || 15,
  });
}

export function uninstallAuditorService(opts = {}) {
  const paths = getAuditorPaths(opts.configDir || getConfigDir());
  return uninstallPeriodicService({
    ...opts,
    taskName: AUDITOR_TASK_NAME,
    systemdName: AUDITOR_SYSTEMD_SERVICE_NAME,
    launcherVbsPath: paths.launcherVbsPath,
  });
}

function queryScheduledTaskInstalled(platform, taskName, launcherVbsPath, skipOsQuery) {
  if (platform === "win32") {
    if (skipOsQuery) return fs.existsSync(launcherVbsPath);
    try {
      execFileSync("schtasks.exe", ["/Query", "/TN", taskName], { stdio: "ignore", timeout: 5_000 });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

export function getOverseerStatus(opts = {}) {
  const platform = opts.platform || process.platform;
  const configDir = opts.configDir || getConfigDir();
  const paths = getOverseerPaths(configDir);
  const state = readJsonSafe(paths.statePath, {});
  const lock = readJsonSafe(paths.lockPath, null);
  const running = Boolean(lock?.pid && isProcessAlive(lock.pid));
  return {
    platform,
    taskName: platform === "win32" ? OVERSEER_TASK_NAME : OVERSEER_SYSTEMD_SERVICE_NAME,
    serviceInstalled: queryScheduledTaskInstalled(platform, OVERSEER_TASK_NAME, paths.launcherVbsPath, opts.skipOsQuery),
    running,
    lastScanAt: state.lastScanAt || null,
    lastTerminationAt: state.lastTerminationAt || null,
    pendingWarningsCount: Object.keys(state.pendingSignalsByAgent || {}).length,
    terminationCount: Array.isArray(state.terminationHistory) ? state.terminationHistory.length : 0,
    paths,
  };
}

export function getAuditorStatus(opts = {}) {
  const platform = opts.platform || process.platform;
  const configDir = opts.configDir || getConfigDir();
  const paths = getAuditorPaths(configDir);
  const state = readJsonSafe(paths.statePath, {});
  const lock = readJsonSafe(paths.lockPath, null);
  const running = Boolean(lock?.pid && isProcessAlive(lock.pid));
  return {
    platform,
    taskName: platform === "win32" ? AUDITOR_TASK_NAME : AUDITOR_SYSTEMD_SERVICE_NAME,
    serviceInstalled: queryScheduledTaskInstalled(platform, AUDITOR_TASK_NAME, paths.launcherVbsPath, opts.skipOsQuery),
    running,
    lastAuditAt: state.lastAuditAt || null,
    lastFindingsCount: Number(state.lastFindingsCount) || 0,
    lastSuppressedCount: Number(state.lastSuppressedCount) || 0,
    lastPromptWriteBackAt: state.lastPromptWriteBackAt || null,
    trackedFingerprints: Object.keys(state.seenFingerprints || {}).length,
    paths,
  };
}
