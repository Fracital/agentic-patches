import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  sanitizeAscii,
  tailLines,
  parseGithubRemote,
  parseHolywispRuns,
  parseGhRuns,
  createEmptyState,
  reconcileObservations,
  formatAlertMessage,
  emitLocalEvent,
  processInboxDir,
  runWrapCommand,
  readTailEvents,
  getCurrentRedTracks,
  getStatePaths,
  resolveOwnerAgentForRepo,
  buildCosCiTriagePrompt,
  defaultDispatchCosTriage,
  DEFAULT_COS_CI_MODEL,
  DEFAULT_COS_CI_EFFORT,
} from "../tools/ci-firehose.mjs";

function makeTempDir(prefix = "ci-firehose-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("sanitizeAscii strips ANSI codes and replaces non-ASCII punctuation with plain ASCII", () => {
  const input = "\x1b[31mFAIL\x1b[0m: foo \u2014 \u201cbar\u201d \u2018baz\u2019\u2026";
  const out = sanitizeAscii(input);
  assert.equal(out, 'FAIL: foo - "bar" \'baz\'...');
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(out), false);
});

test("tailLines returns last N sanitized lines with truncation", () => {
  const lines = Array.from({ length: 30 }, (_, i) => `line-${i + 1}`);
  const out = tailLines(lines.join("\n"), 5);
  assert.deepEqual(out, ["line-26", "line-27", "line-28", "line-29", "line-30"]);

  const longLine = "x".repeat(250);
  const clipped = tailLines(longLine, 5, 50);
  assert.equal(clipped.length, 1);
  assert.equal(clipped[0].length, 50);
  assert.ok(clipped[0].endsWith("..."));
});

test("parseGithubRemote matches allowed orgs for ssh and https URLs", () => {
  assert.equal(parseGithubRemote("git@github.com:Fracital/infra.git"), "Fracital/infra");
  assert.equal(parseGithubRemote("https://github.com/y9x/abulxt"), "y9x/abulxt");
  assert.equal(parseGithubRemote("git@github.com:rebel10n/KrunkRust.git"), "rebel10n/KrunkRust");
  assert.equal(parseGithubRemote("https://github.com/holy-unblocker/website2.git"), "holy-unblocker/website2");
  assert.equal(parseGithubRemote("https://github.com/microsoft/MS-DOS.git"), null);
  assert.equal(parseGithubRemote("not-a-url"), null);
});

test("parseHolywispRuns selects latest completed red/green run per repo@branch from unsorted array", () => {
  const payload = {
    ok: true,
    runs: [
      {
        id: "run-old-fail",
        repo: "Fracital/powerMouse",
        branch: "master",
        sha: "1111111",
        state: "failure",
        status: "completed",
        conclusion: "failure",
        createdAt: 1700000100,
        error: "step 'typecheck' exited 1",
        url: "https://ci.eli.gift/runs/run-old-fail",
        stepResults: [{ name: "typecheck", status: "failure", exitCode: 1 }],
      },
      {
        id: "run-newer-ok",
        repo: "Fracital/powerMouse",
        branch: "master",
        sha: "2222222",
        state: "success",
        status: "completed",
        conclusion: "success",
        createdAt: 1700000200,
        error: "",
        url: "https://ci.eli.gift/runs/run-newer-ok",
      },
      {
        id: "run-superseded",
        repo: "Fracital/powerMouse",
        branch: "master",
        sha: "3333333",
        state: "superseded",
        status: "completed",
        conclusion: null,
        createdAt: 1700000300,
      },
      {
        id: "run-vibe-fail",
        repo: "Fracital/vibeOS",
        branch: "master",
        sha: "aaaaaaa",
        state: "timed_out",
        status: "completed",
        conclusion: "timed_out",
        createdAt: 1700000150,
        error: "step 'test' timed out",
        url: "https://ci.eli.gift/runs/run-vibe-fail",
        stepResults: [{ name: "test", status: "timed_out", exitCode: 124 }],
      },
    ],
  };

  const obs = parseHolywispRuns(payload);
  assert.equal(obs.length, 2);

  const pm = obs.find((o) => o.repo === "Fracital/powerMouse");
  assert.equal(pm.runId, "run-newer-ok");
  assert.equal(pm.outcome, "green");
  assert.equal(pm.trackKey, "holywisp:Fracital/powerMouse:master");

  const vibe = obs.find((o) => o.repo === "Fracital/vibeOS");
  assert.equal(vibe.runId, "run-vibe-fail");
  assert.equal(vibe.outcome, "red");
  assert.equal(vibe.step, "test");
  assert.equal(vibe.exitCode, 124);
});

