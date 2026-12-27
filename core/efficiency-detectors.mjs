import fs from "node:fs";
import path from "node:path";
import { ruleAppliesToPlan } from "./efficiency-ledger.mjs";

/**
 * All 8 machine-checkable inefficiency detectors implemented over real
 * Antigravity session transcripts (`transcript.jsonl` / `transcript_full.jsonl`).
 */
export const DETECTOR_NAMES = Object.freeze([
  "repeated_tool_invocation",
  "redundant_file_reread",
  "noop_polling_spin",
  "redundant_reverification",
  "scope_creep",
  "retry_storm",
  "zero_deliverable_turns",
  "wall_clock_stall",
]);

export const PLAN_BUDGET_DETECTOR_NAME = "plan_budget_overrun";
export const ALL_DETECTOR_NAMES = Object.freeze([...DETECTOR_NAMES, PLAN_BUDGET_DETECTOR_NAME]);

const READ_TOOLS = new Set(["read_file", "view_file", "cat"]);
const WRITE_TOOLS = new Set(["edit_file", "write_file", "multi_replace_file_content", "replace_file_content"]);
const POLL_TOOLS = new Set(["manage_task", "swarm_wait"]);
const DELIVERABLE_TOOLS = new Set([
  "edit_file",
  "write_file",
  "send_message",
  "replace_file_content",
  "multi_replace_file_content",
]);

function normalizePath(p) {
  return String(p || "")
    .trim()
    .replace(/^"+|"+$/g, "")
    .replace(/\\/g, "/")
    .replace(/\/+/g, "/")
    .toLowerCase();
}

function unwrapArgValue(val) {
  if (typeof val !== "string") return val;
  const trimmed = val.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed.replace(/^"+|"+$/g, "");
    }
  }
  return trimmed;
}

function canonicalizeArgs(args) {
  if (!args || typeof args !== "object") return "{}";
  const keys = Object.keys(args).sort();
  const obj = {};
  for (const k of keys) {
    obj[k] = unwrapArgValue(args[k]);
  }
  return JSON.stringify(obj);
}

function normalizeToolName(name) {
  return String(name || "")
    .replace(/^[^:]+:/, "")
    .trim()
    .toLowerCase();
}

export function parseTranscriptJsonl(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return [];
  const raw = fs.readFileSync(filePath, "utf8");
  const events = [];
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object") events.push(obj);
    } catch {}
  }
  return events;
}

function extractToolPath(args) {
  if (!args || typeof args !== "object") return "";
  const raw = args.Path ?? args.path ?? args.TargetFile ?? args.filePath ?? "";
  return normalizePath(unwrapArgValue(raw));
}

function isPollingCall(toolName, args) {
  if (POLL_TOOLS.has(toolName)) {
    if (toolName === "manage_task") {
      const act = String(unwrapArgValue(args?.Action ?? args?.action ?? "")).toLowerCase();
      return !act || act === "status" || act === "list";
    }
    return true;
  }
  if (toolName === "swarm") {
    const act = String(unwrapArgValue(args?.action ?? "")).toLowerCase();
    return act === "status";
  }
  if (toolName === "run_command") {
    const cmd = String(unwrapArgValue(args?.CommandLine ?? args?.command ?? "")).toLowerCase();
    return /\b(status|poll|get-process|tasklist|sleep|start-sleep)\b/.test(cmd);
  }
  return false;
}

function isVerificationCall(toolName, args) {
  if (toolName !== "run_command") return false;
  const cmd = String(unwrapArgValue(args?.CommandLine ?? args?.command ?? "")).toLowerCase();
  return /\b(node\s+--test|test|pytest|vitest|jest|get-filehash|verify|git\s+status|git\s+diff)\b/.test(cmd);
}

function isFailureResponse(ev) {
  if (!ev || typeof ev !== "object") return false;
  if (typeof ev.exit_code === "number" && ev.exit_code !== 0) return true;
  if (String(ev.status || "").toUpperCase() === "ERROR") return true;
  const content = String(ev.content || "");
  return /\b(command exited with code [1-9]|syntaxerror|typeerror|referenceerror|err_test_failure|failed with)\b/i.test(
    content
  );
}

