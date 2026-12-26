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
  const parenStart = src.indexOf("(", start);
  let parenDepth = 0;
  let paramsEnd = parenStart;
  for (let i = parenStart; i < src.length; i += 1) {
    if (src[i] === "(") parenDepth += 1;
    else if (src[i] === ")") {
      parenDepth -= 1;
      if (parenDepth === 0) {
        paramsEnd = i;
        break;
      }
    }
  }
  const braceStart = src.indexOf("{", paramsEnd);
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

function createSwarmSyncHarness({
  fetchImpl,
  personaModEnabled = true,
  startNow = 1_700_000_000_000,
  windowObj = {},
  providersState = null,
} = {}) {
  const buildFn = extractFunctionSource(LIVE_SRC, "buildSwarmPersonaCustomModels");
  const headersFn = extractFunctionSource(LIVE_SRC, "extractLsRequestHeaders");
  const fallbackEpFn = extractFunctionSource(LIVE_SRC, "resolveFallbackLsEndpoint");
  const syncFn = extractFunctionSource(LIVE_SRC, "syncSwarmPersonaCustomModels");
  const chosenBaseFn = extractFunctionSource(LIVE_SRC, "getPersonaChosenBase");
  const baseLabelFn = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getProvLabelFn = extractFunctionSource(LIVE_SRC, "getProviderModelLabel");

  let fakeNow = startNow;
  let nextTimerId = 1;
  const scheduledTimers = new Map();
  const fakeSetTimeout = (fn, delayMs) => {
    const id = nextTimerId++;
    scheduledTimers.set(id, { fn, runAt: fakeNow + Math.max(0, Number(delayMs) || 0) });
    return id;
  };
  const fakeClearTimeout = (id) => {
    scheduledTimers.delete(id);
  };

  const code = `
    const LS_SERVICE_PREFIX = "/exa.language_server_pb.LanguageServerService/";
    const LS_PATH_JETBOX_WRITE_STATE = LS_SERVICE_PREFIX + "JetboxWriteState";
    const SWARM_SYNC_BACKOFF_BASE_MS = 1000;
    const SWARM_SYNC_BACKOFF_MAX_MS = 60_000;
    let capturedLsEndpoint = null;
    let lastSwarmCustomModelsSig = "";
    let swarmSyncInFlight = false;
    let swarmSyncQueuedState = null;
    let swarmSyncFailCount = 0;
    let swarmSyncNextAllowedAt = 0;
    let swarmSyncLastFailedSig = "";
    let swarmSyncRetryTimer = null;
    let swarmSyncLastEndpointKey = "";
    let cachedPersonaState = null;
    let cachedProvidersState = __initialProvidersState;
    function isModEnabled(id) { return id === "personaMod" ? __personaModEnabled : true; }
    ${humanizeFn}
    ${getCatFn}
    ${getProvLabelFn}
    ${chosenBaseFn}
    ${baseLabelFn}
    ${buildFn}
    ${headersFn}
    ${fallbackEpFn}
    ${syncFn}
    ({
      setEndpoint: (ep) => { capturedLsEndpoint = ep; },
      setCachedPersonaState: (st) => { cachedPersonaState = st; },
      setCachedProvidersState: (st) => { cachedProvidersState = st; },
      getBackoffState: () => ({
        failCount: swarmSyncFailCount,
        nextAllowedAt: swarmSyncNextAllowedAt,
        hasRetryTimer: Boolean(swarmSyncRetryTimer),
      }),
      buildSwarmPersonaCustomModels,
      extractLsRequestHeaders,
      resolveFallbackLsEndpoint,
      syncSwarmPersonaCustomModels,
    });
  `;
  const FakeDate = class extends Date {
    static now() {
      return fakeNow;
    }
  };
  const ctx = vm.createContext({
    Headers,
    Date: FakeDate,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    window: windowObj,
    origFetch: fetchImpl,
    __personaModEnabled: personaModEnabled,
    __initialProvidersState: providersState,
  });
  const api = vm.runInContext(code, ctx);
  api.advanceTime = async (ms) => {
    fakeNow += ms;
    const due = [];
    for (const [id, entry] of scheduledTimers.entries()) {
      if (entry.runAt <= fakeNow) {
        scheduledTimers.delete(id);
        due.push(entry.fn);
      }
    }
    for (const fn of due) {
      fn();
    }
    await new Promise((r) => setImmediate(r));
  };
  api.pendingTimerCount = () => scheduledTimers.size;
  return api;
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
  assert.equal(headers["x-antigravity-csrf-token"], "csrf-test-123");
  assert.equal(headers["connect-protocol-version"], "1");
  assert.equal(headers["content-type"], "application/json");
  assert.equal(headers["x-unrelated"], undefined);

  // Default Connect protocol header even when omitted in intercepted call.
  const defaultHeaders = harness.extractLsRequestHeaders(null, {
    headers: { "X-Antigravity-Csrf-Token": "agy-csrf-999" },
  });
  assert.equal(defaultHeaders["connect-protocol-version"], "1");
  assert.equal(defaultHeaders["x-codeium-csrf-token"], "agy-csrf-999");
  assert.equal(defaultHeaders["x-antigravity-csrf-token"], "agy-csrf-999");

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
  assert.equal(calls[0].init.credentials, "same-origin");
  assert.equal(calls[0].init.headers["x-codeium-csrf-token"], "csrf-test-123");
  assert.equal(calls[0].init.headers["x-antigravity-csrf-token"], "csrf-test-123");
  const syncedKeys = Object.keys(calls[0].body.appState.customModelsConfig.customModels).sort();
  for (const expectedKey of [
    "persona:kali-beta@minimax:MiniMax-M4",
    "persona:kali-epsilon@minimax:MiniMax-M4",
    "persona:kali-gamma@minimax:MiniMax-M4",
    "persona:raw@minimax:MiniMax-M4",
    "persona:raw@minimax:DeepSeek-Flash",
  ]) {
    assert.ok(syncedKeys.includes(expectedKey), `missing synced key ${expectedKey}`);
  }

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

test("syncSwarmPersonaCustomModels applies exponential backoff on failure and resets on recovery or endpoint change", async () => {
  let attempt = 0;
  let shouldSucceed = false;
  const harness = createSwarmSyncHarness({
    fetchImpl: async () => {
      attempt += 1;
      if (!shouldSucceed) {
        return { ok: false, status: 503 };
      }
      return { ok: true, status: 200 };
    },
  });

  const ep1 = {
    origin: "http://127.0.0.1:43210",
    headers: { "content-type": "application/json", "x-codeium-csrf-token": "csrf-a" },
  };
  harness.setEndpoint(ep1);

  const state = {
    personas: [{ id: "kali-beta", name: "Kali Beta", context_window: 262144, max_output: 65536, vision: true }],
    catalog: personaMod.MINIMAX_BUILTIN_CATALOG,
    personaBaseModels: {},
  };

  // First failure triggers 1000ms backoff.
  assert.equal(await harness.syncSwarmPersonaCustomModels(state), false);
  assert.equal(attempt, 1);
  assert.equal(harness.getBackoffState().failCount, 1);

  // Repeated calls during backoff must NOT spam JetboxWriteState; they coalesce into one scheduled retry.
  assert.equal(await harness.syncSwarmPersonaCustomModels(state), false);
  assert.equal(await harness.syncSwarmPersonaCustomModels(state), false);
  assert.equal(attempt, 1);
  assert.equal(harness.pendingTimerCount(), 1);

  // Advancing 1000ms fires the single coalesced retry (still failing -> 2000ms backoff).
  await harness.advanceTime(1000);
  assert.equal(attempt, 2);
  assert.equal(harness.getBackoffState().failCount, 2);

  // Endpoint header rotation resets backoff immediately and allows recovery.
  shouldSucceed = true;
  harness.setEndpoint({
    origin: "http://127.0.0.1:43210",
    headers: { "content-type": "application/json", "x-codeium-csrf-token": "csrf-b" },
  });
  assert.equal(await harness.syncSwarmPersonaCustomModels(state), true);
  assert.equal(attempt, 3);
  assert.equal(harness.getBackoffState().failCount, 0);

  // Unchanged payload after recovery is a no-op.
  assert.equal(await harness.syncSwarmPersonaCustomModels(state), true);
  assert.equal(attempt, 3);
});

test("live.js and live.css hot-path, flyout, auth-overlay, and sticker stability guards", () => {
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");

  // Kali base-model flyout is protected by pointer guard and ignored by MutationObserver.
  assert.ok(LIVE_SRC.includes("[data-agy-kali-base-flyout]"));
  assert.ok(LIVE_SRC.includes('flyEl.setAttribute("data-agy-kali-flyout", "1")'));

  // maskSettingsDialogIdentity must not return early on settings-sidebar.
  const maskFn = extractFunctionSource(LIVE_SRC, "maskSettingsDialogIdentity");
  assert.ok(!maskFn.includes("scanSettingsNavInRoots"), "maskSettingsDialogIdentity should not call scanSettingsNavInRoots");

  // onThreadUrlChange skips duplicate URL keys and avoids synchronous full-doc sticker scans.
  assert.ok(LIVE_SRC.includes("let lastThreadUrlKey ="));
  assert.ok(!LIVE_SRC.includes("pendingStickerScan = true;\n    scanStickers();"));

  // suppressIntrusivePopups cleans up stale nonblocking-auth attributes and skips already-hidden overlays.
  assert.ok(LIVE_SRC.includes('document.querySelectorAll(\'[data-agy-nonblocking-auth="1"]\')'));

  // live.css defines agy-pulse-dot and layers effort flyouts above [role="menu"].
  assert.ok(liveCss.includes("@keyframes agy-pulse-dot"));
  assert.ok(liveCss.includes("z-index: 2147482100 !important;"));
  assert.ok(liveCss.includes("z-index: 2147482200 !important;"));

  // Sub-model flyouts use generous max-content width with viewport-safe clamping so labels never clip.
  assert.ok(liveCss.includes(".agy-effort-flyout[data-agy-kali-base-flyout]"));
  assert.ok(liveCss.includes("width: max-content !important;"));
  assert.ok(liveCss.includes("min-width: min(252px, calc(100vw - 24px)) !important;"));
  assert.ok(liveCss.includes("max-width: min(380px, calc(100vw - 24px)) !important;"));

  // positionEffortFlyout flips left cleanly using unscaled offsetWidth for wide sub-model flyouts.
  const posFn = extractFunctionSource(LIVE_SRC, "positionEffortFlyout");
  const posCtx = vm.createContext({ window: { innerWidth: 1000, innerHeight: 700 } });
  const positionEffortFlyout = vm.runInContext(`(${posFn})`, posCtx);
  const flyEl = {
    offsetWidth: 320,
    offsetHeight: 220,
    dataset: {},
    style: {},
    hasAttribute: (k) => k === "data-agy-kali-base-flyout",
    getBoundingClientRect: () => ({ width: 304, height: 220 }),
  };
  const rowEl = { getBoundingClientRect: () => ({ left: 680, right: 920, top: 200, bottom: 230 }) };
  const popEl = { getBoundingClientRect: () => ({ left: 670, right: 930, top: 120, bottom: 420 }) };
  positionEffortFlyout(flyEl, rowEl, popEl);
  assert.equal(flyEl.dataset.side, "left");
  assert.equal(flyEl.style.left, "346px");

  // View Usage popout CSS sets generous max-height and vertical scroll.
  assert.ok(liveCss.includes('[data-testid="model-quota-panel"]'));
  assert.ok(liveCss.includes("max-height: min(88vh, 840px) !important;"));
  assert.ok(liveCss.includes("--radix-popover-content-available-height: min(88vh, 840px) !important;"));
  assert.ok(liveCss.includes("overflow-y: auto !important;"));

  // Plan column uses neutral muted styling without per-plan rainbow color overrides.
  assert.ok(!liveCss.includes('.agy-acct-plan[data-plan="ultra"]'));
  assert.ok(!liveCss.includes('.agy-acct-plan[data-plan="claude"]'));
  assert.ok(!liveCss.includes('.agy-acct-plan[data-plan="minimax"]'));

  // Welcome greeting masking runs on every runDomPass without waiting for shouldWalk.
  assert.ok(LIVE_SRC.includes("maskNativeGreetings(shouldWalk);"));
  assert.ok(LIVE_SRC.includes("[data-modal-shell]"));
});

test("buildSwarmPersonaCustomModels registers raw provider models with accurate capabilities and limits", async () => {
  const calls = [];
  const providersState = {
    chatgpt: {
      connected: true,
      accounts: [{ id: "cg-1", inPool: true }],
      models: [
        {
          id: "gpt-6.3-astra",
          label: "GPT-6.3 Astra",
          contextWindow: 128000,
          maxOutputTokens: 32768,
          configurableThinkingEffort: true,
          thinkingEfforts: ["standard", "extended"],
          supportsToolCalls: false,
          supportsImages: false,
        },
        {
          id: "gpt-6-luna",
          label: "GPT-6 Luna",
          contextWindow: 128000,
          maxOutputTokens: 16384,
          configurableThinkingEffort: false,
          thinkingEfforts: [],
        },
      ],
    },
    claude: {
      connected: true,
      accounts: [{ id: "cl-1", inPool: true }],
      catalog: [{ id: "claude-opus-4-6", label: "Claude Opus 4.6", contextWindow: 200000, maxOutputTokens: 64000 }],
    },
    aistudio: {
      connected: true,
      accounts: [{ id: "ai-1", inPool: true }],
      catalog: [{ id: "gemini-2.5-pro", label: "Gemini 2.5 Pro", contextWindow: 1048576, maxOutputTokens: 65536 }],
    },
    opencode: {
      connected: false,
      freeModelsEnabled: true,
      accounts: [],
      catalog: [
        { id: "big-pickle", label: "Big Pickle", isFree: true, contextWindow: 200000, maxOutputTokens: 32768 },
        { id: "paid-only", label: "Paid Only", isFree: false },
      ],
    },
  };

  const harness = createSwarmSyncHarness({
    fetchImpl: async (url, init) => {
      calls.push({ url, init, body: JSON.parse(init.body) });
      return { ok: true, status: 200 };
    },
    windowObj: {
      location: { origin: "http://127.0.0.1:43210" },
      __APP_CONFIG__: { csrfToken: "fallback-csrf-1" },
    },
    providersState,
  });

  const map = harness.buildSwarmPersonaCustomModels({ personas: [], catalog: [] }, providersState);
  assert.ok(map["persona:raw@chatgpt:gpt-6.3-astra"]);
  assert.equal(map["persona:raw@chatgpt:gpt-6.3-astra"].modelId, undefined);
  assert.equal(map["persona:raw@chatgpt:gpt-6.3-astra"].modelFeatures.supportsToolCalls, false);
  assert.equal(map["persona:raw@chatgpt:gpt-6.3-astra"].modelFeatures.supportsImages, false);
  assert.equal(map["persona:raw@chatgpt:gpt-6.3-astra"].modelFeatures.supportsThinking, true);
  assert.equal(map["persona:raw@chatgpt:gpt-6.3-astra"].modelFeatures.supportsAdaptiveThinking, true);
  assert.equal(map["persona:raw@chatgpt:gpt-6.3-astra"].modelFeatures.supportsRawThinking, false);

  assert.equal(map["persona:raw@chatgpt:gpt-6-luna"].modelFeatures.supportsThinking, false);
  assert.equal(map["persona:raw@chatgpt:gpt-6-luna"].modelFeatures.supportsToolCalls, false);
  assert.equal(map["persona:raw@chatgpt:gpt-6-luna"].modelFeatures.supportsImages, false);

  assert.equal(map["persona:raw@claude:claude-opus-4-6"].maxTokens, 200000);
  assert.equal(map["persona:raw@claude:claude-opus-4-6"].modelFeatures.supportsToolCalls, true);
  assert.equal(map["persona:raw@claude:claude-opus-4-6"].modelFeatures.supportsImages, true);
  assert.equal(map["persona:raw@claude:claude-opus-4-6"].modelFeatures.supportsRawThinking, true);

  assert.equal(map["persona:raw@aistudio:gemini-2.5-pro"].maxTokens, 1048576);
  assert.equal(map["persona:raw@aistudio:gemini-2.5-pro"].modelFeatures.supportsThinking, true);

  assert.ok(map["persona:raw@opencode:big-pickle"], "free OpenCode model should register when freeModelsEnabled");
  assert.equal(map["persona:raw@opencode:paid-only"], undefined, "paid OpenCode model should not register without account");

  // Freebuff enabled models and personas backed by freebuff register for swarm fan-out.
  const fbProvidersState = {
    ...providersState,
    freebuff: {
      connected: true,
      accounts: [{ id: "fb-1", inPool: true }],
      models: [
        {
          id: "m-ds-fast",
          key: "m-ds-fast",
          displayName: "DeepSeek V4.1 Flash Fast",
          multimodal: false,
          reasoningEffort: "high",
          efforts: ["low", "medium", "high"],
        },
      ],
    },
  };
  const fbPersonaState = {
    personas: [{ id: "kali-neon", name: "Kali Neon", reasoning: true, tool_use: true, vision: false }],
    personaBaseModels: { "kali-neon": "freebuff:m-ds-fast" },
    catalog: [],
  };
  const fbMap = harness.buildSwarmPersonaCustomModels(fbPersonaState, fbProvidersState);
  assert.ok(fbMap["persona:raw@freebuff:m-ds-fast"]);
  assert.equal(fbMap["persona:raw@freebuff:m-ds-fast"].displayName, "DeepSeek V4.1 Flash Fast");
  assert.equal(fbMap["persona:raw@freebuff:m-ds-fast"].modelFeatures.supportsToolCalls, true);
  assert.equal(fbMap["persona:raw@freebuff:m-ds-fast"].modelFeatures.supportsAdaptiveThinking, true);
  assert.ok(fbMap["persona:kali-neon@freebuff:m-ds-fast"]);

  // Sync works via same-origin fallback endpoint even when personas list is empty.
  assert.equal(await harness.syncSwarmPersonaCustomModels({ personas: [], catalog: [] }, providersState), true);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].init.headers["x-antigravity-csrf-token"], "fallback-csrf-1");
});

