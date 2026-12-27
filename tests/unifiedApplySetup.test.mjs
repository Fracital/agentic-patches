import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

import {
  getUnifiedSetupManifestPath,
  getUnifiedSystemStatus,
  rollbackUnifiedSetup,
  runUnifiedSetup,
} from "../core/unified-setup.mjs";
import {
  AUDITOR_TASK_NAME,
  OVERSEER_TASK_NAME,
} from "../core/efficiency-overseer.mjs";
import {
  getEfficiencyPaths,
  readEfficiencyLedger,
  readEfficiencyState,
  SEEDED_USER_PREFERENCES,
} from "../core/efficiency-ledger.mjs";
import { getPlanBudgetStatePath } from "../core/plan-detector.mjs";
import { createIsolatedTestProfile } from "../core/test-profile-isolation.mjs";

const require = createRequire(import.meta.url);
const planBudgetRuntime = require("../patches/antigravity/planBudgetRuntime.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "bin", "agentic-patches.mjs");

function makeMockScheduler() {
  const registered = new Map();
  let installCalls = 0;
  let uninstallCalls = 0;
  return {
    registered,
    get installCalls() { return installCalls; },
    get uninstallCalls() { return uninstallCalls; },
    exists: (name) => registered.has(name),
    installOverseer: (opts) => {
      installCalls += 1;
      if (!opts.dryRun) registered.set(OVERSEER_TASK_NAME, { ...opts });
      return { installed: true, dryRun: Boolean(opts.dryRun), taskName: OVERSEER_TASK_NAME };
    },
    installAuditor: (opts) => {
      installCalls += 1;
      if (!opts.dryRun) registered.set(AUDITOR_TASK_NAME, { ...opts });
      return { installed: true, dryRun: Boolean(opts.dryRun), taskName: AUDITOR_TASK_NAME };
    },
    uninstallOverseer: (opts) => {
      uninstallCalls += 1;
      if (!opts.dryRun) registered.delete(OVERSEER_TASK_NAME);
      return { uninstalled: true, dryRun: Boolean(opts.dryRun), taskName: OVERSEER_TASK_NAME };
    },
    uninstallAuditor: (opts) => {
      uninstallCalls += 1;
      if (!opts.dryRun) registered.delete(AUDITOR_TASK_NAME);
      return { uninstalled: true, dryRun: Boolean(opts.dryRun), taskName: AUDITOR_TASK_NAME };
    },
  };
}

test("unified apply: sets up preferences, ledger, plan-budget state, learned-rules prompt, and both tasks under mocked scheduler", () => {
  const sb = createIsolatedTestProfile("unified-apply-basic");
  try {
    fs.writeFileSync(
      path.join(sb.configDir, "config.json"),
      JSON.stringify({ accountPlans: { "u@example.com": "Ultra" } }),
      "utf8"
    );
    const sched = makeMockScheduler();
    const res = runUnifiedSetup({
      configDir: sb.configDir,
      email: "u@example.com",
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });

    assert.equal(res.ok, true);
    assert.equal(res.dryRun, false);
    assert.equal(res.plan.plan, "Ultra");
    assert.equal(res.plan.confidence, 1);
    assert.equal(res.plan.savingsIntensity, "minimal");
    assert.equal(res.seed.totalSeededCatalog, 8);
    assert.equal(sched.registered.has(OVERSEER_TASK_NAME), true);
    assert.equal(sched.registered.has(AUDITOR_TASK_NAME), true);
    assert.equal(sched.installCalls, 2);

    const effPaths = getEfficiencyPaths(sb.configDir);
    assert.equal(fs.existsSync(effPaths.ledgerPath), true);
    assert.equal(fs.existsSync(effPaths.promptPath), true);
    assert.equal(fs.existsSync(getPlanBudgetStatePath(sb.configDir)), true);
    assert.equal(fs.existsSync(getUnifiedSetupManifestPath(sb.configDir)), true);

    const ledgerEntries = readEfficiencyLedger(sb.configDir);
    assert.equal(ledgerEntries.length, SEEDED_USER_PREFERENCES.length);

    // Unified status shows everything in one call
    const st = getUnifiedSystemStatus({
      configDir: sb.configDir,
      email: "u@example.com",
      skipOsQuery: true,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });
    assert.equal(st.plan.plan, "Ultra");
    assert.equal(st.plan.confidence, 1);
    assert.equal(st.budget.savingsIntensity, "minimal");
    assert.equal(st.preferences.seededCount, 8);
    assert.equal(st.promptBlock.exists, true);
    assert.equal(st.ledger.totalEntries, 8);
    assert.equal(st.unifiedSetupApplied, true);
  } finally {
    sb.cleanup();
  }
});

test("unified apply: strictly idempotent across two consecutive runs", () => {
  const sb = createIsolatedTestProfile("unified-apply-idempotent");
  try {
    fs.writeFileSync(
      path.join(sb.configDir, "config.json"),
      JSON.stringify({ accountPlans: { "u@example.com": "Pro" } }),
      "utf8"
    );
    const sched = makeMockScheduler();
    const first = runUnifiedSetup({
      configDir: sb.configDir,
      email: "u@example.com",
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });
    const effPaths = getEfficiencyPaths(sb.configDir);
    const promptAfterFirst = fs.readFileSync(effPaths.promptPath, "utf8");
    const ledgerAfterFirst = fs.readFileSync(effPaths.ledgerPath, "utf8");
    const manifestAfterFirst = fs.readFileSync(getUnifiedSetupManifestPath(sb.configDir), "utf8");
    const stateAfterFirst = readEfficiencyState(sb.configDir);

    const second = runUnifiedSetup({
      configDir: sb.configDir,
      email: "u@example.com",
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });

    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    assert.equal(sched.installCalls, 2, "second apply must NOT re-register existing tasks");
    assert.equal(second.tasks.overseer.alreadyInstalled, true);
    assert.equal(second.tasks.auditor.alreadyInstalled, true);
    assert.equal(second.seed.seededCount, 0, "second apply must seed 0 duplicate preferences");
    assert.equal(second.promptBlock.unchanged, true, "second apply must leave prompt block unchanged");
    assert.equal(fs.readFileSync(effPaths.promptPath, "utf8"), promptAfterFirst);
    assert.equal(fs.readFileSync(effPaths.ledgerPath, "utf8"), ledgerAfterFirst);
    assert.equal(fs.readFileSync(getUnifiedSetupManifestPath(sb.configDir), "utf8"), manifestAfterFirst);
    const stateAfterSecond = readEfficiencyState(sb.configDir);
    assert.equal(stateAfterSecond.preferences.length, stateAfterFirst.preferences.length);
    assert.equal(stateAfterSecond.rules.length, stateAfterFirst.rules.length);
    assert.equal(stateAfterSecond.snapshots.length, stateAfterFirst.snapshots.length);
  } finally {
    sb.cleanup();
  }
});

test("unified apply --dry-run: reports full action plan and mutates nothing", () => {
  const sb = createIsolatedTestProfile("unified-apply-dry-run");
  try {
    const sched = makeMockScheduler();
    const res = runUnifiedSetup({
      configDir: sb.configDir,
      dryRun: true,
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });
    assert.equal(res.ok, true);
    assert.equal(res.dryRun, true);
    assert.ok(res.actions.length >= 4);
    assert.equal(sched.installCalls, 2); // called with dryRun:true
    assert.equal(sched.registered.size, 0, "dry-run must register 0 tasks");
    const effPaths = getEfficiencyPaths(sb.configDir);
    assert.equal(fs.existsSync(effPaths.ledgerPath), false);
    assert.equal(fs.existsSync(effPaths.promptPath), false);
    assert.equal(fs.existsSync(effPaths.statePath), false);
    assert.equal(fs.existsSync(getPlanBudgetStatePath(sb.configDir)), false);
    assert.equal(fs.existsSync(getUnifiedSetupManifestPath(sb.configDir)), false);
  } finally {
    sb.cleanup();
  }
});

test("unified apply --rollback: restores exact prior state and is a safe no-op when never applied", () => {
  const sb = createIsolatedTestProfile("unified-apply-rollback");
  try {
    const sched = makeMockScheduler();

    // 1. No-op when apply never ran
    const noopRes = rollbackUnifiedSetup({ configDir: sb.configDir, scheduler: sched });
    assert.equal(noopRes.ok, true);
    assert.equal(noopRes.noop, true);

    // 2. Apply with a pre-existing learned-rules-prompt.md so rollback must restore it exactly
    const effPaths = getEfficiencyPaths(sb.configDir);
    fs.mkdirSync(effPaths.configDir, { recursive: true });
    const priorPrompt = "<!-- PRIOR -->\n- keep me\n";
    fs.writeFileSync(effPaths.promptPath, priorPrompt, "utf8");

    runUnifiedSetup({
      configDir: sb.configDir,
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });
    assert.equal(sched.registered.size, 2);
    assert.equal(fs.existsSync(effPaths.ledgerPath), true);
    assert.equal(fs.existsSync(getPlanBudgetStatePath(sb.configDir)), true);
    assert.notEqual(fs.readFileSync(effPaths.promptPath, "utf8"), priorPrompt);

    // 3. Rollback reverses everything exactly
    const rb = rollbackUnifiedSetup({ configDir: sb.configDir, scheduler: sched });
    assert.equal(rb.ok, true);
    assert.equal(rb.noop, false);
    assert.equal(sched.registered.size, 0, "both tasks must be removed");
    assert.equal(rb.promptAction, "restored_from_snapshot");
    assert.equal(fs.readFileSync(effPaths.promptPath, "utf8"), priorPrompt);
    assert.equal(fs.existsSync(effPaths.ledgerPath), false);
    assert.equal(fs.existsSync(getPlanBudgetStatePath(sb.configDir)), false);
    assert.equal(fs.existsSync(getUnifiedSetupManifestPath(sb.configDir)), false);
    assert.equal(rb.removedPreferencesCount, 8);
  } finally {
    sb.cleanup();
  }
});

test("unified apply: respects excludedInstalls by skipping scheduled tasks", () => {
  const sb = createIsolatedTestProfile("unified-apply-excluded");
  try {
    const sched = makeMockScheduler();
    const res = runUnifiedSetup({
      configDir: sb.configDir,
      excludedSkip: true,
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "no-app-storage.json"),
    });
    assert.equal(res.ok, true);
    assert.equal(sched.registered.size, 0, "must not register scheduled tasks when excluded");
    assert.ok(res.skipped.some((s) => s.reason === "excluded_install_refused"));
  } finally {
    sb.cleanup();
  }
});