/**
 * Extract structured tool call records paired with their subsequent GENERIC responses.
 */
export function extractToolTimeline(events) {
  const list = Array.isArray(events) ? events : [];
  const timeline = [];
  for (let i = 0; i < list.length; i += 1) {
    const ev = list[i];
    if (!ev || !Array.isArray(ev.tool_calls) || ev.tool_calls.length === 0) continue;
    const responses = [];
    for (let j = i + 1; j < list.length; j += 1) {
      const next = list[j];
      if (next?.type === "PLANNER_RESPONSE" || next?.type === "USER_INPUT") break;
      if (next?.type === "GENERIC") responses.push(next);
    }
    ev.tool_calls.forEach((tc, idx) => {
      const resp = responses[idx] || responses[0] || null;
      const toolName = normalizeToolName(tc?.name);
      const args = tc?.args && typeof tc.args === "object" ? tc.args : {};
      timeline.push({
        stepIndex: ev.step_index ?? i,
        createdAt: ev.created_at || "",
        createdAtMs: Date.parse(ev.created_at || "") || 0,
        toolName,
        args,
        argsCanonical: canonicalizeArgs(args),
        targetPath: extractToolPath(args),
        responseContent: String(resp?.content || "").trim(),
        exitCode: typeof resp?.exit_code === "number" ? resp.exit_code : null,
        failed: isFailureResponse(resp),
      });
    });
  }
  return timeline;
}

/**
 * Run all 8 machine-checkable inefficiency detectors over parsed transcript events.
 */
