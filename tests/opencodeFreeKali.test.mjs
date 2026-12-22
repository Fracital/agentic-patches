import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function createMockRes() {
  const chunks = [];
  const res = {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...headers };
      this.headersSent = true;
    },
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      return true;
    },
    end(chunk) {
      if (chunk !== undefined && chunk !== null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
      }
      this.writableEnded = true;
    },
    on() {},
    off() {},
    removeListener() {},
    getText() {
      return Buffer.concat(chunks).toString("utf8");
    },
    getJson() {
      return JSON.parse(this.getText());
    },
  };
  return res;
}

async function withIsolatedOpencodeEnv(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-oc-free-kali-"));
  const home = path.join(root, "home");
  const cfgDir = path.join(root, "agentic-cfg");
  const stateDir = path.join(root, "agy-state");
  const personaDir = path.join(root, "personas");
  const ocCacheDir = path.join(home, ".cache", "opencode");
  for (const d of [home, cfgDir, stateDir, personaDir, ocCacheDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  // Write a realistic Zen + Go catalog with free and paid models.
  const modelsPath = path.join(ocCacheDir, "models.json");
  fs.writeFileSync(
    modelsPath,
    JSON.stringify({
      opencode: {
        api: "https://opencode.ai/inference/openai/v1",
        npm: "@ai-sdk/openai-compatible",
        models: {
          "minimax-m3.1-flash-free": {
            id: "minimax-m3.1-flash-free",
            name: "MiniMax M3.1 Flash Free",
            cost: { input: 0, output: 0 },
            limit: { context: 1000000, output: 128000 },
            reasoning: true,
          },
          "deepseek-v4.1-flash-free": {
            id: "deepseek-v4.1-flash-free",
            name: "DeepSeek V4.1 Flash Free",
            cost: { input: 0, output: 0 },
            limit: { context: 200000, output: 65536 },
            reasoning: true,
          },
          "claude-sonnet-5-5": {
            id: "claude-sonnet-5-5",
            name: "Claude Sonnet 5.5",
            cost: { input: 3, output: 15 },
            limit: { context: 200000, output: 64000 },
          },
        },
      },
      "opencode-go": {
        api: "https://opencode.ai/inference/go/openai/v1",
        npm: "@ai-sdk/openai-compatible",
        models: {
          "beam-free": {
            id: "beam-free",
            name: "Beam Free",
            cost: { input: 0, output: 0 },
            limit: { context: 128000, output: 32768 },
            reasoning: false,
          },
          "go-paid-model": {
            id: "go-paid-model",
            name: "Go Paid Model",
            cost: { input: 1, output: 2 },
            limit: { context: 128000, output: 32768 },
          },
        },
      },
    })
  );

  // Seed Kali base persona so loadPersonas synthesizes kali-neon and kali-helium.
  fs.writeFileSync(
    path.join(personaDir, "kali-epsilon.json"),
    JSON.stringify({
      id: "kali-epsilon",
      name: "Kali Epsilon",
      system: "BASE_KALI_SYSTEM_PROMPT",
      levels: ["low", "medium", "high", "max"],
      vision: false,
      tool_use: true,
      reasoning: true,
    })
  );

  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    OPENCODE_API_KEY: process.env.OPENCODE_API_KEY,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
  };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.XDG_CONFIG_HOME = path.join(home, ".config");
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  delete process.env.OPENCODE_API_KEY;
  personaMod.clearOpencodeCatalogCache();
  personaMod.clearLiveOpencodeZenCache();

  try {
    await fn({ root, home, cfgDir, stateDir, personaDir, modelsPath });
  } finally {
    personaMod.clearOpencodeCatalogCache();
    personaMod.clearLiveOpencodeZenCache();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(root, { recursive: true, force: true });
  }
}

test("OpenCode free models are hidden when disabled and require tick-to-enable when enabled with 0 paid accounts", async () => {
  await withIsolatedOpencodeEnv(async ({ personaDir }) => {
    const mgr = new AccountProxyManager();
    mgr.saveAgenticConfig({
      personaMod: {
        personaDir,
        opencodeFreeModelsEnabled: false,
        opencodeEnabledModels: [],
      },
    });

    // Ensure zero paid OpenCode accounts.
    assert.equal(mgr.getOpencodeProviderManager().listAccounts().connected, false);
    assert.equal(mgr.getOpencodeProviderManager().listAccounts().accounts.length, 0);

    // Disabled with empty enabledModels: checklist allModels is still populated and ranked,
    // while active picker models/catalog/freeModels/variants stay empty until ticked.
    const providersOff = mgr.buildProvidersStatePayload();
    assert.equal(providersOff.opencode.freeModelsEnabled, false);
    assert.deepEqual(providersOff.opencode.enabledModels, []);
    assert.equal(providersOff.opencode.freeModels.length, 0);
    assert.deepEqual(
      providersOff.opencode.allModels.map((m) => m.id),
      ["deepseek-v4.1-flash-free", "minimax-m3.1-flash-free", "beam-free"]
    );
    assert.equal(providersOff.opencode.models.length, 0);
    assert.equal(providersOff.opencode.catalog.length, 0);
    assert.equal(providersOff.opencode.available, false);

    const personaOff = mgr.buildPersonaStatePayload();
    assert.equal(personaOff.opencodeFreeModelsEnabled, false);
    assert.deepEqual(personaOff.opencodeEnabledModels, []);
    assert.equal(personaOff.opencodeAllModels.length, 3);
    assert.equal(personaOff.opencodeModels.length, 0);
    assert.equal(personaOff.providers.opencode.freeModels.length, 0);
    assert.equal(
      personaOff.variants.some((v) => v.backend === "opencode"),
      false
    );

    // Enabled with empty enabledModels: allModels is populated and sorted, models/catalog stay [].
    mgr.saveAgenticConfig({
      personaMod: { opencodeFreeModelsEnabled: true, opencodeEnabledModels: [] },
    });

    const providersOnEmpty = mgr.buildProvidersStatePayload();
    assert.equal(providersOnEmpty.opencode.connected, false);
    assert.equal(providersOnEmpty.opencode.freeModelsEnabled, true);
    assert.deepEqual(providersOnEmpty.opencode.enabledModels, []);
    assert.equal(providersOnEmpty.opencode.available, true);
    assert.deepEqual(
      providersOnEmpty.opencode.allModels.map((m) => m.id),
      ["deepseek-v4.1-flash-free", "minimax-m3.1-flash-free", "beam-free"]
    );
    assert.equal(providersOnEmpty.opencode.allModels[0].tierLabel, "S");
    assert.equal(providersOnEmpty.opencode.allModels[1].tierLabel, "S");
    assert.equal(providersOnEmpty.opencode.allModels[2].tierLabel, "C");
    assert.ok(providersOnEmpty.opencode.allModels[0].rankScore >= providersOnEmpty.opencode.allModels[1].rankScore);
    assert.ok(providersOnEmpty.opencode.allModels[1].rankScore > providersOnEmpty.opencode.allModels[2].rankScore);
    assert.deepEqual(providersOnEmpty.opencode.models, []);
    assert.deepEqual(providersOnEmpty.opencode.catalog, []);
    assert.equal(providersOnEmpty.opencode.allModels.some((m) => m.id === "claude-sonnet-5-5"), false);
    assert.equal(providersOnEmpty.opencode.allModels.some((m) => m.id === "go-paid-model"), false);

    const personaOnEmpty = mgr.buildPersonaStatePayload();
    assert.equal(personaOnEmpty.opencodeFreeModelsEnabled, true);
    assert.deepEqual(personaOnEmpty.opencodeEnabledModels, []);
    assert.equal(personaOnEmpty.opencodeAllModels.length, 3);
    assert.deepEqual(personaOnEmpty.opencodeModels, []);
    assert.equal(
      personaOnEmpty.variants.some((v) => v.backend === "opencode"),
      false
    );

    // Ticking specific models exposes only those models in benchmark-sorted order.
    mgr.saveAgenticConfig({
      personaMod: {
        opencodeFreeModelsEnabled: true,
        opencodeEnabledModels: ["beam-free", "MINIMAX-M3.1-FLASH-FREE", "beam-free"],
      },
    });
    const providersTicked = mgr.buildProvidersStatePayload();
    assert.deepEqual(providersTicked.opencode.enabledModels, ["beam-free", "minimax-m3.1-flash-free"]);
    assert.deepEqual(
      providersTicked.opencode.models.map((m) => m.id),
      ["minimax-m3.1-flash-free", "beam-free"]
    );
    assert.deepEqual(
      providersTicked.opencode.catalog.map((m) => m.id),
      ["minimax-m3.1-flash-free", "beam-free"]
    );

    const personaTicked = mgr.buildPersonaStatePayload();
    assert.deepEqual(
      personaTicked.opencodeModels.map((m) => m.id),
      ["minimax-m3.1-flash-free", "beam-free"]
    );
    const variantIds = new Set(personaTicked.variants.map((v) => v.id));
    assert.ok(variantIds.has("kali-neon@opencode:minimax-m3.1-flash-free"));
    assert.ok(variantIds.has("kali-helium@opencode:minimax-m3.1-flash-free"));
    assert.ok(variantIds.has("kali-neon@opencode:beam-free"));
    assert.ok(variantIds.has("kali-helium@opencode:beam-free"));
    assert.equal(variantIds.has("kali-neon@opencode:deepseek-v4.1-flash-free"), false);
    assert.equal(variantIds.has("kali-neon@opencode:claude-sonnet-5-5"), false);
  });
});

test("rankOpencodeModels sorts smartest to weakest with rankScore, tierLabel, and tie-breakers", () => {
  const input = [
    { id: "tiny-exp-alpha", name: "Tiny Exp Alpha", contextWindow: 32000 },
    { id: "big-pickle", name: "Big Pickle", contextWindow: 200000 },
    { id: "nemotron-3-super", name: "Nemotron 3 Super", contextWindow: 128000 },
    { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", contextWindow: 200000 },
    { id: "qwen4-max", name: "Qwen4 Max", contextWindow: 256000 },
    { id: "unknown-beta", name: "Beta Model", contextWindow: 128000 },
    { id: "unknown-alpha", name: "Alpha Model", contextWindow: 128000 },
    { id: "unknown-big-ctx", name: "Zeta Model", contextWindow: 512000 },
    { id: "glm-5", name: "GLM-5", contextWindow: 128000 },
    { id: "glm-5.3", name: "GLM-5.3", contextWindow: 128000 },
  ];

  const ranked = personaMod.rankOpencodeModels(input);
  assert.equal(ranked.length, input.length);
  assert.deepEqual(
    ranked.map((m) => m.id),
    [
      "qwen4-max",
      "deepseek-v4.1-flash-free",
      "glm-5.3",
      "glm-5",
      "nemotron-3-super",
      "big-pickle",
      "unknown-big-ctx",
      "unknown-alpha",
      "unknown-beta",
      "tiny-exp-alpha",
    ]
  );

  assert.equal(ranked[0].tierLabel, "S");
  assert.ok(ranked[0].rankScore >= 90 && ranked[0].rankScore <= 100);
  assert.equal(ranked[4].tierLabel, "A");
  assert.ok(ranked[4].rankScore >= 75 && ranked[4].rankScore <= 89);
  assert.equal(ranked[5].tierLabel, "B");
  assert.ok(ranked[5].rankScore >= 55 && ranked[5].rankScore <= 74);
  assert.equal(ranked[6].tierLabel, "C");
  assert.ok(ranked[6].rankScore >= 20 && ranked[6].rankScore <= 54);
  assert.equal(ranked[9].tierLabel, "C");
  assert.ok(ranked[9].rankScore >= 20 && ranked[9].rankScore <= 54);
});

test("POST /_agy/providers/opencode/free-models and enabled-models persist and filter immediately", async () => {
  await withIsolatedOpencodeEnv(async ({ cfgDir, personaDir }) => {
    const mgr = new AccountProxyManager();
    mgr.saveAgenticConfig({
      personaMod: {
        personaDir,
        opencodeFreeModelsEnabled: false,
        opencodeEnabledModels: [],
      },
    });

    // Enable free models via API endpoint (none ticked yet).
    const resEnable = createMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/opencode/free-models",
      { method: "POST", headers: { "content-type": "application/json" } },
      resEnable,
      Buffer.from(JSON.stringify({ enabled: true }), "utf8")
    );
    assert.equal(resEnable.statusCode, 200);
    const enabledBody = resEnable.getJson();
    assert.equal(enabledBody.freeModelsEnabled, true);
    assert.equal(enabledBody.opencode.freeModelsEnabled, true);
    assert.equal(enabledBody.freeModels.length, 3);
    assert.equal(enabledBody.allModels.length, 3);
    assert.equal(enabledBody.opencode.allModels.length, 3);
    assert.equal(enabledBody.opencodeModels.length, 0);
    assert.equal(enabledBody.opencode.models.length, 0);
    assert.equal(enabledBody.opencode.catalog.length, 0);

    // Persisted in config.json.
    const persistedOn = JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8"));
    assert.equal(persistedOn.personaMod.opencodeFreeModelsEnabled, true);
    assert.deepEqual(persistedOn.personaMod.opencodeEnabledModels, []);

    // Tick models via { enabledModels: [...] }.
    const resSetList = createMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/opencode/enabled-models",
      { method: "POST", headers: { "content-type": "application/json" } },
      resSetList,
      Buffer.from(JSON.stringify({ enabledModels: ["beam-free", "MINIMAX-M3.1-FLASH-FREE"] }), "utf8")
    );
    assert.equal(resSetList.statusCode, 200);
    const listBody = resSetList.getJson();
    assert.deepEqual(listBody.enabledModels, ["beam-free", "minimax-m3.1-flash-free"]);
    assert.deepEqual(
      listBody.opencode.models.map((m) => m.id),
      ["minimax-m3.1-flash-free", "beam-free"]
    );
    assert.deepEqual(
      listBody.opencode.catalog.map((m) => m.id),
      ["minimax-m3.1-flash-free", "beam-free"]
    );

    const persistedList = JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8"));
    assert.deepEqual(persistedList.personaMod.opencodeEnabledModels, ["beam-free", "minimax-m3.1-flash-free"]);

    // Toggle single model via { modelId, enabled }.
    const resToggleOn = createMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/opencode/enabled-models",
      { method: "POST", headers: { "content-type": "application/json" } },
      resToggleOn,
      Buffer.from(JSON.stringify({ modelId: "deepseek-v4.1-flash-free", enabled: true }), "utf8")
    );
    assert.equal(resToggleOn.statusCode, 200);
    const toggleOnBody = resToggleOn.getJson();
    assert.deepEqual(
      toggleOnBody.opencode.models.map((m) => m.id),
      ["deepseek-v4.1-flash-free", "minimax-m3.1-flash-free", "beam-free"]
    );

    const resToggleOff = createMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/opencode/enabled-models",
      { method: "POST", headers: { "content-type": "application/json" } },
      resToggleOff,
      Buffer.from(JSON.stringify({ modelId: "beam-free", enabled: false }), "utf8")
    );
    assert.equal(resToggleOff.statusCode, 200);
    const toggleOffBody = resToggleOff.getJson();
    assert.deepEqual(
      toggleOffBody.opencode.models.map((m) => m.id),
      ["deepseek-v4.1-flash-free", "minimax-m3.1-flash-free"]
    );

    // Immediately reflected in GET /_agy/persona/state.
    const personaResOn = createMockRes();
    await mgr.handlePersonaApiRequest(
      "/_agy/persona/state",
      { method: "GET", url: "/_agy/persona/state", headers: {} },
      personaResOn,
      Buffer.alloc(0)
    );
    assert.equal(personaResOn.statusCode, 200);
    const personaBodyOn = personaResOn.getJson();
    assert.equal(personaBodyOn.opencodeFreeModelsEnabled, true);
    assert.deepEqual(
      personaBodyOn.opencodeModels.map((m) => m.id),
      ["deepseek-v4.1-flash-free", "minimax-m3.1-flash-free"]
    );
    assert.equal(personaBodyOn.opencodeAllModels.length, 3);
    assert.ok(personaBodyOn.variants.some((v) => v.id === "kali-neon@opencode:deepseek-v4.1-flash-free"));
    assert.ok(personaBodyOn.variants.some((v) => v.id === "kali-helium@opencode:minimax-m3.1-flash-free"));
    assert.equal(personaBodyOn.variants.some((v) => v.id === "kali-neon@opencode:beam-free"), false);

    // Disable free models via API endpoint.
    const resDisable = createMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/opencode/free-models",
      { method: "POST", headers: { "content-type": "application/json" } },
      resDisable,
      Buffer.from(JSON.stringify({ enabled: false }), "utf8")
    );
    assert.equal(resDisable.statusCode, 200);
    const disabledBody = resDisable.getJson();
    assert.equal(disabledBody.freeModelsEnabled, false);
    assert.equal(disabledBody.opencode.freeModelsEnabled, false);
    assert.equal(disabledBody.freeModels.length, 0);
    assert.equal(disabledBody.allModels.length, 3);
    assert.equal(disabledBody.opencodeModels.length, 0);

    const persistedOff = JSON.parse(fs.readFileSync(path.join(cfgDir, "config.json"), "utf8"));
    assert.equal(persistedOff.personaMod.opencodeFreeModelsEnabled, false);

    // Immediately reflected in GET /_agy/persona/state.
    const personaResOff = createMockRes();
    await mgr.handlePersonaApiRequest(
      "/_agy/persona/state",
      { method: "GET", url: "/_agy/persona/state", headers: {} },
      personaResOff,
      Buffer.alloc(0)
    );
    assert.equal(personaResOff.statusCode, 200);
    const personaBodyOff = personaResOff.getJson();
    assert.equal(personaBodyOff.opencodeFreeModelsEnabled, false);
    assert.equal(personaBodyOff.opencodeAllModels.length, 3);
    assert.equal(personaBodyOff.opencodeModels.length, 0);
    assert.equal(personaBodyOff.variants.some((v) => v.backend === "opencode"), false);

    // Ticking a free model via enabled-models while freeModelsEnabled is false auto-enables it.
    const resAutoEnable = createMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/opencode/enabled-models",
      { method: "POST", headers: { "content-type": "application/json" } },
      resAutoEnable,
      Buffer.from(JSON.stringify({ modelId: "beam-free", enabled: true }), "utf8")
    );
    assert.equal(resAutoEnable.statusCode, 200);
    const autoEnableBody = resAutoEnable.getJson();
    assert.equal(autoEnableBody.freeModelsEnabled, true);
    assert.equal(autoEnableBody.opencode.freeModelsEnabled, true);
    assert.ok(autoEnableBody.opencode.models.some((m) => m.id === "beam-free"));
  });
});

