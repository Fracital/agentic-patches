import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { writeJsonAtomic } from "./config.mjs";
import { getConfigDir } from "./platform.mjs";
import {
  applyAcceptedRulesToPrompt,
  getEfficiencyPaths,
  getEfficiencyStatus,
  readEfficiencyState,
  rollbackPromptBlock,
  SEEDED_USER_PREFERENCES,
  seedDefaultUserPreferences,
  SUMMARY_END_MARKER,
  SUMMARY_START_MARKER,
  writeEfficiencyState,
} from "./efficiency-ledger.mjs";
import {
  AUDITOR_TASK_NAME,
  getAuditorPaths,
  getAuditorStatus,
  getOverseerPaths,
  getOverseerStatus,
  installAuditorService,
  installOverseerService,
  OVERSEER_TASK_NAME,
  resolveTranscriptScope,
  uninstallAuditorService,
  uninstallOverseerService,
} from "./efficiency-overseer.mjs";
import {
  detectPlan,
  getDefaultAppStoragePath,
  getPlanBudgetStatePath,
  readPlanBudgetState,
} from "./plan-detector.mjs";
import {
  getBudgetStatus,
  getPlanBudgetProfile,
} from "./usage-budget.mjs";

export const UNIFIED_SETUP_MANIFEST_FILENAME = "unified-setup-manifest.json";

export function getUnifiedSetupManifestPath(configDir = getConfigDir()) {
  return path.join(path.resolve(configDir), UNIFIED_SETUP_MANIFEST_FILENAME);
}

function readJsonSafe(filePath, fallback = null) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function defaultTaskExists(taskName, platform = process.platform) {
  if (platform === "win32") {
    try {
      execFileSync("schtasks.exe", ["/Query", "/TN", taskName], { stdio: "ignore", timeout: 5_000 });
      return true;
    } catch {
      return false;
    }
  }
  return false;
}

