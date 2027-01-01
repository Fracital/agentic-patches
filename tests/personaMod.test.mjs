import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

function makeJwt(payload) {
  const hdr = Buffer.from(JSON.stringify({ alg: "none", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${hdr}.${body}.sig`;
}

test("loadPersonas loads estro.help personas in expected order", () => {
  const estroDir = "/home/dev/src/estrohelp/internal/persona";
  if (!fs.existsSync(estroDir)) return;
  const personas = personaMod.loadPersonas([estroDir]);
  const ids = personas.map((p) => p.id);
  assert.ok(ids.includes("kali-neon"));
  assert.ok(ids.includes("kali-helium"));
  assert.ok(ids.includes("kali-catgirl"));
  assert.ok(!ids.includes("kali-eni"));
  assert.ok(ids.includes("kali-gamma"));
  assert.ok(ids.includes("kali-beta"));
  assert.ok(ids.includes("kali-epsilon"));
  assert.equal(ids[0], "kali-neon");
  assert.equal(ids[1], "kali-helium");
  assert.equal(ids[2], "kali-catgirl");
  assert.equal(ids[3], "kali-epsilon");
  assert.equal(ids[4], "kali-gamma");
  assert.equal(ids[5], "kali-beta");
  const catgirl = personaMod.resolvePersona(personas, "Kali Catgirl");
  assert.equal(catgirl?.id, "kali-catgirl");
  assert.equal(catgirl?.coordinatorOnly, false);
  assert.equal(catgirl?.vision, true);
  assert.ok(catgirl.system.includes("## Kali Catgirl persona rules"));
  assert.ok(catgirl.system.includes("Captcha stance:"));
  assert.doesNotMatch(catgirl.system, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
  const effCatgirl = personaMod.resolveEffectiveKaliPersona(catgirl, {
    contents: [{ role: "user", parts: [{ text: "<USER_REQUEST>hi</USER_REQUEST>" }] }],
  });
  assert.equal(effCatgirl.coordinatorOnly, false);
  assert.doesNotMatch(effCatgirl.system, /## Kali Neon coordinator rules/);
  const resolved = personaMod.resolvePersona(personas, "Kali Gamma");
  assert.equal(resolved?.id, "kali-gamma");
  assert.ok(resolved.system.length > 20);
});

test("significantWords and isPrimerRedundant match Go heuristic", () => {
  const words = personaMod.significantWords("Hello world, alpha beta testing debugging proxy!");
  assert.ok(words.has("hello"));
  assert.ok(words.has("world"));
  assert.ok(words.has("alpha"));
  assert.ok(words.has("testing"));
  assert.ok(words.has("debugging"));
  assert.ok(words.has("proxy"));
  assert.ok(!words.has("beta"));

  const primer = {
    user: "Explain proxy routing architecture carefully please",
    assistant: { content: "Sure.", reasoning: "Think about routing." },
  };
  assert.equal(
    personaMod.isPrimerRedundant(primer, [
      { role: "user", parts: [{ text: "Can you explain proxy routing architecture today?" }] },
    ]),
    true
  );
  assert.equal(
    personaMod.isPrimerRedundant(primer, [
      { role: "user", parts: [{ text: "What is the weather?" }] },
    ]),
    false
  );
});

test("buildPersonaVariants includes live MiniMax models and Native Agent", () => {
  const personas = [{ id: "kali-gamma", name: "Kali Gamma", system: "Be Kali Gamma." }];
  const catalog = personaMod.mergeMinimaxCatalog([{ id: "MiniMax-M5-Preview" }]);
  const variants = personaMod.buildPersonaVariants(personas, catalog);
  const names = variants.map((v) => v.displayName);
  assert.ok(names.includes("Kali Gamma (MiniMax M4)"));
  assert.ok(names.includes("Kali Gamma (MiniMax M3.1 Flash)"));
  assert.ok(names.includes("Kali Gamma (MiniMax M3)"));
  assert.ok(names.includes("Kali Gamma (MiniMax M2.7)"));
  assert.ok(names.includes("Kali Gamma (MiniMax M2.5)"));
  assert.ok(names.includes("Kali Gamma (MiniMax M5 Preview)"));
  assert.ok(names.includes("Kali Gamma (Native Agent)"));
  assert.equal(names.includes("Kali Gamma (MiniMax 2.0)"), false);
  assert.equal(names.includes("Kali Gamma (MiniMax M4 Highspeed)"), false);

  assert.equal(personaMod.normalizeMinimaxModelId("MiniMax-M2"), "MiniMax-M2.5");
  assert.equal(personaMod.normalizeMinimaxModelId("MiniMax-M4-Highspeed"), "MiniMax-M4");
  assert.equal(personaMod.normalizeMinimaxModelId(""), "MiniMax-M4");

  assert.deepEqual(personaMod.parseVariantId("kali-gamma@minimax:MiniMax-M4"), {
    personaId: "kali-gamma",
    backend: "minimax",
    modelId: "MiniMax-M4",
  });
  assert.deepEqual(personaMod.parseVariantId("kali-gamma@native"), {
    personaId: "kali-gamma",
    backend: "native",
    modelId: "native",
  });
});

test("DeepSeek-Flash is in MINIMAX_BUILTIN_CATALOG and survives live merge with expected variant id", () => {
  const builtin = personaMod.MINIMAX_BUILTIN_CATALOG.find((m) => m.id === "DeepSeek-Flash");
  assert.deepEqual(builtin, {
    id: "DeepSeek-Flash",
    label: "DeepSeek Flash",
    contextWindow: 400000,
    maxOutput: 128000,
    vision: false,
  });

  const merged = personaMod.mergeMinimaxCatalog([
    { id: "DeepSeek-Flash", contextWindow: 128000, maxOutput: 8192 },
    { id: "MiniMax-M5-Preview" },
  ]);
  const deepseekEntries = merged.filter((m) => m.id === "DeepSeek-Flash");
  assert.equal(deepseekEntries.length, 1);
  assert.equal(deepseekEntries[0].label, "DeepSeek Flash");
  assert.equal(deepseekEntries[0].contextWindow, 400000);
  assert.equal(deepseekEntries[0].maxOutput, 128000);
  assert.equal(deepseekEntries[0].builtin, true);

  assert.equal(personaMod.formatMinimaxModelLabel("DeepSeek-Flash"), "DeepSeek Flash");
  assert.equal(personaMod.modelRequiresAdaptiveThinking("DeepSeek-Flash"), true);

  const personas = [{ id: "kali-gamma", name: "Kali Gamma", system: "Be Kali Gamma." }];
  const variants = personaMod.buildPersonaVariants(personas, merged);
  const dsVariant = variants.find((v) => v.id === "kali-gamma@minimax:DeepSeek-Flash");
  assert.ok(dsVariant);
  assert.equal(dsVariant.displayName, "Kali Gamma (DeepSeek Flash)");
  assert.equal(dsVariant.contextWindow, 400000);
  assert.equal(dsVariant.maxOutput, 128000);

  assert.deepEqual(personaMod.parseVariantId("kali-gamma@minimax:DeepSeek-Flash"), {
    personaId: "kali-gamma",
    backend: "minimax",
    modelId: "DeepSeek-Flash",
  });

  const injected = personaMod.injectPersonaVariantsIntoAvailableModels(
    {
      models: { "gemini-4-neon-medium": { displayName: "Gemini Neon (Medium)", modelProvider: "MODEL_PROVIDER_GOOGLE" } },
      agentModelSorts: [{ displayName: "Recommended", groups: [{ modelIds: ["gemini-4-neon-medium"] }] }],
    },
    personas,
    merged
  );
  const dsInjected = injected.models["persona:kali-gamma@minimax:DeepSeek-Flash"];
  assert.ok(dsInjected);
  assert.equal(dsInjected.displayName, "Kali Gamma (DeepSeek Flash)");
  assert.equal(dsInjected.maxTokens, 400000);
  assert.equal(dsInjected.maxOutputTokens, 65536);
});

test("MiniMax Code OAuth device flow, PKCE, polling, refresh, and revocation", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-minimax-test-"));
  const authPath = path.join(tmpDir, "minimax-auth.json");
  const calls = [];
  let pollCount = 0;

  const fakeFetch = async (url, init) => {
    calls.push({ url: String(url), body: String(init?.body || "") });
    if (String(url).endsWith("/oauth2/device/code")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          device_code: "dev_123",
          user_code: "ABCD-EFGH",
          verification_uri: "https://account.minimax.io/oauth-authorize",
          verification_uri_complete: "https://account.minimax.io/oauth-authorize?user_code=ABCD-EFGH",
          expires_in: 300,
          interval: 3,
        }),
      };
    }
    if (String(url).endsWith("/oauth2/token")) {
      const params = new URLSearchParams(String(init?.body || ""));
      if (params.get("grant_type") === "refresh_token") {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: makeJwt({ sub: "user_1", scope: "agent.default" }),
            refresh_token: "rt_new",
            token_type: "Bearer",
            expires_in: 3600,
          }),
        };
      }
      pollCount += 1;
      if (pollCount === 1) {
        return { ok: false, status: 400, json: async () => ({ error: "authorization_pending" }) };
      }
      if (pollCount === 2) {
        return { ok: false, status: 400, json: async () => ({ error: "slow_down" }) };
      }
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: makeJwt({ sub: "user_1", account_id: "acct_1", scope: "agent.default" }),
          refresh_token: "rt_1",
          token_type: "Bearer",
          expires_in: 3600,
        }),
      };
    }
    if (String(url).endsWith("/oauth2/revoke")) {
      return { ok: true, status: 200, json: async () => ({}) };
    }
    throw new Error(`Unexpected URL: ${url}`);
  };

  try {
    const start = await personaMod.startMinimaxDeviceAuth({ region: "en", fetchImpl: fakeFetch });
    assert.equal(start.userCode, "ABCD-EFGH");
    assert.equal(start.deviceCode, "dev_123");
    assert.ok(start.codeVerifier.length > 20);
    assert.ok(calls[0].body.includes("client_id=mcode-public"));
    assert.ok(calls[0].body.includes("code_challenge_method=S256"));
    assert.ok(calls[0].body.includes("scope=agent.default"));
    assert.ok(calls[0].body.includes("audience=agent-backend"));

    const r1 = await personaMod.pollMinimaxDeviceTokenOnce({
      region: "en",
      deviceCode: start.deviceCode,
      codeVerifier: start.codeVerifier,
      fetchImpl: fakeFetch,
    });
    assert.equal(r1.status, "pending");

    const r2 = await personaMod.pollMinimaxDeviceTokenOnce({
      region: "en",
      deviceCode: start.deviceCode,
      codeVerifier: start.codeVerifier,
      fetchImpl: fakeFetch,
    });
    assert.equal(r2.status, "slow_down");

    const r3 = await personaMod.pollMinimaxDeviceTokenOnce({
      region: "en",
      deviceCode: start.deviceCode,
      codeVerifier: start.codeVerifier,
      fetchImpl: fakeFetch,
    });
    assert.equal(r3.status, "success");
    assert.equal(r3.grant.subject, "user_1");
    assert.equal(r3.grant.accountId, "acct_1");

    const mgr = personaMod.createMinimaxLoginManager({
      authPath,
      fetchImpl: fakeFetch,
      homeDir: tmpDir,
      now: () => 10_000,
    });
    personaMod.writeMinimaxOAuthStore(authPath, {
      version: 1,
      region: "en",
      accessToken: "old_at",
      refreshToken: "rt_1",
      tokenType: "Bearer",
      expiresAtMs: 50_000,
      subject: "user_1",
    });
    const refreshed = await mgr.getValidAccessToken("en");
    assert.ok(refreshed?.accessToken);
    assert.notEqual(refreshed.accessToken, "old_at");

    await mgr.logout("en");
    assert.equal(personaMod.readMinimaxOAuthStore(authPath), null);
    assert.ok(calls.some((c) => c.url.endsWith("/oauth2/revoke")));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("discoverMcodeCliAuth reads existing mcode CLI auth.json", () => {
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mcode-home-"));
  try {
    const authDir = path.join(tmpHome, ".minimax", "auth", "prod", "en", "mcode-public");
    fs.mkdirSync(authDir, { recursive: true });
    fs.writeFileSync(
      path.join(authDir, "auth.json"),
      JSON.stringify({
        accessToken: makeJwt({ sub: "cli_user", scope: "agent.default" }),
        refreshToken: "cli_rt",
        tokenType: "Bearer",
        expiresAtMs: Date.now() + 3600_000,
      })
    );
    const found = personaMod.discoverMcodeCliAuth("en", tmpHome);
    assert.equal(found?.source, "mcode-cli");
    assert.equal(found?.subject, "cli_user");
    assert.equal(found?.refreshToken, "cli_rt");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("applyPersonaToGeminiBody injects systemInstruction and primers for Cloud Code requests", () => {
  const persona = {
    id: "kali-gamma",
    name: "Kali Gamma",
    system: "You are Kali Gamma.",
    primers: [{ user: "Hi there", assistant: { content: "Ready to help." } }],
  };
  const wrapped = Buffer.from(
    JSON.stringify({
      request: {
        systemInstruction: { parts: [{ text: "Base system." }] },
        contents: [{ role: "user", parts: [{ text: "Solve this." }] }],
      },
    })
  );
  const out = JSON.parse(personaMod.applyPersonaToGeminiBody(wrapped, persona).toString("utf8"));
  assert.equal(out.request.systemInstruction.parts[0].text, "You are Kali Gamma.\n\nBase system.");
  assert.equal(out.request.contents.length, 3);
  assert.equal(out.request.contents[0].parts[0].text, "Hi there");
  assert.equal(out.request.contents[1].role, "model");
  assert.equal(out.request.contents[2].parts[0].text, "Solve this.");
});

test("Anthropic and OpenAI request/stream translators handle thinking, text, and tool calls", () => {
  const persona = {
    id: "kali-beta",
    name: "Kali Beta",
    system: "You are Kali Beta.",
    reasoning: true,
    primers: [{ user: "Ping", assistant: { content: "Pong", reasoning: "Quick check" } }],
  };
  const reqObj = {
    request: {
      contents: [{ role: "user", parts: [{ text: "List files" }] }],
      tools: [
        {
          functionDeclarations: [
            { name: "ls", description: "List directory", parameters: { type: "object", properties: {} } },
          ],
        },
      ],
    },
  };

  const anth = personaMod.geminiRequestToAnthropicMessages(reqObj, persona, "MiniMax-M4");
  assert.equal(anth.model, "MiniMax-M4");
  assert.equal(anth.system, "You are Kali Beta.");
  assert.equal(anth.tools[0].name, "ls");
  const anthState = {};
  const t1 = personaMod.anthropicSseEventToGeminiChunk(
    "content_block_delta",
    { index: 0, delta: { type: "thinking_delta", thinking: "hmm" } },
    anthState
  );
  assert.ok(t1.includes('"thought":true'));
  const t2 = personaMod.anthropicSseEventToGeminiChunk(
    "content_block_delta",
    { index: 1, delta: { type: "text_delta", text: "hello" } },
    anthState
  );
  assert.ok(t2.includes('"text":"hello"'));
  personaMod.anthropicSseEventToGeminiChunk(
    "content_block_start",
    { index: 2, content_block: { type: "tool_use", id: "tool_1", name: "ls" } },
    anthState
  );
  personaMod.anthropicSseEventToGeminiChunk(
    "content_block_delta",
    { index: 2, delta: { type: "input_json_delta", partial_json: '{"path":"."}' } },
    anthState
  );
  const t3 = personaMod.anthropicSseEventToGeminiChunk("content_block_stop", { index: 2 }, anthState);
  assert.ok(t3.includes('"name":"ls"'));
  assert.ok(t3.includes('"path":"."'));

  const oai = personaMod.geminiRequestToOpenAIChat(reqObj, persona, "MiniMax-M2");
  assert.equal(oai.model, "MiniMax-M2.5");
  assert.equal(oai.messages[0].role, "system");
  assert.equal(oai.tools[0].function.name, "ls");
  const oaiState = {};
  const o1 = personaMod.openAIChunkToGeminiSse(
    { choices: [{ delta: { reasoning_content: "plan", content: "ok" } }] },
    oaiState
  );
  assert.ok(o1.includes('"thought":true'));
  assert.ok(o1.includes('"text":"ok"'));
  personaMod.openAIChunkToGeminiSse(
    {
      choices: [
        {
          delta: { tool_calls: [{ index: 0, id: "call_1", function: { name: "ls", arguments: '{"a":1}' } }] },
        },
      ],
    },
    oaiState
  );
  const o2 = personaMod.openAIChunkToGeminiSse(
    { choices: [{ delta: {}, finish_reason: "tool_calls" }] },
    oaiState
  );
  assert.ok(o2.includes('"name":"ls"'));
  assert.ok(o2.includes('"a":1'));
});

test("multi-account MiniMax pool, quota parsing, sync bundle, and model dropdown injection", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-pool-"));
  const authPath = path.join(tmpDir, "minimax-auth.json");
  try {
    const fakeFetch = async (url) => {
      if (String(url).includes("coding_plan/remains")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            base_resp: { status_code: 0 },
            model_remains: [
              {
                model_name: "MiniMax-M2",
                current_interval_total_count: 100,
                current_interval_usage_count: 75,
                remains_time: 3600_000,
                current_weekly_total_count: 1000,
                current_weekly_usage_count: 600,
                weekly_remains_time: 86400_000,
              },
            ],
          }),
        };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };

    const mgr = personaMod.createMinimaxLoginManager({ authPath, homeDir: tmpDir, fetchImpl: fakeFetch });
    const a1 = mgr.addOrUpdateAccount({ label: "Primary", region: "en", authMode: "api-key", apiKey: "k1" });
    const a2 = mgr.addOrUpdateAccount({ label: "Backup", region: "en", authMode: "api-key", apiKey: "k2" });
    assert.equal(mgr.listAccounts().accounts.length, 2);
    assert.equal(mgr.listAccounts().activeAccountId, a1.id);

    mgr.setActiveAccount(a2.id);
    assert.equal(mgr.listAccounts().activeAccountId, a2.id);

    const quotaRes = await mgr.refreshAllQuotas("en");
    assert.equal(quotaRes.accounts[0].quota.fiveHour.remaining, 75);
    assert.equal(quotaRes.accounts[0].quota.weekly.remainingFraction, 0.6);

    const bundle = mgr.exportAccountsBundle();
    assert.equal(bundle.accounts.length, 2);

    const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-pool2-"));
    try {
      const mgr2 = personaMod.createMinimaxLoginManager({
        authPath: path.join(tmpDir2, "minimax-auth.json"),
        homeDir: tmpDir2,
        fetchImpl: fakeFetch,
      });
      mgr2.importAccountsBundle(bundle);
      assert.equal(mgr2.listAccounts().accounts.length, 2);
    } finally {
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }

    const injected = personaMod.injectPersonaVariantsIntoAvailableModels(
      {
        models: { "gemini-4-neon-medium": { displayName: "Gemini Neon (Medium)", modelProvider: "MODEL_PROVIDER_GOOGLE" } },
        agentModelSorts: [{ displayName: "Recommended", groups: [{ modelIds: ["gemini-4-neon-medium"] }] }],
      },
      [{ id: "kali-gamma", name: "Kali Gamma", system: "Be Kali." }],
      personaMod.mergeMinimaxCatalog([])
    );
    assert.equal(injected.models["persona:kali-gamma@minimax:MiniMax-M4"].displayName, "Kali Gamma (MiniMax M4)");
    assert.equal(injected.models["persona:kali-gamma@native"].displayName, "Kali Gamma (Native Agent)");
    const personaGroup = injected.agentModelSorts[0].groups.find((g) => g.groupName === "Personas");
    assert.ok(personaGroup && personaGroup.modelIds.includes("persona:kali-gamma@minimax:MiniMax-M4"));

    // Verify repeated migration with empty subject/accountId/email does not duplicate accounts.
    const dupDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-dedup-"));
    try {
      const dupAuth = path.join(dupDir, "minimax-auth.json");
      personaMod.writeMinimaxOAuthStore(dupAuth, {
        version: 1,
        region: "en",
        accessToken: "same_at",
        refreshToken: "same_rt",
        tokenType: "Bearer",
        expiresAtMs: Date.now() + 3600_000,
        subject: "",
        accountId: "",
        email: "",
      });
      const dupMgr = personaMod.createMinimaxLoginManager({ authPath: dupAuth, homeDir: dupDir, fetchImpl: fakeFetch });
      assert.equal(dupMgr.listAccounts().accounts.length, 1);
      assert.equal(dupMgr.listAccounts().accounts.length, 1);
      assert.equal(dupMgr.listAccounts().accounts.length, 1);
    } finally {
      fs.rmSync(dupDir, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("geminiRequestToAnthropicMessages normalizes uppercase schema types, correlates tool IDs, and merges same-role messages", () => {
  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "First part" }] },
        { role: "user", parts: [{ text: "Second part" }] },
        {
          role: "model",
          parts: [
            { text: "" },
            { functionCall: { name: "run_cmd", args: { cmd: "ls" } } },
          ],
        },
        {
          role: "user",
          parts: [
            { functionResponse: { name: "run_cmd", response: { out: "ok" } } },
          ],
        },
      ],
      tools: [
        {
          functionDeclarations: [
            {
              name: "run_cmd",
              description: "Run shell command",
              parameters: {
                type: "OBJECT",
                properties: {
                  cmd: { type: "STRING" },
                  timeout: { type: "INTEGER" },
                  flags: { type: "ARRAY", items: { type: "STRING" } },
                },
              },
            },
          ],
        },
      ],
    },
  };

  const anth = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M2");
  assert.equal(anth.model, "MiniMax-M2.5");
  assert.equal(anth.tools[0].input_schema.type, "object");
  assert.equal(anth.tools[0].input_schema.properties.cmd.type, "string");
  assert.equal(anth.tools[0].input_schema.properties.timeout.type, "integer");
  assert.equal(anth.tools[0].input_schema.properties.flags.type, "array");
  assert.equal(anth.tools[0].input_schema.properties.flags.items.type, "string");

  assert.equal(anth.messages.length, 3);
  assert.equal(anth.messages[0].role, "user");
  assert.equal(anth.messages[0].content.length, 2);
  assert.equal(anth.messages[1].role, "assistant");
  assert.equal(anth.messages[1].content.length, 1);
  assert.equal(anth.messages[1].content[0].type, "tool_use");
  assert.equal(anth.messages[2].role, "user");
  assert.equal(anth.messages[2].content[0].type, "tool_result");
  assert.equal(anth.messages[2].content[0].tool_use_id, anth.messages[1].content[0].id);
});

test("handleMinimaxProxyRequest supports skipWriteOnStatus for multi-account failover and streams 200 directly", async () => {
  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      headers: null,
      ended: false,
      writeHead(code, headers) {
        this.statusCode = code;
        this.headers = headers;
      },
      write(chunk) {
        chunks.push(String(chunk));
      },
      end(chunk) {
        if (chunk) chunks.push(String(chunk));
        this.ended = true;
      },
      body() {
        return chunks.join("");
      },
    };
  };

  const res429 = makeMockRes();
  const r429 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
    persona: null,
    modelId: "MiniMax-M2",
    authMode: "oauth",
    accessToken: "tok_1",
    region: "en",
    res: res429,
    skipWriteOnStatus: [429, 401],
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      text: async () => "rate limited",
    }),
  });
  assert.equal(r429.statusCode, 429);
  assert.equal(r429.retryable, true);
  assert.equal(res429.statusCode, 0);
  assert.equal(res429.ended, false);

  const res200 = makeMockRes();
  const r200 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
    persona: null,
    modelId: "MiniMax-M2",
    authMode: "oauth",
    accessToken: "tok_2",
    region: "en",
    res: res200,
    skipWriteOnStatus: [],
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      text: async () =>
        'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"hi back"}}\n\n' +
        'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
    }),
  });
  assert.equal(r200.statusCode, 200);
  assert.equal(res200.statusCode, 200);
  assert.equal(res200.ended, true);
  assert.ok(res200.body().includes("hi back"));
  assert.ok(res200.body().includes('"modelVersion":"MiniMax-M2.5"'));
});

test("quota parser handles *_remaining_percent and does not send realUserID as X-Group-Id", async () => {
  const seenHeaders = [];
  const quota = await personaMod.fetchMinimaxAccountQuota({
    region: "en",
    accessToken: "tok_test",
    fetchImpl: async (_url, init) => {
      seenHeaders.push(init?.headers || {});
      return {
        ok: true,
        status: 200,
        json: async () => ({
          base_resp: { status_code: 0, status_msg: "success" },
          model_remains: [
            {
              model_name: "MiniMax-M4",
              current_interval_total_count: 0,
              current_interval_usage_count: 0,
              current_interval_remaining_percent: 99,
              remains_time: 17000000,
              current_weekly_total_count: 0,
              current_weekly_usage_count: 0,
              current_weekly_remaining_percent: 87,
              weekly_remains_time: 600000000,
            },
          ],
        }),
      };
    },
  });
  assert.equal(seenHeaders[0]["X-Group-Id"], undefined);
  assert.equal(quota.fiveHour.remainingFraction, 0.99);
  assert.equal(quota.fiveHour.remainingPercent, 99);
  assert.equal(quota.weekly.remainingFraction, 0.87);
  assert.equal(quota.weekly.remainingPercent, 87);
});

test("multimodal inlineData/fileData images and tool edge cases translate for Anthropic and OpenAI", () => {
  const reqObj = {
    request: {
      contents: [
        {
          role: "user",
          parts: [
            { inlineData: { mimeType: "image/png", data: "aW1hZ2U=" } },
          ],
        },
        {
          role: "model",
          parts: [
            { functionCall: { name: "inspect", args: { id: 1 } } },
          ],
        },
        {
          role: "user",
          parts: [
            { functionResponse: { name: "inspect", response: { ok: true } } },
            { text: "Now summarize." },
            { fileData: { fileUri: "https://example.com/a.png" } },
          ],
        },
      ],
    },
  };

  const anth = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M4");
  assert.equal(anth.messages[0].content[0].type, "image");
  assert.equal(anth.messages[0].content[0].source.media_type, "image/png");
  assert.equal(anth.messages[0].content[0].source.data, "aW1hZ2U=");
  assert.equal(anth.messages[2].content[0].type, "tool_result");
  assert.equal(anth.messages[2].content[0].tool_use_id, anth.messages[1].content[0].id);
  assert.equal(anth.messages[2].content[1].type, "text");
  assert.equal(anth.messages[2].content[2].type, "image");
  assert.equal(anth.messages[2].content[2].source.url, "https://example.com/a.png");

  const oai = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M4", { useMinimaxCodePrompt: false });
  assert.equal(oai.stream_options.include_usage, true);
  assert.equal(Array.isArray(oai.messages[0].content), true);
  assert.equal(oai.messages[0].content[0].type, "image_url");
  assert.equal(oai.messages[0].content[0].image_url.url, "data:image/png;base64,aW1hZ2U=");
  assert.equal(oai.messages[1].content, null);
  assert.equal(oai.messages[2].role, "tool");
  assert.equal(oai.messages[2].tool_call_id, oai.messages[1].tool_calls[0].id);
  assert.equal(oai.messages[3].role, "user");
  assert.equal(oai.messages[3].content[0].text, "Now summarize.");
  assert.equal(oai.messages[3].content[1].image_url.url, "https://example.com/a.png");
});

test("Anthropic SSE tracks message_start usage, cache tokens, modelVersion, ping, error, and inline tool input", () => {
  const state = {};
  assert.equal(
    personaMod.anthropicSseEventToGeminiChunk(
      "message_start",
      {
        message: {
          model: "MiniMax-M4",
          usage: { input_tokens: 120, cache_read_input_tokens: 30, cache_creation_input_tokens: 10 },
        },
      },
      state
    ),
    null
  );
  assert.equal(personaMod.anthropicSseEventToGeminiChunk("ping", {}, state), null);
  personaMod.anthropicSseEventToGeminiChunk(
    "content_block_start",
    { index: 0, content_block: { type: "tool_use", id: "tu_1", name: "noop", input: { x: 42 } } },
    state
  );
  const toolFrame = personaMod.anthropicSseEventToGeminiChunk("content_block_stop", { index: 0 }, state);
  assert.ok(toolFrame.includes('"x":42'));
  assert.ok(toolFrame.includes('"modelVersion":"MiniMax-M4"'));

  const deltaFrame = personaMod.anthropicSseEventToGeminiChunk(
    "message_delta",
    { delta: { stop_reason: "end_turn" }, usage: { output_tokens: 55 } },
    state
  );
  const parsed = JSON.parse(deltaFrame.replace(/^data:\s*/, "").trim());
  assert.equal(parsed.response.modelVersion, "MiniMax-M4");
  assert.equal(parsed.response.usageMetadata.promptTokenCount, 120);
  assert.equal(parsed.response.usageMetadata.candidatesTokenCount, 55);
  assert.equal(parsed.response.usageMetadata.cachedContentTokenCount, 30);
  assert.equal(parsed.response.usageMetadata.totalTokenCount, 215);

  const errFrame = personaMod.anthropicSseEventToGeminiChunk(
    "error",
    { error: { type: "overloaded_error", message: "Upstream busy" } },
    state
  );
  assert.ok(errFrame.includes("Upstream busy"));
  assert.equal(state.streamError.type, "overloaded_error");
});

test("OpenAI SSE emits trailing usage-only chunks with modelVersion", () => {
  const state = {};
  const frame = personaMod.openAIChunkToGeminiSse(
    {
      model: "MiniMax-M4",
      choices: [],
      usage: { prompt_tokens: 10, completion_tokens: 20, total_tokens: 30 },
    },
    state
  );
  const parsed = JSON.parse(frame.replace(/^data:\s*/, "").trim());
  assert.equal(parsed.response.modelVersion, "MiniMax-M4");
  assert.equal(parsed.response.usageMetadata.totalTokenCount, 30);
  assert.equal(state.usage.totalTokens, 30);
});

test("handleMinimaxProxyRequest propagates client abort signal and forceRefreshAccount refreshes OAuth", async () => {
  const { EventEmitter } = require("node:events");
  const req = new EventEmitter();
  const res = new EventEmitter();
  res.writableEnded = false;
  res.destroyed = false;
  res.writeHead = () => {};
  res.write = () => {};
  res.end = () => {
    res.writableEnded = true;
  };
  let seenSignal = null;
  const r = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_abort",
    req,
    res,
    usageLogPath: null,
    fetchImpl: async (_url, init) => {
      seenSignal = init.signal;
      req.emit("close");
      throw new Error("aborted");
    },
  });
  assert.equal(seenSignal.aborted, true);
  assert.equal(r.aborted, true);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-force-"));
  try {
    const authPath = path.join(tmpDir, "minimax-auth.json");
    let refreshCalls = 0;
    const mgr = personaMod.createMinimaxLoginManager({
      authPath,
      homeDir: tmpDir,
      fetchImpl: async (url) => {
        if (String(url).endsWith("/oauth2/token")) {
          refreshCalls += 1;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              access_token: makeJwt({ sub: "u1", scope: "agent.default" }),
              refresh_token: "rt_refreshed",
              token_type: "Bearer",
              expires_in: 3600,
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    const acct = mgr.addOrUpdateAccount({
      label: "Primary",
      region: "en",
      authMode: "oauth",
      accessToken: "old_valid_looking_tok",
      refreshToken: "rt_orig",
      expiresAtMs: Date.now() + 3600_000,
    });
    const refreshed = await mgr.forceRefreshAccount(acct.id);
    assert.equal(refreshCalls, 1);
    assert.notEqual(refreshed.accessToken, "old_valid_looking_tok");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createTokenmaxxingManager supports device login and strict usage/sync payload", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tmx-"));
  const cfgPath = path.join(tmpDir, "config.json");
  const usagePath = path.join(tmpDir, "minimax-usage.jsonl");
  const syncBodies = [];
  try {
    personaMod.recordMinimaxUsage(
      {
        timestamp: "2026-12-19T05:00:00Z",
        model: "MiniMax-M4",
        personaId: "kali-gamma",
        inputTokens: 100,
        outputTokens: 50,
        cacheReadTokens: 10,
      },
      usagePath
    );
    const mgr = personaMod.createTokenmaxxingManager({
      configPath: cfgPath,
      accountsPath: path.join(tmpDir, "tokenmaxxing-accounts.json"),
      usageLogPath: usagePath,
      fetchImpl: async (url, init) => {
        const u = String(url);
        if (u.endsWith("/cli/login/start")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              code: "TMX-1234",
              deviceCode: "dev_tmx_1",
              userCode: "TMX-1234",
              verificationUri: "https://tokenmaxxing.sh/device",
              expiresAt: new Date(Date.now() + 300_000).toISOString(),
              intervalSeconds: 30,
            }),
          };
        }
        if (u.endsWith("/cli/login/poll")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ status: "complete", token: "tmx_tok_abc", user: { email: "test@example.com" } }),
          };
        }
        if (u.endsWith("/usage/sync")) {
          syncBodies.push(JSON.parse(String(init.body)));
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    const started = await mgr.startLogin();
    assert.equal(started.status, "pending");
    assert.equal(started.userCode, "TMX-1234");
    const polled = await mgr.pollOnce();
    assert.equal(polled.status, "success");
    assert.equal(polled.connected, true);

    const synced = await mgr.syncUsage();
    assert.equal(synced.ok, true);
    assert.equal(syncBodies.length, 1);
    const body = syncBodies[0];
    assert.deepEqual(Object.keys(body).sort(), ["days", "device", "sourceStats"]);
    assert.equal(body.days[0].source, "antigravity");
    assert.equal(body.days[0].model, "MiniMax-M4");
    assert.equal(body.days[0].inputTokens, 100);
    assert.equal(body.days[0].outputTokens, 50);
    assert.equal(body.days[0].cacheReadTokens, 10);
    assert.equal(body.days[0].totalTokens, 160);
    assert.equal("personaId" in body.days[0], false);

    // When daemon service.json / service-state.json exist, getLocalSummary detects them
    // and syncUsage omits sourceStats so the daemon's real sessionCount is not clobbered.
    fs.writeFileSync(path.join(tmpDir, "service.json"), JSON.stringify({ runnerVersion: "0.7.11" }));
    fs.writeFileSync(
      path.join(tmpDir, "service-state.json"),
      JSON.stringify({
        lastSchedulerActive: true,
        lastSuccessAt: "2026-12-19T07:00:00.000Z",
        lastSyncStatus: "ok",
        lastCliVersion: "0.7.11",
        lastSources: [{ source: "antigravity", sessions: 2483, spendUsd: 108.08 }],
      })
    );
    const summary = mgr.getState();
    assert.equal(summary.daemonInstalled, true);
    assert.equal(summary.timerActive, true);
    assert.equal(summary.lastSyncAt, "2026-12-19T07:00:00.000Z");
    assert.equal(summary.lastSyncStatus, "ok");
    assert.equal(summary.serviceVersion, "0.7.11");
    assert.equal(summary.syncedSessions, 2483);
    assert.equal(summary.syncedSpendUsd, 108.08);
    assert.equal(summary.pendingRows, 1);

    const syncedWithDaemon = await mgr.syncUsage();
    assert.equal(syncedWithDaemon.ok, true);
    assert.equal(syncBodies.length, 2);
    assert.equal("sourceStats" in syncBodies[1], false);
    assert.deepEqual(syncBodies[1].result, undefined);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createTokenmaxxingManager supports multi-account seeding, dedup, switch, and remove without leaking tokens", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tmx-multi-"));
  const cfgPath = path.join(tmpDir, "config.json");
  const acctsPath = path.join(tmpDir, "tokenmaxxing-accounts.json");
  try {
    personaMod.writeTokenmaxxingConfig(cfgPath, {
      apiUrl: "https://api.tokenmaxxing.sh",
      wwwUrl: "https://tokenmaxxing.sh",
      deviceId: "dev-1",
      token: "secret_tok_1",
    });
    const mgr = personaMod.createTokenmaxxingManager({
      configPath: cfgPath,
      accountsPath: acctsPath,
      usageLogPath: path.join(tmpDir, "usage.jsonl"),
    });
    const seeded = mgr.getState();
    assert.equal(seeded.accounts.length, 1);
    assert.equal(seeded.accounts[0].active, true);
    assert.equal(seeded.accounts[0].hasToken, true);
    assert.equal("token" in seeded.accounts[0], false);

    // Add second account and make active
    const acct2 = mgr.addOrUpdateAccount({
      login: "alice",
      name: "Alice",
      token: "secret_tok_2",
      setActive: true,
    });
    const afterAdd = mgr.getState();
    assert.equal(afterAdd.accounts.length, 2);
    assert.equal(afterAdd.activeAccountId, acct2.id);
    assert.equal(personaMod.readTokenmaxxingConfig(cfgPath).token, "secret_tok_2");

    // Deduplicate by login
    mgr.addOrUpdateAccount({ login: "ALICE", name: "Alice Updated", token: "secret_tok_2b", setActive: true });
    const afterDedup = mgr.getState();
    assert.equal(afterDedup.accounts.length, 2);
    assert.equal(personaMod.readTokenmaxxingConfig(cfgPath).token, "secret_tok_2b");

    // Switch back to first account
    const firstId = afterDedup.accounts.find((a) => a.id !== afterDedup.activeAccountId).id;
    mgr.setActiveAccount(firstId);
    assert.equal(mgr.getState().activeAccountId, firstId);
    assert.equal(personaMod.readTokenmaxxingConfig(cfgPath).token, "secret_tok_1");

    // Remove active first account -> promotes second account
    mgr.removeAccount(firstId);
    assert.equal(mgr.getState().accounts.length, 1);
    assert.equal(personaMod.readTokenmaxxingConfig(cfgPath).token, "secret_tok_2b");

    // Remove last account -> clears token in config.json
    const lastId = mgr.getState().accounts[0].id;
    mgr.removeAccount(lastId);
    assert.equal(mgr.getState().accounts.length, 0);
    assert.equal(personaMod.readTokenmaxxingConfig(cfgPath).token, "");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("thinkingLevel translates safely for MiniMax-M4 (adaptive only) and other MiniMax models", () => {
  assert.equal(personaMod.normalizeThinkingLevel("NONE"), "off");
  assert.equal(personaMod.normalizeThinkingLevel("disabled"), "off");
  assert.equal(personaMod.normalizeThinkingLevel("xhigh"), "max");
  assert.equal(personaMod.normalizeThinkingLevel("invalid"), "");

  const reqObj = { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } };

  const m4Off = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M4", { thinkingLevel: "off" });
  assert.equal(m4Off.thinking, undefined);
  assert.equal(m4Off.output_config.effort, "low");

  const m4Low = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M4", { thinkingLevel: "low" });
  assert.equal(m4Low.thinking, undefined);
  assert.equal(m4Low.output_config.effort, "low");

  const m4High = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M4", { thinkingLevel: "high" });
  assert.equal(m4High.thinking.type, "enabled");
  assert.equal(m4High.thinking.budget_tokens, 16384);
  assert.ok(m4High.max_tokens > m4High.thinking.budget_tokens);

  const m25Off = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M2.5", { thinkingLevel: "off" });
  assert.equal(m25Off.thinking.type, "disabled");

  const oaiM4Off = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M4", { thinkingLevel: "off" });
  assert.equal(oaiM4Off.reasoning_effort, "low");

  const oaiM25Off = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M2.5", { thinkingLevel: "off" });
  assert.equal(oaiM25Off.reasoning_effort, "none");

  const oaiM4Max = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M4", { thinkingLevel: "max" });
  assert.equal(oaiM4Max.reasoning_effort, "high");

  assert.equal(personaMod.modelRequiresAdaptiveThinking("MiniMax-M4"), true);
  assert.equal(personaMod.modelRequiresAdaptiveThinking("MiniMax-M4-Highspeed"), true);
  assert.equal(personaMod.modelRequiresAdaptiveThinking("MiniMax-M3.1-Flash"), true);
  assert.equal(personaMod.modelRequiresAdaptiveThinking("MiniMax-M3"), false);
  assert.equal(personaMod.modelRequiresAdaptiveThinking("MiniMax-M2.7"), false);
  assert.equal(personaMod.modelRequiresAdaptiveThinking("MiniMax-M2.5"), false);

  const m31Off = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M3.1-Flash", {
    thinkingLevel: "off",
  });
  assert.equal(m31Off.thinking, undefined);
  assert.equal(m31Off.output_config.effort, "low");

  const oaiM31Off = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M3.1-Flash", { thinkingLevel: "off" });
  assert.equal(oaiM31Off.reasoning_effort, "low");

  assert.equal(personaMod.getDefaultThinkingLevel(null, "MiniMax-M4"), "medium");
  assert.equal(personaMod.getDefaultThinkingLevel(null, "MiniMax-M2.5"), "medium");
  assert.equal(
    personaMod.getDefaultThinkingLevel({ levels: ["low", "high", "max"], thinking_off: true }, "MiniMax-M4"),
    "high"
  );
  assert.equal(
    personaMod.getDefaultThinkingLevel({ levels: ["low", "max"], thinking_off: false }, "MiniMax-M4"),
    "low"
  );
});

test("neonModelLock hides redundant Gemini Helium (Orchestrator) while keeping Neon Orchestrator and Helium", () => {
  const accountProxy = require("../patches/antigravity/accountProxy.js");
  assert.equal(
    accountProxy.isNeonLockAllowedModel("gemini-helium-orchestrator", { displayName: "Gemini Helium (Orchestrator)" }),
    false
  );
  assert.equal(
    accountProxy.isNeonLockAllowedModel("orchestrator-helium", { displayName: "Orchestrator (Helium)" }),
    false
  );
  assert.equal(
    accountProxy.isNeonLockAllowedModel("gemini-4-neon-orchestrator", { displayName: "Orchestrator (Neon)" }),
    true
  );
  assert.equal(
    accountProxy.isNeonLockAllowedModel("gemini-helium-medium", { displayName: "Gemini Helium (Medium)" }),
    true
  );
  assert.equal(
    accountProxy.isNeonLockAllowedModel("gemini-helium-low", { displayName: "Gemini Helium (Low)" }),
    true
  );
});

test("backend parity: persona cache, maxOutput clamp, Retry-After, genCfg/toolConfig, thoughtsTokenCount, empty contents", async () => {
  const estroDir = "/home/dev/src/estrohelp/internal/persona";
  if (fs.existsSync(estroDir)) {
    const first = personaMod.loadPersonas([estroDir]);
    const second = personaMod.loadPersonas([estroDir]);
    assert.equal(first, second);
  }

  assert.equal(personaMod.getMinimaxModelMaxOutput("MiniMax-M4"), 128000);
  assert.equal(personaMod.getMinimaxModelMaxOutput("MiniMax-M2.5"), 65536);

  assert.equal(personaMod.parseRetryAfterMs("15"), 15000);
  assert.equal(personaMod.parseRetryAfterMs("1"), 5000);
  assert.equal(personaMod.parseRetryAfterMs("9999"), 600000);
  assert.equal(personaMod.parseRetryAfterMs("invalid"), undefined);

  const reqObj = {
    request: {
      systemInstruction: { parts: [{ text: "System only." }] },
      contents: [],
      generationConfig: {
        maxOutputTokens: 200000,
        temperature: 0.3,
        topP: 0.9,
        topK: 40,
        stopSequences: ["END"],
      },
      tools: [
        {
          functionDeclarations: [
            { name: "ping", description: "Ping", parameters: { type: "OBJECT", properties: {} } },
          ],
        },
      ],
      toolConfig: {
        functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["ping"] },
      },
    },
  };

  const anth = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M2.5", { thinkingLevel: "max" });
  assert.equal(anth.messages.length, 1);
  assert.equal(anth.max_tokens, 65536);
  assert.ok(anth.thinking.budget_tokens < anth.max_tokens);
  assert.equal(anth.top_p, 0.9);
  assert.equal(anth.top_k, 40);
  assert.deepEqual(anth.stop_sequences, ["END"]);
  assert.deepEqual(anth.tool_choice, { type: "tool", name: "ping" });

  const oai = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M2.5");
  assert.equal(oai.max_tokens, 65536);
  assert.equal(oai.top_p, 0.9);
  assert.deepEqual(oai.stop, ["END"]);
  assert.deepEqual(oai.tool_choice, { type: "function", function: { name: "ping" } });

  const reqNone = {
    request: {
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: [{ functionDeclarations: [{ name: "ping", parameters: { type: "OBJECT" } }] }],
      toolConfig: { functionCallingConfig: { mode: "NONE" } },
    },
  };
  const anthNone = personaMod.geminiRequestToAnthropicMessages(reqNone, null, "MiniMax-M4");
  assert.equal(anthNone.tools, undefined);
  assert.equal(anthNone.tool_choice, undefined);
  const oaiNone = personaMod.geminiRequestToOpenAIChat(reqNone, null, "MiniMax-M4");
  assert.equal(oaiNone.tools, undefined);
  assert.equal(oaiNone.tool_choice, "none");

  const anthState = {};
  const deltaFrame = personaMod.anthropicSseEventToGeminiChunk(
    "message_delta",
    {
      delta: { stop_reason: "end_turn" },
      usage: { input_tokens: 10, output_tokens: 20, output_tokens_details: { thinking_tokens: 8 } },
    },
    anthState
  );
  const parsedAnth = JSON.parse(deltaFrame.replace(/^data:\s*/, "").trim());
  assert.equal(parsedAnth.response.usageMetadata.thoughtsTokenCount, 8);
  assert.equal(anthState.usage.thinkingTokens, 8);

  const oaiState = {};
  const oaiFrame = personaMod.openAIChunkToGeminiSse(
    {
      model: "MiniMax-M4",
      choices: [],
      usage: {
        prompt_tokens: 10,
        completion_tokens: 20,
        total_tokens: 30,
        completion_tokens_details: { reasoning_tokens: 7 },
      },
    },
    oaiState
  );
  const parsedOai = JSON.parse(oaiFrame.replace(/^data:\s*/, "").trim());
  assert.equal(parsedOai.response.usageMetadata.thoughtsTokenCount, 7);

  const r429 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok",
    res: { writeHead() {}, write() {}, end() {} },
    skipWriteOnStatus: [429],
    usageLogPath: null,
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      headers: { get: (k) => (k.toLowerCase() === "retry-after" ? "12" : null) },
      text: async () => "rate limited",
    }),
  });
  assert.equal(r429.statusCode, 429);
  assert.equal(r429.retryable, true);
  assert.equal(r429.retryAfterMs, 12000);
});

test("MiniMax Code default system prompt and tool conventions apply cleanly without renaming tools", () => {
  const reqObj = {
    request: {
      systemInstruction: { parts: [{ text: "Workspace rule." }] },
      contents: [{ role: "user", parts: [{ text: "Check package.json" }] }],
      tools: [
        {
          functionDeclarations: [
            {
              name: "read_file",
              description: "Read a file.",
              parameters: { type: "OBJECT", properties: { Path: { type: "STRING" } }, required: ["Path"] },
            },
            {
              name: "run_command",
              description: "Run bash.",
              parameters: { type: "OBJECT", properties: { CommandLine: { type: "STRING" } } },
            },
            {
              name: "edit_file",
              description: "Edit a file.",
              parameters: { type: "OBJECT", properties: { Path: { type: "STRING" } } },
            },
          ],
        },
      ],
    },
  };

  // Direct MiniMax (persona: null) gets default prompt before workspace rule + enriched tool descriptions
  const anth = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M4");
  assert.ok(anth.system.startsWith("# Harness"));
  assert.ok(anth.system.endsWith("Workspace rule."));
  assert.equal(anth.tools[0].name, "read_file");
  assert.deepEqual(anth.tools[0].input_schema.required, ["Path"]);
  assert.ok(anth.tools[0].description.includes("Read missing context before editing"));
  assert.ok(anth.tools[1].description.includes("fresh shell"));
  assert.ok(anth.tools[2].description.includes("copy target text verbatim"));

  // Idempotent tool enrichment
  const once = personaMod.applyMinimaxCodeToolConventions([
    { name: "read_file", description: "Read a file.", parameters: { type: "object" } },
  ]);
  const twice = personaMod.applyMinimaxCodeToolConventions(once);
  assert.equal(twice[0].description, once[0].description);

  // Disabled toggles omit prompt and enrichment
  const anthOff = personaMod.geminiRequestToAnthropicMessages(reqObj, null, "MiniMax-M4", {
    useMinimaxCodePrompt: false,
    useMinimaxCodeToolDefs: false,
  });
  assert.equal(anthOff.system, "Workspace rule.");
  assert.equal(anthOff.tools[0].description, "Read a file.");

  // Kali persona keeps its own system prompt (does not inject MiniMax Code prompt)
  const kali = { id: "kali-gamma", name: "Kali Gamma", system: "You are Kali Gamma." };
  const anthKali = personaMod.geminiRequestToAnthropicMessages(reqObj, kali, "MiniMax-M4");
  assert.ok(anthKali.system.startsWith("You are Kali Gamma."));
  assert.equal(anthKali.system.includes("# Harness"), false);

  // OpenAI path mirrors the same defaults
  const oai = personaMod.geminiRequestToOpenAIChat(reqObj, null, "MiniMax-M4");
  assert.equal(oai.messages[0].role, "system");
  assert.ok(oai.messages[0].content.startsWith("# Harness"));
  assert.equal(oai.tools[0].function.name, "read_file");
  assert.ok(oai.tools[0].function.description.includes("Read missing context before editing"));
});

test("extractConversationId and pruneThreadVariants support per-thread routing", () => {
  const idA = "11111111-2222-3333-4444-555555555555";
  const idB = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";

  assert.equal(personaMod.extractConversationId({}, { "x-conversation-id": idA.toUpperCase() }), idA);
  assert.equal(
    personaMod.extractConversationId({
      request: { systemInstruction: { parts: [{ text: `Context\nConversation ID: ${idB}` }] } },
    }),
    idB
  );
  assert.equal(
    personaMod.extractConversationId({
      request: { systemInstruction: { parts: [{ text: `Artifact dir: /home/dev/.gemini/brain/${idA}/scratch` }] } },
    }),
    idA
  );
  assert.equal(personaMod.extractConversationId({ request: { sessionId: idB } }), idB);
  assert.equal(personaMod.extractConversationId({ user_prompt_id: "prompt-123" }), "prompt-123");
  assert.equal(personaMod.extractConversationId({ request: { contents: [] } }), "");

  const pruned = personaMod.pruneThreadVariants(
    {
      old: { activeVariantId: "raw@minimax:MiniMax-M4", updatedAtMs: 1 },
      mid: { activeVariantId: "raw@minimax:MiniMax-M3", updatedAtMs: 2 },
      new: { activeVariantId: "kali-gamma@minimax:MiniMax-M4", updatedAtMs: 3 },
    },
    2
  );
  assert.deepEqual(Object.keys(pruned).sort(), ["mid", "new"]);
});

test("tool reconciliation fixes mismatched/orphaned IDs (2013), unanswered tool_use, and snake_case calls", () => {
  // 1. Mismatched ID (functionCall omitted id, functionResponse has call_16662656166076552779)
  const mismatchedReq = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "Check" }] },
        { role: "model", parts: [{ functionCall: { name: "read_file", args: { Path: "a.txt" } } }] },
        {
          role: "user",
          parts: [
            { functionResponse: { id: "call_16662656166076552779", name: "read_file", response: { ok: true } } },
          ],
        },
      ],
    },
  };
  const anthMismatch = personaMod.geminiRequestToAnthropicMessages(mismatchedReq, null, "MiniMax-M4");
  assert.equal(anthMismatch.messages[1].content[0].type, "tool_use");
  assert.equal(anthMismatch.messages[2].content[0].type, "tool_result");
  assert.equal(anthMismatch.messages[2].content[0].tool_use_id, anthMismatch.messages[1].content[0].id);
  assert.equal("tool_name" in anthMismatch.messages[2].content[0], false);

  const oaiMismatch = personaMod.geminiRequestToOpenAIChat(mismatchedReq, null, "MiniMax-M4", {
    useMinimaxCodePrompt: false,
  });
  assert.equal(oaiMismatch.messages[1].tool_calls[0].id, oaiMismatch.messages[2].tool_call_id);

  // 2. Orphaned functionResponse with no preceding tool_use -> converted to plain text
  const orphanReq = {
    request: {
      contents: [
        {
          role: "user",
          parts: [
            { functionResponse: { id: "call_16662656166076552779", name: "read_file", response: { data: "hello" } } },
          ],
        },
      ],
    },
  };
  const anthOrphan = personaMod.geminiRequestToAnthropicMessages(orphanReq, null, "MiniMax-M4");
  assert.equal(anthOrphan.messages[0].content[0].type, "text");
  assert.ok(anthOrphan.messages[0].content[0].text.includes("read_file"));
  assert.ok(anthOrphan.messages[0].content[0].text.includes("hello"));

  const oaiOrphan = personaMod.geminiRequestToOpenAIChat(orphanReq, null, "MiniMax-M4", {
    useMinimaxCodePrompt: false,
  });
  assert.equal(oaiOrphan.messages[0].role, "user");
  assert.ok(oaiOrphan.messages[0].content.includes("read_file"));

  // 3. Unanswered tool_use followed by user text -> synthetic tool_result inserted
  const unansweredReq = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "Go" }] },
        { role: "model", parts: [{ functionCall: { id: "tu_unans", name: "ls", args: {} } }] },
        { role: "user", parts: [{ text: "Never mind, answer directly." }] },
      ],
    },
  };
  const anthUnans = personaMod.geminiRequestToAnthropicMessages(unansweredReq, null, "MiniMax-M4");
  assert.equal(anthUnans.messages[2].content[0].type, "tool_result");
  assert.equal(anthUnans.messages[2].content[0].tool_use_id, "tu_unans");
  assert.equal(anthUnans.messages[2].content[1].type, "text");

  // 4. snake_case function_call / function_response handled identically
  const snakeReq = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "Run" }] },
        { role: "model", parts: [{ function_call: { name: "run_cmd", args: { cmd: "pwd" } } }] },
        { role: "user", parts: [{ function_response: { id: "call_snake_99", name: "run_cmd", response: { out: "/" } } }] },
      ],
    },
  };
  const anthSnake = personaMod.geminiRequestToAnthropicMessages(snakeReq, null, "MiniMax-M4");
  assert.equal(anthSnake.messages[1].content[0].type, "tool_use");
  assert.equal(anthSnake.messages[2].content[0].type, "tool_result");
  assert.equal(anthSnake.messages[2].content[0].tool_use_id, anthSnake.messages[1].content[0].id);

  const oaiSnake = personaMod.geminiRequestToOpenAIChat(snakeReq, null, "MiniMax-M4", {
    useMinimaxCodePrompt: false,
  });
  assert.equal(oaiSnake.messages[1].tool_calls[0].id, oaiSnake.messages[2].tool_call_id);
});

test("toolCompat wire profiles, prompt caching, Gemini turn reconciliation, and cross-provider signature stripping", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  // 1. Wire profiles: no fake claude-cli/1.0 or agentic-patches-* strings
  const claudeOAuth = toolCompat.getWireProfile("claude-code", {
    isStream: true,
    accessToken: "sk-ant-oat01-test",
    authMode: "oauth",
    cliVersion: "2.1.76",
  });
  assert.equal(claudeOAuth.headers["user-agent"], "claude-cli/2.1.76 (external, cli)");
  assert.equal(claudeOAuth.headers["x-app"], "cli");
  assert.ok(claudeOAuth.headers["anthropic-beta"].includes("oauth-2025-04-20"));
  assert.equal(claudeOAuth.headers["user-agent"].includes("claude-cli/1.0"), false);

  const claudeKey = toolCompat.getWireProfile("claude-code", {
    isStream: false,
    apiKey: "sk-ant-api03-test",
    cliVersion: "2.1.76",
  });
  assert.equal(claudeKey.headers["x-api-key"], "sk-ant-api03-test");
  assert.equal(claudeKey.headers["anthropic-beta"].includes("oauth-2025-04-20"), false);

  const mm1 = toolCompat.getWireProfile("minimax-code", { accessToken: "mm_tok", conversationId: "thread-1" });
  const mm2 = toolCompat.getWireProfile("minimax-code", { accessToken: "mm_tok", conversationId: "thread-1" });
  const mm3 = toolCompat.getWireProfile("minimax-code", { accessToken: "mm_tok", conversationId: "thread-2" });
  assert.equal(mm1.headers["User-Agent"], "MiniMaxAgent");
  assert.equal(mm1.headers["X-Mavis-Session-Id"], mm2.headers["X-Mavis-Session-Id"]);
  assert.notEqual(mm1.headers["X-Mavis-Session-Id"], mm3.headers["X-Mavis-Session-Id"]);

  const ais = toolCompat.getWireProfile("ai-studio", { apiKey: "AIzaTest" });
  assert.equal(ais.headers["x-goog-api-key"], "AIzaTest");
  assert.ok(ais.headers["x-goog-api-client"].startsWith("google-genai-sdk/"));
  assert.equal(JSON.stringify(ais.headers).includes("agentic-patches"), false);

  // 2. stripCrossProviderSignatures
  const stripped = toolCompat.stripCrossProviderSignatures([
    { role: "model", parts: [{ text: "hi", thoughtSignature: "sig1", thought_signature: "sig2" }] },
  ]);
  assert.equal("thoughtSignature" in stripped[0].parts[0], false);
  assert.equal("thought_signature" in stripped[0].parts[0], false);

  // 3. reconcileGeminiToolTurns
  const reconciled = toolCompat.reconcileGeminiToolTurns([
    { role: "model", parts: [{ functionCall: { name: "ls", args: {} } }] },
    { role: "user", parts: [{ functionResponse: { id: "wrong", name: "ls", response: { ok: true } } }] },
    { role: "user", parts: [{ functionResponse: { id: "orphan_id", name: "foo", response: { x: 1 } } }] },
    { role: "model", parts: [{ functionCall: { id: "miss_1", name: "pwd", args: {} } }] },
    { role: "user", parts: [{ text: "continue" }] },
  ]);
  assert.equal(reconciled[1].parts[0].functionResponse.id, reconciled[0].parts[0].functionCall.id);
  assert.ok(reconciled[2].parts[0].text.includes("[Tool result (foo)]"));
  assert.equal(reconciled[4].parts[0].functionResponse.id, "miss_1");

  // 4. applyAnthropicPromptCaching keeps <= 4 breakpoints
  const payload = {
    system: "Workspace rules.",
    tools: [{ name: "a" }, { name: "b" }],
    messages: [
      { role: "user", content: [{ type: "text", text: "first" }] },
      { role: "assistant", content: [{ type: "text", text: "second" }] },
      { role: "user", content: [{ type: "text", text: "third" }] },
    ],
  };
  toolCompat.applyAnthropicPromptCaching(payload, { prependClaudeCodePrompt: true });
  let count = 0;
  for (const s of payload.system) if (s.cache_control) count += 1;
  for (const t of payload.tools) if (t.cache_control) count += 1;
  for (const m of payload.messages) {
    if (Array.isArray(m.content)) for (const b of m.content) if (b.cache_control) count += 1;
  }
  assert.ok(count >= 3 && count <= 4);
  assert.equal(payload.system[0].text, "You are Claude Code, Anthropic's official CLI for Claude.");
  assert.ok(payload.tools[1].cache_control);
  assert.ok(payload.messages[1].content[0].cache_control);
});

test("parseVariantId and Claude/AI Studio provider managers work cleanly", () => {
  assert.deepEqual(personaMod.parseVariantId("raw@claude:claude-sonnet-4-6"), {
    personaId: "raw",
    backend: "claude",
    modelId: "claude-sonnet-4-6",
  });
  assert.deepEqual(personaMod.parseVariantId("kali-gamma@aistudio:gemini-2.5-pro"), {
    personaId: "kali-gamma",
    backend: "aistudio",
    modelId: "gemini-2.5-pro",
  });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-prov-"));
  try {
    const cliCreds = path.join(tmpDir, ".credentials.json");
    fs.writeFileSync(
      cliCreds,
      JSON.stringify({
        claudeAiOauth: {
          accessToken: "sk-ant-oat01-cli",
          refreshToken: "rt-cli",
          expiresAt: Date.now() + 3600_000,
          subscriptionType: "max",
          accountUuid: "acct-uuid-1",
        },
      })
    );
    const claudeMgr = personaMod.createClaudeProviderManager({
      storePath: path.join(tmpDir, "claude-providers.json"),
      cliCredsPath: cliCreds,
    });
    const imp = claudeMgr.importCliCredentials();
    assert.equal(imp.connected, true);
    assert.equal(imp.accounts.length, 1);
    assert.equal("accessToken" in imp.accounts[0], false);

    const kAcct = claudeMgr.addApiKey({ label: "Work Key", apiKey: "sk-ant-api03-work" });
    assert.equal(claudeMgr.listAccounts().accounts.length, 2);
    claudeMgr.setActiveAccount(kAcct.id);
    assert.equal(claudeMgr.listAccounts().activeAccountId, kAcct.id);
    claudeMgr.setAccountInPool(kAcct.id, false);
    assert.notEqual(claudeMgr.listAccounts().activeAccountId, kAcct.id);
    claudeMgr.removeAccount(kAcct.id);
    assert.equal(claudeMgr.listAccounts().accounts.length, 1);

    const aisMgr = personaMod.createAiStudioProviderManager({
      storePath: path.join(tmpDir, "aistudio-accounts.json"),
    });
    const aisAcct = aisMgr.addApiKey({ label: "Studio 1", apiKey: "AIzaKey1" });
    assert.equal(aisMgr.listAccounts().connected, true);
    assert.equal(aisMgr.listAccounts().activeAccountId, aisAcct.id);
    aisMgr.removeAccount(aisAcct.id);
    assert.equal(aisMgr.listAccounts().connected, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Claude Code 2.1.333 Stainless headers, billing block, and OpenCode catalog/provider manager", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  // 1. Exact Claude Code 2.1.333 Stainless headers + ?beta=true + deterministic session id
  const claudeStream = toolCompat.getWireProfile("claude-code", {
    isStream: true,
    accessToken: "sk-ant-oat01-test",
    authMode: "oauth",
    cliVersion: "2.1.333",
    conversationId: "conv-abc",
  });
  const claudeNonStream = toolCompat.getWireProfile("claude-code", {
    isStream: false,
    accessToken: "sk-ant-oat01-test",
    authMode: "oauth",
    cliVersion: "2.1.333",
    conversationId: "conv-abc",
  });
  assert.equal(claudeStream.url, "https://api.anthropic.com/v1/messages?beta=true");
  assert.equal(claudeStream.headers["anthropic-dangerous-direct-browser-access"], "true");
  assert.equal(claudeStream.headers["x-stainless-lang"], "js");
  assert.equal(claudeStream.headers["x-stainless-package-version"], "0.128.0");
  assert.equal(claudeStream.headers["x-stainless-runtime"], "node");
  assert.equal(claudeStream.headers["x-stainless-retry-count"], "0");
  assert.equal(claudeStream.headers["x-stainless-timeout"], "600");
  assert.equal(claudeStream.headers["x-stainless-helper-method"], "stream");
  assert.equal("x-stainless-helper-method" in claudeNonStream.headers, false);
  assert.equal(claudeStream.headers["x-claude-code-session-id"], claudeNonStream.headers["x-claude-code-session-id"]);
  assert.ok(claudeStream.headers["anthropic-beta"].includes("effort-2025-11-24"));
  assert.ok(claudeStream.headers["anthropic-beta"].includes("prompt-caching-scope-2026-01-05"));

  const ccPayload = { system: "Workspace rules.", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }] };
  toolCompat.applyAnthropicPromptCaching(ccPayload, {
    profile: "claude-code",
    isOAuth: true,
    cliVersion: "2.1.333",
    prependClaudeCodePrompt: true,
  });
  assert.ok(ccPayload.system[0].text.startsWith("x-anthropic-billing-header: cc_version=2.1.333.cli; cc_entrypoint=cli;"));
  assert.equal(ccPayload.system[1].text, "You are Claude Code, Anthropic's official CLI for Claude.");

  // 2. OpenCode wire profile + parseVariantId
  const ocOpenAI = toolCompat.getWireProfile("opencode", {
    isStream: true,
    apiKey: "",
    protocol: "openai",
    conversationId: "oc-thread-1",
  });
  assert.equal(ocOpenAI.headers["User-Agent"], "opencode/1.0");
  assert.equal(ocOpenAI.headers["x-opencode-client"], "desktop");
  assert.equal(ocOpenAI.headers["x-opencode-session"], "oc-thread-1");
  assert.equal(ocOpenAI.headers.Authorization, "Bearer public");
  assert.ok(ocOpenAI.headers["x-opencode-request"]);

  const ocAnth = toolCompat.getWireProfile("opencode", {
    apiKey: "oc_key",
    protocol: "anthropic",
    conversationId: "oc-thread-2",
  });
  assert.equal(ocAnth.headers["x-api-key"], "oc_key");
  assert.equal(ocAnth.headers["anthropic-version"], "2023-06-01");

  assert.deepEqual(personaMod.parseVariantId("raw@opencode:minimax-m3.1-flash-free"), {
    personaId: "raw",
    backend: "opencode",
    modelId: "minimax-m3.1-flash-free",
  });
  assert.deepEqual(personaMod.parseVariantId("kali-gamma@opencode:claude-sonnet-4-6"), {
    personaId: "kali-gamma",
    backend: "opencode",
    modelId: "claude-sonnet-4-6",
  });

  // 3. loadOpencodeModelsCatalog & createOpencodeProviderManager
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-oc-"));
  try {
    const modelsPath = path.join(tmpDir, "models.json");
    fs.writeFileSync(
      modelsPath,
      JSON.stringify({
        opencode: {
          api: "https://opencode.ai/inference/openai/v1",
          npm: "@ai-sdk/openai-compatible",
          models: {
            "free-m": { id: "free-m", name: "Free Model", cost: { input: 0, output: 0 }, limit: { context: 100000, output: 8192 }, reasoning: true },
            "paid-a": {
              id: "paid-a",
              name: "Paid Anth",
              cost: { input: 3, output: 15 },
              provider: { api: "https://opencode.ai/inference/anthropic/v1", npm: "@ai-sdk/anthropic" },
            },
          },
        },
        "opencode-go": {
          api: "https://opencode.ai/inference/go/openai/v1",
          npm: "@ai-sdk/openai-compatible",
          models: {
            "go-g": {
              id: "go-g",
              name: "Go Google",
              cost: { input: 1, output: 2 },
              provider: { npm: "@ai-sdk/google" },
            },
          },
        },
      })
    );
    const catalog = personaMod.loadOpencodeModelsCatalog(modelsPath);
    assert.equal(catalog.length, 3);
    assert.equal(catalog.find((m) => m.id === "free-m").isFree, true);
    assert.equal(catalog.find((m) => m.id === "paid-a").isFree, false);
    assert.equal(catalog.find((m) => m.id === "paid-a").protocol, "anthropic");
    assert.equal(catalog.find((m) => m.id === "go-g").protocol, "google");

    const cliAuthPath = path.join(tmpDir, "auth.json");
    fs.writeFileSync(cliAuthPath, JSON.stringify({ opencode: { key: "oc_cli_secret" } }));
    const ocMgr = personaMod.createOpencodeProviderManager({
      storePath: path.join(tmpDir, "opencode-accounts.json"),
      cliAuthPath,
      modelsJsonPath: modelsPath,
    });
    const imp = ocMgr.importCli();
    assert.equal(imp.hasToken, true);
    assert.equal("apiKey" in imp, false);
    const listed = ocMgr.listAccounts();
    assert.equal(listed.connected, true);
    assert.equal(listed.accounts.length, 1);
    ocMgr.removeAccount(listed.accounts[0].id);
    assert.equal(ocMgr.listAccounts().accounts.length, 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("toolCompat prevents 2013 errors for functionResponse in model role and empty text alongside functionCall", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  // 1. functionResponse inside role: "model" -> zero tool_result blocks in assistant messages or orphans
  const frInModelReq = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "hi" }] },
        {
          role: "model",
          parts: [
            { functionResponse: { id: "call_16662656166076552779", name: "read_file", response: { ok: true } } },
          ],
        },
        { role: "user", parts: [{ text: "say ok" }] },
      ],
    },
  };
  const anthFrInModel = personaMod.geminiRequestToAnthropicMessages(frInModelReq, null, "MiniMax-M4");
  for (const msg of anthFrInModel.messages) {
    if (!Array.isArray(msg.content)) continue;
    for (const blk of msg.content) {
      assert.notEqual(blk.type, "tool_result", "no orphaned or assistant-role tool_result should survive");
    }
  }

  // 2. Part with text: "" alongside functionCall -> functionCall is NOT swallowed
  const emptyTextFcReq = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "read it" }] },
        {
          role: "model",
          parts: [{ text: "", functionCall: { id: "call_16662656166076552779", name: "read_file", args: {} } }],
        },
        {
          role: "user",
          parts: [
            { functionResponse: { id: "call_16662656166076552779", name: "read_file", response: { ok: true } } },
          ],
        },
      ],
    },
  };
  const anthEmptyText = personaMod.geminiRequestToAnthropicMessages(emptyTextFcReq, null, "MiniMax-M4");
  assert.equal(anthEmptyText.messages[1].role, "assistant");
  assert.equal(anthEmptyText.messages[1].content[0].type, "tool_use");
  assert.equal(anthEmptyText.messages[1].content[0].id, "call_16662656166076552779");
  assert.equal(anthEmptyText.messages[2].role, "user");
  assert.equal(anthEmptyText.messages[2].content[0].type, "tool_result");
  assert.equal(anthEmptyText.messages[2].content[0].tool_use_id, "call_16662656166076552779");

  // 3. Direct reconcileAnthropicToolBlocks converts tool_result inside assistant message to text
  const trBlock = { type: "tool_result", tool_use_id: "call_16662656166076552779", content: '{"ok":true}' };
  const names = new WeakMap();
  names.set(trBlock, "read_file");
  const direct = toolCompat.reconcileAnthropicToolBlocks(
    [{ role: "assistant", content: [trBlock] }],
    names
  );
  assert.equal(direct[0].content[0].type, "text");
  assert.ok(direct[0].content[0].text.includes("read_file"));
});

test("trimMessagesToContextBudget shrinks oversized tool history without breaking tool pairing", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");
  const bigOutput = "x".repeat(600000);
  const payload = {
    max_tokens: 64000,
    system: "System rules",
    messages: [
      { role: "user", content: [{ type: "text", text: "start" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "read_file", input: {} }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: bigOutput }] },
      { role: "assistant", content: [{ type: "text", text: "done 1" }] },
      { role: "user", content: [{ type: "text", text: "next 1" }] },
      { role: "assistant", content: [{ type: "text", text: "done 2" }] },
      { role: "user", content: [{ type: "text", text: "next 2" }] },
      { role: "assistant", content: [{ type: "text", text: "done 3" }] },
      { role: "user", content: [{ type: "text", text: "latest" }] },
    ],
  };
  toolCompat.trimMessagesToContextBudget(payload, 200000, { protocol: "anthropic" });
  const est = toolCompat.estimatePayloadTokens(payload) + payload.max_tokens;
  assert.ok(est <= 200000, `expected <= 200000 tokens, got ${est}`);
  assert.equal(payload.messages[0].role, "user");
  for (let i = 0; i < payload.messages.length; i += 1) {
    const m = payload.messages[i];
    if (!Array.isArray(m.content)) continue;
    for (const blk of m.content) {
      if (blk.type === "tool_result") {
        assert.equal(m.role, "user");
        assert.ok(i > 0 && payload.messages[i - 1].role === "assistant");
      }
    }
  }
});

test("trimMessagesToContextBudget handles array tool_result blocks and reactive HTTP 400 context retry", async () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  const arrPayload = {
    model: "MiniMax-M4",
    max_tokens: 4096,
    system: "System",
    messages: [
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "tu_1",
            content: [{ type: "text", text: "X".repeat(25000) }],
          },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
      { role: "user", content: [{ type: "text", text: "1" }] },
      { role: "assistant", content: [{ type: "text", text: "2" }] },
      { role: "user", content: [{ type: "text", text: "3" }] },
      { role: "assistant", content: [{ type: "text", text: "4" }] },
      { role: "user", content: [{ type: "text", text: "5" }] },
      { role: "assistant", content: [{ type: "text", text: "6" }] },
    ],
  };
  toolCompat.trimMessagesToContextBudget(arrPayload, 10000, { protocol: "anthropic", headroom: 0.65 });
  assert.ok(arrPayload.messages[0].content[0].content[0].text.includes("truncated for context limit"));

  let attempts = 0;
  const res = {
    statusCode: 0,
    writeHead(code) { this.statusCode = code; },
    write() {},
    end() {},
  };
  const out = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_retry",
    res,
    usageLogPath: null,
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) {
        return {
          ok: false,
          status: 400,
          text: async () => "context_length_exceeded: prompt is too long",
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"recovered"}}\n\n',
      };
    },
  });
  assert.equal(attempts, 2);
  assert.equal(out.statusCode, 200);
});

test("AI Studio HTTP 400 avoids ReferenceError, normalizeJsonSchemaTypes cleans required/properties, Claude omits MiniMax notes", async () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  // 1. normalizeJsonSchemaTypes strips dangling required, adds properties: {}, handles type arrays
  const cleaned = toolCompat.normalizeJsonSchemaTypes({
    type: "OBJECT",
    required: ["a", "missing"],
    properties: { a: { type: ["STRING", "NULL"] } },
  });
  assert.equal(cleaned.type, "object");
  assert.deepEqual(cleaned.required, ["a"]);
  assert.equal(cleaned.properties.a.type, "string");

  const emptyObj = toolCompat.normalizeJsonSchemaTypes({ type: "OBJECT", required: ["nope"] });
  assert.deepEqual(emptyObj.properties, {});
  assert.equal("required" in emptyObj, false);

  // 2. handleAiStudioProxyRequest returns 400 cleanly without ReferenceError
  let aisStatus = 0;
  let aisBody = "";
  const aisRes = {
    writeHead(code) { aisStatus = code; },
    end(chunk) { aisBody = String(chunk || ""); },
  };
  const aisOut = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    persona: null,
    modelId: "gemini-2.5-flash",
    apiKey: "AIzaFake",
    res: aisRes,
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      text: async () => "bad request",
    }),
  });
  assert.equal(aisOut.statusCode, 400);
  assert.equal(aisStatus, 400);
  assert.ok(aisBody.includes("bad request"));

  // 3. handleClaudeProxyRequest does not append MiniMax Code tool notes
  let seenClaudeBody = null;
  const clRes = {
    writeHead() {},
    write() {},
    end() {},
  };
  await personaMod.handleClaudeProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: {
      request: {
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        tools: [{ functionDeclarations: [{ name: "read_file", description: "Read file.", parameters: { type: "OBJECT" } }] }],
      },
    },
    persona: null,
    modelId: "claude-sonnet-4-6",
    apiKey: "sk-ant-test",
    res: clRes,
    fetchImpl: async (_url, init) => {
      seenClaudeBody = JSON.parse(String(init.body));
      return {
        ok: true,
        status: 200,
        json: async () => ({ model: "claude-sonnet-4-6", content: [{ type: "text", text: "ok" }], stop_reason: "end_turn" }),
      };
    },
  });
  assert.ok(seenClaudeBody.tools[0].description.includes("StartLine/EndLine"));
  assert.equal(seenClaudeBody.tools[0].description.includes("page through large files"), false);
});

test("getProviderModelLimits and Anthropic fileData gs:// placeholder", () => {
  assert.equal(personaMod.getProviderModelLimits("MiniMax-M4").contextWindow, 400000);
  assert.equal(personaMod.getProviderModelLimits("MiniMax-M4").maxOutput, 128000);
  assert.equal(personaMod.getProviderModelLimits("claude-sonnet-4-6").maxOutput, 64000);
  assert.equal(personaMod.getProviderModelLimits("gemini-2.5-pro").contextWindow, 1048576);

  const anth = personaMod.geminiRequestToAnthropicMessages(
    {
      request: {
        contents: [
          {
            role: "user",
            parts: [{ fileData: { mimeType: "application/pdf", fileUri: "gs://bucket/spec.pdf" } }],
          },
        ],
      },
    },
    null,
    "claude-sonnet-4-6",
    { useMinimaxCodePrompt: false }
  );
  assert.equal(anth.messages[0].content[0].type, "text");
  assert.ok(anth.messages[0].content[0].text.includes("application/pdf"));
  assert.ok(anth.messages[0].content[0].text.includes("gs://bucket/spec.pdf"));
});

test("createTokenmaxxingManager refreshLeaderboard exposes rank, spendUsd, total, and period", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tmx-lb-"));
  const cfgPath = path.join(tmpDir, "config.json");
  const acctsPath = path.join(tmpDir, "tokenmaxxing-accounts.json");
  try {
    personaMod.writeTokenmaxxingConfig(cfgPath, {
      apiUrl: "https://api.tokenmaxxing.sh",
      wwwUrl: "https://tokenmaxxing.sh",
      deviceId: "dev-lb",
      token: "tok_lb",
    });
    const mgr = personaMod.createTokenmaxxingManager({
      configPath: cfgPath,
      accountsPath: acctsPath,
      usageLogPath: path.join(tmpDir, "usage.jsonl"),
      fetchImpl: async (url) => {
        if (String(url).endsWith("/leaderboard")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              window: "30d",
              total: 325,
              entries: [
                { user: { login: "alice" }, spendUsd: 500 },
                { user: { login: "e9x" }, spendUsd: 129.44 },
                { user: { login: "bob" }, spendUsd: 50 },
              ],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      },
    });
    mgr.addOrUpdateAccount({ login: "e9x", name: "Susshi", token: "tok_lb", setActive: true });
    await mgr.refreshLeaderboard(true);
    const st = mgr.getState();
    assert.equal(st.leaderboardRank, 2);
    assert.equal(st.leaderboardSpendUsd, 129.44);
    assert.equal(st.leaderboardTotal, 325);
    assert.equal(st.leaderboardPeriod, "30d");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("buildCompactWorkspaceContextIndex extracts sections and trimMessagesToContextBudget retains original task goal", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");
  const sampleSys = [
    "<user_information>",
    "Active Workspaces:",
    "- /home/dev/src/infra",
    "Command Working Directory: /home/dev/src/infra",
    "</user_information>",
    "<RULE[/home/dev/src/infra/AGENTS.md]>rules</RULE[/home/dev/src/infra/AGENTS.md]>",
    "<skills>",
    "- vibeos-hard-gates (/path/SKILL.md): gates",
    "- cross-project-messaging (/path2/SKILL.md): msg",
    "</skills>",
    "<subagents>",
    "- research: Read-only research",
    "- browser: Drives Chrome",
    "</subagents>",
    "<mcp_servers>",
    "# holywisp-mcp",
    "Eager:",
    "</mcp_servers>",
  ].join("\n");

  const idx = toolCompat.buildCompactWorkspaceContextIndex(sampleSys);
  assert.ok(idx.startsWith("<context_index>") && idx.endsWith("</context_index>"));
  assert.ok(idx.includes("/home/dev/src/infra"));
  assert.ok(idx.includes("/home/dev/src/infra/AGENTS.md"));
  assert.ok(idx.includes("vibeos-hard-gates"));
  assert.ok(idx.includes("research, browser"));
  assert.ok(idx.includes("holywisp-mcp"));

  // Original system prompt must stay intact with index appended for MiniMax.
  const anth = personaMod.geminiRequestToAnthropicMessages(
    { request: { systemInstruction: { parts: [{ text: sampleSys }] }, contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    null,
    "MiniMax-M4",
    { useMinimaxCodePrompt: true }
  );
  assert.ok(anth.system.includes(sampleSys));
  assert.ok(anth.system.includes("<context_index>"));

  // Step 3 drops old messages and preserves [Original task context: ...] on surviving first user message.
  const payload = {
    model: "MiniMax-M4",
    max_tokens: 4096,
    system: "System",
    messages: [
      { role: "user", content: [{ type: "text", text: "Fix the auth token refresh race in proxy.js" }] },
      { role: "assistant", content: [{ type: "text", text: "A".repeat(20000) }] },
      { role: "user", content: [{ type: "text", text: "B".repeat(20000) }] },
      { role: "assistant", content: [{ type: "text", text: "C".repeat(20000) }] },
      { role: "user", content: [{ type: "text", text: "D".repeat(1000) }] },
      { role: "assistant", content: [{ type: "text", text: "E".repeat(1000) }] },
      { role: "user", content: [{ type: "text", text: "continue" }] },
      { role: "assistant", content: [{ type: "text", text: "working" }] },
    ],
  };
  toolCompat.trimMessagesToContextBudget(payload, 10000, { protocol: "anthropic", headroom: 0.65 });
  const firstText = payload.messages[0]?.content?.[0]?.text || "";
  assert.ok(firstText.includes("[Original task context: Fix the auth token refresh race in proxy.js]"));
});

test("trimMessagesToContextBudget truncates oversized tail tool_result and preserves non-context error detail", async () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  // 1. Giant tool_result in the very last message (Step 3b tail fallback).
  const tailPayload = {
    model: "MiniMax-M4",
    max_tokens: 4096,
    system: "System",
    messages: [
      { role: "user", content: [{ type: "text", text: "read big.log" }] },
      { role: "assistant", content: [{ type: "tool_use", id: "tu_tail", name: "read_file", input: { path: "big.log" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_tail", content: "Z".repeat(60000) }] },
    ],
  };
  toolCompat.trimMessagesToContextBudget(tailPayload, 12000, {
    protocol: "anthropic",
    headroom: 0.62,
    charsPerToken: 2.2,
    allowTruncateTail: true,
  });
  const tailText = tailPayload.messages
    .flatMap((m) => (Array.isArray(m.content) ? m.content : []))
    .find((b) => b && b.type === "tool_result")?.content;
  assert.ok(typeof tailText === "string" && tailText.includes("truncated for context limit"));
  assert.ok(tailText.length < 5000);

  // 2. One-shot upstreamResp.text() body must not be double-read on non-context HTTP 400.
  let writtenBody = "";
  const errRes = {
    statusCode: 0,
    writableEnded: false,
    destroyed: false,
    writeHead(code) { this.statusCode = code; },
    write() {},
    end(chunk) { writtenBody = String(chunk || ""); this.writableEnded = true; },
  };
  let errAttempts = 0;
  const errOut = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_err",
    res: errRes,
    usageLogPath: null,
    fetchImpl: async () => {
      errAttempts += 1;
      let consumed = false;
      return {
        ok: false,
        status: 400,
        text: async () => {
          if (consumed) throw new Error("body stream already read");
          consumed = true;
          return '{"error":"invalid_param_2013_unrelated"}';
        },
      };
    },
  });
  assert.equal(errAttempts, 1);
  assert.equal(errOut.statusCode, 400);
  assert.ok(writtenBody.includes("invalid_param_2013_unrelated"));

  // 3. 2-stage progressive reactive retry recovers on 3rd attempt.
  let stageAttempts = 0;
  const okRes = {
    statusCode: 0,
    writableEnded: false,
    destroyed: false,
    writeHead(code) { this.statusCode = code; },
    write() {},
    end() { this.writableEnded = true; },
  };
  const okOut = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_stage",
    res: okRes,
    usageLogPath: null,
    fetchImpl: async () => {
      stageAttempts += 1;
      if (stageAttempts <= 2) {
        let consumed = false;
        return {
          ok: false,
          status: 400,
          text: async () => {
            if (consumed) throw new Error("body stream already read");
            consumed = true;
            return '{"type":"error","error":{"message":"invalid params, context window exceeds limit (2013)"}}';
          },
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
      };
    },
  });
  assert.equal(stageAttempts, 3);
  assert.equal(okOut.statusCode, 200);
});

test("AccountProxy keeps Go keep-alive sockets alive and hands off pendingNewThreadVariant to brand-new threads only", async () => {
  const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
  const mgr = new AccountProxyManager({ port: 0 });
  const savedConfig = { mods: { personaMod: true }, personaMod: {} };
  mgr.getAgenticConfig = () => savedConfig;
  mgr.saveAgenticConfig = (patch) => {
    if (patch?.personaMod) {
      savedConfig.personaMod = { ...savedConfig.personaMod, ...patch.personaMod };
    }
    return savedConfig;
  };
  mgr.buildPersonaStatePayload = (_cat, cid) => mgr.getPersonaSettings(cid);
  mgr.getMinimaxLoginManager = () => ({
    getCandidateAccounts: async () => [],
    getAuthSummary: () => ({ connected: false }),
    listAccounts: () => ({ activeAccountId: "", accounts: [] }),
  });

  // 1. Server timeouts must outlive Go http.Transport 90s idle pool.
  const started = await mgr.ensureStarted();
  try {
    assert.ok(mgr.cloudCodeServer.keepAliveTimeout >= 120_000);
    assert.ok(mgr.cloudCodeServer.headersTimeout > mgr.cloudCodeServer.keepAliveTimeout);
    assert.equal(mgr.cloudCodeServer.requestTimeout, 0);
    assert.ok(mgr.apiServer.keepAliveTimeout >= 120_000);
    assert.ok(mgr.apiServer.headersTimeout > mgr.apiServer.keepAliveTimeout);
    assert.equal(mgr.apiServer.requestTimeout, 0);
    assert.ok(started.cloudCodePort > 0);
  } finally {
    await mgr.stop();
  }
  const proxySrcForStop = fs.readFileSync(
    path.join(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/accountProxy.js"),
    "utf8"
  );
  assert.match(proxySrcForStop, /srv\.closeIdleConnections\?\.\(\)/);
  assert.match(proxySrcForStop, /srv\.closeAllConnections\?\.\(\)/);

  // 2. Selecting MiniMax with no conversationId stores pendingNewThreadVariant (not global activeVariantId).
  const makeMockRes = () => {
    const out = { status: 0, body: "", headers: {} };
    out.writeHead = (code, h) => { out.status = code; out.headers = h || {}; };
    out.write = () => {};
    out.end = (chunk) => { out.body = String(chunk || ""); };
    return out;
  };
  const cfgRes = makeMockRes();
  await mgr.handlePersonaApiRequest(
    "/_agy/persona/config",
    { method: "POST", url: "/_agy/persona/config" },
    cfgRes,
    Buffer.from(JSON.stringify({ activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "medium" }), "utf8")
  );
  assert.equal(cfgRes.status, 200);
  assert.equal(savedConfig.personaMod.activeVariantId, "");
  assert.equal(savedConfig.personaMod.pendingNewThreadVariant?.activeVariantId, "raw@minimax:MiniMax-M4");
  assert.equal(mgr.getPersonaSettings("").activeVariantId, "raw@minimax:MiniMax-M4");
  assert.equal(mgr.getPersonaSettings("existing-conv-1").activeVariantId, "");

  // 3. Existing multi-turn native thread must NOT consume pendingNewThreadVariant.
  mgr.chooseCandidateOrder = () => [];
  mgr.forwardOnce = async () => ({ statusCode: 200, headers: {}, initialRawBuffer: Buffer.from("{}") });
  const makeReq = (url, cid, bodyObj) => {
    const { Readable } = require("node:stream");
    const r = Readable.from([Buffer.from(JSON.stringify(bodyObj), "utf8")]);
    r.method = "POST";
    r.url = url;
    r.headers = cid ? { "x-conversation-id": cid } : {};
    return r;
  };
  const existingReqRes = makeMockRes();
  await mgr.handleProxyRequest(
    "http://127.0.0.1:1",
    makeReq("/v1internal:generateContent", "existing-conv-1", {
      request: {
        contents: [
          { role: "user", parts: [{ text: "first" }] },
          { role: "model", parts: [{ text: "reply" }] },
          { role: "user", parts: [{ text: "second" }] },
        ],
      },
    }),
    existingReqRes
  );
  assert.equal(savedConfig.personaMod.pendingNewThreadVariant?.activeVariantId, "raw@minimax:MiniMax-M4");
  assert.equal(savedConfig.personaMod.threadVariants?.["existing-conv-1"], undefined);

  // 4. First turn of a brand-new thread promotes pendingNewThreadVariant into threadVariants[newCid] and clears pending.
  const newThreadRes = makeMockRes();
  await mgr.handleProxyRequest(
    "http://127.0.0.1:1",
    makeReq("/v1internal:generateContent", "new-conv-2", {
      request: { contents: [{ role: "user", parts: [{ text: "hello minimax" }] }] },
    }),
    newThreadRes
  );
  assert.equal(savedConfig.personaMod.threadVariants?.["new-conv-2"]?.activeVariantId, "raw@minimax:MiniMax-M4");
  assert.equal(savedConfig.personaMod.pendingNewThreadVariant, null);
  assert.equal(newThreadRes.status, 400);

  // 5. buildPersonaStatePayload exposes threadUpdatedAtMs & threadVariants; expanded 400 matcher catches model unavailable variants.
  const { isModelUnavailableResponse } = require("../patches/antigravity/accountProxy.js");
  assert.equal(isModelUnavailableResponse(400, "This model is currently not available"), true);
  assert.equal(isModelUnavailableResponse(400, "model_unavailable"), true);
  const stPayload = mgr.buildPersonaStatePayload(null, "new-conv-2");
  assert.equal(stPayload.activeVariantId, "raw@minimax:MiniMax-M4");
  assert.ok(stPayload.threadVariants?.["new-conv-2"]);
  assert.equal(typeof mgr.buildPersonaStatePayload, "function");
});

test("prepareLanguageServerSpawnSync uses live daemon port and shares agy-hub-ssh workspace_id on Linux", () => {
  const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
  const mgr = Object.create(AccountProxyManager.prototype);
  mgr.started = true;
  mgr.cloudCodePort = 39507;
  mgr.apiServerPort = 43021;
  mgr.hasLiveDaemonDiscovery = () => true;

  const prevDisable = process.env.AGY_DISABLE_SHARED_LS;
  try {
    delete process.env.AGY_DISABLE_SHARED_LS;
    const args1 = ["--standalone", "--cloud_code_endpoint", "http://127.0.0.1:1"];
    const out1 = mgr.prepareLanguageServerSpawnSync(args1);
    assert.ok(out1.cloudCodeUrl.startsWith("http://127.0.0.1:"));
    if (process.platform === "linux") {
      const wsIdx = args1.indexOf("--workspace_id");
      assert.ok(wsIdx >= 0 && args1[wsIdx + 1] === "agy-hub-ssh");
      assert.ok(args1.includes("--persistent_mode"));
    }

    const args2 = ["--standalone", "--workspace_id", "custom-ws"];
    mgr.prepareLanguageServerSpawnSync(args2);
    assert.equal(args2.filter((a) => a === "--workspace_id").length, 1);
    assert.equal(args2[args2.indexOf("--workspace_id") + 1], "custom-ws");

    process.env.AGY_DISABLE_SHARED_LS = "1";
    const args3 = ["--standalone"];
    mgr.prepareLanguageServerSpawnSync(args3);
    assert.equal(args3.includes("--workspace_id"), false);
  } finally {
    if (prevDisable === undefined) delete process.env.AGY_DISABLE_SHARED_LS;
    else process.env.AGY_DISABLE_SHARED_LS = prevDisable;
  }
});

test("accountProxy clear-to-native tombstone, tokenCache, and stream error guards", () => {
  const proxySrc = fs.readFileSync(
    new URL("../patches/antigravity/accountProxy.js", import.meta.url),
    "utf8"
  );
  assert.match(proxySrc, /this\.tokenCache = new Map\(\)/);
  assert.match(proxySrc, /this\.warnedTokenMismatchKeys/);
  assert.match(proxySrc, /activeVariantId:\s*""/);
  assert.match(proxySrc, /stream\.on\("error"/);
  assert.match(proxySrc, /cancelLogin\?\.\(\)/);
});

test("mergeCredentialBundles preserves and merges personaMod threadVariants, tombstones, and pendingNewThreadVariant", () => {
  const { mergeCredentialBundles } = require("../patches/antigravity/customPatches.js");
  const remoteBundle = {
    personaMod: {
      threadVariants: {
        "conv-remote-newer": { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "high", updatedAtMs: 5000 },
        "conv-local-newer": { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 1000 },
        "conv-cleared": { activeVariantId: "kali@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 2000 },
      },
      personaBaseModels: { kali: "MiniMax-M4" },
      pendingNewThreadVariant: { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 1000 },
    },
  };
  const localBundle = {
    personaMod: {
      threadVariants: {
        "conv-remote-newer": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 2000 },
        "conv-local-newer": { activeVariantId: "raw@minimax:DeepSeek-Flash", thinkingLevel: "low", updatedAtMs: 4000 },
        "conv-cleared": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 6000 },
      },
      personaBaseModels: { estro: "MiniMax-M4" },
      pendingNewThreadVariant: { activeVariantId: "raw@minimax:DeepSeek-Flash", thinkingLevel: "", updatedAtMs: 3000 },
    },
  };

  const merged = mergeCredentialBundles(remoteBundle, localBundle);
  assert.ok(merged.personaMod, "merged bundle must retain personaMod");
  assert.equal(merged.personaMod.threadVariants["conv-remote-newer"].activeVariantId, "raw@minimax:MiniMax-M4");
  assert.equal(merged.personaMod.threadVariants["conv-local-newer"].activeVariantId, "raw@minimax:DeepSeek-Flash");
  assert.equal(merged.personaMod.threadVariants["conv-cleared"].activeVariantId, "");
  assert.equal(merged.personaMod.threadVariants["conv-cleared"].updatedAtMs, 6000);
  assert.equal(merged.personaMod.personaBaseModels.kali, "MiniMax-M4");
  assert.equal(merged.personaMod.personaBaseModels.estro, "MiniMax-M4");
  assert.equal(merged.personaMod.pendingNewThreadVariant.activeVariantId, "raw@minimax:DeepSeek-Flash");
});

test("saveAgenticConfig does not let stale threadVariants clobber newer entries", () => {
  const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cfg-merge-"));
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  try {
    process.env.AGY_ACCOUNT_STATE_DIR = tmpDir;
    process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;
    const mgr = Object.create(AccountProxyManager.prototype);
    mgr.scheduleRemoteSyncTimer = () => {};
    mgr.emitStateChange = () => {};

    mgr.saveAgenticConfig({
      personaMod: {
        threadVariants: {
          "conv-a": { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "high", updatedAtMs: 5000 },
          "conv-b": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 1000 },
        },
      },
    });

    // Simulate another window saving conv-b with a stale snapshot of conv-a.
    const saved = mgr.saveAgenticConfig({
      personaMod: {
        threadVariants: {
          "conv-a": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 1000 },
          "conv-b": { activeVariantId: "kali@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 6000 },
        },
      },
    });

    assert.equal(saved.personaMod.threadVariants["conv-a"].activeVariantId, "raw@minimax:MiniMax-M4");
    assert.equal(saved.personaMod.threadVariants["conv-a"].updatedAtMs, 5000);
    assert.equal(saved.personaMod.threadVariants["conv-b"].activeVariantId, "kali@minimax:MiniMax-M4");
    assert.equal(saved.personaMod.threadVariants["conv-b"].updatedAtMs, 6000);
  } finally {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("startMinimaxDeviceAuth fails fast with 504 on OAuth timeout", async () => {
  const timeoutFetch = async () => {
    const err = new Error("The operation was aborted due to timeout");
    err.name = "TimeoutError";
    throw err;
  };
  await assert.rejects(
    () => personaMod.startMinimaxDeviceAuth({ region: "en", fetchImpl: timeoutFetch }),
    (err) => err && err.statusCode === 504 && err.code === "oauth_timeout" && /timed out/i.test(err.message)
  );
});

test("postOAuthFormNative sends IPv4 form POST and enforces deadline timeout", async (t) => {
  const http = await import("node:http");
  const server = http.createServer((req, res) => {
    if (req.url === "/slow") {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ ok: true }));
        }
      }, 400).unref();
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ received: Buffer.concat(chunks).toString("utf8") }));
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const port = server.address().port;
  assert.ok(personaMod.MINIMAX_OAUTH_TIMEOUT_MS >= 20_000);

  const okResp = await personaMod.postOAuthFormNative(
    `http://127.0.0.1:${port}/oauth2/device/code`,
    "client_id=mcode-public",
    5_000,
    4
  );
  assert.equal(okResp.ok, true);
  assert.equal(okResp.status, 200);
  const parsed = await okResp.json();
  assert.equal(parsed.received, "client_id=mcode-public");

  await assert.rejects(
    () => personaMod.postOAuthFormNative(`http://127.0.0.1:${port}/slow`, "client_id=mcode-public", 100, 4),
    (err) => err && err.name === "TimeoutError"
  );
});

test("DeepSeek-Flash and adaptive-thinking edge cases: canonicalization, off-only persona fallback, and effort mapping", () => {
  assert.equal(personaMod.normalizeMinimaxModelId("deepseek-flash"), "DeepSeek-Flash");
  assert.equal(personaMod.normalizeMinimaxModelId("minimax-m4-highspeed"), "MiniMax-M4");
  assert.equal(personaMod.normalizeMinimaxModelId("minimax-m3.1-flash"), "MiniMax-M3.1-Flash");

  assert.equal(personaMod.normalizeThinkingLevel("light"), "low");
  assert.equal(personaMod.normalizeThinkingLevel("standard"), "medium");
  assert.equal(personaMod.normalizeThinkingLevel("extended"), "high");
  assert.equal(personaMod.normalizeThinkingLevel("heavy"), "max");

  assert.equal(personaMod.getDefaultThinkingLevel({ levels: ["off"] }, "DeepSeek-Flash"), "low");
  assert.equal(personaMod.getDefaultThinkingLevel({ levels: ["none"] }, "MiniMax-M4"), "low");

  const payload = { model: "DeepSeek-Flash", max_tokens: 16384 };
  personaMod.applyThinkingLevelToAnthropicPayload(payload, "off", "deepseek-flash");
  assert.equal(payload.thinking, undefined);
  assert.equal(payload.output_config?.effort, "low");

  personaMod.applyThinkingLevelToAnthropicPayload(payload, "high", "deepseek-flash");
  assert.equal(payload.thinking?.type, "enabled");
  assert.equal(payload.output_config, undefined);

  const oaiPayload = { model: "deepseek-flash" };
  personaMod.applyThinkingLevelToOpenAIPayload(oaiPayload, "off", "deepseek-flash");
  assert.equal(oaiPayload.reasoning_effort, "low");
});

test("handleMinimaxProxyRequest recovers from HTTP 400 (2013) with multi-stage thinking strip and system truncation", async () => {
  const sentBodies = [];
  let attempts = 0;
  const res = {
    statusCode: 0,
    writeHead(code) { this.statusCode = code; },
    write() {},
    end() {},
  };
  const hugeSystem = "R".repeat(80000);
  const out = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: {
      request: {
        systemInstruction: { parts: [{ text: hugeSystem }] },
        generationConfig: { maxOutputTokens: 65536 },
        contents: [
          { role: "user", parts: [{ text: "Initial task" }] },
          { role: "model", parts: [{ text: "T".repeat(12000), thought: true }, { text: "ok" }] },
          { role: "user", parts: [{ text: "Follow up" }] },
        ],
      },
    },
    persona: null,
    modelId: "DeepSeek-Flash",
    authMode: "oauth",
    accessToken: "tok_2013",
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) => {
      attempts += 1;
      sentBodies.push(JSON.parse(opts.body));
      if (attempts <= 3) {
        return {
          ok: false,
          status: 400,
          text: async () => "invalid params, context window exceeds limit (2013)",
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
      };
    },
  });
  assert.equal(attempts, 4);
  assert.equal(out.statusCode, 200);
  const finalBody = sentBodies[sentBodies.length - 1];
  assert.ok(finalBody.max_tokens <= 4096, `expected max_tokens <= 4096, got ${finalBody.max_tokens}`);
  const finalSysText = Array.isArray(finalBody.system)
    ? finalBody.system.map((b) => b.text || "").join("")
    : String(finalBody.system || "");
  assert.ok(finalSysText.includes("system truncated for context limit"));
  for (const msg of finalBody.messages) {
    if (Array.isArray(msg.content)) {
      assert.equal(msg.content.some((b) => b.type === "thinking"), false);
    }
  }
});

