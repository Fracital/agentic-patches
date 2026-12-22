import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const repoRoot = path.resolve(import.meta.dirname, "..");
const customPatchesSrc = fs.readFileSync(path.join(repoRoot, "patches/antigravity/customPatches.js"), "utf8");
const liveJsSrc = fs.readFileSync(path.join(repoRoot, "patches/antigravity/live.js"), "utf8");

function extractFunction(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start !== -1, `Could not find function ${name}`);
  let braceDepth = 0;
  let started = false;
  for (let i = start; i < source.length; i += 1) {
    const ch = source[i];
    if (ch === "{") {
      braceDepth += 1;
      started = true;
    } else if (ch === "}") {
      braceDepth -= 1;
      if (started && braceDepth === 0) {
        return source.slice(start, i + 1);
      }
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

function makeFakeDom() {
  class FakeElement {
    constructor(tagName = "div") {
      this.tagName = tagName.toUpperCase();
      this.className = "";
      this.classList = {
        contains: (cls) => this.className.split(/\s+/).includes(cls),
      };
      this.style = {};
      this.children = [];
      this.attributes = new Map();
      this.parentElement = null;
      this.textContent = "";
      this.value = "";
      this.isConnected = true;
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      this.isConnected = false;
      if (this.parentElement) {
        this.parentElement.children = this.parentElement.children.filter((c) => c !== this);
        this.parentElement = null;
      }
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.get(k) ?? null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
    }
    matches(sel) {
      return sel.includes("textarea") && this.tagName === "TEXTAREA";
    }
    closest(sel) {
      if (sel.includes("textarea") && this.tagName === "TEXTAREA") return this;
      return null;
    }
    querySelectorAll() {
      return [];
    }
    getBoundingClientRect() {
      return { left: 100, top: 400, width: 400, height: 60 };
    }
    dispatchEvent() {}
  }

  const body = new FakeElement("body");
  const composer = new FakeElement("textarea");
  body.appendChild(composer);

  const listeners = new Map();
  const document = {
    body,
    querySelectorAll: (sel) => (sel.includes("textarea") ? [composer] : []),
    createElement: (tag) => new FakeElement(tag),
    contains: (el) => Boolean(el && el.isConnected),
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener: () => {},
  };

  const window = {
    innerWidth: 1280,
    location: { pathname: "/conv/11111111-1111-1111-1111-111111111111", hash: "", search: "" },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => {},
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail;
      }
    },
  };

  const timers = [];
  const context = {
    window,
    document,
    HTMLElement: FakeElement,
    HTMLTextAreaElement: FakeElement,
    HTMLInputElement: FakeElement,
    Element: FakeElement,
    Event: class Event {
      constructor(type, init) {
        this.type = type;
        this.bubbles = Boolean(init?.bubbles);
      }
    },
    MENU_ID: "agy-menu",
    ACCOUNTS_VIEW_ID: "agy-accounts",
    SETUP_BACKDROP_ID: "agy-setup",
    requestAnimationFrame: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    cancelAnimationFrame: () => {},
    setTimeout: (fn) => {
      timers.push(fn);
      return timers.length;
    },
    clearTimeout: () => {},
    Date,
    Map,
    Set,
    WeakMap,
    WeakSet,
    Promise,
    Object,
    Array,
    String,
    Boolean,
    Number,
    Math,
  };

  return { context, body, composer, window, document, listeners };
}

test("customPatches.js drops self-echoed draft events in remote client.onEvent", () => {
  const idx = customPatchesSrc.indexOf('} else if (evt.type === "draft") {');
  assert.ok(idx !== -1, "Could not find remote client draft handler in customPatches.js");
  const branchEnd = customPatchesSrc.indexOf('} else if (evt.type === "debug-error") {', idx);
  assert.ok(branchEnd !== -1, "Could not find end of remote client draft handler");
  const body = customPatchesSrc.slice(customPatchesSrc.indexOf("{", idx) + 1, branchEnd);
  assert.match(
    body,
    /evt\.data\.clientId\s*===\s*localClientId/,
    "remote client.onEvent draft handler must filter evt.data.clientId === localClientId"
  );

  // Execute the exact extracted branch body for both self and peer events.
  const sent = [];
  const handler = new Function(
    "evt",
    "localClientId",
    "hostId",
    "sendToLiveRemoteWindows",
    `if (evt.type === "draft") {\n${body}\n}`
  );
  handler(
    { type: "draft", data: { clientId: "host-123-abc", clientLabel: "host", text: "hi", typing: true } },
    "host-123-abc",
    "devbox",
    (hostId, ch, payload) => sent.push({ hostId, ch, payload })
  );
  assert.equal(sent.length, 0, "self-echoed draft must not be sent to remote windows");

  handler(
    { type: "draft", data: { clientId: "laptop-456-def", clientLabel: "laptop", text: "yo", typing: true } },
    "host-123-abc",
    "devbox",
    (hostId, ch, payload) => sent.push({ hostId, ch, payload })
  );
  assert.equal(sent.length, 1, "peer draft must still be forwarded");
  assert.equal(sent[0].payload.clientId, "laptop-456-def");
});

