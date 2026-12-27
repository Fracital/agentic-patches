#!/usr/bin/env node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { getConfigFilePath, loadConfig, writeJsonAtomic } from "../core/config.mjs";
import { getAntigravityPatchDir, getConfigDir, getDataDir, getPlatform } from "../core/platform.mjs";
import { getPromptSyncStatus, splitMarkdownSections, syncPrompts } from "../core/prompt-sync.mjs";
import { auditStickers, ensureSticker, loadManifest, syncAllStickers } from "../core/stickers.mjs";
import { checkForUpdates, updateFromGitHub } from "../core/updater.mjs";
import {
  getGuardServiceStatus,
  installGuardService,
  runGuardDaemon,
  uninstallGuardService,
} from "../core/update-guard.mjs";
import {
  appendEfficiencyEntry,
  applyAcceptedRulesToPrompt,
  applyConfidenceDecay,
  disableRule,
  getEfficiencyStatus,
  proposeRuleFromEntry,
  readEfficiencyState,
  recordUserCorrection,
  rejectRule,
  rollbackPromptBlock,
  seedDefaultUserPreferences,
} from "../core/efficiency-ledger.mjs";
import {
  computeAgentScorecard,
  detectInefficienciesInTranscript,
  parseTranscriptJsonl,
  replaySessionAgainstRules,
} from "../core/efficiency-detectors.mjs";
import {
  buildLiveSwarmRoster,
  getAuditorStatus,
  getOverseerStatus,
  installAuditorService,
  installOverseerService,
  resolveTranscriptScope,
  runBugAuditor,
  runOverseerScan,
  setTranscriptScope,
  uninstallAuditorService,
  uninstallOverseerService,
} from "../core/efficiency-overseer.mjs";
import {
  clearPlanOverride,
  detectPlan,
  getDefaultAppStoragePath,
  getPlanStatus,
  setPlanOverride,
} from "../core/plan-detector.mjs";
import {
  buildTailoredWorkflow,
  getBudgetStatus,
  PLAN_BUDGET_PROFILES,
  resetBudgetUsage,
  setBudgetLimits,
} from "../core/usage-budget.mjs";
import {
  getUnifiedSystemStatus,
  rollbackUnifiedSetup,
  runUnifiedSetup,
} from "../core/unified-setup.mjs";
import { runAgyAccount } from "../patches/antigravity/agy-account.mjs";
import { runAgyAgents } from "../patches/antigravity/agy-agents.mjs";
import { applyAntigravityPatches, getAntigravityStatus, restoreAntigravityPatches } from "../patches/antigravity/index.mjs";
import { applyClaudePatches, getClaudeStatus, inspectClaudeDesktopDisplay, restoreClaudePatches } from "../patches/claude/index.mjs";
import { applyOpenCodePatches, getOpenCodeStatus, restoreOpenCodePatches } from "../patches/opencode/index.mjs";
import { runClaudeAccount } from "../patches/claude/claude-account.mjs";
import { runBridgeCli } from "../patches/host-desktop-mcp/bridge.mjs";
import { registerHostDesktopMcp } from "../patches/host-desktop-mcp/index.mjs";
import { runDiagBridgeCli } from "../patches/host-diag-mcp/bridge.mjs";
import {
  getHostDiagBridgeServiceStatus,
  installHostDiagBridgeService,
  registerHostDiagMcp,
  uninstallHostDiagBridgeService,
} from "../patches/host-diag-mcp/index.mjs";
import { registerElectronChatMcp } from "../patches/electron-chat-mcp/index.mjs";
import { getVibeosConnectorConfig, registerVibeosMcp } from "../patches/vibeos-mcp/index.mjs";
import { createHttpServer as createVibeosHttpServer, fetchToolCatalogue as fetchVibeosToolCatalogue } from "../patches/vibeos-mcp/server.mjs";

function printHelp() {
  console.log(`agentic-patches - Cross-platform patch manager for Antigravity, Claude and OpenCode

Usage:
  agentic-patches status [--json]
  agentic-patches apply [--dry-run] [--rollback] [--live-only] [--antigravity-only|--claude-only|--opencode-only] [--skip-ls] [--skip-mcp] [--skip-tasks] [--config-dir <dir>] [--install <dir>] [--exclude-install <dir>] [--force-include-excluded] [--patch-dir <path>] [--isolated-patch-dir|--shared-patch-dir]
  agentic-patches setup|init [same flags as apply]
  agentic-patches restore [--antigravity-only|--claude-only|--opencode-only]
  agentic-patches update [--check] [--force] [--antigravity-only] [--skip-mcp] [--install <dir>] [--isolated-patch-dir]
  agentic-patches guard <run|once|status|install-service|uninstall-service> [--install <dir>] [--isolated-patch-dir] [--skip-mcp] [--close-policy polite|wait|defer] [--poll-ms 5000] [--patch-check-ms 1800000] [--no-auto-update] [--no-relaunch]
  agentic-patches efficiency <status|report|detect|propose|apply|reject|disable|rollback|seed|replay|preferences|decay> [--plan <name>] [--dry-run] [--json]
  agentic-patches overseer <scan|dry-run|spawn|status|scope|roster|install-service|uninstall-service> [--brain-dir <dir>] [--scope <shared|scoped_out>] [--clear] [--plan <name>] [--budget] [--dry-run] [--json]
  agentic-patches auditor <run|spawn|status|scope|install-service|uninstall-service> [--brain-dir <dir>] [--scope <shared|scoped_out>] [--clear] [--dry-run] [--json] [--run-tests]
  agentic-patches plan <detect|status|set|clear> [plan] [--email <addr>] [--app-storage <path>] [--dry-run] [--json]
  agentic-patches budget <status|set|limits|workflow|reset> [--plan <name>] [--window-tokens <n>] [--window-requests <n>] [--window-ms <n>] [--dry-run] [--json]
  agentic-patches mods [status|off|on|enable <id>|disable <id>]

  agentic-patches sticker list
  agentic-patches sticker get <id|emoji|gif> [--out <path>]
  agentic-patches sticker sync [--mirror-legacy]
  agentic-patches sticker audit [--fix]

  agentic-patches prompt status [--json]
  agentic-patches prompt diff
  agentic-patches prompt sync [--from claude|antigravity|auto] [--dry-run]

  agentic-patches accounts status
  agentic-patches accounts setup --remote <host> [--user <user>] [--port <port>] [--sync-claude]
  agentic-patches accounts setup --local
  agentic-patches accounts sync
  agentic-patches accounts add [name]
  agentic-patches accounts remove <name>
  agentic-patches accounts save <name>

  agentic-patches agy-account <status|list|switch|usage|auto-switch> ...
  agentic-patches agy-agents <list|get|whoami|send> ...
  agentic-patches claude-account <status|list|add|remove|switch|usage|sync> ...
  agentic-patches host-desktop <bridge|register> [--port 17420] [--tunnel <host>]
  agentic-patches host-diag <bridge|register|install-service|uninstall-service|status> [--port 17421] [--tunnel <host>] [--notify-conv <convId>]
  agentic-patches vibeos-mcp <register|serve|connector|status> [--host 127.0.0.1] [--port 8799] [--public-url <url>]
`);
}

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return null;
}

