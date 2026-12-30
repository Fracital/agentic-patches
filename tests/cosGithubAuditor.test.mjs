import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  formatCosModelLabel,
  DEFAULT_COS_AUDIT_MODEL,
  FALLBACK_COS_AUDIT_MODELS,
  parseCosAuditVerdict,
  redactDiffSecrets,
  buildCommitAuditPrompt,
  buildPrAuditPrompt,
  buildNonBlockingStatusDescription,
  formatSignoffCommentBody,
  formatAuditChatMessage,
  postNonBlockingCommitStatus,
  postAuditCheckRun,
  postCommitSignoffComment,
  postPrAuditCommentAndCheckWorkflows,
  dispatchAndCollectCosAudit,
  dispatchDirectChatGptAudit,
  notifyAuditChats,
  reconcileCommitAndPrAudits,
  resolveCosProjectForRepo,
  auditCommit,
  auditPr,
  resolveOwnerAgentForRepo,
} from "../tools/cos-github-auditor.mjs";
import {
  signGhAppJwt,
  getRepoInstallationToken,
  clearGhAppCaches,
} from "../tools/gh-app-auth.mjs";

test("formatCosModelLabel maps model IDs and efforts accurately", () => {
  assert.equal(DEFAULT_COS_AUDIT_MODEL, "gpt-6");
  assert.deepEqual(FALLBACK_COS_AUDIT_MODELS, ["gpt-6", "gpt-5-6"]);
  assert.equal(formatCosModelLabel("gpt-6", "none"), "ChatGPT 6 (instant)");
  assert.equal(formatCosModelLabel("gpt-5-6", "high"), "ChatGPT 5.6 (high)");
  assert.equal(formatCosModelLabel("gpt-6-2-thinking-wm", "none"), "ChatGPT 6.2 Sol (instant)");
  assert.equal(formatCosModelLabel("gpt-6-2-thinking-wm", "low"), "ChatGPT 6.2 Sol (low)");
  assert.equal(formatCosModelLabel("gpt-6-2-thinking-wm", "high"), "ChatGPT 6.2 Sol (high)");
  assert.equal(formatCosModelLabel("gpt-6-2", "none"), "ChatGPT 6.2 (instant)");
  assert.equal(formatCosModelLabel("default", "default"), "ChatGPT (default)");
  assert.equal(formatCosModelLabel("custom-model", "medium"), "custom-model (medium)");
});

test("parseCosAuditVerdict parses JSON, key-value text, and freeform fallback", () => {
  const jsonRes = parseCosAuditVerdict(
    '```json\n{"verdict":"APPROVED","safe_to_ship":true,"summary":"Clean patch","insights":["Zero leaks","Tests pass"]}\n```'
  );
  assert.equal(jsonRes.verdict, "APPROVED");
  assert.equal(jsonRes.safeToShip, true);
  assert.equal(jsonRes.summary, "Clean patch");
  assert.deepEqual(jsonRes.insights, ["Zero leaks", "Tests pass"]);

  const kvRes = parseCosAuditVerdict(
    [
      "VERDICT: NEEDS_ATTENTION",
      "SAFE_TO_SHIP: no",
      "SUMMARY: Missing error check on timeout",
      "INSIGHTS:",
      "- Timeout path drops response",
      "- Add regression test",
      "WORKFLOW_ACTIONS:",
      "- Rerun ci.yml",
    ].join("\n")
  );
  assert.equal(kvRes.verdict, "NEEDS_ATTENTION");
  assert.equal(kvRes.safeToShip, false);
  assert.equal(kvRes.summary, "Missing error check on timeout");
  assert.deepEqual(kvRes.insights, ["Timeout path drops response", "Add regression test"]);
  assert.deepEqual(kvRes.workflowActions, ["Rerun ci.yml"]);

  const freeRes = parseCosAuditVerdict("Looks solid overall with one tiny nit.");
  assert.equal(freeRes.verdict, "APPROVED_WITH_NOTES");
  assert.equal(freeRes.safeToShip, true);
  assert.equal(freeRes.summary, "Looks solid overall with one tiny nit.");
});

test("redactDiffSecrets redacts secret lines and enforces plain ASCII", () => {
  const out = redactDiffSecrets(
    "+const api_key = 'sk-1234567890abcdef123456';\n+const ok = 'hello \u2014 world';",
    4000
  );
  assert.ok(out.includes("+ [REDACTED_POTENTIAL_SECRET]"));
  assert.ok(!out.includes("sk-1234567890abcdef123456"));
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(out), false);
});

test("postNonBlockingCommitStatus always posts success for completed audits and caps description at 140 chars", async () => {
  const calls = [];
  const execImpl = async (bin, args) => {
    calls.push({ bin, args });
    return { stdout: JSON.stringify({ url: "https://api.github.com/statuses/abc" }) };
  };

  const res = await postNonBlockingCommitStatus({
    repo: "Fracital/agentic-patches",
    sha: "abc1234",
    verdict: "NEEDS_ATTENTION",
    modelLabel: "ChatGPT 6.2 Sol (low)",
    summary: "x".repeat(220),
    targetUrl: "https://ci.eli.gift/runs/1",
    execImpl,
    ghAppConfig: { configured: false },
  });

  assert.equal(res.ok, true);
  assert.equal(res.state, "success");
  assert.equal(res.context, "chatgpt-audit/signoff");
  assert.ok(res.description.length <= 140);
  assert.ok(res.description.startsWith("ChatGPT 6.2 Sol (low) advisory (non-blocking)"));
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(res.description), false);
  assert.equal(calls.length, 1);
  assert.ok(calls[0].args.includes("state=success"));
  assert.ok(calls[0].args.includes("context=chatgpt-audit/signoff"));
});

