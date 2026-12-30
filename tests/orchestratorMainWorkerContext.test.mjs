import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

const ESTRO_PERSONA_PATH = "/home/dev/src/estrohelp/internal/persona/kali-epsilon.json";

test("buildMainWorkerContextBlock lists roster names, roles, models, states, and briefs", () => {
  const block = personaMod.buildMainWorkerContextBlock({
    mainWorkerName: "Main Worker",
    roster: [
      {
        name: "main-worker",
        conversationId: "conv-main-001",
        role: "Main Worker",
        model: "Gemini Neon (Medium)",
        state: "working",
        brief: "Wire context injection into personaMod.js and add unit tests.",
      },
      {
        name: "audit-1",
        role: "Site Auditor",
        model: "persona:kali-helium@minimax:MiniMax-M3.1-Flash",
        state: "waiting",
        taskSlice: "Inspect /home/dev/src/agentic-patches/patches/kali-mcp/server.mjs",
      },
      {
        name: "docs-worker",
        role: "Docs Reviewer",
        model: "Gemini Helium (Low)",
        state: "stopped",
        brief: "Check README links",
      },
      {
        name: "old-worker",
        role: "Temp Probe",
        model: "inherit",
        state: "killed",
        brief: "Completed earlier probe",
      },
    ],
    messages: [
      {
        from: "coordinator",
        to: "Main Worker",
        timestamp: "2026-12-20T22:10:00Z",
        text: "Start from personaMod.js without calling manage_subagents first.",
      },
      {
        from: "audit-1",
        text: "@main-worker kali-mcp tests are green.",
      },
      {
        from: "docs-worker",
        to: "audit-1",
        text: "Private note only for audit-1.",
      },
    ],
    goal: {
      summary: "Inject orchestrator roster, board state, goal, and paths at brief composition time.",
      constraints: ["Keep pure function testable without live services", "Plain ASCII punctuation only"],
      outOfScope: ["Do not commit or push", "Do not touch live.js UI styling"],
    },
    repos: ["/home/dev/src/agentic-patches", "/home/dev/src/estrohelp"],
    files: [
      "/home/dev/src/agentic-patches/patches/antigravity/personaMod.js",
      "/home/dev/src/estrohelp/internal/persona/kali-epsilon.json",
    ],
    decisions: ["Reuse existing Gemini request history instead of inventing a second roster store"],
  });

  assert.ok(block.startsWith("<main_worker_context>\n"));
  assert.ok(block.endsWith("\n</main_worker_context>"));

  assert.match(block, /main-worker \(id=conv-main-001, role=Main Worker, model=Gemini Neon \(Medium\), state=working\): brief: Wire context injection into personaMod\.js and add unit tests\./);
  assert.match(block, /audit-1 \(role=Site Auditor, model=persona:kali-helium@minimax:MiniMax-M3\.1-Flash, state=waiting\): brief: Inspect \/home\/dev\/src\/agentic-patches\/patches\/kali-mcp\/server\.mjs/);
  assert.match(block, /docs-worker \(role=Docs Reviewer, model=Gemini Helium \(Low\), state=stopped\): brief: Check README links/);
  assert.match(block, /old-worker \(role=Temp Probe, model=inherit, state=killed\): brief: Completed earlier probe/);

  assert.match(block, /\[2026-12-20T22:10:00Z\] coordinator -> Main Worker: Start from personaMod\.js without calling manage_subagents first\./);
  assert.match(block, /audit-1: @main-worker kali-mcp tests are green\./);
  assert.doesNotMatch(block, /Private note only for audit-1\./);

  assert.match(block, /Goal: Inject orchestrator roster, board state, goal, and paths at brief composition time\./);
  assert.match(block, /Keep pure function testable without live services/);
  assert.match(block, /Do not commit or push/);
  assert.match(block, /Repos: \/home\/dev\/src\/agentic-patches, \/home\/dev\/src\/estrohelp/);
  assert.match(block, /\/home\/dev\/src\/agentic-patches\/patches\/antigravity\/personaMod\.js/);
  assert.match(block, /\/home\/dev\/src\/estrohelp\/internal\/persona\/kali-epsilon\.json/);
  assert.match(block, /Reuse existing Gemini request history instead of inventing a second roster store/);

  assert.doesNotMatch(block, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
});

test("buildMainWorkerContextBlock handles empty roster and empty input without throwing", () => {
  const emptyRoster = personaMod.buildMainWorkerContextBlock({ roster: [], messages: [], goal: "" });
  assert.ok(emptyRoster.includes("## Roster\n- (none)"));
  assert.ok(emptyRoster.includes("## Board messages for primary worker\n- (none)"));
  assert.ok(emptyRoster.includes("- Goal: (none)"));
  assert.ok(emptyRoster.includes("- Repos: (none)"));
  assert.ok(emptyRoster.includes("- Relevant files: (none)"));

  const nullInput = personaMod.buildMainWorkerContextBlock(null);
  assert.ok(nullInput.startsWith("<main_worker_context>"));
  assert.ok(nullInput.endsWith("</main_worker_context>"));
});

test("composeMainWorkerBrief prepends context block once and is idempotent", () => {
  const once = personaMod.composeMainWorkerBrief("Fix the bug in personaMod.js.", {
    roster: [{ name: "worker-1", role: "Tester", model: "inherit", state: "waiting", brief: "Run tests" }],
    goal: "Fix the bug",
  });
  assert.ok(once.includes("<main_worker_context>"));
  assert.ok(once.includes("worker-1"));
  assert.ok(once.endsWith("Fix the bug in personaMod.js."));

  const twice = personaMod.composeMainWorkerBrief(once, {
    roster: [{ name: "worker-2", role: "Other", model: "inherit", state: "working", brief: "Other" }],
  });
  assert.equal(twice, once);
});

test("coordinator request paths auto-inject <main_worker_context> from existing request state", () => {
  const reqObj = {
    request: {
      systemInstruction: {
        parts: [
          {
            text: [
              "<user_information>",
              "Active Workspaces:",
              "- /home/dev/src/agentic-patches",
              "Command Working Directory: /home/dev/src/agentic-patches",
              "</user_information>",
            ].join("\n"),
          },
        ],
      },
      contents: [
        {
          role: "user",
          parts: [{ text: "Update /home/dev/src/agentic-patches/patches/antigravity/personaMod.js for Main Worker." }],
        },
        {
          role: "model",
          parts: [
            {
              functionCall: {
                id: "call_1",
                name: "invoke_subagent",
                args: {
                  TypeName: "self",
                  Role: "Main Worker",
                  Model: "Gemini Neon (Medium)",
                  Prompt: "Implement the context builder.",
                },
              },
            },
            {
              functionCall: {
                id: "call_2",
                name: "swarm",
                args: {
                  action: "add",
                  name: "verifier",
                  model: "Gemini Helium (Low)",
                  brief: "Verify tests pass",
                },
              },
            },
            {
              functionCall: {
                id: "call_3",
                name: "post_message",
                args: {
                  to: "Main Worker",
                  message: "Use pure functions only.",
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
                response: { conversationId: "sub-conv-999" },
              },
            },
            {
              functionResponse: {
                id: "call_2",
                name: "swarm",
                response: { ok: true },
              },
            },
            {
              functionResponse: {
                id: "call_3",
                name: "post_message",
                response: { ok: true },
              },
            },
          ],
        },
      ],
    },
  };

  const coordinatorPersona = {
    id: "kali-neon",
    name: "Kali Neon",
    coordinatorOnly: true,
    system: "KALI_NEON_SYSTEM",
  };
  const workerPersona = {
    id: "kali-helium",
    name: "Kali Helium",
    coordinatorOnly: false,
    system: "KALI_HELIUM_SYSTEM",
  };

  const anth = personaMod.geminiRequestToAnthropicMessages(reqObj, coordinatorPersona, "MiniMax-M4");
  assert.ok(anth.system.includes("<main_worker_context>"));
  assert.ok(anth.system.includes("id=sub-conv-999"));
  assert.ok(anth.system.includes("verifier (role=swarm worker, model=Gemini Helium (Low), state=working): brief: Verify tests pass"));
  assert.ok(anth.system.includes("coordinator -> Main Worker: Use pure functions only."));
  assert.ok(anth.system.includes("/home/dev/src/agentic-patches/patches/antigravity/personaMod.js"));

  const oai = personaMod.geminiRequestToOpenAIChat(reqObj, coordinatorPersona, "MiniMax-M4");
  const oaiSys = oai.messages.find((m) => m.role === "system")?.content || "";
  assert.ok(oaiSys.includes("<main_worker_context>"));
  assert.ok(oaiSys.includes("id=sub-conv-999"));

  const geminiBuf = personaMod.applyPersonaToGeminiBody(Buffer.from(JSON.stringify(reqObj), "utf8"), coordinatorPersona);
  const geminiParsed = JSON.parse(geminiBuf.toString("utf8"));
  const geminiSys = geminiParsed.request.systemInstruction.parts[0].text;
  assert.ok(geminiSys.includes("<main_worker_context>"));
  assert.ok(geminiSys.includes("id=sub-conv-999"));

  const workerAnth = personaMod.geminiRequestToAnthropicMessages(reqObj, workerPersona, "MiniMax-M3.1-Flash");
  assert.ok(!workerAnth.system.includes("<main_worker_context>"));
});

test("orchestrator persona prompt instructs prompting the main worker immediately with the full context block", () => {
  assert.ok(
    personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM.includes("First instruction (context-first dispatch)"),
    "KALI_NEON_ORCHESTRATOR_ADDENDUM must lead with context-first dispatch"
  );
  assert.match(
    personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM,
    /prompt the primary worker immediately with the full <main_worker_context> block/i
  );
  assert.match(
    personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM,
    /rather than spending tool calls on discovery/i
  );

  if (!fs.existsSync(ESTRO_PERSONA_PATH)) return;
  const raw = JSON.parse(fs.readFileSync(ESTRO_PERSONA_PATH, "utf8"));
  assert.match(
    raw.system,
    /^<project_instructions>\nORCHESTRATOR FIRST INSTRUCTION:\nWhen acting as the orchestrator, prompt the Main Worker immediately with the full context block \(roster, briefs, board state, goal, and known paths\) rather than spending tool calls on discovery\./
  );
  assert.doesNotMatch(
    raw.system.slice(0, 350),
    /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/
  );
});
