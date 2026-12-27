import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const TABSTRIP_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), "utf8");
const PROXY_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");

function extractFunctionSource(src, name) {
  const asyncMarker = `async function ${name}(`;
  const syncMarker = `function ${name}(`;
  let start = src.indexOf(asyncMarker);
  if (start < 0) start = src.indexOf(syncMarker);
  assert.ok(start >= 0, `Could not find ${name}`);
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

test("tabStrip isInsidePinnedSidebarSection stops at Running and Idle headings so pinning one tab never pins all chats", () => {
  const nonPinnedConstStart = TABSTRIP_SRC.indexOf("const NON_PINNED_SECTION_HEADINGS = new Set([");
  assert.ok(nonPinnedConstStart > 0, "NON_PINNED_SECTION_HEADINGS must exist");
  const nonPinnedConstEnd = TABSTRIP_SRC.indexOf("]);", nonPinnedConstStart) + 3;
  const constSrc = TABSTRIP_SRC.slice(nonPinnedConstStart, nonPinnedConstEnd);
  const labelFnSrc = extractFunctionSource(TABSTRIP_SRC, "isNonPinnedSectionLabel");
  const pinnedFnSrc = extractFunctionSource(TABSTRIP_SRC, "isInsidePinnedSidebarSection");

  const { isInsidePinnedSidebarSection } = vm.runInNewContext(`(() => {
    ${constSrc}
    ${labelFnSrc}
    ${pinnedFnSrc}
    return { isInsidePinnedSidebarSection };
  })()`);

  // Simulate Antigravity sidebar with flat sibling sections:
  // [h3 Pinned] [row pinned-1] [h3 Running] [row run-1] [h3 Idle] [row idle-1]
  function makeNode(text, { isHeading = false, isRow = false } = {}) {
    return {
      textContent: text,
      previousElementSibling: null,
      parentElement: null,
      getAttribute() { return null; },
      closest() { return null; },
      querySelector(sel) {
        if (isHeading && sel.includes("h3")) return this;
        if (isRow && sel.includes("conversation-row-sidebar")) return this;
        return null;
      },
    };
  }

  const hPinned = makeNode("Pinned", { isHeading: true });
  const rPinned = makeNode("Pinned Chat", { isRow: true });
  const hRunning = makeNode("Running", { isHeading: true });
  const rRunning = makeNode("Running Chat", { isRow: true });
  const hIdle = makeNode("Idle", { isHeading: true });
  const rIdle = makeNode("Idle Chat", { isRow: true });

  const nodes = [hPinned, rPinned, hRunning, rRunning, hIdle, rIdle];
  for (let i = 1; i < nodes.length; i += 1) {
    nodes[i].previousElementSibling = nodes[i - 1];
  }

  assert.equal(isInsidePinnedSidebarSection(rPinned), true, "row under Pinned must be pinned");
  assert.equal(isInsidePinnedSidebarSection(rRunning), false, "row under Running must NOT be marked pinned");
  assert.equal(isInsidePinnedSidebarSection(rIdle), false, "row under Idle must NOT be marked pinned");
});

test("tabStrip unpinConversation updates __agyConversationStore and authoritative lsConv.pinned=false overrides stale knownPinnedTabs", () => {
  const unpinSrc = extractFunctionSource(TABSTRIP_SRC, "unpinConversation");
  assert.match(unpinSrc, /getConversationStore\(\)/, "unpinConversation must sync __agyConversationStore");
  assert.match(unpinSrc, /store\.applyDelta\(\s*\{\s*id,\s*pinned:\s*false/, "unpinConversation must applyDelta pinned:false");
  assert.match(
    TABSTRIP_SRC,
    /lsConv\s*\?\s*Boolean\(lsConv\.pinned\)\s*\|\|\s*row\.getAttribute\?\.\("data-pinned"\)\s*===\s*"true"\s*:\s*rowExplicitPinned\s*\|\|\s*knownPinnedTabs\.has\(id\)/,
    "authoritative lsConv.pinned=false must not be overridden by stale knownPinnedTabs"
  );
});

test("live.js Kali persona row hover opens base-model flyout without effort mouseenter hijack and threads extraPatch into openEffortFlyout", () => {
  const pRowStart = LIVE_SRC.indexOf("const pRow = buildOptionRow(");
  assert.ok(pRowStart > 0);
  const pRowBlock = LIVE_SRC.slice(pRowStart, pRowStart + 3200);
  assert.doesNotMatch(
    pRowBlock,
    /pEffortLbl\.addEventListener\(\s*["']mouseenter["']/,
    "pEffortLbl must not hijack row hover with mouseenter"
  );
  assert.match(
    pRowBlock,
    /pEffortLbl\.addEventListener\(\s*["']click["']/,
    "pEffortLbl click still opens effort flyout"
  );
  assert.match(
    LIVE_SRC,
    /const openEffortFlyout = \(rowEl, targetId, isActive, isOrchestratorSubmenu, popEl, focusFirst = false, extraPatch = null\)/,
    "openEffortFlyout must accept extraPatch"
  );
  assert.match(
    LIVE_SRC,
    /const effortScope = isOrchestratorSubmenu \? "orchestrator" : "direct";\s*const currentLevel = getActiveThinkingLevel\(cachedPersonaState, targetId, effortScope\);/,
    "openEffortFlyout must pass orchestrator/direct scope to getActiveThinkingLevel"
  );
});

test("live.js clickOrchestratorSelectFallback skips clicking Gemini Neon default when Orchestrator is already active", () => {
  const helperSrc = extractFunctionSource(LIVE_SRC, "isOrchestratorTriggerActive");
  const fnSrc = extractFunctionSource(LIVE_SRC, "clickOrchestratorSelectFallback");
  let clicked = 0;
  const fakeDefaultRow = { click() { clicked += 1; } };
  const fakePop = {
    isConnected: true,
    querySelector(sel) {
      return sel === '[data-testid="orchestrator-picker-default"]' ? fakeDefaultRow : null;
    },
  };
  const triggerBtn = {
    dataset: { agyOrchPinned: "1" },
    textContent: "Orchestrator Kali Neon MiniMax M3.1 Flash Medium",
    getAttribute(k) { return k === "data-model-label" ? "Orchestrator" : null; },
    querySelector() { return null; },
  };
  const { clickOrchestratorSelectFallback } = vm.runInNewContext(`(() => {
    const document = {
      querySelector(sel) {
        if (sel === 'button[data-testid="model-selector-trigger"]') return triggerBtn;
        return null;
      },
    };
    ${helperSrc}
    ${fnSrc}
    return { clickOrchestratorSelectFallback };
  })()`, { triggerBtn });

  assert.equal(clickOrchestratorSelectFallback(fakePop), false);
  assert.equal(clicked, 0, "must not click native Gemini Neon default row when already in Orchestrator mode");
});

test("live.js syncComposerModelTriggerLabel promotes pendingNewThreadOrchestratorVariant on new chat creation", () => {
  const fnSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");
  assert.match(
    fnSrc,
    /pendingNewThreadOrchestratorVariant/,
    "syncComposerModelTriggerLabel must read pendingNewThreadOrchestratorVariant"
  );
  assert.match(
    fnSrc,
    /if \(promotedOrchVariant\)/,
    "syncComposerModelTriggerLabel must promote pending orchestrator variant to new conversationId"
  );
  assert.match(
    fnSrc,
    /scope:\s*"orchestrator",\s*conversationId:\s*curConvId,\s*orchestratorVariantId:\s*(?:promotedOrchVariant|nextOrchAv)/,
    "promoted orchestrator variant must be persisted to curConvId"
  );
});

test("accountProxy.js uses 10-minute TTL and pinned fallback for pendingNewThreadOrchestratorVariant", () => {
  assert.match(
    PROXY_SRC,
    /pendingNewThreadOrchestratorVariant\?\.activeVariantId \|\|\s+this\.getPinnedOrchestratorModel\(""\)\?\.activeVariantId/,
    "handleProxyRequest must fall back to pinned new-thread orchestrator model"
  );
  assert.match(
    PROXY_SRC,
    /pendingOrchAgeMs > 10 \* 60_000/,
    "pendingNewThreadOrchestratorVariant TTL in handleProxyRequest must match 10-minute getPersonaSettings TTL"
  );
});

test("tabStrip controller: pinning ONE chat only pins that chat, keeps Running/Idle unpinned, and closing/unpinning does not resurrect after 8s TTL", async () => {
  let fakeNow = 1_700_000_000_000;
  const storage = new Map();
  const rpcCalls = [];
  let backendPinned = new Set(["conv-pin-1"]);

  function makeEl(tag, attrs = {}, text = "") {
    const el = {
      tagName: tag.toUpperCase(),
      _attrs: new Map(Object.entries(attrs)),
      children: [],
      parentElement: null,
      parentNode: null,
      previousElementSibling: null,
      nextSibling: null,
      textContent: text,
      style: { setProperty() {}, removeProperty() {}, getPropertyValue() { return ""; } },
      dataset: {},
      className: "",
      classList: {
        _s: new Set(),
        add(...xs) { xs.forEach((x) => this._s.add(x)); },
        remove(...xs) { xs.forEach((x) => this._s.delete(x)); },
        contains(x) { return this._s.has(x); },
        toggle(x, f) { if (f === undefined ? !this._s.has(x) : f) this._s.add(x); else this._s.delete(x); },
      },
      isConnected: true,
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
      setAttribute(k, v) { this._attrs.set(k, String(v)); },
      removeAttribute(k) { this._attrs.delete(k); },
      hasAttribute(k) { return this._attrs.has(k); },
      appendChild(child) {
        if (this.children.length > 0) {
          const prev = this.children[this.children.length - 1];
          prev.nextSibling = child;
          child.previousElementSibling = prev;
        }
        child.parentElement = this;
        child.parentNode = this;
        this.children.push(child);
        return child;
      },
      insertBefore(child, ref) {
        return this.appendChild(child);
      },
      removeChild(child) {
        const idx = this.children.indexOf(child);
        if (idx >= 0) this.children.splice(idx, 1);
        return child;
      },
      remove() { this.parentNode?.removeChild?.(this); },
      addEventListener() {},
      removeEventListener() {},
      closest(sel) {
        let cur = this;
        while (cur) {
          if (sel === "[data-sidebar-section-id]" && cur.hasAttribute?.("data-sidebar-section-id")) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            const matchRow =
              sel.includes('data-testid="conversation-row-sidebar"') &&
              ch.getAttribute("data-testid") === "conversation-row-sidebar";
            const matchLink = sel.includes('a[href*="/c/"]') && ch.tagName === "A" && String(ch.getAttribute("href") || "").includes("/c/");
            const matchHeading = sel.includes("h3") && ch.tagName === "H3";
            const matchTab = sel.includes(".agy-tab") && ch.classList.contains("agy-tab");
            const matchHidden = sel === "[data-agy-hidden-sidebar-pinned]" && ch.hasAttribute("data-agy-hidden-sidebar-pinned");
            if (matchRow || matchLink || matchHeading || matchTab || matchHidden) out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      getBoundingClientRect() { return { left: 0, top: 0, right: 200, bottom: 32, width: 200, height: 32 }; },
    };
    return el;
  }

  // Build sidebar with Pinned (1 chat), Running (1 chat), Idle (2 chats).
  const body = makeEl("body");
  const nav = makeEl("nav", { role: "navigation" });
  const sidebarList = makeEl("div");
  nav.appendChild(sidebarList);
  body.appendChild(nav);

  const makeRow = (id, title) => {
    const row = makeEl("div", { "data-testid": "conversation-row-sidebar", "data-cascade-id": id }, title);
    const link = makeEl("a", { href: `/c/${id}`, "aria-label": title }, title);
    row.appendChild(link);
    return row;
  };

  const hPinned = makeEl("h3", {}, "Pinned");
  const rPinned = makeRow("conv-pin-1", "Pinned Chat One");
  const hRunning = makeEl("h3", {}, "Running");
  const rRunning = makeRow("conv-run-1", "Running Chat");
  const hIdle = makeEl("h3", {}, "Idle");
  const rIdle1 = makeRow("conv-idle-1", "Idle Chat One");
  const rIdle2 = makeRow("conv-idle-2", "Idle Chat Two");

  for (const el of [hPinned, rPinned, hRunning, rRunning, hIdle, rIdle1, rIdle2]) {
    sidebarList.appendChild(el);
  }

  const storeDeltas = [];
  const win = {
    location: { pathname: "/c/conv-pin-1", origin: "http://localhost" },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    addEventListener() {},
    removeEventListener() {},
    getComputedStyle: () => ({ overflowY: "visible", display: "block" }),
    __agyConversationStore: {
      _rev: 1,
      getRev() { return this._rev; },
      getList() {
        return [
          { id: "conv-pin-1", title: "Pinned Chat One", pinned: backendPinned.has("conv-pin-1") },
          { id: "conv-run-1", title: "Running Chat", pinned: backendPinned.has("conv-run-1") },
          { id: "conv-idle-1", title: "Idle Chat One", pinned: backendPinned.has("conv-idle-1") },
          { id: "conv-idle-2", title: "Idle Chat Two", pinned: backendPinned.has("conv-idle-2") },
        ];
      },
      applySnapshot() {},
      applyDelta(delta, rev) {
        this._rev = rev;
        storeDeltas.push(delta);
        if (delta?.pinned === false) backendPinned.delete(delta.id);
      },
      subscribe() { return () => {}; },
      isFresh: () => true,
    },
    fetch: async (url, init) => {
      const bodyObj = init?.body ? JSON.parse(init.body) : {};
      rpcCalls.push({ url, body: bodyObj });
      if (url.includes("UpdateConversation") && bodyObj.annotations?.pinned === false) {
        backendPinned.delete(bodyObj.conversationId);
        // Simulate Antigravity moving the unpinned row out of Pinned into Idle.
        sidebarList.removeChild(hPinned);
        sidebarList.removeChild(rPinned);
        // Rebuild previousElementSibling links for remaining children.
        for (let i = 0; i < sidebarList.children.length; i += 1) {
          sidebarList.children[i].previousElementSibling = i > 0 ? sidebarList.children[i - 1] : null;
        }
        sidebarList.appendChild(rPinned);
      }
      if (url.includes("ListConversations")) {
        return {
          ok: true,
          json: async () => ({
            conversations: [
              { id: "conv-pin-1", annotations: { title: "Pinned Chat One", pinned: backendPinned.has("conv-pin-1") } },
              { id: "conv-run-1", annotations: { title: "Running Chat", pinned: backendPinned.has("conv-run-1") } },
              { id: "conv-idle-1", annotations: { title: "Idle Chat One", pinned: backendPinned.has("conv-idle-1") } },
              { id: "conv-idle-2", annotations: { title: "Idle Chat Two", pinned: backendPinned.has("conv-idle-2") } },
            ],
          }),
        };
      }
      return { ok: true, json: async () => ({}) };
    },
  };

  const doc = {
    body,
    documentElement: makeEl("html"),
    title: "Pinned Chat One - Antigravity",
    cookie: "",
    createElement: (t) => makeEl(t),
    createElementNS: (_ns, t) => makeEl(t),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener() {},
    removeEventListener() {},
  };

  class FakeDate extends Date {
    static now() { return fakeNow; }
  }

  const sandbox = {
    window: win,
    document: doc,
    Date: FakeDate,
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    JSON,
    Math,
    encodeURIComponent,
    decodeURIComponent,
    console,
    fetch: win.fetch,
  };
  win.window = win;
  win.document = doc;

  vm.runInNewContext(TABSTRIP_SRC, sandbox);
  const ctrl = win.__agyTabStrip;
  assert.ok(ctrl, "tabStrip controller must initialize on window.__agyTabStrip");
  ctrl.mount(body);

  // 1. Only the single pinned chat lands in the pinned tab set; Running & Idle chats stay unpinned.
  const cachedAfterPin = JSON.parse(storage.get("agy.tabStrip.pinnedCache.v1") || "[]");
  assert.deepEqual(
    cachedAfterPin.map((t) => t.id),
    ["conv-pin-1"],
    "pinning ONE chat must only put that 1 chat in pinnedCache, never Running/Idle chats"
  );

  // 2. Unpin/close the chat via the close button handler (simulating tab close / unpin).
  // Trigger unpin by invoking the close button or context menu -> here we test unpin via handleCloseTab on the rendered tab.
  const closeButtons = [];
  const findCloseBtns = (n) => {
    for (const ch of n.children || []) {
      if (ch.className === "agy-tab-close") closeButtons.push(ch);
      findCloseBtns(ch);
    }
  };
  // Use a clickable close button capture by overriding addEventListener on created close buttons.
  let closeClickFn = null;
  const origCreate = doc.createElement;
  doc.createElement = (t) => {
    const el = origCreate(t);
    el.addEventListener = (ev, fn) => {
      if (ev === "click" && el.className === "agy-tab-close") closeClickFn = fn;
    };
    return el;
  };
  ctrl.destroy();
  ctrl.mount(body);
  assert.equal(typeof closeClickFn, "function", "rendered pinned tab must wire a close button click handler");
  closeClickFn({ preventDefault() {}, stopPropagation() {} });
  await new Promise((r) => setTimeout(r, 10));

  assert.ok(
    storeDeltas.some((d) => d.id === "conv-pin-1" && d.pinned === false),
    "closing/unpinning tab must push pinned:false delta to __agyConversationStore"
  );
  assert.deepEqual(
    JSON.parse(storage.get("agy.tabStrip.pinnedCache.v1") || "[]"),
    [],
    "pinnedCache must be empty immediately after unpinning the only pinned tab"
  );

  // 3. Advance clock past the 8s PENDING_REMOVE_TTL_MS and re-render: tab must NOT resurrect!
  fakeNow += 15_000;
  ctrl.refresh();
  assert.deepEqual(
    JSON.parse(storage.get("agy.tabStrip.pinnedCache.v1") || "[]"),
    [],
    "unpinned chat must NOT resurrect after the 8s pending-remove TTL expires"
  );
  ctrl.destroy();
});