test("formatSignoffCommentBody renders rich GFM table, alert callout, findings, walkthrough, checklist, and stays plain ASCII", () => {
  const body = formatSignoffCommentBody({
    kind: "commit",
    repo: "Fracital/holyWisp",
    sha: "5fd22a648373cda68191f0a40ac84b92ada6ca61",
    modelLabel: "ChatGPT 6.2 Sol (instant)",
    model: "gpt-6-2-thinking-wm",
    effort: "none",
    verdict: "APPROVED",
    riskLevel: "LOW",
    safeToShip: true,
    summary: "Widened GitHub App token buffers to 1024 bytes in hw_ci_ghapp.c and hw_ci.c.",
    walkthrough: [{ file: "src/mcp/hw_ci_ghapp.c", area: "security", impact: "HIGH", summary: "Raised token buffers from 256 to 1024 bytes" }],
    findings: [{ severity: "LOW", location: "src/mcp/hw_ci.c:3365", title: "Log error body", detail: "Check run failure only logs HTTP code", fix: "Log first 120 bytes of response" }],
    checklist: [{ item: "Bounds, memory, and error handling", passed: true, note: "Checked all 5 buffers" }],
    insights: ["No regressions found"],
    ciUrl: "https://ci.eli.gift/runs/42",
    inputId: "inp-123",
    sessionId: "sess-456",
  });
  assert.ok(body.includes("| Verdict | Safe to Ship | Risk | Reviewer | CI |"));
  assert.ok(body.includes("> [!TIP]"));
  assert.ok(body.includes("### Findings"));
  assert.ok(body.includes("### Change Walkthrough"));
  assert.ok(body.includes("Verification Checklist (1/1 passed)"));
  assert.ok(body.includes("ChatGPT 6.2 Sol (instant)"));
  assert.ok(body.includes("No regressions found"));
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(body), false);
});

test("parseCosAuditVerdict parses rich JSON with walkthrough, findings, checklist, and long summary", () => {
  const longSummary = "Detailed technical summary. ".repeat(20);
  const parsed = parseCosAuditVerdict(
    "```json\n" +
      JSON.stringify({
        verdict: "NEEDS_ATTENTION",
        safe_to_ship: false,
        risk_level: "HIGH",
        summary: longSummary,
        walkthrough: [{ file: "a.c", area: "security", impact: "HIGH", summary: "Fixed bounds" }],
        findings: [{ severity: "HIGH", location: "a.c:12", title: "OOB read", detail: "Unchecked len", fix: "Check len <= cap" }],
        checklist: [{ item: "Security", passed: false, note: "Needs fix" }],
        insights: ["Verify bounds"],
      }) +
      "\n```"
  );
  assert.equal(parsed.verdict, "NEEDS_ATTENTION");
  assert.equal(parsed.safeToShip, false);
  assert.equal(parsed.riskLevel, "HIGH");
  assert.ok(parsed.summary.length > 300);
  assert.equal(parsed.walkthrough.length, 1);
  assert.equal(parsed.findings[0].severity, "HIGH");
  assert.equal(parsed.checklist[0].passed, false);
});

test("dispatchAndCollectCosAudit falls back to GET /v1/sessions/:id/events when stream text is empty", async () => {
  const res = await dispatchAndCollectCosAudit("audit prompt", {
    readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
    projectId: "proj-1",
    request: async (method, route, body) => {
      if (method === "POST" && route === "/v1/inputs") {
        if (body.projectId) {
          const err = new Error("internal_error");
          err.statusCode = 500;
          throw err;
        }
        return { ok: true, id: body.id, sessionId: "sess-fb" };
      }
      if (method === "GET" && route.includes("/v1/sessions/sess-fb/events")) {
        return {
          events: [{ role: "assistant", text: '```json\n{"verdict":"APPROVED","safe_to_ship":true,"risk_level":"LOW","summary":"Recovered from events endpoint"}\n```' }],
        };
      }
      return {};
    },
    streamEvents: async () => ({ stopReason: "end", events: [] }),
  });
  assert.equal(res.ok, true);
  assert.equal(res.parsed.verdict, "APPROVED");
  assert.equal(res.parsed.summary, "Recovered from events endpoint");
});