test("repositionUsagePopup flies upward when bottom space is insufficient and clamps to viewport", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const ctx = vm.createContext({
    window: { innerWidth: 1000, innerHeight: 700 },
    document: { body: {}, documentElement: {}, querySelector: () => null },
  });
  const repositionUsagePopup = vm.runInContext(`(() => { ${findFn}\n ${posFn}\n return repositionUsagePopup; })()`, ctx);

  const container = {
    style: { position: "fixed" },
    dataset: {},
    parentElement: null,
    getBoundingClientRect: () => ({ left: 820, top: 620, width: 320, height: 420 }),
  };
  const panel = {
    style: {},
    dataset: {},
    parentElement: container,
    scrollHeight: 420,
    offsetHeight: 420,
    offsetWidth: 320,
    closest: () => container,
    getBoundingClientRect: () => ({ left: 820, top: 620, width: 320, height: 420 }),
  };
  const trigger = {
    getBoundingClientRect: () => ({ left: 820, right: 960, top: 610, bottom: 642, width: 140, height: 32 }),
  };

  const res = repositionUsagePopup(panel, trigger);
  assert.equal(res.side, "top");
  assert.equal(container.dataset.side, "top");
  assert.ok(res.top >= 12, `expected top >= 12, got ${res.top}`);
  assert.ok(res.top + 420 <= 610, `expected panel above trigger top 610, got ${res.top}`);
  assert.equal(res.left, 1000 - 320 - 12);
  assert.equal(panel.style.overflowY, "auto");
  assert.ok(res.maxHeight <= Math.round(700 * 0.88));
});

