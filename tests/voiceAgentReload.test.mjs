import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const VOICE_UI_PATH = path.join(REPO_ROOT, "patches", "antigravity", "voiceAgentUi.js");
const VOICE_MAIN_PATH = path.join(REPO_ROOT, "patches", "antigravity", "voiceAgentMain.js");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches", "antigravity", "accountProxy.js");

const voiceUi = require(VOICE_UI_PATH);
const voiceMain = require(VOICE_MAIN_PATH);
const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);

const VALID_TOKEN = "b".repeat(48);

function createFakeEl(tagName = "div") {
  const attrs = new Map();
  const children = [];
  const el = {
    tagName: String(tagName).toUpperCase(),
    className: "",
    id: "",
    value: "",
    disabled: false,
    textContent: "",
    parentNode: null,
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
    remove() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent() { return true; },
    click() { el.clicked = (el.clicked || 0) + 1; },
    focus() {},
    closest(sel) {
      if (sel === "button" && this.tagName === "BUTTON") return this;
      if (this.parentNode?.closest) return this.parentNode.closest(sel);
      return null;
    },
    querySelector() { return null; },
    querySelectorAll() { return []; },
  };
  return el;
}

function makeFakeDom({ focused = true, hidden = false } = {}) {
  let isFocused = focused;
  const winListeners = new Map();
  const docListeners = new Map();
  const root = createFakeEl("html");
  const body = createFakeEl("body");
  const composer = createFakeEl("div");
  composer.className = "surface-composer-card";
  const textarea = createFakeEl("textarea");
  const sendBtn = createFakeEl("button");
  sendBtn.setAttribute("aria-label", "Send message");
  composer.querySelector = (sel) => (sel === "textarea" ? textarea : null);
  composer.querySelectorAll = (sel) => (sel === "button" ? [sendBtn] : []);
  textarea.closest = (sel) => (String(sel).includes("surface-composer-card") ? composer : null);

  const win = {
    Event: function Event(type, init) {
      this.type = type;
      this.bubbles = Boolean(init?.bubbles);
    },
    KeyboardEvent: function KeyboardEvent(type, init) {
      this.type = type;
      this.key = init?.key;
      this.code = init?.code;
      this.bubbles = Boolean(init?.bubbles);
    },
    addEventListener(type, fn) {
      if (!winListeners.has(type)) winListeners.set(type, []);
      winListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = winListeners.get(type) || [];
      winListeners.set(type, list.filter((f) => f !== fn));
    },
    emit(type) {
      for (const fn of [...(winListeners.get(type) || [])]) fn({ type });
    },
  };
  const doc = {
    documentElement: root,
    body,
    hidden,
    activeElement: textarea,
    hasFocus() { return isFocused; },
    setFocused(val) { isFocused = Boolean(val); },
    addEventListener(type, fn) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const list = docListeners.get(type) || [];
      docListeners.set(type, list.filter((f) => f !== fn));
    },
    emit(type) {
      for (const fn of [...(docListeners.get(type) || [])]) fn({ type });
    },
    createElement: createFakeEl,
    getElementById() { return null; },
    querySelector(sel) {
      if (String(sel).includes("surface-composer-card")) return composer;
      return null;
    },
    querySelectorAll(sel) {
      return sel === "button" ? [sendBtn] : [];
    },
  };
  return { win, doc, textarea, sendBtn };
}

function makeMockReq(method, url, bodyObj = undefined) {
  const chunks =
    bodyObj === undefined
      ? []
      : [Buffer.from(typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj), "utf8")];
  const req = Readable.from(chunks);
  req.method = method;
  req.url = url;
  req.headers = bodyObj === undefined ? {} : { "content-type": "application/json" };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    json() {
      return JSON.parse(Buffer.concat(chunks).toString("utf8"));
    },
  };
}

