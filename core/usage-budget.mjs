import crypto from "node:crypto";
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

export const DEFAULT_PRIMARY_MODEL = "gemini-4-neon-medium";
export const DEFAULT_UTILITY_MODEL = "gemini-2.5-flash-lite";

export const PRIMARY_TASK_CLASSES = Object.freeze([
  "primary_answer",
  "coding",
  "reasoning",
  "planning",
  "debugging",
  "review",
]);

export const UTILITY_TASK_CLASSES = Object.freeze([
  "classification",
  "extraction",
  "tool_output_formatting",
  "tool_output_summarization",
  "title_generation",
  "routing_check",
]);

const PRIMARY_TASK_SET = new Set(PRIMARY_TASK_CLASSES);
const UTILITY_TASK_SET = new Set(UTILITY_TASK_CLASSES);

const UTILITY_MODEL_RE = /(?:flash-lite|flash-image|nano-banana|gemini-2\.5-flash|^tab_|deepseek-v4\.1-flash-free)/i;

/**
 * Per-plan usage budget ceilings grounded in real transcript token counters
 * (`input_tokens`, `cache_read_tokens`, `output_tokens`) and request counts.
 */
export const PLAN_BUDGET_PROFILES = Object.freeze({
  Free: Object.freeze({
    plan: "Free",
    savingsIntensity: "aggressive",
    unit: "weighted_tokens",
    windowTokens: 250_000,
    windowRequests: 60,
    windowMs: 3_600_000,
    maxConcurrentAgents: 2,
    contextBudgetChars: 32_000,
    maxToolOutputChars: 4_000,
    maxRetries: 1,
    retryBackoffBaseMs: 4_000,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 60_000,
  }),
  Pro: Object.freeze({
    plan: "Pro",
    savingsIntensity: "moderate",
    unit: "weighted_tokens",
    windowTokens: 1_500_000,
    windowRequests: 240,
    windowMs: 3_600_000,
    maxConcurrentAgents: 4,
    contextBudgetChars: 96_000,
    maxToolOutputChars: 12_000,
    maxRetries: 2,
    retryBackoffBaseMs: 2_500,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 150_000,
  }),
  Standard: Object.freeze({
    plan: "Standard",
    savingsIntensity: "moderate",
    unit: "weighted_tokens",
    windowTokens: 2_000_000,
    windowRequests: 300,
    windowMs: 3_600_000,
    maxConcurrentAgents: 4,
    contextBudgetChars: 112_000,
    maxToolOutputChars: 14_000,
    maxRetries: 2,
    retryBackoffBaseMs: 2_000,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 180_000,
  }),
  Max: Object.freeze({
    plan: "Max",
    savingsIntensity: "moderate",
    unit: "weighted_tokens",
    windowTokens: 4_000_000,
    windowRequests: 500,
    windowMs: 3_600_000,
    maxConcurrentAgents: 6,
    contextBudgetChars: 160_000,
    maxToolOutputChars: 18_000,
    maxRetries: 3,
    retryBackoffBaseMs: 1_500,
    utilityOffloadByDefault: false,
    maxTokensWithoutDeliverable: 250_000,
  }),
  Ultra: Object.freeze({
    plan: "Ultra",
    savingsIntensity: "minimal",
    unit: "weighted_tokens",
    windowTokens: 12_000_000,
    windowRequests: 1_500,
    windowMs: 3_600_000,
    maxConcurrentAgents: 6,
    contextBudgetChars: 200_000,
    maxToolOutputChars: 24_000,
    maxRetries: 3,
    retryBackoffBaseMs: 1_000,
    utilityOffloadByDefault: false,
    maxTokensWithoutDeliverable: 350_000,
  }),
  Enterprise: Object.freeze({
    plan: "Enterprise",
    savingsIntensity: "minimal",
    unit: "weighted_tokens",
    windowTokens: 20_000_000,
    windowRequests: 2_400,
    windowMs: 3_600_000,
    maxConcurrentAgents: 8,
    contextBudgetChars: 256_000,
    maxToolOutputChars: 32_000,
    maxRetries: 3,
    retryBackoffBaseMs: 1_000,
    utilityOffloadByDefault: false,
    maxTokensWithoutDeliverable: 500_000,
  }),
  undetected: Object.freeze({
    plan: "undetected",
    savingsIntensity: "aggressive",
    unit: "weighted_tokens",
    windowTokens: 500_000,
    windowRequests: 100,
    windowMs: 3_600_000,
    maxConcurrentAgents: 2,
    contextBudgetChars: 48_000,
    maxToolOutputChars: 6_000,
    maxRetries: 1,
    retryBackoffBaseMs: 3_000,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 80_000,
    isFallbackConservative: true,
  }),
});

