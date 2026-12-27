import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import {
  buildLiveSwarmRoster,
  resolveTranscriptScope,
  runBugAuditor,
  runOverseerScan,
  setTranscriptScope,
} from "../core/efficiency-overseer.mjs";
import { getEfficiencyPaths } from "../core/efficiency-ledger.mjs";
import { getUnifiedSystemStatus, runUnifiedSetup } from "../core/unified-setup.mjs";
import { createIsolatedTestProfile } from "../core/test-profile-isolation.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const CLI_PATH = path.join(REPO_ROOT, "bin", "agentic-patches.mjs");

function seedFakeSharedBrain(geminiDir) {
  const brainDir = path.join(geminiDir, "antigravity", "brain");
  const convDir = path.join(brainDir, "live-session-should-not-be-scanned");
  const logsDir = path.join(convDir, ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const events = [
    {
      type: "PLANNER_RESPONSE",
      step_index: 1,
      created_at: "2026-12-27T00:00:00Z",
      tool_calls: [{ name: "read_file", args: { Path: "C:/repo/file.js" } }],
    },
    { type: "GENERIC", step_index: 2, content: "ok" },
    {
      type: "PLANNER_RESPONSE",
      step_index: 3,
      created_at: "2026-12-27T00:01:00Z",
      tool_calls: [{ name: "read_file", args: { Path: "C:/repo/file.js" } }],
    },
    {
      type: "GENERIC",
      step_index: 4,
      status: "ERROR",
      content: "TypeError: Cannot read properties of undefined (reading 'boom')",
    },
    {
      type: "PLANNER_RESPONSE",
      step_index: 5,
      created_at: "2026-12-27T00:02:00Z",
      tool_calls: [{ name: "read_file", args: { Path: "C:/repo/file.js" } }],
    },
    { type: "GENERIC", step_index: 6, content: "ok" },
  ];
  fs.writeFileSync(
    path.join(logsDir, "transcript.jsonl"),
    events.map((e) => JSON.stringify(e)).join("\n") + "\n",
    "utf8"
  );
  return brainDir;
}

test("transcript scope: defaults to safe scoped_out and never scans shared brain dir", () => {
  const sb = createIsolatedTestProfile("scope-default-safe");
  const prevGemini = process.env.AGY_GEMINI_DIR;
  const prevBrain = process.env.AGENTIC_PATCHES_BRAIN_DIR;
  try {
    const geminiDir = path.join(sb.configDir, "fake-gemini");
    const fakeSharedBrain = seedFakeSharedBrain(geminiDir);
    process.env.AGY_GEMINI_DIR = geminiDir;
    delete process.env.AGENTIC_PATCHES_BRAIN_DIR;

    const scope = resolveTranscriptScope({ configDir: sb.configDir });
    assert.equal(scope.enabled, false);
    assert.equal(scope.scopedOut, true);
    assert.equal(scope.mode, "scoped_out");
    assert.equal(scope.source, "default");
    assert.equal(scope.isSharedBrainDir, false);
    assert.equal(scope.sharedBrainDir, path.resolve(fakeSharedBrain));
    assert.match(scope.message, /scoped out/i);
    assert.ok(scope.message.includes(path.resolve(fakeSharedBrain)));
    assert.match(scope.message, /transcriptScope/i);

    const roster = buildLiveSwarmRoster({ configDir: sb.configDir, writeSnapshot: true });
    assert.equal(roster.scopedOut, true);
    assert.equal(roster.agentCount, 0);
    assert.equal(roster.agents.length, 0);

    const scan = runOverseerScan({ configDir: sb.configDir, nowMs: Date.parse("2026-12-27T01:00:00Z") });
    assert.equal(scan.ok, true);
    assert.equal(scan.scopedOut, true);
    assert.equal(scan.scannedCount, 0);
    assert.equal(scan.terminatedOrReplaced.length, 0);
    assert.match(scan.message, /scoped out/i);

    const aud = runBugAuditor({ configDir: sb.configDir, dryRun: false });
    assert.equal(aud.ok, true);
    assert.equal(aud.scopedOut, true);
    assert.match(aud.message, /scoped out/i);
    assert.equal(
      aud.findings.some((f) => f.agentId === "live-session-should-not-be-scanned"),
      false,
      "auditor must NOT read shared brain dir by default"
    );

    const effPaths = getEfficiencyPaths(sb.configDir);
    assert.equal(fs.existsSync(effPaths.ledgerPath), false, "scoped-out overseer/auditor must not create EFFICIENCY.md");
    assert.equal(fs.existsSync(effPaths.statePath), false, "scoped-out overseer/auditor must not create efficiency-state.json");
  } finally {
    if (prevGemini === undefined) delete process.env.AGY_GEMINI_DIR;
    else process.env.AGY_GEMINI_DIR = prevGemini;
    if (prevBrain === undefined) delete process.env.AGENTIC_PATCHES_BRAIN_DIR;
    else process.env.AGENTIC_PATCHES_BRAIN_DIR = prevBrain;
    sb.cleanup();
  }
});

test("transcript scope: explicit opt-in via config.json, CLI --brain-dir, and CLI --scope shared", () => {
  const sb = createIsolatedTestProfile("scope-opt-in");
  const prevGemini = process.env.AGY_GEMINI_DIR;
  const prevBrain = process.env.AGENTIC_PATCHES_BRAIN_DIR;
  try {
    const geminiDir = path.join(sb.configDir, "fake-gemini");
    const fakeSharedBrain = seedFakeSharedBrain(geminiDir);
    process.env.AGY_GEMINI_DIR = geminiDir;
    delete process.env.AGENTIC_PATCHES_BRAIN_DIR;

    // 1. Explicit opt-in via --scope shared
    const sharedScan = runOverseerScan({ configDir: sb.configDir, scope: "shared", dryRun: true });
    assert.equal(sharedScan.ok, true);
    assert.equal(sharedScan.scopedOut, false);
    assert.equal(sharedScan.scannedCount, 1);

    // 2. Explicit opt-in via config.json (setTranscriptScope)
    const setRes = setTranscriptScope(sb.configDir, { brainDir: fakeSharedBrain });
    assert.equal(setRes.ok, true);
    const aud = runBugAuditor({ configDir: sb.configDir, dryRun: true });
    assert.equal(aud.ok, true);
    assert.equal(aud.scopedOut, false);
    assert.equal(
      aud.findings.some((f) => f.agentId === "live-session-should-not-be-scanned"),
      true
    );

    // 3. Clearing returns to safe default
    setTranscriptScope(sb.configDir, { mode: "scoped_out" });
    const afterClear = resolveTranscriptScope({ configDir: sb.configDir });
    assert.equal(afterClear.enabled, false);
    assert.equal(afterClear.scopedOut, true);
  } finally {
    if (prevGemini === undefined) delete process.env.AGY_GEMINI_DIR;
    else process.env.AGY_GEMINI_DIR = prevGemini;
    if (prevBrain === undefined) delete process.env.AGENTIC_PATCHES_BRAIN_DIR;
    else process.env.AGENTIC_PATCHES_BRAIN_DIR = prevBrain;
    sb.cleanup();
  }
});

test("transcript scope: unified apply leaves safe scope in place without any extra command and preserves explicit scope", () => {
  const sb = createIsolatedTestProfile("scope-unified-apply");
  const prevGemini = process.env.AGY_GEMINI_DIR;
  try {
    const geminiDir = path.join(sb.configDir, "fake-gemini");
    const fakeSharedBrain = seedFakeSharedBrain(geminiDir);
    process.env.AGY_GEMINI_DIR = geminiDir;

    const sched = {
      exists: () => false,
      installOverseer: (o) => ({ installed: true, dryRun: Boolean(o.dryRun), taskName: "AgenticPatchesOverseer" }),
      installAuditor: (o) => ({ installed: true, dryRun: Boolean(o.dryRun), taskName: "AgenticPatchesBugAuditor" }),
      uninstallOverseer: () => ({ uninstalled: true }),
      uninstallAuditor: () => ({ uninstalled: true }),
    };

    runUnifiedSetup({
      configDir: sb.configDir,
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "none.json"),
    });

    const st = getUnifiedSystemStatus({
      configDir: sb.configDir,
      skipOsQuery: true,
      appStoragePath: path.join(sb.configDir, "none.json"),
    });
    assert.equal(st.transcriptScope.enabled, false);
    assert.equal(st.transcriptScope.scopedOut, true);
    assert.equal(st.transcriptScope.mode, "scoped_out");
    assert.equal(st.transcriptScope.isSharedBrainDir, false);

    // Explicit scope survives a subsequent apply
    setTranscriptScope(sb.configDir, { brainDir: fakeSharedBrain });
    runUnifiedSetup({
      configDir: sb.configDir,
      scheduler: sched,
      appStoragePath: path.join(sb.configDir, "none.json"),
    });
    const afterReapply = resolveTranscriptScope({ configDir: sb.configDir });
    assert.equal(afterReapply.enabled, true);
    assert.equal(afterReapply.brainDir, path.resolve(fakeSharedBrain));
  } finally {
    if (prevGemini === undefined) delete process.env.AGY_GEMINI_DIR;
    else process.env.AGY_GEMINI_DIR = prevGemini;
    sb.cleanup();
  }
});

