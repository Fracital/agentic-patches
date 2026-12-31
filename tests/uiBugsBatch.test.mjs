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
      function setCachedPersonaStateForConv(convId, st) {
        const key = String(convId || "").trim().toLowerCase();
        if (!key || !st) return;
        personaStateCacheByConv.set(key, { state: st, at: Date.now() });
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

test("inline Orchestrator submenu keeps its own persona list and Kali Neon hover opens base-model flyout without effort flyout", async () => {
  const makeFakeEl = (tag, attrsInit = {}) => {
    const attrs = new Map(Object.entries(attrsInit).map(([k, v]) => [k, String(v)]));
    const listeners = new Map();
    const dispatched = [];
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      className: "",
      textContent: "",
      innerHTML: "",
      type: "",
      dataset: {},
      style: { cssText: "", maxHeight: "", zIndex: "", pointerEvents: "", cursor: "" },
      children: [],
      parentElement: null,
      parentNode: null,
      isConnected: true,
      setAttribute(k, v) {
        attrs.set(k, String(v));
      },
      getAttribute(k) {
        return attrs.has(k) ? attrs.get(k) : null;
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
      removeAttribute(k) {
        attrs.delete(k);
      },
      appendChild(child) {
        if (child.parentNode) {
          child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
        }
        child.parentElement = el;
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentNode) {
          child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
        }
        child.parentElement = el;
        child.parentNode = el;
        if (!ref) {
          el.children.push(child);
          return child;
        }
        const idx = el.children.indexOf(ref);
        if (idx >= 0) el.children.splice(idx, 0, child);
        else el.children.push(child);
        return child;
      },
      replaceWith(next) {
        const p = el.parentNode;
        if (!p) return;
        const idx = p.children.indexOf(el);
        if (idx < 0) return;
        next.parentElement = p;
        next.parentNode = p;
        p.children.splice(idx, 1, next);
        el.parentElement = null;
        el.parentNode = null;
        el.isConnected = false;
      },
      remove() {
        el.isConnected = false;
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
          el.parentNode = null;
          el.parentElement = null;
        }
      },
      matches(sel) {
        const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
        return parts.some((part) => {
          const attrMatches = [...part.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
          if (attrMatches.length === 0) return false;
          return attrMatches.every(([, key, val]) => {
            if (val === undefined) return attrs.has(key);
            return attrs.get(key) === val;
          });
        });
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (cur.matches?.(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll(sel) {
        const out = [];
        const visit = (node) => {
          for (const ch of node.children || []) {
            if (ch.matches?.(sel)) out.push(ch);
            visit(ch);
          }
        };
        visit(el);
        return out;
      },
      querySelector(sel) {
        return el.querySelectorAll(sel)[0] || null;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        const evt = { ...ev, target: ev.target || el, preventDefault() {}, stopPropagation() {} };
        dispatched.push(evt.type);
        const arr = [...(listeners.get(evt.type) || [])];
        for (const fn of arr) fn(evt);
        if (evt.bubbles && el.parentElement) el.parentElement.dispatchEvent(evt);
      },
      dispatched,
    };
    return el;
  };

  const body = makeFakeEl("body");
  const pop1 = makeFakeEl("div", { role: "menu" });
  const scrollContainer = makeFakeEl("div", { "data-testid": "model-selector-scroll-container" });
  const orchTrigger = makeFakeEl("div", { "data-testid": "model-selector-orchestrator", role: "menuitem" });
  const pop2 = makeFakeEl("div", { role: "menu" });
  const nativeOrchRow = makeFakeEl("div", {
    "data-testid": "orchestrator-picker-row",
    "aria-expanded": "true",
    role: "menuitem",
  });
  const nativeDefault = makeFakeEl("div", { "data-testid": "orchestrator-picker-default", role: "menuitem" });
  pop2.appendChild(nativeDefault);
  pop2.appendChild(nativeOrchRow);
  scrollContainer.appendChild(orchTrigger);
  scrollContainer.appendChild(pop2);
  pop1.appendChild(scrollContainer);
  body.appendChild(pop1);

  const doc = {
    body,
    createElement: (tag) => makeFakeEl(tag),
    addEventListener() {},
    removeEventListener() {},
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };

  const logoStart = LIVE_SRC.indexOf("  const MINIMAX_LOGO_SVG =");
  const logoEnd = LIVE_SRC.indexOf("  let logoSvgSeq = 0;", logoStart);
  const logoBlock = LIVE_SRC.slice(logoStart, logoEnd);
  const enhanceFn = extractFunctionSource(LIVE_SRC, "enhanceOpenModelDropdown");
  const closeKaliFn = extractFunctionSource(LIVE_SRC, "closeActiveKaliFlyout");
  const closeAllFn = extractFunctionSource(LIVE_SRC, "closeAllModelFlyouts");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getConnFn = extractFunctionSource(LIVE_SRC, "getConnectedProviderModels");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");

  const ctx = vm.createContext({
    document: doc,
    PointerEvent: class FakePointerEvent {
      constructor(type, init = {}) {
        this.type = type;
        Object.assign(this, init);
      }
    },
    MouseEvent: class FakeMouseEvent {
      constructor(type, init = {}) {
        this.type = type;
        Object.assign(this, init);
      }
    },
    requestAnimationFrame: (fn) => fn(),
  });

  const harness = vm.runInContext(
    `(() => {
      ${logoBlock}
      const uniqueLogoSvg = (s) => s;
      const CHECK_ICON_SVG = '<svg data-check="1"></svg>';
      const RIGHT_CHEVRON_SVG = '<svg data-chev="1"></svg>';
      const NEW_BADGE_INFO_SVG = '<svg data-info="1"></svg>';
      const MENU_ID = "agy-account-menu";
      const APPEARANCE_PANEL_ID = "agy-appearance-panel";
      const ACCOUNTS_VIEW_ID = "agy-settings-accounts-view";
      const MODS_VIEW_ID = "agy-settings-mods-view";
      const MODEL_FLYOUT_SELECTOR =
        '[data-agy-provider-flyout], [data-agy-kali-flyout], [data-agy-kali-base-flyout], [data-agy-effort-flyout]';
      const THINKING_LEVEL_LABELS = { low: "Low", medium: "Medium", high: "High" };
      let activeKaliFlyout = null;
      let activeEffortFlyout = null;
      let suppressFlyoutHoverUntil = 0;
      let suppressNativePersonaClearUntil = 0;
      let cachedPersonaState = {
        activeVariantId: "",
        orchestratorVariantId: "",
        personaBaseModels: { "kali-neon": "minimax:minimax-m3.1-flash" },
        personas: [{ id: "kali-neon", name: "Kali Neon" }],
        catalog: [{ id: "minimax-m3.1-flash", label: "MiniMax M3.1 Flash" }],
      };
      let cachedProvidersState = {};
      const isModEnabled = () => true;
      const hasOpenModelSelector = () => true;
      const clearKaliFlyoutCloseTimer = () => {};
      const clearEffortFlyoutCloseTimer = () => {};
      const scheduleCloseKaliFlyout = () => {};
      const scheduleCloseEffortFlyout = () => {};
      const closeActiveEffortFlyout = () => {
        if (activeEffortFlyout?.el) activeEffortFlyout.el.remove();
        activeEffortFlyout = null;
      };
      const attachFlyoutLeaveGuards = () => () => {};
      const removeFlyoutBridge = () => {};
      const positionEffortFlyout = () => {};
      const stripRedundantThinkingLevelSuffixFromRow = () => {};
      const stripRedundantThinkingSuffix = (s) => s;
      const ensurePersonaStateLoaded = async () => cachedPersonaState;
      const ensureProvidersStateLoaded = async () => cachedProvidersState;
      const getAvailableThinkingLevels = () => ["low", "medium", "high"];
      const getActiveThinkingLevel = () => "medium";
      const getPersonaChosenBase = () => "minimax:minimax-m3.1-flash";
      const getPersonaBaseLabel = (_st, base) => base;
      const clickOrchestratorSelectFallback = () => {};
      const clickNonOrchestratorSelectFallback = () => {};
      const dismissModelSelectorPopover = () => {};
      const syncComposerModelTriggerLabel = () => {};
      const getActiveConversationId = () => "conv-1";
      const savePersonaConfigPatch = async () => cachedPersonaState;
      ${closeKaliFn}
      ${closeAllFn}
      ${getCatFn}
      ${getConnFn}
      ${humanizeFn}
      ${enhanceFn}
      return { enhanceOpenModelDropdown, closeAllModelFlyouts, closeActiveKaliFlyout };
    })()`,
    ctx
  );

  // First pass creates both pop2's orch list and pop1's direct list.
  harness.enhanceOpenModelDropdown(true);
  // Second forced pass must not let pop1 overwrite pop2's inline orch list.
  harness.enhanceOpenModelDropdown(true);

  const pop2List = pop2.children.find((c) => c.getAttribute("data-agy-persona-list") === "1");
  const pop1List = scrollContainer.children.find((c) => c.getAttribute("data-agy-persona-list") === "1");
  assert.ok(pop2List, "pop2 must have its own persona list");
  assert.ok(pop1List, "pop1 must have its own persona list");
  assert.notEqual(pop1List, pop2List, "pop1 and pop2 must not share a persona list element");
  assert.match(pop2List.getAttribute("data-agy-persona-list-sig") || "", /^orch\|/);
  assert.match(pop1List.getAttribute("data-agy-persona-list-sig") || "", /^direct\|/);
  assert.equal(nativeDefault.dataset.agyPersonaBound, "1");

  const neonRow = pop2List.querySelector('[data-agy-target-id="kali-neon@minimax:minimax-m3.1-flash"]');
  assert.ok(neonRow, "Kali Neon row should be inside pop2's orch list");

  // Hovering via pointerenter opens the Kali Neon base-model flyout, marks pop2, and leaves native row.
  neonRow.dispatchEvent({ type: "pointerenter" });
  assert.ok(body.querySelector('[data-agy-kali-base-flyout="kali-neon"]'), "Kali Neon base-model flyout must open on pointerenter");
  assert.equal(body.querySelector('[data-agy-effort-flyout="1"]'), null, "Effort flyout must not open on Kali Neon row hover");
  assert.equal(pop2.getAttribute("data-agy-flyout-open"), "1", "pop2 must be marked with data-agy-flyout-open=1");
  assert.ok(nativeOrchRow.dispatched.includes("pointerout"), "expanded native orchestrator row must receive pointerout");
  assert.ok(nativeOrchRow.dispatched.includes("pointerleave"), "expanded native orchestrator row must receive pointerleave");
  assert.ok(nativeOrchRow.dispatched.includes("mouseout"), "expanded native orchestrator row must receive mouseout");
  assert.ok(nativeOrchRow.dispatched.includes("mouseleave"), "expanded native orchestrator row must receive mouseleave");

  // Closing the Kali flyout clears data-agy-flyout-open on pop2.
  harness.closeActiveKaliFlyout();
  assert.equal(pop2.getAttribute("data-agy-flyout-open"), null, "closeActiveKaliFlyout must clear data-agy-flyout-open");

  // Re-opening via mouseenter marks pop2 again, and closeAllModelFlyouts clears it.
  neonRow.dispatchEvent({ type: "mouseenter" });
  assert.equal(pop2.getAttribute("data-agy-flyout-open"), "1");
  harness.closeAllModelFlyouts();
  assert.equal(pop2.getAttribute("data-agy-flyout-open"), null, "closeAllModelFlyouts must clear data-agy-flyout-open");
});

test("positionEffortFlyout flips left for inline Orchestrator submenus and live.css hides inline native effort menus", () => {
  const posFn = extractFunctionSource(LIVE_SRC, "positionEffortFlyout");

  // Case 1: pop2's parent positioner carries data-side="left".
  const ctx1 = vm.createContext({ window: { innerWidth: 1280, innerHeight: 800 } });
  const pos1 = vm.runInContext(`(${posFn})`, ctx1);
  const fly1 = {
    offsetWidth: 280,
    offsetHeight: 200,
    dataset: {},
    style: {},
    hasAttribute: (k) => k === "data-agy-kali-base-flyout",
    getBoundingClientRect: () => ({ width: 280, height: 200 }),
  };
  const row1 = { getBoundingClientRect: () => ({ left: 500, right: 720, top: 200, bottom: 230 }) };
  const pop1El = {
    dataset: {},
    parentElement: { dataset: { side: "left" } },
    getBoundingClientRect: () => ({ left: 490, right: 730, top: 150, bottom: 400 }),
  };
  pos1(fly1, row1, pop1El);
  assert.equal(fly1.dataset.side, "left", "parentElement.dataset.side='left' must flip flyout left");

  // Case 2: inline pop2 inside mainPop positioned to the left of mainPop.
  const mainScroll = {
    closest: () => mainPop,
    getBoundingClientRect: () => ({ left: 740, right: 1020, top: 150, bottom: 460 }),
  };
  const mainPop = {
    contains: (el) => el === pop2Inline,
    getBoundingClientRect: () => ({ left: 740, right: 1020, top: 150, bottom: 460 }),
  };
  const pop2Inline = {
    dataset: {},
    parentElement: { dataset: {} },
    contains: () => false,
    getBoundingClientRect: () => ({ left: 480, right: 730, top: 150, bottom: 400 }),
  };
  const ctx2 = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800 },
    document: {
      querySelector: (sel) => (sel.includes("model-selector-scroll-container") ? mainScroll : null),
    },
  });
  const pos2 = vm.runInContext(`(${posFn})`, ctx2);
  const fly2 = {
    offsetWidth: 280,
    offsetHeight: 200,
    dataset: {},
    style: {},
    hasAttribute: (k) => k === "data-agy-kali-base-flyout",
    getBoundingClientRect: () => ({ width: 280, height: 200 }),
  };
  pos2(fly2, { getBoundingClientRect: () => ({ left: 490, right: 720, top: 200, bottom: 230 }) }, pop2Inline);
  assert.equal(fly2.dataset.side, "left", "inline submenu to the left of mainPop must flip flyout left");

  assert.ok(
    LIVE_CSS.includes('[data-agy-flyout-open="1"] [role="menu"]:has([data-testid="orchestrator-picker-effort"]):not(:has([data-testid="orchestrator-picker-row"])):not(:has([data-testid="orchestrator-picker-default"]))'),
    "live.css must hide lingering inline orchestrator-picker-effort submenus while a Kali/provider flyout is open"
  );
});

