import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const LIVE_CSS = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
const PROXY_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
const CUSTOM_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/customPatches.js"), "utf8");
const require = createRequire(import.meta.url);
const themePresets = require("../patches/antigravity/themePresets.js");

function extractFunctionSource(src, name) {
  const asyncMarker = `async function ${name}(`;
  const syncMarker = `function ${name}(`;
  let start = src.indexOf(asyncMarker);
  if (start < 0) start = src.indexOf(syncMarker);
  assert.ok(start >= 0, `Could not find ${syncMarker} in source`);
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

test("OLED Black preset resolves true #000000 surfaces, aliases, swatch, picker entry, and WCAG AA contrast", () => {
  const preset = themePresets.resolvePreset("oled");
  assert.equal(preset.name, "oled");
  assert.equal(preset.label, "OLED Black");
  assert.equal(preset.light, false);
  assert.equal(preset.bg, "#000000");
  assert.equal(preset.sidebar, "#000000");
  assert.equal(preset.card, "#000000");
  assert.equal(preset.muted, "#000000");
  assert.equal(preset.composerBg, "#000000");
  assert.equal(preset.inputBg, "#000000");
  assert.equal(themePresets.resolvePreset("oled-black").name, "oled");
  assert.equal(themePresets.resolvePreset("true-black").name, "oled");
  assert.ok(themePresets.BG_SWATCHES.some((s) => s.hex === "#000000"));
  assert.ok(LIVE_SRC.includes('{ name: "oled", label: "OLED Black", background: "#000000"'));
  for (const surface of [preset.bg, preset.sidebar, preset.card, preset.composerBg, preset.hoverBg, preset.selectedBg]) {
    const ratio = themePresets.contrastRatio(preset.fg, surface);
    assert.ok(ratio >= 4.5, `expected contrast >= 4.5 on ${surface}, got ${ratio.toFixed(2)}`);
  }
});

test("Kali persona model id resolves to its Kali display name with base model, not a bare reasoning effort label", () => {
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolvePersonaDisplayInfo");
  const baseLabelFn = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const ctx = vm.createContext({
    THINKING_LEVEL_LABELS: { low: "Low", medium: "Medium", high: "High", xhigh: "Extra High" },
    MINIMAX_LOGO_SVG: "",
    MINIMAX_LOGO_DATA_URI: "",
    CLAUDE_LOGO_SVG: "",
    CLAUDE_LOGO_DATA_URI: "",
    AISTUDIO_LOGO_SVG: "",
    AISTUDIO_LOGO_DATA_URI: "",
    GEMINI_LOGO_SVG: "",
    GEMINI_LOGO_DATA_URI: "",
    OPENAI_LOGO_SVG: "",
    OPENAI_LOGO_DATA_URI: "",
    OPENCODE_LOGO_SVG: "",
    OPENCODE_LOGO_DATA_URI: "",
    FREEBUFF_LOGO_SVG: "",
    FREEBUFF_LOGO_DATA_URI: "",
    DEEPSEEK_LOGO_SVG: "",
    DEEPSEEK_LOGO_DATA_URI: "",
    QWEN_LOGO_SVG: "",
    QWEN_LOGO_DATA_URI: "",
    GLM_LOGO_SVG: "",
    GLM_LOGO_DATA_URI: "",
    MISTRAL_LOGO_SVG: "",
    MISTRAL_LOGO_DATA_URI: "",
    KALI_LOGO_SVG: "<svg/>",
    KALI_LOGO_DATA_URI: "data:image/svg+xml,kali",
    cachedProvidersState: null,
    getActiveThinkingLevel: () => "medium",
    resolveModelFamily: () => "kali",
    getFamilyLogoAssets: () => null,
  });
  const resolvePersonaDisplayInfo = vm.runInContext(
    `(() => { ${humanizeFn}\n ${baseLabelFn}\n ${resolveFn}\n return resolvePersonaDisplayInfo; })()`,
    ctx
  );

  const state = {
    personas: [{ id: "kali-neon", name: "Kali Neon" }],
    catalog: [{ id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash" }],
  };
  const info = resolvePersonaDisplayInfo(state, "persona:kali-neon@minimax:MiniMax-M3.1-Flash");
  assert.ok(info, "expected display info for Kali Neon model id");
  assert.equal(info.kind, "kali");
  assert.equal(info.baseLabel, "Kali Neon");
  assert.match(info.label, /Kali Neon/);
  assert.match(info.label, /MiniMax M3\.1 Flash/);
  assert.notEqual(info.label.trim(), "Medium");
});

test("Kali persona row inline effort label does not hijack hover away from the Kali base-model flyout", () => {
  const start = LIVE_SRC.indexOf('const pEffortLbl = pRow.querySelector?.(\'[data-agy-effort-inline-label="1"]\')');
  assert.ok(start > 0, "expected pEffortLbl wiring in live.js");
  const block = LIVE_SRC.slice(start, start + 950);
  assert.match(block, /pEffortLbl\.addEventListener\("click"/);
  assert.doesNotMatch(
    block,
    /pEffortLbl\.addEventListener\("mouseenter"/,
    "hovering pEffortLbl must not close Kali base-model flyout and jump straight to effort flyout"
  );
});

test("new conversation under Orchestrator promotes pending Kali Neon onto the new conversation ID", () => {
  const findTextSrc = extractFunctionSource(LIVE_SRC, "findFirstTextNode");
  const getPinSrc = extractFunctionSource(LIVE_SRC, "getPinnedOrchestratorVariant");
  const setPinSrc = extractFunctionSource(LIVE_SRC, "setPinnedOrchestratorVariant");
  const clearPinSrc = extractFunctionSource(LIVE_SRC, "clearPinnedOrchestratorVariant");
  const syncTriggerSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");

  let activeConvId = "";
  let nodeValue = "Orchestrator Gemini Neon";
  const savedPatches = [];
  const attrs = new Map([
    ["data-testid", "model-selector-trigger"],
    ["data-model-label", "Orchestrator Gemini Neon"],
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
    isConnected: true,
    dataset: { agyOrchPinned: "1" },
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

  const ctx = vm.createContext({
    document: {
      querySelector(sel) {
        if (sel === 'button[data-testid="model-selector-trigger"]') return modelBtn;
        return null;
      },
      querySelectorAll() {
        return [];
      },
      createTreeWalker() {
        let done = false;
        return {
          nextNode() {
            if (done) return null;
            done = true;
            return textNode;
          },
        };
      },
      createElement() {
        return { style: {}, dataset: {}, setAttribute() {}, getAttribute() { return null; } };
      },
    },
    NodeFilter: { SHOW_TEXT: 4 },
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
    getActiveConversationId: () => activeConvId,
    getCachedModelSelectorTrigger: () => modelBtn,
    isModEnabled: () => true,
    savePersonaConfigPatch: async (patch) => {
      savedPatches.push(patch);
      return {};
    },
    refreshPersonaStateCache: async () => ({}),
    resolvePersonaDisplayInfo: (_state, activeId) => {
      if (activeId === "kali-neon@minimax:MiniMax-M3.1-Flash") {
        return {
          label: "Kali Neon MiniMax M3.1 Flash Medium",
          baseLabel: "Kali Neon",
          effortLabel: "MiniMax M3.1 Flash Medium",
          kind: "kali",
          logoSvg: "",
          logoDataUri: "",
        };
      }
      return null;
    },
    resolveModelFamily: () => "",
    getFamilyLogoAssets: () => null,
    GEMINI_LOGO_DATA_URI: "",
    AISTUDIO_LOGO_DATA_URI: "",
  });

  const api = vm.runInContext(
    `(() => {
      let cachedPersonaState = {
        conversationId: "",
        activeVariantId: "",
        orchestratorVariantId: "kali-neon@minimax:MiniMax-M3.1-Flash",
        orchestratorThinkingLevel: "medium",
        pendingNewThreadOrchestratorVariant: {
          activeVariantId: "kali-neon@minimax:MiniMax-M3.1-Flash",
          thinkingLevel: "medium",
          updatedAtMs: Date.now() - 180_000,
        },
        threadVariants: {},
        orchestratorThreadVariants: {},
      };
      let latestConfig = null;
      let lastActiveConversationId = "";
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
      ${findTextSrc}
      ${getPinSrc}
      ${setPinSrc}
      ${clearPinSrc}
      ${syncTriggerSrc}
      return {
        syncComposerModelTriggerLabel,
        getCachedPersonaState: () => cachedPersonaState,
        getPinnedOrchestratorVariant,
      };
    })()`,
    ctx
  );

  // Transition from new-convo ("") to newly assigned conversation UUID after 3 minutes.
  const newConvId = "11111111-2222-4333-8444-555555555555";
  activeConvId = newConvId;
  api.syncComposerModelTriggerLabel();

  assert.equal(api.getCachedPersonaState().orchestratorVariantId, "kali-neon@minimax:MiniMax-M3.1-Flash");
  assert.equal(api.getPinnedOrchestratorVariant(newConvId)?.activeVariantId, "kali-neon@minimax:MiniMax-M3.1-Flash");
  assert.equal(nodeValue, "Orchestrator Kali Neon MiniMax M3.1 Flash Medium");
  assert.equal(savedPatches.length, 1);
  assert.equal(savedPatches[0].scope, "orchestrator");
  assert.equal(savedPatches[0].conversationId, newConvId);
  assert.equal(savedPatches[0].orchestratorVariantId, "kali-neon@minimax:MiniMax-M3.1-Flash");

  // accountProxy promotion TTL must match 10 minutes and customPatches must preserve orchestrator pending state.
  assert.match(PROXY_SRC, /pendingOrchAgeMs > 10 \* 60_000/);
  assert.match(PROXY_SRC, /this\.getPinnedOrchestratorModel\(""\)\?\.activeVariantId/);
  assert.match(CUSTOM_SRC, /pendingNewThreadOrchestratorVariant,/);
  assert.match(CUSTOM_SRC, /orchestratorThreadVariants: prunedOrchThreads,/);
});

test("positionEffortFlyout continues left for left-side submenus, avoids main picker overlap, and flips upward near bottom", () => {
  const posFn = extractFunctionSource(LIVE_SRC, "positionEffortFlyout");

  // Case 1: Child effort flyout opened from a left-side parent flyout must open further left, not over parent picker.
  const ctx1 = vm.createContext({ window: { innerWidth: 1200, innerHeight: 800 } });
  const positionEffortFlyout1 = vm.runInContext(`(${posFn})`, ctx1);
  const fly1 = {
    offsetWidth: 170,
    offsetHeight: 160,
    dataset: {},
    style: {},
    hasAttribute: () => false,
    getBoundingClientRect: () => ({ width: 170, height: 160 }),
  };
  const row1 = { getBoundingClientRect: () => ({ left: 520, right: 800, top: 200, bottom: 228 }) };
  const pop1 = {
    dataset: { side: "left" },
    getBoundingClientRect: () => ({ left: 510, right: 810, top: 120, bottom: 420 }),
  };
  positionEffortFlyout1(fly1, row1, pop1);
  assert.equal(fly1.dataset.side, "left");
  assert.equal(fly1.style.left, "336px");

  // Case 2: Native submenu sitting to the left of main model picker must open left instead of covering main picker.
  const mainPop = {
    contains: () => false,
    getBoundingClientRect: () => ({ left: 820, right: 1120, top: 100, bottom: 500 }),
  };
  const ctx2 = vm.createContext({
    window: { innerWidth: 1200, innerHeight: 800 },
    document: {
      querySelector: (sel) => (sel.includes("model-selector-scroll-container") ? mainPop : null),
    },
  });
  const positionEffortFlyout2 = vm.runInContext(`(${posFn})`, ctx2);
  const fly2 = {
    offsetWidth: 260,
    offsetHeight: 240,
    dataset: {},
    style: {},
    hasAttribute: (k) => k === "data-agy-kali-base-flyout",
    getBoundingClientRect: () => ({ width: 260, height: 240 }),
  };
  const row2 = { getBoundingClientRect: () => ({ left: 540, right: 810, top: 680, bottom: 710 }) };
  const pop2 = {
    dataset: {},
    getBoundingClientRect: () => ({ left: 530, right: 816, top: 480, bottom: 760 }),
  };
  positionEffortFlyout2(fly2, row2, pop2);
  assert.equal(fly2.dataset.side, "left");
  assert.equal(fly2.style.left, "266px");
  assert.equal(fly2.dataset.valign, "up");
  assert.ok(parseInt(fly2.style.top, 10) + 240 <= 788, "upward flyout must stay within viewport bottom margin");
  assert.ok(LIVE_CSS.includes('.agy-effort-flyout[data-side="left"][data-valign="up"]'));
});

test("reasoning effort selection closes flyout and parent popover synchronously before save and outside/native clicks close flyouts", () => {
  const dismissFn = extractFunctionSource(LIVE_SRC, "dismissModelSelectorPopover");
  let closedAll = 0;
  let clearedTimers = 0;
  const dispatched = [];
  const ctx = vm.createContext({
    Date,
    KeyboardEvent: class FakeKeyboardEvent {
      constructor(type, init) {
        this.type = type;
        this.key = init?.key;
      }
    },
    clearModelPickerTimers: () => {
      clearedTimers += 1;
    },
    closeAllModelFlyouts: () => {
      closedAll += 1;
    },
    document: {
      dispatchEvent: (ev) => dispatched.push(["doc", ev.key]),
    },
  });
  const api = vm.runInContext(
    `(() => {
      let suppressFlyoutHoverUntil = 0;
      ${dismissFn}
      return { dismissModelSelectorPopover, getSuppressUntil: () => suppressFlyoutHoverUntil };
    })()`,
    ctx
  );

  const rootPop = {
    isConnected: true,
    dispatchEvent(ev) {
      dispatched.push(["pop", ev.key]);
      this.isConnected = false;
    },
  };
  api.dismissModelSelectorPopover(rootPop);
  assert.equal(closedAll, 1);
  assert.equal(clearedTimers, 1);
  assert.ok(api.getSuppressUntil() > Date.now());
  assert.deepEqual(dispatched, [["pop", "Escape"]]);

  // selectLevel, activateRow, and buildProviderFamilyRow all dismiss synchronously before savePersonaConfigPatch.
  const selectStart = LIVE_SRC.indexOf("const selectLevel = async (ev) =>");
  const selectBody = LIVE_SRC.slice(selectStart, selectStart + 2000);
  assert.ok(
    selectBody.indexOf("dismissModelSelectorPopover(rootPop)") > 0 &&
      selectBody.indexOf("dismissModelSelectorPopover(rootPop)") < selectBody.indexOf("await savePersonaConfigPatch("),
    "selectLevel must dismiss popover before awaiting savePersonaConfigPatch"
  );

  const activateStart = LIVE_SRC.indexOf("const activateRow = async (ev) =>");
  const activateBody = LIVE_SRC.slice(activateStart, activateStart + 4500);
  assert.ok(
    activateBody.indexOf("dismissModelSelectorPopover(rootPop)") > 0 &&
      activateBody.indexOf("dismissModelSelectorPopover(rootPop)") < activateBody.indexOf("await savePersonaConfigPatch("),
    "activateRow must dismiss popover before awaiting savePersonaConfigPatch"
  );

  // Native row hover inside model popover closes injected flyouts immediately.
  assert.match(LIVE_SRC, /pop\.dataset\.agyFlyoutHoverBound = "1"/);
  assert.match(LIVE_SRC, /pop\.addEventListener\("pointerover"/);
});
