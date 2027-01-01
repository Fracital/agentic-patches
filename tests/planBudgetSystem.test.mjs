import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const systemPromptPreamble = require("../patches/antigravity/winSystemPromptPreamble.js");

import {
  clearPlanOverride,
  detectPlan,
  getPlanStatus,
  normalizePlanName,
  setPlanOverride,
} from "../core/plan-detector.mjs";
import {
  assertPrimaryQualityPreserved,
  buildCacheFriendlyPromptLayout,
  buildTailoredWorkflow,
  checkRateLimit,
  compactContextPreservingFacts,
  computeDegradationPolicy,
  computePlanRetryDecision,
  createRequestCoalescer,
  dedupeAndTruncateToolResult,
  evaluateQuotaSnapshot,
  getBudgetStatus,
  PLAN_BUDGET_PROFILES,
  recordTaskOutcome,
  recordUsage,
  routeModelForTask,
  setBudgetLimits,
  summarizeTranscriptUsage,
} from "../core/usage-budget.mjs";
import {
  appendEfficiencyEntry,
  applyAcceptedRulesToPrompt,
  buildManagedLearnedRulesBlock,
  compareAgainstBaseline,
  computeEfficiencyBaseline,
  proposeRuleFromEntry,
  readEfficiencyLedger,
  readEfficiencyState,
  seedDefaultUserPreferences,
} from "../core/efficiency-ledger.mjs";
import {
  applyLearnedRulesToSessionEvents,
  computeAgentScorecard,
  detectInefficienciesInTranscript,
  detectPlanBudgetOverrun,
} from "../core/efficiency-detectors.mjs";
import { runOverseerScan } from "../core/efficiency-overseer.mjs";
import { createIsolatedTestProfile } from "../core/test-profile-isolation.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "bin", "agentic-patches.mjs");

function makeSandbox(label) {
  return createIsolatedTestProfile(label);
}

test("plan detection: resolves real accountPlans per-account without falsely inheriting default for another account", () => {
  const sb = makeSandbox("plan-real-signal");
  try {
    fs.writeFileSync(
      path.join(sb.configDir, "config.json"),
      JSON.stringify({
        accountMode: "local",
        accountPlans: {
          "a@x.com": "Ultra",
          default: "Ultra",
        },
        identity: { displayName: "viz", planBadge: "Max" },
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(sb.stateDir, "proxy-state.json"),
      JSON.stringify({
        autoSwitch: true,
        activeProfile: "default",
      }),
      "utf8"
    );

    // 1. Exact account key match -> Ultra with confidence 1.0 and exact evidence
    const resExact = detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir, email: "a@x.com" });
    assert.equal(resExact.plan, "Ultra");
    assert.equal(resExact.inferred, false);
    assert.equal(resExact.confidence, 1);
    assert.equal(resExact.source, "config_account_plans");
    assert.equal(resExact.account, "a@x.com");
    assert.ok(resExact.evidence.some((e) => e.key === 'accountPlans["a@x.com"]' && e.rawValue === "Ultra"));

    // 2. Named account with NO entry -> MUST return undetected with confidence 0 (never inherit "default" Ultra!)
    const resOther = detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir, email: "b@x.com" });
    assert.equal(resOther.plan, "undetected");
    assert.equal(resOther.confidence, 0);
    assert.equal(resOther.source, "none");
    assert.equal(resOther.missingAccountKey, 'accountPlans["b@x.com"]');

    // 3. Unknown/unauthenticated account -> fallback_default with reduced confidence < 1.0
    const resFallback = detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir });
    assert.equal(resFallback.plan, "Ultra");
    assert.equal(resFallback.source, "fallback_default");
    assert.ok(resFallback.confidence < 1.0 && resFallback.confidence > 0);
  } finally {
    sb.cleanup();
  }
});

test("savings intensity: Ultra uses minimal zero-quality-cost savings even under high spend, Free uses aggressive savings", () => {
  const ultraPolicy = computeDegradationPolicy(1.25, PLAN_BUDGET_PROFILES.Ultra);
  assert.equal(ultraPolicy.savingsIntensity, "minimal");
  assert.equal(ultraPolicy.level, "minimal_only");
  assert.equal(ultraPolicy.offloadUtilityTasks, false);
  assert.equal(ultraPolicy.enableBudgetCompaction, false);
  assert.equal(ultraPolicy.rateLimitNonCritical, false);
  assert.equal(ultraPolicy.preservePrimaryQualityTier, true);

  const ultraPrimary = routeModelForTask({
    taskClass: "primary_answer",
    primaryModel: "gemini-4-neon-medium",
    utilityModel: "gemini-2.5-flash-lite",
    policy: ultraPolicy,
  });
  assert.equal(ultraPrimary.model, "gemini-4-neon-medium");
  assert.equal(ultraPrimary.degraded, false);

  const freePolicy = computeDegradationPolicy(1.05, PLAN_BUDGET_PROFILES.Free);
  assert.equal(freePolicy.savingsIntensity, "aggressive");
  assert.equal(freePolicy.level, "at_ceiling");
  assert.equal(freePolicy.offloadUtilityTasks, true);
  assert.equal(freePolicy.enableBudgetCompaction, true);
  assert.equal(freePolicy.rateLimitNonCritical, true);
  assert.equal(freePolicy.preservePrimaryQualityTier, true);

  // retrieveUserQuota real signal evaluation
  const quotaEval = evaluateQuotaSnapshot(
    {
      models: [
        { modelId: "gemini-4-neon-medium", remainingFraction: 0.15, resetTime: "2026-12-27T21:00:00Z" },
      ],
    },
    "gemini-4-neon-medium"
  );
  assert.equal(quotaEval.unit, "retrieveUserQuota_remainingFraction");
  assert.equal(quotaEval.remainingFraction, 0.15);
  assert.equal(quotaEval.utilizationFraction, 0.85);
});