test("handleOpencodeProxyRequest injects Kali system prompt and tools for kali-neon and kali-helium using public auth", async () => {
  await withIsolatedOpencodeEnv(async ({ personaDir, modelsPath }) => {
    const personas = personaMod.loadPersonas([personaDir]);
    const kaliNeon = personaMod.resolvePersona(personas, "kali-neon");
    const kaliHelium = personaMod.resolvePersona(personas, "kali-helium");
    assert.ok(kaliNeon);
    assert.ok(kaliHelium);

    const catalog = personaMod.loadOpencodeModelsCatalog(modelsPath);
    const freeZenEntry = catalog.find((m) => m.id === "minimax-m3.1-flash-free");
    const freeGoEntry = catalog.find((m) => m.id === "beam-free");
    assert.ok(freeZenEntry);
    assert.ok(freeGoEntry);

    const geminiReq = {
      contents: [{ role: "user", parts: [{ text: "hello" }] }],
      tools: [
        {
          functionDeclarations: [
            { name: "default_api:run_command", parameters: { type: "object", properties: {} } },
            { name: "default_api:invoke_subagent", parameters: { type: "object", properties: {} } },
            { name: "send_message", parameters: { type: "object", properties: {} } },
          ],
        },
      ],
    };

    const captured = [];
    const mockFetch = async (url, init) => {
      captured.push({ url, headers: init.headers, body: JSON.parse(init.body) });
      return new Response(
        JSON.stringify({
          id: "chatcmpl_test",
          model: "test-model",
          choices: [
            {
              index: 0,
              message: { role: "assistant", content: "ok" },
              finish_reason: "stop",
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } }
      );
    };

    // 1. kali-neon on Zen free model: public auth, Kali Neon prompt, coordinator-only tools.
    const resNeon = createMockRes();
    const rNeon = await personaMod.handleOpencodeProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqObj: structuredClone(geminiReq),
      persona: kaliNeon,
      modelId: freeZenEntry.id,
      catalogEntry: freeZenEntry,
      apiKey: "",
      res: resNeon,
      fetchImpl: mockFetch,
    });
    assert.equal(rNeon.statusCode, 200);
    assert.equal(captured[0].url, "https://opencode.ai/inference/openai/v1/chat/completions");
    assert.equal(captured[0].headers.Authorization, "Bearer public");
    assert.equal(captured[0].body.model, "minimax-m3.1-flash-free");
    const neonSys = captured[0].body.messages.find((m) => m.role === "system")?.content || "";
    assert.ok(neonSys.includes("BASE_KALI_SYSTEM_PROMPT"));
    assert.ok(neonSys.includes("Kali Neon coordinator rules"));
    const neonTools = (captured[0].body.tools || []).map((t) => t.function?.name);
    assert.ok(neonTools.includes("default_api_invoke_subagent"));
    assert.ok(neonTools.includes("send_message"));
    assert.equal(neonTools.includes("default_api_run_command"), false);

    // 2. kali-helium on Go free model: public auth, Kali Helium prompt, full tools preserved.
    const resHelium = createMockRes();
    const rHelium = await personaMod.handleOpencodeProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqObj: structuredClone(geminiReq),
      persona: kaliHelium,
      modelId: freeGoEntry.id,
      catalogEntry: freeGoEntry,
      apiKey: "public",
      res: resHelium,
      fetchImpl: mockFetch,
    });
    assert.equal(rHelium.statusCode, 200);
    assert.equal(captured[1].url, "https://opencode.ai/inference/go/openai/v1/chat/completions");
    assert.equal(captured[1].headers.Authorization, "Bearer public");
    assert.equal(captured[1].body.model, "beam-free");
    const heliumSys = captured[1].body.messages.find((m) => m.role === "system")?.content || "";
    assert.ok(heliumSys.includes("BASE_KALI_SYSTEM_PROMPT"));
    assert.ok(heliumSys.includes("Kali Helium worker rules"));
    const heliumTools = (captured[1].body.tools || []).map((t) => t.function?.name);
    assert.ok(heliumTools.includes("default_api_run_command"));
    assert.ok(heliumTools.includes("default_api_invoke_subagent"));
    assert.ok(heliumTools.includes("send_message"));

    // 3. raw on Zen free model: public auth, default OpenCode prompt.
    const resRaw = createMockRes();
    const rRaw = await personaMod.handleOpencodeProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqObj: structuredClone(geminiReq),
      persona: null,
      modelId: freeZenEntry.id,
      catalogEntry: freeZenEntry,
      apiKey: "",
      res: resRaw,
      fetchImpl: mockFetch,
    });
    assert.equal(rRaw.statusCode, 200);
    assert.equal(captured[2].headers.Authorization, "Bearer public");
    const rawSys = captured[2].body.messages.find((m) => m.role === "system")?.content || "";
    assert.ok(rawSys.length > 0);
    assert.equal(rawSys.includes("BASE_KALI_SYSTEM_PROMPT"), false);
  });
});