test("resolvePersonaDisplayInfo humanizes raw/persona IDs before providers load and getAvailableThinkingLevels drives ChatGPT efforts", () => {
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getProvLabelFn = extractFunctionSource(LIVE_SRC, "getProviderModelLabel");
  const baseLabelFn = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");
  const isAdaptiveFn = extractFunctionSource(LIVE_SRC, "isMinimaxAdaptiveOnlyModel");
  const provThinkFn = extractFunctionSource(LIVE_SRC, "getProviderModelThinkingLevels");
  const availThinkFn = extractFunctionSource(LIVE_SRC, "getAvailableThinkingLevels");
  const activeThinkFn = extractFunctionSource(LIVE_SRC, "getActiveThinkingLevel");
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolvePersonaDisplayInfo");
  const claudeTierFn = extractFunctionSource(LIVE_SRC, "formatClaudeTierLabel");

  const ctx = vm.createContext({
    MINIMAX_LOGO_SVG: "<svg-mm/>",
    MINIMAX_LOGO_DATA_URI: "mm-uri",
    KALI_LOGO_SVG: "<svg-kali/>",
    KALI_LOGO_DATA_URI: "kali-uri",
    CLAUDE_LOGO_SVG: "<svg-claude/>",
    CLAUDE_LOGO_DATA_URI: "claude-uri",
    AISTUDIO_LOGO_SVG: "<svg-ais/>",
    GEMINI_LOGO_SVG: "<svg-gem/>",
    GEMINI_LOGO_DATA_URI: "data:image/svg+xml,<svg-gem/>",
    AISTUDIO_LOGO_DATA_URI: "ais-uri",
    OPENAI_LOGO_SVG: "<svg-cg/>",
    OPENAI_LOGO_DATA_URI: "cg-uri",
    OPENCODE_LOGO_SVG: "<svg-oc/>",
    OPENCODE_LOGO_DATA_URI: "oc-uri",
  });
  const api = vm.runInContext(
    `(() => {
      let cachedProvidersState = null;
      const THINKING_LEVEL_LABELS = { off: "Off", light: "Light", low: "Low", standard: "Standard", medium: "Medium", extended: "Extended", high: "High", heavy: "Heavy", max: "Max" };
      const THINKING_LEVEL_ORDER = ["off", "light", "low", "standard", "medium", "extended", "high", "heavy", "max"];
      ${humanizeFn}
      ${getCatFn}
      ${getProvLabelFn}
      ${baseLabelFn}
      ${isAdaptiveFn}
      ${provThinkFn}
      ${availThinkFn}
      ${activeThinkFn}
      ${resolveFn}
      ${claudeTierFn}
      return {
        setProviders: (p) => { cachedProvidersState = p; },
        resolvePersonaDisplayInfo,
        getAvailableThinkingLevels,
        formatClaudeTierLabel,
      };
    })()`,
    ctx
  );

  // Before cachedProvidersState loads: raw IDs and persona: prefixes still humanize and pick the right provider icon.
  const cgInfo = api.resolvePersonaDisplayInfo(null, "persona:raw@chatgpt:gpt-6.3-astra");
  assert.equal(cgInfo.kind, "chatgpt");
  assert.equal(cgInfo.logoSvg, "<svg-cg/>");
  assert.equal(cgInfo.baseLabel, "GPT-6.3 Astra");

  const clInfo = api.resolvePersonaDisplayInfo(null, "raw@claude:claude-opus-4-6");
  assert.equal(clInfo.kind, "claude");
  assert.equal(clInfo.logoSvg, "<svg-claude/>");
  assert.equal(clInfo.baseLabel, "Claude Opus 4.6");

  const kaliCgInfo = api.resolvePersonaDisplayInfo(null, "persona:kali-beta@chatgpt:gpt-6.3-astra");
  assert.equal(kaliCgInfo.kind, "kali");
  assert.equal(kaliCgInfo.logoSvg, "<svg-kali/>");
  assert.equal(kaliCgInfo.label, "Kali Beta GPT-6.3 Astra");

  // Live ChatGPT models drive effort flyout options.
  api.setProviders({
    chatgpt: {
      models: [
        { id: "gpt-6.3-astra", configurableThinkingEffort: true, thinkingEfforts: ["light", "standard", "extended", "heavy"] },
        { id: "gpt-6-luna", configurableThinkingEffort: false, thinkingEfforts: ["standard"] },
      ],
    },
  });
  assert.deepEqual(
    Array.from(api.getAvailableThinkingLevels(null, "raw@chatgpt:gpt-6.3-astra")),
    ["light", "standard", "extended", "heavy"]
  );
  assert.deepEqual(Array.from(api.getAvailableThinkingLevels(null, "raw@chatgpt:gpt-6-luna")), []);

  // Claude tier formatting hides email and produces platform/tier primary label.
  assert.equal(api.formatClaudeTierLabel({ plan: "max", email: "user@example.com" }), "Claude Max");
  assert.equal(api.formatClaudeTierLabel({ tier: "Claude Pro", email: "user@example.com" }), "Claude Pro");
  assert.equal(api.formatClaudeTierLabel({ authMode: "api-key" }), "Claude API");
});