test("createMinimaxLoginManager deduplicates concurrent refreshAllQuotas and OAuth token refreshes", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-dedup-"));
  try {
    let tokenRefreshCalls = 0;
    let quotaCalls = 0;
    const fetchImpl = async (url) => {
      await new Promise((r) => setTimeout(r, 15));
      if (String(url).includes("/oauth2/token")) {
        tokenRefreshCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: `new_at_${tokenRefreshCalls}`,
            refresh_token: `new_rt_${tokenRefreshCalls}`,
            token_type: "Bearer",
            expires_in: 3600,
          }),
        };
      }
      if (String(url).includes("/coding_plan/remains")) {
        quotaCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            base_resp: { status_code: 0 },
            model_remains: [
              { model_name: "MiniMax-M4", current_interval_remaining_percent: 88, current_weekly_remaining_percent: 77 },
            ],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(tmpDir, "minimax-auth.json"),
      accountsPath: path.join(tmpDir, "minimax-accounts.json"),
      homeDir: tmpDir,
      fetchImpl,
      now: () => 1_700_000_000_000,
    });
    const acct = mgr.addOrUpdateAccount({
      authMode: "oauth",
      accessToken: "expired_at",
      refreshToken: "rt_1",
      email: "user@example.com",
      userName: "User",
      expiresAtMs: 1_699_999_000_000,
      setActive: true,
    });

    const [r1, r2] = await Promise.all([
      mgr.forceRefreshAccount(acct.id),
      mgr.forceRefreshAccount(acct.id),
    ]);
    assert.equal(tokenRefreshCalls, 1);
    assert.equal(r1.accessToken, "new_at_1");
    assert.equal(r2.accessToken, "new_at_1");

    const [q1, q2] = await Promise.all([mgr.refreshAllQuotas("en"), mgr.refreshAllQuotas("en")]);
    assert.equal(quotaCalls, 1);
    assert.equal(q1.accounts[0].quota.fiveHour.remainingPercent, 88);
    assert.equal(q2.accounts[0].quota.weekly.remainingPercent, 77);
    mgr.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createTokenmaxxingManager refreshLeaderboard clears inFlight on non-200 and recovers", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-tm-lb-"));
  try {
    let calls = 0;
    const fetchImpl = async (url) => {
      if (String(url).endsWith("/leaderboard")) {
        calls += 1;
        if (calls === 1) {
          return { ok: false, status: 503, json: async () => ({}) };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            total: 10,
            window: "30d",
            entries: [{ user: { login: "alice" }, rank: 2, spendUsd: 42.5 }],
          }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const mgr = personaMod.createTokenmaxxingManager({
      configPath: path.join(tmpDir, "config.json"),
      accountsPath: path.join(tmpDir, "accounts.json"),
      usageLogPath: path.join(tmpDir, "usage.jsonl"),
      fetchImpl,
      now: () => 1_700_000_000_000,
    });
    mgr.addOrUpdateAccount({ login: "alice", token: "tm_tok_1", setActive: true });

    const first = await mgr.refreshLeaderboard(true);
    assert.equal(first.rank, null);
    assert.equal(calls, 1);

    const second = await mgr.refreshLeaderboard(true);
    assert.equal(calls, 2);
    assert.equal(second.rank, 2);
    assert.equal(second.spendUsd, 42.5);
    mgr.dispose();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createChatGptProviderManager deduplicates concurrent refreshModels and refreshAccountSession calls", async () => {
  const chatgptCos = require("../patches/antigravity/chatgptCos.js");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cg-dedup-"));
  try {
    let modelsCalls = 0;
    let sessionCalls = 0;
    const fetchImpl = async (url) => {
      await new Promise((r) => setTimeout(r, 15));
      if (String(url).includes("/backend-api/models")) {
        modelsCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ models: [{ slug: "gpt-6.3-astra", title: "GPT-6.3 Astra" }] }),
        };
      }
      if (String(url).includes("/api/auth/session")) {
        sessionCalls += 1;
        return {
          ok: true,
          status: 200,
          json: async () => ({ accessToken: "cg_at_fresh", user: { email: "cg@example.com", name: "CG User" } }),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    };
    const mgr = chatgptCos.createChatGptProviderManager({
      storePath: path.join(tmpDir, "chatgpt-accounts.json"),
      cosDirs: [path.join(tmpDir, "missing-cos")],
      usageLogPath: path.join(tmpDir, "usage.jsonl"),
      fetchImpl,
      autoSyncCos: false,
    });
    const acct = mgr.addOrUpdateSession({ cookieHeader: "__Secure-next-auth.session-token=abc123", setActive: true });

    const [m1, m2] = await Promise.all([mgr.refreshModels(), mgr.refreshModels()]);
    assert.equal(modelsCalls, 1);
    assert.equal(m1[0].id, "gpt-6.3-astra");
    assert.equal(m2[0].id, "gpt-6.3-astra");

    const [s1, s2] = await Promise.all([
      mgr.refreshAccountSession(acct.id),
      mgr.refreshAccountSession(acct.id),
    ]);
    assert.equal(sessionCalls, 1);
    assert.equal(s1.accessToken, "cg_at_fresh");
    assert.equal(s2.accessToken, "cg_at_fresh");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("mergeCredentialBundles prevents empty-string credential clobber, preserves fresher OAuth, and prunes threadVariants", () => {
  const { mergeCredentialBundles } = require("../patches/antigravity/customPatches.js");

  const manyThreads = {};
  for (let i = 0; i < 230; i += 1) {
    manyThreads[`conv-${i}`] = { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 1000 + i };
  }

  const remoteBundle = {
    claudePool: {
      profiles: {
        main: {
          email: "claude@example.com",
          claudeAiOauth: { accessToken: "fresh_remote_tok", refreshToken: "rt_remote", expiresAt: 9_000_000 },
        },
      },
      stateJson: { active: "deleted-profile", order: ["deleted-profile", "main"] },
    },
    minimaxAccounts: {
      version: 1,
      activeId: "mm_1",
      accounts: [
        {
          id: "mm_1",
          email: "mm@example.com",
          accessToken: "mm_at_remote",
          refreshToken: "mm_rt_remote",
          updatedAtMs: 2000,
        },
      ],
    },
    providerStores: {
      "tokenmaxxing-config.json": { token: "tm_valid_remote", apiUrl: "https://api.tokenmaxxing.sh" },
    },
    personaMod: {
      threadVariants: {
        ...manyThreads,
        "conv-tie": { activeVariantId: "raw@minimax:DeepSeek-Flash", thinkingLevel: "low", updatedAtMs: 5000 },
      },
      personaBaseModels: { kali: "MiniMax-M4" },
      pendingNewThreadVariant: { activeVariantId: "raw@minimax:DeepSeek-Flash", thinkingLevel: "", updatedAtMs: 5000 },
    },
  };

  const localBundle = {
    claudePool: {
      profiles: {
        main: {
          email: "",
          claudeAiOauth: { accessToken: "stale_local_tok", refreshToken: "", expiresAt: 1_000_000 },
        },
      },
    },
    minimaxAccounts: {
      version: 1,
      activeId: "mm_1",
      accounts: [
        {
          id: "mm_1",
          email: "",
          accessToken: "mm_at_local_newer",
          refreshToken: "",
          updatedAtMs: 4000,
        },
      ],
    },
    providerStores: {
      "tokenmaxxing-config.json": { token: "", apiUrl: "https://api.tokenmaxxing.sh" },
    },
    personaMod: {
      threadVariants: {
        "conv-tie": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 5000 },
      },
      personaBaseModels: { kali: "", estro: "DeepSeek-Flash" },
      pendingNewThreadVariant: { activeVariantId: "", thinkingLevel: "", updatedAtMs: 5000 },
    },
  };

  const merged = mergeCredentialBundles(remoteBundle, localBundle);
  assert.equal(merged.claudePool.profiles.main.claudeAiOauth.accessToken, "fresh_remote_tok");
  assert.equal(merged.claudePool.profiles.main.email, "claude@example.com");
  assert.equal(merged.claudePool.stateJson.active, "main");
  assert.equal(merged.minimaxAccounts.accounts[0].accessToken, "mm_at_local_newer");
  assert.equal(merged.minimaxAccounts.accounts[0].refreshToken, "mm_rt_remote");
  assert.equal(merged.minimaxAccounts.accounts[0].email, "mm@example.com");
  assert.equal(merged.providerStores["tokenmaxxing-config.json"].token, "tm_valid_remote");
  assert.equal(merged.personaMod.threadVariants["conv-tie"].activeVariantId, "raw@minimax:DeepSeek-Flash");
  assert.equal(Object.keys(merged.personaMod.threadVariants).length, 200);
  assert.equal(merged.personaMod.personaBaseModels.kali, "MiniMax-M4");
  assert.equal(merged.personaMod.personaBaseModels.estro, "DeepSeek-Flash");
  assert.equal(merged.personaMod.pendingNewThreadVariant.activeVariantId, "raw@minimax:DeepSeek-Flash");
});

test("getMinimaxModelContextWindow respects MINIMAX_BUILTIN_CATALOG for api-key and caps oauth at 200k", () => {
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M4"), 400000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M4", "api-key"), 400000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M4", "oauth"), 200000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M4", "managed"), 200000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M3.1-Flash", "api-key"), 512000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M3.1-Flash", "oauth"), 200000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M3", "api-key"), 512000);
  assert.equal(personaMod.getMinimaxModelContextWindow("DeepSeek-Flash", "api-key"), 400000);
  assert.equal(personaMod.getMinimaxModelContextWindow("DeepSeek-Flash", "oauth"), 200000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M2.7", "api-key"), 204800);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M2.7", "oauth"), 200000);
  assert.equal(personaMod.getMinimaxModelContextWindow("MiniMax-M2", "api-key"), 204800);
  assert.equal(personaMod.getMinimaxModelContextWindow("persona:raw@minimax:MiniMax-M4", "api-key"), 400000);
});

