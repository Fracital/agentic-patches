import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const LIVE_JS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/live.css");
const PROXY_JS_PATH = path.resolve("/home/dev/src/agentic-patches/patches/antigravity/accountProxy.js");

function makeFakeElement(tag) {
  const attrs = new Map();
  const classes = new Set();
  const listeners = new Map();
  const children = [];
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    type: "",
    disabled: false,
    hidden: false,
    title: "",
    innerHTML: "",
    textContent: "",
    parentElement: null,
    dataset: {},
    style: {},
    set className(val) {
      classes.clear();
      for (const c of String(val || "").split(/\s+/).filter(Boolean)) classes.add(c);
    },
    get className() {
      return Array.from(classes).join(" ");
    },
    classList: {
      add(c) {
        classes.add(c);
      },
      remove(c) {
        classes.delete(c);
      },
      contains(c) {
        return classes.has(c);
      },
    },
    setAttribute(k, v) {
      attrs.set(k, String(v));
    },
    getAttribute(k) {
      return attrs.has(k) ? attrs.get(k) : null;
    },
    hasAttribute(k) {
      return attrs.has(k);
    },
    removeAttribute(k) {
      attrs.delete(k);
    },
    appendChild(child) {
      if (child) {
        child.parentElement = el;
        children.push(child);
      }
      return child;
    },
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    closest(sel) {
      if (sel === ".agy-acct-row") {
        let cur = el;
        while (cur) {
          if (cur.classList?.contains("agy-acct-row")) return cur;
          cur = cur.parentElement;
        }
      }
      return null;
    },
    async triggerClick() {
      let stopped = false;
      let prevented = false;
      const ev = {
        target: el,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
      };
      for (const fn of listeners.get("click") || []) {
        await fn(ev);
      }
      return { stopped, prevented };
    },
  };
  return el;
}

function loadRefreshHelpers({ personaApiFetch, bridge = null } = {}) {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("  const REFRESH_ICON_SVG =");
  const end = src.indexOf("\n  async function refreshAllAccountsFromUi(", start);
  assert.ok(start > 0 && end > start, "refresh helper block found in live.js");
  const block = src.slice(start, end);

  const fakeDoc = {
    createElement: (tag) => makeFakeElement(tag),
  };
  const fakeWin = {
    agyAccountBridge: bridge,
  };
  let statusSnapshots = [];
  let scheduledRenders = 0;

  const factory = new Function(
    "document",
    "window",
    "personaApiFetch",
    "applyStatusSnapshot",
    "scheduleAccountUiRender",
    `
    let latestUsage = null;
    let usageFetchedAt = 0;
    let cachedPersonaState = null;
    let cachedProvidersState = null;
    let cachedChatGptUsage = null;
    let lastChatGptUsageFetchAt = 0;
    let cachedTokenmaxxingState = null;
    ${block}
    return {
      buildAccountRefreshButton,
      refreshSingleAccountFromUi,
      getState: () => ({
        latestUsage,
        usageFetchedAt,
        cachedPersonaState,
        cachedProvidersState,
        cachedChatGptUsage,
        lastChatGptUsageFetchAt,
        cachedTokenmaxxingState,
      }),
    };
    `
  );

  const api = factory(
    fakeDoc,
    fakeWin,
    personaApiFetch,
    (st) => statusSnapshots.push(st),
    () => {
      scheduledRenders += 1;
    }
  );
  return {
    ...api,
    getStatusSnapshots: () => statusSnapshots,
    getScheduledRenders: () => scheduledRenders,
  };
}

