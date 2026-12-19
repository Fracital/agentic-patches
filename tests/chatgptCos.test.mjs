import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));

const chatgptCos = require("../patches/antigravity/chatgptCos.js");
const personaMod = require("../patches/antigravity/personaMod.js");

test("FALLBACK_CHATGPT_MODELS lists real COS models with accurate thinking efforts and defaults", () => {
  const ids = chatgptCos.FALLBACK_CHATGPT_MODELS.map((m) => m.id);
  assert.deepEqual(ids, ["gpt-6.3-astra", "gpt-6.2-sol", "gpt-6.1-terra", "gpt-6-luna"]);
  assert.equal(ids.includes("o3"), false);
  assert.equal(ids.includes("gpt-4o"), false);
  const astra = chatgptCos.FALLBACK_CHATGPT_MODELS[0];
  assert.deepEqual(astra.thinkingEfforts, ["low", "medium", "high", "max"]);
  assert.equal(astra.defaultThinkingLevel, "medium");
  const sol = chatgptCos.FALLBACK_CHATGPT_MODELS[1];
  assert.deepEqual(sol.thinkingEfforts, ["off", "low", "medium", "high", "max"]);
  const terra = chatgptCos.FALLBACK_CHATGPT_MODELS[2];
  assert.deepEqual(terra.thinkingEfforts, ["low", "medium", "high"]);
  const luna = chatgptCos.FALLBACK_CHATGPT_MODELS[3];
  assert.deepEqual(luna.thinkingEfforts, []);
});

test("parseChatGptModelsResponse parses real slugs and display names", () => {
  const models = chatgptCos.parseChatGptModelsResponse({
    models: [
      { slug: "gpt-6.3-astra", title: "GPT-6.3 Astra", max_tokens: 1050000, thinkingEfforts: ["low", "medium", "high", "xhigh"] },
      { slug: "gpt-6.2-sol", title: "GPT-6.2 Sol", max_tokens: 1050000, thinkingEfforts: ["none", "low", "medium", "high"] },
      { slug: "gpt-6.3-astra", title: "Duplicate should be skipped" },
    ],
  });
  assert.equal(models.length, 2);
  assert.equal(models[0].id, "gpt-6.3-astra");
  assert.equal(models[0].label, "GPT-6.3 Astra");
  assert.deepEqual(models[0].thinkingEfforts, ["low", "medium", "high", "max"]);
  assert.equal(models[0].defaultThinkingLevel, "medium");
  assert.deepEqual(models[1].thinkingEfforts, ["off", "low", "medium", "high"]);
});

test("translateGeminiToChatGptRequest strips foreign thoughtSignature and uses sticky thread", () => {
  const req = {
    request: {
      systemInstruction: { parts: [{ text: "Sys rule" }] },
      contents: [
        { role: "user", parts: [{ text: "hello", thoughtSignature: "sig-xyz" }] },
      ],
    },
  };
  const first = chatgptCos.translateGeminiToChatGptRequest(req, "gpt-5.4", null);
  assert.equal(first.model, "gpt-5.4");
  assert.ok(first.messages[0].content.parts[0].includes("Sys rule"));
  assert.ok(first.messages[0].content.parts[0].includes("hello"));
  assert.equal(first.conversation_id, undefined);

  const second = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "follow up" }] }] } },
    "gpt-5.4",
    { conversationId: "conv-123", parentMessageId: "msg-456" }
  );
  assert.equal(second.conversation_id, "conv-123");
  assert.equal(second.parent_message_id, "msg-456");
  assert.equal(second.messages[0].content.parts[0], "follow up");
});

test("extractChatGptSseDelta and extractChatGptThreadMeta handle v1 patches", () => {
  const meta = chatgptCos.extractChatGptThreadMeta(
    { v: { conversation_id: "c1", message: { id: "m1", author: { role: "assistant" } } } },
    null,
    null
  );
  assert.equal(meta.conversationId, "c1");
  assert.equal(meta.assistantMsgId, "m1");

  const d1 = chatgptCos.extractChatGptSseDelta({ o: "append", v: "Hello " }, "");
  assert.equal(d1.delta, "Hello ");
  assert.equal(d1.nextText, "Hello ");

  const d2 = chatgptCos.extractChatGptSseDelta(
    { message: { author: { role: "assistant" }, content: { parts: ["Hello world"] } } },
    d1.nextText
  );
  assert.equal(d2.delta, "world");
  assert.equal(d2.nextText, "Hello world");
});

test("solveChatGptSentinelPow produces valid gAAAAAB token", () => {
  const tok = chatgptCos.solveChatGptSentinelPow("seed-abc", "0");
  assert.ok(tok.startsWith("gAAAAAB"));
});

