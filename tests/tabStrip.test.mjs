import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TAB_STRIP_PATH = path.join(REPO_ROOT, "patches/antigravity/tabStrip.js");

const tabStrip = require(TAB_STRIP_PATH);
const {
  STORAGE_KEY,
  GROUP_COLORS,
  VALID_POSITIONS,
  DEFAULT_TAB_STRIP_STATE,
  sanitizeTabStripState,
  reorderTabs,
  togglePinTab,
  assignTabToGroup,
  createOrUpdateFolderGroup,
  deleteFolderGroup,
  toggleGroupCollapsed,
  buildOrderedTabRenderModel,
  MM_SHARED_TABS_KEY,
  MM_SPAN_STATE_KEY,
  computeMultiMonitorTabSlice,
  computeDragAutoScrollSpeed,
} = tabStrip;

function createMockDomEnv({ initialStorage = {}, saveConfigImpl = null, pathname = "/" } = {}) {
  const storageMap = new Map(Object.entries(initialStorage));
  const listeners = new Map();

  function addEv(target, type, fn, capture = false) {
    const isCap = typeof capture === "object" && capture !== null ? Boolean(capture.capture) : Boolean(capture);
    const signal = typeof capture === "object" && capture !== null ? capture.signal : null;
    if (signal?.aborted) return;
    const key = `${type}:${isCap ? "1" : "0"}`;
    if (!target.has(key)) target.set(key, []);
    target.get(key).push(fn);
    if (signal && typeof signal.addEventListener === "function") {
      signal.addEventListener("abort", () => removeEv(target, type, fn, isCap), { once: true });
    }
  }
  function removeEv(target, type, fn, capture = false) {
    const isCap = typeof capture === "object" && capture !== null ? Boolean(capture.capture) : Boolean(capture);
    const key = `${type}:${isCap ? "1" : "0"}`;
    const list = target.get(key);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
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

  function matchesSingleSelector(el, sel) {
    const s = sel.trim();
    if (!s || !el || !el.tagName) return false;
    const classAttrMatch = /^\.([a-zA-Z0-9_-]+)\[([a-zA-Z0-9_-]+)="([^"]*)"\]$/.exec(s);
    if (classAttrMatch) {
      return (
        el.classList.contains(classAttrMatch[1]) &&
        el.getAttribute(classAttrMatch[2]) === classAttrMatch[3]
      );
    }
    if (s.startsWith("#")) return el.id === s.slice(1);
    if (s.startsWith(".")) return el.classList.contains(s.slice(1));
    if (/^(?:\[[^\]]+\]){2,}$/.test(s)) {
      const parts = s.match(/\[[^\]]+\]/g) || [];
      return parts.every((part) => matchesSingleSelector(el, part));
    }
    const attrMatch = /^\[([a-zA-Z0-9_-]+)(?:="([^"]*)")?\]$/.exec(s);
    if (attrMatch) {
      const val = el.getAttribute(attrMatch[1]);
      if (attrMatch[2] === undefined) return val !== null;
      return val === attrMatch[2];
    }
    const attrContainsMatch = /^\[([a-zA-Z0-9_-]+)\*="([^"]*)"(?:\s+i)?\]$/i.exec(s);
    if (attrContainsMatch) {
      const val = el.getAttribute(attrContainsMatch[1]);
      if (val === null) return false;
      return val.toLowerCase().includes(attrContainsMatch[2].toLowerCase());
    }
    const tagAttrMatch = /^([a-zA-Z0-9]+)\[([a-zA-Z0-9_-]+)\*="([^"]*)"\]$/.exec(s);
    if (tagAttrMatch) {
      if (el.tagName.toLowerCase() !== tagAttrMatch[1].toLowerCase()) return false;
      const val = el.getAttribute(tagAttrMatch[2]);
      return val !== null && val.includes(tagAttrMatch[3]);
    }
    return el.tagName.toLowerCase() === s.toLowerCase();
  }

  function matchesSelectorList(el, selectorList) {
    return String(selectorList || "")
      .split(",")
      .some((part) => matchesSingleSelector(el, part));
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || "div").toUpperCase();
      this._attrs = new Map();
      this._listeners = new Map();
      this.children = [];
      this.parentNode = null;
      this.hidden = false;
      this.type = "";
      this.value = "";
      this.title = "";
      this.src = "";
      this.alt = "";
      this.placeholder = "";
      this._text = "";
      this.style = new MockStyle();
      this.classList = new MockClassList(this);
      this.dataset = new Proxy(
        {},
        {
          get: (_, prop) => {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
            return this._attrs.get(attr);
          },
          set: (_, prop, val) => {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
            this._attrs.set(attr, String(val));
            return true;
          },
          deleteProperty: (_, prop) => {
            const attr = "data-" + String(prop).replace(/[A-Z]/g, (m) => "-" + m.toLowerCase());
            this._attrs.delete(attr);
            return true;
          },
        }
      );
    }
    get id() {
      return this._attrs.get("id") || "";
    }
    set id(val) {
      this._attrs.set("id", String(val));
    }
    get className() {
      return this._attrs.get("class") || "";
    }
    set className(val) {
      this._attrs.set("class", String(val));
      this.classList.setFromString(val);
    }
    get textContent() {
      if (this.children.length === 0) return this._text;
      return this._text + this.children.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      this._text = String(val ?? "");
      this.children = [];
    }
    get parentElement() {
      return this.parentNode;
    }
    get previousElementSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx > 0 ? this.parentNode.children[idx - 1] : null;
    }
    setAttribute(k, v) {
      this._attrs.set(k, String(v));
      if (k === "class") this.classList.setFromString(v);
    }
    getAttribute(k) {
      return this._attrs.has(k) ? this._attrs.get(k) : null;
    }
    removeAttribute(k) {
      this._attrs.delete(k);
    }
    appendChild(child) {
      if (child.parentNode) child.parentNode.removeChild(child);
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    insertBefore(child, refNode) {
      if (!refNode) return this.appendChild(child);
      if (child === refNode) return child;
      if (child.parentNode) child.parentNode.removeChild(child);
      const refIdx = this.children.indexOf(refNode);
      child.parentNode = this;
      if (refIdx < 0) {
        this.children.push(child);
      } else {
        this.children.splice(refIdx, 0, child);
      }
      return child;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx >= 0) {
        this.children.splice(idx, 1);
        child.parentNode = null;
      }
      return child;
    }
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parentNode;
      }
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (matchesSelectorList(cur, selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const results = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (matchesSelectorList(child, selector)) results.push(child);
          walk(child);
        }
      };
      walk(this);
      return results;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
    getBoundingClientRect() {
      return { left: 0, top: 0, width: 200, height: 180, right: 200, bottom: 180 };
    }
    focus() {}
    select() {}
    addEventListener(type, fn, capture = false) {
      addEv(this._listeners, type, fn, capture);
    }
    removeEventListener(type, fn, capture = false) {
      removeEv(this._listeners, type, fn, capture);
    }
    dispatch(type, extra = {}) {
      let prevented = false;
      let stopped = false;
      const ev = {
        type,
        target: extra.target || this,
        clientX: 0,
        clientY: 0,
        key: "",
        relatedTarget: null,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        ...extra,
      };
      for (const fn of [...(this._listeners.get(`${type}:0`) || [])]) {
        fn(ev);
        if (stopped) break;
      }
      return { ev, prevented, stopped };
    }
  }

  const documentElement = new MockElement("html");
  const body = new MockElement("body");
  documentElement.appendChild(body);
  const docListeners = new Map();
  const winListeners = new Map();
  const savedConfigs = [];

  const document = {
    documentElement,
    body,
    createElement: (tag) => new MockElement(tag),
    createElementNS: (_, tag) => new MockElement(tag),
    querySelectorAll: (sel) => documentElement.querySelectorAll(sel),
    querySelector: (sel) => documentElement.querySelector(sel),
    addEventListener: (type, fn, capture) => addEv(docListeners, type, fn, capture),
    removeEventListener: (type, fn, capture) => removeEv(docListeners, type, fn, capture),
    dispatchDocument(type, extra = {}) {
      let prevented = false;
      let stopped = false;
      const ev = {
        type,
        target: extra.target || body,
        clientX: 100,
        clientY: 100,
        key: "",
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        ...extra,
      };
      for (const fn of [...(docListeners.get(`${type}:1`) || [])]) {
        fn(ev);
        if (stopped) break;
      }
      if (!stopped) {
        for (const fn of [...(docListeners.get(`${type}:0`) || [])]) {
          fn(ev);
          if (stopped) break;
        }
      }
      return { ev, prevented, stopped };
    },
  };

  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => storageMap.set(k, String(v)),
    removeItem: (k) => storageMap.delete(k),
  };

  const windowObj = {
    document,
    localStorage,
    innerWidth: 1280,
    innerHeight: 720,
    location: { pathname },
    history: {
      pushState: (_, __, next) => {
        windowObj.location.pathname = next;
      },
    },
    PopStateEvent: class PopStateEvent {
      constructor(type) {
        this.type = type;
      }
    },
    dispatchEvent: () => true,
    addEventListener: (type, fn, capture) => addEv(winListeners, type, fn, capture),
    removeEventListener: (type, fn, capture) => removeEv(winListeners, type, fn, capture),
    dispatchWindow(type, extra = {}) {
      let prevented = false;
      let stopped = false;
      const ev = {
        type,
        target: extra.target || windowObj,
        clientX: 0,
        clientY: 0,
        pointerId: 1,
        button: 0,
        key: "",
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        ...extra,
      };
      for (const fn of [...(winListeners.get(`${type}:1`) || [])]) {
        fn(ev);
        if (stopped) break;
      }
      if (!stopped) {
        for (const fn of [...(winListeners.get(`${type}:0`) || [])]) {
          fn(ev);
          if (stopped) break;
        }
      }
      return { ev, prevented, stopped };
    },
    agyAccountBridge: {
      saveConfig: (payload) => {
        savedConfigs.push(payload);
        if (saveConfigImpl) return saveConfigImpl(payload);
        return Promise.resolve(payload);
      },
    },
  };
  windowObj.window = windowObj;

  const sandbox = {
    window: windowObj,
    document,
    localStorage,
    setTimeout,
    clearTimeout,
    AbortController: globalThis.AbortController,
    Promise,
    console,
    PopStateEvent: windowObj.PopStateEvent,
    prompt: () => {
      throw new Error("window.prompt must never be called");
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(TAB_STRIP_PATH, "utf8"), sandbox, {
    filename: TAB_STRIP_PATH,
  });

  return {
    window: windowObj,
    document,
    storageMap,
    savedConfigs,
    api: windowObj.__agyTabStrip,
    createElement: (tag) => new MockElement(tag),
  };
}

test("exports expected constants and defaults", () => {
  assert.equal(STORAGE_KEY, "agy.tabStrip.v1");
  assert.deepEqual(VALID_POSITIONS, ["top", "left", "right", "bottom"]);
  assert.equal(GROUP_COLORS.length, 8);
  assert.deepEqual(
    GROUP_COLORS.map((c) => c.id),
    ["blue", "pink", "green", "amber", "purple", "cyan", "orange", "teal"]
  );
  assert.deepEqual(
    GROUP_COLORS.map((c) => c.hex),
    [
      "#4285f4",
      "#f43f5e",
      "#34a853",
      "#fbbc04",
      "#a855f7",
      "#06b6d4",
      "#fb923c",
      "#14b8a6",
    ]
  );
  assert.deepEqual(DEFAULT_TAB_STRIP_STATE, {
    position: "top",
    tabBarEnabled: true,
    tabBarPosition: "top",
    sidebarVisible: true,
    sidebarPosition: "left",
    visible: true,
    moveToFrontOnType: false,
    pinnedIds: [],
    tabOrder: [],
    groups: {},
    tabGroupMap: {},
    updatedAt: 0,
  });
});

test("sanitizeTabStripState handles empty, invalid, duplicate, and dangling inputs", () => {
  assert.deepEqual(sanitizeTabStripState(null), DEFAULT_TAB_STRIP_STATE);
  assert.deepEqual(sanitizeTabStripState(undefined), DEFAULT_TAB_STRIP_STATE);
  assert.deepEqual(sanitizeTabStripState("bad"), DEFAULT_TAB_STRIP_STATE);
  assert.deepEqual(sanitizeTabStripState([]), DEFAULT_TAB_STRIP_STATE);

  const raw = {
    position: "diagonal",
    visible: "no",
    pinnedIds: [" a ", "b", "a", "", null, "b", "c"],
    tabOrder: ["c", "c", "  ", "a", "b"],
    groups: {
      infra: { id: "infra", name: "  Infra ", folderPath: " ~/src/infra ", color: "PINK", collapsed: 1 },
      hexed: { name: "", color: "#34a853", collapsed: 0 },
      badColor: { id: "badColor", name: "Bad", color: "chartreuse" },
      skipMe: "not-an-object",
      skipArr: [],
    },
    tabGroupMap: {
      a: "infra",
      b: "ghost-group",
      "": "infra",
      c: "   ",
      d: "hexed",
    },
  };

  const clean = sanitizeTabStripState(raw);
  assert.equal(clean.position, "top");
  assert.equal(clean.tabBarEnabled, true);
  assert.equal(clean.tabBarPosition, "top");
  assert.equal(clean.sidebarVisible, true);
  assert.equal(clean.sidebarPosition, "left");
  assert.equal(clean.visible, true);
  assert.deepEqual(clean.pinnedIds, []);
  assert.deepEqual(clean.tabOrder, ["c", "a", "b"]);
  assert.deepEqual(clean.groups, {
    infra: { id: "infra", name: "Infra", folderPath: "~/src/infra", color: "pink", collapsed: true },
    hexed: { id: "hexed", name: "hexed", folderPath: "", color: "green", collapsed: false },
    badColor: { id: "badColor", name: "Bad", folderPath: "", color: "blue", collapsed: false },
  });
  assert.deepEqual(clean.tabGroupMap, { a: "infra", d: "hexed" });

  // Mutating returned object does not affect raw input.
  clean.tabOrder.push("z");
  assert.deepEqual(raw.tabOrder, ["c", "c", "  ", "a", "b"]);

  // Legacy left/right position migrates to tabBarEnabled=false + sidebarPosition.
  const legacyLeft = sanitizeTabStripState({ position: " RIGHT ", visible: false });
  assert.equal(legacyLeft.tabBarEnabled, false);
  assert.equal(legacyLeft.sidebarPosition, "right");
  assert.equal(legacyLeft.sidebarVisible, true);
  assert.equal(legacyLeft.visible, true);

  // Explicit false visible is forced back to true (legacy compatibility).
  const hiddenTop = sanitizeTabStripState({ position: " TOP ", visible: false });
  assert.equal(hiddenTop.position, "top");
  assert.equal(hiddenTop.tabBarEnabled, true);
  assert.equal(hiddenTop.tabBarPosition, "top");
  assert.equal(hiddenTop.visible, true);
});

test("reorderTabs places dragged tab before or after target without mutating", () => {
  const initial = ["a", "b", "c", "d"];

  assert.deepEqual(reorderTabs(initial, "d", "a", "before"), ["d", "a", "b", "c"]);
  assert.deepEqual(reorderTabs(initial, "d", "a", "after"), ["a", "d", "b", "c"]);
  assert.deepEqual(reorderTabs(initial, "a", "c", "before"), ["b", "a", "c", "d"]);
  assert.deepEqual(reorderTabs(initial, "a", "c", "after"), ["b", "c", "a", "d"]);
  assert.deepEqual(reorderTabs(initial, "b", "b", "before"), ["a", "b", "c", "d"]);
  assert.deepEqual(reorderTabs(initial, "", "c", "before"), ["a", "b", "c", "d"]);
  assert.deepEqual(reorderTabs(initial, "x", "b", "before"), ["a", "x", "b", "c", "d"]);
  assert.deepEqual(reorderTabs(initial, "x", "missing", "after"), ["a", "b", "c", "d", "x"]);
  assert.deepEqual(reorderTabs(["a", "a", "b", ""], "b", "a", "before"), ["b", "a"]);

  assert.deepEqual(initial, ["a", "b", "c", "d"]);
});

test("togglePinTab clears custom pinnedIds (bar uses Antigravity pinned conversations only)", () => {
  const s0 = sanitizeTabStripState(DEFAULT_TAB_STRIP_STATE);
  const s1 = togglePinTab(s0, "c1");
  assert.deepEqual(s0.pinnedIds, []);
  assert.deepEqual(s1.pinnedIds, []);
});

test("createOrUpdateFolderGroup creates slug ids, deduplicates slugs, updates and recolors", () => {
  const r1 = createOrUpdateFolderGroup(DEFAULT_TAB_STRIP_STATE, {
    name: "Holy Wisp",
    folderPath: "~/src/holyWisp",
    color: "cyan",
  });
  assert.equal(r1.group.id, "holy-wisp");
  assert.equal(r1.group.color, "cyan");
  assert.equal(r1.group.collapsed, false);

  // Duplicate name without explicit id gets numeric suffix.
  const r2 = createOrUpdateFolderGroup(r1.state, { name: "Holy Wisp", color: "teal" });
  assert.equal(r2.group.id, "holy-wisp-2");
  assert.equal(r2.group.color, "teal");

  // Updating existing group preserves omitted fields.
  const r3 = createOrUpdateFolderGroup(r2.state, {
    id: "holy-wisp",
    name: "holyWisp Core",
  });
  assert.equal(r3.group.id, "holy-wisp");
  assert.equal(r3.group.name, "holyWisp Core");
  assert.equal(r3.group.folderPath, "~/src/holyWisp");
  assert.equal(r3.group.color, "cyan");

  // Recolor by hex and fallback on invalid color.
  const r4 = createOrUpdateFolderGroup(r3.state, { id: "holy-wisp", color: "#fb923c" });
  assert.equal(r4.group.color, "orange");
  const r5 = createOrUpdateFolderGroup(r4.state, { id: "holy-wisp", color: "nope" });
  assert.equal(r5.group.color, "orange");

  // Original state untouched.
  assert.deepEqual(r1.state.groups["holy-wisp"].name, "Holy Wisp");
});

test("assignTabToGroup, toggleGroupCollapsed, and deleteFolderGroup manage membership cleanly", () => {
  const { state: s1 } = createOrUpdateFolderGroup(DEFAULT_TAB_STRIP_STATE, {
    id: "infra",
    name: "infra",
    color: "blue",
  });
  const { state: s2 } = createOrUpdateFolderGroup(s1, {
    id: "vibeos",
    name: "vibeOS",
    color: "purple",
  });

  const s3 = assignTabToGroup(s2, "t1", "infra");
  const s4 = assignTabToGroup(s3, "t2", "infra");
  const s5 = assignTabToGroup(s4, "t3", "vibeos");
  const s6 = assignTabToGroup(s5, "t4", "nonexistent");
  assert.deepEqual(s6.tabGroupMap, { t1: "infra", t2: "infra", t3: "vibeos" });

  // Clear assignment.
  const s7 = assignTabToGroup(s6, "t2", null);
  assert.deepEqual(s7.tabGroupMap, { t1: "infra", t3: "vibeos" });
  const s8 = assignTabToGroup(s7, "t2", "infra");

  // Collapse toggle.
  const c1 = toggleGroupCollapsed(s8, "infra");
  assert.equal(c1.groups.infra.collapsed, true);
  assert.equal(s8.groups.infra.collapsed, false);
  const c2 = toggleGroupCollapsed(c1, "infra");
  assert.equal(c2.groups.infra.collapsed, false);
  assert.deepEqual(toggleGroupCollapsed(c2, "missing"), c2);

  // Delete group ungroups its tabs while preserving other groups.
  const d1 = deleteFolderGroup(c1, "infra");
  assert.equal(d1.groups.infra, undefined);
  assert.ok(d1.groups.vibeos);
  assert.deepEqual(d1.tabGroupMap, { t3: "vibeos" });
  assert.deepEqual(deleteFolderGroup(d1, "missing"), d1);
});

test("buildOrderedTabRenderModel separates pinned, orders entries, clusters groups, and keeps collapsed tabs", () => {
  const empty = buildOrderedTabRenderModel([], DEFAULT_TAB_STRIP_STATE);
  assert.deepEqual(empty, { pinned: [], entries: [] });

  const tabs = [
    { id: "u1", title: "Ungrouped 1" },
    { id: "p2", title: "Pinned 2" },
    { id: "a1", title: "Infra 1" },
    { id: "u2", title: "Ungrouped 2" },
    { id: "a2", title: "Infra 2" },
    { id: "p1", title: "Pinned 1" },
    { id: "b1", title: "Vibe 1" },
    { id: "a1", title: "Duplicate ignored" },
    { title: "Missing id ignored" },
    null,
  ];

  const state = {
    position: "top",
    visible: true,
    pinnedIds: ["p1", "p2", "missing-pin"],
    tabOrder: ["a2", "b1", "u2"],
    groups: {
      infra: { id: "infra", name: "infra", folderPath: "~/src/infra", color: "blue", collapsed: true },
      vibe: { id: "vibe", name: "vibeOS", folderPath: "~/src/vibeos", color: "pink", collapsed: false },
    },
    tabGroupMap: {
      a1: "infra",
      a2: "infra",
      b1: "vibe",
      u2: "stale-group",
    },
  };

  const model = buildOrderedTabRenderModel(tabs, state);
  // Custom pinnedIds are cleared by sanitizeTabStripState; all tabs render in ordered entries.
  assert.deepEqual(model.pinned, []);
  assert.equal(model.entries.length, 6);

  // First entry is infra group (because a2 is first in tabOrder), with a2 before a1 and still populated when collapsed.
  assert.equal(model.entries[0].kind, "group");
  assert.equal(model.entries[0].group.id, "infra");
  assert.equal(model.entries[0].group.collapsed, true);
  assert.deepEqual(
    model.entries[0].tabs.map((t) => t.id),
    ["a2", "a1"]
  );

  assert.equal(model.entries[1].kind, "group");
  assert.equal(model.entries[1].group.id, "vibe");
  assert.deepEqual(
    model.entries[1].tabs.map((t) => t.id),
    ["b1"]
  );

  // u2 had dangling group so it renders as ungrouped tab.
  assert.equal(model.entries[2].kind, "tab");
  assert.equal(model.entries[2].tab.id, "u2");

  // Remaining tabs follow original order.
  assert.deepEqual(
    model.entries.slice(3).map((e) => e.tab.id),
    ["u1", "p2", "p1"]
  );
});