test("Settings > Accounts refresh controls are wired in live.js and styled in live.css", () => {
  const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  assert.match(css, /\.agy-m3-refresh-btn\.is-spinning svg/);
  assert.match(css, /\.agy-acct-row\[data-refreshing="true"\]/);
  assert.match(css, /\.agy-acct-error-banner/);

  assert.match(js, /function buildAccountRefreshButton\(/);
  assert.match(js, /async function refreshSingleAccountFromUi\(/);
  assert.match(js, /refreshSingleAccountFromUi\(\{\s*provider:\s*"antigravity"/);
  assert.match(js, /refreshSingleAccountFromUi\(\{\s*provider:\s*"minimax"/);
  assert.match(js, /refreshSingleAccountFromUi\(\{\s*provider:\s*providerId/);
  assert.match(js, /refreshSingleAccountFromUi\(\{\s*provider:\s*"tokenmaxxing"/);
  assert.match(js, /agy-acct-error-banner/);
});

test("accountProxy.js exposes /_agy/providers/accounts/refresh and /_agy/accounts/refresh", () => {
  const proxy = fs.readFileSync(PROXY_JS_PATH, "utf8");
  assert.match(proxy, /earlyPath === "\/_agy\/providers\/accounts\/refresh"/);
  assert.match(proxy, /earlyPath === "\/_agy\/accounts\/refresh"/);
  assert.match(proxy, /async refreshSingleAccount\(params = \{\}\)/);
});

test("buildAccountRefreshButton applies spinner/pending state during refresh and clears it after", async () => {
  const calls = [];
  let resolveFetch;
  const fetchPromise = new Promise((resolve) => {
    resolveFetch = resolve;
  });

  const { buildAccountRefreshButton, refreshSingleAccountFromUi, getState, getStatusSnapshots, getScheduledRenders } =
    loadRefreshHelpers({
      personaApiFetch: async (apiPath, opts) => {
        calls.push({ apiPath, opts });
        return fetchPromise;
      },
    });

  const row = makeFakeElement("div");
  row.className = "agy-m3-pool-item agy-acct-row";
  let mutated = 0;
  let clearedErrors = 0;
  const opts = {
    onMutate: () => {
      mutated += 1;
    },
    onClearError: () => {
      clearedErrors += 1;
    },
    onError: () => {
      assert.fail("onError should not be called on success");
    },
  };

  const btn = buildAccountRefreshButton(
    "darcy@example.com",
    () => refreshSingleAccountFromUi({ provider: "antigravity", profileName: "acct-1", opts }),
    opts
  );
  row.appendChild(btn);

  assert.equal(btn.getAttribute("data-agy-acct-refresh"), "1");
  assert.equal(btn.disabled, false);

  const clickPromise = btn.triggerClick();
  await Promise.resolve();

  assert.equal(btn.disabled, true);
  assert.equal(btn.classList.contains("is-spinning"), true);
  assert.equal(btn.getAttribute("aria-busy"), "true");
  assert.equal(row.getAttribute("data-refreshing"), "true");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].apiPath, "/_agy/providers/accounts/refresh");
  assert.equal(calls[0].opts.method, "POST");
  assert.deepEqual(calls[0].opts.body, {
    provider: "antigravity",
    id: "",
    profileName: "acct-1",
  });

  const updatedStatus = { activeProfile: "acct-1", profiles: [{ name: "acct-1", email: "darcy@example.com" }] };
  const updatedUsage = { accounts: [{ name: "acct-1", models: [{ modelId: "gemini-2.5-pro", remainingFraction: 0.9 }] }] };
  resolveFetch({ ok: true, status: updatedStatus, usage: updatedUsage });

  const evResult = await clickPromise;
  assert.equal(evResult.prevented, true);
  assert.equal(evResult.stopped, true);
  assert.equal(btn.disabled, false);
  assert.equal(btn.classList.contains("is-spinning"), false);
  assert.equal(btn.getAttribute("aria-busy"), null);
  assert.equal(row.getAttribute("data-refreshing"), null);
  assert.equal(clearedErrors, 1);
  assert.equal(mutated, 1);
  assert.equal(getScheduledRenders(), 1);
  assert.deepEqual(getStatusSnapshots(), [updatedStatus]);
  assert.deepEqual(getState().latestUsage, updatedUsage);
});

test("buildAccountRefreshButton surfaces error and clears spinner on failure without hanging", async () => {
  const errors = [];
  const { buildAccountRefreshButton, refreshSingleAccountFromUi } = loadRefreshHelpers({
    personaApiFetch: async () => {
      throw new Error("HTTP 401: Invalid OAuth refresh token");
    },
  });

  const row = makeFakeElement("div");
  row.className = "agy-m3-pool-item agy-acct-row";
  const opts = {
    onError: (msg) => errors.push(msg),
    onMutate: () => {
      assert.fail("onMutate should not be called on error");
    },
  };

  const btn = buildAccountRefreshButton(
    "claude-1",
    () => refreshSingleAccountFromUi({ provider: "claude", id: "cl_1", opts }),
    opts
  );
  row.appendChild(btn);

  await btn.triggerClick();

  assert.equal(btn.disabled, false);
  assert.equal(btn.classList.contains("is-spinning"), false);
  assert.equal(btn.getAttribute("aria-busy"), null);
  assert.equal(row.getAttribute("data-refreshing"), null);
  assert.deepEqual(errors, ["HTTP 401: Invalid OAuth refresh token"]);
});
