import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const require = createRequire(import.meta.url);
const {
  createDomBus,
  IGNORE_SELECTOR,
  ROUTE_CHANGE_EVENT,
  FRAME_BUDGET_MS,
} = require(path.join(ROOT, "patches", "antigravity", "domBus.js"));

function makeFakeRaf() {
  let nextId = 1;
  const callbacks = new Map();
  return {
    requestAnimationFrame(cb) {
      const id = nextId++;
      callbacks.set(id, cb);
      return id;
    },
    cancelAnimationFrame(id) {
      callbacks.delete(id);
    },
    pendingCount() {
      return callbacks.size;
    },
    flushFrame() {
      const entries = Array.from(callbacks.entries());
      callbacks.clear();
      for (const [, cb] of entries) cb();
    },
  };
}

function makeFakeMO() {
  const instances = [];
  class FakeMutationObserver {
    constructor(cb) {
      this.cb = cb;
      this.target = null;
      this.options = null;
      this.disconnected = false;
      instances.push(this);
    }
    observe(target, options) {
      this.target = target;
      this.options = options;
    }
    disconnect() {
      this.disconnected = true;
    }
    emit(mutations) {
      if (!this.disconnected) this.cb(mutations);
    }
  }
  return { FakeMutationObserver, instances };
}

function makeFakeNode({ nodeType = 1, nodeValue = "", closestMatch = () => false, parentElement = null } = {}) {
  return {
    nodeType,
    nodeValue,
    parentElement,
    closest(selector) {
      return closestMatch(selector) ? this : null;
    },
    querySelectorAll() {
      throw new Error("querySelectorAll must not be called by domBus");
    },
  };
}

function makeFakeWindow() {
  const listeners = new Map();
  const dispatched = [];
  return {
    listeners,
    dispatched,
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, new Set());
      listeners.get(type).add(fn);
    },
    removeEventListener(type, fn) {
      listeners.get(type)?.delete(fn);
    },
    dispatchEvent(ev) {
      dispatched.push(ev);
      const set = listeners.get(ev.type);
      if (set) {
        for (const fn of Array.from(set)) fn(ev);
      }
      return true;
    },
  };
}

test("domBus enforces <=12ms rAF frame budget and defers overflow tasks to next frame", () => {
  assert.equal(FRAME_BUDGET_MS, 12);
  let clock = 0;
  const raf = makeFakeRaf();
  const bus = createDomBus({
    window: makeFakeWindow(),
    document: { hidden: false, documentElement: makeFakeNode(), body: makeFakeNode() },
    MutationObserver: makeFakeMO().FakeMutationObserver,
    requestAnimationFrame: (cb) => raf.requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => raf.cancelAnimationFrame(id),
    now: () => clock,
  });

  const executed = [];
  for (let i = 0; i < 5; i += 1) {
    bus.enqueue(() => {
      executed.push(i);
      clock += 6;
    });
  }

  assert.equal(raf.pendingCount(), 1);
  raf.flushFrame();
  assert.deepEqual(executed, [0, 1]);
  assert.equal(bus.stats().pending, 3);
  assert.equal(raf.pendingCount(), 1);

  raf.flushFrame();
  assert.deepEqual(executed, [0, 1, 2, 3]);
  assert.equal(bus.stats().pending, 1);

  raf.flushFrame();
  assert.deepEqual(executed, [0, 1, 2, 3, 4]);
  assert.equal(bus.stats().pending, 0);
  assert.equal(raf.pendingCount(), 0);
  bus.destroy();
});

test("domBus falls back to setTimeout when requestAnimationFrame is unavailable", () => {
  const timers = [];
  const bus = createDomBus({
    window: makeFakeWindow(),
    document: { hidden: false, documentElement: makeFakeNode(), body: makeFakeNode() },
    MutationObserver: makeFakeMO().FakeMutationObserver,
    requestAnimationFrame: null,
    cancelAnimationFrame: null,
    setTimeout: (fn, ms) => {
      timers.push({ fn, ms });
      return timers.length;
    },
    clearTimeout: () => {},
  });

  let called = 0;
  bus.enqueue(() => { called += 1; });
  assert.equal(timers.length, 1);
  assert.equal(called, 0);
  timers[0].fn();
  assert.equal(called, 1);
  bus.destroy();
});

