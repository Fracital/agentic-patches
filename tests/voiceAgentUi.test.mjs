import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");
const VOICE_UI_PATH = path.join(REPO_ROOT, "patches/antigravity/voiceAgentUi.js");

const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");
const voiceMod = require(VOICE_UI_PATH);

function createFakeEl(tagName = "div") {
  const listeners = new Map();
  const attrs = new Map();
  const children = [];
  const el = {
    tagName: String(tagName).toUpperCase(),
    className: "",
    id: "",
    type: "",
    value: "",
    checked: false,
    disabled: false,
    hidden: false,
    title: "",
    textContent: "",
    isConnected: true,
    parentNode: null,
    get parentElement() { return this.parentNode; },
    children,
    style: {},
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    hasAttribute(k) { return attrs.has(k); },
    appendChild(child) {
      if (child) {
        child.parentNode = el;
        children.push(child);
      }
      return child;
    },
    remove() {
      this.isConnected = false;
      if (this.parentNode) {
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
      }
    },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      if (!listeners.has(key)) listeners.set(key, []);
      listeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      const arr = listeners.get(key) || [];
      listeners.set(key, arr.filter((f) => f !== fn));
    },
    dispatchEvent(ev) {
      ev.target = ev.target || el;
      const capKey = `${ev.type}:cap`;
      for (const fn of [...(listeners.get(capKey) || [])]) fn(ev);
      const bubKey = `${ev.type}:bub`;
      for (const fn of [...(listeners.get(bubKey) || [])]) fn(ev);
      return !ev.defaultPrevented;
    },
    click() {
      el.clicked = (el.clicked || 0) + 1;
      el.dispatchEvent({ type: "click", preventDefault() {}, stopPropagation() {} });
    },
    focus() {},
    closest(sel) {
      if (sel === "button" && this.tagName === "BUTTON") return this;
      if (this.parentNode?.closest) return this.parentNode.closest(sel);
      return null;
    },
    querySelector(sel) {
      if (sel === ".agy-voice-pill-dot") return children.find((c) => c.className === "agy-voice-pill-dot") || null;
      if (sel === ".agy-voice-pill-text") return children.find((c) => c.className === "agy-voice-pill-text") || null;
      return null;
    },
    querySelectorAll() { return []; },
  };
  return el;
}

function makeFakeEnv({ micBtn, textarea, sendBtn, stopBtn, assistantEl } = {}) {
  const winListeners = new Map();
  const root = createFakeEl("html");
  const body = createFakeEl("body");
  const composer = createFakeEl("div");
  composer.className = "surface-composer-card";
  const allBtns = [micBtn, sendBtn, stopBtn].filter(Boolean);
  composer.querySelector = (sel) => {
    if (sel === "textarea" && textarea) return textarea;
    return null;
  };
  composer.querySelectorAll = (sel) => (sel === "button" ? allBtns : []);
  if (textarea) {
    textarea.closest = (sel) => (String(sel).includes("surface-composer-card") ? composer : null);
  }
  const win = {
    PointerEvent: function PointerEvent() {},
    Event: function Event(type, init) { this.type = type; this.bubbles = Boolean(init?.bubbles); },
    KeyboardEvent: function KeyboardEvent(type, init) { this.type = type; this.key = init?.key; this.code = init?.code; this.bubbles = Boolean(init?.bubbles); },
    addEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      if (!winListeners.has(key)) winListeners.set(key, []);
      winListeners.get(key).push(fn);
    },
    removeEventListener(type, fn, capture = false) {
      const key = `${type}:${capture ? "cap" : "bub"}`;
      const arr = winListeners.get(key) || [];
      winListeners.set(key, arr.filter((f) => f !== fn));
    },
    fire(ev, capture = true) {
      const key = `${ev.type}:${capture ? "cap" : "bub"}`;
      for (const fn of [...(winListeners.get(key) || [])]) fn(ev);
    },
  };
  const doc = {
    documentElement: root,
    body,
    activeElement: textarea || null,
    createElement: createFakeEl,
    getElementById(id) {
      return body.children.find((c) => c.id === id) || null;
    },
    querySelector(sel) {
      if (String(sel).includes("surface-composer-card")) return composer;
      return null;
    },
    querySelectorAll(sel) {
      if (String(sel).includes("assistant") && assistantEl) return [assistantEl];
      if (sel === "button") return allBtns;
      return [];
    },
  };
  return { win, doc, root, body, composer };
}