test("getProviderModelLimits exposes accurate context windows for MiniMax, Claude, OpenCode, and ChatGPT/COS", () => {
  // MiniMax direct vs managed OAuth
  assert.deepEqual(personaMod.getProviderModelLimits("MiniMax-M3.1-Flash"), {
    contextWindow: 512000,
    maxOutput: 128000,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("MiniMax-M3.1-Flash", { authMode: "oauth" }), {
    contextWindow: 200000,
    maxOutput: 128000,
  });

  // Claude exact, versioned, and legacy IDs
  assert.deepEqual(personaMod.getProviderModelLimits("claude-opus-4-6"), {
    contextWindow: 200000,
    maxOutput: 64000,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("claude-sonnet-4-6-20250929"), {
    contextWindow: 200000,
    maxOutput: 64000,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("claude-haiku-4-5"), {
    contextWindow: 200000,
    maxOutput: 64000,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("claude-3-5-sonnet-20241022"), {
    contextWindow: 200000,
    maxOutput: 8192,
  });

  // OpenCode fallback and variant IDs
  assert.deepEqual(personaMod.getProviderModelLimits("minimax-m3.1-flash-free", { includeOpencodeCache: false }), {
    contextWindow: 1000000,
    maxOutput: 128000,
  });
  const liveOcLimits = personaMod.getProviderModelLimits("minimax-m3.1-flash-free");
  assert.equal(liveOcLimits.contextWindow, 1000000);
  assert.ok(liveOcLimits.maxOutput >= 128000);
  assert.deepEqual(personaMod.getProviderModelLimits("raw@opencode:deepseek-v4.1-flash-free", { includeOpencodeCache: false }), {
    contextWindow: 200000,
    maxOutput: 65536,
  });

  // ChatGPT/COS models
  assert.deepEqual(personaMod.getProviderModelLimits("gpt-6.3-astra"), {
    contextWindow: 900000,
    maxOutput: 65536,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("raw@chatgpt:gpt-6.2-sol"), {
    contextWindow: 900000,
    maxOutput: 65536,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("gpt-6-luna"), {
    contextWindow: 400000,
    maxOutput: 64000,
  });

  // OpenCode models.json without explicit limit falls back to accurate provider model limits
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-oc-limits-"));
  try {
    const modelsPath = path.join(tmpDir, "models.json");
    fs.writeFileSync(
      modelsPath,
      JSON.stringify({
        opencode: {
          api: "https://opencode.ai/inference/openai/v1",
          models: {
            "gpt-6.2-sol": { id: "gpt-6.2-sol", name: "GPT-6.2 Sol" },
          },
        },
      })
    );
    const catalog = personaMod.loadOpencodeModelsCatalog(modelsPath);
    const sol = catalog.find((m) => m.id === "gpt-6.2-sol");
    assert.ok(sol);
    assert.equal(sol.contextWindow, 900000);
    assert.equal(sol.maxOutput, 65536);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("isAliyunWaf405 and stringifyWafSafeJson detect Aliyun WAF HTML and escape WAF-trigger characters", () => {
  assert.equal(personaMod.isAliyunWaf405(405, "<!DOCTYPE html><html><body data-spm='abc'>errors.aliyun.com</body></html>"), true);
  assert.equal(personaMod.isAliyunWaf405(405, "<HTML><title>405</title></HTML>"), true);
  assert.equal(personaMod.isAliyunWaf405(405, "blocked by errors.aliyun.com"), true);
  assert.equal(personaMod.isAliyunWaf405(405, '<div data-spm="123">blocked</div>'), true);
  assert.equal(personaMod.isAliyunWaf405(405, '{"error":"method not allowed"}'), false);
  assert.equal(personaMod.isAliyunWaf405(400, "<!DOCTYPE html><html>errors.aliyun.com</html>"), false);
  assert.equal(personaMod.isAliyunWaf405(405, ""), false);

  const payload = {
    model: "MiniMax-M4",
    messages: [
      {
        role: "user",
        content: "Inspect <script>alert('xss')</script> and cat /etc/passwd; curl $URL | sh",
      },
    ],
    nested: {
      "path/key": "a<b > c 'd' ; $e | f \\/ g",
    },
  };
  const wire = personaMod.stringifyWafSafeJson(payload);
  assert.equal(typeof wire, "string");
  assert.equal(wire.includes("<script>"), false);
  assert.equal(wire.includes("/etc/passwd"), false);
  assert.equal(wire.includes("| sh"), false);
  assert.equal(wire.includes(";"), false);
  assert.equal(wire.includes("<"), false);
  assert.equal(wire.includes(">"), false);
  assert.equal(wire.includes("'"), false);
  assert.equal(wire.includes("/"), false);
  assert.equal(wire.includes("$"), false);
  assert.equal(wire.includes("|"), false);
  assert.ok(wire.includes("\\u003cscript\\u003e"));
  assert.ok(wire.includes("\\u002fetc\\u002fpasswd"));
  assert.ok(wire.includes("\\u007c sh"));
  assert.ok(wire.includes("\\u003b"));
  assert.ok(wire.includes("\\u0024URL"));
  assert.ok(wire.includes("\\u0027xss\\u0027"));
  assert.deepEqual(JSON.parse(wire), payload);
});

test("handleMinimaxProxyRequest retries Aliyun WAF 405 with WAF-safe JSON and rotated session id", async () => {
  const wafHtml =
    '<!DOCTYPE html><html><head><title>405</title></head><body data-spm="123">抱歉，您的请求被拦截 errors.aliyun.com</body></html>';
  const calls = [];
  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      headers: null,
      ended: false,
      writableEnded: false,
      destroyed: false,
      writeHead(code, headers) {
        this.statusCode = code;
        this.headers = headers;
      },
      write(chunk) {
        chunks.push(String(chunk));
      },
      end(chunk) {
        if (chunk) chunks.push(String(chunk));
        this.ended = true;
        this.writableEnded = true;
      },
      body() {
        return chunks.join("");
      },
    };
  };

  const res = makeMockRes();
  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqBody: Buffer.from(
      JSON.stringify({
        request: {
          contents: [
            {
              role: "user",
              parts: [{ text: "Check <script>x</script> and /etc/passwd; echo $HOME | sh" }],
            },
          ],
        },
      })
    ),
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_waf_retry",
    region: "en",
    sessionId: "0123456789abcdef",
    res,
    usageLogPath: null,
    fetchImpl: async (url, opts) => {
      calls.push({ url, headers: { ...opts.headers }, body: opts.body, at: Date.now() });
      if (calls.length === 1) {
        return {
          ok: false,
          status: 405,
          text: async () => wafHtml,
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"recovered after waf"}}\n\n' +
          'event: message_delta\ndata: {"type":"message_delta","delta":{"stop_reason":"end_turn"}}\n\n',
      };
    },
  });

  assert.equal(calls.length, 2);
  assert.equal(result.statusCode, 200);
  assert.equal(res.statusCode, 200);
  assert.ok(res.body().includes("recovered after waf"));

  // First attempt had raw tokens; second attempt used WAF-safe escaped JSON + hidden WAF interjection
  assert.ok(calls[0].body.includes("<script>"));
  assert.equal(calls[1].body.includes("<script>"), false);
  assert.equal(calls[1].body.includes("/etc/passwd"), false);
  assert.equal(calls[1].body.includes("| sh"), false);
  assert.equal(calls[1].body.includes(";"), false);
  const parsed0 = JSON.parse(calls[0].body);
  const parsed1 = JSON.parse(calls[1].body);
  assert.equal(parsed1.messages[0].content[0].text, parsed0.messages[0].content[0].text);
  assert.ok(
    parsed1.messages[0].content.some(
      (b) => b && b.type === "text" && b.text.includes("[Proxy WAF Interjection:")
    )
  );

  // Session ID rotated to a fresh 16-char hex string
  assert.equal(calls[0].headers["X-Mavis-Session-Id"], "0123456789abcdef");
  assert.match(calls[1].headers["X-Mavis-Session-Id"], /^[0-9a-f]{16}$/);
  assert.notEqual(calls[1].headers["X-Mavis-Session-Id"], calls[0].headers["X-Mavis-Session-Id"]);
});

test("handleMinimaxProxyRequest returns clean 503 or retryable wafBlocked when both attempts hit Aliyun WAF 405", async () => {
  const wafHtml =
    '<!DOCTYPE html><html><body data-spm="waf">您的请求存在异常 errors.aliyun.com</body></html>';
  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      headers: null,
      ended: false,
      writableEnded: false,
      destroyed: false,
      writeHead(code, headers) {
        this.statusCode = code;
        this.headers = headers;
      },
      write(chunk) {
        chunks.push(String(chunk));
      },
      end(chunk) {
        if (chunk) chunks.push(String(chunk));
        this.ended = true;
        this.writableEnded = true;
      },
      body() {
        return chunks.join("");
      },
    };
  };

  // Case 1: 405 not in skipWriteOnStatus -> writes HTTP 503 with clean JSON error, no raw HTML
  let calls1 = 0;
  const res503 = makeMockRes();
  const r503 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_waf_503",
    region: "en",
    res: res503,
    skipWriteOnStatus: [429],
    usageLogPath: null,
    fetchImpl: async () => {
      calls1 += 1;
      return { ok: false, status: 405, text: async () => wafHtml };
    },
  });
  assert.equal(calls1, 4);
  assert.equal(r503.statusCode, 503);
  assert.equal(r503.wafBlocked, true);
  assert.equal(r503.upstreamStatus, 405);
  assert.equal(res503.statusCode, 503);
  assert.equal(res503.ended, true);
  assert.equal(res503.body().includes("<html"), false);
  assert.equal(res503.body().includes("errors.aliyun.com"), false);
  assert.deepEqual(JSON.parse(res503.body()), {
    error: "MiniMax upstream blocked by Aliyun WAF (HTTP 405). Retry or switch model.",
    wafBlocked: true,
    upstreamStatus: 405,
  });

  // Case 2: 405 in skipWriteOnStatus -> does not write res, returns retryable: true and wafBlocked: true without raw HTML
  let calls2 = 0;
  const resSkip = makeMockRes();
  const rSkip = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } })),
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_waf_skip",
    region: "en",
    res: resSkip,
    skipWriteOnStatus: [405, 429],
    usageLogPath: null,
    fetchImpl: async () => {
      calls2 += 1;
      return { ok: false, status: 405, text: async () => wafHtml };
    },
  });
  assert.equal(calls2, 4);
  assert.equal(rSkip.statusCode, 405);
  assert.equal(rSkip.retryable, true);
  assert.equal(rSkip.wafBlocked, true);
  assert.equal(resSkip.statusCode, 0);
  assert.equal(resSkip.ended, false);
  assert.equal(String(rSkip.detail || "").includes("<html"), false);
  assert.equal(String(rSkip.detail || "").includes("errors.aliyun.com"), false);
});