export function getPlanBudgetProfile(planName, overrides = null) {
  const norm = normalizePlanName(planName) || "undetected";
  const base = PLAN_BUDGET_PROFILES[norm] || PLAN_BUDGET_PROFILES.undetected;
  const ov = overrides && typeof overrides === "object" ? overrides : {};
  const pickPos = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    ...base,
    windowTokens: pickPos(ov.windowTokens, base.windowTokens),
    windowRequests: pickPos(ov.windowRequests, base.windowRequests),
    windowMs: pickPos(ov.windowMs, base.windowMs),
    maxConcurrentAgents: pickPos(ov.maxConcurrentAgents, base.maxConcurrentAgents),
    contextBudgetChars: pickPos(ov.contextBudgetChars, base.contextBudgetChars),
    maxToolOutputChars: pickPos(ov.maxToolOutputChars, base.maxToolOutputChars),
    maxRetries: Number.isFinite(Number(ov.maxRetries)) && Number(ov.maxRetries) >= 0 ? Math.floor(Number(ov.maxRetries)) : base.maxRetries,
    retryBackoffBaseMs: pickPos(ov.retryBackoffBaseMs, base.retryBackoffBaseMs),
  };
}

/**
 * Compute weighted token cost from real transcript counters:
 * uncached input = 1.0x, output = 3.0x, cache_read = 0.1x.
 */
export function computeWeightedTokens({ inputTokens = 0, outputTokens = 0, cacheReadTokens = 0 } = {}) {
  const inp = Math.max(0, Number(inputTokens) || 0);
  const out = Math.max(0, Number(outputTokens) || 0);
  const cache = Math.max(0, Number(cacheReadTokens) || 0);
  return Math.round(inp + out * 3 + cache * 0.1);
}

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

/**
 * Hard quality-guard assertion: the primary answer path must NEVER silently drop
 * to a cheaper utility tier. Throws QUALITY_GUARD_VIOLATION if violated.
 */
export function assertPrimaryQualityPreserved(primaryModel, chosenModel, taskClass = "primary_answer") {
  if (!PRIMARY_TASK_SET.has(taskClass)) return true;
  const p = String(primaryModel || "").trim();
  const c = String(chosenModel || "").trim();
  if (!c || c !== p || (UTILITY_MODEL_RE.test(c) && !UTILITY_MODEL_RE.test(p))) {
    throw new Error(
      `QUALITY_GUARD_VIOLATION: primary taskClass="${taskClass}" cannot drop from "${p}" to "${c}"`
    );
  }
  return true;
}

/**
 * Compute usage-side degradation policy from budget utilization (0..1+).
 * Primary quality tier is ALWAYS preserved (`preservePrimaryQualityTier: true`).
 */
