import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const antigravityDir = path.join(repoRoot, "patches", "antigravity");
const require = createRequire(import.meta.url);

const personaMod = require(path.join(antigravityDir, "personaMod.js"));
const accountProxy = require(path.join(antigravityDir, "accountProxy.js"));

const EXACT_PROMPT_ERROR =
  'The subagent Remote MCP Server Builder (self) with id "80178a90..." encountered an error and has either stopped or failed to start execution: RESOURCE_EXHAUSTED (code 429): Individual quota reached. Please upgrade your subscription to increase your limits. Resets in 48h41m42s.';

const ALL_ACCOUNTS_QUOTA_ERROR =
  'The subagent Remote MCP Server Builder (self) with id "90178a90..." encountered an error and has either stopped or failed to start execution: RESOURCE_EXHAUSTED (code 429): Quota exhausted for model gemini-4-neon-medium across all accounts: default (group weekly 0% ...), dingallen47 (...), peyton (...), carollisaalexander51-gmail.com (...). Earliest usable: 2026-12-24T22:24:41.000Z';

test("isSubagentQuotaExhaustedText detects quota/429/rate-limit errors case-insensitively without false-positiving on normal text", () => {
  assert.equal(personaMod.isSubagentQuotaExhaustedText(EXACT_PROMPT_ERROR), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText(ALL_ACCOUNTS_QUOTA_ERROR), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("Quota exhausted for model gemini-4-neon-medium across all accounts"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("Earliest usable: 2026-12-24T22:24:41.000Z"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("resource_exhausted: try again later"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("Individual quota reached for this account"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("Daily quota reached"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("HTTP 429 Too Many Requests"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("upstream rate_limit exceeded"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("Hit rate limit on worker"), true);
  assert.equal(personaMod.isSubagentQuotaExhaustedText("error 429", { isErrorNotice: true }), true);

  // Normal subagent message mentioning line 429 should not trigger when not an error notice.
  assert.equal(
    personaMod.isSubagentQuotaExhaustedText("Edited line 429 of live.js and tests passed.", { isErrorNotice: false }),
    false
  );
  assert.equal(personaMod.isSubagentQuotaExhaustedText("Build succeeded with 0 errors."), false);
});

test("parseQuotaResetDurationMs and cooldown tracker parse reset times, expose state, and expire cleanly", () => {
  personaMod.resetSubagentQuotaCooldowns();
  const parsedMs = personaMod.parseQuotaResetDurationMs(EXACT_PROMPT_ERROR);
  assert.equal(parsedMs, ((48 * 60 + 41) * 60 + 42) * 1000);
  assert.equal(personaMod.parseQuotaResetDurationMs("Resets in 5m30s"), (5 * 60 + 30) * 1000);
  assert.equal(personaMod.parseQuotaResetDurationMs("Retry after 90s"), 90 * 1000);
  assert.equal(personaMod.parseQuotaResetDurationMs("No duration here"), 0);
  assert.equal(personaMod.parseQuotaResetDurationMs("user12m@gmail.com failed"), 0);

  const isoNowMs = Date.parse("2026-12-22T22:24:41.000Z");
  const isoDurationMs = personaMod.parseQuotaResetDurationMs(ALL_ACCOUNTS_QUOTA_ERROR, isoNowMs);
  assert.equal(isoDurationMs, 48 * 60 * 60 * 1000);

  const isoEntry = personaMod.markSubagentModelQuotaExhausted("gemini-4-neon-medium", {
    nowMs: isoNowMs,
    errorText: ALL_ACCOUNTS_QUOTA_ERROR,
    subagentId: "90178a90-1111-2222-3333-444455556666",
    role: "Remote MCP Server Builder",
  });
  assert.ok(isoEntry);
  assert.equal(isoEntry.resetAtMs, Date.parse("2026-12-24T22:24:41.000Z"));
  personaMod.resetSubagentQuotaCooldowns();

  const t0 = 1_700_000_000_000;
  const entry = personaMod.markSubagentModelQuotaExhausted("Gemini Neon (Medium)", {
    nowMs: t0,
    errorText: EXACT_PROMPT_ERROR,
    subagentId: "80178a90-1111-2222-3333-444455556666",
    role: "Remote MCP Server Builder",
  });
  assert.ok(entry);
  assert.equal(entry.model, "gemini-4-neon-medium");
  assert.equal(entry.resetAtMs, t0 + parsedMs);

  // Alias lookup works across display label and canonical id.
  assert.equal(personaMod.isSubagentModelQuotaExhausted("Gemini Neon (Medium)", t0 + 1000), true);
  assert.equal(personaMod.isSubagentModelQuotaExhausted("gemini-4-neon-medium", t0 + 1000), true);
  assert.equal(personaMod.isSubagentModelQuotaExhausted("Gemini Helium (Medium)", t0 + 1000), false);

  const state = personaMod.getSubagentQuotaCooldownState(t0 + 1000);
  assert.equal(state.count, 1);
  assert.equal(state.models[0].model, "gemini-4-neon-medium");
  assert.equal(state.models[0].role, "Remote MCP Server Builder");
  assert.ok(state.models[0].remainingMs > 0);
  assert.ok(state.models[0].remainingText.startsWith("48h"));

  // Auto-expires once resetAtMs passes.
  assert.equal(personaMod.isSubagentModelQuotaExhausted("Gemini Neon (Medium)", t0 + parsedMs + 1), false);
  assert.equal(personaMod.getSubagentQuotaCooldownState(t0 + parsedMs + 1).count, 0);
});

test("buildAutoQuotaFallbackCall respawns pinned subagent on inherit when parent model is healthy and preserves exact brief", () => {
  personaMod.resetSubagentQuotaCooldowns();
  const t0 = 1_700_000_100_000;
  const originalPrompt = "Build the remote MCP server with TLS and unit tests in patches/antigravity/remoteMcpServer.js.";

  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "<USER_REQUEST>\nBuild remote MCP server\n</USER_REQUEST>" }] },
        {
          role: "model",
          parts: [
            {
              functionCall: {
                id: "call_1",
                name: "invoke_subagent",
                args: {
                  TypeName: "self",
                  Role: "Remote MCP Server Builder",
                  Model: "Gemini Neon (Medium)",
                  Workspace: "inherit",
                  Prompt: originalPrompt,
                },
              },
            },
            {
              functionCall: {
                id: "call_2",
                name: "invoke_subagent",
                args: {
                  TypeName: "self",
                  Role: "Docs Writer",
                  Model: "Gemini Helium (Medium)",
                  Prompt: "Update README",
                },
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              functionResponse: {
                id: "call_1",
                name: "invoke_subagent",
                response: { conversationId: "80178a90-aaaa-bbbb-cccc-111122223333" },
              },
            },
            {
              functionResponse: {
                id: "call_2",
                name: "invoke_subagent",
                response: { conversationId: "99990000-aaaa-bbbb-cccc-444455556666" },
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              text: `<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-22T21:40:00Z sender=system priority=HIGH content=${EXACT_PROMPT_ERROR}\n</SYSTEM_MESSAGE>`,
            },
            {
              text: "<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-22T21:40:01Z sender=99990000-aaaa-bbbb-cccc-444455556666 priority=HIGH content=Docs updated.\n</SYSTEM_MESSAGE>",
            },
          ],
        },
      ],
    },
  };

  const repl = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs: t0,
    parentModel: "gemini-helium-medium",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
  });

  assert.ok(repl, "expected automatic quota fallback call");
  assert.equal(repl.calls.length, 1);
  assert.equal(repl.exhausted.length, 0);
  const fc = repl.calls[0];
  assert.equal(fc.name, "invoke_subagent");
  assert.equal(fc.args.Role, "Remote MCP Server Builder");
  assert.equal(fc.args.TypeName, "self");
  assert.equal(fc.args.Workspace, "inherit");
  assert.equal(fc.args.Model, "inherit");
  assert.ok(fc.args.Prompt.startsWith(originalPrompt));
  assert.ok(fc.args.Prompt.includes("[auto-quota-retry:root=80178a90-aaaa-bbbb-cccc-111122223333;prev=80178a90-aaaa-bbbb-cccc-111122223333;attempt=1;"));
  assert.equal(personaMod.isSubagentModelQuotaExhausted("Gemini Neon (Medium)", t0 + 1000), true);

  // Once replacement call is recorded in history, it does not re-trigger and old error is scrubbed while sibling output stays intact.
  reqObj.request.contents.push({ role: "model", parts: [{ functionCall: fc }] });
  assert.equal(
    personaMod.buildAutoQuotaFallbackCall(reqObj, {
      nowMs: t0 + 1000,
      parentModel: "gemini-helium-medium",
    }),
    null
  );
  const scrubbed = personaMod.scrubQuotaRetriedSubagentOutputs(reqObj);
  assert.equal(scrubbed, 1);
  assert.ok(reqObj.request.contents[3].parts[0].text.includes("[quota error handled; subagent respawned on fallback model]"));
  assert.ok(reqObj.request.contents[3].parts[1].text.includes("Docs updated."));
});

test("buildAutoQuotaFallbackCall uses ORCHESTRATOR_FALLBACK_MODEL_MAP when inherited orchestrator model is exhausted and enforces retry cap", () => {
  personaMod.resetSubagentQuotaCooldowns();
  const t0 = 1_700_000_200_000;
  const brief = "Audit edge routing and report findings.";

  const contents = [
    { role: "user", parts: [{ text: "<USER_REQUEST>\nAudit edge routing\n</USER_REQUEST>" }] },
    {
      role: "model",
      parts: [
        {
          functionCall: {
            id: "c0",
            name: "invoke_subagent",
            args: { TypeName: "self", Role: "Edge Auditor", Model: "inherit", Prompt: brief },
          },
        },
      ],
    },
    {
      role: "user",
      parts: [{ functionResponse: { id: "c0", name: "invoke_subagent", response: { conversationId: "sub-0" } } }],
    },
    {
      role: "user",
      parts: [
        {
          text: '<SYSTEM_MESSAGE>\nThe subagent Edge Auditor (self) with id "sub-0" encountered an error and has either stopped or failed to start execution: RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 2h0m0s.\n</SYSTEM_MESSAGE>',
        },
      ],
    },
  ];
  const reqObj = { request: { contents } };

  // Attempt 1: parent is gemini-pro-orchestrator-neon (maps to gemini-4-neon-medium). Both get cooled down; picks Gemini Helium (Medium).
  const r1 = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs: t0,
    parentModel: "gemini-pro-orchestrator-neon",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
    maxRetries: 3,
  });
  assert.ok(r1 && r1.calls.length === 1);
  assert.equal(personaMod.isSubagentModelQuotaExhausted("gemini-pro-orchestrator-neon", t0 + 1000), true);
  assert.equal(personaMod.isSubagentModelQuotaExhausted("gemini-4-neon-medium", t0 + 1000), true);
  assert.notEqual(r1.calls[0].args.Model, "Gemini Neon (Medium)");
  assert.notEqual(r1.calls[0].args.Model, "inherit");
  assert.ok(r1.calls[0].args.Prompt.startsWith(brief));

  // Push attempt 1 -> fails with 429 -> Attempt 2
  contents.push(
    { role: "model", parts: [{ functionCall: r1.calls[0] }] },
    { role: "user", parts: [{ functionResponse: { id: r1.calls[0].id, name: "invoke_subagent", response: { conversationId: "sub-1" } } }] },
    {
      role: "user",
      parts: [
        {
          text: '<SYSTEM_MESSAGE>\nThe subagent Edge Auditor (self) with id "sub-1" encountered an error and has either stopped or failed to start execution: 429 rate limit exceeded. Resets in 30m.\n</SYSTEM_MESSAGE>',
        },
      ],
    }
  );
  const r2 = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs: t0 + 2000,
    parentModel: "gemini-pro-orchestrator-neon",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
    maxRetries: 3,
  });
  assert.ok(r2 && r2.calls.length === 1);
  assert.notEqual(r2.calls[0].args.Model, r1.calls[0].args.Model);
  assert.ok(r2.calls[0].args.Prompt.startsWith(brief));
  assert.equal((r2.calls[0].args.Prompt.match(/\[auto-quota-retry:/g) || []).length, 1);

  // Push attempt 2 -> fails with 429 -> Attempt 3
  contents.push(
    { role: "model", parts: [{ functionCall: r2.calls[0] }] },
    { role: "user", parts: [{ functionResponse: { id: r2.calls[0].id, name: "invoke_subagent", response: { conversationId: "sub-2" } } }] },
    {
      role: "user",
      parts: [
        {
          text: '<SYSTEM_MESSAGE>\nThe subagent Edge Auditor (self) with id "sub-2" encountered an error and has either stopped or failed to start execution: quota reached (429). Resets in 10m.\n</SYSTEM_MESSAGE>',
        },
      ],
    }
  );
  const r3 = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs: t0 + 4000,
    parentModel: "gemini-pro-orchestrator-neon",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
    maxRetries: 3,
  });
  assert.ok(r3 && r3.calls.length === 1);
  assert.notEqual(r3.calls[0].args.Model, r2.calls[0].args.Model);

  // Push attempt 3 -> fails with 429 -> Retry cap reached (no infinite loop!)
  contents.push(
    { role: "model", parts: [{ functionCall: r3.calls[0] }] },
    { role: "user", parts: [{ functionResponse: { id: r3.calls[0].id, name: "invoke_subagent", response: { conversationId: "sub-3" } } }] },
    {
      role: "user",
      parts: [
        {
          text: '<SYSTEM_MESSAGE>\nThe subagent Edge Auditor (self) with id "sub-3" encountered an error and has either stopped or failed to start execution: RESOURCE_EXHAUSTED (code 429). Resets in 1h.\n</SYSTEM_MESSAGE>',
        },
      ],
    }
  );
  const r4 = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs: t0 + 6000,
    parentModel: "gemini-pro-orchestrator-neon",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
    maxRetries: 3,
  });
  assert.ok(r4);
  assert.equal(r4.calls.length, 0);
  assert.equal(r4.exhausted.length, 1);
  assert.equal(r4.exhausted[0].reason, "retry_cap_reached");
  assert.equal(r4.exhausted[0].attempt, 3);
  assert.equal(r4.exhausted[0].maxRetries, 3);

  const appended = personaMod.appendQuotaFallbackExhaustedNotice(reqObj, r4.exhausted);
  assert.equal(appended, true);
  const lastTurn = contents[contents.length - 1];
  const noticePart = lastTurn.parts.find((p) => typeof p.text === "string" && p.text.includes("[Orchestrator Quota Auto-Fallback Exhausted]"));
  assert.ok(noticePart, "expected exhaustion notice appended to parent turn");
  assert.ok(noticePart.text.includes("Edge Auditor"));
  assert.ok(noticePart.text.includes("3/3"));
  assert.ok(noticePart.text.includes("Earliest usable:"));
});