test("dispatchAndCollectCosAudit handles 409 refresh, resolves sessionId, and streams assistant verdict", async () => {
  const calls = [];
  let postCount = 0;
  let lastPostId = "";
  const res = await dispatchAndCollectCosAudit("audit prompt", {
    readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
    request: async (method, route, body) => {
      calls.push({ method, route, body });
      if (method === "POST" && route === "/v1/inputs") {
        postCount += 1;
        lastPostId = body.id;
        if (postCount === 1) {
          const err = new Error("the app has not read this account's models yet");
          err.statusCode = 409;
          throw err;
        }
        return { ok: true, id: body.id };
      }
      if (method === "GET" && route === "/v1/models") {
        return { state: "ready" };
      }
      if (method === "GET" && route.startsWith("/v1/inputs")) {
        return { inputs: [{ id: lastPostId, sessionId: "sess-99", state: "running" }] };
      }
      return {};
    },
    streamEvents: async (sid) => {
      assert.equal(sid, "sess-99");
      return {
        stopReason: "turn_end",
        events: [
          {
            role: "assistant",
            text: "VERDICT: APPROVED\nSAFE_TO_SHIP: yes\nSUMMARY: All checks clean\nINSIGHTS:\n- Scoped change",
          },
        ],
      };
    },
    model: "gpt-6-2-thinking-wm",
    reasoningEffort: "low",
    pollIntervalMs: 1,
  });

  assert.equal(res.ok, true);
  assert.equal(res.sessionId, "sess-99");
  assert.equal(res.modelLabel, "ChatGPT 6.2 Sol (low)");
  assert.equal(res.parsed.verdict, "APPROVED");
  assert.equal(res.parsed.safeToShip, true);
  assert.ok(calls.some((c) => c.method === "GET" && c.route === "/v1/models"));
});

test("dispatchAndCollectCosAudit retries on default model when COS picker fails to confirm model", async () => {
  const posts = [];
  const res = await dispatchAndCollectCosAudit("audit prompt", {
    readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
    request: async (method, route, body) => {
      if (method === "POST" && route === "/v1/inputs") {
        posts.push(body);
        return { ok: true, id: body.id, sessionId: `sess-${posts.length}` };
      }
      return {};
    },
    streamEvents: async () => ({
      stopReason: "input_failed",
      inputFailure: {
        state: "failed",
        error: "Requested model or reasoning could not be confirmed (the picker showed nothing readable after choosing gpt-6-2-thinking-wm/none)",
      },
      events: [],
    }),
    model: "gpt-6-2-thinking-wm",
    reasoningEffort: "none",
  });
  assert.equal(res.ok, true);
  assert.equal(res.fallback, true);
  assert.equal(res.modelLabel, "ChatGPT (default)");
  assert.equal(posts.length, 2);
  assert.equal(posts[1].model, undefined);
});

test("dispatchAndCollectCosAudit reads /v1/models when configured and falls back to gpt-5-6 on 409 model_unknown", async () => {
  const posts = [];
  const routes = [];
  const res = await dispatchAndCollectCosAudit("audit prompt", {
    readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
    request: async (method, route, body) => {
      routes.push(`${method} ${route}`);
      if (method === "POST" && route === "/v1/inputs") {
        posts.push(body);
        if (posts.length === 1) {
          const err = new Error("model_unknown");
          err.statusCode = 409;
          throw err;
        }
        return { ok: true, id: body.id, sessionId: "sess-fb" };
      }
      if (method === "GET" && route === "/v1/models") {
        return {
          state: "ready",
          models: [
            { id: "gpt-6", efforts: ["none", "medium", "high"] },
            { id: "gpt-5-6", efforts: ["none", "medium", "high"] },
          ],
        };
      }
      return {};
    },
    streamEvents: async (sid) => {
      assert.equal(sid, "sess-fb");
      return {
        stopReason: "turn_end",
        events: [
          {
            role: "assistant",
            text: "VERDICT: APPROVED\nSAFE_TO_SHIP: yes\nSUMMARY: Fallback worked",
          },
        ],
      };
    },
    model: "gpt-6",
    reasoningEffort: "none",
  });
  assert.equal(res.ok, true);
  assert.equal(res.model, "gpt-5-6");
  assert.equal(res.modelLabel, "ChatGPT 5.6 (instant)");
  assert.equal(posts.length, 2);
  assert.equal(posts[1].model, "gpt-5-6");
  assert.equal(routes[0], "GET /v1/models");
});

test("dispatchAndCollectCosAudit respects COS_AUDIT_MODEL env override and picks listed model", async () => {
  const prev = process.env.COS_AUDIT_MODEL;
  process.env.COS_AUDIT_MODEL = "gpt-5-6";
  try {
    const posts = [];
    const res = await dispatchAndCollectCosAudit("audit prompt", {
      readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
      request: async (method, route, body) => {
        if (method === "GET" && route === "/v1/models") {
          return {
            state: "ready",
            models: [
              { id: "gpt-6", efforts: ["none", "medium", "high"] },
              { id: "gpt-5-6", efforts: ["none", "medium", "high"] },
            ],
          };
        }
        if (method === "POST" && route === "/v1/inputs") {
          posts.push(body);
          return { ok: true, id: body.id, sessionId: "sess-env" };
        }
        return {};
      },
      streamEvents: async () => ({
        stopReason: "turn_end",
        events: [{ role: "assistant", text: "VERDICT: APPROVED\nSAFE_TO_SHIP: yes\nSUMMARY: Env override ok" }],
      }),
    });
    assert.equal(res.ok, true);
    assert.equal(posts[0].model, "gpt-5-6");
    assert.equal(res.modelLabel, "ChatGPT 5.6 (instant)");
  } finally {
    if (prev === undefined) delete process.env.COS_AUDIT_MODEL;
    else process.env.COS_AUDIT_MODEL = prev;
  }
});

