import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const policer = require("../patches/antigravity/orchestratorPolicer.js");
const personaMod = require("../patches/antigravity/personaMod.js");

function makeTempWorkspace(prefix = "agy-policer-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("policer spawns once on single- and multi-worker runs and respects minWorkersForAutoSpawn override", () => {
  const singleTurnParts = [
    {
      functionCall: {
        name: "invoke_subagent",
        args: { TypeName: "self", Role: "Backend Worker", Prompt: "Fix parser bug." },
      },
    },
  ];
  const singleOut = policer.ensurePolicerSpawnInOutgoingParts(singleTurnParts, { roster: [] });
  assert.equal(singleOut.length, 2, "single worker run should always auto-spawn one policer");
  assert.equal(singleOut[1].functionCall.args.Role, policer.POLICER_ROLE);

  const singleOverride = policer.ensurePolicerSpawnInOutgoingParts(
    singleTurnParts,
    { roster: [] },
    { limits: { minWorkersForAutoSpawn: 2 } }
  );
  assert.equal(singleOverride.length, 1, "explicit minWorkersForAutoSpawn: 2 override skips single worker");

  const multiTurnParts = [
    ...singleTurnParts,
    {
      functionCall: {
        name: "invoke_subagent",
        args: { TypeName: "self", Role: "Test Worker", Prompt: "Run parser tests." },
      },
    },
  ];
  const multiOut = policer.ensurePolicerSpawnInOutgoingParts(multiTurnParts, {
    roster: [],
    repos: ["/tmp/demo-repo"],
  });
  assert.equal(multiOut.length, 3, "multi-worker run should append one policer invoke_subagent call");
  const spawnedPolicer = multiOut[2].functionCall;
  assert.equal(spawnedPolicer.name, "invoke_subagent");
  assert.equal(spawnedPolicer.args.TypeName, "self");
  assert.equal(spawnedPolicer.args.Role, policer.POLICER_ROLE);
  assert.ok(spawnedPolicer.args.Prompt.includes("Ownership:"));
  assert.ok(spawnedPolicer.args.Prompt.includes("Done condition:"));
  assert.ok(spawnedPolicer.args.Prompt.includes("AGENT_MISTAKES.md"));
  assert.doesNotMatch(spawnedPolicer.args.Prompt, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);

  // Already has an active policer -> do not spawn a duplicate.
  const noDup = policer.ensurePolicerSpawnInOutgoingParts(multiTurnParts, {
    roster: [{ name: "policer", role: "Policer", state: "working" }],
  });
  assert.equal(noDup.length, 2);

  // On-demand swarm spawn uses swarm{action:"add"}.
  const onDemandSwarm = policer.ensurePolicerSpawnInOutgoingParts(
    [{ functionCall: { name: "swarm", args: { action: "add", name: "worker-a", brief: "Audit config" } } }],
    { roster: [] },
    { onDemand: true }
  );
  assert.equal(onDemandSwarm.length, 2);
  assert.equal(onDemandSwarm[1].functionCall.name, "swarm");
  assert.equal(onDemandSwarm[1].functionCall.args.action, "add");
  assert.equal(onDemandSwarm[1].functionCall.args.name, policer.POLICER_SWARM_NAME);
});

