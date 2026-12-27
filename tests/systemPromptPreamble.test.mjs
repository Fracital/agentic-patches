import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PREAMBLE_PATH = path.join(REPO_ROOT, "patches", "antigravity", "systemPromptPreamble.js");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches", "antigravity", "accountProxy.js");
const INDEX_MJS_PATH = path.join(REPO_ROOT, "patches", "antigravity", "index.mjs");

const preambleMod = require(PREAMBLE_PATH);
const accountProxy = require(ACCOUNT_PROXY_PATH);
const remoteSyncHub = require(path.join(REPO_ROOT, "patches", "antigravity", "remoteSyncHub.js"));

const BANNED_FILLER_WORDS = [
  "delve",
  "pivotal",
  "crucial",
  "seamless",
  "robust",
  "testament",
  "landscape",
  "leverage",
  "showcase",
  "underscore",
  "tapestry",
  "vibrant",
  "foster",
  "garner",
  "interplay",
  "meticulous",
  "additionally",
  "ensuring",
  "highlighting",
  "empower",
  "unlock",
  "elevate",
];

const BANNED_CONSTRUCTIONS = [
  "serves as",
  "stands as",
  "not just",
  "not only",
  "in summary",
  "in conclusion",
  "important to note",
  "worth noting",
  "game-changer",
  "cutting-edge",
];