test("notifyAuditChats routes directly to repo owner by default and includes coordinator only when requested", async () => {
  const sent = [];
  const sendChat = async (msg, id) => {
    sent.push({ msg, id });
  };
  await notifyAuditChats({
    repo: "Fracital/powerMouse",
    message: "hello",
    chatId: "cc2d7e88-3b3b-467b-84ff-d5587c44944c",
    sendChat,
  });
  assert.deepEqual(
    sent.map((s) => s.id),
    ["3c586f6a-7b0b-4998-8791-7af6fcb7cb60"]
  );

  sent.length = 0;
  await notifyAuditChats({
    repo: "Fracital/powerMouse",
    message: "hello both",
    chatId: "cc2d7e88-3b3b-467b-84ff-d5587c44944c",
    includeCoordinator: true,
    sendChat,
  });
  assert.deepEqual(
    sent.map((s) => s.id),
    ["3c586f6a-7b0b-4998-8791-7af6fcb7cb60", "cc2d7e88-3b3b-467b-84ff-d5587c44944c"]
  );

  sent.length = 0;
  await notifyAuditChats({
    repo: "Fracital/agentic-patches",
    message: "hello self",
    chatId: "63c7b80c-4ae1-44d1-ac1d-c45396c0879d",
    includeCoordinator: true,
    sendChat,
  });
  assert.deepEqual(
    sent.map((s) => s.id),
    ["63c7b80c-4ae1-44d1-ac1d-c45396c0879d"]
  );
  assert.equal(resolveOwnerAgentForRepo("Fracital/CantSeeGravity"), "88edda33-fc71-43da-aced-f88b17c81748");
});

test("reconcileCommitAndPrAudits seeds once, dedupes commits, and re-audits PR on new head SHA", async () => {
  const state = {};
  const audited = [];
  const auditCommitFn = async (c) => {
    audited.push(`c:${c.repo}@${c.sha}`);
    return { ok: true, verdict: "APPROVED", modelLabel: "ChatGPT 6.2 Sol (instant)" };
  };
  const auditPrFn = async (p) => {
    audited.push(`p:${p.repo}#${p.prNumber}`);
    return { ok: true, verdict: "APPROVED", modelLabel: "ChatGPT 6.2 Sol (instant)" };
  };

  // Seed pass emits nothing
  const s1 = await reconcileCommitAndPrAudits(
    state,
    {
      commits: [{ repo: "Fracital/holyWisp", sha: "aaa111" }],
      prs: [{ repo: "Fracital/holyWisp", prNumber: 7, headSha: "bbb222" }],
    },
    { seedOnly: true, auditCommitFn, auditPrFn }
  );
  assert.equal(s1.seeded.length, 2);
  assert.equal(audited.length, 0);

  // Repeat with same SHAs audits nothing
  const s2 = await reconcileCommitAndPrAudits(
    state,
    {
      commits: [{ repo: "Fracital/holyWisp", sha: "aaa111" }],
      prs: [{ repo: "Fracital/holyWisp", prNumber: 7, headSha: "bbb222" }],
    },
    { seedOnly: false, auditCommitFn, auditPrFn }
  );
  assert.equal(s2.audited.length, 0);

  // New commit + updated PR head SHA trigger audits
  const s3 = await reconcileCommitAndPrAudits(
    state,
    {
      commits: [{ repo: "Fracital/holyWisp", sha: "ccc333" }],
      prs: [{ repo: "Fracital/holyWisp", prNumber: 7, headSha: "ddd444" }],
    },
    { seedOnly: false, auditCommitFn, auditPrFn }
  );
  assert.equal(s3.audited.length, 2);
  assert.deepEqual(audited, ["c:Fracital/holyWisp@ccc333", "p:Fracital/holyWisp#7"]);
});

