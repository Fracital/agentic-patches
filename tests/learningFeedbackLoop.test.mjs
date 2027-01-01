import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LOOP_PATH = path.join(REPO_ROOT, "patches/antigravity/learningLoop.js");
const PREAMBLE_PATH = path.join(REPO_ROOT, "patches/antigravity/winSystemPromptPreamble.js");

function makeTempConfigDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-learning-test-"));
}

test("learningLoop captures failure signals, persists atomically, and feeds into systemPromptPreamble with no AGENT_MISTAKES.md", () => {
  assert.equal(fs.existsSync(LOOP_PATH), true, `Expected ${LOOP_PATH} to exist`);
  const loop = require(LOOP_PATH);
  const preamble = require(PREAMBLE_PATH);
  const cfgDir = makeTempConfigDir();
  try {
    // Explicitly confirm NO AGENT_MISTAKES.md exists in cfgDir.
    assert.equal(fs.existsSync(path.join(cfgDir, "AGENT_MISTAKES.md")), false);

    const rec = loop.recordFailureLesson(
      {
        signal: "ask_user_sse_resume_error",
        toolName: "ask_user_question",
        errorClass: "StreamEOF",
        message: "stream ended before text frame arrived",
        filePath: "patches/antigravity/askUserQuestion.js",
      },
      { configDir: cfgDir }
    );
    assert.equal(rec.ok, true);
    assert.ok(rec.hash);

    const storePath = loop.resolveLessonsStorePath({ configDir: cfgDir });
    assert.equal(fs.existsSync(storePath), true);
    const store = JSON.parse(fs.readFileSync(storePath, "utf8"));
    assert.equal(store.lessons.length, 1);
    assert.equal(store.lessons[0].occurrences, 1);
    assert.equal(store.lessons[0].signal, "ask_user_sse_resume_error");

    const injected = preamble.injectAgenticSystemPromptPreamble("Base system prompt.", {
      configDir: cfgDir,
      includeLearnedRules: false,
      includeAutoLessons: true,
    });
    assert.ok(injected.includes("AGENTIC_AUTO_LESSONS:START"));
    assert.ok(injected.includes("ask_user_question"));
    // Never tell the agent to edit the store (avoid self-referential loops).
    assert.equal(injected.includes("lessons.json"), false);
    // Manual AGENT_MISTAKES.md must never be created by the automated loop.
    assert.equal(fs.existsSync(path.join(cfgDir, "AGENT_MISTAKES.md")), false);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("learningLoop redacts secrets, dedupes by hash, and enforces store cap", () => {
  const loop = require(LOOP_PATH);
  const cfgDir = makeTempConfigDir();
  try {
    const secretPayload =
      "Failed with Bearer ya29.supersecret123456 email=user@example.com api_key=AIzaSyFakeKey123456789012345 sk-secretkey1234567890";
    loop.recordFailureLesson(
      { signal: "tool_error", toolName: "http_call", errorClass: "AuthError", message: secretPayload },
      { configDir: cfgDir }
    );
    loop.recordFailureLesson(
      { signal: "tool_error", toolName: "http_call", errorClass: "AuthError", message: secretPayload },
      { configDir: cfgDir }
    );

    const store = loop.loadLessonsStore({ configDir: cfgDir });
    assert.equal(store.lessons.length, 1, "duplicate failures must dedupe by hash");
    assert.equal(store.lessons[0].occurrences, 2);
    const serialized = JSON.stringify(store);
    assert.equal(serialized.includes("ya29.supersecret"), false);
    assert.equal(serialized.includes("user@example.com"), false);
    assert.equal(serialized.includes("AIzaSyFakeKey"), false);
    assert.equal(serialized.includes("sk-secretkey"), false);

    // Overflow cap test
    for (let i = 0; i < loop.MAX_LESSONS + 10; i += 1) {
      loop.recordFailureLesson(
        { signal: "tool_error", toolName: `tool_${i}`, errorClass: "Err", message: `unique failure ${i}` },
        { configDir: cfgDir }
      );
    }
    const capped = loop.loadLessonsStore({ configDir: cfgDir });
    assert.equal(capped.lessons.length <= loop.MAX_LESSONS, true);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("learningLoop tracks effectiveness before vs after injection and demotes ineffective lessons", () => {
  const loop = require(LOOP_PATH);
  const cfgDir = makeTempConfigDir();
  try {
    const r1 = loop.recordFailureLesson(
      { signal: "quota_exhausted_429", toolName: "accountProxy", errorClass: "Quota429", message: "429 quota exhausted on model X" },
      { configDir: cfgDir }
    );
    loop.markLessonsInjected([r1.hash], { configDir: cfgDir });

    let eff = loop.computeLessonEffectiveness(loop.loadLessonsStore({ configDir: cfgDir }).lessons[0]);
    assert.equal(eff.status, "effective");

    // Same failure keeps recurring after injection -> becomes ineffective and gets demoted.
    for (let i = 0; i < 3; i += 1) {
      loop.recordFailureLesson(
        { signal: "quota_exhausted_429", toolName: "accountProxy", errorClass: "Quota429", message: "429 quota exhausted on model X" },
        { configDir: cfgDir }
      );
    }
    const lesson = loop.loadLessonsStore({ configDir: cfgDir }).lessons[0];
    eff = loop.computeLessonEffectiveness(lesson);
    assert.equal(eff.status, "ineffective");
    assert.equal(lesson.occurrencesAfterInject, 3);

    const block = loop.formatLessonsForPreamble({ configDir: cfgDir });
    assert.equal(block.includes("model X"), false, "ineffective lessons should be demoted out of preamble");
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});

test("learningLoop recovers cleanly from a corrupted lessons.json store without crashing", () => {
  const loop = require(LOOP_PATH);
  const cfgDir = makeTempConfigDir();
  try {
    const storePath = loop.resolveLessonsStorePath({ configDir: cfgDir });
    fs.mkdirSync(path.dirname(storePath), { recursive: true });
    fs.writeFileSync(storePath, "{corrupt json!!!", "utf8");

    const loaded = loop.loadLessonsStore({ configDir: cfgDir });
    assert.deepEqual(loaded.lessons, []);

    const rec = loop.recordFailureLesson(
      { signal: "tool_error", toolName: "recovery_tool", errorClass: "Err", message: "recovered" },
      { configDir: cfgDir }
    );
    assert.equal(rec.ok, true);
    assert.equal(loop.loadLessonsStore({ configDir: cfgDir }).lessons.length, 1);
  } finally {
    fs.rmSync(cfgDir, { recursive: true, force: true });
  }
});