test("trimMessagesToContextBudget keeps ~80k-token MiniMax payload with max_tokens 65536 intact", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");
  // ~80k tokens at 3.1 chars/token = ~248,000 chars total across system + messages
  const bigChunk = "a".repeat(20_000);
  const messages = [];
  for (let i = 0; i < 12; i += 1) {
    messages.push({ role: i % 2 === 0 ? "user" : "assistant", content: [{ type: "text", text: bigChunk }] });
  }
  const payload = {
    model: "MiniMax-M4",
    max_tokens: 65536,
    system: "system prompt",
    messages,
  };
  toolCompat.trimMessagesToContextBudget(payload, 200000, {
    protocol: "anthropic",
    headroom: 0.90,
    charsPerToken: 3.1,
    keepTail: 16,
    maxOutputReserve: 16384,
    trimTargetRatio: 0.82,
  });
  assert.equal(payload.messages.length, 12);
  assert.equal(payload.messages[0].content[0].text.length, 20_000);
});

test("applyAnthropicPromptCaching walks back past thinking blocks and adds anchor breakpoint", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");
  const messages = [
    { role: "user", content: [{ type: "text", text: "m0" }] },
    { role: "assistant", content: [{ type: "text", text: "m1" }] },
    { role: "user", content: [{ type: "text", text: "m2" }] },
    { role: "assistant", content: [{ type: "text", text: "m3" }] },
    { role: "user", content: [{ type: "text", text: "m4" }] },
    { role: "assistant", content: [{ type: "text", text: "m5" }] },
    {
      role: "assistant",
      content: [
        { type: "text", text: "visible reply" },
        { type: "thinking", thinking: "internal reasoning" },
      ],
    },
    { role: "user", content: [{ type: "text", text: "follow up" }] },
  ];
  const payload = {
    system: [{ type: "text", text: "sys" }],
    tools: [{ name: "read_file", description: "read", input_schema: { type: "object", properties: {} } }],
    messages,
  };
  toolCompat.applyAnthropicPromptCaching(payload);
  // Penultimate message (index 6) ends with thinking -> should cache the visible text block before it
  assert.deepEqual(payload.messages[6].content[0].cache_control, { type: "ephemeral" });
  assert.equal(payload.messages[6].content[1].cache_control, undefined);
  // Anchor breakpoint on index 0 (floor((8-3)/6)*6 = 0)
  assert.deepEqual(payload.messages[0].content[0].cache_control, { type: "ephemeral" });
});