test("auditCommit and auditPr end-to-end mocked pipeline posts non-blocking status, comments, and dual notifications", async () => {
  const ghCalls = [];
  const notified = [];
  const execImpl = async (bin, args) => {
    ghCalls.push({ bin, args });
    if (args.includes("comments")) {
      return { stdout: JSON.stringify({ html_url: "https://github.com/Fracital/powerMouse/comment/1" }) };
    }
    if (args[0] === "run" && args[1] === "list") {
      return { stdout: JSON.stringify([{ databaseId: 555, conclusion: "failure", status: "completed" }]) };
    }
    return { stdout: "{}" };
  };

  const cRes = await auditCommit({
    repo: "Fracital/powerMouse",
    sha: "deadbeef1234",
    branch: "master",
    ciUrl: "https://ci.eli.gift/runs/r1",
    getContext: async () => ({
      author: "David Reed",
      message: "optimize vdom",
      stat: "src/vdom/a.ts | 2 +-",
      diff: "+export const fast = true;",
    }),
    dispatchAudit: async () => ({
      ok: true,
      model: "gpt-6-2-thinking-wm",
      effort: "low",
      modelLabel: "ChatGPT 6.2 Sol (low)",
      inputId: "inp-1",
      sessionId: "sess-1",
      parsed: { verdict: "APPROVED", safeToShip: true, summary: "Clean perf win", insights: ["No leaks"] },
    }),
    sendChat: async (msg, id, title) => notified.push({ id, msg, title }),
    execImpl,
    ghAppConfig: { configured: false },
  });
  assert.equal(cRes.ok, true);
  assert.equal(cRes.status.state, "success");
  assert.equal(notified.length, 1);
  assert.equal(notified[0].id, "3c586f6a-7b0b-4998-8791-7af6fcb7cb60");
  assert.ok(!notified[0].msg.includes("[AI AUDIT]"));
  assert.ok(notified[0].msg.startsWith("### `Fracital/powerMouse`"));
  assert.ok(notified[0].msg.includes("| Verdict | Risk | Safe to Ship | Reviewer |"));
  assert.ok(notified[0].msg.includes("ChatGPT 6.2 Sol (low)"));
  assert.equal(notified[0].title, "holyWisp Audit: powerMouse @ deadbee - APPROVED");

  notified.length = 0;
  ghCalls.length = 0;
  const pRes = await auditPr({
    repo: "Fracital/powerMouse",
    prNumber: 42,
    rerunFailedWorkflows: true,
    getContext: async () => ({
      prNumber: 42,
      title: "Faster CSS",
      body: "Speeds up selector matching",
      author: "e9x",
      authorAssociation: "OWNER",
      baseRef: "master",
      headRef: "feat/fast-css",
      headSha: "feedface9876",
      checksSummary: "ci: failure",
      url: "https://github.com/Fracital/powerMouse/pull/42",
      diff: "+fastCss()",
    }),
    dispatchAudit: async () => ({
      ok: true,
      model: "gpt-6-2-thinking-wm",
      effort: "none",
      modelLabel: "ChatGPT 6.2 Sol (instant)",
      inputId: "inp-2",
      sessionId: "sess-2",
      parsed: {
        verdict: "APPROVED_WITH_NOTES",
        safeToShip: true,
        summary: "Looks safe; rerun flake",
        insights: ["No secrets"],
        workflowActions: ["Rerun ci"],
      },
    }),
    sendChat: async (msg, id, title) => notified.push({ id, msg, title }),
    execImpl,
    ghAppConfig: { configured: false },
  });
  assert.equal(pRes.ok, true);
  assert.deepEqual(pRes.prComment.rerunIds, [555]);
  assert.equal(pRes.prComment.status.state, "success");
  assert.equal(notified.length, 1);
  assert.equal(notified[0].id, "3c586f6a-7b0b-4998-8791-7af6fcb7cb60");
  assert.ok(!notified[0].msg.includes("[AI PR AUDIT]"));
  assert.ok(notified[0].msg.startsWith("### `Fracital/powerMouse#42`"));
  assert.ok(notified[0].msg.includes("| Verdict | Safe to Ship | Reviewer |"));
  assert.equal(notified[0].title, "holyWisp Audit: powerMouse#42 - APPROVED_WITH_NOTES");
  assert.ok(ghCalls.some((c) => c.args[0] === "run" && c.args[1] === "rerun"));
});

test("signGhAppJwt creates valid RS256 JWT and getRepoInstallationToken caches tokens", async () => {
  clearGhAppCaches();
  const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const pem = privateKey.export({ type: "pkcs8", format: "pem" });
  const nowSec = 1_800_000_000;
  const jwt = signGhAppJwt({ appId: "123456", pem, nowSec });
  const parts = jwt.split(".");
  assert.equal(parts.length, 3);

  const verifier = crypto.createVerify("RSA-SHA256");
  verifier.update(`${parts[0]}.${parts[1]}`);
  verifier.end();
  const sigBuf = Buffer.from(parts[2].replace(/-/g, "+").replace(/_/g, "/"), "base64");
  assert.equal(verifier.verify(publicKey, sigBuf), true);

  const payload = JSON.parse(Buffer.from(parts[1].replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));
  assert.equal(payload.iss, "123456");
  assert.equal(payload.iat, nowSec - 60);
  assert.equal(payload.exp, nowSec + 540);

  let fetchCount = 0;
  const fetchImpl = async (url) => {
    fetchCount += 1;
    if (url.endsWith("/installation")) {
      return { ok: true, status: 200, json: async () => ({ id: 98765 }), text: async () => "" };
    }
    return {
      ok: true,
      status: 201,
      json: async () => ({
        token: "ghs_test_token_123",
        expires_at: new Date((nowSec + 3600) * 1000).toISOString(),
      }),
      text: async () => "",
    };
  };

  const cfg = { configured: true, appId: "123456", appSlug: "holywisp-ci", pem };
  const t1 = await getRepoInstallationToken({ repo: "Fracital/holyWisp", config: cfg, fetchImpl, nowMs: nowSec * 1000 });
  assert.equal(t1.token, "ghs_test_token_123");
  assert.equal(t1.installationId, 98765);
  assert.equal(t1.cached, false);
  assert.equal(fetchCount, 2);

  const t2 = await getRepoInstallationToken({ repo: "Fracital/holyWisp", config: cfg, fetchImpl, nowMs: (nowSec + 30) * 1000 });
  assert.equal(t2.token, "ghs_test_token_123");
  assert.equal(t2.cached, true);
  assert.equal(fetchCount, 2);
});

