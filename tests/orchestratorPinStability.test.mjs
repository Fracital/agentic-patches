import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const require = createRequire(import.meta.url);
const personaMod = require(path.join(REPO_ROOT, "patches/antigravity/personaMod.js"));
const accountProxy = require(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"));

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

function createPinUiHarness({ initialConvId = "", initialLabel = "Orchestrator Gemini Neon", orchPinned = true, personaApiFetchImpl = null } = {}) {
  let activeConvId = initialConvId;
  let nodeValue = initialLabel;
  let connected = true;
  const attrs = new Map([
    ["data-testid", "model-selector-trigger"],
    ["data-model-label", initialLabel],
    ["aria-label", initialLabel],
  ]);
  const textNode = {
    nodeType: 3,
    parentElement: null,
    get nodeValue() {
      return nodeValue;
    },
    set nodeValue(v) {
      nodeValue = v;
    },
  };
  const labelEl = {
    tagName: "SPAN",
    dataset: {},
    style: {},
    children: [],
    childNodes: [textNode],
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
    get isConnected() {
      return connected;
    },
    dataset: orchPinned ? { agyOrchPinned: "1" } : {},
    style: {},
    get textContent() {
      return nodeValue;
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    querySelector(sel) {
      if (sel === '[data-testid="model-selector-trigger-label"]') return labelEl;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    contains(el) {
      return el === labelEl || el === textNode;
    },
  };
  labelEl.parentNode = modelBtn;
  textNode.parentElement = labelEl;

  const findTextSrc = extractFunctionSource(LIVE_SRC, "findFirstTextNode");
  const getPinSrc = extractFunctionSource(LIVE_SRC, "getPinnedOrchestratorVariant");
  const setPinSrc = extractFunctionSource(LIVE_SRC, "setPinnedOrchestratorVariant");
  const clearPinSrc = extractFunctionSource(LIVE_SRC, "clearPinnedOrchestratorVariant");
  const overlaySrc = extractFunctionSource(LIVE_SRC, "overlayHostPersonaConfig");
  const refreshPersonaSrc = extractFunctionSource(LIVE_SRC, "refreshPersonaStateCache");
  const savePatchSrc = extractFunctionSource(LIVE_SRC, "savePersonaConfigPatch");
  const syncTriggerSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");

  const ctx = vm.createContext({
    document: {
      querySelector(sel) {
        if (sel === 'button[data-testid="model-selector-trigger"]') return connected ? modelBtn : null;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      createTreeWalker(root) {
        let done = false;
        return {
          nextNode() {
            if (done) return null;
            done = true;
            return root === labelEl || root === modelBtn ? textNode : null;
          },
        };
      },
      createElement() {
        return { style: {}, dataset: {}, setAttribute() {}, getAttribute() { return null; } };
      },
    },
    NodeFilter: { SHOW_TEXT: 4 },
    window: {},
    Date,
    Math,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    encodeURIComponent,
    personaApiFetch: personaApiFetchImpl || (async () => ({})),
    getActiveConversationId: () => activeConvId,
    getCachedModelSelectorTrigger: () => modelBtn,
    isModEnabled: () => true,
    orchestratorModelRolesPatch: { syncSwarmPersonaCustomModels: () => {} },
    enhanceOpenModelDropdown: () => {},
    resolvePersonaDisplayInfo: (_state, activeId) => {
      const id = String(activeId || "").trim();
      if (!id) return null;
      const map = {
        "raw@minimax:MiniMax-M4": { label: "MiniMax M4", baseLabel: "MiniMax M4", effortLabel: "", kind: "minimax", logoSvg: "", logoDataUri: "" },
        "orchestrator@minimax:MiniMax-M4": { label: "Orchestrator (MiniMax M4)", baseLabel: "MiniMax M4", effortLabel: "", kind: "minimax", logoSvg: "", logoDataUri: "" },
        "raw@claude:claude-sonnet-4-6": { label: "Claude Sonnet 4.6", baseLabel: "Claude Sonnet 4.6", effortLabel: "", kind: "claude", logoSvg: "", logoDataUri: "" },
        "kali-neon@minimax:MiniMax-M4": { label: "Kali Neon", baseLabel: "Kali Neon", effortLabel: "", kind: "kali", logoSvg: "", logoDataUri: "" },
      };
      return map[id] || { label: id, baseLabel: id, effortLabel: "", kind: "minimax", logoSvg: "", logoDataUri: "" };
    },
    resolveModelFamily: () => "",
    getFamilyLogoAssets: () => null,
    GEMINI_LOGO_DATA_URI: "",
    AISTUDIO_LOGO_DATA_URI: "",
    getActiveThinkingLevel: () => "",
    THINKING_LEVEL_LABELS: {},
  });

  const api = vm.runInContext(
    `(() => {
      let cachedPersonaState = null;
      let latestConfig = null;
      let lastActiveConversationId = ${JSON.stringify(initialConvId)};
      let personaMutationSeq = 0;
      let personaStateFetchGen = 0;
      let composerTriggerWriteGen = 0;
      let personaStatePromise = null;
      let personaStateInFlightConvId = null;
      let cachedNativeGeminiIconSrc = "";
      let preloadedNativeGeminiImg = null;
      const personaStateCacheByConv = new Map();
      const pinnedOrchestratorVariantByConv = new Map();
      function getCachedPersonaStateForConv(convId) {
        const entry = personaStateCacheByConv.get(String(convId || "").trim().toLowerCase());
        return entry ? entry.state : null;
      }
      function setCachedPersonaStateForConv(convId, st) {
        if (!st || typeof st !== "object") return;
        personaStateCacheByConv.set(String(convId || "").trim().toLowerCase(), { state: st, at: Date.now() });
      }
      ${findTextSrc}
      ${getPinSrc}
      ${setPinSrc}
      ${clearPinSrc}
      ${overlaySrc}
      ${refreshPersonaSrc}
      ${savePatchSrc}
      ${syncTriggerSrc}
      return {
        getPinnedOrchestratorVariant,
        setPinnedOrchestratorVariant,
        clearPinnedOrchestratorVariant,
        overlayHostPersonaConfig,
        refreshPersonaStateCache,
        savePersonaConfigPatch,
        syncComposerModelTriggerLabel,
        setCachedPersonaState: (v) => { cachedPersonaState = v; },
        getCachedPersonaState: () => cachedPersonaState,
        setLatestConfig: (v) => { latestConfig = v; },
      };
    })()`,
    ctx
  );

  return {
    api,
    getLabel: () => nodeValue,
    setActiveConvId: (id) => {
      activeConvId = id;
    },
    setConnected: (val) => {
      connected = Boolean(val);
    },
    getDataset: () => modelBtn.dataset,
  };
}

test("quota-exhaustion fallback changes only child dispatch model and preserves parent orchestrator pin", () => {
  personaMod.resetSubagentQuotaCooldowns();
  const convId = "aaaaaaaa-1111-4111-8111-111111111111";
  const mgr = new accountProxy.AccountProxyManager({
    configPath: "/tmp/nonexistent-agy-test-cfg.json",
    statePath: "/tmp/nonexistent-agy-test-state.json",
  });
  mgr.setPinnedOrchestratorModel(convId, "raw@minimax:MiniMax-M4", "high");

  const reqObj = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "Run task" }] },
        {
          role: "model",
          parts: [
            {
              functionCall: {
                id: "call_child_1",
                name: "invoke_subagent",
                args: {
                  TypeName: "self",
                  Role: "Child Worker",
                  Model: "Gemini Neon (Medium)",
                  Prompt: "Check logs",
                },
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              functionResponse: {
                id: "call_child_1",
                name: "invoke_subagent",
                response: { conversationId: "bbbbbbbb-2222-4222-8222-222222222222" },
              },
            },
          ],
        },
        {
          role: "user",
          parts: [
            {
              text: '<SYSTEM_MESSAGE>\n[Message] timestamp=2026-12-22T22:00:00Z sender=system priority=HIGH content=The subagent Child Worker (self) with id "bbbbbbbb..." encountered an error and has either stopped or failed to start execution: RESOURCE_EXHAUSTED (code 429): Individual quota reached. Resets in 1h0m0s.\n</SYSTEM_MESSAGE>',
            },
          ],
        },
      ],
    },
  };

  const repl = personaMod.buildAutoQuotaFallbackCall(reqObj, {
    nowMs: Date.now(),
    parentModel: "gemini-pro-orchestrator-neon",
    orchestratorFallbackMap: accountProxy.ORCHESTRATOR_FALLBACK_MODEL_MAP,
  });

  assert.ok(repl && repl.calls.length === 1, "expected child subagent fallback call");
  assert.equal(repl.calls[0].name, "invoke_subagent");
  assert.notEqual(repl.calls[0].args.Model, "Gemini Neon (Medium)");

  // Parent orchestrator pin must survive fallback untouched.
  const settingsAfter = mgr.getPersonaSettings(convId);
  assert.equal(settingsAfter.orchestratorVariantId, "raw@minimax:MiniMax-M4");
  assert.equal(settingsAfter.orchestratorThinkingLevel, "high");
  assert.equal(mgr.getPinnedOrchestratorModel(convId)?.activeVariantId, "raw@minimax:MiniMax-M4");
});