test("live.js initRemoteCollabSync queues drafts until getState resolves and suppresses self typing pill", async () => {
  const { context, body, window } = makeFakeDom();
  let resolveState;
  let onEventCb;
  window.agyRemoteSyncBridge = {
    getState: () =>
      new Promise((resolve) => {
        resolveState = resolve;
      }),
    onEvent: (cb) => {
      onEventCb = cb;
      return () => {};
    },
    updateDraft: async () => ({ ok: true, draft: { clientId: "host-123-abc" } }),
  };

  const fnSrc = extractFunction(liveJsSrc, "initRemoteCollabSync");
  vm.createContext(context);
  vm.runInContext(`${fnSrc}; initRemoteCollabSync();`, context);

  // Echoed draft arrives before getState() resolves.
  onEventCb({
    type: "draft",
    conversationId: "11111111-1111-1111-1111-111111111111",
    clientId: "host-123-abc",
    clientLabel: "host",
    text: "hello",
    typing: true,
  });

  // Peer draft also arrives before getState() resolves.
  onEventCb({
    type: "draft",
    conversationId: "11111111-1111-1111-1111-111111111111",
    clientId: "laptop-999-xyz",
    clientLabel: "laptop",
    text: "hey",
    typing: true,
  });

  const pillsBefore = body.children.filter((c) => c.className === "agy-collab-typing-pill");
  assert.equal(pillsBefore.length, 0, "no typing pill should appear while getState() is still resolving");

  resolveState({ clientId: "host-123-abc", drafts: {} });
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const pillsAfter = body.children.filter((c) => c.className === "agy-collab-typing-pill");
  assert.equal(pillsAfter.length, 1, "only peer typing pill should render after identity resolves");
  const label = pillsAfter[0].children.find((c) => c.className === "agy-collab-typing-label");
  assert.equal(label.textContent, "laptop is typing...");
});

test("live.js initRemoteCollabSync removes any self pill once updateDraft returns clientId after getState failure", async () => {
  const { context, body, composer, window, listeners } = makeFakeDom();
  let onEventCb;
  let resolveUpdateDraft;
  window.agyRemoteSyncBridge = {
    getState: async () => {
      throw new Error("transient hub timeout");
    },
    onEvent: (cb) => {
      onEventCb = cb;
      return () => {};
    },
    updateDraft: () =>
      new Promise((resolve) => {
        resolveUpdateDraft = resolve;
      }),
  };

  // Run only short debounce timers synchronously; keep fade timers inert.
  let fakeNow = Date.now();
  context.Date = Object.assign(function (...args) {
    return new Date(...args);
  }, { now: () => fakeNow });
  context.setTimeout = (fn, ms) => {
    if (ms === 15) fn();
    return 1;
  };

  const fnSrc = extractFunction(liveJsSrc, "initRemoteCollabSync");
  vm.createContext(context);
  vm.runInContext(`${fnSrc}; initRemoteCollabSync();`, context);

  // Wait for rejected getState() to settle.
  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  // Self-echo slips in while getState() failed.
  onEventCb({
    type: "draft",
    conversationId: "11111111-1111-1111-1111-111111111111",
    clientId: "host-123-abc",
    clientLabel: "host",
    text: "a",
    typing: true,
  });

  // Self pill appeared while identity was unknown.
  const pillsBefore = body.children.filter((c) => c.className === "agy-collab-typing-pill");
  assert.equal(pillsBefore.length, 1);

  // Advance past applyComposerText's echo-suppression window, then trigger local input.
  fakeNow += 1000;
  composer.value = "ab";
  const inputHandlers = listeners.get("input") || [];
  assert.ok(inputHandlers.length > 0);
  inputHandlers[0]({ target: composer });
  assert.equal(typeof resolveUpdateDraft, "function", "updateDraft should have been called on local input");
  resolveUpdateDraft({ ok: true, draft: { clientId: "host-123-abc" } });

  await new Promise((r) => setTimeout(r, 0));
  await new Promise((r) => setTimeout(r, 0));

  const pills = body.children.filter((c) => c.className === "agy-collab-typing-pill");
  assert.equal(pills.length, 0, "self pill must be removed once updateDraft returns self clientId");
});