async function cmdStatus(argv) {
  const asJson = argv.includes("--json");
  const configDir = getFlagValue(argv, "--config-dir") || getConfigDir();
  const appStoragePath = getFlagValue(argv, "--app-storage") || getDefaultAppStoragePath();
  const email = getFlagValue(argv, "--email") || null;
  const cfg = loadConfig();
  const antigravity = getAntigravityStatus();
  const claude = getClaudeStatus();
  const claudeDisplay = inspectClaudeDesktopDisplay();
  const opencode = getOpenCodeStatus();
  const prompt = getPromptSyncStatus();
  const stickers = await auditStickers({ fix: false });
  const system = getUnifiedSystemStatus({ configDir, appStoragePath, email });

  const payload = {
    platform: getPlatform(),
    configDir,
    dataDir: getDataDir(),
    antigravity,
    claude,
    claudeDisplay,
    opencode,
    prompt,
    stickers: {
      checked: stickers.checked,
      valid: stickers.valid,
      mismatchedCount: stickers.mismatched.length,
      clean: stickers.clean,
    },
    system,
    repo: cfg.repo,
  };

  if (asJson) {
    console.log(JSON.stringify(payload, null, 2));
    return 0;
  }

  console.log(`Platform: ${payload.platform} | Repo: ${cfg.repo}`);
  console.log(`Antigravity patch dir: ${antigravity.patchDir}`);
  for (const inst of antigravity.installations) {
    console.log(
      `  ASAR: ${inst.asarPath} (${inst.asar.patched ? "patched" : "unpatched"}, orig=${inst.asar.hasOrigBackup})`
    );
    console.log(`  LS:   ${inst.languageServer?.lsPath || "none"} (${inst.languageServer?.status || "unknown"})`);
  }
  if (antigravity.installations.length === 0) {
    console.log("  No Antigravity installation found on standard paths.");
  }
  console.log(
    `Plan: ${system.plan.plan} (confidence=${system.plan.confidence}, source=${system.plan.source}, account=${system.plan.account || "none"})`
  );
  console.log(
    `Budget: intensity=${system.budget.savingsIntensity}, level=${system.budget.degradationLevel}, ceiling=${system.budget.ceilingTokens} tok, spend=${system.budget.spendTokens} tok, headroom=${system.budget.headroomTokens} tok`
  );
  console.log(
    `Preferences: ${system.preferences.seededCount} seeded (${system.preferences.totalCount} total) | Prompt block: ${system.promptBlock.exists ? "present" : "missing"} (${system.promptBlock.activeRulesCount}/${system.promptBlock.ruleCap} active rules)`
  );
  console.log(
    `Tasks: ${system.tasks.overseer.name}=${system.tasks.overseer.installed ? "installed" : "missing"}, ${system.tasks.auditor.name}=${system.tasks.auditor.installed ? "installed" : "missing"}`
  );
  console.log(
    `Auditor: lastAudit=${system.tasks.auditor.lastAuditAt || "never"}, findings=${system.tasks.auditor.lastFindingsCount ?? 0}, suppressedByRules=${system.tasks.auditor.lastSuppressedCount ?? 0}, fingerprints=${system.tasks.auditor.trackedFingerprints ?? 0}`
  );
  if (system.transcriptScope) {
    const ts = system.transcriptScope;
    console.log(
      `Transcript scope: ${ts.mode} (dir=${ts.brainDir || "none"}, shared=${ts.isSharedBrainDir}, source=${ts.source})`
    );
    if (ts.scopedOut && ts.message) {
      console.log(`  ${ts.message}`);
    }
  }
  console.log(
    `Ledger: ${system.ledger.path} (${system.ledger.exists ? "present" : "missing"}, ${system.ledger.totalEntries} entries)`
  );
  console.log(
    `Claude Code: root=${claude.claudeRootExists}, prompt-editor=${claude.promptEditorInstalled ? "installed" : "missing"}, enabled=${claude.promptEditorEnabled}`
  );
  for (const inst of claude.desktopInstallations || []) {
    console.log(
      `  Claude Desktop ASAR: ${inst.asarPath} (${inst.asar.patched ? "patched" : "unpatched"}, bak=${inst.asar.hasBackup})`
    );
  }
  if (claudeDisplay.status === "cross-display-singleton") {
    const elsewhere = claudeDisplay.windows.filter((window) => window.display !== claudeDisplay.targetDisplay);
    const displayLabels = [...new Set(elsewhere.map((window) => window.display))].join(", ");
    console.log(
      `  Claude Desktop window is on ${displayLabels}, not ${claudeDisplay.targetDisplay}; launching here activates that other display.`
    );
  }
  for (const inst of opencode.desktopInstallations || []) {
    console.log(`  OpenCode Desktop ASAR: ${inst.asarPath} (gui=${inst.guiSupported ? "supported" : "unavailable"})`);
  }
  console.log(`OpenCode Desktop plugin: ${opencode.installed ? "installed" : "not installed"}`);
  console.log(
    `Prompt sync: inSync=${prompt.inSync}, newer=${prompt.newer} (claude=${prompt.claude.exists}, antigravity=${prompt.antigravity.exists})`
  );
  console.log(
    `Stickers: checked=${stickers.checked}, valid=${stickers.valid}, mismatched=${stickers.mismatched.length}`
  );
  return 0;
}

function getFlagValues(argv, flag) {
  const out = [];
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === flag && i + 1 < argv.length) {
      for (const part of String(argv[i + 1] || "").split(",")) {
        const trimmed = part.trim();
        if (trimmed) out.push(trimmed);
      }
      i += 1;
    }
  }
  return out;
}