export function detectInefficienciesInTranscript(events, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const agentId = String(opts.agentId || "unknown-agent");
  const agentName = String(opts.agentName || agentId);
  const timeline = extractToolTimeline(list);
  const findings = [];

  const repeatThreshold = Math.max(2, Number(opts.repeatThreshold) || 2);
  const pollSpinThreshold = Math.max(2, Number(opts.pollSpinThreshold) || 3);
  const retryStormThreshold = Math.max(2, Number(opts.retryStormThreshold) || 3);
  const zeroDeliverableThreshold = Math.max(2, Number(opts.zeroDeliverableTurnsThreshold) || 5);
  const wallClockStallMs = Math.max(30_000, Number(opts.wallClockStallMs) || 5 * 60 * 1000);
  const allowedPaths = Array.isArray(opts.allowedPaths)
    ? opts.allowedPaths.map(normalizePath).filter(Boolean)
    : [];

  // Active learned rules can explicitly exempt specific file paths from redundant_file_reread
  // or mark covered categories/patterns/fingerprints as handled under the current plan context.
  const currentPlan = opts.planContext ? String(opts.planContext).trim() : "";
  const activeRulesList = (Array.isArray(opts.activeRules) ? opts.activeRules : []).filter(
    (r) => r && (!r.status || r.status === "accepted") && ruleAppliesToPlan(r, currentPlan)
  );
  const exemptRereadPaths = new Set();
  for (const r of activeRulesList) {
    if (Array.isArray(r.allowRereadPaths)) {
      for (const p of r.allowRereadPaths) {
        const norm = normalizePath(p);
        if (norm) exemptRereadPaths.add(norm);
      }
    }
  }
  const isRereadExempt = (normPath) => {
    if (!normPath || exemptRereadPaths.size === 0) return false;
    for (const ex of exemptRereadPaths) {
      if (normPath === ex || normPath.startsWith(ex.endsWith("/") ? ex : `${ex}/`)) return true;
    }
    return false;
  };

  // 1. repeated_tool_invocation: identical tool + canonicalized args repeated
  const invocationCounts = new Map();
  for (const item of timeline) {
    if (item.toolName === "update_focus") continue;
    const sig = `${item.toolName}:${item.argsCanonical}`;
    const prev = invocationCounts.get(sig) || { count: 0, steps: [], item };
    prev.count += 1;
    prev.steps.push(item.stepIndex);
    invocationCounts.set(sig, prev);
  }
  for (const [, info] of invocationCounts) {
    if (info.count >= repeatThreshold) {
      findings.push({
        category: "repeated_tool_invocation",
        agentId,
        agentName,
        severity: info.count >= 3 ? "high" : "medium",
        symptom: `Tool ${info.item.toolName} invoked ${info.count} times with identical arguments`,
        evidence: `${info.item.toolName}(${info.item.argsCanonical.slice(0, 120)}) at steps [${info.steps.join(", ")}]`,
        rootCause: "Agent repeated an identical tool call instead of reusing the earlier result.",
        rule: "Do not invoke the same tool with identical arguments more than once in a session without intervening state changes.",
        estimatedWastedCalls: info.count - 1,
      });
    }
  }

  // 2. redundant_file_reread: re-reading a path already read without intervening write/edit to that path
  const readPaths = new Map();
  const rereadFindings = new Map();
  for (const item of timeline) {
    if (!item.targetPath) continue;
    if (WRITE_TOOLS.has(item.toolName)) {
      const prefix = `${item.targetPath}:`;
      for (const key of [...readPaths.keys()]) {
        if (key === item.targetPath || key.startsWith(prefix)) {
          readPaths.delete(key);
        }
      }
      continue;
    }
    if (READ_TOOLS.has(item.toolName)) {
      if (isRereadExempt(item.targetPath)) continue;
      const rangeKey = `${item.targetPath}:${unwrapArgValue(item.args?.StartLine ?? "")}:${unwrapArgValue(item.args?.EndLine ?? "")}`;
      if (readPaths.has(rangeKey)) {
        const firstStep = readPaths.get(rangeKey);
        const rec = rereadFindings.get(rangeKey) || { path: item.targetPath, steps: [firstStep] };
        rec.steps.push(item.stepIndex);
        rereadFindings.set(rangeKey, rec);
      } else {
        readPaths.set(rangeKey, item.stepIndex);
      }
    }
  }
  for (const [, rec] of rereadFindings) {
    findings.push({
      category: "redundant_file_reread",
      agentId,
      agentName,
      severity: rec.steps.length >= 3 ? "high" : "medium",
      symptom: `Re-read ${path.basename(rec.path)} ${rec.steps.length} times with no intervening edits`,
      evidence: `path=${rec.path} read at steps [${rec.steps.join(", ")}]`,
      rootCause: "Agent re-read an unchanged file instead of referencing already-loaded content.",
      rule: "Never re-read a file path already read in the current session unless it was modified in between.",
      estimatedWastedCalls: rec.steps.length - 1,
    });
  }

  // 3. noop_polling_spin: N consecutive polling calls with unchanged result
  let pollStreak = [];
  const flushPollStreak = () => {
    if (pollStreak.length >= pollSpinThreshold) {
      findings.push({
        category: "noop_polling_spin",
        agentId,
        agentName,
        severity: "high",
        symptom: `${pollStreak.length} consecutive polling calls returned identical output`,
        evidence: `${pollStreak[0].toolName} polled at steps [${pollStreak.map((p) => p.stepIndex).join(", ")}] with unchanged output`,
        rootCause: "Agent polled in a tight loop instead of waiting for reactive completion notifications.",
        rule: "Stop polling background tasks or swarm status when output is unchanged; rely on reactive completion notifications.",
        estimatedWastedCalls: pollStreak.length - 1,
      });
    }
    pollStreak = [];
  };
  for (const item of timeline) {
    if (isPollingCall(item.toolName, item.args)) {
      if (
        pollStreak.length === 0 ||
        (pollStreak[0].toolName === item.toolName && pollStreak[0].responseContent === item.responseContent)
      ) {
        pollStreak.push(item);
      } else {
        flushPollStreak();
        pollStreak = [item];
      }
    } else {
      flushPollStreak();
    }
  }
  flushPollStreak();

  // 4. redundant_reverification: same verification command run again with no intervening write/edit
  const seenVerifications = new Map();
  for (const item of timeline) {
    if (WRITE_TOOLS.has(item.toolName)) {
      seenVerifications.clear();
      continue;
    }
    if (isVerificationCall(item.toolName, item.args) && !item.failed) {
      const cmdKey = String(unwrapArgValue(item.args?.CommandLine ?? item.args?.command ?? "")).trim();
      if (seenVerifications.has(cmdKey)) {
        const firstStep = seenVerifications.get(cmdKey);
        findings.push({
          category: "redundant_reverification",
          agentId,
          agentName,
          severity: "medium",
          symptom: `Re-ran identical verification command without intervening edits`,
          evidence: `cmd="${cmdKey.slice(0, 120)}" at steps [${firstStep}, ${item.stepIndex}]`,
          rootCause: "Agent re-verified an unchanged artifact after it already passed.",
          rule: "Do not re-run the same verification command when no files were edited since the last passing run.",
          estimatedWastedCalls: 1,
        });
      } else {
        seenVerifications.set(cmdKey, item.stepIndex);
      }
    }
  }

  // 5. scope_creep: editing/writing paths outside allowedPaths
  if (allowedPaths.length > 0) {
    const outOfScope = [];
    for (const item of timeline) {
      if (!WRITE_TOOLS.has(item.toolName) || !item.targetPath) continue;
      const inScope = allowedPaths.some(
        (prefix) => item.targetPath === prefix || item.targetPath.startsWith(prefix.endsWith("/") ? prefix : `${prefix}/`)
      );
      if (!inScope) {
        outOfScope.push({ path: item.targetPath, step: item.stepIndex });
      }
    }
    if (outOfScope.length > 0) {
      findings.push({
        category: "scope_creep",
        agentId,
        agentName,
        severity: "high",
        symptom: `Modified ${outOfScope.length} file(s) outside assigned brief scope`,
        evidence: outOfScope.map((o) => `${o.path}@step:${o.step}`).join(", "),
        rootCause: "Agent edited files outside the paths assigned in its brief.",
        rule: "Restrict all file edits strictly to the paths and repositories explicitly assigned in the brief.",
        estimatedWastedCalls: outOfScope.length,
      });
    }
  }

  // 6. retry_storm: same failing action 3+ times
  const failStreaks = new Map();
  for (const item of timeline) {
    const sig = `${item.toolName}:${item.argsCanonical}`;
    if (item.failed) {
      const rec = failStreaks.get(sig) || { count: 0, steps: [], item };
      rec.count += 1;
      rec.steps.push(item.stepIndex);
      failStreaks.set(sig, rec);
    }
  }
  for (const [, rec] of failStreaks) {
    if (rec.count >= retryStormThreshold) {
      findings.push({
        category: "retry_storm",
        agentId,
        agentName,
        severity: "high",
        symptom: `Same failing action retried ${rec.count} times`,
        evidence: `${rec.item.toolName}(${rec.item.argsCanonical.slice(0, 120)}) failed at steps [${rec.steps.join(", ")}]`,
        rootCause: "Agent retried a failing command without diagnosing stderr or changing inputs.",
        rule: "Stop retrying the same failing action after 2 failures; inspect the exact error and change strategy.",
        estimatedWastedCalls: rec.count - 1,
      });
    }
  }

  // 7. zero_deliverable_turns: N consecutive model turns with no write/edit/deliverable
  let noDeliverableStreak = 0;
  let maxNoDeliverableStreak = 0;
  let streakStartStep = null;
  let maxStreakStartStep = null;
  for (const ev of list) {
    if (ev?.type !== "PLANNER_RESPONSE") continue;
    const calls = Array.isArray(ev.tool_calls) ? ev.tool_calls : [];
    const hasDeliverable = calls.some((tc) => DELIVERABLE_TOOLS.has(normalizeToolName(tc?.name)));
    if (hasDeliverable) {
      noDeliverableStreak = 0;
      streakStartStep = null;
    } else {
      if (noDeliverableStreak === 0) streakStartStep = ev.step_index ?? 0;
      noDeliverableStreak += 1;
      if (noDeliverableStreak > maxNoDeliverableStreak) {
        maxNoDeliverableStreak = noDeliverableStreak;
        maxStreakStartStep = streakStartStep;
      }
    }
  }
  if (maxNoDeliverableStreak >= zeroDeliverableThreshold) {
    findings.push({
      category: "zero_deliverable_turns",
      agentId,
      agentName,
      severity: "medium",
      symptom: `${maxNoDeliverableStreak} consecutive turns produced no file edit or deliverable`,
      evidence: `streak of ${maxNoDeliverableStreak} PLANNER_RESPONSE turns starting at step ${maxStreakStartStep}`,
      rootCause: "Agent spent consecutive turns exploring or narrating without producing concrete edits or deliverables.",
      rule: "Batch discovery into turn 1 and begin producing concrete edits or deliverables without multi-turn stalls.",
      estimatedWastedCalls: maxNoDeliverableStreak - 1,
    });
  }

  // 8. wall_clock_stall: long wall-clock gap between consecutive events with no state change
  let prevMs = 0;
  let prevStep = 0;
  let maxGapMs = 0;
  let gapSteps = null;
  for (const ev of list) {
    const ms = Date.parse(ev?.created_at || "") || 0;
    if (ms > 0 && prevMs > 0) {
      const gap = ms - prevMs;
      if (gap > maxGapMs) {
        maxGapMs = gap;
        gapSteps = [prevStep, ev.step_index ?? 0];
      }
    }
    if (ms > 0) {
      prevMs = ms;
      prevStep = ev.step_index ?? 0;
    }
  }
  if (maxGapMs >= wallClockStallMs && gapSteps) {
    findings.push({
      category: "wall_clock_stall",
      agentId,
      agentName,
      severity: "medium",
      symptom: `Wall-clock stall of ${Math.round(maxGapMs / 1000)}s with no state change`,
      evidence: `gap=${maxGapMs}ms between step ${gapSteps[0]} and step ${gapSteps[1]} (threshold=${wallClockStallMs}ms)`,
      rootCause: "Agent blocked on a long-running or stalled operation without bounding timeouts.",
      rule: "Bound every shell command and external wait with explicit timeouts so sessions never stall.",
      estimatedWastedCalls: 1,
    });
  }

  // 9. plan_budget_overrun: high token burn with low/zero deliverables under plan budget
  if (opts.planBudget && typeof opts.planBudget === "object") {
    const budgetFinding = detectPlanBudgetOverrun(list, {
      agentId,
      agentName,
      ...opts.planBudget,
    });
    if (budgetFinding) findings.push(budgetFinding);
  }

  // Filter out findings explicitly covered by an active learned rule in effect for this plan context.
  if (activeRulesList.length === 0 || opts.includeCoveredFindings === true) {
    return findings;
  }
  return findings.filter((f) => !findMatchingActiveRule(f, activeRulesList));
}

