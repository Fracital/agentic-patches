import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { performance } from "node:perf_hooks";

const LIVE_JS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.css");

function createDomShim() {
  const byId = new Map();
  let nodeCreations = 0;
  let replaceChildrenCalls = 0;
  let innerHtmlAssignments = 0;
  let querySelectorAllCalls = 0;

  class Element {
    constructor(tagName) {
      nodeCreations += 1;
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.nodeType = 1;
      this.children = [];
      this.childNodes = this.children;
      this.parentElement = null;
      this.parentNode = null;
      this.attrs = new Map();
      this.dataset = {};
      this.style = { setProperty() {}, removeProperty() {}, getPropertyValue: () => "" };
      this._listeners = new Map();
      this._innerHTML = "";
      this.textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.scrollTop = 0;
      this.scrollHeight = 12000;
      this.clientHeight = 600;
      this._classes = new Set();
      this.classList = {
        add: (...cs) => cs.forEach((c) => c && this._classes.add(c)),
        remove: (...cs) => cs.forEach((c) => this._classes.delete(c)),
        toggle: (c, f) => {
          if (f === undefined ? !this._classes.has(c) : f) this._classes.add(c);
          else this._classes.delete(c);
        },
        contains: (c) => this._classes.has(c),
      };
    }
    get id() {
      return this.attrs.get("id") || "";
    }
    set id(v) {
      const prev = this.attrs.get("id");
      if (prev && byId.get(prev) === this) byId.delete(prev);
      const next = String(v || "");
      this.attrs.set("id", next);
      if (next && this.isConnected) byId.set(next, this);
    }
    get className() {
      return Array.from(this._classes).join(" ");
    }
    set className(v) {
      this._classes.clear();
      for (const c of String(v || "").split(/\s+/).filter(Boolean)) this._classes.add(c);
    }
    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(v) {
      innerHtmlAssignments += 1;
      this._innerHTML = String(v || "");
      this.children.length = 0;
    }
    get childElementCount() {
      return this.children.length;
    }
    get firstChild() {
      return this.children[0] || null;
    }
    get nextElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 ? this.parentNode.children[idx + 1] || null : null;
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    _syncIdIndex(connected) {
      const walk = (n) => {
        if (n.id) {
          if (connected) byId.set(n.id, n);
          else if (byId.get(n.id) === n) byId.delete(n.id);
        }
        for (const c of n.children || []) walk(c);
      };
      walk(this);
    }
    setAttribute(k, v) {
      if (k === "id") {
        this.id = v;
        return;
      }
      this.attrs.set(k, String(v));
      if (k.startsWith("data-")) {
        const camel = k.slice(5).replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        this.dataset[camel] = String(v);
      }
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      if (k === "id" && this.id && byId.get(this.id) === this) byId.delete(this.id);
      this.attrs.delete(k);
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx >= 0) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      child.parentElement = this;
      this.children.push(child);
      if (this.isConnected) child._syncIdIndex?.(true);
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!newNode) return newNode;
      if (newNode.parentNode) {
        const oldIdx = newNode.parentNode.children.indexOf(newNode);
        if (oldIdx >= 0) newNode.parentNode.children.splice(oldIdx, 1);
      }
      newNode.parentNode = this;
      newNode.parentElement = this;
      if (!refNode) {
        this.children.push(newNode);
      } else {
        const idx = this.children.indexOf(refNode);
        if (idx >= 0) this.children.splice(idx, 0, newNode);
        else this.children.push(newNode);
      }
      if (this.isConnected) newNode._syncIdIndex?.(true);
      return newNode;
    }
    append(...nodes) {
      for (const n of nodes) if (n && typeof n === "object") this.appendChild(n);
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
        child._syncIdIndex?.(false);
      }
      return child;
    }
    replaceChildren(...nodes) {
      replaceChildrenCalls += 1;
      for (const c of this.children) {
        c.parentNode = null;
        c.parentElement = null;
        c._syncIdIndex?.(false);
      }
      this.children.length = 0;
      for (const n of nodes) if (n && typeof n === "object") this.appendChild(n);
    }
    after(...nodes) {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      let insertAt = idx >= 0 ? idx + 1 : this.parentNode.children.length;
      for (const n of nodes) {
        if (!n || typeof n !== "object") continue;
        n.parentNode = this.parentNode;
        n.parentElement = this.parentNode;
        this.parentNode.children.splice(insertAt++, 0, n);
        if (this.parentNode.isConnected) n._syncIdIndex?.(true);
      }
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    insertAdjacentElement(pos, el) {
      if (pos === "afterend") this.after(el);
      else this.appendChild(el);
      return el;
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    matches(sel) {
      if (!sel) return false;
      const parts = String(sel).split(",").map((s) => s.trim()).filter(Boolean);
      for (const p of parts) {
        if (p.startsWith("#") && this.id === p.slice(1)) return true;
        if (p.startsWith(".") && this._classes.has(p.slice(1))) return true;
        if (p === "button" && this.tagName === "BUTTON") return true;
        if (p === "[role='dialog']" || p === '[role="dialog"]') {
          if (this.getAttribute("role") === "dialog") return true;
        }
        if (p === "[data-agy-cooldown-until-ms]" && this.hasAttribute("data-agy-cooldown-until-ms")) return true;
        if (p.startsWith("[") && p.endsWith("]")) {
          const inner = p.slice(1, -1);
          const eq = inner.indexOf("=");
          if (eq > 0) {
            const k = inner.slice(0, eq).trim();
            const v = inner.slice(eq + 1).trim().replace(/^['"]|['"]$/g, "");
            if (this.getAttribute(k) === v) return true;
          } else if (this.hasAttribute(inner)) {
            return true;
          }
        }
      }
      return false;
    }
    closest(sel) {
      let cur = this;
      while (cur) {
        if (cur.matches?.(sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      querySelectorAllCalls += 1;
      const out = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          if (c.matches?.(sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) {
      const all = this.querySelectorAll(sel);
      return all[0] || null;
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
    dispatchEvent(ev) {
      if (!ev.target) ev.target = this;
      ev.currentTarget = this;
      for (const fn of this._listeners.get(ev.type) || []) fn(ev);
      return true;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 };
    }
    focus() {}
    cloneNode(deep) {
      const c = new Element(this.tagName);
      c.className = this.className;
      c.textContent = this.textContent;
      for (const [k, v] of this.attrs.entries()) c.attrs.set(k, v);
      if (deep) {
        for (const ch of this.children) c.appendChild(ch.cloneNode(true));
      }
      return c;
    }
  }

  const doc = {
    hidden: false,
    documentElement: null,
    head: null,
    body: null,
    activeElement: null,
    createElement: (tag) => new Element(tag),
    createElementNS: (_ns, tag) => new Element(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: String(t || "") }),
    getElementById: (id) => byId.get(id) || null,
    querySelector: (sel) => doc.documentElement.querySelector(sel),
    querySelectorAll: (sel) => doc.documentElement.querySelectorAll(sel),
    addEventListener: (t, fn) => doc.documentElement.addEventListener(t, fn),
    removeEventListener: (t, fn) => doc.documentElement.removeEventListener(t, fn),
    dispatchEvent: (ev) => doc.documentElement.dispatchEvent(ev),
    createTreeWalker: (root, _whatToShow, filter) => {
      const flat = [];
      const walk = (n) => {
        for (const c of n.children || []) {
          const decision = filter?.acceptNode ? filter.acceptNode(c) : 1;
          if (decision === 2) continue; // FILTER_REJECT skips subtree
          if (decision === 1) flat.push(c);
          walk(c);
        }
      };
      walk(root);
      let idx = -1;
      return {
        nextNode() {
          idx += 1;
          return flat[idx] || null;
        },
      };
    },
  };
  doc.documentElement = new Element("html");
  doc.head = new Element("head");
  doc.body = new Element("body");
  doc.documentElement.appendChild(doc.head);
  doc.documentElement.appendChild(doc.body);

  return {
    doc,
    Element,
    getStats: () => ({ nodeCreations, replaceChildrenCalls, innerHtmlAssignments, querySelectorAllCalls }),
    resetStats: () => {
      nodeCreations = 0;
      replaceChildrenCalls = 0;
      innerHtmlAssignments = 0;
      querySelectorAllCalls = 0;
    },
  };
}

function make200Accounts() {
  const profiles = [];
  for (let i = 0; i < 160; i++) {
    profiles.push({
      name: `acct-${i}`,
      email: `user${i}@example.com`,
      authMethod: "oauth",
      hasCredentials: true,
      inPool: i % 10 !== 9,
      active: i === 0,
      inCooldown: i % 7 === 0,
      cooldownRemainingSec: i % 7 === 0 ? 120 + i : 0,
      suspended: i % 25 === 24,
      planLabel: i % 3 === 0 ? "Pro" : "Ultra",
    });
  }
  const minimaxAccounts = [];
  for (let i = 0; i < 20; i++) {
    minimaxAccounts.push({
      id: `mm-${i}`,
      name: `MiniMax ${i}`,
      active: i === 0,
      inPool: true,
      quota: {
        fiveHour: { remainingFraction: 0.8, resetTime: new Date(Date.now() + 3600000).toISOString() },
        weekly: { remainingFraction: 0.6, resetTime: new Date(Date.now() + 86400000).toISOString() },
      },
    });
  }
  const claudeAccounts = [];
  for (let i = 0; i < 20; i++) {
    claudeAccounts.push({
      id: `cl-${i}`,
      name: `Claude ${i}`,
      email: `claude${i}@example.com`,
      active: i === 0,
      inPool: true,
    });
  }
  return {
    status: { activeProfile: "acct-0", profiles },
    persona: { accounts: minimaxAccounts },
    providers: { claude: { accounts: claudeAccounts } },
  };
}

test("Settings > Accounts renders 200 accounts and sustains 60 scroll ticks under 5ms/tick with zero full-list rebuilds", async () => {
  const { doc, Element, getStats, resetStats } = createDomShim();
  const data = make200Accounts();

  const dialog = doc.createElement("div");
  dialog.setAttribute("role", "dialog");
  const modalRow = doc.createElement("div");
  const sidebarCol = doc.createElement("div");
  sidebarCol.setAttribute("data-testid", "settings-sidebar");
  for (const label of ["General", "Appearance", "Models", "Browser"]) {
    const b = doc.createElement("button");
    b.textContent = label;
    sidebarCol.appendChild(b);
  }
  const contentPane = doc.createElement("div");
  modalRow.appendChild(sidebarCol);
  modalRow.appendChild(contentPane);
  dialog.appendChild(modalRow);
  doc.body.appendChild(dialog);

  const rafQueue = [];
  const storage = new Map();

  const sandbox = {
    window: null,
    document: doc,
    Element,
    HTMLElement: Element,
    Node: { ELEMENT_NODE: 1, TEXT_NODE: 3, prototype: {} },
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    navigator: { clipboard: { writeText: async () => {} } },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    location: { href: "http://localhost/", pathname: "/" },
    history: { pushState() {}, replaceState() {} },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
    requestAnimationFrame: (fn) => {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    cancelAnimationFrame: () => {},
    requestIdleCallback: (fn) => setTimeout(fn, 0),
    cancelIdleCallback: () => {},
    setTimeout: () => 1,
    clearTimeout: () => {},
    setInterval: () => 1,
    clearInterval: () => {},
    getComputedStyle: () => ({ display: "block", backgroundColor: "rgb(20, 20, 24)" }),
    fetch: async (url) => {
      const u = String(url);
      if (u.includes("/_agy/persona")) return { ok: true, json: async () => data.persona };
      if (u.includes("/_agy/providers")) return { ok: true, json: async () => ({ providers: data.providers }) };
      if (u.includes("/_agy/tokenmaxxing")) return { ok: true, json: async () => ({ accounts: [] }) };
      return { ok: true, json: async () => ({}) };
    },
    Event: class {
      constructor(t) {
        this.type = t;
      }
      preventDefault() {}
      stopPropagation() {}
    },
    CustomEvent: class {
      constructor(t, o) {
        this.type = t;
        this.detail = o?.detail;
      }
      preventDefault() {}
      stopPropagation() {}
    },
    console,
    Date,
    Math,
    JSON,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    RegExp,
    Error,
    URL,
    URLSearchParams,
    encodeURIComponent,
    decodeURIComponent,
    queueMicrotask,
  };
  sandbox.window = sandbox;
  sandbox.window.localStorage = sandbox.localStorage;
  sandbox.window.agyAccountBridge = {
    getStatus: async () => data.status,
    getUsage: async () => ({ accounts: [] }),
    getConfig: async () => ({ accountMode: "local", remoteSync: {} }),
    getIdentity: async () => ({ displayName: "Darcy Reed" }),
    switchProfile: async () => data.status,
    enableProfile: async () => data.status,
    disableProfile: async () => data.status,
    removeProfile: async () => data.status,
    onStateChange: () => () => {},
  };

  let src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  src = src.replace(
    /\n\}\)\(\);\s*$/,
    `
  window.__agyPerfHooks = {
    renderAccountsViewContent: (...a) => renderAccountsViewContent(...a),
    runDomPass: (...a) => runDomPass(...a),
    computeAccountListSignature: (...a) => computeAccountListSignature(...a),
    setState: (st, per, prov, cfg) => {
      latestStatus = st;
      cachedPersonaState = per;
      cachedProvidersState = prov;
      cachedTokenmaxxingState = { accounts: [] };
      if (cfg) latestConfig = cfg;
    },
    setAccountsTabActive: (v) => { accountsTabActive = v; },
    getAccountsView: () => document.getElementById(ACCOUNTS_VIEW_ID),
  };
})();
`
  );

  vm.runInNewContext(src, sandbox, { filename: "live.js" });
  const hooks = sandbox.window.__agyPerfHooks;
  hooks.setState(data.status, data.persona, data.providers, { accountMode: "local", remoteSync: {} });

  const view = doc.createElement("div");
  view.id = "agy-settings-accounts-view";
  contentPane.after(view);
  const acctTabBtn = doc.createElement("button");
  acctTabBtn.id = "agy-settings-tab-accounts";
  acctTabBtn.textContent = "Accounts";
  sidebarCol.appendChild(acctTabBtn);
  hooks.setAccountsTabActive(true);

  resetStats();
  const tInit0 = performance.now();
  hooks.renderAccountsViewContent(true);
  const initMs = performance.now() - tInit0;
  const initStats = getStats();
  const rowsBefore = view.querySelectorAll(".agy-acct-row");
  assert.equal(rowsBefore.length, 200, "all 200 account rows rendered");

  // 1. runDomPass(false) while Settings > Accounts is open must be fast and skip document-wide button scans
  resetStats();
  const tDom0 = performance.now();
  hooks.runDomPass(false);
  const domPassMs = performance.now() - tDom0;
  const domPassStats = getStats();
  assert.ok(domPassMs < 5, `runDomPass(false) with Settings > Accounts open took ${domPassMs.toFixed(2)}ms (expected < 5ms)`);
  assert.ok(domPassStats.querySelectorAllCalls <= 5, `expected <= 5 querySelectorAll calls, got ${domPassStats.querySelectorAllCalls}`);

  // 2. 60 scroll ticks: wheel + scroll + periodic runDomPass + mid-scroll state change
  resetStats();
  const tickTimes = [];
  for (let i = 0; i < 60; i++) {
    const ts = performance.now();
    view.scrollTop = i * 40;
    view.dispatchEvent({ type: "wheel", target: view, ctrlKey: false, preventDefault() {}, stopPropagation() {} });
    view.dispatchEvent({ type: "scroll", target: view, preventDefault() {}, stopPropagation() {} });
    if (i % 6 === 0) hooks.runDomPass(false);
    if (i === 30) {
      data.status.profiles[7].cooldownRemainingSec -= 35;
      hooks.renderAccountsViewContent(false);
    }
    const frameCbs = rafQueue.splice(0, rafQueue.length);
    for (const fn of frameCbs) {
      try {
        fn(ts);
      } catch {}
    }
    tickTimes.push(performance.now() - ts);
  }
  const scrollStats = getStats();
  const totalScrollMs = tickTimes.reduce((a, b) => a + b, 0);
  const avgTickMs = totalScrollMs / 60;
  const maxTickMs = Math.max(...tickTimes);

  assert.equal(scrollStats.replaceChildrenCalls, 0, "no full-list replaceChildren during scroll");
  assert.equal(scrollStats.nodeCreations, 0, "no row DOM nodes recreated during active scroll");
  assert.ok(maxTickMs < 5, `max scroll tick ${maxTickMs.toFixed(2)}ms exceeded 5ms budget`);
  assert.ok(avgTickMs < 2, `avg scroll tick ${avgTickMs.toFixed(2)}ms exceeded 2ms budget`);

  // 3. After scroll settles, the deferred 1-account update patches only that 1 row in place
  await new Promise((r) => setTimeout(r, 200));
  resetStats();
  const tPatch0 = performance.now();
  const settleCbs = rafQueue.splice(0, rafQueue.length);
  for (const fn of settleCbs) fn(performance.now());
  if (settleCbs.length === 0) hooks.renderAccountsViewContent(false);
  const patchMs = performance.now() - tPatch0;
  const patchStats = getStats();
  const rowsAfter = view.querySelectorAll(".agy-acct-row");
  assert.equal(rowsAfter.length, 200);
  assert.equal(patchStats.replaceChildrenCalls, 0, "incremental update must not call replaceChildren");
  let reusedCount = 0;
  for (let i = 0; i < 200; i++) {
    if (rowsBefore[i] === rowsAfter[i]) reusedCount += 1;
  }
  assert.equal(reusedCount, 199, "199 unchanged rows preserved exact DOM node identity");
  assert.ok(patchMs < 25, `1-account incremental patch took ${patchMs.toFixed(2)}ms (expected < 25ms)`);

  console.log(
    JSON.stringify({
      initMs: +initMs.toFixed(2),
      initNodes: initStats.nodeCreations,
      domPassMs: +domPassMs.toFixed(2),
      domPassQsa: domPassStats.querySelectorAllCalls,
      scrollTotalMs: +totalScrollMs.toFixed(2),
      scrollAvgTickMs: +avgTickMs.toFixed(2),
      scrollMaxTickMs: +maxTickMs.toFixed(2),
      scrollQsa: scrollStats.querySelectorAllCalls,
      patch1RowMs: +patchMs.toFixed(2),
      reusedRows: reusedCount,
    })
  );
});

test("live.css applies content-visibility, bounded scroll containment, and disables dialog backdrop-filter on Accounts", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.match(css, /\.agy-acct-row\s*\{[^}]*content-visibility:\s*auto;/s);
  assert.match(css, /\.agy-acct-row\s*\{[^}]*contain-intrinsic-size:/s);
  assert.match(css, /\.agy-provider-row\s*\{[^}]*content-visibility:\s*auto;/s);
  assert.match(css, /#agy-settings-accounts-view\s+\.agy-acct-list\s*\{[^}]*overflow-y:\s*visible;[^}]*overscroll-behavior:\s*auto;/s);
  assert.match(css, /\[role="dialog"\]:has\(#agy-settings-accounts-view:not\(\[hidden\]\)\)(?:\s*,\s*[^{]+)*\s*\{[^}]*backdrop-filter:\s*none\s*!important;/s);
});
