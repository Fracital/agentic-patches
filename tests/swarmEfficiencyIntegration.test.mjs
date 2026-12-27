import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

import {
  applyAcceptedRulesToPrompt,
  proposeRuleFromEntry,
} from "../core/efficiency-ledger.mjs";

import {
  DEFAULT_MIN_ACTIONS_FOR_DETECTION,
  DEFAULT_WARMUP_GRACE_MS,
  buildLiveSwarmRoster,
  runOverseerScan,
} from "../core/efficiency-overseer.mjs";

import {
  assertIsolatedTestEnv,
  createIsolatedTestProfile,
  createLiveTurnBudget,
} from "../core/test-profile-isolation.mjs";

function makeTempDir(prefix = "agy-swarm-eff-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function writeTranscript(filePath, events) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, `${events.map((e) => JSON.stringify(e)).join("\n")}\n`, "utf8");
}

test("swarm warm-up grace exempts freshly spawned agents and low-action agents from spurious overseer cuts", () => {
  const cfgDir = makeTempDir();
  const wsDir = makeTempDir("agy-swarm-ws-");
  try {
    const nowMs = Date.parse("2026-12-27T19:00:30Z");
    const freshTranscript = path.join(wsDir, "fresh.jsonl");
    // Fresh agent spawned 10s ago with 2 tool calls
    writeTranscript(freshTranscript, [
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T19:00:20Z",
        tool_calls: [{ name: "read_file", args: { Path: "a.js" } }],
      },
      {
        step_index: 2,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T19:00:25Z",
        tool_calls: [{ name: "read_file", args: { Path: "a.js" } }],
      },
    ]);

    assert.ok(DEFAULT_WARMUP_GRACE_MS >= 30_000);
    assert.ok(DEFAULT_MIN_ACTIONS_FOR_DETECTION >= 2);

    const scan = runOverseerScan({
      configDir: cfgDir,
      workspaceRoot: wsDir,
      nowMs,
      warmupGraceMs: 45_000,
      minActionsForDetection: 3,
      agents: [
        {
          id: "fresh-swarm-1",
          name: "builder-1",
          role: "Builder",
          spawnMechanism: "swarm",
          model: "flash_lite",
          state: "working",
          startedAtMs: nowMs - 10_000,
          transcriptPath: freshTranscript,
          brief: "Implement feature Y",
        },
      ],
      dryRun: true,
    });

    assert.equal(scan.decisions.length, 1);
    assert.equal(scan.decisions[0].action, "warmup_grace");
    assert.equal(scan.terminatedOrReplaced.length, 0);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("overseer replacement brief carries accepted learned rules from the rule-proposal pipeline", () => {
  const cfgDir = makeTempDir();
  const wsDir = makeTempDir("agy-swarm-repl-");
  try {
    const ruleText = "Batch independent file reads in parallel instead of reading the same file repeatedly.";
    const prop = proposeRuleFromEntry(cfgDir, {
      category: "redundant_file_reread",
      rule: ruleText,
      highConfidence: true,
    });
    assert.equal(prop.rule.status, "accepted");
    applyAcceptedRulesToPrompt(cfgDir);

    const badTranscript = path.join(wsDir, "bad-swarm.jsonl");
    writeTranscript(badTranscript, [
      { step_index: 1, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:00Z", tool_calls: [{ name: "run_command", args: { CommandLine: "fail" } }] },
      { step_index: 2, source: "MODEL", type: "GENERIC", status: "DONE", exit_code: 1, created_at: "2026-12-27T18:00:01Z", content: "err" },
      { step_index: 3, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:02Z", tool_calls: [{ name: "run_command", args: { CommandLine: "fail" } }] },
      { step_index: 4, source: "MODEL", type: "GENERIC", status: "DONE", exit_code: 1, created_at: "2026-12-27T18:00:03Z", content: "err" },
      { step_index: 5, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:04Z", tool_calls: [{ name: "run_command", args: { CommandLine: "fail" } }] },
      { step_index: 6, source: "MODEL", type: "GENERIC", status: "DONE", exit_code: 1, created_at: "2026-12-27T18:00:05Z", content: "err" },
      { step_index: 7, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:06Z", tool_calls: [{ name: "read_file", args: { Path: "x.js" } }] },
      { step_index: 8, source: "MODEL", type: "GENERIC", status: "DONE", created_at: "2026-12-27T18:00:07Z", content: "x" },
      { step_index: 9, source: "MODEL", type: "PLANNER_RESPONSE", status: "DONE", created_at: "2026-12-27T18:00:08Z", tool_calls: [{ name: "read_file", args: { Path: "x.js" } }] },
    ]);

    const scan = runOverseerScan({
      configDir: cfgDir,
      workspaceRoot: wsDir,
      nowMs: Date.parse("2026-12-27T18:05:00Z"),
      agents: [
        {
          id: "swarm-bad-1",
          name: "builder-2",
          role: "Builder",
          spawnMechanism: "swarm",
          model: "flash_lite",
          state: "working",
          startedAtMs: Date.parse("2026-12-27T18:00:00Z"),
          transcriptPath: badTranscript,
          brief: "Refactor parser module",
        },
      ],
      dryRun: false,
    });

    assert.equal(scan.terminatedOrReplaced.length, 1);
    const replCall = scan.terminatedOrReplaced[0].replacementCall;
    assert.ok(replCall, "must emit replacement swarm call");
    assert.equal(replCall.name, "swarm");
    assert.equal(replCall.args.action, "add");
    assert.ok(
      replCall.args.brief.includes(ruleText),
      "replacement brief must contain the exact accepted learned rule text"
    );
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(wsDir, { recursive: true, force: true });
  }
});

test("buildLiveSwarmRoster extracts machine-readable swarm agents and activity feed from real transcripts", () => {
  const cfgDir = makeTempDir();
  const brainDir = makeTempDir("agy-brain-swarm-");
  try {
    const coordLog = path.join(brainDir, "coord-conv-1", ".system_generated", "logs", "transcript.jsonl");
    writeTranscript(coordLog, [
      {
        step_index: 1,
        source: "MODEL",
        type: "PLANNER_RESPONSE",
        status: "DONE",
        created_at: "2026-12-27T18:00:00Z",
        tool_calls: [
          {
            name: "swarm",
            args: { action: "add", name: "worker-alpha", brief: "Audit module A" },
          },
        ],
      },
    ]);

    const roster = buildLiveSwarmRoster({ brainDir, configDir: cfgDir, writeSnapshot: true });
    assert.ok(Array.isArray(roster.agents));
    assert.ok(roster.agents.some((a) => a.name === "worker-alpha" && a.spawnMechanism === "swarm"));
    assert.ok(fs.existsSync(roster.snapshotPath), "must persist machine-readable swarm-roster.json");
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
    fs.rmSync(brainDir, { recursive: true, force: true });
  }
});

test("test-profile isolation enforces sandboxed paths by default and blocks real-account paths unless explicitly opted out", () => {
  const sandbox = createIsolatedTestProfile("unit-check");
  try {
    const check = assertIsolatedTestEnv(sandbox.env);
    assert.equal(check.isolated, true);
    assert.equal(sandbox.env.AGY_TEST_ACCOUNT_MODE, "isolated-test");

    // Attempting to run against real-account config dir or ref profile dir without opt-out throws
    const realConfigDir = path.join(os.homedir(), "AppData", "Roaming", "agentic-patches");
    assert.throws(
      () => assertIsolatedTestEnv({ AGENTIC_PATCHES_CONFIG_DIR: realConfigDir }),
      /real account|isolated test profile/i
    );
    const refProfileDir = path.join(os.homedir(), "AppData", "Local", "agy-ref", "user-data");
    assert.throws(
      () => assertIsolatedTestEnv({ AGY_USER_DATA_DIR: refProfileDir }),
      /real account|isolated test profile/i
    );

    // Explicit opt-out flag allows it on purpose
    const optOut = assertIsolatedTestEnv(
      { AGENTIC_PATCHES_CONFIG_DIR: realConfigDir },
      { allowRealAccount: true }
    );
    assert.equal(optOut.isolated, false);
    assert.equal(optOut.explicitOptOut, true);
  } finally {
    sandbox.cleanup();
  }
});

test("accountProxy exposes read-only /_agy/efficiency/status route for swarm UI visibility", () => {
  const proxySrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches", "antigravity", "accountProxy.js"),
    "utf8"
  );
  assert.ok(
    proxySrc.includes("/_agy/efficiency/status"),
    "accountProxy.js must expose /_agy/efficiency/status"
  );
});

test("live-turn quota budget counter hard-stops mocked client past MAX_LIVE_TURNS (0 live turns)", () => {
  const budget = createLiveTurnBudget(2);
  let mockedCalls = 0;
  const callWithBudget = (model, endpoint) => {
    budget.consume({ model, endpoint });
    mockedCalls += 1;
    return { ok: true, turn: mockedCalls };
  };

  assert.equal(callWithBudget("flash_lite", "ref-proxy:58635").turn, 1);
  assert.equal(callWithBudget("flash_lite", "ref-proxy:58635").turn, 2);
  assert.equal(budget.consumed, 2);
  assert.equal(budget.remaining(), 0);

  assert.throws(
    () => callWithBudget("flash_lite", "ref-proxy:58635"),
    /Live turn quota budget exceeded: attempted turn 3 with hard cap 2/
  );
  assert.equal(mockedCalls, 2, "mocked client must never be invoked past the hard cap");
});

test("live authenticated cloud-code turn on ref install is skipped until authenticated test profile is provided", async (t) => {
  if (process.env.AGY_REF_TEST_PROFILE_AUTHENTICATED !== "1") {
    t.skip("requires authenticated test profile");
    return;
  }
  const maxTurns = Number(process.env.AGY_LIVE_MAX_TURNS || 2);
  const budget = createLiveTurnBudget(maxTurns);
  const proxyPort = Number(process.env.AGY_REF_PROXY_PORT || 0);
  const cleanupDir = process.env.AGY_REF_CLEANUP_DIR || "";
  assert.ok(proxyPort > 0 && proxyPort !== 64036 && proxyPort !== 64037 && proxyPort !== 64038, "must target ref proxy port, never main install ports");

  try {
    // Local HTTP check (0 quota): verify /_agy/efficiency/status on ref proxy
    const statusRes = await fetch(`http://127.0.0.1:${proxyPort}/_agy/efficiency/status`);
    assert.equal(statusRes.status, 200, "ref proxy must serve /_agy/efficiency/status");
    const statusJson = await statusRes.json();
    assert.equal(statusJson.ok, true);

    // Live canary turn (consumes 1 turn from hard budget, 0 retries)
    if (process.env.AGY_REF_LIVE_TURN_ENDPOINT) {
      const model = process.env.AGY_REF_LIVE_MODEL || "gemini-4-hydrogen-low";
      const canaryToken = process.env.AGY_REF_CANARY_TOKEN || "[EFF-CANARY-7F3A]";
      budget.consume({ model, endpoint: process.env.AGY_REF_LIVE_TURN_ENDPOINT });
      const turnRes = await fetch(process.env.AGY_REF_LIVE_TURN_ENDPOINT, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          model,
          request: {
            contents: [{ role: "user", parts: [{ text: "Say pong." }] }],
          },
        }),
      });
      assert.equal(turnRes.status, 200, `live turn failed with HTTP ${turnRes.status} (0 retries)`);
      const bodyText = await turnRes.text();
      assert.ok(bodyText.includes(canaryToken), `live reply must echo canary token ${canaryToken}`);
    }
    assert.ok(budget.consumed <= maxTurns);
  } finally {
    if (cleanupDir && fs.existsSync(cleanupDir)) {
      try { fs.rmSync(cleanupDir, { recursive: true, force: true }); } catch {}
    }
  }
});
