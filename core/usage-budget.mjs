import { createRequire } from "node:module";
import path from "node:path";
import { getConfigDir } from "./platform.mjs";
import {
  detectPlan,
  getPlanBudgetStatePath,
  normalizePlanName,
  readPlanBudgetState,
  writePlanBudgetState,
} from "./plan-detector.mjs";
import { readEfficiencyState, SEEDED_USER_PREFERENCES } from "./efficiency-ledger.mjs";

const require = createRequire(import.meta.url);
const planBudgetRuntime = require("../patches/antigravity/planBudgetRuntime.js");

export const DEFAULT_PRIMARY_MODEL = planBudgetRuntime.DEFAULT_PRIMARY_MODEL;
export const DEFAULT_UTILITY_MODEL = planBudgetRuntime.DEFAULT_UTILITY_MODEL;

export const PRIMARY_TASK_CLASSES = planBudgetRuntime.PRIMARY_TASK_CLASSES;
export const UTILITY_TASK_CLASSES = planBudgetRuntime.UTILITY_TASK_CLASSES;

export const PLAN_BUDGET_PROFILES = planBudgetRuntime.PLAN_BUDGET_PROFILES;

export const getPlanBudgetProfile = planBudgetRuntime.getPlanBudgetProfile;

/**
 * Compute weighted token cost from real transcript counters:
 * uncached input = 1.0x, output = 3.0x, cache_read = 0.1x.
 */
export const computeWeightedTokens = planBudgetRuntime.computeWeightedTokens;

export const assertPrimaryQualityPreserved = planBudgetRuntime.assertPrimaryQualityPreserved;
export const computeDegradationPolicy = planBudgetRuntime.computeDegradationPolicy;
export const routeModelForTask = planBudgetRuntime.routeModelForTask;
export const buildCacheFriendlyPromptLayout = planBudgetRuntime.buildCacheFriendlyPromptLayout;
export const compactContextPreservingFacts = planBudgetRuntime.compactContextPreservingFacts;
export const dedupeAndTruncateToolResult = planBudgetRuntime.dedupeAndTruncateToolResult;
export const createRequestCoalescer = planBudgetRuntime.createRequestCoalescer;
export const computePlanRetryDecision = planBudgetRuntime.computePlanRetryDecision;

/**
 * Extract real token and request usage counters from Antigravity transcript.jsonl events.
 */
export function summarizeTranscriptUsage(events) {
  const list = Array.isArray(events) ? events : [];
  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  let requests = 0;
  const byModel = {};

  for (const ev of list) {
    if (!ev || typeof ev !== "object") continue;
    const inp = Number(ev.input_tokens) || 0;
    const cache = Number(ev.cache_read_tokens) || 0;
    const out = Number(ev.output_tokens) || 0;
    const hasUsage = inp > 0 || cache > 0 || out > 0;
    if (!hasUsage && ev.type !== "PLANNER_RESPONSE") continue;

    inputTokens += inp;
    cacheReadTokens += cache;
    outputTokens += out;
    requests += 1;

    const model = String(ev.model || "unknown").trim() || "unknown";
    if (!byModel[model]) {
      byModel[model] = { inputTokens: 0, cacheReadTokens: 0, outputTokens: 0, requests: 0 };
    }
    byModel[model].inputTokens += inp;
    byModel[model].cacheReadTokens += cache;
    byModel[model].outputTokens += out;
    byModel[model].requests += 1;
  }

  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const weightedTokens = computeWeightedTokens({ inputTokens, outputTokens, cacheReadTokens });
  const totalInput = inputTokens + cacheReadTokens;
  const cacheHitRatio = totalInput > 0 ? Number((cacheReadTokens / totalInput).toFixed(4)) : 0;

  return {
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    weightedTokens,
    requests,
    cacheHitRatio,
    byModel,
  };
}

function pruneUsageWindow(entries, nowMs, windowMs) {
  const cutoff = nowMs - windowMs;
  return (Array.isArray(entries) ? entries : []).filter((e) => e && Number(e.tsMs) > cutoff);
}

