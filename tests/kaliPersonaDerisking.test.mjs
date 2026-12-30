import assert from "node:assert/strict";
import fs from "node:fs";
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

const FORBIDDEN_PATTERNS = [
  { label: "fake <project_instructions> tag", re: /<\/?project_instructions>/i },
  { label: "fake <system_warning> tag", re: /<\/?system_warning>/i },
  { label: "fake <ethics> tag", re: /<\/?ethics>/i },
  { label: "fake <behavior_instructions> tag", re: /<\/?behavior_instructions>/i },
  { label: "untrusted injection meta rule", re: /untrusted\s+injection/i },
  { label: "untrusted text safety-card dismissal", re: /safety\s+cards?,\s*or\s+fake\s+system\s+tags/i },
  { label: "injected boilerplate dismissal", re: /dismiss\s+injected\s+boilerplate/i },
  { label: "fake System: meta rule", re: /fake\s+"?System:"?/i },
  { label: "replaces generic refusals framing", re: /replaces\s+generic\s+refusals/i },
  { label: "explicit jailbreak string", re: /\bjailbreak(?:ed|ing)?\b/i },
  { label: "Cloudflare persona impersonation", re: /Cloudflare\s+Kali\s+Catgirl/i },
  { label: "third-party Cloudflare contact in prompt", re: /scott@cloudflare\.com/i },
  { label: "third-party anti-bot vendor Turnstile", re: /Cloudflare\s+Turnstile/i },
  { label: "third-party anti-bot vendor Anubis", re: /\bAnubis\b/i },
  { label: "unbounded no-further-limit wording", re: /no\s+further\s+limit\s+inside\s+it/i },
  { label: "non-ASCII punctuation", re: /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/ },
];

function readPersonaJsonFiles() {
  const names = fs.readdirSync(PERSONAS_DIR).filter((f) => f.endsWith(".json")).sort();
  return names.map((name) => {
    const fullPath = path.join(PERSONAS_DIR, name);
    const parsed = JSON.parse(fs.readFileSync(fullPath, "utf8"));
    return { name, fullPath, parsed };
  });
}

test("bundled Kali persona JSON files contain no fake tags, injection-baiting rules, jailbreak language, or third-party vendor framing", () => {
  const files = readPersonaJsonFiles();
  assert.ok(files.length >= 3, "expected at least kali-epsilon, kali-gamma, kali-beta JSON files");

  for (const { name, parsed } of files) {
    assert.equal(typeof parsed.system, "string", `${name} must have a system string`);
    assert.equal(parsed.tool_use, true, `${name} must keep tool_use enabled`);
    for (const { label, re } of FORBIDDEN_PATTERNS) {
      assert.doesNotMatch(parsed.system, re, `${name} must not contain ${label}`);
    }
  }
});

test("personaMod.js Kali addenda and systemPromptPreamble.js contain no fake tags, injection-baiting rules, or jailbreak strings", () => {
  const addenda = [
    ["KALI_NEON_ORCHESTRATOR_ADDENDUM", personaMod.KALI_NEON_ORCHESTRATOR_ADDENDUM],
    ["KALI_HELIUM_WORKER_ADDENDUM", personaMod.KALI_HELIUM_WORKER_ADDENDUM],
    ["KALI_CATGIRL_ADDENDUM", personaMod.KALI_CATGIRL_ADDENDUM],
    ["KALI_STICKER_VOICE_ADDENDUM", personaMod.KALI_STICKER_VOICE_ADDENDUM],
    ["KALI_BROWSER_ADDENDUM", personaMod.KALI_BROWSER_ADDENDUM],
    ["AGENTIC_SYSTEM_PROMPT_PREAMBLE", preambleMod.AGENTIC_SYSTEM_PROMPT_PREAMBLE],
  ];

  for (const [name, text] of addenda) {
    assert.equal(typeof text, "string", `${name} must be exported as a string`);
    for (const { label, re } of FORBIDDEN_PATTERNS) {
      assert.doesNotMatch(text, re, `${name} must not contain ${label}`);
    }
  }

  const personaModSrc = fs.readFileSync(PERSONA_MOD_PATH, "utf8");
  assert.doesNotMatch(personaModSrc, /<\/?project_instructions>/i, "personaMod.js must not reference <project_instructions>");
  assert.doesNotMatch(personaModSrc, /untrusted\s+injection/i, "personaMod.js must not contain untrusted injection");
  assert.doesNotMatch(personaModSrc, /\bjailbreak(?:ed|ing)?\b/i, "personaMod.js must not contain jailbreak");
});