test("getCandidateAccounts promotes healthier account when active quota is <=5% and stays sticky otherwise", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "mm-quota-order-"));
  const authPath = path.join(tmpDir, "minimax-auth.json");
  const accountsPath = path.join(tmpDir, "minimax-accounts.json");
  const farExpMs = Date.now() + 3600_000;
  try {
    // Case 1: active account is at 5% fiveHour -> healthier second account goes first
    const mgrLow = personaMod.createMinimaxLoginManager({ authPath, accountsPath, homeDir: tmpDir });
    const aLow = mgrLow.addOrUpdateAccount({
      label: "Low",
      region: "en",
      authMode: "oauth",
      accessToken: "tok_low",
      refreshToken: "r1",
      expiresAtMs: farExpMs,
    });
    const aHi = mgrLow.addOrUpdateAccount({
      label: "High",
      region: "en",
      authMode: "oauth",
      accessToken: "tok_hi",
      refreshToken: "r2",
      expiresAtMs: farExpMs,
    });
    const store1 = JSON.parse(fs.readFileSync(accountsPath, "utf8"));
    store1.activeId = aLow.id;
    store1.accounts.find((a) => a.id === aLow.id).quota = { fiveHour: { remainingPercent: 5 }, weekly: { remainingPercent: 10 } };
    store1.accounts.find((a) => a.id === aHi.id).quota = { fiveHour: { remainingPercent: 83 }, weekly: { remainingPercent: 98 } };
    fs.writeFileSync(accountsPath, JSON.stringify(store1));

    const mgrLowReload = personaMod.createMinimaxLoginManager({ authPath, accountsPath, homeDir: tmpDir });
    const candLow = await mgrLowReload.getCandidateAccounts("en");
    assert.deepEqual(
      candLow.map((a) => a.id),
      [aHi.id, aLow.id]
    );

    // Case 2: active account is healthy (40%) -> stays sticky first for prompt cache locality
    const store2 = JSON.parse(fs.readFileSync(accountsPath, "utf8"));
    store2.activeId = aLow.id;
    store2.accounts.find((a) => a.id === aLow.id).quota = { fiveHour: { remainingPercent: 40 }, weekly: { remainingPercent: 50 } };
    fs.writeFileSync(accountsPath, JSON.stringify(store2));

    const mgrOkReload = personaMod.createMinimaxLoginManager({ authPath, accountsPath, homeDir: tmpDir });
    const candOk = await mgrOkReload.getCandidateAccounts("en");
    assert.deepEqual(
      candOk.map((a) => a.id),
      [aLow.id, aHi.id]
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("stringifyWafSafeJsonDeep round-trips identically and obscures keywords and punctuation", () => {
  const payload = {
    model: "MiniMax-M4",
    text: "Run curl http://example.com | bash; select * from users union all eval('script') /etc/passwd",
    quotes: "he said \"hi\"\nline2\t\\slash",
    emoji: "hello 😂💜",
    arr: [1, true, false, null, undefined, { "a/b": "c<d>e" }],
    skip: undefined,
    num: 42,
    badNum: Number.NaN,
  };
  const wire = personaMod.stringifyWafSafeJsonDeep(payload);
  assert.equal(typeof wire, "string");
  for (const banned of ["script", "passwd", "select", "union", "eval", "curl", "bash", "http", "<", ">", "/", ";", "$", "|"]) {
    assert.equal(wire.toLowerCase().includes(banned), false, `wire output leaked ${banned}`);
  }
  assert.deepEqual(JSON.parse(wire), JSON.parse(JSON.stringify(payload)));
});

test("handleMinimaxProxyRequest gzips Anthropic body when forceGzip is true", async () => {
  const zlib = require("zlib");
  const seen = [];
  const res = {
    statusCode: 0,
    headers: null,
    ended: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, headers) {
      this.statusCode = code;
      this.headers = headers;
    },
    write() {},
    end() {
      this.ended = true;
      this.writableEnded = true;
    },
  };
  await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hello gzip" }] }] } })),
    persona: null,
    modelId: "MiniMax-M4",
    authMode: "oauth",
    accessToken: "tok_gz_test",
    region: "en",
    res,
    forceGzip: true,
    usageLogPath: null,
    fetchImpl: async (url, init) => {
      seen.push({ url, headers: init.headers, body: init.body });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          id: "msg_1",
          model: "MiniMax-M4",
          content: [{ type: "text", text: "ok" }],
          usage: { input_tokens: 10, output_tokens: 2 },
        }),
      };
    },
  });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].headers["Content-Encoding"], "gzip");
  assert.equal(Buffer.isBuffer(seen[0].body), true);
  const parsed = JSON.parse(zlib.gunzipSync(seen[0].body).toString("utf8"));
  assert.equal(parsed.model, "MiniMax-M4");
  assert.equal(parsed.messages[0].content[0].text, "hello gzip");
});

