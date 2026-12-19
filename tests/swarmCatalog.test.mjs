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
  assert.ok(liveCss.includes("min-width: 252px !important;"));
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
  assert.ok(liveCss.includes("max-height: min(76vh, 680px) !important;"));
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
  assert.ok(res.maxHeight <= Math.round(700 * 0.76));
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