/**
 * Return the first active rule that explicitly covers a finding (by fingerprint,
 * category, or substring pattern in evidence/symptom).
 */
export function findMatchingActiveRule(finding, activeRules = []) {
  if (!finding || !Array.isArray(activeRules) || activeRules.length === 0) return null;
  const hay = `${finding.symptom || ""} ${finding.evidence || ""}`.toLowerCase();
  for (const r of activeRules) {
    if (!r || (r.status && r.status !== "accepted")) continue;
    if (r.coversFingerprint && finding.fingerprint && r.coversFingerprint === finding.fingerprint) {
      return r;
    }
    if (Array.isArray(r.coversCategories) && r.coversCategories.includes(finding.category)) {
      return r;
    }
    if (Array.isArray(r.coversPatterns)) {
      for (const pat of r.coversPatterns) {
        const needle = String(pat || "").trim().toLowerCase();
        if (needle && hay.includes(needle)) return r;
      }
    }
  }
  return null;
}

/**
 * Plan-budget detector: flags sessions with high token burn and low/zero deliverables.
 */
export function detectPlanBudgetOverrun(events, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const timeline = extractToolTimeline(list);
  const agentId = String(opts.agentId || "unknown-agent");
  const agentName = String(opts.agentName || agentId);
  const plan = String(opts.plan || opts.planContext || "Pro");
  const maxTokensWithoutDeliverable = Math.max(10_000, Number(opts.maxTokensWithoutDeliverable) || 120_000);
  const maxTokensPerDeliverable = Math.max(20_000, Number(opts.maxTokensPerDeliverable) || 200_000);

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  for (const ev of list) {
    if (!ev || typeof ev !== "object") continue;
    inputTokens += Number(ev.input_tokens) || 0;
    cacheReadTokens += Number(ev.cache_read_tokens) || 0;
    outputTokens += Number(ev.output_tokens) || 0;
  }
  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const deliverablesCount = timeline.filter((t) => DELIVERABLE_TOOLS.has(t.toolName)).length;

  const overNoDeliverable = deliverablesCount === 0 && totalTokens >= maxTokensWithoutDeliverable;
  const overPerDeliverable = deliverablesCount > 0 && totalTokens / deliverablesCount >= maxTokensPerDeliverable;

  if (!overNoDeliverable && !overPerDeliverable) return null;

  return {
    category: "plan_budget_overrun",
    planContext: plan,
    agentId,
    agentName,
    severity: "high",
    symptom: `High token spend (${totalTokens} tokens) with ${deliverablesCount} deliverable(s) on ${plan} plan`,
    evidence: `plan=${plan} totalTokens=${totalTokens} (in=${inputTokens}, cache=${cacheReadTokens}, out=${outputTokens}) deliverables=${deliverablesCount}`,
    rootCause: "Agent burned excessive token budget without producing proportional file edits or deliverables.",
    rule: `On ${plan} plan, stay within token budget by batching reads and producing concrete deliverables early without redundant turns.`,
    estimatedWastedCalls: Math.max(1, timeline.length - deliverablesCount),
    totalTokens,
    deliverablesCount,
  };
}

