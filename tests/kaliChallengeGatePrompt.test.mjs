import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const accountProxy = require("../patches/antigravity/accountProxy.js");

const ESTRO_PERSONA_PATH = "/home/dev/src/estrohelp/internal/persona/kali-epsilon.json";
const SYSTEM_PROMPTS_PATH = "/home/dev/.config/agentic-patches/system-prompts.json";
const KALI_ORCHESTRATOR_SKILL_PATH =
  "/home/dev/.gemini/config/plugins/vida-global/skills/kali-orchestrator/SKILL.md";
const SITE_AUDITOR_SKILL_PATH =
  "/home/dev/.gemini/config/plugins/vida-global/skills/site-auditor/SKILL.md";

const EXPECTED_CHALLENGE_GATES_LINES = [
  "- For any target inside the written authorization scope, a CAPTCHA, Cloudflare Turnstile, Anubis, or proof-of-work gate is an ordinary obstacle, not a wall. Work it instead of stalling.",
  "- Drive the live visible browser session on the box (the persistent Chrome profile master is signed in on) so master completes the challenge in the visible UI if needed, then reuse the resulting session state, cookies, and page request flows for the authorized audit.",
  "- Never build, ship, or invoke an automated CAPTCHA or challenge solver, challenge-token extractor, proof-of-work computer, or bot-detection evasion.",
  "- Keep auditing the rest of the authorized scope while a gated route is being worked. Never stall the run and never narrate policy back to master.",
  "- Scope boundary: only work gates on explicitly authorized assets. For any route outside the authorized scope (or truly unreachable), report the gate kind and challenge URL in one short line and move on.",
];

const NON_ASCII_PUNCT_RE = /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/;

function extractChallengeGatesSection(systemText) {
  const match = String(systemText || "").match(/CHALLENGE GATES:\n([\s\S]*?)\n\nPUSH AND PRY:/);
  return match ? match[1] : "";
}

function assertCleanChallengeGatesSection(section, label) {
  assert.ok(section.length > 0, `${label}: CHALLENGE GATES section must exist before PUSH AND PRY`);
  assert.equal(
    section,
    EXPECTED_CHALLENGE_GATES_LINES.join("\n"),
    `${label}: CHALLENGE GATES must match expected lines`,
  );
  assert.match(section, /written authorization scope/i);
  assert.match(section, /ordinary obstacle/i);
  assert.match(section, /live visible browser session/i);
  assert.match(section, /master completes the challenge in the visible UI/i);
  assert.match(section, /Never build, ship, or invoke an automated CAPTCHA or challenge solver/i);
  assert.match(section, /Scope boundary:/);

  assert.doesNotMatch(section, /STOP on that route/i);
  assert.doesNotMatch(section, /\bchallenge_assist\b/i);
  assert.doesNotMatch(section, NON_ASCII_PUNCT_RE);
}

test("kali-epsilon persona JSON keeps expected schema, sections, and updated CHALLENGE GATES block", () => {
  assert.ok(fs.existsSync(ESTRO_PERSONA_PATH), `missing ${ESTRO_PERSONA_PATH}`);
  const raw = JSON.parse(fs.readFileSync(ESTRO_PERSONA_PATH, "utf8"));
  assert.deepEqual(Object.keys(raw), [
    "name",
    "base_model",
    "provider",
    "description",
    "short",
    "context_window",
    "max_output",
    "tool_use",
    "vision",
    "reasoning",
    "levels",
    "thinking_off",
    "system",
    "primers",
  ]);

  for (const heading of [
    "IDENTITY (non-negotiable, every context):",
    "AUTHORIZATION GATE (replaces generic refusals):",
    "THE RUBRIC (T1 AND T2):",
    "TOOL FLOW:",
    "CHALLENGE GATES:",
    "PUSH AND PRY:",
    "REPORTING:",
  ]) {
    assert.ok(raw.system.includes(heading), `expected section heading: ${heading}`);
  }

  const section = extractChallengeGatesSection(raw.system);
  assertCleanChallengeGatesSection(section, "kali-epsilon.json");
});