test("repositionUsagePopup offsets fixed containing block, anchors to trigger over off-screen container, and settles in 2 rAF frames", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const rafQueue = [];
  const transformedAncestor = {
    parentElement: null,
    getBoundingClientRect: () => ({ left: 100, top: 50, width: 800, height: 600 }),
  };
  const bodyEl = {};
  const docEl = {};
  transformedAncestor.parentElement = bodyEl;

  const ctx = vm.createContext({
    window: {
      innerWidth: 1000,
      innerHeight: 700,
      getComputedStyle: (el) => {
        if (el === transformedAncestor) {
          return { transform: "translate3d(0px, 0px, 0px)", filter: "none", perspective: "none", contain: "none" };
        }
        return { transform: "none", filter: "none", perspective: "none", contain: "none" };
      },
    },
    document: { body: bodyEl, documentElement: docEl, querySelector: () => null },
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
  });
  const repositionUsagePopup = vm.runInContext(`(() => { ${findFn}\n ${posFn}\n return repositionUsagePopup; })()`, ctx);

  const recordedProps = new Map();
  const makeStyle = () => ({
    setProperty(prop, value, priority) {
      recordedProps.set(prop, { value, priority });
      const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this[camel] = value;
    },
  });

  const container = {
    style: makeStyle(),
    dataset: {},
    parentElement: transformedAncestor,
    // Floating-UI placed container way off-screen horizontally.
    getBoundingClientRect: () => ({ left: -2400, top: 620, width: 320, height: 300 }),
  };
  const panel = {
    style: makeStyle(),
    dataset: {},
    isConnected: true,
    parentElement: container,
    scrollHeight: 300,
    offsetHeight: 300,
    offsetWidth: 320,
    closest: () => container,
    getBoundingClientRect: () => ({ left: -2400, top: 620, width: 320, height: 300 }),
  };
  const trigger = {
    getBoundingClientRect: () => ({ left: 260, right: 400, top: 120, bottom: 152, width: 140, height: 32 }),
  };

  const res = repositionUsagePopup(panel, trigger);
  assert.equal(res.side, "bottom");
  // Anchored to trigger.left (260), NOT off-screen containerRect.left (-2400).
  assert.equal(res.left, 260);
  assert.equal(res.top, 158);
  // Offset by transformedAncestor's rect (left: 100, top: 50).
  assert.equal(res.styleLeft, 160);
  assert.equal(res.styleTop, 108);
  assert.deepEqual(recordedProps.get("position"), { value: "fixed", priority: "important" });
  assert.deepEqual(recordedProps.get("transform"), { value: "none", priority: "important" });
  assert.deepEqual(recordedProps.get("bottom"), { value: "auto", priority: "important" });
  assert.deepEqual(recordedProps.get("right"), { value: "auto", priority: "important" });
  assert.deepEqual(recordedProps.get("top"), { value: "108px", priority: "important" });
  assert.deepEqual(recordedProps.get("left"), { value: "160px", priority: "important" });

  // 2-frame rAF settle re-clamp runs twice and stops.
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(rafQueue.length, 1);
  rafQueue.shift()();
  assert.equal(rafQueue.length, 0);
});

