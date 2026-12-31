import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAB_STRIP_PATH = path.join(REPO_ROOT, "patches/antigravity/tabStrip.js");
const TAB_STRIP_CODE = fs.readFileSync(TAB_STRIP_PATH, "utf8");
const PINNED_CACHE_KEY = "agy.tabStrip.pinnedCache.v1";

function createMinimalDomEnv({ initialStorage = {}, fetchImpl = null } = {}) {
  const storageMap = new Map(Object.entries(initialStorage));

  function matchesSingleSelector(el, sel) {
    const s = sel.trim();
    if (!s || !el || !el.tagName) return false;
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) return el.classList.contains(s.slice(1));
    const tagAttr = /^([a-zA-Z0-9]+)\[([a-zA-Z0-9_-]+)(?:(\*)?="([^"]*)")?(?:\s+i)?\]$/i.exec(s);
    if (tagAttr) {
      if (el.tagName !== tagAttr[1].toUpperCase()) return false;
      const val = el.getAttribute(tagAttr[2]);
      if (tagAttr[4] === undefined) return val !== null;
      if (tagAttr[3] === "*") return String(val || "").toLowerCase().includes(tagAttr[4].toLowerCase());
      return val === tagAttr[4];
    }
    const attrNot = /^\[([a-zA-Z0-9_-]+)\]:not\(\[([a-zA-Z0-9_-]+)\*="([^"]*)"(?:\s+i)?\]\)$/i.exec(s);
    if (attrNot) {
      const has = el.getAttribute(attrNot[1]);
      if (has === null) return false;
      const sub = el.getAttribute(attrNot[2]);
      return !String(sub || "").toLowerCase().includes(attrNot[3].toLowerCase());
    }
    const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:(\*)?="([^"]*)")?(?:\s+i)?\]$/i.exec(s);
    if (attrMatch) {
      const val = el.getAttribute(attrMatch[1]);
      if (attrMatch[3] === undefined) return val !== null;
      if (attrMatch[2] === "*") return String(val || "").toLowerCase().includes(attrMatch[3].toLowerCase());
      return val === attrMatch[3];
    }
    if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(s)) {
      return el.tagName === s.toUpperCase();
    }
    return false;
  }

  function matchesSelector(el, selectorList) {
    return String(selectorList || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .some((sel) => matchesSingleSelector(el, sel));
  }

  class MockClassList {
    constructor(el) {
      this._el = el;
      this._set = new Set();
    }
    _sync() {
      this._el._attrs.set("class", [...this._set].join(" "));
    }
    setFromString(str) {
      this._set = new Set(String(str || "").split(/\s+/).filter(Boolean));
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
      this._sync();
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
      this._sync();
    }
    contains(name) {
      return this._set.has(name);
    }
    toggle(name, force) {
      if (force === undefined) {
        if (this._set.has(name)) {
          this._set.delete(name);
          this._sync();
          return false;
        }
        this._set.add(name);
        this._sync();
        return true;
      }
      if (force) this._set.add(name);
      else this._set.delete(name);
      this._sync();
      return Boolean(force);
    }
  }

  class MockStyle {
    constructor() {
      this._props = new Map();
    }
    setProperty(k, v) {
      this._props.set(k, String(v));
    }
    getPropertyValue(k) {
      return this._props.get(k) || "";
    }
    removeProperty(k) {
      const prev = this._props.get(k) || "";
      this._props.delete(k);
      return prev;
    }
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.children = [];
      this.parentElement = null;
      this.parentNode = null;
      this._attrs = new Map();
      this._listeners = new Map();
      this._textContent = "";
      this.classList = new MockClassList(this);
      this.style = new MockStyle();
      this.dataset = new Proxy(
        {},
        {
          get: (_t, prop) => {
            const attr = "data-" + String(prop).replace(/([A-Z])/g, "-$1").toLowerCase();
            return this._attrs.has(attr) ? this._attrs.get(attr) : undefined;
          },
          set: (_t, prop, val) => {
            const attr = "data-" + String(prop).replace(/([A-Z])/g, "-$1").toLowerCase();
            this._attrs.set(attr, String(val));
            return true;
          },
          deleteProperty: (_t, prop) => {
            const attr = "data-" + String(prop).replace(/([A-Z])/g, "-$1").toLowerCase();
            this._attrs.delete(attr);
            return true;
          },
        }
      );
    }
    get id() {
      return this._attrs.get("id") || "";
    }
    set id(v) {
      this._attrs.set("id", String(v));
    }
    get className() {
      return this._attrs.get("class") || "";
    }
    set className(v) {
      this._attrs.set("class", String(v));
      this.classList.setFromString(v);
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.children = [];
      this._textContent = String(v ?? "");
    }
    get previousElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx > 0 ? this.parentElement.children[idx - 1] : null;
    }
    get nextElementSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 && idx < this.parentElement.children.length - 1
        ? this.parentElement.children[idx + 1]
        : null;
    }
    appendChild(child) {
      if (!child) return child;
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentElement = null;
        child.parentNode = null;
      }
      return child;
    }
    remove() {
      if (this.parentElement) this.parentElement.removeChild(this);
    }
    insertBefore(child, ref) {
      if (!ref) return this.appendChild(child);
      const idx = this.children.indexOf(ref);
      if (idx === -1) return this.appendChild(child);
      if (child.parentElement) child.parentElement.removeChild(child);
      child.parentElement = this;
      child.parentNode = this;
      this.children.splice(idx, 0, child);
      return child;
    }
    replaceChildren(...nodes) {
      for (const c of this.children) {
        c.parentElement = null;
        c.parentNode = null;
      }
      this.children = [];
      this._textContent = "";
      for (const n of nodes) this.appendChild(n);
    }
    setAttribute(name, val) {
      const k = String(name);
      const v = String(val);
      this._attrs.set(k, v);
      if (k === "class") this.classList.setFromString(v);
    }
    getAttribute(name) {
      return this._attrs.has(String(name)) ? this._attrs.get(String(name)) : null;
    }
    hasAttribute(name) {
      return this._attrs.has(String(name));
    }
    removeAttribute(name) {
      const k = String(name);
      this._attrs.delete(k);
      if (k === "class") this.classList.setFromString("");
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
      const list = this._listeners.get(ev.type) || [];
      ev.target = ev.target || this;
      ev.currentTarget = this;
      for (const fn of [...list]) fn.call(this, ev);
      if (ev.bubbles && this.parentElement) {
        this.parentElement.dispatchEvent(ev);
      }
      return !ev.defaultPrevented;
    }
    click() {
      this.dispatchEvent({
        type: "click",
        bubbles: true,
        cancelable: true,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() {},
      });
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentElement;
      }
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, selector)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSelector(child, selector)) out.push(child);
          walk(child);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 100, bottom: 28, width: 100, height: 28 };
    }
    set innerHTML(_v) {
      this.children = [];
      this._textContent = "";
    }
    get innerHTML() {
      return "";
    }
    focus() {}
    blur() {}
  }

  const documentElement = new MockElement("html");
  const head = new MockElement("head");
  const body = new MockElement("body");
  documentElement.appendChild(head);
  documentElement.appendChild(body);

  const document = {
    documentElement,
    head,
    body,
    title: "Antigravity",
    cookie: "",
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_ns, tag) => new MockElement(tag),
    querySelector: (sel) => documentElement.querySelector(sel),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    addEventListener: () => {},
    removeEventListener: () => {},
    getElementById: (id) => documentElement.querySelector(`#${id}`),
  };

  const localStorage = {
    getItem: (k) => (storageMap.has(String(k)) ? storageMap.get(String(k)) : null),
    setItem: (k, v) => {
      storageMap.set(String(k), String(v));
    },
    removeItem: (k) => {
      storageMap.delete(String(k));
    },
  };

  let fakeNow = Date.now();
  class FakeDate extends Date {
    constructor(...args) {
      if (args.length === 0) super(fakeNow);
      else super(...args);
    }
    static now() {
      return fakeNow;
    }
  }

  const window = {
    document,
    localStorage,
    location: { pathname: "/", hash: "", search: "", origin: "http://127.0.0.1:0" },
    history: { pushState() {}, replaceState() {} },
    innerWidth: 1400,
    innerHeight: 900,
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    getComputedStyle: () => ({ overflowY: "visible", display: "block" }),
    requestAnimationFrame: (cb) => { cb(); return 1; },
    cancelAnimationFrame: () => {},
    fetch: fetchImpl || (async () => ({ ok: false, json: async () => null })),
  };

  const sandbox = {
    window,
    document,
    localStorage,
    console,
    Date: FakeDate,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    queueMicrotask,
    URL,
    URLSearchParams,
    fetch: window.fetch,
    module: { exports: {} },
    exports: {},
  };

  vm.runInNewContext(TAB_STRIP_CODE, sandbox, { filename: TAB_STRIP_PATH });

  return {
    window,
    document,
    localStorage,
    storageMap,
    api: window.__agyTabStrip,
    createElement: (t) => new MockElement(t),
    advanceTime: (ms) => { fakeNow += ms; },
  };
}