async function cmdApply(argv) {
  const dryRun = argv.includes("--dry-run");
  const rollback = argv.includes("--rollback");
  const liveOnly = argv.includes("--live-only");
  const agyOnly = argv.includes("--antigravity-only");
  const claudeOnly = argv.includes("--claude-only");
  const opencodeOnly = argv.includes("--opencode-only");
  const skipLs = argv.includes("--skip-ls");
  const skipMcp = argv.includes("--skip-mcp");
  const skipTasks = argv.includes("--skip-tasks");
  const skipSetup = argv.includes("--skip-setup");
  const asJson = argv.includes("--json");
  const configDir = getFlagValue(argv, "--config-dir") || getConfigDir();
  const appStoragePath = getFlagValue(argv, "--app-storage") || getDefaultAppStoragePath();
  const email = getFlagValue(argv, "--email") || null;
  const includeInstalls = getFlagValues(argv, "--install");
  const excludeInstalls = getFlagValues(argv, "--exclude-install");
  const forceIncludeExcluded = argv.includes("--force-include-excluded");
  const patchDir = getFlagValue(argv, "--patch-dir") || undefined;
  const isolatedPatchDir = argv.includes("--isolated-patch-dir");
  const sharedPatchDir = argv.includes("--shared-patch-dir");
  if ([agyOnly, claudeOnly, opencodeOnly].filter(Boolean).length > 1) {
    throw new Error("Choose only one of --antigravity-only, --claude-only or --opencode-only");
  }

  if (rollback) {
    const rb = rollbackUnifiedSetup({ configDir, dryRun });
    if (asJson) {
      console.log(JSON.stringify({ ok: rb.ok, rollback: rb }, null, 2));
    } else {
      console.log(`Rollback complete (noop=${Boolean(rb.noop)}, dryRun=${dryRun})`);
      console.log(`  Removed tasks: ${rb.removedTasks?.join(", ") || "none"}`);
      console.log(`  Prompt action: ${rb.promptAction || "none"}`);
      console.log(`  Removed preferences: ${rb.removedPreferencesCount || 0}`);
      console.log(`  Removed files: ${rb.removedFiles?.join(", ") || "none"}`);
    }
    return 0;
  }

  const results = {};
  if (dryRun) {
    const setupPreview = skipSetup
      ? { skipped: true, reason: "skip_setup_flag" }
      : runUnifiedSetup({
          configDir,
          appStoragePath,
          email,
          dryRun: true,
          skipTasks,
          targetInstalls: includeInstalls,
        });
    results.dryRun = true;
    results.patchesPlanned = {
      antigravity: !claudeOnly && !opencodeOnly,
      claude: !agyOnly && !opencodeOnly,
      opencode: !agyOnly && !claudeOnly,
      mcp: !opencodeOnly && !skipMcp,
      liveOnly,
      skipLs,
      skipMcp,
      includeInstalls,
      excludeInstalls,
      forceIncludeExcluded,
      isolatedPatchDir,
      sharedPatchDir,
      patchDir: patchDir || null,
    };
    results.unifiedSetup = setupPreview;
    console.log(JSON.stringify(results, null, 2));
    return 0;
  }

  if (!claudeOnly && !opencodeOnly) {
    results.antigravity = applyAntigravityPatches({
      liveOnly,
      skipLs,
      skipMcp,
      includeInstalls,
      excludeInstalls,
      forceIncludeExcluded,
      patchDir,
      isolatedPatchDir,
      sharedPatchDir,
    });
  }
  if (!agyOnly && !opencodeOnly) {
    results.claude = applyClaudePatches({ liveOnly });
  }
  if (!agyOnly && !claudeOnly) {
    try {
      results.opencode = applyOpenCodePatches();
    } catch (err) {
      if (opencodeOnly) throw err;
      results.opencode = {
        applied: false,
        supported: false,
        skipped: true,
        error: String(err?.message || err),
      };
    }
  }
  if (!claudeOnly && !opencodeOnly) {
    try {
      const effectiveStickerPatchDir =
        results.antigravity?.runtime?.patchDir || (patchDir ? path.resolve(patchDir) : getAntigravityPatchDir());
      const stickerDir = path.join(effectiveStickerPatchDir, "stickers");
      const stickersJsonPath = path.join(stickerDir, "stickers.json");
      fs.mkdirSync(stickerDir, { recursive: true });
      const manifest = loadManifest();
      const flatMap = {};
      let missingCount = 0;
      for (const item of Object.values(manifest.stickers || {})) {
        flatMap[String(item.id)] = { emoji: item.emoji, gif: item.gif, url: item.url, sha256: item.sha256 };
        if (!fs.existsSync(path.join(stickerDir, item.gif))) missingCount += 1;
      }
      fs.writeFileSync(stickersJsonPath, `${JSON.stringify(flatMap, null, 2)}\n`);
      if (missingCount > 0 && !liveOnly) {
        await syncAllStickers({ mirrorDirs: [stickerDir], writeStickersJsonTo: stickersJsonPath });
      }
      results.stickers = { dir: stickerDir, manifestPath: stickersJsonPath, missingAfter: missingCount === 0 ? 0 : "synced" };
    } catch (err) {
      results.stickers = { error: String(err?.message || err) };
    }
  }
  if (!opencodeOnly && !skipMcp) {
    results.hostDesktopMcp = registerHostDesktopMcp({ includeClaude: !agyOnly });
    results.hostDiagMcp = registerHostDiagMcp({ includeClaude: !agyOnly });
    try {
      results.hostDiagMcp.service = installHostDiagBridgeService();
    } catch (err) {
      results.hostDiagMcp.service = {
        installed: false,
        error: String(err?.message || err),
      };
    }
    results.electronChatMcp = registerElectronChatMcp({ includeClaude: !agyOnly });
    results.vibeosMcp = registerVibeosMcp({ includeClaude: !agyOnly });
  }
  const cfg = loadConfig();
  if (cfg.promptSync?.syncOnApply && !agyOnly && !claudeOnly && !opencodeOnly) {
    results.prompt = syncPrompts({ from: cfg.promptSync.mode || "auto" });
  }
  if (!skipSetup && !claudeOnly && !opencodeOnly) {
    const targetedList = results.antigravity?.installations || [];
    const allExcluded =
      targetedList.length > 0 && targetedList.every((inst) => inst.skipped && /excluded/i.test(String(inst.reason || "")));
    results.unifiedSetup = runUnifiedSetup({
      configDir,
      appStoragePath,
      email,
      dryRun: false,
      skipTasks,
      excludedSkip: allExcluded && !forceIncludeExcluded,
      targetInstalls: includeInstalls,
    });
  }
  console.log(JSON.stringify(results, null, 2));
  return 0;
}