export function computeDegradationPolicy(utilizationFraction, profile = PLAN_BUDGET_PROFILES.Pro) {
  const util = Math.max(0, Number(utilizationFraction) || 0);
  const intensity = profile?.savingsIntensity || "moderate";

  // Generous plans (Ultra / Max / Enterprise) run at minimal savings intensity:
  // only zero-quality-cost mechanisms apply (prefix caching, duplicate request coalescing,
  // exact tool-result dedupe). Never degrade, never compact aggressively, never reroute tiers.
  if (intensity === "minimal") {
    return {
      level: "minimal_only",
      savingsIntensity: "minimal",
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: false,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: false,
      injectBudgetPromptRule: false,
      maxToolOutputChars: profile.maxToolOutputChars,
      contextBudgetChars: profile.contextBudgetChars,
      maxConcurrentAgents: profile.maxConcurrentAgents,
      rateLimitNonCritical: false,
    };
  }

  if (util >= 1.0) {
    return {
      level: "at_ceiling",
      savingsIntensity: intensity,
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: true,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: true,
      injectBudgetPromptRule: true,
      maxToolOutputChars: Math.max(1_500, Math.floor(profile.maxToolOutputChars * 0.4)),
      contextBudgetChars: Math.max(16_000, Math.floor(profile.contextBudgetChars * 0.65)),
      maxConcurrentAgents: 1,
      rateLimitNonCritical: true,
    };
  }
  if (util >= 0.9) {
    return {
      level: "conserving",
      savingsIntensity: intensity,
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: true,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: true,
      injectBudgetPromptRule: true,
      maxToolOutputChars: Math.max(2_000, Math.floor(profile.maxToolOutputChars * 0.55)),
      contextBudgetChars: Math.max(24_000, Math.floor(profile.contextBudgetChars * 0.75)),
      maxConcurrentAgents: Math.max(1, Math.floor(profile.maxConcurrentAgents * 0.5)),
      rateLimitNonCritical: false,
    };
  }
  if (util >= 0.7 || (intensity === "aggressive" && util >= 0.5)) {
    return {
      level: "tightening",
      savingsIntensity: intensity,
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: true,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: true,
      injectBudgetPromptRule: true,
      maxToolOutputChars: Math.max(3_000, Math.floor(profile.maxToolOutputChars * 0.75)),
      contextBudgetChars: Math.max(32_000, Math.floor(profile.contextBudgetChars * 0.85)),
      maxConcurrentAgents: Math.max(1, profile.maxConcurrentAgents - 1),
      rateLimitNonCritical: false,
    };
  }
  return {
    level: "normal",
    savingsIntensity: intensity,
    utilizationFraction: Number(util.toFixed(4)),
    preservePrimaryQualityTier: true,
    offloadUtilityTasks: Boolean(profile.utilityOffloadByDefault),
    enablePrefixCaching: true,
    enableToolResultDedupe: true,
    enableRequestCoalescing: true,
    enableBudgetCompaction: intensity === "aggressive",
    injectBudgetPromptRule: false,
    maxToolOutputChars: profile.maxToolOutputChars,
    contextBudgetChars: profile.contextBudgetChars,
    maxConcurrentAgents: profile.maxConcurrentAgents,
    rateLimitNonCritical: false,
  };
}

/**
 * Route a task class to its model tier while enforcing the hard quality guard on primary tasks.
 */