function makeSidebarRow(env, id, title) {
  const row = env.createElement("div");
  row.setAttribute("data-testid", "conversation-row-sidebar");
  row.setAttribute("data-cascade-id", id);
  const a = env.createElement("a");
  a.setAttribute("href", `/c/${id}`);
  a.setAttribute("aria-label", title);
  a.textContent = title;
  row.appendChild(a);
  return row;
}

test("only Pinned-section rows are pinned when Idle section follows a Pinned section container", () => {
  const env = createMinimalDomEnv();
  const nav = env.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");

  // Standalone Pinned heading followed by a pinned-rows container, then an Idle section container,
  // then a sibling wrapper holding an Idle row (matches extractFolderHint reading "Idle" from idleSection).
  const pinnedHdr = env.createElement("h2");
  pinnedHdr.textContent = "Pinned";
  nav.appendChild(pinnedHdr);

  const pinnedRows = env.createElement("div");
  pinnedRows.appendChild(makeSidebarRow(env, "pin-1", "Real Pin 1"));
  pinnedRows.appendChild(makeSidebarRow(env, "pin-2", "Real Pin 2"));
  nav.appendChild(pinnedRows);

  // Following Idle section container holding its own heading and unpinned rows.
  const idleSection = env.createElement("div");
  const idleInner = env.createElement("div");
  const idleHdr = env.createElement("h2");
  idleHdr.textContent = "Idle";
  idleInner.appendChild(idleHdr);
  idleInner.appendChild(makeSidebarRow(env, "idle-1", "Idle Chat 1"));
  idleInner.appendChild(makeSidebarRow(env, "idle-2", "Idle Chat 2"));
  idleSection.appendChild(idleInner);
  nav.appendChild(idleSection);

  // Separate row sibling wrapper under Idle (matches extractFolderHint reading previous section container).
  const idleRowWrap = env.createElement("div");
  idleRowWrap.appendChild(makeSidebarRow(env, "idle-3", "Idle Chat 3"));
  nav.appendChild(idleRowWrap);

  env.document.body.appendChild(nav);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });

  const pinnedIds = [...env.api.getPinnedIds()];
  assert.deepEqual(pinnedIds, ["pin-1", "pin-2"]);

  const cached = JSON.parse(env.localStorage.getItem(PINNED_CACHE_KEY) || "[]");
  assert.deepEqual(cached.map((c) => c.id), ["pin-1", "pin-2"]);

  env.api.destroy();
});