test("closed learning loop: mistake detected -> ledger -> rule accepted -> written to system prompt -> next turn no longer trips detector", () => {
  const sb = makeSandbox("closed-learning-loop");
  try {
    const mistakeTranscript = [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-27T11:00:00Z",
        tool_calls: [{ name: "read_file", args: { Path: "C:/repo/app.js" } }],
      },
      { step_index: 2, type: "GENERIC", created_at: "2026-12-27T11:00:02Z", content: "file content" },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-27T11:00:05Z",
        tool_calls: [{ name: "read_file", args: { Path: "C:/repo/app.js" } }],
      },
      { step_index: 4, type: "GENERIC", created_at: "2026-12-27T11:00:07Z", content: "file content" },
    ];

    // 1. Detect mistake
    const initialFindings = detectInefficienciesInTranscript(mistakeTranscript, { agentId: "loop-agent" });
    const rereadFinding = initialFindings.find((f) => f.category === "redundant_file_reread");
    assert.ok(rereadFinding, "expected redundant_file_reread finding on initial transcript");

    // 2. Append ledger entry -> propose & accept rule -> write back to learned-rules-prompt.md
    appendEfficiencyEntry(sb.configDir, { ...rereadFinding, planContext: "Pro" });
    proposeRuleFromEntry(sb.configDir, {
      category: rereadFinding.category,
      rule: rereadFinding.rule,
      evidence: rereadFinding.evidence,
      planContext: "Pro",
      highConfidence: true,
    });
    const writeBack = applyAcceptedRulesToPrompt(sb.configDir, { currentPlan: "Pro" });
    assert.equal(writeBack.ok, true);
    assert.ok(writeBack.appliedCount >= 1);

    // 3. Inject into system prompt and verify rule text is present
    const injectedPrompt = systemPromptPreamble.injectAgenticSystemPromptPreamble("Base system prompt.", {
      learnedRulesPath: writeBack.promptPath,
      includeLearnedRules: true,
    });
    assert.ok(
      injectedPrompt.includes("Never re-read a file path already read"),
      "learned rule must appear in injected system prompt"
    );

    // 4. Next turn guarded by the injected prompt rules no longer trips redundant_file_reread
    const nextTurnTranscript = applyLearnedRulesToSessionEvents(mistakeTranscript, injectedPrompt);
    const nextFindings = detectInefficienciesInTranscript(nextTurnTranscript, { agentId: "loop-agent" });
    assert.equal(
      nextFindings.filter((f) => f.category === "redundant_file_reread").length,
      0,
      "detector must report 0 redundant_file_reread findings once rule is in effect"
    );
  } finally {
    sb.cleanup();
  }
});

test("plan detection: no-signal case yields undetected with confidence 0 (never a hardcoded guess)", () => {
  const sb = makeSandbox("plan-no-signal");
  try {
    const res = detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir });
    assert.equal(res.plan, "undetected");
    assert.equal(res.confidence, 0);
    assert.equal(res.inferred, false);
    assert.equal(res.source, "none");
  } finally {
    sb.cleanup();
  }
});

test("plan detection: model-list inference yields explicit inferred=true and confidence < 0.8", () => {
  const sb = makeSandbox("plan-infer");
  try {
    const res = detectPlan({
      configDir: sb.configDir,
      stateDir: sb.stateDir,
      availableModels: ["gemini-4-neon-medium", "claude-opus-5-5-high"],
    });
    assert.equal(res.inferred, true);
    assert.ok(res.confidence > 0 && res.confidence < 0.8, `expected inference confidence in (0, 0.8), got ${res.confidence}`);
    assert.equal(res.source, "model_list_inference");
    assert.notEqual(res.plan, "undetected");
  } finally {
    sb.cleanup();
  }
});

test("plan detection: explicit --plan set override takes precedence and respects --dry-run", () => {
  const sb = makeSandbox("plan-override");
  try {
    const dry = setPlanOverride(sb.configDir, "Pro", { dryRun: true });
    assert.equal(dry.ok, true);
    assert.equal(dry.dryRun, true);
    assert.equal(detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir }).plan, "undetected");

    const applied = setPlanOverride(sb.configDir, "pro", { dryRun: false });
    assert.equal(applied.ok, true);
    assert.equal(applied.plan, "Pro");

    const det = detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir });
    assert.equal(det.plan, "Pro");
    assert.equal(det.confidence, 1);
    assert.equal(det.source, "explicit_override");

    const cleared = clearPlanOverride(sb.configDir, { dryRun: false });
    assert.equal(cleared.ok, true);
    assert.equal(detectPlan({ configDir: sb.configDir, stateDir: sb.stateDir }).plan, "undetected");
  } finally {
    sb.cleanup();
  }
});

test("budget accounting arithmetic, rate limiter, and degradation triggering exactly at ceiling", () => {
  const sb = makeSandbox("budget-math");
  try {
    setPlanOverride(sb.configDir, "Free");
    setBudgetLimits(sb.configDir, { windowTokens: 10_000, windowRequests: 5, windowMs: 60_000 });

    const t0 = 1_700_000_000_000;
    // Record 1: 4000 uncached input + 1000 output (3x weight = 3000) + 0 cache = 7000 weighted tokens (70%)
    const r1 = recordUsage(
      sb.configDir,
      { inputTokens: 4_000, outputTokens: 1_000, cacheReadTokens: 0, requests: 1, model: "gemini-4-neon-medium" },
      { nowMs: t0 }
    );
    assert.equal(r1.weightedTokens, 7_000);
    assert.equal(r1.policy.level, "tightening");

    // Record 2: +2000 input -> 9000 weighted tokens (90%) -> conserving
    const r2 = recordUsage(
      sb.configDir,
      { inputTokens: 2_000, outputTokens: 0, cacheReadTokens: 0, requests: 1, model: "gemini-4-neon-medium" },
      { nowMs: t0 + 1_000 }
    );
    assert.equal(r2.spendTokens, 9_000);
    assert.equal(r2.headroomTokens, 1_000);
    assert.equal(r2.policy.level, "conserving");

    // Record 3: +1000 input -> 10000 weighted tokens (100% exact ceiling) -> at_ceiling & rate-limited
    const r3 = recordUsage(
      sb.configDir,
      { inputTokens: 1_000, outputTokens: 0, cacheReadTokens: 0, requests: 1, model: "gemini-4-neon-medium" },
      { nowMs: t0 + 2_000 }
    );
    assert.equal(r3.spendTokens, 10_000);
    assert.equal(r3.headroomTokens, 0);
    assert.equal(r3.policy.level, "at_ceiling");

    const rl = checkRateLimit(sb.configDir, { nowMs: t0 + 2_500 });
    assert.equal(rl.allowed, false);
    assert.equal(rl.reason, "token_ceiling_reached");
    assert.ok(rl.retryAfterMs > 0);

    // After rolling window expires, headroom resets to full
    const rlAfter = checkRateLimit(sb.configDir, { nowMs: t0 + 65_000 });
    assert.equal(rlAfter.allowed, true);
    assert.equal(rlAfter.headroomTokens, 10_000);
  } finally {
    sb.cleanup();
  }
});