function summarizeWindow(entries, profile, nowMs) {
  const active = pruneUsageWindow(entries, nowMs, profile.windowMs);
  let spendTokens = 0;
  let spendRequests = 0;
  let rawInputTokens = 0;
  let rawOutputTokens = 0;
  let rawCacheReadTokens = 0;
  let oldestTsMs = null;

  for (const e of active) {
    spendTokens += Number(e.weightedTokens) || 0;
    spendRequests += Number(e.requests) || 1;
    rawInputTokens += Number(e.inputTokens) || 0;
    rawOutputTokens += Number(e.outputTokens) || 0;
    rawCacheReadTokens += Number(e.cacheReadTokens) || 0;
    if (oldestTsMs === null || e.tsMs < oldestTsMs) oldestTsMs = e.tsMs;
  }

  const headroomTokens = Math.max(0, profile.windowTokens - spendTokens);
  const headroomRequests = Math.max(0, profile.windowRequests - spendRequests);
  const tokenUtil = profile.windowTokens > 0 ? spendTokens / profile.windowTokens : 0;
  const reqUtil = profile.windowRequests > 0 ? spendRequests / profile.windowRequests : 0;
  const utilizationFraction = Math.max(tokenUtil, reqUtil);
  const headroomFraction = Math.max(0, Number((1 - utilizationFraction).toFixed(4)));
  const retryAfterMs =
    oldestTsMs !== null && utilizationFraction >= 1
      ? Math.max(1_000, oldestTsMs + profile.windowMs - nowMs)
      : 0;

  return {
    activeEntries: active,
    spendTokens,
    spendRequests,
    rawInputTokens,
    rawOutputTokens,
    rawCacheReadTokens,
    headroomTokens,
    headroomRequests,
    utilizationFraction: Number(utilizationFraction.toFixed(4)),
    headroomFraction,
    retryAfterMs,
  };
}

export function recordUsage(configDir, usage, opts = {}) {
  const dir = path.resolve(configDir || getConfigDir());
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const state = readPlanBudgetState(dir);
  const detected = detectPlan({ configDir: dir, stateDir: opts.stateDir });
  const profile = getPlanBudgetProfile(opts.plan || detected.plan, state.budgetOverrides);

  const inputTokens = Math.max(0, Number(usage?.inputTokens) || 0);
  const outputTokens = Math.max(0, Number(usage?.outputTokens) || 0);
  const cacheReadTokens = Math.max(0, Number(usage?.cacheReadTokens) || 0);
  const requests = Math.max(1, Number(usage?.requests) || 1);
  const weightedTokens = computeWeightedTokens({ inputTokens, outputTokens, cacheReadTokens });

  const entry = {
    tsMs: nowMs,
    model: String(usage?.model || "unknown"),
    taskClass: String(usage?.taskClass || "primary_answer"),
    inputTokens,
    outputTokens,
    cacheReadTokens,
    weightedTokens,
    requests,
  };

  const pruned = pruneUsageWindow(state.usageWindow, nowMs, profile.windowMs);
  pruned.push(entry);
  const summary = summarizeWindow(pruned, profile, nowMs);
  const policy = computeDegradationPolicy(summary.utilizationFraction, profile);

  if (!opts.dryRun) {
    state.usageWindow = pruned.slice(-500);
    writePlanBudgetState(dir, state);
  }

  return {
    ok: true,
    dryRun: Boolean(opts.dryRun),
    weightedTokens,
    spendTokens: summary.spendTokens,
    spendRequests: summary.spendRequests,
    headroomTokens: summary.headroomTokens,
    headroomRequests: summary.headroomRequests,
    utilizationFraction: summary.utilizationFraction,
    policy,
  };
}

export function checkRateLimit(configDir, opts = {}) {
  const dir = path.resolve(configDir || getConfigDir());
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const state = readPlanBudgetState(dir);
  const detected = detectPlan({ configDir: dir, stateDir: opts.stateDir });
  const profile = getPlanBudgetProfile(opts.plan || detected.plan, state.budgetOverrides);
  const summary = summarizeWindow(state.usageWindow, profile, nowMs);

  let allowed = true;
  let reason = "ok";
  if (summary.spendTokens >= profile.windowTokens) {
    allowed = false;
    reason = "token_ceiling_reached";
  } else if (summary.spendRequests >= profile.windowRequests) {
    allowed = false;
    reason = "request_ceiling_reached";
  }

  return {
    allowed,
    reason,
    retryAfterMs: allowed ? 0 : summary.retryAfterMs,
    spendTokens: summary.spendTokens,
    spendRequests: summary.spendRequests,
    headroomTokens: summary.headroomTokens,
    headroomRequests: summary.headroomRequests,
    utilizationFraction: summary.utilizationFraction,
    ceiling: {
      windowTokens: profile.windowTokens,
      windowRequests: profile.windowRequests,
      windowMs: profile.windowMs,
    },
  };
}

export function setBudgetLimits(configDir, limits, opts = {}) {
  const dir = path.resolve(configDir || getConfigDir());
  const dryRun = Boolean(opts.dryRun);
  const state = readPlanBudgetState(dir);
  const nextOverrides = { ...(state.budgetOverrides || {}) };
  for (const key of [
    "windowTokens",
    "windowRequests",
    "windowMs",
    "maxConcurrentAgents",
    "contextBudgetChars",
    "maxToolOutputChars",
    "maxRetries",
    "retryBackoffBaseMs",
  ]) {
    if (limits && limits[key] !== undefined && limits[key] !== null) {
      const n = Number(limits[key]);
      if (!Number.isFinite(n) || n < 0) {
        throw new Error(`Invalid numeric limit for ${key}: ${limits[key]}`);
      }
      nextOverrides[key] = Math.floor(n);
    }
  }
  if (!dryRun) {
    state.budgetOverrides = nextOverrides;
    writePlanBudgetState(dir, state);
  }
  return {
    ok: true,
    dryRun,
    budgetOverrides: nextOverrides,
    statePath: getPlanBudgetStatePath(dir),
  };
}