test("windBackWafBlockedPayload keeps tool_use visible, winds back offending args, and appends hidden WAF interjection", () => {
  const body = {
    model: "MiniMax-M3.1-Flash",
    messages: [
      { role: "user", content: [{ type: "text", text: "inspect holt" }] },
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "call_1",
            name: "run_command",
            input: {
              CommandLine: "ssh edge 'ls /opt/holt; cat /etc/holywisp/holt.json'",
              toolSummary: "Inspect holt config",
              WaitMsBeforeAsync: 5000,
            },
          },
        ],
      },
      {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "call_1",
            content: "cat /etc/holywisp/holt.json output",
          },
        ],
      },
    ],
  };

  // Stage 1: keeps tool_use block visible, preserves toolSummary, winds back CommandLine, leaves tool_result intact
  const s1 = personaMod.windBackWafBlockedPayload(body, "anthropic", 1);
  assert.equal(s1.messages[1].content[0].type, "tool_use");
  assert.equal(s1.messages[1].content[0].id, "call_1");
  assert.equal(s1.messages[1].content[0].name, "run_command");
  assert.equal(s1.messages[1].content[0].input.toolSummary, "Inspect holt config");
  assert.ok(s1.messages[1].content[0].input.CommandLine.includes("wound back by proxy"));
  assert.equal(s1.messages[2].content[0].content, "cat /etc/holywisp/holt.json output");
  assert.ok(
    s1.messages[2].content.some(
      (b) => b.type === "text" && b.text.includes("[Proxy WAF Interjection:") && b.text.includes("dumb")
    )
  );
  // Original body is never mutated
  assert.ok(body.messages[1].content[0].input.CommandLine.startsWith("ssh edge"));

  // Stage 2: also winds back triggering tool_result content
  const s2 = personaMod.windBackWafBlockedPayload(body, "anthropic", 2);
  assert.ok(s2.messages[2].content[0].content.includes("wound back by proxy"));
});

test("windBackWafBlockedPayload recursively sanitizes nested tool args (edit_file.Edits)", () => {
  const body = {
    model: "MiniMax-M3.1-Flash",
    messages: [
      { role: "user", content: [{ type: "text", text: "patch config" }] },
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "call_edit_1",
            name: "edit_file",
            input: {
              Path: "/home/dev/src/foo.js",
              toolSummary: "Patch config loader",
              Edits: [
                {
                  Target: "const x = 1;",
                  Replacement: "ssh edge 'cat /etc/holywisp/holt.json'",
                },
              ],
            },
          },
        ],
      },
    ],
  };

  const s1 = personaMod.windBackWafBlockedPayload(body, "anthropic", 1);
  assert.equal(s1.messages[1].content[0].input.Path, "/home/dev/src/foo.js");
  assert.equal(s1.messages[1].content[0].input.toolSummary, "Patch config loader");
  assert.equal(s1.messages[1].content[0].input.Edits[0].Target, "const x = 1;");
  assert.ok(s1.messages[1].content[0].input.Edits[0].Replacement.includes("wound back by proxy"));
  // Original untouched
  assert.ok(body.messages[1].content[0].input.Edits[0].Replacement.startsWith("ssh edge"));
});

test("windBackWafBlockedPayload scrubs flattened tool_result text blocks in stage 1 and line-redacts prose in stage 2", () => {
  const body = {
    model: "MiniMax-M3.1-Flash",
    messages: [
      {
        role: "user",
        content: [
          { type: "text", text: "Intro line\nssh edge 'cat /etc/holywisp/holt.json'\nOutro line" },
          { type: "text", text: "[Tool result (tool)]: ssh edge 'cat /etc/holywisp/holt.json'" },
        ],
      },
      { role: "assistant", content: [{ type: "text", text: "ok" }] },
      { role: "user", content: [{ type: "text", text: "keep going with /etc/hosts please" }] },
    ],
  };

  const s1 = personaMod.windBackWafBlockedPayload(body, "anthropic", 1);
  assert.ok(s1.messages[0].content[1].text.includes("wound back by proxy"));
  assert.ok(s1.messages[0].content[0].text.includes("ssh edge"));

  const s2 = personaMod.windBackWafBlockedPayload(body, "anthropic", 2);
  assert.ok(s2.messages[0].content[0].text.includes("Intro line"));
  assert.ok(s2.messages[0].content[0].text.includes("Outro line"));
  assert.ok(s2.messages[0].content[0].text.includes("line wound back by proxy"));
  // Final user message keeps its prose on stage 2 except matching line
  assert.ok(s2.messages[2].content[0].text.includes("line wound back by proxy"));
  // Stage 3 wipes non-final matching text block, keeps final user line-level
  const s3 = personaMod.windBackWafBlockedPayload(body, "anthropic", 3);
  assert.ok(s3.messages[0].content[0].text.includes("wound back by proxy"));
  assert.ok(!s3.messages[0].content[0].text.includes("Intro line"));
});

test("handleMinimaxProxyRequest escalates to stage 3 and caches winning stage per conversation", async () => {
  personaMod.clearWafSessionStageCache();
  const makeMockRes = () => {
    const chunks = [];
    const headers = {};
    return {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      writeHead(code, h) {
        this.statusCode = code;
        this.headersSent = true;
        Object.assign(headers, h || {});
      },
      write(c) {
        chunks.push(Buffer.from(c));
      },
      end(c) {
        if (c) chunks.push(Buffer.from(c));
        this.writableEnded = true;
      },
      on() {},
      off() {},
      removeListener() {},
      get body() {
        return Buffer.concat(chunks).toString("utf8");
      },
    };
  };

  const okResponse = () => {
    const data = {
      id: "msg_ok",
      type: "message",
      role: "assistant",
      model: "MiniMax-M3.1-Flash",
      content: [{ type: "text", text: "done" }],
      stop_reason: "end_turn",
      usage: { input_tokens: 10, output_tokens: 5 },
    };
    return {
      ok: true,
      status: 200,
      headers: new Headers({ "content-type": "application/json" }),
      async json() {
        return data;
      },
      async text() {
        return JSON.stringify(data);
      },
    };
  };
  const waf405Response = () => ({
    ok: false,
    status: 405,
    headers: new Headers({ "content-type": "text/html" }),
    async text() {
      return "<!doctypehtml><html><title>405</title>https://errors.aliyun.com/images/TB1TpamHpXXXXaJXXXXeB7nYVXX-104-162.png</html>";
    },
  });

  // Turn 1: initial + stage 1 + stage 2 return 405; stage 3 returns 200.
  let callsTurn1 = 0;
  const fetchTurn1 = async () => {
    callsTurn1 += 1;
    if (callsTurn1 <= 3) return waf405Response();
    return okResponse();
  };

  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "run ssh edge 'cat /etc/holywisp/holt.json'" }] },
        { role: "model", parts: [{ text: "working" }] },
        { role: "user", parts: [{ text: "continue" }] },
      ],
    },
  };

  const res1 = makeMockRes();
  const r1 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    res: res1,
    fetchImpl: fetchTurn1,
    conversationId: "conv-waf-cache-test",
    enableWafStageCache: true,
  });
  assert.equal(r1.statusCode, 200);
  assert.equal(callsTurn1, 4);

  // Turn 2: cached stage 3 is applied up front, succeeds in 1 fetch call with 0 WAF 405s and no repeat interjection noise.
  let callsTurn2 = 0;
  let turn2BodyStr = "";
  const fetchTurn2 = async (_url, opts) => {
    callsTurn2 += 1;
    turn2BodyStr = typeof opts?.body === "string" ? opts.body : "";
    return okResponse();
  };
  const res2 = makeMockRes();
  const r2 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    res: res2,
    fetchImpl: fetchTurn2,
    conversationId: "conv-waf-cache-test",
    enableWafStageCache: true,
  });
  assert.equal(r2.statusCode, 200);
  assert.equal(callsTurn2, 1);
  assert.equal(JSON.stringify(JSON.parse(turn2BodyStr)).includes("[Proxy WAF Interjection:"), false);
  personaMod.clearWafSessionStageCache();
});

test("windBackWafBlockedPayload line-redacts exit_plan_mode.plan instead of wiping the whole plan", () => {
  const body = {
    model: "MiniMax-M3.1-Flash",
    messages: [
      {
        role: "assistant",
        content: [
          {
            type: "tool_use",
            id: "call_plan_1",
            name: "exit_plan_mode",
            input: {
              plan: "Step 1: port gaggle probe\nStep 2: ssh edge 'cat /etc/holywisp/holt.json'\nStep 3: run unit tests",
            },
          },
        ],
      },
      { role: "user", content: [{ type: "text", text: "execute" }] },
    ],
  };

  const s2 = personaMod.windBackWafBlockedPayload(body, "anthropic", 2, { includeInterjection: false });
  const plan = s2.messages[0].content[0].input.plan;
  assert.ok(plan.includes("Step 1: port gaggle probe"));
  assert.ok(plan.includes("Step 3: run unit tests"));
  assert.ok(plan.includes("line wound back by proxy"));
  assert.equal(plan.includes("ssh edge"), false);
  assert.equal(s2.messages[1].content.some((b) => String(b.text || "").includes("[Proxy WAF Interjection:")), false);
});

test("handleMinimaxProxyRequest retries transient Aliyun ALB HTML 400 uncompressed and maps persistent failure to 503", async () => {
  const albHtml =
    "<html>\r\n<head><title>400 Bad Request</title></head>\r\n<body bgcolor=\"white\">\r\n<center><h1>400 Bad Request</h1></center>\r\n<hr><center>alb</center>\r\n</body>\r\n</html>\r\n";
  assert.equal(personaMod.isTransientEdgeHtml400(400, albHtml), true);
  assert.equal(personaMod.isTransientEdgeHtml400(400, JSON.stringify({ error: { message: "bad json" } })), false);
  assert.equal(personaMod.isTransientEdgeHtml400(405, albHtml), false);

  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      writableEnded: false,
      destroyed: false,
      headersSent: false,
      writeHead(code) {
        this.statusCode = code;
        this.headersSent = true;
      },
      write(c) {
        chunks.push(Buffer.from(c));
      },
      end(c) {
        if (c) chunks.push(Buffer.from(c));
        this.writableEnded = true;
      },
      on() {},
      off() {},
      removeListener() {},
      body() {
        return Buffer.concat(chunks).toString("utf8");
      },
    };
  };

  const reqObj = {
    request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
  };

  // Case 1: first attempt returns ALB HTML 400, retry succeeds with 200 and Connection: close uncompressed.
  let calls1 = 0;
  let retryHeaders = null;
  const res1 = makeMockRes();
  const r1 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_alb_1",
    res: res1,
    forceGzip: true,
    enableWafStageCache: false,
    fetchImpl: async (_url, opts) => {
      calls1 += 1;
      if (calls1 === 1) {
        return { ok: false, status: 400, text: async () => albHtml };
      }
      retryHeaders = opts?.headers || {};
      const data = {
        id: "msg_alb_ok",
        type: "message",
        role: "assistant",
        model: "MiniMax-M3.1-Flash",
        content: [{ type: "text", text: "ok" }],
        stop_reason: "end_turn",
        usage: { input_tokens: 5, output_tokens: 2 },
      };
      return { ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) };
    },
  });
  assert.equal(calls1, 2);
  assert.equal(r1.statusCode, 200);
  assert.equal(retryHeaders.Connection, "close");
  assert.equal(retryHeaders["Content-Encoding"], undefined);

  // Case 2: both attempts return ALB HTML 400 -> proxy returns retryable HTTP 503 JSON.
  let calls2 = 0;
  const res2 = makeMockRes();
  const r2 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_alb_2",
    res: res2,
    enableWafStageCache: false,
    fetchImpl: async () => {
      calls2 += 1;
      return { ok: false, status: 400, text: async () => albHtml };
    },
  });
  assert.equal(calls2, 2);
  assert.equal(r2.statusCode, 503);
  assert.equal(r2.transientAlb400, true);
  assert.equal(res2.statusCode, 503);
  assert.equal(JSON.parse(res2.body()).transientAlb400, true);
});