test("non-pinned section headings with bullet/dot counts are not treated as pinned", () => {
  const env = createMinimalDomEnv();
  const nav = env.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");

  const pinnedHdr = env.createElement("h2");
  pinnedHdr.textContent = "Pinned";
  nav.appendChild(pinnedHdr);
  nav.appendChild(makeSidebarRow(env, "pin-1", "Real Pin 1"));

  const idleHdr = env.createElement("div");
  idleHdr.textContent = "Idle · 11";
  nav.appendChild(idleHdr);
  nav.appendChild(makeSidebarRow(env, "idle-1", "Idle Chat 1"));

  env.document.body.appendChild(nav);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });

  assert.deepEqual([...env.api.getPinnedIds()], ["pin-1"]);
  env.api.destroy();
});

test("loadKnownPinnedTabs repairs poisoned pinnedCache.v1 entries without dropping real pins", () => {
  const poisoned = [
    { id: "real-pin-pinned", title: "Real Pin A", updatedAt: 1000, folderPath: "Pinned" },
    { id: "real-pin-proj", title: "Real Pin B", updatedAt: 1001, folderPath: "my-workspace" },
    { id: "real-pin-empty", title: "Real Pin C", updatedAt: 1002, folderPath: "" },
    { id: "stale-idle-1", title: "Idle Stale 1", updatedAt: 1003, folderPath: "Idle" },
    { id: "stale-idle-2", title: "Idle Stale 2", updatedAt: 1004, folderPath: "Idle · 11" },
    { id: "stale-recent-1", title: "Recent Stale", updatedAt: 1005, folderPath: "Recent" },
  ];
  const env = createMinimalDomEnv({
    initialStorage: { [PINNED_CACHE_KEY]: JSON.stringify(poisoned) },
  });

  // Verify direct write-back on load, even BEFORE init() / discoverTabsFromDom() runs.
  const repairedOnLoad = JSON.parse(env.localStorage.getItem(PINNED_CACHE_KEY) || "[]");
  assert.deepEqual(repairedOnLoad.map((c) => c.id), ["real-pin-pinned", "real-pin-proj", "real-pin-empty"]);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });

  assert.deepEqual([...env.api.getPinnedIds()], ["real-pin-pinned", "real-pin-proj", "real-pin-empty"]);
  const repaired = JSON.parse(env.localStorage.getItem(PINNED_CACHE_KEY) || "[]");
  assert.deepEqual(repaired.map((c) => c.id), ["real-pin-pinned", "real-pin-proj", "real-pin-empty"]);

  env.api.destroy();
});