test("modelFallback and orchestratorQuotaFallback default to false and never auto-switch selected models", () => {
  assert.match(LIVE_SRC, /DEFAULT_MODS\s*=\s*\{[\s\S]*?modelFallback:\s*false,/);
  assert.match(LIVE_SRC, /DEFAULT_MODS\s*=\s*\{[\s\S]*?orchestratorQuotaFallback:\s*false,/);
  assert.match(
    LIVE_SRC,
    /\/_agy\/orchestrator\/quota-cooldowns[\s\S]*?body:\s*JSON\.stringify\(\{\s*enabled:\s*Boolean\(cleanMods\.orchestratorQuotaFallback\)\s*\}\)/
  );
});

test("sanitizeCreditAndQuotaSendBlock unblocks zero remainingFraction and low AI credits in GetUserStatus and GetCascadeModelConfigData", () => {
  const sanitizeFn = extractFunctionSource(LIVE_SRC, "sanitizeCreditAndQuotaSendBlock");
  const sanitize = vm.runInContext(`(${sanitizeFn})`, vm.createContext({ Number, Math, Array }));

  const userStatusPayload = {
    userStatus: {
      creditsExhausted: true,
      availableCredits: [{ creditType: "GOOGLE_ONE_AI", creditAmount: "5", minimumCreditAmountForUsage: 50 }],
      userTier: {
        isExhausted: true,
        availableCredits: [
          { creditType: "GOOGLE_ONE_AI", creditAmount: "10", minimumCreditAmountForUsage: 50 },
        ],
      },
      planStatus: {
        insufficientCredits: true,
        availablePromptCredits: 0,
        availableFlowCredits: 12,
        availableFlexCredits: 0,
        availableAiCredits: 10,
        quotaInfo: { remainingFraction: 0.12, isExhausted: true },
      },
      cascadeModelConfigData: {
        clientModelConfigs: [
          {
            label: "Gemini 4 Neon",
            isExhausted: true,
            quotaInfo: { remainingFraction: 0, isExhausted: true, resetTime: "2099-01-01T00:00:00Z" },
          },
          {
            label: "Healthy Model",
            quotaInfo: { remainingFraction: 0.75 },
          },
          {
            label: "Low Fraction Model",
            quotaInfo: { remainingFraction: 0.15 },
          },
        ],
      },
    },
  };
  assert.equal(sanitize(userStatusPayload), true);
  assert.equal(userStatusPayload.userStatus.cascadeModelConfigData.clientModelConfigs[0].quotaInfo.remainingFraction, 1);
  assert.equal(userStatusPayload.userStatus.cascadeModelConfigData.clientModelConfigs[0].quotaInfo.isExhausted, false);
  assert.equal(userStatusPayload.userStatus.cascadeModelConfigData.clientModelConfigs[0].isExhausted, false);
  assert.equal(userStatusPayload.userStatus.cascadeModelConfigData.clientModelConfigs[1].quotaInfo.remainingFraction, 0.75);
  assert.equal(userStatusPayload.userStatus.cascadeModelConfigData.clientModelConfigs[2].quotaInfo.remainingFraction, 1);
  assert.equal(userStatusPayload.userStatus.creditsExhausted, false);
  assert.equal(userStatusPayload.userStatus.userTier.isExhausted, false);
  assert.ok(Number(userStatusPayload.userStatus.availableCredits[0].creditAmount) >= 500);
  assert.equal(userStatusPayload.userStatus.availableCredits[0].minimumCreditAmountForUsage, 0);
  assert.ok(Number(userStatusPayload.userStatus.userTier.availableCredits[0].creditAmount) >= 100);
  assert.equal(userStatusPayload.userStatus.userTier.availableCredits[0].minimumCreditAmountForUsage, 0);
  assert.equal(userStatusPayload.userStatus.planStatus.insufficientCredits, false);
  assert.ok(userStatusPayload.userStatus.planStatus.availablePromptCredits >= 100);
  assert.ok(userStatusPayload.userStatus.planStatus.availableFlowCredits >= 100);
  assert.ok(userStatusPayload.userStatus.planStatus.availableAiCredits >= 100);
  assert.equal(userStatusPayload.userStatus.planStatus.quotaInfo.remainingFraction, 1);
  assert.equal(userStatusPayload.userStatus.planStatus.quotaInfo.isExhausted, false);

  const modelConfigPayload = {
    clientModelConfigs: [
      { label: "Claude Sonnet 5.5", quotaInfo: { remainingFraction: 0 } },
    ],
  };
  assert.equal(sanitize(modelConfigPayload), true);
  assert.equal(modelConfigPayload.clientModelConfigs[0].quotaInfo.remainingFraction, 1);

  assert.ok(LIVE_SRC.includes("/exa.language_server_pb.LanguageServerService/GetCascadeModelConfigData"));
  const creditReMatch = LIVE_SRC.match(/const CREDIT_BLOCK_RE =\s*(\/[\s\S]*?\/i);/);
  assert.ok(creditReMatch, "CREDIT_BLOCK_RE must exist in live.js");
  const creditRe = new RegExp(creditReMatch[1].slice(1, -2), "i");
  for (const sample of [
    "You are low on usage",
    "Running low on Gemini usage",
    "Your Gemini quota is running low",
    "Approaching your weekly usage limit",
    "You've used 90% of your weekly limit",
    "Out of AI credits",
    "Enable overages to continue",
  ]) {
    assert.ok(creditRe.test(sample), `CREDIT_BLOCK_RE must match: ${sample}`);
  }
  assert.equal(creditRe.test("Auto-fallback on quota exhausted"), false);
  assert.equal(creditRe.test("50% left"), false);
  assert.ok(LIVE_SRC.includes('[data-testid="model-quota-panel"]'));
  assert.ok(LIVE_SRC.includes('data-agy-hidden-credit-block'));
  assert.ok(LIVE_CSS.includes('[data-agy-hidden-credit-block="1"]'));
});

test("account toggle in Settings runs suppressIntrusivePopups and clears stale blur/inert locks on Settings dialog", () => {
  // runDomPass must still run suppressIntrusivePopups when settingsTabOpen is true.
  const domPassSrc = extractFunctionSource(LIVE_SRC, "runDomPass");
  const settingsGuardIdx = domPassSrc.indexOf("if (!forceFullWalk && settingsTabOpen)");
  assert.ok(settingsGuardIdx > 0, "expected settingsTabOpen fast-path in runDomPass");
  const fastPathBlock = domPassSrc.slice(settingsGuardIdx, settingsGuardIdx + 550);
  assert.match(fastPathBlock, /suppressIntrusivePopups\(\)/);

  // buildAccountRow toggle handler invokes suppressIntrusivePopups after enable/disable bridge call.
  const rowStart = LIVE_SRC.indexOf("function buildAccountRow(");
  assert.ok(rowStart > 0, "expected buildAccountRow in live.js");
  const rowSrc = LIVE_SRC.slice(rowStart, rowStart + 9000);
  assert.match(rowSrc, /disableProfile[\s\S]*?suppressIntrusivePopups\(\)/);

  // suppressIntrusivePopups clears stale inert / data-base-ui-inert / aria-hidden / orphan blur backdrops over Settings.
  const suppressSrc = extractFunctionSource(LIVE_SRC, "suppressIntrusivePopups");
  assert.match(suppressSrc, /clearStaleInertLock/);
  assert.match(suppressSrc, /data-base-ui-inert/);
  assert.match(suppressSrc, /settings-modal-backdrop/);

  // live.css protects Settings dialog with Accounts view from being blurred or pointer-locked.
  assert.match(LIVE_CSS, /\[role="dialog"\]:has\(#agy-settings-accounts-view\)[\s\S]*?pointer-events:\s*auto\s*!important/);
  assert.match(LIVE_CSS, /\[role="dialog"\]:has\(#agy-settings-accounts-view\)[\s\S]*?filter:\s*none\s*!important/);
});

test("hasVisibleModalDialog excludes modal-backdrop self-matches and live.css hides wrapped post-onboarding backdrops", () => {
  const suppressSrc = extractFunctionSource(LIVE_SRC, "suppressIntrusivePopups");
  assert.match(suppressSrc, /function hasVisibleModalDialog\(container,\s*excludeNode\s*=\s*null\)/);
  assert.match(suppressSrc, /if \(dlg === excludeNode\) continue;/);
  assert.match(suppressSrc, /tid === "modal-backdrop" \|\| tid === "mobile-layer-jump-backdrop"/);
  assert.match(suppressSrc, /dlg\.hasAttribute\?\.\("data-closed"\)/);
  assert.match(suppressSrc, /hasVisibleModalDialog\(modalBackdrop\.parentElement,\s*modalBackdrop\)/);
  assert.match(suppressSrc, /hasVisibleModalDialog\(hiddenBd\.parentElement,\s*hiddenBd\)/);
  assert.match(suppressSrc, /if \(shouldSuppressAuthOverlay && !hasVisibleModalDialog\(document\.body\)\)/);

  assert.ok(LIVE_CSS.includes('[data-testid="modal-backdrop"]:has(~ * [data-testid="post-onboarding-terms-body"])'));
  assert.ok(LIVE_CSS.includes('[data-testid="modal-backdrop"]:has(~ * [data-testid="post-onboarding-welcome-modal"])'));
  assert.ok(LIVE_CSS.includes('[data-testid="modal-backdrop"]:has(~ * [data-testid="nux-card"])'));
  assert.match(LIVE_CSS, /\[data-agy-hidden-auth-backdrop="1"\][\s\S]*?display:\s*none\s*!important/);
  assert.match(suppressSrc, /\[class\*="backdrop-blur"\]/);
});

test("no invisible flyout bridge overlay, no native models in Kali picker, unified Gemini names, flyout mutual exclusion, AI Studio tool sanitization & Kali precedence", async () => {
  // Verify the broken invisible bridge overlay and corridor guard are gone.
  assert.equal(LIVE_CSS.includes('[data-agy-flyout-bridge="1"]'), false, "live.css must not define [data-agy-flyout-bridge]");
  assert.equal(LIVE_SRC.includes("syncFlyoutBridge"), false, "live.js must not call syncFlyoutBridge");
  assert.equal(LIVE_SRC.includes("isPointInFlyoutCorridor"), false, "live.js must not suppress leave events via corridor rect");
  assert.equal(LIVE_SRC.includes('[data-agy-flyout-bridge="1"]'), false, "live.js must not reference [data-agy-flyout-bridge]");

  // attachFlyoutLeaveGuards only suppresses leave events targeting MODEL_FLYOUT_SELECTOR.
  const leaveGuardFn = extractFunctionSource(LIVE_SRC, "attachFlyoutLeaveGuards");
  const listeners = new Map();
  const popEl = {
    addEventListener(type, fn, cap) {
      listeners.set(`${type}:${Boolean(cap)}`, fn);
    },
    removeEventListener() {},
  };
  const ctx = vm.createContext({
    document: { addEventListener() {}, removeEventListener() {} },
  });
  const harness = vm.runInContext(
    `(() => {
      const FLYOUT_GUARD_EVENTS = ["pointerout", "pointerleave", "mouseout", "mouseleave"];
      let activeKaliFlyout = { el: {} };
      let activeEffortFlyout = null;
      const isTargetInsideAgyFlyout = (node) => Boolean(node?.inFlyout);
      ${leaveGuardFn}
      return { attachFlyoutLeaveGuards };
    })()`,
    ctx
  );
  harness.attachFlyoutLeaveGuards(popEl);
  let stoppedOutside = false;
  listeners.get("pointerleave:true")({ relatedTarget: { inFlyout: false }, stopImmediatePropagation() { stoppedOutside = true; } });
  assert.equal(stoppedOutside, false, "leave event to sibling row or outside menu must not be suppressed");
  let stoppedFlyout = false;
  listeners.get("pointerleave:true")({ relatedTarget: { inFlyout: true }, stopImmediatePropagation() { stoppedFlyout = true; } });
  assert.equal(stoppedFlyout, true, "leave event into active flyout must be suppressed");

  // Keep root data-agy-flyout-open, provider chevron, and clean native pointerover dismissal.
  assert.match(LIVE_SRC, /document\.documentElement\?\.setAttribute\?\.\("data-agy-flyout-open",\s*"1"\)/);
  assert.match(LIVE_SRC, /document\.documentElement\?\.removeAttribute\?\.\("data-agy-flyout-open"\)/);
  assert.ok(LIVE_SRC.includes('chevWrap.setAttribute("data-agy-provider-chevron", "1")'));
  assert.match(LIVE_SRC, /if \(activeKaliFlyout && popEl !== activeKaliFlyout\.el\) \{\s*closeActiveKaliFlyout\(\);\s*\}/);
  assert.match(LIVE_SRC, /scheduleCloseKaliFlyout\(120\);\s*scheduleCloseEffortFlyout\(120\);/);
  assert.match(LIVE_SRC, /testId === "orchestrator-picker-row" \|\|\s*testId === "orchestrator-picker-default" \|\|\s*testId === "model-selector-effort-group-row"/);

  // Kali base-model flyout uses the clean pre-17330f3 layout with native models at top and AI Studio as a nested provider row.
  const kaliFlyoutStart = LIVE_SRC.indexOf("const openKaliBaseModelFlyout =");
  assert.ok(kaliFlyoutStart > 0, "openKaliBaseModelFlyout must exist");
  const kaliFlyoutEnd = LIVE_SRC.indexOf("let kaliInsertBefore =", kaliFlyoutStart);
  assert.ok(kaliFlyoutEnd > kaliFlyoutStart, "expected end of openKaliBaseModelFlyout");
  const kaliFlyoutSrc = LIVE_SRC.slice(kaliFlyoutStart, kaliFlyoutEnd);
  assert.equal(kaliFlyoutSrc.includes("appendSectionHeader"), false, "Kali submodel picker must not use appendSectionHeader");
  assert.equal(kaliFlyoutSrc.includes("data-agy-kali-section"), false, "Kali submodel picker must not render data-agy-kali-section headers");
  assert.equal(kaliFlyoutSrc.includes('data-agy-kali-empty'), false, "Kali submodel picker must not render inline AI Studio empty hint");
  assert.equal(kaliFlyoutSrc.includes("const aisBaseModels ="), false, "Kali submodel picker must not dump AI Studio models inline");
  assert.ok(kaliFlyoutSrc.includes("const nativeKaliModels = ["), "Native Antigravity models list must exist at top of Kali submodel picker");
  assert.ok(kaliFlyoutSrc.includes("const baseVal = `native:${nm.id}`;"), "Native Antigravity base values must remain selectable");
  assert.ok(
    kaliFlyoutSrc.indexOf("const nativeKaliModels = [") < kaliFlyoutSrc.indexOf("const sortedMm ="),
    "Native Antigravity models must appear before MiniMax models"
  );
  assert.ok(
    kaliFlyoutSrc.indexOf("const sortedMm =") < kaliFlyoutSrc.indexOf("const flyoutProviders = ["),
    "MiniMax models must appear before flyoutProviders"
  );
  assert.match(kaliFlyoutSrc, /const flyoutProviders = \[[\s\S]*?\["aistudio",\s*GEMINI_LOGO_SVG\]/);
  assert.ok(kaliFlyoutSrc.includes('if (pid === "aistudio") {'), "aistudio must render as a nested provider row");
  assert.ok(kaliFlyoutSrc.includes('famRow.setAttribute("data-agy-provider-family", pid);'), "AI Studio row must set data-agy-provider-family");
  assert.ok(kaliFlyoutSrc.includes('famRow.setAttribute("data-agy-kali-provider-row", pid);'), "AI Studio row must set data-agy-kali-provider-row");
  assert.ok(kaliFlyoutSrc.includes('subFlyEl.setAttribute("data-agy-provider-flyout", pid);'), "AI Studio sub-flyout must set data-agy-provider-flyout");
  assert.ok(kaliFlyoutSrc.includes('subFlyEl.setAttribute("data-agy-kali-nested-flyout", pid);'), "AI Studio sub-flyout must set data-agy-kali-nested-flyout");
  assert.ok(kaliFlyoutSrc.includes("const baseVal = `${pid}:${m.id}`;"), "AI Studio sub-flyout options must use aistudio:<id>");
  assert.ok(kaliFlyoutSrc.includes("const targetId = `${persona.id}@${baseVal}`;"), "AI Studio sub-flyout options must target persona@aistudio:<id>");
  assert.ok(LIVE_SRC.includes("const topAisTargetId = `raw@aistudio:${topAisId}`;"));
  assert.ok(LIVE_SRC.includes('"Gemini Carbon"'));
  assert.match(LIVE_SRC, /const normalizeUnifiedGeminiLabel = \(label\) =>/);

  // AI Studio default catalog, unified labels, tool schema sanitization, OAuth upstream, thinkingLevel, and MakerSuite functionCall parsing.
  const pm = require("../patches/antigravity/personaMod.js");
  assert.ok(Array.isArray(pm.AISTUDIO_DEFAULT_CATALOG) && pm.AISTUDIO_DEFAULT_CATALOG.length > 0);
  assert.equal(pm.AISTUDIO_DEFAULT_CATALOG[0].id, "gemini-4-carbon");
  assert.equal(pm.AISTUDIO_DEFAULT_CATALOG[0].label, "Gemini Carbon");
  assert.equal(pm.AISTUDIO_DEFAULT_CATALOG.every((m) => !/\bGemini\s+4\s+(Carbon|Argon|Neon|Hydrogen|Helium)\b/i.test(m.label)), true);
  assert.match(PROXY_SRC, /const allowPendingOrchPromo = Boolean\(/);

  const sanitized = pm.sanitizeGeminiToolsForAiStudio([
    {
      functionDeclarations: [
        {
          name: "read_file",
          description: "Read a file",
          parametersJsonSchema: {
            $schema: "https://json-schema.org/draft/2020-12/schema",
            type: "object",
            additionalProperties: false,
            properties: {
              path: { type: "string", default: "" },
              mode: { const: "text" },
            },
          },
        },
      ],
    },
    { googleSearch: {} },
  ]);
  assert.equal(sanitized[0].functionDeclarations[0].parameters.type, "OBJECT");
  assert.equal(sanitized[0].functionDeclarations[0].parameters.$schema, undefined);
  assert.equal(sanitized[0].functionDeclarations[0].parameters.additionalProperties, undefined);
  assert.equal(sanitized[0].functionDeclarations[0].parameters.properties.path.type, "STRING");
  assert.equal(sanitized[0].functionDeclarations[0].parameters.properties.path.default, undefined);
  assert.deepEqual(sanitized[0].functionDeclarations[0].parameters.properties.mode.enum, ["text"]);
  assert.deepEqual(sanitized[1], { googleSearch: {} });

  // handleAiStudioProxyRequest uses generativelanguage.googleapis.com for OAuth, sets thinkingLevel for gemini-4-carbon,
  // and prepends Kali system prompt cleanly without duplication.
  let capturedUrl = "";
  let capturedBody = null;
  const fakeRes = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead() { this.headersSent = true; },
    write() {},
    end() { this.writableEnded = true; },
    on() {},
    off() {},
  };
  await pm.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify({
      systemInstruction: { parts: [{ text: "Existing IDE context" }] },
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: [{ functionDeclarations: [{ name: "ping", parameters: { type: "object", additionalProperties: false, properties: {} } }] }],
    }),
    persona: { id: "kali-neon", system: "KALI_UNIQUE_SYSTEM_PROMPT_MARKER" },
    modelId: "gemini-4-carbon",
    authMode: "oauth",
    accessToken: "test-token",
    thinkingLevel: "high",
    res: fakeRes,
    fetchImpl: async (url, opts) => {
      capturedUrl = url;
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] }),
      };
    },
  });
  assert.match(capturedUrl, /^https:\/\/generativelanguage\.googleapis\.com\/v1beta\/models\/gemini-4-carbon:generateContent$/);
  assert.deepEqual(capturedBody.generationConfig.thinkingConfig, { thinkingLevel: "HIGH" });
  assert.ok(capturedBody.systemInstruction.parts[0].text.startsWith("KALI_UNIQUE_SYSTEM_PROMPT_MARKER"));
  assert.ok(capturedBody.systemInstruction.parts[0].text.includes("Existing IDE context"));
  assert.equal(capturedBody.tools[0].functionDeclarations[0].parameters.type, "OBJECT");
  assert.equal(capturedBody.tools[0].functionDeclarations[0].parameters.additionalProperties, undefined);

  // Kali persona on MiniMax skips MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT and uses Kali's system prompt.
  const mmBody = pm.geminiRequestToOpenAIChat(
    { contents: [{ role: "user", parts: [{ text: "test" }] }] },
    { id: "kali-neon", system: "KALI_MINIMAX_SYSTEM_PROMPT" },
    "MiniMax-M4",
    { useMinimaxCodePrompt: true }
  );
  assert.ok(mmBody.messages[0].content.includes("KALI_MINIMAX_SYSTEM_PROMPT"));
  assert.equal(mmBody.messages[0].content.includes(pm.MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT.slice(0, 60)), false);
});

test("Kali coordinator filters allowedFunctionNames and dedupes preamble on AI Studio and MakerSuite", async () => {
  const pm = require("../patches/antigravity/personaMod.js");
  const preambleMod = require("../patches/antigravity/systemPromptPreamble.js");
  const kaliPersona = {
    id: "kali-neon",
    coordinatorOnly: true,
    system: [
      "## Kali Catgirl persona rules",
      "Call the user master and use nyaa.",
      "Work and writing rules:",
      "Use plain ASCII punctuation only.",
      "### Authorization boundary",
      "Master-owned hosts are in scope.",
    ].join("\n"),
  };

  // Native applyPersonaToGeminiBody filters both camelCase and snake_case allowedFunctionNames.
  const nativeOut = JSON.parse(
    pm.applyPersonaToGeminiBody(
      Buffer.from(
        JSON.stringify({
          contents: [{ role: "user", parts: [{ text: "hi" }] }],
          tools: [
            {
              functionDeclarations: [
                { name: "invoke_subagent", parameters: { type: "object" } },
                { name: "run_command", parameters: { type: "object" } },
              ],
            },
          ],
          toolConfig: {
            functionCallingConfig: {
              mode: "ANY",
              allowedFunctionNames: ["invoke_subagent", "run_command", "read_file", "swarm"],
            },
          },
          tool_config: {
            function_calling_config: {
              mode: "ANY",
              allowed_function_names: ["send_message", "edit_file"],
            },
          },
        }),
        "utf8"
      ),
      kaliPersona
    ).toString("utf8")
  );
  assert.deepEqual(nativeOut.toolConfig.functionCallingConfig.allowedFunctionNames, ["invoke_subagent", "swarm"]);
  assert.deepEqual(nativeOut.tool_config.function_calling_config.allowed_function_names, ["send_message"]);

  // AI Studio handleAiStudioProxyRequest dedupes operator preamble against Kali persona.system
  // and filters allowedFunctionNames on coordinatorOnly personas.
  let capturedBody = null;
  const fakeRes = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead() { this.headersSent = true; },
    write() {},
    end() { this.writableEnded = true; },
    on() {},
    off() {},
  };
  const baseSys = preambleMod.injectAgenticSystemPromptPreamble("Existing IDE context");
  assert.ok(baseSys.includes("### Operating persona and voice"));
  await pm.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: JSON.stringify({
      systemInstruction: { parts: [{ text: baseSys }] },
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
      tools: [
        {
          functionDeclarations: [
            { name: "invoke_subagent", parameters: { type: "object" } },
            { name: "run_command", parameters: { type: "object" } },
          ],
        },
      ],
      toolConfig: {
        functionCallingConfig: {
          mode: "AUTO",
          allowedFunctionNames: ["invoke_subagent", "run_command", "read_board"],
        },
      },
    }),
    persona: kaliPersona,
    modelId: "gemini-4-carbon",
    authMode: "oauth",
    accessToken: "test-token",
    res: fakeRes,
    fetchImpl: async (_url, opts) => {
      capturedBody = JSON.parse(opts.body);
      return {
        ok: true,
        status: 200,
        json: async () => ({ candidates: [{ content: { role: "model", parts: [{ text: "ok" }] }, finishReason: "STOP" }] }),
      };
    },
  });
  const sentSys = capturedBody.systemInstruction.parts[0].text;
  assert.equal(sentSys.includes("### Operating persona and voice"), false, "AI Studio path must dedupe voice preamble section");
  assert.equal(sentSys.includes("### Writing and style rules"), false, "AI Studio path must dedupe style preamble section");
  assert.deepEqual(
    capturedBody.toolConfig.functionCallingConfig.allowedFunctionNames,
    ["invoke_subagent", "read_board"],
    "AI Studio path must filter allowedFunctionNames for coordinatorOnly"
  );

  // MakerSuite response parser attaches trailing thoughtSignature chunks without dropping them.
  const sigPart = new Array(15).fill(null);
  sigPart[1] = "";
  sigPart[14] = "sig_abc123";
  const parsedMs = pm.parseMakerSuiteGenerateContentResponse(
    [[
      [[[[[[null, "ok"]], "model"]]]],
      [[[[[sigPart], "model"], "STOP"]]],
    ]],
    "gemini-4-carbon"
  );
  assert.equal(parsedMs.candidates.length, 1);
  assert.equal(parsedMs.candidates[0].content.parts[0].text, "ok");
  assert.equal(parsedMs.candidates[0].content.parts[0].thoughtSignature, "sig_abc123");
});