async function cmdRestore(argv) {
  const agyOnly = argv.includes("--antigravity-only");
  const claudeOnly = argv.includes("--claude-only");
  const opencodeOnly = argv.includes("--opencode-only");
  if ([agyOnly, claudeOnly, opencodeOnly].filter(Boolean).length > 1) {
    throw new Error("Choose only one patch target");
  }
  const results = {};
  if (!claudeOnly && !opencodeOnly) {
    results.antigravity = restoreAntigravityPatches();
  }
  if (!agyOnly && !opencodeOnly) {
    results.claude = restoreClaudePatches();
  }
  if (!agyOnly && !claudeOnly) {
    results.opencode = restoreOpenCodePatches();
  }
  console.log(JSON.stringify(results, null, 2));
  return 0;
}

const KNOWN_MOD_IDS = [
  "accountSwitcher",
  "neonModelLock",
  "darcyIdentity",
  "customTheme",
  "snowEffect",
  "onboardingBypass",
  "instantSettings",
  "multiMonitor",
  "browserTabBar",
  "tabAutocomplete",
  "personaMod",
  "modelFallback",
  "orchestratorQuotaFallback",
  "tokenmaxxing",
  "voiceAgent",
  "clarifyingQuestions",
];

/** Read and edit the mod switches. With every mod off, Antigravity starts as stock after a restart. */
async function cmdMods(argv) {
  const file = getConfigFilePath();
  let cfg = {};
  try {
    cfg = JSON.parse(fs.readFileSync(file, "utf8")) || {};
  } catch {}
  const mods = { ...(cfg.mods && typeof cfg.mods === "object" ? cfg.mods : {}) };
  const sub = argv[0] || "status";
  const id = argv[1];
  const needId = () => {
    if (!KNOWN_MOD_IDS.includes(id)) {
      throw new Error(`Unknown mod "${id || ""}". Known: ${KNOWN_MOD_IDS.join(", ")}`);
    }
  };
  if (sub === "off") {
    for (const k of KNOWN_MOD_IDS) mods[k] = false;
  } else if (sub === "on") {
    for (const k of KNOWN_MOD_IDS) mods[k] = true;
    delete cfg.patchesEnabled;
  } else if (sub === "enable") {
    needId();
    mods[id] = true;
  } else if (sub === "disable") {
    needId();
    mods[id] = false;
  } else if (sub !== "status") {
    throw new Error(`Unknown mods subcommand: ${sub}`);
  }
  if (sub !== "status") {
    cfg.mods = mods;
    writeJsonAtomic(file, cfg, 0o600);
  }
  const allOff = KNOWN_MOD_IDS.every((k) => mods[k] === false) || cfg.patchesEnabled === false;
  for (const k of KNOWN_MOD_IDS) console.log(`${mods[k] === false ? "off" : "on "}  ${k}`);
  console.log(
    allOff
      ? "\nPatches stand down at the next Antigravity restart (stock proxy, auth, model list)."
      : "\nPatches stay active. Turn every mod off to run Antigravity as stock."
  );
  return 0;
}

async function cmdUpdate(argv) {
  if (argv.includes("--check")) {
    const check = await checkForUpdates({ useGitRemote: true });
    console.log(JSON.stringify(check, null, 2));
    return 0;
  }
  // Route through the unified guard cycle so Half (A) Update Interceptor and Half (B) Patch
  // Auto-Updater share one lockfile/mutex, clean-tree guard, isolated patch dir, and --skip-mcp.
  const installName = getFlagValue(argv, "--install") || "antigravity";
  const closePolicy = getFlagValue(argv, "--close-policy") || "polite";
  const res = await runGuardDaemon({
    installName,
    closePolicy,
    autoUpdate: true,
    forcePatchCheck: true,
    forceRepatch: argv.includes("--force"),
    relaunch: !argv.includes("--no-relaunch"),
    skipLs: argv.includes("--skip-ls"),
    once: true,
  });
  console.log(JSON.stringify(res, null, 2));
  if (!res.started || res.result?.action === "failed") {
    return 1;
  }
  return 0;
}

async function cmdGuard(argv) {
  const sub = argv[0] || "status";
  const rest = argv.slice(1);
  const installName = getFlagValue(rest, "--install") || "antigravity";
  const closePolicy = getFlagValue(rest, "--close-policy") || "polite";
  const pollRaw = getFlagValue(rest, "--poll-ms");
  const patchCheckRaw = getFlagValue(rest, "--patch-check-ms");
  const pollIntervalMs = pollRaw ? Number(pollRaw) : undefined;
  const patchCheckIntervalMs = patchCheckRaw ? Number(patchCheckRaw) : undefined;
  const autoUpdate = !rest.includes("--no-auto-update");
  const relaunch = !rest.includes("--no-relaunch");
  const forceClose = rest.includes("--force-close");
  const forcePatchCheck = rest.includes("--check-patches-now");
  const forceRepatch = rest.includes("--force-repatch");
  const skipLs = rest.includes("--skip-ls");
  const dryRun = rest.includes("--dry-run");

  if (sub === "status") {
    console.log(JSON.stringify(getGuardServiceStatus(), null, 2));
    return 0;
  }
  if (sub === "install-service") {
    console.log(
      JSON.stringify(
        installGuardService({
          installName,
          closePolicy,
          pollIntervalMs,
          patchCheckIntervalMs,
          autoUpdate,
          relaunch,
          dryRun,
        }),
        null,
        2
      )
    );
    return 0;
  }
  if (sub === "uninstall-service") {
    console.log(JSON.stringify(uninstallGuardService({ dryRun }), null, 2));
    return 0;
  }
  if (sub === "once" || sub === "run") {
    const once = sub === "once" || rest.includes("--once");
    const alwaysRelaunch = rest.includes("--relaunch");
    const res = await runGuardDaemon({
      installName,
      closePolicy,
      pollIntervalMs,
      patchCheckIntervalMs,
      autoUpdate,
      relaunch,
      alwaysRelaunch,
      forceClose,
      forcePatchCheck,
      forceRepatch,
      skipLs,
      dryRun,
      once,
    });
    console.log(JSON.stringify(res, null, 2));
    if (!once && res.started) {
      await new Promise(() => {});
    }
    return res.started ? 0 : 1;
  }
  throw new Error(`Unknown guard subcommand: ${sub}`);
}