test("postAuditCheckRun never posts failure conclusion and skips when app unconfigured", async () => {
  const skipped = await postAuditCheckRun({
    repo: "Fracital/holyWisp",
    sha: "deadbeef",
    ghAppConfig: { configured: false },
  });
  assert.equal(skipped.skipped, true);

  const calls = [];
  const ghAppRequest = async (req) => {
    calls.push(req);
    return { id: 42, html_url: "https://github.com/Fracital/holyWisp/runs/42" };
  };
  const cfg = { configured: true, appId: "123456", appSlug: "holywisp-ci", pem: "KEY" };

  const resNeeds = await postAuditCheckRun({
    repo: "Fracital/holyWisp",
    sha: "deadbeef",
    verdict: "NEEDS_ATTENTION",
    modelLabel: "ChatGPT 6.2 Sol (instant)",
    summary: "Check OOB bounds",
    ghAppConfig: cfg,
    ghAppRequest,
  });
  assert.equal(resNeeds.ok, true);
  assert.equal(resNeeds.conclusion, "neutral");
  assert.equal(calls[0].endpoint, "repos/Fracital/holyWisp/check-runs");
  assert.equal(calls[0].body.conclusion, "neutral");

  const resOk = await postAuditCheckRun({
    repo: "Fracital/holyWisp",
    sha: "deadbeef",
    verdict: "APPROVED",
    modelLabel: "ChatGPT 6.2 Sol (instant)",
    summary: "Clean",
    ghAppConfig: cfg,
    ghAppRequest,
  });
  assert.equal(resOk.conclusion, "success");
});

test("resolveCosProjectForRepo matches case-insensitively and dispatchAndCollectCosAudit reuses sessionId with projectId fallback", async () => {
  const tmpProjects = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "cos-proj-")), "projects.json");
  fs.writeFileSync(
    tmpProjects,
    JSON.stringify([
      {
        id: "proj-kn",
        name: "krunknative",
        path: "/home/user/src/KrunkNative",
        chatgpt: { id: "g-p-6b00c607b1588191accf9bab22b47dd0" },
      },
    ])
  );
  const proj = resolveCosProjectForRepo("Fracital/KrunkNative", { projectsPath: tmpProjects });
  assert.ok(proj && proj.projectId);
  assert.equal(proj.chatgptProjectId, "g-p-6b00c607b1588191accf9bab22b47dd0");
  fs.rmSync(path.dirname(tmpProjects), { recursive: true, force: true });

  const posts = [];
  let attempt = 0;
  const res = await dispatchAndCollectCosAudit("audit prompt", {
    readCreds: () => ({ baseUrl: "http://127.0.0.1:9999", token: "tok" }),
    projectId: "proj-1",
    sessionId: "stale-sess",
    request: async (method, route, body) => {
      if (method === "POST" && route === "/v1/inputs") {
        attempt += 1;
        posts.push(body);
        if (attempt === 1) {
          const err = new Error("session not found");
          err.statusCode = 404;
          throw err;
        }
        return { ok: true, id: body.id, sessionId: "fresh-sess" };
      }
      return {};
    },
    streamEvents: async (sid) => {
      assert.equal(sid, "fresh-sess");
      return {
        stopReason: "turn_end",
        events: [{ role: "assistant", text: "VERDICT: APPROVED\nSAFE_TO_SHIP: yes\nSUMMARY: ok" }],
      };
    },
  });
  assert.equal(res.ok, true);
  assert.equal(res.sessionId, "fresh-sess");
  assert.equal(posts.length, 2);
  assert.equal(posts[0].sessionId, "stale-sess");
  assert.equal(posts[1].sessionId, undefined);
  assert.equal(posts[1].projectId, "proj-1");
});