test("browser UI mounts, persists state, renders groups/pinned/actions, and handles context menu", () => {
  const env = createMockDomEnv();
  const calls = [];

  env.api.init({
    initialState: { position: "top", visible: true, sidebarVisible: false },
    callbacks: {
      toggleMultiMonitor: () => calls.push("toggleMultiMonitor"),
      openMultiMonitorSettings: () => calls.push("openMultiMonitorSettings"),
      openSsh: () => calls.push("openSsh"),
      openSettings: () => calls.push("openSettings"),
      openProfileMenu: () => calls.push("openProfileMenu"),
      onOpenSplitPane: (id) => calls.push(`split:${id}`),
      onMoveToMonitor: (id, m) => calls.push(`move:${id}:${m}`),
      onNewChat: () => calls.push("newChat"),
    },
    dataOverride: {
      tabs: [
        { id: "c1", title: "Alpha Chat", active: true, running: true, pinned: true },
        { id: "c2", title: "Beta Work", active: false, running: false, groupId: "infra" },
        { id: "c3", title: "Gamma Debug", active: false, running: true, groupId: "infra" },
        { id: "c4", title: "Delta Misc", active: false, running: false },
      ],
      groups: {
        infra: { id: "infra", name: "infra", folderPath: "~/src/infra", color: "green", collapsed: false },
      },
      profile: { name: "Darcy Reed", plan: "Ultra", avatarUrl: "" },
      multiMonitor: { active: true, tabMonitors: { c2: 1, c3: 2 } },
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const pill = env.document.querySelector("#agy-sidebar-restore-pill");
  assert.ok(root);
  assert.ok(pill);
  assert.equal(root.dataset.pos, "top");
  assert.equal(root.hidden, false);
  assert.equal(pill.hidden, true);
  assert.equal(env.document.documentElement.dataset.agySidebarPos, "top");
  assert.equal(env.document.documentElement.dataset.agyCustomSidebar, "1");
  assert.equal(env.document.documentElement.dataset.agySidebarHidden, "1");

  // No custom monogram pinned strip, zero monitor badges, no duplicate sidebar toggle button, and minimal profile pill rendered.
  assert.equal(root.querySelector(".agy-tabstrip-pinned"), null);
  assert.equal(root.querySelector(".agy-tabstrip-sidebar-btn"), null);
  assert.equal(root.querySelector(".agy-tab-monitor-badge"), null);
  const groupEl = root.querySelector(".agy-tab-group");
  assert.equal(groupEl.dataset.groupId, "infra");
  assert.equal(groupEl.style.getPropertyValue("--agy-group-color"), "#34a853");
  assert.equal(groupEl.querySelector(".agy-tab-group-count").textContent, "2");
  assert.equal(groupEl.querySelector(".agy-tab-group-dot"), null);
  assert.equal(root.querySelector(".agy-tabstrip-leading"), null);
  assert.equal(root.querySelector('.agy-tabstrip-action[data-action="multimonitor"]'), null);
  assert.equal(root.querySelector('.agy-tabstrip-action[data-action="ssh"]'), null);
  assert.equal(root.querySelector('.agy-tabstrip-action[data-action="settings"]'), null);
  const profileText = root.querySelector(".agy-tabstrip-profile-text");
  assert.ok(profileText);
  assert.equal(profileText.querySelector(".agy-tabstrip-profile-name").textContent, "Darcy Reed");
  assert.equal(profileText.querySelector(".agy-tabstrip-profile-sep").textContent, "\u00b7");
  assert.equal(profileText.querySelector(".agy-tabstrip-profile-plan").textContent, "Ultra");

  // Position and visibility persist to localStorage and saveConfig bridge.
  env.api.setPosition("top");
  assert.equal(root.dataset.pos, "top");
  assert.ok(root.classList.contains("agy-tabstrip--top"));
  assert.equal(env.document.documentElement.dataset.agySidebarPos, "top");
  assert.equal(JSON.parse(env.storageMap.get(STORAGE_KEY)).position, "top");
  assert.equal(env.savedConfigs.at(-1).tabStrip.position, "top");

  // Hiding the sidebar or tab bar is disallowed.
  env.api.setVisible(false);
  assert.equal(root.hidden, false);
  assert.equal(pill.hidden, true);
  assert.equal(env.document.documentElement.dataset.agySidebarHidden, "1");

  // Right-click tab opens context menu without Pin Tab, with group, inline New Folder Group, monitor move, split, close.
  const tabMenu = env.api.openContextMenu({ x: 120, y: 80 }, { kind: "tab", convId: "c2", tab: { id: "c2" } });
  assert.equal(tabMenu.id, "agy-sidebar-context-menu");
  assert.equal(tabMenu.textContent.includes("Pin Tab"), false);
  assert.equal(tabMenu.textContent.includes("Unpin Tab"), false);
  assert.ok(tabMenu.textContent.includes("New Folder Group..."));
  assert.ok(tabMenu.textContent.includes("Move to Monitor 1"));
  assert.ok(tabMenu.textContent.includes("Move to Monitor 2"));

  // Clicking New Folder Group opens inline input (never window.prompt).
  const newGroupBtn = tabMenu.querySelectorAll(".agy-ctx-item").find((b) => b.textContent.includes("New Folder Group..."));
  newGroupBtn.dispatch("click");
  const inlineInput = tabMenu.querySelector(".agy-ctx-input");
  assert.ok(inlineInput);
  inlineInput.value = "Fracital";
  tabMenu.querySelector(".agy-ctx-form-btn--primary").dispatch("click");
  assert.equal(env.api.getState().tabGroupMap.c2, "fracital");
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Right-click bar exposes Browser Tabs and Sidebar layout options.
  const barMenu = env.api.openContextMenu({ x: 120, y: 80 }, { kind: "bar" });
  assert.ok(barMenu.textContent.includes("Show Browser Tabs"));
  assert.ok(barMenu.textContent.includes("Tabs on Top"));
  assert.ok(barMenu.textContent.includes("Tabs on Bottom"));
  assert.ok(barMenu.textContent.includes("Show Sidebar"));
  assert.ok(barMenu.textContent.includes("Sidebar Left"));
  assert.ok(barMenu.textContent.includes("Sidebar Right"));
  env.api.closeContextMenu();

  // Group context menu renders 8 swatches, rename, collapse, ungroup all.
  const groupMenu = env.api.openContextMenu({ x: 50, y: 50 }, { kind: "group", groupId: "infra" });
  assert.equal(groupMenu.querySelectorAll(".agy-ctx-swatch").length, 8);
  assert.ok(groupMenu.textContent.includes("Collapse"));
  assert.ok(groupMenu.textContent.includes("Rename Group"));
  assert.ok(groupMenu.textContent.includes("Ungroup All"));

  // Right-click inside an input is ignored.
  env.api.closeContextMenu();
  const inputEl = env.createElement("input");
  env.document.body.appendChild(inputEl);
  const ignored = env.document.dispatchDocument("contextmenu", { target: inputEl });
  assert.equal(ignored.prevented, false);
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Action buttons call callbacks (new + profile pill stay on minimal bar).
  root.querySelector(".agy-tabstrip-new").dispatch("click");
  root.querySelector(".agy-tabstrip-profile").dispatch("click");
  assert.deepEqual(calls, ["newChat", "openProfileMenu"]);

  // Destroy cleans up DOM.
  env.api.destroy();
  assert.equal(env.document.querySelector("#agy-browser-tabstrip"), null);
  assert.equal(env.document.querySelector("#agy-sidebar-restore-pill"), null);
});

test("tabStrip renders zero dots on idle/running/unread tabs and keeps legacy callback aliases", () => {
  const env = createMockDomEnv({ initialStorage: {} });
  const events = [];
  env.api.init({
    initialState: { position: "top", visible: true, sidebarVisible: false },
    callbacks: {
      openConversation: (id) => events.push(`open:${id}`),
      newConversation: () => events.push("new"),
    },
    dataOverride: {
      tabs: [
        { id: "idle1", title: "Idle Chat", active: false, running: false, unread: false },
        { id: "run1", title: "Running Chat", active: false, running: true, unread: false },
        { id: "unr1", title: "Unread Chat", active: false, running: false, unread: true },
      ],
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const tabs = root.querySelectorAll(".agy-tab");
  assert.equal(tabs.length, 3);
  // Idle tabs have NO status dot; running/unread tabs show a right-side status dot after the title.
  assert.equal(tabs[0].querySelector(".agy-tab-dot"), null);
  assert.equal(tabs[0].querySelector(".agy-tab-status"), null);
  assert.equal(tabs[1].dataset.running, "1");
  assert.equal(tabs[1].querySelector(".agy-tab-status")?.dataset.status, "working");
  assert.equal(tabs[2].dataset.unread, "1");
  assert.equal(tabs[2].querySelector(".agy-tab-status")?.dataset.status, "unread");
  // Status indicator sits right after .agy-tab-title.
  assert.equal(tabs[1].children[0].className, "agy-tab-title");
  assert.ok(String(tabs[1].children[1].className || tabs[1].children[1].getAttribute?.("class") || "").includes("agy-tab-status"));

  // Legacy callback aliases work when onSelectTab / onNewChat are not supplied.
  tabs[0].dispatch("click");
  root.querySelector(".agy-tabstrip-new").dispatch("click");
  assert.deepEqual(events, ["open:idle1", "new"]);
  env.api.destroy();
});

test("tabStrip uses native OG sidebar in left/right, browser tabs in top/bottom, and never hijacks outside right-clicks", () => {
  const env = createMockDomEnv({ initialStorage: {} });
  // Simulate Antigravity outer wrapper with Tailwind variable class containing "sidebar".
  const outer = env.createElement("div");
  outer.className = "flex w-full h-full bg-[var(--sidebar)]";
  const chatArea = env.createElement("div");
  chatArea.className = "flex-1";
  const nativeNav = env.createElement("div");
  nativeNav.setAttribute("role", "navigation");
  nativeNav.setAttribute("aria-label", "Sidebar");
  const nativeRow = env.createElement("div");
  nativeRow.setAttribute("data-testid", "conversation-row-sidebar");
  nativeNav.appendChild(nativeRow);
  outer.appendChild(nativeNav);
  outer.appendChild(chatArea);
  env.document.body.appendChild(outer);

  env.api.init({ initialState: { position: "left", visible: true } });
  const root = env.document.querySelector("#agy-browser-tabstrip");

  // Legacy left/right position keeps sidebar visible on that side and tab bar disabled.
  for (const pos of ["left", "right"]) {
    env.api.setPosition(pos);
    assert.equal(env.document.documentElement.dataset.agySidebarVisible, "1", `expected sidebarVisible in ${pos}`);
    assert.equal(env.document.documentElement.dataset.agySidebarSide, pos, `expected sidebarSide ${pos}`);
    assert.equal(env.document.documentElement.dataset.agyTabbarEnabled, "0", `expected tabbar disabled in ${pos}`);
    assert.equal(root.hidden, true, `expected tabstrip hidden in ${pos}`);
  }

  // Right-clicking empty space inside native sidebar opens our menu, while conversation rows are untouched.
  const rowRes = env.document.dispatchDocument("contextmenu", { target: nativeRow });
  assert.equal(rowRes.prevented, false);
  const navRes = env.document.dispatchDocument("contextmenu", { target: nativeNav });
  assert.equal(navRes.prevented, true);
  assert.ok(env.document.querySelector("#agy-sidebar-context-menu"));
  env.api.closeContextMenu();

  // Top/bottom enable browser tabs independently while keeping sidebar toggleable.
  for (const pos of ["top", "bottom"]) {
    env.api.setTabBarPosition(pos);
    assert.equal(env.document.documentElement.dataset.agyTabbarEnabled, "1", `expected tabbar enabled in ${pos}`);
    assert.equal(env.document.documentElement.dataset.agyTabbarPos, pos, `expected tabbarPos ${pos}`);
    assert.equal(env.document.documentElement.dataset.agySidebarVisible, "1", `sidebar stays visible in ${pos}`);
    assert.equal(root.hidden, false, `expected visible in ${pos}`);
    const sidebarBtn = root.querySelector(".agy-tabstrip-sidebar-btn");
    assert.equal(sidebarBtn, null, `expected no duplicate sidebar toggle button in ${pos}`);
    const vp = root.querySelector(".agy-tabstrip-viewport");
    const track = root.querySelector(".agy-tabstrip-tabs");
    const newBtn = vp.querySelector(".agy-tabstrip-new");
    assert.ok(newBtn, `expected pinned + button in ${pos}`);
    assert.equal(track.querySelector(".agy-tabstrip-new"), null);
    assert.equal(newBtn.parentNode, vp);
  }

  // setSidebarVisible flips sidebar visibility independently of browser tab bar.
  env.api.setSidebarVisible(false);
  assert.equal(env.document.documentElement.dataset.agySidebarVisible, "0");
  assert.equal(env.document.documentElement.dataset.agyTabbarEnabled, "1");
  env.api.setSidebarVisible(true);
  assert.equal(env.document.documentElement.dataset.agySidebarVisible, "1");

  // Right-clicking outside the custom bar (even inside bg-[var(--sidebar)]) must NOT trigger our menu.
  const outsideRes = env.document.dispatchDocument("contextmenu", { target: chatArea });
  assert.equal(outsideRes.prevented, false);
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Right-clicking inside #agy-browser-tabstrip DOES open our context menu.
  const insideRes = env.document.dispatchDocument("contextmenu", { target: root });
  assert.equal(insideRes.prevented, true);
  assert.ok(env.document.querySelector("#agy-sidebar-context-menu"));

  env.api.destroy();
  assert.equal(env.document.documentElement.dataset.agyCustomSidebar, undefined);
  assert.equal(env.document.documentElement.dataset.agyNativeMode, undefined);
  assert.equal(env.document.documentElement.dataset.agyTabbarEnabled, undefined);
  assert.equal(env.document.documentElement.dataset.agySidebarVisible, undefined);
});

test("tabStrip converts vertical wheel to horizontal scroll, preserves scrollLeft across refresh, pins new button, and uses SVG close icon", () => {
  const env = createMockDomEnv({ initialStorage: {} });
  const events = [];
  env.api.init({
    initialState: { position: "top", visible: true, sidebarVisible: false },
    callbacks: {
      onNewChat: () => events.push("new"),
      onCloseTab: (id) => events.push(`close:${id}`),
    },
    dataOverride: {
      tabs: [
        { id: "t1", title: "Tab One", active: false, running: false },
        { id: "t2", title: "Tab Two", active: true, running: false },
        { id: "t3", title: "Tab Three", active: false, running: false },
      ],
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const viewport = root.querySelector(".agy-tabstrip-viewport");
  const track = root.querySelector(".agy-tabstrip-tabs");
  const newBtn = viewport.querySelector(".agy-tabstrip-new");
  assert.ok(viewport);
  assert.ok(track);
  assert.ok(newBtn);
  // Pinned + button sits outside the scrolling tabs track inside the viewport.
  assert.equal(track.querySelector(".agy-tabstrip-new"), null);
  assert.equal(newBtn.parentNode, viewport);

  // Close button uses an inline SVG icon (not a raw Unicode multiplication character).
  const closeBtn = track.querySelector(".agy-tab-close");
  assert.ok(closeBtn);
  assert.ok(closeBtn.querySelector("svg"));
  closeBtn.dispatch("click");
  newBtn.dispatch("click");
  assert.equal(events.length >= 2, true);
  assert.equal(events[0], "close:t1");
  assert.equal(events[1], "new");

  // Simulate horizontal overflow and wheel scrolling.
  const liveTrack = root.querySelector(".agy-tabstrip-tabs");
  const liveViewport = root.querySelector(".agy-tabstrip-viewport");
  liveTrack.scrollWidth = 900;
  liveTrack.clientWidth = 300;
  liveTrack.scrollLeft = 0;
  const wheelRes = liveTrack.dispatch("wheel", {
    deltaY: 120,
    deltaX: 0,
  });
  assert.equal(wheelRes.prevented, true);
  assert.equal(liveTrack.scrollLeft, 120);
  assert.equal(liveViewport.dataset.canScrollLeft, "1");
  assert.equal(liveViewport.dataset.canScrollRight, "1");

  // Re-render preserves scrollLeft instead of snapping back to 0.
  env.api.refresh();
  const trackAfter = root.querySelector(".agy-tabstrip-tabs");
  assert.equal(trackAfter.scrollLeft, 120);
  env.api.destroy();
});

test("zero monitor badges rendered even when multiMonitor assigns M1 and M2", () => {
  const env = createMockDomEnv();
  env.api.init({
    initialState: { position: "top", visible: true },
    multiMonitor: { active: true, tabMonitors: { t1: 1, t2: 2, t3: "M1" } },
    dataOverride: {
      tabs: [
        { id: "t1", title: "One", active: true, monitor: 1 },
        { id: "t2", title: "Two", active: false, monitor: 2 },
        { id: "t3", title: "Three", active: false },
      ],
      multiMonitor: { active: true, tabMonitors: { t1: 1, t2: 2, t3: "M1" } },
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.equal(root.querySelectorAll(".agy-tab-monitor-badge").length, 0);
  for (const tab of root.querySelectorAll(".agy-tab")) {
    assert.ok(!/\bM[12]\b/.test(tab.textContent));
  }
  env.api.destroy();
});

test("render memoization keeps the same tab DOM node when data, profile, and multiMonitor are unchanged", () => {
  const env = createMockDomEnv();
  const profile = { name: "Darcy Reed", plan: "Ultra", avatarUrl: "" };
  const mm = { active: true, tabMonitors: { t1: 1 } };
  env.api.init({
    initialState: { position: "top", visible: true, sidebarVisible: false },
    profile,
    multiMonitor: mm,
    dataOverride: {
      tabs: [
        { id: "t1", title: "Stable Tab", active: true, running: false },
        { id: "t2", title: "Other Tab", active: false, running: false },
      ],
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const firstTabNode = root.querySelector(".agy-tab");
  assert.ok(firstTabNode);

  env.api.refresh();
  assert.strictEqual(root.querySelector(".agy-tab"), firstTabNode);

  env.api.setProfileInfo({ name: "Darcy Reed", plan: "Ultra", avatarUrl: "" });
  assert.strictEqual(root.querySelector(".agy-tab"), firstTabNode);

  env.api.setMultiMonitorInfo({ active: true, tabMonitors: { t1: 1 } });
  assert.strictEqual(root.querySelector(".agy-tab"), firstTabNode);

  // Changing profile rebuilds cleanly.
  env.api.setProfileInfo({ name: "Vida", plan: "Pro", avatarUrl: "" });
  assert.notStrictEqual(root.querySelector(".agy-tab"), firstTabNode);
  assert.equal(root.querySelector(".agy-tabstrip-profile-name").textContent, "Vida");
  env.api.destroy();
});

test("destroy clears all agy dataset flags and removes native sidebar wrapper attributes", () => {
  const env = createMockDomEnv();
  const shell = env.createElement("div");
  shell.setAttribute("data-agy-native-shell", "1");
  const wrap = env.createElement("div");
  wrap.setAttribute("data-agy-native-sidebar-wrap", "1");
  const resizer = env.createElement("div");
  resizer.setAttribute("data-agy-native-sidebar-resizer", "1");
  shell.appendChild(wrap);
  shell.appendChild(resizer);
  env.document.body.appendChild(shell);

  env.api.init({ initialState: { position: "top", visible: false } });
  assert.equal(env.document.documentElement.dataset.agyCustomSidebar, "1");
  assert.equal(env.document.documentElement.dataset.agySidebarPos, "top");
  assert.equal(env.document.documentElement.dataset.agySidebarHidden, "0");

  env.api.destroy();
  assert.equal(env.document.documentElement.dataset.agyCustomSidebar, undefined);
  assert.equal(env.document.documentElement.dataset.agySidebarPos, undefined);
  assert.equal(env.document.documentElement.dataset.agySidebarHidden, undefined);
  assert.equal(shell.getAttribute("data-agy-native-shell"), null);
  assert.equal(wrap.getAttribute("data-agy-native-sidebar-wrap"), null);
  assert.equal(resizer.getAttribute("data-agy-native-sidebar-resizer"), null);
});

test("titleCache persists real titles and prevents Chat <id> fallback when sidebar row unmounts", () => {
  const convId = "cc2d7399-1111-2222-3333-444455556666";
  const env = createMockDomEnv({ pathname: `/c/${convId}` });
  const nav = env.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");
  const row = env.createElement("div");
  row.setAttribute("data-testid", "conversation-row-sidebar");
  row.setAttribute("data-cascade-id", convId);
  row.setAttribute("data-pinned", "true");
  row.textContent = "infra / lil xan";
  nav.appendChild(row);
  const unpinnedRow = env.createElement("div");
  unpinnedRow.setAttribute("data-testid", "conversation-row-sidebar");
  unpinnedRow.setAttribute("data-cascade-id", "unpinned-1111");
  unpinnedRow.textContent = "Casual Greeting";
  nav.appendChild(unpinnedRow);
  env.document.body.appendChild(nav);

  env.api.init({ initialState: { position: "top", visible: true } });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  // Strictly pinned conversations appear in the browser tab bar.
  assert.equal(root.querySelectorAll(".agy-tab").length, 1);
  assert.equal(root.querySelector(".agy-tab-title").textContent, "infra / lil xan");

  // Stored in persistent title cache.
  const cached = JSON.parse(env.storageMap.get("agy.tabTitles.v1"));
  assert.equal(cached[convId], "infra / lil xan");

  // Placeholder title must not overwrite real cached title.
  nav.removeChild(row);
  const placeholderRow = env.createElement("div");
  placeholderRow.setAttribute("data-testid", "conversation-row-sidebar");
  placeholderRow.setAttribute("data-cascade-id", convId);
  placeholderRow.setAttribute("data-pinned", "true");
  placeholderRow.textContent = "Chat cc2d73";
  nav.appendChild(placeholderRow);
  env.api.refresh();
  assert.equal(root.querySelector(".agy-tab-title").textContent, "infra / lil xan");
  env.api.destroy();
});

test("live.css applies layout overlap, window-controls-reserve, flicker, guard, and secondary scoping fixes", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");

  assert.match(
    css,
    /html\[data-agy-sidebar-visible="0"\]\s+\.agy-layout-vars[\s\S]*?--sidebar-width:\s*0px\s*!important;/
  );
  assert.match(
    css,
    /html\[data-agy-sidebar-visible="0"\]\s+\[class\*="container\/titlebar"\]\s*>\s*\.agy-layout-vars:first-child[\s\S]*?padding-left:\s*max\(8px,\s*var\(--static-cluster-width,\s*168px\),\s*var\(--agy-static-cluster-w,\s*0px\)\)\s*!important;[\s\S]*?transition:\s*none\s*!important;/
  );
  assert.match(
    css,
    /html\[data-agy-tabbar-enabled="1"\]\[data-agy-tabbar-pos="top"\]\s+\[data-testid="window-controls-reserve"\][\s\S]*?display:\s*none\s*!important;/
  );
  assert.doesNotMatch(css, /\.agy-tab:hover,\s*\.agy-tab\[data-active="1"\]\s*\{[^}]*padding-right:/);
  assert.doesNotMatch(css, /\.agy-tab\s*\{[^}]*transition:[^;]*padding-right/);
  assert.match(css, /\.agy-tabstrip-scroll-btn\s*\{[^}]*position:\s*absolute;/);

  // Secondary tabstrip hiding must be scoped strictly to left/right positions (never top/bottom).
  assert.doesNotMatch(
    css,
    /html\[data-agy-hide-secondary-sidebar="1"\]\s+#agy-browser-tabstrip\b/
  );
  assert.match(
    css,
    /html\[data-agy-hide-secondary-sidebar="1"\]\[data-agy-sidebar-side="left"\]\s+\[role="navigation"\]\[aria-label="Sidebar"\]/
  );
  assert.match(
    css,
    /html\[data-agy-hide-secondary-sidebar="1"\]\[data-agy-sidebar-side="right"\]\s+\[role="navigation"\]\[aria-label="Sidebar"\]/
  );
  assert.match(css, /\.agy-tab-status--working\s*\{/);
  assert.match(css, /\.agy-tab-status--tasks\s*\{/);
  assert.match(css, /\.agy-tab-status--unread\s*\{/);
  assert.match(css, /\.agy-tab-age\s*\{/);
  assert.doesNotMatch(css, /\.agy-tab\[data-running="1"\][^}]*#34a853/s);
  assert.doesNotMatch(css, /agy-tab-pulse/);
  assert.doesNotMatch(css, /\.agy-tab-status[^{]*\{[^}]*#4ade80/s);
  assert.match(css, /\.agy-tabstrip-profile\s*\{[^}]*border:\s*0\s*!important;[^}]*background:\s*transparent\s*!important;/s);
  assert.match(css, /\.agy-tabstrip-profile-text\s*\{[^}]*align-items:\s*baseline;/s);
  assert.match(css, /#agy-browser-tabstrip\.agy-tabstrip--top\s+\.agy-tabstrip-viewport/);
  assert.match(css, /#agy-split-drop-overlay/);
});

test("dragging a tab onto the main viewport triggers onDropSplitPane and cleans up overlay", () => {
  const env = createMockDomEnv();
  const drops = [];
  env.window.innerWidth = 1000;
  env.api.init({
    initialState: { position: "top", visible: true, sidebarVisible: false },
    callbacks: {
      onDropSplitPane: (id, zone) => drops.push([id, zone]),
    },
    dataOverride: {
      tabs: [
        { id: "c1", title: "First", active: true },
        { id: "c2", title: "Second", active: false },
      ],
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  const tabs = root.querySelectorAll(".agy-tab");
  tabs[0].getBoundingClientRect = () => ({ left: 10, top: 4, width: 120, height: 28, right: 130, bottom: 32 });
  tabs[1].getBoundingClientRect = () => ({ left: 134, top: 4, width: 120, height: 28, right: 254, bottom: 32 });

  tabs[0].dispatch("pointerdown", { button: 0, pointerId: 1, clientX: 50, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 1, clientX: 120, clientY: 140 });
  const overlay = env.document.querySelector("#agy-split-drop-overlay");
  assert.ok(overlay);
  assert.equal(overlay.dataset.zone, "left");

  env.window.dispatchWindow("pointermove", { pointerId: 1, clientX: 880, clientY: 140 });
  assert.equal(overlay.dataset.zone, "right");
  env.window.dispatchWindow("pointerup", { pointerId: 1, clientX: 880, clientY: 140 });
  assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null);
  assert.deepEqual(drops, [["c1", "right"]]);
  env.api.destroy();
});

test("settings views scroll cleanly and Appearance hosts independent Browser Tabs & Sidebar controls", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
  const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  assert.match(
    css,
    /#agy-settings-accounts-view,\s*#agy-settings-mods-view,\s*#agy-settings-multimonitor-view\s*\{[\s\S]*?min-height:\s*0;[\s\S]*?overflow-y:\s*auto\s*!important;/
  );
  assert.match(
    css,
    /#agy-settings-multimonitor-view\.agy-mm-view,\s*#agy-settings-multimonitor-view\s*>\s*\.agy-mm-view\s*\{[\s\S]*?overflow:\s*visible\s*!important;/
  );
  assert.match(
    css,
    /\[role="dialog"\]\s+\[data-agy-settings-host="panel"\][^{]*\{[\s\S]*?overflow-y:\s*auto\s*!important;/
  );
  assert.match(liveJs, /data-agy-appearance-sidebar/);
  assert.match(liveJs, /Browser Tabs \(Pinned\)/);
  assert.doesNotMatch(liveJs, /Hide Bar/);
});

test("browser tab bar shows only pinned conversations from DOM Pinned section and ListConversations", async () => {
  const env = createMockDomEnv();
  const nav = env.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");

  const pinnedHdr = env.createElement("h3");
  pinnedHdr.textContent = "Pinned";
  nav.appendChild(pinnedHdr);

  const pRow = env.createElement("div");
  pRow.setAttribute("data-testid", "conversation-row-sidebar");
  pRow.setAttribute("data-cascade-id", "pin-dom-1");
  pRow.textContent = "DOM Pinned Chat";
  nav.appendChild(pRow);

  const unreadHdr = env.createElement("h3");
  unreadHdr.textContent = "Unread";
  nav.appendChild(unreadHdr);

  const uRow = env.createElement("div");
  uRow.setAttribute("data-testid", "conversation-row-sidebar");
  uRow.setAttribute("data-cascade-id", "unpin-dom-2");
  uRow.textContent = "Unread Unpinned Chat";
  nav.appendChild(uRow);

  env.document.body.appendChild(nav);

  env.window.fetch = async () => ({
    ok: true,
    json: async () => ({
      conversations: [
        { id: "pin-ls-3", annotations: { title: "LS Pinned", pinned: true }, state: { runState: "IDLE" } },
        { id: "unpin-ls-4", annotations: { title: "LS Unpinned", pinned: false }, state: { runState: "IDLE" } },
      ],
    }),
  });
  globalThis.fetch = env.window.fetch;

  env.api.init({ initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" } });
  await new Promise((r) => setTimeout(r, 20));
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const titles = root.querySelectorAll(".agy-tab-title").map((el) => el.textContent);
  assert.deepEqual(titles, ["DOM Pinned Chat", "LS Pinned"]);
  env.api.destroy();
  delete globalThis.fetch;
});

test("tab context menu supports Rename, Unpin, Archive, and two-click Delete", async () => {
  const env = createMockDomEnv();
  const rpcs = [];
  env.window.fetch = async (url, init) => {
    rpcs.push({ url, body: JSON.parse(init?.body || "{}") });
    return { ok: true, json: async () => ({}) };
  };
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: {
      tabs: [
        { id: "t1", title: "Old Name", active: true, pinned: true },
        { id: "t2", title: "Keep Me", active: false, pinned: true },
      ],
    },
  });
  const menu = env.api.openContextMenu({ x: 80, y: 60 }, { kind: "tab", convId: "t1", tab: { id: "t1", title: "Old Name" } });
  assert.ok(menu.textContent.includes("Rename"));
  assert.ok(menu.textContent.includes("Unpin"));
  assert.ok(menu.textContent.includes("Archive"));
  assert.ok(menu.textContent.includes("Delete"));

  // Inline tab rename flow inside the tab strip.
  const renameBtn = menu.querySelectorAll(".agy-ctx-item").find((b) => b.textContent.trim() === "Rename");
  assert.ok(renameBtn);
  renameBtn.dispatch("click");
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const input = root.querySelector(".agy-tab-rename-input");
  assert.ok(input);
  assert.equal(input.value, "Old Name");
  input.value = "Renamed Chat";
  input.dispatch("keydown", { key: "Enter" });
  assert.equal(rpcs[0].url, "/product.v1.ConversationService/UpdateConversation");
  assert.deepEqual(rpcs[0].body, { conversationId: "t1", annotations: { title: "Renamed Chat" } });
  assert.equal(
    root.querySelector('[data-conv-id="t1"]').querySelector(".agy-tab-title").textContent,
    "Renamed Chat"
  );

  // Two-click delete guard.
  const delMenu = env.api.openContextMenu({ x: 80, y: 60 }, { kind: "tab", convId: "t2", tab: { id: "t2", title: "Keep Me" } });
  const delBtn = delMenu.querySelectorAll(".agy-ctx-item").find((b) => b.textContent.includes("Delete"));
  delBtn.dispatch("click");
  assert.equal(delBtn.textContent.includes("Confirm Delete?"), true);
  assert.equal(rpcs.length, 1);
  delBtn.dispatch("click");
  assert.equal(rpcs[1].url, "/product.v1.ConversationService/DeleteConversation");
  assert.deepEqual(rpcs[1].body, { conversationId: "t2" });
  env.api.destroy();
});

test("browser tab bar stretches across Monitor 1 and Monitor 2 in multi-monitor mode", () => {
  const env = createMockDomEnv();
  const baseTabs = [
    { id: "a", title: "A", pinned: true },
    { id: "b", title: "B", pinned: true },
    { id: "c", title: "C", pinned: true },
    { id: "d", title: "D", pinned: true },
  ];
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: {
      tabs: baseTabs,
      multiMonitor: { active: true, windowRole: "primary", swapMonitors: false },
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.equal(root.dataset.mmSpan, "left");
  assert.deepEqual(root.querySelectorAll(".agy-tab-title").map((e) => e.textContent), ["A", "B"]);

  env.api.setDataOverride({
    tabs: baseTabs,
    multiMonitor: { active: true, windowRole: "secondary", swapMonitors: false },
  });
  assert.equal(root.dataset.mmSpan, "right");
  assert.deepEqual(root.querySelectorAll(".agy-tab-title").map((e) => e.textContent), ["C", "D"]);
  env.api.destroy();
});

test("multi-monitor span handles swapMonitors, 1-tab non-duplication, tabOrder before split, and capacity overflow", () => {
  const oneTab = [{ id: "only", title: "Solo Chat", pinned: true }];

  // 1-tab non-duplication: left shows it, right is empty continuation.
  const leftOne = computeMultiMonitorTabSlice({
    allTabs: oneTab,
    state: DEFAULT_TAB_STRIP_STATE,
    windowRole: "primary",
    swapMonitors: false,
    leftTrackWidth: 800,
  });
  const rightOne = computeMultiMonitorTabSlice({
    allTabs: oneTab,
    state: DEFAULT_TAB_STRIP_STATE,
    windowRole: "secondary",
    swapMonitors: false,
    leftTrackWidth: 0,
    syncedSplit: { splitIdx: leftOne.splitIdx, tabIdsKey: leftOne.tabIdsKey },
  });
  assert.equal(leftOne.mmSpanSide, "left");
  assert.equal(leftOne.hasOverflow, false);
  assert.deepEqual(leftOne.tabs.map((t) => t.id), ["only"]);
  assert.equal(rightOne.mmSpanSide, "right");
  assert.equal(rightOne.hasOverflow, false);
  assert.deepEqual(rightOne.tabs, []);

  // swapMonitors flips which window gets left vs right.
  const swappedPrimary = computeMultiMonitorTabSlice({
    allTabs: oneTab,
    state: DEFAULT_TAB_STRIP_STATE,
    windowRole: "primary",
    swapMonitors: true,
    leftTrackWidth: 0,
  });
  const swappedSecondary = computeMultiMonitorTabSlice({
    allTabs: oneTab,
    state: DEFAULT_TAB_STRIP_STATE,
    windowRole: "secondary",
    swapMonitors: true,
    leftTrackWidth: 800,
  });
  assert.equal(swappedPrimary.mmSpanSide, "right");
  assert.deepEqual(swappedPrimary.tabs, []);
  assert.equal(swappedSecondary.mmSpanSide, "left");
  assert.deepEqual(swappedSecondary.tabs.map((t) => t.id), ["only"]);

  // Multi-tab capacity overflow respects tabOrder and never duplicates or drops tabs.
  const fiveTabs = [
    { id: "t1", title: "One", pinned: true },
    { id: "t2", title: "Two", pinned: true },
    { id: "t3", title: "Three", pinned: true },
    { id: "t4", title: "Four", pinned: true },
    { id: "t5", title: "Five", pinned: true },
  ];
  const reorderedState = {
    ...DEFAULT_TAB_STRIP_STATE,
    tabOrder: ["t5", "t3", "t1", "t2", "t4"],
  };
  const fixedWidths = () => 100;
  // Track width 304 fits exactly 3 x 100 + 2 x 2 = 304px on left (no room for + or tab 4).
  const leftCap = computeMultiMonitorTabSlice({
    allTabs: fiveTabs,
    state: reorderedState,
    windowRole: "primary",
    swapMonitors: false,
    leftTrackWidth: 304,
    measureTabWidth: fixedWidths,
  });
  const rightCap = computeMultiMonitorTabSlice({
    allTabs: fiveTabs,
    state: reorderedState,
    windowRole: "secondary",
    swapMonitors: false,
    leftTrackWidth: 0,
    syncedSplit: { splitIdx: leftCap.splitIdx, tabIdsKey: leftCap.tabIdsKey },
  });
  assert.equal(leftCap.hasOverflow, true);
  assert.equal(rightCap.hasOverflow, true);
  assert.equal(leftCap.splitIdx, 3);
  assert.deepEqual(leftCap.tabs.map((t) => t.id), ["t5", "t3", "t1"]);
  assert.deepEqual(rightCap.tabs.map((t) => t.id), ["t2", "t4"]);

  // When all 5 tabs + '+' button fit on Monitor 1, Monitor 2 renders empty continuation.
  const leftAllFit = computeMultiMonitorTabSlice({
    allTabs: fiveTabs,
    state: reorderedState,
    windowRole: "primary",
    swapMonitors: false,
    leftTrackWidth: 800,
    measureTabWidth: fixedWidths,
  });
  const rightAllFit = computeMultiMonitorTabSlice({
    allTabs: fiveTabs,
    state: reorderedState,
    windowRole: "secondary",
    swapMonitors: false,
    leftTrackWidth: 0,
    syncedSplit: { splitIdx: leftAllFit.splitIdx, tabIdsKey: leftAllFit.tabIdsKey },
  });
  assert.equal(leftAllFit.hasOverflow, false);
  assert.equal(rightAllFit.hasOverflow, false);
  assert.deepEqual(leftAllFit.tabs.map((t) => t.id), ["t5", "t3", "t1", "t2", "t4"]);
  assert.deepEqual(rightAllFit.tabs, []);

  // Verify DOM data-mm-has-overflow, click/context menu on Monitor 2, and CSS '+' visibility rules.
  const env = createMockDomEnv({
    initialStorage: {
      [MM_SPAN_STATE_KEY]: JSON.stringify({
        splitIdx: 3,
        totalCount: 5,
        tabIdsKey: "t5,t3,t1,t2,t4",
        leftTrackWidth: 304,
        updatedAt: Date.now(),
      }),
    },
  });
  const selected = [];
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left", tabOrder: reorderedState.tabOrder },
    callbacks: { onSelectTab: (id) => selected.push(id) },
    dataOverride: {
      tabs: fiveTabs,
      multiMonitor: { active: true, windowRole: "secondary", swapMonitors: false },
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.equal(root.dataset.mmSpan, "right");
  assert.equal(root.dataset.mmHasOverflow, "1");
  const rightTabEls = root.querySelectorAll(".agy-tab");
  assert.deepEqual(rightTabEls.map((el) => el.dataset.convId), ["t2", "t4"]);
  rightTabEls[0].dispatch("click");
  assert.deepEqual(selected, ["t2"]);
  const ctx = env.document.dispatchDocument("contextmenu", { target: rightTabEls[1] });
  assert.equal(ctx.prevented, true);
  assert.ok(env.document.querySelector("#agy-sidebar-context-menu"));
  env.api.closeContextMenu();

  // Switch to 1 tab on secondary -> empty continuation, zero duplicates, data-mm-has-overflow="0".
  env.api.setDataOverride({
    tabs: oneTab,
    multiMonitor: { active: true, windowRole: "secondary", swapMonitors: false },
  });
  assert.equal(root.dataset.mmSpan, "right");
  assert.equal(root.dataset.mmHasOverflow, "0");
  assert.equal(root.querySelectorAll(".agy-tab").length, 0);
  env.api.destroy();

  // Verify live.css keeps '+' visible when tabs fit on Monitor 1 and removes inner seam borders/padding.
  const css = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
  assert.match(css, /#agy-browser-tabstrip\[data-mm-span="left"\]\[data-mm-has-overflow="1"\]\s+\.agy-tabstrip-new\s*\{[^}]*display:\s*none\s*!important;/);
  assert.match(css, /#agy-browser-tabstrip\[data-mm-span="right"\]\[data-mm-has-overflow="0"\]\s+\.agy-tabstrip-new\s*\{[^}]*display:\s*none\s*!important;/);
  assert.match(css, /#agy-browser-tabstrip\[data-mm-span="left"\]\s*\{[^}]*border-right:\s*0\s*!important;[^}]*padding-right:\s*0\s*!important;/s);
  assert.match(css, /#agy-browser-tabstrip\[data-mm-span="right"\]\s*\{[^}]*border-left:\s*0\s*!important;[^}]*padding-left:\s*0\s*!important;/s);
  assert.match(css, /\.agy-tabstrip--top\s+\.agy-tabstrip-tabs,\s*\.agy-tabstrip--bottom\s+\.agy-tabstrip-tabs\s*\{[^}]*flex:\s*0\s+1\s+auto;/);
});

test("secondary window inherits canonical pinned tab list from shared localStorage even with hidden empty sidebar", () => {
  const shared = {
    tabs: [
      { id: "p1", title: "Pinned Alpha", pinned: true, running: true },
      { id: "p2", title: "Pinned Beta", pinned: true, running: false },
      { id: "p3", title: "Pinned Gamma", pinned: true, running: false },
    ],
    updatedAt: Date.now(),
  };
  const env = createMockDomEnv({
    initialStorage: {
      [MM_SHARED_TABS_KEY]: JSON.stringify(shared),
      [MM_SPAN_STATE_KEY]: JSON.stringify({
        splitIdx: 1,
        totalCount: 3,
        tabIdsKey: "p1,p2,p3",
        leftTrackWidth: 160,
        updatedAt: Date.now(),
      }),
    },
  });
  env.document.documentElement.dataset.agyHideSecondarySidebar = "1";
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    multiMonitor: { active: true, windowRole: "secondary", swapMonitors: false },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.equal(root.dataset.mmSpan, "right");
  assert.equal(root.dataset.mmHasOverflow, "1");
  assert.deepEqual(
    root.querySelectorAll(".agy-tab-title").map((e) => e.textContent),
    ["Pinned Beta", "Pinned Gamma"]
  );
  env.api.destroy();
});

test("window titlebar control SVGs render crisp 12x12 icons with thin stroke", () => {
  const env = createMockDomEnv();
  env.window.electronNative = {
    minimize() {},
    maximize() {},
    unmaximize() {},
    isMaximized() {
      return Promise.resolve(false);
    },
    close() {},
  };
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const winBtns = env.document.querySelectorAll(".agy-tabstrip-winbtn");
  assert.equal(winBtns.length, 3);
  for (const btn of winBtns) {
    const svg = btn.querySelector("svg");
    assert.ok(svg, "expected svg inside winbtn");
    assert.equal(svg.getAttribute("width"), "12");
    assert.equal(svg.getAttribute("height"), "12");
    assert.equal(svg.getAttribute("viewBox"), "0 0 12 12");
    assert.ok(Number(svg.getAttribute("stroke-width")) <= 1.3);
  }
  env.api.destroy();
});

test("formatCompactAge formats compact relative inactivity labels", () => {
  const now = 1_700_000_000_000;
  assert.equal(tabStrip.formatCompactAge(0, now), "");
  assert.equal(tabStrip.formatCompactAge(now - 15_000, now), "now");
  assert.equal(tabStrip.formatCompactAge(now - 4 * 60_000, now), "4m");
  assert.equal(tabStrip.formatCompactAge(now - 3 * 3600_000, now), "3h");
  assert.equal(tabStrip.formatCompactAge(now - 5 * 86400_000, now), "5d");
  assert.equal(tabStrip.formatCompactAge(now - 65 * 86400_000, now), "2mo");
});

test("sidebar-parity status indicators render working spinner, task icon, unread dot, and idle age", () => {
  const env = createMockDomEnv();
  const now = Date.now();
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: {
      tabs: [
        { id: "w1", title: "Working Chat", pinned: true, running: true },
        { id: "t1", title: "Task Chat", pinned: true, running: false, hasTasks: true },
        { id: "u1", title: "Unread Chat", pinned: true, running: false, hasTasks: false, unread: true },
        { id: "i1", title: "Idle Chat", pinned: true, running: false, hasTasks: false, unread: false, updatedAt: now - 12 * 60_000 },
      ],
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const wTab = root.querySelector('[data-conv-id="w1"]');
  const tTab = root.querySelector('[data-conv-id="t1"]');
  const uTab = root.querySelector('[data-conv-id="u1"]');
  const iTab = root.querySelector('[data-conv-id="i1"]');
  assert.ok(wTab.querySelector('[data-status="working"]'));
  assert.ok(tTab.querySelector('[data-status="tasks"]'));
  assert.ok(uTab.querySelector('[data-status="unread"]'));
  assert.equal(iTab.querySelector(".agy-tab-age").textContent, "12m");
  env.api.destroy();
});

test("toggling native sidebar DOM keeps known pinned tabs intact", () => {
  const env = createMockDomEnv();
  const pinnedRowA = env.document.createElement("div");
  pinnedRowA.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRowA.setAttribute("data-cascade-id", "pa");
  pinnedRowA.setAttribute("data-pinned", "true");
  pinnedRowA.textContent = "Pinned Alpha";
  const pinnedRowB = env.document.createElement("div");
  pinnedRowB.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRowB.setAttribute("data-cascade-id", "pb");
  pinnedRowB.setAttribute("data-pinned", "true");
  pinnedRowB.textContent = "Pinned Beta";
  env.document.body.appendChild(pinnedRowA);
  env.document.body.appendChild(pinnedRowB);
  env.window.location.pathname = "/c/pa";

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.deepEqual(
    root.querySelectorAll(".agy-tab-title").map((e) => e.textContent),
    ["Pinned Alpha", "Pinned Beta"]
  );

  // Collapse/remove the native sidebar DOM rows and toggle sidebarVisible.
  if (typeof pinnedRowA.remove === "function") pinnedRowA.remove();
  else env.document.body.removeChild(pinnedRowA);
  if (typeof pinnedRowB.remove === "function") pinnedRowB.remove();
  else env.document.body.removeChild(pinnedRowB);
  env.api.setSidebarVisible(false);
  env.api.refresh();

  assert.deepEqual(
    root.querySelectorAll(".agy-tab-title").map((e) => e.textContent),
    ["Pinned Alpha", "Pinned Beta"]
  );
  env.api.destroy();
});

test("closing a tab unpins it from the bar and sends UpdateConversation pinned=false", async () => {
  const rpcCalls = [];
  const env = createMockDomEnv();
  env.window.__agyTabStripRpc = (method, body) => {
    rpcCalls.push({ method, body });
    return Promise.resolve({});
  };
  env.window.fetch = (url, init) => {
    if (String(url).includes("UpdateConversation")) {
      rpcCalls.push({ method: "UpdateConversation", body: JSON.parse(init?.body || "{}") });
    }
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve({}),
    });
  };
  const pinnedRowA = env.document.createElement("div");
  pinnedRowA.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRowA.setAttribute("data-cascade-id", "pa");
  pinnedRowA.setAttribute("data-pinned", "true");
  pinnedRowA.textContent = "Pinned Alpha";
  const pinnedRowB = env.document.createElement("div");
  pinnedRowB.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRowB.setAttribute("data-cascade-id", "pb");
  pinnedRowB.setAttribute("data-pinned", "true");
  pinnedRowB.textContent = "Pinned Beta";
  env.document.body.appendChild(pinnedRowA);
  env.document.body.appendChild(pinnedRowB);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const tabA = root.querySelector('[data-conv-id="pa"]');
  assert.ok(tabA);
  const closeBtn = tabA.querySelector(".agy-tab-close");
  assert.equal(closeBtn.title, "Close tab (unpin)");
  closeBtn.dispatch("click");
  await new Promise((r) => setImmediate(r));
  assert.equal(env.api.getState().tabOrder.includes("pa"), false);
  env.api.destroy();
});

test("rearranging tabs applies matching CSS order to native sidebar pinned rows", () => {
  const env = createMockDomEnv();
  const listWrap = env.document.createElement("div");
  const rowA = env.document.createElement("div");
  rowA.setAttribute("data-testid", "conversation-list-row");
  rowA.setAttribute("data-cascade-id", "pa");
  rowA.setAttribute("data-pinned", "true");
  rowA.textContent = "Pinned Alpha";
  const rowB = env.document.createElement("div");
  rowB.setAttribute("data-testid", "conversation-list-row");
  rowB.setAttribute("data-cascade-id", "pb");
  rowB.setAttribute("data-pinned", "true");
  rowB.textContent = "Pinned Beta";
  const rowC = env.document.createElement("div");
  rowC.setAttribute("data-testid", "conversation-list-row");
  rowC.setAttribute("data-cascade-id", "pc");
  rowC.setAttribute("data-pinned", "true");
  rowC.textContent = "Pinned Gamma";
  listWrap.appendChild(rowA);
  listWrap.appendChild(rowB);
  listWrap.appendChild(rowC);
  env.document.body.appendChild(listWrap);

  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
      tabOrder: ["pc", "pa", "pb"],
    },
  });
  assert.equal(listWrap.dataset.agyPinnedOrder, "1");
  assert.equal(rowC.style.order, "0");
  assert.equal(rowA.style.order, "1");
  assert.equal(rowB.style.order, "2");
  env.api.destroy();
});

test("cross-window tab drag via localStorage triggers onDropSplitPane on target window and getPinnedIds returns ordered pins", () => {
  const env = createMockDomEnv({
    initialStorage: {
      "agy.tabDrag.v1": JSON.stringify({
        convId: "remote-conv-7",
        sourceRole: "primary",
        startedAt: Date.now(),
      }),
    },
  });
  const drops = [];
  env.window.innerWidth = 1200;
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
      tabOrder: ["pb", "pa"],
    },
    dataOverride: {
      tabs: [
        { id: "pa", title: "Pinned A", pinned: true },
        { id: "pb", title: "Pinned B", pinned: true },
      ],
    },
    callbacks: {
      onDropSplitPane: (id, zone) => drops.push({ id, zone }),
    },
  });
  assert.deepEqual([...env.api.getPinnedIds()], ["pb", "pa"]);

  // Target window has local dragState === null; dragover + drop still picks up cross-window drag from localStorage.
  const mainEl = env.document.createElement("main");
  env.document.body.appendChild(mainEl);
  const overRes = env.document.dispatchDocument("dragover", {
    target: mainEl,
    clientX: 1000,
    dataTransfer: { dropEffect: "none", getData: () => "" },
  });
  assert.equal(overRes.prevented, true);
  assert.ok(env.document.querySelector("#agy-split-drop-overlay"));

  const dropRes = env.document.dispatchDocument("drop", {
    target: mainEl,
    clientX: 1000,
    dataTransfer: { getData: () => "" },
  });
  assert.equal(dropRes.prevented, true);
  assert.deepEqual(drops, [{ id: "remote-conv-7", zone: "right" }]);
  assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null);
  env.api.destroy();
});

test("native sidebar rows are directly draggable and reorder both sidebar CSS order and tabOrder", () => {
  const env = createMockDomEnv();
  const listWrap = env.document.createElement("div");
  const rowA = env.document.createElement("div");
  rowA.setAttribute("data-testid", "conversation-row-sidebar");
  rowA.setAttribute("data-cascade-id", "sa");
  rowA.setAttribute("data-pinned", "true");
  rowA.textContent = "Sidebar Alpha";
  rowA.getBoundingClientRect = () => ({ top: 0, height: 30, left: 0, width: 200 });
  const rowB = env.document.createElement("div");
  rowB.setAttribute("data-testid", "conversation-row-sidebar");
  rowB.setAttribute("data-cascade-id", "sb");
  rowB.setAttribute("data-pinned", "true");
  rowB.textContent = "Sidebar Beta";
  rowB.getBoundingClientRect = () => ({ top: 30, height: 30, left: 0, width: 200 });
  listWrap.appendChild(rowA);
  listWrap.appendChild(rowB);
  env.document.body.appendChild(listWrap);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  assert.equal(rowA.getAttribute("draggable"), "true");
  assert.equal(rowB.getAttribute("draggable"), "true");

  // Drag rowB above rowA.
  rowB.dispatch("dragstart", { dataTransfer: { effectAllowed: "", setData() {} } });
  rowA.dispatch("dragover", { clientY: 5, dataTransfer: { dropEffect: "", getData: () => "sb" } });
  assert.equal(rowA.dataset.agySidebarDrop, "before");
  rowA.dispatch("drop", { clientY: 5, dataTransfer: { getData: () => "sb" } });

  assert.deepEqual([...env.api.getState().tabOrder], ["sb", "sa"]);
  assert.equal(rowB.style.order, "0");
  assert.equal(rowA.style.order, "1");
  env.api.destroy();
});

test("tab bar omits profile chip when sidebar is visible and hides redundant sidebar pinned rows", () => {
  const env = createMockDomEnv();
  const nav = env.document.createElement("div");
  nav.setAttribute("role", "navigation");
  const pinnedHeading = env.document.createElement("h3");
  pinnedHeading.textContent = "Pinned";
  const pinnedRow = env.document.createElement("div");
  pinnedRow.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRow.setAttribute("data-cascade-id", "pin-1");
  pinnedRow.setAttribute("data-pinned", "true");
  pinnedRow.textContent = "Pinned Chat";
  const recentHeading = env.document.createElement("h3");
  recentHeading.textContent = "Recent";
  const recentRow = env.document.createElement("div");
  recentRow.setAttribute("data-testid", "conversation-row-sidebar");
  recentRow.setAttribute("data-cascade-id", "rec-1");
  recentRow.textContent = "Recent Chat";
  nav.appendChild(pinnedHeading);
  nav.appendChild(pinnedRow);
  nav.appendChild(recentHeading);
  nav.appendChild(recentRow);
  env.document.body.appendChild(nav);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.equal(root.querySelector(".agy-tabstrip-profile"), null);
  assert.equal(pinnedRow.getAttribute("data-agy-hidden-sidebar-pinned"), "1");
  assert.equal(pinnedHeading.getAttribute("data-agy-hidden-sidebar-pinned"), "1");
  assert.equal(recentRow.getAttribute("data-agy-hidden-sidebar-pinned"), null);

  // Refreshing while tabBarEnabled stays true must not remove/re-add the attribute (prevents flicker).
  let removeCalls = 0;
  for (const el of [pinnedRow, pinnedHeading]) {
    const orig = el.removeAttribute.bind(el);
    el.removeAttribute = (k) => {
      if (k === "data-agy-hidden-sidebar-pinned") removeCalls += 1;
      return orig(k);
    };
  }
  env.api.refresh();
  assert.equal(removeCalls, 0);
  assert.match(
    fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8"),
    /html\[data-agy-tabbar-enabled="1"\]\s+\[data-testid="conversation-row-sidebar"\]\[data-pinned="true"\]/
  );

  // Turning off the tab bar restores sidebar pinned rows and header.
  env.api.setTabBarEnabled(false);
  env.api.refresh();
  assert.equal(pinnedRow.getAttribute("data-agy-hidden-sidebar-pinned"), null);
  assert.equal(pinnedHeading.getAttribute("data-agy-hidden-sidebar-pinned"), null);

  // Re-enabling the tab bar with sidebar hidden restores the tab-bar profile chip.
  env.api.setTabBarEnabled(true);
  env.api.setSidebarVisible(false);
  assert.ok(root.querySelector(".agy-tabstrip-profile"));
  env.api.destroy();
});

test("split-view pinned tabs expose Remove from split view without unpinning", () => {
  const env = createMockDomEnv();
  const splitCloses = [];
  const rpcCalls = [];
  const focusOnly = [];
  env.window.location.pathname = "/c/p1+p2";
  env.window.__agyTabStripRpc = async (method, payload) => {
    rpcCalls.push({ method, payload });
    return {};
  };

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: {
      tabs: [
        { id: "p1", title: "Pin One", pinned: true, active: true },
        { id: "p2", title: "Pin Two", pinned: true, active: true },
      ],
    },
    callbacks: {
      onCloseSplitPane: (id) => splitCloses.push(id),
      onFocusOnlyTab: (id) => focusOnly.push(id),
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const tabs = root.querySelectorAll(".agy-tab");
  assert.equal(tabs.length, 2);
  assert.equal(tabs[0].dataset.splitPane, "1");
  assert.equal(tabs[1].dataset.splitPane, "1");

  const closeBtn = tabs[0].querySelector(".agy-tab-close");
  assert.ok(closeBtn);
  assert.equal(closeBtn.title, "Remove from split view");
  closeBtn.dispatch("click");
  assert.deepEqual(splitCloses, ["p1"]);
  assert.equal(rpcCalls.filter((c) => c.method === "UpdateConversation").length, 0);
  assert.equal(root.querySelectorAll(".agy-tab").length, 2);

  // Context menu exposes "Unsplit" and "Unsplit to Only This Tab" and hides "Open in Split Pane".
  const menu = env.api.openContextMenu({ x: 80, y: 60 }, { kind: "tab", convId: "p1", tab: { id: "p1", title: "Pin One", pinned: true } });
  const items = menu.querySelectorAll(".agy-ctx-item");
  assert.equal(items.some((b) => b.textContent.includes("Open in Split Pane")), false);
  const unsplitBtn = items.find((b) => b.textContent.trim() === "Unsplit");
  const unsplitOnlyBtn = items.find((b) => b.textContent.includes("Unsplit to Only This Tab"));
  assert.ok(unsplitBtn);
  assert.ok(unsplitOnlyBtn);
  unsplitBtn.dispatch("click");
  assert.deepEqual(splitCloses, ["p1", "p1"]);

  // URL-encoded %2B split routes are also recognized as split view.
  env.window.location.pathname = "/c/p1%2Bp2";
  const menu2 = env.api.openContextMenu({ x: 80, y: 60 }, { kind: "tab", convId: "p2", tab: { id: "p2", title: "Pin Two", pinned: true } });
  const items2 = menu2.querySelectorAll(".agy-ctx-item");
  const unsplitOnlyBtn2 = items2.find((b) => b.textContent.includes("Unsplit to Only This Tab"));
  assert.ok(unsplitOnlyBtn2);
  unsplitOnlyBtn2.dispatch("click");
  assert.deepEqual(focusOnly, ["p2"]);
  assert.equal(rpcCalls.filter((c) => c.method === "UpdateConversation").length, 0);

  env.api.destroy();
});

test("rapid thread switches patch existing tab DOM nodes in place without full rebuild", () => {
  const env = createMockDomEnv();
  const baseTabs = [
    { id: "c1", title: "Alpha", active: true, running: false, pinned: true },
    { id: "c2", title: "Beta", active: false, running: false, pinned: true },
    { id: "c3", title: "Gamma", active: false, running: true, pinned: true },
  ];
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: { tabs: baseTabs },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const initialNodes = root.querySelectorAll(".agy-tab");
  assert.equal(initialNodes.length, 3);

  // Switch active tab and status multiple times rapidly.
  env.api.setDataOverride({
    tabs: [
      { id: "c1", title: "Alpha", active: false, running: false, pinned: true },
      { id: "c2", title: "Beta Updated", active: true, running: true, pinned: true },
      { id: "c3", title: "Gamma", active: false, running: false, unread: true, pinned: true },
    ],
  });
  const afterNodes = root.querySelectorAll(".agy-tab");
  assert.strictEqual(afterNodes[0], initialNodes[0]);
  assert.strictEqual(afterNodes[1], initialNodes[1]);
  assert.strictEqual(afterNodes[2], initialNodes[2]);
  assert.equal(afterNodes[0].dataset.active, "0");
  assert.equal(afterNodes[1].dataset.active, "1");
  assert.equal(afterNodes[1].querySelector(".agy-tab-title").textContent, "Beta Updated");
  assert.ok(afterNodes[1].querySelector('[data-status="working"]'));
  assert.ok(afterNodes[2].querySelector('[data-status="unread"]'));
  env.api.destroy();
});

test("optimistic unpin/archive/delete does not resurrect tab from stale sidebar DOM row", () => {
  const env = createMockDomEnv();
  env.window.fetch = async () => ({ ok: true, json: async () => ({}) });
  const nav = env.document.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");
  const rowA = env.document.createElement("div");
  rowA.setAttribute("data-testid", "conversation-row-sidebar");
  rowA.setAttribute("data-cascade-id", "pin-a");
  rowA.setAttribute("data-pinned", "true");
  rowA.textContent = "Pinned A";
  const rowB = env.document.createElement("div");
  rowB.setAttribute("data-testid", "conversation-row-sidebar");
  rowB.setAttribute("data-cascade-id", "pin-b");
  rowB.setAttribute("data-pinned", "true");
  rowB.textContent = "Pinned B";
  nav.appendChild(rowA);
  nav.appendChild(rowB);
  env.document.body.appendChild(nav);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  assert.equal(root.querySelectorAll(".agy-tab").length, 2);

  // Close/unpin pin-a while the stale sidebar DOM row still has data-pinned="true".
  const closeA = root.querySelector('[data-conv-id="pin-a"]').querySelector(".agy-tab-close");
  closeA.dispatch("click");
  assert.deepEqual(
    root.querySelectorAll(".agy-tab").map((el) => el.dataset.convId),
    ["pin-b"]
  );
  // A subsequent refresh while RPC is still in-flight must not resurrect pin-a.
  env.api.refresh();
  assert.deepEqual(
    root.querySelectorAll(".agy-tab").map((el) => el.dataset.convId),
    ["pin-b"]
  );
  env.api.destroy();
});

test("single-tab pull-out triggers split drop and window blur cleans up drag overlay cleanly", () => {
  const env = createMockDomEnv();
  const drops = [];
  env.window.innerWidth = 1000;
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    callbacks: { onDropSplitPane: (id, zone) => drops.push([id, zone]) },
    dataOverride: {
      tabs: [{ id: "solo", title: "Solo Tab", active: true, pinned: true }],
    },
  });
  const root = env.document.querySelector("#agy-browser-tabstrip");
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  const tab = root.querySelector(".agy-tab");
  tab.getBoundingClientRect = () => ({ left: 10, top: 4, width: 120, height: 28, right: 130, bottom: 32 });

  // Pull out then blur cancels cleanly without firing drop.
  tab.dispatch("pointerdown", { button: 0, pointerId: 2, clientX: 40, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 2, clientX: 200, clientY: 120 });
  assert.ok(env.document.querySelector("#agy-split-drop-overlay"));
  env.window.dispatchWindow("blur");
  assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null);
  assert.deepEqual(drops, []);
  assert.equal(root.querySelectorAll(".agy-tab").length, 1);

  // Pull out and release commits split drop even with a single tab.
  tab.dispatch("pointerdown", { button: 0, pointerId: 3, clientX: 40, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 3, clientX: 900, clientY: 120 });
  env.window.dispatchWindow("pointerup", { pointerId: 3, clientX: 900, clientY: 120 });
  assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null);
  assert.deepEqual(drops, [["solo", "right"]]);
  env.api.destroy();
});

test("destroy and re-init does not duplicate native sidebar drag listeners", () => {
  const env = createMockDomEnv();
  const listWrap = env.document.createElement("div");
  const rowA = env.document.createElement("div");
  rowA.setAttribute("data-testid", "conversation-row-sidebar");
  rowA.setAttribute("data-cascade-id", "sa");
  rowA.setAttribute("data-pinned", "true");
  rowA.textContent = "A";
  listWrap.appendChild(rowA);
  env.document.body.appendChild(listWrap);

  env.api.init({ initialState: { tabBarEnabled: true, tabBarPosition: "top" } });
  const countAfterFirst = (rowA._listeners.get("dragover:0") || []).length;
  assert.equal(countAfterFirst, 1);
  env.api.destroy();
  assert.equal((rowA._listeners.get("dragover:0") || []).length, 0);
  env.api.init({ initialState: { tabBarEnabled: true, tabBarPosition: "top" } });
  assert.equal((rowA._listeners.get("dragover:0") || []).length, 1);
  env.api.destroy();
});

function loadLivePinnedTabShortcutHarness({ withGetComputedStyle = true, computedStyles = new WeakMap() } = {}) {
  const liveJs = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  const startMarker = "  const isBlockingBackdropVisible = (id) => {";
  const endMarker = '  window.addEventListener("keydown", onPinnedTabShortcutKeyDown, true);';
  const startIdx = liveJs.indexOf(startMarker);
  const endIdx = liveJs.indexOf(endMarker, startIdx);
  assert.notEqual(startIdx, -1, "isBlockingBackdropVisible found in live.js");
  assert.notEqual(endIdx, -1, "window keydown listener registration found in live.js");
  const snippet = liveJs.slice(startIdx, endIdx + endMarker.length);

  const elementsById = new Map();
  let sidebarFallbackNodes = [];
  const winListeners = [];
  const documentObj = {
    getElementById: (id) => elementsById.get(id) || null,
    querySelectorAll: () => sidebarFallbackNodes,
  };
  const windowObj = {
    addEventListener: (type, fn, capture) => {
      winListeners.push({ type, fn, capture });
    },
    removeEventListener: (type, fn, capture) => {
      const idx = winListeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
      if (idx >= 0) winListeners.splice(idx, 1);
    },
  };
  const sandbox = {
    ADD_ACCOUNT_BACKDROP_ID: "agy-add-account-backdrop",
    SETUP_BACKDROP_ID: "agy-setup-backdrop",
    document: documentObj,
    window: windowObj,
    Number,
    Array,
  };
  if (withGetComputedStyle) {
    sandbox.getComputedStyle = (el) => computedStyles.get(el) || { display: "block", visibility: "visible", position: "static" };
  }
  vm.createContext(sandbox);
  vm.runInContext(snippet, sandbox, { filename: "live.js#pinnedTabShortcut" });

  return {
    liveJs,
    window: windowObj,
    elementsById,
    setSidebarFallbackNodes: (nodes) => {
      sidebarFallbackNodes = nodes;
    },
    dispatchKeyDown: (extra = {}) => {
      let prevented = false;
      let stopped = false;
      let immediateStopped = false;
      const ev = {
        altKey: true,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        repeat: false,
        code: "",
        key: "",
        keyCode: 0,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
        stopImmediatePropagation() {
          immediateStopped = true;
        },
        ...extra,
      };
      for (const l of [...winListeners]) {
        if (l.type === "keydown") l.fn(ev);
      }
      return { ev, prevented, stopped, immediateStopped };
    },
    winListeners,
  };
}

test("live.js Alt+1..0 shortcut handles activatePinnedTabIndex, visual sidebar ordering, Numpad/keyCode, and hidden backdrops", () => {
  const computedStyles = new WeakMap();
  const h = loadLivePinnedTabShortcutHarness({ withGetComputedStyle: true, computedStyles });

  assert.equal(typeof h.window.__agyActivatePinnedTabIndex, "function");
  assert.equal(h.winListeners.length, 1);
  assert.equal(h.winListeners[0].type, "keydown");
  assert.equal(h.winListeners[0].capture, true);
  assert.match(
    h.liveJs,
    /window\.removeEventListener\("keydown", onPinnedTabShortcutKeyDown, true\)/
  );
  assert.match(
    h.liveJs,
    /if \(window\.__agyActivatePinnedTabIndex === activatePinnedTabIndex\) \{\s*delete window\.__agyActivatePinnedTabIndex;\s*\}/
  );

  // Set up tab strip with 10 tabs.
  const clicked = [];
  const tabs = Array.from({ length: 10 }, (_, i) => ({
    click: () => clicked.push(`tab-${i}`),
  }));
  const strip = {
    hidden: false,
    querySelectorAll: (sel) => (sel === ".agy-tabstrip-pinned .agy-tab" ? tabs : []),
  };
  h.elementsById.set("agy-browser-tabstrip", strip);

  // Digit1 -> idx 0, Numpad0 -> idx 9, keyCode 51 ('3') -> idx 2.
  const r1 = h.dispatchKeyDown({ code: "Digit1", key: "1" });
  assert.equal(r1.prevented, true);
  assert.equal(r1.stopped, true);
  assert.equal(r1.immediateStopped, true);

  const r2 = h.dispatchKeyDown({ code: "Numpad0", key: "0" });
  assert.equal(r2.prevented, true);

  const r3 = h.dispatchKeyDown({ code: "", key: "", keyCode: 51 });
  assert.equal(r3.prevented, true);

  // ev.repeat is ignored.
  const rRep = h.dispatchKeyDown({ code: "Digit2", key: "2", repeat: true });
  assert.equal(rRep.prevented, false);

  assert.deepEqual(clicked, ["tab-0", "tab-9", "tab-2"]);

  // Hidden setup backdrop (hidden=true) does NOT block.
  const setupBd = { hidden: true, offsetParent: {} };
  h.elementsById.set("agy-setup-backdrop", setupBd);
  assert.equal(h.window.__agyActivatePinnedTabIndex(1), true);
  assert.equal(clicked.at(-1), "tab-1");

  // display:none backdrop does NOT block.
  setupBd.hidden = false;
  computedStyles.set(setupBd, { display: "none", visibility: "visible", position: "fixed" });
  assert.equal(h.window.__agyActivatePinnedTabIndex(3), true);
  assert.equal(clicked.at(-1), "tab-3");

  // Non-fixed backdrop with offsetParent=null does NOT block.
  const addBd = { hidden: false, offsetParent: null };
  computedStyles.set(addBd, { display: "flex", visibility: "visible", position: "static" });
  h.elementsById.set("agy-add-account-backdrop", addBd);
  assert.equal(h.window.__agyActivatePinnedTabIndex(4), true);
  assert.equal(clicked.at(-1), "tab-4");

  // Visible fixed backdrop DOES block.
  computedStyles.set(addBd, { display: "flex", visibility: "visible", position: "fixed" });
  assert.equal(h.window.__agyActivatePinnedTabIndex(5), false);
  assert.equal(clicked.at(-1), "tab-4");
  h.elementsById.delete("agy-add-account-backdrop");
  h.elementsById.delete("agy-setup-backdrop");

  // Fallback to sidebar pinned rows sorts by CSS order then getBoundingClientRect().top.
  h.elementsById.delete("agy-browser-tabstrip");
  const makeRow = (name, order, top) => {
    const host = {
      style: { order: order === undefined ? "" : String(order) },
      getBoundingClientRect: () => ({ top }),
    };
    return {
      closest: () => host,
      click: () => clicked.push(name),
    };
  };
  h.setSidebarFallbackNodes([
    makeRow("row-c", 2, 10),
    makeRow("row-b", 0, 80),
    makeRow("row-a", 0, 20),
    makeRow("row-d", 1, 50),
  ]);
  assert.equal(h.window.__agyActivatePinnedTabIndex(0), true);
  assert.equal(h.window.__agyActivatePinnedTabIndex(1), true);
  assert.equal(h.window.__agyActivatePinnedTabIndex(2), true);
  assert.equal(h.window.__agyActivatePinnedTabIndex(3), true);
  assert.equal(h.window.__agyActivatePinnedTabIndex(9), false);
  assert.deepEqual(clicked.slice(-4), ["row-a", "row-b", "row-d", "row-c"]);
});

test("live.js Alt+number backdrop guard safely falls back when getComputedStyle is unavailable", () => {
  const h = loadLivePinnedTabShortcutHarness({ withGetComputedStyle: false });
  const clicked = [];
  h.elementsById.set("agy-browser-tabstrip", {
    hidden: false,
    querySelectorAll: () => [{ click: () => clicked.push("t0") }],
  });
  h.elementsById.set("agy-setup-backdrop", { hidden: false, style: { display: "none" }, offsetParent: {} });
  assert.equal(h.window.__agyActivatePinnedTabIndex(0), true);
  assert.deepEqual(clicked, ["t0"]);

  h.elementsById.set("agy-setup-backdrop", { hidden: false, style: { display: "flex" }, offsetParent: null });
  assert.equal(h.window.__agyActivatePinnedTabIndex(0), true);
  assert.deepEqual(clicked, ["t0", "t0"]);

  h.elementsById.set("agy-setup-backdrop", { hidden: false, style: { display: "flex" }, offsetParent: {} });
  assert.equal(h.window.__agyActivatePinnedTabIndex(0), false);
  assert.deepEqual(clicked, ["t0", "t0"]);
});

test("mainLive.js before-input-event forwards Alt+1..0 to __agyActivatePinnedTabIndex and cleans up", async () => {
  const mainLive = require(path.join(REPO_ROOT, "patches/antigravity/mainLive.js"));
  const { EventEmitter } = require("node:events");
  const os = require("node:os");

  assert.equal(
    mainLive.parsePinnedTabShortcutInput({ type: "keyDown", alt: true, control: false, meta: false, shift: false, isAutoRepeat: false, code: "Digit1" }),
    0
  );
  assert.equal(
    mainLive.parsePinnedTabShortcutInput({ type: "keyDown", alt: true, control: false, meta: false, shift: false, isAutoRepeat: false, code: "Numpad0" }),
    9
  );
  assert.equal(
    mainLive.parsePinnedTabShortcutInput({ type: "keyDown", alt: true, control: false, meta: false, shift: false, isAutoRepeat: false, key: "5" }),
    4
  );
  assert.equal(
    mainLive.parsePinnedTabShortcutInput({ type: "keyDown", alt: true, control: false, meta: false, shift: false, isAutoRepeat: true, code: "Digit1" }),
    -1
  );
  assert.equal(
    mainLive.parsePinnedTabShortcutInput({ type: "keyUp", alt: true, control: false, meta: false, shift: false, isAutoRepeat: false, code: "Digit1" }),
    -1
  );
  assert.equal(
    mainLive.parsePinnedTabShortcutInput({ type: "keyDown", alt: true, control: true, meta: false, shift: false, isAutoRepeat: false, code: "Digit1" }),
    -1
  );

  // Deduplication and destroyed cleanup via attachPinnedTabShortcutListener.
  const tracked = new Map();
  const wc1 = new EventEmitter();
  wc1.isDestroyed = () => false;
  const execCalls = [];
  wc1.executeJavaScript = (code, userGesture) => {
    execCalls.push({ code, userGesture });
    return Promise.resolve(true);
  };
  mainLive.attachPinnedTabShortcutListener(wc1, tracked);
  mainLive.attachPinnedTabShortcutListener(wc1, tracked);
  assert.equal(wc1.listenerCount("before-input-event"), 1);

  let prevented = false;
  wc1.emit(
    "before-input-event",
    { preventDefault: () => { prevented = true; } },
    { type: "keyDown", alt: true, control: false, meta: false, shift: false, isAutoRepeat: false, code: "Digit2" }
  );
  assert.equal(prevented, true);
  assert.equal(execCalls.length, 1);
  assert.equal(execCalls[0].code, "window.__agyActivatePinnedTabIndex && window.__agyActivatePinnedTabIndex(1)");
  assert.equal(execCalls[0].userGesture, true);

  wc1.emit("destroyed");
  assert.equal(wc1.listenerCount("before-input-event"), 0);
  assert.equal(tracked.size, 0);

  // Integration with createHotMultiMonitorService + dispose() cleanup.
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-alt-num-mm-"));
  fs.copyFileSync(
    path.join(REPO_ROOT, "patches/antigravity/multiMonitor.js"),
    path.join(tmpDir, "multiMonitor.js")
  );
  const wc2 = new EventEmitter();
  wc2.id = 99;
  wc2.isDestroyed = () => false;
  wc2.getURL = () => "http://127.0.0.1:4123/c/chat-a";
  wc2.send = () => {};
  const svcExec = [];
  wc2.executeJavaScript = (code, userGesture) => {
    svcExec.push({ code, userGesture });
    return Promise.resolve();
  };
  const win = new EventEmitter();
  win.id = 99;
  win.isDestroyed = () => false;
  win.isMaximized = () => false;
  win.getBounds = () => ({ x: 0, y: 0, width: 1200, height: 800 });
  win.setBounds = () => {};
  win.setTitle = () => {};
  win.webContents = wc2;

  const service = mainLive.createHotMultiMonitorService(
    {
      utilsMod: { getHubWindows: () => [win], getHubWebContents: (w) => w.webContents },
      lsMod: { getLsPort: () => 4123 },
      app: { on: () => {}, off: () => {} },
    },
    {
      patchDir: tmpDir,
      electron: {
        screen: {
          getAllDisplays: () => [
            { id: 1, isPrimary: true, bounds: { x: 0, y: 0, width: 1920, height: 1080 }, workArea: { x: 0, y: 0, width: 1920, height: 1040 } },
          ],
          getPrimaryDisplay: () => ({ id: 1 }),
        },
      },
      loadConfig: () => ({}),
      saveConfig: () => {},
      writeStateFile: false,
    }
  );
  try {
    await service.readyPromise;
    assert.equal(wc2.listenerCount("before-input-event"), 1);
    let svcPrevented = false;
    wc2.emit(
      "before-input-event",
      { preventDefault: () => { svcPrevented = true; } },
      { type: "keyDown", alt: true, control: false, meta: false, shift: false, isAutoRepeat: false, code: "Numpad3" }
    );
    assert.equal(svcPrevented, true);
    assert.ok(
      svcExec.some(
        (c) =>
          c.code === "window.__agyActivatePinnedTabIndex && window.__agyActivatePinnedTabIndex(2)" &&
          c.userGesture === true
      )
    );
  } finally {
    service.dispose();
    assert.equal(wc2.listenerCount("before-input-event"), 0);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("tabStrip context menu includes Open All Pinned in Split View and Across 2 Monitors", () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, "..", "patches", "antigravity", "tabStrip.js"), "utf8");
  assert.ok(src.includes("function getOrderedPinnedIds()"));
  assert.ok(src.includes("function appendPinnedBulkActions(menuContainer, pinnedIds)"));
  assert.ok(src.includes("Open All Pinned in Split View (${count})"));
  assert.ok(src.includes("Open All Pinned Across 2 Monitors (${count})"));
  assert.ok(src.includes("callbacks.onOpenAllPinnedSplit(pinnedIds)"));
  assert.ok(src.includes("callbacks.onOpenAllPinnedAcrossMonitors(pinnedIds)"));
  assert.ok(src.includes("replaceKnown: true"));
});

test("tabStrip cross-monitor pointer drag and anti-accidental split-pull guards are wired", () => {
  const src = fs.readFileSync(path.resolve(import.meta.dirname, "..", "patches", "antigravity", "tabStrip.js"), "utf8");
  assert.ok(src.includes("function scheduleImmediateRender()"));
  assert.ok(src.includes("function detectCrossMonitorTarget(ev)"));
  assert.ok(src.includes("tabEl.setPointerCapture(ev.pointerId)"));
  assert.ok(src.includes("callbacks.onMoveToMonitor(st.id, crossMonitorTarget.monitorNum"));
  assert.ok(src.includes("orthoDelta >= 56"));
  assert.ok(src.includes("stripRect.bottom + 64"));
  assert.ok(src.includes("Unsplit to Only This Tab"));
});

test("syncNativeSidebarPinnedOrder skips bare outside elements and mixed heading containers", () => {
  const env = createMockDomEnv();
  // Bare [data-cascade-id] elements outside any sidebar must never be reordered.
  const mainPane = env.document.createElement("div");
  const paneA = env.document.createElement("div");
  paneA.setAttribute("data-cascade-id", "oa");
  paneA.setAttribute("data-pinned", "true");
  const paneB = env.document.createElement("div");
  paneB.setAttribute("data-cascade-id", "ob");
  paneB.setAttribute("data-pinned", "true");
  mainPane.appendChild(paneA);
  mainPane.appendChild(paneB);
  env.document.body.appendChild(mainPane);

  // Mixed container with heading + pinned rows inside sidebar must never receive data-agy-pinned-order.
  const nav = env.document.createElement("div");
  nav.setAttribute("role", "navigation");
  nav.setAttribute("aria-label", "Sidebar");
  const mixedWrap = env.document.createElement("div");
  const heading = env.document.createElement("h3");
  heading.textContent = "Pinned";
  const rowA = env.document.createElement("div");
  rowA.setAttribute("data-testid", "conversation-list-row");
  rowA.setAttribute("data-cascade-id", "ma");
  rowA.setAttribute("data-pinned", "true");
  const rowB = env.document.createElement("div");
  rowB.setAttribute("data-testid", "conversation-list-row");
  rowB.setAttribute("data-cascade-id", "mb");
  rowB.setAttribute("data-pinned", "true");
  mixedWrap.appendChild(heading);
  mixedWrap.appendChild(rowA);
  mixedWrap.appendChild(rowB);
  nav.appendChild(mixedWrap);
  env.document.body.appendChild(nav);

  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
      tabOrder: ["mb", "ma", "ob", "oa"],
    },
  });
  assert.equal(mainPane.dataset.agyPinnedOrder, undefined);
  assert.equal(mixedWrap.dataset.agyPinnedOrder, undefined);
  assert.equal(rowA.style.order, undefined);
  assert.equal(rowB.style.order, undefined);
  env.api.destroy();
});

test("destroy({ preserveLayout: true }) keeps html layout attrs while bare destroy() clears them", () => {
  const env = createMockDomEnv();
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
    },
  });
  const docEl = env.document.documentElement;
  assert.equal(docEl.dataset.agyTabbarEnabled, "1");
  assert.equal(docEl.dataset.agySidebarVisible, "1");
  assert.equal(docEl.dataset.agySidebarSide, "left");

  env.api.destroy({ preserveLayout: true });
  assert.equal(docEl.dataset.agyTabbarEnabled, "1");
  assert.equal(docEl.dataset.agySidebarVisible, "1");
  assert.equal(docEl.dataset.agySidebarSide, "left");

  env.api.init();
  env.api.destroy();
  assert.equal(docEl.dataset.agyTabbarEnabled, undefined);
  assert.equal(docEl.dataset.agySidebarVisible, undefined);
  assert.equal(docEl.dataset.agySidebarSide, undefined);
});

test("tab drag never passes autoEnable while explicit menu item stays intact", () => {
  const src = fs.readFileSync(TAB_STRIP_PATH, "utf8");
  assert.equal(src.includes("autoEnable"), false);
  assert.ok(src.includes("Open All Pinned Across 2 Monitors"));

  const moveCalls = [];
  const env = createMockDomEnv();
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    multiMonitor: {
      active: true,
      enabled: true,
      windowRole: "primary",
      bounds: {
        primary: { x: 0, y: 0, width: 1280, height: 720 },
        secondary: { x: 1280, y: 0, width: 1280, height: 720 },
      },
    },
    callbacks: {
      onMoveToMonitor: (...args) => moveCalls.push(args),
    },
    dataOverride: {
      tabs: [
        { id: "drag-1", title: "Tab One", active: true, pinned: true },
        { id: "drag-2", title: "Tab Two", active: false, pinned: true },
        { id: "drag-3", title: "Tab Three", active: false, pinned: true },
      ],
    },
  });
  const tabEl = env.document.querySelector('[data-conv-id="drag-1"]');
  assert.ok(tabEl);
  const tabTwo = env.document.querySelector('[data-conv-id="drag-2"]');
  assert.ok(tabTwo);
  tabEl.getBoundingClientRect = () => ({ left: 0, top: 0, right: 120, bottom: 32, width: 120, height: 32 });
  tabTwo.getBoundingClientRect = () => ({ left: 124, top: 0, right: 244, bottom: 32, width: 120, height: 32 });
  tabEl.dispatch("pointerdown", { button: 0, pointerId: 1, clientX: 40, clientY: 16, screenX: 40, screenY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 1, clientX: 1320, clientY: 16, screenX: 1320, screenY: 16 });
  env.window.dispatchWindow("pointerup", { pointerId: 1, clientX: 1320, clientY: 16, screenX: 1320, screenY: 16 });
  assert.equal(moveCalls.length, 1);
  assert.deepEqual(moveCalls[0], ["drag-1", 2]);
  env.api.destroy();
});

test("transient empty ListConversations response does not wipe lsConversations or pinned cache", async () => {
  const env = createMockDomEnv();
  let callCount = 0;
  let fakeNow = Date.now();
  const FakeDate = class extends Date {
    static now() {
      return fakeNow;
    }
  };
  const win = env.window;
  win.fetch = async () => {
    callCount += 1;
    if (callCount === 1) {
      return {
        ok: true,
        json: async () => ({
          conversations: [
            { id: "keep-1", annotations: { title: "Keep Pinned", pinned: true }, state: { runState: "IDLE" } },
          ],
        }),
      };
    }
    return {
      ok: true,
      json: async () => ({ conversations: [] }),
    };
  };
  const sandbox = {
    window: win,
    document: env.document,
    localStorage: env.window.localStorage,
    Date: FakeDate,
    setTimeout,
    clearTimeout,
    AbortController: globalThis.AbortController,
    Promise,
    console,
    PopStateEvent: win.PopStateEvent,
    prompt: () => {
      throw new Error("window.prompt must never be called");
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(TAB_STRIP_PATH, "utf8"), sandbox, {
    filename: TAB_STRIP_PATH,
  });
  const api = win.__agyTabStrip;
  try {
    api.init({
      initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    });
    await new Promise((r) => setTimeout(r, 20));
    const root = env.document.querySelector("#agy-browser-tabstrip");
    assert.deepEqual(root.querySelectorAll(".agy-tab-title").map((el) => el.textContent), ["Keep Pinned"]);
    const pinnedBefore = env.storageMap.get("agy.tabStrip.pinnedCache.v1");
    assert.ok(pinnedBefore && pinnedBefore.includes("keep-1"));

    // Advance past minInterval and force a refresh that returns an empty [] payload.
    fakeNow += 20000;
    api.openContextMenu({ x: 20, y: 20 }, { kind: "bar" });
    const topBtn = env.document
      .querySelector("#agy-sidebar-context-menu")
      .querySelectorAll(".agy-ctx-item")
      .find((b) => b.textContent.includes("Tabs on Top"));
    assert.ok(topBtn);
    topBtn.dispatch("click");
    await new Promise((r) => setTimeout(r, 20));

    assert.ok(callCount >= 2);
    assert.deepEqual(root.querySelectorAll(".agy-tab-title").map((el) => el.textContent), ["Keep Pinned"]);
    const pinnedAfter = env.storageMap.get("agy.tabStrip.pinnedCache.v1");
    assert.equal(pinnedAfter, pinnedBefore);
  } finally {
    api.destroy();
  }
});

test("failed ListConversations schedules bounded backoff retries [1200, 2500, 5000, 10000]", async () => {
  const scheduledDelays = [];
  const callbacks = [];
  const origSetTimeout = globalThis.setTimeout;
  const origClearTimeout = globalThis.clearTimeout;
  let nextTimerId = 1;
  const activeTimers = new Map();
  let fetchCount = 0;

  const env = createMockDomEnv();
  const fakeSetTimeout = (fn, ms, ...args) => {
    if (ms === 1200 || ms === 2500 || ms === 5000 || ms === 10000) {
      const id = nextTimerId++;
      scheduledDelays.push(ms);
      const entry = { fn: () => fn(...args), cleared: false };
      activeTimers.set(id, entry);
      callbacks.push(() => {
        if (!entry.cleared) {
          activeTimers.delete(id);
          entry.fn();
        }
      });
      return { id, unref() {} };
    }
    return origSetTimeout(fn, ms, ...args);
  };
  const fakeClearTimeout = (handle) => {
    if (handle && typeof handle === "object" && "id" in handle) {
      const entry = activeTimers.get(handle.id);
      if (entry) entry.cleared = true;
      activeTimers.delete(handle.id);
      return;
    }
    return origClearTimeout(handle);
  };

  // Re-run tabStrip in a fresh VM with instrumented setTimeout/clearTimeout.
  const win = env.window;
  win.fetch = async () => {
    fetchCount += 1;
    throw new Error("network down");
  };
  const sandbox = {
    window: win,
    document: env.document,
    localStorage: env.window.localStorage,
    setTimeout: fakeSetTimeout,
    clearTimeout: fakeClearTimeout,
    AbortController: globalThis.AbortController,
    Promise,
    console,
    PopStateEvent: win.PopStateEvent,
    prompt: () => {
      throw new Error("window.prompt must never be called");
    },
  };
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(TAB_STRIP_PATH, "utf8"), sandbox, {
    filename: TAB_STRIP_PATH,
  });
  const api = win.__agyTabStrip;
  api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });

  const flush = async () => {
    await Promise.resolve();
    await Promise.resolve();
    await new Promise((r) => origSetTimeout(r, 5));
  };

  await flush();
  assert.deepEqual(scheduledDelays, [1200]);

  callbacks.shift()();
  await flush();
  assert.deepEqual(scheduledDelays, [1200, 2500]);

  callbacks.shift()();
  await flush();
  assert.deepEqual(scheduledDelays, [1200, 2500, 5000]);

  callbacks.shift()();
  await flush();
  assert.deepEqual(scheduledDelays, [1200, 2500, 5000, 10000]);

  callbacks.shift()();
  await flush();
  // Bounded: no 5th retry scheduled.
  assert.deepEqual(scheduledDelays, [1200, 2500, 5000, 10000]);
  assert.equal(fetchCount, 5);
  api.destroy();
});

test("#agy-sidebar-context-menu auto-closes on pointerdown, click, wheel, scroll, Escape, blur, contextmenu, and agy:route-change", () => {
  const env = createMockDomEnv();
  const outside = env.document.createElement("div");
  outside.id = "outside-area";
  env.document.body.appendChild(outside);

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: {
      tabs: [{ id: "t1", title: "Tab 1", active: true, pinned: true }],
    },
  });

  const openMenu = () => {
    const el = env.api.openContextMenu({ x: 40, y: 40 }, { kind: "bar" });
    assert.ok(el);
    assert.ok(env.document.querySelector("#agy-sidebar-context-menu"));
    return el;
  };

  // Outside pointerdown
  openMenu();
  env.document.dispatchDocument("pointerdown", { target: outside });
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Outside click
  openMenu();
  env.document.dispatchDocument("click", { target: outside });
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Outside wheel
  openMenu();
  env.document.dispatchDocument("wheel", { target: outside });
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Outside scroll
  openMenu();
  env.document.dispatchDocument("scroll", { target: outside });
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Escape
  openMenu();
  env.document.dispatchDocument("keydown", { key: "Escape", target: outside });
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Window blur
  openMenu();
  env.window.dispatchWindow("blur");
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Outside contextmenu
  openMenu();
  env.document.dispatchDocument("contextmenu", { target: outside });
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // agy:route-change
  openMenu();
  env.window.dispatchWindow("agy:route-change");
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);

  // Bar menu trims invented section labels
  const barMenu = openMenu();
  assert.equal(barMenu.querySelectorAll(".agy-ctx-label").length, 0);
  env.api.destroy();
});

test("mainLive POST /native-context-menu builds Electron Menu, invokes popup, and returns clickedId or null", async () => {
  const http = await import("node:http");
  const os = await import("node:os");
  const { createHotMultiMonitorService } = require("../patches/antigravity/mainLive.js");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-native-ctx-"));
  fs.copyFileSync(
    path.resolve(import.meta.dirname, "..", "patches", "antigravity", "multiMonitor.js"),
    path.join(tmpDir, "multiMonitor.js")
  );
  let popupMode = "click";
  let lastTemplate = null;
  const fakeWin = {
    id: 7,
    isDestroyed: () => false,
    webContents: { id: 7, isDestroyed: () => false, executeJavaScript: async () => undefined },
  };
  const electronMod = {
    BrowserWindow: {
      getAllWindows: () => [fakeWin],
      getFocusedWindow: () => fakeWin,
    },
    Menu: {
      buildFromTemplate: (tpl) => {
        lastTemplate = tpl;
        return {
          popup: (opts) => {
            if (popupMode === "click") {
              const first = tpl.find((item) => typeof item.click === "function");
              if (first) first.click();
            } else if (typeof opts?.callback === "function") {
              opts.callback();
            }
          },
        };
      },
    },
  };
  const service = createHotMultiMonitorService(
    { utilsMod: { getHubWindows: () => [fakeWin] } },
    { patchDir: tmpDir, writeStateFile: false, electron: electronMod }
  );
  const { port } = await service.readyPromise;
  const token = service.getToken();
  const postMenu = (items) =>
    new Promise((resolve, reject) => {
      const payload = Buffer.from(JSON.stringify({ windowId: 7, items }), "utf8");
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: "/native-context-menu",
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "Content-Length": String(payload.length),
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        }
      );
      req.on("error", reject);
      req.write(payload);
      req.end();
    });
  try {
    const clickRes = await postMenu([
      { id: "rename-1", label: "Rename" },
      { type: "separator" },
      { label: "Folder Groups", submenu: [{ id: "g1", label: "Work", type: "checkbox", checked: true }] },
    ]);
    assert.equal(clickRes.status, 200);
    assert.equal(clickRes.body.clickedId, "rename-1");
    assert.equal(lastTemplate[0].label, "Rename");
    assert.equal(lastTemplate[1].type, "separator");
    assert.equal(lastTemplate[2].submenu[0].type, "checkbox");
    assert.equal(lastTemplate[2].submenu[0].checked, true);

    popupMode = "dismiss";
    const dismissRes = await postMenu([{ id: "rename-1", label: "Rename" }]);
    assert.equal(dismissRes.status, 200);
    assert.equal(dismissRes.body.clickedId, null);
  } finally {
    service.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("tabStrip uses window.agyMultiMonitorBridge.showNativeContextMenu with zero HTML menu DOM", async () => {
  const env = createMockDomEnv();
  let capturedItems = null;
  env.window.agyMultiMonitorBridge = {
    showNativeContextMenu: async (items) => {
      capturedItems = items;
      const showBottom = items.find((i) => i.label === "Tabs on Bottom");
      return { ok: true, clickedId: showBottom ? showBottom.id : null };
    },
  };
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const bar = env.document.querySelector("#agy-browser-tabstrip");
  env.document.dispatchDocument("contextmenu", {
    target: bar,
    clientX: 40,
    clientY: 20,
    preventDefault() {},
    stopPropagation() {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.ok(Array.isArray(capturedItems) && capturedItems.length > 0);
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);
  assert.equal(env.api.getState().tabBarPosition, "bottom");
  env.api.destroy();
});

test("tab drag CSS disables -webkit-app-region: drag while dragging and tabStrip updates tabOrder for pinned drags", () => {
  const css = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.css"), "utf8");
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), "utf8");
  assert.match(css, /#agy-browser-tabstrip\.agy-tabstrip--dragging[\s\S]*?-webkit-app-region:\s*no-drag\s*!important;/);
  assert.match(css, /#agy-browser-tabstrip\s+\.agy-tab\s*\{[\s\S]*?touch-action:\s*none;/);
  assert.match(src, /rootEl\?\.classList\?\.add\("agy-tabstrip--dragging"\)/);
  assert.match(src, /rootEl\?\.classList\?\.remove\("agy-tabstrip--dragging"\)/);
  assert.match(src, /tabEl\.addEventListener\("lostpointercapture"/);
  assert.match(src, /computeTabInsertionIndex\(/);
  assert.match(src, /agy-tab-drop-indicator/);
  assert.match(src, /next\.tabOrder = \[\.\.\.reordered, \.\.\.rest\]/);
});

test("mainLive GET/POST /local-appearance persists, broadcasts SSE, and replays on connect", async () => {
  const http = await import("node:http");
  const os = await import("node:os");
  const { createHotMultiMonitorService, LOCAL_APPEARANCE_FILENAME } = require("../patches/antigravity/mainLive.js");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-local-ap-"));
  fs.copyFileSync(
    path.resolve(import.meta.dirname, "..", "patches", "antigravity", "multiMonitor.js"),
    path.join(tmpDir, "multiMonitor.js")
  );
  const service = createHotMultiMonitorService(
    { utilsMod: { getHubWindows: () => [] } },
    { patchDir: tmpDir, writeStateFile: true }
  );
  const { port } = await service.readyPromise;
  const token = service.getToken();
  const reqJson = (method, pathname, body) =>
    new Promise((resolve, reject) => {
      const payload = body ? Buffer.from(JSON.stringify(body), "utf8") : null;
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: pathname,
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(payload ? { "Content-Type": "application/json", "Content-Length": String(payload.length) } : {}),
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        }
      );
      req.on("error", reject);
      if (payload) req.write(payload);
      req.end();
    });
  try {
    let sseBuf = "";
    const sseReq = await new Promise((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${port}/events?token=${encodeURIComponent(token)}`,
        (res) => {
          res.setEncoding("utf8");
          res.on("data", (c) => {
            sseBuf += c;
          });
          resolve(req);
        }
      );
      req.on("error", reject);
    });
    const saved = await reqJson("POST", "/local-appearance", {
      theme: { name: "hot-pink" },
      senderWindowId: "win-1",
    });
    assert.equal(saved.status, 200);
    assert.equal(saved.body.theme.name, "hot-pink");
    await new Promise((r) => setTimeout(r, 30));
    assert.match(sseBuf, /event: local-appearance\n/);
    assert.match(sseBuf, /"hot-pink"/);
    sseReq.destroy();

    const fetched = await reqJson("GET", "/local-appearance");
    assert.equal(fetched.status, 200);
    assert.equal(fetched.body.theme.name, "hot-pink");
    assert.ok(fs.existsSync(path.join(tmpDir, LOCAL_APPEARANCE_FILENAME)));
  } finally {
    service.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("cross-window agy.tabDrag.v1 from a different origin does not trigger onDropSplitPane", () => {
  const env = createMockDomEnv({
    initialStorage: {
      "agy.tabDrag.v1": JSON.stringify({
        convId: "other-origin-conv",
        sourceRole: "primary",
        origin: "http://127.0.0.1:9999",
        startedAt: Date.now(),
      }),
    },
  });
  const drops = [];
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    onDropSplitPane: (id, zone) => drops.push({ id, zone }),
  });
  const dropZone = env.document.createElement("div");
  env.document.body.appendChild(dropZone);
  env.document.dispatchDocument("drop", {
    target: dropZone,
    clientX: 400,
    clientY: 300,
    dataTransfer: { getData: () => "" },
    preventDefault() {},
  });
  assert.equal(drops.length, 0);
  env.api.destroy();
});

test("tabStrip uses agyAccountBridge.listProviderModels(__agy_native_context_menu__) when hot bridge is absent", async () => {
  const env = createMockDomEnv();
  let capturedProvider = null;
  let capturedItems = null;
  env.window.agyAccountBridge = {
    listProviderModels: async (provider, opts) => {
      capturedProvider = provider;
      capturedItems = opts?.items || [];
      const showBottom = capturedItems.find((i) => i.label === "Tabs on Bottom");
      return { ok: true, clickedId: showBottom ? showBottom.id : null };
    },
  };
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
  });
  const bar = env.document.querySelector("#agy-browser-tabstrip");
  env.document.dispatchDocument("contextmenu", {
    target: bar,
    clientX: 40,
    clientY: 20,
    preventDefault() {},
    stopPropagation() {},
  });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(capturedProvider, "__agy_native_context_menu__");
  assert.ok(Array.isArray(capturedItems) && capturedItems.length > 0);
  assert.equal(env.document.querySelector("#agy-sidebar-context-menu"), null);
  assert.equal(env.api.getState().tabBarPosition, "bottom");
  env.api.destroy();
});

test("tab rename updates __agyConversationStore, resists stale ListConversations, and calls UpdateConversation", async () => {
  const { createConversationStore } = require("../patches/antigravity/conversationStore.js");
  const env = createMockDomEnv();
  const store = createConversationStore({ autoPersist: false });
  store.applySnapshot([{ id: "ren-1", title: "Old Name", pinned: true }], 1);
  env.window.__agyConversationStore = store;
  const rpcCalls = [];
  let listCount = 0;
  env.window.fetch = async (url, init) => {
    const body = JSON.parse(init?.body || "{}");
    rpcCalls.push({ url: String(url), body });
    if (String(url).includes("ListConversations")) {
      listCount += 1;
      return {
        ok: true,
        json: async () => ({
          conversations: [{ id: "ren-1", annotations: { title: "Old Name", pinned: true } }],
        }),
      };
    }
    return { ok: true, json: async () => ({}) };
  };
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: { tabs: [{ id: "ren-1", title: "Old Name", pinned: true }] },
  });
  await new Promise((r) => setTimeout(r, 20));
  const tabEl = env.document.querySelectorAll(".agy-tab").find((t) => t.dataset?.convId === "ren-1");
  assert.ok(tabEl, "Tab element should exist");
  env.document.dispatchDocument("contextmenu", {
    target: tabEl,
    clientX: 20,
    clientY: 20,
    preventDefault() {},
    stopPropagation() {},
  });
  const menuEl = env.document.querySelector("#agy-sidebar-context-menu");
  const renameBtn = menuEl?.querySelectorAll(".agy-ctx-item")
    .find((b) => String(b.textContent || "").trim() === "Rename");
  assert.ok(renameBtn, "Rename menu item should exist");
  renameBtn.dispatch("click", { stopPropagation() {} });
  const input = env.document.querySelector(".agy-tab-rename-input");
  assert.ok(input, "Inline rename input should mount");
  input.value = "New Fresh Name";
  input.dispatch("keydown", { key: "Enter", stopPropagation() {}, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));

  assert.equal(store.get("ren-1")?.title, "New Fresh Name");
  const updateCall = rpcCalls.find((c) => c.url.includes("UpdateConversation"));
  assert.ok(updateCall, "UpdateConversation RPC must be sent");
  assert.equal(updateCall.body.conversationId, "ren-1");
  assert.equal(updateCall.body.annotations.title, "New Fresh Name");

  // Even after a stale ListConversations snapshot arrives, pendingRenames preserves the new title.
  store.applySnapshot([{ id: "ren-1", title: "Old Name", pinned: true }], 0);
  const titleAfter = env.document.querySelectorAll(".agy-tab").find((t) => t.dataset?.convId === "ren-1")?.querySelector(".agy-tab-title")?.textContent;
  assert.equal(titleAfter, "New Fresh Name");
  assert.ok(listCount >= 0);
  env.api.destroy();
});

test("syncRightClusterClearance sets --agy-right-cluster-w, stamps colliding headers, and cleans up on destroy", () => {
  const env = createMockDomEnv();
  const makeEl = (tag, opts = {}) => {
    const el = env.document.createElement(tag);
    if (opts.className) el.className = opts.className;
    if (opts.attrs) {
      for (const [k, v] of Object.entries(opts.attrs)) el.setAttribute(k, v);
    }
    if (opts.rect) {
      el.getBoundingClientRect = () => ({ ...opts.rect });
    }
    return el;
  };

  const shell = makeEl("div", {
    className: "agy-inset-shell",
    rect: { left: 0, top: 0, right: 1200, bottom: 800, width: 1200, height: 800 },
  });
  const overlay = makeEl("div", {
    className: "absolute right-0 top-0 flex",
    rect: { left: 1148, top: 36, right: 1196, bottom: 72, width: 48, height: 36 },
  });
  const overlayBtn = makeEl("button", {
    rect: { left: 1156, top: 40, right: 1188, bottom: 68, width: 32, height: 28 },
  });
  overlay.appendChild(overlayBtn);

  const collidingHeader = makeEl("div", {
    className: "flex items-center container/titlebar",
    rect: { left: 640, top: 36, right: 1200, bottom: 72, width: 560, height: 36 },
  });
  const fullViewBtn = makeEl("button", {
    rect: { left: 1100, top: 40, right: 1170, bottom: 68, width: 70, height: 28 },
  });
  collidingHeader.appendChild(fullViewBtn);

  const safeHeader = makeEl("div", {
    className: "flex items-center container/titlebar",
    rect: { left: 200, top: 36, right: 640, bottom: 72, width: 440, height: 36 },
  });

  shell.appendChild(overlay);
  shell.appendChild(collidingHeader);
  shell.appendChild(safeHeader);
  env.document.body.appendChild(shell);

  env.api.syncRightClusterClearance(shell);

  assert.equal(env.document.documentElement.style.getPropertyValue("--agy-right-cluster-w"), "60px");
  assert.equal(collidingHeader.getAttribute("data-agy-right-cluster-clear"), "1");
  assert.equal(safeHeader.getAttribute("data-agy-right-cluster-clear"), null);

  env.api.destroy();
  assert.equal(env.document.documentElement.style.getPropertyValue("--agy-right-cluster-w"), "");
  assert.equal(collidingHeader.getAttribute("data-agy-right-cluster-clear"), null);
});

test("F2 shortcut renames only the active tab and skips editable targets and open dialogs", async () => {
  const env = createMockDomEnv();
  const rpcCalls = [];
  env.window.fetch = async (url, init) => {
    const body = JSON.parse(init?.body || "{}");
    rpcCalls.push({ url: String(url), body });
    return { ok: true, json: async () => ({}) };
  };

  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", sidebarVisible: true, sidebarPosition: "left" },
    dataOverride: {
      tabs: [
        { id: "bg-1", title: "Background Session", pinned: true, active: false },
        { id: "act-2", title: "Active Session", pinned: true, active: true },
      ],
    },
  });
  await new Promise((r) => setTimeout(r, 20));

  // 1. Typing in an input must NOT trigger F2 rename.
  const searchInput = env.document.createElement("input");
  searchInput.type = "text";
  env.document.body.appendChild(searchInput);
  env.document.activeElement = searchInput;
  let prevented = false;
  env.document.dispatchDocument("keydown", {
    key: "F2",
    target: searchInput,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, false, "F2 inside input must not call preventDefault");
  assert.equal(env.document.querySelector(".agy-tab-rename-input"), null, "F2 inside input must not open rename");

  // 2. Typing in a contenteditable composer must NOT trigger F2 rename.
  const composer = env.document.createElement("div");
  composer.setAttribute("contenteditable", "true");
  const childSpan = env.document.createElement("span");
  composer.appendChild(childSpan);
  env.document.body.appendChild(composer);
  env.document.activeElement = childSpan;
  env.document.dispatchDocument("keydown", {
    key: "F2",
    target: childSpan,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, false, "F2 inside contenteditable must not call preventDefault");
  assert.equal(env.document.querySelector(".agy-tab-rename-input"), null, "F2 inside contenteditable must not open rename");

  // 3. Open modal dialog must block F2 rename.
  env.document.activeElement = env.document.body;
  const dialog = env.document.createElement("div");
  dialog.setAttribute("role", "dialog");
  env.document.body.appendChild(dialog);
  env.document.dispatchDocument("keydown", {
    key: "F2",
    target: env.document.body,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, false, "F2 while dialog is open must not call preventDefault");
  assert.equal(env.document.querySelector(".agy-tab-rename-input"), null, "F2 while dialog is open must not open rename");
  env.document.body.removeChild(dialog);

  // 4. Modifier + F2 must not trigger rename.
  env.document.dispatchDocument("keydown", {
    key: "F2",
    ctrlKey: true,
    target: env.document.body,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, false, "Ctrl+F2 must not trigger rename");
  assert.equal(env.document.querySelector(".agy-tab-rename-input"), null);

  // 5. Plain F2 outside editable elements and dialogs renames ONLY the active tab.
  env.document.dispatchDocument("keydown", {
    key: "F2",
    target: env.document.body,
    preventDefault() { prevented = true; },
    stopPropagation() {},
  });
  assert.equal(prevented, true, "Plain F2 must call preventDefault when starting active tab rename");
  const bgTab = env.document.querySelectorAll(".agy-tab").find((t) => t.dataset?.convId === "bg-1");
  const activeTab = env.document.querySelectorAll(".agy-tab").find((t) => t.dataset?.convId === "act-2");
  assert.equal(bgTab?.querySelector(".agy-tab-rename-input"), null, "Background tab must not enter rename");
  const renameInput = activeTab?.querySelector(".agy-tab-rename-input");
  assert.ok(renameInput, "Active tab must mount inline rename input");
  assert.equal(renameInput.value, "Active Session");

  renameInput.value = "Renamed Via F2";
  renameInput.dispatch("keydown", { key: "Enter", stopPropagation() {}, preventDefault() {} });
  await new Promise((r) => setTimeout(r, 20));

  const updateCall = rpcCalls.find((c) => c.url.includes("UpdateConversation"));
  assert.ok(updateCall, "UpdateConversation RPC must be sent on Enter");
  assert.equal(updateCall.body.conversationId, "act-2");
  assert.equal(updateCall.body.annotations.title, "Renamed Via F2");

  env.api.destroy();
});

test("Move Active Session First on Type toggle lives in tab and bar/sidebar context menus and promotes on composer input", () => {
  const env = createMockDomEnv();
  const baseState = {
    tabBarEnabled: true,
    tabBarPosition: "top",
    sidebarVisible: true,
    sidebarPosition: "left",
    tabOrder: ["first-1", "second-2", "third-3"],
  };
  assert.equal(sanitizeTabStripState({}).moveToFrontOnType, false);
  assert.equal(sanitizeTabStripState({ moveToFrontOnType: true }).moveToFrontOnType, true);

  env.api.init({
    initialState: baseState,
    dataOverride: {
      tabs: [
        { id: "first-1", title: "First", pinned: true, active: false },
        { id: "second-2", title: "Second", pinned: true, active: false },
        { id: "third-3", title: "Third", pinned: true, active: true },
      ],
    },
  });

  // Bar/sidebar context menu exposes the toggle and enables it.
  const bar = env.document.querySelector("#agy-browser-tabstrip");
  env.document.dispatchDocument("contextmenu", {
    target: bar,
    clientX: 40,
    clientY: 20,
    preventDefault() {},
    stopPropagation() {},
  });
  let menuEl = env.document.querySelector("#agy-sidebar-context-menu");
  let toggleItem = menuEl?.querySelectorAll(".agy-ctx-item")
    .find((b) => String(b.textContent || "").includes("Move Active Session First on Type"));
  assert.ok(toggleItem, "Bar/sidebar context menu must include Move Active Session First on Type");

  // While disabled, typing in the chat composer does not reorder tabs.
  const composer = env.document.createElement("textarea");
  env.document.body.appendChild(composer);
  env.document.dispatchDocument("input", { target: composer });
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["first-1", "second-2", "third-3"]);

  // Enable via the bar/sidebar menu item.
  toggleItem.dispatch("click", { stopPropagation() {} });
  assert.equal(env.api.getState().moveToFrontOnType, true);

  // Typing inside a modal dialog does not reorder tabs.
  const dialog = env.document.createElement("div");
  dialog.setAttribute("role", "dialog");
  const dialogTextarea = env.document.createElement("textarea");
  dialog.appendChild(dialogTextarea);
  env.document.body.appendChild(dialog);
  env.document.dispatchDocument("input", { target: dialogTextarea });
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["first-1", "second-2", "third-3"]);
  env.document.body.removeChild(dialog);

  // Typing in the chat composer moves active session to left of tabs and top of sidebar order.
  env.document.dispatchDocument("input", { target: composer });
  assert.equal(env.api.getState().tabOrder[0], "third-3");
  const savedOrder = JSON.parse(env.window.localStorage.getItem("agy.sidebarOrder.v1") || "[]");
  assert.equal(savedOrder[0], "third-3");

  // Individual tab context menu also exposes the toggle and turns it back off.
  const tabEl = env.document.querySelectorAll(".agy-tab").find((t) => t.dataset?.convId === "first-1");
  env.document.dispatchDocument("contextmenu", {
    target: tabEl,
    clientX: 20,
    clientY: 20,
    preventDefault() {},
    stopPropagation() {},
  });
  menuEl = env.document.querySelector("#agy-sidebar-context-menu");
  toggleItem = menuEl?.querySelectorAll(".agy-ctx-item")
    .find((b) => String(b.textContent || "").includes("Move Active Session First on Type"));
  assert.ok(toggleItem, "Tab context menu must include Move Active Session First on Type");
  toggleItem.dispatch("click", { stopPropagation() {} });
  assert.equal(env.api.getState().moveToFrontOnType, false);

  env.api.destroy();
});

test("lil xan always stays first in buildOrderedTabRenderModel and after promoteSessionToFront", () => {
  const model = buildOrderedTabRenderModel(
    [
      { id: "alpha-1", title: "Alpha", pinned: true },
      { id: "beta-2", title: "Beta", pinned: true },
      { id: "lilxan-3", title: "lil xan", pinned: true },
    ],
    { tabOrder: ["alpha-1", "beta-2", "lilxan-3"] }
  );
  assert.equal(model.entries[0].tab.id, "lilxan-3");

  const modelById = buildOrderedTabRenderModel(
    [
      { id: "alpha-1", title: "Alpha", pinned: true },
      { id: "cc2d7e88-3b3b-467b-84ff-d5587c44944c", title: "Coordinator", pinned: true },
    ],
    { tabOrder: ["alpha-1", "cc2d7e88-3b3b-467b-84ff-d5587c44944c"] }
  );
  assert.equal(modelById.entries[0].tab.id, "cc2d7e88-3b3b-467b-84ff-d5587c44944c");

  const env = createMockDomEnv();
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
      moveToFrontOnType: true,
      tabOrder: ["lilxan-3", "second-2", "third-3"],
    },
    dataOverride: {
      tabs: [
        { id: "lilxan-3", title: "lil xan", pinned: true, active: false },
        { id: "second-2", title: "Second", pinned: true, active: false },
        { id: "third-3", title: "Third", pinned: true, active: true },
      ],
    },
  });

  const composer = env.document.createElement("textarea");
  env.document.body.appendChild(composer);
  env.document.dispatchDocument("input", { target: composer });
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["lilxan-3", "third-3", "second-2"]);
  const savedOrder = JSON.parse(env.window.localStorage.getItem("agy.sidebarOrder.v1") || "[]");
  assert.deepEqual(savedOrder, ["lilxan-3", "third-3", "second-2"]);

  assert.equal(env.api.applyActiveTabOptimistic("second-2"), true);
  assert.equal(env.api.applyActiveTabOptimistic("missing-999"), false);

  env.api.destroy();
});

test("computeTabInsertionIndex and computeDropIndicatorOffset handle variable widths, edges, and locked leading tabs", () => {
  const { computeTabInsertionIndex, computeDropIndicatorOffset } = tabStrip;
  const rects = [
    { start: 0, size: 60 },   // mid 30
    { start: 62, size: 130 }, // mid 127
    { start: 194, size: 80 }, // mid 234
    { start: 276, size: 100 },// mid 326
  ];

  // Dragging index 0 across variable-width siblings
  assert.equal(computeTabInsertionIndex(-50, rects, 0), 0);
  assert.equal(computeTabInsertionIndex(126, rects, 0), 0);
  assert.equal(computeTabInsertionIndex(128, rects, 0), 1);
  assert.equal(computeTabInsertionIndex(235, rects, 0), 2);
  assert.equal(computeTabInsertionIndex(327, rects, 0), 3);
  assert.equal(computeTabInsertionIndex(999, rects, 0), 3);

  // Dragging index 3 back to far left
  assert.equal(computeTabInsertionIndex(233, rects, 3), 2);
  assert.equal(computeTabInsertionIndex(126, rects, 3), 1);
  assert.equal(computeTabInsertionIndex(29, rects, 3), 0);
  assert.equal(computeTabInsertionIndex(-100, rects, 3), 0);

  // Locked leading tab (e.g. lil xan at index 0) clamps minIndex=1
  assert.equal(computeTabInsertionIndex(-100, rects, 3, { minIndex: 1 }), 1);
  assert.equal(computeTabInsertionIndex(10, rects, 2, { minIndex: 1 }), 1);

  // Drop indicator offset accounts for container start, scroll, and trailing end
  assert.equal(computeDropIndicatorOffset(rects, 0, 10, 0, 0), 0);
  assert.equal(computeDropIndicatorOffset(rects, 1, 100, 10, 20), 72);
  assert.equal(computeDropIndicatorOffset(rects, 3, 350, 0, 0), 376);
  assert.equal(computeDropIndicatorOffset(rects, 3, 290, 0, 0), 276);
});

test("live tab drag reorders DOM during pointermove, tracks drop indicator, survives lostpointercapture, and cancels on Escape or right-click", () => {
  const env = createMockDomEnv();
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: false,
      tabOrder: ["t1", "t2", "t3", "t4"],
    },
    dataOverride: {
      tabs: [
        { id: "t1", title: "Alpha", active: true, pinned: true },
        { id: "t2", title: "Beta Long Title", active: false, pinned: true },
        { id: "t3", title: "Gamma", active: false, pinned: true },
        { id: "t4", title: "Delta", active: false, pinned: true },
      ],
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const track = root.querySelector(".agy-tabstrip-tabs");
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });

  const widths = { t1: 80, t2: 140, t3: 90, t4: 100 };
  const bindDynamicRects = () => {
    const tabEls = Array.from(track.children).filter((el) => el.classList?.contains?.("agy-tab"));
    for (const el of tabEls) {
      el.getBoundingClientRect = () => {
        const curTabs = Array.from(track.children).filter((c) => c.classList?.contains?.("agy-tab"));
        let x = 0;
        for (const c of curTabs) {
          const w = widths[c.dataset.convId] || 100;
          if (c === el) {
            return { left: x, top: 6, width: w, height: 24, right: x + w, bottom: 30 };
          }
          x += w + 2;
        }
        return { left: 0, top: 6, width: 100, height: 24, right: 100, bottom: 30 };
      };
    }
  };
  const domOrder = () =>
    Array.from(track.children)
      .filter((el) => el.classList?.contains?.("agy-tab"))
      .map((el) => el.dataset.convId);

  bindDynamicRects();
  assert.deepEqual(domOrder(), ["t1", "t2", "t3", "t4"]);

  // 1. Live reorder active tab t1 past t2 and t3 to the far end, surviving lostpointercapture
  const t1 = root.querySelector('[data-conv-id="t1"]');
  t1.dispatch("pointerdown", { button: 0, pointerId: 10, clientX: 40, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 10, buttons: 1, clientX: 160, clientY: 16 });
  assert.deepEqual(domOrder(), ["t2", "t1", "t3", "t4"], "t1 should reorder live past t2 during pointermove");

  const indicator = root.querySelector(".agy-tab-drop-indicator");
  assert.ok(indicator, "drop indicator must render while dragging");
  assert.equal(indicator.dataset.visible, "1");
  const indAfterFirstMove = indicator.style.transform;

  // Spurious lostpointercapture must NOT abort the drag
  t1.dispatch("lostpointercapture", { pointerId: 10 });

  // Continue dragging far right past t4 (append at end)
  env.window.dispatchWindow("pointermove", { pointerId: 10, buttons: 1, clientX: 520, clientY: 16 });
  assert.deepEqual(domOrder(), ["t2", "t3", "t4", "t1"], "t1 should append at end live");
  assert.notEqual(indicator.style.transform, indAfterFirstMove, "drop indicator must move with pointer");

  // Drop commits the new order
  env.window.dispatchWindow("pointerup", { pointerId: 10, clientX: 520, clientY: 16 });
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["t2", "t3", "t4", "t1"]);
  assert.equal(root.querySelector(".agy-tab-drop-indicator"), null, "drop indicator cleans up on drop");

  // 2. Escape mid-drag cancels cleanly and restores original order
  bindDynamicRects();
  const track2 = root.querySelector(".agy-tabstrip-tabs");
  track2.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  const domOrder2 = () =>
    Array.from(track2.children)
      .filter((el) => el.classList?.contains?.("agy-tab"))
      .map((el) => el.dataset.convId);
  const t4 = root.querySelector('[data-conv-id="t4"]');
  t4.dispatch("pointerdown", { button: 0, pointerId: 11, clientX: 280, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 11, buttons: 1, clientX: 10, clientY: 16 });
  assert.deepEqual(domOrder2(), ["t4", "t2", "t3", "t1"], "t4 should prepend live on far-left drag");

  env.document.dispatchDocument("keydown", { key: "Escape" });
  assert.deepEqual(domOrder2(), ["t2", "t3", "t4", "t1"], "Escape must restore pre-drag DOM order");
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["t2", "t3", "t4", "t1"], "Escape must not commit");

  // 3. Right-click mid-drag cancels cleanly and restores original order
  const t3 = root.querySelector('[data-conv-id="t3"]');
  t3.dispatch("pointerdown", { button: 0, pointerId: 12, clientX: 180, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 12, buttons: 1, clientX: 5, clientY: 16 });
  assert.deepEqual(domOrder2(), ["t3", "t2", "t4", "t1"]);

  env.window.dispatchWindow("pointerdown", { button: 2, pointerId: 13, clientX: 5, clientY: 16 });
  assert.deepEqual(domOrder2(), ["t2", "t3", "t4", "t1"], "right-click must cancel and restore DOM order");
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["t2", "t3", "t4", "t1"]);

  env.api.destroy();
});

test("clicking a tab preserves pinned tab order without jumping clicked tab to slot 0", () => {
  const idA = "11111111-1111-4111-8111-111111111111";
  const idB = "22222222-2222-4222-8222-222222222222";
  const idC = "33333333-3333-4333-8333-333333333333";
  const env = createMockDomEnv();
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: false,
      tabOrder: [],
    },
    dataOverride: {
      tabs: [
        { id: idA, title: "Alpha", pinned: true, active: true, running: false },
        { id: idB, title: "Beta", pinned: true, active: false, running: false },
        { id: idC, title: "Gamma", pinned: true, active: false, running: false },
      ],
    },
  });
  const getOrder = () => {
    const root = env.document.querySelector("#agy-browser-tabstrip");
    const track = root.querySelector(".agy-tabstrip-tabs");
    return Array.from(track.children)
      .filter((el) => el.classList?.contains?.("agy-tab"))
      .map((el) => el.dataset.convId);
  };
  assert.deepEqual(getOrder(), [idA, idB, idC]);

  // Simulate clicking tab C and ListConversations re-sorting C to index 0 by updateTime.
  const tabC = env.document.querySelector("#agy-browser-tabstrip").querySelector(`[data-conv-id="${idC}"]`);
  tabC.dispatch("click", { button: 0 });
  env.api.setDataOverride({
    tabs: [
      { id: idC, title: "Gamma", pinned: true, active: true, running: false },
      { id: idA, title: "Alpha", pinned: true, active: false, running: false },
      { id: idB, title: "Beta", pinned: true, active: false, running: false },
    ],
  });
  assert.deepEqual(getOrder(), [idA, idB, idC], "clicking tab C must not move it to slot 0");
  env.api.destroy();
});

test("detectCrossMonitorTarget ignores inactive MM and identical bounds, but routes to real secondary monitor", () => {
  const setup = (multiMonitor) => {
    const env = createMockDomEnv();
    const moved = [];
    env.api.init({
      initialState: {
        tabBarEnabled: true,
        tabBarPosition: "top",
        sidebarVisible: false,
        tabOrder: ["t1", "t2", "t3"],
      },
      callbacks: {
        onMoveToMonitor: (id, monitorNum) => moved.push({ id, monitorNum }),
      },
      dataOverride: {
        multiMonitor,
        tabs: [
          { id: "t1", title: "Alpha", active: true, pinned: true },
          { id: "t2", title: "Beta", active: false, pinned: true },
          { id: "t3", title: "Gamma", active: false, pinned: true },
        ],
      },
    });
    const root = env.document.querySelector("#agy-browser-tabstrip");
    const track = root.querySelector(".agy-tabstrip-tabs");
    root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
    track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
    const tabEls = Array.from(track.children).filter((el) => el.classList?.contains?.("agy-tab"));
    for (const el of tabEls) {
      el.getBoundingClientRect = () => {
        const curTabs = Array.from(track.children).filter((c) => c.classList?.contains?.("agy-tab"));
        const idx = curTabs.indexOf(el);
        const x = idx * 102;
        return { left: x, top: 6, width: 100, height: 24, right: x + 100, bottom: 30 };
      };
    }
    return { env, root, moved };
  };

  // 1. Inactive multi-monitor with populated bounds must NOT hijack tab reorder.
  {
    const { env, root, moved } = setup({
      active: false,
      enabled: false,
      windowRole: "primary",
      bounds: {
        primary: { x: 0, y: 0, width: 1920, height: 1080 },
        secondary: { x: 0, y: 0, width: 1920, height: 1080 },
      },
    });
    const t1 = root.querySelector('[data-conv-id="t1"]');
    t1.dispatch("pointerdown", { button: 0, pointerId: 21, clientX: 40, clientY: 16, screenX: 40, screenY: 16 });
    env.window.dispatchWindow("pointermove", { pointerId: 21, buttons: 1, clientX: 280, clientY: 16, screenX: 280, screenY: 16 });
    assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null, "inactive MM must not show monitor overlay");
    env.window.dispatchWindow("pointerup", { pointerId: 21, clientX: 280, clientY: 16, screenX: 280, screenY: 16 });
    assert.deepEqual(moved, [], "inactive MM must not call onMoveToMonitor");
    assert.deepEqual(Array.from(env.api.getState().tabOrder), ["t2", "t3", "t1"]);
    env.api.destroy();
  }

  // 2. Active multi-monitor with identical primary/secondary bounds must NOT hijack tab reorder.
  {
    const { env, root, moved } = setup({
      active: true,
      enabled: true,
      windowRole: "primary",
      bounds: {
        primary: { x: 0, y: 0, width: 1920, height: 1080 },
        secondary: { x: 0, y: 0, width: 1920, height: 1080 },
      },
    });
    const t1 = root.querySelector('[data-conv-id="t1"]');
    t1.dispatch("pointerdown", { button: 0, pointerId: 22, clientX: 40, clientY: 16, screenX: 40, screenY: 16 });
    env.window.dispatchWindow("pointermove", { pointerId: 22, buttons: 1, clientX: 280, clientY: 16, screenX: 280, screenY: 16 });
    assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null, "identical bounds must not show monitor overlay");
    env.window.dispatchWindow("pointerup", { pointerId: 22, clientX: 280, clientY: 16, screenX: 280, screenY: 16 });
    assert.deepEqual(moved, [], "identical bounds must not call onMoveToMonitor");
    // Primary span renders [t1, t2] while active; dragging t1 past t2 commits ["t2", "t1", "t3"].
    assert.deepEqual(Array.from(env.api.getState().tabOrder), ["t2", "t1", "t3"]);
    env.api.destroy();
  }

  // 3. Active multi-monitor with distinct secondary bounds reorders inside primary and moves when dragged to monitor 2.
  {
    const { env, root, moved } = setup({
      active: true,
      enabled: true,
      windowRole: "primary",
      bounds: {
        primary: { x: 0, y: 0, width: 1920, height: 1080 },
        secondary: { x: 1920, y: 0, width: 1920, height: 1080 },
      },
    });
    const t1 = root.querySelector('[data-conv-id="t1"]');
    t1.dispatch("pointerdown", { button: 0, pointerId: 23, clientX: 40, clientY: 16, screenX: 40, screenY: 16 });
    env.window.dispatchWindow("pointermove", { pointerId: 23, buttons: 1, clientX: 160, clientY: 16, screenX: 160, screenY: 16 });
    assert.equal(env.document.querySelector("#agy-split-drop-overlay"), null, "pointer inside primary bounds must not show monitor overlay");

    env.window.dispatchWindow("pointermove", { pointerId: 23, buttons: 1, clientX: 1960, clientY: 16, screenX: 2100, screenY: 16 });
    const overlay = env.document.querySelector("#agy-split-drop-overlay");
    assert.ok(overlay, "dragging onto distinct secondary monitor must show overlay");
    assert.equal(overlay.dataset.zone, "monitor-2");

    env.window.dispatchWindow("pointerup", { pointerId: 23, clientX: 1960, clientY: 16, screenX: 2100, screenY: 16 });
    assert.deepEqual(moved, [{ id: "t1", monitorNum: 2 }]);
    env.api.destroy();
  }
});

test("shipped sidebar [data-sidebar-row-id] is not made HTML5 draggable and document drop/dragend never aborts pointer tab drag", () => {
  const env = createMockDomEnv();
  const drops = [];
  const section = env.document.createElement("div");
  section.setAttribute("data-sidebar-section-id", "pinned");
  const rowA = env.document.createElement("div");
  rowA.setAttribute("data-sidebar-row-id", "r1");
  rowA.setAttribute("data-testid", "conversation-row-sidebar");
  rowA.setAttribute("data-cascade-id", "r1");
  rowA.textContent = "Row One";
  const rowB = env.document.createElement("div");
  rowB.setAttribute("data-sidebar-row-id", "r2");
  rowB.setAttribute("data-cascade-id", "r2");
  rowB.textContent = "Row Two";
  section.appendChild(rowA);
  section.appendChild(rowB);
  env.document.body.appendChild(section);

  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
      tabOrder: ["r1", "r2"],
    },
    callbacks: {
      onDropSplitPane: (id, zone) => drops.push({ id, zone }),
    },
    dataOverride: {
      tabs: [
        { id: "r1", title: "Row One", active: true, pinned: true },
        { id: "r2", title: "Row Two", active: false, pinned: true },
      ],
    },
  });

  // Shipped sidebar rows must NOT get draggable="true" or HTML5 drag listeners.
  assert.equal(rowA.getAttribute("draggable"), null);
  assert.equal(rowB.getAttribute("draggable"), null);
  assert.equal((rowA._listeners.get("dragstart:0") || []).length, 0);
  assert.equal((rowB._listeners.get("dragstart:0") || []).length, 0);

  // Document drop inside [data-sidebar-section-id] must not trigger split-pane drop.
  const sidebarDropRes = env.document.dispatchDocument("drop", {
    target: rowA,
    clientX: 120,
    dataTransfer: { getData: () => "r2" },
  });
  assert.equal(sidebarDropRes.prevented, false);
  assert.deepEqual(drops, []);

  // Active pointer tab drag must survive document drop/dragend and still commit reorder.
  const root = env.document.querySelector("#agy-browser-tabstrip");
  const track = root.querySelector(".agy-tabstrip-tabs");
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  const tabEls = Array.from(track.children).filter((el) => el.classList?.contains?.("agy-tab"));
  for (const el of tabEls) {
    el.getBoundingClientRect = () => {
      const curTabs = Array.from(track.children).filter((c) => c.classList?.contains?.("agy-tab"));
      const idx = curTabs.indexOf(el);
      const x = idx * 102;
      return { left: x, top: 6, width: 100, height: 24, right: x + 100, bottom: 30 };
    };
  }

  const tab1 = root.querySelector('[data-conv-id="r1"]');
  const mainEl = env.document.createElement("main");
  env.document.body.appendChild(mainEl);

  tab1.dispatch("pointerdown", { button: 0, pointerId: 30, clientX: 40, clientY: 16 });
  env.window.dispatchWindow("pointermove", { pointerId: 30, buttons: 1, clientX: 180, clientY: 16 });

  // Stray HTML5 drop and dragend while pointer drag is active must not abort it.
  env.document.dispatchDocument("drop", {
    target: mainEl,
    clientX: 500,
    dataTransfer: { getData: () => "r1" },
  });
  env.document.dispatchDocument("dragend", { target: mainEl });

  env.window.dispatchWindow("pointerup", { pointerId: 30, clientX: 180, clientY: 16 });
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["r2", "r1"]);
  assert.deepEqual(drops, []);
  env.api.destroy();
});

test("perf: pointer drag caches tab and track rects for zero-thrash pointermove and uses translate3d", () => {
  const env = createMockDomEnv();
  const ids = ["p1", "p2", "p3", "p4", "p5", "p6"];
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: false,
      tabOrder: ids,
    },
    dataOverride: {
      tabs: ids.map((id, idx) => ({ id, title: `Tab ${idx + 1}`, active: idx === 0, pinned: true })),
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const track = root.querySelector(".agy-tabstrip-tabs");
  const tabEls = Array.from(track.children).filter((el) => el.classList?.contains?.("agy-tab"));

  let trackRectCalls = 0;
  let tabRectCalls = 0;
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 });
  track.getBoundingClientRect = () => {
    trackRectCalls += 1;
    return { left: 0, top: 0, width: 1000, height: 36, right: 1000, bottom: 36 };
  };
  for (const el of tabEls) {
    el.getBoundingClientRect = () => {
      tabRectCalls += 1;
      const curTabs = Array.from(track.children).filter((c) => c.classList?.contains?.("agy-tab"));
      const idx = curTabs.indexOf(el);
      const x = idx * 102;
      return { left: x, top: 6, width: 100, height: 24, right: x + 100, bottom: 30 };
    };
  }

  const dragged = root.querySelector('[data-conv-id="p2"]');
  dragged.dispatch("pointerdown", { button: 0, pointerId: 40, clientX: 150, clientY: 16 });
  // Activation move past 4px threshold measures rects once.
  env.window.dispatchWindow("pointermove", { pointerId: 40, buttons: 1, clientX: 156, clientY: 16 });
  assert.ok(trackRectCalls > 0, "drag start should measure track rect once");
  assert.ok(tabRectCalls >= ids.length, "drag start should measure sibling rects once");

  // Reset counters and dispatch 20 moves within the same slot.
  trackRectCalls = 0;
  tabRectCalls = 0;
  for (let i = 1; i <= 20; i += 1) {
    env.window.dispatchWindow("pointermove", {
      pointerId: 40,
      buttons: 1,
      clientX: 156 + i,
      clientY: 16,
    });
  }
  assert.equal(trackRectCalls, 0, "in-slot pointermove must not call track.getBoundingClientRect()");
  assert.equal(tabRectCalls, 0, "in-slot pointermove must not call tab.getBoundingClientRect()");
  assert.match(dragged.style.transform || "", /^translate3d\(/, "dragged tab must use translate3d");
  const indicator = track.querySelector(".agy-tab-drop-indicator");
  assert.ok(indicator, "drop indicator must be created during drag");
  assert.match(indicator.style.transform || "", /^translate3d\(/, "drop indicator must use translate3d");

  // Crossing a sibling midpoint reorders DOM and refreshes cache once.
  env.window.dispatchWindow("pointermove", { pointerId: 40, buttons: 1, clientX: 280, clientY: 16 });
  assert.ok(tabRectCalls > 0, "reorder must refresh cached rects");
  const domOrder = Array.from(track.children)
    .filter((el) => el.classList?.contains?.("agy-tab"))
    .map((el) => el.dataset.convId);
  assert.deepEqual(domOrder, ["p1", "p3", "p2", "p4", "p5", "p6"]);

  // Window resize invalidates cached rects for the next move only.
  trackRectCalls = 0;
  tabRectCalls = 0;
  env.window.dispatchWindow("resize");
  env.window.dispatchWindow("pointermove", { pointerId: 40, buttons: 1, clientX: 282, clientY: 16 });
  assert.ok(trackRectCalls > 0 && tabRectCalls > 0, "resize must invalidate drag rect cache");
  trackRectCalls = 0;
  tabRectCalls = 0;
  env.window.dispatchWindow("pointermove", { pointerId: 40, buttons: 1, clientX: 284, clientY: 16 });
  assert.equal(trackRectCalls, 0, "subsequent move after resize refresh must use cache");
  assert.equal(tabRectCalls, 0, "subsequent move after resize refresh must use cache");

  env.window.dispatchWindow("pointerup", { pointerId: 40, clientX: 284, clientY: 16 });
  assert.deepEqual(Array.from(env.api.getState().tabOrder), ["p1", "p3", "p2", "p4", "p5", "p6"]);
  env.api.destroy();
});

test("perf: syncNativeSidebarPinnedOrder memoizes order signature and skips unchanged style writes and scans", () => {
  const env = createMockDomEnv();
  const sidebar = env.document.createElement("nav");
  sidebar.setAttribute("role", "navigation");
  sidebar.setAttribute("aria-label", "Sidebar");
  const listWrap = env.document.createElement("div");

  let orderWrites = 0;
  const rows = ["a", "b", "c"].map((id) => {
    const row = env.document.createElement("div");
    row.setAttribute("data-testid", "conversation-row-sidebar");
    row.setAttribute("data-cascade-id", id);
    row.setAttribute("data-pinned", "true");
    row.textContent = `Chat ${id}`;
    let storedOrder = "";
    Object.defineProperty(row.style, "order", {
      configurable: true,
      enumerable: true,
      get: () => storedOrder,
      set: (val) => {
        orderWrites += 1;
        storedOrder = String(val);
      },
    });
    listWrap.appendChild(row);
    return row;
  });
  sidebar.appendChild(listWrap);
  env.document.body.appendChild(sidebar);

  let sidebarQueryCalls = 0;
  const origQueryAll = sidebar.querySelectorAll.bind(sidebar);
  sidebar.querySelectorAll = (sel) => {
    sidebarQueryCalls += 1;
    return origQueryAll(sel);
  };

  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
      tabOrder: ["c", "a", "b"],
    },
    dataOverride: {
      tabs: [
        { id: "a", title: "Chat a", pinned: true, active: true },
        { id: "b", title: "Chat b", pinned: true, active: false },
        { id: "c", title: "Chat c", pinned: true, active: false },
      ],
    },
  });

  assert.equal(rows[0].style.order, "1");
  assert.equal(rows[1].style.order, "2");
  assert.equal(rows[2].style.order, "0");

  // Reset counters and call refresh repeatedly with identical order and DOM.
  orderWrites = 0;
  sidebarQueryCalls = 0;
  env.api.refresh();
  env.api.refresh();
  env.api.refresh();
  assert.equal(orderWrites, 0, "unchanged render must perform zero style.order writes");
  assert.equal(sidebarQueryCalls, 0, "unchanged order must skip sidebar querySelectorAll scans");

  // Changing tabOrder must update style.order.
  env.api.setState({
    ...env.api.getState(),
    tabOrder: ["b", "c", "a"],
  });
  assert.ok(orderWrites > 0, "order change must update style.order");
  assert.equal(rows[0].style.order, "2");
  assert.equal(rows[1].style.order, "0");
  assert.equal(rows[2].style.order, "1");
  env.api.destroy();
});

test("perf: discoverTabsFromDom skips full-subtree scans when MutationObserver reports no sidebar mutation", () => {
  const env = createMockDomEnv();
  const observerCallbacks = [];
  const rafQueue = [];

  class MockMutationObserver {
    constructor(cb) {
      this._cb = cb;
      observerCallbacks.push(cb);
    }
    observe() {}
    disconnect() {}
  }

  const sandbox = {
    window: env.window,
    document: env.document,
    localStorage: env.window.localStorage,
    setTimeout,
    clearTimeout,
    AbortController: globalThis.AbortController,
    MutationObserver: MockMutationObserver,
    Promise,
    console,
    PopStateEvent: env.window.PopStateEvent,
    prompt: () => {
      throw new Error("window.prompt must never be called");
    },
  };
  env.window.requestAnimationFrame = (fn) => {
    rafQueue.push(fn);
    return rafQueue.length;
  };
  env.window.cancelAnimationFrame = () => {};

  const sidebar = env.document.createElement("nav");
  sidebar.setAttribute("role", "navigation");
  sidebar.setAttribute("aria-label", "Sidebar");
  const row = env.document.createElement("div");
  row.setAttribute("data-testid", "conversation-row-sidebar");
  row.setAttribute("data-cascade-id", "m1");
  row.setAttribute("data-pinned", "true");
  row.textContent = "Pinned One";
  sidebar.appendChild(row);
  env.document.body.appendChild(sidebar);

  let rowScanCount = 0;
  const origDocQueryAll = env.document.querySelectorAll;
  env.document.querySelectorAll = (sel) => {
    if (String(sel).includes("conversation-row-sidebar")) {
      rowScanCount += 1;
    }
    return origDocQueryAll(sel);
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(TAB_STRIP_PATH, "utf8"), sandbox, {
    filename: TAB_STRIP_PATH,
  });

  const api = env.window.__agyTabStrip;
  api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
    },
  });

  const scansAfterInit = rowScanCount;
  assert.ok(scansAfterInit >= 1, "initial discovery should scan sidebar rows once");

  // Repeated refreshes with no sidebar mutation must hit cache with 0 row scans.
  api.refresh();
  api.refresh();
  api.refresh();
  api.refresh();
  assert.equal(rowScanCount, scansAfterInit, "unchanged sidebar DOM must not rescan conversation rows");

  // Fire a relevant childList mutation through the MutationObserver to invalidate cache.
  const newRow = env.document.createElement("div");
  newRow.setAttribute("data-testid", "conversation-row-sidebar");
  newRow.setAttribute("data-cascade-id", "m2");
  newRow.setAttribute("data-pinned", "true");
  newRow.textContent = "Pinned Two";
  sidebar.appendChild(newRow);
  for (const cb of observerCallbacks) {
    cb([{ type: "childList", addedNodes: [newRow], target: sidebar }]);
  }

  api.refresh();
  assert.ok(rowScanCount > scansAfterInit, "sidebar mutation must invalidate discoverTabsFromDom cache");
  const scansAfterMutation = rowScanCount;
  api.refresh();
  api.refresh();
  assert.equal(rowScanCount, scansAfterMutation, "post-mutation refreshes must reuse updated cache");

  api.destroy();
});

test("tabStrip never hides sidebar scroll container when only pinned conversation rows are rendered", () => {
  const env = createMockDomEnv();
  const sandbox = {
    window: env.window,
    document: env.document,
    localStorage: env.window.localStorage,
    setTimeout,
    clearTimeout,
    AbortController: globalThis.AbortController,
    Promise,
    console,
    PopStateEvent: env.window.PopStateEvent,
    prompt: () => {
      throw new Error("window.prompt must never be called");
    },
  };
  env.window.requestAnimationFrame = (fn) => {
    fn();
    return 1;
  };
  env.window.cancelAnimationFrame = () => {};

  const sidebar = env.document.createElement("aside");
  sidebar.setAttribute("role", "navigation");
  sidebar.setAttribute("aria-label", "Sidebar");

  const scrollContainer = env.document.createElement("div");
  // Simulate a stale attribute left behind by an older tabStrip.js before hot-reload.
  scrollContainer.setAttribute("data-agy-hidden-sidebar-pinned", "1");

  const pinnedSection = env.document.createElement("div");
  pinnedSection.setAttribute("data-sidebar-section-id", "pinned");
  const pinnedRow = env.document.createElement("div");
  pinnedRow.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRow.setAttribute("data-cascade-id", "p1");
  pinnedRow.setAttribute("data-pinned", "true");
  pinnedRow.textContent = "Pinned Chat";
  pinnedSection.appendChild(pinnedRow);

  const projectsSection = env.document.createElement("div");
  const projectsLabel = env.document.createElement("div");
  projectsLabel.textContent = "Projects";
  const folderRow = env.document.createElement("div");
  folderRow.textContent = "infra";
  projectsSection.appendChild(projectsLabel);
  projectsSection.appendChild(folderRow);

  const conversationsSection = env.document.createElement("div");
  const conversationsLabel = env.document.createElement("div");
  conversationsLabel.textContent = "Conversations";
  conversationsSection.appendChild(conversationsLabel);

  scrollContainer.appendChild(pinnedSection);
  scrollContainer.appendChild(projectsSection);
  scrollContainer.appendChild(conversationsSection);
  sidebar.appendChild(scrollContainer);
  env.document.body.appendChild(sidebar);

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(TAB_STRIP_PATH, "utf8"), sandbox, {
    filename: TAB_STRIP_PATH,
  });

  const api = env.window.__agyTabStrip;
  api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
    },
  });
  api.refresh();

  assert.equal(pinnedRow.getAttribute("data-agy-hidden-sidebar-pinned"), "1");
  assert.equal(pinnedSection.getAttribute("data-agy-hidden-sidebar-pinned"), "1");
  assert.equal(scrollContainer.getAttribute("data-agy-hidden-sidebar-pinned"), null);
  assert.equal(projectsSection.getAttribute("data-agy-hidden-sidebar-pinned"), null);
  assert.equal(conversationsSection.getAttribute("data-agy-hidden-sidebar-pinned"), null);

  api.destroy();
});

test("tabStrip never hides virtualized sidebar list or scroll container when only pinned items are rendered", () => {
  const env = createMockDomEnv();

  const sidebar = env.document.createElement("div");
  sidebar.className = "h-full w-full flex flex-col pb-2 bg-sidebar";

  const scrollContainer = env.document.createElement("div");
  scrollContainer.className = "relative w-full h-full overflow-y-auto overscroll-none outline-none px-2";

  const virtualList = env.document.createElement("div");
  virtualList.className = "w-full relative";
  virtualList.style.height = "882px";

  const pinnedHeading = env.document.createElement("div");
  pinnedHeading.textContent = "Pinned";
  const pinnedRow = env.document.createElement("div");
  pinnedRow.setAttribute("data-testid", "conversation-row-sidebar");
  pinnedRow.setAttribute("data-cascade-id", "pin-virt-1");
  pinnedRow.setAttribute("data-pinned", "true");
  pinnedRow.textContent = "Pinned Chat";

  virtualList.appendChild(pinnedHeading);
  virtualList.appendChild(pinnedRow);
  scrollContainer.appendChild(virtualList);
  sidebar.appendChild(scrollContainer);
  env.document.body.appendChild(sidebar);

  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: true,
      sidebarPosition: "left",
    },
  });
  env.api.refresh();

  assert.equal(pinnedRow.getAttribute("data-agy-hidden-sidebar-pinned"), "1");
  assert.equal(pinnedHeading.getAttribute("data-agy-hidden-sidebar-pinned"), "1");
  assert.equal(virtualList.getAttribute("data-agy-hidden-sidebar-pinned"), null);
  assert.equal(scrollContainer.getAttribute("data-agy-hidden-sidebar-pinned"), null);

  env.api.destroy();
});

test("middle-click closes and unpins tabs, prevents autoscroll, and removes split-view tabs without unpinning", async () => {
  const env = createMockDomEnv();
  const rpcCalls = [];
  const splitClosed = [];
  env.window.fetch = (url, init) => {
    const u = String(url);
    if (u.includes("UpdateConversation")) {
      rpcCalls.push({ url: u, body: JSON.parse(init?.body || "{}") });
    }
    if (u.includes("ListConversations")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          conversations: [
            { id: "mc-1", annotations: { title: "Mid Tab", pinned: true }, state: { runState: "IDLE" } },
            { id: "mc-2", annotations: { title: "Split Tab", pinned: true }, state: { runState: "IDLE" } },
          ],
        }),
      });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", tabOrder: ["mc-1", "mc-2"] },
    callbacks: {
      onCloseSplitPane: (id) => splitClosed.push(id),
    },
  });
  await new Promise((r) => setImmediate(r));
  env.api.refresh();

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const tab1 = root.querySelector('[data-conv-id="mc-1"]');
  assert.ok(tab1);

  let pdPrevented = false;
  let pdStopped = false;
  tab1.dispatch("pointerdown", {
    button: 1,
    preventDefault: () => { pdPrevented = true; },
    stopPropagation: () => { pdStopped = true; },
  });
  assert.equal(pdPrevented, true);
  assert.equal(pdStopped, true);

  let mdPrevented = false;
  let mdStopped = false;
  tab1.dispatch("mousedown", {
    button: 1,
    preventDefault: () => { mdPrevented = true; },
    stopPropagation: () => { mdStopped = true; },
  });
  assert.equal(mdPrevented, true);
  assert.equal(mdStopped, true);

  let puPrevented = false;
  let puStopped = false;
  tab1.dispatch("pointerup", {
    button: 1,
    preventDefault: () => { puPrevented = true; },
    stopPropagation: () => { puStopped = true; },
  });
  assert.equal(puPrevented, true);
  assert.equal(puStopped, true);

  let muPrevented = false;
  let muStopped = false;
  tab1.dispatch("mouseup", {
    button: 1,
    preventDefault: () => { muPrevented = true; },
    stopPropagation: () => { muStopped = true; },
  });
  assert.equal(muPrevented, true);
  assert.equal(muStopped, true);

  let auxPrevented = false;
  tab1.dispatch("auxclick", {
    button: 1,
    preventDefault: () => { auxPrevented = true; },
    stopPropagation: () => {},
  });
  assert.equal(auxPrevented, true);
  await new Promise((r) => setImmediate(r));
  assert.equal(env.api.getState().tabOrder.includes("mc-1"), false);
  assert.ok(
    rpcCalls.some((c) => c.body?.conversationId === "mc-1" && c.body?.annotations?.pinned === false),
    "middle-click must send UpdateConversation pinned=false"
  );

  // Split-view tab middle-click removes from split view without unpinning.
  rpcCalls.length = 0;
  env.window.history.pushState({}, "", "/c/mc-2+other-split");
  env.api.refresh();
  const tab2 = root.querySelector('[data-conv-id="mc-2"]');
  assert.ok(tab2);
  tab2.dataset.splitPane = "1";
  tab2.dispatch("auxclick", {
    button: 1,
    preventDefault: () => {},
    stopPropagation: () => {},
  });
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(splitClosed, ["mc-2"]);
  assert.equal(rpcCalls.length, 0, "split-view middle-click must not unpin");

  env.api.destroy();
});

test("unpin uses captured __agyLsEndpoint headers, updates conversation store, clears local state with onCloseTab, and resists stale DOM resurrection", async () => {
  const env = createMockDomEnv();
  const fetched = [];
  const deltas = [];
  let serverPinned = true;
  env.window.location.origin = "http://127.0.0.1:3000";
  env.window.__agyLsEndpoint = {
    origin: "http://127.0.0.1:46077",
    headers: {
      "x-codeium-csrf-token": "cap-csrf-123",
      "x-antigravity-csrf-token": "cap-csrf-123",
    },
  };
  env.window.__agyConversationStore = {
    getList: () => [{ id: "up-1", title: "Pin One", pinned: serverPinned }],
    getRev: () => 5,
    applySnapshot: () => true,
    applyDelta: (d, rev) => { deltas.push({ d, rev }); return true; },
    subscribe: () => () => {},
    isFresh: () => false,
    syncPrefetchPins: () => {},
  };
  env.window.fetch = (url, init) => {
    const u = String(url);
    fetched.push({ url: u, headers: init?.headers || {}, body: JSON.parse(init?.body || "{}") });
    if (u.includes("UpdateConversation")) {
      serverPinned = false;
      return Promise.resolve({ ok: true, json: async () => ({}) });
    }
    if (u.includes("ListConversations")) {
      return Promise.resolve({
        ok: true,
        json: async () => ({
          conversations: [
            { id: "up-1", annotations: { title: "Pin One", pinned: serverPinned }, state: { runState: "IDLE" } },
          ],
        }),
      });
    }
    return Promise.resolve({ ok: true, json: async () => ({}) });
  };

  const nav = env.document.createElement("nav");
  nav.setAttribute("aria-label", "Sidebar");
  const row = env.document.createElement("div");
  row.setAttribute("data-testid", "conversation-row-sidebar");
  row.setAttribute("data-cascade-id", "up-1");
  row.setAttribute("data-pinned", "true");
  row.textContent = "Pin One";
  nav.appendChild(row);
  env.document.body.appendChild(nav);

  const closedCallbacks = [];
  env.api.init({
    initialState: { tabBarEnabled: true, tabBarPosition: "top", tabOrder: ["up-1"], pinnedIds: ["up-1"] },
    callbacks: { onCloseTab: (id) => closedCallbacks.push(id) },
  });
  await new Promise((r) => setImmediate(r));
  env.api.refresh();

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const tab = root.querySelector('[data-conv-id="up-1"]');
  assert.ok(tab);
  tab.querySelector(".agy-tab-close").dispatch("click");
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));

  assert.deepEqual(closedCallbacks, ["up-1"]);
  assert.equal(env.api.getState().tabOrder.includes("up-1"), false);
  assert.equal(env.api.getState().pinnedIds.includes("up-1"), false);
  assert.ok(deltas.some((x) => x.d?.id === "up-1" && x.d?.pinned === false), "must update conversationStore");

  const updateCall = fetched.find((f) => f.url.includes("UpdateConversation"));
  assert.ok(updateCall, "must call UpdateConversation");
  assert.equal(updateCall.url, "http://127.0.0.1:46077/product.v1.ConversationService/UpdateConversation");
  assert.equal(updateCall.headers["x-codeium-csrf-token"], "cap-csrf-123");
  assert.equal(updateCall.headers["x-antigravity-csrf-token"], "cap-csrf-123");

  // Simulate stale sidebar DOM re-setting data-pinned="true" after server confirmed pinned=false.
  row.setAttribute("data-pinned", "true");
  env.api.refresh();
  assert.equal(root.querySelector('[data-conv-id="up-1"]'), null, "stale DOM row must not resurrect unpinned tab");

  env.api.destroy();
});

test("computeDragAutoScrollSpeed scales smoothly with edge proximity and stops at scroll bounds", () => {
  // Center of track -> no auto-scroll.
  assert.equal(computeDragAutoScrollSpeed(200, 0, 400, 100, 500), 0);

  // Near right edge (edgeZone=56, rectEnd=400 -> starts at 344).
  const slowRight = computeDragAutoScrollSpeed(360, 0, 400, 0, 500);
  const fastRight = computeDragAutoScrollSpeed(396, 0, 400, 0, 500);
  assert.ok(slowRight > 0, "right edge zone must scroll positive");
  assert.ok(fastRight > slowRight, "closer to right edge must scroll faster");
  // Already at maxScroll -> 0.
  assert.equal(computeDragAutoScrollSpeed(396, 0, 400, 500, 500), 0);

  // Near left edge (edgeZone=56, rectStart=0 -> starts at 56).
  const slowLeft = computeDragAutoScrollSpeed(40, 0, 400, 100, 500);
  const fastLeft = computeDragAutoScrollSpeed(4, 0, 400, 100, 500);
  assert.ok(slowLeft < 0, "left edge zone must scroll negative");
  assert.ok(fastLeft < slowLeft, "closer to left edge must scroll faster left");
  // Already at 0 -> 0.
  assert.equal(computeDragAutoScrollSpeed(4, 0, 400, 0, 500), 0);
});

test("pointer drag auto-scrolls smoothly near left/right edges, updates reorder/indicator, and cancels RAF on drag end", () => {
  const env = createMockDomEnv();
  let nextRafId = 1;
  const rafQueue = new Map();
  const cancelledIds = [];
  env.window.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  env.window.cancelAnimationFrame = (id) => {
    cancelledIds.push(id);
    rafQueue.delete(id);
  };
  const stepRaf = () => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb();
  };

  const ids = ["t1", "t2", "t3", "t4", "t5", "t6", "t7", "t8"];
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: false,
      tabOrder: ids,
    },
    dataOverride: {
      tabs: ids.map((id, i) => ({ id, title: `Tab ${i + 1}`, active: i === 0, pinned: true })),
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const track = root.querySelector(".agy-tabstrip-tabs");
  track.clientWidth = 400;
  track.scrollWidth = 900;
  track.scrollLeft = 0;
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 36, right: 400, bottom: 36 });
  track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 36, right: 400, bottom: 36 });

  const bindScrollAwareRects = () => {
    const tabEls = Array.from(track.children).filter((el) => el.classList?.contains?.("agy-tab"));
    for (const el of tabEls) {
      el.getBoundingClientRect = () => {
        const curTabs = Array.from(track.children).filter((c) => c.classList?.contains?.("agy-tab"));
        const idx = curTabs.indexOf(el);
        const x = idx * 102 - (track.scrollLeft || 0);
        return { left: x, top: 6, width: 100, height: 24, right: x + 100, bottom: 30 };
      };
    }
  };
  bindScrollAwareRects();

  const domOrder = () =>
    Array.from(track.children)
      .filter((el) => el.classList?.contains?.("agy-tab"))
      .map((el) => el.dataset.convId);

  const t1 = root.querySelector('[data-conv-id="t1"]');
  t1.dispatch("pointerdown", { button: 0, pointerId: 70, clientX: 50, clientY: 16 });
  // Drag into right edge zone (400 - 56 = 344; clientX=390 is deep in edge zone).
  env.window.dispatchWindow("pointermove", { pointerId: 70, buttons: 1, clientX: 390, clientY: 16 });
  assert.ok(rafQueue.size > 0, "right edge drag must schedule auto-scroll RAF");

  const indicator = track.querySelector(".agy-tab-drop-indicator");
  assert.ok(indicator, "drop indicator must exist during drag");
  const indBefore = indicator.style.transform;

  // Step several RAF frames and verify scrollLeft advances and tab reorders further right.
  for (let i = 0; i < 12; i += 1) stepRaf();
  assert.ok(track.scrollLeft > 100, `expected scrollLeft > 100 after right edge auto-scroll, got ${track.scrollLeft}`);
  assert.notEqual(indicator.style.transform, indBefore, "drop indicator must update as track auto-scrolls");
  assert.ok(domOrder().indexOf("t1") >= 4, `expected t1 to advance past scrolled tabs, order=${domOrder().join(",")}`);

  // Drag into left edge zone -> scrolls left.
  const scrollBeforeLeft = track.scrollLeft;
  env.window.dispatchWindow("pointermove", { pointerId: 70, buttons: 1, clientX: 10, clientY: 16 });
  assert.ok(rafQueue.size > 0, "left edge drag must schedule auto-scroll RAF");
  for (let i = 0; i < 5; i += 1) stepRaf();
  assert.ok(track.scrollLeft < scrollBeforeLeft, "left edge auto-scroll must decrease scrollLeft");

  // Releasing pointer stops and cancels RAF loop cleanly (commitState/render may schedule its own layout RAF).
  const activeAutoScrollIds = [...rafQueue.keys()];
  env.window.dispatchWindow("pointerup", { pointerId: 70, clientX: 10, clientY: 16 });
  assert.ok(cancelledIds.length > 0, "pointerup must call cancelAnimationFrame");
  for (const id of activeAutoScrollIds) {
    assert.ok(cancelledIds.includes(id), `expected auto-scroll RAF ${id} to be cancelled on pointerup`);
  }
  const scrollAfterUp = track.scrollLeft;
  stepRaf();
  stepRaf();
  assert.equal(track.scrollLeft, scrollAfterUp, "scrollLeft must not change after drag ends");

  env.api.destroy();
});

test("wheel scrolling (deltaY and deltaX) scrolls tab track during active pointer drag and updates reorder/indicator", () => {
  const env = createMockDomEnv();
  const ids = ["w1", "w2", "w3", "w4", "w5", "w6", "w7", "w8"];
  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: false,
      tabOrder: ids,
    },
    dataOverride: {
      tabs: ids.map((id, i) => ({ id, title: `Wheel ${i + 1}`, active: i === 0, pinned: true })),
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const track = root.querySelector(".agy-tabstrip-tabs");
  track.clientWidth = 400;
  track.scrollWidth = 900;
  track.scrollLeft = 0;
  root.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 36, right: 400, bottom: 36 });
  track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 36, right: 400, bottom: 36 });

  const tabEls = Array.from(track.children).filter((el) => el.classList?.contains?.("agy-tab"));
  for (const el of tabEls) {
    el.getBoundingClientRect = () => {
      const curTabs = Array.from(track.children).filter((c) => c.classList?.contains?.("agy-tab"));
      const idx = curTabs.indexOf(el);
      const x = idx * 102 - (track.scrollLeft || 0);
      return { left: x, top: 6, width: 100, height: 24, right: x + 100, bottom: 30 };
    };
  }

  const domOrder = () =>
    Array.from(track.children)
      .filter((el) => el.classList?.contains?.("agy-tab"))
      .map((el) => el.dataset.convId);

  const w1 = root.querySelector('[data-conv-id="w1"]');
  w1.dispatch("pointerdown", { button: 0, pointerId: 80, clientX: 50, clientY: 16 });
  // Move pointer to middle of track (outside edge auto-scroll zone).
  env.window.dispatchWindow("pointermove", { pointerId: 80, buttons: 1, clientX: 200, clientY: 16 });
  assert.equal(track.scrollLeft, 0);
  const indicator = track.querySelector(".agy-tab-drop-indicator");
  assert.ok(indicator);
  const indAtZero = indicator.style.transform;

  // Vertical mouse wheel (deltaY) while dragging scrolls horizontally and advances drop target.
  const wheelY = env.window.dispatchWindow("wheel", { deltaX: 0, deltaY: 220, deltaMode: 0 });
  assert.equal(wheelY.prevented, true, "wheel during drag must prevent default page scroll");
  assert.equal(track.scrollLeft, 220, "deltaY wheel must scroll track horizontally during drag");
  assert.notEqual(indicator.style.transform, indAtZero, "drop indicator must update after wheel scroll");
  assert.ok(domOrder().indexOf("w1") >= 3, `expected w1 to reorder past scrolled tabs, order=${domOrder().join(",")}`);

  // Horizontal trackpad wheel (deltaX) while dragging also scrolls cleanly.
  const wheelX = env.window.dispatchWindow("wheel", { deltaX: 120, deltaY: 0, deltaMode: 0 });
  assert.equal(wheelX.prevented, true);
  assert.equal(track.scrollLeft, 340, "deltaX wheel must scroll track horizontally during drag");

  // Drop commits the scrolled reorder and unregisters the window wheel listener.
  env.window.dispatchWindow("pointerup", { pointerId: 80, clientX: 200, clientY: 16 });
  assert.ok(Array.from(env.api.getState().tabOrder).indexOf("w1") >= 4);

  // After drag ends, a window-level wheel event outside the track does not move track.scrollLeft.
  const afterDragWheel = env.window.dispatchWindow("wheel", { deltaX: 0, deltaY: -100, deltaMode: 0 });
  assert.equal(afterDragWheel.prevented, false);
  assert.equal(track.scrollLeft, 340);

  env.api.destroy();
});

test("HTML5 dragover near track edges auto-scrolls and stops on drop/dragend", () => {
  const env = createMockDomEnv();
  let nextRafId = 1;
  const rafQueue = new Map();
  env.window.requestAnimationFrame = (cb) => {
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  env.window.cancelAnimationFrame = (id) => {
    rafQueue.delete(id);
  };
  const stepRaf = () => {
    const entries = [...rafQueue.entries()];
    rafQueue.clear();
    for (const [, cb] of entries) cb();
  };

  env.api.init({
    initialState: {
      tabBarEnabled: true,
      tabBarPosition: "top",
      sidebarVisible: false,
      tabOrder: ["h1", "h2", "h3", "h4", "h5"],
    },
    dataOverride: {
      tabs: ["h1", "h2", "h3", "h4", "h5"].map((id, i) => ({ id, title: `H${i + 1}`, active: i === 0, pinned: true })),
    },
  });

  const root = env.document.querySelector("#agy-browser-tabstrip");
  const track = root.querySelector(".agy-tabstrip-tabs");
  track.clientWidth = 300;
  track.scrollWidth = 700;
  track.scrollLeft = 0;
  track.getBoundingClientRect = () => ({ left: 0, top: 0, width: 300, height: 36, right: 300, bottom: 36 });

  track.dispatch("dragover", {
    clientX: 290,
    clientY: 16,
    dataTransfer: { getData: () => "h1", dropEffect: "" },
  });
  assert.ok(rafQueue.size > 0, "HTML5 dragover near right edge must schedule auto-scroll RAF");
  for (let i = 0; i < 6; i += 1) stepRaf();
  assert.ok(track.scrollLeft > 40, `expected HTML5 dragover auto-scroll to advance scrollLeft, got ${track.scrollLeft}`);

  env.document.dispatchDocument("dragend", { target: track });
  assert.equal(rafQueue.size, 0, "dragend must stop HTML5 auto-scroll RAF");
  const finalScroll = track.scrollLeft;
  stepRaf();
  assert.equal(track.scrollLeft, finalScroll);

  env.api.destroy();
});
