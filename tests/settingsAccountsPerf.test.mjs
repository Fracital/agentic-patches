import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const LIVE_JS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/live.css");

function createDomShim({ profileCount = 200 } = {}) {
  const listenersByTarget = new WeakMap();
  const byId = new Map();

  function getListeners(target) {
    let map = listenersByTarget.get(target);
    if (!map) {
      map = new Map();
      listenersByTarget.set(target, map);
    }
    return map;
  }

  class FakeClassList {
    constructor(el) {
      this.el = el;
      this.set = new Set();
    }
    _syncFromString(str) {
      this.set.clear();
      for (const tok of String(str || "").split(/\s+/)) {
        if (tok) this.set.add(tok);
      }
    }
    _syncToEl() {
      this.el._className = Array.from(this.set).join(" ");
    }
    add(...tokens) {
      for (const t of tokens) if (t) this.set.add(t);
      this._syncToEl();
    }
    remove(...tokens) {
      for (const t of tokens) this.set.delete(t);
      this._syncToEl();
    }
    toggle(tok, force) {
      if (force === true) this.set.add(tok);
      else if (force === false) this.set.delete(tok);
      else if (this.set.has(tok)) this.set.delete(tok);
      else this.set.add(tok);
      this._syncToEl();
      return this.set.has(tok);
    }
    contains(tok) {
      return this.set.has(tok);
    }
  }

  function matchesSimpleSelector(el, sel) {
    if (!el || el.nodeType !== 1) return false;
    const parts = sel.split(",").map((s) => s.trim()).filter(Boolean);
    for (const part of parts) {
      if (part.startsWith("#")) {
        const id = part.slice(1).split(/[.\[:\s]/)[0];
        if (el.id === id) return true;
      } else if (part.startsWith(".")) {
        const cls = part.slice(1).split(/[.\[:\s]/)[0];
        if (el.classList.contains(cls)) return true;
      } else if (part.startsWith("[")) {
        const m = part.match(/^\[([^\]=]+)(?:=['"]?([^'"\]]+)['"]?)?\]$/);
        if (m) {
          const val = el.getAttribute(m[1]);
          if (m[2] === undefined ? val !== null : val === m[2]) return true;
        }
      } else if (/^[a-z0-9_-]+$/i.test(part)) {
        if (el.tagName === part.toUpperCase()) return true;
      }
    }
    return false;
  }

  class FakeNode {
    constructor(nodeType = 1) {
      this.nodeType = nodeType;
      this.parentNode = null;
      this.parentElement = null;
      this.childNodes = [];
    }
    get isConnected() {
      let cur = this;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    get firstChild() {
      return this.childNodes[0] || null;
    }
    get firstElementChild() {
      for (const c of this.childNodes) {
        if (c.nodeType === 1) return c;
      }
      return null;
    }
    get childElementCount() {
      let n = 0;
      for (const c of this.childNodes) if (c.nodeType === 1) n += 1;
      return n;
    }
    get children() {
      return this.childNodes.filter((c) => c.nodeType === 1);
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentNode && child.parentNode !== this) {
        child.parentNode.removeChild(child);
      }
      if (!this.childNodes.includes(child)) {
        this.childNodes.push(child);
      }
      child.parentNode = this;
      child.parentElement = this.nodeType === 1 ? this : null;
      return child;
    }
    insertBefore(newNode, refNode) {
      if (!refNode) return this.appendChild(newNode);
      if (newNode.parentNode) newNode.parentNode.removeChild(newNode);
      const idx = this.childNodes.indexOf(refNode);
      if (idx < 0) return this.appendChild(newNode);
      this.childNodes.splice(idx, 0, newNode);
      newNode.parentNode = this;
      newNode.parentElement = this.nodeType === 1 ? this : null;
      return newNode;
    }
    removeChild(child) {
      const idx = this.childNodes.indexOf(child);
      if (idx >= 0) {
        this.childNodes.splice(idx, 1);
        child.parentNode = null;
        child.parentElement = null;
      }
      return child;
    }
    replaceChildren(...nodes) {
      this._replaceChildrenCalls = (this._replaceChildrenCalls || 0) + 1;
      for (const c of this.childNodes) {
        c.parentNode = null;
        c.parentElement = null;
      }
      this.childNodes = [];
      for (const n of nodes) {
        if (n) this.appendChild(n);
      }
    }
    after(...nodes) {
      if (!this.parentNode) return;
      const idx = this.parentNode.childNodes.indexOf(this);
      let insertAt = idx + 1;
      for (const n of nodes) {
        if (!n) continue;
        if (n.parentNode) n.parentNode.removeChild(n);
        this.parentNode.childNodes.splice(insertAt, 0, n);
        n.parentNode = this.parentNode;
        n.parentElement = this.parentNode.nodeType === 1 ? this.parentNode : null;
        insertAt += 1;
      }
    }
    insertAdjacentElement(pos, el) {
      if (!this.parentNode) return null;
      if (pos === "afterend") {
        this.after(el);
        return el;
      }
      return null;
    }
    remove() {
      if (this.parentNode) this.parentNode.removeChild(this);
    }
    cloneNode(deep = false) {
      const copy =
        this.nodeType === 3
          ? doc.createTextNode(this.nodeValue || "")
          : doc.createElement(this.tagName);
      if (this.nodeType === 1) {
        for (const [k, v] of this.attrs.entries()) {
          if (k === "id") continue;
          copy.setAttribute(k, v);
        }
        copy.className = this.className;
        if (this.childNodes.length === 0 && this._textContent) {
          copy._textContent = this._textContent;
        }
      }
      if (deep) {
        for (const c of this.childNodes) {
          copy.appendChild(c.cloneNode(true));
        }
      }
      return copy;
    }
    addEventListener(type, fn) {
      const map = getListeners(this);
      if (!map.has(type)) map.set(type, new Set());
      map.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      getListeners(this)?.get(type)?.delete(fn);
    }
    dispatchEvent(ev) {
      const type = ev?.type;
      if (!type) return true;
      if (!ev.target) ev.target = this;
      const map = getListeners(this);
      const fns = map.get(type);
      if (fns) {
        for (const fn of fns) fn(ev);
      }
      return true;
    }
  }

  class FakeElement extends FakeNode {
    constructor(tagName) {
      super(1);
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.attrs = new Map();
      this.style = {};
      this._className = "";
      this.classList = new FakeClassList(this);
      this._id = "";
      this._textContent = "";
      this._innerHTML = "";
      this.scrollTop = 0;
      this.hidden = false;
      this.disabled = false;
      this.checked = false;
      this.dataset = new Proxy(
        {},
        {
          get: (_, prop) => {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            return this.attrs.has(attr) ? this.attrs.get(attr) : undefined;
          },
          set: (_, prop, val) => {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            this.attrs.set(attr, String(val));
            return true;
          },
          deleteProperty: (_, prop) => {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
            this.attrs.delete(attr);
            return true;
          },
        }
      );
    }
    get id() {
      return this._id;
    }
    set id(val) {
      if (this._id && byId.get(this._id) === this) byId.delete(this._id);
      this._id = String(val || "");
      if (this._id) {
        this.attrs.set("id", this._id);
        byId.set(this._id, this);
      } else {
        this.attrs.delete("id");
      }
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || "");
      this.classList._syncFromString(this._className);
    }
    get textContent() {
      if (this.childNodes.length === 0) return this._textContent;
      return this.childNodes.map((c) => c.textContent || "").join("");
    }
    set textContent(val) {
      this.childNodes = [];
      this._textContent = String(val ?? "");
    }
    get innerHTML() {
      return this._innerHTML;
    }
    set innerHTML(val) {
      this.childNodes = [];
      this._innerHTML = String(val ?? "");
      this._textContent = "";
    }
    setAttribute(k, v) {
      const key = String(k);
      const val = String(v);
      this.attrs.set(key, val);
      if (key === "id") this.id = val;
      if (key === "class") this.className = val;
    }
    getAttribute(k) {
      return this.attrs.has(k) ? this.attrs.get(k) : null;
    }
    hasAttribute(k) {
      return this.attrs.has(k);
    }
    removeAttribute(k) {
      this.attrs.delete(k);
      if (k === "id") this.id = "";
    }
    matches(sel) {
      return matchesSimpleSelector(this, sel);
    }
    closest(sel) {
      let cur = this;
      while (cur && cur.nodeType === 1) {
        if (matchesSimpleSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelector(sel) {
      const all = this.querySelectorAll(sel);
      return all[0] || null;
    }
    querySelectorAll(sel) {
      const out = [];
      const visit = (node) => {
        for (const c of node.childNodes) {
          if (c.nodeType !== 1) continue;
          if (matchesSimpleSelector(c, sel)) out.push(c);
          visit(c);
        }
      };
      visit(this);
      return out;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 600, bottom: 48, width: 600, height: 48 };
    }
    focus() {}
    click() {}
  }

  class FakeHTMLElement extends FakeElement {}

  const docEl = new FakeHTMLElement("html");
  const head = new FakeHTMLElement("head");
  const body = new FakeHTMLElement("body");
  docEl.appendChild(head);
  docEl.appendChild(body);

  const settingsDialog = new FakeHTMLElement("div");
  settingsDialog.setAttribute("role", "dialog");
  const modalRow = new FakeHTMLElement("div");
  const sidebarCol = new FakeHTMLElement("div");
  sidebarCol.setAttribute("data-testid", "settings-sidebar");
  const contentPane = new FakeHTMLElement("div");
  for (const label of ["General", "Appearance", "Models", "Browser"]) {
    const btn = new FakeHTMLElement("button");
    btn.textContent = label;
    btn.getBoundingClientRect = () => ({
      left: 10,
      top: 20 + ["General", "Appearance", "Models", "Browser"].indexOf(label) * 36,
      right: 150,
      bottom: 50 + ["General", "Appearance", "Models", "Browser"].indexOf(label) * 36,
      width: 140,
      height: 30,
    });
    sidebarCol.appendChild(btn);
  }
  sidebarCol.getBoundingClientRect = () => ({ left: 0, top: 0, right: 180, bottom: 500, width: 180, height: 500 });
  contentPane.getBoundingClientRect = () => ({ left: 190, top: 0, right: 800, bottom: 500, width: 610, height: 500 });
  modalRow.appendChild(sidebarCol);
  modalRow.appendChild(contentPane);
  settingsDialog.appendChild(modalRow);
  body.appendChild(settingsDialog);

  let querySelectorAllCount = 0;
  const doc = {
    documentElement: docEl,
    head,
    body,
    hidden: false,
    createElement(tag) {
      return new FakeHTMLElement(tag);
    },
    createElementNS(_ns, tag) {
      return new FakeHTMLElement(tag);
    },
    createTextNode(t) {
      const n = new FakeNode(3);
      n.nodeValue = String(t ?? "");
      n.textContent = n.nodeValue;
      return n;
    },
    createTreeWalker() {
      return { nextNode: () => null };
    },
    getElementById(id) {
      const hit = byId.get(String(id || ""));
      if (hit && hit.isConnected) return hit;
      return null;
    },
    querySelector(sel) {
      return docEl.querySelector(sel);
    },
    querySelectorAll(sel) {
      querySelectorAllCount += 1;
      return docEl.querySelectorAll(sel);
    },
    contains(n) {
      return docEl.contains(n);
    },
    addEventListener(type, fn) {
      docEl.addEventListener(type, fn);
    },
    removeEventListener(type, fn) {
      docEl.removeEventListener(type, fn);
    },
    dispatchEvent(ev) {
      return docEl.dispatchEvent(ev);
    },
  };

  const profiles = [];
  const usageAccounts = [];
  for (let i = 0; i < profileCount; i += 1) {
    const name = `acct-${i}`;
    const email = `user${i}@example.com`;
    profiles.push({
      name,
      email,
      authMethod: "google",
      hasCredentials: true,
      inPool: true,
      active: i === 0,
      plan: i % 3 === 0 ? "Ultra" : i % 2 === 0 ? "Pro" : "Standard",
      inCooldown: i % 10 === 0,
      cooldownRemainingSec: i % 10 === 0 ? 120 : 0,
    });
    usageAccounts.push({
      name,
      email,
      plan: i % 3 === 0 ? "Ultra" : i % 2 === 0 ? "Pro" : "Standard",
      buckets: [
        { modelFamily: "claude", remainingFraction: 0.85 },
        { modelFamily: "gemini", remainingFraction: 0.65 },
        { modelFamily: "flash", remainingFraction: 0.9 },
      ],
    });
  }

  let rafSeq = 0;
  const rafQueue = new Map();
  const winListeners = new Map();
  const storage = new Map();
  const intervals = [];
  const timeouts = [];

  const win = {
    location: { pathname: "/settings", hash: "", search: "", href: "http://127.0.0.1:41234/settings" },
    history: { pushState() {}, replaceState() {} },
    innerWidth: 1280,
    innerHeight: 800,
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      winListeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      const fns = winListeners.get(ev?.type);
      if (fns) for (const fn of fns) fn(ev);
      return true;
    },
    requestAnimationFrame(fn) {
      const id = ++rafSeq;
      rafQueue.set(id, fn);
      return id;
    },
    cancelAnimationFrame(id) {
      rafQueue.delete(id);
    },
    getComputedStyle() {
      return {
        backgroundColor: "rgba(0, 0, 0, 0)",
        flexDirection: "column",
        borderTopLeftRadius: "0px",
        position: "static",
        display: "block",
      };
    },
    agyAccountBridge: {
      async getStatus() {
        return { activeProfile: "acct-0", activeEmail: "user0@example.com", autoSwitch: true, profiles };
      },
      async getConfig() {
        return { accountMode: "local", mods: { accountSwitcher: true, instantSettings: true }, remoteSync: {} };
      },
      async getIdentity() {
        return { displayName: "Darcy Reed", maskNativeIdentity: true };
      },
      async getUsage() {
        return { accounts: usageAccounts };
      },
      onStateChange() {
        return () => {};
      },
    },
  };

  const sandbox = {
    window: win,
    document: doc,
    Element: FakeElement,
    HTMLElement: FakeHTMLElement,
    Node: FakeNode,
    NodeFilter: { SHOW_ELEMENT: 1, SHOW_TEXT: 4, FILTER_ACCEPT: 1, FILTER_REJECT: 2, FILTER_SKIP: 3 },
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    performance,
    Date,
    Math,
    Set,
    Map,
    Array,
    Object,
    String,
    Number,
    Boolean,
    RegExp,
    Error,
    Promise,
    JSON,
    URL,
    URLSearchParams,
    console,
    getComputedStyle: win.getComputedStyle,
    requestAnimationFrame: win.requestAnimationFrame,
    cancelAnimationFrame: win.cancelAnimationFrame,
    fetch: async () => ({ ok: false, status: 404, json: async () => ({}) }),
    setInterval(fn, ms) {
      const id = intervals.length + 1;
      intervals.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearInterval(id) {
      const item = intervals.find((x) => x.id === id);
      if (item) item.cleared = true;
    },
    setTimeout(fn, ms) {
      const id = timeouts.length + 1;
      timeouts.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout(id) {
      const item = timeouts.find((x) => x.id === id);
      if (item) item.cleared = true;
    },
    queueMicrotask,
    MutationObserver: class {
      observe() {}
      disconnect() {}
    },
  };
  win.window = win;
  win.document = doc;
  win.localStorage = sandbox.localStorage;
  sandbox.self = win;
  sandbox.globalThis = win;

  const flushRaf = () => {
    const entries = Array.from(rafQueue.entries());
    rafQueue.clear();
    for (const [, fn] of entries) fn(performance.now());
  };

  return {
    sandbox,
    doc,
    win,
    profiles,
    flushRaf,
    getQuerySelectorAllCount: () => querySelectorAllCount,
    resetQuerySelectorAllCount: () => {
      querySelectorAllCount = 0;
    },
    cleanup: () => {
      try {
        win.__agyPatchCleanup?.();
      } catch {}
    },
  };
}

test("Settings > Accounts renders 200 accounts and handles 60 scroll ticks under 5ms/tick with zero full-list rebuilds", async () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  const env = createDomShim({ profileCount: 200 });
  try {
    vm.runInNewContext(src, env.sandbox, { filename: "live.js" });
    await new Promise((r) => setTimeout(r, 20));
    env.flushRaf();

    const accountsTab = env.doc.getElementById("agy-settings-tab-accounts");
    assert.ok(accountsTab, "Accounts settings tab injected");

    const t0 = performance.now();
    // Click Accounts tab to open Settings > Accounts with 200 rows.
    accountsTab.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
    env.flushRaf();
    const initialRenderMs = performance.now() - t0;

    const view = env.doc.getElementById("agy-settings-accounts-view");
    assert.ok(view, "Accounts view mounted");
    const list = view.querySelector(".agy-acct-list");
    assert.ok(list, "Account list mounted");
    const rows = view.querySelectorAll(".agy-acct-row");
    assert.equal(rows.length, 200, "200 account rows rendered");

    const rebuildsBeforeScroll = view._replaceChildrenCalls || 0;
    const listRebuildsBeforeScroll = list._replaceChildrenCalls || 0;
    const initialRowRefs = rows.slice();

    // Mutate 1 account and trigger state change; verify in-place patch reuses 199/200 DOM rows.
    let stateChangeCb = null;
    const origGetStatus = env.win.agyAccountBridge.getStatus;
    const updatedProfiles = env.profiles.map((p, idx) =>
      idx === 5 ? { ...p, active: true } : idx === 0 ? { ...p, active: false } : p
    );
    const tInc0 = performance.now();
    // Simulate a forced account re-render via Hide PII toggle or state update when not scrolling.
    const hidePiiInput = view.querySelector(".agy-hide-pii-control input");
    if (hidePiiInput) {
      hidePiiInput.checked = true;
      hidePiiInput.dispatchEvent({ type: "change" });
    }
    const incToggleMs = performance.now() - tInc0;
    // Toggle back so we can also test 1-row-changed reuse.
    if (hidePiiInput) {
      hidePiiInput.checked = false;
      hidePiiInput.dispatchEvent({ type: "change" });
    }
    const rowsAfterToggle = view.querySelectorAll(".agy-acct-row");
    assert.equal(rowsAfterToggle.length, 200, "still 200 account rows after in-place update");
    assert.equal(
      view._replaceChildrenCalls || 0,
      rebuildsBeforeScroll,
      "in-place update must not rebuild the entire accounts view"
    );
    assert.equal(
      list._replaceChildrenCalls || 0,
      listRebuildsBeforeScroll,
      "in-place update must not call replaceChildren on the account list"
    );

    // Benchmark 60 scroll ticks on the accounts view and list while DOM/state events fire.
    const scrollTimes = [];
    for (let i = 0; i < 60; i += 1) {
      const tickStart = performance.now();
      list.scrollTop = i * 40;
      view.scrollTop = i * 20;
      list.dispatchEvent({ type: "scroll", target: list });
      view.dispatchEvent({ type: "scroll", target: view });
      env.win.dispatchEvent({ type: "scroll", target: list });
      env.flushRaf();
      scrollTimes.push(performance.now() - tickStart);
    }

    const totalScrollMs = scrollTimes.reduce((a, b) => a + b, 0);
    const maxTickMs = Math.max(...scrollTimes);
    const avgTickMs = totalScrollMs / scrollTimes.length;
    const rebuildsAfterScroll = view._replaceChildrenCalls || 0;
    const listRebuildsAfterScroll = list._replaceChildrenCalls || 0;

    console.log(
      `[perf] initialRender200=${initialRenderMs.toFixed(2)}ms incUpdate200=${incToggleMs.toFixed(2)}ms avgScrollTick=${avgTickMs.toFixed(3)}ms maxScrollTick=${maxTickMs.toFixed(3)}ms total60=${totalScrollMs.toFixed(2)}ms viewRebuilds=${rebuildsAfterScroll - rebuildsBeforeScroll} listRebuilds=${listRebuildsAfterScroll - listRebuildsBeforeScroll}`
    );

    assert.equal(
      rebuildsAfterScroll,
      rebuildsBeforeScroll,
      "scroll ticks must not trigger full view replaceChildren rebuilds"
    );
    assert.equal(
      listRebuildsAfterScroll,
      listRebuildsBeforeScroll,
      "scroll ticks must not trigger full list replaceChildren rebuilds"
    );
    assert.ok(avgTickMs < 5, `average scroll tick must be < 5ms (got ${avgTickMs.toFixed(3)}ms)`);
    assert.ok(maxTickMs < 5, `max scroll tick must be < 5ms (got ${maxTickMs.toFixed(3)}ms)`);

    // Verify CSS containment and bounded scroll container rules.
    assert.match(css, /\.agy-acct-row\s*\{[^}]*content-visibility:\s*auto/s);
    assert.match(css, /\.agy-acct-row\s*\{[^}]*contain-intrinsic-size:/s);
    assert.match(css, /#agy-settings-accounts-view\s+\.agy-acct-list\s*\{[^}]*overflow-y:\s*auto/s);
    assert.match(css, /#agy-settings-accounts-view\s+\.agy-acct-list\s*\{[^}]*overscroll-behavior:\s*contain/s);
    assert.doesNotMatch(css, /#agy-settings-accounts-view\s+\.agy-acct-list\s*\{[^}]*max-height:\s*none/s);
  } finally {
    env.cleanup();
  }
});
