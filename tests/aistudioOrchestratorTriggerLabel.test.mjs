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

class MiniTextNode {
  constructor(value) {
    this.nodeType = 3;
    this.nodeValue = String(value);
    this.parentNode = null;
  }
  get parentElement() {
    return this.parentNode && this.parentNode.nodeType === 1 ? this.parentNode : null;
  }
}

class MiniElement {
  constructor(tagName) {
    this.nodeType = 1;
    this.tagName = String(tagName || "DIV").toUpperCase();
    this.attrs = new Map();
    this.dataset = {};
    this.style = {};
    this.childNodes = [];
    this.parentNode = null;
    this.isConnected = true;
    this._innerHTML = "";
    this.classList = {
      contains: (cls) => String(this.className || "").split(/\s+/).includes(cls),
    };
  }
  get className() {
    return this.attrs.get("class") || "";
  }
  set className(v) {
    this.attrs.set("class", String(v || ""));
  }
  get firstChild() {
    return this.childNodes[0] || null;
  }
  get children() {
    return this.childNodes.filter((n) => n.nodeType === 1);
  }
  get nextSibling() {
    if (!this.parentNode) return null;
    const idx = this.parentNode.childNodes.indexOf(this);
    return idx >= 0 ? this.parentNode.childNodes[idx + 1] || null : null;
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v || "");
    this.childNodes = [];
    if (/<svg\b/i.test(this._innerHTML)) {
      const svg = new MiniElement("svg");
      this.appendChild(svg);
    }
  }
  get textContent() {
    let out = "";
    for (const ch of this.childNodes) {
      if (ch.nodeType === 3) out += ch.nodeValue;
      else if (ch.nodeType === 1) out += ch.textContent;
    }
    return out;
  }
  getAttribute(k) {
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      if (this.dataset[camel] !== undefined) return String(this.dataset[camel]);
    }
    return this.attrs.has(k) ? this.attrs.get(k) : null;
  }
  setAttribute(k, v) {
    const str = String(v);
    this.attrs.set(k, str);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[camel] = str;
    }
  }
  removeAttribute(k) {
    this.attrs.delete(k);
    if (k.startsWith("data-")) {
      const camel = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      delete this.dataset[camel];
    }
  }
  appendChild(node) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    this.childNodes.push(node);
    return node;
  }
  insertBefore(node, refNode) {
    if (node.parentNode) node.parentNode.removeChild(node);
    node.parentNode = this;
    if (!refNode) {
      this.childNodes.push(node);
      return node;
    }
    const idx = this.childNodes.indexOf(refNode);
    if (idx < 0) this.childNodes.push(node);
    else this.childNodes.splice(idx, 0, node);
    return node;
  }
  removeChild(node) {
    const idx = this.childNodes.indexOf(node);
    if (idx >= 0) {
      this.childNodes.splice(idx, 1);
      node.parentNode = null;
    }
    return node;
  }
  remove() {
    if (this.parentNode) this.parentNode.removeChild(this);
  }
  contains(other) {
    let cur = other;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  matches(sel) {
    return sel
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .some((part) => this._matchesSingle(part));
  }
  _matchesSingle(part) {
    if (part === "span" || part === "div" || part === "svg" || part === "img" || part === "button") {
      return this.tagName.toLowerCase() === part;
    }
    if (part === ".google-symbols") {
      return this.classList.contains("google-symbols");
    }
    const tagAttr = part.match(/^([a-z0-9]+)?\[([a-z0-9_-]+)(?:="([^"]*)")?\]$/i);
    if (tagAttr) {
      if (tagAttr[1] && this.tagName.toLowerCase() !== tagAttr[1].toLowerCase()) return false;
      const val = this.getAttribute(tagAttr[2]);
      if (tagAttr[3] !== undefined) return val === tagAttr[3];
      return val !== null;
    }
    return false;
  }
  closest(sel) {
    let cur = this;
    while (cur && cur.nodeType === 1) {
      if (cur.matches(sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const visit = (node) => {
      for (const ch of node.childNodes) {
        if (ch.nodeType === 1) {
          if (ch.matches(sel)) out.push(ch);
          visit(ch);
        }
      }
    };
    visit(this);
    return out;
  }
  querySelector(sel) {
    return this.querySelectorAll(sel)[0] || null;
  }
}

function createTriggerDom({ withPlannerSpan = true, isOrchestrator = true, initialMain = "Orchestrator", initialSub = " Gemini Neon" } = {}) {
  const modelBtn = new MiniElement("button");
  modelBtn.setAttribute("data-testid", "model-selector-trigger");
  if (isOrchestrator) {
    modelBtn.setAttribute("data-model-label", `${initialMain}${withPlannerSpan ? initialSub : ""}`);
    modelBtn.setAttribute("aria-label", `${initialMain}${withPlannerSpan ? initialSub : ""}`);
  } else {
    modelBtn.setAttribute("data-model-label", initialMain);
    modelBtn.setAttribute("aria-label", initialMain);
  }

  const origSvg = new MiniElement("svg");
  modelBtn.appendChild(origSvg);

  const labelEl = new MiniElement("span");
  labelEl.setAttribute("data-testid", "model-selector-trigger-label");
  const mainText = new MiniTextNode(initialMain);
  labelEl.appendChild(mainText);

  let plannerSpan = null;
  let plannerText = null;
  if (withPlannerSpan) {
    plannerSpan = new MiniElement("span");
    plannerSpan.className = "opacity-70";
    plannerText = new MiniTextNode(initialSub);
    plannerSpan.appendChild(plannerText);
    labelEl.appendChild(plannerSpan);
  }
  modelBtn.appendChild(labelEl);

  const document = {
    body: new MiniElement("body"),
    createElement(tag) {
      return new MiniElement(tag);
    },
    querySelector(sel) {
      if (sel.includes("model-selector-trigger")) return modelBtn;
      return null;
    },
    querySelectorAll() {
      return [];
    },
    createTreeWalker(root) {
      const textNodes = [];
      const walk = (n) => {
        for (const ch of n.childNodes || []) {
          if (ch.nodeType === 3) textNodes.push(ch);
          else if (ch.nodeType === 1) walk(ch);
        }
      };
      walk(root);
      let i = 0;
      return {
        nextNode() {
          return i < textNodes.length ? textNodes[i++] : null;
        },
      };
    },
  };

  return { document, modelBtn, labelEl, mainText, plannerSpan, plannerText };
}

function getVisibleTriggerText(labelEl) {
  let out = "";
  const walk = (node) => {
    for (const ch of node.childNodes) {
      if (ch.nodeType === 3) {
        out += ch.nodeValue;
      } else if (ch.nodeType === 1) {
        if (ch.style.display === "none") continue;
        if (ch.getAttribute("data-agy-orch-family-icon") === "1") continue;
        walk(ch);
      }
    }
  };
  walk(labelEl);
  return out.replace(/\s+/g, " ").trim();
}

function createTriggerHarness(dom, providersState = {}) {
  const fns = [
    "humanizeModelId",
    "getProviderCatalog",
    "getProviderModelLabel",
    "getPersonaChosenBase",
    "getPersonaBaseLabel",
    "resolveModelFamily",
    "getFamilyLogoAssets",
    "resolvePersonaDisplayInfo",
    "findFirstTextNode",
    "syncComposerModelTriggerLabel",
  ]
    .map((name) => extractFunctionSource(LIVE_SRC, name))
    .join("\n\n");

  const svgStub = (id) => `<svg data-id="${id}"></svg>`;
  const uriStub = (id) => "data:image/svg+xml;charset=utf-8," + encodeURIComponent(svgStub(id));

  const ctx = vm.createContext({
    document: dom.document,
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
    THINKING_LEVEL_LABELS: { low: "Low", medium: "Medium", high: "High", xhigh: "XHigh" },
    MINIMAX_LOGO_SVG: svgStub("minimax"),
    MINIMAX_LOGO_DATA_URI: uriStub("minimax"),
    CLAUDE_LOGO_SVG: svgStub("claude"),
    CLAUDE_LOGO_DATA_URI: uriStub("claude"),
    AISTUDIO_LOGO_SVG: svgStub("aistudio"),
    AISTUDIO_LOGO_DATA_URI: uriStub("aistudio"),
    GEMINI_LOGO_SVG: svgStub("gemini"),
    GEMINI_LOGO_DATA_URI: uriStub("gemini"),
    OPENAI_LOGO_SVG: svgStub("openai"),
    OPENAI_LOGO_DATA_URI: uriStub("openai"),
    OPENCODE_LOGO_SVG: svgStub("opencode"),
    OPENCODE_LOGO_DATA_URI: uriStub("opencode"),
    FREEBUFF_LOGO_SVG: svgStub("freebuff"),
    FREEBUFF_LOGO_DATA_URI: uriStub("freebuff"),
    DEEPSEEK_LOGO_SVG: svgStub("deepseek"),
    DEEPSEEK_LOGO_DATA_URI: uriStub("deepseek"),
    QWEN_LOGO_SVG: svgStub("qwen"),
    QWEN_LOGO_DATA_URI: uriStub("qwen"),
    GLM_LOGO_SVG: svgStub("glm"),
    GLM_LOGO_DATA_URI: uriStub("glm"),
    MISTRAL_LOGO_SVG: svgStub("mistral"),
    MISTRAL_LOGO_DATA_URI: uriStub("mistral"),
    NEMOTRON_LOGO_SVG: svgStub("nemotron"),
    NEMOTRON_LOGO_DATA_URI: uriStub("nemotron"),
    MIMO_LOGO_SVG: svgStub("mimo"),
    MIMO_LOGO_DATA_URI: uriStub("mimo"),
    HUNYUAN_LOGO_SVG: svgStub("hunyuan"),
    HUNYUAN_LOGO_DATA_URI: uriStub("hunyuan"),
    KIMI_LOGO_SVG: svgStub("kimi"),
    KIMI_LOGO_DATA_URI: uriStub("kimi"),
    LLAMA_LOGO_SVG: svgStub("llama"),
    LLAMA_LOGO_DATA_URI: uriStub("llama"),
    GROK_LOGO_SVG: svgStub("grok"),
    GROK_LOGO_DATA_URI: uriStub("grok"),
    STEP_LOGO_SVG: svgStub("step"),
    STEP_LOGO_DATA_URI: uriStub("step"),
    YI_LOGO_SVG: svgStub("yi"),
    YI_LOGO_DATA_URI: uriStub("yi"),
    COHERE_LOGO_SVG: svgStub("cohere"),
    COHERE_LOGO_DATA_URI: uriStub("cohere"),
    KALI_LOGO_SVG: svgStub("kali"),
    KALI_LOGO_DATA_URI: uriStub("kali"),
    uniqueLogoSvg: (s) => s,
    isModEnabled: () => true,
    getActiveConversationId: () => "conv-test-1",
    getCachedModelSelectorTrigger: () => dom.modelBtn,
    getActiveThinkingLevel: (state) => String(state?.thinkingLevel || "").trim(),
    getPinnedOrchestratorVariant: () => null,
    getCachedPersonaStateForConv: () => null,
    refreshPersonaStateCache: async () => null,
    savePersonaConfigPatch: async () => ({}),
    cachedProvidersState: providersState,
  });

  return vm.runInContext(
    `(() => {
      let cachedPersonaState = null;
      let latestConfig = null;
      let lastActiveConversationId = "conv-test-1";
      let composerTriggerWriteGen = 0;
      let personaStatePromise = null;
      let personaStateInFlightConvId = null;
      let cachedNativeGeminiIconSrc = "";
      let preloadedNativeGeminiImg = null;
      ${fns}
      return {
        setPersonaState(st) { cachedPersonaState = st; },
        getPersonaBaseLabel,
        resolvePersonaDisplayInfo,
        syncComposerModelTriggerLabel,
      };
    })()`,
    ctx
  );
}

test("Orchestrator trigger keeps AI Studio base model visible across repeated sync passes after inline SVG icon injection", () => {
  const dom = createTriggerDom({ withPlannerSpan: true, isOrchestrator: true });
  const api = createTriggerHarness(dom, {
    aistudio: {
      connected: true,
      catalog: [
        { id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro" },
        { id: "gemini-4-neon-xhigh", label: "Gemini Neon (XHigh)" },
      ],
    },
    claude: {
      connected: true,
      catalog: [{ id: "claude-sonnet-4-6", displayName: "Claude Sonnet 4.6" }],
    },
    chatgpt: {
      connected: true,
      catalog: [{ id: "gpt-5.4", displayName: "GPT-5.4" }],
    },
  });

  const cases = [
    {
      activeVariantId: "raw@aistudio:gemini-2.5-pro",
      expectedVisible: "Orchestrator Gemini 2.5 Pro",
      expectedSub: " Gemini 2.5 Pro",
    },
    {
      activeVariantId: "raw@aistudio:models/gemini-2.5-pro",
      expectedVisible: "Orchestrator Gemini 2.5 Pro",
      expectedSub: " Gemini 2.5 Pro",
    },
    {
      activeVariantId: "raw@aistudio:gemini-4-neon-xhigh",
      expectedVisible: "Orchestrator Gemini Neon (XHigh)",
      expectedSub: " Gemini Neon (XHigh)",
    },
    {
      activeVariantId: "raw@aistudio:",
      expectedVisible: "Orchestrator AI Studio",
      expectedSub: " AI Studio",
    },
    {
      activeVariantId: "raw@geminiweb:gemini-2.5-pro",
      expectedVisible: "Orchestrator Gemini 2.5 Pro",
      expectedSub: " Gemini 2.5 Pro",
    },
    {
      activeVariantId: "raw@minimax:MiniMax-M4",
      expectedVisible: "Orchestrator MiniMax M4",
      expectedSub: " MiniMax M4",
    },
    {
      activeVariantId: "raw@claude:claude-sonnet-4-6",
      expectedVisible: "Orchestrator Claude Sonnet 4.6",
      expectedSub: " Claude Sonnet 4.6",
    },
    {
      activeVariantId: "raw@chatgpt:gpt-5.4",
      expectedVisible: "Orchestrator GPT-5.4",
      expectedSub: " GPT-5.4",
    },
  ];

  for (const tc of cases) {
    api.setPersonaState({
      conversationId: "conv-test-1",
      activeVariantId: "",
      thinkingLevel: "",
      orchestratorVariantId: tc.activeVariantId,
      orchestratorThinkingLevel: "",
      personas: [],
      catalog: [{ id: "MiniMax-M4", label: "MiniMax M4" }],
    });

    // Run 3 sync passes: pass 1 injects <span data-agy-orch-family-icon="1"> into labelEl;
    // pass 2 and pass 3 must not mistake the icon span for plannerSpan or hide plannerSpan.
    api.syncComposerModelTriggerLabel();
    api.syncComposerModelTriggerLabel();
    api.syncComposerModelTriggerLabel();

    const iconEl = dom.labelEl.querySelector('[data-agy-orch-family-icon="1"]');
    assert.ok(iconEl, `expected injected icon inside labelEl for ${tc.activeVariantId}`);
    assert.notEqual(iconEl.style.display, "none", `icon span must stay visible for ${tc.activeVariantId}`);
    assert.notEqual(dom.plannerSpan.style.display, "none", `planner span must not be hidden for ${tc.activeVariantId}`);
    assert.equal(dom.plannerText.nodeValue, tc.expectedSub, `planner span text for ${tc.activeVariantId}`);
    assert.equal(getVisibleTriggerText(dom.labelEl), tc.expectedVisible, `visible trigger text for ${tc.activeVariantId}`);
    assert.equal(dom.modelBtn.getAttribute("aria-label"), tc.expectedVisible, `aria-label for ${tc.activeVariantId}`);
  }
});

test("Orchestrator trigger without nested planner span does not truncate AI Studio label to bare Orchestrator on second sync", () => {
  const dom = createTriggerDom({ withPlannerSpan: false, isOrchestrator: true, initialMain: "Orchestrator" });
  const api = createTriggerHarness(dom, {
    aistudio: {
      connected: true,
      catalog: [{ id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro" }],
    },
  });

  api.setPersonaState({
    conversationId: "conv-test-1",
    activeVariantId: "",
    thinkingLevel: "",
    orchestratorVariantId: "raw@aistudio:gemini-2.5-pro",
    orchestratorThinkingLevel: "",
    personas: [],
    catalog: [],
  });

  api.syncComposerModelTriggerLabel();
  api.syncComposerModelTriggerLabel();
  api.syncComposerModelTriggerLabel();

  const iconEl = dom.labelEl.querySelector('[data-agy-orch-family-icon="1"]');
  assert.ok(iconEl, "expected inline SVG icon span injected into labelEl");
  assert.notEqual(iconEl.style.display, "none", "icon span must stay visible");
  assert.equal(dom.mainText.nodeValue, "Orchestrator Gemini 2.5 Pro");
  assert.equal(getVisibleTriggerText(dom.labelEl), "Orchestrator Gemini 2.5 Pro");
});

test("Non-orchestrator trigger with inline SVG icon keeps icon visible and updates effort span cleanly", () => {
  const dom = createTriggerDom({
    withPlannerSpan: true,
    isOrchestrator: false,
    initialMain: "Gemini Neon",
    initialSub: " High",
  });
  const api = createTriggerHarness(dom, {
    aistudio: {
      connected: true,
      catalog: [{ id: "gemini-2.5-pro", displayName: "Gemini 2.5 Pro" }],
    },
  });

  // Without effort label: plannerSpan hidden, injected icon span stays visible.
  api.setPersonaState({
    conversationId: "conv-test-1",
    activeVariantId: "raw@aistudio:gemini-2.5-pro",
    thinkingLevel: "",
    personas: [],
    catalog: [],
  });
  api.syncComposerModelTriggerLabel();
  api.syncComposerModelTriggerLabel();

  const iconEl = dom.labelEl.querySelector('[data-agy-orch-family-icon="1"]');
  assert.ok(iconEl, "expected inline SVG icon span");
  assert.notEqual(iconEl.style.display, "none", "inline SVG icon must not be hidden when effortLabel is empty");
  assert.equal(getVisibleTriggerText(dom.labelEl), "Gemini 2.5 Pro");

  // With effort label: effort span shows Medium, icon span stays untouched.
  api.setPersonaState({
    conversationId: "conv-test-1",
    activeVariantId: "raw@aistudio:gemini-2.5-pro",
    thinkingLevel: "medium",
    personas: [],
    catalog: [],
  });
  api.syncComposerModelTriggerLabel();
  api.syncComposerModelTriggerLabel();

  assert.notEqual(iconEl.style.display, "none", "inline SVG icon must stay visible with effortLabel");
  assert.notEqual(dom.plannerSpan.style.display, "none", "effort span must stay visible");
  assert.equal(getVisibleTriggerText(dom.labelEl), "Gemini 2.5 Pro Medium");
});
