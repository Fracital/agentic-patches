import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function extractDebugInspectorBlock(src) {
  const start = src.indexOf("  // ---- Live Error & Intermittent Retry Debug Inspector ----");
  const end = src.indexOf("  const debugErrorInspector = initDebugErrorInspector();", start);
  assert.ok(start >= 0 && end > start, "Could not locate Live Error & Intermittent Retry Debug Inspector block in live.js");
  return src.slice(start, end);
}

function createDebugHelpersHarness(overrides = {}) {
  const block = extractDebugInspectorBlock(LIVE_SRC);
  const ctx = vm.createContext({
    Object,
    String,
    Number,
    Boolean,
    Array,
    Date,
    Map,
    Set,
    WeakSet,
    JSON,
    Promise,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    encodeURIComponent,
    ...overrides,
  });
  return vm.runInContext(
    `(() => {
      ${block}
      return {
        DEBUG_ERROR_BAR_ATTR,
        resolveDebugConversationId,
        classifyDebugErrorSurfaceText,
        redactDebugSecretsInString,
        redactDebugSecrets,
        formatDebugErrorSummary,
        formatDebugEventTime,
        buildDebugCopyPayload,
        formatDebugCopyText,
        copyDebugTextToClipboard,
        initDebugErrorInspector,
      };
    })()`,
    ctx
  );
}