test("follow_up_tasks parse cleanly, render collapsible prompts, and auto-dispatch capped at 3", async () => {
  const parsed = parseCosAuditVerdict(
    "```json\n" +
      JSON.stringify({
        verdict: "NEEDS_ATTENTION",
        safe_to_ship: false,
        risk_level: "HIGH",
        summary: "Sparse array bug needs test and fix.",
        follow_up_tasks: [
          { kind: "fix", title: "Fix length vs capacity", target_agent: "powerMouse", prompt: "Fix rust/js2wasm/src/compiler.rs:7656" },
          { kind: "test", title: "Add sparse array test", target_agent: "", prompt: "Run cargo test sparse" },
          { kind: "verify", title: "Check edge case 1", prompt: "Verify edge 1" },
          { kind: "deep_inspect", title: "Check edge case 2", prompt: "Verify edge 2" },
        ],
      }) +
      "\n```"
  );
  assert.equal(parsed.followUpTasks.length, 4);
  const body = formatSignoffCommentBody({
    kind: "commit",
    repo: "Fracital/powerMouse",
    sha: "b4fb6f5",
    modelLabel: "ChatGPT (default)",
    verdict: "NEEDS_ATTENTION",
    summary: "Sparse array bug.",
    followUpTasks: parsed.followUpTasks.slice(0, 3),
    followUpDispatches: [
      { ok: true, targetAgent: "01a8cacf-b620-46f7-81e6-911a9275fb20" },
      { ok: true, targetAgent: "01a8cacf-b620-46f7-81e6-911a9275fb20" },
      { ok: true, targetAgent: "01a8cacf-b620-46f7-81e6-911a9275fb20" },
    ],
  });
  assert.ok(body.includes("### Follow-Up Verification & Next Steps"));
  assert.ok(body.includes("<details><summary>Follow-up prompt</summary>"));
  assert.ok(body.includes("(dispatched)"));

  const sent = [];
  const res = await auditCommit({
    repo: "Fracital/powerMouse",
    sha: "b4fb6f5",
    branch: "master",
    ghAppConfig: { configured: false },
    getContext: async () => ({ author: "vida", message: "sparse arrays", stat: "", diff: "" }),
    dispatchAudit: async () => ({
      ok: true,
      model: "default",
      effort: "default",
      modelLabel: "ChatGPT (default)",
      parsed,
    }),
    postStatus: async () => ({ ok: true, state: "success" }),
    postComment: async () => ({ ok: true, htmlUrl: "https://example.com/c/1" }),
    postCheckRun: async () => ({ ok: true, htmlUrl: "https://example.com/r/1" }),
    sendChat: async (msg, id, title) => sent.push({ msg, id, title }),
  });
  assert.equal(res.followUpDispatches.length, 3);
  assert.equal(sent.filter((s) => s.title && s.title.startsWith("Audit Follow-Up:")).length, 3);
  assert.ok(sent.every((s) => !s.msg.includes("[AUTO FOLLOW-UP FROM AI AUDIT]")));
  assert.ok(sent.filter((s) => s.msg.includes("- **Kind:**")).length === 3);
});

test("buildCommitAuditPrompt and buildPrAuditPrompt request deep multi-paragraph technical analysis", () => {
  const commitPrompt = buildCommitAuditPrompt({
    repo: "Fracital/holyWisp",
    branch: "main",
    sha: "abc1234567890",
    author: "David Reed",
    message: "tighten bounds checks",
    stat: "src/a.c | 10 +++++-----",
    diff: "+if (len > cap) return -1;",
  });
  const prPrompt = buildPrAuditPrompt({
    repo: "Fracital/holyWisp",
    prNumber: 101,
    title: "Tighten bounds checks",
    baseRef: "main",
    headRef: "fix/bounds",
    author: "e9x",
    authorAssociation: "OWNER",
    diff: "+if (len > cap) return -1;",
  });

  for (const prompt of [commitPrompt, prPrompt]) {
    assert.ok(!prompt.includes("Detailed 2-4 sentence technical summary"));
    assert.ok(prompt.includes("Comprehensive multi-paragraph technical analysis"));
    assert.ok(prompt.includes("data and control flow"));
    assert.ok(prompt.includes("verification evidence"));
    assert.ok(prompt.includes("File-by-file symbol-level breakdown"));
    assert.ok(prompt.includes("Concrete failure mode"));
    assert.ok(prompt.includes("Actionable patch snippet or exact command"));
    assert.ok(prompt.includes("specific evidence note"));
    assert.equal(/[^\x09\x0A\x20-\x7E]/.test(prompt), false);
  }
  assert.ok(prPrompt.includes("CI and workflow health"));
});

