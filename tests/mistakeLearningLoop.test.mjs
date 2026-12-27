import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import {
  buildManagedLearnedRulesBlock,
  getEfficiencyPaths,
  parseEfficiencyLedger,
  readEfficiencyState,
  rollbackPromptBlock,
} from "../core/efficiency-ledger.mjs";
import {
  detectInefficienciesInTranscript,
  parseTranscriptJsonl,
} from "../core/efficiency-detectors.mjs";
import { runBugAuditor } from "../core/efficiency-overseer.mjs";
import { getUnifiedSystemStatus, runUnifiedSetup } from "../core/unified-setup.mjs";
import { getBudgetStatus } from "../core/usage-budget.mjs";
import { createIsolatedTestProfile } from "../core/test-profile-isolation.mjs";

function seedMistakeTranscript(brainDir, convId = "conv-mistake-1") {
  const logsDir = path.join(brainDir, convId, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const events = [
    {
      step_index: 1,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-27T20:00:00Z",
      tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/target.js" } }],
    },
    {
      step_index: 2,
      source: "MODEL",
      type: "GENERIC",
      status: "DONE",
      created_at: "2026-12-27T20:00:01Z",
      content: "export const value = 1;",
    },
    {
      step_index: 3,
      source: "MODEL",
      type: "PLANNER_RESPONSE",
      status: "DONE",
      created_at: "2026-12-27T20:00:05Z",
      tool_calls: [{ name: "read_file", args: { Path: "c:/repo/src/target.js" } }],
    },
    {
      step_index: 4,
      source: "MODEL",
      type: "GENERIC",
      status: "ERROR",
      exit_code: 1,
      created_at: "2026-12-27T20:00:06Z",
      content: "TypeError: Cannot read properties of undefined (reading 'target')",
    },
  ];
  const filePath = path.join(logsDir, "transcript.jsonl");
  fs.writeFileSync(filePath, `${events.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
  return filePath;
}

test("mistake-learning loop closes: detect -> record -> derive rule -> prompt write-back -> detector stops tripping", () => {
  const sb = createIsolatedTestProfile("mistake-loop-close");
  try {
    const brainDir = path.join(sb.configDir, "ref-brain");
    const transcriptPath = seedMistakeTranscript(brainDir, "conv-loop-1");
    const effPaths = getEfficiencyPaths(sb.configDir);

    // Seed an initial prompt block so rollback snapshot exists
    fs.mkdirSync(sb.configDir, { recursive: true });
    fs.writeFileSync(effPaths.promptPath, "<!-- baseline -->\n", "utf8");

    // 1. First audit run observes both a runtime error (bug) and redundant_file_reread
    const first = runBugAuditor({
      configDir: sb.configDir,
      brainDir,
      planContext: "Pro",
      planScopedRules: true,
      autoAcceptMistakeRules: true,
      dryRun: false,
    });
    assert.equal(first.ok, true);
    assert.equal(first.scopedOut, false);
    assert.ok(first.findings.some((f) => f.category === "bug"), "must detect runtime error bug");
    assert.ok(
      first.findings.some((f) => f.category === "redundant_file_reread"),
      "must detect redundant_file_reread mistake in transcript"
    );
    assert.ok(first.newLedgerEntries >= 2, "must record both mistakes in EFFICIENCY.md");
    assert.ok(first.promptWriteBack && first.promptWriteBack.ok, "must write accepted rules into learned-rules-prompt.md");

    // 2. Verify ledger has evidence, root cause, and plan context
    const ledgerEntries = parseEfficiencyLedger(fs.readFileSync(effPaths.ledgerPath, "utf8"));
    assert.ok(ledgerEntries.some((e) => e.category === "bug" && e.planContext === "Pro"));
    assert.ok(ledgerEntries.some((e) => e.category === "redundant_file_reread" && e.planContext === "Pro"));

    // 3. Verify derived rule text landed in learned-rules-prompt.md
    const promptText = fs.readFileSync(effPaths.promptPath, "utf8");
    assert.ok(promptText.includes("Validate module imports, null guards, and schema contracts"));
    assert.ok(promptText.includes("Never re-read a file path already read in the current session"));

    // 4. Re-running auditor on the SAME transcript under plan Pro must NOT trip on covered patterns
    const secondPro = runBugAuditor({
      configDir: sb.configDir,
      brainDir,
      planContext: "Pro",
      dryRun: true,
    });
    assert.equal(secondPro.ok, true);
    assert.equal(
      secondPro.findings.some((f) => f.category === "bug"),
      false,
      "same bug transcript must stop tripping once rule is in effect for Pro"
    );
    assert.equal(
      secondPro.findings.some((f) => f.category === "redundant_file_reread"),
      false,
      "same reread transcript must stop tripping once rule is in effect for Pro"
    );
    assert.ok(secondPro.suppressedByRulesCount >= 1, "auditor must report rule-suppressed count");

    // 5. Direct detector call wired with activeRules from state stops tripping under Pro
    const events = parseTranscriptJsonl(transcriptPath);
    const effState = readEfficiencyState(sb.configDir);
    const proFindings = detectInefficienciesInTranscript(events, {
      agentId: "conv-loop-1",
      activeRules: effState.rules,
      planContext: "Pro",
    });
    assert.equal(
      proFindings.some((f) => f.category === "redundant_file_reread"),
      false,
      "detectInefficienciesInTranscript must honor activeRules under matching plan"
    );

    // 6. Plan-awareness: Pro-scoped rule must NOT blindly apply under Ultra
    const ultraFindings = detectInefficienciesInTranscript(events, {
      agentId: "conv-loop-1",
      activeRules: effState.rules,
      planContext: "Ultra",
    });
    assert.equal(
      ultraFindings.some((f) => f.category === "redundant_file_reread"),
      true,
      "Pro-scoped rule must NOT suppress detector under Ultra plan"
    );
    const ultraPromptBlock = buildManagedLearnedRulesBlock(effState.rules, { currentPlan: "Ultra" });
    assert.equal(
      ultraPromptBlock.text.includes("Never re-read a file path already read in the current session"),
      false,
      "Pro-scoped rule must NOT be injected into Ultra prompt block"
    );

    // 7. Rollback restores the pre-write prompt block snapshot
    const rb = rollbackPromptBlock(sb.configDir);
    assert.equal(rb.ok, true);
    assert.equal(fs.readFileSync(effPaths.promptPath, "utf8").trim(), "<!-- baseline -->");
  } finally {
    sb.cleanup();
  }
});

test("unified setup brings up the whole system in one call with zero extra commands and status exposes auditor state", () => {
  const sb = createIsolatedTestProfile("one-cmd-bringup");
  try {
    const installed = [];
    const sched = {
      exists: (name) => installed.includes(name),
      installOverseer: (o) => {
        installed.push("AgenticPatchesOverseer");
        return { installed: true, dryRun: Boolean(o.dryRun), taskName: "AgenticPatchesOverseer" };
      },
      installAuditor: (o) => {
        installed.push("AgenticPatchesBugAuditor");
        return { installed: true, dryRun: Boolean(o.dryRun), taskName: "AgenticPatchesBugAuditor" };
      },
      uninstallOverseer: () => ({ uninstalled: true }),
      uninstallAuditor: () => ({ uninstalled: true }),
    };

    const setup = runUnifiedSetup({
      configDir: sb.configDir,
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "missing-app-storage.json"),
    });
    assert.equal(setup.ok, true);
    assert.equal(setup.transcriptScope.mode, "scoped_out");
    assert.equal(setup.ledger.created, true);
    assert.equal(setup.budget.created, true);
    assert.equal(setup.promptBlock.ok, true);
    assert.deepEqual(installed.sort(), ["AgenticPatchesBugAuditor", "AgenticPatchesOverseer"]);

    const status = getUnifiedSystemStatus({
      configDir: sb.configDir,
      skipOsQuery: true,
      appStoragePath: path.join(sb.configDir, "missing-app-storage.json"),
    });
    assert.equal(status.unifiedSetupApplied, true);
    assert.equal(status.transcriptScope.mode, "scoped_out");
    assert.equal(status.ledger.exists, true);
    assert.equal(status.promptBlock.exists, true);
    assert.equal(typeof status.tasks.auditor.lastFindingsCount, "number");
    assert.equal(typeof status.tasks.auditor.lastSuppressedCount, "number");
    assert.equal(typeof status.tasks.auditor.trackedFingerprints, "number");
  } finally {
    sb.cleanup();
  }
});

test("budget status preserves undetected plan for a named account without inheriting Ultra", () => {
  const sb = createIsolatedTestProfile("budget-no-ultra-inherit");
  try {
    fs.mkdirSync(sb.configDir, { recursive: true });
    fs.writeFileSync(
      path.join(sb.configDir, "config.json"),
      JSON.stringify({
        accountPlans: {
          "master@example.com": "Ultra",
          default: "Ultra",
        },
      }),
      "utf8"
    );
    const appStoragePath = path.join(sb.configDir, "ref-app-storage.json");
    fs.writeFileSync(
      appStoragePath,
      JSON.stringify({ "agy.onboarding.lastLoginUsername": "throwaway@example.com" }),
      "utf8"
    );

    const budget = getBudgetStatus({
      configDir: sb.configDir,
      email: "throwaway@example.com",
      appStoragePath,
      plan: "undetected",
    });
    assert.equal(budget.plan.plan, "undetected");
    assert.equal(budget.savingsIntensity, "aggressive");
    assert.equal(budget.budget.ceiling.windowTokens, 500000);
  } finally {
    sb.cleanup();
  }
});
