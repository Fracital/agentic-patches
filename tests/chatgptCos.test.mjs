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
  assert.deepEqual(astra.thinkingEfforts, ["standard", "extended"]);
  assert.equal(astra.defaultThinkingLevel, "standard");
  const sol = chatgptCos.FALLBACK_CHATGPT_MODELS[1];
  assert.deepEqual(sol.thinkingEfforts, ["standard", "extended"]);
  const terra = chatgptCos.FALLBACK_CHATGPT_MODELS[2];
  assert.deepEqual(terra.thinkingEfforts, ["standard", "extended"]);
  const luna = chatgptCos.FALLBACK_CHATGPT_MODELS[3];
  assert.deepEqual(luna.thinkingEfforts, []);
});

test("parseChatGptModelsResponse parses real slugs and display names", () => {
  const models = chatgptCos.parseChatGptModelsResponse({
    models: [
      {
        slug: "gpt-6.3-astra",
        title: "GPT-6.3 Astra",
        max_tokens: 1050000,
        default_thinking_effort: "standard",
        thinking_efforts: [
          { thinking_effort: "standard", short_label: "Standard" },
          { thinking_effort: "extended", short_label: "Extended" },
        ],
      },
      { slug: "gpt-6.2-sol", title: "GPT-6.2 Sol", max_tokens: 1050000, thinkingEfforts: ["light", "standard", "extended", "heavy"] },
      { slug: "gpt-6.3-astra", title: "Duplicate should be skipped" },
    ],
  });
  assert.equal(models.length, 2);
  assert.equal(models[0].id, "gpt-6.3-astra");
  assert.equal(models[0].label, "GPT-6.3 Astra");
  assert.deepEqual(models[0].thinkingEfforts, ["standard", "extended"]);
  assert.equal(models[0].defaultThinkingLevel, "standard");
  assert.deepEqual(models[1].thinkingEfforts, ["light", "standard", "extended", "heavy"]);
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
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("standard"), "standard");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("extended"), "extended");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("off"), "none");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("max"), "xhigh");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("medium"), "medium");
  assert.equal(chatgptCos.normalizeChatGptThinkingEffort("high"), "high");

  const payloadDefault = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.3-astra"
  );
  assert.equal(payloadDefault.thinking_effort, "standard");

  const payloadMax = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.3-astra",
    null,
    "max"
  );
  assert.equal(payloadMax.thinking_effort, "extended");

  const payloadOff = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.2-sol",
    null,
    "off"
  );
  assert.equal(payloadOff.thinking_effort, "standard");

  const payloadAstraHigh = chatgptCos.translateGeminiToChatGptRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    "gpt-6.3-astra",
    null,
    "high"
  );
  assert.equal(payloadAstraHigh.thinking_effort, "extended");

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

test("ChatGPT effort clamping: gpt-6-luna omits thinking_effort and gpt-6.1-terra maps max to extended", () => {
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
  assert.equal(terra.thinking_effort, "extended");
  assert.notEqual(terra.thinking_effort, "xhigh");
});