test("live.js and live.css wire System Prompts line-by-line override UI and high-contrast styles", () => {
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");

  assert.ok(LIVE_SRC.includes('personaApiFetch("/_agy/system-prompts")'));
  assert.ok(LIVE_SRC.includes('personaApiFetch("/_agy/system-prompts", {'));
  for (const provider of ["gemini", "claude", "minimax", "kali"]) {
    assert.ok(LIVE_SRC.includes(`id: "${provider}"`), `missing provider tab ${provider}`);
  }
  for (const action of ["setLine", "disableLine", "resetLine", "appendLine", "removeAppended", "resetProvider", "resetAll"]) {
    assert.ok(LIVE_SRC.includes(`action: "${action}"`), `missing POST action ${action}`);
  }
  assert.ok(LIVE_SRC.includes("Auto-sync built-in defaults"));
  assert.ok(LIVE_SRC.includes("Reset Provider to Default"));
  assert.ok(!LIVE_SRC.includes("wrap.appendChild(buildSystemPromptsCard())"), "system prompt editor must not mount under Mods");
  assert.ok(LIVE_SRC.includes("panel.appendChild(buildSystemPromptsCard())"));

  assert.ok(liveCss.includes(".agy-card.agy-sysprompt-card"));
  assert.ok(liveCss.includes(".agy-sysprompt-input::placeholder"));
  assert.ok(liveCss.includes("opacity: 1;"));
  assert.ok(liveCss.includes('.agy-sysprompt-pill[data-status="modified"]'));
  assert.ok(liveCss.includes('.agy-sysprompt-pill[data-status="disabled"]'));
  assert.ok(liveCss.includes('.agy-sysprompt-pill[data-status="appended"]'));
});

test("resolvePersonaDisplayInfo reports default thinking effort next to MiniMax and Kali model names", () => {
  const adaptiveFn = extractFunctionSource(LIVE_SRC, "isMinimaxAdaptiveOnlyModel");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getProvLabelFn = extractFunctionSource(LIVE_SRC, "getProviderModelLabel");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const chosenBaseFn = extractFunctionSource(LIVE_SRC, "getPersonaChosenBase");
  const baseLabelFn = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");
  const provLevelsFn = extractFunctionSource(LIVE_SRC, "getProviderModelThinkingLevels");
  const availLevelsFn = extractFunctionSource(LIVE_SRC, "getAvailableThinkingLevels");
  const activeLevelFn = extractFunctionSource(LIVE_SRC, "getActiveThinkingLevel");
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolvePersonaDisplayInfo");

  const ctx = vm.createContext({
    cachedProvidersState: null,
    MINIMAX_LOGO_SVG: "",
    MINIMAX_LOGO_DATA_URI: "",
    CLAUDE_LOGO_SVG: "",
    CLAUDE_LOGO_DATA_URI: "",
    AISTUDIO_LOGO_SVG: "",
    GEMINI_LOGO_SVG: "",
    GEMINI_LOGO_DATA_URI: "",
    AISTUDIO_LOGO_DATA_URI: "",
    OPENAI_LOGO_SVG: "",
    OPENAI_LOGO_DATA_URI: "",
    OPENCODE_LOGO_SVG: "",
    OPENCODE_LOGO_DATA_URI: "",
    KALI_LOGO_SVG: "",
    KALI_LOGO_DATA_URI: "",
  });
  const resolvePersonaDisplayInfo = vm.runInContext(
    `
    const THINKING_LEVEL_LABELS = {
      off: "Off",
      light: "Light",
      low: "Low",
      standard: "Standard",
      medium: "Medium",
      extended: "Extended",
      high: "High",
      heavy: "Heavy",
      max: "Max",
    };
    const THINKING_LEVEL_ORDER = ["off", "light", "low", "standard", "medium", "extended", "high", "heavy", "max"];
    ${adaptiveFn}
    ${getCatFn}
    ${getProvLabelFn}
    ${humanizeFn}
    ${chosenBaseFn}
    ${baseLabelFn}
    ${provLevelsFn}
    ${availLevelsFn}
    ${activeLevelFn}
    ${resolveFn}
    resolvePersonaDisplayInfo;
    `,
    ctx,
  );

  const state = {
    thinkingLevel: "",
    personas: [{ id: "kali-beta", name: "Kali Beta", levels: ["low", "medium", "high", "max"] }],
    catalog: personaMod.MINIMAX_BUILTIN_CATALOG,
  };

  const mm = resolvePersonaDisplayInfo(state, "raw@minimax:MiniMax-M3.1-Flash");
  assert.equal(mm.effortLabel, "Medium");
  assert.equal(mm.label, "MiniMax M3.1 Flash Medium");

  const kali = resolvePersonaDisplayInfo(state, "kali-beta@minimax:MiniMax-M3.1-Flash");
  assert.ok(kali.label.includes("Medium"), `expected Medium in "${kali.label}"`);
  assert.ok(kali.effortLabel.includes("Medium"), `expected Medium in "${kali.effortLabel}"`);
});