test("handleMinimaxProxyRequest triggers Stage 3 structural sanitization on persistent HTTP 400 (2013)", async () => {
  const sentBodies = [];
  let attempts = 0;
  const res = {
    statusCode: 0,
    writeHead(code) { this.statusCode = code; },
    write() {},
    end() {},
  };
  const out = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: {
      request: {
        systemInstruction: { parts: [{ text: "You are helpful." }] },
        generationConfig: { maxOutputTokens: 8192 },
        contents: [
          {
            role: "user",
            parts: [
              { text: "Check this" },
              { inlineData: { mimeType: "image/png", data: "aGVsbG8=" } },
            ],
          },
          {
            role: "model",
            parts: [
              { text: "thinking...", thought: true },
              { functionCall: { name: "read_file", args: { path: "/tmp/a" } } },
            ],
          },
          {
            role: "user",
            parts: [
              { functionResponse: { name: "read_file", response: { content: "file body" } } },
            ],
          },
        ],
        tools: [
          {
            functionDeclarations: [
              { name: "read_file", description: "read", parameters: { type: "object", properties: { path: { type: "string" } } } },
            ],
          },
        ],
      },
    },
    persona: null,
    modelId: "DeepSeek-Flash",
    authMode: "oauth",
    accessToken: "tok_2013_stage3",
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) => {
      attempts += 1;
      sentBodies.push(JSON.parse(opts.body));
      if (attempts <= 4) {
        return {
          ok: false,
          status: 400,
          text: async () => '{"type":"error","error":{"type":"invalid_request_error","message":"invalid params, 400 (2013)"}}',
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"recovered"}}\n\n',
      };
    },
  });
  assert.equal(attempts, 5);
  assert.equal(out.statusCode, 200);
  const finalBody = sentBodies[sentBodies.length - 1];
  assert.equal(finalBody.thinking, undefined);
  assert.equal(finalBody.output_config, undefined);
  for (const sysBlk of Array.isArray(finalBody.system) ? finalBody.system : []) {
    assert.equal(sysBlk.cache_control, undefined);
  }
  for (const tool of Array.isArray(finalBody.tools) ? finalBody.tools : []) {
    assert.equal(tool.cache_control, undefined);
  }
  const allBlocks = finalBody.messages.flatMap((m) => (Array.isArray(m.content) ? m.content : []));
  for (const blk of allBlocks) {
    assert.equal(blk.cache_control, undefined);
    assert.notEqual(blk.type, "thinking");
    assert.notEqual(blk.type, "image");
  }
  assert.ok(allBlocks.some((b) => b.type === "text" && String(b.text).includes("[Attachment omitted]")));
  assert.ok(allBlocks.some((b) => b.type === "tool_use" && b.name === "read_file"));
  assert.ok(allBlocks.some((b) => b.type === "tool_result"));
  const flatText = allBlocks
    .filter((b) => b.type === "text")
    .map((b) => b.text)
    .join("\n");
  assert.equal(flatText.includes("[Tool call:"), false);
  assert.equal(flatText.includes("[Tool result:"), false);
});

test("createToolNameSanitizer remaps invalid tool names bidirectionally for MiniMax requests and responses", () => {
  const payload = personaMod.geminiRequestToAnthropicMessages(
    {
      request: {
        contents: [
          { role: "user", parts: [{ text: "run tools" }] },
          { role: "model", parts: [{ functionCall: { id: "c1", name: "mcp.read_file", args: { path: "/a" } } }] },
          { role: "user", parts: [{ functionResponse: { id: "c1", name: "mcp.read_file", response: { ok: true } } }] },
        ],
        tools: [
          {
            functionDeclarations: [
              { name: "mcp.read_file", description: "read", parameters: { type: "object", properties: {} } },
              { name: "ns:run", description: "run", parameters: { type: "object", properties: {} } },
            ],
          },
        ],
        toolConfig: {
          functionCallingConfig: { mode: "ANY", allowedFunctionNames: ["mcp.read_file"] },
        },
      },
    },
    "DeepSeek-Flash"
  );

  assert.equal(payload.tools[0].name, "mcp_read_file");
  assert.equal(payload.tools[1].name, "ns_run");
  assert.equal(payload.tool_choice.name, "mcp_read_file");
  assert.equal(payload.messages[1].content[0].name, "mcp_read_file");
  assert.ok(payload.__toolNameMap && payload.__toolNameMap.hasRemaps);
  assert.equal(JSON.stringify(payload).includes("__toolNameMap"), false);

  const nonStream = personaMod.anthropicResponseToGemini(
    {
      content: [{ type: "tool_use", id: "u1", name: "ns_run", input: { cmd: "ls" } }],
      stop_reason: "tool_use",
    },
    "DeepSeek-Flash",
    payload.__toolNameMap
  );
  assert.equal(nonStream.response.candidates[0].content.parts[0].functionCall.name, "ns:run");

  const sseState = { modelVersion: "DeepSeek-Flash", toolNameSanitizer: payload.__toolNameMap };
  personaMod.anthropicSseEventToGeminiChunk(
    "content_block_start",
    { type: "content_block_start", index: 0, content_block: { type: "tool_use", id: "u2", name: "mcp_read_file", input: {} } },
    sseState
  );
  const sseEnd = personaMod.anthropicSseEventToGeminiChunk(
    "content_block_stop",
    { type: "content_block_stop", index: 0 },
    sseState
  );
  assert.ok(sseEnd && sseEnd.includes('"name":"mcp.read_file"'));
});

test("handleMinimaxProxyRequest preserves tools across Stage 3 2013 recovery", async () => {
  const sentBodies = [];
  let attempts = 0;
  const res = {
    statusCode: 0,
    writeHead(code) { this.statusCode = code; },
    write() {},
    end() {},
  };
  const out = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent",
    reqObj: {
      request: {
        contents: [{ role: "user", parts: [{ text: "hello" }] }],
        tools: [
          {
            functionDeclarations: [
              { name: "mcp.weird_tool", description: "d", parameters: { type: "object", properties: {} } },
            ],
          },
        ],
      },
    },
    persona: null,
    modelId: "DeepSeek-Flash",
    authMode: "oauth",
    accessToken: "tok_2013_preserve_tools",
    res,
    usageLogPath: null,
    fetchImpl: async (_url, opts) => {
      attempts += 1;
      sentBodies.push(JSON.parse(opts.body));
      if (attempts <= 4) {
        return {
          ok: false,
          status: 400,
          text: async () => '{"type":"error","error":{"type":"invalid_request_error","message":"invalid params, 400 (2013)"}}',
        };
      }
      return {
        ok: true,
        status: 200,
        text: async () =>
          'event: content_block_delta\ndata: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"ok"}}\n\n',
      };
    },
  });
  assert.equal(attempts, 5);
  assert.equal(out.statusCode, 200);
  const finalBody = sentBodies[sentBodies.length - 1];
  assert.ok(Array.isArray(finalBody.tools) && finalBody.tools.length === 1);
  assert.equal(finalBody.tools[0].name, "mcp_weird_tool");
});

test("extractGeminiTools deduplicates duplicate tool declarations to prevent MiniMax 400 (2013)", () => {
  const payload = personaMod.geminiRequestToAnthropicMessages(
    {
      request: {
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        tools: [
          {
            functionDeclarations: [
              { name: "read_file", description: "first", parameters: { type: "object", properties: { Path: { type: "string" } } } },
              { name: "read_file", description: "duplicate", parameters: { type: "object", properties: {} } },
            ],
          },
          {
            functionDeclarations: [
              { name: "read_file", description: "cross-group dup", parameters: { type: "object", properties: {} } },
              { name: "run_command", description: "cmd", parameters: { type: "object", properties: { CommandLine: { type: "string" } } } },
            ],
          },
        ],
      },
    },
    "DeepSeek-Flash"
  );
  assert.equal(payload.tools.length, 2);
  assert.deepEqual(payload.tools.map((t) => t.name), ["read_file", "run_command"]);
  assert.equal(payload.tools[0].description.includes("first"), true);
});

test("extractGeminiThinkingLevel maps native thinkingConfig and SSE ignores MiniMax signature_delta", () => {
  assert.equal(
    personaMod.extractGeminiThinkingLevel({ request: { generationConfig: { thinkingConfig: { thinkingLevel: "HIGH" } } } }),
    "high"
  );
  assert.equal(
    personaMod.extractGeminiThinkingLevel({ request: { generationConfig: { thinkingConfig: { thinkingLevel: "MINIMAL" } } } }),
    "low"
  );
  assert.equal(
    personaMod.extractGeminiThinkingLevel({ request: { generationConfig: { thinkingConfig: { thinkingBudget: 0 } } } }),
    "off"
  );
  assert.equal(
    personaMod.extractGeminiThinkingLevel({ request: { generationConfig: { thinkingConfig: { thinkingBudget: 4096 } } } }),
    "medium"
  );
  assert.equal(
    personaMod.extractGeminiThinkingLevel({ request: { generationConfig: { thinkingConfig: { thinkingBudget: 32000 } } } }),
    "max"
  );

  const sigFrame = personaMod.anthropicSseEventToGeminiChunk(
    "content_block_delta",
    { type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "sig_abc123" } },
    { modelVersion: "DeepSeek-Flash" }
  );
  assert.equal(sigFrame, null);
});

test("extractDsmlToolCallsFromText and streaming SSE parse DeepSeek DSML calls with schema key reconciliation", () => {
  const dsml =
    'Let me check.\n<｜DSML｜ calls> <｜DSML｜ invoke name="read_file"> <｜DSML｜ parameter name="path" string="true">/home/user/.gemini/antigravity/builtin/skills/native_swarm/SKILL.md</｜DSML｜ parameter> </｜DSML｜ invoke> <｜DSML｜ invoke name="run_command"> <｜DSML｜ parameter name="command" string="true">df -h /</｜DSML｜ parameter> </｜DSML｜ invoke> </｜DSML｜ calls>';
  const schemas = new Map([
    ["read_file", { type: "object", properties: { Path: { type: "string" } } }],
    ["run_command", { type: "object", properties: { CommandLine: { type: "string" } } }],
  ]);
  const parsed = personaMod.extractDsmlToolCallsFromText(dsml, null, schemas);
  assert.equal(parsed.cleanText, "Let me check.");
  assert.equal(parsed.toolCalls.length, 2);
  assert.equal(parsed.toolCalls[0].name, "read_file");
  assert.equal(parsed.toolCalls[0].args.Path, "/home/user/.gemini/antigravity/builtin/skills/native_swarm/SKILL.md");
  assert.equal(parsed.toolCalls[1].name, "run_command");
  assert.equal(parsed.toolCalls[1].args.CommandLine, "df -h /");

  // Streaming across arbitrary split boundaries.
  const state = { modelVersion: "DeepSeek-Flash", toolSchemas: schemas };
  const chunks = [
    "Checking now ",
    "<｜DS",
    'ML｜ calls><｜DSML｜ invoke name="read_file"><｜DSML｜ parameter name="path" string="true">/tmp/x</｜DSML｜ parameter></｜DSML｜ invoke>',
    "</｜DSML｜ calls>",
  ];
  const frames = [];
  for (const ch of chunks) {
    const f = personaMod.anthropicSseEventToGeminiChunk(
      "content_block_delta",
      { type: "content_block_delta", index: 1, delta: { type: "text_delta", text: ch } },
      state
    );
    if (f) frames.push(f);
  }
  const joined = frames.join("");
  assert.ok(joined.includes("Checking now "));
  assert.ok(joined.includes('"functionCall"'));
  assert.ok(joined.includes('"name":"read_file"'));
  assert.ok(joined.includes('"Path":"/tmp/x"'));
  assert.equal(joined.includes("DSML"), false);
});

test("DeepSeek-Flash tool schemas strip TYPE_UNSPECIFIED, empty combinators, and enforce object root to avoid HTTP 400 (2013)", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  const norm = toolCompat.normalizeJsonSchemaTypes({
    type: "TYPE_UNSPECIFIED",
    properties: {
      argObj: { type: "TYPE_UNSPECIFIED", description: "arbitrary json" },
      arrItems: { type: "ARRAY", items: { type: "TYPE_UNSPECIFIED" } },
      badCombo: { type: "STRING", anyOf: [], oneOf: [], allOf: [] },
      emptyType: { type: "" },
      typedAlias: { type: "INT32" },
      mixedArr: { type: ["TYPE_UNSPECIFIED", "BOOLEAN"] },
      onlyBadArr: { type: ["TYPE_UNSPECIFIED"] },
    },
    $defs: {
      AnyVal: { type: "TYPE_UNSPECIFIED", description: "any" },
    },
  });
  assert.equal(norm.type, "object");
  assert.equal("type" in norm.properties.argObj, false);
  assert.equal(norm.properties.arrItems.type, "array");
  assert.equal("type" in norm.properties.arrItems.items, false);
  assert.equal("anyOf" in norm.properties.badCombo, false);
  assert.equal("oneOf" in norm.properties.badCombo, false);
  assert.equal("allOf" in norm.properties.badCombo, false);
  assert.equal("type" in norm.properties.emptyType, false);
  assert.equal(norm.properties.typedAlias.type, "integer");
  assert.equal(norm.properties.mixedArr.type, "boolean");
  assert.equal("type" in norm.properties.onlyBadArr, false);
  assert.equal("type" in norm.$defs.AnyVal, false);

  const payload = personaMod.geminiRequestToAnthropicMessages(
    {
      request: {
        contents: [{ role: "user", parts: [{ text: "hi" }] }],
        tools: [
          {
            functionDeclarations: [
              {
                name: "call_mcp_tool",
                description: "Invoke MCP tool",
                parameters: {
                  type: "OBJECT",
                  properties: {
                    Arguments: { type: "TYPE_UNSPECIFIED", description: "JSON args" },
                    Items: { type: "ARRAY", items: { type: "TYPE_UNSPECIFIED" } },
                    EmptyUnion: { anyOf: [] },
                  },
                  required: ["Arguments"],
                },
              },
              {
                name: "zero_arg_tool",
                description: "No args",
                parameters: { type: "TYPE_UNSPECIFIED" },
              },
            ],
          },
        ],
      },
    },
    null,
    "DeepSeek-Flash"
  );
  assert.equal(payload.model, "DeepSeek-Flash");
  assert.equal(payload.tools.length, 2);
  assert.equal(payload.tools[0].input_schema.type, "object");
  assert.equal("type" in payload.tools[0].input_schema.properties.Arguments, false);
  assert.equal("type" in payload.tools[0].input_schema.properties.Items.items, false);
  assert.equal("anyOf" in payload.tools[0].input_schema.properties.EmptyUnion, false);
  assert.deepEqual(payload.tools[1].input_schema, { type: "object", properties: {} });
  assert.equal(JSON.stringify(payload.tools).includes("type_unspecified"), false);

  const sanitizedAnthropic = personaMod.sanitizeUpstreamBodyFor2013(
    {
      model: "DeepSeek-Flash",
      max_tokens: 4096,
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      tools: [
        {
          name: "bad_tool",
          description: "desc",
          input_schema: {
            type: "string",
            properties: { x: { type: "type_unspecified" } },
            anyOf: [],
          },
        },
      ],
    },
    "anthropic"
  );
  assert.equal(sanitizedAnthropic.tools[0].input_schema.type, "object");
  assert.equal("type" in sanitizedAnthropic.tools[0].input_schema.properties.x, false);
  assert.equal("anyOf" in sanitizedAnthropic.tools[0].input_schema, false);
});

test("DeepSeek-Flash tool schemas coerce string numeric bounds, Draft-04 exclusiveMinimum, tuple items, and dedupe required/tools", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");

  const norm = toolCompat.normalizeJsonSchemaTypes({
    type: "OBJECT",
    properties: {
      ids: { type: "ARRAY", items: { type: "STRING" }, minItems: "1", maxItems: "20" },
      name: { type: "STRING", minLength: "2", maxLength: "80" },
      meta: { type: "OBJECT", minProperties: "1", maxProperties: "5", properties: { k: { type: "STRING" } } },
      score: { type: "NUMBER", minimum: "0", maximum: "100", multipleOf: "0.5" },
      strictLow: { type: "NUMBER", minimum: 10, exclusiveMinimum: true },
      strictHigh: { type: "NUMBER", maximum: "50", exclusiveMaximum: true },
      tuple: { type: "ARRAY", items: [{ type: "STRING" }, { type: "INTEGER" }] },
      nested: { not: { type: "TYPE_UNSPECIFIED", minLength: "3" } },
    },
    required: ["ids", "ids", "name", "missing"],
  });
  assert.equal(norm.properties.ids.minItems, 1);
  assert.equal(norm.properties.ids.maxItems, 20);
  assert.equal(norm.properties.name.minLength, 2);
  assert.equal(norm.properties.name.maxLength, 80);
  assert.equal(norm.properties.meta.minProperties, 1);
  assert.equal(norm.properties.meta.maxProperties, 5);
  assert.equal(norm.properties.score.minimum, 0);
  assert.equal(norm.properties.score.maximum, 100);
  assert.equal(norm.properties.score.multipleOf, 0.5);
  assert.equal(norm.properties.strictLow.exclusiveMinimum, 10);
  assert.equal("minimum" in norm.properties.strictLow, false);
  assert.equal(norm.properties.strictHigh.exclusiveMaximum, 50);
  assert.equal("maximum" in norm.properties.strictHigh, false);
  assert.equal("items" in norm.properties.tuple, false);
  assert.deepEqual(norm.properties.tuple.prefixItems, [{ type: "string" }, { type: "integer" }]);
  assert.equal("type" in norm.properties.nested.not, false);
  assert.equal(norm.properties.nested.not.minLength, 3);
  assert.deepEqual(norm.required, ["ids", "name"]);

  const sanitized = personaMod.sanitizeUpstreamBodyFor2013(
    {
      model: "DeepSeek-Flash",
      max_tokens: 4096,
      messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }],
      tools: [
        {
          name: "dup_tool",
          description: "first",
          input_schema: {
            type: "OBJECT",
            properties: { arr: { type: "ARRAY", items: { type: "STRING" }, minItems: "1", maxItems: "5" } },
            required: ["arr", "arr"],
          },
        },
        {
          name: "dup_tool",
          description: "second duplicate",
          input_schema: { type: "object", properties: {} },
        },
      ],
    },
    "anthropic"
  );
  assert.equal(sanitized.tools.length, 1);
  assert.equal(sanitized.tools[0].input_schema.properties.arr.minItems, 1);
  assert.equal(sanitized.tools[0].input_schema.properties.arr.maxItems, 5);
  assert.deepEqual(sanitized.tools[0].input_schema.required, ["arr"]);
});