test("domBus filters shared ignore selectors and passes only addedNodes to childList subscribers", () => {
  assert.equal(IGNORE_SELECTOR, "#agy-browser-tabstrip, #agy-account-menu, #agy-fx-bg-host");
  const raf = makeFakeRaf();
  const mo = makeFakeMO();
  const doc = { hidden: false, documentElement: makeFakeNode(), body: makeFakeNode(), querySelectorAll() { throw new Error("must not call document.querySelectorAll"); } };
  const bus = createDomBus({
    window: makeFakeWindow(),
    document: doc,
    MutationObserver: mo.FakeMutationObserver,
    requestAnimationFrame: (cb) => raf.requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => raf.cancelAnimationFrame(id),
  });

  const received = [];
  const unsub = bus.subscribeChildList(
    (nodes) => received.push(nodes),
    { ignoreSelector: ".prose, .markdown" }
  );

  const ignoredTabstrip = makeFakeNode({
    closestMatch: (sel) => sel.includes("#agy-browser-tabstrip"),
  });
  const ignoredMenu = makeFakeNode({
    closestMatch: (sel) => sel.includes("#agy-account-menu"),
  });
  const ignoredFx = makeFakeNode({
    closestMatch: (sel) => sel.includes("#agy-fx-bg-host"),
  });
  const ignoredProse = makeFakeNode({
    closestMatch: (sel) => sel.includes(".prose"),
  });
  const validNode = makeFakeNode({ nodeValue: "ok" });
  const removedNode = makeFakeNode({ nodeValue: "removed" });

  assert.equal(mo.instances.length, 1);
  mo.instances[0].emit([
    {
      type: "childList",
      target: doc.body,
      addedNodes: [ignoredTabstrip, ignoredMenu, ignoredFx, ignoredProse, validNode],
      removedNodes: [removedNode],
    },
  ]);

  assert.equal(received.length, 0, "subscriber runs inside budgeted rAF frame");
  raf.flushFrame();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [validNode]);

  unsub();
  assert.equal(mo.instances[0].disconnected, true);
  bus.destroy();
});

test("domBus batches and deduplicates characterData nodes with optional filter", () => {
  const raf = makeFakeRaf();
  const mo = makeFakeMO();
  const doc = { hidden: false, documentElement: makeFakeNode(), body: makeFakeNode() };
  const bus = createDomBus({
    window: makeFakeWindow(),
    document: doc,
    MutationObserver: mo.FakeMutationObserver,
    requestAnimationFrame: (cb) => raf.requestAnimationFrame(cb),
    cancelAnimationFrame: (id) => raf.cancelAnimationFrame(id),
  });

  const received = [];
  const unsub = bus.subscribeCharacterData(
    (nodes) => received.push(nodes),
    { filter: (node) => String(node.nodeValue || "").includes("[sticker:") }
  );

  const stickerText = makeFakeNode({ nodeType: 3, nodeValue: "hi [sticker:2]" });
  const plainText = makeFakeNode({ nodeType: 3, nodeValue: "plain text" });
  const ignoredParent = makeFakeNode({
    nodeType: 1,
    closestMatch: (sel) => sel.includes("#agy-account-menu"),
  });
  const ignoredStickerText = makeFakeNode({
    nodeType: 3,
    nodeValue: "[sticker:2]",
    parentElement: ignoredParent,
  });

  mo.instances[0].emit([
    { type: "characterData", target: stickerText },
    { type: "characterData", target: stickerText },
    { type: "characterData", target: plainText },
    { type: "characterData", target: ignoredStickerText },
  ]);

  assert.equal(received.length, 0);
  raf.flushFrame();
  assert.equal(received.length, 1);
  assert.deepEqual(received[0], [stickerText]);

  unsub();
  bus.destroy();
});

test("domBus emits and unsubscribes agy:route-change events", () => {
  assert.equal(ROUTE_CHANGE_EVENT, "agy:route-change");
  const win = makeFakeWindow();
  const bus = createDomBus({
    window: win,
    document: { hidden: false, documentElement: makeFakeNode(), body: makeFakeNode() },
    MutationObserver: makeFakeMO().FakeMutationObserver,
  });

  const seen = [];
  const unsub = bus.onRouteChange((ev) => seen.push(ev));
  bus.emitRouteChange({ pathname: "/c/abc", source: "tabStrip:selectTab" });
  assert.equal(seen.length, 1);
  assert.equal(seen[0].type, "agy:route-change");
  assert.equal(seen[0].detail.pathname, "/c/abc");

  unsub();
  bus.emitRouteChange({ pathname: "/c/def" });
  assert.equal(seen.length, 1);
  bus.destroy();
});

test("live.js and tabStrip.js wire observers through __agyDomBus and use agy:route-change", () => {
  const liveSrc = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "live.js"), "utf8");
  const tabSrc = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "tabStrip.js"), "utf8");

  assert.ok(liveSrc.includes("window.__agyDomBus"));
  assert.ok(liveSrc.includes("agyDomBus.subscribeCharacterData("));
  assert.ok(liveSrc.includes("agyDomBus.subscribeChildList("));
  assert.ok(liveSrc.includes('root.querySelectorAll("img")'));
  assert.ok(!liveSrc.includes('root.querySelectorAll("img:not([data-agy-sticker=\'1\'])")'));

  assert.ok(tabSrc.includes('const ROUTE_CHANGE_EVENT = "agy:route-change"'));
  assert.ok(tabSrc.includes("window.__agyDomBus"));
  assert.ok(tabSrc.includes("window.addEventListener(ROUTE_CHANGE_EVENT, onLocationChange)"));
  assert.ok(tabSrc.includes("window.removeEventListener(ROUTE_CHANGE_EVENT, onLocationChange)"));
  assert.ok(!tabSrc.includes('new PopStateEvent("popstate")'));
});
