import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const ASK_PATH = path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js");

function createFakeDom() {
  const docListeners = new Map();
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      className: "",
      textContent: "",
      children: [],
      parentNode: null,
      style: {},
      _attrs: new Map(),
      _ev: new Map(),
      value: "",
      type: "",
      placeholder: "",
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
      setAttribute(k, v) { this._attrs.set(k, String(v)); },
      appendChild(c) {
        if (c && c.parentNode) {
          const prevIdx = c.parentNode.children.indexOf(c);
          if (prevIdx >= 0) c.parentNode.children.splice(prevIdx, 1);
        }
        c.parentNode = this;
        this.children.push(c);
        return c;
      },
      remove() {
        if (this.parentNode) {
          const i = this.parentNode.children.indexOf(this);
          if (i >= 0) this.parentNode.children.splice(i, 1);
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
        const i = list.indexOf(fn);
        if (i >= 0) list.splice(i, 1);
      },
      dispatch(ev, payload = {}) {
        let stopped = false;
        const evt = {
          preventDefault() {},
          stopPropagation() { stopped = true; },
          ...payload,
        };
        if (ev === "keydown") {
          for (const capFn of [...(docListeners.get("keydown") || [])]) {
            capFn(evt);
            if (stopped) return evt;
          }
        }
        for (const fn of [...(this._ev.get(ev) || [])]) {
          fn(evt);
          if (stopped) return evt;
        }
        return evt;
      },
      focus() { doc.activeElement = this; },
      click() { this.dispatch("click"); },
      getBoundingClientRect() { return { left: 100, top: 200, right: 420, bottom: 240, width: 320, height: 40 }; },
      querySelectorAll(sel) {
        const out = [];
        const match = (n) => {
          if (sel === '[data-agy-clarify-option="1"]') return n.getAttribute("data-agy-clarify-option") === "1";
          if (sel === '[data-agy-clarify-custom-input="1"]') return n.getAttribute("data-agy-clarify-custom-input") === "1";
          if (sel === '[data-agy-clarify-submit="1"]') return n.getAttribute("data-agy-clarify-submit") === "1";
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
    };
    return el;
  };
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
      const i = list.indexOf(fn);
      if (i >= 0) list.splice(i, 1);
    },
  };
  const win = { document: doc, innerWidth: 1024, innerHeight: 768 };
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
    Buffer,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  return { win, doc, body, ui: win.__agyAskUserQuestion };
}

test("askUserQuestion custom submit: Enter on single-question custom input submits typed text verbatim", () => {
  const { ui } = createFakeDom();
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_submit_single_1",
    conversationId: "conv-submit-1",
    questions: [
      {
        id: "q1",
        header: "Mode",
        question: "Which execution mode?",
        options: [
          { label: "Fast", recommended: true },
          { label: "Safe", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => { submitted = res; },
  });

  const input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  const submitBtn = pop.querySelector('[data-agy-clarify-submit="1"]');
  assert.equal(submitBtn.textContent, "Continue", "empty custom input button label is Continue");

  input.focus();
  input.value = "Hybrid dry-run then apply";
  input.dispatch("input");
  assert.equal(submitBtn.textContent, "Submit answer", "non-empty custom input must change final button label to Submit answer");
  input.dispatch("keydown", { key: "Enter" });

  assert.ok(submitted, "Enter on custom input must submit");
  assert.equal(submitted.answers.q1.kind, "custom");
  assert.equal(submitted.answers.q1.value, "Hybrid dry-run then apply");
});

test("askUserQuestion custom submit: clicking a preset option while custom text is typed does NOT silently overwrite the custom answer", () => {
  const { ui } = createFakeDom();
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_submit_guard_single",
    conversationId: "conv-submit-guard-1",
    questions: [
      {
        id: "q1",
        header: "Strategy",
        question: "Which strategy?",
        options: [
          { label: "Fast", recommended: true },
          { label: "Safe", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => { submitted = res; },
  });

  const input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  const opts = pop.querySelectorAll('[data-agy-clarify-option="1"]');
  input.focus();
  input.value = "Keep my custom strategy";
  input.dispatch("input");

  // Clicking a preset option while custom text is typed must NOT overwrite custom text or auto-submit the preset.
  opts[1].click();
  assert.equal(submitted, null, "clicking preset option must not silently discard custom text and auto-submit preset");
  assert.equal(input.value, "Keep my custom strategy", "custom input value must remain intact");

  // Submitting via Enter sends the preserved custom answer.
  input.dispatch("keydown", { key: "Enter" });
  assert.ok(submitted);
  assert.equal(submitted.answers.q1.kind, "custom");
  assert.equal(submitted.answers.q1.value, "Keep my custom strategy");
});

test("askUserQuestion custom submit: Enter on Q1 preserves Q1 custom answer across advance to Q2 and submits it", () => {
  const { ui } = createFakeDom();
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_submit_multi_1",
    conversationId: "conv-submit-2",
    questions: [
      {
        id: "q1",
        header: "First",
        question: "First choice?",
        options: [
          { label: "Alpha", recommended: true },
          { label: "Beta", recommended: false },
        ],
      },
      {
        id: "q2",
        header: "Second",
        question: "Second choice?",
        options: [
          { label: "Gamma", recommended: true },
          { label: "Delta", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => { submitted = res; },
  });

  const q1Input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  const q1Btn = pop.querySelector('[data-agy-clarify-submit="1"]');
  assert.equal(q1Btn.textContent, "Next", "non-final question button label is Next");

  q1Input.focus();
  q1Input.value = "Custom Q1 value";
  q1Input.dispatch("input");
  q1Input.dispatch("keydown", { key: "Enter" });

  assert.equal(submitted, null, "multi-question Q1 Enter advances instead of closing early");
  const q2Input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  q2Input.focus();
  q2Input.dispatch("keydown", { key: "Enter" });

  assert.ok(submitted, "Q2 Enter must submit both answers");
  assert.equal(submitted.answers.q1.kind, "custom");
  assert.equal(submitted.answers.q1.value, "Custom Q1 value", "Q1 custom text must not be lost after advancing");
  assert.equal(submitted.answers.q2.kind, "preset");
  assert.equal(submitted.answers.q2.value, "Gamma");
});

test("askUserQuestion diagnostics helper: never throws and builds resume payload shape cleanly", () => {
  const { ui } = createFakeDom();
  assert.doesNotThrow(() => {
    ui.appendAskUserDiagnostic("test_event", { id: "auq_diag_1", skipped: false });
  });
  const resumed = ui.buildResumedGeminiRequest(
    { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
    {
      id: "call_diag_1",
      name: "ask_user_question",
      args: { questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }] },
    },
    { skipped: false, answers: [{ id: "q1", header: "H", question: "Q?", kind: "custom", answer: "My custom answer" }], summary: "[Clarifications]\n- H: My custom answer" }
  );
  const fr = resumed.contents[resumed.contents.length - 1].parts[0].functionResponse;
  assert.equal(fr.response.answers[0].kind, "custom");
  assert.equal(fr.response.answers[0].answer, "My custom answer");
});
