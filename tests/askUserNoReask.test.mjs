import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const ASK_PATH = path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js");

function createFakeEnv(sharedStorage) {
  const winListeners = new Map();
  const docListeners = new Map();
  const makeEl = (tag) => ({
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    textContent: "",
    children: [],
    parentNode: null,
    style: {},
    isConnected: true,
    _attrs: new Map(),
    _ev: new Map(),
    value: "",
    type: "",
    placeholder: "",
    getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
    setAttribute(k, v) { this._attrs.set(k, String(v)); },
    appendChild(c) {
      if (c && c.parentNode) {
        const idx = c.parentNode.children.indexOf(c);
        if (idx >= 0) c.parentNode.children.splice(idx, 1);
      }
      c.parentNode = this;
      this.children.push(c);
      return c;
    },
    remove() {
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
      }
    },
    addEventListener(ev, fn) {
      if (!this._ev.has(ev)) this._ev.set(ev, []);
      this._ev.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = this._ev.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatch(ev, payload = {}) {
      for (const fn of [...(this._ev.get(ev) || [])]) {
        fn({ preventDefault() {}, stopPropagation() {}, ...payload });
      }
    },
    click() { this.dispatch("click"); },
    focus() { doc.activeElement = this; },
    getBoundingClientRect() { return { left: 100, top: 200, right: 420, bottom: 240, width: 320, height: 40 }; },
    querySelectorAll(sel) {
      const out = [];
      const match = (n) => {
        if (sel === '[data-agy-ask-user-picker="1"]') return n.getAttribute("data-agy-ask-user-picker") === "1";
        if (sel === '[data-agy-clarify-option="1"]') return n.getAttribute("data-agy-clarify-option") === "1";
        if (sel === '[data-agy-clarify-submit="1"]') return n.getAttribute("data-agy-clarify-submit") === "1";
        if (sel === '[data-agy-clarify-tooltip="1"]') return n.getAttribute("data-agy-clarify-tooltip") === "1";
        return false;
      };
      const walk = (n) => {
        for (const ch of n.children || []) {
          if (match(ch)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
  });

  const body = makeEl("body");
  const doc = {
    body,
    activeElement: null,
    createElement: (t) => makeEl(t),
    querySelector: (sel) => body.querySelector(sel),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    addEventListener(ev, fn) {
      if (!docListeners.has(ev)) docListeners.set(ev, []);
      docListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = docListeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  const win = {
    document: doc,
    localStorage: sharedStorage,
    innerWidth: 1024,
    innerHeight: 768,
    addEventListener(ev, fn) {
      if (!winListeners.has(ev)) winListeners.set(ev, []);
      winListeners.get(ev).push(fn);
    },
    removeEventListener(ev, fn) {
      const list = winListeners.get(ev);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
    dispatchRouteChange() {
      for (const fn of [...(winListeners.get("agy:route-change") || [])]) fn();
    },
  };
  win.window = win;

  const src = fs.readFileSync(ASK_PATH, "utf8");
  vm.runInNewContext(src, {
    window: win,
    document: doc,
    console,
    Map,
    Set,
    Array,
    Object,
    String,
    Number,
    Boolean,
    Promise,
    JSON,
    Date,
    Math,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  return { win, doc, body, ui: win.__agyAskUserQuestion };
}

function makeMemoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => { data.set(k, String(v)); },
    removeItem: (k) => { data.delete(k); },
  };
}

test("askUserQuestion: answered question is NOT re-asked when switching to another chat, restarting polling, and returning", async () => {
  const storage = makeMemoryStorage();
  const env1 = createFakeEnv(storage);
  let activeCid = "conv-reask-a";
  const stalePendingItem = {
    id: "auq_reask_1",
    conversationId: "conv-reask-a",
    acked: false,
    questions: [
      {
        id: "q1",
        header: "Deploy",
        question: "Which environment should receive the release?",
        options: [
          { label: "Staging", recommended: true },
          { label: "Production", recommended: false },
        ],
      },
    ],
  };

  env1.ui.startAskUserPolling({
    apiFetch: async (apiPath) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return { ok: true, pending: activeCid === "conv-reask-a" ? [stalePendingItem] : [] };
      }
      return { ok: true };
    },
    getConversationId: () => activeCid,
    intervalMs: 5000,
  });

  await new Promise((r) => setTimeout(r, 30));
  const pickers1 = env1.body.querySelectorAll('[data-agy-ask-user-picker="1"]');
  assert.equal(pickers1.length, 1, "picker should open initially for unanswered question");

  // User answers the question by clicking option 1.
  pickers1[0].querySelectorAll('[data-agy-clarify-option="1"]')[0].click();
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(env1.body.querySelectorAll('[data-agy-ask-user-picker="1"]').length, 0, "picker must close after answering");

  // User switches to a different chat and polling stops/restarts (simulating module reload / chat switch).
  activeCid = "conv-reask-b";
  env1.ui.stopAskUserPolling();

  // Simulate returning to chat A with a fresh module instance sharing localStorage, while backend still returns stale pending item.
  const env2 = createFakeEnv(storage);
  activeCid = "conv-reask-a";
  env2.ui.startAskUserPolling({
    apiFetch: async (apiPath) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return { ok: true, pending: [stalePendingItem] };
      }
      return { ok: true };
    },
    getConversationId: () => activeCid,
    intervalMs: 5000,
  });

  await new Promise((r) => setTimeout(r, 30));
  const reopened = env2.body.querySelectorAll('[data-agy-ask-user-picker="1"]');
  env2.ui.stopAskUserPolling();
  assert.equal(reopened.length, 0, "already-answered question must NOT be re-asked when returning to chat A");

  // Second genuinely unanswered question in the same chat A MUST still open and be answerable after remount.
  const unansweredItem = {
    id: "auq_reask_2",
    conversationId: "conv-reask-a",
    acked: false,
    questions: [
      {
        id: "q2",
        header: "Rollback",
        question: "Enable automatic rollback on error spike?",
        options: [
          { label: "Yes", recommended: true },
          { label: "No", recommended: false },
        ],
      },
    ],
  };
  let postedAnswers = null;
  const env3 = createFakeEnv(storage);
  activeCid = "conv-reask-a";
  env3.ui.startAskUserPolling({
    apiFetch: async (apiPath, opts) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return { ok: true, pending: [stalePendingItem, unansweredItem] };
      }
      if (apiPath === "/_agy/ask-user/answer") {
        postedAnswers = opts?.body || null;
      }
      return { ok: true };
    },
    getConversationId: () => activeCid,
    intervalMs: 5000,
  });
  await new Promise((r) => setTimeout(r, 30));
  const pickers3 = env3.body.querySelectorAll('[data-agy-ask-user-picker="1"]');
  assert.equal(pickers3.length, 1, "genuinely unanswered question must still open after remount");
  assert.equal(pickers3[0].getAttribute("data-question-request-id"), "auq_reask_2", "must skip answered auq_reask_1 and open auq_reask_2");
  pickers3[0].querySelectorAll('[data-agy-clarify-option="1"]')[1].click();
  await new Promise((r) => setTimeout(r, 20));
  assert.ok(postedAnswers && postedAnswers.id === "auq_reask_2", "unanswered question must remain answerable");
  assert.equal(postedAnswers.answers.q2.value, "No");
  env3.ui.stopAskUserPolling();

  // Cross-conversation scoping: answer recorded in conv-reask-a must NOT suppress the same id in conv-reask-b.
  const crossConvItem = {
    id: "auq_reask_1",
    conversationId: "conv-reask-b",
    acked: false,
    questions: stalePendingItem.questions,
  };
  const env4 = createFakeEnv(storage);
  activeCid = "conv-reask-b";
  env4.ui.startAskUserPolling({
    apiFetch: async (apiPath) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return { ok: true, pending: [crossConvItem] };
      }
      return { ok: true };
    },
    getConversationId: () => activeCid,
    intervalMs: 5000,
  });
  await new Promise((r) => setTimeout(r, 30));
  const pickers4 = env4.body.querySelectorAll('[data-agy-ask-user-picker="1"]');
  env4.ui.stopAskUserPolling();
  assert.equal(pickers4.length, 1, "answer in conv-reask-a must NOT suppress pending item in conv-reask-b");
});