test("missing or empty persona state never resets trigger to default and restores pinned orchestrator", () => {
  const convId = "cccccccc-3333-4333-8333-333333333333";
  const { api, getLabel } = createPinUiHarness({
    initialConvId: convId,
    initialLabel: "Orchestrator MiniMax M4",
  });

  // Unknown pin + null cachedPersonaState: trigger must remain unchanged.
  api.syncComposerModelTriggerLabel();
  assert.equal(getLabel(), "Orchestrator MiniMax M4");

  // With a pinned orchestrator model, even if cachedPersonaState is null or empty, pin is preserved.
  api.setPinnedOrchestratorVariant(convId, "raw@minimax:MiniMax-M4", "");
  api.syncComposerModelTriggerLabel();
  assert.equal(getLabel(), "Orchestrator MiniMax M4");

  // Empty overlay response without a newer tombstone must not clear the pin.
  const overlaid = api.overlayHostPersonaConfig(
    { conversationId: convId, activeVariantId: "", orchestratorVariantId: "", threadUpdatedAtMs: 0, threadVariants: {}, orchestratorThreadVariants: {} },
    convId,
    { personaMod: { threadVariants: {}, orchestratorThreadVariants: {} } }
  );
  assert.equal(overlaid.orchestratorVariantId, "raw@minimax:MiniMax-M4");
});