test("live.js registers voiceAgent in DEFAULT_MODS and MOD_DEFINITIONS and wires ensureVoiceAgentUi", () => {
  assert.match(LIVE_SRC, /voiceAgent:\s*true,/);
  assert.match(LIVE_SRC, /id:\s*"voiceAgent"/);
  assert.match(LIVE_SRC, /title:\s*"Hey Agent \(Local Voice\)"/);
  assert.match(LIVE_SRC, /ensureVoiceAgentUi\(\)\?\.buildSettingsCard\?\.\(\)/);
  assert.match(LIVE_SRC, /apiFetch:\s*personaApiFetch/);
});

test("DEFAULT_VOICE_CONFIG matches the shared HTTP contract keys and defaults", () => {
  assert.deepEqual(voiceMod.DEFAULT_VOICE_CONFIG, {
    enabled: true,
    wakeEnabled: true,
    wakeAction: "send",
    continuousJournal: false,
    emotionEnabled: true,
    cueEnabled: false,
    ttsEnabled: true,
    autoSpeak: false,
    ttsVoice: "af_heart",
    ttsSpeed: 1,
    retentionDays: 30,
    wakePhrase: "hey agent",
    wakePhrases: ["hey agent"],
    stopPhrase: "green apple",
    voiceAliases: [],
    wakeSensitivity: 0.6,
    companionPort: 18764,
    computeUrl: "http://127.0.0.1:18765",
    ttsVolume: 100,
    micGain: 100,
    chimeVolume: 70,
    masterMuted: false,
    inputDeviceId: "",
    outputDeviceId: "",
  });
});

test("capture-phase composer mic click starts local dictation, stops TTS, and Escape cancels", async () => {
  const calls = [];
  const micBtn = createFakeEl("button");
  micBtn.setAttribute("aria-label", "Voice dictation");
  const { win, doc } = makeFakeEnv({ micBtn });

  const ui = voiceMod.createVoiceAgentUi({
    window: win,
    document: doc,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    getConversationId: () => "conv-voice-1",
    apiFetch: async (apiPath, opts) => {
      calls.push({ apiPath, method: opts?.method || "GET", body: opts?.body });
      if (apiPath === "/_agy/voice/dictation") {
        return { ok: true, recording: opts.body.action === "start" };
      }
      return { ok: true, available: true, companionConnected: true, computeConnected: true, state: "idle", config: voiceMod.DEFAULT_VOICE_CONFIG };
    },
  });
  ui.init();

  let prevented = false;
  let stopped = false;
  win.fire({
    type: "pointerdown",
    target: micBtn,
    preventDefault() { prevented = true; },
    stopPropagation() { stopped = true; },
    stopImmediatePropagation() {},
  });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(prevented, true);
  assert.equal(stopped, true);
  assert.ok(calls.some((c) => c.apiPath === "/_agy/voice/stop-tts" && c.method === "POST"));
  assert.ok(calls.some((c) => c.apiPath === "/_agy/voice/dictation" && c.body?.action === "start" && c.body?.conversationId === "conv-voice-1"));
  assert.equal(ui.getState().recording, true);

  let escPrevented = false;
  win.fire({
    type: "keydown",
    key: "Escape",
    preventDefault() { escPrevented = true; },
    stopPropagation() {},
    stopImmediatePropagation() {},
  });
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(escPrevented, true);
  assert.ok(calls.some((c) => c.apiPath === "/_agy/voice/dictation" && c.body?.action === "cancel"));
  assert.equal(ui.getState().recording, false);
  ui.destroy();
});