test("evaluateWorker detects all measurable slow and misbehaving signals while sparing healthy and protected workers", () => {
  const now = 1_700_000_000_000;
  const thresholds = policer.resolvePolicerThresholds({
    maxElapsedMs: 600_000,
    maxSilentMs: 120_000,
    maxNoToolCallsMs: 60_000,
    maxRepeatedFailingActions: 3,
    maxRetryLoopCount: 4,
    maxIdleUnfinishedMs: 45_000,
  });

  // Healthy progressing worker is kept.
  const healthy = policer.evaluateWorker(
    {
      conversationId: "conv-healthy-1",
      name: "worker-healthy",
      role: "Code Editor",
      state: "working",
      startedAtMs: now - 50_000,
      lastProgressAtMs: now - 10_000,
      toolCallCount: 4,
      retryCount: 0,
    },
    now,
    thresholds
  );
  assert.equal(healthy.action, "keep");

  // Protected roles (coordinator, Main Worker, Policer) are never cut even if over thresholds.
  for (const protectedWorker of [
    { name: "coordinator", role: "Kali Neon", startedAtMs: now - 9_999_999, lastProgressAtMs: now - 9_999_999, toolCallCount: 0 },
    { conversationId: "conv-main", name: "Main Worker", role: "Main Worker", startedAtMs: now - 9_999_999, lastProgressAtMs: now - 9_999_999, toolCallCount: 0 },
    { conversationId: "conv-policer", name: "policer", role: "Policer", startedAtMs: now - 9_999_999, lastProgressAtMs: now - 9_999_999, toolCallCount: 0 },
    { conversationId: "conv-auth-1", name: "auth-fixer", role: "Auth Token Fixer", isMainWorker: true, startedAtMs: now - 9_999_999, lastProgressAtMs: now - 9_999_999, toolCallCount: 0 },
    { conversationId: "conv-auth-2", name: "ssh-auditor", role: "Sidebar SSH Auditor", isPrimaryWorker: true, startedAtMs: now - 9_999_999, lastProgressAtMs: now - 9_999_999, toolCallCount: 0 },
    { conversationId: "conv-auth-3", name: "route-fixer", role: "Route Table Fixer", protected: true, startedAtMs: now - 9_999_999, lastProgressAtMs: now - 9_999_999, toolCallCount: 0 },
  ]) {
    const res = policer.evaluateWorker(protectedWorker, now, thresholds);
    assert.equal(res.action, "keep");
    assert.equal(res.protected, true);
  }

  const protectedById = policer.evaluateWorker(
    {
      conversationId: "conv-auth-by-id",
      name: "auth-token-fixer",
      role: "Auth Token Fixer",
      startedAtMs: now - 9_999_999,
      lastProgressAtMs: now - 9_999_999,
      toolCallCount: 0,
    },
    now,
    thresholds,
    { protectedIds: ["conv-auth-by-id"] }
  );
  assert.equal(protectedById.action, "keep");
  assert.equal(protectedById.protected, true);

  // 1. Stale progress
  const stale = policer.evaluateWorker(
    {
      conversationId: "conv-stale",
      name: "worker-stale",
      role: "Builder",
      state: "working",
      startedAtMs: now - 200_000,
      lastProgressAtMs: now - 150_000,
      toolCallCount: 2,
    },
    now,
    thresholds
  );
  assert.equal(stale.action, "cut");
  assert.equal(stale.trippedSignal, "stale_progress");
  assert.match(stale.reason, /conv-stale/);
  assert.match(stale.reason, /measured=150000ms/);
  assert.match(stale.reason, /threshold=120000ms/);

  // 2. No tool calls
  const noTools = policer.evaluateWorker(
    {
      conversationId: "conv-notools",
      name: "worker-notools",
      role: "Researcher",
      state: "working",
      startedAtMs: now - 75_000,
      lastProgressAtMs: now - 10_000,
      toolCallCount: 0,
    },
    now,
    thresholds
  );
  assert.equal(noTools.action, "cut");
  assert.equal(noTools.trippedSignal, "no_tool_calls");

  // 3. Repeated failing action
  const repeating = policer.evaluateWorker(
    {
      conversationId: "conv-repeat",
      name: "worker-repeat",
      role: "Tester",
      state: "working",
      startedAtMs: now - 30_000,
      lastProgressAtMs: now - 5_000,
      toolCallCount: 3,
      recentActions: [
        { tool: "run_command", command: "node --test", ok: false, error: "ENOENT" },
        { tool: "run_command", command: "node --test", ok: false, error: "ENOENT" },
        { tool: "run_command", command: "node --test", ok: false, error: "ENOENT" },
      ],
    },
    now,
    thresholds
  );
  assert.equal(repeating.action, "cut");
  assert.equal(repeating.trippedSignal, "repeated_failing_action");
  assert.equal(repeating.measured, 3);

  // 4. Retry loop
  const retrying = policer.evaluateWorker(
    {
      conversationId: "conv-retry",
      name: "worker-retry",
      role: "Deployer",
      state: "working",
      startedAtMs: now - 30_000,
      lastProgressAtMs: now - 5_000,
      toolCallCount: 4,
      retryCount: 4,
    },
    now,
    thresholds
  );
  assert.equal(retrying.action, "cut");
  assert.equal(retrying.trippedSignal, "retry_loop");

  // 5. Idle with unfinished task
  const idle = policer.evaluateWorker(
    {
      conversationId: "conv-idle",
      name: "worker-idle",
      role: "Patcher",
      state: "waiting",
      taskFinished: false,
      startedAtMs: now - 90_000,
      lastProgressAtMs: now - 50_000,
      toolCallCount: 2,
    },
    now,
    thresholds
  );
  assert.equal(idle.action, "cut");
  assert.equal(idle.trippedSignal, "idle_unfinished");

  // 6. Max elapsed without finishing
  const overtime = policer.evaluateWorker(
    {
      conversationId: "conv-overtime",
      name: "worker-overtime",
      role: "Auditor",
      state: "working",
      startedAtMs: now - 650_000,
      lastProgressAtMs: now - 10_000,
      toolCallCount: 12,
    },
    now,
    thresholds
  );
  assert.equal(overtime.action, "cut");
  assert.equal(overtime.trippedSignal, "max_elapsed");
});

