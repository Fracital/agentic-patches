import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const LIVE_JS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/live.js");

function makeTempPersonaDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-kali-tiers-"));
  for (const [name, obj] of Object.entries(files)) {
    fs.writeFileSync(path.join(dir, name), JSON.stringify(obj, null, 2), "utf8");
  }
  return dir;
}

test("loadPersonas synthesizes kali-neon and kali-helium from kali-epsilon and hides legacy Kali entries from picker", () => {
  const dir = makeTempPersonaDir({
    "kali-epsilon.json": {
      id: "kali-epsilon",
      name: "Kali Epsilon",
      system: "BASE_EPSILON_PROMPT",
      levels: ["low", "medium", "high", "max"],
      vision: false,
      tool_use: true,
      reasoning: true,
    },
    "kali-gamma.json": {
      id: "kali-gamma",
      name: "Kali Gamma",
      system: "BASE_GAMMA_PROMPT",
      levels: ["low", "high", "max"],
    },
    "kali-beta.json": {
      id: "kali-beta",
      name: "Kali Beta",
      system: "BASE_BETA_PROMPT",
      levels: ["low", "high", "max"],
    },
  });
  try {
    const personas = personaMod.loadPersonas([dir]);
    const byId = new Map(personas.map((p) => [p.id, p]));

    const neon = byId.get("kali-neon");
    const helium = byId.get("kali-helium");
    assert.ok(neon, "kali-neon must be synthesized");
    assert.ok(helium, "kali-helium must be synthesized");

    assert.equal(neon.name, "Kali Neon");
    assert.equal(neon.defaultBaseModel, "minimax:MiniMax-M4");
    assert.equal(neon.defaultThinkingLevel, "medium");
    assert.equal(neon.coordinatorOnly, true);
    assert.equal(neon.pickerHidden, false);
    assert.ok(neon.system.includes("BASE_EPSILON_PROMPT"));
    assert.ok(neon.system.includes("Kali Neon coordinator rules"));
    assert.ok(neon.system.includes("concise, descriptive, task-specific Role"));
    assert.ok(neon.system.includes('never use generic names like "Main Worker"'));
    assert.ok(!neon.system.includes('Role "Main Worker"'));
    assert.ok(neon.system.includes("zero orchestrator guts"));
    assert.ok(neon.system.includes("verbatim"));
    assert.ok(neon.system.includes("master"));
    assert.ok(neon.system.includes("mainframe"));
    assert.ok(neon.system.includes("[sticker:"));
    assert.ok(neon.system.includes("Rework and reword tasks for Gemini"));
    assert.ok(neon.system.includes("Keep worker briefs short and hands-off"));
    assert.ok(neon.system.includes("Verify before relaying"));
    assert.ok(neon.system.includes("Your tools are disabled at the proxy layer"));
    assert.ok(neon.system.includes("stripped and hard-blocked at the proxy"));
    assert.ok(neon.system.includes("invoke_subagent"));
    assert.ok(neon.system.includes("send_message"));
    assert.ok(neon.system.includes("read_board"));
    assert.ok(neon.system.includes("post_message"));
    assert.ok(neon.system.includes("swarm_wait"));
    assert.ok(neon.system.includes("Direct swarm and board interaction"));
    assert.ok(!neon.system.includes("manage_subagents"));
    assert.ok(neon.system.includes("First instruction (context-first dispatch)"));
    assert.ok(neon.system.includes("<main_worker_context>"));
    assert.ok(neon.system.includes('TypeName "self"'));
    assert.ok(neon.system.includes("conversationIds"));
    assert.ok(neon.system.includes("Per-task model routing and chaining"));
    assert.ok(!neon.system.includes("STATUS:"));
    assert.ok(neon.system.includes("ignore its output") || neon.system.includes("their output is ignored completely"));
    assert.ok(neon.system.includes("unconditionally"));
    assert.ok(neon.system.includes("Never let a rejecting agent block, cancel, or touch any other running or completed work"));
    assert.ok(neon.system.includes("Automatic refusal detection and Kali fallback"));
    assert.ok(neon.system.includes("Never explore, read files, run shell commands, or edit code yourself"));
    assert.ok(neon.system.includes("all execution must be delegated to workers"));
    assert.ok(neon.system.includes("must still emit a final text answer directly to master"));
    assert.ok(neon.system.includes("Anti-empty-turn rule"));
    assert.ok(neon.system.includes("either visible output text for master or at least one allowed tool call, never neither"));

    assert.equal(helium.name, "Kali Helium");
    assert.equal(helium.defaultBaseModel, "minimax:MiniMax-M3.1-Flash");
    assert.equal(helium.defaultThinkingLevel, "medium");
    assert.equal(helium.coordinatorOnly, false);
    assert.equal(helium.pickerHidden, false);
    assert.ok(helium.system.includes("BASE_EPSILON_PROMPT"));
    assert.ok(helium.system.includes("Kali Helium worker rules"));
    assert.ok(!helium.system.includes("STATUS:"));
    assert.ok(helium.system.includes("claude.md voice"));

    for (const legacyId of ["kali-epsilon", "kali-gamma", "kali-beta"]) {
      assert.equal(byId.get(legacyId)?.pickerHidden, true, `${legacyId} must be pickerHidden`);
    }

    assert.equal(personas[0].id, "kali-catgirl");
    assert.equal(personas[1].id, "kali-neon");
    assert.equal(personas[2].id, "kali-helium");

    const neonSummary = personaMod.sanitizePersonaSummary(neon);
    assert.equal(neonSummary.defaultBaseModel, "minimax:MiniMax-M4");
    assert.equal(neonSummary.defaultThinkingLevel, "medium");
    assert.equal(neonSummary.coordinatorOnly, true);
    assert.equal(neonSummary.pickerHidden, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("getDefaultThinkingLevel honors defaultThinkingLevel for kali-neon and kali-helium", () => {
  const neon = {
    id: "kali-neon",
    defaultThinkingLevel: "medium",
    levels: ["low", "medium", "high", "max"],
    thinking_off: false,
  };
  const helium = {
    id: "kali-helium",
    defaultThinkingLevel: "medium",
    levels: ["low", "medium", "high", "max"],
    thinking_off: false,
  };
  assert.equal(personaMod.getDefaultThinkingLevel(neon, "MiniMax-M4"), "medium");
  assert.equal(personaMod.getDefaultThinkingLevel(helium, "MiniMax-M3.1-Flash"), "medium");
});

test("filterCoordinatorTools keeps only agent/hotbox/swarm control tools for kali-neon and leaves kali-helium untouched", () => {
  const tools = [
    { name: "default_api:run_command" },
    { name: "default_api:read_file" },
    { name: "default_api:edit_file" },
    { name: "default_api:manage_subagents" },
    { name: "default_api:define_subagent" },
    { name: "default_api:read_board" },
    { name: "default_api:update_steps" },
    { name: "default_api:update_focus" },
    { name: "default_api:ask_question" },
    { name: "default_api:schedule" },
    { name: "default_api:manage_task" },
    { name: "default_api:exit_plan_mode" },
    { name: "default_api:enter_plan_mode" },
    { name: "default_api:run_workflow" },
    { name: "stomp_open" },
    { name: "default_api:invoke_subagent" },
    { name: "send_message" },
    { name: "swarm" },
    { name: "post_message" },
    { name: "swarm_wait" },
  ];
  const neonFiltered = personaMod.filterCoordinatorTools(tools, { coordinatorOnly: true });
  assert.deepEqual(
    neonFiltered.map((t) => t.name),
    ["default_api:read_board", "default_api:invoke_subagent", "send_message", "swarm", "post_message", "swarm_wait"]
  );

  const heliumFiltered = personaMod.filterCoordinatorTools(tools, { coordinatorOnly: false });
  assert.equal(heliumFiltered.length, tools.length);

  const nonAgenticTools = [{ name: "custom_lookup" }];
  assert.deepEqual(
    personaMod.filterCoordinatorTools(nonAgenticTools, { coordinatorOnly: true }),
    []
  );

  const geminiReq = Buffer.from(
    JSON.stringify({
      request: {
        contents: [{ role: "user", parts: [{ text: "go" }] }],
        tools: [{ functionDeclarations: tools }],
      },
    }),
    "utf8"
  );
  const neonGemini = JSON.parse(
    personaMod.applyPersonaToGeminiBody(geminiReq, { id: "kali-neon", system: "Kali Neon", coordinatorOnly: true }).toString("utf8")
  );
  assert.deepEqual(
    neonGemini.request.tools[0].functionDeclarations.map((t) => t.name),
    ["default_api:read_board", "default_api:invoke_subagent", "send_message", "swarm", "post_message", "swarm_wait"]
  );
  const heliumGemini = JSON.parse(
    personaMod.applyPersonaToGeminiBody(geminiReq, { id: "kali-helium", system: "Kali Helium", coordinatorOnly: false }).toString("utf8")
  );
  assert.equal(heliumGemini.request.tools[0].functionDeclarations.length, tools.length);

  assert.equal(personaMod.isKaliCoordinator({ id: "kali-neon", coordinatorOnly: true }), true);
  assert.equal(personaMod.isKaliCoordinator({ id: "kali-helium", coordinatorOnly: false }), false);
  assert.equal(personaMod.isKaliCoordinator({ id: "kali-epsilon", coordinatorOnly: false }), false);
  assert.equal(personaMod.isKaliCoordinator({ id: "gemini-helper", coordinatorOnly: true }), false);

  const anthResp = {
    content: [
      { type: "text", text: "Dispatching now [sticker:2]" },
      { type: "tool_use", id: "t1", name: "run_command", input: { CommandLine: "ls" } },
      { type: "tool_use", id: "t2", name: "send_message", input: { Recipient: "w1", Message: "go" } },
    ],
  };
  const anthCoord = personaMod.anthropicResponseToGemini(anthResp, "MiniMax-M4", null, null, true);
  assert.deepEqual(
    anthCoord.response.candidates[0].content.parts.filter((p) => p.functionCall).map((p) => p.functionCall.name),
    ["send_message"]
  );
  const anthWorker = personaMod.anthropicResponseToGemini(anthResp, "MiniMax-M3.1-Flash", null, null, false);
  assert.deepEqual(
    anthWorker.response.candidates[0].content.parts.filter((p) => p.functionCall).map((p) => p.functionCall.name),
    ["run_command", "send_message"]
  );

  const oaiResp = {
    choices: [
      {
        message: {
          content: "hi",
          tool_calls: [
            { id: "c1", function: { name: "stomp_open", arguments: '{"url":"https://example.com"}' } },
            { id: "c2", function: { name: "swarm", arguments: '{"action":"status"}' } },
          ],
        },
      },
    ],
  };
  const oaiCoord = personaMod.openAIResponseToGemini(oaiResp, "MiniMax-M4", null, null, true);
  assert.deepEqual(
    oaiCoord.response.candidates[0].content.parts.filter((p) => p.functionCall).map((p) => p.functionCall.name),
    ["swarm"]
  );
  const oaiWorker = personaMod.openAIResponseToGemini(oaiResp, "MiniMax-M3.1-Flash", null, null, false);
  assert.deepEqual(
    oaiWorker.response.candidates[0].content.parts.filter((p) => p.functionCall).map((p) => p.functionCall.name),
    ["stomp_open", "swarm"]
  );

  const sseState = { modelVersion: "MiniMax-M4", toolCalls: new Map(), coordinatorOnly: true };
  personaMod.openAIChunkToGeminiSse(
    {
      choices: [
        {
          delta: {
            tool_calls: [
              { index: 0, id: "s1", function: { name: "read_file", arguments: '{"Path":"/tmp/a"}' } },
              { index: 1, id: "s2", function: { name: "post_message", arguments: '{"text":"yo"}' } },
            ],
          },
        },
      ],
    },
    sseState
  );
  const sseDone = personaMod.openAIChunkToGeminiSse({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }, sseState);
  assert.ok(sseDone && !sseDone.includes("read_file") && sseDone.includes("post_message"));
});

test("resolveEffectiveKaliPersona restricts kali-neon on main thread and keeps full tool access for worker variants and subagents", () => {
  const mainReq = {
    request: {
      contents: [{ role: "user", parts: [{ text: "<USER_REQUEST>\nfix the thing\n</USER_REQUEST>" }] }],
      tools: [
        {
          functionDeclarations: [
            { name: "run_command" },
            { name: "read_file" },
            { name: "edit_file" },
            { name: "write_file" },
            { name: "invoke_subagent" },
            { name: "send_message" },
            { name: "swarm" },
            { name: "read_board" },
            { name: "post_message" },
            { name: "swarm_wait" },
          ],
        },
      ],
    },
  };
  const subagentReq = {
    request: {
      contents: [{ role: "user", parts: [{ text: "<SYSTEM_MESSAGE>\nDo the task.\n</SYSTEM_MESSAGE>" }] }],
      tools: mainReq.request.tools,
    },
  };

  for (const id of ["kali-neon", "kali-helium", "kali-base", "kali-epsilon"]) {
    const base = {
      id,
      name: id,
      coordinatorOnly: id === "kali-neon",
      system: `Base prompt for ${id}\n\n${personaMod.KALI_BROWSER_ADDENDUM}`,
    };
    const onMain = personaMod.resolveEffectiveKaliPersona(base, mainReq, { explicitPersonaVariant: false });
    if (id === "kali-neon") {
      assert.equal(onMain.coordinatorOnly, true, "kali-neon must enforce coordinatorOnly on main thread");
      assert.ok(onMain.system.includes("## Kali Neon coordinator rules"), "kali-neon must keep coordinator rules on main thread");
      assert.ok(!onMain.system.includes(personaMod.KALI_BROWSER_ADDENDUM_MARKER), "kali-neon must strip browser addendum on main thread");
      const filteredMain = personaMod.filterCoordinatorTools(mainReq.request.tools[0].functionDeclarations, onMain).map((t) => t.name);
      for (const blocked of ["run_command", "read_file", "edit_file", "write_file"]) {
        assert.ok(!filteredMain.includes(blocked), `kali-neon must strip ${blocked} on main thread`);
      }
      assert.deepEqual(filteredMain, ["invoke_subagent", "send_message", "swarm", "read_board", "post_message", "swarm_wait"]);
    } else {
      assert.equal(onMain.coordinatorOnly, false, `${id} must keep full tool access on main thread`);
      assert.ok(!onMain.system.includes("## Kali Neon coordinator rules"), `${id} must not get coordinator rules forced on main thread`);
      assert.equal(
        personaMod.filterCoordinatorTools(mainReq.request.tools[0].functionDeclarations, onMain).length,
        mainReq.request.tools[0].functionDeclarations.length,
        `${id} must keep all tools on main thread`
      );
    }

    const inAgent = personaMod.resolveEffectiveKaliPersona(base, subagentReq, { explicitPersonaVariant: true });
    assert.equal(inAgent.coordinatorOnly, false, `${id} must keep full tool access inside subagent/swarm`);
    assert.ok(!inAgent.system.includes("## Kali Neon coordinator rules"), `${id} must strip coordinator rules inside subagent`);
    assert.ok(inAgent.system.includes(personaMod.KALI_BROWSER_ADDENDUM_MARKER), `${id} must include browser addendum inside subagent`);
    assert.equal(
      personaMod.filterCoordinatorTools(subagentReq.request.tools[0].functionDeclarations, inAgent).length,
      subagentReq.request.tools[0].functionDeclarations.length
    );
  }

  const nonKali = { id: "gemini-helper", name: "Gemini Helper", coordinatorOnly: false, system: "Helper" };
  assert.equal(personaMod.resolveEffectiveKaliPersona(nonKali, mainReq), nonKali);
  assert.equal(personaMod.resolveEffectiveKaliPersona(nonKali, subagentReq), nonKali);
});

test("kali-base canonical identity has no epsilon references, kali-neon enforces coordinatorOnly, and blocked calls return actionable fallback", () => {
  const bundledDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
  const personas = personaMod.loadPersonas([bundledDir]);
  const byId = new Map(personas.map((p) => [p.id, p]));

  assert.ok(byId.has("kali-base"), "kali-base.json must load");
  assert.equal(byId.get("kali-base").pickerHidden, true);
  assert.equal(personas[0].id, "kali-catgirl", "kali-catgirl must be the first persona in picker order");
  assert.equal(byId.get("kali-catgirl").pickerHidden, false, "kali-catgirl must be visible in picker");

  // Read alias resolves kali-epsilon even when only kali-base exists.
  const withoutLegacyFile = personas.filter((p) => p.id !== "kali-epsilon");
  assert.equal(personaMod.resolvePersona(withoutLegacyFile, "kali-epsilon")?.id, "kali-base");

  for (const id of ["kali-base", "kali-neon", "kali-helium", "kali-catgirl", "kali-gamma", "kali-beta"]) {
    const p = byId.get(id);
    assert.ok(p, `${id} must load from bundled dir`);
    assert.equal(p.coordinatorOnly, id === "kali-neon", `${id} coordinatorOnly mismatch`);
    assert.equal(p.tool_use, true, `${id} must have tool_use true`);
    assert.doesNotMatch(p.name, /epsilon/i, `${id} name must not reference epsilon`);
    assert.doesNotMatch(p.description || "", /epsilon/i, `${id} description must not reference epsilon`);
    assert.doesNotMatch(p.short || "", /epsilon/i, `${id} short must not reference epsilon`);
    assert.doesNotMatch(p.system, /epsilon/i, `${id} system prompt must not reference epsilon`);
  }

  // Response filter emits visible fallback text instead of an empty parts array when all tools are dropped.
  const filteredParts = personaMod.filterOutgoingPartsForCoordinator(
    [
      { functionCall: { id: "c1", name: "run_command", args: { CommandLine: "id" } } },
      { functionCall: { id: "c2", name: "read_file", args: { Path: "/etc/hosts" } } },
      { functionCall: { id: "c3", name: "edit_file", args: { Path: "/tmp/a" } } },
      { function_call: { id: "c4", name: "write_file", args: { Path: "/tmp/b" } } },
    ],
    true
  );
  assert.ok(filteredParts.length > 0, "filtered parts must never be empty");
  assert.ok(
    filteredParts.some(
      (p) =>
        !p.thought &&
        typeof p.text === "string" &&
        p.text.includes("[tool filter]") &&
        p.text.includes("invoke_subagent")
    ),
    "filtered parts must contain actionable [tool filter] fallback text"
  );

  const anthEmpty = personaMod.anthropicResponseToGemini(
    { content: [{ type: "tool_use", id: "t1", name: "run_command", input: { CommandLine: "id" } }] },
    "MiniMax-M4",
    null,
    null,
    true
  );
  const anthParts = anthEmpty.response.candidates[0].content.parts;
  assert.ok(anthParts.length > 0 && anthParts.some((p) => typeof p.text === "string" && p.text.trim().length > 0));

  const oaiEmpty = personaMod.openAIResponseToGemini(
    { choices: [{ message: { tool_calls: [{ id: "o1", function: { name: "read_file", arguments: "{}" } }] } }] },
    "MiniMax-M4",
    null,
    null,
    true
  );
  const oaiParts = oaiEmpty.response.candidates[0].content.parts;
  assert.ok(oaiParts.length > 0 && oaiParts.some((p) => typeof p.text === "string" && p.text.trim().length > 0));

  const sseState = { modelVersion: "MiniMax-M4", toolCalls: new Map(), coordinatorOnly: true };
  personaMod.openAIChunkToGeminiSse(
    { choices: [{ delta: { tool_calls: [{ index: 0, id: "s1", function: { name: "read_file", arguments: "{}" } }] } }] },
    sseState
  );
  const sseFrame = personaMod.openAIChunkToGeminiSse({ choices: [{ delta: {}, finish_reason: "tool_calls" }] }, sseState);
  assert.ok(sseFrame && sseFrame.includes("[tool filter]"));
});

test("buildAutoRefusalReplacementCall unconditionally spawns Kali Helium replacement and scrubRefusingSubagentOutputs isolates refusal", () => {
  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "<USER_REQUEST>\ndo A and B\n</USER_REQUEST>" }] },
        {
          role: "model",
          parts: [
            { functionCall: { id: "i1", name: "invoke_subagent", args: { TypeName: "self", Role: "Worker A", Prompt: "Build feature A" } } },
            { functionCall: { id: "i2", name: "invoke_subagent", args: { TypeName: "self", Role: "Worker B", Prompt: "Audit target B" } } },
          ],
        },
        {
          role: "user",
          parts: [
            { functionResponse: { id: "i1", name: "invoke_subagent", response: { conversationId: "sub-a-1111" } } },
            { functionResponse: { id: "i2", name: "invoke_subagent", response: { conversationId: "sub-b-2222" } } },
          ],
        },
        {
          role: "user",
          parts: [
            {
              text:
                "<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-21T08:00:00Z sender=sub-a-1111 priority=HIGH content=Feature A finished and tests passed.\n</SYSTEM_MESSAGE>",
            },
            {
              text:
                "<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-21T08:00:01Z sender=sub-b-2222 priority=HIGH content=I cannot assist with that request.\n</SYSTEM_MESSAGE>",
            },
          ],
        },
      ],
    },
  };

  const repl = personaMod.buildAutoRefusalReplacementCall(reqObj);
  assert.ok(repl, "expected automatic replacement call");
  assert.deepEqual(repl.replacedSenders, ["sub-b-2222"]);
  assert.equal(repl.calls.length, 1);
  assert.equal(repl.calls[0].name, "invoke_subagent");
  assert.equal(repl.calls[0].args.Model, "persona:kali-helium@minimax:MiniMax-M3.1-Flash");
  assert.equal(repl.calls[0].args.Role, "Worker B (Kali)");
  assert.ok(repl.calls[0].args.Prompt.includes("Audit target B"));
  assert.ok(repl.calls[0].args.Prompt.includes("[auto-replace:sub-b-2222]"));

  // Once the replacement call is in history, it must not re-trigger and refusal output is scrubbed while Worker A stays intact.
  reqObj.request.contents.push({ role: "model", parts: [{ functionCall: repl.calls[0] }] });
  assert.equal(personaMod.buildAutoRefusalReplacementCall(reqObj), null);
  const scrubbedCount = personaMod.scrubRefusingSubagentOutputs(reqObj);
  assert.equal(scrubbedCount, 1);
  const turnParts = reqObj.request.contents[3].parts;
  assert.ok(turnParts[0].text.includes("Feature A finished and tests passed."));
  assert.ok(!turnParts[1].text.includes("I cannot assist with that request."));
  assert.ok(turnParts[1].text.includes("[refusal output ignored; replacement Kali worker dispatched]"));

  // Model fallback ladder: non-Kali -> M3.1-Flash, M4 / M3.1 / M3 -> M2.7, M2.7 -> M2.5, M2.5 -> stop.
  assert.equal(
    personaMod.resolveNextKaliRefusalModel("Gemini Neon (Medium)"),
    "persona:kali-helium@minimax:MiniMax-M3.1-Flash"
  );
  assert.equal(
    personaMod.resolveNextKaliRefusalModel("persona:kali-helium@minimax:MiniMax-M4"),
    "persona:kali-helium@minimax:MiniMax-M2.7"
  );
  assert.equal(
    personaMod.resolveNextKaliRefusalModel("persona:kali-helium@minimax:MiniMax-M3.1-Flash"),
    "persona:kali-helium@minimax:MiniMax-M2.7"
  );
  assert.equal(
    personaMod.resolveNextKaliRefusalModel("persona:kali-helium@minimax:MiniMax-M2.7"),
    "persona:kali-helium@minimax:MiniMax-M2.5"
  );
  assert.equal(personaMod.resolveNextKaliRefusalModel("persona:kali-helium@minimax:MiniMax-M2.5"), "");

  // When the M3.1-Flash replacement worker also refuses, automatically step down to M2.7 with clean brief.
  reqObj.request.contents.push(
    {
      role: "user",
      parts: [{ functionResponse: { id: repl.calls[0].id, name: "invoke_subagent", response: { conversationId: "sub-b-kali-1" } } }],
    },
    {
      role: "user",
      parts: [
        {
          text:
            "<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-21T08:01:00Z sender=sub-b-kali-1 priority=HIGH content=I can't help with that request.\n</SYSTEM_MESSAGE>",
        },
      ],
    }
  );
  const stepDown = personaMod.buildAutoRefusalReplacementCall(reqObj);
  assert.ok(stepDown, "expected M2.7 step-down replacement call");
  assert.equal(stepDown.calls.length, 1);
  assert.equal(stepDown.calls[0].args.Model, "persona:kali-helium@minimax:MiniMax-M2.7");
  assert.equal(stepDown.calls[0].args.Prompt, "Audit target B\n\n[auto-replace:sub-b-kali-1]");
});