export function routeModelForTask({
  taskClass = "primary_answer",
  primaryModel = DEFAULT_PRIMARY_MODEL,
  utilityModel = DEFAULT_UTILITY_MODEL,
  policy = null,
  learnedUtilityModel = null,
} = {}) {
  const cls = String(taskClass || "primary_answer").trim().toLowerCase();
  const isUtility = UTILITY_TASK_SET.has(cls);
  const pol = policy || computeDegradationPolicy(0);

  if (!isUtility) {
    const chosen = primaryModel;
    assertPrimaryQualityPreserved(primaryModel, chosen, PRIMARY_TASK_SET.has(cls) ? cls : "primary_answer");
    return {
      taskClass: cls,
      tier: "primary",
      model: chosen,
      degraded: false,
      reason: "primary_quality_guard_preserved",
    };
  }

  if (pol.offloadUtilityTasks) {
    const chosenUtility = learnedUtilityModel || utilityModel;
    return {
      taskClass: cls,
      tier: "utility",
      model: chosenUtility,
      degraded: true,
      reason: `utility_offload_${pol.level}`,
    };
  }

  return {
    taskClass: cls,
    tier: "utility",
    model: primaryModel,
    degraded: false,
    reason: "utility_headroom_abundant",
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
 * Mechanism 1: Prompt/prefix caching layout.
 * Keeps static preamble + learned rules in a stable prefix so provider prompt caches hit on every turn,
 * placing dynamic turn context strictly at the tail.
 */
export function buildCacheFriendlyPromptLayout({ staticPreamble = "", learnedRules = "", dynamicContext = "" } = {}) {
  const prefixParts = [String(staticPreamble || "").trim(), String(learnedRules || "").trim()].filter(Boolean);
  const staticPrefix = prefixParts.join("\n\n");
  const dynamicTail = String(dynamicContext || "").trim();
  const prefixHash = crypto.createHash("sha256").update(staticPrefix).digest("hex").slice(0, 16);
  const prompt = [staticPrefix, dynamicTail].filter(Boolean).join("\n\n");
  return {
    prompt,
    staticPrefix,
    dynamicTail,
    prefixHash,
    staticChars: staticPrefix.length,
    dynamicChars: dynamicTail.length,
  };
}

const LOAD_BEARING_FACT_RE =
  /(?:[a-fA-F0-9]{40,64}|\b[a-f0-9]{7,12}\b|[A-Za-z]:\\[^\s]+|\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+|\b(?:Error|TypeError|ReferenceError|SyntaxError|AssertionError|exit code|sha256|HEAD|commit|PASS|FAIL)\b)/;

/**
 * Mechanism 2 (and Improvement #1): Budget-triggered context compaction that PRESERVES
 * load-bearing facts (hashes, SHAs, file paths, errors, exit codes, pinned user turns)
 * instead of blind head/tail truncation.
 */
export function compactContextPreservingFacts(messages, opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const maxChars = Math.max(400, Number(opts.maxChars) || 32_000);
  const originalChars = list.reduce((sum, m) => sum + String(m?.content || "").length, 0);
  if (originalChars <= maxChars || list.length <= 2) {
    return {
      compacted: false,
      originalChars,
      totalChars: originalChars,
      preservedFactsCount: 0,
      messages: list,
    };
  }

  const facts = [];
  const nextMessages = list.map((msg, idx) => {
    const content = String(msg?.content || "");
    const isEdge = idx === 0 || idx === list.length - 1;
    if (isEdge && content.length <= Math.floor(maxChars * 0.4)) {
      return { ...msg, content };
    }
    const lines = content.split(/\r?\n/);
    const loadBearingLines = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (LOAD_BEARING_FACT_RE.test(trimmed)) {
        const snippet = trimmed.slice(0, 220);
        loadBearingLines.push(snippet);
        facts.push(snippet);
      }
    }
    if (loadBearingLines.length > 0) {
      const summary = `[compacted turn ${idx + 1}, preserved ${loadBearingLines.length} fact(s)]\n${loadBearingLines.slice(0, 4).join("\n")}`;
      return { ...msg, content: summary };
    }
    return {
      ...msg,
      content: `[compacted turn ${idx + 1}: ${content.slice(0, 96).replace(/\s+/g, " ").trim()}...]`,
    };
  });

  const totalChars = nextMessages.reduce((sum, m) => sum + String(m?.content || "").length, 0);
  return {
    compacted: true,
    originalChars,
    totalChars,
    savedChars: Math.max(0, originalChars - totalChars),
    preservedFactsCount: facts.length,
    messages: nextMessages,
  };
}

/**
 * Mechanism 3: Tool-result deduplication & over-long tool-output truncation.
 * Replaces identical unchanged tool outputs with a compact cache pointer and
 * truncates oversized outputs while preserving head, tail, and error/hash lines.
 */
export function dedupeAndTruncateToolResult(toolName, args, rawOutput, seenCache = new Map(), opts = {}) {
  const outputStr = String(rawOutput == null ? "" : rawOutput);
  const maxChars = Math.max(200, Number(opts.maxChars) || 8_000);
  const keyHash = crypto
    .createHash("sha256")
    .update(`${String(toolName || "")}:${JSON.stringify(args || {})}`)
    .digest("hex")
    .slice(0, 12);
  const contentHash = crypto.createHash("sha256").update(outputStr).digest("hex").slice(0, 12);

  const prev = seenCache.get(keyHash);
  if (prev && prev.contentHash === contentHash) {
    return {
      deduped: true,
      truncated: false,
      savedChars: outputStr.length,
      ref: contentHash,
      output: `[cached_tool_result tool=${toolName} ref=${contentHash} bytes=${Buffer.byteLength(outputStr, "utf8")} unchanged]`,
    };
  }
  seenCache.set(keyHash, { contentHash, bytes: Buffer.byteLength(outputStr, "utf8") });

  if (outputStr.length <= maxChars) {
    return {
      deduped: false,
      truncated: false,
      savedChars: 0,
      ref: contentHash,
      output: outputStr,
    };
  }

  const headBudget = Math.floor(maxChars * 0.45);
  const tailBudget = Math.floor(maxChars * 0.35);
  const head = outputStr.slice(0, headBudget).trimEnd();
  const tail = outputStr.slice(-tailBudget).trimStart();
  const omitted = outputStr.length - head.length - tail.length;
  const truncatedOut = `${head}\n... [truncated ${omitted} chars to fit plan budget] ...\n${tail}`;
  return {
    deduped: false,
    truncated: true,
    savedChars: Math.max(0, outputStr.length - truncatedOut.length),
    ref: contentHash,
    output: truncatedOut,
  };
}

/**
 * Mechanism 4: Request coalescer to eliminate duplicate concurrent proxy/metadata calls
 * (e.g. parallel fetchAvailableModels / loadCodeAssist / utility calls).
 */
export function createRequestCoalescer(opts = {}) {
  const ttlMs = Math.max(0, Number(opts.ttlMs) || 2_000);
  const inflight = new Map();
  const cache = new Map();
  let coalescedHits = 0;
  let cacheHits = 0;

  return {
    async run(key, fn) {
      const k = String(key || "");
      const now = Date.now();
      const cached = cache.get(k);
      if (cached && cached.expiresAt > now) {
        cacheHits += 1;
        return cached.value;
      }
      if (inflight.has(k)) {
        coalescedHits += 1;
        return inflight.get(k);
      }
      const p = Promise.resolve()
        .then(() => fn())
        .then((val) => {
          if (ttlMs > 0) {
            cache.set(k, { value: val, expiresAt: Date.now() + ttlMs });
          }
          inflight.delete(k);
          return val;
        })
        .catch((err) => {
          inflight.delete(k);
          throw err;
        });
      inflight.set(k, p);
      return p;
    },
    stats() {
      return { coalescedHits, cacheHits, inflightCount: inflight.size, cacheSize: cache.size };
    },
    clear() {
      inflight.clear();
      cache.clear();
    },
  };
}

/**
 * Mechanism 5: Plan-aware retry & backoff decision so tighter plans back off
 * instead of burning quota against a 429 / RESOURCE_EXHAUSTED rate limit.
 */
export function computePlanRetryDecision({ statusCode = 429, attempt = 0, plan = "Pro", retryAfterMs = 0 } = {}) {
  const profile = getPlanBudgetProfile(plan);
  const isRateLimit = Number(statusCode) === 429 || Number(statusCode) === 529;
  const maxRetries = isRateLimit ? Math.min(profile.maxRetries, plan === "Free" || plan === "undetected" ? 0 : profile.maxRetries) : profile.maxRetries;
  const delayMs = Math.max(
    Number(retryAfterMs) || 0,
    profile.retryBackoffBaseMs * Math.pow(2, Math.max(0, Number(attempt) || 0))
  );
  const shouldRetry = Number(attempt) < maxRetries;
  return {
    shouldRetry,
    delayMs,
    maxRetries,
    reason: shouldRetry ? "backoff_before_retry" : "plan_retry_ceiling_stop_burning_quota",
  };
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
  const plan = detectPlan({ configDir, stateDir: opts.stateDir, availableModels: opts.availableModels });
  const state = readPlanBudgetState(configDir);
  const effectivePlan = opts.plan ? normalizePlanName(opts.plan) || plan.plan : plan.plan;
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
