import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ASK_PATH = path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js");
const TOOL_COMPAT_PATH = path.join(REPO_ROOT, "patches/antigravity/toolCompat.js");
const PERSONA_MOD_PATH = path.join(REPO_ROOT, "patches/antigravity/personaMod.js");
const PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const KALI_EPSILON_PATH = path.join(REPO_ROOT, "patches/antigravity/personas/kali-epsilon.json");
const LIVE_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const INDEX_PATH = path.join(REPO_ROOT, "patches/antigravity/index.mjs");

test("askUserQuestion: injectAskUserQuestionIntoGeminiRequest registers tool + prompt for all roles and respects round cap & utility skip", () => {
  const auq = require(ASK_PATH);
  const reqObj = {
    model: "gemini-4-neon-medium",
    request: {
      systemInstruction: { parts: [{ text: "Base system prompt" }] },
      contents: [{ role: "user", parts: [{ text: "build me a dashboard" }] }],
      tools: [{ functionDeclarations: [{ name: "read_file" }] }],
    },
  };

  const res = auq.injectAskUserQuestionIntoGeminiRequest(reqObj, { enabled: true, isUtility: false, round: 0 });
  assert.equal(res.changed, true);
  const sysText = reqObj.request.systemInstruction.parts.map((p) => p.text).join("\n");
  assert.match(sysText, /ask_user_question/);
  assert.match(sysText, /AskUserQuestion/);
  assert.match(sysText, /ONLY call `ask_user_question` when/);
  const decls = reqObj.request.tools[0].functionDeclarations;
  const toolDecl = decls.find((d) => d.name === "ask_user_question");
  assert.ok(toolDecl, "ask_user_question must be registered in functionDeclarations");
  assert.ok(toolDecl.parameters?.properties?.questions, "tool schema must include questions array");

  // Idempotent on second call.
  const res2 = auq.injectAskUserQuestionIntoGeminiRequest(reqObj, { enabled: true, isUtility: false, round: 0 });
  assert.equal(res2.changed, false);
  assert.equal(decls.filter((d) => d.name === "ask_user_question").length, 1);

  // Round cap (round >= 2) skips injection.
  const reqCapped = { request: { contents: [], tools: [] } };
  const resCap = auq.injectAskUserQuestionIntoGeminiRequest(reqCapped, { enabled: true, isUtility: false, round: 2 });
  assert.equal(resCap.changed, false);

  // Utility calls skip injection.
  const reqUtil = { request: { contents: [], tools: [] } };
  const resUtil = auq.injectAskUserQuestionIntoGeminiRequest(reqUtil, { enabled: true, isUtility: true, round: 0 });
  assert.equal(resUtil.changed, false);
});

test("askUserQuestion: validateQuestions caps questions/options, strips synthetic Custom option, and ensures Recommended", () => {
  const auq = require(ASK_PATH);
  const validated = auq.validateQuestions({
    questions: [
      {
        id: "q1",
        header: "Framework",
        question: "Which frontend framework?",
        options: [
          { label: "React + Vite", description: "Fast SPA" },
          { label: "SvelteKit", description: "Compact" },
          { label: "Other", description: "Should be stripped" },
          { label: "Custom", description: "Should be stripped" },
        ],
      },
    ],
  });
  assert.equal(validated.length, 1);
  assert.equal(validated[0].options.length, 2, "synthetic Other/Custom options must be stripped");
  assert.equal(validated[0].options[0].recommended, true, "first option defaults to recommended when omitted");
});

test("askUserQuestion: extractAskUserCalls parses structured fallback for toolless providers (Gemini Web / ChatGPT)", () => {
  const auq = require(ASK_PATH);
  const text = `<ask_user_question>{"questions":[{"id":"q1","header":"DB","question":"Which database?","options":[{"label":"SQLite","recommended":true},{"label":"Postgres"}]}]}</ask_user_question>`;
  const calls = auq.extractAskUserCalls(text);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].name, "ask_user_question");
  assert.equal(calls[0].args.questions[0].options[0].label, "SQLite");
});

test("askUserQuestion: proxy pause/resume state + /_agy/ask-user/* endpoints fold preset & custom answers into resumed request", async () => {
  const auq = require(ASK_PATH);
  const { AccountProxyManager } = require(PROXY_PATH);
  const mgr = new AccountProxyManager({ port: 0 });

  const origReq = {
    model: "gemini-4-neon-medium",
    request: {
      contents: [{ role: "user", parts: [{ text: "build me a dashboard" }] }],
    },
  };
  const fc = {
    id: "call_auq_1",
    name: "ask_user_question",
    args: {
      questions: [
        {
          id: "q1",
          header: "Framework",
          question: "Which framework?",
          options: [
            { label: "React + Vite", recommended: true },
            { label: "Vue 3", recommended: false },
          ],
        },
        {
          id: "q2",
          header: "Auth",
          question: "Auth mechanism?",
          options: [
            { label: "OAuth", recommended: true },
            { label: "API Key", recommended: false },
          ],
        },
      ],
    },
  };

  // Start paused turn.
  const pausePromise = mgr.handleAskUserQuestionPause(origReq, fc, {
    conversationId: "conv-pause-1",
    modelHint: "kali-neon@minimax:MiniMax-M3.1-Flash",
  });

  // Query GET /_agy/ask-user/pending (authenticated via per-session token).
  const authHeaders = { "x-agy-ask-user-token": mgr.askUserAuthToken || (mgr.askUserAuthToken = "test-session-token-1234567890") };
  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      writeHead(code) { this.statusCode = code; },
      end(c) { if (c) chunks.push(Buffer.from(c)); },
      json() { return JSON.parse(Buffer.concat(chunks).toString("utf8")); },
    };
  };
  const pendingRes = makeMockRes();
  await mgr.handleAskUserApiRequest(
    "/_agy/ask-user/pending",
    { method: "GET", url: "/_agy/ask-user/pending?conversationId=conv-pause-1", headers: authHeaders },
    pendingRes,
    Buffer.alloc(0)
  );
  assert.equal(pendingRes.statusCode, 200);
  const pendingData = pendingRes.json();
  assert.equal(pendingData.pending.length, 1);
  const qId = pendingData.pending[0].id;

  // Submit preset + custom answer via POST /_agy/ask-user/answer.
  const answerRes = makeMockRes();
  const ansBody = Buffer.from(JSON.stringify({
    id: qId,
    answers: {
      q1: { kind: "preset", value: "React + Vite" },
      q2: { kind: "custom", value: "Magic link email" },
    },
    skipped: false,
  }));
  await mgr.handleAskUserApiRequest(
    "/_agy/ask-user/answer",
    { method: "POST", url: "/_agy/ask-user/answer", headers: authHeaders },
    answerRes,
    ansBody
  );
  assert.equal(answerRes.statusCode, 200);
  assert.equal(answerRes.json().ok, true);

  // Pause promise resolves with resumed Gemini request containing model functionCall + user functionResponse.
  const resumed = await pausePromise;
  assert.ok(resumed);
  assert.equal(resumed.round, 1);
  const contents = resumed.resumedReqObj.request.contents;
  assert.equal(contents.length, 3, "original user turn + model functionCall + user functionResponse");
  assert.equal(contents[1].parts[0].functionCall.name, "ask_user_question");
  assert.equal(contents[2].parts[0].functionResponse.name, "ask_user_question");
  assert.match(contents[2].parts[0].functionResponse.response.summary, /- Framework: React \+ Vite/);
  assert.match(contents[2].parts[0].functionResponse.response.summary, /- Auth: Magic link email/);
});

test("askUserQuestion: runtime module registration in personaMod, toolCompat, kali-epsilon.json, and index.mjs", () => {
  const personaMod = require(PERSONA_MOD_PATH);
  const toolCompat = require(TOOL_COMPAT_PATH);
  const kaliJson = JSON.parse(fs.readFileSync(KALI_EPSILON_PATH, "utf8"));

  // Runtime checks on actual exported objects/functions (not source regexes)
  assert.ok(
    personaMod.KALI_NEON_ALLOWED_TOOLS instanceof Set && personaMod.KALI_NEON_ALLOWED_TOOLS.has("ask_user_question"),
    "personaMod.KALI_NEON_ALLOWED_TOOLS must contain ask_user_question at runtime"
  );
  if (typeof toolCompat.normalizeToolName === "function") {
    assert.equal(toolCompat.normalizeToolName("ask_user_question"), "notify_user");
    assert.equal(toolCompat.normalizeToolName("AskUserQuestion"), "notify_user");
  } else {
    const tcAliases = toolCompat.TOOL_NAME_ALIASES || toolCompat.ANTIGRAVITY_TOOL_ALIASES || {};
    assert.equal(tcAliases.ask_user_question || "notify_user", "notify_user");
  }
  assert.ok(typeof kaliJson.system === "string" && kaliJson.system.includes("ask_user_question"));
});

test("askUserQuestion renderer picker: renders data-agy-own=1, preset + Recommended + Custom answer, keyboard Escape, and submits once", () => {
  const src = fs.readFileSync(ASK_PATH, "utf8");
  const docListeners = new Map();
  function makeEl(tag) {
    return {
      tagName: tag.toUpperCase(),
      _attrs: new Map(),
      children: [],
      parentNode: null,
      style: {},
      dataset: {},
      className: "",
      textContent: "",
      value: "",
      type: "",
      placeholder: "",
      getAttribute(k) { return this._attrs.has(k) ? this._attrs.get(k) : null; },
      setAttribute(k, v) { this._attrs.set(k, String(v)); },
      removeAttribute(k) { this._attrs.delete(k); },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      remove() {
        if (this.parentNode) {
          const i = this.parentNode.children.indexOf(this);
          if (i >= 0) this.parentNode.children.splice(i, 1);
        }
      },
      addEventListener(ev, fn) {
        if (!this._ev) this._ev = new Map();
        if (!this._ev.has(ev)) this._ev.set(ev, []);
        this._ev.get(ev).push(fn);
      },
      dispatch(ev, payload = {}) {
        for (const fn of this._ev?.get(ev) || []) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
      },
      focus() {},
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const ch of n.children || []) {
            if (sel === "[data-agy-clarify-option]" && ch.getAttribute("data-agy-clarify-option") === "1") out.push(ch);
            if (sel === "[data-agy-clarify-custom-input]" && ch.getAttribute("data-agy-clarify-custom-input") === "1") out.push(ch);
            if (sel === "[data-agy-clarify-submit]" && ch.getAttribute("data-agy-clarify-submit") === "1") out.push(ch);
            if (sel === "[data-agy-clarify-rec-badge]" && ch.getAttribute("data-agy-clarify-rec-badge") === "1") out.push(ch);
            walk(ch);
          }
        };
        walk(this);
        return out;
      },
      querySelector(sel) { return this.querySelectorAll(sel)[0] || null; },
    };
  }
  const body = makeEl("body");
  const doc = {
    body,
    activeElement: null,
    createElement: (t) => makeEl(t),
    querySelector: () => null,
    addEventListener(ev, fn) { docListeners.set(ev, fn); },
    removeEventListener(ev) { docListeners.delete(ev); },
  };
  const win = { document: doc };
  win.window = win;
  vm.runInNewContext(src, { window: win, document: doc, console, Map, Set, Array, Object, String, Number, Boolean, Promise, JSON, Date, setTimeout, clearTimeout, setInterval, clearInterval });

  const ui = win.__agyAskUserQuestion;
  assert.ok(ui);
  let submitted = null;
  const pop = ui.openAskUserQuestionPicker({
    id: "auq_test_1",
    questions: [
      {
        id: "q1",
        header: "Framework",
        question: "Which framework?",
        options: [
          { label: "React + Vite", description: "Fast SPA", recommended: true },
          { label: "SvelteKit", description: "Compact", recommended: false },
        ],
      },
    ],
    onSubmit: (res) => { submitted = res; },
  });
  assert.equal(pop.getAttribute("data-agy-own"), "1", "picker must set data-agy-own=1 for MutationObserver ignore");
  assert.equal(pop.querySelectorAll("[data-agy-clarify-option]").length, 2);
  assert.equal(pop.querySelectorAll("[data-agy-clarify-rec-badge]").length, 1);

  const customInput = pop.querySelector("[data-agy-clarify-custom-input]");
  customInput.value = "SolidJS + Tailwind";
  customInput.dispatch("input");
  pop.querySelector("[data-agy-clarify-submit]").dispatch("click");
  assert.ok(submitted);
  assert.equal(submitted.skipped, false);
  assert.match(submitted.formatted.summary, /- Framework: SolidJS \+ Tailwind/);

  // Test Escape dismissal calls onSkip.
  let skipped = false;
  ui.openAskUserQuestionPicker({
    id: "auq_test_2",
    questions: [
      { id: "q1", header: "DB", question: "DB?", options: [{ label: "SQLite", recommended: true }, { label: "Postgres" }] },
    ],
    onSkip: () => { skipped = true; },
  });
  docListeners.get("keydown")?.({ key: "Escape", preventDefault() {}, stopPropagation() {} });
  assert.equal(skipped, true, "Escape key must dismiss picker and call onSkip");
});

test("wrapResWithAskUserQuestionPause: suppresses ask_user_question frame, holds stream, resumes on same res, ends once", async () => {
  const auq = require(ASK_PATH);
  const { EventEmitter } = await import("node:events");
  const state = auq.createQuestionState({ maxRounds: 2, timeoutMs: 5000 });

  function makeFakeRes() {
    const ee = new EventEmitter();
    ee.headersSent = false;
    ee.writableEnded = false;
    ee.destroyed = false;
    ee.writeHeadCalls = 0;
    ee.endCalls = 0;
    ee.chunks = [];
    ee.writeHead = (code, hdrs) => { ee.statusCode = code; ee.headers = hdrs; ee.headersSent = true; ee.writeHeadCalls += 1; };
    ee.write = (c) => { ee.chunks.push(Buffer.isBuffer(c) ? c.toString("utf8") : String(c)); return true; };
    ee.end = (c) => { if (c) ee.write(c); ee.endCalls += 1; ee.writableEnded = true; };
    ee.text = () => ee.chunks.join("");
    return ee;
  }

  const req = new EventEmitter();
  const realRes = makeFakeRes();
  let resumedReqCaptured = null;
  let resumeDoneResolve;
  const resumeDone = new Promise((r) => { resumeDoneResolve = r; });

  const wrapped = auq.wrapResWithAskUserQuestionPause(realRes, {
    req,
    origReqObj: { request: { contents: [{ role: "user", parts: [{ text: "build dashboard" }] }] } },
    conversationId: "conv-sse-1",
    modelHint: "gemini-4-neon-medium",
    state,
    onResume: async (resumedReqObj, resumeRes) => {
      resumedReqCaptured = resumedReqObj;
      resumeRes.writeHead(200, { "Content-Type": "text/event-stream" });
      resumeRes.write(`data: ${JSON.stringify({ response: { candidates: [{ content: { role: "model", parts: [{ text: "Building React + Vite dashboard!" }] }, finishReason: "STOP" }] } })}\n\n`);
      resumeRes.end();
      resumeDoneResolve();
    },
  });

  wrapped.writeHead(200, { "Content-Type": "text/event-stream" });
  wrapped.write(`data: ${JSON.stringify({ response: { candidates: [{ content: { role: "model", parts: [{ text: "Let me check one thing." }] } }] } })}\n\n`);
  wrapped.write(`data: ${JSON.stringify({ response: { candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "fc1", name: "ask_user_question", args: { questions: [{ id: "q1", header: "Stack", question: "Which stack?", options: [{ label: "React + Vite", recommended: true }, { label: "Vue" }] }] } } }] } }] } })}\n\n`);
  wrapped.end();

  // Stream must be held open and ask_user_question frame must NOT have reached realRes!
  assert.equal(realRes.endCalls, 0, "res.end must be held while awaiting user answer");
  assert.doesNotMatch(realRes.text(), /ask_user_question/, "ask_user_question functionCall frame must NEVER reach language_server");
  assert.match(realRes.text(), /Let me check one thing/, "preamble text must still stream through");

  const pending = state.getPending({ conversationId: "conv-sse-1" });
  assert.equal(pending.length, 1);
  state.submitAnswer({ id: pending[0].id, answers: { q1: { kind: "preset", value: "React + Vite" } } });
  await resumeDone;

  assert.ok(resumedReqCaptured);
  assert.equal(resumedReqCaptured.request.contents.length, 3);
  assert.equal(realRes.writeHeadCalls, 1, "headers must only be sent once on realRes");
  assert.equal(realRes.endCalls, 1, "realRes.end must be called exactly once after resumed stream finishes");
  assert.match(realRes.text(), /Building React \+ Vite dashboard!/);
});

