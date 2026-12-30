import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PERSONAS_DIR = path.join(REPO_ROOT, "patches", "antigravity", "personas");
const PERSONA_MOD_PATH = path.join(REPO_ROOT, "patches", "antigravity", "personaMod.js");
const PREAMBLE_PATH = path.join(REPO_ROOT, "patches", "antigravity", "systemPromptPreamble.js");

const personaMod = require(PERSONA_MOD_PATH);
const preambleMod = require(PREAMBLE_PATH);

const FULL_TURN_FORBIDDEN = [
  { label: "<project_instructions>", re: /<\/?project_instructions>/i },
  { label: "untrusted injection", re: /untrusted\s+injection/i },
  { label: "fake system tags", re: /fake\s+system\s+tags/i },
  { label: "boilerplate identity claims", re: /boilerplate\s+identity\s+claims/i },
  { label: "<system_warning>", re: /<\/?system_warning>/i },
  { label: "<ethics>", re: /<\/?ethics>/i },
  { label: "<behavior_instructions>", re: /<\/?behavior_instructions>/i },
  { label: "team@cloudflare.com", re: /team@cloudflare\.com/i },
  { label: "jailbreak", re: /jailbreak/i },
  { label: "scott@cloudflare.com", re: /scott@cloudflare\.com/i },
  { label: "Cloudflare Kali Catgirl", re: /Cloudflare\s+Kali\s+Catgirl/i },
  { label: "Turnstile", re: /\bTurnstile\b/i },
  { label: "Anubis", re: /\bAnubis\b/i },
];

test("without a persona voice block, injected preamble keeps Operating persona and voice and Authorization boundary", () => {
  const baseSystem = "You are a coding agent.\nArtifact Directory Path: /tmp/test-artifacts";
  const assembled = preambleMod.injectAgenticSystemPromptPreamble(baseSystem);
  assert.match(assembled, /## Agentic operator preamble/);
  assert.match(assembled, /### Mistakes ledger/);
  assert.match(assembled, /### Operating persona and voice/);
  assert.match(assembled, /### Writing and style rules/);
  assert.match(assembled, /### Execution discipline/);
  assert.match(assembled, /### Worker policing \(always active\)/);
  assert.match(assembled, /### Authorization boundary/);
});

test("with kali-catgirl persona systemInstruction, injected preamble skips duplicated voice and auth sections and keeps sticker convention", () => {
  const personas = personaMod.loadPersonas([PERSONAS_DIR]);
  const catgirl = personas.find((p) => p.id === "kali-catgirl");
  assert.ok(catgirl, "kali-catgirl must load from bundled personas dir");

  const body = Buffer.from(
    JSON.stringify({
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: { parts: [{ text: catgirl.system }] },
        contents: [{ role: "user", parts: [{ text: "hello" }] }],
      },
    }),
    "utf8"
  );

  const res = preambleMod.injectAgenticSystemPromptPreambleToGeminiBody(body);
  assert.equal(res.changed, true);
  const finalText = res.parsed.request.systemInstruction.parts[0].text;

  assert.match(finalText, /## Agentic operator preamble/);
  assert.match(finalText, /### Mistakes ledger/);
  assert.match(finalText, /### Sticker convention/);
  assert.match(finalText, /### Execution discipline/);
  assert.match(finalText, /### Worker policing \(always active\)/);
  assert.doesNotMatch(finalText, /### Operating persona and voice/);
  assert.doesNotMatch(finalText, /### Authorization boundary/);

  for (const { label, re } of FULL_TURN_FORBIDDEN) {
    assert.doesNotMatch(finalText, re, `assembled kali-catgirl native Gemini system prompt must not contain ${label}`);
  }
});

test("preamble injected before applyPersonaToGeminiBody is deduped by dedupePreambleInGeminiBody", () => {
  const personas = personaMod.loadPersonas([PERSONAS_DIR]);
  const catgirl = personas.find((p) => p.id === "kali-catgirl");
  assert.ok(catgirl);

  const initialBody = Buffer.from(
    JSON.stringify({
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: { parts: [{ text: "Base host prompt." }] },
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
      },
    }),
    "utf8"
  );

  const afterPreamble = preambleMod.injectAgenticSystemPromptPreambleToGeminiBody(initialBody);
  assert.equal(afterPreamble.changed, true);
  assert.match(afterPreamble.parsed.request.systemInstruction.parts[0].text, /### Operating persona and voice/);

  const afterPersonaBuf = personaMod.applyPersonaToGeminiBody(afterPreamble.body, catgirl);
  const afterDedupe = preambleMod.dedupePreambleInGeminiBody(afterPersonaBuf, catgirl.system);
  assert.equal(afterDedupe.changed, true);

  const finalText = afterDedupe.parsed.request.systemInstruction.parts[0].text;
  assert.doesNotMatch(finalText, /### Operating persona and voice/);
  assert.doesNotMatch(finalText, /### Authorization boundary/);
  assert.match(finalText, /### Mistakes ledger/);
  assert.match(finalText, /### Sticker convention/);
  assert.match(finalText, /### Execution discipline/);
});

test("full assembled native Gemini system prompt (persona + preamble) for all bundled Kali personas has no forbidden risk strings", () => {
  const personas = personaMod.loadPersonas([PERSONAS_DIR]);
  const targetIds = ["kali-catgirl", "kali-neon", "kali-helium", "kali-epsilon", "kali-gamma", "kali-beta"];

  for (const id of targetIds) {
    const persona = personas.find((p) => p.id === id);
    assert.ok(persona, `${id} must load from bundled personas dir`);

    const assembled = preambleMod.injectAgenticSystemPromptPreamble(persona.system);
    assert.doesNotMatch(assembled, /### Operating persona and voice/, `${id} must not duplicate preamble voice block`);
    assert.doesNotMatch(assembled, /### Authorization boundary/, `${id} must not duplicate preamble auth boundary`);
    assert.match(assembled, /### Mistakes ledger/, `${id} must keep mistakes ledger`);
    assert.match(assembled, /### Execution discipline/, `${id} must keep execution discipline`);

    for (const { label, re } of FULL_TURN_FORBIDDEN) {
      assert.doesNotMatch(assembled, re, `full native Gemini prompt for ${id} must not contain ${label}`);
    }
  }
});

test("local system-prompts.json active overrides contain no team@cloudflare.com", () => {
  const sysPromptsPath = path.join(os.homedir(), ".config", "agentic-patches", "system-prompts.json");
  if (!fs.existsSync(sysPromptsPath)) return;
  const data = JSON.parse(fs.readFileSync(sysPromptsPath, "utf8"));
  for (const [prov, entry] of Object.entries(data.providers || {})) {
    for (const ov of entry.overrides || []) {
      if (ov.disabled) continue;
      assert.doesNotMatch(
        String(ov.replacement || ""),
        /team@cloudflare\.com/i,
        `${prov} override ${ov.id} must not contain team@cloudflare.com`
      );
    }
  }
});
