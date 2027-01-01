import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLI_PATH = path.join(REPO_ROOT, "bin", "agentic-patches.mjs");

import {
  EFFICIENCY_LEDGER_FILENAME,
  LEARNED_RULES_END_MARKER,
  LEARNED_RULES_FILENAME,
  LEARNED_RULES_START_MARKER,
  SEEDED_USER_PREFERENCES,
  appendEfficiencyEntry,
  applyAcceptedRulesToPrompt,
  applyConfidenceDecay,
  disableRule,
  getEfficiencyPaths,
  getEfficiencyStatus,
  parseEfficiencyLedger,
  proposeRuleFromEntry,
  readEfficiencyState,
  recordUserCorrection,
  rejectRule,
  rollbackPromptBlock,
  seedDefaultUserPreferences,
} from "../core/efficiency-ledger.mjs";

import {
  DETECTOR_NAMES,
  computeAgentScorecard,
  detectInefficienciesInTranscript,
  parseTranscriptJsonl,
  replaySessionAgainstRules,
} from "../core/efficiency-detectors.mjs";

import {
  AUDITOR_TASK_NAME,
  OVERSEER_TASK_NAME,
  getAuditorStatus,
  getOverseerStatus,
  installAuditorService,
  installOverseerService,
  runBugAuditor,
  runOverseerScan,
  uninstallAuditorService,
  uninstallOverseerService,
} from "../core/efficiency-overseer.mjs";

const systemPromptPreamble = require(path.join(REPO_ROOT, "patches", "antigravity", "winSystemPromptPreamble.js"));
const orchestratorPolicer = require(path.join(REPO_ROOT, "patches", "antigravity", "orchestratorPolicer.js"));

