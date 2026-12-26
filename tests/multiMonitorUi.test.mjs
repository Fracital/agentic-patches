import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const UI_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/multiMonitorUi.js");
const ui = require(UI_PATH);

function createMockElement(tagName, namespaceURI = null) {
  const listeners = new Map();
  const attributes = new Map();
  const children = [];
  let text = "";

  const el = {
    tagName: String(tagName || "").toUpperCase(),
    namespaceURI,
    id: "",
    className: "",
    type: "",
    value: "",
    min: "",
    max: "",
    step: "",
    checked: false,
    selected: false,
    style: {},
    dataset: {},
    parentElement: null,
    children,
    get firstChild() {
      return children[0] || null;
    },
    get textContent() {
      if (children.length === 0) return text;
      return text + children.map((c) => c.textContent).join("");
    },
    set textContent(val) {
      text = String(val ?? "");
      if (text === "") {
        children.length = 0;
      }
    },
    appendChild(child) {
      if (!child) return child;
      child.parentElement = el;
      children.push(child);
      return child;
    },
    removeChild(child) {
      const idx = children.indexOf(child);
      if (idx >= 0) {
        children.splice(idx, 1);
        child.parentElement = null;
      }
      return child;
    },
    setAttribute(name, val) {
      const strVal = String(val);
      attributes.set(name, strVal);
      if (name === "class") el.className = strVal;
      if (name === "id") el.id = strVal;
      if (name.startsWith("data-")) {
        const camel = name
          .slice(5)
          .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
        el.dataset[camel] = strVal;
      }
    },
    getAttribute(name) {
      if (name === "class") return el.className;
      if (name === "id") return el.id;
      return attributes.has(name) ? attributes.get(name) : null;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const arr = listeners.get(ev.type) || [];
      for (const fn of [...arr]) fn(ev);
    },
    click() {
      el.dispatchEvent({ type: "click", target: el, stopPropagation() {} });
    },
  };
  return el;
}

function createMockDocument() {
  const listeners = new Map();
  const documentElement = createMockElement("html");
  const doc = {
    documentElement,
    visibilityState: "visible",
    createElement(tag) {
      return createMockElement(tag);
    },
    createElementNS(ns, tag) {
      return createMockElement(tag, ns);
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      const arr = listeners.get(ev.type) || [];
      for (const fn of [...arr]) fn(ev);
    },
  };
  return doc;
}

function findAll(root, predicate, out = []) {
  if (!root) return out;
  if (predicate(root)) out.push(root);
  for (const child of root.children || []) {
    findAll(child, predicate, out);
  }
  return out;
}

function hasClass(el, cls) {
  return String(el.className || "")
    .split(/\s+/)
    .includes(cls);
}

function findByClass(root, cls) {
  return findAll(root, (el) => hasClass(el, cls));
}

function withMockDom(fn) {
  const prevDoc = globalThis.document;
  const mockDoc = createMockDocument();
  globalThis.document = mockDoc;
  try {
    return fn(mockDoc);
  } finally {
    if (prevDoc === undefined) {
      delete globalThis.document;
    } else {
      globalThis.document = prevDoc;
    }
    ui.setStateOverride(null);
    ui.setCallbacks({});
  }
}

test("multiMonitorUi.js contains no em dashes, en dashes, curly quotes, or ellipsis characters", () => {
  const src = fs.readFileSync(UI_PATH, "utf8");
  assert.doesNotMatch(src, /\u2014|\u2013|[\u2018\u2019\u201C\u201D]|\u2026/);
});

test("WORKFLOW_MODES defines the 4 expected workflow options", () => {
  assert.equal(ui.WORKFLOW_MODES.length, 4);
  assert.deepEqual(
    ui.WORKFLOW_MODES.map((m) => m.id),
    ["active-vs-inactive", "even-split", "focused-primary", "custom-ratio"]
  );
  for (const mode of ui.WORKFLOW_MODES) {
    assert.ok(mode.title.length > 0);
    assert.ok(mode.description.length > 10);
  }
});

