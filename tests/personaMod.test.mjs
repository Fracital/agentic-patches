import assert from "node:assert/strict";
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
  assert.ok(ids.includes("kali-gamma"));
  assert.ok(ids.includes("kali-beta"));
  assert.ok(ids.includes("kali-epsilon"));
  assert.equal(ids[0], "kali-gamma");
  assert.equal(ids[1], "kali-beta");
  assert.equal(ids[2], "kali-epsilon");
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
});
