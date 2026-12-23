import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");

function extractFunctionSource(src, name) {
  const asyncMarker = `async function ${name}(`;
  const syncMarker = `function ${name}(`;
  let start = src.indexOf(asyncMarker);
  if (start < 0) start = src.indexOf(syncMarker);
  assert.ok(start >= 0, `Could not find ${syncMarker} in live.js`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "`") inTemplate = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

function createFakeTriggerDom(initialLabel = "Gemini Neon") {
  const writes = {
    textNodeValue: [],
    ariaLabel: [],
    dataset: [],
    styleDisplay: [],
  };

  let _nodeValue = initialLabel;
  const textNode = {
    nodeType: 3,
    parentElement: null,
    get nodeValue() {
      return _nodeValue;
    },
    set nodeValue(v) {
      writes.textNodeValue.push(v);
      _nodeValue = v;
    },
  };

  const rawDataset = {};
  const dataset = new Proxy(rawDataset, {
    set(target, prop, value) {
      writes.dataset.push([String(prop), value]);
      target[prop] = value;
      return true;
    },
    deleteProperty(target, prop) {
      writes.dataset.push([`delete:${String(prop)}`, undefined]);
      delete target[prop];
      return true;
    },
  });

  const attrs = new Map([
    ["data-testid", "model-selector-trigger"],
    ["aria-label", initialLabel],
  ]);

  const labelEl = {
    tagName: "SPAN",
    dataset: {},
    style: {},
    children: [],
    parentNode: null,
    getAttribute(k) {
      return k === "data-testid" ? "model-selector-trigger-label" : null;
    },
    setAttribute() {},
    querySelectorAll() {
      return [];
    },
    querySelector() {
      return null;
    },
    contains() {
      return false;
    },
  };

  const modelBtn = {
    tagName: "BUTTON",
    isConnected: true,
    dataset,
    style: {},
    get textContent() {
      return _nodeValue;
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    setAttribute(k, v) {
      if (k === "aria-label") writes.ariaLabel.push(v);
      attrs.set(k, String(v));
    },
    removeAttribute(k) {
      if (k === "aria-label") writes.ariaLabel.push(null);
      attrs.delete(k);
    },
    querySelector(sel) {
      if (sel.includes("model-selector-trigger-label")) return labelEl;
      return null;
    },
    querySelectorAll() {
      return [];
    },
  };

  let mounted = true;
  const document = {
    querySelector(sel) {
      if (!mounted) return null;
      if (sel.includes("model-selector-trigger")) return modelBtn;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createTreeWalker(root) {
      let idx = 0;
      const nodes = root === labelEl || root === modelBtn ? [textNode] : [];
      return {
        nextNode() {
          return idx < nodes.length ? nodes[idx++] : null;
        },
      };
    },
  };

  return {
    document,
    modelBtn,
    textNode,
    writes,
    setMounted(v) {
      mounted = Boolean(v);
      modelBtn.isConnected = mounted;
    },
    getLabel() {
      return _nodeValue;
    },
  };
}

function createHarness({ apiFetchImpl, initialConvId = "11111111-1111-4111-8111-111111111111", initialLabel = "Gemini Neon" } = {}) {
  const dom = createFakeTriggerDom(initialLabel);
  const refreshPersonaSrc = extractFunctionSource(LIVE_SRC, "refreshPersonaStateCache");
  const refreshProvidersSrc = extractFunctionSource(LIVE_SRC, "refreshProvidersStateCache");
  const mergeMinimaxSrc = extractFunctionSource(LIVE_SRC, "mergeMinimaxAccountState");
  const savePatchSrc = extractFunctionSource(LIVE_SRC, "savePersonaConfigPatch");
  const syncTriggerSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");
  const overlaySrc = extractFunctionSource(LIVE_SRC, "overlayHostPersonaConfig");
  const findTextSrc = extractFunctionSource(LIVE_SRC, "findFirstTextNode");

  let activeConvId = initialConvId;
  const ctx = vm.createContext({
    document: dom.document,
    window: { agyAccountBridge: null },
    NodeFilter: { SHOW_TEXT: 4 },
    Date,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    encodeURIComponent,
    personaApiFetch: apiFetchImpl || (async () => ({})),
    getActiveConversationId: () => activeConvId,
    isModEnabled: () => true,
    orchestratorModelRolesPatch: { syncSwarmPersonaCustomModels: () => {} },
    enhanceOpenModelDropdown: () => {},
    THINKING_LEVEL_LABELS: {},
    getActiveThinkingLevel: () => "",
    resolvePersonaDisplayInfo: (_state, activeId) => {
      const id = String(activeId || "").trim();
      if (!id) return null;
      const map = {
        "raw@minimax:MiniMax-M4": { label: "MiniMax M4", baseLabel: "MiniMax M4", effortLabel: "", kind: "minimax", logoSvg: "", logoDataUri: "" },
        "raw@claude:claude-sonnet-4-6": { label: "Claude Sonnet 4.6", baseLabel: "Claude Sonnet 4.6", effortLabel: "", kind: "claude", logoSvg: "", logoDataUri: "" },
        "raw@chatgpt:gpt-6.3-astra": { label: "GPT-6.3 Astra", baseLabel: "GPT-6.3 Astra", effortLabel: "", kind: "chatgpt", logoSvg: "", logoDataUri: "" },
      };
      return map[id] || { label: id, baseLabel: id, effortLabel: "", kind: "minimax", logoSvg: "", logoDataUri: "" };
    },
    resolveModelFamily: () => "",
    getFamilyLogoAssets: () => null,
    GEMINI_LOGO_DATA_URI: "",
    AISTUDIO_LOGO_DATA_URI: "",
  });

  const api = vm.runInContext(
    `(() => {
      let cachedPersonaState = null;
      let cachedProvidersState = null;
      let latestConfig = null;
      let lastActiveConversationId = ${JSON.stringify(initialConvId)};
      let personaMutationSeq = 0;
      let personaStateFetchGen = 0;
      let providersStateFetchGen = 0;
      let providersStateAppliedGen = 0;
      let composerTriggerWriteGen = 0;
      let personaStatePromise = null;
      let personaStateInFlightConvId = null;
      let cachedNativeGeminiIconSrc = "";
      let preloadedNativeGeminiImg = null;
      const personaStateCacheByConv = new Map();
      function getCachedPersonaStateForConv(convId) {
        const entry = personaStateCacheByConv.get(String(convId || "").trim().toLowerCase());
        return entry ? entry.state : null;
      }
      function setCachedPersonaStateForConv(convId, st) {
        if (!st || typeof st !== "object") return;
        personaStateCacheByConv.set(String(convId || "").trim().toLowerCase(), { state: st, at: Date.now() });
      }
      ${findTextSrc}
      ${overlaySrc}
      ${mergeMinimaxSrc}
      ${refreshProvidersSrc}
      ${refreshPersonaSrc}
      ${savePatchSrc}
      ${syncTriggerSrc}
      return {
        refreshPersonaStateCache,
        refreshProvidersStateCache,
        mergeMinimaxAccountState,
        savePersonaConfigPatch,
        syncComposerModelTriggerLabel,
        setCachedPersonaStateForConv,
        getCachedPersonaState: () => cachedPersonaState,
        setCachedPersonaState: (v) => { cachedPersonaState = v; },
        getCachedProvidersState: () => cachedProvidersState,
        setCachedProvidersState: (v) => { cachedProvidersState = v; },
        getWriteGen: () => composerTriggerWriteGen,
      };
    })()`,
    ctx
  );

  return {
    dom,
    api,
    setActiveConvId(id) {
      activeConvId = id;
    },
  };
}

test("out-of-order refreshPersonaStateCache responses do not overwrite newer state or label", async () => {
  const pending = [];
  const { dom, api } = createHarness({
    apiFetchImpl: (apiPath) =>
      new Promise((resolve) => {
        pending.push({ apiPath, resolve });
      }),
  });

  const convId = "11111111-1111-4111-8111-111111111111";
  const req1 = api.refreshPersonaStateCache(convId);
  const req2 = api.refreshPersonaStateCache(convId);
  assert.equal(pending.length, 2);

  // Newer response (req2) resolves FIRST with Claude Sonnet 4.6
  pending[1].resolve({
    conversationId: convId,
    activeVariantId: "raw@claude:claude-sonnet-4-6",
    thinkingLevel: "",
    threadUpdatedAtMs: 2000,
    threadVariants: { [convId]: { activeVariantId: "raw@claude:claude-sonnet-4-6", thinkingLevel: "", updatedAtMs: 2000 } },
  });
  await req2;
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");

  // Older response (req1) resolves SECOND with stale MiniMax M4; must be dropped.
  pending[0].resolve({
    conversationId: convId,
    activeVariantId: "raw@minimax:MiniMax-M4",
    thinkingLevel: "",
    threadUpdatedAtMs: 1000,
    threadVariants: { [convId]: { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 1000 } },
  });
  await req1;
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");
  assert.equal(api.getCachedPersonaState().activeVariantId, "raw@claude:claude-sonnet-4-6");
});

test("out-of-order syncComposerModelTriggerLabel generation calls are ignored", () => {
  const { dom, api } = createHarness();
  api.setCachedPersonaState({
    conversationId: "11111111-1111-4111-8111-111111111111",
    activeVariantId: "raw@claude:claude-sonnet-4-6",
  });
  api.syncComposerModelTriggerLabel({ generation: 5 });
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");

  // Attempt to write a stale state with an older generation (generation: 4)
  api.setCachedPersonaState({
    conversationId: "11111111-1111-4111-8111-111111111111",
    activeVariantId: "raw@minimax:MiniMax-M4",
  });
  api.syncComposerModelTriggerLabel({ generation: 4 });
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");
});

test("identical labels do not trigger extra DOM writes on repeated sync ticks", () => {
  const { dom, api } = createHarness();
  api.setCachedPersonaState({
    conversationId: "11111111-1111-4111-8111-111111111111",
    activeVariantId: "raw@claude:claude-sonnet-4-6",
  });

  api.syncComposerModelTriggerLabel();
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");
  const textWritesAfterFirst = dom.writes.textNodeValue.length;
  const ariaWritesAfterFirst = dom.writes.ariaLabel.length;
  const datasetWritesAfterFirst = dom.writes.dataset.length;

  // Simulate 5 poll ticks with identical state
  for (let i = 0; i < 5; i += 1) {
    api.syncComposerModelTriggerLabel();
  }

  assert.equal(dom.writes.textNodeValue.length, textWritesAfterFirst, "no extra textNode writes on identical label");
  assert.equal(dom.writes.ariaLabel.length, ariaWritesAfterFirst, "no extra aria-label writes on identical label");
  assert.equal(dom.writes.dataset.length, datasetWritesAfterFirst, "no extra dataset writes on identical label");
});

test("label never transiently becomes empty during refresh or transient unmount", async () => {
  const convId = "11111111-1111-4111-8111-111111111111";
  let resolveFetch;
  const { dom, api, setActiveConvId } = createHarness({
    initialConvId: convId,
    apiFetchImpl: () =>
      new Promise((resolve) => {
        resolveFetch = resolve;
      }),
  });

  // Seed an older cached state for the same conversation, then update active state to Claude
  api.setCachedPersonaStateForConv(convId, {
    conversationId: convId,
    activeVariantId: "raw@minimax:MiniMax-M4",
  });
  api.setCachedPersonaState({
    conversationId: convId,
    activeVariantId: "raw@claude:claude-sonnet-4-6",
  });
  api.syncComposerModelTriggerLabel();
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");

  // Trigger a background refresh on the same conversation; must NOT flash stale MiniMax M4 or "".
  const refreshP = api.refreshPersonaStateCache(convId);
  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");

  // Simulate transient composer unmount where modelBtn is missing and getActiveConversationId() returns ""
  dom.setMounted(false);
  setActiveConvId("");
  api.syncComposerModelTriggerLabel();
  assert.equal(api.getCachedPersonaState().activeVariantId, "raw@claude:claude-sonnet-4-6");

  // Remount composer and resolve refresh
  dom.setMounted(true);
  setActiveConvId(convId);
  resolveFetch({
    conversationId: convId,
    activeVariantId: "raw@claude:claude-sonnet-4-6",
    thinkingLevel: "",
    threadUpdatedAtMs: 3000,
    threadVariants: { [convId]: { activeVariantId: "raw@claude:claude-sonnet-4-6", thinkingLevel: "", updatedAtMs: 3000 } },
  });
  await refreshP;

  assert.equal(dom.getLabel(), "Claude Sonnet 4.6");
  for (const written of dom.writes.textNodeValue) {
    assert.ok(String(written || "").trim().length > 0, `label must never transiently become empty, got ${JSON.stringify(written)}`);
  }
});

test("user-selected model survives provider-state poll tick and minimax account mutation", async () => {
  const convId = "11111111-1111-4111-8111-111111111111";
  const pendingProviders = [];
  const { dom, api } = createHarness({
    initialConvId: convId,
    apiFetchImpl: (apiPath, opts) => {
      if (apiPath === "/_agy/providers/state") {
        return new Promise((resolve) => {
          pendingProviders.push(resolve);
        });
      }
      if (apiPath === "/_agy/persona/config" && opts?.method === "POST") {
        return Promise.resolve({
          conversationId: convId,
          activeVariantId: opts.body.activeVariantId,
          thinkingLevel: opts.body.thinkingLevel || "",
          threadUpdatedAtMs: 4000,
          threadVariants: {
            [convId]: { activeVariantId: opts.body.activeVariantId, thinkingLevel: opts.body.thinkingLevel || "", updatedAtMs: 4000 },
          },
        });
      }
      return Promise.resolve({});
    },
  });

  api.setCachedPersonaState({
    conversationId: convId,
    activeVariantId: "raw@minimax:MiniMax-M4",
    accounts: [{ id: "acc-1", inPool: true }],
  });
  api.setCachedProvidersState({
    claude: { connected: true, catalog: [{ id: "claude-sonnet-4-6", label: "Claude Sonnet 4.6" }] },
  });

  // Start an earlier provider-state poll tick
  const provPoll1 = api.refreshProvidersStateCache();
  // User selects GPT-6.3 Astra
  await api.savePersonaConfigPatch({ activeVariantId: "raw@chatgpt:gpt-6.3-astra" });
  assert.equal(dom.getLabel(), "GPT-6.3 Astra");

  // Start a newer provider-state poll tick and resolve it first, then resolve older poll with malformed null
  const provPoll2 = api.refreshProvidersStateCache();
  pendingProviders[1]({
    chatgpt: { connected: true, catalog: [{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra" }] },
  });
  await provPoll2;
  pendingProviders[0](null);
  await provPoll1;

  assert.ok(api.getCachedProvidersState()?.chatgpt?.connected, "stale provider poll must not overwrite newer providers state");
  assert.equal(dom.getLabel(), "GPT-6.3 Astra");

  // MiniMax account action returning conversationId:"" / activeVariantId:"" must not clobber user's selected model
  api.mergeMinimaxAccountState({
    conversationId: "",
    activeVariantId: "",
    accounts: [{ id: "acc-1", inPool: false }],
    activeAccountId: "acc-1",
  });
  api.syncComposerModelTriggerLabel();
  assert.equal(api.getCachedPersonaState().activeVariantId, "raw@chatgpt:gpt-6.3-astra");
  assert.equal(dom.getLabel(), "GPT-6.3 Astra");
});