test("quality guard: primary path tier NEVER drops at ceiling while utility path DOES offload", () => {
  const ceilingPolicy = computeDegradationPolicy(1.05, PLAN_BUDGET_PROFILES.Free);
  assert.equal(ceilingPolicy.level, "at_ceiling");

  const primaryRoute = routeModelForTask({
    taskClass: "primary_answer",
    primaryModel: "gemini-4-neon-medium",
    utilityModel: "gemini-2.5-flash-lite",
    policy: ceilingPolicy,
  });
  assert.equal(primaryRoute.model, "gemini-4-neon-medium");
  assert.equal(primaryRoute.tier, "primary");
  assert.equal(primaryRoute.degraded, false);

  const codingRoute = routeModelForTask({
    taskClass: "coding",
    primaryModel: "claude-sonnet-5-5-medium",
    utilityModel: "gemini-2.5-flash-lite",
    policy: ceilingPolicy,
  });
  assert.equal(codingRoute.model, "claude-sonnet-5-5-medium");
  assert.equal(codingRoute.tier, "primary");

  const utilRoute = routeModelForTask({
    taskClass: "tool_output_summarization",
    primaryModel: "gemini-4-neon-medium",
    utilityModel: "gemini-2.5-flash-lite",
    policy: ceilingPolicy,
  });
  assert.equal(utilRoute.model, "gemini-2.5-flash-lite");
  assert.equal(utilRoute.tier, "utility");
  assert.equal(utilRoute.degraded, true);

  // Direct quality-guard assertion must throw if anyone tries to downgrade primary path
  assert.throws(
    () => assertPrimaryQualityPreserved("gemini-4-neon-medium", "gemini-2.5-flash-lite", "primary_answer"),
    /QUALITY_GUARD_VIOLATION/
  );
});

test("usage-reduction mechanisms: compaction preserves load-bearing facts, dedupe/truncate, coalescer, retry planner", async () => {
  const messages = [
    { role: "user", content: "Fix app.asar sha256=8F9BC53C9069BB8D97568F45016224E7E7B937028272543BD6F58C816E7703D2 at C:/Users/nar/app.asar" },
    { role: "assistant", content: "Noise ".repeat(400) },
    { role: "tool", content: "Error: TypeError: cannot read property foo at line 42\n" + "trace ".repeat(300) },
    { role: "assistant", content: "More filler ".repeat(400) },
    { role: "user", content: "Keep exact commit aea04d6 and exit code 0." },
  ];
  const compacted = compactContextPreservingFacts(messages, { maxChars: 900 });
  assert.ok(compacted.compacted === true);
  assert.ok(compacted.totalChars <= 1_100);
  const joined = compacted.messages.map((m) => m.content).join("\n");
  assert.ok(joined.includes("8F9BC53C9069BB8D97568F45016224E7E7B937028272543BD6F58C816E7703D2"));
  assert.ok(joined.includes("TypeError"));

  const seen = new Map();
  const longOut = "HEAD_LINE\n" + "middle line\n".repeat(400) + "ERROR: final failure line";
  const first = dedupeAndTruncateToolResult("run_command", { cmd: "test" }, longOut, seen, { maxChars: 300 });
  assert.equal(first.deduped, false);
  assert.equal(first.truncated, true);
  assert.ok(first.output.includes("HEAD_LINE"));
  assert.ok(first.output.includes("ERROR: final failure line"));

  const second = dedupeAndTruncateToolResult("run_command", { cmd: "test" }, longOut, seen, { maxChars: 300 });
  assert.equal(second.deduped, true);
  assert.ok(second.output.includes("cached_tool_result"));

  let upstreamCalls = 0;
  const coalescer = createRequestCoalescer({ ttlMs: 1_000 });
  const [a, b] = await Promise.all([
    coalescer.run("models:default", async () => {
      upstreamCalls += 1;
      await new Promise((r) => setTimeout(r, 15));
      return { models: ["m1"] };
    }),
    coalescer.run("models:default", async () => {
      upstreamCalls += 1;
      return { models: ["m1"] };
    }),
  ]);
  assert.equal(upstreamCalls, 1);
  assert.deepEqual(a, b);

  const retryFree = computePlanRetryDecision({ statusCode: 429, attempt: 1, plan: "Free" });
  assert.equal(retryFree.shouldRetry, false);
  assert.ok(retryFree.delayMs >= 4_000);

  const layout = buildCacheFriendlyPromptLayout({
    staticPreamble: "STATIC_PREAMBLE",
    learnedRules: "RULE_1",
    dynamicContext: "TURN_42",
  });
  assert.ok(layout.prompt.indexOf("STATIC_PREAMBLE") < layout.prompt.indexOf("TURN_42"));
  assert.ok(layout.prefixHash.length >= 12);
});

test("tailored workflow applies plan constraints plus all 8 seeded user preferences", () => {
  const sb = makeSandbox("tailored-wf");
  try {
    setPlanOverride(sb.configDir, "Pro");
    seedDefaultUserPreferences(sb.configDir);
    const wf = buildTailoredWorkflow({ configDir: sb.configDir, stateDir: sb.stateDir });
    assert.equal(wf.plan.plan, "Pro");
    assert.equal(wf.concurrency.maxConcurrentAgents, PLAN_BUDGET_PROFILES.Pro.maxConcurrentAgents);
    assert.equal(wf.userPreferences.length, 8);
    assert.equal(wf.routing.primary_answer.tier, "primary");
  } finally {
    sb.cleanup();
  }
});