test("conversation switching preserves per-conversation orchestrator pin and survives transient empty convId", async () => {
  const convA = "dddddddd-4444-4444-8444-444444444444";
  const convB = "eeeeeeee-5555-4555-8555-555555555555";
  const { api, getLabel, setActiveConvId } = createPinUiHarness({
    initialConvId: convA,
    initialLabel: "Orchestrator Gemini Neon",
  });

  api.setCachedPersonaState({
    conversationId: convA,
    activeVariantId: "raw@minimax:MiniMax-M4",
    threadVariants: {
      [convA]: { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "", updatedAtMs: 1000 },
      [convB]: { activeVariantId: "raw@claude:claude-sonnet-4-6", thinkingLevel: "", updatedAtMs: 1000 },
    },
  });
  api.setPinnedOrchestratorVariant(convA, "raw@minimax:MiniMax-M4", "");
  api.setPinnedOrchestratorVariant(convB, "raw@claude:claude-sonnet-4-6", "");

  api.syncComposerModelTriggerLabel();
  assert.equal(getLabel(), "Orchestrator MiniMax M4");

  // Switch to convB
  setActiveConvId(convB);
  api.syncComposerModelTriggerLabel();
  assert.equal(getLabel(), "Orchestrator Claude Sonnet 4.6");

  // Switch back to convA even if threadVariants is temporarily missing from cachedPersonaState
  api.setCachedPersonaState({
    conversationId: convB,
    activeVariantId: "raw@claude:claude-sonnet-4-6",
    threadVariants: {},
  });
  setActiveConvId(convA);
  api.syncComposerModelTriggerLabel();
  assert.equal(getLabel(), "Orchestrator MiniMax M4");
});

test("onNativeModelOptionClick ignores non-model-selector menuitem clicks so unrelated UI clicks never clear orchestrator pin", () => {
  assert.match(
    LIVE_SRC,
    /const matchedTestId = String\(matched\.getAttribute\?\.\("data-testid"\) \|\| ""\);\s*const isModelSelectorTestId =\s*matchedTestId\.startsWith\("model-selector-"\) \|\| matchedTestId\.startsWith\("orchestrator-picker-"\);/,
    "onNativeModelOptionClick must scope clears to model-selector/orchestrator-picker elements"
  );
  assert.match(
    LIVE_SRC,
    /clearPinnedOrchestratorVariant\(curConvId\)/,
    "explicit native model option click must clear per-conversation orchestrator pin"
  );
});

