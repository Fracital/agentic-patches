import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `Could not find ${marker} in live.js`);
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

class FakeClassList {
  constructor(el) {
    this.el = el;
  }
  _set() {
    return new Set(String(this.el.className || "").split(/\s+/).filter(Boolean));
  }
  add(...names) {
    const s = this._set();
    for (const n of names) s.add(n);
    this.el.className = [...s].join(" ");
  }
  remove(...names) {
    const s = this._set();
    for (const n of names) s.delete(n);
    this.el.className = [...s].join(" ");
  }
  contains(name) {
    return this._set().has(name);
  }
}

class FakeElement {
  constructor(tagName) {
    this.tagName = String(tagName || "div").toUpperCase();
    this.id = "";
    this.className = "";
    this.type = "";
    this.value = "";
    this.placeholder = "";
    this.title = "";
    this.checked = false;
    this.disabled = false;
    this.hidden = false;
    this.style = {};
    this.dataset = new Proxy(
      {},
      {
        get: (target, prop) => target[prop],
        set: (target, prop, value) => {
          target[prop] = String(value);
          if (typeof prop === "string") {
            const attrName =
              "data-" +
              prop.replace(/[A-Z]/g, (ch) => `-${ch.toLowerCase()}`);
            this.attributes.set(attrName, String(value));
          }
          return true;
        },
      }
    );
    this.attributes = new Map();
    this.children = [];
    this.parentElement = null;
    this._textContent = "";
    this._innerHTML = "";
    this._listeners = new Map();
    this.isConnected = true;
    this.classList = new FakeClassList(this);
  }
  get textContent() {
    if (this.children.length === 0) return this._textContent;
    return this.children.map((c) => c.textContent || "").join("");
  }
  set textContent(v) {
    this._textContent = String(v ?? "");
    this.children = [];
    this._innerHTML = "";
  }
  get innerHTML() {
    return this._innerHTML;
  }
  set innerHTML(v) {
    this._innerHTML = String(v ?? "");
    if (this._innerHTML === "") {
      this.children = [];
      this._textContent = "";
    }
  }
  setAttribute(k, v) {
    const key = String(k);
    const val = String(v);
    this.attributes.set(key, val);
    if (key === "id") this.id = val;
    if (key === "class") this.className = val;
    if (key.startsWith("data-")) {
      const camel = key
        .slice(5)
        .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this.dataset[camel] = val;
    }
  }
  getAttribute(k) {
    const key = String(k);
    if (key === "id") return this.id || null;
    if (key === "class") return this.className || null;
    return this.attributes.has(key) ? this.attributes.get(key) : null;
  }
  hasAttribute(k) {
    return this.attributes.has(String(k)) || (k === "id" && Boolean(this.id));
  }
  removeAttribute(k) {
    const key = String(k);
    this.attributes.delete(key);
    if (key === "id") this.id = "";
  }
  appendChild(child) {
    if (!child) return child;
    if (child.parentElement) child.parentElement.removeChild(child);
    child.parentElement = this;
    this.children.push(child);
    return child;
  }
  insertBefore(node, refNode) {
    if (!refNode) return this.appendChild(node);
    const idx = this.children.indexOf(refNode);
    if (idx < 0) return this.appendChild(node);
    if (node.parentElement) node.parentElement.removeChild(node);
    node.parentElement = this;
    this.children.splice(idx, 0, node);
    return node;
  }
  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx >= 0) {
      this.children.splice(idx, 1);
      child.parentElement = null;
    }
    return child;
  }
  remove() {
    if (this.parentElement) this.parentElement.removeChild(this);
    this.isConnected = false;
  }
  contains(other) {
    if (!other) return false;
    if (other === this) return true;
    return this.children.some((c) => c.contains(other));
  }
  addEventListener(type, fn) {
    if (!this._listeners.has(type)) this._listeners.set(type, []);
    this._listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this._listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  async dispatchEvent(ev) {
    const eventObj = ev && typeof ev === "object" ? ev : { type: String(ev) };
    if (typeof eventObj.preventDefault !== "function") eventObj.preventDefault = () => {};
    if (typeof eventObj.stopPropagation !== "function") eventObj.stopPropagation = () => {};
    const list = this._listeners.get(eventObj.type) || [];
    for (const fn of list) {
      await fn(eventObj);
    }
    return true;
  }
  focus() {
    this._focused = true;
  }
  matches(selector) {
    return String(selector)
      .split(",")
      .map((s) => s.trim())
      .some((part) => matchSimpleSelector(this, part));
  }
  closest(selector) {
    let cur = this;
    while (cur) {
      if (cur.matches(selector)) return cur;
      cur = cur.parentElement;
    }
    return null;
  }
  querySelectorAll(selector) {
    const out = [];
    const parts = String(selector)
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    const walk = (node) => {
      for (const ch of node.children) {
        if (parts.some((p) => matchSelector(ch, p))) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] || null;
  }
  getBoundingClientRect() {
    return { left: 100, top: 100, right: 300, bottom: 130, width: 200, height: 30 };
  }
}

function matchSimpleSelector(el, sel) {
  if (!el || !sel) return false;
  let rest = sel.trim();
  const tagMatch = rest.match(/^[a-zA-Z0-9-]+/);
  if (tagMatch) {
    if (el.tagName !== tagMatch[0].toUpperCase()) return false;
    rest = rest.slice(tagMatch[0].length);
  }
  const idMatches = [...rest.matchAll(/#([a-zA-Z0-9_-]+)/g)];
  for (const m of idMatches) {
    if (el.id !== m[1]) return false;
    rest = rest.replace(m[0], "");
  }
  const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:=["']?([^\]"']*)["']?)?\]/g)];
  for (const m of attrMatches) {
    const k = m[1].trim();
    const v = m[2];
    const actual = el.getAttribute(k);
    if (v === undefined) {
      if (actual === null) return false;
    } else if (actual !== v) {
      return false;
    }
    rest = rest.replace(m[0], "");
  }
  const clsMatches = [...rest.matchAll(/\.([a-zA-Z0-9_-]+)/g)];
  for (const m of clsMatches) {
    if (!el.classList.contains(m[1])) return false;
  }
  return true;
}