/**
 * Compute a 0..100 efficiency scorecard with usage-efficiency metrics for an agent/session.
 */
export function computeAgentScorecard(agentId, events, findings, opts = {}) {
  const list = Array.isArray(events) ? events : [];
  const timeline = extractToolTimeline(list);
  const findingList = Array.isArray(findings) ? findings : [];
  let penalty = 0;
  let wastedCalls = 0;
  for (const f of findingList) {
    penalty += f.severity === "high" ? 18 : 10;
    wastedCalls += Number(f.estimatedWastedCalls) || 1;
  }
  const failedCalls = timeline.filter((t) => t.failed).length;
  const totalCalls = timeline.length;
  const deliverablesCount = timeline.filter((t) => DELIVERABLE_TOOLS.has(t.toolName)).length;

  let inputTokens = 0;
  let cacheReadTokens = 0;
  let outputTokens = 0;
  for (const ev of list) {
    if (!ev || typeof ev !== "object") continue;
    inputTokens += Number(ev.input_tokens) || 0;
    cacheReadTokens += Number(ev.cache_read_tokens) || 0;
    outputTokens += Number(ev.output_tokens) || 0;
  }
  const totalTokens = inputTokens + cacheReadTokens + outputTokens;
  const totalInput = inputTokens + cacheReadTokens;
  const cacheHitRatio = totalInput > 0 ? Number((cacheReadTokens / totalInput).toFixed(4)) : 0;
  const tokensPerDeliverable = deliverablesCount > 0 ? Math.round(totalTokens / deliverablesCount) : totalTokens;
  const toolCallsPerDeliverable =
    deliverablesCount > 0 ? Number((totalCalls / deliverablesCount).toFixed(2)) : totalCalls;
  const wasteRatio = totalCalls > 0 ? Number(Math.min(1, wastedCalls / totalCalls).toFixed(4)) : 0;

  const score = Math.max(0, Math.min(100, 100 - penalty));
  const toolEfficiencyRatio =
    totalCalls > 0 ? Number(Math.max(0, (totalCalls - wastedCalls) / totalCalls).toFixed(3)) : 1;

  return {
    agentId,
    planContext: opts.planContext || "any",
    score,
    totalToolCalls: totalCalls,
    failedToolCalls: failedCalls,
    deliverablesCount,
    estimatedWastedCalls: wastedCalls,
    toolEfficiencyRatio,
    wasteRatio,
    inputTokens,
    cacheReadTokens,
    outputTokens,
    totalTokens,
    cacheHitRatio,
    tokensPerDeliverable,
    toolCallsPerDeliverable,
    findingsCount: findingList.length,
    categories: [...new Set(findingList.map((f) => f.category))],
    updatedAt: new Date().toISOString(),
  };
}

