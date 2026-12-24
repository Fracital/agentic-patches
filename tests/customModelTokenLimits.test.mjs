import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import test from "node:test";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const { injectPersonaVariantsIntoAvailableModels } = require("../patches/antigravity/personaMod.js");
const {
  clampGeminiMaxOutputTokensInParsedBody,
  parseInputTokenLimitExceeded,
  trimOverLimitGeminiPayload,
} = require("../patches/antigravity/accountProxy.js");

test("injectPersonaVariantsIntoAvailableModels clamps custom models to compaction-safe Gemini ceilings", () => {
  const payload = {
    models: {
      "gemini-4-neon-medium": {
        displayName: "Gemini Neon Medium",
        maxTokens: 1048576,
        maxOutputTokens: 65536,
      },
    },
  };
  const out = injectPersonaVariantsIntoAvailableModels(
    payload,
    [{ id: "kali", name: "Kali", context_window: 2000000, max_output: 131072 }],
    [{ id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash", contextWindow: 2000000, maxOutput: 131072 }]
  );
  const personaKeys = Object.keys(out.models).filter((k) => k.startsWith("persona:"));
  assert.ok(personaKeys.length > 0, "expected at least one injected persona model");
  for (const k of personaKeys) {
    const entry = out.models[k];
    assert.ok(entry.maxTokens <= 900000, `expected ${k}.maxTokens <= 900000, got ${entry.maxTokens}`);
    assert.ok(entry.maxOutputTokens <= 65536, `expected ${k}.maxOutputTokens <= 65536, got ${entry.maxOutputTokens}`);
  }
});

test("clampGeminiMaxOutputTokensInParsedBody clamps oversized output token fields only", () => {
  const body = {
    generationConfig: { maxOutputTokens: 131072 },
    request: { generation_config: { max_output_tokens: 128000 } },
  };
  assert.equal(clampGeminiMaxOutputTokensInParsedBody(body), true);
  assert.equal(body.generationConfig.maxOutputTokens, 65536);
  assert.equal(body.request.generation_config.max_output_tokens, 65536);

  const safeBody = { generationConfig: { maxOutputTokens: 8192 } };
  assert.equal(clampGeminiMaxOutputTokensInParsedBody(safeBody), false);
  assert.equal(safeBody.generationConfig.maxOutputTokens, 8192);
});

test("live.js and chatgptCos.js keep custom model limits within compaction-safe Gemini ceilings", () => {
  const liveSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  assert.match(liveSrc, /const GEMINI_COMPACTION_SAFE_MAX_TOKENS = 900000;/);
  assert.match(liveSrc, /const GEMINI_SAFE_MAX_OUTPUT_TOKENS = 65536;/);
  assert.match(liveSrc, /const clampCustomModelLimits = \(rawMaxTokens, rawMaxOutputTokens\) =>/);

  const cgSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/chatgptCos.js"), "utf8");
  for (const m of cgSrc.matchAll(/contextWindow:\s*(\d+)/g)) {
    assert.ok(Number(m[1]) <= 1048576, `chatgptCos contextWindow ${m[1]} exceeds Gemini hard cap`);
  }
  for (const m of cgSrc.matchAll(/maxOutput:\s*(\d+)/g)) {
    assert.ok(Number(m[1]) <= 65536, `chatgptCos maxOutput ${m[1]} exceeds Gemini max output`);
  }
});

test("parseInputTokenLimitExceeded parses suffix and no-suffix 400 messages", () => {
  const withSuffix = parseInputTokenLimitExceeded(
    "The input token count exceeds the maximum number of tokens allowed (1048576); input token count: 2369938."
  );
  assert.deepEqual(withSuffix, { limit: 1048576, actual: 2369938 });

  const noSuffixDefault = parseInputTokenLimitExceeded(
    "The input token count exceeds the maximum number of tokens allowed (1048576)."
  );
  assert.deepEqual(noSuffixDefault, { limit: 1048576, actual: Math.ceil(1048576 * 1.35) });

  const noSuffixFallbackBytes = parseInputTokenLimitExceeded(
    "The input token count exceeds the maximum number of tokens allowed (1048576).",
    6_000_000
  );
  assert.deepEqual(noSuffixFallbackBytes, { limit: 1048576, actual: 2_000_000 });
});

test("trimOverLimitGeminiPayload trims oversized body using no-suffix estimate", () => {
  const limitInfo = parseInputTokenLimitExceeded(
    "The input token count exceeds the maximum number of tokens allowed (1048576).",
    6_000_000
  );
  assert.ok(limitInfo);
  const contents = [
    { role: "user", parts: [{ text: "initial prompt" }] },
    { role: "model", parts: [{ text: "a".repeat(50_000) }] },
    { role: "user", parts: [{ text: "b".repeat(50_000) }] },
    { role: "model", parts: [{ text: "c".repeat(50_000) }] },
    { role: "user", parts: [{ text: "latest request" }] },
  ];
  const raw = Buffer.from(JSON.stringify({ request: { contents } }), "utf8");
  const trimmed = trimOverLimitGeminiPayload(raw, limitInfo.limit, limitInfo.actual, 0);
  assert.ok(trimmed, "expected trimOverLimitGeminiPayload to return a trimmed payload");
  assert.ok(trimmed.droppedTurns > 0, `expected droppedTurns > 0, got ${trimmed.droppedTurns}`);
  assert.ok(trimmed.droppedBytes > 0, `expected droppedBytes > 0, got ${trimmed.droppedBytes}`);
  assert.ok(trimmed.buf.length < raw.length, "expected trimmed buffer to be smaller than original");
});