test("formatAuditChatMessage renders full summary, walkthrough (capped at 8), findings details/fixes, checklist, and insights in plain ASCII", () => {
  const walkthrough = Array.from({ length: 10 }, (_, idx) => ({
    file: `src/file${idx + 1}.c`,
    area: "runtime",
    impact: idx % 2 === 0 ? "HIGH" : "LOW",
    summary: `Updated handler ${idx + 1}`,
  }));
  const msg = formatAuditChatMessage({
    kind: "commit",
    repo: "Fracital/holyWisp",
    sha: "1234567890abcdef",
    branch: "main",
    verdict: "NEEDS_ATTENTION",
    riskLevel: "HIGH",
    safeToShip: false,
    modelLabel: "ChatGPT 6.2 Sol (high)",
    summary: "Paragraph one names src/file1.c and handle_req().\n\nParagraph two notes \u2014 missing bounds check.",
    walkthrough,
    findings: [
      {
        severity: "HIGH",
        location: "src/file1.c:42",
        title: "Buffer overflow on header",
        detail: "Header length is copied without comparing against dst_cap.",
        fix: "Check if (hdr_len >= dst_cap) return -EINVAL;",
      },
    ],
    checklist: [
      { item: "Security and secret hygiene", passed: true, note: "No tokens or keys in diff." },
      { item: "Bounds, memory, and error handling", passed: false, note: "src/file1.c:42 lacks cap check." },
    ],
    insights: ["Move cap validation into parse_header()."],
    ciUrl: "https://ci.eli.gift/runs/99",
  });

  assert.ok(msg.includes("Paragraph one names src/file1.c and handle_req()."));
  assert.ok(msg.includes("Paragraph two notes - missing bounds check."));
  assert.ok(msg.includes("**Walkthrough**"));
  assert.ok(msg.includes("- `src/file1.c` (`runtime`, impact `HIGH`): Updated handler 1"));
  assert.ok(msg.includes("- `src/file8.c` (`runtime`, impact `LOW`): Updated handler 8"));
  assert.ok(!msg.includes("src/file9.c"));
  assert.ok(msg.includes("**Findings**"));
  assert.ok(msg.includes("- [HIGH] Buffer overflow on header (`src/file1.c:42`)"));
  assert.ok(msg.includes("  Detail: Header length is copied without comparing against dst_cap."));
  assert.ok(msg.includes("  Fix: Check if (hdr_len >= dst_cap) return -EINVAL;"));
  assert.ok(msg.includes("**Checklist**"));
  assert.ok(msg.includes("- [PASS] Security and secret hygiene: No tokens or keys in diff."));
  assert.ok(msg.includes("- [FAIL] Bounds, memory, and error handling: src/file1.c:42 lacks cap check."));
  assert.ok(msg.includes("**Insights**"));
  assert.ok(msg.includes("- Move cap validation into parse_header()."));
  assert.equal(/[^\x09\x0A\x20-\x7E]/.test(msg), false);
});

test("dispatchDirectChatGptAudit degrades gracefully on HTTP 403 device check with actionable hint", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cos-audit-403-"));
  const acctPath = path.join(tmpDir, "chatgpt-accounts.json");
  try {
    fs.writeFileSync(
      acctPath,
      JSON.stringify({
        activeId: "cg_1",
        accounts: [
          {
            id: "cg_1",
            source: "chat-on-steroids",
            cookieHeader: "__Secure-next-auth.session-token.0=abc",
          },
        ],
      })
    );

    const res = await dispatchDirectChatGptAudit("audit this diff", {
      accountsPath: acctPath,
      handleProxyRequest: async ({ res: collector }) => {
        collector.writeHead(403, { "Content-Type": "application/json" });
        collector.end(
          JSON.stringify({
            error: "ChatGPT upstream returned HTTP 403",
            detail: '{"detail":"Unusual activity has been detected from your device. Try again later."}',
          })
        );
      },
    });

    assert.equal(res.ok, false);
    assert.equal(res.skipped, true);
    assert.equal(res.reason, "direct_chatgpt_blocked_403");
    assert.equal(res.statusCode, 403);
    assert.equal(res.transport, "chatgpt-direct");
    assert.ok(res.actionableHint.includes("COS_CONTROL_API_ENDPOINT"));
    assert.ok(res.actionableHint.includes("controlApi.enabled=true"));
    assert.ok(res.error.includes("device/anti-bot check"));
    assert.ok(res.error.includes("Unusual activity has been detected"));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("dispatchAndCollectCosAudit returns actionableHint when COS Control API is unavailable", async () => {
  const res = await dispatchAndCollectCosAudit("audit this diff", {
    readCreds: () => null,
    disableDirectFallback: true,
  });
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, "cos_unavailable");
  assert.ok(res.actionableHint.includes("COS_CONTROL_API_ENDPOINT"));
  assert.ok(res.actionableHint.includes("COS_CONFIG_DIR"));
});

test("auditCommit returns no verdict and posts nothing when audit dispatch is skipped or unavailable", async () => {
  let statusCalls = 0;
  let checkRunCalls = 0;
  let commentCalls = 0;
  let notifyCalls = 0;
  const res = await auditCommit({
    repo: "Fracital/agentic-patches",
    sha: "bf136c68be13604115df88556ef33b21d23c8923",
    getContext: async () => ({ author: "vida", message: "test commit", stat: "1 file", diff: "+x" }),
    dispatchAudit: async () => ({
      ok: false,
      skipped: true,
      reason: "cos_unavailable",
      model: "gpt-6",
      effort: "none",
      modelLabel: "ChatGPT 6 (instant)",
    }),
    postStatus: async () => {
      statusCalls += 1;
      return { ok: true };
    },
    postCheckRun: async () => {
      checkRunCalls += 1;
      return { ok: true };
    },
    postComment: async () => {
      commentCalls += 1;
      return { ok: true };
    },
    sendChat: async () => {
      notifyCalls += 1;
    },
  });
  assert.equal(res.ok, false);
  assert.equal(res.skipped, true);
  assert.equal(res.reason, "cos_unavailable");
  assert.equal(res.verdict, null);
  assert.equal(res.safeToShip, null);
  assert.equal(res.summary, null);
  assert.equal(res.status, null);
  assert.equal(res.checkRun, null);
  assert.equal(res.comment, null);
  assert.deepEqual(res.notifications, []);
  assert.equal(statusCalls, 0);
  assert.equal(checkRunCalls, 0);
  assert.equal(commentCalls, 0);
  assert.equal(notifyCalls, 0);
});