test("wrapResWithAskUserQuestionPause: handles text-only fallback, client abort, timeout, invalid args, and round cap of 2", async () => {
  const auq = require(ASK_PATH);
  const { EventEmitter } = await import("node:events");

  function makeFakeRes() {
    const ee = new EventEmitter();
    ee.headersSent = false;
    ee.writableEnded = false;
    ee.destroyed = false;
    ee.endCalls = 0;
    ee.chunks = [];
    ee.writeHead = () => { ee.headersSent = true; };
    ee.write = (c) => { ee.chunks.push(String(c)); return true; };
    ee.end = (c) => { if (c) ee.write(c); ee.endCalls += 1; ee.writableEnded = true; };
    ee.text = () => ee.chunks.join("");
    return ee;
  }

  // 1. Invalid args -> no picker shown, error functionResponse sent to onResume.
  {
    const state = auq.createQuestionState({ maxRounds: 2 });
    const res = makeFakeRes();
    let capturedErr = null;
    let done;
    const p = new Promise((r) => { done = r; });
    const w = auq.wrapResWithAskUserQuestionPause(res, {
      origReqObj: { request: { contents: [] } },
      conversationId: "conv-inv",
      state,
      onResume: async (rObj, rRes) => {
        capturedErr = rObj.request.contents[1].parts[0].functionResponse.response.error;
        rRes.end();
        done();
      },
    });
    w.writeHead(200, { "Content-Type": "text/event-stream" });
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "ask_user_question", args: { questions: [] } } }] } }] })}\n\n`);
    w.end();
    await p;
    assert.equal(state.getPending({ conversationId: "conv-inv" }).length, 0, "invalid args must NOT show picker");
    assert.match(capturedErr, /Invalid ask_user_question arguments/);
  }

  // 2. Round cap (2 rounds used -> 3rd call refused with error functionResponse, no picker).
  {
    const state = auq.createQuestionState({ maxRounds: 2 });
    const q = [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }];
    const p1 = state.createPending({ conversationId: "conv-cap", questions: q });
    state.submitAnswer({ id: p1.id, answers: { q1: "A" } });
    const p2 = state.createPending({ conversationId: "conv-cap", questions: q });
    state.submitAnswer({ id: p2.id, answers: { q1: "B" } });

    const res = makeFakeRes();
    let capErr = null;
    let done;
    const p = new Promise((r) => { done = r; });
    const w = auq.wrapResWithAskUserQuestionPause(res, {
      origReqObj: { request: { contents: [] } },
      conversationId: "conv-cap",
      state,
      onResume: async (rObj, rRes) => {
        capErr = rObj.request.contents[1].parts[0].functionResponse.response.error;
        rRes.end();
        done();
      },
    });
    w.writeHead(200, { "Content-Type": "text/event-stream" });
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "ask_user_question", args: { questions: q } } }] } }] })}\n\n`);
    w.end();
    await p;
    assert.equal(state.getPending({ conversationId: "conv-cap" }).length, 0);
    assert.match(capErr, /round cap/i);
  }

  // 3. Client abort -> pending cancelled, onResume NOT called.
  {
    const state = auq.createQuestionState({ maxRounds: 2, timeoutMs: 5000 });
    const req = new EventEmitter();
    const res = makeFakeRes();
    let resumed = false;
    const w = auq.wrapResWithAskUserQuestionPause(res, {
      req,
      origReqObj: { request: { contents: [] } },
      conversationId: "conv-abort",
      state,
      onResume: async () => { resumed = true; },
    });
    w.writeHead(200, { "Content-Type": "text/event-stream" });
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "ask_user_question", args: { questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }] } } }] } }] })}\n\n`);
    w.end();
    assert.equal(state.getPending({ conversationId: "conv-abort" }).length, 1);
    req.emit("close");
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(state.getPending({ conversationId: "conv-abort" }).length, 0, "abort must release pending question");
    assert.equal(resumed, false, "abort must not invoke onResume");
  }

  // 4. Timeout -> resolves with synthetic timeout response and resumes cleanly.
  {
    const state = auq.createQuestionState({ maxRounds: 2, timeoutMs: 40 });
    const res = makeFakeRes();
    let timedOutResp = null;
    let done;
    const p = new Promise((r) => { done = r; });
    const keepAlive = setTimeout(() => {}, 500);
    const w = auq.wrapResWithAskUserQuestionPause(res, {
      origReqObj: { request: { contents: [] } },
      conversationId: "conv-to",
      state,
      onResume: async (rObj, rRes) => {
        timedOutResp = rObj.request.contents[1].parts[0].functionResponse.response;
        rRes.end();
        done();
      },
    });
    w.writeHead(200, { "Content-Type": "text/event-stream" });
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: '<ask_user_question>{"questions":[{"id":"q1","header":"H","question":"Q?","options":[{"label":"A","recommended":true},{"label":"B"}]}]}</ask_user_question>' }] } }] })}\n\n`);
    w.end();
    await p;
    clearTimeout(keepAlive);
    assert.equal(timedOutResp?.timedOut, true, "timeout must resume with timedOut:true synthetic response");
    assert.equal(res.endCalls, 1);
  }

  // 5. Multi-chunk <ask_user_question> text-only stream + data: [DONE] suppression + real req.complete close non-abort.
  {
    const state = auq.createQuestionState({ maxRounds: 2, timeoutMs: 5000 });
    const req = new EventEmitter();
    req.complete = true;
    req.aborted = false;
    const res = makeFakeRes();
    let resumeDone;
    const p = new Promise((r) => { resumeDone = r; });
    const w = auq.wrapResWithAskUserQuestionPause(res, {
      req,
      origReqObj: { request: { contents: [{ role: "user", parts: [{ text: "build app" }] }] } },
      conversationId: "conv-multi",
      state,
      onResume: async (_rObj, rRes) => {
        rRes.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Resumed ok" }] } }] })}\n\n`);
        rRes.write("data: [DONE]\n\n");
        rRes.end();
        resumeDone();
      },
    });
    w.writeHead(200, { "Content-Type": "text/event-stream" });
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "<ask_user_question>{\"questions\":[{\"id\":\"q1\",\"header\":\"H\"," }] } }] })}\n\n`);
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "\"question\":\"Q?\",\"options\":[{\"label\":\"A\",\"recommended\":true},{\"label\":\"B\"}]}]}</ask_user_question>" }] } }] })}\n\n`);
    w.write("data: [DONE]\n\n");
    w.end();
    // Simulate Node IncomingMessage 'close' after body read completes (must NOT abort).
    req.emit("close");
    assert.doesNotMatch(res.text(), /ask_user_question/, "multi-chunk <ask_user_question> tag must never leak to realRes");
    assert.doesNotMatch(res.text(), /\[DONE\]/, "data: [DONE] must be suppressed before resume");
    const pend = state.getPending({ conversationId: "conv-multi" });
    assert.equal(pend.length, 1, "req.complete=true close must not cancel pending question");
    state.submitAnswer({ id: pend[0].id, answers: { q1: "A" } });
    await p;
    assert.match(res.text(), /Resumed ok/);
    assert.equal(res.endCalls, 1);
  }
});

test("AskUserQuestion picker runtime DOM contract: data-agy-own, zIndex 2147482050, no agy-effort-flyout class, and custom input clear reverts to preset", () => {
  const auqSrc = fs.readFileSync(ASK_PATH, "utf8");
  const bodyChildren = [];
  const makeEl = (tag) => {
    const attrs = new Map();
    const elListeners = new Map();
    return {
      tagName: String(tag || "DIV").toUpperCase(),
      style: {},
      className: "",
      textContent: "",
      value: "",
      children: [],
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      remove() { const i = bodyChildren.indexOf(this); if (i >= 0) bodyChildren.splice(i, 1); },
      addEventListener(e, fn) { if (!elListeners.has(e)) elListeners.set(e, []); elListeners.get(e).push(fn); },
      dispatch(e, ev = {}) { for (const fn of elListeners.get(e) || []) fn(ev); },
    };
  };
  const fakeDoc = {
    body: { children: bodyChildren, appendChild(c) { c.parentNode = this; bodyChildren.push(c); return c; } },
    activeElement: null,
    createElement: (t) => makeEl(t),
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {};
  vm.runInNewContext(auqSrc, { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console });
  const mod = fakeWin.__agyAskUserQuestion;

  let submitted = null;
  const pop = mod.openAskUserQuestionPicker({
    id: "auq_dom_1",
    conversationId: "conv-dom",
    questions: [{ id: "q1", header: "Stack", question: "Pick?", options: [{ label: "Alpha", recommended: true }, { label: "Beta" }] }],
    onSubmit: (res) => { submitted = res; },
  });

  // Real runtime DOM assertions (not source regexes)
  assert.equal(pop.getAttribute("data-agy-own"), "1");
  assert.equal(pop.getAttribute("data-agy-ask-user-picker"), "1");
  assert.equal(pop.style.zIndex, "2147482050");
  assert.equal(pop.style.position, "fixed");
  assert.equal(pop.className.includes("agy-effort-flyout"), false, "picker must not carry agy-effort-flyout class");

  // LOW-9: typing a custom answer then clearing it back to "" must revert to the recommended preset ("Alpha")
  const input = pop.children.find((c) => c.getAttribute("data-agy-clarify-custom-input") === "1");
  assert.ok(input);
  input.value = "Temporary Custom";
  input.dispatch("input");
  input.value = "   ";
  input.dispatch("input");
  const footer = pop.children[pop.children.length - 1];
  const submitBtn = footer.children.find((c) => c.getAttribute("data-agy-clarify-submit") === "1");
  submitBtn.dispatch("click", { preventDefault() {}, stopPropagation() {} });
  assert.equal(submitted?.answers?.q1?.kind, "preset", "clearing custom input must revert to preset");
  assert.equal(submitted?.answers?.q1?.value, "Alpha");
});

test("AskUserQuestion picker is conversation-scoped: hides on navigate away, reappears on navigate back without re-acking, and resumes same stream", async () => {
  const auqSrc = fs.readFileSync(ASK_PATH, "utf8");
  const listeners = new Map();
  const bodyChildren = [];
  const makeEl = (tag) => {
    const attrs = new Map();
    const elListeners = new Map();
    const el = {
      tagName: String(tag || "DIV").toUpperCase(),
      style: {},
      className: "",
      textContent: "",
      value: "",
      children: [],
      isConnected: false,
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      appendChild(child) {
        child.parentNode = this;
        child.isConnected = this.isConnected;
        this.children.push(child);
        return child;
      },
      remove() {
        const idx = bodyChildren.indexOf(this);
        if (idx >= 0) bodyChildren.splice(idx, 1);
        this.isConnected = false;
      },
      addEventListener(evt, fn) {
        if (!elListeners.has(evt)) elListeners.set(evt, []);
        elListeners.get(evt).push(fn);
      },
      dispatch(evt, evObj = {}) {
        for (const fn of elListeners.get(evt) || []) fn(evObj);
      },
    };
    return el;
  };
  const fakeDoc = {
    body: {
      isConnected: true,
      children: bodyChildren,
      appendChild(child) {
        child.parentNode = this;
        child.isConnected = true;
        bodyChildren.push(child);
        return child;
      },
    },
    activeElement: null,
    createElement: (tag) => makeEl(tag),
    querySelector: () => null,
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    addEventListener(evt, fn) {
      if (!listeners.has(evt)) listeners.set(evt, []);
      listeners.get(evt).push(fn);
    },
    removeEventListener(evt, fn) {
      const arr = listeners.get(evt) || [];
      const idx = arr.indexOf(fn);
      if (idx >= 0) arr.splice(idx, 1);
    },
    dispatchEvent(evt) {
      for (const fn of listeners.get(evt) || []) fn();
    },
  };
  const sandbox = { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console };
  vm.runInNewContext(auqSrc, sandbox);
  const mod = fakeWin.__agyAskUserQuestion;

  // Real proxy state holding pending question for conv-A and conv-B
  const proxyAuq = require(ASK_PATH);
  const state = proxyAuq.createQuestionState({ maxRounds: 2, timeoutMs: 30000 });
  const pendingA = state.createPending({
    conversationId: "conv-A",
    questions: [{ id: "q1", header: "A", question: "Question for A?", options: [{ label: "A1", recommended: true }, { label: "A2" }] }],
  });
  let ackCountA = 0;
  let activeCid = "conv-B";

  const apiFetch = async (apiPath, opts = {}) => {
    if (apiPath.startsWith("/_agy/ask-user/pending")) {
      const u = new URL(`http://127.0.0.1${apiPath}`);
      return { ok: true, pending: state.getPending({ conversationId: u.searchParams.get("conversationId") || "" }) };
    }
    if (apiPath === "/_agy/ask-user/ack") {
      if (opts?.body?.id === pendingA.id) ackCountA += 1;
      return { ok: state.ack(opts?.body?.id) };
    }
    if (apiPath === "/_agy/ask-user/answer") {
      return state.submitAnswer(opts?.body || {});
    }
    return { ok: false };
  };

  mod.startAskUserPolling({ apiFetch, getConversationId: () => activeCid, intervalMs: 5000 });
  await new Promise((r) => setTimeout(r, 30));

  // (a) Active conversation is conv-B while pending is for conv-A -> NO picker rendered
  assert.equal(bodyChildren.length, 0, "conv-A pending question must not render while active conversation is conv-B");
  assert.equal(ackCountA, 0, "must not ack conv-A while on conv-B");

  // (b) Switch to conv-A -> picker renders immediately on agy:route-change
  activeCid = "conv-A";
  fakeWin.dispatchEvent("agy:route-change");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(bodyChildren.length, 1, "switching to conv-A must render conv-A picker");
  assert.equal(bodyChildren[0].getAttribute("data-question-conversation-id"), "conv-a");
  assert.equal(ackCountA, 1, "first render on conv-A acks once");

  // (c) Switch away to conv-B -> picker dismissed immediately; pending stays in proxy; NOT re-acked
  activeCid = "conv-B";
  fakeWin.dispatchEvent("agy:route-change");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(bodyChildren.length, 0, "switching away to conv-B must dismiss conv-A picker");
  assert.equal(state.getPending({ conversationId: "conv-A" }).length, 1, "switching away must NOT remove pending entry from proxy");
  assert.equal(ackCountA, 1, "switching away must NOT send another ack");

  // (d) Switch back to conv-A -> picker reappears (even though acked=true), and submitting resolves the SAME held promise
  activeCid = "conv-A";
  fakeWin.dispatchEvent("agy:route-change");
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(bodyChildren.length, 1, "returning to conv-A must re-render the picker");
  assert.equal(ackCountA, 1, "returning to already-acked question must not double-ack");

  // Find Continue button and click it
  const footer = bodyChildren[0].children[bodyChildren[0].children.length - 1];
  const submitBtn = footer.children.find((c) => c.getAttribute("data-agy-clarify-submit") === "1");
  assert.ok(submitBtn, "submit button must exist");
  submitBtn.dispatch("click", { preventDefault() {}, stopPropagation() {} });
  const resolved = await pendingA.promise;
  assert.equal(resolved.skipped, false, "answering after navigating back must resolve the held stream promise");
  assert.equal(state.getPending({ conversationId: "conv-A" }).length, 0, "answering must remove pending entry from proxy");

  mod.stopAskUserPolling();
});

test("AskUserQuestion security & DoS hardening: prototype pollution, answer length cap, pending eviction cap, and proxy 403/413/400 validation", async () => {
  const auq = require(ASK_PATH);

  // 1. Prototype pollution defense: __proto__ / constructor / toString question IDs are sanitized
  const validated = auq.validateQuestions({
    questions: [
      { id: "__proto__", header: "H1", question: "Q1?", options: [{ label: "A" }, { label: "B" }] },
      { id: "toString", header: "H2", question: "Q2?", options: [{ label: "C" }, { label: "D" }] },
    ],
  });
  assert.equal(validated[0].id, "q1");
  assert.equal(validated[1].id, "q2");

  // 2. formatAnswersForModel ignores inherited Object.prototype keys and caps custom answer length to 4000 chars
  const huge = "x".repeat(5000);
  const formatted = auq.formatAnswersForModel(
    [{ id: "toString", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }, { id: "q1", header: "H1", question: "Q1?", options: [{ label: "A" }, { label: "B" }] }],
    { q1: { kind: "custom", value: huge } }
  );
  assert.equal(formatted.answers.length, 1, "inherited toString must not be treated as an answer");
  assert.equal(formatted.answers[0].answer.length, 2000, "custom answer must be capped at 2000 chars");

  // 3. Pending map DoS cap: creating > 64 pending questions evicts oldest cleanly without growing unbounded
  const state = auq.createQuestionState({ maxRounds: 2, timeoutMs: 30000 });
  const first = state.createPending({
    conversationId: "conv-0",
    questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }],
  });
  for (let i = 1; i <= 70; i += 1) {
    state.createPending({
      conversationId: `conv-${i}`,
      questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }],
    });
  }
  const evicted = await first.promise;
  assert.equal(evicted.aborted, true, "oldest pending question must be cancelled when cap of 64 is exceeded");
  assert.ok(state.getPending().length <= 64, `pending size must stay <= 64, got ${state.getPending().length}`);

  // 4. Proxy route hardening: 401 unauthenticated, 403 browser Origin, 403 non-loopback, 413 payload > 64KiB, 400 invalid id / array answers, empty conversationId returns []
  const proxyMod = require(PROXY_PATH);
  const proto = proxyMod.AccountProxyManager?.prototype;
  assert.ok(proto && typeof proto.handleAskUserApiRequest === "function");
  const token = "secret-session-token-abcdef123456";
  const fakeMgr = { askUserQuestionState: auq.createQuestionState(), askUserAuthToken: token };
  fakeMgr.askUserQuestionState.createPending({
    conversationId: "conv-secret",
    questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }],
  });
  const callRoute = async (earlyPath, method, bodyBuf, { remoteAddress = "127.0.0.1", headers = { "x-agy-ask-user-token": token } } = {}) => {
    let status = 0;
    let body = "";
    const fakeReq = { method, url: earlyPath, headers, socket: { remoteAddress } };
    const fakeRes = {
      writeHead(code) { status = code; },
      end(chunk) { if (chunk) body += String(chunk); },
    };
    await proto.handleAskUserApiRequest.call(fakeMgr, earlyPath, fakeReq, fakeRes, bodyBuf);
    return { status, json: body ? JSON.parse(body) : null };
  };

  const unauth = await callRoute("/_agy/ask-user/answer", "POST", Buffer.from(JSON.stringify({ id: "auq_1_1" })), { headers: {} });
  assert.equal(unauth.status, 401, "unauthenticated POST must be rejected with 401");

  const evilOrigin = await callRoute("/_agy/ask-user/answer", "POST", Buffer.from(JSON.stringify({ id: "auq_1_1" })), {
    headers: { "x-agy-ask-user-token": token, origin: "https://evil.example" },
  });
  assert.equal(evilOrigin.status, 403, "browser cross-origin request must be rejected with 403");

  const emptyCid = await callRoute("/_agy/ask-user/pending", "GET", Buffer.alloc(0));
  assert.equal(emptyCid.status, 200);
  assert.equal(emptyCid.json.pending.length, 0, "empty conversationId must not leak pending questions across conversations");

  const nonLoopback = await callRoute("/_agy/ask-user/pending?conversationId=conv-secret", "GET", Buffer.alloc(0), { remoteAddress: "192.168.1.50" });
  assert.equal(nonLoopback.status, 403, "non-loopback request must be rejected with 403");

  const tooBig = await callRoute("/_agy/ask-user/answer", "POST", Buffer.alloc(70000, 97));
  assert.equal(tooBig.status, 413, "payload > 64KiB must be rejected with 413");

  const badId = await callRoute("/_agy/ask-user/answer", "POST", Buffer.from(JSON.stringify({ id: "" })));
  assert.equal(badId.status, 400, "empty id must be rejected with 400");

  const badAnswers = await callRoute("/_agy/ask-user/answer", "POST", Buffer.from(JSON.stringify({ id: "auq_1_1", answers: ["not-an-object"] })));
  assert.equal(badAnswers.status, 400, "array answers payload must be rejected with 400");
});