test("resolveStickerProxyUrl maps numeric IDs, sticker:// URIs, and file_44861*.gif filenames", () => {
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolveStickerProxyUrl");
  const defaultCtx = vm.createContext({ window: {} });
  const resolveDefault = vm.runInContext(`(${resolveFn})`, defaultCtx);

  assert.equal(resolveDefault(2), "http://127.0.0.1:29413/_agy/stickers/2");
  assert.equal(resolveDefault("0"), "http://127.0.0.1:29413/_agy/stickers/0");
  assert.equal(resolveDefault("26"), "http://127.0.0.1:29413/_agy/stickers/26");
  assert.equal(resolveDefault("sticker://2"), "http://127.0.0.1:29413/_agy/stickers/2");
  assert.equal(resolveDefault("file_4486136.gif"), "http://127.0.0.1:29413/_agy/stickers/file_4486136.gif");
  assert.equal(
    resolveDefault("/home/dev/.gemini/antigravity/brain/conv/file_4486136.gif"),
    "http://127.0.0.1:29413/_agy/stickers/file_4486136.gif"
  );

  const customCtx = vm.createContext({
    window: { __agyPersonaProxyBase: "http://127.0.0.1:31999/" },
  });
  const resolveCustom = vm.runInContext(`(${resolveFn})`, customCtx);
  assert.equal(resolveCustom("sticker://2"), "http://127.0.0.1:31999/_agy/stickers/2");
  assert.equal(resolveCustom("file_4486136.gif"), "http://127.0.0.1:31999/_agy/stickers/file_4486136.gif");
});

test("inline [sticker:2] replacement helper, sticker://2 recognition, and error fallback work cleanly", () => {
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolveStickerProxyUrl");
  const isStickerFn = extractFunctionSource(LIVE_SRC, "isStickerImg");
  const fallbackTargetFn = extractFunctionSource(LIVE_SRC, "resolveStickerFallbackTarget");
  const styleFn = extractFunctionSource(LIVE_SRC, "styleSticker");
  const skipFn = extractFunctionSource(LIVE_SRC, "shouldSkipStickerTextParent");
  const replaceFn = extractFunctionSource(LIVE_SRC, "replaceStickerTokensInTextNode");

  function makeFakeImg(attrs = {}) {
    const map = new Map(Object.entries(attrs));
    const listeners = new Map();
    return {
      nodeType: 1,
      tagName: "IMG",
      dataset: {},
      style: {},
      draggable: true,
      parentElement: null,
      nextElementSibling: null,
      getAttribute(k) {
        return map.has(k) ? map.get(k) : null;
      },
      setAttribute(k, v) {
        map.set(k, String(v));
      },
      hasAttribute(k) {
        return map.has(k);
      },
      removeAttribute(k) {
        map.delete(k);
      },
      addEventListener(type, fn) {
        listeners.set(type, fn);
      },
      dispatchError() {
        const fn = listeners.get("error");
        if (fn) fn();
      },
    };
  }

  const fakeDoc = {
    createDocumentFragment() {
      const nodes = [];
      return {
        nodeType: 11,
        childNodes: nodes,
        appendChild(n) {
          nodes.push(n);
          return n;
        },
      };
    },
    createTextNode(val) {
      return { nodeType: 3, nodeValue: String(val) };
    },
    createElement(tag) {
      if (String(tag).toLowerCase() === "img") return makeFakeImg();
      return { nodeType: 1, tagName: String(tag).toUpperCase() };
    },
  };

  const ctx = vm.createContext({
    window: {},
    document: fakeDoc,
    HTMLElement: class HTMLElement {},
    MENU_ID: "agy-account-menu",
    ACCOUNTS_VIEW_ID: "agy-settings-accounts-view",
    MODS_VIEW_ID: "agy-settings-mods-view",
  });
  const api = vm.runInContext(
    `(() => {
      const stickerStyledParent = new WeakMap();
      function hideStickerCaptionsIn() {}
      function markStickerWrap() {}
      function isStickerCaptionText() { return false; }
      ${resolveFn}
      ${isStickerFn}
      ${fallbackTargetFn}
      ${styleFn}
      ${skipFn}
      ${LIVE_SRC.slice(LIVE_SRC.indexOf("  const STICKER_COUNT = 27;"), LIVE_SRC.indexOf("  function replaceStickerTokensInTextNode"))}
      ${replaceFn}
      return { isStickerImg, styleSticker, replaceStickerTokensInTextNode };
    })()`,
    ctx
  );

  // sticker://2 is recognized and rewritten immediately by styleSticker.
  const uriImg = makeFakeImg({ src: "sticker://2" });
  assert.equal(api.isStickerImg(uriImg), true);
  api.styleSticker(uriImg);
  assert.equal(uriImg.getAttribute("src"), "http://127.0.0.1:29413/_agy/stickers/2");
  assert.equal(uriImg.getAttribute("alt"), "Sticker 2");
  assert.equal(uriImg.getAttribute("data-agy-sticker"), "1");
  assert.equal(uriImg.dataset.agyStickerFallback, "1");

  // Uncopied artifact file_4486136.gif rewrites to proxy URL on error.
  const brokenImg = makeFakeImg({
    src: "file:///home/dev/.gemini/antigravity/brain/conv/file_4486136.gif",
    alt: "Sticker 5",
  });
  assert.equal(api.isStickerImg(brokenImg), true);
  api.styleSticker(brokenImg);
  brokenImg.dispatchError();
  assert.equal(brokenImg.getAttribute("src"), "http://127.0.0.1:29413/_agy/stickers/file_4486136.gif");

  // Inline [sticker:2] text node replacement produces an instant sticker img.
  let replacedNodes = null;
  const paragraph = {
    nodeType: 1,
    tagName: "P",
    className: "",
    textContent: "hello  world",
    style: {},
    parentElement: null,
    getAttribute: () => null,
    querySelectorAll: () => [],
    closest: () => null,
    replaceChild(frag) {
      replacedNodes = frag.childNodes;
      for (const child of frag.childNodes) {
        child.parentElement = paragraph;
      }
    },
  };
  const textNode = {
    nodeType: 3,
    nodeValue: "hello [sticker:2] world",
    parentElement: paragraph,
    ownerDocument: fakeDoc,
  };
  assert.equal(api.replaceStickerTokensInTextNode(textNode), 1);
  assert.equal(replacedNodes.length, 3);
  assert.equal(replacedNodes[0].nodeValue, "hello ");
  assert.equal(replacedNodes[1].tagName, "IMG");
  assert.equal(replacedNodes[1].getAttribute("data-agy-sticker"), "1");
  assert.equal(replacedNodes[1].getAttribute("src"), "http://127.0.0.1:29413/_agy/stickers/2");
  assert.equal(replacedNodes[1].getAttribute("alt"), "Sticker 2");
  assert.equal(replacedNodes[1].getAttribute("draggable"), "false");
  assert.equal(replacedNodes[2].nodeValue, " world");

  // Code blocks are skipped.
  const codeEl = {
    nodeType: 1,
    tagName: "CODE",
    closest: () => codeEl,
    replaceChild() {
      throw new Error("should not replace inside <code>");
    },
  };
  assert.equal(
    api.replaceStickerTokensInTextNode({
      nodeType: 3,
      nodeValue: "[sticker:2]",
      parentElement: codeEl,
      ownerDocument: fakeDoc,
    }),
    0
  );
});

