import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertAllowedRepo,
  redactText,
  BOT_AND_AGENT_TOOL_DEFS,
  isBotOrAgentTool,
  handleBotOrAgentTool,
} from "../patches/vibeos-mcp/bot-tools.mjs";

test("assertAllowedRepo enforces allowlist and blocks traversal or external repos", () => {
  assert.equal(assertAllowedRepo("Fracital/holyWisp"), "Fracital/holyWisp");
  assert.equal(assertAllowedRepo("e9x/flying-gorilla"), "e9x/flying-gorilla");
  assert.equal(assertAllowedRepo("y9x/abulxt"), "y9x/abulxt");
  assert.equal(assertAllowedRepo("aireplacedu/kewl"), "aireplacedu/kewl");
  assert.throws(() => assertAllowedRepo("evil/repo"), /not allowlisted/);
  assert.throws(() => assertAllowedRepo("Fracital/../evil"), /Invalid repository/);
  assert.throws(() => assertAllowedRepo("not-a-repo"), /Invalid repository/);
});

test("redactText strips tokens, private keys, and non-ASCII punctuation", () => {
  const input = [
    "key=ghp_1234567890abcdef1234567890",
    "oa=sk-1234567890abcdef123456",
    "auth: Bearer supersecrettoken1234567890",
    "-----BEGIN RSA PRIVATE KEY-----\nMIIB...\n-----END RSA PRIVATE KEY-----",
    "hello \u2014 world",
  ].join("\n");
  const out = redactText(input);
  assert.ok(!out.includes("ghp_1234567890abcdef1234567890"));
  assert.ok(!out.includes("sk-1234567890abcdef123456"));
  assert.ok(!out.includes("supersecrettoken1234567890"));
  assert.ok(!out.includes("BEGIN RSA PRIVATE KEY"));
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(out), false);
});

test("BOT_AND_AGENT_TOOL_DEFS exposes all 12 standalone tools", () => {
  assert.equal(BOT_AND_AGENT_TOOL_DEFS.length, 12);
  for (const t of BOT_AND_AGENT_TOOL_DEFS) {
    assert.equal(isBotOrAgentTool(t.name), true);
  }
  assert.equal(isBotOrAgentTool("vibeos_bash"), false);
});

test("gh_bot_status reports github-app vs gh-cli mode cleanly", async () => {
  const s1 = await handleBotOrAgentTool("gh_bot_status", {}, { ghAppConfig: { configured: false } });
  assert.equal(s1.authMode, "gh-cli");
  assert.equal(s1.setupUrl, "https://ci.eli.gift/github/app/setup");

  const s2 = await handleBotOrAgentTool(
    "gh_bot_status",
    {},
    { ghAppConfig: { configured: true, appId: "777", appSlug: "holywisp-ci", pem: "KEY" } }
  );
  assert.equal(s2.authMode, "github-app");
  assert.equal(s2.appId, "777");
});

