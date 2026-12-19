import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

const LIVE_JS_PATH = path.resolve("patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");

function extractFunctionSource(src, fnName) {
  const marker = `function ${fnName}(`;
  const asyncMarker = `async function ${fnName}(`;
  let start = src.indexOf(asyncMarker);
  if (start === -1) start = src.indexOf(marker);
  assert.notEqual(start, -1, `Could not find ${fnName} in live.js`);
  let braceStart = src.indexOf("{", start);
  assert.notEqual(braceStart, -1, `Could not find body for ${fnName}`);
  let depth = 0;
  let inStr = null;
  let escaped = false;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (inStr) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'" || ch === "`") {
      inStr = ch;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) {
        return src.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unterminated function ${fnName}`);
}

function createSwarmSyncHarness({ fetchImpl, personaModEnabled = true } = {}) {
  const buildFn = extractFunctionSource(LIVE_SRC, "buildSwarmPersonaCustomModels");
  const headersFn = extractFunctionSource(LIVE_SRC, "extractLsRequestHeaders");
  const syncFn = extractFunctionSource(LIVE_SRC, "syncSwarmPersonaCustomModels");
  const chosenBaseFn = extractFunctionSource(LIVE_SRC, "getPersonaChosenBase");
  const baseLabelFn = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");

  const code = `
    const LS_SERVICE_PREFIX = "/exa.language_server_pb.LanguageServerService/";
    const LS_PATH_JETBOX_WRITE_STATE = LS_SERVICE_PREFIX + "JetboxWriteState";
    let capturedLsEndpoint = null;
    let lastSwarmCustomModelsSig = "";
    let swarmSyncInFlight = false;
    let swarmSyncQueuedState = null;
    let cachedPersonaState = null;
    function isModEnabled(id) { return id === "personaMod" ? __personaModEnabled : true; }
    function getProviderModelLabel(_provider, modelId) { return String(modelId || ""); }
    ${chosenBaseFn}
    ${baseLabelFn}
    ${buildFn}
    ${headersFn}
    ${syncFn}
    ({
      setEndpoint: (ep) => { capturedLsEndpoint = ep; },
      setCachedPersonaState: (st) => { cachedPersonaState = st; },
      buildSwarmPersonaCustomModels,
      extractLsRequestHeaders,
      syncSwarmPersonaCustomModels,
    });
  `;
  const ctx = vm.createContext({
    Headers,
    window: {},
    origFetch: fetchImpl,
    __personaModEnabled: personaModEnabled,
  });
  return vm.runInContext(code, ctx);
}

test("live.js wires JetboxWriteState customModelsConfig sync and cleans up __agySwarmCatalog", () => {
  assert.ok(LIVE_SRC.includes('const LS_SERVICE_PREFIX = "/exa.language_server_pb.LanguageServerService/"'));
  assert.ok(LIVE_SRC.includes("JetboxWriteState"));
  assert.ok(LIVE_SRC.includes("customModelsConfig"));
  assert.ok(LIVE_SRC.includes('apiProvider: "API_PROVIDER_GOOGLE_GEMINI"'));
  assert.ok(LIVE_SRC.includes("supportsToolCalls: true"));
  assert.ok(LIVE_SRC.includes("window.__agySwarmCatalog = swarmCatalogApi"));
  assert.ok(LIVE_SRC.includes("delete window.__agySwarmCatalog"));
});

test("buildSwarmPersonaCustomModels builds valid ModelInfo entries for Kali personas", () => {
  const personas = personaMod.loadPersonas("/home/dev/src/estrohelp/internal/persona");
  const kaliIds = personas.map((p) => p.id).filter((id) => id.startsWith("kali-"));
  assert.ok(kaliIds.includes("kali-beta"), "expected kali-beta persona");
  assert.ok(kaliIds.includes("kali-epsilon"), "expected kali-epsilon persona");
  assert.ok(kaliIds.includes("kali-gamma"), "expected kali-gamma persona");

  const harness = createSwarmSyncHarness({ fetchImpl: async () => ({ ok: true }) });
  const state = {
    personas,
    catalog: personaMod.MINIMAX_BUILTIN_CATALOG,
    personaBaseModels: {
      "kali-beta": "minimax:MiniMax-M4",
      "kali-epsilon": "minimax:DeepSeek-Flash",
      "kali-gamma": "native",
    },
  };

  const map = harness.buildSwarmPersonaCustomModels(state);
  const expectedKeys = [
    "persona:kali-beta@minimax:MiniMax-M4",
    "persona:kali-epsilon@minimax:DeepSeek-Flash",
    "persona:kali-gamma@native",
  ];
  for (const key of expectedKeys) {
    assert.ok(Object.prototype.hasOwnProperty.call(map, key), `missing key ${key}`);
    const entry = map[key];
    assert.equal(entry.modelName, key);
    assert.equal(entry.apiProvider, "API_PROVIDER_GOOGLE_GEMINI");
    assert.equal(entry.modelId, undefined, "modelId must stay unset (MODEL_UNSPECIFIED) for customModels");
    assert.equal(entry.modelFeatures.supportsToolCalls, true);
    assert.ok(entry.maxTokens > 0);
    assert.ok(entry.maxOutputTokens > 0);
    assert.ok(entry.displayName.length > 0);
    const parsed = personaMod.parseVariantId(key);
    assert.ok(parsed, `personaMod.parseVariantId failed for ${key}`);
  }
  assert.equal(map["persona:kali-beta@minimax:MiniMax-M4"].displayName, "Kali Beta (MiniMax M4)");
  assert.equal(map["persona:kali-epsilon@minimax:DeepSeek-Flash"].displayName, "Kali Epsilon (DeepSeek Flash)");
  assert.equal(map["persona:kali-gamma@native"].displayName, "Kali Gamma (Native Agent)");
  assert.equal(map["persona:kali-beta@minimax:MiniMax-M4"].modelFeatures.supportsImages, true);
  assert.equal(map["persona:kali-epsilon@minimax:DeepSeek-Flash"].modelFeatures.supportsImages, false);
});

test("syncSwarmPersonaCustomModels posts JetboxWriteState once per distinct state and forwards auth headers", async () => {
  const calls = [];
  const harness = createSwarmSyncHarness({
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
  });

  const headers = harness.extractLsRequestHeaders(null, {
    headers: {
      "X-Codeium-Csrf-Token": "csrf-test-123",
      "Connect-Protocol-Version": "1",
      "X-Unrelated": "drop-me",
    },
  });
  assert.equal(headers["x-codeium-csrf-token"], "csrf-test-123");
  assert.equal(headers["connect-protocol-version"], "1");
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers["x-unrelated"], undefined);

  harness.setEndpoint({ origin: "http://127.0.0.1:43210", headers });

  const state1 = {
    personas: [
      { id: "kali-beta", name: "Kali Beta", context_window: 262144, max_output: 262144, vision: true },
      { id: "kali-epsilon", name: "Kali Epsilon", context_window: 1048576, max_output: 128000, vision: false },
      { id: "kali-gamma", name: "Kali Gamma", context_window: 1048576, max_output: 131072, vision: true },
    ],
    catalog: personaMod.MINIMAX_BUILTIN_CATALOG,
    personaBaseModels: {},
  };

  assert.equal(await harness.syncSwarmPersonaCustomModels(state1), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "http://127.0.0.1:43210/exa.language_server_pb.LanguageServerService/JetboxWriteState");
  assert.equal(calls[0].init.headers["x-codeium-csrf-token"], "csrf-test-123");
  assert.deepEqual(
    Object.keys(calls[0].body.appState.customModelsConfig.customModels).sort(),
    [
      "persona:kali-beta@minimax:MiniMax-M4",
      "persona:kali-epsilon@minimax:MiniMax-M4",
      "persona:kali-gamma@minimax:MiniMax-M4",
    ]
  );

  // Unchanged state must not re-POST.
  assert.equal(await harness.syncSwarmPersonaCustomModels(state1), true);
  assert.equal(calls.length, 1);

  // Changing a persona base model triggers a fresh JetboxWriteState.
  const state2 = {
    ...state1,
    personaBaseModels: { "kali-epsilon": "native" },
  };
  assert.equal(await harness.syncSwarmPersonaCustomModels(state2), true);
  assert.equal(calls.length, 2);
  assert.ok(calls[1].body.appState.customModelsConfig.customModels["persona:kali-epsilon@native"]);
});