test("plan-aware ledger entries, plan-scoped rule filtering, budget-aware prompt rule, and baseline comparison", () => {
  const sb = makeSandbox("plan-ledger");
  try {
    appendEfficiencyEntry(sb.configDir, {
      agentId: "a1",
      agentName: "Worker 1",
      category: "plan_budget_overrun",
      planContext: "Pro",
      symptom: "Burned 120k tokens with 0 edits",
      evidence: "tokens=120000 deliverables=0",
      rootCause: "Explored without editing",
      rule: "On Pro plan, batch discovery into turn 1.",
    });
    const entries = readEfficiencyLedger(sb.configDir);
    assert.equal(entries.length, 1);
    assert.equal(entries[0].planContext, "Pro");

    proposeRuleFromEntry(sb.configDir, {
      category: "plan_budget_overrun",
      rule: "Pro-only parallelism rule: spawn up to 4 workers.",
      planContext: "Pro",
      planScoped: true,
      highConfidence: true,
    });
    proposeRuleFromEntry(sb.configDir, {
      category: "redundant_file_reread",
      rule: "Universal rule: never reread unchanged files.",
      planContext: "any",
      highConfidence: true,
    });

    const state = readEfficiencyState(sb.configDir);
    const forFree = buildManagedLearnedRulesBlock(state.rules, {
      currentPlan: "Free",
      budgetDegradationLevel: "conserving",
    });
    assert.ok(!forFree.text.includes("Pro-only parallelism rule"), "Pro-scoped rule must not blindly apply on Free plan");
    assert.ok(forFree.text.includes("Universal rule"));
    assert.ok(forFree.text.includes("Budget headroom is conserving"), "Budget-aware spend-less rule must be injected");

    const forPro = buildManagedLearnedRulesBlock(state.rules, { currentPlan: "Pro" });
    assert.ok(forPro.text.includes("Pro-only parallelism rule"));

    // Baseline comparison
    const base = computeEfficiencyBaseline([
      { score: 80, totalTokens: 20_000, deliverablesCount: 2, wasteRatio: 0.2 },
      { score: 90, totalTokens: 10_000, deliverablesCount: 2, wasteRatio: 0.1 },
    ]);
    assert.equal(base.sampleCount, 2);
    const cmp = compareAgainstBaseline(
      { score: 95, totalTokens: 8_000, deliverablesCount: 2, wasteRatio: 0.05 },
      base
    );
    assert.equal(cmp.improved, true);
  } finally {
    sb.cleanup();
  }
});

test("overseer plan-budget detector flags high tokens + low deliverables and builds cheaper-plan-aware replacement brief", () => {
  const sb = makeSandbox("overseer-budget");
  try {
    setPlanOverride(sb.configDir, "Free");
    seedDefaultUserPreferences(sb.configDir);

    const events = [
      {
        step_index: 1,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-27T10:00:00Z",
        model: "gemini-4-neon-medium",
        input_tokens: 45_000,
        cache_read_tokens: 5_000,
        output_tokens: 2_000,
        tool_calls: [{ name: "read_file", args: { Path: "a.js" } }],
      },
      { step_index: 2, type: "GENERIC", created_at: "2026-12-27T10:00:05Z", content: "ok" },
      {
        step_index: 3,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-27T10:00:10Z",
        model: "gemini-4-neon-medium",
        input_tokens: 45_000,
        cache_read_tokens: 5_000,
        output_tokens: 2_000,
        tool_calls: [{ name: "read_file", args: { Path: "a.js" } }],
      },
      { step_index: 4, type: "GENERIC", created_at: "2026-12-27T10:00:15Z", content: "ok" },
      {
        step_index: 5,
        type: "PLANNER_RESPONSE",
        created_at: "2026-12-27T10:00:20Z",
        model: "gemini-4-neon-medium",
        input_tokens: 45_000,
        cache_read_tokens: 5_000,
        output_tokens: 2_000,
        tool_calls: [{ name: "read_file", args: { Path: "a.js" } }],
      },
      { step_index: 6, type: "GENERIC", created_at: "2026-12-27T10:00:25Z", content: "ok" },
    ];

    const usageSummary = summarizeTranscriptUsage(events);
    assert.equal(usageSummary.inputTokens, 135_000);
    assert.equal(usageSummary.cacheReadTokens, 15_000);
    assert.equal(usageSummary.outputTokens, 6_000);

    const budgetFinding = detectPlanBudgetOverrun(events, {
      agentId: "w-burn",
      agentName: "Burner",
      plan: "Free",
      maxTokensWithoutDeliverable: 50_000,
    });
    assert.ok(budgetFinding, "expected plan_budget_overrun finding");
    assert.equal(budgetFinding.category, "plan_budget_overrun");

    const sc = computeAgentScorecard("w-burn", events, [budgetFinding], { planContext: "Free" });
    assert.equal(sc.totalTokens, 156_000);
    assert.equal(sc.deliverablesCount, 0);
    assert.equal(sc.planContext, "Free");

    const scan = runOverseerScan({
      configDir: sb.configDir,
      dryRun: false,
      nowMs: Date.parse("2026-12-27T10:05:00Z"),
      planContext: "Free",
      planBudget: { plan: "Free", maxTokensWithoutDeliverable: 50_000 },
      agents: [
        {
          id: "w-burn",
          name: "Burner",
          role: "worker",
          spawnMechanism: "swarm",
          startedAtMs: Date.parse("2026-12-27T09:50:00Z"),
          brief: "Implement feature X",
          events,
        },
      ],
    });
    assert.equal(scan.ok, true);
    assert.equal(scan.terminatedOrReplaced.length, 1);
    const rep = scan.terminatedOrReplaced[0];
    assert.equal(rep.action, "replace");
    assert.ok(rep.categories.includes("plan_budget_overrun"));
    assert.ok(rep.replacementCall.args.brief.includes("<plan_budget_constraints>"));
    assert.ok(rep.replacementCall.args.brief.includes("Plan: Free"));
  } finally {
    sb.cleanup();
  }
});