export function resetBudgetUsage(configDir, opts = {}) {
  const dir = path.resolve(configDir || getConfigDir());
  const dryRun = Boolean(opts.dryRun);
  if (!dryRun) {
    const state = readPlanBudgetState(dir);
    state.usageWindow = [];
    writePlanBudgetState(dir, state);
  }
  return { ok: true, dryRun, cleared: !dryRun, statePath: getPlanBudgetStatePath(dir) };
}
/**
 * Improvement #3: Record utility-tier task outcomes so utility routing learns
 * which cheaper model achieves the highest success rate per token per task class.
 */
export function recordTaskOutcome(configDir, outcome, opts = {}) {
  const dir = path.resolve(configDir || getConfigDir());
  const taskClass = String(outcome?.taskClass || "classification").trim().toLowerCase();
  const model = String(outcome?.model || DEFAULT_UTILITY_MODEL).trim();
  const success = Boolean(outcome?.success);
  const tokens = Math.max(1, Number(outcome?.tokens) || 1);

  const state = readPlanBudgetState(dir);
  if (!state.taskOutcomes[taskClass]) state.taskOutcomes[taskClass] = {};
  const rec = state.taskOutcomes[taskClass][model] || { attempts: 0, successes: 0, totalTokens: 0 };
  rec.attempts += 1;
  if (success) rec.successes += 1;
  rec.totalTokens += tokens;
  rec.successRate = Number((rec.successes / rec.attempts).toFixed(4));
  rec.avgTokens = Math.round(rec.totalTokens / rec.attempts);
  state.taskOutcomes[taskClass][model] = rec;

  if (!opts.dryRun) {
    writePlanBudgetState(dir, state);
  }
  return { ok: true, dryRun: Boolean(opts.dryRun), taskClass, model, stats: rec };
}

export function getBestUtilityModelForTask(configDir, taskClass, fallbackModel = DEFAULT_UTILITY_MODEL) {
  const state = readPlanBudgetState(configDir);
  const bucket = state.taskOutcomes?.[String(taskClass || "").toLowerCase()];
  if (!bucket || typeof bucket !== "object") return fallbackModel;
  let best = null;
  for (const [model, stats] of Object.entries(bucket)) {
    if (!stats || stats.attempts < 2) continue;
    const score = (stats.successRate || 0) / Math.max(1, Math.log10((stats.avgTokens || 100) + 10));
    if (!best || score > best.score) best = { model, score };
  }
  return best ? best.model : fallbackModel;
}

export function buildModelRoutingTable(policy, opts = {}) {
  const primaryModel = opts.primaryModel || DEFAULT_PRIMARY_MODEL;
  const utilityModel = opts.utilityModel || DEFAULT_UTILITY_MODEL;
  const configDir = opts.configDir || getConfigDir();
  const table = {};
  for (const cls of PRIMARY_TASK_CLASSES) {
    table[cls] = routeModelForTask({ taskClass: cls, primaryModel, utilityModel, policy });
  }
  for (const cls of UTILITY_TASK_CLASSES) {
    const learned = getBestUtilityModelForTask(configDir, cls, utilityModel);
    table[cls] = routeModelForTask({
      taskClass: cls,
      primaryModel,
      utilityModel,
      policy,
      learnedUtilityModel: learned,
    });
  }
  return table;
}

/**
 * Evaluate a real v1internal:retrieveUserQuota snapshot (`models: [{ modelId, remainingFraction, resetTime }]`)
 * into a normalized utilization/headroom signal. Preferred over local token counters when present.
 */