test("AccountProxy fallback discovery includes free OpenCode models when enabled with 0 paid accounts", async () => {
  await withIsolatedOpencodeEnv(async ({ personaDir }) => {
    const mgr = new AccountProxyManager();
    mgr.saveAgenticConfig({
      personaMod: { personaDir, opencodeFreeModelsEnabled: false },
    });
    const offSnap = mgr.getOpencodeProviderSnapshot();
    assert.equal(offSnap.available, false);
    assert.equal(offSnap.freeModels.length, 0);

    mgr.saveAgenticConfig({
      personaMod: { personaDir, opencodeFreeModelsEnabled: true },
    });
    const onSnap = mgr.getOpencodeProviderSnapshot();
    assert.equal(onSnap.available, true);
    assert.equal(onSnap.connected, false);
    assert.equal(onSnap.freeModels.length, 3);
  });
});

test("fetchLiveOpencodeZenModelIds filters retired OpenCode Zen models from snapshot", async () => {
  await withIsolatedOpencodeEnv(async ({ personaDir }) => {
    const ids = await personaMod.fetchLiveOpencodeZenModelIds({
      force: true,
      fetchImpl: async () => ({
        ok: true,
        json: async () => ({ data: [{ id: "deepseek-v4.1-flash-free" }, { id: "beam-free" }] }),
      }),
    });
    assert.ok(ids instanceof Set);
    assert.equal(ids.has("minimax-m3.1-flash-free"), false);
    assert.equal(ids.has("deepseek-v4.1-flash-free"), true);

    const mgr = new AccountProxyManager();
    mgr.saveAgenticConfig({
      personaMod: { personaDir, opencodeFreeModelsEnabled: true, opencodeEnabledModels: [] },
    });
    const snap = mgr.getOpencodeProviderSnapshot();
    assert.deepEqual(
      snap.allModels.map((m) => m.id),
      ["deepseek-v4.1-flash-free", "beam-free"]
    );
  });
});