function makeTempDir(prefix = "agy-eff-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeTranscriptFile(dir, name, events) {
  const filePath = path.join(dir, name);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${events.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
  return filePath;
}

test("efficiency ledger template exists in repo and ledger append/parse round-trips with summary header", () => {
  const templatePath = path.join(REPO_ROOT, "templates", "EFFICIENCY.template.md");
  assert.ok(fs.existsSync(templatePath), "templates/EFFICIENCY.template.md must exist");

  const cfgDir = makeTempDir();
  try {
    const first = appendEfficiencyEntry(cfgDir, {
      timestamp: "2026-12-27T19:00:00Z",
      agentId: "agent-001",
      agentName: "Worker Alpha",
      category: "repeated_tool_invocation",
      symptom: "Called read_file on same path 3 times",
      evidence: "read_file(Path=a.js) invoked at steps 1, 2, 3",
      rootCause: "Did not cache prior read result in working memory",
      rule: "Do not invoke the same tool with identical arguments more than once in a session without intervening changes.",
      foldedIntoPrompt: false,
    });
    assert.equal(first.ok, true);
    assert.ok(first.ledgerPath.endsWith(EFFICIENCY_LEDGER_FILENAME));

    const second = appendEfficiencyEntry(cfgDir, {
      timestamp: "2026-12-27T19:05:00Z",
      agentId: "agent-002",
      agentName: "Worker Beta",
      category: "retry_storm",
      symptom: "Failed run_command 4 times in a row",
      evidence: "exit_code=1 at steps 4, 5, 6, 7",
      rootCause: "Retried failing command without inspecting stderr",
      rule: "Stop retrying a failing command after 2 attempts and diagnose the root error first.",
      foldedIntoPrompt: true,
    });
    assert.equal(second.ok, true);

    const raw = fs.readFileSync(first.ledgerPath, "utf8");
    assert.ok(raw.includes("## Summary"), "ledger must include Summary section at top");
    assert.ok(raw.includes("Total entries: 2"), "summary must report total entry count");
    assert.ok(raw.includes("repeated_tool_invocation: 1"), "summary must count categories");
    assert.ok(raw.includes("retry_storm: 1"), "summary must count categories");

    const parsed = parseEfficiencyLedger(raw);
    assert.equal(parsed.length, 2);
    assert.equal(parsed[0].agentId, "agent-001");
    assert.equal(parsed[1].agentId, "agent-002");
    assert.equal(parsed[0].foldedIntoPrompt, false);
    assert.equal(parsed[1].foldedIntoPrompt, true);
    // Append-only newest last
    assert.ok(raw.indexOf("agent-001") < raw.indexOf("agent-002"), "ledger must be append-only newest last");
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("all 8 machine-checkable inefficiency detectors fire on real transcript.jsonl patterns", () => {
  assert.equal(DETECTOR_NAMES.length, 8);
  const tmpDir = makeTempDir();
  try {
    const events = [
      // Step 0: User brief declaring allowed path
      {
        step_index: 0,
        source: "USER_EXPLICIT",
        type: "USER_INPUT",
        status: "DONE",
        created_at: "2026-12-27T18:00:00Z",
        content: "Fix bug in c:/repo/src/allowed.js only.",
      },
      // Repeated identical tool invocation + redundant file reread
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:05Z",
        tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/allowed.js" } }],
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-27T18:00:06Z",
        content: "file content line 1",
      },
      {
        step_index: 3,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:10Z",
        tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/allowed.js" } }],
      },
      {
        step_index: 4,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-27T18:00:11Z",
        content: "file content line 1",
      },
      // No-op polling spin (3 consecutive identical polls with identical result)
      {
        step_index: 5,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:15Z",
        tool_calls: [{ name: "manage_task", args: { Action: "status", TaskId: "t1" } }],
      },
      {
        step_index: 6,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-27T18:00:16Z",
        content: "running",
      },
      {
        step_index: 7,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:20Z",
        tool_calls: [{ name: "manage_task", args: { Action: "status", TaskId: "t1" } }],
      },
      {
        step_index: 8,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-27T18:00:21Z",
        content: "running",
      },
      {
        step_index: 9,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:25Z",
        tool_calls: [{ name: "manage_task", args: { Action: "status", TaskId: "t1" } }],
      },
      {
        step_index: 10,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-27T18:00:26Z",
        content: "running",
      },
      // Redundant reverification (running test command twice with no edit between)
      {
        step_index: 11,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:30Z",
        tool_calls: [{ name: "run_command", args: { CommandLine: "node --test tests/a.test.mjs" } }],
      },
      {
        step_index: 12,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        exit_code: 0,
        created_at: "2026-12-27T18:00:32Z",
        content: "ok 1",
      },
      {
        step_index: 13,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:35Z",
        tool_calls: [{ name: "run_command", args: { CommandLine: "node --test tests/a.test.mjs" } }],
      },
      {
        step_index: 14,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        exit_code: 0,
        created_at: "2026-12-27T18:00:37Z",
        content: "ok 1",
      },
      // Retry storm (3 consecutive failing commands)
      {
        step_index: 15,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:40Z",
        tool_calls: [{ name: "run_command", args: { CommandLine: "node broken.mjs" } }],
      },
      {
        step_index: 16,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        exit_code: 1,
        created_at: "2026-12-27T18:00:41Z",
        content: "SyntaxError",
      },
      {
        step_index: 17,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:42Z",
        tool_calls: [{ name: "run_command", args: { CommandLine: "node broken.mjs" } }],
      },
      {
        step_index: 18,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        exit_code: 1,
        created_at: "2026-12-27T18:00:43Z",
        content: "SyntaxError",
      },
      {
        step_index: 19,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:44Z",
        tool_calls: [{ name: "run_command", args: { CommandLine: "node broken.mjs" } }],
      },
      {
        step_index: 20,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        exit_code: 1,
        created_at: "2026-12-27T18:00:45Z",
        content: "SyntaxError",
      },
      // Wall-clock stall (10 minutes gap with no state change)
      {
        step_index: 21,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:10:50Z",
        tool_calls: [{ name: "edit_file", args: { Path: "c:/other-repo/outside.js" } }],
      },
      {
        step_index: 22,
        source: "MODEL",
        type: "GENERIC",
        status: "DONE",
        created_at: "2026-12-27T18:10:51Z",
        content: "edited",
      },
    ];

    const tPath = makeTranscriptFile(tmpDir, "transcript.jsonl", events);
    const parsed = parseTranscriptJsonl(tPath);
    assert.equal(parsed.length, events.length);

    const findings = detectInefficienciesInTranscript(parsed, {
      agentId: "conv-test-1",
      allowedPaths: ["c:/repo/src/"],
      zeroDeliverableTurnsThreshold: 4,
      wallClockStallMs: 5 * 60 * 1000,
    });
    const categories = new Set(findings.map((f) => f.category));
    for (const expected of DETECTOR_NAMES) {
      assert.ok(categories.has(expected), `expected detector ${expected} to fire; got: ${[...categories].join(", ")}`);
    }

    // Scorecard & session replay
    const scorecard = computeAgentScorecard("conv-test-1", parsed, findings);
    assert.ok(scorecard.score < 70, `scorecard for inefficient session should be < 70, got ${scorecard.score}`);
    assert.equal(scorecard.findingsCount, findings.length);

    const replay = replaySessionAgainstRules(parsed, [
      {
        id: "rule-retry",
        category: "retry_storm",
        rule: "Stop retrying a failing command after 2 attempts.",
        status: "accepted",
      },
      {
        id: "rule-reread",
        category: "redundant_file_reread",
        rule: "Do not re-read a file already read in this session without intervening edits.",
        status: "accepted",
      },
    ]);
    assert.ok(replay.caughtCount >= 2, "replay must catch findings matching active rules");
    assert.ok(replay.estimatedToolCallsSaved >= 2, "replay must estimate saved tool calls");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("redundant_file_reread invalidates on intervening edit: read->edit->read does NOT fire, read->read DOES fire", () => {
  const eventsReadEditRead = [
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:00Z", tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/a.js" } }] },
    { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:01Z", content: "v1" },
    { step_index: 3, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:02Z", tool_calls: [{ name: "edit_file", args: { Path: "c:/repo/src/a.js", Target: "v1", Replacement: "v2" } }] },
    { step_index: 4, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:03Z", content: "edited" },
    { step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:04Z", tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/a.js" } }] },
    { step_index: 6, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:05Z", content: "v2" },
  ];
  const findingsOk = detectInefficienciesInTranscript(eventsReadEditRead, { agentId: "a-ok" });
  assert.equal(
    findingsOk.some((f) => f.category === "redundant_file_reread"),
    false,
    "read -> edit -> read MUST NOT fire redundant_file_reread"
  );

  const eventsReadRead = [
    { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:00Z", tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/b.js" } }] },
    { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:01Z", content: "v1" },
    { step_index: 3, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:02Z", tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/b.js" } }] },
    { step_index: 4, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:03Z", content: "v1" },
  ];
  const findingsBad = detectInefficienciesInTranscript(eventsReadRead, { agentId: "a-bad" });
  assert.equal(
    findingsBad.some((f) => f.category === "redundant_file_reread"),
    true,
    "read -> read with no intervening edit MUST fire redundant_file_reread"
  );
});

