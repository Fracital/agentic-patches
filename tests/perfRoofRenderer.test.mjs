import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { performance } from "node:perf_hooks";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const LIVE_JS = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing function ${name}`);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

function makeFakeElement({
  tag = "DIV",
  id = "",
  attrs = {},
  classes = [],
  text = "",
  parent = null,
  connected = true,
  children = [],
} = {}) {
  const attrMap = new Map(Object.entries(attrs));
  let attrWrites = 0;
  let titleWrites = 0;
  let datasetWrites = 0;
  let textWrites = 0;
  let titleVal = attrMap.get("title") || "";
  let textVal = text;
  const rawDataset = {};
  const dataset = new Proxy(rawDataset, {
    set(target, prop, value) {
      datasetWrites += 1;
      target[prop] = String(value);
      return true;
    },
  });

  const el = {
    nodeType: 1,
    tagName: tag.toUpperCase(),
    id,
    className: classes.join(" "),
    parentElement: parent,
    parentNode: parent,
    isConnected: connected,
    children: [...children],
    dataset,
    get firstElementChild() {
      return this.children[0] || null;
    },
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? this.parentElement.children[idx + 1] || null : null;
    },
    get previousElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] || null : null;
    },
    get textContent() {
      return textVal;
    },
    set textContent(v) {
      textWrites += 1;
      textVal = String(v);
    },
    get title() {
      return titleVal;
    },
    set title(v) {
      titleWrites += 1;
      titleVal = String(v);
    },
    getAttribute(k) {
      return attrMap.has(k) ? attrMap.get(k) : null;
    },
    hasAttribute(k) {
      return attrMap.has(k);
    },
    setAttribute(k, v) {
      attrWrites += 1;
      attrMap.set(k, String(v));
    },
    removeAttribute(k) {
      attrMap.delete(k);
    },
    matches(sel) {
      const parts = String(sel)
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      for (const p of parts) {
        if (p.startsWith("#") && this.id === p.slice(1)) return true;
        if (p.startsWith(".") && this.className.split(/\s+/).includes(p.slice(1))) return true;
        if (p.toLowerCase() === this.tagName.toLowerCase()) return true;
        const mAttr = p.match(/^\[([^=\]]+)(?:=["']?([^"'\]]+)["']?)?\]$/);
        if (mAttr) {
          const [, k, val] = mAttr;
          if (val === undefined) {
            if (attrMap.has(k)) return true;
          } else if (attrMap.get(k) === val) {
            return true;
          }
        }
      }
      return false;
    },
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches && cur.matches(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    },
    querySelector(sel) {
      for (const child of this.children) {
        if (child.matches && child.matches(sel)) return child;
        const nested = child.querySelector ? child.querySelector(sel) : null;
        if (nested) return nested;
      }
      return null;
    },
    appendChild(child) {
      child.parentElement = this;
      child.parentNode = this;
      child.isConnected = this.isConnected;
      this.children.push(child);
      return child;
    },
    insertBefore(child, ref) {
      child.parentElement = this;
      child.parentNode = this;
      child.isConnected = this.isConnected;
      const idx = ref ? this.children.indexOf(ref) : -1;
      if (idx >= 0) this.children.splice(idx, 0, child);
      else this.children.push(child);
      return child;
    },
    addEventListener() {},
    _stats() {
      return { attrWrites, titleWrites, datasetWrites, textWrites };
    },
  };
  for (const child of el.children) {
    child.parentElement = el;
    child.parentNode = el;
  }
  return el;
}

test("popupInstantObserver ignores streaming chat mutations and own-node mutations without triggering SSH/button scans", () => {
  const start = LIVE_JS.indexOf("let popupInstantObserver = null;");
  assert.ok(start >= 0, "popupInstantObserver block missing");
  const end = LIVE_JS.indexOf("popupInstantObserver.observe(", start);
  assert.ok(end > start, "popupInstantObserver.observe missing");
  const observeLineEnd = LIVE_JS.indexOf("\n", end);
  const block = LIVE_JS.slice(start, observeLineEnd + 1) + "\n}";

  let observerCb = null;
  let sshCalls = 0;
  let dropdownCalls = 0;
  let triggerSyncCalls = 0;
  let envScopeCalls = 0;
  let usageCalls = 0;
  let settingsCalls = 0;
  let docQsaCalls = 0;
  let docQsCalls = 0;

  class FakeMutationObserver {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {}
  }

  const fakeDoc = {
    hidden: false,
    body: makeFakeElement({ tag: "BODY" }),
    querySelector() {
      docQsCalls += 1;
      return null;
    },
    querySelectorAll() {
      docQsaCalls += 1;
      return [];
    },
  };

  vm.runInNewContext(block, {
    MutationObserver: FakeMutationObserver,
    document: fakeDoc,
    setTimeout: () => 1,
    activeKaliFlyout: null,
    activeEffortFlyout: null,
    MODEL_FLYOUT_SELECTOR: '[data-agy-effort-flyout="1"]',
    clearModelPickerTimers: () => {},
    closeAllModelFlyouts: () => {},
    enhanceOpenModelDropdown: () => {
      dropdownCalls += 1;
    },
    enhanceOpenSshDropdown: () => {
      sshCalls += 1;
    },
    syncComposerModelTriggerLabel: () => {
      triggerSyncCalls += 1;
    },
    ensureComposerEnvScopeTrigger: () => {
      envScopeCalls += 1;
    },
    enhanceOpenUsagePopup: () => {
      usageCalls += 1;
    },
    ensureSettingsAccountsTab: () => {
      settingsCalls += 1;
    },
  });

  assert.equal(typeof observerCb, "function");

  const proseRoot = makeFakeElement({ tag: "DIV", classes: ["prose"] });
  const ownRoot = makeFakeElement({ tag: "DIV", id: "agy-settings-accounts-view", attrs: { "data-agy-own": "1" } });
  const streamingMutations = [];
  for (let i = 0; i < 2000; i += 1) {
    if (i % 3 === 0) {
      streamingMutations.push({
        type: "childList",
        target: proseRoot,
        addedNodes: [{ nodeType: 3, nodeValue: `token-${i}` }],
        removedNodes: [],
      });
    } else if (i % 3 === 1) {
      const span = makeFakeElement({ tag: "SPAN", parent: proseRoot, text: `tok-${i}` });
      streamingMutations.push({
        type: "childList",
        target: proseRoot,
        addedNodes: [span],
        removedNodes: [],
      });
    } else {
      const ownRow = makeFakeElement({ tag: "DIV", parent: ownRoot, attrs: { "data-agy-own": "1" } });
      streamingMutations.push({
        type: "childList",
        target: ownRoot,
        addedNodes: [ownRow],
        removedNodes: [],
      });
    }
  }

  const t0 = performance.now();
  observerCb(streamingMutations);
  const elapsedMs = performance.now() - t0;

  assert.equal(sshCalls, 0, "streaming chat mutations must not trigger enhanceOpenSshDropdown");
  assert.equal(dropdownCalls, 0, "streaming chat mutations must not trigger enhanceOpenModelDropdown");
  assert.equal(triggerSyncCalls, 0, "streaming chat mutations must not trigger syncComposerModelTriggerLabel");
  assert.equal(envScopeCalls, 0, "streaming chat mutations must not trigger ensureComposerEnvScopeTrigger");
  assert.equal(usageCalls, 0, "streaming chat mutations must not trigger enhanceOpenUsagePopup");
  assert.equal(settingsCalls, 0, "streaming chat mutations must not trigger ensureSettingsAccountsTab");
  assert.equal(docQsaCalls, 0, "streaming chat mutations must not run full-document querySelectorAll");
  assert.equal(docQsCalls, 0, "streaming chat mutations with no removedNodes must not run document.querySelector");
  assert.ok(elapsedMs < 80, `2000 streaming mutations should finish fast (took ${elapsedMs.toFixed(2)}ms)`);

  // Hidden document must skip even real SSH popover mutations.
  fakeDoc.hidden = true;
  const realMenu = makeFakeElement({
    tag: "DIV",
    attrs: { "data-testid": "ssh-connect-host-option" },
    parent: fakeDoc.body,
  });
  observerCb([{ type: "childList", target: fakeDoc.body, addedNodes: [realMenu], removedNodes: [] }]);
  assert.equal(sshCalls, 0, "document.hidden must skip popupInstantObserver work");

  // Visible document with a real SSH host option MUST trigger enhanceOpenSshDropdown.
  fakeDoc.hidden = false;
  observerCb([{ type: "childList", target: fakeDoc.body, addedNodes: [realMenu], removedNodes: [] }]);
  assert.equal(sshCalls, 1, "real ssh-connect-host-option popover must trigger enhanceOpenSshDropdown");

  // Real bottom-left SSH: devbox switcher menu (ssh-machine-switcher-status / ssh-machine-switcher-this-computer)
  // MUST also trigger enhanceOpenSshDropdown when visible, and be skipped when hidden.
  const switcherStatus = makeFakeElement({
    tag: "DIV",
    attrs: { "data-testid": "ssh-machine-switcher-status" },
  });
  const switcherThisComp = makeFakeElement({
    tag: "DIV",
    attrs: { "data-testid": "ssh-machine-switcher-this-computer" },
  });
  const switcherMenu = makeFakeElement({
    tag: "DIV",
    attrs: { role: "menu" },
    parent: fakeDoc.body,
    children: [switcherStatus, switcherThisComp],
  });

  fakeDoc.hidden = true;
  observerCb([{ type: "childList", target: fakeDoc.body, addedNodes: [switcherMenu], removedNodes: [] }]);
  assert.equal(sshCalls, 1, "document.hidden must skip ssh-machine-switcher mutations");

  fakeDoc.hidden = false;
  observerCb([{ type: "childList", target: fakeDoc.body, addedNodes: [switcherMenu], removedNodes: [] }]);
  assert.equal(sshCalls, 2, "ssh-machine-switcher-status menu must trigger enhanceOpenSshDropdown");

  const thisCompOnly = makeFakeElement({
    tag: "DIV",
    attrs: { "data-testid": "ssh-machine-switcher-this-computer" },
    parent: fakeDoc.body,
  });
  observerCb([{ type: "childList", target: fakeDoc.body, addedNodes: [thisCompOnly], removedNodes: [] }]);
  assert.equal(sshCalls, 3, "ssh-machine-switcher-this-computer must trigger enhanceOpenSshDropdown");
  assert.ok(docQsCalls >= 0);
});

test("sharedObserver in ensureAgyDomBus skips own-node mutations and document.hidden", () => {
  const fnSrc = extractFunction(LIVE_JS, "ensureAgyDomBus");
  let observerCb = null;
  let rafQueue = [];

  class FakeMutationObserver {
    constructor(cb) {
      observerCb = cb;
    }
    observe() {}
    disconnect() {}
  }

  const fakeDoc = {
    hidden: false,
    documentElement: makeFakeElement({ tag: "HTML" }),
  };

  const sandbox = {
    window: {},
    document: fakeDoc,
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame: (fn) => {
      rafQueue.push(fn);
    },
    setTimeout: (fn) => {
      rafQueue.push(fn);
    },
    performance,
  };
  const bus = vm.runInNewContext(`${fnSrc}; ensureAgyDomBus()`, sandbox);

  let received = [];
  bus.subscribeChildList((nodes) => {
    received.push(...nodes);
  });

  const ownContainer = makeFakeElement({ tag: "DIV", id: "agy-settings-accounts-view" });
  const ownChild = makeFakeElement({ tag: "DIV", parent: ownContainer, attrs: { "data-agy-own": "1" } });
  const externalHost = makeFakeElement({ tag: "DIV", classes: ["app-shell"] });
  const externalNode = makeFakeElement({ tag: "DIV", parent: externalHost });

  observerCb([
    { type: "childList", target: ownContainer, addedNodes: [ownChild] },
    { type: "childList", target: externalHost, addedNodes: [externalNode] },
  ]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(received.length, 1, "only external node should reach childList subscriber");
  assert.equal(received[0], externalNode);

  // When document.hidden is true, sharedObserver must skip entirely.
  received = [];
  fakeDoc.hidden = true;
  observerCb([{ type: "childList", target: externalHost, addedNodes: [externalNode] }]);
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(received.length, 0, "document.hidden must skip sharedObserver dispatch");
});

test("cached DOM anchor lookups and no-op attribute write guards avoid repeated document sweeps", () => {
  const getCachedSrc = extractFunction(LIVE_JS, "getCachedModelSelectorTrigger");
  const updateEnvSrc = extractFunction(LIVE_JS, "updateComposerEnvScopeTrigger");
  const ensureEnvSrc = extractFunction(LIVE_JS, "ensureComposerEnvScopeTrigger");
  const isSshBtnSrc = extractFunction(LIVE_JS, "isNativeSshSidebarButton");
  const findSidebarSrc = extractFunction(LIVE_JS, "findNativeSidebarButton");

  let docQsCalls = 0;
  let docQsaCalls = 0;
  let getByIdCalls = 0;

  const parent = makeFakeElement({ tag: "DIV" });
  const modelBtn = makeFakeElement({
    tag: "BUTTON",
    attrs: { "data-testid": "model-selector-trigger" },
    parent,
  });
  parent.appendChild(modelBtn);

  const labelSpan = makeFakeElement({ tag: "SPAN", classes: ["agy-env-scope-label"], text: "Host" });
  const envTrigger = makeFakeElement({
    tag: "BUTTON",
    id: "agy-env-scope-trigger",
    attrs: { "data-agy-own": "1", "aria-label": "Environment scope: Host (devbox)" },
    children: [labelSpan],
    parent,
  });
  parent.appendChild(envTrigger);

  const sshBtn = makeFakeElement({
    tag: "BUTTON",
    text: "SSH: devbox",
    attrs: {},
  });
  sshBtn.dataset.agyRole = "ssh-pill";

  class FakeHTMLElement {}
  Object.setPrototypeOf(sshBtn, FakeHTMLElement.prototype);

  const fakeDoc = {
    querySelector(sel) {
      docQsCalls += 1;
      if (sel === 'button[data-testid="model-selector-trigger"]') return modelBtn.isConnected ? modelBtn : null;
      return null;
    },
    querySelectorAll() {
      docQsaCalls += 1;
      return sshBtn.isConnected ? [sshBtn] : [];
    },
    getElementById(id) {
      getByIdCalls += 1;
      if (id === "agy-env-scope-trigger") return envTrigger.isConnected ? envTrigger : null;
      return null;
    },
  };

  const sandbox = {
    document: fakeDoc,
    HTMLElement: FakeHTMLElement,
    ENV_SCOPE_TRIGGER_ID: "agy-env-scope-trigger",
    DEV_ENVS_ICON_SVG: "<svg></svg>",
    MENU_ID: "agy-account-menu",
    SIDEBAR_PROFILE_BAR_ID: "agy-sidebar-profile-bar",
    DEV_ENVS_TRIGGER_ID: "agy-dev-envs-trigger",
    DEV_ENVS_MODAL_BACKDROP_ID: "agy-dev-envs-backdrop",
    DEV_ENVS_MODAL_ID: "agy-dev-envs-modal",
    ACCOUNTS_VIEW_ID: "agy-settings-accounts-view",
    MODS_VIEW_ID: "agy-settings-mods-view",
    MM_VIEW_ID: "agy-settings-multimonitor-view",
    getActiveEnvScope: () => "",
    closeComposerEnvScopeMenu: () => {},
    openComposerEnvScopeMenu: () => {},
  };

  const api = vm.runInNewContext(
    `
    let cachedModelSelectorTrigger = null;
    let cachedEnvScopeTrigger = null;
    const cachedNativeSidebarButtons = new WeakMap();
    ${getCachedSrc}
    ${updateEnvSrc}
    ${ensureEnvSrc}
    ${isSshBtnSrc}
    ${findSidebarSrc}
    ({ getCachedModelSelectorTrigger, updateComposerEnvScopeTrigger, ensureComposerEnvScopeTrigger, findNativeSidebarButton, isNativeSshSidebarButton })
    `,
    sandbox
  );

  // 500 repeated ticks should only query the document once and avoid redundant writes.
  for (let i = 0; i < 500; i += 1) {
    api.getCachedModelSelectorTrigger();
    api.updateComposerEnvScopeTrigger(envTrigger);
  }
  assert.equal(docQsCalls, 1, "modelBtn should be cached after first lookup");
  assert.equal(getByIdCalls, 0, "updateComposerEnvScopeTrigger with explicit node avoids getElementById");
  const envStats = envTrigger._stats();
  assert.equal(envStats.attrWrites, 0, "unchanged aria-label must not be rewritten");
  assert.ok(envStats.datasetWrites <= 1, `dataset.envScope should be written at most once (got ${envStats.datasetWrites})`);
  assert.ok(envStats.titleWrites <= 1, `title should be written at most once (got ${envStats.titleWrites})`);

  // Disconnecting modelBtn invalidates the cache and triggers a fresh lookup (primary + fallback selector).
  modelBtn.isConnected = false;
  assert.equal(api.getCachedModelSelectorTrigger(), null);
  assert.equal(docQsCalls, 3, "disconnected anchor must invalidate cache and re-query");

  // 500 repeated sidebar button lookups should hit the WeakMap cache after the first scan.
  for (let i = 0; i < 500; i += 1) {
    const found = api.findNativeSidebarButton(api.isNativeSshSidebarButton);
    assert.equal(found, sshBtn);
  }
  assert.equal(docQsaCalls, 1, "findNativeSidebarButton should cache connected matches in WeakMap");

  sshBtn.isConnected = false;
  assert.equal(api.findNativeSidebarButton(api.isNativeSshSidebarButton), null);
  assert.equal(docQsaCalls, 2, "disconnected sidebar button must invalidate cache");

  // Verify syncComposerModelTriggerLabel uses cached trigger and enhanceOpenModelDropdown short-circuits.
  const syncFnSrc = extractFunction(LIVE_JS, "syncComposerModelTriggerLabel");
  assert.match(syncFnSrc, /getCachedModelSelectorTrigger\(\)/);
  const enhanceModelSrc = extractFunction(LIVE_JS, "enhanceOpenModelDropdown");
  const openCheckIdx = enhanceModelSrc.indexOf("if (!hasOpenModelSelector())");
  const qsaIdx = enhanceModelSrc.indexOf("document.querySelectorAll(");
  assert.ok(openCheckIdx > 0 && openCheckIdx < qsaIdx, "enhanceOpenModelDropdown must check hasOpenModelSelector before querySelectorAll");
});

test("live.css applies CSS containment to scrolling account/settings lists and avoids full-viewport backdrop-filter", () => {
  const getRuleBodies = (selector) => {
    const bodies = [];
    let pos = 0;
    while (true) {
      const idx = LIVE_CSS.indexOf(selector, pos);
      if (idx < 0) break;
      const open = LIVE_CSS.indexOf("{", idx);
      const close = LIVE_CSS.indexOf("}", open);
      bodies.push(LIVE_CSS.slice(open, close + 1));
      pos = close + 1;
    }
    assert.ok(bodies.length > 0, `CSS selector missing: ${selector}`);
    return bodies.join("\n");
  };

  for (const sel of [
    "#agy-settings-accounts-view .agy-acct-list",
    ".agy-acct-list",
    ".agy-provider-card",
    ".agy-provider-list",
    ".agy-m3-account-list",
  ]) {
    assert.match(getRuleBodies(sel), /contain:\s*layout style/, `${sel} must declare contain: layout style`);
  }

  for (const sel of [
    ".agy-acct-row {",
    ".agy-provider-row {",
    ".agy-m3-pool-item {",
    ".agy-card.agy-mod-row {",
    "#agy-settings-accounts-view .agy-provider-card {",
  ]) {
    const body = getRuleBodies(sel);
    assert.match(body, /content-visibility:\s*auto/, `${sel} must declare content-visibility: auto`);
    assert.match(body, /contain:\s*layout style/, `${sel} must declare contain: layout style`);
  }

  // Full-viewport dev-envs backdrop and opaque account menu must not apply expensive backdrop-filter blur.
  assert.doesNotMatch(getRuleBodies("#agy-dev-envs-backdrop {"), /backdrop-filter:/);
  assert.doesNotMatch(getRuleBodies("#agy-account-menu {"), /backdrop-filter:/);

  // Settings glass dialog must disable backdrop-filter when scrolling views are active.
  assert.match(
    LIVE_CSS,
    /\[role="dialog"\]:has\(#agy-settings-accounts-view:not\(\[hidden\]\)\)/
  );
  assert.match(
    LIVE_CSS,
    /\[role="dialog"\]:has\(#agy-settings-mods-view:not\(\[hidden\]\)\)/
  );

  // Chat scroller :has() rule must be scoped to main/shell containers rather than global .overflow-y-auto.
  assert.match(
    LIVE_CSS,
    /:is\(main, \[role="main"\], \.agy-inset-shell\) :is\(\.overflow-y-auto, \[class\*="overflow-y-auto"\]\):not\(pre\):not\(code\):not\(table\):has\(\.prose, \.markdown, article, \.surface-composer\)/
  );

  // Opaque fixed tabstrip chrome must not force always-on full-width backdrop-filter blur and must isolate layout/style.
  const tabstripRule = getRuleBodies("#agy-browser-tabstrip {");
  assert.doesNotMatch(tabstripRule, /backdrop-filter:/);
  assert.match(tabstripRule, /contain:\s*layout style/);
  assert.doesNotMatch(getRuleBodies(".agy-tabstrip-scroll-btn {"), /backdrop-filter:/);
  const restorePillRule = getRuleBodies("#agy-sidebar-restore-pill {");
  assert.doesNotMatch(restorePillRule, /backdrop-filter:/);
  assert.match(restorePillRule, /contain:\s*layout style/);
});

test("scanStickersInNode skips heavy subtree scans on plain streaming chunks and runs them on sticker hints", () => {
  const fnSrc = extractFunction(LIVE_JS, "scanStickersInNode");
  let jbCalls = 0;
  let chipCalls = 0;
  let tokenCalls = 0;
  let styleCalls = 0;

  const sandbox = {
    HTMLImageElement: class FakeImg {},
    replaceStickerTokensInTextNode: () => 0,
    styleSticker: () => {
      styleCalls += 1;
    },
    hideJohnBookArtifactPills: () => {
      jbCalls += 1;
    },
    upgradeStickerChipElements: () => {
      chipCalls += 1;
    },
    scanStickerTokensInRoot: () => {
      tokenCalls += 1;
    },
  };
  const scanStickersInNode = vm.runInNewContext(`${fnSrc}; scanStickersInNode`, sandbox);

  const plainChunk = makeFakeElement({
    tag: "P",
    text: "Streaming a normal response token with plain markdown text.",
  });
  plainChunk.querySelectorAll = () => [];
  scanStickersInNode(plainChunk);
  assert.equal(jbCalls, 0, "plain streaming chunk must skip hideJohnBookArtifactPills");
  assert.equal(chipCalls, 0, "plain streaming chunk must skip upgradeStickerChipElements");
  assert.equal(tokenCalls, 0, "plain streaming chunk must skip scanStickerTokensInRoot");

  const tokenChunk = makeFakeElement({ tag: "P", text: "Hello [sticker:7]" });
  tokenChunk.querySelectorAll = () => [];
  scanStickersInNode(tokenChunk);
  assert.equal(tokenCalls, 1, "chunk with [sticker: must run scanStickerTokensInRoot");
  assert.equal(chipCalls, 1, "chunk with sticker text may check sticker chip elements");
  assert.equal(jbCalls, 0);

  const jbChunk = makeFakeElement({ tag: "DIV", text: "john-book.html" });
  jbChunk.querySelectorAll = () => [];
  scanStickersInNode(jbChunk);
  assert.equal(jbCalls, 1, "chunk mentioning john-book must run hideJohnBookArtifactPills");
  assert.equal(styleCalls, 0);
});

test("ensureRightSidebarUsageUi throttles missing scans and checks metadata before getBoundingClientRect", () => {
  const fnSrc = extractFunction(LIVE_JS, "ensureRightSidebarUsageUi");
  let btnRectCalls = 0;
  let qsaCalls = 0;
  let nowVal = 10_000;

  const chatBtn = makeFakeElement({ tag: "BUTTON", text: "Copy code" });
  chatBtn.getBoundingClientRect = () => {
    btnRectCalls += 1;
    return { left: 100, right: 180, top: 200, bottom: 230, width: 80, height: 30 };
  };

  const fakeDoc = {
    body: makeFakeElement({ tag: "BODY" }),
    getElementById: () => null,
    querySelectorAll: (sel) => {
      qsaCalls += 1;
      if (sel === "button") return [chatBtn];
      return [];
    },
  };

  const run = vm.runInNewContext(
    `
    let lastSidebarUsageScanAt = 0;
    const SIDEBAR_USAGE_SCAN_INTERVAL_MS = 1200;
    const SIDEBAR_USAGE_BTN_ID = "agy-sidebar-usage-btn";
    const SIDEBAR_USAGE_SECTION_ID = "agy-sidebar-usage-section";
    let lastRightClusterSyncSig = "";
    const Date = { now: () => getNow() };
    ${fnSrc}
    ensureRightSidebarUsageUi
    `,
    {
      document: fakeDoc,
      window: { innerWidth: 1280 },
      getNow: () => nowVal,
      isSidebarUsageOpen: () => false,
      setSidebarUsageOpen: () => {},
      syncUsageRightClusterClearance: () => {},
    }
  );

  // First call runs discovery but must not force layout via getBoundingClientRect on non-matching chat buttons.
  run(false);
  assert.equal(qsaCalls, 2, "initial missing scan queries button and heading sets once");
  assert.equal(btnRectCalls, 0, "non-matching chat button must not trigger getBoundingClientRect");

  // Rapid ticks within 1200ms with allowScan=false must skip document scans completely.
  nowVal += 200;
  run(false);
  nowVal += 200;
  run(false);
  assert.equal(qsaCalls, 2, "throttled calls within 1200ms must skip full-document scans");
});

test("live.js and tabStrip.js enforce passive scroll/wheel, tracked cooldown badges, and cached storage parses", () => {
  const TAB_STRIP_JS = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), "utf8");

  // Cooldown ticker uses tracked Set instead of polling document.querySelectorAll every second.
  assert.match(LIVE_JS, /const activeCooldownBadges = new Set\(\);/);
  assert.match(LIVE_JS, /if \(activeCooldownBadges\.size === 0\) return;/);

  // runDomPass gates heavy full-document sweeps on shouldWalk / runUrgentPopups.
  assert.match(LIVE_JS, /if \(isModEnabled\("onboardingBypass"\) && \(shouldWalk \|\| runUrgentPopups\)\)/);
  assert.match(LIVE_JS, /if \(shouldWalk && getActiveAccountPlanLabel\(\) === "Ultra"\)/);
  assert.match(LIVE_JS, /if \(shouldWalk\) enhanceEnvironmentPickerMenu\(\);/);
  assert.match(LIVE_JS, /if \(shouldWalk\) debugErrorInspector\?\.scan\?\.\(\);/);

  // onModelTriggerPrewarm short-circuits once warm and is cleaned up on teardown.
  assert.match(LIVE_JS, /if \(\(cachedPersonaState && cachedProvidersState\) \|\| !isModEnabled\("personaMod"\)\) return;/);
  assert.match(LIVE_JS, /document\.removeEventListener\("pointerenter", onModelTriggerPrewarm, true\);/);

  // tabStrip uses passive capture listeners for wheel/scroll and skips chat buttons in syncRightClusterClearance.
  assert.match(TAB_STRIP_JS, /document\.addEventListener\("wheel", onDocumentWheel, \{ capture: true, passive: true \}\);/);
  assert.match(TAB_STRIP_JS, /document\.addEventListener\("scroll", onDocumentScroll, \{ capture: true, passive: true \}\);/);
  assert.match(TAB_STRIP_JS, /cachedSidebarOrderRaw/);
  assert.match(TAB_STRIP_JS, /lastDragStorageRaw/);
  assert.match(TAB_STRIP_JS, /\.prose, \.markdown, article, \[data-testid="conversation-list-sidebar"\]/);
});