async function cmdSticker(argv) {
  const sub = argv[0] || "list";
  const manifest = loadManifest();
  if (sub === "list") {
    for (const s of Object.values(manifest.stickers)) {
      console.log(`${String(s.id).padStart(2, " ")}  ${s.emoji}  ${s.gif}  ${s.sha256.slice(0, 12)}`);
    }
    return 0;
  }
  if (sub === "get") {
    const id = argv[1];
    if (!id) throw new Error("Usage: agentic-patches sticker get <id|emoji|gif> [--out <path>]");
    const outPath = getFlagValue(argv, "--out");
    const res = await ensureSticker(id, { outPath });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === "sync") {
    const mirrorDirs = [path.join(getAntigravityPatchDir(), "stickers")];
    if (argv.includes("--mirror-legacy") && fs.existsSync(path.join(process.env.HOME || "", "NekoWaifu-gif"))) {
      mirrorDirs.push(path.join(process.env.HOME || "", "NekoWaifu-gif"));
    }
    const items = await syncAllStickers({ mirrorDirs });
    console.log(JSON.stringify({ synced: items.length, mirrorDirs }, null, 2));
    return 0;
  }
  if (sub === "audit") {
    const fix = argv.includes("--fix");
    const report = await auditStickers({ fix });
    console.log(JSON.stringify(report, null, 2));
    return report.clean ? 0 : 2;
  }
  throw new Error(`Unknown sticker subcommand: ${sub}`);
}