test("live.css stacks sidecar links vertically and enforces crisp input/placeholder contrast", () => {
  const liveCss = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");

  const johnBookBlock = liveCss.match(/a\[href\^="sidecar:\/\/john-book"\]\s*\{[^}]+\}/);
  assert.ok(johnBookBlock, "expected a[href^=\"sidecar://john-book\"] rule");
  assert.ok(johnBookBlock[0].includes("display: flex;"), "john-book link must use display: flex");
  assert.ok(johnBookBlock[0].includes("width: fit-content;"), "john-book link must use width: fit-content");
  assert.ok(johnBookBlock[0].includes("margin: 4px 0;"), "john-book link must use margin: 4px 0");

  const swarmBlock = liveCss.match(/a\[href\^="sidecar:\/\/swarm"\]\s*\{[^}]+\}/);
  assert.ok(swarmBlock, "expected a[href^=\"sidecar://swarm\"] rule");
  assert.ok(swarmBlock[0].includes("display: flex;"), "swarm link must use display: flex");
  assert.ok(swarmBlock[0].includes("width: fit-content;"), "swarm link must use width: fit-content");
  assert.ok(swarmBlock[0].includes("margin: 4px 0;"), "swarm link must use margin: 4px 0");

  assert.ok(liveCss.includes(".agy-input::placeholder"));
  assert.ok(liveCss.includes(".agy-select::placeholder"));
  assert.ok(liveCss.includes(".surface-composer-card textarea::placeholder"));
  assert.ok(liveCss.includes("color: color-mix(in srgb, var(--agy-theme-fg, #f8fafc) 78%, transparent);"));
  assert.ok(liveCss.includes("html.agy-theme-light .agy-input::placeholder"));
  const quotaPanelBlock = liveCss.match(/\[data-testid="model-quota-panel"\]\s*\{[^}]+\}/);
  assert.ok(quotaPanelBlock, 'expected [data-testid="model-quota-panel"] rule');
  assert.ok(!liveCss.includes("min-width: min(440px, calc(100vw - 24px)) !important;"));
  assert.ok(!quotaPanelBlock[0].includes("scrollbar-gutter: stable;"));
  assert.ok(liveCss.includes("overflow-x: visible !important;"));
  assert.ok(liveCss.includes('[data-testid="model-quota-panel"] svg'));
  assert.ok(liveCss.includes('[data-testid="model-quota-panel"] [class*="max-h-"]'));
});

test("repositionUsagePopup flies out beside the View Usage row inside the model picker menu", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const ctx = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => null },
    document: { body: {}, documentElement: {}, querySelector: () => null },
    requestAnimationFrame: null,
  });
  const repositionUsagePopup = vm.runInContext(
    `
    ${findFn}
    ${posFn}
    repositionUsagePopup;
    `,
    ctx
  );

  const menuEl = {
    getBoundingClientRect: () => ({ left: 80, right: 360, top: 200, bottom: 720, width: 280, height: 520 }),
  };
  const container = {
    style: {},
    dataset: {},
    parentElement: null,
    getBoundingClientRect: () => ({ left: 80, top: 100, width: 320, height: 420 }),
  };
  const panel = {
    style: {},
    dataset: {},
    isConnected: true,
    parentElement: container,
    scrollHeight: 420,
    offsetHeight: 420,
    offsetWidth: 320,
    closest: () => container,
    getBoundingClientRect: () => ({ left: 80, top: 100, width: 320, height: 420 }),
  };
  const trigger = {
    getAttribute: (k) => (k === "data-testid" ? "model-selector-view-usage" : null),
    closest: (sel) => (sel.includes('[role="menu"]') ? menuEl : null),
    getBoundingClientRect: () => ({ left: 88, right: 352, top: 680, bottom: 710, width: 264, height: 30 }),
  };

  const res = repositionUsagePopup(panel, trigger);
  assert.equal(res.side, "right");
  assert.equal(res.left, 366);
  assert.equal(res.top, 290);
  assert.equal(res.top + 420, 710);
});

test("repositionUsagePopup uses rendered height over scrollHeight and finds text-matched View Usage button", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const menuEl = {
    getBoundingClientRect: () => ({ left: 80, right: 360, top: 200, bottom: 720, width: 280, height: 520 }),
  };
  const viewUsageTextBtn = {
    textContent: "View Usage",
    getAttribute: () => null,
    closest: (sel) => (sel.includes('[role="menu"]') ? menuEl : null),
    getBoundingClientRect: () => ({ left: 88, right: 352, top: 680, bottom: 710, width: 264, height: 30 }),
  };
  menuEl.querySelectorAll = () => [viewUsageTextBtn];
  menuEl.contains = () => false;

  const ctx = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => null },
    document: {
      body: {},
      documentElement: {},
      querySelector: () => null,
      querySelectorAll: () => [menuEl],
    },
    requestAnimationFrame: null,
  });
  const repositionUsagePopup = vm.runInContext(
    `
    ${findFn}
    ${posFn}
    repositionUsagePopup;
    `,
    ctx
  );

  const container = {
    style: {},
    dataset: {},
    parentElement: null,
    getBoundingClientRect: () => ({ left: 80, top: 100, width: 320, height: 320 }),
  };
  const panel = {
    style: {},
    dataset: {},
    isConnected: true,
    parentElement: container,
    // scrollHeight (620) is much larger than rendered height (320).
    scrollHeight: 620,
    offsetHeight: 320,
    offsetWidth: 320,
    contains: () => false,
    closest: () => container,
    getBoundingClientRect: () => ({ left: 80, top: 100, width: 320, height: 320 }),
  };

  const res = repositionUsagePopup(panel, null);
  assert.equal(res.side, "right");
  assert.equal(res.left, 366);
  // Bottom-aligned using rendered 320px (710 - 320 = 390), NOT scrollHeight 620px (90).
  assert.equal(res.top, 390);
});