test("handleOpencodeProxyRequest maps HTTP 429 FreeUsageLimitError to non-retryable 403 PERMISSION_DENIED with Retry-After", async () => {
  const freeLimitBody = JSON.stringify({
    type: "error",
    error: {
      type: "FreeUsageLimitError",
      message: "Free usage limit reached. Free models work in OpenCode (https://opencode.ai); subscribe to OpenCode Go to keep going.",
    },
  });
  const debugEvents = [];
  const res = createMockRes();
  const result = await personaMod.handleOpencodeProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    persona: null,
    modelId: "deepseek-v4.1-flash-free",
    catalogEntry: {
      id: "deepseek-v4.1-flash-free",
      isFree: true,
      protocol: "openai",
      apiBase: "https://opencode.ai/inference/openai/v1",
    },
    apiKey: "public",
    res,
    fetchImpl: async () =>
      new Response(freeLimitBody, {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "3922" },
      }),
    onDebugError: (ev) => {
      debugEvents.push(ev);
      return { id: "err_test_free_limit" };
    },
  });

  assert.equal(result.statusCode, 403);
  assert.equal(result.upstreamStatus, 429);
  assert.equal(result.freeUsageLimit, true);
  assert.equal(result.retryable, false);
  assert.equal(res.statusCode, 403);
  assert.equal(res.headers["Retry-After"], "3922");
  assert.equal(res.headers["X-Agy-Debug-Error-Id"], "err_test_free_limit");
  const parsed = res.getJson();
  assert.equal(parsed.error.code, 403);
  assert.equal(parsed.error.status, "PERMISSION_DENIED");
  assert.equal(parsed.error.details[0].reason, "FREE_USAGE_LIMIT_EXHAUSTED");
  assert.equal(parsed.errorType, "FreeUsageLimitError");
  assert.equal(parsed.upstreamStatus, 429);
  assert.equal(parsed.retryable, false);
  assert.equal(parsed.retryAfterSec, 3922);
  assert.match(parsed.error.message, /FreeUsageLimitError/);
  assert.match(parsed.error.message, /retry after ~66m/);
  assert.equal(debugEvents.length, 1);
  assert.equal(debugEvents[0].code, "FREE_USAGE_LIMIT_ERROR");
  assert.equal(debugEvents[0].retryable, false);

  // Regular rate limit (non-FreeUsageLimitError) remains HTTP 429 with Retry-After forwarded.
  const res429 = createMockRes();
  const r429 = await personaMod.handleOpencodeProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    persona: null,
    modelId: "deepseek-v4.1-flash-free",
    catalogEntry: {
      id: "deepseek-v4.1-flash-free",
      isFree: true,
      protocol: "openai",
      apiBase: "https://opencode.ai/inference/openai/v1",
    },
    apiKey: "sk-test",
    res: res429,
    fetchImpl: async () =>
      new Response(JSON.stringify({ error: { message: "Too many requests" } }), {
        status: 429,
        headers: { "content-type": "application/json", "retry-after": "5" },
      }),
  });
  assert.equal(r429.statusCode, 429);
  assert.equal(res429.statusCode, 429);
  assert.equal(res429.headers["Retry-After"], "5");
});
