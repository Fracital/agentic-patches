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
        for (const fn of [...(this._ev.get(ev) || [])]) {
          fn({ preventDefault() {}, stopPropagation() {}, ...payload });
        }
      },
      getBoundingClientRect() {
        return { left: 100, top: 200, right: 420, bottom: 240, width: 320, height: 40 };
      },
      focus() {
        doc.activeElement = this;
      },
      querySelectorAll(sel) {
        const out = [];
        const match = (n) => {
          if (sel === "[data-agy-clarify-option]" || sel === '[data-agy-clarify-option="1"]') {
            return n.getAttribute("data-agy-clarify-option") === "1";
          }
          if (sel === '[data-agy-clarify-tooltip="1"]' || sel === "[data-agy-clarify-tooltip]") {
            return n.getAttribute("data-agy-clarify-tooltip") === "1";
          }
          if (sel === '[data-agy-ask-user-picker="1"]') {
            return n.getAttribute("data-agy-ask-user-picker") === "1";
          }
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
      docListeners.set(ev, fn);
    },
    removeEventListener(ev) {
      docListeners.delete(ev);
    },
  };
  const win = {
    document: doc,
    innerWidth: 1024,
    innerHeight: 768,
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

  return { win, doc, body, docListeners, ui: win.__agyAskUserQuestion };
}

test("askUserQuestion hover tooltip: shows full untruncated question on option hover, follows mouse, hides on mouseleave, preserves click selection, cleans up on close", () => {
  const { body, ui } = createFakeDom();
  const longQuestion =
    "Which deployment strategy should we use for the primary service when rolling out \"v2.4\" with `canary=true` and <strict-health> checks across every region without interrupting existing streaming SSE connections or dropping in-flight clarifying-question responses during peak traffic hours?";

  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_hover_1",
    conversationId: "conv-hover-1",
    questions: [
      {
        id: "q1",
        header: "Rollout",
        question: longQuestion,
        options: [
          { label: "Blue/Green", description: "Instant cutover with rollback", recommended: true },
          { label: "Canary 10%", description: "Gradual shift across nodes", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => {
      submitted = res;
    },
  });

  assert.ok(pop, "picker card must mount");
  const options = pop.querySelectorAll('[data-agy-clarify-option="1"]');
  assert.equal(options.length, 2, "expected 2 option rows");

  // Hover first option row.
  options[0].dispatch("mouseenter", { clientX: 180, clientY: 220 });

  const tooltips = body.querySelectorAll('[data-agy-clarify-tooltip="1"]');
  assert.equal(tooltips.length, 1, "expected exactly one hover tooltip mounted on document.body");
  const tooltip = tooltips[0];
  assert.equal(tooltip.parentNode, body, "tooltip must be mounted outside .agy-ask-user-picker on document.body");
  assert.equal(tooltip.style.position, "fixed", "tooltip must use fixed positioning");
  assert.equal(tooltip.style.pointerEvents, "none", "tooltip must not intercept pointer events");
  assert.notEqual(tooltip.style.display, "none", "tooltip must be visible on mouseenter");
  assert.equal(tooltip.textContent, longQuestion, "tooltip must show the full untruncated question verbatim");

  const left1 = tooltip.style.left;
  const top1 = tooltip.style.top;
  options[0].dispatch("mousemove", { clientX: 260, clientY: 290 });
  assert.notEqual(tooltip.style.left, left1, "tooltip left must follow mousemove");
  assert.notEqual(tooltip.style.top, top1, "tooltip top must follow mousemove");

  options[0].dispatch("mouseleave");
  assert.equal(tooltip.style.display, "none", "tooltip must hide on mouseleave");

  // Clicking option must still select and auto-submit on single-select.
  options[1].dispatch("click");
  assert.ok(submitted, "clicking option must still trigger onSubmit");
  assert.equal(submitted.skipped, false);
  assert.equal(submitted.answers.q1.value, "Canary 10%");

  // After submit/close, tooltip must be removed from DOM.
  assert.equal(body.querySelectorAll('[data-agy-clarify-tooltip="1"]').length, 0, "tooltip must be removed on picker close");
});

test("askUserQuestion hover tooltip: re-rendering multi-select option does not create duplicate tooltips", () => {
  const { body, ui } = createFakeDom();
  const question = "Select all target environments including `staging-eu` and \"prod-us\" with <zero-downtime> checks:";
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_hover_2",
    conversationId: "conv-hover-2",
    questions: [
      {
        id: "q1",
        header: "Targets",
        question,
        multiSelect: true,
        options: [
          { label: "staging-eu", recommended: true },
          { label: "prod-us", recommended: false },
        ],
      },
    ],
  });

  const optBefore = pop.querySelectorAll('[data-agy-clarify-option="1"]')[0];
  optBefore.dispatch("mouseenter", { clientX: 150, clientY: 210 });
  assert.equal(body.querySelectorAll('[data-agy-clarify-tooltip="1"]').length, 1);

  // Toggle option triggers renderBody() re-render.
  optBefore.dispatch("click");
  const tooltipsAfterRerender = body.querySelectorAll('[data-agy-clarify-tooltip="1"]');
  assert.equal(tooltipsAfterRerender.length, 1, "re-render must not duplicate tooltip node");
  assert.equal(tooltipsAfterRerender[0].style.display, "none", "re-render must hide stale tooltip");

  ui.closeAskUserQuestionPicker();
  assert.equal(body.querySelectorAll('[data-agy-clarify-tooltip="1"]').length, 0, "close must remove tooltip");
});