test("first-run bootstrap: idempotent self-healing inside configDir only", () => {
  const sb = createIsolatedTestProfile("unified-bootstrap");
  try {
    fs.writeFileSync(
      path.join(sb.configDir, "config.json"),
      JSON.stringify({ accountPlans: { "b@example.com": "Pro" } }),
      "utf8"
    );
    const pbPath = path.join(sb.configDir, "plan-budget-state.json");
    assert.equal(fs.existsSync(pbPath), false);

    const first = planBudgetRuntime.ensureFirstRunBootstrap({
      configDir: sb.configDir,
      email: "b@example.com",
    });
    assert.equal(first.ok, true);
    assert.equal(first.createdBudgetState, true);
    assert.equal(fs.existsSync(pbPath), true);
    const parsed = JSON.parse(fs.readFileSync(pbPath, "utf8"));
    assert.equal(parsed.detectedPlan.plan, "Pro");

    const second = planBudgetRuntime.ensureFirstRunBootstrap({
      configDir: sb.configDir,
      email: "b@example.com",
    });
    assert.equal(second.ok, true);
    assert.equal(second.createdBudgetState, false);
  } finally {
    sb.cleanup();
  }
});

test("CLI: apply --dry-run and setup --dry-run work offline without mutating state", () => {
  const sb = createIsolatedTestProfile("unified-cli-dry");
  try {
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, "setup", "--dry-run", "--antigravity-only", "--skip-mcp", "--config-dir", sb.configDir, "--app-storage", path.join(sb.configDir, "none.json")],
      { env: { ...process.env, ...sb.env }, encoding: "utf8" }
    );
    assert.equal(res.status, 0, res.stderr);
    const parsed = JSON.parse(res.stdout);
    assert.equal(parsed.dryRun, true);
    assert.equal(parsed.unifiedSetup.dryRun, true);
    assert.equal(fs.existsSync(getUnifiedSetupManifestPath(sb.configDir)), false);
  } finally {
    sb.cleanup();
  }
});