test("CLI plan and budget subcommands work offline and --dry-run mutates nothing", () => {
  const sb = makeSandbox("cli-plan-budget");
  try {
    const env = { ...process.env, ...sb.env };

    const drySet = spawnSync(
      process.execPath,
      [CLI_PATH, "plan", "set", "Pro", "--dry-run", "--config-dir", sb.configDir],
      { env, encoding: "utf8" }
    );
    assert.equal(drySet.status, 0, drySet.stderr);
    const drySetJson = JSON.parse(drySet.stdout);
    assert.equal(drySetJson.dryRun, true);
    assert.equal(fs.existsSync(path.join(sb.configDir, "plan-budget-state.json")), false, "--dry-run must mutate nothing");

    const realSet = spawnSync(
      process.execPath,
      [CLI_PATH, "plan", "set", "Pro", "--config-dir", sb.configDir],
      { env, encoding: "utf8" }
    );
    assert.equal(realSet.status, 0, realSet.stderr);

    const statusOut = spawnSync(
      process.execPath,
      [CLI_PATH, "budget", "status", "--config-dir", sb.configDir],
      { env, encoding: "utf8" }
    );
    assert.equal(statusOut.status, 0, statusOut.stderr);
    const statusJson = JSON.parse(statusOut.stdout);
    assert.equal(statusJson.plan.plan, "Pro");
    assert.equal(statusJson.plan.confidence, 1);
    assert.ok(statusJson.budget.ceiling.windowTokens > 0);
    assert.ok(statusJson.degradation.level);
    assert.equal(statusJson.modelRouting.primary_answer.tier, "primary");
    assert.equal(statusJson.modelRouting.tool_output_summarization.tier, "utility");

    // Verify task-outcome learning helper works
    const outRes = recordTaskOutcome(sb.configDir, {
      taskClass: "classification",
      model: "gemini-2.5-flash-lite",
      success: true,
      tokens: 400,
    });
    assert.equal(outRes.ok, true);
    assert.equal(normalizePlanName("g1-ultra-tier"), "Ultra");
    assert.equal(getPlanStatus({ configDir: sb.configDir, stateDir: sb.stateDir }).plan, "Pro");
  } finally {
    sb.cleanup();
  }
});