async function cmdPrompt(argv) {
  const sub = argv[0] || "status";
  if (sub === "status") {
    const status = getPromptSyncStatus();
    console.log(JSON.stringify(status, null, 2));
    return 0;
  }
  if (sub === "diff") {
    const status = getPromptSyncStatus();
    if (!status.claude.exists || !status.antigravity.exists) {
      console.log(JSON.stringify(status, null, 2));
      return 0;
    }
    const claudeText = fs.readFileSync(status.claudePath, "utf8");
    const agyText = fs.readFileSync(status.antigravityPath, "utf8");
    const cMap = new Map(splitMarkdownSections(claudeText).map((s) => [s.heading, s.text]));
    const aMap = new Map(splitMarkdownSections(agyText).map((s) => [s.heading, s.text]));
    const headings = new Set([...cMap.keys(), ...aMap.keys()]);
    for (const h of headings) {
      const inC = cMap.has(h);
      const inA = aMap.has(h);
      if (inC && !inA) console.log(`[claude-only] ${h}`);
      else if (!inC && inA) console.log(`[antigravity-only] ${h}`);
      else if (cMap.get(h) !== aMap.get(h)) console.log(`[modified] ${h}`);
    }
    return 0;
  }
  if (sub === "sync") {
    const from = getFlagValue(argv, "--from") || "auto";
    const dryRun = argv.includes("--dry-run");
    const res = syncPrompts({ from, dryRun });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  throw new Error(`Unknown prompt subcommand: ${sub}`);
}

async function cmdAccounts(argv) {
  const require = createRequire(import.meta.url);
  const { getManager } = require("../patches/antigravity/accountProxy.js");
  const mgr = getManager();
  const sub = argv[0] || "status";

  if (sub === "status") {
    const cfg = mgr.getAgenticConfig();
    const status = mgr.getStatus();
    console.log(
      JSON.stringify(
        {
          accountMode: cfg.accountMode,
          remoteSync: cfg.remoteSync,
          identity: cfg.identity,
          status,
        },
        null,
        2
      )
    );
    return 0;
  }

  if (sub === "setup") {
    const remoteHost = getFlagValue(argv, "--remote");
    const isLocal = argv.includes("--local");
    if (remoteHost) {
      const user = getFlagValue(argv, "--user") || "";
      const portRaw = getFlagValue(argv, "--port");
      const sshPort = portRaw ? Number(portRaw) || 22 : 22;
      const syncClaude = argv.includes("--no-claude") ? false : true;
      const res = await mgr.syncRemoteProfiles({ host: remoteHost, user, sshPort, syncClaude, enabled: true });
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    if (isLocal) {
      const cfg = mgr.saveAgenticConfig({
        accountMode: "local",
        remoteSync: { enabled: false },
      });
      console.log(JSON.stringify(cfg, null, 2));
      return 0;
    }
    throw new Error("Usage: agentic-patches accounts setup --remote <host> | --local");
  }

  if (sub === "sync") {
    const host = getFlagValue(argv, "--remote");
    const res = await mgr.syncRemoteProfiles(host ? { host } : {});
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (sub === "add" || sub === "save") {
    const name = argv[1] || "default";
    const status = mgr.getStatus();
    const existing = status.profiles.find((p) => p.name === name);
    if (sub === "add" && existing && existing.hasCredentials && !existing.inPool) {
      const nextStatus = mgr.enableProfile(name);
      console.log(JSON.stringify({ added: name, via: "enable", status: nextStatus }, null, 2));
      return 0;
    }
    const res = await mgr.saveLocalProfile(name);
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  if (sub === "remove") {
    const name = argv[1];
    if (!name) throw new Error("Usage: agentic-patches accounts remove <profile-name>");
    const nextStatus = mgr.removeProfile(name);
    console.log(JSON.stringify({ removed: name, status: nextStatus }, null, 2));
    return 0;
  }

  if (sub === "proxy") {
    return runAgyAccount(argv);
  }

  throw new Error(`Unknown accounts subcommand: ${sub}`);
}

async function cmdEfficiency(argv) {
  const sub = argv[0] || "status";
  const rest = argv.slice(1);
  const dryRun = rest.includes("--dry-run");
  const configDir = getFlagValue(rest, "--config-dir") || getConfigDir();

  if (sub === "status") {
    console.log(JSON.stringify(getEfficiencyStatus({ configDir }), null, 2));
    return 0;
  }
  if (sub === "report") {
    const category = getFlagValue(rest, "--category") || "inefficiency";
    const agentId = getFlagValue(rest, "--agent-id") || "manual";
    const agentName = getFlagValue(rest, "--agent-name") || agentId;
    const symptom = getFlagValue(rest, "--symptom") || rest.find((a) => !a.startsWith("-")) || "";
    const evidence = getFlagValue(rest, "--evidence") || "reported via CLI";
    const rootCause = getFlagValue(rest, "--root-cause") || "operator report";
    const rule = getFlagValue(rest, "--rule") || symptom;
    const res = appendEfficiencyEntry(
      configDir,
      { category, agentId, agentName, symptom, evidence, rootCause, rule, foldedIntoPrompt: false },
      { dryRun }
    );
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === "detect") {
    const transcriptPath = getFlagValue(rest, "--transcript") || rest.find((a) => !a.startsWith("-"));
    if (!transcriptPath) throw new Error("Usage: agentic-patches efficiency detect --transcript <path> [--dry-run]");
    const events = parseTranscriptJsonl(transcriptPath);
    const agentId = getFlagValue(rest, "--agent-id") || path.basename(path.dirname(path.dirname(path.dirname(transcriptPath))));
    const findings = detectInefficienciesInTranscript(events, { agentId });
    const scorecard = computeAgentScorecard(agentId, events, findings);
    if (!dryRun && rest.includes("--record")) {
      for (const f of findings) {
        appendEfficiencyEntry(configDir, { ...f, foldedIntoPrompt: false });
        proposeRuleFromEntry(configDir, f);
      }
    }
    console.log(JSON.stringify({ ok: true, dryRun, agentId, findingsCount: findings.length, scorecard, findings }, null, 2));
    return 0;
  }
  if (sub === "propose") {
    const category = getFlagValue(rest, "--category") || "inefficiency";
    const rule = getFlagValue(rest, "--rule") || rest.find((a) => !a.startsWith("-"));
    if (!rule) throw new Error("Usage: agentic-patches efficiency propose --rule <text> [--category <cat>] [--high-confidence] [--dry-run]");
    const res = proposeRuleFromEntry(
      configDir,
      { category, rule, highConfidence: rest.includes("--high-confidence"), evidence: getFlagValue(rest, "--evidence") || "" },
      { dryRun }
    );
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === "apply") {
    const maxRulesRaw = getFlagValue(rest, "--max-rules");
    const res = applyAcceptedRulesToPrompt(configDir, {
      dryRun,
      ...(maxRulesRaw ? { maxRules: Number(maxRulesRaw) } : {}),
    });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === "reject") {
    const ruleId = rest.find((a) => !a.startsWith("-"));
    if (!ruleId) throw new Error("Usage: agentic-patches efficiency reject <ruleId> [--reason <text>] [--dry-run]");
    const res = rejectRule(configDir, ruleId, getFlagValue(rest, "--reason") || "", { dryRun });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (sub === "disable") {
    const ruleId = rest.find((a) => !a.startsWith("-"));
    if (!ruleId) throw new Error("Usage: agentic-patches efficiency disable <ruleId> [--reason <text>] [--dry-run]");
    const res = disableRule(configDir, ruleId, getFlagValue(rest, "--reason") || "", { dryRun });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (sub === "rollback") {
    const res = rollbackPromptBlock(configDir, {
      dryRun,
      snapshotPath: getFlagValue(rest, "--snapshot") || undefined,
    });
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (sub === "decay") {
    const res = applyConfidenceDecay(configDir, { dryRun });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === "seed") {
    const prefRes = seedDefaultUserPreferences(configDir, { dryRun });
    const transcriptPath = getFlagValue(rest, "--transcript");
    let transcriptFindings = 0;
    if (transcriptPath && fs.existsSync(transcriptPath)) {
      const events = parseTranscriptJsonl(transcriptPath);
      const findings = detectInefficienciesInTranscript(events, { agentId: "seed-session" });
      transcriptFindings = findings.length;
      if (!dryRun) {
        for (const f of findings) {
          appendEfficiencyEntry(configDir, { ...f, foldedIntoPrompt: false });
          proposeRuleFromEntry(configDir, f);
        }
      }
    }
    const applyRes = rest.includes("--apply") ? applyAcceptedRulesToPrompt(configDir, { dryRun }) : null;
    console.log(JSON.stringify({ ok: true, dryRun, preferences: prefRes, transcriptFindings, applied: applyRes }, null, 2));
    return 0;
  }
  if (sub === "preferences") {
    const raw = getFlagValue(rest, "--raw") || getFlagValue(rest, "--rule");
    if (raw) {
      const res = recordUserCorrection(
        configDir,
        {
          source: getFlagValue(rest, "--source") || "cli",
          rawCorrection: raw,
          distilledPreference: getFlagValue(rest, "--distilled") || raw,
        },
        { dryRun, immediatePromote: rest.includes("--promote") }
      );
      console.log(JSON.stringify(res, null, 2));
      return 0;
    }
    const state = readEfficiencyState(configDir);
    console.log(JSON.stringify({ ok: true, preferences: state.preferences }, null, 2));
    return 0;
  }
  if (sub === "replay") {
    const transcriptPath = getFlagValue(rest, "--transcript") || rest.find((a) => !a.startsWith("-"));
    if (!transcriptPath) throw new Error("Usage: agentic-patches efficiency replay --transcript <path>");
    const events = parseTranscriptJsonl(transcriptPath);
    const state = readEfficiencyState(configDir);
    const res = replaySessionAgainstRules(events, state.rules);
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  throw new Error(`Unknown efficiency subcommand: ${sub}`);
}

async function cmdOverseer(argv) {
  const sub = argv[0] || "status";
  const rest = argv.slice(1);
  const dryRun = sub === "dry-run" || rest.includes("--dry-run");
  const configDir = getFlagValue(rest, "--config-dir") || getConfigDir();
  const workspaceRoot = getFlagValue(rest, "--workspace") || process.cwd();
  const brainDir = getFlagValue(rest, "--brain-dir") || undefined;
  const scope = getFlagValue(rest, "--scope") || undefined;

  if (sub === "status") {
    console.log(JSON.stringify(getOverseerStatus({ configDir }), null, 2));
    return 0;
  }
  if (sub === "scope") {
    if (rest.includes("--clear")) {
      console.log(JSON.stringify(setTranscriptScope(configDir, { mode: "scoped_out" }), null, 2));
      return 0;
    }
    if (brainDir || scope) {
      console.log(JSON.stringify(setTranscriptScope(configDir, { brainDir, mode: scope }), null, 2));
      return 0;
    }
    console.log(JSON.stringify(resolveTranscriptScope({ configDir }), null, 2));
    return 0;
  }
  if (sub === "roster") {
    const res = buildLiveSwarmRoster({ configDir, brainDir, scope, writeSnapshot: !dryRun });
    if (res.scopedOut && res.message) console.error(res.message);
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }
  if (sub === "scan" || sub === "dry-run" || sub === "spawn") {
    const allowList = getFlagValues(rest, "--allow");
    const denyList = getFlagValues(rest, "--deny");
    const planFlag = getFlagValue(rest, "--plan");
    const detectedPlan = planFlag || detectPlan({ configDir }).plan;
    const planBudget =
      rest.includes("--budget") || planFlag
        ? {
            plan: detectedPlan,
            maxTokensWithoutDeliverable:
              (PLAN_BUDGET_PROFILES[detectedPlan] || PLAN_BUDGET_PROFILES.Pro).maxTokensWithoutDeliverable,
          }
        : null;
    const res = runOverseerScan({
      configDir,
      workspaceRoot,
      brainDir,
      scope,
      allowList,
      denyList,
      dryRun,
      planContext: detectedPlan !== "undetected" ? detectedPlan : "any",
      ...(planBudget ? { planBudget } : {}),
    });
    if (res.scopedOut && res.message) console.error(res.message);
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (sub === "install-service") {
    const scheduleMinutes = Number(getFlagValue(rest, "--minutes") || 5);
    console.log(JSON.stringify(installOverseerService({ configDir, scheduleMinutes, dryRun }), null, 2));
    return 0;
  }
  if (sub === "uninstall-service") {
    console.log(JSON.stringify(uninstallOverseerService({ configDir, dryRun }), null, 2));
    return 0;
  }
  throw new Error(`Unknown overseer subcommand: ${sub}`);
}

async function cmdAuditor(argv) {
  const sub = argv[0] || "status";
  const rest = argv.slice(1);
  const dryRun = rest.includes("--dry-run");
  const configDir = getFlagValue(rest, "--config-dir") || getConfigDir();
  const brainDir = getFlagValue(rest, "--brain-dir") || undefined;
  const scope = getFlagValue(rest, "--scope") || undefined;

  if (sub === "status") {
    console.log(JSON.stringify(getAuditorStatus({ configDir }), null, 2));
    return 0;
  }
  if (sub === "scope") {
    if (rest.includes("--clear")) {
      console.log(JSON.stringify(setTranscriptScope(configDir, { mode: "scoped_out" }), null, 2));
      return 0;
    }
    if (brainDir || scope) {
      console.log(JSON.stringify(setTranscriptScope(configDir, { brainDir, mode: scope }), null, 2));
      return 0;
    }
    console.log(JSON.stringify(resolveTranscriptScope({ configDir }), null, 2));
    return 0;
  }
  if (sub === "run" || sub === "spawn") {
    const res = runBugAuditor({
      configDir,
      brainDir,
      scope,
      dryRun,
      runTests: rest.includes("--run-tests"),
    });
    if (res.scopedOut && res.message) console.error(res.message);
    console.log(JSON.stringify(res, null, 2));
    return res.ok ? 0 : 1;
  }
  if (sub === "install-service") {
    const scheduleMinutes = Number(getFlagValue(rest, "--minutes") || 15);
    console.log(JSON.stringify(installAuditorService({ configDir, scheduleMinutes, dryRun }), null, 2));
    return 0;
  }
  if (sub === "uninstall-service") {
    console.log(JSON.stringify(uninstallAuditorService({ configDir, dryRun }), null, 2));
    return 0;
  }
  throw new Error(`Unknown auditor subcommand: ${sub}`);
}

async function cmdPlan(argv) {
  const sub = argv[0] || "status";
  const rest = argv.slice(1);
  const dryRun = rest.includes("--dry-run");
  const configDir = getFlagValue(rest, "--config-dir") || getConfigDir();
  const stateDir = getFlagValue(rest, "--state-dir") || undefined;
  const email = getFlagValue(rest, "--email") || undefined;
  const appStoragePath = getFlagValue(rest, "--app-storage") || getDefaultAppStoragePath();

  if (sub === "detect") {
    console.log(JSON.stringify(detectPlan({ configDir, stateDir, email, appStoragePath }), null, 2));
    return 0;
  }
  if (sub === "status") {
    const planStatus = getPlanStatus({ configDir, stateDir, email, appStoragePath });
    const budgetStatus = getBudgetStatus({ configDir, stateDir, email, appStoragePath, plan: planStatus.plan });
    console.log(
      JSON.stringify(
        {
          ok: true,
          resolutionSource: planStatus.source,
          account: planStatus.account || null,
          confidence: planStatus.confidence,
          plan: planStatus,
          savingsIntensity: budgetStatus.savingsIntensity,
          budget: budgetStatus.budget,
          degradation: budgetStatus.degradation,
          modelRouting: budgetStatus.modelRouting,
        },
        null,
        2
      )
    );
    return 0;
  }
  if (sub === "set") {
    const planArg = getFlagValue(rest, "--plan") || rest.find((a) => !a.startsWith("-"));
    if (!planArg) {
      throw new Error("Usage: agentic-patches plan set <Free|Pro|Standard|Max|Ultra|Enterprise> [--dry-run]");
    }
    console.log(JSON.stringify(setPlanOverride(configDir, planArg, { dryRun }), null, 2));
    return 0;
  }
  if (sub === "clear") {
    console.log(JSON.stringify(clearPlanOverride(configDir, { dryRun }), null, 2));
    return 0;
  }
  throw new Error(`Unknown plan subcommand: ${sub}`);
}

async function cmdBudget(argv) {
  const sub = argv[0] || "status";
  const rest = argv.slice(1);
  const dryRun = rest.includes("--dry-run");
  const configDir = getFlagValue(rest, "--config-dir") || getConfigDir();
  const stateDir = getFlagValue(rest, "--state-dir") || undefined;
  const planOverride = getFlagValue(rest, "--plan") || undefined;

  if (sub === "status") {
    console.log(JSON.stringify(getBudgetStatus({ configDir, stateDir, plan: planOverride }), null, 2));
    return 0;
  }
  if (sub === "limits") {
    console.log(JSON.stringify({ ok: true, profiles: PLAN_BUDGET_PROFILES }, null, 2));
    return 0;
  }
  if (sub === "workflow") {
    console.log(JSON.stringify(buildTailoredWorkflow({ configDir, stateDir, plan: planOverride }), null, 2));
    return 0;
  }
  if (sub === "set") {
    const limits = {};
    const wt = getFlagValue(rest, "--window-tokens");
    const wr = getFlagValue(rest, "--window-requests");
    const wm = getFlagValue(rest, "--window-ms");
    const mc = getFlagValue(rest, "--max-concurrency");
    const cb = getFlagValue(rest, "--context-budget");
    if (wt !== null) limits.windowTokens = Number(wt);
    if (wr !== null) limits.windowRequests = Number(wr);
    if (wm !== null) limits.windowMs = Number(wm);
    if (mc !== null) limits.maxConcurrentAgents = Number(mc);
    if (cb !== null) limits.contextBudgetChars = Number(cb);
    console.log(JSON.stringify(setBudgetLimits(configDir, limits, { dryRun }), null, 2));
    return 0;
  }
  if (sub === "reset") {
    console.log(JSON.stringify(resetBudgetUsage(configDir, { dryRun }), null, 2));
    return 0;
  }
  throw new Error(`Unknown budget subcommand: ${sub}`);
}

async function main() {
  const argv = process.argv.slice(2);
  const cmd = argv[0];
  if (!cmd || cmd === "--help" || cmd === "-h") {
    printHelp();
    return 0;
  }
  const rest = argv.slice(1);
  if (cmd === "status") return cmdStatus(rest);
  if (cmd === "apply" || cmd === "setup" || cmd === "init") return cmdApply(rest);
  if (cmd === "restore") return cmdRestore(rest);
  if (cmd === "update") return cmdUpdate(rest);
  if (cmd === "guard") return cmdGuard(rest);
  if (cmd === "efficiency") return cmdEfficiency(rest);
  if (cmd === "overseer") return cmdOverseer(rest);
  if (cmd === "auditor") return cmdAuditor(rest);
  if (cmd === "plan") return cmdPlan(rest);
  if (cmd === "budget") return cmdBudget(rest);
  if (cmd === "mods" || cmd === "mod") return cmdMods(rest);
  if (cmd === "sticker" || cmd === "stickers") return cmdSticker(rest);
  if (cmd === "prompt" || cmd === "prompts") return cmdPrompt(rest);
  if (cmd === "accounts" || cmd === "account") return cmdAccounts(rest);
  if (cmd === "agy-account") return runAgyAccount(rest);
  if (cmd === "agy-agents") return runAgyAgents(rest);
  if (cmd === "claude-account") return runClaudeAccount(rest);
  if (cmd === "host-desktop") {
    const sub = rest[0] || "register";
    if (sub === "bridge") return runBridgeCli(rest.slice(1));
    if (sub === "register") {
      console.log(JSON.stringify(registerHostDesktopMcp(), null, 2));
      return 0;
    }
    throw new Error(`Unknown host-desktop subcommand: ${sub}`);
  }
  if (cmd === "host-diag") {
    const sub = rest[0] || "register";
    if (sub === "bridge") return runDiagBridgeCli(rest.slice(1));
    if (sub === "register") {
      console.log(JSON.stringify(registerHostDiagMcp(), null, 2));
      return 0;
    }
    if (sub === "install-service") {
      const subArgs = rest.slice(1);
      const tIdx = subArgs.indexOf("--tunnel");
      const pIdx = subArgs.indexOf("--port");
      const tunnelHost = tIdx !== -1 && subArgs[tIdx + 1] ? subArgs[tIdx + 1] : undefined;
      const port = pIdx !== -1 && subArgs[pIdx + 1] ? Number(subArgs[pIdx + 1]) : undefined;
      console.log(JSON.stringify(installHostDiagBridgeService({ tunnelHost, port, force: true }), null, 2));
      return 0;
    }
    if (sub === "uninstall-service") {
      console.log(JSON.stringify(uninstallHostDiagBridgeService(), null, 2));
      return 0;
    }
    if (sub === "status") {
      console.log(JSON.stringify(getHostDiagBridgeServiceStatus(), null, 2));
      return 0;
    }
    throw new Error(`Unknown host-diag subcommand: ${sub}`);
  }
  if (cmd === "vibeos-mcp") {
    const sub = rest[0] || "register";
    const subArgs = rest.slice(1);
    if (sub === "register") {
      const baseUrl = getFlagValue(subArgs, "--base-url") || undefined;
      const tokenFile = getFlagValue(subArgs, "--token-file") || undefined;
      const owner = getFlagValue(subArgs, "--owner") || undefined;
      console.log(JSON.stringify(registerVibeosMcp({ baseUrl, tokenFile, owner }), null, 2));
      return 0;
    }
    if (sub === "connector") {
      const host = getFlagValue(subArgs, "--host") || undefined;
      const portRaw = getFlagValue(subArgs, "--port");
      const port = portRaw ? Number(portRaw) : undefined;
      const publicUrl = getFlagValue(subArgs, "--public-url") || undefined;
      console.log(JSON.stringify(getVibeosConnectorConfig({ host, port, publicUrl }), null, 2));
      return 0;
    }
    if (sub === "status") {
      const catalogue = await fetchVibeosToolCatalogue();
      console.log(
        JSON.stringify(
          {
            ok: true,
            toolCount: catalogue.count,
            source: catalogue.source,
            connector: getVibeosConnectorConfig(),
          },
          null,
          2
        )
      );
      return 0;
    }
    if (sub === "serve") {
      const host = getFlagValue(subArgs, "--host") || undefined;
      const portRaw = getFlagValue(subArgs, "--port");
      const port = portRaw ? Number(portRaw) : undefined;
      const publicUrl = getFlagValue(subArgs, "--public-url") || undefined;
      const server = createVibeosHttpServer({ host, port, publicUrl });
      const state = await server.start();
      console.log(JSON.stringify(state, null, 2));
      await new Promise(() => {});
    }
    throw new Error(`Unknown vibeos-mcp subcommand: ${sub}`);
  }
  throw new Error(`Unknown command: ${cmd}`);
}

main().then(
  (code) => process.exit(code),
  (err) => {
    console.error(`error: ${err?.message || err}`);
    process.exit(1);
  }
);
