import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const LIVE_JS_PATH = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../patches/antigravity/live.js");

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
    assert.ok(neon.system.includes('Role "Main Worker"'));
    assert.ok(neon.system.includes("zero orchestrator guts"));
    assert.ok(neon.system.includes("verbatim"));
    assert.ok(neon.system.includes("master"));
    assert.ok(neon.system.includes("mainframe"));
    assert.ok(neon.system.includes("[sticker:"));
    assert.ok(neon.system.includes("Rework and reword tasks for Gemini"));
    assert.ok(neon.system.includes("Verify before relaying"));
    assert.ok(neon.system.includes("manage_subagents"));
    assert.ok(neon.system.includes("Discovery-first takeover"));
    assert.ok(neon.system.includes('TypeName "self"'));
    assert.ok(neon.system.includes("conversationIds"));
    assert.ok(neon.system.includes("Per-task model routing and chaining"));
    assert.ok(neon.system.includes("STATUS: ACCEPTED"));
    assert.ok(neon.system.includes("STATUS: REFUSED"));
    assert.ok(neon.system.includes("STATUS: BLOCKED"));
    assert.ok(neon.system.includes("Automatic refusal detection and Kali fallback"));

    assert.equal(helium.name, "Kali Helium");
    assert.equal(helium.defaultBaseModel, "minimax:MiniMax-M3.1-Flash");
    assert.equal(helium.defaultThinkingLevel, "medium");
    assert.equal(helium.coordinatorOnly, false);
    assert.equal(helium.pickerHidden, false);
    assert.ok(helium.system.includes("BASE_EPSILON_PROMPT"));
    assert.ok(helium.system.includes("Kali Helium worker rules"));
    assert.ok(helium.system.includes("STATUS: ACCEPTED"));
    assert.ok(helium.system.includes("claude.md voice"));

    for (const legacyId of ["kali-epsilon", "kali-gamma", "kali-beta"]) {
      assert.equal(byId.get(legacyId)?.pickerHidden, true, `${legacyId} must be pickerHidden`);
    }

    assert.equal(personas[0].id, "kali-neon");
    assert.equal(personas[1].id, "kali-helium");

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

test("filterCoordinatorTools keeps orchestration tools for kali-neon and leaves kali-helium untouched", () => {
  const tools = [
    { name: "default_api:run_command" },
    { name: "default_api:read_file" },
    { name: "default_api:edit_file" },
    { name: "default_api:invoke_subagent" },
    { name: "send_message" },
    { name: "swarm" },
    { name: "post_message" },
  ];
  const neonFiltered = personaMod.filterCoordinatorTools(tools, { coordinatorOnly: true });
  assert.deepEqual(
    neonFiltered.map((t) => t.name),
    ["default_api:invoke_subagent", "send_message", "swarm", "post_message"]
  );

  const heliumFiltered = personaMod.filterCoordinatorTools(tools, { coordinatorOnly: false });
  assert.equal(heliumFiltered.length, tools.length);

  const nonAgenticTools = [{ name: "custom_lookup" }];
  assert.deepEqual(
    personaMod.filterCoordinatorTools(nonAgenticTools, { coordinatorOnly: true }),
    nonAgenticTools
  );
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

  const logoMatch = src.match(/const KALI_LOGO_SVG =([\s\S]*?)\n\n/);
  assert.ok(logoMatch, "KALI_LOGO_SVG must exist in live.js");
  assert.ok(logoMatch[1].includes('viewBox="0 0 64 64"'));
  assert.ok(logoMatch[1].includes("#ff2d8a"));
  assert.ok(logoMatch[1].includes("#8b5cf6"));
  assert.ok(logoMatch[1].includes('transform="rotate(45 32 32)"'));
  assert.doesNotMatch(src, /nativeRow\s*=\s*buildOptionRow\(/);
  assert.doesNotMatch(src, /nativeOpt\.textContent\s*=\s*"Native Agent"/);
});