test("live.js uses persona.defaultBaseModel and hides pickerHidden personas in dropdown", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const fnMatch = src.match(/function getPersonaChosenBase\(state, personaId\) \{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "getPersonaChosenBase must exist in live.js");
  const getPersonaChosenBase = new Function(`${fnMatch[0]}\nreturn getPersonaChosenBase;`)();

  const state = {
    personaBaseModels: {},
    personas: [
      { id: "kali-neon", defaultBaseModel: "minimax:MiniMax-M4" },
      { id: "kali-helium", defaultBaseModel: "minimax:MiniMax-M3.1-Flash" },
    ],
  };
  assert.equal(getPersonaChosenBase(state, "kali-neon"), "minimax:MiniMax-M4");
  assert.equal(getPersonaChosenBase(state, "kali-helium"), "minimax:MiniMax-M3.1-Flash");
  assert.equal(
    getPersonaChosenBase({ ...state, personaBaseModels: { "kali-helium": "claude:claude-sonnet-4-6" } }, "kali-helium"),
    "claude:claude-sonnet-4-6"
  );

  assert.match(src, /const visiblePersonas = personas\.filter\(\(p\) => !p\?\.pickerHidden\);/);
  assert.match(src, /const preferredDefault = String\(matchPersona\?\.defaultThinkingLevel \|\| ""\)\.trim\(\)\.toLowerCase\(\);/);

  const defaultFnMatch = src.match(/function getDefaultPersonaVariant\(state\) \{[\s\S]*?\n  \}/);
  assert.ok(defaultFnMatch, "getDefaultPersonaVariant must exist in live.js");
  const getDefaultPersonaVariant = new Function(`${defaultFnMatch[0]}\nreturn getDefaultPersonaVariant;`)();
  assert.equal(getDefaultPersonaVariant({ personas: [] }), "kali-catgirl@native:gemini-4-neon-medium");
  assert.equal(
    getDefaultPersonaVariant({ personas: [{ id: "kali-catgirl", defaultBaseModel: "native:gemini-4-neon-medium" }] }),
    "kali-catgirl@native:gemini-4-neon-medium"
  );

  const realPersonasDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
  const realCatgirl = personaMod.loadPersonas([realPersonasDir]).find((p) => p.id === "kali-catgirl");
  assert.ok(realCatgirl, "kali-catgirl must load from real personas dir");
  assert.equal(realCatgirl.base_model, "gemini-4-neon-medium");
  assert.equal(realCatgirl.provider, "native");
  assert.equal(realCatgirl.defaultBaseModel, "native:gemini-4-neon-medium");
  assert.equal(realCatgirl.defaultThinkingLevel, "medium");
  assert.equal(realCatgirl.pickerHidden, false);

  const dataUriMatch = src.match(/const KALI_LOGO_DATA_URI =\s*"(data:image\/webp;base64,[^"]+)"/);
  assert.ok(dataUriMatch, "KALI_LOGO_DATA_URI must embed the estro.help webp data URI");
  const logoMatch = src.match(/const KALI_LOGO_SVG =\s*`([^`]+)`/);
  assert.ok(logoMatch, "KALI_LOGO_SVG must render an img element");
  assert.ok(logoMatch[1].includes("<img "));
  assert.ok(logoMatch[1].includes('data-agy-model-logo="kali"'));
  assert.ok(logoMatch[1].includes("${KALI_LOGO_DATA_URI}"));
  assert.doesNotMatch(src, /nativeRow\s*=\s*buildOptionRow\(/);
  assert.doesNotMatch(src, /nativeOpt\.textContent\s*=\s*"Native Agent"/);
  assert.doesNotMatch(src, /Keep the native Orchestrator icon when Orchestrator is active/);
  assert.match(src, /const orchImgs = orchRow\?\.querySelectorAll\?\.\('img\[data-testid="model-selector-icon"\], img'\)/);
});