test("parseConversationsFromPath parses single, multi, focused, and edge-case URLs", () => {
  assert.deepEqual(ui.parseConversationsFromPath("/c/abc+def", "?focused=def"), {
    ids: ["abc", "def"],
    focusedId: "def",
  });
  assert.deepEqual(ui.parseConversationsFromPath("/c/solo-1", ""), {
    ids: ["solo-1"],
    focusedId: "",
  });
  assert.deepEqual(ui.parseConversationsFromPath("/c/a+b+a+c/", "focused=c"), {
    ids: ["a", "b", "c"],
    focusedId: "c",
  });
  assert.deepEqual(ui.parseConversationsFromPath("/c/one%20two+three?focused=one%20two", ""), {
    ids: ["one two", "three"],
    focusedId: "one two",
  });
  assert.deepEqual(ui.parseConversationsFromPath("/", ""), {
    ids: [],
    focusedId: "",
  });
  assert.deepEqual(ui.parseConversationsFromPath(null, undefined), {
    ids: [],
    focusedId: "",
  });
  assert.deepEqual(ui.parseConversationsFromPath("/c/%E0%A4%A+ok", "?focused=%E0%A4%A"), {
    ids: ["%E0%A4%A", "ok"],
    focusedId: "%E0%A4%A",
  });
});

test("buildTargetPath formats URLs and handles empty or missing focusedId", () => {
  assert.equal(ui.buildTargetPath([], ""), "/");
  assert.equal(ui.buildTargetPath(null, "x"), "/");
  assert.equal(ui.buildTargetPath(["a", "b"], "b"), "/c/a+b?focused=b");
  assert.equal(ui.buildTargetPath(["a", "b"], ""), "/c/a+b?focused=a");
  assert.equal(ui.buildTargetPath(["a", "b", "a"], "missing"), "/c/a+b?focused=a");
  assert.equal(ui.buildTargetPath(["id 1", "id 2"], "id 2"), "/c/id 1+id 2?focused=id%202");
});

test("formatDisplayLabel uses display.label when present and formats resolution", () => {
  assert.equal(
    ui.formatDisplayLabel({ bounds: { width: 2560, height: 1440 } }, 0),
    "Display 1 \u00b7 2560x1440"
  );
  assert.equal(
    ui.formatDisplayLabel({ label: "Dell U2723QE", bounds: { width: 3840, height: 2160 } }, 1),
    "Dell U2723QE \u00b7 3840x2160"
  );
  assert.equal(
    ui.formatDisplayLabel({ width: 1920, height: 1080 }, 1),
    "Display 2 \u00b7 1920x1080"
  );
  assert.equal(ui.formatDisplayLabel({ label: "Built-in" }, 0), "Built-in");
  assert.equal(ui.formatDisplayLabel(null, 2), "Display 3");
});

test("computeMonitorSummary covers all workflow modes and display counts", () => {
  const twoDisplays = [
    { id: "d1", bounds: { width: 2560, height: 1440 } },
    { id: "d2", bounds: { width: 1920, height: 1080 } },
  ];

  const off = ui.computeMonitorSummary({ config: { enabled: false }, displays: twoDisplays });
  assert.equal(off.isBridged, false);
  assert.equal(off.statusText, "Off");
  assert.equal(off.activeRole, "primary");
  assert.equal(off.inactiveRole, "secondary");
  assert.equal(off.primaryRoleBadge, "Active Chats");
  assert.equal(off.secondaryRoleBadge, "Inactive Chats");

  const flipped = ui.computeMonitorSummary({
    config: { enabled: true, workflowMode: "active-vs-inactive", activeMonitor: "secondary" },
    displays: twoDisplays,
  });
  assert.equal(flipped.isBridged, true);
  assert.equal(flipped.activeRole, "secondary");
  assert.equal(flipped.activeLabel, "Monitor 2");
  assert.equal(flipped.inactiveLabel, "Monitor 1");
  assert.equal(flipped.primaryRoleBadge, "Inactive Chats");
  assert.equal(flipped.secondaryRoleBadge, "Active Chats");
  assert.equal(flipped.statusText, "Bridged \u00b7 2 displays");

  const even = ui.computeMonitorSummary({
    config: { enabled: true, workflowMode: "even-split" },
    displays: twoDisplays,
  });
  assert.equal(even.primaryRoleBadge, "Left Bridge (50%)");
  assert.equal(even.secondaryRoleBadge, "Right Bridge (50%)");

  const focused = ui.computeMonitorSummary({
    config: { enabled: true, workflowMode: "focused-primary", activeMonitor: "primary" },
    displays: [twoDisplays[0]],
  });
  assert.equal(focused.primaryRoleBadge, "Focused Chat");
  assert.equal(focused.secondaryRoleBadge, "Dashboard");
  assert.equal(focused.isBridged, true);
  assert.equal(focused.statusText, "Split \u00b7 1 display");

  const waiting = ui.computeMonitorSummary({
    config: { enabled: true, allowSingleMonitorSplit: false },
    displays: [twoDisplays[0]],
  });
  assert.equal(waiting.isBridged, false);
  assert.equal(waiting.statusText, "Waiting for 2nd display");

  const custom = ui.computeMonitorSummary({
    config: { enabled: true, workflowMode: "custom-ratio", splitRatio: 90 },
    displays: twoDisplays,
  });
  assert.equal(custom.primaryRoleBadge, "Monitor 1 (75%)");
  assert.equal(custom.secondaryRoleBadge, "Monitor 2 (25%)");
});

