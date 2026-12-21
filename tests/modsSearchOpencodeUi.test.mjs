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
  assert.ok(
    LIVE_SRC.includes("inp.closest(`#${APPEARANCE_PANEL_ID}, #${MODS_VIEW_ID}`)"),
    "live.js should exclude MODS_VIEW_ID from settings-search wrapper stamping"
  );
});

test("OpenCode Free Models card mounts in Models & Usage without paid accounts or personaMod and updates state on toggle", async () => {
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

  const harness = vm.runInContext(
    `(() => {
      const MODS_VIEW_ID = "agy-settings-mods-view";
      const MODELS_PERSONA_PANEL_ID = "agy-models-persona-panel";
      const MODELS_HEADER_TITLES = ["models & usage"];
      const OPENCODE_LOGO_SVG = '<svg data-agy-model-logo="opencode"></svg>';
      const uniqueLogoSvg = (s) => s;
      let cachedPersonaState = { opencodeFreeModelsEnabled: false, activeVariantId: "" };
      let cachedProvidersState = {
        opencode: {
          connected: false,
          accounts: [],
          freeModelsEnabled: false,
          catalog: [
            { id: "minimax-m3.1-flash-free", name: "MiniMax M3.1 Flash Free", isFree: true },
            { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", isFree: true },
          ],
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
        const enabled = Boolean(opts?.body?.enabled);
        return {
          opencode: {
            ...cachedProvidersState.opencode,
            freeModelsEnabled: enabled,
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
            personaFree: p?.opencodeFreeModelsEnabled,
            provFree: prov?.opencode?.freeModelsEnabled,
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
  assert.ok(card, "OpenCode Free Models card should mount even when personaMod is disabled and 0 paid accounts exist");
  assert.equal(
    contentPane.querySelector('[data-agy-persona-mod-card="1"]'),
    null,
    "personaMod card stays hidden when personaMod is off"
  );

  const toggle = card.querySelector('[data-agy-opencode-free-toggle="1"]');
  const statusPill = card.querySelector('[data-agy-opencode-free-status="1"]');
  const summary = card.querySelector('[data-agy-opencode-free-summary="1"]');
  assert.equal(toggle.checked, false);
  assert.equal(statusPill.textContent, "Off");
  assert.ok(summary.textContent.includes("2 free models available"));
  assert.ok(summary.textContent.includes("MiniMax M3.1 Flash Free"));
  assert.ok(summary.textContent.includes("DeepSeek V4.1 Flash Free"));

  // Toggle ON -> posts to API, updates caches, forces dropdown refresh, syncs swarm custom models.
  toggle.checked = true;
  await toggle.dispatchEvent({ type: "change" });
  assert.equal(calls.api.length, 1);
  assert.equal(calls.api[0].apiPath, "/_agy/providers/opencode/free-models");
  assert.equal(calls.api[0].opts.body.enabled, true);
  assert.equal(harness.getProvidersState().opencode.freeModelsEnabled, true);
  assert.equal(harness.getPersonaState().opencodeFreeModelsEnabled, true);
  assert.equal(statusPill.textContent, "On");
  assert.ok(summary.textContent.includes("2 free models active"));
  assert.deepEqual(calls.dropdownRefreshes, [true]);
  assert.equal(calls.usageRefreshes, 1);
  assert.equal(calls.swarmSyncs.length, 1);
  assert.equal(calls.swarmSyncs[0].provFree, true);
  assert.equal(calls.swarmSyncs[0].bypassBackoff, true);

  // Toggle OFF fails -> rolls back UI and caches cleanly.
  shouldFailPost = true;
  toggle.checked = false;
  await toggle.dispatchEvent({ type: "change" });
  assert.equal(toggle.checked, true);
  assert.equal(statusPill.textContent, "On");
  assert.equal(harness.getProvidersState().opencode.freeModelsEnabled, true);
  assert.equal(harness.getPersonaState().opencodeFreeModelsEnabled, true);
});

test("OpenCode free models appear in both main model picker (with family icon + Free badge) and Kali sub-model picker", async () => {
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
          catalog: [
            { id: "minimax-m3.1-flash-free", name: "MiniMax M3.1 Flash Free", isFree: true },
            { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash Free", isFree: true },
            { id: "paid-1", name: "OpenCode Paid 1", isFree: false },
            { id: "paid-2", name: "OpenCode Paid 2", isFree: false },
            { id: "paid-3", name: "OpenCode Paid 3", isFree: false },
            { id: "paid-4", name: "OpenCode Paid 4", isFree: false },
            { id: "paid-5", name: "OpenCode Paid 5", isFree: false },
            { id: "paid-6", name: "OpenCode Paid 6", isFree: false },
            { id: "paid-7", name: "OpenCode Paid 7", isFree: false },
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
      const openEffortFlyout = () => {};
      const positionEffortFlyout = () => {};
      const ensurePersonaStateLoaded = async () => cachedPersonaState;
      const ensureProvidersStateLoaded = async () => cachedProvidersState;
      const getAvailableThinkingLevels = () => [];
      const getActiveThinkingLevel = () => "";
      const getPersonaChosenBase = (st, pid) => st?.personaBaseModels?.[pid] || "minimax:minimax-m3.1-flash";
      const getPersonaBaseLabel = (_st, base) => base;
      const clickOrchestratorSelectFallback = () => {};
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

  // Main dropdown: free OpenCode models surface directly with Free badge and family icons even with >6 paid models.
  const mainFreeRows = pop.querySelectorAll('[data-agy-free-model="1"]');
  assert.equal(mainFreeRows.length, 2, "Both free OpenCode models should appear directly in main dropdown");
  const mmRow = mainFreeRows.find((r) => r.getAttribute("data-agy-target-id") === "raw@opencode:minimax-m3.1-flash-free");
  const dsRow = mainFreeRows.find((r) => r.getAttribute("data-agy-target-id") === "raw@opencode:deepseek-v4.1-flash-free");
  assert.ok(mmRow && mmRow.querySelector('[data-agy-free-badge="1"]')?.textContent === "Free");
  assert.ok(dsRow && dsRow.querySelector('[data-agy-free-badge="1"]')?.textContent === "Free");
  assert.equal(harness.resolveModelFamily("opencode", "minimax-m3.1-flash-free"), "minimax");
  assert.equal(harness.resolveModelFamily("opencode", "deepseek-v4.1-flash-free"), "deepseek");
  const mmIcon = mmRow.querySelector("[data-icon]");
  const dsIcon = dsRow.querySelector("[data-icon]");
  assert.ok(mmIcon.innerHTML.includes('data-agy-model-logo="minimax"'), "MiniMax free model should get MiniMax family icon");
  assert.ok(dsIcon.innerHTML.includes('data-agy-model-logo="deepseek"'), "DeepSeek free model should get DeepSeek family icon");

  // Paid models (>6) still group into the OpenCode family flyout row.
  assert.ok(
    pop.querySelector('[data-agy-provider-family="opencode"]'),
    "Paid OpenCode models (>6) should remain grouped in the OpenCode family row"
  );

  // Kali sub-model picker: open kali-neon flyout and select a free OpenCode model.
  const neonRow = pop.querySelector('[data-agy-target-id="kali-neon@minimax:minimax-m3.1-flash"]');
  assert.ok(neonRow, "Kali Neon row should be present in dropdown");
  await neonRow.dispatchEvent({ type: "mouseenter" });
  const neonFlyout = document.body.querySelector('[data-agy-kali-base-flyout="kali-neon"]');
  assert.ok(neonFlyout, "Kali Neon base model flyout should open");
  const neonFreeRow = neonFlyout.querySelector(
    '[data-agy-target-id="kali-neon@opencode:minimax-m3.1-flash-free"]'
  );
  assert.ok(neonFreeRow, "Free OpenCode model should appear in Kali Neon flyout");
  assert.equal(neonFreeRow.querySelector('[data-agy-free-badge="1"]')?.textContent, "Free");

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

  // Also verify kali-helium flyout includes free OpenCode models.
  const heliumRow = pop.querySelector('[data-agy-target-id="kali-helium@minimax:minimax-m3.1-flash"]');
  assert.ok(heliumRow, "Kali Helium row should be present in dropdown");
  await heliumRow.dispatchEvent({ type: "mouseenter" });
  const heliumFlyout = document.body.querySelector('[data-agy-kali-base-flyout="kali-helium"]');
  assert.ok(heliumFlyout, "Kali Helium base model flyout should open");
  const heliumFreeRow = heliumFlyout.querySelector(
    '[data-agy-target-id="kali-helium@opencode:deepseek-v4.1-flash-free"]'
  );
  assert.ok(heliumFreeRow, "Free OpenCode model should appear in Kali Helium flyout");
  assert.equal(heliumFreeRow.querySelector('[data-agy-free-badge="1"]')?.textContent, "Free");
});

test("live.css defines styles for Mods search bar, empty state, OpenCode free card, and Free badge", () => {
  for (const selector of [
    ".agy-mods-search-row",
    ".agy-mods-search-input",
    ".agy-mods-empty",
    ".agy-opencode-free-card",
    ".agy-opencode-free-status",
    ".agy-free-model-badge",
  ]) {
    assert.ok(LIVE_CSS.includes(selector), `Expected ${selector} in patches/antigravity/live.css`);
  }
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