test("askUserQuestion hover tooltip: >500-char question shows full untruncated text in tooltip while card keeps 500-char display slice", () => {
  const { body, ui } = createFakeDom();
  const suffix = " END_MARKER_BEYOND_500 with `raw` \"quotes\" and <angle-tags>.";
  const overLongQuestion = `${"A".repeat(520)}${suffix}`;
  assert.ok(overLongQuestion.length > 500, "test fixture must exceed MAX_QUESTION_LEN (500)");

  // Simulate proxy validateQuestions -> JSON roundtrip -> renderer openAskUserQuestionPicker.
  const proxyValidated = ui.validateQuestions({
    questions: [
      {
        id: "q_long",
        header: "Long",
        question: overLongQuestion,
        options: [
          { label: "Option A", recommended: true },
          { label: "Option B", recommended: false },
        ],
      },
    ],
  });
  const wireQuestions = JSON.parse(JSON.stringify(proxyValidated));
  assert.equal(wireQuestions[0].question.length, 500, "picker display question must remain sliced to 500 chars");

  const pop = ui.openAskUserQuestionPicker({
    id: "auq_hover_long_1",
    conversationId: "conv-hover-long-1",
    questions: wireQuestions,
  });

  // Verify card text element still displays only the 500-char slice.
  const cardQuestionEl = pop.children[1];
  assert.equal(cardQuestionEl.textContent.length, 500, "card question element must keep 500-char display slice");
  assert.ok(!cardQuestionEl.textContent.includes("END_MARKER_BEYOND_500"), "card display text must remain truncated");

  // Hovering an option must show the FULL >500-char question verbatim.
  const opt = pop.querySelectorAll('[data-agy-clarify-option="1"]')[0];
  opt.dispatch("mouseenter", { clientX: 160, clientY: 220 });
  const tooltip = body.querySelector('[data-agy-clarify-tooltip="1"]');
  assert.ok(tooltip, "tooltip must exist on hover");
  assert.ok(tooltip.textContent.length > 500, "tooltip text must exceed 500 chars for over-long question");
  assert.equal(tooltip.textContent, overLongQuestion, "tooltip must contain the full untruncated question verbatim");
  assert.ok(tooltip.textContent.includes("END_MARKER_BEYOND_500"), "tooltip must include text past the 500-char slice");

  ui.closeAskUserQuestionPicker();
});

test("standalone askUserQuestion.js contains all 5 UI/state features (tooltip, fullQuestion, custom guard, submit label, persisted lookup)", () => {
  const src = fs.readFileSync(ASK_PATH, "utf8");
  assert.ok(src.includes("showTooltip"), "missing hover tooltip handler");
  assert.ok(src.includes("fullQuestion"), "missing fullQuestion preservation");
  assert.ok(src.includes("customInput.value"), "missing preset-click custom text guard");
  assert.ok(src.includes("Submit answer"), "missing dynamic submit button label");
  assert.ok(src.includes("ANSWER_ENTRY_KIND"), "missing persisted-answer lookup");
});

test("runtime renderer path (deployed live.js when present) contains all 5 ask_user UI features", () => {
  const indexSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/index.mjs"), "utf8");
  assert.ok(indexSrc.includes('"askUserQuestion.js"'), "index.mjs must prepend askUserQuestion.js into live.js");

  const deployedPaths = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch", "live.js"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref", "live.js"),
  ].filter((p) => p && fs.existsSync(p));

  for (const livePath of deployedPaths) {
    const liveSrc = fs.readFileSync(livePath, "utf8");
    assert.ok(liveSrc.includes("agy-clarify-question-tooltip"), `${livePath} missing agy-clarify-question-tooltip`);
    assert.ok(liveSrc.includes("fullQuestion"), `${livePath} missing fullQuestion`);
    assert.ok(liveSrc.includes("customInput.value"), `${livePath} missing customInput.value guard`);
    assert.ok(liveSrc.includes("Submit answer"), `${livePath} missing dynamic Submit answer label`);
    assert.ok(liveSrc.includes("ANSWER_ENTRY_KIND"), `${livePath} missing persisted ANSWER_ENTRY_KIND lookup`);
    assert.equal(liveSrc.includes("completedQuestionIds.clear()"), false, `${livePath} must not call completedQuestionIds.clear()`);
  }
});