test("resolvePaneConversationId respects attribute priority, dataset, and URL fallback", () => {
  const pane = createMockElement("div");
  pane.setAttribute("data-pane-id", "pane-fallback");
  pane.setAttribute("data-conversation-id", "conv-mid");
  pane.setAttribute("data-cascade-id", "cascade-top");
  const child = createMockElement("textarea");
  pane.appendChild(child);
  assert.equal(ui.resolvePaneConversationId(child, "/c/url-id"), "cascade-top");

  const dsPane = createMockElement("div");
  dsPane.dataset.conversationId = "ds-conv-1";
  const btn = createMockElement("button");
  dsPane.appendChild(btn);
  assert.equal(ui.resolvePaneConversationId(btn, "/c/url-id"), "ds-conv-1");

  const orphan = createMockElement("textarea");
  assert.equal(ui.resolvePaneConversationId(orphan, "/c/first+second?focused=second"), "second");
  assert.equal(ui.resolvePaneConversationId(orphan, { pathname: "/c/alpha+beta", search: "" }), "alpha");
  assert.equal(
    ui.resolvePaneConversationId(orphan, "https://app.local/c/u1+u2?focused=u2"),
    "u2"
  );
  assert.equal(ui.resolvePaneConversationId(orphan, "/"), "");
});