test("gh_bot_post_comment and gh_bot_post_check route through GitHub App and never block", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "hw-bot-test-"));
  const auditLogPath = path.join(tmpDir, "audit.jsonl");
  const calls = [];
  const ghAppRequest = async (req) => {
    calls.push(req);
    return { id: 99, html_url: "https://github.com/Fracital/holyWisp/comment/99" };
  };
  const cfg = { configured: true, appId: "777", appSlug: "holywisp-ci", pem: "KEY" };

  try {
    const reply = await handleBotOrAgentTool(
      "gh_bot_post_comment",
      {
        repo: "Fracital/holyWisp",
        pr_number: 12,
        reply_to_comment_id: 34,
        body: "Fixed in next commit (token ghp_1234567890abcdef1234567890)",
      },
      { ghAppConfig: cfg, ghAppRequest, auditLogPath }
    );
    assert.equal(reply.ok, true);
    assert.equal(reply.authMode, "github-app");
    assert.equal(calls[0].endpoint, "repos/Fracital/holyWisp/pulls/12/comments/34/replies");
    assert.ok(!calls[0].body.body.includes("ghp_1234567890"));

    const chk = await handleBotOrAgentTool(
      "gh_bot_post_check",
      {
        repo: "Fracital/holyWisp",
        sha: "deadbeef1234",
        verdict: "NEEDS_ATTENTION",
        summary: "Advisory note",
      },
      { ghAppConfig: cfg, ghAppRequest, auditLogPath }
    );
    assert.equal(chk.ok, true);
    assert.equal(chk.status.state, "success");
    assert.equal(chk.checkRun.conclusion, "neutral");

    assert.equal(fs.existsSync(auditLogPath), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("gh_bot_workflow and gh_bot_audit_batch work with mocked GitHub and CI APIs", async () => {
  const cfg = { configured: true, appId: "777", appSlug: "holywisp-ci", pem: "KEY" };
  const calls = [];
  const ghAppRequest = async (req) => {
    calls.push(req);
    if (req.endpoint.includes("/commits?")) {
      return [{ sha: "aaaaaaa1111111", commit: { author: { name: "vida" }, message: "fix thing" } }];
    }
    if (req.endpoint.includes("/pulls?")) {
      return [{ number: 5, title: "My PR", user: { login: "e9x" }, head: { sha: "bbbbbbb", ref: "feat" } }];
    }
    if (req.endpoint.includes("/actions/runs")) {
      return { workflow_runs: [{ id: 88, name: "ci", head_branch: "master", conclusion: "failure" }] };
    }
    return {};
  };
  const fetchImpl = async () => ({
    ok: true,
    json: async () => [{ id: "hw-1", repo: "Fracital/holyWisp", branch: "master", sha: "aaaaaaa", state: "success" }],
  });

  const wf = await handleBotOrAgentTool(
    "gh_bot_workflow",
    { action: "list_runs", repo: "Fracital/holyWisp" },
    { ghAppConfig: cfg, ghAppRequest, fetchImpl }
  );
  assert.equal(wf.ok, true);
  assert.equal(wf.githubRuns.length, 1);
  assert.equal(wf.holywispRuns.length, 1);

  const batch = await handleBotOrAgentTool(
    "gh_bot_audit_batch",
    { repos: ["Fracital/holyWisp"], recent_commits: 2 },
    { ghAppConfig: cfg, ghAppRequest, fetchImpl }
  );
  assert.equal(batch.ok, true);
  assert.equal(batch.repos[0].commits.length, 1);
  assert.equal(batch.repos[0].openPrs.length, 1);
});

test("agy_agents_list, agy_agents_send, and agy_agents_broadcast invoke agy-agents safely", async () => {
  const execCalls = [];
  const execImpl = async (bin, args) => {
    execCalls.push({ bin, args });
    if (args[0] === "list") return { stdout: JSON.stringify([{ conversationId: "c1", runState: "IDLE" }]) };
    return { stdout: "Delivered" };
  };
  const auth = { owner: "vida", verifiedOwner: true };

  // Non-vida and unverified callers must be rejected
  await assert.rejects(
    () => handleBotOrAgentTool("agy_agents_list", {}, { execImpl }),
    /Forbidden/
  );
  await assert.rejects(
    () =>
      handleBotOrAgentTool(
        "agy_agents_send",
        { target: "c1", message: "sneak" },
        { execImpl, auth: { owner: "someone-else", verifiedOwner: true } }
      ),
    /Forbidden/
  );
  await assert.rejects(
    () =>
      handleBotOrAgentTool(
        "agy_agents_send",
        { target: "c1", message: "unverified" },
        { execImpl, auth: { owner: "vida", verifiedOwner: false } }
      ),
    /Forbidden/
  );

  const listRes = await handleBotOrAgentTool("agy_agents_list", { running_only: true }, { execImpl, auth });
  assert.equal(listRes.ok, true);
  assert.deepEqual(execCalls[0].args, ["list", "--json", "--running"]);

  const sendRes = await handleBotOrAgentTool(
    "agy_agents_send",
    { target: "powermouse", message: "hello agent" },
    { execImpl, auth, auditLogPath: path.join(os.tmpdir(), "hw-bot-noop.jsonl") }
  );
  assert.equal(sendRes.ok, true);
  assert.equal(sendRes.target, "01a8cacf-b620-46f7-81e6-911a9275fb20");

  const bcRes = await handleBotOrAgentTool(
    "agy_agents_broadcast",
    { items: [{ target: "c1", message: "m1" }, { target: "c2", message: "m2" }] },
    { execImpl, auth, auditLogPath: path.join(os.tmpdir(), "hw-bot-noop.jsonl") }
  );
  assert.equal(bcRes.ok, true);
  assert.equal(bcRes.count, 2);

  await assert.rejects(
    () =>
      handleBotOrAgentTool(
        "agy_agents_broadcast",
        { items: Array.from({ length: 11 }, (_, i) => ({ target: `c${i}`, message: "x" })) },
        { execImpl, auth }
      ),
    /Maximum 10/
  );
});

test("gh_bot_record_deployment records Wrangler-style deployment with URL and metadata", async () => {
  const calls = [];
  const ghAppRequest = async (req) => {
    calls.push(req);
    return req.endpoint.endsWith("/deployments") ? { id: 55 } : { id: 66 };
  };
  const res = await handleBotOrAgentTool(
    "gh_bot_record_deployment",
    {
      repo: "Fracital/holyWisp",
      ref: "5fd22a6",
      environment: "pm.eli.gift",
      kind: "pm-deploy",
      package_name: "holywisp",
      version: "1.0.0",
    },
    {
      ghAppConfig: { configured: true },
      ghAppRequest,
      auditLogPath: path.join(os.tmpdir(), "hw-bot-dep-noop.jsonl"),
    }
  );
  assert.equal(res.ok, true);
  assert.equal(res.deploymentId, 55);
  assert.equal(res.statusId, 66);
  assert.equal(res.environmentUrl, "https://pm.eli.gift/packages/holywisp");
  assert.equal(calls.length, 2);
});

test("gh_bot_read_ci reads holywisp-ci and GitHub Actions failures with redacted logs and commit diff", async () => {
  const cfg = { configured: true, appId: "6395783", appSlug: "holywisp-bot", pem: "KEY" };
  const fetchImpl = async () => ({
    ok: true,
    json: async () => [
      { id: "6b2ecdab-c54e", repo: "Fracital/holyWisp", sha: "cd66d0205bcc", state: "failure", failedStep: "test" },
    ],
  });
  const execImpl = async (bin, args) => {
    if (bin.endsWith("holywisp")) {
      return { stdout: "line1\ntoken=ghp_1234567890abcdef1234567890\nFAIL test_x" };
    }
    return { stdout: "gh fail log line" };
  };
  const ghAppRequest = async (req) => {
    if (req.endpoint.includes("/commits/")) {
      return {
        commit: { author: { name: "vida" }, message: "fix icon" },
        files: [{ filename: "a.c", patch: "+int x = 1;" }],
      };
    }
    if (req.endpoint.endsWith("/jobs")) {
      return { jobs: [{ name: "build", conclusion: "failure", steps: [{ name: "compile", conclusion: "failure" }] }] };
    }
    return { head_sha: "deadbeef1234", conclusion: "failure", html_url: "https://github.com/Fracital/holyWisp/actions/runs/55" };
  };

  const hwRes = await handleBotOrAgentTool(
    "gh_bot_read_ci",
    { run_id: "6b2ecdab-c54e", log_lines: 10 },
    { ghAppConfig: cfg, ghAppRequest, fetchImpl, execImpl }
  );
  assert.equal(hwRes.ok, true);
  assert.equal(hwRes.source, "holywisp-ci");
  assert.equal(hwRes.failedStep, "test");
  assert.ok(!hwRes.logTail.includes("ghp_1234567890"));
  assert.ok(hwRes.diff.includes("+int x = 1;"));

  const ghRes = await handleBotOrAgentTool(
    "gh_bot_read_ci",
    { repo: "Fracital/holyWisp", run_id: "55", log_lines: 10 },
    { ghAppConfig: cfg, ghAppRequest, fetchImpl, execImpl }
  );
  assert.equal(ghRes.ok, true);
  assert.equal(ghRes.source, "github-actions");
  assert.equal(ghRes.failedStep, "build / compile");
  assert.ok(ghRes.logTail.includes("gh fail log line"));
});

test("gh_bot_dispatch_followups enforces allowlist, redacts secrets, and dispatches to owner agent", async () => {
  const execCalls = [];
  const execImpl = async (bin, args) => {
    execCalls.push({ bin, args });
    return { stdout: "Delivered" };
  };
  const res = await handleBotOrAgentTool(
    "gh_bot_dispatch_followups",
    {
      repo: "Fracital/powerMouse",
      sha: "208f6014",
      tasks: [
        {
          kind: "test",
          title: "Add comment-context lexer test",
          prompt: "Check src/vdom/vdomWorker.ts:797 and skip token ghp_1234567890abcdef1234567890",
        },
      ],
    },
    { execImpl, auth: { owner: "vida", verifiedOwner: true }, auditLogPath: path.join(os.tmpdir(), "hw-bot-followup-noop.jsonl") }
  );
  assert.equal(res.ok, true);
  assert.equal(res.count, 1);
  assert.equal(res.results[0].targetAgent, "01a8cacf-b620-46f7-81e6-911a9275fb20");
  assert.ok(!execCalls[0].args[5].includes("ghp_1234567890"));
  assert.ok(execCalls[0].args[5].includes("Add comment-context lexer test"));

  await assert.rejects(
    () =>
      handleBotOrAgentTool(
        "gh_bot_dispatch_followups",
        { repo: "evil/repo", tasks: [{ prompt: "nope" }] },
        { execImpl, auth: { owner: "vida", verifiedOwner: true } }
      ),
    /not allowlisted/
  );
});