test("closing a conversation removes it from the pinned list and persisted cache permanently after TTL", () => {
  const rpcs = [];
  const env = createMinimalDomEnv({
    fetchImpl: async (url, init) => {
      rpcs.push({ url, body: JSON.parse(init?.body || "{}") });
      return { ok: true, json: async () => ({}) };
    },
  });

  const nav = env.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");

  const pinnedHdr = env.createElement("h2");
  pinnedHdr.textContent = "Pinned";
  nav.appendChild(pinnedHdr);

  const pinnedRows = env.createElement("div");
  pinnedRows.appendChild(makeSidebarRow(env, "pin-1", "Real Pin 1"));
  nav.appendChild(pinnedRows);

  const idleSection = env.createElement("div");
  const idleHdr = env.createElement("h2");
  idleHdr.textContent = "Idle";
  idleSection.appendChild(idleHdr);
  idleSection.appendChild(makeSidebarRow(env, "idle-0", "Idle Chat 0"));
  nav.appendChild(idleSection);

  const idleWrap = env.createElement("div");
  idleWrap.appendChild(makeSidebarRow(env, "idle-1", "Idle Chat 1"));
  nav.appendChild(idleWrap);

  env.document.body.appendChild(nav);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const closeBtns = root.querySelectorAll(".agy-tab-close");
  // Even if idle-1 appeared initially (buggy behavior before fix), closing it must remove it and keep it gone after TTL.
  const idleTabEl = root.querySelectorAll(".agy-tab").find((el) => el.getAttribute("data-conv-id") === "idle-1");
  if (idleTabEl) {
    const btn = idleTabEl.querySelector(".agy-tab-close");
    assert.ok(btn, "expected close button on tab");
    btn.click();
  } else {
    assert.ok(closeBtns.length >= 1, "expected at least 1 pinned tab close button");
  }

  // Advance past PENDING_REMOVE_TTL_MS (8000ms) and trigger a fresh DOM discovery (e.g. after reload or DOM update).
  env.advanceTime(10000);
  env.api.destroy();
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });

  assert.equal(env.api.getPinnedIds().includes("idle-1"), false);
  const cached = JSON.parse(env.localStorage.getItem(PINNED_CACHE_KEY) || "[]");
  assert.equal(cached.some((c) => c.id === "idle-1"), false);

  env.api.destroy();
});