test("handleVoiceEvent dispatches send, draft, stop_agent, summarize_chat, and spoken stop phrase", async () => {
  const calls = [];
  const textarea = createFakeEl("textarea");
  const sendBtn = createFakeEl("button");
  sendBtn.setAttribute("aria-label", "Send message");
  const stopBtn = createFakeEl("button");
  stopBtn.setAttribute("aria-label", "Stop generation");
  const assistantEl = createFakeEl("div");
  assistantEl.textContent = "We finished fixing the Orchestrator icon and margins.";
  const { win, doc } = makeFakeEnv({ textarea, sendBtn, stopBtn, assistantEl });

  const ui = voiceMod.createVoiceAgentUi({
    window: win,
    document: doc,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    apiFetch: async (apiPath, opts) => {
      calls.push({ apiPath, body: opts?.body });
      return { ok: true, recording: false };
    },
  });

  const sendRes = await ui.handleVoiceEvent({ type: "command", text: "run the tests now" });
  assert.equal(sendRes.kind, "prompt");
  assert.equal(sendRes.submitted, true);
  assert.equal(textarea.value, "run the tests now");
  assert.equal(sendBtn.clicked, 1);

  textarea.value = "";
  const draftRes = await ui.handleVoiceEvent({ type: "transcript", text: "draft only note", action: "draft" });
  assert.equal(draftRes.submitted, false);
  assert.equal(textarea.value, "draft only note");
  assert.equal(sendBtn.clicked, 1);

  const stopRes = await ui.handleVoiceEvent({ type: "command", text: "stop the agent" });
  assert.equal(stopRes.kind, "stop_agent");
  assert.equal(stopRes.stopped, true);
  assert.equal(stopBtn.clicked, 1);

  const sumRes = await ui.handleVoiceEvent({ type: "command", text: "summarize this chat" });
  assert.equal(sumRes.kind, "summarize_chat");
  assert.equal(sumRes.spoke, true);
  assert.ok(calls.some((c) => c.apiPath === "/_agy/voice/speak" && c.body?.text.includes("Orchestrator icon")));

  const cancelRes = await ui.handleVoiceEvent({ type: "transcript", text: "green apple" });
  assert.equal(cancelRes.kind, "cancel");
  assert.ok(calls.some((c) => c.apiPath === "/_agy/voice/dictation" && c.body?.action === "cancel"));
  ui.destroy();
});

test("buildSettingsCard renders Hey Agent controls and posts partial config patches", async () => {
  const patches = [];
  const { win, doc } = makeFakeEnv();
  const ui = voiceMod.createVoiceAgentUi({
    window: win,
    document: doc,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    apiFetch: async (apiPath, opts) => {
      if (apiPath === "/_agy/voice/config" && opts?.method === "POST") {
        patches.push(opts.body);
        return { ok: true, config: { ...voiceMod.DEFAULT_VOICE_CONFIG, ...opts.body } };
      }
      return { ok: true, config: voiceMod.DEFAULT_VOICE_CONFIG };
    },
  });
  const card = ui.buildSettingsCard();
  assert.equal(card.getAttribute("data-agy-voice-card"), "1");
  const grid = card.children.find((c) => c.className === "agy-voice-controls");
  assert.ok(grid && grid.children.length === 6);

  // Essentials stay top-level; power-user sections live inside collapsed .agy-voice-advanced.
  const topSections = card.children
    .filter((c) => c.className === "agy-voice-section")
    .map((c) => c.getAttribute("data-voice-section"));
  assert.ok(topSections.includes("live-controls"));
  assert.ok(topSections.includes("mixer"));

  const advDetails = card.children.find((c) => c.className === "agy-voice-advanced");
  assert.ok(advDetails);
  const advSections = advDetails.children
    .filter((c) => c.className === "agy-voice-section")
    .map((c) => c.getAttribute("data-voice-section"));
  assert.ok(advSections.includes("wake-phrases"));
  assert.ok(advSections.includes("aliases"));

  const wakeActionRow = grid.children.find((row) =>
    row.children.some((ch) => ch.getAttribute?.("data-voice-key") === "wakeAction")
  );
  const select = wakeActionRow.children.find((ch) => ch.getAttribute?.("data-voice-key") === "wakeAction");
  select.value = "draft";
  select.dispatchEvent({ type: "change" });
  await new Promise((r) => setTimeout(r, 10));

  assert.deepEqual(patches[0], { wakeAction: "draft" });
  assert.equal(ui.getState().config.wakeAction, "draft");

  // Verify mixer slider inside advanced details posts ttsVolume patch
  const advGrids = advDetails.children.filter((c) => c.className === "agy-voice-controls");
  const volGrid = advGrids.find((g) =>
    g.children.some((row) =>
      row.children.some((ch) => ch.children?.some?.((sub) => sub.getAttribute?.("data-voice-key") === "ttsVolume"))
    )
  );
  const volRow = volGrid.children.find((row) =>
    row.children.some((ch) => ch.children?.some?.((sub) => sub.getAttribute?.("data-voice-key") === "ttsVolume"))
  );
  assert.ok(volRow, "mixer must include ttsVolume slider");
  const sliderWrap = volRow.children.find((ch) => ch.className === "agy-voice-slider-wrap");
  const volSlider = sliderWrap.children.find((sub) => sub.getAttribute?.("data-voice-key") === "ttsVolume");
  volSlider.value = "65";
  volSlider.dispatchEvent({ type: "change" });
  await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual(patches[1], { ttsVolume: 65 });
  assert.equal(ui.getState().config.ttsVolume, 65);
  ui.destroy();
});