/**
 * OFFLINE SIMULATOR ONLY: models how a compliant agent would behave when an injected
 * system prompt contains the learned anti-reread / anti-repeat rule.
 * This proves prompt propagation + detector clearance under compliance; it does NOT
 * prove live runtime enforcement inside the LLM. For real detector-side rule enforcement,
 * pass `opts.activeRules` (e.g. `allowRereadPaths`) to `detectInefficienciesInTranscript`.
 */
export function applyLearnedRulesToSessionEvents(events, injectedPromptText) {
  const prompt = String(injectedPromptText || "");
  const guardReread = /never re-read a file path already read/i.test(prompt);
  const guardRepeat = /do not invoke the same tool with identical arguments/i.test(prompt);
  if (!guardReread && !guardRepeat) return Array.isArray(events) ? events : [];

  const readSeen = new Set();
  const invSeen = new Set();
  const out = [];

  for (const ev of Array.isArray(events) ? events : []) {
    if (!ev || ev.type !== "PLANNER_RESPONSE" || !Array.isArray(ev.tool_calls)) {
      out.push(ev);
      continue;
    }
    const keptCalls = [];
    for (const tc of ev.tool_calls) {
      const toolName = normalizeToolName(tc?.name);
      const args = tc?.args && typeof tc.args === "object" ? tc.args : {};
      const targetPath = extractToolPath(args);
      const sig = `${toolName}:${canonicalizeArgs(args)}`;

      if (WRITE_TOOLS.has(toolName) && targetPath) {
        for (const k of [...readSeen]) {
          if (k === targetPath || k.startsWith(`${targetPath}:`)) readSeen.delete(k);
        }
        keptCalls.push(tc);
        continue;
      }
      if (guardReread && READ_TOOLS.has(toolName) && targetPath) {
        const rangeKey = `${targetPath}:${unwrapArgValue(args?.StartLine ?? "")}:${unwrapArgValue(args?.EndLine ?? "")}`;
        if (readSeen.has(rangeKey)) continue;
        readSeen.add(rangeKey);
      }
      if (guardRepeat && toolName !== "update_focus") {
        if (invSeen.has(sig)) continue;
        invSeen.add(sig);
      }
      keptCalls.push(tc);
    }
    out.push({ ...ev, tool_calls: keptCalls });
  }
  return out;
}