test("selecting Kali Neon on a new chat promotes pendingNewThreadVariant onto the new conversation UUID instead of reverting to Gemini Neon", async () => {
  const newConvId = "11111111-2222-4333-8444-555555555555";
  const savedCalls = [];
  const { api, getLabel, setActiveConvId } = createPinUiHarness({
    initialConvId: "",
    initialLabel: "Gemini Neon",
    orchPinned: false,
    personaApiFetchImpl: async (url, opts) => {
      if (opts?.method === "POST") {
        savedCalls.push(opts.body);
        return {
          conversationId: opts.body.conversationId || "",
          activeVariantId: opts.body.activeVariantId || "",
          thinkingLevel: opts.body.thinkingLevel || "",
          threadVariants: {},
          orchestratorThreadVariants: {},
        };
      }
      return {
        conversationId: newConvId,
        activeVariantId: "",
        thinkingLevel: "",
        threadVariants: {},
        orchestratorThreadVariants: {},
      };
    },
  });

  api.setCachedPersonaState({
    conversationId: "",
    activeVariantId: "",
    thinkingLevel: "",
    threadVariants: {},
    orchestratorThreadVariants: {},
  });
  api.setLatestConfig({
    personaMod: {
      threadVariants: {},
      orchestratorThreadVariants: {},
    },
  });

  await api.savePersonaConfigPatch({
    scope: "direct",
    activeVariantId: "kali-neon@minimax:MiniMax-M4",
    thinkingLevel: "",
  });

  assert.equal(
    api.getCachedPersonaState().pendingNewThreadVariant?.activeVariantId,
    "kali-neon@minimax:MiniMax-M4",
    "savePersonaConfigPatch must populate pendingNewThreadVariant optimistically on new chat"
  );
  assert.equal(getLabel(), "Kali Neon");

  setActiveConvId(newConvId);
  api.syncComposerModelTriggerLabel();

  assert.equal(api.getCachedPersonaState().activeVariantId, "kali-neon@minimax:MiniMax-M4");
  assert.equal(api.getCachedPersonaState().conversationId, newConvId);
  assert.equal(getLabel(), "Kali Neon");
  assert.ok(
    savedCalls.some((b) => b.conversationId === newConvId && b.activeVariantId === "kali-neon@minimax:MiniMax-M4"),
    "promotion must persist Kali Neon onto the new conversation UUID"
  );
});

test("refreshPersonaStateCache promotes pending Kali Neon onto a new conversation UUID even when the server returns empty state", async () => {
  const newConvId = "66666666-7777-4888-8999-aaaaaaaaaaaa";
  const savedCalls = [];
  const { api, getLabel, setActiveConvId } = createPinUiHarness({
    initialConvId: "",
    initialLabel: "Gemini Neon",
    orchPinned: false,
    personaApiFetchImpl: async (url, opts) => {
      if (opts?.method === "POST") {
        savedCalls.push(opts.body);
        return {
          conversationId: opts.body.conversationId || "",
          activeVariantId: opts.body.activeVariantId || "",
          thinkingLevel: opts.body.thinkingLevel || "",
          threadVariants: {},
          orchestratorThreadVariants: {},
        };
      }
      return {
        conversationId: newConvId,
        activeVariantId: "",
        thinkingLevel: "",
        threadVariants: {},
        orchestratorThreadVariants: {},
      };
    },
  });

  api.setCachedPersonaState({
    conversationId: "",
    activeVariantId: "kali-neon@minimax:MiniMax-M4",
    thinkingLevel: "",
    threadUpdatedAtMs: Date.now(),
    pendingNewThreadVariant: {
      activeVariantId: "kali-neon@minimax:MiniMax-M4",
      thinkingLevel: "",
      updatedAtMs: Date.now(),
    },
    threadVariants: {},
    orchestratorThreadVariants: {},
  });
  api.setLatestConfig({
    personaMod: {
      threadVariants: {},
      orchestratorThreadVariants: {},
    },
  });

  setActiveConvId(newConvId);
  const refreshed = await api.refreshPersonaStateCache(newConvId);

  assert.equal(refreshed.activeVariantId, "kali-neon@minimax:MiniMax-M4");
  assert.equal(refreshed.conversationId, newConvId);
  assert.equal(refreshed.threadVariants[newConvId]?.activeVariantId, "kali-neon@minimax:MiniMax-M4");
  assert.equal(getLabel(), "Kali Neon");
  assert.ok(
    savedCalls.some((b) => b.conversationId === newConvId && b.activeVariantId === "kali-neon@minimax:MiniMax-M4"),
    "refreshPersonaStateCache must persist promoted Kali Neon onto the new conversation UUID"
  );
});