test("index.mjs prepends voiceAgentUi.js into live.js bundle and customPatches.js watches it", () => {
  const indexSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/index.mjs"), "utf8");
  const cpSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/customPatches.js"), "utf8");
  assert.match(indexSrc, /for \(const dep of \[[^\]]*"voiceAgentUi\.js"[^\]]*\]\)/);
  assert.match(cpSrc, /filename !== "voiceAgentUi\.js"/);
});

test("no invented voice-offline pill is created and state mirrors onto built-in composer mic button", async () => {
  const micBtn = createFakeEl("button");
  micBtn.setAttribute("aria-label", "Voice dictation");
  const { win, doc, composer } = makeFakeEnv({ micBtn });
  micBtn.closest = (sel) => {
    if (sel === "button") return micBtn;
    if (String(sel).includes("surface-composer-card")) return composer;
    return null;
  };
  const stale = createFakeEl("button");
  stale.id = voiceMod.VOICE_PILL_ID;
  doc.body.appendChild(stale);

  const ui = voiceMod.createVoiceAgentUi({
    window: win,
    document: doc,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    apiFetch: async (apiPath, opts) => {
      if (apiPath === "/_agy/voice/dictation") {
        return { ok: true, recording: opts.body.action === "start" };
      }
      return { ok: false, error: "connect ECONNREFUSED 127.0.0.1:18764" };
    },
  });
  ui.init();
  await new Promise((r) => setTimeout(r, 10));

  assert.equal(doc.getElementById(voiceMod.VOICE_PILL_ID), null, "must remove stale pill and never create one");

  const tabBtn = createFakeEl("button");
  tabBtn.setAttribute("role", "tab");
  tabBtn.setAttribute("aria-label", "Voice");
  assert.equal(voiceMod.isVoiceMicButton(tabBtn), false, "Settings Voice tab must never be hijacked");

  const outerRecBtn = createFakeEl("button");
  outerRecBtn.setAttribute("aria-label", "Record macro");
  outerRecBtn.ownerDocument = doc;
  assert.equal(voiceMod.isVoiceMicButton(outerRecBtn), false, "non-composer buttons must never be hijacked");

  let tabPrevented = false;
  win.fire({
    type: "pointerdown",
    target: tabBtn,
    preventDefault() { tabPrevented = true; },
    stopPropagation() {},
    stopImmediatePropagation() {},
  });
  assert.equal(tabPrevented, false);

  await ui.controlDictation("start");
  assert.equal(micBtn.getAttribute("data-agy-voice-state"), "recording");
  assert.equal(micBtn.getAttribute("aria-pressed"), "true");
  await ui.controlDictation("stop");
  assert.equal(micBtn.getAttribute("aria-pressed"), null);
  ui.destroy();
});

test("live.css styles Hey Agent pill and settings card for dark, light, and custom themes", () => {
  assert.match(LIVE_CSS, /\.agy-voice-pill\s*\{/);
  assert.match(LIVE_CSS, /\.agy-voice-card\s*\{/);
  assert.match(LIVE_CSS, /html\.agy-theme-light \.agy-voice-pill/);
  assert.match(LIVE_CSS, /html\.agy-custom-theme-active\[data-agy-theme\] \.agy-voice-card/);
  assert.match(LIVE_CSS, /@keyframes agyVoicePulse/);
});