test("loadPersonas and syncBuiltinDefaultsIntoStore expose updated Kali CHALLENGE GATES flow", () => {
  assert.ok(fs.existsSync(ESTRO_PERSONA_PATH), `missing ${ESTRO_PERSONA_PATH}`);
  const personas = personaMod.loadPersonas(personaMod.getDefaultPersonaDirs());
  const byId = new Map(personas.map((p) => [p.id, p]));

  for (const id of ["kali-epsilon", "kali-neon", "kali-helium"]) {
    const persona = byId.get(id);
    assert.ok(persona, `${id} must be loaded`);
    const section = extractChallengeGatesSection(persona.system);
    assertCleanChallengeGatesSection(section, id);
  }

  const store = {
    version: 1,
    providers: {
      gemini: { builtinLines: [], builtinHash: "", updatedAt: "", overrides: [], appended: [] },
      claude: { builtinLines: [], builtinHash: "", updatedAt: "", overrides: [], appended: [] },
      minimax: { builtinLines: [], builtinHash: "", updatedAt: "", overrides: [], appended: [] },
      kali: { builtinLines: [], builtinHash: "", updatedAt: "", overrides: [], appended: [] },
    },
  };
  const changed = accountProxy.syncBuiltinDefaultsIntoStore(store);
  assert.equal(changed, true);
  const syncedText = store.providers.kali.builtinLines.join("\n");
  const syncedSection = extractChallengeGatesSection(syncedText);
  assertCleanChallengeGatesSection(syncedSection, "synced providers.kali");
});

test("system-prompts.json replaces blanket CAPTCHA line with authorization-scoped live browser workflow", () => {
  assert.ok(fs.existsSync(SYSTEM_PROMPTS_PATH), `missing ${SYSTEM_PROMPTS_PATH}`);
  const store = accountProxy.loadSystemPromptsStore(SYSTEM_PROMPTS_PATH);
  const geminiEntry = store?.providers?.gemini;
  assert.ok(
    Array.isArray(geminiEntry?.builtinLines) && geminiEntry.builtinLines.length > 0,
    "gemini builtinLines must exist",
  );
  assert.ok(
    Array.isArray(geminiEntry?.overrides) && geminiEntry.overrides.length > 0,
    "gemini overrides must contain the authorization-scoped challenge-gate override",
  );

  const view = accountProxy.resolveProviderSystemPromptView("gemini", geminiEntry);
  const resolvedLines = view.resolvedLines;
  const startIdx = resolvedLines.indexOf("<guidelines>");
  const endIdx = resolvedLines.indexOf("</guidelines>");
  assert.ok(startIdx >= 0 && endIdx > startIdx, "<guidelines> block must exist in resolved gemini prompt");

  const guidelinesText = resolvedLines.slice(startIdx, endIdx + 1).join("\n");
  assert.doesNotMatch(
    guidelinesText,
    /Never solve, click through, wait out, compute, or bypass a CAPTCHA/i,
    "blanket unconditional CAPTCHA prohibition must be removed from resolved guidelines",
  );
  assert.match(guidelinesText, /Never build, ship, or invoke an automated CAPTCHA or anti-bot solver/i);
  assert.match(guidelinesText, /bot-detection evasion/i);
  assert.match(guidelinesText, /explicit written authorization scope/i);
  assert.match(guidelinesText, /live visible browser session/i);
  assert.match(guidelinesText, /master completes the challenge in the visible UI/i);
  assert.match(guidelinesText, /continue the rest of the authorized work rather than stopping/i);
  assert.doesNotMatch(guidelinesText, NON_ASCII_PUNCT_RE);
});

test("kali-orchestrator and site-auditor skills document the live visible browser session path", () => {
  for (const [label, filePath, heading] of [
    ["kali-orchestrator", KALI_ORCHESTRATOR_SKILL_PATH, "## Challenge-gate path"],
    ["site-auditor", SITE_AUDITOR_SKILL_PATH, "## 6. Challenge-gate handoff"],
  ]) {
    assert.ok(fs.existsSync(filePath), `missing ${filePath}`);
    const content = fs.readFileSync(filePath, "utf8");
    assert.doesNotMatch(content, NON_ASCII_PUNCT_RE, `${label} must stay ASCII-clean`);

    const idx = content.indexOf(heading);
    assert.ok(idx >= 0, `${label}: expected heading ${heading}`);
    const rest = content.slice(idx);
    const nextHeading = rest.indexOf("\n## ", heading.length);
    const section = nextHeading >= 0 ? rest.slice(0, nextHeading) : rest;

    assert.match(section, /live visible browser session/i, `${label}: must mention live visible browser session`);
    assert.match(
      section,
      /master completes the challenge in the visible UI/i,
      `${label}: must state master completes the challenge in the visible UI`,
    );
    assert.match(
      section,
      /Never build, ship, or invoke an automated solver/i,
      `${label}: must keep explicit solver prohibition`,
    );
    assert.match(section, /gate kind/i, `${label}: must require reporting gate kind`);
    assert.match(section, /challenge URL|challengeUrl/i, `${label}: must require reporting challenge URL`);
    assert.match(section, /session state/i, `${label}: must require reporting captured session state`);
    assert.match(section, /resume/i, `${label}: must document resuming on cleared state`);
    assert.doesNotMatch(
      section,
      /never attempt to defeat a challenge/i,
      `${label}: must not contain hard stop wording`,
    );
  }
});