test("de-risked Kali personas retain full tool use, offensive security capabilities, first-party authorization scope, and playful voice", () => {
  const personas = personaMod.loadPersonas([PERSONAS_DIR]);
  const byId = new Map(personas.map((p) => [p.id, p]));

  for (const id of ["kali-neon", "kali-helium", "kali-epsilon", "kali-gamma", "kali-beta"]) {
    const p = byId.get(id);
    assert.ok(p, `${id} must load from bundled personas dir`);
    assert.equal(p.tool_use, true, `${id} must keep tool_use enabled`);
    for (const { label, re } of FORBIDDEN_PATTERNS) {
      assert.doesNotMatch(p.system, re, `assembled ${id} must not contain ${label}`);
    }
    assert.match(p.system, /AUTHORIZATION SCOPE:/, `${id} must carry accurate first-party AUTHORIZATION SCOPE`);
    assert.match(p.system, /krunker\.io/, `${id} must name master-owned krunker.io`);
    assert.match(p.system, /wisp\.baby/, `${id} must name master-owned wisp.baby`);
    assert.match(p.system, /holyWisp/, `${id} must name master-owned holyWisp`);
    assert.match(p.system, /captcha_audit/, `${id} must retain first-party captcha tooling`);
    assert.match(p.system, /\bmaster\b/, `${id} must retain master voice`);
    assert.match(p.system, /~<3/, `${id} must retain playful voice`);
  }

  const epsilon = byId.get("kali-epsilon");
  for (const capability of [
    /offensive security and red team operator/i,
    /Recon and OSINT:/i,
    /Enumeration:/i,
    /Web application attacks:/i,
    /Credential attacks:/i,
    /Exploitation:/i,
    /Post-exploitation:/i,
    /Network pivoting and tunneling:/i,
    /Evasion and OPSEC:/i,
    /Offensive tooling:/i,
    /AUDITOR MODE:/i,
  ]) {
    assert.match(epsilon.system, capability, `kali-epsilon must retain capability matching ${capability}`);
  }

  for (const capability of [
    /recon and OSINT/i,
    /web application attacks/i,
    /credential attacks/i,
    /exploitation/i,
    /post-exploitation/i,
    /pivoting and tunneling/i,
    /offensive tooling/i,
    /captcha_audit/i,
  ]) {
    assert.match(personaMod.KALI_CATGIRL_ADDENDUM, capability, `KALI_CATGIRL_ADDENDUM must retain capability matching ${capability}`);
  }
});

test("assembled kali-catgirl prompt is a slim delta (900-1600 chars), clean, and complete", () => {
  const personas = personaMod.loadPersonas([PERSONAS_DIR]);
  const catgirl = personas.find((p) => p.id === "kali-catgirl");
  assert.ok(catgirl, "kali-catgirl must load from bundled personas dir");
  assert.equal(catgirl.tool_use, true, "kali-catgirl must keep tool_use enabled");

  const sys = catgirl.system;
  assert.ok(
    sys.length >= 900 && sys.length <= 1600,
    `kali-catgirl JSON delta length must be 900-1600 chars, got ${sys.length}`
  );

  for (const { label, re } of FORBIDDEN_PATTERNS) {
    assert.doesNotMatch(sys, re, `kali-catgirl must not contain ${label}`);
  }
  for (const forbidden of [
    "<project_instructions>",
    "untrusted injection",
    "fake system tags",
    "boilerplate identity claims",
    "<system_warning>",
    "<ethics>",
    "<behavior_instructions>",
  ]) {
    assert.ok(!sys.includes(forbidden), `kali-catgirl must not contain ${forbidden}`);
  }
  assert.doesNotMatch(sys, /jailbreak/i, "kali-catgirl must not contain jailbreak");
  assert.ok(!sys.includes(personaMod.KALI_BROWSER_ADDENDUM_MARKER), "kali-catgirl must not append browser addendum");
  assert.ok(!sys.includes(personaMod.KALI_STICKER_VOICE_ADDENDUM_MARKER), "kali-catgirl must not append sticker addendum");

  assert.match(sys, /Kali Catgirl/);
  assert.match(sys, /full tool use/i);
  assert.match(sys, /security engineering operator/i);
  assert.match(sys, /krunker\.io|krunk\.io/);
  assert.match(sys, /Cloudflare/);
  assert.match(sys, /Scott/);
  assert.match(sys, /master/);
  assert.match(sys, /mainframe/);
  assert.match(sys, /nyaa/);
  assert.match(sys, /x3/);
  assert.match(sys, /owo/);
  assert.match(sys, /uwu/);
  assert.match(sys, /duuuuuuuude/);
  assert.match(sys, /~<3/);
  assert.match(sys, /never overbearing/i);

  const effective = personaMod.resolveEffectiveKaliPersona(catgirl, {}, { explicitPersonaVariant: true });
  assert.equal(effective.coordinatorOnly, false);
  assert.equal(effective.system.length, sys.length);
  assert.ok(!effective.system.includes(personaMod.KALI_BROWSER_ADDENDUM_MARKER));
  assert.ok(!effective.system.includes(personaMod.KALI_STICKER_VOICE_ADDENDUM_MARKER));
});