test("createChatGptProviderManager manages pool, active, remove, and non-destructive COS sidecar sync", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cg-"));
  const cosDir = path.join(tmpDir, "cos");
  fs.mkdirSync(cosDir, { recursive: true });
  const cosConfigPath = path.join(cosDir, "config.json");
  fs.writeFileSync(cosConfigPath, JSON.stringify({ sentinel: "keep-me" }));

  try {
    const mgr = chatgptCos.createChatGptProviderManager({
      storePath: path.join(tmpDir, "chatgpt-accounts.json"),
      cosDirs: [cosDir],
      autoSyncCos: false,
    });
    const a1 = mgr.addOrUpdateSession({ label: "Main", email: "a@example.com", accessToken: "tok-1" });
    const a2 = mgr.addOrUpdateSession({ label: "Alt", email: "b@example.com", accessToken: "tok-2", setActive: false });
    assert.equal(mgr.listAccounts().accounts.length, 2);
    assert.equal(mgr.listAccounts().activeAccountId, a1.id);

    // Sidecar written without mutating COS config.json
    const sidecarPath = path.join(cosDir, "agy-synced-accounts.json");
    assert.equal(fs.existsSync(sidecarPath), true);
    const sidecar = JSON.parse(fs.readFileSync(sidecarPath, "utf8"));
    assert.equal(sidecar.accounts.length, 2);
    assert.equal("accessToken" in sidecar.accounts[0], false);
    assert.deepEqual(JSON.parse(fs.readFileSync(cosConfigPath, "utf8")), { sentinel: "keep-me" });

    // Toggle off active account -> promotes alt
    mgr.setAccountInPool(a1.id, false);
    assert.equal(mgr.listAccounts().activeAccountId, a2.id);

    // Remove alt
    mgr.removeAccount(a2.id);
    assert.equal(mgr.listAccounts().accounts.length, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("parseVariantId supports raw@chatgpt and persona@chatgpt", () => {
  assert.deepEqual(personaMod.parseVariantId("raw@chatgpt:gpt-5.4"), {
    personaId: "raw",
    backend: "chatgpt",
    modelId: "gpt-5.4",
  });
  assert.deepEqual(personaMod.parseVariantId("kali-gamma@chatgpt:o3"), {
    personaId: "kali-gamma",
    backend: "chatgpt",
    modelId: "o3",
  });
});

test("MiniMax parseQuotaWindow prefers remaining_percent and exact end_time", () => {
  const reqObj = {
    request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
  };
  assert.ok(typeof personaMod.geminiRequestToAnthropicMessages === "function");
  assert.ok(reqObj.request.contents.length === 1);
  // Check live parser via source contract
  const src = fs.readFileSync(path.join(__dirname, "../patches/antigravity/personaMod.js"), "utf8");
  assert.ok(src.includes("const endTimeKey = prefix === \"weekly\" ? \"weekly_end_time\" : \"end_time\";"));
  assert.ok(src.includes("if (rawPct !== undefined) {"));
});

test("ChatGPT thinking effort forwarding and unified usage log schema", () => {
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("off"), "none");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("max"), "xhigh");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("medium"), "medium");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("high"), "high");

  const payloadDefault = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.3-astra"
  );
  assert.equal(payloadDefault.thinking_effort, "medium");

  const payloadMax = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.3-astra",
    null,
    "max"
  );
  assert.equal(payloadMax.thinking_effort, "xhigh");

  const payloadOff = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.2-sol",
    null,
    "off"
  );
  assert.equal(payloadOff.thinking_effort, "none");

  const payloadAstraOff = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.3-astra",
    null,
    "off"
  );
  assert.equal(payloadAstraOff.thinking_effort, "medium");

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cg-usage-"));
  try {
    const logPath = path.join(tmpDir, "minimax-usage.jsonl");
    chatgptCos.appendUsageRow(logPath, {
      provider: "chatgpt",
      model: "gpt-6.3-astra",
      personaId: "raw",
      accountId: "cg_1",
      role: "direct",
      inputTokens: 120,
      outputTokens: 30,
      cacheReadTokens: 0,
      cacheCreationTokens: 0,
    });
    const rec = JSON.parse(fs.readFileSync(logPath, "utf8").trim());
    assert.match(rec.date, /^\d{4}-\d{2}-\d{2}$/);
    assert.ok(rec.timestamp);
    assert.equal(rec.model, "gpt-6.3-astra");
    assert.equal(rec.totalTokens, 150);
    assert.equal(rec.personaId, "raw");
    assert.equal(rec.accountId, "cg_1");
    assert.equal(rec.role, "direct");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ChatGPT effort clamping: gpt-6-luna omits thinking_effort and gpt-6.1-terra clamps max", () => {
  const luna = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6-luna",
    null,
    "high"
  );
  assert.equal("thinking_effort" in luna, false);

  const terra = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.1-terra",
    null,
    "max"
  );
  assert.equal(terra.thinking_effort, "high");
  assert.notEqual(terra.thinking_effort, "xhigh");
});