test("parseGhRuns selects latest completed run per workflow@branch and ignores in_progress/cancelled", () => {
  const payload = [
    {
      databaseId: 103,
      workflowName: "CI",
      headBranch: "main",
      headSha: "ccc3333",
      status: "in_progress",
      conclusion: "",
      createdAt: "2026-12-23T20:03:00Z",
      url: "https://github.com/Fracital/infra/actions/runs/103",
    },
    {
      databaseId: 102,
      workflowName: "CI",
      headBranch: "main",
      headSha: "bbb2222",
      status: "completed",
      conclusion: "failure",
      createdAt: "2026-12-23T20:02:00Z",
      url: "https://github.com/Fracital/infra/actions/runs/102",
    },
    {
      databaseId: 101,
      workflowName: "CI",
      headBranch: "main",
      headSha: "aaa1111",
      status: "completed",
      conclusion: "success",
      createdAt: "2026-12-23T20:01:00Z",
      url: "https://github.com/Fracital/infra/actions/runs/101",
    },
    {
      databaseId: 201,
      workflowName: "Lint",
      headBranch: "main",
      headSha: "ddd4444",
      status: "completed",
      conclusion: "cancelled",
      createdAt: "2026-12-23T20:01:00Z",
      url: "https://github.com/Fracital/infra/actions/runs/201",
    },
  ];

  const obs = parseGhRuns("Fracital/infra", payload);
  assert.equal(obs.length, 1);
  assert.equal(obs[0].runId, "102");
  assert.equal(obs[0].outcome, "red");
  assert.equal(obs[0].trackKey, "gh:Fracital/infra:CI@main");
  assert.equal(obs[0].dedupeKey, "gh:Fracital/infra:CI@main:102");
});