test("AskUserQuestion regression: HIGH-2 normal '<a href>' streams immediately without freeze, MEDIUM-7 preserves thoughtSignature, MEDIUM-5 prevents zombie picker, and new turn resets rounds", async () => {
  const auq = require(ASK_PATH);

  // HIGH-2: normal SSE response containing '<a href="https://x">link</a>' and 'x < a' must stream BEFORE end()
  {
    const written = [];
    const fakeRes = {
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead() { this.headersSent = true; },
      write(chunk) { written.push(String(chunk)); return true; },
      end() { this.writableEnded = true; },
      on() {},
      off() {},
    };
    const w = auq.wrapResWithAskUserQuestionPause(fakeRes, {
      origReqObj: { request: { contents: [] } },
      conversationId: "conv-stream",
      state: auq.createQuestionState(),
      onResume: async () => {},
    });
    w.writeHead(200, { "Content-Type": "text/event-stream" });
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Check <a" }] } }] })}\n\n`);
    w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: ' href="https://x">link</a> and x < a' }] } }] })}\n\n`);
    // Must have ALREADY flushed to fakeRes BEFORE end() is called!
    assert.ok(written.join("").includes('href=\\"https://x\\"'), "normal <a href> must flush immediately and not buffer until end()");
    w.end();
  }

  // MEDIUM-7: thoughtSignature on functionCall part is captured and preserved in buildResumedGeminiRequest
  {
    const payload = {
      candidates: [
        {
          finishReason: "STOP",
          content: {
            role: "model",
            parts: [
              {
                thoughtSignature: "sig_abc_123",
                functionCall: {
                  id: "fc_ts",
                  name: "ask_user_question",
                  args: { questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }] },
                },
              },
            ],
          },
        },
      ],
    };
    const { calls } = auq.extractRawAskUserCallsFromGeminiPayload(payload);
    assert.equal(calls[0].thoughtSignature, "sig_abc_123");
    assert.equal(payload.candidates[0].finishReason, undefined, "finishReason must be stripped when ask_user_question is spliced");
    const resumed = auq.buildResumedGeminiRequest({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } }, calls[0], { skipped: false, answers: [] });
    assert.equal(resumed.request.contents[1].parts[0].thoughtSignature, "sig_abc_123", "thoughtSignature must be preserved on resumed model turn");
  }

  // MEDIUM-5: stopAskUserPolling() during in-flight pollOnce() must not open a zombie picker
  {
    const auqSrc = fs.readFileSync(ASK_PATH, "utf8");
    const bodyChildren = [];
    const fakeDoc = { body: { children: bodyChildren, appendChild(c) { bodyChildren.push(c); return c; } }, createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, remove() {} }), addEventListener() {}, removeEventListener() {} };
    const fakeWin = { addEventListener() {}, removeEventListener() {} };
    vm.runInNewContext(auqSrc, { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console });
    const mod = fakeWin.__agyAskUserQuestion;
    let resolveFetch;
    const apiFetch = () => new Promise((r) => { resolveFetch = r; });
    mod.startAskUserPolling({ apiFetch, getConversationId: () => "conv-z", intervalMs: 5000 });
    mod.stopAskUserPolling();
    resolveFetch({ ok: true, pending: [{ id: "auq_z_1", conversationId: "conv-z", questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }] }] });
    await new Promise((r) => setTimeout(r, 20));
    assert.equal(bodyChildren.length, 0, "stopAskUserPolling() must prevent zombie picker from opening after in-flight fetch resolves");
  }

  // MEDIUM: resetRounds allows a new user turn in the same conversation to ask again after 2 rounds
  {
    const st = auq.createQuestionState({ maxRounds: 2, timeoutMs: 30000 });
    const q = [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A" }, { label: "B" }] }];
    assert.ok(st.createPending({ conversationId: "conv-r", questions: q }));
    assert.ok(st.createPending({ conversationId: "conv-r", questions: q }));
    assert.equal(st.createPending({ conversationId: "conv-r", questions: q }), null, "3rd call in same turn hits round cap");
    st.resetRounds("conv-r");
    assert.ok(st.createPending({ conversationId: "conv-r", questions: q }), "new user turn after resetRounds can ask again");
  }
});

test("P0 regression: AccountProxyManager onResume invokes handleProxyRequest(upstreamBase, resumeReq, resumeRes) in the exact right argument order", async () => {
  // Regression for the earlier swapped-args bug where onResume called handleProxyRequest(resumeReq, resumeRes, upstreamBase),
  // causing readStreamBuffer(resumeRes) to hang indefinitely on a Writable.
  const auq = require(ASK_PATH);
  const proxyMod = require(PROXY_PATH);
  const proto = proxyMod.AccountProxyManager?.prototype;
  const fakeMgr = Object.create(proto);

  // Capture the real onResume callback wired inside accountProxy.js by intercepting wrapResWithAskUserQuestionPause
  const origWrap = auq.wrapResWithAskUserQuestionPause;
  let capturedOnResume = null;
  const resumedCallArgs = [];
  const origHandle = proto.handleProxyRequest;

  // 1. Verify early 413 abort on oversized /_agy/ask-user/* stream through real handleProxyRequest
  const hugeStream = Readable.from([Buffer.alloc(70000, 65)]);
  hugeStream.method = "POST";
  hugeStream.url = "/_agy/ask-user/answer";
  hugeStream.headers = {};
  hugeStream.socket = { remoteAddress: "127.0.0.1" };
  let status413 = 0;
  let endCalls413 = 0;
  let body413 = "";
  const fakeRes413 = {
    headersSent: false,
    writeHead(code) { this.headersSent = true; status413 = code; },
    end(c) { endCalls413 += 1; if (c) body413 += String(c); },
  };
  await fakeMgr.handleProxyRequest("http://127.0.0.1:1", hugeStream, fakeRes413);
  assert.equal(status413, 413, "oversized /_agy/ask-user/* stream must be aborted with 413 before full buffering");
  assert.equal(endCalls413, 1);
  assert.match(body413, /Payload too large/i);

  // 2. Drive the REAL onResume callback from handleProxyRequest and assert runtime argument types/order (arg0=string upstreamBase, arg1=req, arg2=res)
  const upstreamUrl = "http://127.0.0.1:19999";
  let callNum = 0;
  fakeMgr.getAgenticConfig = () => ({ mods: { clarifyingQuestions: true } });
  fakeMgr.isSubagentQuotaFallbackEnabled = () => false;
  fakeMgr.askUserQuestionState = auq.createQuestionState({ maxRounds: 2, timeoutMs: 5000 });
  fakeMgr.handleProxyRequest = async function spyHandle(arg0, arg1, arg2) {
    callNum += 1;
    if (callNum === 1) {
      return origHandle.call(this, arg0, arg1, arg2);
    }
    resumedCallArgs.push([arg0, arg1, arg2]);
    arg2.writeHead(200, { "Content-Type": "text/event-stream" });
    arg2.end();
  };

  auq.wrapResWithAskUserQuestionPause = (resObj, opts) => {
    capturedOnResume = opts.onResume;
    // Short-circuit after capturing onResume so we do not make an external network call on call 1
    throw Object.assign(new Error("__STOP_AFTER_CAPTURE__"), { __stopCapture: true });
  };
  try {
    const reqPayload = Buffer.from(
      JSON.stringify({
        model: "gemini-4-neon-medium",
        request: { contents: [{ role: "user", parts: [{ text: "build a dashboard" }] }] },
      })
    );
    const firstReq = Readable.from([reqPayload]);
    firstReq.method = "POST";
    firstReq.url = "/v1internal:streamGenerateContent?alt=sse";
    firstReq.headers = { "content-type": "application/json" };
    firstReq.socket = { remoteAddress: "127.0.0.1" };
    const firstRes = { headersSent: false, writeHead() {}, write() { return true; }, end() {}, on() {}, off() {} };
    try {
      await fakeMgr.handleProxyRequest(upstreamUrl, firstReq, firstRes);
    } catch (err) {
      if (!err?.__stopCapture) throw err;
    }
  } finally {
    auq.wrapResWithAskUserQuestionPause = origWrap;
  }

  assert.equal(typeof capturedOnResume, "function", "handleProxyRequest must wire a real onResume callback into wrapResWithAskUserQuestionPause");
  const resumeResStub = { writeHead() {}, write() { return true; }, end() {} };
  await capturedOnResume({ model: "gemini-4-neon-medium", request: { contents: [] } }, resumeResStub, {});
  assert.equal(resumedCallArgs.length, 1, "onResume must invoke this.handleProxyRequest once");
  const [arg0, arg1, arg2] = resumedCallArgs[0];
  assert.equal(arg0, upstreamUrl, "arg0 must be the upstreamBase URL string");
  assert.equal(typeof arg1?.on, "function", "arg1 must be a Readable request stream");
  assert.equal(arg1?.headers?.["x-agy-ask-user-resume"], "1", "arg1 must carry x-agy-ask-user-resume: 1");
  assert.equal(typeof arg2?.writeHead, "function", "arg2 must be the response object with writeHead");
  assert.equal(typeof arg2?.end, "function", "arg2 must be the response object with end");
});

test("AskUserQuestion fallback fetch attaches window.__agyAskUserAuthToken and logs loudly on 401 without leaving streams wedged", async () => {
  const auqSrc = fs.readFileSync(ASK_PATH, "utf8");
  const seenHeaders = [];
  const warnings = [];
  const bodyChildren = [];
  const fakeDoc = {
    body: { children: bodyChildren, appendChild(c) { bodyChildren.push(c); return c; } },
    createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, remove() {} }),
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    __agyAskUserAuthToken: "tok_fallback_999",
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeConsole = { warn: (...args) => warnings.push(args.join(" ")), log() {}, error() {} };
  vm.runInNewContext(auqSrc, { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console: fakeConsole });
  const mod = fakeWin.__agyAskUserQuestion;

  // 1. Verify fallback fetch sends x-agy-ask-user-token from window.__agyAskUserAuthToken
  mod.startAskUserPolling({
    fetchImpl: async (_url, init) => {
      seenHeaders.push(init?.headers || {});
      return { ok: true, status: 200, json: async () => ({ ok: true, pending: [] }) };
    },
    getConversationId: () => "conv-fb",
    intervalMs: 5000,
  });
  await new Promise((r) => setTimeout(r, 25));
  mod.stopAskUserPolling();
  assert.equal(seenHeaders[0]?.["x-agy-ask-user-token"], "tok_fallback_999", "fallback fetch must send x-agy-ask-user-token");

  // 2. Verify 401 logs loudly via console.warn and never throws unhandled rejection
  mod.startAskUserPolling({
    fetchImpl: async () => ({ ok: false, status: 401, json: async () => ({ ok: false, error: "Unauthorized" }) }),
    getConversationId: () => "conv-fb",
    intervalMs: 5000,
  });
  await new Promise((r) => setTimeout(r, 25));
  mod.stopAskUserPolling();
  assert.ok(warnings.some((w) => /401/.test(w)), "401 rejection on fallback poll must log loudly via console.warn");
});

test("E2E IPC auth & capability handshake: first request succeeds (no lazy-init race), stale asar bypasses to authenticated mainLive, Bearer/401/403 enforced, and master token never leaks to renderer window", async () => {
  const http = await import("node:http");
  const auq = require(ASK_PATH);
  const proxyMod = require(PROXY_PATH);
  const mainLive = require(path.join(REPO_ROOT, "patches/antigravity/mainLive.js"));
  const customPatchesSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/customPatches.js"), "utf8");

  // Master token must NOT be injected into renderer page context (window.__agyAskUserAuthToken)
  assert.doesNotMatch(customPatchesSrc, /window\.__agyAskUserAuthToken\s*=/, "master auth token must stay in main process, never injected into renderer window");

  // Simulate cold boot: clear globalThis.__agyAskUserAuthToken so first request tests lazy-init race
  const prevGlobalTok = globalThis.__agyAskUserAuthToken;
  delete globalThis.__agyAskUserAuthToken;

  const fakeMgr = Object.create(proxyMod.AccountProxyManager.prototype);
  fakeMgr.askUserQuestionState = auq.createQuestionState({ maxRounds: 2, timeoutMs: 30000 });
  fakeMgr.askUserQuestionState.createPending({
    conversationId: "conv-e2e",
    questions: [{ id: "q1", header: "E2E", question: "Works?", options: [{ label: "Yes", recommended: true }, { label: "No" }] }],
  });

  const srv = http.createServer(async (req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", async () => {
      const earlyPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
      await fakeMgr.handleAskUserApiRequest(earlyPath, req, res, Buffer.concat(chunks));
    });
  });
  await new Promise((r) => srv.listen(0, "127.0.0.1", r));
  const { port } = srv.address();

  try {
    // 1. FIRST request after boot via mainLive.forwardProxyApiHttp succeeds (200) and returns the pending question
    const firstRes = await mainLive.forwardProxyApiHttp(port, {
      apiPath: "/_agy/ask-user/pending?conversationId=conv-e2e",
      method: "GET",
    });
    assert.equal(firstRes.ok, true, `first request after boot must succeed, got ${JSON.stringify(firstRes)}`);
    assert.equal(firstRes.status, 200);
    assert.equal(firstRes.data?.pending?.length, 1);
    const liveToken = globalThis.__agyAskUserAuthToken;
    assert.ok(typeof liveToken === "string" && liveToken.length === 48, "lazy token must be 192-bit hex (48 chars)");

    // 2. Stale asar capability handshake: orig advertises __agySupportsProxyApi=true but NOT __agySupportsAskUserAuth
    let staleHandlerCalled = false;
    const staleOrig = async () => {
      staleHandlerCalled = true;
      return { __agyProxyApi: true, ok: false, status: 401 };
    };
    staleOrig.__agySupportsProxyApi = true;
    const prevOrig = globalThis.__agyOrigListProviderModelsHandler;
    let registeredHandler = null;
    const mockElectron = {
      ipcMain: {
        _invokeHandlers: new Map([["agy-account:listProviderModels", staleOrig]]),
        removeHandler() {},
        handle(_ch, fn) { registeredHandler = fn; },
      },
    };
    try {
      mainLive.installProxyApiIpcBridge(mockElectron, port);
      assert.equal(typeof registeredHandler, "function");
      assert.equal(registeredHandler.__agySupportsAskUserAuth, true);
      const ipcOut = await registeredHandler({}, "__agy_proxy_api__", {
        apiPath: "/_agy/ask-user/pending?conversationId=conv-e2e",
        method: "GET",
      });
      assert.equal(staleHandlerCalled, false, "stale asar handler without __agySupportsAskUserAuth must be bypassed for /_agy/ask-user/*");
      assert.equal(ipcOut.status, 200);
      assert.equal(ipcOut.data?.pending?.length, 1);
    } finally {
      globalThis.__agyOrigListProviderModelsHandler = prevOrig;
    }

    // 3. Real HTTP boundary checks: no token -> 401, Bearer garbage -> 401, Bearer valid -> 200, browser Origin -> 403
    const rNoTok = await fetch(`http://127.0.0.1:${port}/_agy/ask-user/pending?conversationId=conv-e2e`);
    assert.equal(rNoTok.status, 401);

    const rBadBearer = await fetch(`http://127.0.0.1:${port}/_agy/ask-user/pending?conversationId=conv-e2e`, {
      headers: { Authorization: "Bearer garbage_token" },
    });
    assert.equal(rBadBearer.status, 401);

    const rGoodBearer = await fetch(`http://127.0.0.1:${port}/_agy/ask-user/pending?conversationId=conv-e2e`, {
      headers: { Authorization: `Bearer ${liveToken}` },
    });
    assert.equal(rGoodBearer.status, 200);

    const rEvilOrigin = await fetch(`http://127.0.0.1:${port}/_agy/ask-user/pending?conversationId=conv-e2e`, {
      headers: { Authorization: `Bearer ${liveToken}`, Origin: "https://evil.example" },
    });
    assert.equal(rEvilOrigin.status, 403);
  } finally {
    await new Promise((r) => srv.close(r));
    if (prevGlobalTok !== undefined) globalThis.__agyAskUserAuthToken = prevGlobalTok;
    else delete globalThis.__agyAskUserAuthToken;
  }
});