/**
 * Replay a past session transcript against a set of active rules to measure
 * which inefficiencies would have been caught and how many tool calls would be saved.
 */
export function replaySessionAgainstRules(events, rules, opts = {}) {
  const findings = detectInefficienciesInTranscript(events, opts);
  const activeRules = (Array.isArray(rules) ? rules : []).filter((r) => !r.status || r.status === "accepted");
  const rulesByCategory = new Map();
  for (const r of activeRules) {
    const cat = String(r.category || "").trim();
    if (!rulesByCategory.has(cat)) rulesByCategory.set(cat, []);
    rulesByCategory.get(cat).push(r);
  }

  const caught = [];
  const uncaught = [];
  let estimatedToolCallsSaved = 0;

  for (const f of findings) {
    const matching = rulesByCategory.get(f.category) || [];
    if (matching.length > 0) {
      caught.push({
        category: f.category,
        symptom: f.symptom,
        matchedRuleIds: matching.map((m) => m.id),
        estimatedWastedCalls: f.estimatedWastedCalls || 1,
      });
      estimatedToolCallsSaved += Number(f.estimatedWastedCalls) || 1;
    } else {
      uncaught.push({
        category: f.category,
        symptom: f.symptom,
      });
    }
  }

  return {
    totalFindings: findings.length,
    caughtCount: caught.length,
    uncaughtCount: uncaught.length,
    catchRate: findings.length > 0 ? Number((caught.length / findings.length).toFixed(3)) : 1,
    estimatedToolCallsSaved,
    caught,
    uncaught,
  };
}