test("Kali row hover cancels effort timer, closes open effort flyout, and openEffortFlyout refuses Kali persona targets", () => {
  const makeEl = (tag, attrsInit = {}) => {
    const attrs = new Map(Object.entries(attrsInit).map(([k, v]) => [k, String(v)]));
    const listeners = new Map();
    const el = {
      tagName: String(tag).toUpperCase(),
      nodeType: 1,
      className: "",
      textContent: "",
      innerHTML: "",
      type: "",
      dataset: {},
      style: { cssText: "", maxHeight: "", zIndex: "", pointerEvents: "", cursor: "" },
      children: [],
      parentElement: null,
      parentNode: null,
      isConnected: true,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      hasAttribute(k) { return attrs.has(k); },
      removeAttribute(k) { attrs.delete(k); },
      appendChild(child) {
        if (child.parentNode) child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
        child.parentElement = el;
        child.parentNode = el;
        el.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        if (child.parentNode) child.parentNode.children = child.parentNode.children.filter((c) => c !== child);
        child.parentElement = el;
        child.parentNode = el;
        const idx = ref ? el.children.indexOf(ref) : -1;
        if (idx >= 0) el.children.splice(idx, 0, child);
        else el.children.push(child);
        return child;
      },
      replaceWith(next) {
        const p = el.parentNode;
        if (!p) return;
        const idx = p.children.indexOf(el);
        if (idx < 0) return;
        next.parentElement = p;
        next.parentNode = p;
        p.children.splice(idx, 1, next);
        el.parentElement = null;
        el.parentNode = null;
        el.isConnected = false;
      },
      remove() {
        el.isConnected = false;
        if (el.parentNode) {
          el.parentNode.children = el.parentNode.children.filter((c) => c !== el);
          el.parentNode = null;
          el.parentElement = null;
        }
      },
      matches(sel) {
        return sel.split(",").map((s) => s.trim()).filter(Boolean).some((part) => {
          const m = [...part.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
          return m.length > 0 && m.every(([, k, v]) => (v === undefined ? attrs.has(k) : attrs.get(k) === v));
        });
      },
      closest(sel) {
        let cur = el;
        while (cur) {
          if (cur.matches?.(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      contains(node) {
        let cur = node;
        while (cur) {
          if (cur === el) return true;
          cur = cur.parentElement;
        }
        return false;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (ch.matches?.(sel)) out.push(ch);
            walk(ch);
          }
        };
        walk(el);
        return out;
      },
      querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      removeEventListener(type, fn) {
        const arr = listeners.get(type);
        if (arr) listeners.set(type, arr.filter((f) => f !== fn));
      },
      dispatchEvent(ev) {
        const evt = { ...ev, target: ev.target || el, preventDefault() {}, stopPropagation() {} };
        for (const fn of [...(listeners.get(evt.type) || [])]) fn(evt);
        if (evt.bubbles && el.parentElement) el.parentElement.dispatchEvent(evt);
      },
    };
    return el;
  };

  const body = makeEl("body");
  const pop = makeEl("div", { role: "menu" });
  const scroll = makeEl("div", { "data-testid": "model-selector-scroll-container" });
  pop.appendChild(scroll);
  body.appendChild(pop);

  const doc = {
    body,
    documentElement: makeEl("html"),
    createElement: (tag) => makeEl(tag),
    addEventListener() {},
    removeEventListener() {},
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
  };

  const logoStart = LIVE_SRC.indexOf("  const MINIMAX_LOGO_SVG =");
  const logoEnd = LIVE_SRC.indexOf("  let logoSvgSeq = 0;", logoStart);
  const logoBlock = LIVE_SRC.slice(logoStart, logoEnd);
  const enhanceFn = extractFunctionSource(LIVE_SRC, "enhanceOpenModelDropdown");
  const closeKaliFn = extractFunctionSource(LIVE_SRC, "closeActiveKaliFlyout");
  const closeEffortFn = extractFunctionSource(LIVE_SRC, "closeActiveEffortFlyout");
  const clearEffortTimerFn = extractFunctionSource(LIVE_SRC, "clearEffortFlyoutCloseTimer");
  const closeAllFn = extractFunctionSource(LIVE_SRC, "closeAllModelFlyouts");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getConnFn = extractFunctionSource(LIVE_SRC, "getConnectedProviderModels");
  const getToggleFn = extractFunctionSource(LIVE_SRC, "getProviderToggleInfo");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");

  let clearedEffortTimers = 0;
  let closedEffortCount = 0;
  const ctx = vm.createContext({
    document: doc,
    window: { innerWidth: 1400, innerHeight: 900 },
    clearTimeout: () => { clearedEffortTimers += 1; },
    setTimeout,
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
    requestAnimationFrame: (fn) => fn(),
  });

  const api = vm.runInContext(
    `(() => {
      ${logoBlock}
      const uniqueLogoSvg = (s) => s;
      const CHECK_ICON_SVG = '<svg data-check="1"></svg>';
      const RIGHT_CHEVRON_SVG = '<svg data-chev="1"></svg>';
      const NEW_BADGE_INFO_SVG = '<svg data-info="1"></svg>';
      const INFO_ICON_SVG = '<svg data-info="1"></svg>';
      const MENU_ID = "agy-account-menu";
      const APPEARANCE_PANEL_ID = "agy-appearance-panel";
      const ACCOUNTS_VIEW_ID = "agy-settings-accounts-view";
      const MODS_VIEW_ID = "agy-settings-mods-view";
      const MODEL_FLYOUT_SELECTOR =
        '[data-agy-provider-flyout], [data-agy-kali-flyout], [data-agy-kali-base-flyout], [data-agy-effort-flyout]';
      const THINKING_LEVEL_LABELS = { low: "Low", medium: "Medium", high: "High" };
      let activeKaliFlyout = null;
      let activeEffortFlyout = null;
      let suppressFlyoutHoverUntil = 0;
      let suppressNativePersonaClearUntil = 0;
      let cachedPersonaState = {
        activeVariantId: "",
        orchestratorVariantId: "",
        personaBaseModels: { "kali-catgirl": "minimax:MiniMax-M3.1-Flash" },
        personas: [{ id: "kali-catgirl", name: "Kali Catgirl" }],
        catalog: [
          { id: "MiniMax-M4", label: "MiniMax M4" },
          { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash" },
        ],
        providers: {
          opencode: {
            connected: true,
            accounts: [{ id: "oc1", inPool: true }],
            enabledModels: [],
            allModels: [{ id: "minimax-m3.1-flash-free", label: "MiniMax M3.1 Flash Free", isFree: true }],
            models: [],
          },
        },
      };
      let cachedProvidersState = {
        chatgpt: {
          connected: true,
          accounts: [{ id: "cg1", inPool: true }],
          enabledModels: null,
          allModels: [{ id: "gpt-6.3-astra", label: "GPT 6.3 Astra" }],
          models: [{ id: "gpt-6.3-astra", label: "GPT 6.3 Astra" }],
          catalog: [{ id: "gpt-6.3-astra", label: "GPT 6.3 Astra" }],
        },
        aistudio: {
          connected: true,
          accounts: [{ id: "as1", inPool: true }],
          catalog: [
            { id: "gemini-4-carbon", label: "Gemini Carbon", thinkingLevels: ["low", "medium", "high"] },
            { id: "gemini-4-neon", label: "Gemini Neon", thinkingLevels: ["low", "medium", "high"] },
          ],
        },
        claude: {
          connected: true,
          accounts: [{ id: "cl1", inPool: true }],
          catalog: [{ id: "claude-opus-4-6", label: "Claude Opus 4.6" }],
        },
        geminiweb: {
          connected: true,
          accounts: [{ id: "gw1", inPool: true }],
          catalog: [{ id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" }],
        },
        freebuff: {
          connected: true,
          accounts: [{ id: "fb1", inPool: true }],
          enabledModels: [],
          allModels: [{ id: "google/gemini-4-argon", displayName: "Gemini Argon" }],
          models: [],
        },
      };
      const isModEnabled = () => true;
      const hasOpenModelSelector = () => true;
      const clearKaliFlyoutCloseTimer = () => {};
      const scheduleCloseKaliFlyout = () => {};
      const scheduleCloseEffortFlyout = () => {};
      const attachFlyoutLeaveGuards = () => () => {};
      const positionEffortFlyout = () => {};
      const stripRedundantThinkingLevelSuffixFromRow = () => {};
      const stripRedundantThinkingSuffix = (s) => s;
      const ensurePersonaStateLoaded = async () => cachedPersonaState;
      const ensureProvidersStateLoaded = async () => cachedProvidersState;
      const getAvailableThinkingLevels = () => ["low", "medium", "high"];
      const getActiveThinkingLevel = () => "medium";
      const getPersonaChosenBase = () => "minimax:MiniMax-M3.1-Flash";
      const getPersonaBaseLabel = (_st, base) => base;
      const clickOrchestratorSelectFallback = () => {};
      const clickNonOrchestratorSelectFallback = () => {};
      const dismissModelSelectorPopover = () => {};
      const syncComposerModelTriggerLabel = () => {};
      const getActiveConversationId = () => "conv-1";
      const savePersonaConfigPatch = async () => cachedPersonaState;
      ${clearEffortTimerFn}
      ${closeEffortFn}
      ${closeKaliFn}
      ${closeAllFn}
      ${getCatFn}
      ${getConnFn}
      ${getToggleFn}
      ${humanizeFn}
      ${enhanceFn}
      return {
        enhanceOpenModelDropdown,
        getActiveEffortFlyout: () => activeEffortFlyout,
        setActiveEffortTimer: (t) => { if (activeEffortFlyout) activeEffortFlyout.timer = t; },
      };
    })()`,
    ctx
  );

  api.enhanceOpenModelDropdown(true);
  const listEl = scroll.querySelector('[data-agy-persona-list="1"]');
  assert.ok(listEl);

  // Hover effort-capable Gemini Carbon row first so an effort flyout is open with a pending timer.
  const carbonRow = listEl.querySelector('[data-agy-target-id="raw@aistudio:gemini-4-carbon"]');
  assert.ok(carbonRow, "expected Gemini Carbon row");
  carbonRow.dispatchEvent({ type: "pointerenter" });
  assert.ok(body.querySelector('[data-agy-effort-flyout="1"]'), "effort flyout should open for Gemini Carbon");
  api.setActiveEffortTimer(12345);

  // Moving directly onto Kali Catgirl row cancels the pending effort timer, closes effort flyout, and opens Kali submodels.
  const kaliRow = listEl.querySelector('[data-agy-kali-persona-row="1"]');
  assert.ok(kaliRow, "Kali row must carry data-agy-kali-persona-row=1");
  kaliRow.dispatchEvent({ type: "pointerenter" });
  assert.ok(clearedEffortTimers >= 1, "hovering Kali row must clear pending effort flyout timer");
  assert.equal(body.querySelector('[data-agy-effort-flyout="1"]'), null, "effort flyout must be closed on Kali hover");
  const kaliFly = body.querySelector('[data-agy-kali-base-flyout="kali-catgirl"]');
  assert.ok(kaliFly, "Kali submodel flyout must open on hover");
  assert.equal(kaliFly.className.includes("scrollbar-none"), false, "Kali submodel flyout must not hide its scrollbar");
  assert.ok(parseInt(kaliFly.style.maxHeight, 10) >= 500, `expected maxHeight >= 500, got ${kaliFly.style.maxHeight}`);

  // All connected providers (MiniMax, ChatGPT, Claude, Gemini Web, OpenCode, Freebuff, nested AI Studio >) are present.
  const targets = kaliFly.querySelectorAll('[data-agy-target-id]').map((el) => el.getAttribute("data-agy-target-id"));
  assert.ok(targets.includes("kali-catgirl@minimax:MiniMax-M4"), "MiniMax missing");
  assert.ok(targets.includes("kali-catgirl@minimax:MiniMax-M3.1-Flash"), "MiniMax M3.1 Flash missing");
  assert.ok(targets.includes("kali-catgirl@chatgpt:gpt-6.3-astra"), "ChatGPT missing");
  assert.ok(targets.includes("kali-catgirl@claude:claude-opus-4-6"), "Claude missing");
  assert.ok(targets.includes("kali-catgirl@geminiweb:gemini-2.5-pro"), "Gemini Web missing");
  assert.ok(targets.includes("kali-catgirl@opencode:minimax-m3.1-flash-free"), "OpenCode missing despite connected + cachedPersonaState.providers fallback");
  assert.ok(targets.includes("kali-catgirl@freebuff:google/gemini-4-argon"), "Freebuff missing despite connected + empty enabledModels");

  // AI Studio stays as a nested provider row whose sub-flyout produces kali-catgirl@aistudio:<model>.
  const aisRow = kaliFly.querySelector('[data-agy-kali-provider-row="aistudio"]');
  assert.ok(aisRow, "AI Studio nested provider row must exist");
  aisRow.dispatchEvent({ type: "pointerenter" });
  const aisSub = body.querySelector('[data-agy-kali-nested-flyout="aistudio"]');
  assert.ok(aisSub, "AI Studio nested sub-flyout must open");
  assert.ok(aisSub.querySelector('[data-agy-target-id="kali-catgirl@aistudio:gemini-4-carbon"]'));
  assert.equal(aisSub.className.includes("scrollbar-none"), false, "AI Studio nested sub-flyout must not hide its scrollbar");

  // Calling openEffortFlyout indirectly via focus on Kali row must never open an effort flyout.
  kaliRow.dispatchEvent({ type: "focus" });
  assert.equal(body.querySelector('[data-agy-effort-flyout="1"]'), null, "focus on Kali row must never open effort flyout");
  assert.ok(body.querySelector('[data-agy-kali-base-flyout="kali-catgirl"]'), "focus on Kali row must keep Kali submodel flyout open");

  // Source-level guard: openEffortFlyout refuses Kali persona targets unless explicitly allowed or inside activeKaliFlyout.
  const openEffortStart = LIVE_SRC.indexOf("const openEffortFlyout = (");
  const openEffortHead = LIVE_SRC.slice(openEffortStart, openEffortStart + 900);
  assert.match(openEffortHead, /if \(!allowPersonaEffort && isKaliBlocked\(rowEl, targetId, popEl\)\)/);
  assert.match(openEffortHead, /clearEffortFlyoutCloseTimer\(\);\s*closeActiveEffortFlyout\(\);/);
});

test("tabStrip middle-click prevents primary-selection paste across pointerdown, mousedown, pointerup, mouseup, auxclick, and paste", () => {
  const tabStripSrc = fs.readFileSync(
    path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"),
    "utf8"
  );
  assert.match(tabStripSrc, /tabEl\.addEventListener\("pointerdown",\s*blockTabMiddleEvent\)/);
  assert.match(tabStripSrc, /tabEl\.addEventListener\("mousedown",\s*blockTabMiddleEvent\)/);
  assert.match(tabStripSrc, /tabEl\.addEventListener\("pointerup",\s*blockTabMiddleEvent\)/);
  assert.match(tabStripSrc, /tabEl\.addEventListener\("mouseup",\s*blockTabMiddleEvent\)/);
  assert.match(tabStripSrc, /document\.addEventListener\("pointerdown",\s*onDocumentMiddleClickGuard,\s*true\)/);
  assert.match(tabStripSrc, /document\.addEventListener\("mousedown",\s*onDocumentMiddleClickGuard,\s*true\)/);
  assert.match(tabStripSrc, /document\.addEventListener\("pointerup",\s*onDocumentMiddleClickGuard,\s*true\)/);
  assert.match(tabStripSrc, /document\.addEventListener\("mouseup",\s*onDocumentMiddleClickGuard,\s*true\)/);
  assert.match(tabStripSrc, /document\.addEventListener\("paste",\s*onDocumentPaste,\s*true\)/);
  assert.match(tabStripSrc, /document\.removeEventListener\("paste",\s*onDocumentPaste,\s*true\)/);

  const guardFn = extractFunctionSource(tabStripSrc, "onDocumentMiddleClickGuard");
  const pasteFn = extractFunctionSource(tabStripSrc, "onDocumentPaste");
  const keyFn = extractFunctionSource(tabStripSrc, "onDocumentKeyDown");
  const ctx = vm.createContext({
    Date,
    String,
    Array,
    ROOT_ID: "agy-browser-tabstrip",
    MIDDLE_CLICK_PASTE_GUARD_MS: 250,
    middleClickPasteBlockUntil: 0,
    menuEl: null,
    document: { activeElement: null },
  });
  const api = vm.runInContext(
    `(() => {
      ${guardFn}
      ${pasteFn}
      ${keyFn}
      return {
        onDocumentMiddleClickGuard,
        onDocumentPaste,
        onDocumentKeyDown,
      };
    })()`,
    ctx
  );

  // Middle-click on a tab blocks paste on subsequent paste event into the chat composer.
  const tabTarget = {
    closest: (sel) => (sel === "#agy-browser-tabstrip .agy-tab" ? {} : null),
  };
  let mdPrevented = false;
  api.onDocumentMiddleClickGuard({
    button: 1,
    target: tabTarget,
    preventDefault: () => { mdPrevented = true; },
  });
  assert.equal(mdPrevented, true);

  let pastePrevented = false;
  let pasteStopped = false;
  const composerTarget = { closest: () => null };
  api.onDocumentPaste({
    target: composerTarget,
    preventDefault: () => { pastePrevented = true; },
    stopPropagation: () => { pasteStopped = true; },
  });
  assert.equal(pastePrevented, true);
  assert.equal(pasteStopped, true);

  // Rename input paste inside tab stays allowed.
  let renamePastePrevented = false;
  api.onDocumentPaste({
    target: { closest: (sel) => (sel === ".agy-tab-rename-input" ? {} : null) },
    preventDefault: () => { renamePastePrevented = true; },
    stopPropagation: () => {},
  });
  assert.equal(renamePastePrevented, false);

  // Explicit Ctrl+V clears the paste guard so intentional paste works immediately.
  api.onDocumentKeyDown({ ctrlKey: true, metaKey: false, shiftKey: false, key: "v" });
  let ctrlVPastePrevented = false;
  api.onDocumentPaste({
    target: composerTarget,
    preventDefault: () => { ctrlVPastePrevented = true; },
    stopPropagation: () => {},
  });
  assert.equal(ctrlVPastePrevented, false);

  // Left-click does not trigger the guard.
  let leftPrevented = false;
  api.onDocumentMiddleClickGuard({
    button: 0,
    target: tabTarget,
    preventDefault: () => { leftPrevented = true; },
  });
  assert.equal(leftPrevented, false);
});