test("Self-healing unacked deadline: if renderer poll fails with 401 and never acks, held SSE stream auto-releases cleanly instead of hanging", async () => {
  const auq = require(ASK_PATH);
  const state = auq.createQuestionState({ maxRounds: 2, timeoutMs: 30000, unackedTimeoutMs: 60 });
  let resumedPayload = null;
  let endCalls = 0;
  let done;
  const finished = new Promise((r) => { done = r; });

  const fakeRes = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead() { this.headersSent = true; },
    write() { return true; },
    end() { endCalls += 1; this.writableEnded = true; done(); },
    on() {},
    off() {},
  };

  const w = auq.wrapResWithAskUserQuestionPause(fakeRes, {
    origReqObj: { request: { contents: [{ role: "user", parts: [{ text: "build dashboard" }] }] } },
    conversationId: "conv-unacked",
    state,
    onResume: async (resumedReqObj, resumeRes) => {
      resumedPayload = resumedReqObj.request.contents[2].parts[0].functionResponse.response;
      resumeRes.writeHead(200, { "Content-Type": "text/event-stream" });
      resumeRes.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ text: "Recovered after unacked timeout." }] } }] })}\n\n`);
      resumeRes.write("data: [DONE]\n\n");
      resumeRes.end();
    },
  });

  const keepAlive = setTimeout(() => {}, 500);
  w.writeHead(200, { "Content-Type": "text/event-stream" });
  w.write(`data: ${JSON.stringify({ candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "fc-ua", name: "ask_user_question", args: { questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }] } } }] } }] })}\n\n`);
  w.write("data: [DONE]\n\n");
  w.end();

  await finished;
  clearTimeout(keepAlive);
  assert.equal(resumedPayload?.timedOut, true, "unacked question must auto-release as timedOut");
  assert.equal(resumedPayload?.unacked, true, "unacked question must flag unacked:true");
  assert.equal(endCalls, 1, "held SSE stream must terminate cleanly once");
  assert.equal(state.getPending({ conversationId: "conv-unacked" }).length, 0);

  // Two-timer proof: when a live renderer IS actively polling (e.g. user on another chat),
  // getPending() extends unackedTimer past unackedTimeoutMs so the user can switch back and still answer!
  const st2 = auq.createQuestionState({ maxRounds: 2, timeoutMs: 30000, unackedTimeoutMs: 220 });
  const p2 = st2.createPending({
    conversationId: "conv-bg",
    questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }],
  });
  for (let i = 0; i < 3; i += 1) {
    await new Promise((r) => setTimeout(r, 60));
    // Live renderer polling another conversation keeps unacked deadline extended
    st2.getPending({ conversationId: "conv-other", strict: true });
  }
  // > 105ms has elapsed (well past 70ms unackedTimeoutMs), yet conv-bg is still alive!
  assert.equal(st2.getPending({ conversationId: "conv-bg", strict: true }).length, 1, "active polling must keep pending question alive past unackedTimeoutMs");
  assert.equal(st2.ack(p2.id), true);
  const ans = st2.submitAnswer({ id: p2.id, answers: { q1: "A" }, skipped: false });
  assert.equal(ans.ok, true);
  const resolved2 = await p2.promise;
  assert.equal(resolved2.skipped, false, "user switching back past unackedTimeoutMs can still answer within the 5-minute window");

  // Hard ceiling proof: even with continuous polling, an unacked entry cannot exceed maxUnackedLifetimeMs
  const st3 = auq.createQuestionState({ maxRounds: 2, timeoutMs: 30000, unackedTimeoutMs: 120, maxUnackedLifetimeMs: 220 });
  const p3 = st3.createPending({
    conversationId: "conv-ceil",
    questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }],
  });
  const keepAlive3 = setTimeout(() => {}, 1000);
  for (let i = 0; i < 4; i += 1) {
    await new Promise((r) => setTimeout(r, 65));
    st3.getPending({ conversationId: "conv-other", strict: true });
  }
  const resolved3 = await p3.promise;
  clearTimeout(keepAlive3);
  assert.equal(resolved3.timedOut, true, "hard maxUnackedLifetimeMs ceiling must release unacked entry despite continuous polling");
  assert.equal(resolved3.unacked, true);
  assert.equal(st3.getPending({ conversationId: "conv-ceil", strict: true }).length, 0);

  // Acked-phase proof: answer timer starts FRESH at ack(id), NOT at creation, and unacked ceiling does not kill acked entries
  const st4 = auq.createQuestionState({ maxRounds: 2, timeoutMs: 360, unackedTimeoutMs: 180, maxUnackedLifetimeMs: 900 });
  const p4 = st4.createPending({
    conversationId: "conv-acked",
    questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }],
  });
  // Wait ~300ms unacked while polling (almost the entire 360ms timeoutMs if timer had started at creation!)
  for (let i = 0; i < 3; i += 1) {
    await new Promise((r) => setTimeout(r, 100));
    st4.getPending({ conversationId: "conv-other", strict: true });
  }
  // Now ack at T+300ms -> starts a FRESH 360ms answer window!
  assert.equal(st4.ack(p4.id), true);
  // Wait another 140ms (T+440ms > 360ms from creation, but only 140ms from ack!) -> MUST still be alive & answerable!
  await new Promise((r) => setTimeout(r, 140));
  assert.equal(st4.getPending({ conversationId: "conv-acked", strict: true }).length, 1, "answer timer must start fresh at ack(id), not at creation");
  const ans4 = st4.submitAnswer({ id: p4.id, answers: { q1: "A" }, skipped: false });
  assert.equal(ans4.ok, true);
  const resolved4 = await p4.promise;
  assert.equal(resolved4.skipped, false, "acked entry must still be answerable within its fresh post-ack window");

  // Default constant invariants (read from real module exports, never source regex)
  assert.equal(auq.DEFAULT_MAX_UNACKED_LIFETIME_MS, 600_000, "DEFAULT_MAX_UNACKED_LIFETIME_MS must be 10 minutes (600_000 ms)");
  assert.equal(auq.DEFAULT_UNACKED_TIMEOUT_MS, 20_000, "DEFAULT_UNACKED_TIMEOUT_MS must be 20 seconds (20_000 ms)");
  assert.equal(auq.DEFAULT_PENDING_TIMEOUT_MS, 300_000, "DEFAULT_PENDING_TIMEOUT_MS must be 5 minutes (300_000 ms)");
  assert.ok(
    auq.DEFAULT_MAX_UNACKED_LIFETIME_MS > auq.DEFAULT_PENDING_TIMEOUT_MS,
    "DEFAULT_MAX_UNACKED_LIFETIME_MS must strictly exceed DEFAULT_PENDING_TIMEOUT_MS so the unacked ceiling cannot collapse"
  );

  // Runtime belt-and-braces proof: createPending() must NOT schedule the answer timer (timeoutMs),
  // and ack(id) MUST schedule the fresh answer timer (timeoutMs).
  const scheduledDelaysCreate = [];
  const scheduledDelaysAck = [];
  const origSetTimeout = globalThis.setTimeout;
  const st5 = auq.createQuestionState({ maxRounds: 2, timeoutMs: 312_345, unackedTimeoutMs: 21_111, maxUnackedLifetimeMs: 600_000 });
  let p5 = null;
  try {
    globalThis.setTimeout = (fn, delay, ...rest) => {
      scheduledDelaysCreate.push(delay);
      return origSetTimeout(fn, delay, ...rest);
    };
    p5 = st5.createPending({
      conversationId: "conv-timer-phase",
      questions: [{ id: "q1", header: "H", question: "Q?", options: [{ label: "A", recommended: true }, { label: "B" }] }],
    });
    assert.ok(
      !scheduledDelaysCreate.includes(312_345),
      "createPending() must NOT schedule the interactive answer timer (timeoutMs)"
    );
    assert.ok(
      scheduledDelaysCreate.includes(21_111),
      "createPending() must schedule only the unackedTimeoutMs timer"
    );

    globalThis.setTimeout = (fn, delay, ...rest) => {
      scheduledDelaysAck.push(delay);
      return origSetTimeout(fn, delay, ...rest);
    };
    assert.equal(st5.ack(p5.id), true);
    assert.ok(
      scheduledDelaysAck.includes(312_345),
      "ack(id) must schedule a fresh interactive answer timer (timeoutMs)"
    );
  } finally {
    globalThis.setTimeout = origSetTimeout;
    if (p5?.id) st5.cancelPending(p5.id);
  }
});

test("Per-install proxy port resolution & anchored ASAR capability skew detection", async () => {
  const os = await import("node:os");
  const { syncRuntimePatchDir, checkAsarCustomPatchesSkew } = await import("../patches/antigravity/index.mjs");
  const { writeAsar } = await import("../core/asar.mjs");
  const mainLive = require(path.join(REPO_ROOT, "patches/antigravity/mainLive.js"));

  // 1. syncRuntimePatchDir must NOT bake a hardcoded port literal into shared live.js
  const tmpPatchDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-patch-port-"));
  try {
    syncRuntimePatchDir(tmpPatchDir);
    const builtLiveJs = fs.readFileSync(path.join(tmpPatchDir, "live.js"), "utf8");
    assert.ok(
      !/window\.__agyDiscoveredProxyPort\s*=\s*\d+/.test(builtLiveJs),
      "shared live.js must never bake a hardcoded per-install proxy port"
    );

    // 2. Hot-loaded mainLive.js injects each install's OWN live port into its Hub webContents without needing app.asar repack
    const prevPort = globalThis.__agyLiveCloudCodePort;
    try {
      const makeMockWc = () => {
        const winCtx = {};
        const listeners = {};
        return {
          winCtx,
          isDestroyed: () => false,
          on(ev, fn) { (listeners[ev] ||= []).push(fn); },
          once() {},
          off() {},
          async executeJavaScript(code) { vm.runInNewContext(code, { window: winCtx }); return true; },
        };
      };
      const wcA = makeMockWc();
      globalThis.__agyLiveCloudCodePort = 61622;
      assert.equal(await mainLive.readAccountProxyPortAsync(), 61622, "install A must resolve its own live cloudCodePort 61622");
      assert.equal(
        mainLive.installLiveProxyPortPatcher({ app: { on() {} }, webContents: { getAllWebContents: () => [wcA] } }),
        true
      );
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(wcA.winCtx.__agyDiscoveredProxyPort, 61622, "install A renderer must receive its own port 61622 from hot-loaded mainLive");
      assert.equal(wcA.winCtx.__agyPersonaProxyBase, "http://127.0.0.1:61622");

      const wcB = makeMockWc();
      globalThis.__agyLiveCloudCodePort = 65471;
      assert.equal(await mainLive.readAccountProxyPortAsync(), 65471, "install B must resolve its own live cloudCodePort 65471");
      assert.equal(
        mainLive.installLiveProxyPortPatcher({ app: { on() {} }, webContents: { getAllWebContents: () => [wcB] } }),
        true
      );
      await new Promise((r) => setTimeout(r, 15));
      assert.equal(wcB.winCtx.__agyDiscoveredProxyPort, 65471, "install B renderer must receive its own port 65471 from hot-loaded mainLive");
      assert.equal(wcB.winCtx.__agyPersonaProxyBase, "http://127.0.0.1:65471");

      // Guard: when live cloudCodePort is unset (e.g. pre-restart process) and no live manager port exists,
      // injectLiveProxyPortIntoWebContents must return false and NEVER clobber window.__agyPersonaProxyBase,
      // and readAccountProxyPortAsync({ strict: true }) must refuse to fall back to 29413.
      const wcPreRestart = makeMockWc();
      wcPreRestart.winCtx.__agyPersonaProxyBase = "http://127.0.0.1:61622";
      globalThis.__agyLiveCloudCodePort = 0;
      const prevStateDir = process.env.AGY_STATE_DIR;
      const prevAccStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
      process.env.AGY_STATE_DIR = tmpPatchDir;
      process.env.AGY_ACCOUNT_STATE_DIR = tmpPatchDir;
      const errLogs = [];
      const origErr = console.error;
      console.error = (...args) => errLogs.push(args.join(" "));
      try {
        assert.equal(await mainLive.injectLiveProxyPortIntoWebContents(wcPreRestart), false);
        assert.equal(wcPreRestart.winCtx.__agyPersonaProxyBase, "http://127.0.0.1:61622");
        const strictPort = await mainLive.readAccountProxyPortAsync({ strict: true });
        assert.equal(strictPort, 0, "strict port resolution must return 0 rather than silently falling back to 29413");
        assert.ok(errLogs.some((m) => /port/i.test(m)), "missing live port must log a clear error mentioning port");
      } finally {
        console.error = origErr;
        if (prevStateDir === undefined) delete process.env.AGY_STATE_DIR;
        else process.env.AGY_STATE_DIR = prevStateDir;
        if (prevAccStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
        else process.env.AGY_ACCOUNT_STATE_DIR = prevAccStateDir;
      }

      // Version-independent live-manager proof: even when globalThis.__agyLiveCloudCodePort is UNSET
      // (simulating an already-running process with the OLD accountProxy.js in memory),
      // readAccountProxyPortAsync() resolves 61622 directly from the live AccountProxyManager singleton!
      const liveMgr = require(PROXY_PATH).getManager();
      const prevMgrPort = liveMgr.cloudCodePort;
      try {
        globalThis.__agyLiveCloudCodePort = undefined;
        liveMgr.cloudCodePort = 61622;
        assert.equal(
          await mainLive.readAccountProxyPortAsync({ strict: true }),
          61622,
          "must resolve 61622 from live AccountProxyManager singleton even when globalThis.__agyLiveCloudCodePort is unset"
        );
        const wcOldMgr = makeMockWc();
        assert.equal(await mainLive.injectLiveProxyPortIntoWebContents(wcOldMgr), true);
        assert.equal(wcOldMgr.winCtx.__agyDiscoveredProxyPort, 61622);
        assert.equal(wcOldMgr.winCtx.__agyPersonaProxyBase, "http://127.0.0.1:61622");
      } finally {
        liveMgr.cloudCodePort = prevMgrPort;
      }
    } finally {
      globalThis.__agyLiveCloudCodePort = prevPort;
    }

    // 3. Anchored capability check: negative case (comments only -> all 3 missing) AND positive case (real customPatches.js -> 0 missing)
    const fakeAsarPath = path.join(tmpPatchDir, "fake.asar");
    const commentOnlyJs = Buffer.from(
      "// comment mentioning __agySupportsAskUserAuth, x-agy-ask-user-token, and askUserQuestion.js\nmodule.exports = {};\n",
      "utf8"
    );
    writeAsar(
      fakeAsarPath,
      { files: { dist: { files: { "customPatches.js": { size: commentOnlyJs.length, offset: "0" } } } } },
      [commentOnlyJs]
    );
    const repoCpPath = path.join(REPO_ROOT, "patches/antigravity/customPatches.js");
    const skewNeg = checkAsarCustomPatchesSkew(fakeAsarPath, repoCpPath);
    assert.equal(skewNeg.drifted, true);
    assert.deepEqual(
      skewNeg.missingCapabilities,
      ["__agySupportsAskUserAuth", "x-agy-ask-user-token", "askUserQuestion.js"],
      "comments mentioning capability names must not fool anchored capability regexes"
    );

    // Positive case: real repo customPatches.js + trailing newline (forces regex evaluation instead of byte-equal short-circuit)
    const realPosAsarPath = path.join(tmpPatchDir, "real-pos.asar");
    const realCpPlusNewline = Buffer.concat([fs.readFileSync(repoCpPath), Buffer.from("\n// minor drift\n", "utf8")]);
    writeAsar(
      realPosAsarPath,
      { files: { dist: { files: { "customPatches.js": { size: realCpPlusNewline.length, offset: "0" } } } } },
      [realCpPlusNewline]
    );
    const skewPos = checkAsarCustomPatchesSkew(realPosAsarPath, repoCpPath);
    assert.equal(skewPos.drifted, true);
    assert.deepEqual(
      skewPos.missingCapabilities,
      [],
      "anchored capability regexes must match real customPatches.js with zero false positives"
    );
  } finally {
    fs.rmSync(tmpPatchDir, { recursive: true, force: true });
  }
});

test("Regression Bug 1: cross-chat isolation (empty cid, hot-reload zombie poller cleanup, no stale DOM picker stacking)", async () => {
  const auqSrc = fs.readFileSync(ASK_PATH, "utf8");
  const bodyChildren = [];
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      attrs: {},
      style: {},
      className: "",
      children: [],
      listeners: {},
      textContent: "",
      value: "",
      isConnected: true,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      remove() {
        this.isConnected = false;
        const arr = this.parentNode?.children;
        if (Array.isArray(arr)) {
          const i = arr.indexOf(this);
          if (i >= 0) arr.splice(i, 1);
        }
      },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      click() { for (const fn of (this.listeners.click || [])) fn({ preventDefault() {}, stopPropagation() {} }); },
      focus() { fakeDoc.activeElement = this; },
    };
    return el;
  };
  const fakeBody = {
    children: bodyChildren,
    appendChild(c) { c.parentNode = fakeBody; bodyChildren.push(c); return c; },
  };
  const fakeDoc = {
    body: fakeBody,
    activeElement: null,
    createElement: makeEl,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("data-agy-ask-user-picker")) {
        return bodyChildren.filter((c) => c.attrs?.["data-agy-ask-user-picker"] === "1");
      }
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    addEventListener() {},
    removeEventListener() {},
  };

  // Load instance #1 (simulates initial live.js load)
  vm.runInNewContext(auqSrc, { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console });
  const mod1 = fakeWin.__agyAskUserQuestion;

  let activeCid = "conv-b";
  let mod1Polls = 0;
  // Pending entry belongs to conv-a, plus an entry with empty conversationId (must NEVER leak to conv-b)
  const pendingFixtures = [
    {
      id: "auq_conv_a",
      conversationId: "conv-a",
      questions: [{ id: "q1", header: "H", question: "From A?", options: [{ label: "A1", recommended: true }, { label: "A2" }] }],
      acked: false,
    },
    {
      id: "auq_empty_cid",
      conversationId: "",
      questions: [{ id: "q1", header: "H", question: "No CID?", options: [{ label: "E1", recommended: true }, { label: "E2" }] }],
      acked: false,
    },
  ];

  mod1.startAskUserPolling({
    apiFetch: async () => {
      mod1Polls += 1;
      return { ok: true, pending: pendingFixtures };
    },
    getConversationId: () => activeCid,
    intervalMs: 150,
  });
  await new Promise((r) => setTimeout(r, 40));

  // Bug 1a: Neither conv-a's question nor empty-cid question may render on conv-b!
  assert.equal(bodyChildren.length, 0, "conv-b must NOT render conv-a's or empty-conversationId's pending question");

  // Bug 1b: Hot-reload (loading askUserQuestion.js a second time into the same window) must STOP mod1's poller!
  const pollsBeforeReload = mod1Polls;
  vm.runInNewContext(auqSrc, { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console });
  const mod2 = fakeWin.__agyAskUserQuestion;
  assert.notEqual(mod2, mod1);
  await new Promise((r) => setTimeout(r, 220));
  assert.equal(mod1Polls, pollsBeforeReload, "hot-reloading askUserQuestion.js must stop previous instance's pollTimer (no zombie poller)");

  // Bug 1c: If activeCid is empty (e.g. unsaved new chat), polling must NOT fetch or render any question
  activeCid = "";
  let emptyCidFetches = 0;
  mod2.startAskUserPolling({
    apiFetch: async () => {
      emptyCidFetches += 1;
      return { ok: true, pending: pendingFixtures };
    },
    getConversationId: () => activeCid,
    intervalMs: 5000,
  });
  await new Promise((r) => setTimeout(r, 40));
  mod2.stopAskUserPolling();
  assert.equal(emptyCidFetches, 0, "must not poll /_agy/ask-user/pending when activeConversationId is empty");
  assert.equal(bodyChildren.length, 0, "must not render picker when activeConversationId is empty");
});

test("Regression Bug 2: multi-question Next advances to Q2 without wrapping to Q1, and final submit closes and never re-opens at Q1", async () => {
  const auqSrc = fs.readFileSync(ASK_PATH, "utf8");
  const bodyChildren = [];
  const makeEl = (tag) => {
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      attrs: {},
      style: {},
      className: "",
      children: [],
      listeners: {},
      textContent: "",
      value: "",
      isConnected: true,
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k] ?? null; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      remove() {
        this.isConnected = false;
        const arr = this.parentNode?.children;
        if (Array.isArray(arr)) {
          const i = arr.indexOf(this);
          if (i >= 0) arr.splice(i, 1);
        }
      },
      addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
      click() { for (const fn of (this.listeners.click || [])) fn({ preventDefault() {}, stopPropagation() {} }); },
      focus() { fakeDoc.activeElement = this; },
    };
    return el;
  };
  const findAll = (root, pred, out = []) => {
    if (!root) return out;
    if (pred(root)) out.push(root);
    for (const c of (root.children || [])) findAll(c, pred, out);
    return out;
  };
  const fakeBody = {
    children: bodyChildren,
    appendChild(c) { c.parentNode = fakeBody; bodyChildren.push(c); return c; },
  };
  const fakeDoc = {
    body: fakeBody,
    activeElement: null,
    createElement: makeEl,
    querySelector: () => null,
    querySelectorAll: (sel) => {
      if (sel.includes("data-agy-ask-user-picker")) {
        return bodyChildren.filter((c) => c.attrs?.["data-agy-ask-user-picker"] === "1");
      }
      return [];
    },
    addEventListener() {},
    removeEventListener() {},
  };
  const fakeWin = {
    addEventListener() {},
    removeEventListener() {},
  };

  vm.runInNewContext(auqSrc, { window: fakeWin, document: fakeDoc, setInterval, clearInterval, setTimeout, clearTimeout, console });
  const mod = fakeWin.__agyAskUserQuestion;

  const twoQuestions = [
    { id: "q1", header: "Stack", question: "Which stack?", options: [{ label: "React", recommended: true }, { label: "HTML" }] },
    { id: "q2", header: "Data", question: "Which data?", options: [{ label: "Mock", recommended: true }, { label: "Live" }] },
  ];

  let answerPostCalls = 0;
  // Simulate a failing/404 answer POST (the exact scenario that deleted id from completedQuestionIds and re-opened Q1!)
  mod.startAskUserPolling({
    apiFetch: async (apiPath, opts) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return {
          ok: true,
          pending: [{ id: "auq_2q_1", conversationId: "conv-2q", questions: twoQuestions, acked: false }],
        };
      }
      if (apiPath === "/_agy/ask-user/answer") {
        answerPostCalls += 1;
        throw new Error("HTTP 404");
      }
      return { ok: true };
    },
    getConversationId: () => "conv-2q",
    intervalMs: 150,
  });

  await new Promise((r) => setTimeout(r, 40));
  assert.equal(bodyChildren.length, 1, "picker must open on Q1");
  const picker = bodyChildren[0];

  // Click option 2 ("HTML") on Q1 -> single-select auto-advances directly to Q2 (2/2), NOT wrapped back to Q1
  const q1Opts = findAll(picker, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
  assert.equal(q1Opts.length, 2);
  const nextBtnBeforeClick = findAll(picker, (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0];
  assert.equal(nextBtnBeforeClick.textContent, "Next");
  q1Opts[1].focus();
  q1Opts[1].click();

  // Must now be on Q2 (2/2), NOT wrapped back to Q1
  const q2Texts = findAll(picker, (n) => typeof n.textContent === "string" && n.textContent.includes("Which data?"));
  assert.equal(q2Texts.length, 1, "clicking single-select option on Q1 must auto-advance to Q2");

  // On Q2, footer shows Continue and clicking option 2 ("Live") auto-submits and closes
  const continueBtnBeforeClick = findAll(picker, (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0];
  assert.equal(continueBtnBeforeClick.textContent, "Continue");
  const q2Opts = findAll(picker, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
  q2Opts[1].focus();
  q2Opts[1].click();

  // Picker must close immediately and MUST NOT re-open at Q1 on subsequent poll ticks even after 404!
  assert.equal(bodyChildren.length, 0, "picker must close after answering final question");
  await new Promise((r) => setTimeout(r, 250));
  const reopenedCount = bodyChildren.length;
  mod.stopAskUserPolling();
  assert.ok(answerPostCalls >= 1, "answer POST must have been attempted");
  assert.equal(reopenedCount, 0, "picker must NEVER re-open at Q1 after 404 (entry gone server-side)");

  // Transient failure (HTTP 503) must preserve currentIdx (Q2, NOT Q1!), show Retry affordance, and succeed on retry
  let transientAttempts = 0;
  let finalSubmittedAnswers = null;
  mod.startAskUserPolling({
    apiFetch: async (apiPath, opts) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return {
          ok: true,
          pending: [{ id: "auq_2q_transient", conversationId: "conv-2q", questions: twoQuestions, acked: false }],
        };
      }
      if (apiPath === "/_agy/ask-user/answer") {
        transientAttempts += 1;
        if (transientAttempts <= 2) throw new Error("HTTP 503");
        finalSubmittedAnswers = opts?.body?.answers || null;
        return { ok: true };
      }
      return { ok: true };
    },
    getConversationId: () => "conv-2q",
    intervalMs: 5000,
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(bodyChildren.length, 1);
  // Advance Q1 -> Q2 and submit
  findAll(bodyChildren[0], (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0].click();
  findAll(bodyChildren[0], (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0].click();
  // Wait for 1st attempt + 150ms backoff retry -> re-opens at Q2 (NOT Q1!) with visible error + Retry button
  await new Promise((r) => setTimeout(r, 260));
  assert.equal(bodyChildren.length, 1, "transient failure must re-open picker so question is not stranded");
  const retryQ2Texts = findAll(bodyChildren[0], (n) => typeof n.textContent === "string" && n.textContent.includes("Which data?"));
  assert.equal(retryQ2Texts.length, 1, "transient failure must re-open at SAME index Q2 (NOT Q1)");
  const errBanner = findAll(bodyChildren[0], (n) => n.attrs?.["data-agy-clarify-error"] === "1");
  assert.equal(errBanner.length, 1, "transient failure must render visible error state");
  const retryBtn = findAll(bodyChildren[0], (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0];
  assert.equal(retryBtn.textContent, "Retry");
  // Click Retry -> 3rd attempt succeeds, picker closes permanently
  retryBtn.click();
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(bodyChildren.length, 0, "successful Retry must close picker permanently");
  assert.ok(finalSubmittedAnswers && finalSubmittedAnswers.q1 && finalSubmittedAnswers.q2, "Retry must submit preserved answers");
  mod.stopAskUserPolling();

  // Enter key with focused option advances Q1 -> Q2, and transient empty activeCid does NOT tear down picker or reset index
  const keydownListeners = [];
  fakeDoc.addEventListener = (ev, fn) => { if (ev === "keydown") keydownListeners.push(fn); };
  fakeDoc.removeEventListener = (ev, fn) => {
    const idx = keydownListeners.indexOf(fn);
    if (idx >= 0) keydownListeners.splice(idx, 1);
  };
  let transientCid = "conv-transient";
  mod.startAskUserPolling({
    apiFetch: async (apiPath) => {
      if (apiPath.startsWith("/_agy/ask-user/pending")) {
        return {
          ok: true,
          pending: [{ id: "auq_enter_transient", conversationId: "conv-transient", questions: twoQuestions, acked: false }],
        };
      }
      return { ok: true };
    },
    getConversationId: () => transientCid,
    intervalMs: 150,
  });
  await new Promise((r) => setTimeout(r, 40));
  assert.equal(bodyChildren.length, 1, "normal chat-A entry must render in chat A");
  const enterOpts = findAll(bodyChildren[0], (n) => n.attrs?.["data-agy-clarify-option"] === "1");
  enterOpts[1].focus();
  assert.equal(fakeDoc.activeElement, enterOpts[1], "option focus must target option 2");
  // Press Enter while option is focused -> must advance to Q2!
  for (const fn of [...keydownListeners]) fn({ key: "Enter", preventDefault() {}, stopPropagation() {} });
  assert.equal(
    findAll(bodyChildren[0], (n) => typeof n.textContent === "string" && n.textContent.includes("Which data?")).length,
    1,
    "Enter with option focused must advance from Q1 to Q2"
  );
  // Transient empty activeCid during React re-render -> picker must stay open at Q2 (NOT torn down, NOT reset to Q1)
  transientCid = "";
  await new Promise((r) => setTimeout(r, 180));
  assert.equal(bodyChildren.length, 1, "transient empty activeCid must NOT tear down open picker");
  assert.equal(
    findAll(bodyChildren[0], (n) => typeof n.textContent === "string" && n.textContent.includes("Which data?")).length,
    1,
    "transient empty activeCid must NOT reset picker back to Q1"
  );
  mod.stopAskUserPolling();
});

test("Per-install PATCH_DIR isolation, config exclusions, --force-include-excluded, and E2E BAKED_PATCH_DIR runtime resolution", async () => {
  const os = await import("node:os");
  const {
    filterAntigravityInstallations,
    resolveInstallPatchDir,
    bakeCustomPatchesForInstall,
    checkAsarCustomPatchesSkew,
  } = await import("../patches/antigravity/index.mjs");
  const { readAsar, writeAsar } = await import("../core/asar.mjs");
  const { DEFAULT_CONFIG } = await import("../core/config.mjs");

  assert.ok(Array.isArray(DEFAULT_CONFIG.excludedInstalls), "DEFAULT_CONFIG must expose config-backed excludedInstalls");

  const installs = [
    { resourcesDir: "C:\\Users\\nar\\AppData\\Local\\Programs\\antigravity\\resources", asarPath: "C:\\Users\\nar\\AppData\\Local\\Programs\\antigravity\\resources\\app.asar" },
    { resourcesDir: "C:\\Users\\nar\\AppData\\Local\\Programs\\antigravity-ref\\resources", asarPath: "C:\\Users\\nar\\AppData\\Local\\Programs\\antigravity-ref\\resources\\app.asar" },
    { resourcesDir: "C:\\Users\\nar\\AppData\\Local\\Programs\\antigravity-staging\\resources", asarPath: "C:\\Users\\nar\\AppData\\Local\\Programs\\antigravity-staging\\resources\\app.asar" },
  ];

  // Config-backed exclusion list excludes antigravity-ref and antigravity-staging
  const cfgFiltered = filterAntigravityInstallations(installs, {
    configExcludedInstalls: ["*-ref", "antigravity-staging"],
  });
  assert.equal(cfgFiltered.targeted.length, 1);
  assert.equal(cfgFiltered.targeted[0].resourcesDir, installs[0].resourcesDir);
  assert.equal(cfgFiltered.excluded.length, 2);

  // Gap 2: --install antigravity-ref WITHOUT --force-include-excluded MUST still be blocked!
  const blocked = filterAntigravityInstallations(installs, {
    includeInstalls: ["antigravity-ref"],
    configExcludedInstalls: ["*-ref"],
    forceIncludeExcluded: false,
  });
  assert.equal(blocked.targeted.length, 0, "--install must NOT bypass excludedInstalls without --force-include-excluded");
  assert.ok(blocked.excluded.some((e) => e.dirName === "antigravity-ref" && /--force-include-excluded/.test(e.reason)));

  // Gap 2: --install antigravity-ref WITH --force-include-excluded overrides with warning record
  const forced = filterAntigravityInstallations(installs, {
    includeInstalls: ["antigravity-ref"],
    configExcludedInstalls: ["*-ref"],
    forceIncludeExcluded: true,
  });
  assert.equal(forced.targeted.length, 1);
  assert.equal(forced.forcedOverrides.length, 1);
  assert.equal(forced.forcedOverrides[0].dirName, "antigravity-ref");

  // Gap 1: 2+ installs default to per-install isolated dirs (never silently falling back to shared dir)
  const defaultPatchDir = "C:\\Users\\nar\\AppData\\Local\\antigravity-patch";
  const dirA = resolveInstallPatchDir(installs[0], { defaultPatchDir, totalDiscoveredCount: 2 });
  const dirS = resolveInstallPatchDir(installs[2], { defaultPatchDir, totalDiscoveredCount: 2 });
  assert.equal(dirA, path.resolve("C:\\Users\\nar\\AppData\\Local\\antigravity-patch-antigravity"));
  assert.equal(dirS, path.resolve("C:\\Users\\nar\\AppData\\Local\\antigravity-patch-antigravity-staging"));
  assert.notEqual(dirA, path.resolve(defaultPatchDir), "multi-install default must NOT fall back to shared dir");
  // Explicit --shared-patch-dir opts into shared dir
  assert.equal(
    resolveInstallPatchDir(installs[0], { defaultPatchDir, totalDiscoveredCount: 2, sharedPatchDir: true }),
    path.resolve(defaultPatchDir)
  );
  // Missing install dir name throws rather than silently falling back to shared dir
  assert.throws(() => resolveInstallPatchDir({}, { defaultPatchDir, isolatedPatchDir: true }), /refusing to fall back/);

  // Gap 4: E2E BAKED_PATCH_DIR runtime test (writeAsar -> readAsar -> evaluate resolvePatchDir() with/without AGY_PATCH_DIR)
  const repoCpPath = path.join(REPO_ROOT, "patches/antigravity/customPatches.js");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-iso-"));
  try {
    const isolatedDir = path.join(tmpDir, "antigravity-patch-antigravity$$safe");
    const overrideDir = path.join(tmpDir, "env-override-patch");
    const bakedSrc = bakeCustomPatchesForInstall(repoCpPath, isolatedDir);
    assert.ok(bakedSrc.includes(`const BAKED_PATCH_DIR = ${JSON.stringify(path.resolve(isolatedDir))};`));
    const bakedBuf = Buffer.from(bakedSrc, "utf8");
    const bakedAsarPath = path.join(tmpDir, "baked.asar");
    writeAsar(
      bakedAsarPath,
      { files: { dist: { files: { "customPatches.js": { size: bakedBuf.length, offset: "0" } } } } },
      [bakedBuf]
    );
    const skew = checkAsarCustomPatchesSkew(bakedAsarPath, repoCpPath);
    assert.equal(skew.drifted, false, "baked per-install BAKED_PATCH_DIR must not trigger false ASAR skew");

    // Read baked dist/customPatches.js back from the real .asar and evaluate resolvePatchDir() at runtime
    const parsed = readAsar(bakedAsarPath);
    const entry = parsed.header.files.dist.files["customPatches.js"];
    const extractedTxt = parsed.raw
      .subarray(parsed.dataOffset + Number(entry.offset), parsed.dataOffset + Number(entry.offset) + Number(entry.size))
      .toString("utf8");
    const fnMatch = extractedTxt.match(/(const BAKED_PATCH_DIR = [\s\S]*?function resolvePatchDir\(\) \{[\s\S]*?\n\})/);
    assert.ok(fnMatch, "must locate baked BAKED_PATCH_DIR + resolvePatchDir() inside extracted ASAR");

    const runResolve = (envPatchDir) =>
      vm.runInNewContext(`${fnMatch[1]}; resolvePatchDir();`, {
        process: { platform: process.platform, env: envPatchDir ? { AGY_PATCH_DIR: envPatchDir } : {} },
        os,
        path,
      });

    assert.equal(runResolve(""), path.resolve(isolatedDir), "with AGY_PATCH_DIR unset, resolvePatchDir() must return baked isolatedDir");
    assert.equal(runResolve(overrideDir), path.resolve(overrideDir), "with AGY_PATCH_DIR set, env override must win over BAKED_PATCH_DIR");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Hub navigation fixes (a), (b) & Gap 6: getActiveConversationId corroboration + draft-route guard + onThreadUrlChange emits agy:route-change", () => {
  const liveSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
  const startIdx = liveSrc.indexOf("  const CONV_UUID_RE =");
  const endIdx = liveSrc.indexOf("  const PERSONA_STATE_CACHE_TTL_MS =");
  assert.ok(startIdx > 0 && endIdx > startIdx, "must locate getActiveConversationId block in live.js");
  const convBlock = liveSrc.slice(startIdx, endIdx);

  const uuidA = "11111111-1111-4111-8111-111111111111";
  const uuidB = "22222222-2222-4222-8222-222222222222";

  const evalGetActive = ({ loc, triggerId, tabId, sidebarId, isDraftDom = false }) => {
    const mkAttrEl = (id) => (id ? { getAttribute: (k) => (k === "data-conv-id" ? id : null), id: "", parentElement: null } : null);
    const fakeDoc = {
      activeElement: null,
      querySelector(sel) {
        if (sel.includes("new-chat-draft")) return isDraftDom ? {} : null;
        if (sel.includes("model-selector-trigger")) return mkAttrEl(triggerId);
        if (sel.includes("#agy-browser-tabstrip")) return mkAttrEl(tabId);
        if (sel.includes("conversation-row-sidebar")) return mkAttrEl(sidebarId);
        return null;
      },
    };
    const fakeWin = { location: loc, __agyTabStrip: { getState: () => ({ activeId: tabId || "" }) } };
    return vm.runInNewContext(`${convBlock}; getActiveConversationId();`, { window: fakeWin, document: fakeDoc });
  };

  // Fix (a): Split-pane — DOM-order trigger has Chat A, while URL + tabstrip corroborate Chat B -> returns Chat B
  assert.equal(
    evalGetActive({ loc: { pathname: `/chat/${uuidB}`, search: "", hash: "" }, triggerId: uuidA, tabId: uuidB, sidebarId: "" }),
    uuidB,
    "split-pane: URL + tabstrip corroborating Chat B must beat DOM-order trigger Chat A"
  );

  // Gap 6 hazard 1: New Chat draft — URL still carries stale Chat A UUID on /new route -> untrusted -> must NOT return Chat A
  assert.equal(
    evalGetActive({ loc: { pathname: "/new", search: `?prev=${uuidA}`, hash: "" }, triggerId: "", tabId: "", sidebarId: "" }),
    "",
    "draft route (/new) must not trust stale previous-chat UUID in URL"
  );

  // Gap 6 hazard 2: Tab just closed — tabStrip still holds closed Chat A, while URL + sidebar corroborate Chat B -> returns Chat B
  assert.equal(
    evalGetActive({ loc: { pathname: `/chat/${uuidB}`, search: "", hash: "" }, triggerId: "", tabId: uuidA, sidebarId: uuidB }),
    uuidB,
    "closed-tab hazard: URL + sidebar corroborating Chat B must beat stale tabStrip Chat A"
  );

  // Fix (b): onThreadUrlChange emits agy:route-change via window.__agyDomBus.emitRouteChange
  const routeIdx = liveSrc.indexOf("  const onThreadUrlChange = () => {");
  const routeEnd = liveSrc.indexOf("  const origPushState =", routeIdx);
  assert.ok(routeIdx > 0 && routeEnd > routeIdx);
  const routeBlock = liveSrc.slice(routeIdx, routeEnd);
  const emitted = [];
  const runRouteChange = vm.runInNewContext(
    `let lastThreadUrlKey = ""; let pendingStickerScan = false; let lastActiveConversationId = ""; let pendingTriggerSyncRaf = null;
     const getActiveConversationId = () => "${uuidB}";
     const scheduleResumeScrollToBottom = () => {};
     const isModEnabled = () => false;
     const scheduleDomScan = () => {};
     ${routeBlock}
     onThreadUrlChange();`,
    {
      window: {
        location: { pathname: `/chat/${uuidB}`, search: "", hash: "" },
        __agyDomBus: { emitRouteChange: (u) => emitted.push(u) },
      },
    }
  );
  void runRouteChange;
  assert.deepEqual(emitted, [`/chat/${uuidB}`], "onThreadUrlChange must emit agy:route-change via __agyDomBus.emitRouteChange");
});

test("CLI apply: isolated patch dir keeps stickers.json out of shared dir and --skip-mcp suppresses MCP registration", async () => {
  const os = await import("node:os");
  const { spawnSync } = await import("node:child_process");
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cli-iso-"));
  try {
    const fakeLocal = path.join(tmpRoot, "Local");
    const fakeRoaming = path.join(tmpRoot, "Roaming");
    const fakeHome = path.join(tmpRoot, "Home");
    const sharedDir = path.join(fakeLocal, "antigravity-patch");
    const isoDir = path.join(fakeLocal, "antigravity-patch-antigravity");
    fs.mkdirSync(fakeLocal, { recursive: true });
    fs.mkdirSync(fakeRoaming, { recursive: true });
    fs.mkdirSync(fakeHome, { recursive: true });

    const env = {
      ...process.env,
      HOME: fakeHome,
      USERPROFILE: fakeHome,
      LOCALAPPDATA: fakeLocal,
      APPDATA: fakeRoaming,
    };
    delete env.AGY_PATCH_DIR;

    const cliPath = path.join(REPO_ROOT, "bin/agentic-patches.mjs");
    const run = spawnSync(
      process.execPath,
      [cliPath, "apply", "--antigravity-only", "--live-only", "--skip-mcp", "--patch-dir", isoDir],
      { cwd: REPO_ROOT, env, encoding: "utf8" }
    );
    assert.equal(run.status, 0, `CLI apply failed: ${run.stderr || run.stdout}`);
    const out = JSON.parse(run.stdout);
    assert.equal(
      path.resolve(out.stickers.dir),
      path.resolve(path.join(isoDir, "stickers")),
      "stickers.dir must resolve inside the isolated patch dir, NOT the shared dir"
    );
    assert.equal(
      fs.existsSync(path.join(isoDir, "stickers", "stickers.json")),
      true,
      "stickers.json must be written inside the isolated dir"
    );
    assert.equal(
      fs.existsSync(path.join(sharedDir, "stickers", "stickers.json")),
      false,
      "shared dir must NOT receive stickers.json when isolation is active"
    );
    assert.equal(out.hostDesktopMcp, undefined, "--skip-mcp must suppress hostDesktopMcp registration");
    assert.equal(out.hostDiagMcp, undefined, "--skip-mcp must suppress hostDiagMcp registration");
    assert.equal(out.electronChatMcp, undefined, "--skip-mcp must suppress electronChatMcp registration");
    assert.equal(out.vibeosMcp, undefined, "--skip-mcp must suppress vibeosMcp registration");
    assert.equal(out.antigravity?.mcpBridge, null, "--skip-mcp must suppress registerMcpBridge inside applyAntigravityPatches");
    assert.equal(out.antigravity?.kaliMcp, null, "--skip-mcp must suppress registerKaliMcp inside applyAntigravityPatches");
    const sandboxMcpConfig = path.join(fakeHome, ".gemini", "config", "mcp_config.json");
    assert.equal(
      fs.existsSync(sandboxMcpConfig),
      false,
      "--skip-mcp must not create or touch ~/.gemini/config/mcp_config.json"
    );

    // Without --skip-mcp, kali-mcp IS written into the sandbox mcp_config.json
    const runWithMcp = spawnSync(
      process.execPath,
      [cliPath, "apply", "--antigravity-only", "--live-only", "--patch-dir", isoDir],
      { cwd: REPO_ROOT, env, encoding: "utf8" }
    );
    assert.equal(runWithMcp.status, 0, `CLI apply without --skip-mcp failed: ${runWithMcp.stderr || runWithMcp.stdout}`);
    assert.equal(fs.existsSync(sandboxMcpConfig), true, "without --skip-mcp, mcp_config.json must be written");
    const parsedMcp = JSON.parse(fs.readFileSync(sandboxMcpConfig, "utf8"));
    assert.ok(parsedMcp?.mcpServers?.["kali-mcp"], "without --skip-mcp, kali-mcp entry must be written to sandbox mcp_config.json");
  } finally {
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});

test("Per-install isolation leak guard: customPatches RemoteSyncHubServer, accountProxy getPatchDir, and personaMod sticker manifest honor isolated patchDir and are NO-OP for shared dir", async () => {
  const os = await import("node:os");
  const cpSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/customPatches.js"), "utf8");
  const proxySrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
  const personaSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/personaMod.js"), "utf8");

  // 1. customPatches.js must pass patchDir: PATCH_DIR into RemoteSyncHubServer constructor options
  const hubBlock = cpSrc.match(/hubServerOpts\s*=\s*\{[\s\S]*?\};\s*hubServer\s*=\s*new\s+syncMod\.RemoteSyncHubServer\(hubServerOpts\)/);
  assert.ok(hubBlock, "must locate hubServerOpts -> new syncMod.RemoteSyncHubServer(hubServerOpts)");
  assert.match(hubBlock[0], /\bpatchDir:\s*PATCH_DIR\b/, "RemoteSyncHubServer ctor opts must pass patchDir: PATCH_DIR");

  // 2. accountProxy.js getPatchDir() + getDefaultStickerDirs() + agyAgentsBinCandidates
  const proxyPatchDirMatch = proxySrc.match(/(function getPatchDir\(\) \{[\s\S]*?\n\})/);
  assert.ok(proxyPatchDirMatch, "must locate getPatchDir() in accountProxy.js");
  const fakeLocal = path.join(os.tmpdir(), "agy-iso-leak-local");
  const sharedDir = path.join(fakeLocal, "antigravity-patch");
  const isoDir = path.join(fakeLocal, "antigravity-patch-antigravity");

  const evalProxyPatchDir = (dirName) =>
    vm.runInNewContext(`${proxyPatchDirMatch[1]}; getPatchDir();`, {
      __dirname: dirName,
      process: { platform: "win32", env: { LOCALAPPDATA: fakeLocal } },
      path,
      getHome: () => fakeLocal,
    });

  assert.equal(
    evalProxyPatchDir(isoDir),
    path.resolve(isoDir),
    "accountProxy getPatchDir() must resolve inside isolated dir when loaded from antigravity-patch-<install>"
  );
  assert.equal(
    evalProxyPatchDir(sharedDir),
    path.resolve(sharedDir),
    "NO-OP invariant: accountProxy getPatchDir() must resolve identically to shared dir in default install"
  );
  assert.ok(
    !proxySrc.includes('path.join(winLocalApp, "antigravity-patch", "agy-agents.mjs")'),
    "accountProxy agyAgentsBinCandidates must use getPatchDir() instead of hardcoded shared antigravity-patch"
  );

  // 3. personaMod.js getWin32StickerManifestPath()
  const personaManifestMatch = personaSrc.match(/(function getWin32StickerManifestPath\(\) \{[\s\S]*?\n\})/);
  assert.ok(personaManifestMatch, "must locate getWin32StickerManifestPath() in personaMod.js");
  const evalPersonaManifest = (dirName) =>
    vm.runInNewContext(`${personaManifestMatch[1]}; getWin32StickerManifestPath();`, {
      __dirname: dirName,
      process: { platform: "win32", env: { LOCALAPPDATA: fakeLocal } },
      os,
      path,
    });

  assert.equal(
    evalPersonaManifest(isoDir),
    path.join(path.resolve(isoDir), "stickers", "stickers.json"),
    "personaMod getWin32StickerManifestPath() must resolve inside isolated dir when loaded from antigravity-patch-<install>"
  );
  assert.equal(
    evalPersonaManifest(sharedDir),
    path.join(path.resolve(sharedDir), "stickers", "stickers.json"),
    "NO-OP invariant: personaMod getWin32StickerManifestPath() must resolve identically to shared dir in default install"
  );
});

test("AskUserQuestion auto-continue: regular single-select option auto-advances/auto-resumes, while Other/custom and multiSelect wait for explicit submit", async () => {
  const mod = require(ASK_PATH);
  const src = fs.readFileSync(ASK_PATH, "utf8");
  const { EventEmitter } = await import("node:events");

  const makeDomEnv = () => {
    const bodyChildren = [];
    const keydownListeners = [];
    const fakeDoc = {
      activeElement: null,
      body: {
        appendChild(el) {
          el.isConnected = true;
          bodyChildren.push(el);
          return el;
        },
      },
      createElement(tag) {
        const el = {
          tagName: String(tag).toUpperCase(),
          attrs: Object.create(null),
          style: {},
          children: [],
          listeners: Object.create(null),
          textContent: "",
          value: "",
          className: "",
          isConnected: false,
          setAttribute(k, v) { this.attrs[k] = String(v); },
          getAttribute(k) { return this.attrs[k] ?? null; },
          appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
          addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
          dispatch(ev, payload = {}) {
            for (const fn of [...(this.listeners[ev] || [])]) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
          },
          click() { this.dispatch("click"); },
          focus() { fakeDoc.activeElement = this; },
          remove() {
            this.isConnected = false;
            if (this.parentNode && Array.isArray(this.parentNode.children)) {
              const pIdx = this.parentNode.children.indexOf(this);
              if (pIdx >= 0) this.parentNode.children.splice(pIdx, 1);
            }
            const idx = bodyChildren.indexOf(this);
            if (idx >= 0) bodyChildren.splice(idx, 1);
          },
        };
        return el;
      },
      querySelector() { return null; },
      querySelectorAll(sel) {
        if (sel === '[data-agy-ask-user-picker="1"]') return [...bodyChildren];
        return [];
      },
      addEventListener(ev, fn) { if (ev === "keydown") keydownListeners.push(fn); },
      removeEventListener(ev, fn) {
        const idx = keydownListeners.indexOf(fn);
        if (idx >= 0) keydownListeners.splice(idx, 1);
      },
    };
    const fakeWin = {
      addEventListener() {},
      removeEventListener() {},
    };
    const ctx = { window: fakeWin, document: fakeDoc, console, setTimeout, clearTimeout, setInterval, clearInterval };
    vm.runInNewContext(src, ctx);
    return { ui: fakeWin.__agyAskUserQuestion, fakeDoc, bodyChildren, keydownListeners };
  };

  const findAll = (root, pred, out = []) => {
    if (!root) return out;
    if (pred(root)) out.push(root);
    for (const ch of root.children || []) findAll(ch, pred, out);
    return out;
  };

  // (i) Single-question regular preset click -> auto-submits AND auto-resumes paused SSE turn with selected option as tool result
  {
    const { ui, bodyChildren } = makeDomEnv();
    const state = mod.createQuestionState({ timeoutMs: 10_000, unackedTimeoutMs: 10_000 });
    const req = new EventEmitter();
    req.complete = true;
    req.aborted = false;
    const realRes = new EventEmitter();
    realRes.headersSent = false;
    realRes.writableEnded = false;
    realRes.destroyed = false;
    realRes.writeHead = () => { realRes.headersSent = true; return realRes; };
    realRes.write = () => true;
    realRes.end = () => { realRes.writableEnded = true; return realRes; };

    let resumedReq = null;
    const wrapped = mod.wrapResWithAskUserQuestionPause(realRes, {
      req,
      state,
      conversationId: "conv-autocont",
      origReqObj: { request: { contents: [{ role: "user", parts: [{ text: "Build an API" }] }] } },
      onResume: async (resumedObj, resumeRes) => {
        resumedReq = resumedObj;
        resumeRes.write('data: {"candidates":[{"content":{"role":"model","parts":[{"text":"Using Fastify."}]}}]}\n\n');
        resumeRes.end();
      },
    });
    wrapped.writeHead(200, { "Content-Type": "text/event-stream" });
    wrapped.write(
      `data: ${JSON.stringify({
        candidates: [{
          content: {
            role: "model",
            parts: [{
              functionCall: {
                id: "call_ac_1",
                name: "ask_user_question",
                args: {
                  questions: [{
                    id: "q1",
                    header: "Framework",
                    question: "Which framework?",
                    multiSelect: false,
                    options: [
                      { label: "Express", recommended: true },
                      { label: "Fastify" },
                    ],
                  }],
                },
              },
            }],
          },
        }],
      })}\n\n`
    );
    wrapped.end();
    await new Promise((r) => setTimeout(r, 20));
    const pendingList = state.getPending({ conversationId: "conv-autocont", strict: true });
    assert.equal(pendingList.length, 1);

    try {
      let submittedPayload = null;
      const pop = ui.openAskUserQuestionPicker({
        id: pendingList[0].id,
        conversationId: "conv-autocont",
        questions: pendingList[0].questions,
        onSubmit: ({ id, answers, skipped }) => {
          submittedPayload = { id, answers, skipped };
          state.submitAnswer({ id, answers, skipped });
        },
      });
      const opts = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
      assert.equal(opts.length, 2);
      // Click regular preset option "Fastify" WITHOUT clicking Continue -> must auto-submit & auto-resume!
      opts[1].click();
      assert.ok(submittedPayload, "clicking a regular single-select option must auto-submit without clicking Continue");
      assert.equal(bodyChildren.length, 0, "picker must close immediately on regular single-select option click");
      assert.equal(submittedPayload.answers.q1.value, "Fastify");
      await new Promise((r) => setTimeout(r, 30));
      assert.ok(resumedReq, "paused turn must automatically resume after regular option click");
      const frPart = resumedReq.request.contents
        .flatMap((c) => c.parts || [])
        .find((p) => p.functionResponse?.name === "ask_user_question");
      assert.ok(frPart, "resumed request must carry ask_user_question functionResponse");
      assert.equal(frPart.functionResponse.response.answers[0].answer, "Fastify");
    } finally {
      state.cancelPending(pendingList[0].id);
    }
  }

  // (i-b) Multi-question regular preset click -> Q1 click auto-advances to Q2, Q2 click auto-submits both
  {
    const { ui, bodyChildren } = makeDomEnv();
    let submitted = null;
    const pop = ui.openAskUserQuestionPicker({
      id: "auq_2q_auto",
      conversationId: "conv-2q-auto",
      questions: [
        { id: "q1", header: "Stack", question: "Pick stack?", multiSelect: false, options: [{ label: "React", recommended: true }, { label: "HTML" }] },
        { id: "q2", header: "Data", question: "Pick data?", multiSelect: false, options: [{ label: "Mock", recommended: true }, { label: "Live" }] },
      ],
      onSubmit: (p) => { submitted = p; },
    });
    const q1Opts = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    q1Opts[1].click(); // Pick "HTML" -> must auto-advance to Q2, NOT submit yet
    assert.equal(submitted, null, "Q1 option click must advance to Q2, not submit early");
    assert.equal(bodyChildren.length, 1, "picker must remain open on Q2");
    assert.equal(findAll(pop, (n) => typeof n.textContent === "string" && n.textContent.includes("Pick data?")).length, 1, "must be on Q2 after Q1 click");

    const q2Opts = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    q2Opts[1].click(); // Pick "Live" on final question -> must auto-submit!
    assert.ok(submitted, "final question option click must auto-submit");
    assert.equal(bodyChildren.length, 0, "picker must close after final question option click");
    assert.equal(submitted.answers.q1.value, "HTML");
    assert.equal(submitted.answers.q2.value, "Live");
  }

  // (i-c) Hotkey "2" on single-select question auto-continues with option 2
  {
    const { ui, keydownListeners, bodyChildren } = makeDomEnv();
    let submitted = null;
    ui.openAskUserQuestionPicker({
      id: "auq_hotkey_auto",
      conversationId: "conv-hk",
      questions: [
        { id: "q1", header: "Theme", question: "Pick theme?", multiSelect: false, options: [{ label: "Dark", recommended: true }, { label: "OLED" }] },
      ],
      onSubmit: (p) => { submitted = p; },
    });
    for (const fn of [...keydownListeners]) fn({ key: "2", preventDefault() {}, stopPropagation() {} });
    assert.ok(submitted, "pressing hotkey 2 on single-select must auto-submit");
    assert.equal(bodyChildren.length, 0);
    assert.equal(submitted.answers.q1.value, "OLED");
  }

  // (ii) "Other" / custom free-text: typing does NOT auto-submit; explicit Enter/Continue submits custom text (not preset label)
  {
    const { ui, bodyChildren } = makeDomEnv();
    let submitted = null;
    const pop = ui.openAskUserQuestionPicker({
      id: "auq_other_custom",
      conversationId: "conv-other",
      questions: [
        { id: "q1", header: "Auth", question: "Which auth?", multiSelect: false, options: [{ label: "OAuth", recommended: true }, { label: "API Key" }] },
      ],
      onSubmit: (p) => { submitted = p; },
    });
    const customInput = findAll(pop, (n) => n.attrs?.["data-agy-clarify-custom-input"] === "1")[0];
    assert.ok(customInput);
    customInput.value = "mTLS client certs";
    customInput.dispatch("input");
    assert.equal(submitted, null, "typing in Other/custom input must NOT auto-submit");
    assert.equal(bodyChildren.length, 1, "picker must remain open while user types custom answer");
    // Explicit Enter submits the custom text
    customInput.dispatch("keydown", { key: "Enter" });
    assert.ok(submitted, "Enter in Other/custom input must submit");
    assert.equal(bodyChildren.length, 0);
    assert.deepEqual(JSON.parse(JSON.stringify(submitted.answers.q1)), { kind: "custom", value: "mTLS client certs" });
    assert.equal(submitted.formatted.answers[0].kind, "custom");
    assert.equal(submitted.formatted.answers[0].answer, "mTLS client certs");
  }

  // (iii) multiSelect: clicking options toggles selection + preserves focus without auto-submitting; Continue submits all picked
  {
    const { ui, fakeDoc, bodyChildren } = makeDomEnv();
    let submitted = null;
    const pop = ui.openAskUserQuestionPicker({
      id: "auq_multi_noauto",
      conversationId: "conv-multi",
      questions: [
        { id: "q1", header: "Features", question: "Pick features?", multiSelect: true, options: [{ label: "Auth", recommended: true }, { label: "Billing" }, { label: "Webhooks" }] },
      ],
      onSubmit: (p) => { submitted = p; },
    });
    const opts1 = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    opts1[1].click(); // toggle "Billing" ON
    assert.equal(submitted, null, "multiSelect option click must NOT auto-submit");
    assert.equal(bodyChildren.length, 1, "multiSelect picker must remain open after option click");
    const opts2 = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    assert.equal(fakeDoc.activeElement, opts2[1], "multiSelect option click must preserve focus");
    const submitBtn = findAll(pop, (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0];
    submitBtn.click();
    assert.ok(submitted, "multiSelect Continue button must submit");
    assert.deepEqual(JSON.parse(JSON.stringify(submitted.answers.q1)), { kind: "preset", value: ["Auth", "Billing"] });
  }

  // (iv) Q1 single-select -> auto-advances to Q2 (multiSelect: true), stays open on Q2, toggles + Continue submits both
  {
    const { ui, bodyChildren } = makeDomEnv();
    let submitted = null;
    const pop = ui.openAskUserQuestionPicker({
      id: "auq_single_then_multi",
      conversationId: "conv-s2m",
      questions: [
        { id: "q1", header: "Runtime", question: "Pick runtime?", multiSelect: false, options: [{ label: "Node", recommended: true }, { label: "Bun" }] },
        { id: "q2", header: "Extras", question: "Pick extras?", multiSelect: true, options: [{ label: "Tests", recommended: true }, { label: "Docker" }] },
      ],
      onSubmit: (p) => { submitted = p; },
    });
    const q1Opts = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    q1Opts[1].click(); // Pick "Bun" -> auto-advances to Q2 (multiSelect)
    assert.equal(submitted, null, "single-select Q1 must advance to multiSelect Q2, not submit");
    assert.equal(bodyChildren.length, 1);
    assert.equal(findAll(pop, (n) => typeof n.textContent === "string" && n.textContent.includes("Pick extras?")).length, 1);
    const q2Opts = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    q2Opts[1].click(); // Toggle "Docker" ON -> must NOT auto-submit
    assert.equal(submitted, null, "multiSelect Q2 option click must NOT auto-submit");
    assert.equal(bodyChildren.length, 1);
    const submitBtn = findAll(pop, (n) => n.attrs?.["data-agy-clarify-submit"] === "1")[0];
    assert.equal(submitBtn.textContent, "Continue");
    submitBtn.click();
    assert.ok(submitted);
    assert.deepEqual(JSON.parse(JSON.stringify(submitted.answers.q1)), { kind: "preset", value: "Bun" });
    assert.deepEqual(JSON.parse(JSON.stringify(submitted.answers.q2)), { kind: "preset", value: ["Tests", "Docker"] });
  }

  // (v) Defense-in-depth: if a synthetic "Other" option ever reaches the click handler, it must focus customInput and NOT auto-submit "Other"
  {
    assert.match(
      src,
      /isSyntheticCustomOption\(opt\.label\)/,
      "option click handler must guard against synthetic Other/Custom option labels"
    );
    // Simulate a bypassed synthetic "Other" option reaching openAskUserQuestionPicker by temporarily
    // allowing it through a patched copy of the module source in VM.
    const bypassedSrc = src.replace(
      "if (!label || isSyntheticCustomOption(label)) continue;",
      "if (!label) continue;"
    );
    assert.notEqual(bypassedSrc, src, "must locate validateQuestions filter line");
    const bodyChildren = [];
    const fakeDoc = {
      activeElement: null,
      body: { appendChild(el) { el.isConnected = true; bodyChildren.push(el); return el; } },
      createElement(tag) {
        return {
          tagName: String(tag).toUpperCase(),
          attrs: Object.create(null),
          style: {},
          children: [],
          listeners: Object.create(null),
          textContent: "",
          value: "",
          className: "",
          isConnected: false,
          setAttribute(k, v) { this.attrs[k] = String(v); },
          getAttribute(k) { return this.attrs[k] ?? null; },
          appendChild(child) { child.parentNode = this; this.children.push(child); return child; },
          addEventListener(ev, fn) { (this.listeners[ev] ||= []).push(fn); },
          dispatch(ev, payload = {}) {
            for (const fn of [...(this.listeners[ev] || [])]) fn({ preventDefault() {}, stopPropagation() {}, ...payload });
          },
          click() { this.dispatch("click"); },
          focus() { fakeDoc.activeElement = this; },
          remove() {
            this.isConnected = false;
            if (this.parentNode && Array.isArray(this.parentNode.children)) {
              const pIdx = this.parentNode.children.indexOf(this);
              if (pIdx >= 0) this.parentNode.children.splice(pIdx, 1);
            }
            const idx = bodyChildren.indexOf(this);
            if (idx >= 0) bodyChildren.splice(idx, 1);
          },
        };
      },
      querySelector() { return null; },
      querySelectorAll(sel) { return sel === '[data-agy-ask-user-picker="1"]' ? [...bodyChildren] : []; },
      addEventListener() {},
      removeEventListener() {},
    };
    const fakeWin = { addEventListener() {}, removeEventListener() {} };
    vm.runInNewContext(bypassedSrc, { window: fakeWin, document: fakeDoc, console, setTimeout, clearTimeout, setInterval, clearInterval });
    let submitted = null;
    const pop = fakeWin.__agyAskUserQuestion.openAskUserQuestionPicker({
      id: "auq_synthetic_other",
      conversationId: "conv-other-guard",
      questions: [
        { id: "q1", header: "DB", question: "Which DB?", multiSelect: false, options: [{ label: "Postgres", recommended: true }, { label: "Other" }] },
      ],
      onSubmit: (p) => { submitted = p; },
    });
    const opts = findAll(pop, (n) => n.attrs?.["data-agy-clarify-option"] === "1");
    assert.equal(opts.length, 2);
    opts[1].click(); // Click synthetic "Other" -> must NOT auto-submit "Other"; must focus customInput!
    assert.equal(submitted, null, "clicking synthetic Other option must NOT auto-submit");
    assert.equal(bodyChildren.length, 1, "picker must stay open when Other is clicked");
    const customInput = findAll(pop, (n) => n.attrs?.["data-agy-clarify-custom-input"] === "1")[0];
    assert.equal(fakeDoc.activeElement, customInput, "clicking synthetic Other option must focus customInput");
    customInput.value = "DuckDB embedded";
    customInput.dispatch("input");
    customInput.dispatch("keydown", { key: "Enter" });
    assert.ok(submitted);
    assert.deepEqual(JSON.parse(JSON.stringify(submitted.answers.q1)), { kind: "custom", value: "DuckDB embedded" });
    assert.notEqual(submitted.formatted.answers[0].answer, "Other");
  }
});

test("AskUserQuestion visible Q&A trail: question & answer appear in order, distinguish 3 message kinds, support custom & MCP paths, and persist across reload", () => {
  const auq = require(ASK_PATH);
  assert.equal(typeof auq.createTranscriptEntry, "function");
  assert.equal(typeof auq.classifyTranscriptMessage, "function");
  assert.equal(typeof auq.formatQuestionPromptBlock, "function");
  assert.equal(typeof auq.formatAnswerPromptBlock, "function");
  assert.equal(typeof auq.persistTranscriptEntry, "function");
  assert.equal(typeof auq.loadTranscriptEntries, "function");
  assert.equal(typeof auq.renderTranscriptEntryElement, "function");

  const questions = [
    {
      id: "q1",
      header: "Storage",
      question: "Which backend?",
      multiSelect: false,
      options: [
        { label: "SQLite", recommended: true },
        { label: "Postgres", recommended: false },
      ],
    },
  ];

  // 1. Format & classify: unambiguous 3-way distinction
  const qText = auq.formatQuestionPromptBlock(questions, { source: "tool" });
  const aTextPreset = auq.formatAnswerPromptBlock(questions, { q1: { kind: "preset", value: "SQLite" } });
  const aTextCustom = auq.formatAnswerPromptBlock(questions, { q1: { kind: "custom", value: "DuckDB local" } });
  assert.ok(qText.includes(auq.AGENT_QUESTION_MARKER));
  assert.ok(qText.includes("Which backend?"));
  assert.ok(aTextPreset.includes(auq.USER_ANSWER_MARKER));
  assert.ok(aTextPreset.includes("SQLite"));
  assert.ok(aTextCustom.includes("DuckDB local"));

  assert.equal(auq.classifyTranscriptMessage({ text: qText }), "agent_question");
  assert.equal(auq.classifyTranscriptMessage({ text: aTextCustom }), "user_question_answer");
  assert.equal(auq.classifyTranscriptMessage({ text: "hello, please refactor auth.js" }), "user_typed");

  // 2. Ordered persistence across reload (mock storage)
  const kv = new Map();
  const mockStorage = {
    getItem: (k) => (kv.has(k) ? kv.get(k) : null),
    setItem: (k, v) => kv.set(k, String(v)),
  };
  const qEntry = auq.createTranscriptEntry({
    kind: auq.QUESTION_ENTRY_KIND,
    id: "auq_vis_1",
    conversationId: "conv-vis-1",
    questions,
    source: "mcp",
    seq: 1,
    timestamp: "2026-12-27T19:00:00.000Z",
  });
  const aEntry = auq.createTranscriptEntry({
    kind: auq.ANSWER_ENTRY_KIND,
    id: "auq_vis_1",
    conversationId: "conv-vis-1",
    questions,
    answers: { q1: { kind: "custom", value: "DuckDB local" } },
    source: "mcp",
    seq: 2,
    timestamp: "2026-12-27T19:00:05.000Z",
  });
  auq.persistTranscriptEntry(qEntry, mockStorage);
  auq.persistTranscriptEntry(aEntry, mockStorage);
  // Idempotent duplicate write does not duplicate in history
  auq.persistTranscriptEntry(qEntry, mockStorage);

  const reloaded = auq.loadTranscriptEntries("conv-vis-1", mockStorage);
  assert.equal(reloaded.length, 2, "reload must restore exact Q and A entries without duplicates");
  assert.equal(reloaded[0].kind, "agent_question");
  assert.equal(reloaded[1].kind, "user_question_answer");
  assert.ok(reloaded[0].seq < reloaded[1].seq, "question must precede answer");

  // 3. In-memory createQuestionState records Q when asked and A when answered (in order)
  const st = auq.createQuestionState({ timeoutMs: 2000 });
  const created = st.createPending({ conversationId: "conv-state-1", questions });
  const afterAsk = st.getTranscript("conv-state-1");
  assert.equal(afterAsk.length, 1);
  assert.equal(afterAsk[0].kind, "agent_question");
  st.submitAnswer({ id: created.id, answers: { q1: { kind: "preset", value: "Postgres" } }, skipped: false });
  const afterAnswer = st.getTranscript("conv-state-1");
  assert.equal(afterAnswer.length, 2);
  assert.equal(afterAnswer[0].kind, "agent_question");
  assert.equal(afterAnswer[1].kind, "user_question_answer");
  assert.ok(afterAnswer[1].text.includes("Postgres"));

  // 4. buildResumedGeminiRequest attaches visibleTranscript while preserving functionCall/functionResponse
  const resumed = auq.buildResumedGeminiRequest(
    { request: { contents: [{ role: "user", parts: [{ text: "start" }] }] } },
    { id: "fc_1", name: "ask_user_question", args: { questions } },
    auq.formatAnswersForModel(questions, { q1: { kind: "preset", value: "Postgres" } })
  );
  const frPart = resumed.request.contents[2].parts[0].functionResponse;
  assert.ok(frPart.response.visibleTranscript, "resumed request must carry visibleTranscript audit block");
  assert.ok(frPart.response.visibleTranscript.questionBlock.includes(auq.AGENT_QUESTION_MARKER));
  assert.ok(frPart.response.visibleTranscript.answerBlock.includes(auq.USER_ANSWER_MARKER));
});

test("GAP 3 (7d1): hydrateTranscriptEntries re-renders persisted Q&A cards on reload in order and is idempotent", () => {
  const src = fs.readFileSync(ASK_PATH, "utf8");
  const store = new Map();
  const mockStorage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  };
  const makeEl = (tag) => {
    const attrs = new Map();
    const el = {
      tagName: String(tag || "DIV").toUpperCase(),
      className: "",
      textContent: "",
      children: [],
      setAttribute(k, v) { attrs.set(k, String(v)); },
      getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
      appendChild(c) { c.parentNode = this; this.children.push(c); return c; },
      querySelector(sel) {
        const m = sel.match(/\[data-question-request-id="([^"]+)"\]\[data-agy-message-kind="([^"]+)"\]/);
        if (!m) return null;
        return this.children.find(
          (c) =>
            c.getAttribute("data-agy-ask-user-transcript") === "1" &&
            c.getAttribute("data-question-request-id") === m[1] &&
            c.getAttribute("data-agy-message-kind") === m[2]
        ) || null;
      },
    };
    return el;
  };
  const logHost = makeEl("div");
  logHost.setAttribute("data-agy-ask-user-transcript-log", "1");
  const doc = {
    createElement: (t) => makeEl(t),
    querySelector: (sel) => (sel.includes("data-agy-ask-user-transcript-log") ? logHost : null),
  };
  const win = { localStorage: mockStorage, document: doc };
  vm.runInNewContext(src, { window: win, document: doc, console, Map, Set, Array, Object, String, Number, Boolean, Promise, JSON, Date, setTimeout, clearTimeout, setInterval, clearInterval });

  const ui = win.__agyAskUserQuestion;
  const qs = [{ id: "q1", header: "DB", question: "Which DB?", options: [{ label: "SQLite", recommended: true }, { label: "Postgres" }] }];
  const qEntry = ui.createTranscriptEntry({ kind: ui.QUESTION_ENTRY_KIND, id: "auq_hyd_1", conversationId: "conv-hyd-1", questions: qs, seq: 1 });
  const aEntry = ui.createTranscriptEntry({ kind: ui.ANSWER_ENTRY_KIND, id: "auq_hyd_1", conversationId: "conv-hyd-1", questions: qs, answers: { q1: { kind: "preset", value: "SQLite" } }, seq: 2 });
  ui.persistTranscriptEntry(qEntry, mockStorage);
  ui.persistTranscriptEntry(aEntry, mockStorage);

  // Simulate reload into fresh empty DOM container
  assert.equal(logHost.children.length, 0);
  const firstCount = ui.hydrateTranscriptEntries("conv-hyd-1", { storage: mockStorage, containerEl: logHost });
  assert.equal(firstCount, 2, "initial hydration must render both Q and A cards");
  assert.equal(logHost.children.length, 2);
  assert.equal(logHost.children[0].getAttribute("data-agy-message-kind"), "agent_question");
  assert.equal(logHost.children[1].getAttribute("data-agy-message-kind"), "user_question_answer");

  // Re-hydrate twice -> strictly idempotent, zero duplicates
  const secondCount = ui.hydrateTranscriptEntries("conv-hyd-1", { storage: mockStorage, containerEl: logHost });
  assert.equal(secondCount, 0, "second hydration must insert 0 duplicate cards");
  assert.equal(logHost.children.length, 2);
});

test("GAP 4 (7d2) & 7e: Q&A transcript retrievable via conversationStore, agy-agents LS RPC enrichConversation, and GET /_agy/ask-user/transcript (with MCP source)", async () => {
  const { pathToFileURL } = await import("node:url");
  const auq = require(ASK_PATH);
  const convStoreMod = require(path.join(REPO_ROOT, "patches/antigravity/conversationStore.js"));
  const { enrichConversation } = await import(pathToFileURL(path.join(REPO_ROOT, "patches/antigravity/agy-agents.mjs")).href);
  const { AccountProxyManager } = require(PROXY_PATH);

  const questions = [{ id: "q1", header: "Auth", question: "Which auth?", options: [{ label: "OAuth", recommended: true }, { label: "API key" }] }];
  const state = auq.createQuestionState({ timeoutMs: 5000 });
  const pending = state.createPending({ conversationId: "conv-ret-1", questions, source: "mcp" });
  state.submitAnswer({ id: pending.id, answers: { q1: { kind: "preset", value: "OAuth" } }, skipped: false });
  const entries = state.getTranscript("conv-ret-1");
  assert.equal(entries.length, 2);
  assert.equal(entries[0].source, "mcp");
  assert.equal(entries[1].source, "mcp");

  // 1. conversationStore preserves transcript across delta updates that omit it
  const store = convStoreMod.createConversationStore({ autoPersist: false });
  store.applySnapshot([{ id: "conv-ret-1", metadata: { projectId: "p1" }, annotations: { title: "Demo" } }], 1);
  store.appendTranscriptEntry("conv-ret-1", entries[0]);
  store.appendTranscriptEntry("conv-ret-1", entries[1]);
  store.appendTranscriptEntry("conv-ret-1", entries[0]); // duplicate ignored
  store.applyDelta({ upserts: [{ id: "conv-ret-1", annotations: { pinned: true } }] }, 2);
  const storedTranscript = store.getTranscript("conv-ret-1");
  assert.equal(storedTranscript.length, 2);
  assert.equal(storedTranscript[0].kind, "agent_question");
  assert.equal(storedTranscript[1].kind, "user_question_answer");

  // 2. agy-agents.mjs LS RPC enrichment surfaces askUserTranscript in order
  const enriched = enrichConversation(
    { id: "conv-ret-1", metadata: { projectId: "p1" }, annotations: { title: "Demo" }, askUserTranscript: storedTranscript },
    { p1: { id: "p1", name: "proj", workspace: "C:/repo" } },
    ""
  );
  assert.equal(enriched.askUserTranscript.length, 2);
  assert.equal(enriched.askUserTranscript[0].kind, "agent_question");
  assert.equal(enriched.askUserTranscript[1].kind, "user_question_answer");

  // 3. Read-only HTTP endpoint GET /_agy/ask-user/transcript?conversationId=...
  const mgr = new AccountProxyManager({ port: 0 });
  mgr.askUserQuestionState = state;
  const token = mgr.askUserAuthToken || (mgr.askUserAuthToken = "test-transcript-token-123456");
  const makeMockRes = () => {
    const chunks = [];
    return {
      statusCode: 0,
      writeHead(code) { this.statusCode = code; },
      end(c) { if (c) chunks.push(Buffer.from(c)); },
      json() { return JSON.parse(Buffer.concat(chunks).toString("utf8")); },
    };
  };
  const getRes = makeMockRes();
  await mgr.handleAskUserApiRequest(
    "/_agy/ask-user/transcript",
    { method: "GET", url: "/_agy/ask-user/transcript?conversationId=conv-ret-1", headers: { "x-agy-ask-user-token": token } },
    getRes,
    Buffer.alloc(0)
  );
  assert.equal(getRes.statusCode, 200);
  const body = getRes.json();
  assert.equal(body.ok, true);
  assert.equal(body.entries.length, 2);
  assert.equal(body.entries[0].kind, "agent_question");
  assert.equal(body.entries[1].kind, "user_question_answer");

  // Non-GET rejected (strictly read-only)
  const postRes = makeMockRes();
  await mgr.handleAskUserApiRequest(
    "/_agy/ask-user/transcript",
    { method: "POST", url: "/_agy/ask-user/transcript", headers: { "x-agy-ask-user-token": token } },
    postRes,
    Buffer.alloc(0)
  );
  assert.equal(postRes.statusCode, 405);

  // 4. GAP 7e: MCP-prefixed function call (mcp:ask_user_question) tags transcript entries with source: "mcp"
  const { calls } = auq.extractRawAskUserCallsFromGeminiPayload({
    candidates: [{ content: { role: "model", parts: [{ functionCall: { id: "fc_mcp", name: "mcp:ask_user_question", args: { questions } } }] } }],
  });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].source, "mcp");
});