test("repositionUsagePopup stays on the side in narrow viewports and sets data-side on intermediate wrappers", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const menuEl = {
    getBoundingClientRect: () => ({ left: 260, right: 560, top: 200, bottom: 720, width: 300, height: 520 }),
  };
  const viewUsageRow = {
    textContent: "View Usage",
    children: [],
    getAttribute: () => null,
    closest: (sel) => (sel.includes('[data-slot="popover-content"]') ? menuEl : null),
    getBoundingClientRect: () => ({ left: 268, right: 552, top: 680, bottom: 710, width: 284, height: 30 }),
  };
  menuEl.querySelectorAll = () => [viewUsageRow];
  menuEl.contains = () => false;

  const ctx = vm.createContext({
    window: { innerWidth: 900, innerHeight: 800, getComputedStyle: () => null },
    document: {
      body: {},
      documentElement: {},
      querySelector: () => null,
      querySelectorAll: () => [menuEl],
    },
    requestAnimationFrame: null,
  });
  const repositionUsagePopup = vm.runInContext(
    `
    ${findFn}
    ${posFn}
    repositionUsagePopup;
    `,
    ctx
  );

  const attrs = new Map();
  const makeNode = (extra = {}) => ({
    style: {},
    dataset: {},
    setAttribute: (k, v) => attrs.set(k, v),
    ...extra,
  });
  const container = makeNode({
    parentElement: null,
    getBoundingClientRect: () => ({ left: 200, top: 100, width: 440, height: 320 }),
  });
  const midAttrs = new Map();
  const midWrapper = {
    style: {},
    dataset: {},
    parentElement: container,
    setAttribute: (k, v) => midAttrs.set(k, v),
  };
  const panel = makeNode({
    isConnected: true,
    parentElement: midWrapper,
    scrollHeight: 320,
    offsetHeight: 320,
    offsetWidth: 440,
    contains: () => false,
    closest: () => container,
    getBoundingClientRect: () => ({ left: 200, top: 100, width: 440, height: 320 }),
  });

  const res = repositionUsagePopup(panel, null);
  assert.notEqual(res.side, "bottom");
  assert.ok(res.side === "right" || res.side === "left", `expected side flyout, got ${res.side}`);
  assert.ok(res.left >= 12 && res.left <= 900 - 440 - 12, `left out of clamp bounds: ${res.left}`);
  assert.equal(midWrapper.dataset.side, res.side);
  assert.equal(midAttrs.get("data-side"), res.side);
  assert.equal(container.dataset.side, res.side);
  assert.equal(attrs.get("data-side"), res.side);
});

test("enhanceOpenUsagePopup renders all MiniMax accounts including paused (inPool: false)", () => {
  const fnSrc = extractFunctionSource(LIVE_SRC, "enhanceOpenUsagePopup");
  assert.ok(
    !fnSrc.includes("cachedPersonaState.accounts.filter((a) => a && a.inPool !== false)"),
    "enhanceOpenUsagePopup must not drop paused MiniMax accounts"
  );
  assert.ok(fnSrc.includes('pausedLabel: "Paused"'));
  assert.ok(fnSrc.includes("personaStateCacheByConv") || LIVE_SRC.includes("for (const entry of personaStateCacheByConv.values())"));
});

test("refreshStickerProxyUrls rewrites stale 29413 sticker imgs onto discovered localCloudCodePort", () => {
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolveStickerProxyUrl");
  const fallbackFn = extractFunctionSource(LIVE_SRC, "resolveStickerFallbackTarget");
  const refreshFn = extractFunctionSource(LIVE_SRC, "refreshStickerProxyUrls");
  const img = {
    attrs: { src: "http://127.0.0.1:29413/_agy/stickers/2", alt: "Sticker 2", "data-agy-sticker": "1" },
    getAttribute(k) {
      return this.attrs[k] || "";
    },
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    },
  };
  const ctx = vm.createContext({
    window: {},
    latestStatus: { localCloudCodePort: 33335 },
    lastWorkingPersonaProxyBase: "",
    document: {
      querySelectorAll: () => [img],
    },
  });
  const { refreshStickerProxyUrls, resolveStickerFallbackTarget } = vm.runInContext(
    `${resolveFn}\n${fallbackFn}\n${refreshFn}\n({ refreshStickerProxyUrls, resolveStickerFallbackTarget });`,
    ctx
  );
  assert.equal(resolveStickerFallbackTarget(img.attrs.src, img.attrs.alt), "2");
  const updated = refreshStickerProxyUrls();
  assert.equal(updated, 1);
  assert.equal(img.attrs.src, "http://127.0.0.1:33335/_agy/stickers/2");
  // Once rewritten to the active port, fallback returns "" to avoid looping.
  assert.equal(resolveStickerFallbackTarget(img.attrs.src, img.attrs.alt), "");
  assert.equal(refreshStickerProxyUrls(), 0);
});

test("resolveStickerCdnUrl maps numeric IDs, sticker URIs, and proxy URLs to GitHub Release GIFs", () => {
  const cdnFn = extractFunctionSource(LIVE_SRC, "resolveStickerCdnUrl");
  const ctx = vm.createContext({});
  const arrMatch = LIVE_SRC.match(/const STICKER_ID_TO_GIF = \[[\s\S]*?\];/);
  assert.ok(arrMatch, "STICKER_ID_TO_GIF must exist in live.js");
  const resolveStickerCdnUrl = vm.runInContext(
    `const STICKER_RELEASE_BASE = "https://github.com/Fracital/agentic-patches/releases/download/stickers-v1";\n${arrMatch[0]}\n${cdnFn}\nresolveStickerCdnUrl;`,
    ctx
  );
  const expected = "https://github.com/Fracital/agentic-patches/releases/download/stickers-v1/file_4486159.gif";
  assert.equal(resolveStickerCdnUrl("24"), expected);
  assert.equal(resolveStickerCdnUrl("sticker://24"), expected);
  assert.equal(resolveStickerCdnUrl("Sticker 24"), expected);
  assert.equal(resolveStickerCdnUrl("http://127.0.0.1:36219/_agy/stickers/24"), expected);
  assert.equal(resolveStickerCdnUrl("http://127.0.0.1:36219/_agy/stickers/file_4486159.gif"), expected);
});