test("reconcileObservations seeds historical failures without spamming, then deduplicates red and emits red->green recovery", async () => {
  const tmp = makeTempDir();
  const eventsFile = path.join(tmp, "events.jsonl");
  const state = createEmptyState();
  const sent = [];
  const sendChat = async (msg) => {
    sent.push(msg);
    return { ok: true };
  };
  const fetchLogs = async (runId) => [`log line 1 for ${runId}`, `FAIL in ${runId}`];

  const oldRed = parseHolywispRuns([
    {
      id: "old-1",
      repo: "Fracital/vibeOS",
      branch: "master",
      sha: "1111111",
      state: "failure",
      status: "completed",
      conclusion: "failure",
      createdAt: 1700000100,
      error: "step 'test' exited 1",
      url: "https://ci.eli.gift/runs/old-1",
    },
  ]);

  // 1) Initial boot seed: does NOT send to chat, but tracks current red for status
  const seedRes = await reconcileObservations(state, oldRed, {
    seedOnly: true,
    sendChat,
    fetchLogs,
    eventsFile,
  });
  assert.equal(seedRes.seeded.length, 1);
  assert.equal(seedRes.emitted.length, 0);
  assert.equal(sent.length, 0);
  assert.equal(getCurrentRedTracks(state).length, 1);

  // 2) Same old red on subsequent poll: still deduplicated, no send
  const dupRes = await reconcileObservations(state, oldRed, {
    seedOnly: false,
    sendChat,
    fetchLogs,
    eventsFile,
  });
  assert.equal(dupRes.emitted.length, 0);
  assert.equal(sent.length, 0);

  // 3) New red run arrives: emits once with log tail
  const newRed = parseHolywispRuns([
    {
      id: "new-2",
      repo: "Fracital/vibeOS",
      branch: "master",
      sha: "2222222",
      state: "failure",
      status: "completed",
      conclusion: "failure",
      createdAt: 1700000200,
      error: "step 'test' exited 2",
      url: "https://ci.eli.gift/runs/new-2",
      stepResults: [{ name: "test", status: "failure", exitCode: 2 }],
    },
  ]);
  const redRes = await reconcileObservations(state, newRed, {
    seedOnly: false,
    sendChat,
    fetchLogs,
    eventsFile,
  });
  assert.equal(redRes.emitted.length, 1);
  // Dual delivery on new red CI: lil xan + originating repo owner agent (vibeOS).
  assert.equal(sent.length, 2);
  assert.ok(sent[0].includes("[CI RED] holywisp Fracital/vibeOS master (run new-2)"));
  assert.ok(sent[0].includes("FAIL in new-2"));

  // 4) Polling the same red run again does NOT re-emit
  const redDup = await reconcileObservations(state, newRed, {
    seedOnly: false,
    sendChat,
    fetchLogs,
    eventsFile,
  });
  assert.equal(redDup.emitted.length, 0);
  assert.equal(sent.length, 2);

  // 5) Track recovers to green: emits [CI GREEN] once
  const greenRun = parseHolywispRuns([
    {
      id: "ok-3",
      repo: "Fracital/vibeOS",
      branch: "master",
      sha: "3333333",
      state: "success",
      status: "completed",
      conclusion: "success",
      createdAt: 1700000300,
      url: "https://ci.eli.gift/runs/ok-3",
    },
  ]);
  const greenRes = await reconcileObservations(state, greenRun, {
    seedOnly: false,
    sendChat,
    fetchLogs,
    eventsFile,
  });
  assert.equal(greenRes.emitted.length, 1);
  assert.equal(sent.length, 3);
  assert.ok(sent[2].includes("[CI GREEN] holywisp Fracital/vibeOS master recovered (run ok-3)"));
  assert.ok(sent[2].includes("prev red: new-2"));
  assert.equal(getCurrentRedTracks(state).length, 0);

  // 6) Polling green again does NOT re-emit
  const greenDup = await reconcileObservations(state, greenRun, {
    seedOnly: false,
    sendChat,
    fetchLogs,
    eventsFile,
  });
  assert.equal(greenDup.emitted.length, 0);
  assert.equal(sent.length, 3);

  // Verify events.jsonl recorded both red and green
  const tail = readTailEvents(eventsFile, 10);
  assert.equal(tail.length, 2);
  assert.equal(tail[0].type, "red");
  assert.equal(tail[1].type, "green");

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("emitLocalEvent, inbox spool, and runWrapCommand record events, emit alerts, and preserve exit code", async () => {
  const tmp = makeTempDir();
  const sent = [];
  const sendChat = async (msg) => {
    sent.push(msg);
    return { ok: true };
  };

  // 1) Local emit with a log file
  const logFile = path.join(tmp, "build.log");
  fs.writeFileSync(logFile, "compiling...\nerror: missing semicolon\n", "utf8");
  const emitRes = await emitLocalEvent(
    {
      repo: "Fracital/infra",
      step: "lint",
      exitCode: 1,
      branch: "main",
      sha: "abcdef1234",
      log: logFile,
    },
    { stateDir: tmp, sendChat }
  );
  assert.equal(emitRes.emitted.length, 1);
  assert.equal(sent.length, 1);
  assert.ok(sent[0].includes("[CI RED] local Fracital/infra lint@main"));
  assert.ok(sent[0].includes("error: missing semicolon"));

  // 2) Inbox spool file processing (valid + malformed)
  const paths = getStatePaths(tmp);
  fs.writeFileSync(
    path.join(paths.inboxDir, "01-hook.json"),
    JSON.stringify({
      repo: "Fracital/infra",
      step: "lint",
      branch: "main",
      exitCode: 0,
      state: "success",
      runId: "local-ok-1",
    }),
    "utf8"
  );
  fs.writeFileSync(path.join(paths.inboxDir, "02-bad.json"), "{not-valid-json", "utf8");

  const inboxRes = await processInboxDir({ stateDir: tmp, sendChat });
  assert.equal(inboxRes.processed, 1);
  assert.equal(inboxRes.failed, 1);
  assert.equal(inboxRes.emitted.length, 1);
  assert.equal(sent.length, 2);
  assert.ok(sent[1].includes("[CI GREEN] local Fracital/infra lint@main recovered (run local-ok-1)"));
  assert.equal(fs.existsSync(path.join(paths.inboxDir, "01-hook.json")), false);
  assert.equal(fs.existsSync(path.join(paths.inboxDir, "02-bad.json")), false);

  // 3) wrap command failing -> exits with exact code and emits last 25 lines
  const wrapFail = await runWrapCommand(
    [process.execPath, "-e", "for (let i = 1; i <= 30; i++) console.log('out-' + i); process.exit(7);"],
    { repo: "Fracital/infra", step: "unit", branch: "main", stateDir: tmp, sendChat, streamOutput: false }
  );
  assert.equal(wrapFail.exitCode, 7);
  assert.equal(wrapFail.logTail.length, 25);
  assert.equal(wrapFail.logTail[0], "out-6");
  assert.equal(wrapFail.logTail[24], "out-30");
  assert.equal(sent.length, 3);
  assert.ok(sent[2].includes("[CI RED] local Fracital/infra unit@main"));
  assert.ok(sent[2].includes("exit 7"));

  // 4) wrap command succeeding after failure -> emits [CI GREEN] recovery
  const wrapOk = await runWrapCommand([process.execPath, "-e", "console.log('all good');"], {
    repo: "Fracital/infra",
    step: "unit",
    branch: "main",
    stateDir: tmp,
    sendChat,
    streamOutput: false,
  });
  assert.equal(wrapOk.exitCode, 0);
  assert.equal(sent.length, 4);
  assert.ok(sent[3].includes("[CI GREEN] local Fracital/infra unit@main recovered"));

  // 5) formatAlertMessage guarantees plain ASCII output
  const msg = formatAlertMessage({
    type: "red",
    source: "local",
    repo: "Fracital/infra",
    workflowOrBranch: "test",
    runId: "r1",
    error: "bad \u2014 dash",
  });
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(msg), false);

  fs.rmSync(tmp, { recursive: true, force: true });
});

test("resolveOwnerAgentForRepo and buildCosCiTriagePrompt map repos and include history and handoff rules", () => {
  assert.equal(resolveOwnerAgentForRepo("Fracital/holyWisp"), "2411d36b-d176-4ac1-ad5c-993c757cc7ed");
  assert.equal(resolveOwnerAgentForRepo("Fracital/powerMouse"), "01a8cacf-b620-46f7-81e6-911a9275fb20");
  assert.equal(resolveOwnerAgentForRepo("Fracital/vibeOS"), "d02e8dfa-ffb7-4737-905a-0b3ab7206e65");
  assert.equal(resolveOwnerAgentForRepo("Fracital/KrunkNative"), "036e8c31-eabc-4b8a-91b6-4315a5a1fe84");
  assert.equal(resolveOwnerAgentForRepo("Fracital/CantSeeGravity"), "c83b9aa3-e36d-495d-989c-24b829f94229");
  assert.equal(resolveOwnerAgentForRepo("Fracital/unknown-repo"), "cc2d7e88-3b3b-467b-84ff-d5587c44944c");

  const prompt = buildCosCiTriagePrompt(
    {
      source: "holywisp",
      repo: "Fracital/powerMouse",
      workflowOrBranch: "master",
      runId: "run-999",
      sha: "48f7716abc",
      step: "lint",
      exitCode: 1,
      error: "step 'lint' exited 1",
      url: "https://ci.eli.gift/runs/run-999",
      logTail: ["src/vdom/scopedCssWasm.ts:593:7 no-useless-assignment"],
    },
    {
      repoPath: "/home/dev/src/powermouse",
      recentCommits: "48f7716 fix wasm\n1234567 prev commit",
      commitStat: "48f7716 fix wasm\n src/vdom/scopedCssWasm.ts | 2 +-",
      ownerAgentId: "01a8cacf-b620-46f7-81e6-911a9275fb20",
    }
  );
  assert.ok(prompt.includes("Fracital/powerMouse"));
  assert.ok(prompt.includes("48f7716abc"));
  assert.ok(prompt.includes("lint (exit 1)"));
  assert.ok(prompt.includes("no-useless-assignment"));
  assert.ok(prompt.includes("1234567 prev commit"));
  assert.ok(prompt.includes("01a8cacf-b620-46f7-81e6-911a9275fb20"));
  assert.ok(prompt.includes("never use npm"));
});

test("reconcileObservations dispatches COS triage only on new red events and tolerates unavailable COS", async () => {
  const state = createEmptyState();
  const sent = [];
  const triaged = [];
  const sendChat = async (msg) => {
    sent.push(msg);
  };
  const dispatchCosTriage = async (event) => {
    triaged.push(event);
    if (event.runId === "r-ok") {
      return {
        ok: true,
        inputId: "inp-1",
        model: DEFAULT_COS_CI_MODEL,
        reasoningEffort: DEFAULT_COS_CI_EFFORT,
      };
    }
    return { ok: false, skipped: true, reason: "cos_unavailable" };
  };

  // Dry run must NOT dispatch COS triage.
  await reconcileObservations(
    state,
    [
      {
        source: "holywisp",
        repo: "Fracital/holyWisp",
        branch: "master",
        workflowOrBranch: "master",
        trackKey: "holywisp:Fracital/holyWisp:master",
        runId: "r-dry",
        dedupeKey: "holywisp:Fracital/holyWisp:master:r-dry",
        outcome: "red",
        state: "failure",
        sha: "aaaa111",
        step: "test",
        exitCode: 8,
        error: "failed",
        url: "https://ci.eli.gift/runs/r-dry",
      },
    ],
    { dryRun: true, sendChat, dispatchCosTriage, fetchLogs: async () => [] }
  );
  assert.equal(triaged.length, 0);

  // Real red event dispatches COS triage and appends status line.
  await reconcileObservations(
    state,
    [
      {
        source: "holywisp",
        repo: "Fracital/holyWisp",
        branch: "master",
        workflowOrBranch: "master",
        trackKey: "holywisp:Fracital/holyWisp:master",
        runId: "r-ok",
        dedupeKey: "holywisp:Fracital/holyWisp:master:r-ok",
        outcome: "red",
        state: "failure",
        sha: "bbbb222",
        step: "test",
        exitCode: 8,
        error: "failed",
        url: "https://ci.eli.gift/runs/r-ok",
      },
    ],
    { sendChat, dispatchCosTriage, fetchLogs: async () => ["boom"] }
  );
  assert.equal(triaged.length, 1);
  // Dual delivery on red CI: lil xan + holyWisp agent.
  assert.equal(sent.length, 2);
  assert.ok(sent[0].includes("ai triage: ChatGPT 6.2 (instant) dispatched (input inp-1)"));

  // Green recovery must NOT dispatch COS triage.
  await reconcileObservations(
    state,
    [
      {
        source: "holywisp",
        repo: "Fracital/holyWisp",
        branch: "master",
        workflowOrBranch: "master",
        trackKey: "holywisp:Fracital/holyWisp:master",
        runId: "r-green",
        dedupeKey: "holywisp:Fracital/holyWisp:master:r-green",
        outcome: "green",
        state: "success",
        sha: "cccc333",
        url: "https://ci.eli.gift/runs/r-green",
      },
    ],
    { sendChat, dispatchCosTriage, fetchLogs: async () => [] }
  );
  assert.equal(triaged.length, 1);
  assert.equal(sent.length, 3);

  // Unavailable COS must still deliver the alert cleanly.
  await reconcileObservations(
    state,
    [
      {
        source: "holywisp",
        repo: "Fracital/powerMouse",
        branch: "master",
        workflowOrBranch: "master",
        trackKey: "holywisp:Fracital/powerMouse:master",
        runId: "r-down",
        dedupeKey: "holywisp:Fracital/powerMouse:master:r-down",
        outcome: "red",
        state: "failure",
        sha: "dddd444",
        step: "lint",
        exitCode: 1,
        error: "lint fail",
        url: "https://ci.eli.gift/runs/r-down",
      },
    ],
    { sendChat, dispatchCosTriage, fetchLogs: async () => ["err"] }
  );
  assert.equal(triaged.length, 2);
  assert.equal(sent.length, 5);
  assert.ok(sent[3].includes("ai triage: skipped (cos_unavailable)"));
});

test("defaultDispatchCosTriage refreshes models on 409 and retries with model override", async () => {
  const calls = [];
  const modelsNotLoaded = () => {
    const err = new Error(
      "COS POST /v1/inputs failed (409): the app has not read this account's models yet; refresh them in the app"
    );
    err.statusCode = 409;
    return err;
  };
  let postCount = 0;
  const res = await defaultDispatchCosTriage(
    {
      source: "holywisp",
      repo: "Fracital/holyWisp",
      workflowOrBranch: "master",
      runId: "r-409-refresh",
      sha: "1234567",
      step: "test",
      exitCode: 1,
      error: "boom",
    },
    {
      readCreds: () => ({ port: 12345, token: "tok" }),
      collectGit: async () => ({ repoPath: "", recentCommits: "", commitStat: "" }),
      request: async (method, route, body) => {
        calls.push({ method, route, body });
        if (method === "POST" && route === "/v1/inputs") {
          postCount += 1;
          if (postCount === 1) throw modelsNotLoaded();
          return { ok: true };
        }
        if (method === "GET" && route === "/v1/models") {
          return { models: [] };
        }
        throw new Error(`unexpected ${method} ${route}`);
      },
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.modelsRefreshed, true);
  assert.equal(res.fallback, undefined);
  assert.equal(res.model, DEFAULT_COS_CI_MODEL);
  assert.equal(res.reasoningEffort, DEFAULT_COS_CI_EFFORT);
  assert.equal(calls.length, 3);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[0].route, "/v1/inputs");
  assert.equal(calls[0].body.model, "gpt-instant-fallback");
  assert.equal(calls[0].body.reasoningEffort, "none");
  assert.equal(calls[1].method, "GET");
  assert.equal(calls[1].route, "/v1/models");
  assert.equal(calls[2].method, "POST");
  assert.equal(calls[2].route, "/v1/inputs");
  assert.equal(calls[2].body.model, "gpt-instant-fallback");
  assert.equal(calls[2].body.reasoningEffort, "none");
  assert.notEqual(calls[2].body.id, calls[0].body.id);
});

test("defaultDispatchCosTriage falls back without model/reasoningEffort when 409 persists after refresh", async () => {
  const calls = [];
  const modelsNotLoaded = () => {
    const err = new Error(
      "COS POST /v1/inputs failed (409): the app has not read this account's models yet; refresh them in the app"
    );
    err.statusCode = 409;
    return err;
  };
  let postCount = 0;
  const res = await defaultDispatchCosTriage(
    {
      source: "holywisp",
      repo: "Fracital/powerMouse",
      workflowOrBranch: "master",
      runId: "r-409-fallback",
      sha: "abcdef0",
      step: "lint",
      exitCode: 1,
      error: "lint fail",
    },
    {
      readCreds: () => ({ port: 12345, token: "tok" }),
      collectGit: async () => ({ repoPath: "", recentCommits: "", commitStat: "" }),
      request: async (method, route, body) => {
        calls.push({ method, route, body });
        if (method === "POST" && route === "/v1/inputs") {
          postCount += 1;
          if (postCount <= 2) throw modelsNotLoaded();
          return { ok: true };
        }
        if (method === "GET" && route === "/v1/models") {
          throw new Error("models endpoint unavailable");
        }
        throw new Error(`unexpected ${method} ${route}`);
      },
    }
  );

  assert.equal(res.ok, true);
  assert.equal(res.modelsRefreshed, true);
  assert.equal(res.fallback, true);
  assert.equal(res.model, "default");
  assert.equal(res.reasoningEffort, "default");
  assert.equal(calls.length, 4);
  assert.equal(calls[0].method, "POST");
  assert.equal(calls[1].method, "GET");
  assert.equal(calls[1].route, "/v1/models");
  assert.equal(calls[2].method, "POST");
  assert.equal(calls[2].body.model, "gpt-instant-fallback");
  assert.equal(calls[2].body.reasoningEffort, "none");
  assert.equal(calls[3].method, "POST");
  assert.equal(calls[3].route, "/v1/inputs");
  assert.equal("model" in calls[3].body, false);
  assert.equal("reasoningEffort" in calls[3].body, false);
  assert.ok(typeof calls[3].body.text === "string" && calls[3].body.text.includes("Fracital/powerMouse"));
  assert.notEqual(calls[3].body.id, calls[2].body.id);
});

test("defaultDispatchCosTriage retries once without projectId on HTTP 500", async () => {
  const calls = [];
  let attempt = 0;
  const res = await defaultDispatchCosTriage(
    {
      source: "holywisp",
      repo: "Fracital/holyWisp",
      branch: "master",
      sha: "abcdef123456",
      runId: "run-500",
      step: "build",
      exitCode: 1,
      error: "boom",
      url: "https://ci.eli.gift/runs/run-500",
    },
    {
      readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
      collectGit: async () => ({ repoPath: "/home/dev/src/holyWisp", commitStat: "", recentCommits: "" }),
      request: async (method, route, body) => {
        calls.push({ method, route, body });
        attempt += 1;
        if (attempt === 1) {
          const err = new Error("COS POST /v1/inputs failed (500): internal_error");
          err.statusCode = 500;
          throw err;
        }
        return { ok: true, id: body.id, sessionId: "sess-no-proj" };
      },
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.droppedProjectId, true);
  assert.equal(calls.length, 2);
  assert.ok(calls[0].body.projectId);
  assert.equal("projectId" in calls[1].body, false);
  assert.equal(calls[1].body.model, "gpt-instant-fallback");
  assert.equal(calls[1].body.reasoningEffort, "none");
});