test("buildMultiMonitorSettingsView renders all sections, taskbar strips, workflow cards, and live panes", () => {
  withMockDom(() => {
    const state = {
      windowRole: "primary",
      displays: [
        { id: "disp-1", label: "Primary QHD", bounds: { width: 2560, height: 1440 } },
        { id: "disp-2", label: "Side FHD", bounds: { width: 1920, height: 1080 } },
      ],
      config: {
        enabled: true,
        workflowMode: "custom-ratio",
        activeMonitor: "primary",
        promoteOnChat: true,
        demoteOnIdle: true,
        idleGraceSeconds: 45,
        promoteOnFocus: false,
        splitRatio: 60,
        primaryDisplayId: "disp-1",
        secondaryDisplayId: "disp-2",
        taskbarAware: true,
        hideSecondarySidebar: true,
        edgeMarginPx: 12,
        allowSingleMonitorSplit: true,
        mergeOnSecondaryClose: true,
        autoEnableOnStartup: false,
      },
      conversations: [
        { id: "conv-1", title: "Infra Deploy", runState: "RUN_STATE_RUNNING", monitor: "primary", isFocused: true },
        { id: "conv-2", title: "Docs Review", runState: "RUN_STATE_IDLE", monitor: "secondary", pinnedRole: "secondary" },
      ],
    };

    const view = ui.buildMultiMonitorSettingsView(state);
    assert.equal(view.id, "agy-settings-multimonitor-view");
    assert.ok(hasClass(view, "agy-mm-view"));

    // Header + hero
    const title = findByClass(view, "agy-mm-hero-title")[0];
    assert.equal(title.textContent, "Multi-Monitor Bridge");
    const statusPill = findByClass(view, "agy-mm-status-pill")[0];
    assert.equal(statusPill.getAttribute("data-active"), "1");
    const heroBtns = findByClass(view, "agy-mm-btn").map((b) => b.textContent);
    assert.deepEqual(heroBtns, ["Re-snap Windows", "Swap Monitors"]);

    // 2 monitor frames + bridge connector + taskbar strips
    const screens = findByClass(view, "agy-mm-screen");
    assert.equal(screens.length, 2);
    assert.equal(screens[0].getAttribute("data-role"), "primary");
    assert.equal(screens[1].getAttribute("data-role"), "secondary");
    assert.equal(findByClass(view, "agy-mm-bridge-link").length, 1);
    assert.equal(findByClass(view, "agy-mm-taskbar").length, 2);
    assert.equal(findByClass(view, "agy-mm-mini-pane").length, 2);
    assert.equal(findByClass(view, "agy-mm-mini-dot")[0].getAttribute("data-running"), "1");

    // 4 workflow cards with inline SVG mini-diagrams
    const modeCards = findByClass(view, "agy-mm-mode-card");
    assert.equal(modeCards.length, 4);
    assert.equal(
      modeCards.filter((c) => c.getAttribute("data-selected") === "1").length,
      1
    );
    assert.equal(
      modeCards.find((c) => c.getAttribute("data-mode") === "custom-ratio").getAttribute("data-selected"),
      "1"
    );
    assert.equal(findByClass(view, "agy-mm-mode-svg").length, 4);

    // Sliders (idle grace + split ratio + edge margin)
    const sliders = findAll(view, (el) => el.tagName === "INPUT" && el.type === "range");
    assert.equal(sliders.length, 3);
    assert.deepEqual(
      sliders.map((s) => s.getAttribute("aria-label")),
      ["Idle grace delay", "Split ratio", "Window edge margin"]
    );
    assert.deepEqual(
      findByClass(view, "agy-mm-readout-pill").map((p) => p.textContent),
      ["45s", "60% / 40%", "12px"]
    );

    // Selects populated from state.displays
    const selects = findAll(view, (el) => el.tagName === "SELECT");
    assert.equal(selects.length, 2);
    assert.equal(selects[0].children.length, 2);
    assert.equal(selects[0].children[0].textContent, "Primary QHD \u00b7 2560x1440");

    // Toggles: 1 master + 3 arrange + 5 displays = 9
    const checkboxes = findAll(view, (el) => el.tagName === "INPUT" && el.type === "checkbox");
    assert.equal(checkboxes.length, 9);

    // Live pane rows
    const paneRows = findByClass(view, "agy-mm-pane-row");
    assert.equal(paneRows.length, 2);
    assert.equal(findByClass(paneRows[0], "agy-mm-pane-status")[0].textContent, "Running");
    assert.equal(findByClass(paneRows[0], "agy-mm-pane-monitor")[0].textContent, "M1");
    assert.equal(findByClass(paneRows[1], "agy-mm-pane-status")[0].textContent, "Idle");
    assert.equal(findByClass(paneRows[1], "agy-mm-pane-monitor")[0].textContent, "M2");
    assert.equal(findByClass(paneRows[1], "agy-mm-pane-pin-badge")[0].textContent, "Pinned");
    assert.deepEqual(
      findByClass(paneRows[0], "agy-mm-chip-btn").map((b) => b.textContent),
      ["M1", "M2", "Auto"]
    );
  });
});

test("buildMultiMonitorSettingsView hides taskbar strips, split ratio slider, and shows empty pane state", () => {
  withMockDom(() => {
    const view = ui.buildMultiMonitorSettingsView({
      config: { enabled: false, workflowMode: "even-split", taskbarAware: false },
      displays: [],
      conversations: [],
    });
    assert.equal(findByClass(view, "agy-mm-taskbar").length, 0);
    const sliders = findAll(view, (el) => el.tagName === "INPUT" && el.type === "range");
    assert.equal(sliders.length, 2);
    const empty = findByClass(view, "agy-mm-empty");
    assert.equal(empty.length, 1);
    assert.match(empty[0].textContent, /No open conversations/);
  });
});

test("renderInto wires interactive workflow switching and pin actions", () => {
  withMockDom((doc) => {
    const container = doc.createElement("div");
    const changes = [];
    const actions = [];
    ui.setCallbacks({
      onChange: (patch) => changes.push(patch),
      onAction: (name, args) => actions.push({ name, args }),
    });
    ui.setStateOverride({
      config: { enabled: true, workflowMode: "active-vs-inactive" },
      displays: [{ id: "d1", bounds: { width: 1920, height: 1080 } }],
      conversations: [{ id: "c1", title: "Alpha", monitor: "primary" }],
    });

    ui.renderInto(container);
    const evenCard = findByClass(container, "agy-mm-mode-card").find(
      (c) => c.getAttribute("data-mode") === "even-split"
    );
    evenCard.click();
    assert.deepEqual(changes[0], { workflowMode: "even-split" });
    assert.equal(ui.getState().config.workflowMode, "even-split");

    const m2Btn = findByClass(container, "agy-mm-chip-btn").find((b) => b.textContent === "M2");
    m2Btn.click();
    assert.deepEqual(actions[0], { name: "pin", args: ["c1", "secondary"] });
    assert.equal(ui.getState().pins.c1, "secondary");
  });
});