function ensureEfficiencyLedgerFile(configDir, preferences, { dryRun = false } = {}) {
  const paths = getEfficiencyPaths(configDir);
  if (fs.existsSync(paths.ledgerPath)) {
    return { created: false, ledgerPath: paths.ledgerPath };
  }
  if (dryRun) {
    return { created: true, dryRun: true, ledgerPath: paths.ledgerPath };
  }
  const nowIso = new Date().toISOString();
  const prefLines = (preferences || SEEDED_USER_PREFERENCES).map((p) => {
    const rule = p.rule || p.distilledPreference || "";
    const prov = p.provenance || "repo_seed";
    return [
      `## ${nowIso} | user_preference | standing-preference (${p.id})`,
      `- Timestamp: ${nowIso}`,
      `- Agent ID: ${p.id}`,
      `- Agent Name: standing-preference`,
      `- Category: user_preference`,
      `- Plan context: any`,
      `- Symptom: Standing user preference seeded by unified apply.`,
      `- Evidence: ${prov}`,
      `- Root cause: Repo-verified operator invariant.`,
      `- Rule: ${rule}`,
      `- Folded into prompt: yes`,
      "",
    ].join("\n");
  });
  const count = (preferences || SEEDED_USER_PREFERENCES).length;
  const content = [
    "# EFFICIENCY.md - Agent Efficiency & Self-Improvement Ledger",
    "",
    SUMMARY_START_MARKER,
    "## Summary",
    `- Last updated: ${nowIso}`,
    `- Total entries: ${count}`,
    `- Folded into system prompt: ${count}`,
    "- Counts by category:",
    `  - user_preference: ${count}`,
    "- Top recurring patterns:",
    `  - (1x) ${count} standing user preferences seeded from repo history`,
    SUMMARY_END_MARKER,
    "",
    "## Entries",
    "",
    prefLines.join("\n"),
  ].join("\n");
  fs.mkdirSync(paths.configDir, { recursive: true });
  const tmpPath = `${paths.ledgerPath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, content, "utf8");
  fs.renameSync(tmpPath, paths.ledgerPath);
  return { created: true, ledgerPath: paths.ledgerPath };
}

function initializePlanBudgetState(configDir, detectedPlan, { dryRun = false } = {}) {
  const filePath = getPlanBudgetStatePath(configDir);
  const existing = readPlanBudgetState(configDir);
  const existed = fs.existsSync(filePath);
  const profile = getPlanBudgetProfile(detectedPlan?.plan || "undetected");
  const nextState = {
    ...existing,
    initializedByUnifiedSetup: true,
    initializedAt: existing.initializedAt || new Date().toISOString(),
    detectedPlan: {
      plan: detectedPlan?.plan || "undetected",
      confidence: detectedPlan?.confidence ?? 0,
      source: detectedPlan?.source || "none",
      account: detectedPlan?.account || null,
      savingsIntensity: profile.savingsIntensity,
    },
    budgetOverrides: existing.budgetOverrides || {},
  };
  if (existed) {
    // Idempotent: preserve existing spend, overrides, and timestamps without duplicating.
    return {
      ok: true,
      created: false,
      unchanged: true,
      path: filePath,
      plan: nextState.detectedPlan.plan,
      savingsIntensity: profile.savingsIntensity,
    };
  }
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      created: true,
      path: filePath,
      plan: nextState.detectedPlan.plan,
      savingsIntensity: profile.savingsIntensity,
    };
  }
  writeJsonAtomic(filePath, nextState, 0o600);
  return {
    ok: true,
    created: true,
    unchanged: false,
    path: filePath,
    plan: nextState.detectedPlan.plan,
    savingsIntensity: profile.savingsIntensity,
  };
}

/**
 * Unified one-command setup executed by `agentic-patches apply` (and `setup` / `init` / `apply-patches.cmd`).
 *
 * Guarantees:
 * - Idempotent: running twice produces identical end state with zero duplicate tasks/entries/rules/blocks.
 * - Dry-run safe: `--dry-run` reports every planned action and mutates NOTHING.
 * - Respects excludedInstalls: skips task installation when targeting an excluded install without override.
 * - Never writes to the shared antigravity-patch directory.
 * - Records an exact pre-apply manifest so `apply --rollback` can reverse everything precisely.
 */
export function runUnifiedSetup(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const stateDir = opts.stateDir || null;
  const platform = opts.platform || process.platform;
  const dryRun = Boolean(opts.dryRun);
  const skipTasks = Boolean(opts.skipTasks);
  const excludedSkip = Boolean(opts.excludedSkip);
  const targetInstalls = Array.isArray(opts.targetInstalls) ? opts.targetInstalls : [];
  const manifestPath = getUnifiedSetupManifestPath(configDir);
  const effPaths = getEfficiencyPaths(configDir);
  const pbPath = getPlanBudgetStatePath(configDir);
  const scheduler = opts.scheduler || {
    exists: (name) => defaultTaskExists(name, platform),
    installOverseer: (o) => installOverseerService(o),
    installAuditor: (o) => installAuditorService(o),
    uninstallOverseer: (o) => uninstallOverseerService(o),
    uninstallAuditor: (o) => uninstallAuditorService(o),
  };

  const actions = [];
  const skipped = [];

  // Detect plan for the target account (read-only)
  const appStoragePath = opts.appStoragePath || getDefaultAppStoragePath();
  const detectedPlan = detectPlan({
    configDir,
    stateDir,
    email: opts.email || null,
    appStoragePath,
  });
  const profile = getPlanBudgetProfile(detectedPlan.plan);
  actions.push(`detect_plan:${detectedPlan.plan}(confidence=${detectedPlan.confidence},account=${detectedPlan.account || "none"},intensity=${profile.savingsIntensity})`);

  // Snapshot pre-apply state ONLY on first run so repeated applies preserve rollback baseline
  const existingManifest = readJsonSafe(manifestPath, null);
  const hadPromptBlock = fs.existsSync(effPaths.promptPath);
  const hadLedgerFile = fs.existsSync(effPaths.ledgerPath);
  const hadPlanBudgetState = fs.existsSync(pbPath);
  const priorEffState = readEfficiencyState(configDir);
  const priorPrefIds = new Set((priorEffState.preferences || []).map((p) => p.id));

  // 0. Ensure safe default transcriptScope in config.json (never overwrites explicit scope)
  const configPath = path.join(configDir, "config.json");
  const existingCfg = readJsonSafe(configPath, null);
  const hasExplicitScope = Boolean(
    existingCfg &&
      typeof existingCfg === "object" &&
      existingCfg.transcriptScope &&
      typeof existingCfg.transcriptScope === "object"
  );
  if (!hasExplicitScope && !dryRun) {
    const nextCfg = {
      ...(existingCfg && typeof existingCfg === "object" ? existingCfg : {}),
      transcriptScope: { mode: "scoped_out", brainDir: null },
    };
    writeJsonAtomic(configPath, nextCfg, 0o600);
  }
  const transcriptScope = resolveTranscriptScope({ configDir });
  actions.push(
    hasExplicitScope
      ? `transcript_scope_preserved:${transcriptScope.mode}`
      : `${dryRun ? "would_set_transcript_scope" : "set_transcript_scope"}:${transcriptScope.mode}`
  );

  // 1. Seed efficiency ledger with 8 standing user preferences (idempotent)
  const seedRes = seedDefaultUserPreferences(configDir, { dryRun });
  actions.push(`seed_preferences:${seedRes.seededCount}_new_${seedRes.totalSeededCatalog}_total`);
  const ledgerRes = ensureEfficiencyLedgerFile(configDir, SEEDED_USER_PREFERENCES, { dryRun });
  if (ledgerRes.created) {
    actions.push(`create_ledger:${effPaths.ledgerPath}`);
  } else {
    actions.push(`ledger_exists:${effPaths.ledgerPath}`);
  }

  // 2. Initialize plan-budget-state.json from detected plan (idempotent; preserves existing spend/overrides)
  const budgetRes = initializePlanBudgetState(configDir, detectedPlan, { dryRun });
  actions.push(
    budgetRes.created
      ? `init_plan_budget:${budgetRes.path}(plan=${budgetRes.plan})`
      : `plan_budget_exists:${budgetRes.path}(plan=${budgetRes.plan})`
  );

  // 3. Wire learned-rules prompt block (only write when missing or content changed -> no snapshot spam)
  const previewBlock = applyAcceptedRulesToPrompt(configDir, {
    dryRun: true,
    currentPlan: detectedPlan.plan !== "undetected" ? detectedPlan.plan : undefined,
  });
  const existingPromptText = hadPromptBlock ? fs.readFileSync(effPaths.promptPath, "utf8") : null;
  const promptNeedsWrite = !hadPromptBlock || existingPromptText.trim() !== String(previewBlock.text || "").trim();
  let promptRes;
  if (promptNeedsWrite) {
    promptRes = applyAcceptedRulesToPrompt(configDir, {
      dryRun,
      currentPlan: detectedPlan.plan !== "undetected" ? detectedPlan.plan : undefined,
    });
    actions.push(`write_learned_rules_prompt:${effPaths.promptPath}(rules=${promptRes.appliedCount})`);
  } else {
    promptRes = {
      ok: true,
      dryRun,
      unchanged: true,
      promptPath: effPaths.promptPath,
      appliedCount: previewBlock.appliedCount,
      snapshotPath: null,
    };
    actions.push(`learned_rules_prompt_unchanged:${effPaths.promptPath}`);
  }

  // 4. Register AgenticPatchesOverseer and AgenticPatchesBugAuditor scheduled tasks (idempotent by exact name)
  const taskResults = { overseer: null, auditor: null };
  if (skipTasks) {
    skipped.push({ step: "scheduled_tasks", reason: "skip_tasks_flag" });
  } else if (excludedSkip) {
    skipped.push({ step: "scheduled_tasks", reason: "excluded_install_refused" });
  } else {
    const overseerExists = Boolean(scheduler.exists(OVERSEER_TASK_NAME));
    if (overseerExists) {
      taskResults.overseer = {
        installed: true,
        alreadyInstalled: true,
        dryRun,
        taskName: OVERSEER_TASK_NAME,
      };
      actions.push(`task_already_present:${OVERSEER_TASK_NAME}`);
    } else {
      taskResults.overseer = scheduler.installOverseer({
        configDir,
        platform,
        dryRun,
        scheduleMinutes: Number(opts.overseerMinutes) || 5,
      });
      actions.push(`${dryRun ? "would_install_task" : "install_task"}:${OVERSEER_TASK_NAME}(every_${Number(opts.overseerMinutes) || 5}m)`);
    }

    const auditorExists = Boolean(scheduler.exists(AUDITOR_TASK_NAME));
    if (auditorExists) {
      taskResults.auditor = {
        installed: true,
        alreadyInstalled: true,
        dryRun,
        taskName: AUDITOR_TASK_NAME,
      };
      actions.push(`task_already_present:${AUDITOR_TASK_NAME}`);
    } else {
      taskResults.auditor = scheduler.installAuditor({
        configDir,
        platform,
        dryRun,
        scheduleMinutes: Number(opts.auditorMinutes) || 15,
      });
      actions.push(`${dryRun ? "would_install_task" : "install_task"}:${AUDITOR_TASK_NAME}(every_${Number(opts.auditorMinutes) || 15}m)`);
    }
  }

  // Persist rollback manifest ONLY if not dry-run and not already recorded
  if (!dryRun && !existingManifest) {
    const newlyInstalledTasks = [];
    if (taskResults.overseer?.installed && !taskResults.overseer?.alreadyInstalled) {
      newlyInstalledTasks.push(OVERSEER_TASK_NAME);
    }
    if (taskResults.auditor?.installed && !taskResults.auditor?.alreadyInstalled) {
      newlyInstalledTasks.push(AUDITOR_TASK_NAME);
    }
    const newlySeededPrefIds = SEEDED_USER_PREFERENCES.map((p) => p.id).filter((id) => !priorPrefIds.has(id));
    writeJsonAtomic(
      manifestPath,
      {
        version: 1,
        createdAt: new Date().toISOString(),
        configDir,
        targetInstalls,
        hadPromptBlock,
        promptSnapshotPath: promptRes.snapshotPath || null,
        hadLedgerFile,
        hadPlanBudgetState,
        newlySeededPrefIds,
        installedTasks: newlyInstalledTasks,
      },
      0o600
    );
  }

  return {
    ok: true,
    dryRun,
    configDir,
    manifestPath,
    plan: {
      plan: detectedPlan.plan,
      confidence: detectedPlan.confidence,
      source: detectedPlan.source,
      account: detectedPlan.account || null,
      savingsIntensity: profile.savingsIntensity,
    },
    seed: seedRes,
    ledger: ledgerRes,
    budget: budgetRes,
    promptBlock: promptRes,
    transcriptScope,
    tasks: taskResults,
    actions,
    skipped,
    undoCommand: "node bin/agentic-patches.mjs apply --rollback",
  };
}

/**
 * Exact rollback for `runUnifiedSetup`.
 * Safe no-op if apply never ran (no manifest present).
 */
export function rollbackUnifiedSetup(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const platform = opts.platform || process.platform;
  const dryRun = Boolean(opts.dryRun);
  const manifestPath = getUnifiedSetupManifestPath(configDir);
  const manifest = readJsonSafe(manifestPath, null);
  const effPaths = getEfficiencyPaths(configDir);
  const pbPath = getPlanBudgetStatePath(configDir);
  const scheduler = opts.scheduler || {
    exists: (name) => defaultTaskExists(name, platform),
    uninstallOverseer: (o) => uninstallOverseerService(o),
    uninstallAuditor: (o) => uninstallAuditorService(o),
  };

  if (!manifest) {
    return {
      ok: true,
      noop: true,
      dryRun,
      configDir,
      message: "Nothing to roll back (unified setup manifest not found).",
      removedTasks: [],
      removedFiles: [],
    };
  }

  const removedTasks = [];
  const removedFiles = [];

  // 1. Remove Scheduled Tasks registered by apply
  const tasksToRemove = Array.isArray(manifest.installedTasks) ? manifest.installedTasks : [];
  if (tasksToRemove.includes(OVERSEER_TASK_NAME)) {
    scheduler.uninstallOverseer({ configDir, platform, dryRun });
    removedTasks.push(OVERSEER_TASK_NAME);
  }
  if (tasksToRemove.includes(AUDITOR_TASK_NAME)) {
    scheduler.uninstallAuditor({ configDir, platform, dryRun });
    removedTasks.push(AUDITOR_TASK_NAME);
  }

  // 2. Restore or remove learned-rules prompt block using existing snapshot/rollback machinery
  let promptAction = "none";
  if (manifest.hadPromptBlock) {
    if (manifest.promptSnapshotPath && fs.existsSync(manifest.promptSnapshotPath)) {
      rollbackPromptBlock(configDir, { snapshotPath: manifest.promptSnapshotPath, dryRun });
      promptAction = "restored_from_snapshot";
    } else {
      const rb = rollbackPromptBlock(configDir, { dryRun });
      promptAction = rb.ok ? "restored_from_latest_snapshot" : "no_snapshot_found";
    }
  } else if (fs.existsSync(effPaths.promptPath)) {
    if (!dryRun) fs.unlinkSync(effPaths.promptPath);
    removedFiles.push(effPaths.promptPath);
    promptAction = "removed";
  }

  // 3. Remove seeded preferences & corresponding rules added by apply
  const seededToRemove = new Set(Array.isArray(manifest.newlySeededPrefIds) ? manifest.newlySeededPrefIds : []);
  let removedPreferencesCount = 0;
  if (seededToRemove.size > 0 && fs.existsSync(effPaths.statePath)) {
    const state = readEfficiencyState(configDir);
    const beforePrefs = state.preferences.length;
    state.preferences = state.preferences.filter((p) => !seededToRemove.has(p.id));
    state.rules = state.rules.filter((r) => !seededToRemove.has(r.id));
    removedPreferencesCount = beforePrefs - state.preferences.length;
    if (!dryRun) {
      writeEfficiencyState(configDir, state);
    }
  }

  // 4. Remove EFFICIENCY.md if apply created it
  if (!manifest.hadLedgerFile && fs.existsSync(effPaths.ledgerPath)) {
    if (!dryRun) fs.unlinkSync(effPaths.ledgerPath);
    removedFiles.push(effPaths.ledgerPath);
  }

  // 5. Remove plan-budget-state.json if apply created it
  if (!manifest.hadPlanBudgetState && fs.existsSync(pbPath)) {
    if (!dryRun) fs.unlinkSync(pbPath);
    removedFiles.push(pbPath);
  }

  // 6. Remove launcher VBS files if tasks were removed
  if (!dryRun) {
    for (const p of [getOverseerPaths(configDir).launcherVbsPath, getAuditorPaths(configDir).launcherVbsPath]) {
      if (fs.existsSync(p) && removedTasks.length > 0) {
        try {
          fs.unlinkSync(p);
          removedFiles.push(p);
        } catch {}
      }
    }
    if (fs.existsSync(manifestPath)) {
      fs.unlinkSync(manifestPath);
      removedFiles.push(manifestPath);
    }
  }

  return {
    ok: true,
    noop: false,
    dryRun,
    configDir,
    promptAction,
    removedPreferencesCount,
    removedTasks,
    removedFiles,
  };
}

/**
 * Single unified status view combining plan, budget, savings intensity, 8 seeded preferences,
 * learned-rules block state, both Scheduled Tasks, and ledger summary.
 */
export function getUnifiedSystemStatus(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const stateDir = opts.stateDir || null;
  const appStoragePath = opts.appStoragePath || getDefaultAppStoragePath();
  const eff = getEfficiencyStatus({ configDir });
  const plan = detectPlan({
    configDir,
    stateDir,
    email: opts.email || null,
    appStoragePath,
  });
  const budget = getBudgetStatus({
    configDir,
    stateDir,
    email: opts.email || null,
    appStoragePath,
    plan: plan.plan !== "undetected" ? plan.plan : undefined,
  });
  const overseer = getOverseerStatus({ configDir, skipOsQuery: Boolean(opts.skipOsQuery) });
  const auditor = getAuditorStatus({ configDir, skipOsQuery: Boolean(opts.skipOsQuery) });
  const transcriptScope = resolveTranscriptScope({ configDir });
  const effState = readEfficiencyState(configDir);
  const seededPreferences = (effState.preferences || []).filter((p) => p.source === "repo_seed");
  const manifestExists = fs.existsSync(getUnifiedSetupManifestPath(configDir));

  return {
    configDir,
    unifiedSetupApplied: manifestExists,
    plan: {
      plan: plan.plan,
      confidence: plan.confidence,
      source: plan.source,
      account: plan.account || null,
      inferred: Boolean(plan.inferred),
    },
    budget: {
      savingsIntensity: budget.savingsIntensity || getPlanBudgetProfile(plan.plan).savingsIntensity,
      degradationLevel: budget.degradation?.level || "normal",
      ceilingTokens: budget.budget?.ceiling?.windowTokens ?? 0,
      spendTokens: budget.budget?.spend?.weightedTokens ?? 0,
      headroomTokens: budget.budget?.headroom?.tokens ?? 0,
      ceilingRequests: budget.budget?.ceiling?.windowRequests ?? 0,
    },
    preferences: {
      seededCount: seededPreferences.length,
      totalCount: eff.preferencesCount,
      ids: seededPreferences.map((p) => p.id),
    },
    promptBlock: {
      exists: eff.promptBlockExists,
      path: eff.paths.promptPath,
      activeRulesCount: eff.activeRulesCount,
      ruleCap: eff.ruleCap,
      lastWriteBackAt: eff.lastPromptWriteBackAt,
    },
    transcriptScope,
    tasks: {
      overseer: {
        name: overseer.taskName,
        installed: overseer.serviceInstalled,
        running: overseer.running,
        lastScanAt: overseer.lastScanAt,
      },
      auditor: {
        name: auditor.taskName,
        installed: auditor.serviceInstalled,
        running: auditor.running,
        lastAuditAt: auditor.lastAuditAt,
        lastFindingsCount: auditor.lastFindingsCount,
        lastSuppressedCount: auditor.lastSuppressedCount,
        trackedFingerprints: auditor.trackedFingerprints,
        lastPromptWriteBackAt: auditor.lastPromptWriteBackAt,
      },
    },
    ledger: {
      path: eff.paths.ledgerPath,
      exists: fs.existsSync(eff.paths.ledgerPath),
      totalEntries: eff.ledgerEntryCount,
      countsByCategory: eff.countsByCategory,
    },
  };
}