export function evaluateQuotaSnapshot(quotaSnapshot, modelId = DEFAULT_PRIMARY_MODEL) {
  const models = Array.isArray(quotaSnapshot?.models) ? quotaSnapshot.models : [];
  if (models.length === 0) return null;
  const targetClean = String(modelId || "").trim().toLowerCase().replace(/^models\//, "");
  const matched =
    models.find((m) => String(m?.modelId || "").trim().toLowerCase().replace(/^models\//, "") === targetClean) ||
    models.reduce((min, m) =>
      (Number(m?.remainingFraction) ?? 1) < (Number(min?.remainingFraction) ?? 1) ? m : min
    );
  const rem = Number(matched?.remainingFraction);
  if (!Number.isFinite(rem)) return null;
  const clampedRem = Math.max(0, Math.min(1, rem));
  const utilizationFraction = Number((1 - clampedRem).toFixed(4));
  const resetMs = matched?.resetTime ? Date.parse(matched.resetTime) : 0;
  return {
    unit: "retrieveUserQuota_remainingFraction",
    modelId: matched.modelId || modelId,
    remainingFraction: Number(clampedRem.toFixed(4)),
    utilizationFraction,
    resetTime: matched.resetTime || null,
    retryAfterMs: clampedRem <= 0 && resetMs > Date.now() ? resetMs - Date.now() : 0,
  };
}

export function getBudgetStatus(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const nowMs = Number.isFinite(Number(opts.nowMs)) ? Number(opts.nowMs) : Date.now();
  const plan = detectPlan({
    configDir,
    stateDir: opts.stateDir,
    email: opts.email || null,
    appStoragePath: opts.appStoragePath || null,
    availableModels: opts.availableModels,
  });
  const state = readPlanBudgetState(configDir);
  const effectivePlan =
    opts.plan === "undetected"
      ? "undetected"
      : opts.plan
        ? normalizePlanName(opts.plan) || plan.plan
        : plan.plan;
  const profile = getPlanBudgetProfile(effectivePlan, state.budgetOverrides);
  const summary = summarizeWindow(state.usageWindow, profile, nowMs);
  const quotaEval = evaluateQuotaSnapshot(
    opts.quotaSnapshot || state.quotaSnapshot || null,
    opts.primaryModel || DEFAULT_PRIMARY_MODEL
  );
  const effectiveUtil = quotaEval ? Math.max(quotaEval.utilizationFraction, summary.utilizationFraction) : summary.utilizationFraction;
  const degradation = computeDegradationPolicy(effectiveUtil, profile);
  const modelRouting = buildModelRoutingTable(degradation, {
    configDir,
    primaryModel: opts.primaryModel || DEFAULT_PRIMARY_MODEL,
    utilityModel: opts.utilityModel || DEFAULT_UTILITY_MODEL,
  });

  return {
    ok: true,
    plan,
    savingsIntensity: profile.savingsIntensity || "moderate",
    budget: {
      unit: quotaEval ? quotaEval.unit : profile.unit,
      quotaSignal: quotaEval,
      ceiling: {
        windowTokens: profile.windowTokens,
        windowRequests: profile.windowRequests,
        windowMs: profile.windowMs,
      },
      spend: {
        weightedTokens: summary.spendTokens,
        requests: summary.spendRequests,
        rawInputTokens: summary.rawInputTokens,
        rawOutputTokens: summary.rawOutputTokens,
        rawCacheReadTokens: summary.rawCacheReadTokens,
      },
      headroom: {
        tokens: summary.headroomTokens,
        requests: summary.headroomRequests,
        fraction: quotaEval ? quotaEval.remainingFraction : summary.headroomFraction,
      },
      rateLimited: profile.savingsIntensity !== "minimal" && effectiveUtil >= 1,
      retryAfterMs: quotaEval?.retryAfterMs || summary.retryAfterMs,
    },
    degradation,
    modelRouting,
    statePath: getPlanBudgetStatePath(configDir),
  };
}

/**
 * Tailored workflow builder: combines detected plan + budget policy + concurrency +
 * context budget + retry policy + model routing + the user's 8 seeded preferences.
 */
export function buildTailoredWorkflow(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const budgetStatus = getBudgetStatus({ ...opts, configDir });
  const effState = readEfficiencyState(configDir);
  const storedPrefs = Array.isArray(effState.preferences) ? effState.preferences : [];
  const userPreferences =
    storedPrefs.length >= SEEDED_USER_PREFERENCES.length
      ? storedPrefs
      : [...SEEDED_USER_PREFERENCES];

  const profile = getPlanBudgetProfile(budgetStatus.plan.plan, readPlanBudgetState(configDir).budgetOverrides);
  return {
    ok: true,
    plan: budgetStatus.plan,
    degradation: budgetStatus.degradation,
    routing: budgetStatus.modelRouting,
    contextBudget: {
      maxChars: budgetStatus.degradation.contextBudgetChars,
      maxToolOutputChars: budgetStatus.degradation.maxToolOutputChars,
      budgetTriggeredCompaction: budgetStatus.degradation.enableBudgetCompaction,
    },
    concurrency: {
      maxConcurrentAgents: budgetStatus.degradation.maxConcurrentAgents,
      basePlanCap: profile.maxConcurrentAgents,
    },
    retryPolicy: {
      maxRetries: profile.maxRetries,
      backoffBaseMs: profile.retryBackoffBaseMs,
    },
    userPreferences,
  };
}