function createFakeDom() {
  class FakeClassList {
    constructor(el) {
      this._el = el;
      this._set = new Set();
    }
    _syncFromString(str) {
      this._set = new Set(String(str || "").split(/\s+/).filter(Boolean));
    }
    _syncToString() {
      this._el._className = Array.from(this._set).join(" ");
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
      this._syncToString();
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
      this._syncToString();
    }
    toggle(name, force) {
      const on = force === undefined ? !this._set.has(name) : Boolean(force);
      if (on) this._set.add(name);
      else this._set.delete(name);
      this._syncToString();
      return on;
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class FakeElement {
    constructor(tagName) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.parentNode = null;
      this.children = [];
      this.attributes = new Map();
      this._className = "";
      this.classList = new FakeClassList(this);
      this._textContent = "";
      this.hidden = false;
      this.disabled = false;
      this.title = "";
      this.id = "";
      this.style = {};
      this._listeners = new Map();
      this.isConnected = false;
    }
    get parentElement() {
      return this.parentNode;
    }
    get nextSibling() {
      if (!this.parentNode) return null;
      const idx = this.parentNode.children.indexOf(this);
      return idx >= 0 && idx + 1 < this.parentNode.children.length ? this.parentNode.children[idx + 1] : null;
    }
    get className() {
      return this._className;
    }
    set className(val) {
      this._className = String(val || "");
      this.classList._syncFromString(this._className);
    }
    get textContent() {
      if (this.children.length === 0) return this._textContent;
      return this._textContent + this.children.map((c) => c.textContent).join("");
    }
    set textContent(val) {
      for (const c of this.children) {
        c.parentNode = null;
        c._setConnected(false);
      }
      this.children = [];
      this._textContent = String(val ?? "");
    }
    _setConnected(flag) {
      this.isConnected = flag;
      for (const c of this.children) c._setConnected(flag);
    }
    setAttribute(name, val) {
      const s = String(val);
      this.attributes.set(name, s);
      if (name === "id") this.id = s;
      if (name === "class") this.className = s;
    }
    getAttribute(name) {
      if (name === "id") return this.id || null;
      if (name === "class") return this._className || null;
      return this.attributes.has(name) ? this.attributes.get(name) : null;
    }
    hasAttribute(name) {
      return this.attributes.has(name);
    }
    appendChild(child) {
      if (child.parentNode) child.remove();
      child.parentNode = this;
      this.children.push(child);
      child._setConnected(this.isConnected);
      return child;
    }
    insertBefore(newNode, refNode) {
      if (newNode.parentNode) newNode.remove();
      newNode.parentNode = this;
      const idx = refNode ? this.children.indexOf(refNode) : -1;
      if (idx >= 0) this.children.splice(idx, 0, newNode);
      else this.children.push(newNode);
      newNode._setConnected(this.isConnected);
      return newNode;
    }
    remove() {
      if (!this.parentNode) return;
      const idx = this.parentNode.children.indexOf(this);
      if (idx >= 0) this.parentNode.children.splice(idx, 1);
      this.parentNode = null;
      this._setConnected(false);
    }
    contains(other) {
      if (other === this) return true;
      for (const c of this.children) {
        if (c.contains(other)) return true;
      }
      return false;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, []);
      this._listeners.get(type).push(fn);
    }
    async click() {
      const fns = this._listeners.get("click") || [];
      for (const fn of fns) {
        await fn({ preventDefault() {}, stopPropagation() {}, target: this });
      }
    }
    matches(selector) {
      const parts = String(selector || "").split(",").map((s) => s.trim()).filter(Boolean);
      for (const part of parts) {
        if (part.startsWith(".")) {
          if (this.classList.contains(part.slice(1))) return true;
        } else if (part.startsWith("#")) {
          if (this.id === part.slice(1)) return true;
        } else if (part.startsWith("[")) {
          const m = part.match(/^\[([^=\]]+)(?:=["']?([^"'\]]*)["']?)?\]$/);
          if (m) {
            const [, attr, expected] = m;
            if (expected === undefined) {
              if (this.hasAttribute(attr)) return true;
            } else if (this.getAttribute(attr) === expected) {
              return true;
            }
          }
        } else if (part.toUpperCase() === this.tagName) {
          return true;
        }
      }
      return false;
    }
    closest(selector) {
      let cur = this;
      while (cur) {
        if (cur.matches(selector)) return cur;
        cur = cur.parentNode;
      }
      return null;
    }
    querySelectorAll(selector) {
      const out = [];
      const walk = (node) => {
        for (const c of node.children) {
          if (c.matches(selector)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] || null;
    }
  }

  const body = new FakeElement("BODY");
  body._setConnected(true);
  const document = {
    hidden: false,
    body,
    createElement: (tag) => new FakeElement(tag),
    querySelectorAll: (sel) => body.querySelectorAll(sel),
    querySelector: (sel) => body.querySelector(sel),
  };
  return { document, body, FakeElement };
}

test("classifyDebugErrorSurfaceText detects Agent terminated, crash/HTTP banners, and intermittent retry indicators", () => {
  const api = createDebugHelpersHarness();

  const terminated = api.classifyDebugErrorSurfaceText("Agent terminated due to an unexpected error");
  assert.equal(terminated.matched, true);
  assert.equal(terminated.kind, "error");

  const crashed = api.classifyDebugErrorSurfaceText("Agent crashed");
  assert.equal(crashed.matched, true);
  assert.equal(crashed.kind, "error");

  const somethingWrong = api.classifyDebugErrorSurfaceText("Something went wrong. Please try again.");
  assert.equal(somethingWrong.matched, true);
  assert.equal(somethingWrong.kind, "error");

  const errorColon = api.classifyDebugErrorSurfaceText("Error: upstream gateway closed stream");
  assert.equal(errorColon.matched, true);
  assert.equal(errorColon.kind, "error");

  const http503 = api.classifyDebugErrorSurfaceText("HTTP 503 Service Unavailable");
  assert.equal(http503.matched, true);
  assert.equal(http503.kind, "error");

  const retry = api.classifyDebugErrorSurfaceText("Model unavailable, retrying in 11s (attempt 3/9)");
  assert.equal(retry.matched, true);
  assert.equal(retry.kind, "retry");
  assert.equal(retry.attempt, "3/9");

  const retryShort = api.classifyDebugErrorSurfaceText("Retrying in 4s");
  assert.equal(retryShort.matched, true);
  assert.equal(retryShort.kind, "retry");

  const attemptOnly = api.classifyDebugErrorSurfaceText("Connecting (attempt 2/5)");
  assert.equal(attemptOnly.matched, true);
  assert.equal(attemptOnly.kind, "retry");
  assert.equal(attemptOnly.attempt, "2/5");

  const benign = api.classifyDebugErrorSurfaceText("Build succeeded with 0 warnings");
  assert.equal(benign.matched, false);

  const tooLong = api.classifyDebugErrorSurfaceText("Agent terminated " + "x".repeat(600));
  assert.equal(tooLong.matched, false);
});

test("formatDebugErrorSummary formats HTTP status, provider/model, account, and redacted detail cleanly", () => {
  const api = createDebugHelpersHarness();

  const summary = api.formatDebugErrorSummary({
    statusCode: 429,
    provider: "claude",
    model: "claude-sonnet-4-6",
    account: "darcy@example.com",
    detail: "Rate limit exceeded for org with Bearer sk-ant-secret1234567890abcdef",
  });
  assert.equal(
    summary,
    "HTTP 429 \u00b7 claude/claude-sonnet-4-6 \u00b7 darcy@example.com \u00b7 Rate limit exceeded for org with Bearer [REDACTED]"
  );

  // Deduplicates provider prefix if model already carries it
  const deduped = api.formatDebugErrorSummary({
    statusCode: 502,
    code: "BAD_GATEWAY",
    provider: "minimax",
    model: "minimax/MiniMax-M4",
    account: "pool-1",
    error: "Upstream reset",
  });
  assert.equal(deduped, "HTTP 502 (BAD_GATEWAY) \u00b7 minimax/MiniMax-M4 \u00b7 pool-1 \u00b7 Upstream reset");
});

test("buildDebugCopyPayload and formatDebugCopyText redact all secrets while preserving structured diagnostics", () => {
  const api = createDebugHelpersHarness();
  const sampleEvents = [
    {
      id: "evt-2",
      at: "2026-12-20T22:45:10.000Z",
      conversationId: "conv-abc-123",
      trajectoryId: "traj-999",
      provider: "chatgpt",
      backend: "codex",
      model: "gpt-6.3-astra",
      account: "acct-1",
      statusCode: 503,
      code: "MODEL_OVERLOADED",
      error: "Service unavailable",
      detail: "Upstream rejected Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signaturevalue123456 and key sk-1234567890abcdefghij",
      phase: "stream",
      attempt: 3,
      retryable: true,
      diag: {
        upstreamUrl: "https://api.example.com/v1/chat?api_key=AIzaSyDummySecretValue1234567890&foo=bar",
        headers: {
          Authorization: "Bearer super-secret-token-value",
          "x-api-key": "sk-ant-verysecretkey1234567890",
          "content-type": "application/json",
        },
        refreshToken: "rt_should_never_leak",
        latencyMs: 1420,
      },
    },
    {
      id: "evt-1",
      at: "2026-12-20T22:44:59.000Z",
      conversationId: "conv-abc-123",
      trajectoryId: "traj-999",
      provider: "chatgpt",
      backend: "codex",
      model: "gpt-6.3-astra",
      account: "acct-1",
      statusCode: 502,
      code: "BAD_GATEWAY",
      error: "Bad gateway",
      detail: "token=ghp_1234567890abcdefghij1234567890abcdef",
      phase: "connect",
      attempt: 2,
      retryable: true,
      diag: { cookie: "session=secret-cookie-val" },
    },
  ];

  const text = api.formatDebugCopyText({
    surface: { kind: "retry", text: "Model unavailable, retrying in 11s (attempt 3/9)", attempt: "3/9" },
    events: sampleEvents,
    conversationId: "conv-abc-123",
    now: Date.parse("2026-12-20T22:45:12.000Z"),
  });

  // Verify no secret fragments survived anywhere in serialized text
  for (const leaked of [
    "eyJhbGciOiJIUzI1NiJ9",
    "sk-1234567890abcdefghij",
    "AIzaSyDummySecretValue1234567890",
    "super-secret-token-value",
    "sk-ant-verysecretkey1234567890",
    "rt_should_never_leak",
    "ghp_1234567890abcdefghij1234567890abcdef",
    "secret-cookie-val",
  ]) {
    assert.ok(!text.includes(leaked), `Secret leaked into copy payload: ${leaked}`);
  }

  const parsed = JSON.parse(text);
  assert.equal(parsed.capturedAt, "2026-12-20T22:45:12.000Z");
  assert.equal(parsed.conversationId, "conv-abc-123");
  assert.equal(parsed.trajectoryId, "traj-999");
  assert.equal(parsed.surface.kind, "retry");
  assert.equal(parsed.surface.attempt, "3/9");
  assert.equal(parsed.latest.statusCode, 503);
  assert.equal(parsed.latest.provider, "chatgpt");
  assert.equal(parsed.latest.model, "gpt-6.3-astra");
  assert.equal(parsed.latest.diag.headers.Authorization, "[REDACTED]");
  assert.equal(parsed.latest.diag.headers["x-api-key"], "[REDACTED]");
  assert.equal(parsed.latest.diag.headers["content-type"], "application/json");
  assert.equal(parsed.latest.diag.refreshToken, "[REDACTED]");
  assert.equal(parsed.latest.diag.latencyMs, 1420);
  assert.equal(parsed.recentAttempts.length, 2);
  assert.equal(parsed.recentAttempts[1].diag.cookie, "[REDACTED]");
});

test("initDebugErrorInspector enriches banners non-destructively, supports Copy, Details toggle, Clear, and cleanup", async () => {
  const { document, body } = createFakeDom();
  const requests = [];
  let copiedText = "";
  const apiEvents = [
    {
      id: "e-10",
      at: "2026-12-20T22:50:00.000Z",
      conversationId: "conv-1",
      trajectoryId: "traj-1",
      provider: "claude",
      backend: "anthropic",
      model: "claude-opus-4-6",
      account: "acct-main",
      statusCode: 529,
      code: "OVERLOADED",
      error: "Overloaded",
      detail: "Anthropic API overloaded (attempt 3/9)",
      phase: "stream",
      attempt: 3,
      retryable: true,
      diag: { region: "us-east" },
    },
  ];

  const api = createDebugHelpersHarness({
    document,
    window: {},
    navigator: {
      clipboard: {
        writeText: async (txt) => {
          copiedText = txt;
        },
      },
    },
    getActiveConversationId: () => "conv-1",
    personaApiFetch: async (apiPath, opts = {}) => {
      requests.push({ apiPath, method: opts.method || "GET", body: opts.body || null });
      if (opts.method === "POST") {
        apiEvents.length = 0;
        return { ok: true, cleared: true };
      }
      return { ok: true, count: apiEvents.length, events: apiEvents.slice() };
    },
  });

  const banner = document.createElement("div");
  banner.setAttribute("role", "alert");
  banner.textContent = "Model unavailable, retrying in 11s (attempt 3/9)";
  body.appendChild(banner);

  // Prose message containing error text must be ignored
  const prose = document.createElement("div");
  prose.className = "prose";
  const proseP = document.createElement("p");
  proseP.textContent = "Agent terminated is mentioned inside normal markdown.";
  prose.appendChild(proseP);
  body.appendChild(prose);

  const inspector = api.initDebugErrorInspector();
  try {
    inspector.scan();
    await new Promise((r) => setTimeout(r, 10));

    // Target banner text must remain untouched (React-safe)
    assert.equal(banner.textContent, "Model unavailable, retrying in 11s (attempt 3/9)");
    assert.equal(banner.children.length, 0);

    // Exactly one debug bar injected as sibling after banner, none for .prose
    const bars = body.querySelectorAll('[data-agy-debug-bar="1"]');
    assert.equal(bars.length, 1);
    const bar = bars[0];
    assert.equal(banner.nextSibling, bar);
    assert.equal(bar.getAttribute("data-agy-debug-kind"), "retry");

    assert.equal(requests.length, 1);
    assert.equal(requests[0].apiPath, "/_agy/persona/debug-errors?limit=25&conversationId=conv-1");

    const summary = bar.querySelector(".agy-debug-summary");
    assert.match(summary.textContent, /HTTP 529/);
    assert.match(summary.textContent, /claude\/claude-opus-4-6/);
    assert.match(summary.textContent, /acct-main/);

    // Copy Debug Info button
    const copyBtn = bar.querySelector('[data-agy-debug-action="copy"]');
    await copyBtn.click();
    assert.equal(copyBtn.textContent, "Copied!");
    assert.equal(copyBtn.classList.contains("is-copied"), true);
    assert.ok(copiedText.includes('"trajectoryId": "traj-1"'));

    // Details toggle
    const detailsBtn = bar.querySelector('[data-agy-debug-action="details"]');
    const detailsEl = bar.querySelector(".agy-debug-details");
    assert.equal(detailsEl.hidden, true);
    await detailsBtn.click();
    assert.equal(detailsEl.hidden, false);
    assert.equal(detailsBtn.getAttribute("aria-expanded"), "true");
    assert.equal(detailsEl.querySelectorAll(".agy-debug-event").length, 1);

    // Clear button
    const clearBtn = bar.querySelector('[data-agy-debug-action="clear"]');
    await clearBtn.click();
    await new Promise((r) => setTimeout(r, 10));
    const clearReq = requests.find((r) => r.method === "POST");
    assert.ok(clearReq, "Clear button must POST /_agy/persona/debug-errors");
    assert.equal(clearReq.apiPath, "/_agy/persona/debug-errors");
    assert.deepEqual(JSON.parse(JSON.stringify(clearReq.body)), { action: "clear" });
    assert.equal(bar.hidden, true, "Debug bar must hide after Clear instead of showing placeholder text");
    assert.equal(bar.style.display, "none");
  } finally {
    inspector.cleanup();
  }
  assert.equal(body.querySelectorAll('[data-agy-debug-bar="1"]').length, 0);
});

test("live.css defines compact dark/light theme styles for [data-agy-debug-bar=\"1\"] and left-of-label Orchestrator icons", () => {
  assert.match(LIVE_CSS, /\[data-agy-debug-bar="1"\]/);
  assert.match(LIVE_CSS, /\[data-agy-debug-bar="1"\]\[data-agy-debug-kind="retry"\]/);
  assert.match(LIVE_CSS, /\.agy-debug-summary/);
  assert.match(LIVE_CSS, /\.agy-debug-btn\.is-copied/);
  assert.match(LIVE_CSS, /\.agy-debug-details/);
  assert.match(LIVE_CSS, /html\.agy-theme-dark \[data-agy-debug-bar="1"\]/);
  assert.match(LIVE_CSS, /html\.agy-theme-light \[data-agy-debug-bar="1"\]/);
  assert.match(LIVE_CSS, /\[data-agy-orch-label-host="1"\]/);
  assert.match(LIVE_CSS, /img\[data-agy-orch-family-icon="1"\][\s\S]*?vertical-align:\s*middle;/);
  assert.match(LIVE_CSS, /img\[data-agy-orch-family-icon="1"\][\s\S]*?margin-right:\s*4px;/);
});

test("system prompt editor mounts exactly once under Models & Usage and never under Mods", () => {
  const { document, body } = createFakeDom();
  document.getElementById = (id) => body.querySelector(`#${id}`);

  const modsView = document.createElement("div");
  modsView.id = "agy-settings-mods-view";
  modsView.hidden = true;
  body.appendChild(modsView);

  const modelsPane = document.createElement("div");
  modelsPane.id = "native-models-pane";
  const modelsHeading = document.createElement("h2");
  modelsHeading.textContent = "Models & Usage";
  modelsPane.appendChild(modelsHeading);
  body.appendChild(modelsPane);

  const modelsNavBtn = document.createElement("button");
  modelsNavBtn.textContent = "Models & Usage";
  modelsNavBtn.setAttribute("aria-selected", "true");

  const start = LIVE_SRC.indexOf("  const MODELS_PERSONA_PANEL_ID =");
  const end = LIVE_SRC.indexOf("  function syncAppearancePanel(", start);
  assert.ok(start >= 0 && end > start, "Could not locate Models Persona panel block in live.js");
  const block = LIVE_SRC.slice(start, end);

  let buildCount = 0;
  const state = {
    accountsTabActive: false,
    modsTabActive: false,
    mmTabActive: false,
    lastClickedSettingsTab: "models & usage",
  };
  const ctx = vm.createContext({
    document,
    Array,
    String,
    Boolean,
    Set,
    MODS_VIEW_ID: "agy-settings-mods-view",
    ACCOUNTS_VIEW_ID: "agy-settings-accounts-view",
    MM_VIEW_ID: "agy-settings-multimonitor-view",
    isModEnabled: () => false,
    getCleanNavButtonLabel: (b) => String(b?.textContent || "").trim().toLowerCase(),
    findNativeSettingsHeaderBlock: (pane) => (pane === modelsPane ? modelsHeading : null),
    stampSettingsHost: () => {},
    buildPersonaModCard: () => document.createElement("div"),
    buildSystemPromptsCard: () => {
      buildCount += 1;
      const c = document.createElement("div");
      c.setAttribute("data-agy-sysprompt-card", "1");
      return c;
    },
    insertPanelIntoNativeSettingsColumn: (pane, panel) => {
      pane.appendChild(panel);
    },
    state,
  });

  const api = vm.runInContext(
    `(() => {
      let accountsTabActive = false;
      let modsTabActive = false;
      let mmTabActive = false;
      let lastClickedSettingsTab = "models & usage";
      const setState = (patch) => {
        if ("accountsTabActive" in patch) accountsTabActive = patch.accountsTabActive;
        if ("modsTabActive" in patch) modsTabActive = patch.modsTabActive;
        if ("mmTabActive" in patch) mmTabActive = patch.mmTabActive;
        if ("lastClickedSettingsTab" in patch) lastClickedSettingsTab = patch.lastClickedSettingsTab;
      };
      ${block}
      return { setState, isModelsPaneActive, syncModelsPersonaPanel, removeModelsPersonaPanel };
    })()`,
    ctx
  );

  // 1. Active Models & Usage pane mounts exactly one system prompt editor card.
  const modelsInfo = { contentPane: modelsPane, siblingBtns: [modelsNavBtn] };
  api.syncModelsPersonaPanel(modelsInfo);
  api.syncModelsPersonaPanel(modelsInfo);
  assert.equal(buildCount, 1);
  assert.equal(body.querySelectorAll('[data-agy-sysprompt-card="1"]').length, 1);
  assert.equal(modelsPane.querySelectorAll('[data-agy-sysprompt-card="1"]').length, 1);
  assert.equal(modsView.querySelectorAll('[data-agy-sysprompt-card="1"]').length, 0);

  // 2. Switching to Mods removes it and never attaches under Mods even if contentPane points to modsView.
  api.setState({ modsTabActive: true, lastClickedSettingsTab: "mods" });
  modsView.hidden = false;
  api.syncModelsPersonaPanel({ contentPane: modsView, siblingBtns: [modelsNavBtn] });
  assert.equal(body.querySelectorAll('[data-agy-sysprompt-card="1"]').length, 0);
  assert.equal(modsView.querySelectorAll('[data-agy-sysprompt-card="1"]').length, 0);

  // 3. Even if modsTabActive were false while modsView is visible, isModelsPaneActive rejects it.
  api.setState({ modsTabActive: false, lastClickedSettingsTab: "models & usage" });
  assert.equal(api.isModelsPaneActive({ contentPane: modsView, siblingBtns: [modelsNavBtn] }), false);
  assert.equal(api.isModelsPaneActive(modelsInfo), false);
});

test("resolveDebugConversationId prefers subagent query param and pane attributes over parent conversation id", () => {
  const parentId = "2411d36b-1111-2222-3333-444444444444";
  const subagentId = "a5b3d88d-5555-6666-7777-888888888888";
  const attrSubagentId = "2d744278-9999-aaaa-bbbb-cccccccccccc";
  const { document, body } = createFakeDom();

  const apiTab = createDebugHelpersHarness({
    document,
    decodeURIComponent,
    window: {
      location: {
        pathname: `/chat/${parentId}`,
        search: `?tab=subagent_convo__${subagentId.toUpperCase()}`,
        hash: "",
      },
    },
    getActiveConversationId: () => parentId,
  });
  assert.equal(apiTab.resolveDebugConversationId(null), subagentId);

  const apiSubagentParam = createDebugHelpersHarness({
    document,
    decodeURIComponent,
    window: {
      location: {
        pathname: `/chat/${parentId}`,
        search: `?subagent=${subagentId}`,
        hash: "",
      },
    },
    getActiveConversationId: () => parentId,
  });
  assert.equal(apiSubagentParam.resolveDebugConversationId(null), subagentId);

  const pane = document.createElement("div");
  pane.setAttribute("data-tab-id", `subagent_convo__${attrSubagentId}`);
  const inner = document.createElement("div");
  pane.appendChild(inner);
  body.appendChild(pane);
  assert.equal(apiTab.resolveDebugConversationId(inner), attrSubagentId);
});

test("scoped debug-errors returning [] falls back to global query, populates payload, and sets scopeFallback: true", async () => {
  const parentId = "2411d36b-1111-2222-3333-444444444444";
  const subagentId = "a5b3d88d-5555-6666-7777-888888888888";
  const { document, body } = createFakeDom();
  const requests = [];
  let copiedText = "";
  const globalEvents = [
    {
      id: "evt-sub-1",
      at: new Date().toISOString(),
      conversationId: subagentId,
      trajectoryId: "traj-sub-1",
      provider: "minimax",
      backend: "minimax",
      model: "MiniMax-M4",
      account: "pool-1",
      statusCode: 429,
      code: "MINIMAX_POOL_COOLDOWN",
      error: "Rate limited",
      detail: "HTTP 429 (1039) cooldown active",
      phase: "request",
      attempt: 2,
      retryable: true,
    },
  ];

  const api = createDebugHelpersHarness({
    document,
    decodeURIComponent,
    window: {
      location: {
        pathname: `/chat/${parentId}`,
        search: "",
        hash: "",
      },
    },
    navigator: {
      clipboard: {
        writeText: async (txt) => {
          copiedText = txt;
        },
      },
    },
    getActiveConversationId: () => parentId,
    personaApiFetch: async (apiPath) => {
      requests.push(apiPath);
      if (apiPath.includes(`conversationId=${parentId}`)) {
        return { ok: true, count: 0, events: [] };
      }
      if (apiPath === "/_agy/persona/debug-errors?limit=25" || apiPath === "/_agy/debug-errors?limit=25") {
        return { ok: true, count: globalEvents.length, events: globalEvents.slice() };
      }
      return { ok: true, count: 0, events: [] };
    },
  });

  const banner = document.createElement("div");
  banner.setAttribute("role", "alert");
  banner.textContent = "Model unavailable, retrying in 8s (attempt 2/9)";
  body.appendChild(banner);

  const inspector = api.initDebugErrorInspector();
  try {
    inspector.scan();
    await new Promise((r) => setTimeout(r, 15));

    assert.deepEqual(requests, [
      `/_agy/persona/debug-errors?limit=25&conversationId=${parentId}`,
      "/_agy/persona/debug-errors?limit=25",
    ]);

    const bar = body.querySelector('[data-agy-debug-bar="1"]');
    assert.ok(bar);
    assert.equal(bar.querySelector(".agy-debug-badge").textContent, "OTHER CONV");
    assert.match(bar.querySelector(".agy-debug-summary").textContent, /\[other conv a5b3d88d\]/);
    assert.match(bar.querySelector(".agy-debug-summary").textContent, /HTTP 429 \(MINIMAX_POOL_COOLDOWN\)/);

    const copyBtn = bar.querySelector('[data-agy-debug-action="copy"]');
    await copyBtn.click();
    const parsed = JSON.parse(copiedText);
    assert.equal(parsed.scopeFallback, true);
    assert.equal(parsed.latest.code, "MINIMAX_POOL_COOLDOWN");
    assert.equal(parsed.latest.conversationId, subagentId);
    assert.equal(parsed.recentAttempts.length, 1);
    assert.match(parsed.summary, /MINIMAX_POOL_COOLDOWN/);
  } finally {
    inspector.cleanup();
  }
});

test("unscoped debug-errors (empty conversationId and trajectoryId) do not bleed into a scoped tab", async () => {
  const minimaxConvId = "d02e8dfa-ffb7-4737-905a-0b3ab7206e65";
  const { document, body } = createFakeDom();
  const requests = [];
  let copiedText = "";
  const globalEvents = [
    {
      id: "evt-unscoped-1",
      at: "2026-12-22T21:20:00.000Z",
      conversationId: "",
      trajectoryId: "",
      provider: "opencode",
      backend: "opencode",
      model: "raw@opencode:deepseek-v4.1-flash-free",
      account: "",
      statusCode: 404,
      code: "HTTP_404",
      error: "Requested entity was not found",
      detail: "",
      phase: "fatal",
      attempt: 1,
      retryable: false,
    },
  ];

  const api = createDebugHelpersHarness({
    document,
    decodeURIComponent,
    window: {
      location: {
        pathname: `/chat/${minimaxConvId}`,
        search: "",
        hash: "",
      },
    },
    navigator: {
      clipboard: {
        writeText: async (txt) => {
          copiedText = txt;
        },
      },
    },
    getActiveConversationId: () => minimaxConvId,
    personaApiFetch: async (apiPath) => {
      requests.push(apiPath);
      if (apiPath.includes(`conversationId=${minimaxConvId}`)) {
        return { ok: true, count: 0, events: [] };
      }
      if (apiPath === "/_agy/persona/debug-errors?limit=25" || apiPath === "/_agy/debug-errors?limit=25") {
        return { ok: true, count: globalEvents.length, events: globalEvents.slice() };
      }
      return { ok: true, count: 0, events: [] };
    },
  });

  const banner = document.createElement("div");
  banner.setAttribute("role", "alert");
  banner.textContent = "Agent terminated due to error";
  body.appendChild(banner);

  const inspector = api.initDebugErrorInspector();
  try {
    inspector.scan();
    await new Promise((r) => setTimeout(r, 15));

    const bar = body.querySelector('[data-agy-debug-bar="1"]');
    assert.ok(bar);
    assert.equal(bar.hidden, true, "unscoped error must not render in a scoped conversation tab");
    assert.equal(bar.style.display, "none");
    assert.equal(bar.querySelector('[data-agy-debug-action="copy"]'), null);
    assert.equal(requests.length, 2);
  } finally {
    inspector.cleanup();
  }
});

test("Copy Debug Info with empty cache fetches fresh events before writing to clipboard", async () => {
  const convId = "a5b3d88d-5555-6666-7777-888888888888";
  const { document, body } = createFakeDom();
  const requests = [];
  let copiedText = "";
  let serveEvents = false;
  const freshEvent = {
    id: "evt-fresh-1",
    at: "2026-12-21T00:48:30.000Z",
    conversationId: convId,
    trajectoryId: "traj-fresh-1",
    provider: "minimax",
    model: "MiniMax-M4",
    account: "pool-2",
    statusCode: 429,
    code: "1039",
    error: "Too many requests",
    detail: "Quota exceeded on pool-2",
    phase: "stream",
    attempt: 4,
    retryable: true,
  };

  const api = createDebugHelpersHarness({
    document,
    decodeURIComponent,
    window: {
      location: {
        pathname: "/chat",
        search: `?tab=subagent_convo__${convId}`,
        hash: "",
      },
    },
    navigator: {
      clipboard: {
        writeText: async (txt) => {
          copiedText = txt;
        },
      },
    },
    getActiveConversationId: () => "2411d36b-1111-2222-3333-444444444444",
    personaApiFetch: async (apiPath) => {
      requests.push(apiPath);
      if (!serveEvents) {
        return { ok: true, count: 0, events: [] };
      }
      return { ok: true, count: 1, events: [freshEvent] };
    },
  });

  const banner = document.createElement("div");
  banner.setAttribute("role", "alert");
  banner.textContent = "Model unavailable, retrying in 5s (attempt 4/9)";
  body.appendChild(banner);

  const inspector = api.initDebugErrorInspector();
  try {
    inspector.scan();
    await new Promise((r) => setTimeout(r, 15));
    assert.equal(inspector.getCachedEvents().length, 0);

    // With no captured upstream error, the retry bar stays hidden instead of cluttering the chat bar.
    const bar = body.querySelector('[data-agy-debug-bar="1"]');
    assert.equal(bar.hidden, true);
    assert.equal(bar.style.display, "none");

    // Now the proxy records a fresh event; next scan/poll surfaces the real upstream error and unhides the bar.
    serveEvents = true;
    const reqCountBeforeClick = requests.length;
    await inspector.fetchDebugErrors({ force: true, anchorEl: banner });
    assert.equal(bar.hidden, false);
    assert.equal(bar.style.display, "");
    const copyBtn = bar.querySelector('[data-agy-debug-action="copy"]');
    await copyBtn.click();

    assert.ok(requests.length > reqCountBeforeClick, "Expected fetch before clipboard write");
    assert.equal(requests[reqCountBeforeClick], `/_agy/persona/debug-errors?limit=25&conversationId=${convId}`);

    const parsed = JSON.parse(copiedText);
    assert.equal(parsed.conversationId, convId);
    assert.equal(parsed.latest.id, "evt-fresh-1");
    assert.equal(parsed.latest.statusCode, 429);
    assert.equal(parsed.recentAttempts.length, 1);
    assert.match(bar.querySelector(".agy-debug-summary").textContent, /HTTP 429 \(1039\)/);
  } finally {
    inspector.cleanup();
  }
});

test("debug bar docks once inside .surface-composer before .surface-composer-card instead of message list", async () => {
  const { document, body } = createFakeDom();
  const pane = document.createElement("div");
  const msgList = document.createElement("div");
  msgList.className = "message-list";

  const retryBanner = document.createElement("div");
  retryBanner.setAttribute("role", "status");
  retryBanner.textContent = "Model unavailable, retrying in 4s (attempt 1/9)";
  msgList.appendChild(retryBanner);

  const fatalBanner = document.createElement("div");
  fatalBanner.setAttribute("role", "alert");
  fatalBanner.textContent = "Agent terminated due to error";
  msgList.appendChild(fatalBanner);

  const composer = document.createElement("div");
  composer.className = "surface-composer";
  const card = document.createElement("div");
  card.className = "surface-composer-card";
  composer.appendChild(card);

  pane.appendChild(msgList);
  pane.appendChild(composer);
  body.appendChild(pane);

  const api = createDebugHelpersHarness({
    document,
    window: { location: { href: "http://127.0.0.1:29413/", pathname: "/", search: "", hash: "" } },
    getActiveConversationId: () => "",
    personaApiFetch: async () => ({ ok: true, count: 0, events: [] }),
  });

  const inspector = api.initDebugErrorInspector();
  try {
    inspector.scan();
    await new Promise((r) => setTimeout(r, 10));

    assert.equal(
      msgList.querySelectorAll('[data-agy-debug-bar="1"]').length,
      0,
      "Message list must not receive injected debug bars when .surface-composer exists"
    );
    const bars = composer.querySelectorAll('[data-agy-debug-bar="1"]');
    assert.equal(bars.length, 1, "Multiple error surfaces in one pane should collapse to one docked bar");
    assert.equal(bars[0].getAttribute("data-agy-debug-docked"), "composer");
    assert.equal(composer.children[0], bars[0], "Docked debug bar must render before .surface-composer-card");
    assert.equal(composer.children[1], card);
    assert.equal(
      bars[0].getAttribute("data-agy-debug-kind"),
      "error",
      "Fatal/terminated surface should take precedence over retry surface in the docked bar"
    );
  } finally {
    inspector.cleanup();
  }
});

test("scopeFallback ignores global events older than 60s from other conversations", async () => {
  const activeConvId = "036e8c31-eabc-4b8a-91b6-4315a5a1fe84";
  const otherConvId = "e3fa065f-8b22-4293-a201-edfdda2dfe23";
  const { document, body } = createFakeDom();
  const staleGlobalEvents = [
    {
      id: "evt-stale-1",
      at: new Date(Date.now() - 15 * 60_000).toISOString(),
      conversationId: otherConvId,
      trajectoryId: otherConvId,
      provider: "native",
      backend: "native",
      model: "gemini-4-neon-medium",
      statusCode: 503,
      code: "MODEL_UNAVAILABLE_503",
      error: "No capacity",
      detail: "stale capacity error",
      phase: "retry",
      attempt: 2,
      retryable: true,
    },
  ];
  const api = createDebugHelpersHarness({
    document,
    decodeURIComponent,
    window: { location: { pathname: `/chat/${activeConvId}`, search: "", hash: "" } },
    getActiveConversationId: () => activeConvId,
    personaApiFetch: async (apiPath) => {
      if (apiPath.includes(`conversationId=${activeConvId}`)) {
        return { ok: true, count: 0, events: [] };
      }
      return { ok: true, count: staleGlobalEvents.length, events: staleGlobalEvents };
    },
  });
  const banner = document.createElement("div");
  banner.setAttribute("role", "alert");
  banner.textContent = "Something went wrong. Please try again later.";
  body.appendChild(banner);

  const inspector = api.initDebugErrorInspector();
  try {
    inspector.scan();
    await new Promise((r) => setTimeout(r, 15));
    const bars = body.querySelectorAll('[data-agy-debug-bar="1"]');
    if (bars.length > 0) {
      assert.equal(bars[0].hidden, true, "stale cross-conversation event must keep debug bar hidden");
    }
  } finally {
    inspector.cleanup();
  }
});
