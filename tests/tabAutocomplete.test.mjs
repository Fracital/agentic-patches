import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { sanitizeTabCompletion } = require("../patches/antigravity/accountProxy.js");
const {
  createTabAutocomplete,
  computeNextWordChunk,
  reconcileTypedPrefix,
} = require("../patches/antigravity/tabAutocomplete.js");

function createFakeEnv({ popupVisible = false } = {}) {
  const listeners = new Map();
  const timers = [];
  let nextTimerId = 1;
  let popup = popupVisible;

  class FakeEl {
    constructor(tag = "div") {
      this.tagName = tag.toUpperCase();
      this.className = "";
      this.id = "";
      this.textContent = "";
      this.value = "";
      this.selectionStart = 0;
      this.selectionEnd = 0;
      this.style = {};
      this.attrs = {};
      this.children = [];
      this.isConnected = true;
      this.dispatched = [];
    }
    setAttribute(k, v) {
      this.attrs[k] = String(v);
    }
    appendChild(child) {
      this.children.push(child);
      return child;
    }
    querySelector(sel) {
      if (sel === ".agy-tab-ghost-text") return this.children.find((c) => c.className === "agy-tab-ghost-text") || null;
      if (sel === ".agy-tab-ghost-badge") return this.children.find((c) => c.className === "agy-tab-ghost-badge") || null;
      return null;
    }
    matches(sel) {
      if (this.tagName === "TEXTAREA" && sel.includes("textarea")) return true;
      return false;
    }
    closest() {
      return null;
    }
    getBoundingClientRect() {
      return { top: 100, left: 20, right: 500, width: 480, height: 80 };
    }
    setSelectionRange(s, e) {
      this.selectionStart = s;
      this.selectionEnd = e;
    }
    dispatchEvent(ev) {
      this.dispatched.push(ev);
    }
    remove() {
      this.isConnected = false;
    }
  }

  const byId = new Map();
  const body = new FakeEl("body");
  const origAppend = body.appendChild.bind(body);
  body.appendChild = (child) => {
    if (child.id) byId.set(child.id, child);
    return origAppend(child);
  };

  const doc = {
    body,
    createElement: (tag) => new FakeEl(tag),
    getElementById: (id) => byId.get(id) || null,
    querySelectorAll(sel) {
      if (sel.includes("listbox") && popup) {
        return [{ hidden: false, getBoundingClientRect: () => ({ width: 120, height: 80 }) }];
      }
      return [];
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = listeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };

  class FakeEvent {
    constructor(type, init = {}) {
      this.type = type;
      this.init = init;
    }
  }

  const win = {
    HTMLTextAreaElement: { prototype: {} },
    HTMLInputElement: { prototype: {} },
    InputEvent: FakeEvent,
    Event: FakeEvent,
    getComputedStyle: () => ({ fontFamily: "sans-serif", fontSize: "14px", lineHeight: "20px" }),
  };

  const emit = (type, ev) => {
    for (const fn of listeners.get(type) || []) fn(ev);
  };

  const setTimeoutFn = (fn, ms) => {
    const id = nextTimerId++;
    timers.push({ id, fn, ms, cleared: false });
    return id;
  };
  const clearTimeoutFn = (id) => {
    const t = timers.find((x) => x.id === id);
    if (t) t.cleared = true;
  };
  const flushTimers = async () => {
    for (const t of timers.splice(0)) {
      if (!t.cleared) t.fn();
    }
    await new Promise((r) => setImmediate(r));
    await new Promise((r) => setImmediate(r));
  };

  const composer = new FakeEl("textarea");
  return {
    doc,
    win,
    composer,
    emit,
    setTimeoutFn,
    clearTimeoutFn,
    flushTimers,
    setPopupVisible: (v) => {
      popup = v;
    },
  };
}

test("sanitizeTabCompletion trims fences, quotes, prefix overlap, leading mid-line newlines, and caps length", () => {
  assert.equal(sanitizeTabCompletion("Can you fix the ", "```txt\nlogin bug in auth.js\n```"), "login bug in auth.js");
  assert.equal(sanitizeTabCompletion("Hello ", '"world today"'), "world today");
  assert.equal(sanitizeTabCompletion("fix the login ", "login button alignment"), "button alignment");
  assert.equal(sanitizeTabCompletion("hello world", "\n\nplease"), "please");
  assert.equal(sanitizeTabCompletion("hello ", "   friend"), "friend");
  assert.equal(sanitizeTabCompletion("test ", "a".repeat(400)).length, 240);
});

test("computeNextWordChunk and reconcileTypedPrefix handle word acceptance and type-through", () => {
  assert.equal(computeNextWordChunk("hello world again"), "hello");
  assert.equal(computeNextWordChunk(" world again"), " world");
  assert.equal(computeNextWordChunk(""), "");

  assert.equal(reconcileTypedPrefix("fix ", "fix the ", "the login bug"), "login bug");
  assert.equal(reconcileTypedPrefix("fix ", "fix xyz", "the login bug"), null);
  assert.equal(reconcileTypedPrefix("fix ", "fix the login bug", "the login bug"), "");
});

test("tabAutocomplete debounces, caches, cancels via AbortController, accepts Tab/Alt+Right, escapes, and yields to popups", async () => {
  const env = createFakeEnv();
  const requests = [];
  let abortedCount = 0;

  const ac = createTabAutocomplete({
    document: env.doc,
    window: env.win,
    debounceMs: 50,
    setTimeout: env.setTimeoutFn,
    clearTimeout: env.clearTimeoutFn,
    requestCompletion: async (payload, signal) => {
      requests.push(payload.prefix);
      if (signal) {
        signal.addEventListener?.("abort", () => {
          abortedCount += 1;
        });
      }
      if (payload.prefix === "help me ") {
        return new Promise((resolve) => {
          if (signal) signal.addEventListener("abort", () => resolve({ suggestion: "" }));
        });
      }
      return { suggestion: "debug the failing unit test" };
    },
  });

  // First input triggers debounced request; rapid second input replaces it.
  env.composer.value = "help me ";
  env.composer.selectionStart = env.composer.selectionEnd = env.composer.value.length;
  env.emit("input", { target: env.composer });
  await env.flushTimers();
  assert.deepEqual(requests, ["help me "]);

  env.composer.value = "please help ";
  env.composer.selectionStart = env.composer.selectionEnd = env.composer.value.length;
  env.emit("input", { target: env.composer });
  await env.flushTimers();
  assert.equal(abortedCount, 1);
  assert.deepEqual(requests, ["help me ", "please help "]);
  assert.equal(ac.getState().suggestion, "debug the failing unit test");

  // Type-through trims matching prefix without re-fetching.
  env.composer.value = "please help debug ";
  env.composer.selectionStart = env.composer.selectionEnd = env.composer.value.length;
  env.emit("input", { target: env.composer });
  assert.equal(ac.getState().suggestion, "the failing unit test");
  assert.equal(requests.length, 2);

  // Alt+ArrowRight accepts next word chunk.
  let prevented = false;
  env.emit("keydown", {
    target: env.composer,
    key: "ArrowRight",
    altKey: true,
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {},
  });
  assert.equal(prevented, true);
  assert.equal(env.composer.value, "please help debug the");
  assert.equal(ac.getState().suggestion, " failing unit test");

  // Tab accepts the remaining suggestion.
  prevented = false;
  env.emit("keydown", {
    target: env.composer,
    key: "Tab",
    preventDefault: () => {
      prevented = true;
    },
    stopPropagation: () => {},
  });
  assert.equal(prevented, true);
  assert.equal(env.composer.value, "please help debug the failing unit test");
  assert.equal(ac.getState().active, false);

  // Cache hit avoids duplicate request for the same prefix.
  env.composer.value = "please help ";
  env.composer.selectionStart = env.composer.selectionEnd = env.composer.value.length;
  env.emit("input", { target: env.composer });
  await env.flushTimers();
  assert.equal(requests.length, 2);
  assert.equal(ac.getState().suggestion, "debug the failing unit test");

  // Escape dismisses active suggestion.
  env.emit("keydown", {
    target: env.composer,
    key: "Escape",
    preventDefault: () => {},
  });
  assert.equal(ac.getState().active, false);

  // Popup visible suppresses requests and suggestion display.
  env.setPopupVisible(true);
  env.composer.value = "another prompt ";
  env.composer.selectionStart = env.composer.selectionEnd = env.composer.value.length;
  env.emit("input", { target: env.composer });
  await env.flushTimers();
  assert.equal(requests.length, 2);
  assert.equal(ac.getState().active, false);

  ac.destroy();
});