test("FIX 1: live /_agy/plan/status endpoint refuses to inherit default Ultra for a named account with no entry", async () => {
  const sb = makeSandbox("proxy-plan-false-attr");
  const prevCfgEnv = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevStateEnv = process.env.AGY_STATE_DIR;
  try {
    process.env.AGENTIC_PATCHES_CONFIG_DIR = sb.configDir;
    process.env.AGY_STATE_DIR = sb.stateDir;
    fs.writeFileSync(
      path.join(sb.configDir, "config.json"),
      JSON.stringify({
        accountMode: "local",
        accountPlans: {
          "dingallen47@gmail.com": "Ultra",
          default: "Ultra",
        },
      }),
      "utf8"
    );
    const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
    const mgr = new AccountProxyManager({ stateDir: sb.stateDir });
    // Simulate a named throwaway account (no accountPlans entry, no profile plan)
    mgr.getStatus = () => ({
      activeProfile: "geraldflintlock@gmail.com",
      profiles: [{ name: "geraldflintlock@gmail.com", email: "geraldflintlock@gmail.com", plan: null }],
    });
    mgr.getAgenticConfig = () => ({
      accountMode: "local",
      accountPlans: {
        "dingallen47@gmail.com": "Ultra",
        default: "Ultra",
      },
    });

    let statusCode = 0;
    let bodyBuf = "";
    const req = {
      method: "GET",
      url: "/_agy/plan/status",
      headers: { host: "127.0.0.1:29414" },
      socket: { remoteAddress: "127.0.0.1" },
      on(ev, cb) {
        if (ev === "end") cb();
        return this;
      },
    };
    const res = {
      writeHead(code) {
        statusCode = code;
      },
      end(data) {
        bodyBuf = String(data || "");
      },
    };
    await mgr.handleProxyRequest("http://127.0.0.1:9", req, res);
    assert.equal(statusCode, 200);
    const json = JSON.parse(bodyBuf);
    assert.equal(json.plan, "undetected", `must not inherit default Ultra for geraldflintlock@gmail.com, got ${json.plan}`);
    assert.equal(json.confidence, 0);
    assert.equal(json.source, "none");
    assert.equal(json.account, "geraldflintlock@gmail.com");
  } finally {
    if (prevCfgEnv === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgEnv;
    if (prevStateEnv === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateEnv;
    sb.cleanup();
  }
});

test("FIX 2: bare CLI `plan status` auto-resolves real account from app_storage.json at confidence 1.0", () => {
  const realAppStorage = path.join(process.env.APPDATA || "", "Antigravity", "app_storage.json");
  const realCfgPath = path.join(process.env.APPDATA || "", "agentic-patches", "config.json");
  if (!fs.existsSync(realAppStorage) || !fs.existsSync(realCfgPath)) return;
  const appStorage = JSON.parse(fs.readFileSync(realAppStorage, "utf8"));
  const expectedEmail = appStorage["agy.onboarding.lastLoginUsername"];
  const realCfg = JSON.parse(fs.readFileSync(realCfgPath, "utf8"));
  if (!expectedEmail || !realCfg?.accountPlans?.[expectedEmail]) return;

  const out = spawnSync(process.execPath, [CLI_PATH, "plan", "status"], { encoding: "utf8" });
  assert.equal(out.status, 0, out.stderr);
  const json = JSON.parse(out.stdout);
  assert.equal(json.plan.account, expectedEmail, "bare plan status must name the resolved account");
  assert.equal(json.plan.confidence, 1, "bare plan status must resolve at confidence 1.0");
  assert.equal(json.plan.source, "config_account_plans", "bare plan status must NOT fall back to fallback_default");
  assert.equal(json.plan.plan, normalizePlanName(realCfg.accountPlans[expectedEmail]));
});

test("FIX 3: live request-path usage-saving mechanisms are plan-gated, inert when undetected, and preserve primary tier", async () => {
  const planBudgetRuntime = require("../patches/antigravity/planBudgetRuntime.js");
  assert.equal(typeof planBudgetRuntime.applyPlanBudgetToGenerateRequest, "function");

  const longToolOut = "HEAD_MARKER\n" + "middle line\n".repeat(400) + "TAIL_ERROR_MARKER";
  const makeReqBody = () => ({
    model: "gemini-4-neon-medium",
    request: {
      systemInstruction: { parts: [{ text: "SYSTEM_PREAMBLE\n\nDYNAMIC_TURN_1" }] },
      contents: [
        { role: "user", parts: [{ text: "Initial task sha256=8F9BC53C9069BB8D97568F45016224E7E7B937028272543BD6F58C816E7703D2" }] },
        { role: "model", parts: [{ functionCall: { name: "read_file", args: { Path: "a.js" } } }] },
        { role: "user", parts: [{ functionResponse: { name: "read_file", response: { output: longToolOut } } }] },
        { role: "model", parts: [{ text: "filler ".repeat(500) }] },
        { role: "model", parts: [{ functionCall: { name: "read_file", args: { Path: "a.js" } } }] },
        { role: "user", parts: [{ functionResponse: { name: "read_file", response: { output: longToolOut } } }] },
        { role: "user", parts: [{ text: "Final question" }] },
      ],
    },
  });

  // (d) Undetected plan -> byte-identical no-op
  const rawUndetectedObj = makeReqBody();
  const rawUndetectedBuf = Buffer.from(JSON.stringify(rawUndetectedObj), "utf8");
  const undetectedRes = planBudgetRuntime.applyPlanBudgetToGenerateRequest({
    parsedReqObj: rawUndetectedObj,
    reqBody: rawUndetectedBuf,
    planStatus: { plan: "undetected", confidence: 0, source: "none" },
    primaryModel: "gemini-4-neon-medium",
  });
  assert.equal(undetectedRes.changed, false);
  assert.ok(undetectedRes.reqBody.equals(rawUndetectedBuf), "undetected plan must keep request body byte-identical");

  // (c) Ultra plan even under high spend -> quality path untouched (no compaction, no tool truncation), zero-cost dedupe allowed
  const ultraObj = makeReqBody();
  const ultraBuf = Buffer.from(JSON.stringify(ultraObj), "utf8");
  const ultraRes = planBudgetRuntime.applyPlanBudgetToGenerateRequest({
    parsedReqObj: ultraObj,
    reqBody: ultraBuf,
    planStatus: { plan: "Ultra", confidence: 1, source: "config_account_plans" },
    utilizationFraction: 1.2,
    primaryModel: "gemini-4-neon-medium",
    seenToolCache: new Map(),
  });
  assert.equal(ultraRes.primaryModel, "gemini-4-neon-medium");
  assert.equal(ultraRes.applied.includes("context_compaction"), false, "Ultra must never compact context");
  assert.equal(ultraRes.applied.includes("tool_output_truncation"), false, "Ultra must never truncate tool output");
  assert.equal(ultraRes.applied.includes("tool_result_dedupe"), true, "Ultra allows zero-cost exact tool-result dedupe");
  const ultraFirstOut = ultraRes.parsedReqObj.request.contents[2].parts[0].functionResponse.response.output;
  assert.equal(ultraFirstOut, longToolOut, "Ultra must leave first tool output completely untruncated");

  // (a) & (b) Free plan at ceiling -> full suite engages, primary tier NEVER drops
  const freeObj = makeReqBody();
  const freeBuf = Buffer.from(JSON.stringify(freeObj), "utf8");
  const freeRes = planBudgetRuntime.applyPlanBudgetToGenerateRequest({
    parsedReqObj: freeObj,
    reqBody: freeBuf,
    planStatus: { plan: "Free", confidence: 1, source: "explicit_override" },
    utilizationFraction: 1.05,
    primaryModel: "gemini-4-neon-medium",
    seenToolCache: new Map(),
  });
  assert.equal(freeRes.changed, true);
  assert.equal(freeRes.primaryModel, "gemini-4-neon-medium", "primary tier must NEVER drop on Free at ceiling");
  assert.ok(freeRes.applied.includes("tool_result_dedupe"));
  assert.ok(freeRes.applied.includes("tool_output_truncation"));
  assert.ok(freeRes.applied.includes("context_compaction"));
  assert.ok(freeRes.applied.includes("prompt_prefix_layout"));
  const freeJoined = JSON.stringify(freeRes.parsedReqObj);
  assert.ok(
    freeJoined.includes("8F9BC53C9069BB8D97568F45016224E7E7B937028272543BD6F58C816E7703D2"),
    "compaction must preserve load-bearing sha256"
  );
  const freeFirstOut = freeRes.parsedReqObj.request.contents[2].parts[0].functionResponse.response.output;
  assert.ok(freeFirstOut.length < longToolOut.length, "Free at ceiling must truncate oversized tool output");
  assert.ok(freeFirstOut.includes("HEAD_MARKER") && freeFirstOut.includes("TAIL_ERROR_MARKER"));

  // Coalescer deduplicates identical concurrent calls
  const coalescer = planBudgetRuntime.createRequestCoalescer({ ttlMs: 1_000 });
  let mockCalls = 0;
  const [c1, c2] = await Promise.all([
    coalescer.run("req:hash1", async () => {
      mockCalls += 1;
      await new Promise((r) => setTimeout(r, 10));
      return { ok: true };
    }),
    coalescer.run("req:hash1", async () => {
      mockCalls += 1;
      return { ok: true };
    }),
  ]);
  assert.equal(mockCalls, 1);
  assert.deepEqual(c1, c2);

  // Plan-aware retry backs off instead of retrying on Free 429
  const freeRetry = planBudgetRuntime.computePlanRetryDecision({ statusCode: 429, attempt: 0, plan: "Free" });
  assert.equal(freeRetry.shouldRetry, false);
  assert.ok(freeRetry.delayMs >= 4_000);
});

test("ALSO: detector treats re-read as non-inefficient for files covered by an active rule", () => {
  const transcript = [
    {
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-27T11:00:00Z",
      tool_calls: [{ name: "read_file", args: { Path: "C:/repo/live-state.json" } }],
    },
    { step_index: 2, type: "GENERIC", created_at: "2026-12-27T11:00:02Z", content: "v1" },
    {
      step_index: 3,
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-27T11:00:05Z",
      tool_calls: [{ name: "read_file", args: { Path: "C:/repo/live-state.json" } }],
    },
    { step_index: 4, type: "GENERIC", created_at: "2026-12-27T11:00:07Z", content: "v1" },
  ];

  // Without rule coverage -> flagged
  const withoutRule = detectInefficienciesInTranscript(transcript, { agentId: "det-rule" });
  assert.equal(withoutRule.filter((f) => f.category === "redundant_file_reread").length, 1);

  // With active rule covering that file -> treated as non-inefficient
  const withRule = detectInefficienciesInTranscript(transcript, {
    agentId: "det-rule",
    activeRules: [
      {
        status: "accepted",
        category: "redundant_file_reread",
        allowRereadPaths: ["C:/repo/live-state.json"],
        rule: "Allow re-reading C:/repo/live-state.json to observe live updates.",
      },
    ],
  });
  assert.equal(withRule.filter((f) => f.category === "redundant_file_reread").length, 0);
});

test("GAP 1 (3A): live generate-request path coalesces identical concurrent requests when plan is resolved and fails open when undetected", async () => {
  const sb = makeSandbox("gap1-live-coalesce");
  const prevCfgEnv = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevStateEnv = process.env.AGY_STATE_DIR;
  try {
    process.env.AGENTIC_PATCHES_CONFIG_DIR = sb.configDir;
    process.env.AGY_STATE_DIR = sb.stateDir;
    const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

    const makeMgr = (planValue) => {
      const mgr = new AccountProxyManager({ stateDir: sb.stateDir });
      mgr.profiles = [];
      mgr.getStatus = () => ({
        activeProfile: "acct-a",
        profiles: [{ name: "acct-a", email: "acct-a@example.com", plan: planValue }],
      });
      mgr.getAgenticConfig = () => ({
        accountMode: "local",
        accountPlans: planValue ? { "acct-a@example.com": planValue } : {},
        mods: { clarifyingQuestions: false },
      });
      mgr.chooseCandidateOrder = () => ["acct-a"];
      mgr.getFreshAccessToken = async () => ({ accessToken: "fake-token" });
      mgr.discoverProfiles = () => [];
      mgr.quotaCache = {
        fetchedAt: Date.now(),
        data: {
          accounts: [
            {
              name: "acct-a",
              email: "acct-a@example.com",
              models: [{ modelId: "gemini-4-neon-medium", remainingFraction: 0.9 }],
            },
          ],
        },
      };
      let calls = 0;
      mgr.forwardOnce = async (_base, _req, body) => {
        calls += 1;
        const callNum = calls;
        await new Promise((r) => setTimeout(r, 25));
        const payload = JSON.stringify({
          candidates: [{ content: { role: "model", parts: [{ text: `resp-${callNum}-${body.length}` }] } }],
        });
        return {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          initialRawBuffer: Buffer.from(payload, "utf8"),
          initialDecodedText: payload,
          stream: null,
          abort: () => {},
          upstreamHost: "mock.local",
          elapsedMs: 25,
        };
      };
      return { mgr, getCalls: () => calls };
    };

    const callGen = (mgr, bodyObj) =>
      new Promise((resolve) => {
        const buf = Buffer.from(JSON.stringify(bodyObj), "utf8");
        const chunks = [];
        let statusCode = 0;
        const req = {
          method: "POST",
          url: "/v1internal:generateContent",
          headers: { host: "127.0.0.1:29414", "content-type": "application/json" },
          socket: { remoteAddress: "127.0.0.1" },
          on(ev, cb) {
            if (ev === "data") cb(buf);
            if (ev === "end") cb();
            return this;
          },
          off() {},
        };
        const res = {
          headersSent: false,
          writableEnded: false,
          destroyed: false,
          writeHead(code) { statusCode = code; this.headersSent = true; },
          write(c) { if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c))); return true; },
          end(c) {
            if (c) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
            this.writableEnded = true;
            resolve({ statusCode, text: Buffer.concat(chunks).toString("utf8") });
          },
          on() {},
          off() {},
        };
        mgr.handleProxyRequest("http://127.0.0.1:9", req, res);
      });

    const basePayload = {
      model: "gemini-4-neon-medium",
      request: {
        contents: [{ role: "user", parts: [{ text: "hello world" }] }],
        tools: [{ functionDeclarations: [{ name: "read_file" }] }],
      },
    };

    // 1. Two identical concurrent requests with resolved plan (Ultra) -> 1 upstream call, same answer
    const { mgr: ultraMgr, getCalls: ultraCalls } = makeMgr("Ultra");
    const [r1, r2] = await Promise.all([callGen(ultraMgr, basePayload), callGen(ultraMgr, basePayload)]);
    assert.equal(ultraCalls(), 1, "identical concurrent requests must coalesce into 1 upstream call");
    assert.equal(r1.statusCode, 200);
    assert.equal(r2.statusCode, 200);
    assert.equal(r1.text, r2.text, "coalesced waiter must receive the exact same response as the leader");
    assert.ok(ultraMgr.planRequestCoalescer.stats().coalescedHits >= 1);

    // 2. Two concurrent requests differing in tools -> 2 upstream calls (no false coalescing)
    const { mgr: diffMgr, getCalls: diffCalls } = makeMgr("Pro");
    const diffPayload = {
      model: "gemini-4-neon-medium",
      request: {
        contents: [{ role: "user", parts: [{ text: "hello world" }] }],
        tools: [{ functionDeclarations: [{ name: "read_file" }, { name: "write_file" }] }],
      },
    };
    const [d1, d2] = await Promise.all([callGen(diffMgr, basePayload), callGen(diffMgr, diffPayload)]);
    assert.equal(diffCalls(), 2, "requests differing in tools/schema must NOT coalesce");
    assert.equal(d1.statusCode, 200);
    assert.equal(d2.statusCode, 200);

    // 3. No plan resolved (undetected) -> fail-open, 2 upstream calls
    const { mgr: undetectedMgr, getCalls: undetectedCalls } = makeMgr(null);
    const [u1, u2] = await Promise.all([callGen(undetectedMgr, basePayload), callGen(undetectedMgr, basePayload)]);
    assert.equal(undetectedCalls(), 2, "undetected plan must fail-open and NOT coalesce");
    assert.equal(u1.statusCode, 200);
    assert.equal(u2.statusCode, 200);
  } finally {
    if (prevCfgEnv === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgEnv;
    if (prevStateEnv === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateEnv;
    sb.cleanup();
  }
});

test("GAP 2 (3B): real utilization from retrieveUserQuota and local spend escalates Pro, engages Free ceiling, and never engages Ultra", () => {
  const planBudgetRuntime = require("../patches/antigravity/planBudgetRuntime.js");
  const sb = makeSandbox("gap2-utilization");
  try {
    // 1. Live cached retrieveUserQuota signal (remainingFraction=0.2 => util=0.8) escalates Pro to tightening
    const quotaUtil = planBudgetRuntime.computeEffectiveUtilization({
      quotaCache: {
        data: {
          accounts: [
            {
              name: "pro-acct",
              email: "pro@example.com",
              models: [{ modelId: "gemini-4-neon-medium", remainingFraction: 0.2, resetTime: "2099-01-01T00:00:00Z" }],
            },
          ],
        },
      },
      profileName: "pro-acct",
      email: "pro@example.com",
      modelId: "gemini-4-neon-medium",
      plan: "Pro",
    });
    assert.equal(quotaUtil.source, "retrieveUserQuota");
    assert.equal(quotaUtil.utilizationFraction, 0.8);
    const proTightPolicy = planBudgetRuntime.computeDegradationPolicy(
      quotaUtil.utilizationFraction,
      planBudgetRuntime.PLAN_BUDGET_PROFILES.Pro
    );
    assert.equal(proTightPolicy.level, "tightening");
    assert.equal(proTightPolicy.enableToolResultTruncation, true);
    assert.equal(proTightPolicy.enableBudgetCompaction, true);

    // 2. Local accumulated spend (no quotaCache) drives utilization even before server signal exists
    const nowMs = Date.now();
    const updated = planBudgetRuntime.recordLocalRequestSpend({
      configDir: sb.configDir,
      accountKey: "pro@example.com",
      model: "gemini-4-neon-medium",
      inputTokens: 1_125_000, // 75% of Pro 1.5M windowTokens
      outputTokens: 0,
      nowMs,
    });
    const localUtil = planBudgetRuntime.computeEffectiveUtilization({
      quotaCache: null,
      profileName: "pro-acct",
      email: "pro@example.com",
      modelId: "gemini-4-neon-medium",
      pbState: updated,
      plan: "Pro",
      nowMs,
    });
    assert.equal(localUtil.source, "local_spend");
    assert.ok(localUtil.utilizationFraction >= 0.7, `expected >= 0.7 from local spend, got ${localUtil.utilizationFraction}`);
    const proLocalPolicy = planBudgetRuntime.computeDegradationPolicy(
      localUtil.utilizationFraction,
      planBudgetRuntime.PLAN_BUDGET_PROFILES.Pro
    );
    assert.equal(proLocalPolicy.level, "tightening");

    // 3. Free at ceiling (remainingFraction=0 => util=1.0) engages full aggressive savings
    const freeCeilingPolicy = planBudgetRuntime.computeDegradationPolicy(1.0, planBudgetRuntime.PLAN_BUDGET_PROFILES.Free);
    assert.equal(freeCeilingPolicy.level, "at_ceiling");
    assert.equal(freeCeilingPolicy.enableToolResultTruncation, true);
    assert.equal(freeCeilingPolicy.enableBudgetCompaction, true);

    // 4. Ultra even at remainingFraction=0 (util=1.0) NEVER enables truncation or compaction
    const ultraCeilingPolicy = planBudgetRuntime.computeDegradationPolicy(1.0, planBudgetRuntime.PLAN_BUDGET_PROFILES.Ultra);
    assert.equal(ultraCeilingPolicy.level, "minimal_only");
    assert.equal(ultraCeilingPolicy.enableToolResultTruncation, false);
    assert.equal(ultraCeilingPolicy.enableBudgetCompaction, false);

    // 5. Missing signal returns deterministic conservative fallback (not silent 0)
    const fallbackUtil = planBudgetRuntime.computeEffectiveUtilization({
      quotaCache: null,
      profileName: "brand-new",
      email: "brand-new@example.com",
      modelId: "gemini-4-neon-medium",
      pbState: {},
      plan: "Pro",
      nowMs,
    });
    assert.equal(fallbackUtil.source, "conservative_fallback");
    assert.equal(fallbackUtil.utilizationFraction, 0.25);

    // 6. Rolling 5h / weekly quota buckets beat per-model signal; tightest window wins
    const bucketUtil = planBudgetRuntime.computeEffectiveUtilization({
      quotaCache: {
        data: {
          accounts: [
            {
              name: "pro-acct",
              email: "pro@example.com",
              groups: [
                {
                  displayName: "Gemini",
                  buckets: [
                    { window: "5h", remainingFraction: 0.65, resetTime: "2099-01-01T05:00:00Z" },
                    { window: "weekly", remainingFraction: 0.12, resetTime: "2099-01-07T00:00:00Z" },
                  ],
                },
              ],
              models: [{ modelId: "gemini-4-neon-medium", remainingFraction: 0.9, resetTime: "2099-01-01T00:00:00Z" }],
            },
          ],
        },
      },
      profileName: "pro-acct",
      email: "pro@example.com",
      modelId: "gemini-4-neon-medium",
      plan: "Pro",
      nowMs,
    });
    assert.equal(bucketUtil.source, "account_usage_buckets");
    assert.equal(bucketUtil.tightestWindow, "weekly");
    assert.equal(bucketUtil.utilizationFraction, 0.88);
    assert.equal(bucketUtil.windows.length, 2);

    // 7. Missing or disabled buckets MUST NOT fabricate 0% or 100% — must fall through to per-model
    const missingBucketUtil = planBudgetRuntime.computeEffectiveUtilization({
      quotaCache: {
        data: {
          accounts: [
            {
              name: "pro-acct",
              email: "pro@example.com",
              groups: [
                {
                  displayName: "Gemini",
                  buckets: [
                    { window: "5h", disabled: true, remainingFraction: 0 },
                    { window: "weekly", remainingFraction: null },
                  ],
                },
              ],
              models: [{ modelId: "gemini-4-neon-medium", remainingFraction: 0.4, resetTime: "2099-01-01T00:00:00Z" }],
            },
          ],
        },
      },
      profileName: "pro-acct",
      email: "pro@example.com",
      modelId: "gemini-4-neon-medium",
      plan: "Pro",
      nowMs,
    });
    assert.equal(missingBucketUtil.source, "retrieveUserQuota", "disabled/null buckets must fall through instead of fabricating 0 or 100");
    assert.equal(missingBucketUtil.utilizationFraction, 0.6);
  } finally {
    sb.cleanup();
  }
});