test("improvement engine: dedupe, auto-accept, reject, disable, cap/pruning, decay, write-back, rollback, and runtime prompt injection", () => {
  const cfgDir = makeTempDir();
  try {
    // 1. Propose rule once -> proposed (not auto-accepted yet when recurrenceThreshold=2)
    const p1 = proposeRuleFromEntry(
      cfgDir,
      {
        category: "repeated_tool_invocation",
        rule: "Never call the same tool with identical arguments twice without intervening changes.",
        evidence: "step 1 and 3",
      },
      { autoAcceptThreshold: 2 }
    );
    assert.equal(p1.rule.status, "proposed");
    assert.equal(p1.rule.occurrences, 1);

    // 2. Propose same rule again -> deduped & auto-accepted!
    const p2 = proposeRuleFromEntry(
      cfgDir,
      {
        category: "repeated_tool_invocation",
        rule: "Never call the same tool with identical arguments twice without intervening changes.",
        evidence: "step 9 and 10",
      },
      { autoAcceptThreshold: 2 }
    );
    assert.equal(p2.deduped, true);
    assert.equal(p2.rule.id, p1.rule.id);
    assert.equal(p2.rule.status, "accepted");
    assert.equal(p2.rule.occurrences, 2);

    // 3. High-confidence rule auto-accepts immediately
    const pHigh = proposeRuleFromEntry(
      cfgDir,
      {
        category: "retry_storm",
        rule: "Stop retrying a failing action after 2 failures and inspect stderr first.",
        highConfidence: true,
      },
      { autoAcceptThreshold: 2 }
    );
    assert.equal(pHigh.rule.status, "accepted");

    // 4. Reject a proposed rule
    const pRej = proposeRuleFromEntry(cfgDir, {
      category: "wall_clock_stall",
      rule: "Keep shell commands under 30 seconds.",
    });
    const rejRes = rejectRule(cfgDir, pRej.rule.id, "Too strict for full test suites");
    assert.equal(rejRes.ok, true);
    assert.equal(rejRes.rule.status, "rejected");

    // 5. Write-back to learned-rules-prompt.md (idempotent + snapshot)
    const apply1 = applyAcceptedRulesToPrompt(cfgDir);
    assert.equal(apply1.ok, true);
    assert.ok(apply1.promptPath.endsWith(LEARNED_RULES_FILENAME));
    const block1 = fs.readFileSync(apply1.promptPath, "utf8");
    assert.ok(block1.includes(LEARNED_RULES_START_MARKER));
    assert.ok(block1.includes(LEARNED_RULES_END_MARKER));
    assert.ok(block1.includes("Never call the same tool"));
    assert.ok(block1.includes("Stop retrying a failing action"));
    assert.ok(!block1.includes("Keep shell commands under 30 seconds"));

    // Runtime injection into winSystemPromptPreamble.js
    const reqObj = {
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: { parts: [{ text: "Base prompt line." }] },
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
      },
    };
    const injected1 = systemPromptPreamble.injectAgenticSystemPromptPreambleToGeminiBody(
      Buffer.from(JSON.stringify(reqObj), "utf8"),
      { parsed: reqObj, learnedRulesPath: apply1.promptPath }
    );
    assert.equal(injected1.changed, true);
    const sysText1 = injected1.parsed.request.systemInstruction.parts[0].text;
    assert.ok(sysText1.includes(LEARNED_RULES_START_MARKER));
    assert.ok(sysText1.includes("Never call the same tool"));

    // Idempotent second call
    const injected2 = systemPromptPreamble.injectAgenticSystemPromptPreambleToGeminiBody(injected1.body, {
      parsed: injected1.parsed,
      learnedRulesPath: apply1.promptPath,
    });
    assert.equal(injected2.changed, false);

    // 6. Disable one rule, re-apply, then rollback to previous snapshot
    const disRes = disableRule(cfgDir, pHigh.rule.id, "Temporary disable");
    assert.equal(disRes.ok, true);
    const apply2 = applyAcceptedRulesToPrompt(cfgDir);
    const block2 = fs.readFileSync(apply2.promptPath, "utf8");
    assert.ok(!block2.includes("Stop retrying a failing action"));
    assert.ok(apply2.snapshotPath && fs.existsSync(apply2.snapshotPath));

    const rb = rollbackPromptBlock(cfgDir);
    assert.equal(rb.ok, true);
    const blockAfterRb = fs.readFileSync(apply2.promptPath, "utf8");
    assert.ok(blockAfterRb.includes("Stop retrying a failing action"), "rollback must restore previous prompt block");

    // 7. Confidence decay retires old unpinned rules
    const decayRes = applyConfidenceDecay(cfgDir, {
      nowMs: Date.now() + 90 * 24 * 60 * 60 * 1000, // +90 days
      halfLifeDays: 30,
      retireThreshold: 0.25,
    });
    assert.ok(decayRes.retiredIds.includes(p1.rule.id), "stale unpinned rule must auto-retire after decay");

    // 8. Prompt budget cap & pruning
    for (let i = 0; i < 8; i += 1) {
      proposeRuleFromEntry(cfgDir, {
        category: "noop_polling_spin",
        rule: `Budget test rule number ${i} must avoid redundant polling loops.`,
        highConfidence: true,
      });
    }
    const capped = applyAcceptedRulesToPrompt(cfgDir, { maxRules: 3 });
    assert.equal(capped.appliedCount, 3, "prompt budget guard must cap active rules at maxRules");
    assert.ok(capped.prunedIds.length >= 5, "excess rules must be pruned");
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("user-model learning: seeds provable standing preferences and promotes repeated user corrections", () => {
  const cfgDir = makeTempDir();
  try {
    assert.ok(SEEDED_USER_PREFERENCES.length >= 6, "must define provable seeded preferences");
    for (const pref of SEEDED_USER_PREFERENCES) {
      assert.ok(pref.provenance && pref.provenance.length > 5, `seeded preference ${pref.id} must cite provenance`);
    }

    const seeded = seedDefaultUserPreferences(cfgDir);
    assert.equal(seeded.seededCount, SEEDED_USER_PREFERENCES.length);
    // Second seed is idempotent
    const seededAgain = seedDefaultUserPreferences(cfgDir);
    assert.equal(seededAgain.seededCount, 0);

    // Record a user correction twice -> promotes to accepted rule
    const c1 = recordUserCorrection(
      cfgDir,
      {
        source: "chat-turn-42",
        rawCorrection: "Always run tests sequentially so clarifyingQuestions does not flake.",
        distilledPreference: "Run test suites sequentially to avoid CPU-contention flakes.",
      },
      { promoteThreshold: 2 }
    );
    assert.equal(c1.promoted, false);

    const c2 = recordUserCorrection(
      cfgDir,
      {
        source: "chat-turn-58",
        rawCorrection: "Remember to run test suites sequentially!",
        distilledPreference: "Run test suites sequentially to avoid CPU-contention flakes.",
      },
      { promoteThreshold: 2 }
    );
    assert.equal(c2.promoted, true);
    assert.ok(c2.ruleId, "promoted preference must create/accept a rule");
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("overseer: enforces corroboration, protects critical & mid-write agents, logs to AGENT_MISTAKES.md and EFFICIENCY.md, supports dry-run & schtasks", () => {
  const cfgDir = makeTempDir();
  const wsDir = makeTempDir("agy-ws-");
  try {
    const tBad1 = makeTranscriptFile(wsDir, "bad1.jsonl", [
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:00Z", tool_calls: [{ name: "run_command", args: { CommandLine: "fail" } }] },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", exit_code: 1, created_at: "2026-12-27T18:00:01Z", content: "err" },
      { step_index: 3, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:02Z", tool_calls: [{ name: "run_command", args: { CommandLine: "fail" } }] },
      { step_index: 4, source: "MODEL", type: "GENERIC", status: "DONE", exit_code: 1, created_at: "2026-12-27T18:00:03Z", content: "err" },
      { step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:04Z", tool_calls: [{ name: "run_command", args: { CommandLine: "fail" } }] },
      { step_index: 6, source: "MODEL", type: "GENERIC", status: "DONE", exit_code: 1, created_at: "2026-12-27T18:00:05Z", content: "err" },
      { step_index: 7, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:06Z", tool_calls: [{ name: "read_file", args: { Path: "a.js" } }] },
      { step_index: 8, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:07Z", content: "x" },
      { step_index: 9, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:08Z", tool_calls: [{ name: "read_file", args: { Path: "a.js" } }] },
    ]);

    const tSingleSignal = makeTranscriptFile(wsDir, "single.jsonl", [
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:00Z", tool_calls: [{ name: "read_file", args: { Path: "b1.js" } }] },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:01Z", content: "x" },
      { step_index: 3, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:02Z", tool_calls: [{ name: "read_file", args: { Path: "b2.js" } }] },
      { step_index: 4, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:03Z", content: "y" },
      { step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:06:30Z", tool_calls: [{ name: "read_file", args: { Path: "b3.js" } }] },
    ]);

    const agents = [
      { id: "coord-1", name: "kali-neon", role: "coordinator", state: "working", transcriptPath: tBad1, brief: "Coordinate" },
      { id: "main-1", name: "Main Worker", role: "Main Worker", state: "working", transcriptPath: tBad1, brief: "Main" },
      { id: "overseer-1", name: "overseer", role: "Overseer", state: "working", transcriptPath: tBad1, brief: "Oversee" },
      { id: "midwrite-1", name: "writer", role: "Builder", state: "working", midWrite: true, transcriptPath: tBad1, brief: "Write code" },
      { id: "allow-1", name: "protected-custom", role: "Builder", state: "working", transcriptPath: tBad1, brief: "Allowed" },
      { id: "single-1", name: "single-warn", role: "Researcher", state: "working", transcriptPath: tSingleSignal, brief: "Research" },
      { id: "bad-1", name: "looping-worker", role: "Builder", state: "working", transcriptPath: tBad1, brief: "Build feature X" },
    ];

    // Dry-run must NOT write ledgers
    const dryRes = runOverseerScan({
      configDir: cfgDir,
      workspaceRoot: wsDir,
      agents,
      allowList: ["protected-custom"],
      dryRun: true,
    });
    assert.equal(dryRes.dryRun, true);
    assert.equal(dryRes.decisions.filter((d) => d.action === "replace" || d.action === "terminate").length, 1);
    assert.equal(dryRes.decisions.find((d) => d.agentId === "bad-1")?.action, "replace");
    assert.equal(dryRes.decisions.find((d) => d.agentId === "coord-1")?.action, "protected");
    assert.equal(dryRes.decisions.find((d) => d.agentId === "main-1")?.action, "protected");
    assert.equal(dryRes.decisions.find((d) => d.agentId === "overseer-1")?.action, "protected");
    assert.equal(dryRes.decisions.find((d) => d.agentId === "midwrite-1")?.action, "deferred_mid_write");
    assert.equal(dryRes.decisions.find((d) => d.agentId === "allow-1")?.action, "protected");
    assert.equal(dryRes.decisions.find((d) => d.agentId === "single-1")?.action, "warn_pending_corroboration");
    assert.equal(fs.existsSync(path.join(wsDir, "AGENT_MISTAKES.md")), false, "dry-run must not write AGENT_MISTAKES.md");

    // Live scan #1: bad-1 gets cut+replaced immediately (>=2 signals); single-1 gets warned (1st check)
    const live1 = runOverseerScan({
      configDir: cfgDir,
      workspaceRoot: wsDir,
      agents,
      allowList: ["protected-custom"],
      dryRun: false,
    });
    assert.equal(live1.terminatedOrReplaced.length, 1);
    assert.equal(live1.terminatedOrReplaced[0].agentId, "bad-1");
    assert.ok(live1.terminatedOrReplaced[0].cutCall, "must produce policer cutCall");
    assert.ok(live1.terminatedOrReplaced[0].replacementCall, "must produce replacement spawn call with learned rules");
    // Verify BOTH ledgers received the entry!
    const mistakes = orchestratorPolicer.readMistakesLedger(wsDir);
    assert.equal(mistakes.length, 1, "termination must be appended to AGENT_MISTAKES.md");
    const effEntries = parseEfficiencyLedger(fs.readFileSync(getEfficiencyPaths(cfgDir).ledgerPath, "utf8"));
    assert.ok(effEntries.length >= 1, "termination must be appended to EFFICIENCY.md");

    // Live scan #2: single-1 now has 1 signal sustained across 2 consecutive checks -> corroborated & terminated/replaced!
    const live2 = runOverseerScan({
      configDir: cfgDir,
      workspaceRoot: wsDir,
      agents: [agents.find((a) => a.id === "single-1")],
      dryRun: false,
    });
    assert.equal(live2.terminatedOrReplaced.length, 1);
    assert.equal(live2.terminatedOrReplaced[0].agentId, "single-1");
    assert.equal(live2.terminatedOrReplaced[0].corroborationReason, "sustained_across_checks");

    // Windows Scheduled Task persistence is disabled to stay Defender-clean.
    const svc = installOverseerService({ configDir: cfgDir, platform: "win32", dryRun: true });
    assert.equal(svc.taskName, OVERSEER_TASK_NAME);
    assert.equal(svc.dryRun, true);
    assert.equal(svc.installed, false);
    assert.equal(svc.disabled, true);
    const unsvc = uninstallOverseerService({ configDir: cfgDir, platform: "win32", dryRun: true });
    assert.equal(unsvc.uninstalled, true);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("bug auditor: inspects transcripts & patch health, logs category=bug into EFFICIENCY.md, supports dry-run & schtasks", () => {
  const cfgDir = makeTempDir();
  const brainDir = makeTempDir("agy-brain-");
  try {
    const convLogsDir = path.join(brainDir, "conv-bug-1", ".system_generated", "logs");
    makeTranscriptFile(convLogsDir, "transcript.jsonl", [
      {
        step_index: 1,
        source: "MODEL",
        type: "GENERIC",
        status: "ERROR",
        exit_code: 1,
        created_at: "2026-12-27T18:55:00Z",
        content: "TypeError: Cannot read properties of undefined (reading 'foo')",
      },
    ]);

    const res = runBugAuditor({
      configDir: cfgDir,
      brainDir,
      repoRoot: REPO_ROOT,
      runTests: false,
      dryRun: false,
    });
    assert.equal(res.ok, true);
    assert.ok(res.findings.length >= 1, "auditor must detect transcript runtime error");
    assert.equal(res.findings[0].category, "bug");

    const effEntries = parseEfficiencyLedger(fs.readFileSync(getEfficiencyPaths(cfgDir).ledgerPath, "utf8"));
    assert.ok(effEntries.some((e) => e.category === "bug"), "auditor findings must land in EFFICIENCY.md with category=bug");

    // Re-running on identical fingerprint deduplicates so it stays cheap
    const res2 = runBugAuditor({
      configDir: cfgDir,
      brainDir,
      repoRoot: REPO_ROOT,
      runTests: false,
      dryRun: false,
    });
    assert.equal(res2.newLedgerEntries, 0, "auditor must deduplicate already-logged findings");

    const svc = installAuditorService({ configDir: cfgDir, platform: "win32", dryRun: true });
    assert.equal(svc.taskName, AUDITOR_TASK_NAME);
    assert.equal(svc.dryRun, true);
    const unsvc = uninstallAuditorService({ configDir: cfgDir, platform: "win32", dryRun: true });
    assert.equal(unsvc.uninstalled, true);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test("every entry registered in tests/broad-suite.json exists on disk (0 phantom entries)", () => {
  const broadPath = path.join(REPO_ROOT, "tests", "broad-suite.json");
  if (!fs.existsSync(broadPath)) return;
  const entries = JSON.parse(fs.readFileSync(broadPath, "utf8"));
  assert.ok(Array.isArray(entries) && entries.length > 0, "broad-suite.json must be a non-empty array");
  const missing = entries.filter((rel) => !fs.existsSync(path.join(REPO_ROOT, rel)));
  assert.deepEqual(missing, [], `tests/broad-suite.json contains missing files: ${missing.join(", ")}`);
});

test("CLI exposes efficiency, overseer, and auditor status surfaces with JSON output", () => {
  const cfgDir = makeTempDir();
  try {
    for (const args of [
      ["efficiency", "status", "--json"],
      ["overseer", "status", "--json"],
      ["auditor", "status", "--json"],
    ]) {
      const res = spawnSync(process.execPath, [CLI_PATH, ...args], {
        env: { ...process.env, AGENTIC_PATCHES_CONFIG_DIR: cfgDir },
        encoding: "utf8",
      });
      assert.equal(res.status, 0, `CLI ${args.join(" ")} failed: ${res.stderr}`);
      const parsed = JSON.parse(res.stdout);
      assert.equal(typeof parsed, "object");
    }
    const status = getEfficiencyStatus({ configDir: cfgDir });
    assert.equal(typeof status.ruleCap, "number");
    assert.equal(typeof status.activeRulesCount, "number");
    const ovStatus = getOverseerStatus({ configDir: cfgDir, skipOsQuery: true });
    assert.equal(ovStatus.taskName, process.platform === "win32" ? OVERSEER_TASK_NAME : "agy-overseer.service");
    const audStatus = getAuditorStatus({ configDir: cfgDir, skipOsQuery: true });
    assert.equal(audStatus.taskName, process.platform === "win32" ? AUDITOR_TASK_NAME : "agy-bug-auditor.service");
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});