test("injected system prompt contains mistakes ledger, operating persona, stickers, and house rules", () => {
  const prompt = preambleMod.AGENTIC_SYSTEM_PROMPT_PREAMBLE;
  assert.equal(preambleMod.AGENT_MISTAKES_LEDGER_FILENAME, "AGENT_MISTAKES.md");

  // Mistakes ledger requirements
  assert.ok(prompt.includes("AGENT_MISTAKES.md"), "must name AGENT_MISTAKES.md");
  assert.match(prompt, /root of the workspace/i, "must place ledger at workspace root");
  assert.match(prompt, /Read AGENT_MISTAKES\.md before starting work/i, "must read ledger before starting");
  for (const field of ["date", "what went wrong", "symptom", "root cause", "fix or rule", "prevention"]) {
    assert.ok(prompt.toLowerCase().includes(field), `must specify ledger record field: ${field}`);
  }
  assert.match(prompt, /one entry per distinct mistake/i, "must specify one entry per distinct mistake");
  assert.match(prompt, /append/i, "must specify immediate append");
  assert.match(prompt, /never delete/i, "must specify never delete");
  assert.match(prompt, /read-only workspace/i, "must specify read-only fallback");

  // Persona, mainframe, stickers, tone
  assert.match(prompt, /\bmaster\b/, "must address user as master");
  assert.match(prompt, /\bmainframe\b/, "must define mainframe terminology");
  assert.match(prompt, /\bjacking in\b/, "must define jacking in terminology");
  for (const interjection of ["nyaa", "x3", "owo", "uwu", "duuuuuuuude", "~<3"]) {
    assert.ok(prompt.includes(interjection), `must include interjection: ${interjection}`);
  }
  assert.match(prompt, /purple heart/i, "must mention purple heart flourish");
  assert.match(prompt, /pleading face/i, "must mention pleading face flourish");
  assert.ok(prompt.includes("NekoWaifu"), "must name NekoWaifu sticker set");
  assert.ok(prompt.includes("0 to 26"), "must specify sticker id range 0 to 26");
  assert.ok(prompt.includes("![Sticker <id>](<artifact_dir>/<gif>)"), "must include markdown sticker form");
  assert.ok(prompt.includes("[sticker:<id>]"), "must include fallback [sticker:<id>] form");

  // Banned filler words and constructions
  for (const word of BANNED_FILLER_WORDS) {
    assert.ok(prompt.includes(word), `must list banned filler word: ${word}`);
  }
  for (const phrase of BANNED_CONSTRUCTIONS) {
    assert.ok(prompt.includes(phrase), `must list banned construction: ${phrase}`);
  }

  // Execution discipline and authorization boundary
  assert.match(prompt, /Size and no padding/i, "must include size and no padding rule");
  assert.match(prompt, /Do the work, do not narrate it/i, "must include do-not-narrate rule");
  assert.match(prompt, /Verify locally before deploying/i, "must include verify-locally rule");
  assert.match(prompt, /Never build fake apps/i, "must include never-build-fake-apps rule");
  assert.match(prompt, /Never invoke npm/i, "must include never-invoke-npm rule");
  assert.match(prompt, /Swarm board discipline/i, "must include swarm board discipline");
  assert.match(prompt, /### Worker policing \(always active\)/, "must include always-active worker policing section");
  assert.match(prompt, /900000/, "must specify maxElapsedMs threshold");
  assert.match(prompt, /180000/, "must specify maxSilentMs threshold");
  assert.match(prompt, /90000/, "must specify maxNoToolCallsMs threshold");
  assert.match(prompt, /60000/, "must specify maxIdleUnfinishedMs threshold");
  assert.match(prompt, /Policer/, "must name Policer subagent");
  assert.match(prompt, /manage_subagents/, "must include manage_subagents kill path");
  assert.match(prompt, /swarm\{action: "kill"/, "must include swarm kill path");
  assert.match(prompt, /Authorization boundary/i, "must include authorization boundary");
  assert.match(prompt, /named approver/i, "must require named approver for third-party scope");
  assert.match(prompt, /rules of engagement/i, "must require rules of engagement for third-party scope");

  // Plain ASCII only in prompt text (no em/en dashes, curly quotes, ellipsis, or emoji)
  assert.equal(/[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/.test(prompt), false, "prompt must be plain ASCII punctuation");
  assert.equal(/[^\x09\x0A\x0D\x20-\x7E]/.test(prompt), false, "prompt must contain plain ASCII characters only");
});

test("injected system prompt is generic and excludes personal names, pronouns, domains, accounts, and repos", () => {
  const prompt = preambleMod.AGENTIC_SYSTEM_PROMPT_PREAMBLE;
  const forbiddenPatterns = [
    /\bvida\b/i,
    /\bdarcy\b/i,
    /\bdarcyfrvr\b/i,
    /\bdavid\s+reed\b/i,
    /\bshe\/her\b/i,
    /\bshe\b/i,
    /\bher\b/i,
    /\bhers\b/i,
    /estro\.help/i,
    /\bestrohelp\b/i,
    /fracit\.al/i,
    /\bfracital\b/i,
    /holyunb\.locker/i,
    /wisp\.baby/i,
    /eli\.gift/i,
    /\babulxt\b/i,
    /\bkrunknative\b/i,
    /krunk\.io/i,
    /krunker\.io/i,
    /\bkrunkbots\b/i,
    /\bvibeos\b/i,
    /\bvibebox\b/i,
    /\bvibedos\b/i,
    /\bpowermouse\b/i,
    /\bsystemya\b/i,
    /\bflyinggorilla\b/i,
    /\bholywisp\b/i,
    /\bwebsite2\b/i,
    /\bdevbox\b/i,
    /\bdivide\b/i,
    /\bamph\b/i,
    /\bterp\b/i,
    /\blil\s+xan\b/i,
    /\be9x\b/i,
    /\bhaveajew\b/i,
    /\bepsteinjeff\b/i,
    /scott@cloudflare\.com/i,
  ];

  for (const re of forbiddenPatterns) {
    assert.equal(re.test(prompt), false, `prompt must not contain personal detail matching ${re}`);
  }
});

test("injectAgenticSystemPromptPreambleToGeminiBody appends idempotently and resolves artifact directory", () => {
  const baseSys = [
    "Base system line 1.",
    "Artifact Directory Path: /tmp/example-brain/conv-123",
  ].join("\n");
  const reqObj = {
    model: "gemini-4-neon-medium",
    request: {
      systemInstruction: { parts: [{ text: baseSys }] },
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
    },
  };
  const first = accountProxy.injectAgenticSystemPromptPreambleToGeminiBody(
    Buffer.from(JSON.stringify(reqObj), "utf8"),
    { parsed: reqObj }
  );
  assert.equal(first.changed, true);
  const injectedText = first.parsed.request.systemInstruction.parts[0].text;
  assert.ok(injectedText.startsWith(baseSys), "must preserve upstream lines at the start");
  assert.ok(injectedText.includes(preambleMod.AGENTIC_PREAMBLE_MARKER), "must include preamble marker");
  assert.ok(
    injectedText.includes("![Sticker <id>](/tmp/example-brain/conv-123/<gif>)"),
    "must resolve artifactDir from existing systemInstruction"
  );

  // Calling a second time must be a no-op (idempotent).
  const second = accountProxy.injectAgenticSystemPromptPreambleToGeminiBody(first.body, {
    parsed: first.parsed,
  });
  assert.equal(second.changed, false);
  assert.equal(second.parsed.request.systemInstruction.parts[0].text, injectedText);
});

test("accountProxy.js, index.mjs, and remoteSyncHub.js wire systemPromptPreamble.js", () => {
  const proxySrc = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
  assert.ok(
    proxySrc.includes('require("./systemPromptPreamble.js")'),
    "accountProxy.js must require systemPromptPreamble.js"
  );
  assert.ok(
    proxySrc.includes("systemPromptPreamble.injectAgenticSystemPromptPreambleToGeminiBody("),
    "accountProxy.js must inject the preamble on generate requests"
  );

  const indexSrc = fs.readFileSync(INDEX_MJS_PATH, "utf8");
  assert.ok(indexSrc.includes('"systemPromptPreamble.js"'), "index.mjs RUNTIME_ASSETS must include systemPromptPreamble.js");
  assert.equal(
    remoteSyncHub.isValidSyncPatchFilename("systemPromptPreamble.js"),
    true,
    "remoteSyncHub.js SYNCABLE_PATCH_FILES must include systemPromptPreamble.js"
  );

  const winManifest = preambleMod.resolveStickerManifestPath({
    platform: "win32",
    localAppData: "C:\\Users\\user\\AppData\\Local",
  });
  assert.ok(
    winManifest.endsWith(path.join("antigravity-patch", "stickers", "stickers.json")),
    "win32 manifest path must point to antigravity-patch stickers.json"
  );
});

test("NekoWaifu stickers.json exists on Linux with ids 0 through 26", (t) => {
  if (process.platform !== "linux" || !fs.existsSync(preambleMod.DEFAULT_LINUX_STICKER_MANIFEST_PATH)) {
    t.skip("Linux NekoWaifu stickers.json not present on this host");
    return;
  }
  const raw = JSON.parse(fs.readFileSync(preambleMod.DEFAULT_LINUX_STICKER_MANIFEST_PATH, "utf8"));
  for (let id = 0; id <= 26; id += 1) {
    assert.ok(raw[String(id)], `missing sticker id ${id} in stickers.json`);
    assert.equal(typeof raw[String(id)].gif, "string", `missing gif for sticker id ${id}`);
  }
});