test("CLI: overseer dry-run and auditor run --dry-run report scoped_out message by default", () => {
  const sb = createIsolatedTestProfile("scope-cli-dry");
  try {
    const geminiDir = path.join(sb.configDir, "fake-gemini");
    const fakeSharedBrain = seedFakeSharedBrain(geminiDir);
    const env = { ...process.env, ...sb.env, AGY_GEMINI_DIR: geminiDir };
    delete env.AGENTIC_PATCHES_BRAIN_DIR;

    const ov = spawnSync(
      process.execPath,
      [CLI_PATH, "overseer", "dry-run", "--config-dir", sb.configDir],
      { env, encoding: "utf8" }
    );
    assert.equal(ov.status, 0, ov.stderr);
    const ovJson = JSON.parse(ov.stdout);
    assert.equal(ovJson.scopedOut, true);
    assert.equal(ovJson.scannedCount, 0);
    assert.ok(ovJson.message.includes(path.resolve(fakeSharedBrain)));

    const aud = spawnSync(
      process.execPath,
      [CLI_PATH, "auditor", "run", "--dry-run", "--config-dir", sb.configDir],
      { env, encoding: "utf8" }
    );
    assert.equal(aud.status, 0, aud.stderr);
    const audJson = JSON.parse(aud.stdout);
    assert.equal(audJson.scopedOut, true);
    assert.ok(audJson.message.includes(path.resolve(fakeSharedBrain)));
  } finally {
    sb.cleanup();
  }
});