test("buildAutoQuotaFallbackCall handles all-accounts ISO earliest-usable quota exhaustion and preserves reset timestamp", () => {
  personaMod.resetSubagentQuotaCooldowns();
  const nowMs = Date.parse("2026-12-22T22:24:41.000Z");
  const brief = "Wire remote MCP server OAuth discovery.";
  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "<USER_REQUEST>\nWire remote MCP\n</USER_REQUEST>" }] },
        {
          role: "model",
          parts: [
            {
              functionCall: {
                id: "call_iso_1",
                name: "invoke_subagent",
                args: {
                  TypeName: "self",
                  Role: "Remote MCP Server Builder",
                  Model: "inherit",
                  Prompt: brief,
                },
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              functionResponse: {
                id: "call_iso_1",
                name: "invoke_subagent",
                response: { conversationId: "90178a90-aaaa-bbbb-cccc-111122223333" },
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              text: `<SYSTEM_MESSAGE>\n${ALL_ACCOUNTS_QUOTA_ERROR}\n</SYSTEM_MESSAGE>`,
            },
          ],
        },
      ],
    },
  };

  const repl = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs,
    parentModel: "gemini-pro-orchestrator-neon",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
  });
  assert.ok(repl && repl.calls.length === 1);
  assert.equal(repl.retriedSubagents[0].resetAtIso, "2026-12-24T22:24:41.000Z");
  assert.equal(personaMod.isSubagentModelQuotaExhausted("gemini-4-neon-medium", nowMs + 1000), true);
  assert.notEqual(repl.calls[0].args.Model, "Gemini Neon (Medium)");
  assert.notEqual(repl.calls[0].args.Model, "inherit");
  assert.ok(repl.calls[0].args.Prompt.startsWith(brief));
});

test("Settings/Mods UI control and proxy endpoint are wired with default on", () => {
  const liveSrc = fs.readFileSync(path.join(antigravityDir, "live.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(antigravityDir, "live.css"), "utf8");
  const proxySrc = fs.readFileSync(path.join(antigravityDir, "accountProxy.js"), "utf8");

  assert.match(liveSrc, /orchestratorQuotaFallback:\s*false/);
  assert.match(liveSrc, /id:\s*"orchestratorQuotaFallback"[\s\S]*?title:\s*"Auto-fallback on quota exhausted"/);
  assert.match(liveSrc, /\/_agy\/orchestrator\/quota-cooldowns/);
  assert.match(liveSrc, /data-agy-quota-cooldowns/);
  assert.match(cssSrc, /\.agy-quota-cooldowns-bar\s*\{/);
  assert.match(cssSrc, /\.agy-quota-cooldown-chip\s*\{/);
  assert.match(proxySrc, /isSubagentQuotaFallbackEnabled\(\)/);
  assert.match(proxySrc, /earlyPath === "\/_agy\/orchestrator\/quota-cooldowns"/);
  assert.match(proxySrc, /personaMod\.buildAutoQuotaFallbackCall\(/);
});
