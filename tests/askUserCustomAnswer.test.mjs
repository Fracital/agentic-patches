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
      getAttribute(k) {
        return this._attrs.has(k) ? this._attrs.get(k) : null;
      },
      setAttribute(k, v) {
        this._attrs.set(k, String(v));
      },
      removeAttribute(k) {
        this._attrs.delete(k);
      },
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
        // Simulate capture phase on document before target phase on element.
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
      getBoundingClientRect() {
        return { left: 100, top: 200, right: 420, bottom: 240, width: 320, height: 40 };
      },
      focus() {
        doc.activeElement = this;
      },
      click() {
        this.dispatch("click");
      },
      querySelectorAll(sel) {
        const out = [];
        const match = (n) => {
          if (sel === '[data-agy-clarify-option="1"]') return n.getAttribute("data-agy-clarify-option") === "1";
          if (sel === '[data-agy-clarify-custom-input="1"]') return n.getAttribute("data-agy-clarify-custom-input") === "1";
          if (sel === '[data-agy-clarify-submit="1"]') return n.getAttribute("data-agy-clarify-submit") === "1";
          if (sel === '[data-agy-clarify-skip="1"]') return n.getAttribute("data-agy-clarify-skip") === "1";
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
      querySelector(sel) {
        return this.querySelectorAll(sel)[0] || null;
      },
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
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
  });

  return { win, doc, body, ui: win.__agyAskUserQuestion };
}

test("askUserQuestion custom answer: typing does NOT auto-submit; Enter submits custom text with kind=custom", () => {
  const { body, ui } = createFakeDom();
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_custom_enter_1",
    conversationId: "conv-custom-1",
    questions: [
      {
        id: "q1",
        header: "Database",
        question: "Which database should we use?",
        options: [
          { label: "SQLite", recommended: true },
          { label: "Postgres", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => {
      submitted = res;
    },
  });

  const input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  assert.ok(input, "custom free-text input must exist");
  input.focus();
  input.value = "DuckDB embedded with Parquet exports";
  input.dispatch("input");

  // Typing alone must NOT auto-submit (custom is excluded from auto-continue).
  assert.equal(submitted, null, "typing into custom input must NOT auto-submit");
  assert.equal(body.children.length >= 1, true, "picker must remain open while typing");

  // Pressing Enter submits the custom text.
  input.dispatch("keydown", { key: "Enter" });
  assert.ok(submitted, "Enter in custom input must submit");
  assert.equal(submitted.skipped, false);
  assert.equal(submitted.answers.q1.kind, "custom");
  assert.equal(submitted.answers.q1.value, "DuckDB embedded with Parquet exports");
  assert.equal(submitted.formatted.answers[0].kind, "custom");
  assert.equal(submitted.formatted.answers[0].answer, "DuckDB embedded with Parquet exports");
});

test("askUserQuestion custom answer: clicking Continue submits custom text and preserves it through submitAnswer + buildResumedGeminiRequest", () => {
  const { ui } = createFakeDom();
  let submitted = null;
  const questions = [
    {
      id: "q1",
      header: "Runtime",
      question: "Which runtime target?",
      options: [
        { label: "Node 22", recommended: true },
        { label: "Bun", recommended: false },
      ],
    },
  ];
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_custom_btn_1",
    conversationId: "conv-custom-2",
    questions,
    onSubmit: (res) => {
      submitted = res;
    },
  });

  const input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  const submitBtn = pop.querySelector('[data-agy-clarify-submit="1"]');
  assert.ok(input && submitBtn, "custom input and Continue button must exist");

  input.focus();
  input.value = "Deno 2 with npm compat disabled";
  input.dispatch("input");
  assert.equal(submitted, null, "custom answer must wait for explicit submit");

  submitBtn.click();
  assert.ok(submitted, "clicking Continue must submit custom answer");
  assert.equal(submitted.answers.q1.kind, "custom");
  assert.equal(submitted.answers.q1.value, "Deno 2 with npm compat disabled");

  // Downstream resume payload must carry the custom answer text intact.
  const state = ui.createQuestionState();
  const pending = state.createPending({ conversationId: "conv-custom-2", questions });
  const res = state.submitAnswer({ id: pending.id, answers: submitted.answers, skipped: false });
  assert.equal(res.ok, true);
  assert.equal(res.result.skipped, false);
  assert.equal(res.result.answers[0].kind, "custom");
  assert.equal(res.result.answers[0].answer, "Deno 2 with npm compat disabled");
  assert.ok(res.result.summary.includes("Deno 2 with npm compat disabled"));

  const resumed = ui.buildResumedGeminiRequest(
    { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    { id: "call_1", name: "ask_user_question", args: { questions } },
    res.result
  );
  const frPart = resumed.contents[resumed.contents.length - 1].parts[0].functionResponse;
  assert.equal(frPart.response.answers[0].kind, "custom");
  assert.equal(frPart.response.answers[0].answer, "Deno 2 with npm compat disabled");
  assert.ok(frPart.response.visibleTranscript.answerBlock.includes("(custom)"));
});

test("askUserQuestion custom answer: multi-question flow advances on Q1 Enter and submits both custom answers on Q2 Continue", () => {
  const { ui } = createFakeDom();
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_custom_multi_1",
    conversationId: "conv-custom-3",
    questions: [
      {
        id: "q1",
        header: "Auth",
        question: "Which auth mechanism?",
        options: [
          { label: "JWT", recommended: true },
          { label: "Session Cookie", recommended: false },
        ],
      },
      {
        id: "q2",
        header: "Cache",
        question: "Which cache layer?",
        options: [
          { label: "Redis", recommended: true },
          { label: "In-memory", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => {
      submitted = res;
    },
  });

  const q1Input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  q1Input.focus();
  q1Input.value = "mTLS client certs";
  q1Input.dispatch("input");
  q1Input.dispatch("keydown", { key: "Enter" });
  assert.equal(submitted, null, "Q1 Enter must advance to Q2, not submit early");

  const q2Input = pop.querySelector('[data-agy-clarify-custom-input="1"]');
  q2Input.focus();
  q2Input.value = "SQLite WAL cache";
  q2Input.dispatch("input");
  const submitBtn = pop.querySelector('[data-agy-clarify-submit="1"]');
  submitBtn.click();

  assert.ok(submitted, "Q2 Continue must submit both questions");
  assert.equal(submitted.answers.q1.kind, "custom");
  assert.equal(submitted.answers.q1.value, "mTLS client certs");
  assert.equal(submitted.answers.q2.kind, "custom");
  assert.equal(submitted.answers.q2.value, "SQLite WAL cache");
});