test("runPolicerSweep cuts slow worker, appends pinned AGENT_MISTAKES.md entry, spawns bounded replacement, and feeds prevention rule into next worker brief", () => {
  const ws = makeTempWorkspace();
  const now = Date.UTC(2026, 11, 27, 7, 0, 0);
  try {
    const sweep = policer.runPolicerSweep(
      {
        nowMs: now,
        workspaceRoot: ws,
        workers: [
          {
            conversationId: "conv-main",
            name: "Main Worker",
            role: "Main Worker",
            state: "working",
            startedAtMs: now - 900_000,
            lastProgressAtMs: now - 500_000,
            toolCallCount: 0,
          },
          {
            conversationId: "conv-good",
            name: "worker-good",
            role: "Docs Fixer",
            state: "working",
            startedAtMs: now - 40_000,
            lastProgressAtMs: now - 5_000,
            toolCallCount: 3,
            brief: "Fix docs links.",
          },
          {
            conversationId: "conv-slow",
            name: "worker-slow",
            role: "Parser Fixer",
            taskType: "parser-fix",
            taskKey: "fix-parser",
            model: "Gemini Neon (Medium)",
            state: "working",
            startedAtMs: now - 300_000,
            lastProgressAtMs: now - 240_000,
            toolCallCount: 2,
            brief: "Fix the parser edge case in parser.js and run unit tests.",
            contextSummary: "Verified parser.js fails on empty input at line 42.",
          },
        ],
      },
      {
        limits: { maxReplacementsPerTask: 2, maxTotalLiveWorkers: 6 },
      }
    );

    assert.equal(sweep.cuts.length, 1);
    assert.equal(sweep.cuts[0].audit.workerId, "conv-slow");
    assert.equal(sweep.cuts[0].audit.signal, "stale_progress");
    assert.equal(sweep.cuts[0].cutCall.name, "manage_subagents");
    assert.deepEqual(sweep.cuts[0].cutCall.args, {
      Action: "kill",
      ConversationIds: ["conv-slow"],
    });

    // Ledger file exists at workspace root with all required pinned fields.
    const ledgerPath = path.join(ws, "AGENT_MISTAKES.md");
    assert.ok(fs.existsSync(ledgerPath), "AGENT_MISTAKES.md must be created at workspace root");
    const ledgerText = fs.readFileSync(ledgerPath, "utf8");
    assert.match(ledgerText, /## 2026-12-27 \| Policer cut worker-slow on stale_progress/);
    assert.match(ledgerText, /- Date: 2026-12-27/);
    assert.match(ledgerText, /- What went wrong: .*conv-slow/);
    assert.match(ledgerText, /- Symptom: stale_progress: measured 240000ms >= threshold 180000ms\./);
    assert.match(ledgerText, /- Root cause: /);
    assert.match(ledgerText, /- Fix or rule: /);
    assert.match(ledgerText, /- Prevention: /);
    assert.doesNotMatch(ledgerText, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);

    // Replacement was spawned for the same task with prevention rule and safe inherited context.
    assert.equal(sweep.replacements.length, 1);
    const replCall = sweep.replacements[0].call;
    assert.equal(replCall.name, "invoke_subagent");
    assert.equal(replCall.args.Role, "Parser Fixer (retry 1)");
    assert.ok(replCall.args.Prompt.includes("<prevention_rules>"));
    assert.ok(replCall.args.Prompt.includes("Keep every shell command bounded"));
    assert.ok(replCall.args.Prompt.includes("Inherited context from prior attempt:"));
    assert.ok(replCall.args.Prompt.includes("parser.js fails on empty input at line 42"));
    assert.ok(replCall.args.Prompt.includes("[policer-replace:conv-slow:attempt=1]"));

    // Next unrelated run reads AGENT_MISTAKES.md and injects the prevention rule into coordinator spawns and Main Worker context.
    const nextSpawnParts = personaMod.filterOutgoingPartsForCoordinator(
      [
        {
          functionCall: {
            name: "invoke_subagent",
            args: {
              TypeName: "self",
              Role: "Parser Fixer",
              Prompt: "Fix the next parser regression.",
            },
          },
        },
      ],
      true,
      { workspaceRoot: ws }
    );
    const nextPrompt = nextSpawnParts[0].functionCall.args.Prompt;
    assert.ok(nextPrompt.includes("<prevention_rules>"));
    assert.ok(nextPrompt.includes("Keep every shell command bounded"));

    const ctxBlock = personaMod.buildMainWorkerContextBlock({
      repos: [ws],
      goal: "Fix parser regression",
    });
    assert.ok(ctxBlock.includes("## Prevention rules from AGENT_MISTAKES.md"));
    assert.ok(ctxBlock.includes("Keep every shell command bounded"));
  } finally {
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("runPolicerSweep enforces replacement cap, live-worker cap, unsafe-context skip, and read-only ledger fallback", () => {
  const ws = makeTempWorkspace();
  const now = Date.UTC(2026, 11, 27, 8, 0, 0);
  try {
    // Make workspace read-only to test graceful ledger write failure.
    fs.chmodSync(ws, 0o555);
    const roSweep = policer.runPolicerSweep(
      {
        nowMs: now,
        workspaceRoot: ws,
        workers: [
          {
            name: "swarm-slow",
            spawnMechanism: "swarm",
            role: "Swarm Worker",
            taskKey: "swarm-task",
            state: "working",
            startedAtMs: now - 300_000,
            lastProgressAtMs: now - 250_000,
            toolCallCount: 1,
            brief: "Run swarm check.",
            contextSummary: "Fatal error: stack trace dump that must not be inherited",
          },
        ],
      },
      { limits: { maxReplacementsPerTask: 2, maxTotalLiveWorkers: 6 } }
    );

    assert.equal(roSweep.cuts.length, 1);
    assert.equal(roSweep.cuts[0].cutCall.name, "swarm");
    assert.deepEqual(roSweep.cuts[0].cutCall.args, { action: "kill", name: "swarm-slow" });
    assert.equal(roSweep.ledgerWarnings.length, 1);
    assert.match(roSweep.ledgerWarnings[0], /Could not write AGENT_MISTAKES\.md/);
    assert.equal(roSweep.replacements.length, 1, "policer must keep working even when ledger is read-only");
    assert.equal(roSweep.replacements[0].call.name, "swarm");
    assert.equal(roSweep.replacements[0].call.args.action, "add");
    assert.ok(roSweep.replacements[0].call.args.brief.includes("<prevention_rules>"));
    assert.ok(
      !roSweep.replacements[0].call.args.brief.includes("Inherited context from prior attempt:"),
      "unsafe error dump context must not be inherited"
    );

    // Cap enforcement: task already at maxReplacementsPerTask=2 cannot respawn again.
    const cappedSweep = policer.runPolicerSweep(
      {
        nowMs: now,
        workspaceRoot: "",
        replacementCountsByTask: { "capped-task": 2 },
        workers: [
          {
            conversationId: "conv-capped",
            name: "worker-capped",
            taskKey: "capped-task",
            state: "working",
            startedAtMs: now - 300_000,
            lastProgressAtMs: now - 250_000,
            toolCallCount: 1,
            brief: "Capped task.",
          },
        ],
      },
      { writeLedger: false, limits: { maxReplacementsPerTask: 2, maxTotalLiveWorkers: 6 } }
    );
    assert.equal(cappedSweep.cuts.length, 1);
    assert.equal(cappedSweep.replacements.length, 0);
    assert.equal(cappedSweep.skippedReplacements.length, 1);
    assert.equal(cappedSweep.skippedReplacements[0].reason, "max_replacements_per_task_reached");

    // Live-worker cap enforcement: when liveWorkerCount is still at max after cut, skip replacement.
    const liveCapSweep = policer.runPolicerSweep(
      {
        nowMs: now,
        workspaceRoot: "",
        activeLiveWorkerCount: 7,
        workers: [
          {
            conversationId: "conv-livecap",
            name: "worker-livecap",
            taskKey: "livecap-task",
            state: "working",
            startedAtMs: now - 300_000,
            lastProgressAtMs: now - 250_000,
            toolCallCount: 1,
            brief: "Live cap task.",
          },
        ],
      },
      { writeLedger: false, limits: { maxReplacementsPerTask: 2, maxTotalLiveWorkers: 6 } }
    );
    assert.equal(liveCapSweep.cuts.length, 1);
    assert.equal(liveCapSweep.replacements.length, 0);
    assert.equal(liveCapSweep.skippedReplacements[0].reason, "max_total_live_workers_reached");
  } finally {
    try {
      fs.chmodSync(ws, 0o755);
    } catch {}
    fs.rmSync(ws, { recursive: true, force: true });
  }
});

test("KALI_NEON_ORCHESTRATOR_ADDENDUM documents policer role without breaking coordinator invariants", () => {
  assert.ok(personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM.includes("Policer subagent (always active)"));
  assert.ok(personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM.includes("AGENT_MISTAKES.md"));
  assert.ok(!personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM.includes("manage_subagents"));
  assert.doesNotMatch(
    personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM,
    /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/
  );
});