test("init, applyPanesLocally, and destroy manage bridge hooks and history cleanly", () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevPopState = globalThis.PopStateEvent;
  const doc = createMockDocument();
  let stateCb = null;
  let applyCb = null;
  let assignCalls = [];
  let popstateEvents = 0;

  const location = { pathname: "/c/a", search: "?focused=a", assign: (url) => assignCalls.push(url) };
  const origPush = function (s, t, u) {
    if (u) {
      const [p, q] = String(u).split("?");
      location.pathname = p;
      location.search = q ? `?${q}` : "";
    }
  };
  const origReplace = function (s, t, u) {
    if (u) {
      const [p, q] = String(u).split("?");
      location.pathname = p;
      location.search = q ? `?${q}` : "";
    }
  };
  const history = { pushState: origPush, replaceState: origReplace };
  const winListeners = new Map();
  const win = {
    location,
    history,
    agyMultiMonitorBridge: {
      onStateChange(cb) {
        stateCb = cb;
        return () => {
          stateCb = null;
        };
      },
      onApplyPanes(cb) {
        applyCb = cb;
        return () => {
          applyCb = null;
        };
      },
      getState() {
        return Promise.resolve({
          config: { enabled: true, hideSecondarySidebar: true },
          windowRole: "secondary",
          displays: [],
        });
      },
      reportActivity() {},
      reportWindowPanes() {},
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = winListeners.get(type);
      if (!arr) return;
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(ev) {
      if (ev.type === "popstate") popstateEvents += 1;
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
  };

  globalThis.window = win;
  globalThis.document = doc;
  globalThis.PopStateEvent = class MockPopStateEvent {
    constructor(type) {
      this.type = type;
    }
  };

  try {
    ui.init();
    ui.init(); // idempotent
    assert.notEqual(history.replaceState, origReplace);
    assert.equal(typeof stateCb, "function");
    assert.equal(typeof applyCb, "function");

    stateCb({
      config: { enabled: true, hideSecondarySidebar: true },
      windowRole: "secondary",
      displays: [],
    });
    assert.equal(doc.documentElement.dataset.agyMultimonitorActive, "1");
    assert.equal(doc.documentElement.dataset.agyMultimonitorRole, "secondary");
    assert.equal(doc.documentElement.dataset.agyHideSecondarySidebar, "1");

    const applied = ui.applyPanesLocally({ ids: ["a", "b"], focusedId: "b", epoch: 2 });
    assert.equal(applied, true);
    assert.equal(location.pathname, "/c/a+b");
    assert.equal(location.search, "?focused=b");
    assert.equal(popstateEvents, 1);
    assert.equal(assignCalls.length, 0);

    // Stale epoch ignored
    assert.equal(ui.applyPanesLocally({ ids: ["c"], focusedId: "c", epoch: 1 }), false);
    assert.equal(location.pathname, "/c/a+b");

    // No-op when URL already matches
    assert.equal(ui.applyPanesLocally({ ids: ["a", "b"], focusedId: "b", epoch: 3 }), false);

    // Fallback to location.assign when replaceState does not update pathname
    const savedReplace = history.replaceState;
    history.replaceState = () => {};
    ui.destroy();
    history.replaceState = () => {};
    assert.equal(ui.applyPanesLocally({ ids: ["z"], focusedId: "z", epoch: 10 }), true);
    assert.deepEqual(assignCalls, ["/c/z?focused=z"]);
    history.replaceState = savedReplace;
  } finally {
    ui.destroy();
    assert.equal(history.pushState, origPush);
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
    if (prevPopState === undefined) delete globalThis.PopStateEvent;
    else globalThis.PopStateEvent = prevPopState;
  }
});

test("multiMonitorUi binds hot bridge via agy-mm-bridge-ready and ignores non-merge panes when disabled", async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const doc = createMockDocument();
  const winListeners = new Map();
  const location = { pathname: "/c/left+right", search: "?focused=left" };
  const history = {
    pushState: () => {},
    replaceState: (_s, _t, u) => {
      if (u) {
        const [p, q] = String(u).split("?");
        location.pathname = p;
        location.search = q ? `?${q}` : "";
      }
    },
  };
  let hotApplyCb = null;
  let hotStateCb = null;
  const win = {
    location,
    history,
    addEventListener: (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    removeEventListener: (t, fn) => {
      const list = winListeners.get(t);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent: (ev) => {
      for (const fn of winListeners.get(ev.type) || []) fn(ev);
    },
  };
  globalThis.window = win;
  globalThis.document = doc;

  try {
    ui.init();
    // Late hot-patch bridge arrives after UI init (zero restart).
    win.__agyMmHotBridge = {
      isHotBridge: true,
      getState: async () => ({ config: { enabled: false }, windowRole: "primary", displays: [] }),
      onStateChange: (cb) => { hotStateCb = cb; return () => {}; },
      onApplyPanes: (cb) => { hotApplyCb = cb; return () => {}; },
    };
    win.dispatchEvent({ type: "agy-mm-bridge-ready" });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(typeof hotStateCb, "function");
    assert.equal(typeof hotApplyCb, "function");

    // Non-merge pane rewrite while disabled must NOT tear apart split view.
    assert.equal(ui.applyPanesLocally({ ids: ["only-one"], focusedId: "only-one", epoch: 5 }), false);
    assert.equal(location.pathname, "/c/left+right");

    // Explicit enable/nav payload IS allowed even before cached config flips to enabled.
    assert.equal(
      ui.applyPanesLocally({ role: "secondary", ids: ["second"], focusedId: "second", epoch: 6, reason: "enable" }),
      true
    );
    assert.equal(location.pathname, "/c/second");

    // Merge payload IS allowed even when transitioning to disabled.
    assert.equal(ui.applyPanesLocally({ ids: ["left", "right", "third"], focusedId: "left", epoch: 7, merged: true }), true);
    assert.equal(location.pathname, "/c/left+right+third");

    // Background reconciles never yank primary off / (New Conversation).
    location.pathname = "/";
    location.search = "";
    assert.equal(
      ui.applyPanesLocally({ role: "primary", ids: ["old1"], focusedId: "old1", epoch: 8, reason: "idle-timer" }),
      false
    );
    assert.equal(
      ui.applyPanesLocally({ role: "primary", ids: ["old1"], focusedId: "old1", epoch: 9, reason: "activity" }),
      false
    );
    assert.equal(location.pathname, "/");
  } finally {
    ui.destroy();
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});

test("multiMonitorUi preserves secondary windowRole across role-less broadcasts and handles agy-mm-role", async () => {
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const doc = createMockDocument();
  const winListeners = new Map();
  let stateCb = null;
  const win = {
    __agyWindowRole: "secondary",
    __agyMmHint: { role: "secondary", enabled: true, swapMonitors: false },
    location: { pathname: "/c/b", search: "?focused=b" },
    history: { pushState: () => {}, replaceState: () => {} },
    agyMultiMonitorBridge: {
      getState: async () => ({ config: { enabled: true, hideSecondarySidebar: true }, displays: [] }),
      onStateChange: (cb) => { stateCb = cb; return () => {}; },
      onApplyPanes: () => () => {},
      reportActivity() {},
      reportWindowPanes() {},
    },
    addEventListener: (t, fn) => {
      if (!winListeners.has(t)) winListeners.set(t, []);
      winListeners.get(t).push(fn);
    },
    removeEventListener: (t, fn) => {
      const list = winListeners.get(t);
      if (!list) return;
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
    dispatchEvent: (ev) => {
      for (const fn of [...(winListeners.get(ev.type) || [])]) fn(ev);
    },
  };
  globalThis.window = win;
  globalThis.document = doc;
  try {
    ui.init();
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(ui.getState().windowRole, "secondary");
    assert.equal(doc.documentElement.dataset.agyMultimonitorRole, "secondary");

    // Role-less broadcast must NOT clobber secondary back to primary.
    stateCb({ config: { enabled: true, hideSecondarySidebar: true }, displays: [] });
    assert.equal(ui.getState().windowRole, "secondary");
    assert.equal(doc.documentElement.dataset.agyMultimonitorRole, "secondary");

    // agy-mm-role updates swapMonitors and role live.
    win.dispatchEvent({ type: "agy-mm-role", detail: { role: "primary", enabled: true, swapMonitors: true } });
    assert.equal(ui.getState().windowRole, "primary");
    assert.equal(ui.getState().swapMonitors, true);
    assert.equal(doc.documentElement.dataset.agyMultimonitorRole, "primary");
  } finally {
    ui.destroy();
    if (prevWin === undefined) delete globalThis.window;
    else globalThis.window = prevWin;
    if (prevDoc === undefined) delete globalThis.document;
    else globalThis.document = prevDoc;
  }
});