function matchSelector(el, sel) {
  const tokens = sel.trim().split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  if (!matchSimpleSelector(el, tokens[tokens.length - 1])) return false;
  let cur = el.parentElement;
  for (let i = tokens.length - 2; i >= 0; i -= 1) {
    let found = false;
    while (cur) {
      if (matchSimpleSelector(cur, tokens[i])) {
        found = true;
        cur = cur.parentElement;
        break;
      }
      cur = cur.parentElement;
    }
    if (!found) return false;
  }
  return true;
}

function createFakeDocument() {
  const body = new FakeElement("body");
  const doc = {
    body,
    documentElement: new FakeElement("html"),
    createElement: (tag) => new FakeElement(tag),
    getElementById: (id) => {
      if (body.id === id) return body;
      return body.querySelector(`#${id}`);
    },
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    querySelector: (sel) => body.querySelector(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  return doc;
}

test("Mods search filters rows by title/description/id, shows empty state, updates count pill, and restores cleanly", () => {
  const document = createFakeDocument();
  const modsView = document.createElement("div");
  modsView.id = "agy-settings-mods-view";
  document.body.appendChild(modsView);

  const applyFilterFn = extractFunctionSource(LIVE_SRC, "applyModsSearchFilter");
  const buildModsFn = extractFunctionSource(LIVE_SRC, "buildModsManagerContent");
  const renderModsFn = extractFunctionSource(LIVE_SRC, "renderModsViewContent");

  const ctx = vm.createContext({
    document,
    Element: FakeElement,
    HTMLElement: FakeElement,
    Event: class Event {
      constructor(type, opts = {}) {
        this.type = type;
        this.bubbles = Boolean(opts.bubbles);
      }
    },
  });

  const harness = vm.runInContext(
    `(() => {
      const MODS_VIEW_ID = "agy-settings-mods-view";
      const MOD_DEFINITIONS = [
        { id: "personaMod", title: "Persona Mod", description: "Custom personas and MiniMax models." },
        { id: "customTheme", title: "Custom Theme", description: "Apply animated WebGL backgrounds." },
        { id: "accountSwitcher", title: "Account Switcher", description: "Multi-account pool routing." },
      ];
      const DEFAULT_MODS = { personaMod: true, customTheme: true, accountSwitcher: false };
      let modsSearchQuery = "";
      let modsTabActive = true;
      const getModsState = () => ({ ...DEFAULT_MODS });
      const applyModsState = async () => {};
      const setModEnabled = async () => {};
      const ensureVoiceAgentUi = () => null;
      ${applyFilterFn}
      ${buildModsFn}
      ${renderModsFn}
      return {
        renderModsViewContent,
        applyModsSearchFilter,
        getQuery: () => modsSearchQuery,
      };
    })()`,
    ctx
  );

  harness.renderModsViewContent();
  const inlineInput = modsView.querySelector('[data-agy-mods-filter-input="1"]');
  const countPill = modsView.querySelector('[data-agy-mods-count-pill="1"]');
  assert.ok(inlineInput, "Inline mod filter input should be rendered");
  assert.equal(countPill.textContent, "2/3 on");

  // Filter by description keyword.
  inlineInput.value = "webgl";
  inlineInput.dispatchEvent({ type: "input" });
  const visibleByDesc = modsView
    .querySelectorAll(".agy-mod-row")
    .filter((r) => !r.hidden);
  assert.equal(visibleByDesc.length, 1);
  assert.equal(visibleByDesc[0].dataset.modId, "customTheme");
  assert.equal(countPill.textContent, "1/3 shown");

  // Filter by mod id.
  harness.applyModsSearchFilter("accountSwitcher");
  const visibleById = modsView
    .querySelectorAll(".agy-mod-row")
    .filter((r) => !r.hidden);
  assert.equal(visibleById.length, 1);
  assert.equal(visibleById[0].dataset.modId, "accountSwitcher");
  assert.equal(inlineInput.value, "accountSwitcher");

  // No-match state.
  harness.applyModsSearchFilter("nonexistent-xyz");
  const visibleNone = modsView
    .querySelectorAll(".agy-mod-row")
    .filter((r) => !r.hidden);
  assert.equal(visibleNone.length, 0);
  const emptyEl = modsView.querySelector('[data-agy-mods-empty="1"]');
  assert.ok(emptyEl && !emptyEl.hidden, "Empty state should be visible when no mods match");
  assert.ok(emptyEl.textContent.includes('No mods match "nonexistent-xyz".'));

  // Clear filter restores all rows and hides empty state.
  const clearBtn = emptyEl.querySelector("button");
  assert.ok(clearBtn, "Empty state should include a Clear filter button");
  clearBtn.dispatchEvent({ type: "click" });
  const visibleAfterClear = modsView
    .querySelectorAll(".agy-mod-row")
    .filter((r) => !r.hidden);
  assert.equal(visibleAfterClear.length, 3);
  assert.equal(emptyEl.hidden, true);
  assert.equal(countPill.textContent, "2/3 on");

  // Re-render preserves active search query cleanly.
  harness.applyModsSearchFilter("persona");
  harness.renderModsViewContent();
  const visibleAfterRerender = modsView
    .querySelectorAll(".agy-mod-row")
    .filter((r) => !r.hidden);
  assert.equal(visibleAfterRerender.length, 1);
  assert.equal(visibleAfterRerender[0].dataset.modId, "personaMod");

  // Verify live.js excludes MODS_VIEW_ID from sidebar settings-search stamping.
  assert.match(
    LIVE_SRC,
    /inp\.closest\(\s*`#\$\{APPEARANCE_PANEL_ID\},\s*#\$\{MODS_VIEW_ID\}/,
    "live.js should exclude MODS_VIEW_ID from settings-search wrapper stamping"
  );
});

test("OpenCode checklist card mounts in Models & Usage, sorts smartest-to-weakest, filters, and updates enabledModels", async () => {
  const document = createFakeDocument();
  const contentPane = document.createElement("div");
  document.body.appendChild(contentPane);

  const buildCardFn = extractFunctionSource(LIVE_SRC, "buildOpencodeFreeModelsCard");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const syncPanelFn = extractFunctionSource(LIVE_SRC, "syncModelsPersonaPanel");

  const calls = {
    api: [],
    dropdownRefreshes: [],
    usageRefreshes: 0,
    swarmSyncs: [],
  };

  let shouldFailPost = false;

  const ctx = vm.createContext({
    document,
    calls,
    shouldFailPost: () => shouldFailPost,
  });

  const allModels = [
    { id: "small-model", name: "Small Model", rankScore: 50, tierLabel: "C", contextWindow: 64000 },
    { id: "apex-model", name: "Apex Model", rankScore: 98, tierLabel: "S", contextWindow: 1000000 },
    { id: "mid-model", name: "Mid Model", rankScore: 76, tierLabel: "B", contextWindow: 256000 },
    { id: "pro-model", name: "Pro Model", rankScore: 90, tierLabel: "A", contextWindow: 200000 },
    { id: "fast-model", name: "Fast Model", rankScore: 68, tierLabel: "B", contextWindow: 128000 },
    { id: "nano-model", name: "Nano Model", rankScore: 40, tierLabel: "C", contextWindow: 32000 },
  ];

  const harness = vm.runInContext(
    `(() => {
      const MODS_VIEW_ID = "agy-settings-mods-view";
      const MODELS_PERSONA_PANEL_ID = "agy-models-persona-panel";
      const MODELS_HEADER_TITLES = ["models & usage"];
      const OPENCODE_LOGO_SVG = '<svg data-agy-model-logo="opencode"></svg>';
      const uniqueLogoSvg = (s) => s;
      let cachedPersonaState = {
        opencodeEnabledModels: [],
        opencodeAllModels: [],
        opencodeModels: [],
        activeVariantId: "",
      };
      let cachedProvidersState = {
        opencode: {
          connected: false,
          accounts: [],
          freeModelsEnabled: false,
          enabledModels: [],
          allModels: ${JSON.stringify(allModels)},
          models: [],
          catalog: [],
        },
      };
      const isModEnabled = () => false; // personaMod OFF
      const isModelsPaneActive = () => true;
      const removeModelsPersonaPanel = () => {
        const el = document.getElementById(MODELS_PERSONA_PANEL_ID);
        if (el) el.remove();
      };
      const buildPersonaModCard = () => {
        const d = document.createElement("div");
        d.setAttribute("data-agy-persona-mod-card", "1");
        return d;
      };
      const buildSystemPromptsCard = () => {
        const d = document.createElement("div");
        d.setAttribute("data-agy-sysprompt-card", "1");
        return d;
      };
      const insertPanelIntoNativeSettingsColumn = (pane, panel) => {
        pane.appendChild(panel);
      };
      const stampSettingsHost = () => {};
      const ensureProvidersStateLoaded = async () => cachedProvidersState;
      const personaApiFetch = async (apiPath, opts) => {
        calls.api.push({ apiPath, opts });
        if (shouldFailPost()) throw new Error("HTTP 500");
        const body = opts?.body || {};
        const pool = cachedProvidersState.opencode.allModels || [];
        let enabledSet = new Set(cachedProvidersState.opencode.enabledModels || []);
        if (Array.isArray(body.enabledModels)) {
          enabledSet = new Set(body.enabledModels.map(String));
        } else if (typeof body.modelId === "string") {
          if (body.enabled) enabledSet.add(body.modelId);
          else enabledSet.delete(body.modelId);
        }
        const nextModels = pool
          .filter((m) => enabledSet.has(m.id))
          .sort((a, b) => b.rankScore - a.rankScore);
        const nextEnabled = nextModels.map((m) => m.id);
        return {
          opencode: {
            ...cachedProvidersState.opencode,
            enabledModels: nextEnabled,
            models: nextModels,
            catalog: nextModels,
            freeModelsEnabled: nextEnabled.length > 0,
          },
        };
      };
      const enhanceOpenModelDropdown = (force) => {
        calls.dropdownRefreshes.push(Boolean(force));
      };
      const enhanceOpenUsagePopup = () => {
        calls.usageRefreshes += 1;
      };
      const orchestratorModelRolesPatch = {
        syncSwarmPersonaCustomModels: async (p, prov, opts) => {
          calls.swarmSyncs.push({
            enabledModels: [...(prov?.opencode?.enabledModels || [])],
            bypassBackoff: Boolean(opts?.bypassBackoff),
          });
        },
      };
      ${getCatFn}
      ${humanizeFn}
      ${buildCardFn}
      ${syncPanelFn}
      return {
        syncModelsPersonaPanel,
        getProvidersState: () => cachedProvidersState,
        getPersonaState: () => cachedPersonaState,
      };
    })()`,
    ctx
  );

  harness.syncModelsPersonaPanel({ contentPane });
  const card = contentPane.querySelector('[data-agy-opencode-free-card="1"]');
  assert.ok(card, "OpenCode card should mount even when personaMod is disabled and 0 paid accounts exist");
  assert.equal(
    contentPane.querySelector('[data-agy-persona-mod-card="1"]'),
    null,
    "personaMod card stays hidden when personaMod is off"
  );

  const statusPill = card.querySelector('[data-agy-opencode-free-status="1"]');
  assert.equal(statusPill.textContent, "0/6 on");

  // Checklist rows are sorted smartest -> weakest with tier label and formatted context window.
  const rows = card.querySelectorAll("[data-agy-opencode-model-row]");
  assert.deepEqual(
    rows.map((r) => r.getAttribute("data-agy-opencode-model-row")),
    ["apex-model", "pro-model", "mid-model", "fast-model", "small-model", "nano-model"]
  );
  assert.equal(rows[0].querySelector(".agy-opencode-tier-badge")?.textContent, "S");
  assert.equal(rows[0].querySelector(".agy-opencode-ctx")?.textContent, "1M");
  assert.equal(rows[2].querySelector(".agy-opencode-ctx")?.textContent, "256k");

  // Inline filter narrows checklist rows.
  const filterInput = card.querySelector('[data-agy-opencode-filter="1"]');
  filterInput.value = "apex";
  filterInput.dispatchEvent({ type: "input" });
  assert.equal(card.querySelectorAll("[data-agy-opencode-model-row]").length, 1);
  filterInput.value = "";
  filterInput.dispatchEvent({ type: "input" });
  assert.equal(card.querySelectorAll("[data-agy-opencode-model-row]").length, 6);

  // Tick a model -> posts { modelId, enabled: true }, updates caches, refreshes dropdown & swarm sync.
  const apexCb = card.querySelector('[data-agy-opencode-model-check="apex-model"]');
  apexCb.checked = true;
  await apexCb.dispatchEvent({ type: "change" });
  assert.equal(calls.api[0].apiPath, "/_agy/providers/opencode/enabled-models");
  assert.deepEqual(
    JSON.parse(JSON.stringify(calls.api[0].opts.body)),
    { modelId: "apex-model", enabled: true }
  );
  assert.deepEqual(JSON.parse(JSON.stringify(harness.getProvidersState().opencode.enabledModels)), ["apex-model"]);
  assert.deepEqual(JSON.parse(JSON.stringify(harness.getPersonaState().opencodeEnabledModels)), ["apex-model"]);
  assert.equal(statusPill.textContent, "1/6 on");
  assert.ok(calls.dropdownRefreshes.includes(true));
  assert.equal(calls.usageRefreshes, 1);
  assert.ok(calls.swarmSyncs.length >= 1);

  // Top 5 button ticks top 5 smartest models.
  const top5Btn = card.querySelector('[data-agy-opencode-top5="1"]');
  await top5Btn.dispatchEvent({ type: "click" });
  assert.deepEqual(JSON.parse(JSON.stringify(calls.api[1].opts.body.enabledModels)), [
    "apex-model",
    "pro-model",
    "mid-model",
    "fast-model",
    "small-model",
  ]);
  assert.equal(statusPill.textContent, "5/6 on");

  // Clear fails -> rolls back cleanly.
  shouldFailPost = true;
  const clearBtn = card.querySelector('[data-agy-opencode-clear="1"]');
  await clearBtn.dispatchEvent({ type: "click" });
  assert.equal(statusPill.textContent, "5/6 on");
  assert.equal(harness.getProvidersState().opencode.enabledModels.length, 5);
});

test("only ticked OpenCode models appear in main picker and Kali sub-model picker without Free badge", async () => {
  const document = createFakeDocument();
  const pop = document.createElement("div");
  pop.setAttribute("role", "menu");
  const scrollContainer = document.createElement("div");
  scrollContainer.setAttribute("data-testid", "model-selector-scroll-container");
  pop.appendChild(scrollContainer);
  document.body.appendChild(pop);

  const logoStart = LIVE_SRC.indexOf("  const MINIMAX_LOGO_SVG =");
  const logoEnd = LIVE_SRC.indexOf("  let logoSvgSeq = 0;", logoStart);
  const logoBlock = LIVE_SRC.slice(logoStart, logoEnd);

  const enhanceFn = extractFunctionSource(LIVE_SRC, "enhanceOpenModelDropdown");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getConnFn = extractFunctionSource(LIVE_SRC, "getConnectedProviderModels");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");

  const patches = [];
  const labelSyncs = [];

  const ctx = vm.createContext({
    document,
    Element: FakeElement,
    HTMLElement: FakeElement,
    KeyboardEvent: class KeyboardEvent {
      constructor(type, opts = {}) {
        this.type = type;
        this.key = opts.key || "";
      }
    },
    requestAnimationFrame: (fn) => fn(),
    patches,
    labelSyncs,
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
      const THINKING_LEVEL_LABELS = { off: "Off", low: "Low", medium: "Medium", high: "High" };
      let activeKaliFlyout = null;
      let activeEffortFlyout = null;
      let suppressNativePersonaClearUntil = 0;
      let cachedPersonaState = {
        activeVariantId: "",
        personaBaseModels: {},
        personas: [
          { id: "kali-neon", name: "Kali Neon" },
          { id: "kali-helium", name: "Kali Helium" },
        ],
        catalog: [],
      };
      let cachedProvidersState = {
        opencode: {
          connected: true,
          accounts: [{ id: "oc1", inPool: true }],
          freeModelsEnabled: true,
          enabledModels: ["minimax-m3.1-flash-free", "deepseek-v4.1-flash-free"],
          models: [
            { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", rankScore: 80, isFree: true },
            { id: "minimax-m3.1-flash-free", name: "MiniMax M3.1 Flash Free", rankScore: 92, isFree: true },
          ],
          allModels: [
            { id: "minimax-m3.1-flash-free", name: "MiniMax M3.1 Flash Free", rankScore: 92, isFree: true },
            { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", rankScore: 80, isFree: true },
            { id: "unticked-model", name: "Unticked OpenCode Model", rankScore: 60, isFree: false },
          ],
          catalog: [
            { id: "minimax-m3.1-flash-free", name: "MiniMax M3.1 Flash Free", rankScore: 92, isFree: true },
            { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", rankScore: 80, isFree: true },
          ],
        },
      };
      const isModEnabled = () => true;
      const findVisibleModelDropdownPopovers = () => document.querySelectorAll('[role="menu"]').filter((el) => !el.hasAttribute("data-agy-kali-flyout"));
      const closeAllModelFlyouts = () => {
        if (activeKaliFlyout?.el) activeKaliFlyout.el.remove();
        activeKaliFlyout = null;
      };
      const clearKaliFlyoutCloseTimer = () => {};
      const clearEffortFlyoutCloseTimer = () => {};
      const scheduleCloseKaliFlyout = () => {};
      const scheduleCloseEffortFlyout = () => {};
      const attachFlyoutLeaveGuards = () => () => {};
      const openEffortFlyout = () => {};
      const positionEffortFlyout = () => {};
      const ensurePersonaStateLoaded = async () => cachedPersonaState;
      const ensureProvidersStateLoaded = async () => cachedProvidersState;
      const getAvailableThinkingLevels = () => [];
      const getActiveThinkingLevel = () => "";
      const getPersonaChosenBase = (st, pid) => st?.personaBaseModels?.[pid] || "minimax:minimax-m3.1-flash";
      const getPersonaBaseLabel = (_st, base) => base;
      const clickOrchestratorSelectFallback = () => {};
      const clickNonOrchestratorSelectFallback = () => {};
      const syncComposerModelTriggerLabel = () => {
        labelSyncs.push(cachedPersonaState.activeVariantId);
      };
      const savePersonaConfigPatch = async (patch) => {
        patches.push(patch);
        cachedPersonaState = {
          ...cachedPersonaState,
          ...patch,
          personaBaseModels: {
            ...(cachedPersonaState.personaBaseModels || {}),
            ...(patch?.personaBaseModels || {}),
          },
        };
        syncComposerModelTriggerLabel();
        enhanceOpenModelDropdown(true);
        return cachedPersonaState;
      };
      ${getCatFn}
      ${getConnFn}
      ${humanizeFn}
      ${enhanceFn}
      return {
        enhanceOpenModelDropdown,
        getPersonaState: () => cachedPersonaState,
        resolveModelFamily,
      };
    })()`,
    ctx
  );

  harness.enhanceOpenModelDropdown(true);

  // Main dropdown: OpenCode renders as its own provider family submenu row.
  const ocFamilyRow = pop.querySelector('[data-agy-provider-family="opencode"]');
  assert.ok(ocFamilyRow, "OpenCode should appear as its own provider family submenu row in main dropdown");
  assert.equal(ocFamilyRow.querySelector('[data-agy-provider-count="1"]'), null, "OpenCode row must not show enabled/total counter badge");
  await ocFamilyRow.dispatchEvent({ type: "mouseenter" });
  const ocFlyout = document.body.querySelector('[data-agy-provider-flyout="opencode"]');
  assert.ok(ocFlyout, "OpenCode submenu flyout should open on hover");
  assert.equal(ocFlyout.querySelector('[data-agy-model-toggle="1"]'), null, "OpenCode submenu must not render checkboxes");
  assert.equal(ocFlyout.querySelector('[data-agy-model-enabled]'), null, "OpenCode submenu must not set data-agy-model-enabled");
  const mainOcRows = ocFlyout
    .querySelectorAll("[data-agy-target-id]")
    .filter((r) => String(r.getAttribute("data-agy-target-id") || "").startsWith("raw@opencode:"));
  assert.deepEqual(
    mainOcRows.map((r) => r.getAttribute("data-agy-target-id")),
    ["raw@opencode:minimax-m3.1-flash-free", "raw@opencode:deepseek-v4.1-flash-free"],
    "Only ticked OpenCode models should appear in OpenCode submenu, sorted smartest to weakest"
  );
  assert.equal(ocFlyout.querySelector('[data-agy-free-badge="1"]'), null, "Free pill badge must not be rendered");
  assert.equal(ocFlyout.querySelector('[data-agy-free-model="1"]'), null, "data-agy-free-model attribute must not be rendered");
  const mmRow = mainOcRows[0];
  const dsRow = mainOcRows[1];
  assert.equal(harness.resolveModelFamily("opencode", "minimax-m3.1-flash-free"), "minimax");
  assert.equal(harness.resolveModelFamily("opencode", "deepseek-v4.1-flash-free"), "deepseek");
  const mmIcon = mmRow.querySelector("[data-icon]");
  const dsIcon = dsRow.querySelector("[data-icon]");
  assert.ok(mmIcon.innerHTML.includes('data-agy-model-logo="minimax"'), "MiniMax model should get MiniMax family icon");
  assert.ok(dsIcon.innerHTML.includes('data-agy-model-logo="deepseek"'), "DeepSeek model should get DeepSeek family icon");
  assert.equal(ocFlyout.querySelector('[data-agy-target-id="raw@opencode:unticked-model"]'), null, "Unticked model must not appear");

  // Kali sub-model picker: open kali-neon flyout and select a ticked OpenCode model.
  const neonRow = pop.querySelector('[data-agy-target-id="kali-neon@minimax:minimax-m3.1-flash"]');
  assert.ok(neonRow, "Kali Neon row should be present in dropdown");
  await neonRow.dispatchEvent({ type: "mouseenter" });
  const neonFlyout = document.body.querySelector('[data-agy-kali-base-flyout="kali-neon"]');
  assert.ok(neonFlyout, "Kali Neon base model flyout should open");
  assert.equal(neonFlyout.querySelector('[data-agy-free-badge="1"]'), null, "Free badge must not appear in Kali flyout");
  const neonFreeRow = neonFlyout.querySelector(
    '[data-agy-target-id="kali-neon@opencode:minimax-m3.1-flash-free"]'
  );
  assert.ok(neonFreeRow, "Ticked OpenCode model should appear in Kali Neon flyout");
  assert.equal(neonFlyout.querySelector('[data-agy-target-id="kali-neon@opencode:unticked-model"]'), null);

  // Click updates activeVariantId + trigger synchronously before async save resolves.
  const clickPromise = neonFreeRow.dispatchEvent({ type: "click" });
  assert.equal(
    harness.getPersonaState().activeVariantId,
    "kali-neon@opencode:minimax-m3.1-flash-free"
  );
  assert.equal(labelSyncs[0], "kali-neon@opencode:minimax-m3.1-flash-free");
  await clickPromise;
  assert.equal(patches[0].activeVariantId, "kali-neon@opencode:minimax-m3.1-flash-free");
  assert.equal(patches[0].personaBaseModels["kali-neon"], "opencode:minimax-m3.1-flash-free");

  // Also verify kali-helium flyout includes ticked OpenCode models without Free badge.
  const heliumRow = pop.querySelector('[data-agy-target-id="kali-helium@minimax:minimax-m3.1-flash"]');
  assert.ok(heliumRow, "Kali Helium row should be present in dropdown");
  await heliumRow.dispatchEvent({ type: "mouseenter" });
  const heliumFlyout = document.body.querySelector('[data-agy-kali-base-flyout="kali-helium"]');
  assert.ok(heliumFlyout, "Kali Helium base model flyout should open");
  const heliumFreeRow = heliumFlyout.querySelector(
    '[data-agy-target-id="kali-helium@opencode:deepseek-v4.1-flash-free"]'
  );
  assert.ok(heliumFreeRow, "Ticked OpenCode model should appear in Kali Helium flyout");
  assert.equal(heliumFlyout.querySelector('[data-agy-free-badge="1"]'), null);
});

test("live.css defines styles for Mods search bar, empty state, and OpenCode checklist without Free badge", () => {
  for (const selector of [
    ".agy-mods-search-row",
    ".agy-mods-search-input",
    ".agy-mods-empty",
    ".agy-opencode-free-card",
    ".agy-opencode-free-status",
    ".agy-opencode-checklist",
    ".agy-opencode-model-row",
    ".agy-opencode-tier-badge",
    ".agy-opencode-ctx",
  ]) {
    assert.ok(LIVE_CSS.includes(selector), `Expected ${selector} in patches/antigravity/live.css`);
  }
  assert.ok(!LIVE_CSS.includes(".agy-free-model-badge"), ".agy-free-model-badge should be removed from live.css");
  assert.match(LIVE_CSS, /\.agy-opencode-checklist\s*\{[^}]*max-height:\s*260px/);
  assert.match(LIVE_CSS, /\.agy-opencode-checklist\s*\{[^}]*overscroll-behavior:\s*auto/);
});

test("isOrchestratorSubmenu does not reject popovers containing orchestrator-picker-effort", () => {
  const match = LIVE_SRC.match(/const hasOrchPickerRows =[\s\S]*?const isOrchestratorSubmenu =[\s\S]*?;/);
  assert.ok(match, "Expected hasOrchPickerRows and isOrchestratorSubmenu definition in live.js");
  assert.doesNotMatch(
    match[0],
    /orchestrator-picker-effort/,
    "isOrchestratorSubmenu must not exclude Orchestrator submenus that render effort options"
  );
});

test("Kali flyout leave guards stop propagation into flyouts and clean up on close", () => {
  const isInsideFn = extractFunctionSource(LIVE_SRC, "isTargetInsideAgyFlyout");
  const isHoveredFn = extractFunctionSource(LIVE_SRC, "isElHovered");
  const attachFn = extractFunctionSource(LIVE_SRC, "attachFlyoutLeaveGuards");
  const clearKaliFn = extractFunctionSource(LIVE_SRC, "clearKaliFlyoutCloseTimer");
  const closeKaliFn = extractFunctionSource(LIVE_SRC, "closeActiveKaliFlyout");
  const scheduleKaliFn = extractFunctionSource(LIVE_SRC, "scheduleCloseKaliFlyout");

  const makeEmitter = () => {
    const map = new Map();
    return {
      isConnected: true,
      hovered: false,
      addEventListener(type, fn, capture) {
        const key = `${type}:${capture ? "cap" : "bub"}`;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(fn);
      },
      removeEventListener(type, fn, capture) {
        const key = `${type}:${capture ? "cap" : "bub"}`;
        const list = map.get(key);
        if (!list) return;
        const idx = list.indexOf(fn);
        if (idx >= 0) list.splice(idx, 1);
      },
      dispatch(type, ev) {
        const list = [...(map.get(`${type}:cap`) || [])];
        for (const fn of list) {
          fn(ev);
          if (ev._stoppedImmediate) break;
        }
      },
      listenerCount(type, capture) {
        return (map.get(`${type}:${capture ? "cap" : "bub"}`) || []).length;
      },
      matches(sel) {
        return sel === ":hover" ? Boolean(this.hovered) : false;
      },
      setAttribute() {},
      remove() {
        this.isConnected = false;
      },
    };
  };

  const doc = makeEmitter();
  const popEl = makeEmitter();
  const flyEl = makeEmitter();
  const rowEl = makeEmitter();
  const timers = [];

  const ctx = vm.createContext({
    document: doc,
    setTimeout: (fn, ms) => {
      const id = timers.length + 1;
      timers.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const t = timers.find((x) => x.id === id);
      if (t) t.cleared = true;
    },
  });

  const api = vm.runInContext(
    `(() => {
      let activeKaliFlyout = null;
      let activeEffortFlyout = null;
      const FLYOUT_GUARD_EVENTS = ["pointerout", "pointerleave", "mouseout", "mouseleave"];
      ${isInsideFn}
      ${isHoveredFn}
      ${attachFn}
      ${clearKaliFn}
      ${closeKaliFn}
      ${scheduleKaliFn}
      return {
        open(el, row, pop) {
          const removeLeaveGuards = attachFlyoutLeaveGuards(pop);
          activeKaliFlyout = { el, row, popEl: pop, timer: null, onDocKey: null, removeLeaveGuards };
        },
        close: closeActiveKaliFlyout,
        schedule: scheduleCloseKaliFlyout,
        isOpen: () => Boolean(activeKaliFlyout),
      };
    })()`,
    ctx
  );

  api.open(flyEl, rowEl, popEl);
  assert.equal(popEl.listenerCount("pointerleave", true), 1);
  assert.equal(doc.listenerCount("mouseleave", true), 1);

  const flyoutChild = {
    closest(sel) {
      return sel.includes("data-agy-kali-flyout") ? flyEl : null;
    },
  };
  let parentHandlerCalled = false;
  const parentSpy = () => { parentHandlerCalled = true; };
  popEl.addEventListener("pointerleave", parentSpy, true);
  const leaveToFlyoutEv = {
    relatedTarget: flyoutChild,
    _stoppedImmediate: false,
    stopImmediatePropagation() {
      this._stoppedImmediate = true;
    },
    stopPropagation() {},
  };
  popEl.dispatch("pointerleave", leaveToFlyoutEv);
  assert.equal(leaveToFlyoutEv._stoppedImmediate, true, "Moving pointer onto Kali flyout must stopImmediatePropagation");
  assert.equal(parentHandlerCalled, false, "Parent submenu leave handler must not run when entering Kali flyout");
  popEl.removeEventListener("pointerleave", parentSpy, true);

  // Default delay is 360ms and timer does not close while flyout or row is hovered.
  api.schedule();
  assert.equal(timers[0].ms, 360, "scheduleCloseKaliFlyout default delay should be 360ms");
  flyEl.hovered = true;
  timers[0].fn();
  assert.equal(api.isOpen(), true, "Kali flyout must stay open while hovered");

  flyEl.hovered = false;
  rowEl.hovered = true;
  api.schedule();
  timers[1].fn();
  assert.equal(api.isOpen(), true, "Kali flyout must stay open while anchor row is hovered");

  rowEl.hovered = false;
  api.schedule();
  timers[2].fn();
  assert.equal(api.isOpen(), false, "Kali flyout should close once neither flyout nor row is hovered");
  assert.equal(popEl.listenerCount("pointerleave", true), 0, "popEl leave guard must be cleaned up on close");
  assert.equal(doc.listenerCount("mouseleave", true), 0, "document leave guard must be cleaned up on close");
});

test("clicking Kali chevron opens base-model flyout without closing menu", async () => {
  const document = createFakeDocument();
  const pop = document.createElement("div");
  pop.setAttribute("role", "menu");
  const scrollContainer = document.createElement("div");
  scrollContainer.setAttribute("data-testid", "model-selector-scroll-container");
  pop.appendChild(scrollContainer);
  document.body.appendChild(pop);

  const logoStart = LIVE_SRC.indexOf("  const MINIMAX_LOGO_SVG =");
  const logoEnd = LIVE_SRC.indexOf("  let logoSvgSeq = 0;", logoStart);
  const logoBlock = LIVE_SRC.slice(logoStart, logoEnd);
  const enhanceFn = extractFunctionSource(LIVE_SRC, "enhanceOpenModelDropdown");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getConnFn = extractFunctionSource(LIVE_SRC, "getConnectedProviderModels");
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");

  let escapeDispatched = false;
  pop.addEventListener("keydown", (ev) => {
    if (ev.key === "Escape") escapeDispatched = true;
  });

  const ctx = vm.createContext({
    document,
    Element: FakeElement,
    HTMLElement: FakeElement,
    KeyboardEvent: class KeyboardEvent {
      constructor(type, opts = {}) {
        this.type = type;
        this.key = opts.key || "";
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
      const THINKING_LEVEL_LABELS = { off: "Off", low: "Low", medium: "Medium", high: "High" };
      let activeKaliFlyout = null;
      let activeEffortFlyout = null;
      let suppressNativePersonaClearUntil = 0;
      let cachedPersonaState = {
        activeVariantId: "",
        personaBaseModels: {},
        personas: [{ id: "kali-neon", name: "Kali Neon" }],
        catalog: [{ id: "minimax-m3.1-flash", label: "MiniMax M3.1 Flash" }],
      };
      let cachedProvidersState = {};
      const isModEnabled = () => true;
      const findVisibleModelDropdownPopovers = () => document.querySelectorAll('[role="menu"]').filter((el) => !el.hasAttribute("data-agy-kali-flyout"));
      const closeAllModelFlyouts = () => {
        if (activeKaliFlyout?.el) activeKaliFlyout.el.remove();
        activeKaliFlyout = null;
      };
      const clearKaliFlyoutCloseTimer = () => {};
      const clearEffortFlyoutCloseTimer = () => {};
      const scheduleCloseKaliFlyout = () => {};
      const scheduleCloseEffortFlyout = () => {};
      const attachFlyoutLeaveGuards = () => () => {};
      const openEffortFlyout = () => {};
      const positionEffortFlyout = () => {};
      const ensurePersonaStateLoaded = async () => cachedPersonaState;
      const ensureProvidersStateLoaded = async () => cachedProvidersState;
      const getAvailableThinkingLevels = () => [];
      const getActiveThinkingLevel = () => "";
      const getPersonaChosenBase = () => "minimax:minimax-m3.1-flash";
      const getPersonaBaseLabel = (_st, base) => base;
      const clickOrchestratorSelectFallback = () => {};
      const clickNonOrchestratorSelectFallback = () => {};
      const syncComposerModelTriggerLabel = () => {};
      const savePersonaConfigPatch = async () => cachedPersonaState;
      ${getCatFn}
      ${getConnFn}
      ${humanizeFn}
      ${enhanceFn}
      return { enhanceOpenModelDropdown };
    })()`,
    ctx
  );

  harness.enhanceOpenModelDropdown(true);
  const neonRow = pop.querySelector('[data-agy-target-id="kali-neon@minimax:minimax-m3.1-flash"]');
  assert.ok(neonRow, "Kali Neon row should render");
  const chev = neonRow.querySelector('[data-agy-effort-chevron="1"]');
  assert.ok(chev, "Inactive Kali row must still render right chevron");

  let stopped = false;
  let prevented = false;
  await chev.dispatchEvent({
    type: "click",
    stopPropagation() { stopped = true; },
    preventDefault() { prevented = true; },
  });
  assert.equal(stopped, true, "Clicking Kali chevron must stopPropagation");
  assert.equal(prevented, true, "Clicking Kali chevron must preventDefault");
  assert.equal(escapeDispatched, false, "Clicking Kali chevron must not close the dropdown menu");
  assert.ok(
    document.body.querySelector('[data-agy-kali-base-flyout="kali-neon"]'),
    "Clicking Kali chevron must open Kali Neon base model flyout"
  );
});

test("live.css normalizes vertical margin/padding on model-selector-orchestrator and widens flyout hover bridge", () => {
  const orchBlock = LIVE_CSS.match(
    /\[role="menu"\]:has\(\[data-testid="model-selector-scroll-container"\]\)\s*\[data-testid="model-selector-orchestrator"\]\s*\{[^}]*\}/
  );
  assert.ok(orchBlock, "Expected model-selector-orchestrator override block in live.css");
  assert.match(orchBlock[0], /margin-top:\s*0\s*!important/);
  assert.match(orchBlock[0], /margin-bottom:\s*0\s*!important/);
  assert.match(orchBlock[0], /padding-top:\s*4px\s*!important/);
  assert.match(orchBlock[0], /padding-bottom:\s*4px\s*!important/);
  assert.match(LIVE_CSS, /\.agy-effort-flyout::before\s*\{[^}]*pointer-events:\s*auto/);
});

test("1:1 parity fixes for model picker, quota panel, cards, switches, checkboxes, and Mods list", () => {
  // Model picker rows use native pr-2 / gap-1.5 and 14px right chevron.
  assert.match(LIVE_SRC, /agy-overlay-item group w-full pr-2 pl-1\.5 text-left text-compact[\s\S]{0,120}gap-1\.5/);
  assert.match(LIVE_SRC, /const RIGHT_CHEVRON_SVG =[\s\S]{0,120}width="14" height="14"/);
  assert.doesNotMatch(LIVE_SRC, /agy-effort-flyout-item[\s\S]{0,260}\(isChecked \? " bg-secondary text-foreground" : ""\)/);
  assert.match(LIVE_SRC, /\(isChecked \? " text-foreground" : ""\)/);

  // Effort inline label inherits font size; quota panel has no forced min-width: 440px.
  const effortLblBlock = LIVE_CSS.match(/\[data-agy-effort-inline-label="1"\]\s*\{[^}]*\}/);
  assert.ok(effortLblBlock, "Expected [data-agy-effort-inline-label=\"1\"] block in live.css");
  assert.doesNotMatch(effortLblBlock[0], /font-size\s*:/);

  const quotaBlock = LIVE_CSS.match(/\[data-testid="model-quota-panel"\]\s*\{[^}]*\}/);
  assert.ok(quotaBlock, "Expected model-quota-panel block in live.css");
  assert.doesNotMatch(quotaBlock[0], /min-width:\s*min\(440px/);
  assert.doesNotMatch(quotaBlock[0], /scrollbar-gutter:\s*stable/);

  // .agy-card collision override, no hardcoded purple, divider opacity removed.
  assert.match(LIVE_CSS, /body\[data-agy-theme\]\s+\.agy-card\s*\{[^}]*border-radius:\s*var\(--radius-xl,\s*12px\)/);
  assert.ok(!LIVE_CSS.includes("#8b5cf6"), "live.css must not contain hardcoded #8b5cf6");
  const dividerBlock = LIVE_CSS.match(/\.agy-m3-divider\s*\{[^}]*\}/);
  assert.ok(dividerBlock, "Expected .agy-m3-divider block in live.css");
  assert.doesNotMatch(dividerBlock[0], /opacity:\s*0\.72/);

  // Native small switch (28x16px, 12x12px thumb) and checkbox (16x16px) metrics.
  const switchBlock = LIVE_CSS.match(/\.agy-m3-switch\s*\{[^}]*\}/);
  assert.ok(switchBlock, "Expected .agy-m3-switch block in live.css");
  assert.match(switchBlock[0], /width:\s*28px/);
  assert.match(switchBlock[0], /height:\s*16px/);
  assert.match(LIVE_CSS, /\.agy-provider-switch\s*\{[^}]*width:\s*28px[^}]*height:\s*16px/);
  const ocCheckBlock = LIVE_CSS.match(/\.agy-opencode-model-check\s*\{[^}]*\}/);
  assert.ok(ocCheckBlock, "Expected .agy-opencode-model-check block in live.css");
  assert.match(ocCheckBlock[0], /width:\s*16px/);
  assert.match(ocCheckBlock[0], /height:\s*16px/);

  // Mods list card has no inline borderTop or padding overrides.
  const modsFnSrc = extractFunctionSource(LIVE_SRC, "buildModsManagerContent");
  assert.doesNotMatch(modsFnSrc, /listCard\.style\.padding/);
  assert.doesNotMatch(modsFnSrc, /row\.style\.borderTop/);
  assert.doesNotMatch(modsFnSrc, /row\.style\.padding/);
});

test("settings-search tagger excludes MODELS_PERSONA_PANEL_ID and .agy-card and CSS guards :not(.agy-card)", () => {
  const taggerStart = LIVE_SRC.indexOf("for (const staleCard of document.querySelectorAll('.agy-card[data-agy-role=\"settings-search\"]'))");
  assert.ok(taggerStart >= 0, "Expected stale settings-search cleanup loop in live.js");
  const taggerSlice = LIVE_SRC.slice(taggerStart, taggerStart + 1200);
  assert.match(taggerSlice, /MODELS_PERSONA_PANEL_ID/);
  assert.match(taggerSlice, /\.agy-card/);
  assert.match(taggerSlice, /data-agy-opencode-free-card/);
  assert.match(taggerSlice, /data-agy-sysprompt-card/);
  assert.match(taggerSlice, /!wrap\.classList\?\.contains\("agy-card"\)/);
  assert.match(
    LIVE_CSS,
    /\[data-agy-role="settings-search"\]:not\(\.agy-card\),\s*\[role="dialog"\] \[data-agy-role="settings-search"\]:not\(\.agy-card\)\s*\{/
  );
});