async function startCompanionServer(initialEvents = []) {
  const events = [...initialEvents];
  const requests = [];
  const server = http.createServer((req, res) => {
    requests.push({ method: req.method, url: req.url });
    const send = (obj) => {
      const buf = Buffer.from(JSON.stringify(obj));
      res.writeHead(200, { "content-type": "application/json", "content-length": buf.length });
      res.end(buf);
    };
    if (req.url.startsWith("/events")) {
      const u = new URL(req.url, "http://127.0.0.1");
      const after = Number(u.searchParams.get("after") || 0);
      const filtered = events.filter((ev) => ev.id > after);
      send({ events: filtered, cursor: events.at(-1)?.id || 0 });
      return;
    }
    send({ ok: true });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    port,
    events,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("first poll after reload sends prime=1, advances cursor to head, and dispatches zero historical events", async () => {
  let nowMs = 1_700_000_000_000;
  const { win, doc, textarea, sendBtn } = makeFakeDom();
  const calls = [];

  const ui = voiceUi.createVoiceAgentUi({
    window: win,
    document: doc,
    now: () => nowMs,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    apiFetch: async (apiPath, opts) => {
      calls.push({ apiPath, method: opts?.method || "GET", body: opts?.body });
      if (apiPath.startsWith("/_agy/voice/events?")) {
        const u = new URL(apiPath, "http://127.0.0.1");
        if (u.searchParams.get("prime") === "1") {
          // Even if a backend/proxy still included old events, priming must not dispatch them.
          return {
            ok: true,
            cursor: 14,
            events: [
              { id: 13, type: "command", text: "hey agent old queued prompt", ts: nowMs - 60000 },
              { id: 14, type: "transcript", text: "stale reload message", ts: nowMs - 1000 },
            ],
          };
        }
        return {
          ok: true,
          cursor: 15,
          events: [
            { id: 15, type: "command", text: "fresh post-mount command", ts: nowMs },
          ],
        };
      }
      return { ok: true };
    },
  });

  await ui.pollEvents();

  assert.equal(calls[0].apiPath, "/_agy/voice/events?since=0&prime=1");
  assert.equal(ui.getState().cursor, 14);
  assert.equal(ui.getState().cursorPrimed, true);
  assert.equal(textarea.value, "");
  assert.equal(sendBtn.clicked || 0, 0);
  assert.deepEqual(calls[1], {
    apiPath: "/_agy/voice/events/ack",
    method: "POST",
    body: { cursor: 14 },
  });

  // Subsequent poll omits prime=1, uses cursor=14, and dispatches fresh events normally.
  nowMs += 2000;
  await ui.pollEvents();

  assert.equal(calls[2].apiPath, "/_agy/voice/events?since=14");
  assert.equal(ui.getState().cursor, 15);
  assert.equal(textarea.value, "fresh post-mount command");
  assert.equal(sendBtn.clicked, 1);
  ui.destroy();
});

test("first poll retries prime=1 if companion returns an offline error", async () => {
  const nowMs = 1_700_000_000_000;
  const { win, doc, textarea } = makeFakeDom();
  const urls = [];
  let online = false;

  const ui = voiceUi.createVoiceAgentUi({
    window: win,
    document: doc,
    now: () => nowMs,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    apiFetch: async (apiPath) => {
      urls.push(apiPath);
      if (apiPath.startsWith("/_agy/voice/events?")) {
        if (!online) {
          return { ok: true, cursor: 0, events: [], error: "connect ECONNREFUSED 127.0.0.1:18764" };
        }
        return { ok: true, cursor: 9, events: [] };
      }
      return { ok: true };
    },
  });

  await ui.pollEvents();
  assert.equal(urls[0], "/_agy/voice/events?since=0&prime=1");
  assert.equal(ui.getState().cursorPrimed, false);
  assert.equal(ui.getState().cursor, 0);

  online = true;
  await ui.pollEvents();
  assert.equal(urls[1], "/_agy/voice/events?since=0&prime=1");
  assert.equal(ui.getState().cursorPrimed, true);
  assert.equal(ui.getState().cursor, 9);
  assert.equal(textarea.value, "");
  ui.destroy();
});

test("handleVoiceEvent ignores stale pre-mount and >30s-old transcript/command events", async () => {
  let nowMs = 1_700_000_100_000;
  const mountedAtMs = nowMs;
  const { win, doc, textarea, sendBtn } = makeFakeDom();

  const ui = voiceUi.createVoiceAgentUi({
    window: win,
    document: doc,
    now: () => nowMs,
    statusPollMs: 60000,
    eventsPollMs: 60000,
    apiFetch: async () => ({ ok: true }),
  });

  // Older than mountedAtMs - 5000 via numeric ts
  const preMountTs = await ui.handleVoiceEvent({
    type: "command",
    text: "pre-mount ts prompt",
    ts: mountedAtMs - 5001,
  });
  assert.equal(preMountTs.handled, false);
  assert.equal(preMountTs.ignored, true);
  assert.equal(preMountTs.reason, "stale");
  assert.equal(textarea.value, "");
  assert.equal(sendBtn.clicked || 0, 0);

  // Older than mountedAtMs - 5000 via ISO createdAt
  const preMountIso = await ui.handleVoiceEvent({
    type: "transcript",
    text: "pre-mount iso prompt",
    createdAt: new Date(mountedAtMs - 10000).toISOString(),
  });
  assert.equal(preMountIso.handled, false);
  assert.equal(preMountIso.reason, "stale");
  assert.equal(textarea.value, "");

  // Advance clock 45s after mount: an event from 35s ago is post-mount but exceeds 30s stale TTL.
  nowMs = mountedAtMs + 45000;
  const expiredEvent = await ui.handleVoiceEvent({
    type: "command",
    text: "expired 35s old prompt",
    timestamp: nowMs - 35000,
  });
  assert.equal(expiredEvent.handled, false);
  assert.equal(expiredEvent.reason, "stale");
  assert.equal(textarea.value, "");
  assert.equal(sendBtn.clicked || 0, 0);

  // Fresh post-mount event within 30s TTL dispatches normally.
  const freshEvent = await ui.handleVoiceEvent({
    type: "command",
    text: "fresh live prompt",
    ts: nowMs - 1000,
  });
  assert.equal(freshEvent.handled, true);
  assert.equal(freshEvent.kind, "prompt");
  assert.equal(freshEvent.inserted, true);
  assert.equal(freshEvent.submitted, true);
  assert.equal(textarea.value, "fresh live prompt");
  assert.equal(sendBtn.clicked, 1);

  ui.destroy();
});

test("VoiceAgentBridge prime=1 returns empty events at head cursor and ackEvent prunes stale state", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-voice-reload-"));
  const tokenFile = path.join(tmpDir, "token");
  fs.writeFileSync(tokenFile, VALID_TOKEN);

  const companion = await startCompanionServer([
    { id: 1, kind: "command.final", intent: "prompt", command: "Hey agent old one" },
    { id: 2, kind: "command.final", intent: "prompt", command: "Hey agent old two" },
  ]);

  let uiA = null;
  let uiB = null;
  try {
    const bridge = voiceMain.createVoiceAgentBridge({
      stateDir: tmpDir,
      tokenFile,
      config: { companionPort: companion.port },
    });
    bridge.reservation = { id: 1, text: "old reservation" };
    bridge.fallback = { id: 2, text: "old fallback" };
    bridge.uncertain = [
      { id: 1, text: "old uncertain" },
      { id: 5, text: "future uncertain" },
    ];

    // prime=1 returns zero events and advances cursor to head (2), pruning <= 2 state.
    const primeRes = await bridge.getEvents({ since: 0, prime: "1" });
    assert.equal(primeRes.ok, true);
    assert.deepEqual(primeRes.events, []);
    assert.equal(primeRes.cursor, 2);
    assert.equal(bridge.cursor, 2);
    assert.equal(bridge.reservation, null);
    assert.equal(bridge.fallback, null);
    assert.deepEqual(bridge.uncertain, [{ id: 5, text: "future uncertain" }]);

    // Even if a caller asks for since=0 after prime/ack, acked events 1 and 2 are never replayed.
    const replayCheck = await bridge.getEvents({ since: 0 });
    assert.equal(replayCheck.ok, true);
    assert.deepEqual(replayCheck.events, []);
    assert.equal(replayCheck.cursor, 2);

    // A new event (id 3) arrives after prime and is returned normally.
    companion.events.push({
      id: 3,
      kind: "command.final",
      intent: "prompt",
      command: "Hey agent run the suite",
    });
    const freshRes = await bridge.getEvents({ since: 2 });
    assert.equal(freshRes.ok, true);
    assert.equal(freshRes.cursor, 3);
    assert.equal(freshRes.events.length, 1);
    assert.equal(freshRes.events[0].id, 3);
    assert.equal(freshRes.events[0].parsed.command, "run the suite");

    // Acking id 3 advances cursor and prunes any <= 3 entries.
    bridge.reservation = { id: 3, text: "in-flight" };
    const ackRes = bridge.ackEvent({ cursor: 3 });
    assert.deepEqual(ackRes, { ok: true, cursor: 3 });
    assert.equal(bridge.reservation, null);

    const postAck = await bridge.getEvents({ since: 0 });
    assert.deepEqual(postAck.events, []);
    assert.equal(postAck.cursor, 3);

    bridge.dispose();
  } finally {
    await companion.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("multi-window tab-in: unfocused window skips polling, primes on focus, and proxy/bridge drop stale >30s events", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-voice-multiwin-"));
  const stateDir = path.join(tmpDir, "state");
  const configDir = path.join(tmpDir, "config");
  const xdgConfig = path.join(tmpDir, "xdg-config");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });

  const tokenPath = path.join(xdgConfig, "agentic-patches", "voice-agent", "token");
  fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
  fs.writeFileSync(tokenPath, VALID_TOKEN);

  const prev = {
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    VOICE_AGENT_TOKEN_FILE: process.env.VOICE_AGENT_TOKEN_FILE,
  };
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = configDir;
  process.env.XDG_CONFIG_HOME = xdgConfig;
  delete process.env.VOICE_AGENT_TOKEN_FILE;

  const nowMs = Date.now();
  const companion = await startCompanionServer([
    {
      id: 1,
      type: "command",
      kind: "command.final",
      intent: "prompt",
      text: "Hey agent stale queued message",
      command: "Hey agent stale queued message",
      ts: nowMs - 60000,
    },
    {
      id: 2,
      type: "command",
      kind: "command.final",
      intent: "prompt",
      text: "Hey agent earlier window message",
      command: "Hey agent earlier window message",
      ts: nowMs - 2000,
    },
  ]);

  let uiA = null;
  let uiB = null;
  try {
    const mgr = new AccountProxyManager();
    const cfgRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/voice/config", { companionPort: companion.port }),
      cfgRes
    );
    assert.equal(cfgRes.statusCode, 200);

    const proxyFetch = async (apiPath, opts = {}) => {
      const res = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq(opts.method || "GET", apiPath, opts.body),
        res
      );
      return res.json();
    };

    // Window A starts unfocused: pollEvents and init must not poll or consume anything.
    const winAEnv = makeFakeDom({ focused: false, hidden: false });
    const winACalls = [];
    uiA = voiceUi.createVoiceAgentUi({
      window: winAEnv.win,
      document: winAEnv.doc,
      statusPollMs: 60000,
      eventsPollMs: 60000,
      apiFetch: async (apiPath, opts) => {
        winACalls.push(apiPath);
        return proxyFetch(apiPath, opts);
      },
    });
    uiA.init();
    await uiA.pollEvents();
    assert.equal(winACalls.filter((u) => u.startsWith("/_agy/voice/events")).length, 0);
    assert.equal(uiA.getState().cursorPrimed, false);
    assert.equal(winAEnv.textarea.value, "");

    // User tabs into Window A: focus event triggers prime=1 via accountProxy -> bridge.getEvents({ prime: true }).
    winAEnv.doc.setFocused(true);
    winAEnv.win.emit("focus");
    for (let i = 0; i < 40 && !uiA.getState().cursorPrimed; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }

    assert.ok(winACalls.includes("/_agy/voice/events?since=0&prime=1"));
    assert.equal(uiA.getState().cursorPrimed, true);
    assert.equal(uiA.getState().cursor, 2);
    assert.equal(winAEnv.textarea.value, "");
    assert.equal(winAEnv.sendBtn.clicked || 0, 0);

    // A stale (>30s old) event (id 3) and a fresh event (id 4) appear in companion.
    companion.events.push(
      {
        id: 3,
        type: "command",
        kind: "command.final",
        intent: "prompt",
        text: "stale delayed command",
        command: "stale delayed command",
        ts: Date.now() - 45000,
      },
      {
        id: 4,
        type: "command",
        kind: "command.final",
        intent: "prompt",
        text: "fresh window A command",
        command: "fresh window A command",
        ts: Date.now(),
      }
    );

    await uiA.pollEvents();
    assert.equal(winAEnv.textarea.value, "fresh window A command");
    assert.equal(winAEnv.sendBtn.clicked, 1);
    assert.equal(uiA.getState().cursor, 4);

    // User tabs out of Window A and into Window B (brand-new window with cursor=0).
    winAEnv.doc.setFocused(false);
    const winBEnv = makeFakeDom({ focused: true, hidden: false });
    uiB = voiceUi.createVoiceAgentUi({
      window: winBEnv.win,
      document: winBEnv.doc,
      statusPollMs: 60000,
      eventsPollMs: 60000,
      apiFetch: proxyFetch,
    });
    uiB.init();
    for (let i = 0; i < 40 && !uiB.getState().cursorPrimed; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }

    // Window B primes to head cursor 4 and displays zero queued/replayed messages.
    assert.equal(uiB.getState().cursorPrimed, true);
    assert.equal(uiB.getState().cursor, 4);
    assert.equal(winBEnv.textarea.value, "");
    assert.equal(winBEnv.sendBtn.clicked || 0, 0);

    // A second poll on Window B also sees zero events (bridge already acked cursor 4).
    await uiB.pollEvents();
    assert.equal(winBEnv.textarea.value, "");
    assert.equal(winBEnv.sendBtn.clicked || 0, 0);

    // Another stale (>30s old) event (id 5) is dropped by VoiceAgentBridge.getEvents() and advances bridge cursor.
    companion.events.push({
      id: 5,
      type: "command",
      kind: "command.final",
      intent: "prompt",
      text: "another stale event",
      command: "another stale event",
      ts: Date.now() - 40000,
    });
    await uiB.pollEvents();
    assert.equal(winBEnv.textarea.value, "");
    assert.equal(uiB.getState().cursor, 5);

    uiA.destroy();
    uiB.destroy();
  } finally {
    try { uiA?.destroy(); } catch {}
    try { uiB?.destroy(); } catch {}
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await companion.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