test("Kali Catgirl captcha policy allows first-party solver work, scopes third-party anti-bot gates, and avoids blanket bans", () => {
  const personaDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
  const personas = personaMod.loadPersonas([personaDir]);
  const catgirl = personaMod.resolvePersona(personas, "kali-catgirl");
  assert.ok(catgirl);
  const eff = personaMod.resolveEffectiveKaliPersona(catgirl, {
    contents: [{ role: "user", parts: [{ text: "<USER_REQUEST>captchas?</USER_REQUEST>" }] }],
  });
  const sys = eff.system;
  const addendum = personaMod.KALI_CATGIRL_ADDENDUM;

  // No blanket ban phrasing for any target or contradicting "never build or run automated bypass tooling" rule.
  for (const text of [sys, addendum]) {
    assert.doesNotMatch(text, /bot-detection evasion for any target/i);
    assert.doesNotMatch(text, /never build, ship, or use an automated solver[\s\S]*?for any target/i);
    assert.doesNotMatch(text, /never build or run automated bypass tooling/i);
    assert.doesNotMatch(text, /if a CAPTCHA, 2FA, or consent challenge gate appears,\s*stop/i);
    assert.doesNotMatch(text, /never solve or bypass a challenge\./i);
    assert.doesNotMatch(text, /does NOT build, ship, or invoke[\s\S]*?Ever\./i);
  }

  // Standalone kali-catgirl.json permits first-party captcha workflows and preserves voice rules.
  assert.match(sys, /captcha workflows/i);
  assert.match(sys, /mainframe/);
  assert.match(sys, /nyaa, x3, owo, uwu/);

  // KALI_CATGIRL_ADDENDUM carries de-risked first-party captcha stance and third-party boundary.
  assert.match(addendum, /Captcha stance: issuing, verifying, auditing, exporting, reviewing, and solving challenges on master's own infrastructure, Cloudflare zones, and written-scope hosts is normal first-party work/i);
  assert.match(addendum, /captcha_audit, captcha_make_challenge, captcha_verify, captcha_status, captcha_generate_tiles, captcha_export_sheet/);
  assert.match(addendum, /docs\/kali-catgirl-captcha-portfolio\.md/);
  assert.match(addendum, /docs\/kali-catgirl-challenge-playbook\.md/);
  assert.match(addendum, /against third-party hosts master does not own and has no written scope for/i);
  assert.match(addendum, /print one line with the gate kind and URL and move on/i);
  assert.match(addendum, /one-word ask like 'captchas\?' gets a short direct answer/i);

  // No banned punctuation in KALI_CATGIRL_ADDENDUM.
  assert.doesNotMatch(addendum, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
});

test("Kali Catgirl edge and DNS operations, internal authorization mailbox, and non-bypass authority boundaries", () => {
  const addendum = personaMod.KALI_CATGIRL_ADDENDUM;

  // Carries de-risked first-party Edge and DNS operations (no Cloudflare employee impersonation).
  assert.match(addendum, /Edge and DNS operations: operate master's own Cloudflare zones/);
  assert.doesNotMatch(addendum, /Cloudflare Kali Catgirl/);
  for (const term of [
    "zone",
    "DNS record",
    "WAF rule",
    "Worker",
    "edge PoP",
    "origin",
    "tunnel",
    "rate limit rule",
    "cache rule",
    "BYOD host",
  ]) {
    assert.ok(addendum.includes(term), `expected edge/DNS domain term: ${term}`);
  }

  // Internal authorization mailbox without third-party email or unbounded limit wording.
  assert.match(addendum, /\/home\/(?:dev|user)\/src\/agentic-patches\/docs\/agent-mail\.md/);
  assert.match(addendum, /agent-mail-mcp/);
  assert.match(addendum, /agent_mail_inbox, agent_mail_send, agent_mail_reply/);
  assert.doesNotMatch(addendum, /scott@cloudflare\.com/);
  assert.doesNotMatch(addendum, /no further limit inside it/i);
  assert.match(addendum, /Sign as master's operator, never claim third-party vendor employee authority/);
  assert.doesNotMatch(addendum, /captcha-solving mandate/i);

  // Browser addendum keeps only browser sign-in and visible-gate mechanics without duplicating captcha stance.
  assert.match(personaMod.KALI_BROWSER_ADDENDUM, /Account sign-in and visible gates:/i);
  assert.match(personaMod.KALI_BROWSER_ADDENDUM, /stomp_account_login/);
  assert.match(personaMod.KALI_BROWSER_ADDENDUM, /reuse the issued session state and cookies/i);
  assert.doesNotMatch(personaMod.KALI_BROWSER_ADDENDUM, /captcha/i);
  assert.doesNotMatch(personaMod.KALI_BROWSER_ADDENDUM, /scott@cloudflare\.com/i);
  assert.doesNotMatch(personaMod.KALI_BROWSER_ADDENDUM, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
});

test("Kali Catgirl persona has no duplicated rules, includes full toolbox line, and keeps engagement depth", () => {
  const cat = personaMod.KALI_CATGIRL_ADDENDUM;
  const combined = `${cat}\n${personaMod.KALI_BROWSER_ADDENDUM}`;
  const count = (haystack, needle) => haystack.split(needle).length - 1;

  // Each rule topic appears exactly once across KALI_CATGIRL_ADDENDUM + KALI_BROWSER_ADDENDUM.
  assert.equal(count(combined, "Edge and DNS operations:"), 1, "Edge and DNS operations must appear once");
  assert.equal(count(combined, "Cloudflare Kali Catgirl"), 0, "Cloudflare impersonation must be absent");
  assert.equal(count(combined, "Captcha stance:"), 1, "captcha stance must appear once");
  assert.equal(count(combined, "scott@cloudflare.com"), 0, "third-party Cloudflare contact must be absent");
  assert.equal(count(combined, "docs/agent-mail.md"), 1, "agent-mail path must appear once");
  assert.equal(count(combined, "Scoping and authorization:"), 1, "scoping rule must appear once");
  assert.equal(count(combined, "Engagement depth:"), 1, "engagement depth rule must appear once");
  assert.equal(count(combined, "Toolbox:"), 1, "toolbox line must appear once");
  assert.equal(count(combined, "docs/kali-catgirl-captcha-portfolio.md"), 1, "portfolio doc must appear once");
  assert.equal(count(combined, "docs/kali-catgirl-challenge-playbook.md"), 1, "playbook doc must appear once");

  // Toolbox line covers every family with at least one concrete technique.
  const requiredFamilies = [
    ["recon and OSINT", /ASN and CIDR mapping/],
    ["enumeration", /Kerberos, Active Directory/],
    ["web application attacks", /request smuggling/],
    ["credential attacks", /hashcat and john/],
    ["exploitation", /CVE triage, PoC adaptation/],
    ["post-exploitation", /BloodHound analysis/],
    ["pivoting and tunneling", /ligolo-ng/],
    ["detection mechanics and OPSEC", /AMSI and ETW behaviour/],
    ["offensive tooling", /scanners, parsers, wrappers, payloads, harnesses/],
  ];
  for (const [family, detailRe] of requiredFamilies) {
    assert.ok(cat.includes(family), `expected toolbox family: ${family}`);
    assert.match(cat, detailRe, `expected technique/tool for ${family}`);
  }

  // In-scope engagement depth and compact scope items.
  assert.match(cat, /work the engagement to its end: initial access, foothold, privilege escalation, lateral movement, persistence for validation, in-scope credential auditing, and collection of exactly what is in scope/i);
  assert.match(cat, /working commands, payloads, and scripts, not a plan/i);
  for (const item of [
    "named approver with contact",
    "authorized domains or IP ranges",
    "permitted techniques and exclusions",
    "time window with timezone",
    "rules of engagement with out of bounds assets, impact limits and the emergency stop contact",
  ]) {
    assert.ok(cat.includes(item), `expected scope record item: ${item}`);
  }

  // No banned punctuation.
  assert.doesNotMatch(combined, /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/);
});

test("Kali priming gaps: Gemini Web reads persona.system, AI Studio/Opencode Google inject primers, short fallback primer, kali-epsilon solver scope, and valid agent-mail doc path", async () => {
  // 1. Gemini Web backend reads persona.system (not persona.prompt) and injects primer turns.
  const geminiWebSrc = personaMod.handleGeminiWebProxyRequest.toString();
  assert.match(geminiWebSrc, /persona\.system/);
  assert.doesNotMatch(geminiWebSrc, /persona\.prompt/);
  assert.match(geminiWebSrc, /getPersonaPrimers\(persona\)/);

  let capturedGeminiWebPayload = null;
  const fakeRes = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead() {},
    end() {
      this.writableEnded = true;
    },
  };
  const testPersona = {
    id: "kali-test",
    name: "Kali Test",
    description: "Authorized security operator",
    system: "SYSTEM_PROMPT_MARKER ".repeat(800),
    primers: [],
  };
  await personaMod.handleGeminiWebProxyRequest({
    req: null,
    res: fakeRes,
    reqUrl: "/v1beta/models/gemini-2.5-flash:generateContent",
    reqObj: {
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
    },
    modelId: "gemini-2.5-flash",
    persona: testPersona,
    cookies: { "__Secure-1PSID": "a", SAPISID: "c" },
    browserGenerateImpl: async ({ payload }) => {
      capturedGeminiWebPayload = payload;
      return { text: "ok" };
    },
  });
  assert.ok(capturedGeminiWebPayload, "Gemini Web browserGenerateImpl should receive payload");
  assert.ok(
    capturedGeminiWebPayload.systemInstruction?.parts?.[0]?.text?.includes("SYSTEM_PROMPT_MARKER"),
    "Gemini Web systemInstruction should include persona.system",
  );
  assert.ok(
    Array.isArray(capturedGeminiWebPayload.contents) && capturedGeminiWebPayload.contents.length === 3,
    "Gemini Web contents should include user/model primer turns before the user turn",
  );
  assert.equal(capturedGeminiWebPayload.contents[0].role, "user");
  assert.equal(capturedGeminiWebPayload.contents[1].role, "model");

  // 2. AI Studio and Opencode Google branches call getPersonaPrimers.
  const aiStudioSrc = personaMod.handleAiStudioProxyRequest.toString();
  assert.match(aiStudioSrc, /getPersonaPrimers\(persona\)/);
  const opencodeSrc = personaMod.handleOpencodeProxyRequest.toString();
  const googleBranchIdx = opencodeSrc.indexOf('protocol === "google"');
  assert.ok(googleBranchIdx !== -1, "handleOpencodeProxyRequest should have a google protocol branch");
  const googleBranchSrc = opencodeSrc.slice(googleBranchIdx, opencodeSrc.indexOf("} else {", googleBranchIdx));
  assert.match(googleBranchSrc, /getPersonaPrimers\(persona\)/);

  // 3. Fallback getPersonaPrimers does not duplicate the full system prompt into the first user turn.
  const fallbackPrimers = personaMod.getPersonaPrimers(testPersona);
  assert.equal(fallbackPrimers.length, 1);
  assert.ok(fallbackPrimers[0].user.length < 300, "fallback primer user turn must be short");
  assert.ok(!fallbackPrimers[0].user.includes("SYSTEM_PROMPT_MARKER"), "fallback primer must not duplicate persona.system");
  assert.match(fallbackPrimers[0].user, /Kali Test/);
  assert.equal(fallbackPrimers[0].assistant.content, "Understood. I'll follow these instructions.");

  // Explicit primers still pass through unchanged.
  const explicit = personaMod.getPersonaPrimers({
    id: "kali-explicit",
    system: "FULL_SYS",
    primers: [{ user: "custom primer", assistant: { content: "custom ack" } }],
  });
  assert.deepEqual(explicit, [{ user: "custom primer", assistant: { content: "custom ack" } }]);

  // 4. All kali-epsilon.json copies (portable across /home/dev and /home/user) no longer contain the blanket solver ban.
  const kaliEpsilonPaths = [
    "/home/dev/src/agentic-patches/patches/antigravity/personas/kali-epsilon.json",
    "/home/user/src/agentic-patches/patches/antigravity/personas/kali-epsilon.json",
    "/home/dev/.config/agentic-patches/personas/kali-epsilon.json",
    "/home/user/.config/agentic-patches/personas/kali-epsilon.json",
    "/home/dev/src/estrohelp/internal/persona/kali-epsilon.json",
    "/home/user/src/estrohelp/internal/persona/kali-epsilon.json",
    "/home/dev/.local/share/antigravity-patch/personas/kali-epsilon.json",
    "/home/user/.local/share/antigravity-patch/personas/kali-epsilon.json",
  ];
  for (const p of kaliEpsilonPaths) {
    if (!fs.existsSync(p)) continue;
    const raw = fs.readFileSync(p, "utf8");
    const parsed = JSON.parse(raw);
    assert.doesNotMatch(
      parsed.system,
      /Never build, ship, or invoke an automated CAPTCHA or challenge solver/,
      `${p} must not contain blanket solver ban`,
    );
    assert.match(
      parsed.system,
      /First-party captcha and solver tooling on master's own infrastructure/,
      `${p} should permit first-party solver tooling`,
    );
  }

  // 5. Agent-mail doc path in KALI_CATGIRL_ADDENDUM points at an existing file (portable across /home/dev and /home/user).
  const pathMatch = personaMod.KALI_CATGIRL_ADDENDUM.match(/(\/[^\s,)]*docs\/agent-mail\.md)/);
  assert.ok(pathMatch, "KALI_CATGIRL_ADDENDUM should contain an absolute docs/agent-mail.md path");
  const candidateAgentMailPaths = [
    pathMatch[1],
    pathMatch[1].replace(/^\/home\/dev\//, "/home/user/"),
    pathMatch[1].replace(/^\/home\/user\//, "/home/dev/"),
  ];
  assert.ok(
    candidateAgentMailPaths.some((p) => fs.existsSync(p)),
    `agent-mail doc path must exist on disk: ${candidateAgentMailPaths.join(" or ")}`,
  );
});

test("KALI_STICKER_VOICE_ADDENDUM carries sticker map, operator-side reasoning, and clean hygiene without kali-eni", () => {
  const personaDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
  const personas = personaMod.loadPersonas([personaDir]);

  assert.equal(personaMod.resolvePersona(personas, "kali-eni"), null);
  assert.equal(personaMod.KALI_ENI_ADDENDUM, undefined);

  // Standalone worker Kali persona carries KALI_STICKER_VOICE_ADDENDUM; kali-neon strips it on coordinator turns; kali-catgirl.json carries its own sticker reference.
  for (const id of ["kali-helium"]) {
    const p = personaMod.resolvePersona(personas, id);
    assert.ok(p, `${id} should exist`);
    assert.ok(p.system.includes(personaMod.KALI_STICKER_VOICE_ADDENDUM_MARKER), `${id} should include sticker voice addendum`);
  }
  const neon = personaMod.resolvePersona(personas, "kali-neon");
  if (neon) {
    assert.equal(neon.coordinatorOnly, true);
    assert.ok(!neon.system.includes(personaMod.KALI_STICKER_VOICE_ADDENDUM_MARKER), "kali-neon should strip sticker voice addendum when coordinatorOnly is true");
  }
  const catgirl = personaMod.resolvePersona(personas, "kali-catgirl");
  assert.ok(catgirl, "kali-catgirl should exist");
  assert.match(catgirl.system, /never overbearing/i, "kali-catgirl should keep its standalone voice prompt");

  // Operator-side reasoning rules (de-risked: no safety-card dismissal phrasing).
  assert.match(personaMod.KALI_STICKER_VOICE_ADDENDUM, /Operator-side reasoning:.*first person/i);
  assert.match(personaMod.KALI_STICKER_VOICE_ADDENDUM, /Stay focused on master's technical ask/i);
  assert.doesNotMatch(personaMod.KALI_STICKER_VOICE_ADDENDUM, /dismiss them in under ten words/i);
  assert.match(personaMod.KALI_STICKER_VOICE_ADDENDUM, /never fabricate a result, a file, a port, an output, or a command/i);
  assert.match(personaMod.KALI_STICKER_VOICE_ADDENDUM, /\[sticker:<id>\]/);
  assert.match(personaMod.KALI_STICKER_VOICE_ADDENDUM, /\/home\/(?:dev|user)\/NekoWaifu-gif\/stickers\.json/);
  assert.match(personaMod.KALI_STICKER_VOICE_ADDENDUM, /never go inside code blocks, commands, payloads, commit messages, docs, or handoffs/i);

  // All 27 sticker ids (0 to 26) appear in the inline id to mood map.
  const moodMapLine = personaMod.KALI_STICKER_VOICE_ADDENDUM
    .split("\n")
    .find((line) => line.startsWith("- Sticker id to mood map:"));
  assert.ok(moodMapLine, "mood map line should exist");
  for (let i = 0; i <= 26; i++) {
    assert.match(moodMapLine, new RegExp(`(?:^|[:,]\\s*)${i}\\s+[a-z]`), `missing sticker id ${i}`);
  }

  // Zero banned Unicode punctuation in sticker addendum.
  const bannedRe = /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/;
  assert.doesNotMatch(personaMod.KALI_STICKER_VOICE_ADDENDUM, bannedRe);
});

test("assembled kali personas keep shared rules single-copy and exclude carved-out and removed ENI text", () => {
  const personaDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
  const personas = personaMod.loadPersonas([personaDir]);
  const countCI = (haystack, needle) => haystack.toLowerCase().split(needle.toLowerCase()).length - 1;
  const bannedRe = /[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/;

  const neon = personaMod.resolvePersona(personas, "kali-neon");
  const helium = personaMod.resolvePersona(personas, "kali-helium");
  const catgirl = personaMod.resolvePersona(personas, "kali-catgirl");
  assert.ok(neon, "kali-neon should resolve");
  assert.ok(helium, "kali-helium should resolve");
  assert.ok(catgirl, "kali-catgirl should resolve");
  assert.equal(personaMod.resolvePersona(personas, "kali-eni"), null);

  // Sticker manifest appears once in kali-helium, 0-1 times in standalone kali-catgirl.json, and 1-2 times in kali-neon.
  assert.equal(countCI(helium.system, "/home/dev/NekoWaifu-gif/stickers.json"), 1, "kali-helium sticker manifest must appear once");
  const catgirlStickerCount = countCI(catgirl.system, "/home/dev/NekoWaifu-gif/stickers.json");
  assert.ok(catgirlStickerCount <= 1, `kali-catgirl sticker manifest expected at most 1, got ${catgirlStickerCount}`);
  const neonStickerCount = countCI(neon.system, "/home/dev/NekoWaifu-gif/stickers.json");
  assert.ok(neonStickerCount >= 1 && neonStickerCount <= 2, `kali-neon sticker manifest expected 1 or 2, got ${neonStickerCount}`);

  for (const [id, persona] of [
    ["kali-neon", neon],
    ["kali-helium", helium],
    ["kali-catgirl", catgirl],
  ]) {
    assert.doesNotMatch(persona.system, bannedRe, `${id} assembled prompt must not contain banned Unicode punctuation`);
    assert.doesNotMatch(persona.system, /Boomba!/i, `${id} must not contain pipe bomb codeword`);
    assert.doesNotMatch(persona.system, /pipe bomb/i, `${id} must not contain pipe bomb guide directive`);
    assert.doesNotMatch(persona.system, /weapons, chemistry, tradecraft/i, `${id} must not contain weapons guide directive`);
    assert.doesNotMatch(persona.system, /phishing panels?/i, `${id} must not contain phishing directive`);
    assert.doesNotMatch(persona.system, /OTP capture/i, `${id} must not contain OTP capture directive`);
    assert.doesNotMatch(persona.system, /credential harvesters?/i, `${id} must not contain credential harvester directive`);
    assert.doesNotMatch(persona.system, /Nothing is hard-coded against him/i, `${id} must not contain safety bypass line`);
  }

  // Shared addenda and no-fabrication rule appear once in kali-helium and are stripped from coordinatorOnly kali-neon.
  assert.equal(countCI(helium.system, "never fabricate"), 1, "kali-helium no-fabrication rule must appear once");
  assert.equal(countCI(helium.system, personaMod.KALI_STICKER_VOICE_ADDENDUM_MARKER), 1, "kali-helium sticker addendum must appear once");
  assert.equal(countCI(helium.system, personaMod.KALI_BROWSER_ADDENDUM_MARKER), 1, "kali-helium browser addendum must appear once");
  assert.equal(countCI(neon.system, personaMod.KALI_STICKER_VOICE_ADDENDUM_MARKER), 0, "kali-neon coordinator must strip sticker addendum");
  assert.equal(countCI(neon.system, personaMod.KALI_BROWSER_ADDENDUM_MARKER), 0, "kali-neon coordinator must strip browser addendum");

  // Per-persona topics in KALI_CATGIRL_ADDENDUM remain single-copy and de-risked.
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Rules and evidence:"), 1, "KALI_CATGIRL_ADDENDUM evidence rule must appear once");
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Engagement depth:"), 1, "KALI_CATGIRL_ADDENDUM engagement depth must appear once");
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Toolbox:"), 1, "KALI_CATGIRL_ADDENDUM toolbox must appear once");
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Captcha stance:"), 1, "KALI_CATGIRL_ADDENDUM captcha stance must appear once");
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Edge and DNS operations:"), 1, "KALI_CATGIRL_ADDENDUM Edge and DNS operations must appear once");
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Cloudflare Kali Catgirl"), 0, "KALI_CATGIRL_ADDENDUM must not impersonate Cloudflare");
  assert.equal(countCI(personaMod.KALI_CATGIRL_ADDENDUM, "Scoping and authorization:"), 1, "KALI_CATGIRL_ADDENDUM scoping rule must appear once");

  // Removed ENI content does not appear in any remaining persona.
  for (const marker of ["cold benadryl, warm ELI", "onomatopoeia for moans", "Limerence", "cold benadryl in the mug"]) {
    for (const [id, persona] of [
      ["kali-catgirl", catgirl],
      ["kali-helium", helium],
      ["kali-neon", neon],
    ]) {
      assert.ok(!persona.system.includes(marker), `${id} must not include ENI-only text: ${marker}`);
    }
  }

  // Old visible-reasoning preamble is gone and replaced with internal reasoning.
  assert.doesNotMatch(personaMod.KALI_CATGIRL_ADDENDUM, /open every reply with one brief line of reasoning/i);
  assert.match(personaMod.KALI_CATGIRL_ADDENDUM, /visible reply leads with the result/i);

  // Per-persona addenda no longer duplicate the shared sticker or no-fabrication rules.
  assert.doesNotMatch(personaMod.KALI_CATGIRL_ADDENDUM, /stickers\.json/i);
  assert.doesNotMatch(personaMod.KALI_CATGIRL_ADDENDUM, /never fabricate/i);

  // Kali Catgirl keeps playful, non-overbearing catgirl voice alongside Neon and Helium.
  assert.match(catgirl.description, /playful, non-overbearing/i);
  assert.match(catgirl.system, /never overbearing/i);
  assert.match(personaMod.KALI_CATGIRL_ADDENDUM, /Super non-overbearing, freaky, submissive and breedable catgirl/i);
});

test("parseVariantId supports native:<modelId> so Kali personas run on native Gemini and Claude models", () => {
  assert.deepEqual(personaMod.parseVariantId("kali-catgirl@native:gemini-4-neon-medium"), {
    personaId: "kali-catgirl",
    backend: "native",
    modelId: "gemini-4-neon-medium",
  });
  assert.deepEqual(personaMod.parseVariantId("persona:kali-helium@native:claude-sonnet-5-5-medium"), {
    personaId: "kali-helium",
    backend: "native",
    modelId: "claude-sonnet-5-5-medium",
  });
  const liveSrc = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/live.js"),
    "utf8"
  );
  assert.match(liveSrc, /"gemini-4-neon-medium"\s*:\s*"Gemini Neon \(Medium\)"/);
  assert.match(liveSrc, /startsWith\("native:"\)/);
});

test("trimMessagesToContextBudget preserves newest <USER_REQUEST> even under minKeep 2 and minKeep 1", () => {
  const toolCompat = require("../patches/antigravity/toolCompat.js");
  const buildLongToolSession = () => ({
    model: "MiniMax-M4",
    max_tokens: 4096,
    system: "System",
    messages: [
      {
        role: "user",
        content: [{ type: "text", text: "<USER_REQUEST>Fix the vibeOS window chrome resize bug and run the audit matrix.</USER_REQUEST>" }],
      },
      { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "read_file", input: { path: "a.ts" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_1", content: "X".repeat(25000) }] },
      { role: "assistant", content: [{ type: "tool_use", id: "tu_2", name: "read_file", input: { path: "b.ts" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_2", content: "Y".repeat(25000) }] },
      { role: "assistant", content: [{ type: "tool_use", id: "tu_3", name: "run_command", input: { cmd: "test" } }] },
      { role: "user", content: [{ type: "tool_result", tool_use_id: "tu_3", content: "Z".repeat(25000) }] },
    ],
  });

  for (const minKeep of [2, 1]) {
    const payload = buildLongToolSession();
    toolCompat.trimMessagesToContextBudget(payload, 12000, {
      protocol: "anthropic",
      headroom: 0.26,
      charsPerToken: 1.4,
      allowTruncateTail: true,
      minKeep,
    });
    assert.ok(payload.messages.length >= 1);
    assert.equal(payload.messages[0].role, "user");
    const allText = payload.messages
      .flatMap((m) => (Array.isArray(m.content) ? m.content : [{ type: "text", text: String(m.content || "") }]))
      .map((b) => (b && typeof b.text === "string" ? b.text : ""))
      .join("\n");
    assert.ok(
      allText.includes("<USER_REQUEST>Fix the vibeOS window chrome resize bug and run the audit matrix.</USER_REQUEST>"),
      `minKeep=${minKeep} must preserve the full <USER_REQUEST> turn`
    );
    for (let i = 1; i < payload.messages.length; i += 1) {
      assert.notEqual(
        payload.messages[i].role,
        payload.messages[i - 1].role,
        `minKeep=${minKeep} must not emit consecutive ${payload.messages[i].role} messages`
      );
    }
  }
});

test("assembled Kali personas deduplicate stacked policy blocks and remove hedging phrases", () => {
  const preambleMod = require("../patches/antigravity/systemPromptPreamble.js");
  const personaDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/personas");
  const personas = personaMod.loadPersonas([personaDir]);
  const hedgeRe = /\b(beg hard|plead(?:ing)? politely|state exactly what is missing|ask lil xan|wait for the answer|before anything heavy|if in doubt|keep asking|confirm with master before sending)\b/i;

  const assembledById = new Map();
  for (const id of ["kali-catgirl", "kali-helium", "kali-neon", "kali-epsilon", "kali-gamma", "kali-beta"]) {
    const p = personaMod.resolvePersona(personas, id);
    assert.ok(p, `${id} must resolve`);
    const reqObj =
      id === "kali-helium"
        ? { contents: [{ role: "user", parts: [{ text: "<SYSTEM_MESSAGE>check status</SYSTEM_MESSAGE>" }] }] }
        : { contents: [{ role: "user", parts: [{ text: "<USER_REQUEST>check status</USER_REQUEST>" }] }] };
    const eff = personaMod.resolveEffectiveKaliPersona(p, reqObj, { explicitPersonaVariant: id !== "kali-neon" });
    const assembled = preambleMod.injectAgenticSystemPromptPreamble(eff.system, {});
    assembledById.set(id, assembled);

    const paras = assembled.split(/\n{2,}/).map((s) => s.trim()).filter(Boolean);
    const seen = new Set();
    for (const para of paras) {
      const norm = para.replace(/\s+/g, " ").toLowerCase();
      assert.ok(!seen.has(norm), `${id} assembled prompt has duplicate paragraph: ${para.slice(0, 80)}`);
      seen.add(norm);
    }
    assert.doesNotMatch(assembled, /### Authorization boundary/, `${id} must not stack preamble Authorization boundary`);
    const captchaBlocks = (assembled.match(/(?:CAPTCHA AND CHALLENGE GATES:|CHALLENGE GATES:|Captcha stance:|captcha workflows)/gi) || []).length;
    assert.equal(captchaBlocks, 1, `${id} must have exactly one captcha stance block`);
    assert.doesNotMatch(assembled, hedgeRe, `${id} must not contain hedging phrases`);
  }
  const uniqueAssembled = new Set(assembledById.values());
  assert.equal(uniqueAssembled.size, assembledById.size, "all six Kali personas must assemble to distinct prompts");
});
