import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const LIVE_JS_PATH = path.resolve(import.meta.dirname, "..", "patches", "antigravity", "live.js");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");

function extractFunctionSource(src, fnName) {
  const marker = `function ${fnName}(`;
  const start = src.indexOf(marker);
  assert.ok(start !== -1, `Could not find ${marker} in live.js`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let inLineComment = false;
  let inBlockComment = false;
  let escape = false;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    const next = src[i + 1];
    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }
    if (escape) {
      escape = false;
      continue;
    }
    if (ch === "\\" && (inSingle || inDouble || inTemplate)) {
      escape = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "`") inTemplate = false;
      continue;
    }
    if (ch === "/" && next === "/") {
      inLineComment = true;
      i += 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i += 1;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function body for ${fnName}`);
}

function makeFakeElement(tag, initial = {}) {
  const attrs = new Map();
  const children = [];
  const styleWrites = [];
  const style = {
    setProperty(prop, value, priority) {
      styleWrites.push({ prop, value, priority });
      const camel = prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      this[camel] = value;
    },
  };
  const el = {
    tagName: String(tag || "div").toUpperCase(),
    className: "",
    textContent: "",
    innerHTML: "",
    title: "",
    dataset: {},
    style,
    styleWrites,
    children,
    parentElement: null,
    isConnected: true,
    offsetWidth: 440,
    offsetHeight: 320,
    scrollHeight: 320,
    get childElementCount() {
      return children.length;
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
    appendChild(child) {
      child.parentElement = el;
      children.push(child);
      return child;
    },
    remove() {
      if (el.parentElement) {
        const idx = el.parentElement.children.indexOf(el);
        if (idx >= 0) el.parentElement.children.splice(idx, 1);
        el.parentElement = null;
      }
    },
    contains(other) {
      let cur = other;
      while (cur) {
        if (cur === el) return true;
        cur = cur.parentElement;
      }
      return false;
    },
    closest() {
      return null;
    },
    querySelector(sel) {
      return el.querySelectorAll(sel)[0] || null;
    },
    querySelectorAll(sel) {
      const out = [];
      const parts = String(sel).split(",").map((s) => s.trim());
      const matchesOne = (node, s) => {
        if (s.startsWith(".")) {
          const cls = s.slice(1);
          return String(node.className || "").split(/\s+/).includes(cls);
        }
        const m = s.match(/^\[([a-zA-Z0-9_-]+)="([^"]+)"\]$/);
        if (m) return node.getAttribute(m[1]) === m[2];
        return false;
      };
      const walk = (node) => {
        for (const c of node.children) {
          if (parts.some((p) => matchesOne(c, p))) out.push(c);
          walk(c);
        }
      };
      walk(el);
      return out;
    },
    getBoundingClientRect() {
      return { left: 366, top: 290, right: 806, bottom: 610, width: 440, height: 320 };
    },
    ...initial,
  };
  return el;
}

test("repositionUsagePopup is a no-op when geometry has not changed on repeated calls", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const rafQueue = [];

  const ctx = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => null },
    document: { body: {}, documentElement: {}, querySelector: () => null, querySelectorAll: () => [] },
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
  });
  const repositionUsagePopup = vm.runInContext(`(() => { ${findFn}\n ${posFn}\n return repositionUsagePopup; })()`, ctx);

  const menuEl = makeFakeElement("div", {
    getBoundingClientRect: () => ({ left: 80, right: 360, top: 200, bottom: 720, width: 280, height: 520 }),
  });
  const container = makeFakeElement("div", {
    getBoundingClientRect: () => ({ left: 366, right: 806, top: 290, bottom: 610, width: 440, height: 320 }),
  });
  const panel = makeFakeElement("div", {
    closest: () => container,
    getBoundingClientRect: () => ({ left: 366, right: 806, top: 290, bottom: 610, width: 440, height: 320 }),
  });
  container.appendChild(panel);
  const trigger = makeFakeElement("button", {
    closest: (sel) => (sel.includes('[role="menu"]') ? menuEl : null),
    getBoundingClientRect: () => ({ left: 88, right: 352, top: 680, bottom: 710, width: 264, height: 30 }),
  });
  trigger.setAttribute("data-testid", "model-selector-view-usage");

  const first = repositionUsagePopup(panel, trigger);
  assert.equal(first.side, "right");
  assert.ok(container.styleWrites.length > 0, "first call should apply styles");

  const writesAfterFirst = container.styleWrites.length;
  const rafsAfterFirst = rafQueue.length;

  const second = repositionUsagePopup(panel, trigger);
  assert.equal(second.left, first.left);
  assert.equal(second.top, first.top);
  assert.equal(
    container.styleWrites.length,
    writesAfterFirst,
    `second identical repositionUsagePopup call re-wrote ${container.styleWrites.length - writesAfterFirst} style props`
  );
  assert.equal(
    rafQueue.length,
    rafsAfterFirst,
    `second identical repositionUsagePopup call queued ${rafQueue.length - rafsAfterFirst} extra rAF frames`
  );
});

test("enhanceOpenUsagePopup does not call repositionUsagePopup when content sig is unchanged", () => {
  const enhanceSrc = extractFunctionSource(LIVE_SRC, "enhanceOpenUsagePopup");
  const container = makeFakeElement("div");
  const panel = makeFakeElement("div", { closest: () => container });
  panel.setAttribute("data-testid", "model-quota-panel");
  container.appendChild(panel);

  let repositionCalls = 0;
  const rafQueue = [];

  const ctx = vm.createContext({
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Promise,
    document: {
      createElement: (tag) => makeFakeElement(tag),
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === '[data-testid="model-quota-panel"]' ? [panel] : []),
    },
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
    latestStatus: { profiles: [] },
    latestUsage: {},
    cachedPersonaState: {
      accounts: [
        {
          id: "mm-1",
          active: true,
          inPool: true,
          plan: "Coding",
          quota: { fiveHour: { remainingFraction: 0.8 }, weekly: { remainingFraction: 0.9 } },
        },
      ],
    },
    cachedProvidersState: {},
    cachedChatGptUsage: null,
    lastMinimaxLimitsFetchAt: Date.now(),
    lastChatGptUsageFetchAt: Date.now(),
    refreshStatus: () => Promise.resolve(),
    refreshUsage: () => Promise.resolve(),
    ensurePersonaStateLoaded: () => Promise.resolve(),
    ensureProvidersStateLoaded: () => Promise.resolve(),
    refreshFreebuffUsageIfStale: () => Promise.resolve(),
    refreshMinimaxLimitsIfStale: () => Promise.resolve(),
    refreshChatGptUsageIfStale: () => Promise.resolve(),
    getProfileRingSig: () => "",
    getProfileRingBuckets: () => [],
    getProfilePlanLabel: () => "",
    formatResetShort: () => "",
    uniqueLogoSvg: (s) => s,
    stampCooldownBadge: () => {},
    positionSubmenu: () => {},
    findUsagePopupContainer: () => container,
    repositionUsagePopup: () => {
      repositionCalls += 1;
      container.dataset.agyUsagePosSig = "right:366:290:700";
      return { side: "right", top: 290, left: 366, styleTop: 290, styleLeft: 366, maxHeight: 700 };
    },
    GEMINI_LOGO_SVG: "",
    MINIMAX_LOGO_SVG: "",
    CLAUDE_LOGO_SVG: "",
    OPENAI_LOGO_SVG: "",
    DEEPSEEK_LOGO_SVG: "",
    OPENCODE_LOGO_SVG: "",
    FREEBUFF_LOGO_SVG: "",
  });

  const enhanceOpenUsagePopup = vm.runInContext(`(() => { ${enhanceSrc}\n return enhanceOpenUsagePopup; })()`, ctx);

  // Initial render should build the matrix and position once.
  enhanceOpenUsagePopup();
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.ok(panel.querySelector(".agy-usage-matrix"), "matrix should be rendered after first call");
  assert.ok(repositionCalls >= 1, "initial render should position the popup");

  // Subsequent poll / DOM pass with unchanged signature must not reposition again.
  repositionCalls = 0;
  enhanceOpenUsagePopup();
  while (rafQueue.length > 0) rafQueue.shift()();
  assert.equal(
    repositionCalls,
    0,
    `expected 0 repositionUsagePopup calls on unchanged sig, got ${repositionCalls}`
  );
});

test("repositionUsagePopup sizes popup width from content instead of fixed 440px/560px bounds", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");

  const ctx = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => null },
    document: { body: {}, documentElement: {}, querySelector: () => null, querySelectorAll: () => [] },
    requestAnimationFrame: () => 1,
  });
  const repositionUsagePopup = vm.runInContext(`(() => { ${findFn}\n ${posFn}\n return repositionUsagePopup; })()`, ctx);

  const container = makeFakeElement("div", {
    offsetWidth: 280,
    getBoundingClientRect: () => ({ left: 366, right: 646, top: 290, bottom: 520, width: 280, height: 230 }),
  });
  const panel = makeFakeElement("div", {
    offsetWidth: 280,
    closest: () => container,
    getBoundingClientRect: () => ({ left: 366, right: 646, top: 290, bottom: 520, width: 280, height: 230 }),
  });
  container.appendChild(panel);

  repositionUsagePopup(panel);

  const panelWidth = panel.styleWrites.find((w) => w.prop === "width");
  const panelMinWidth = panel.styleWrites.find((w) => w.prop === "min-width");
  const panelMaxWidth = panel.styleWrites.find((w) => w.prop === "max-width");
  assert.equal(panelWidth?.value, "max-content");
  assert.equal(panelMinWidth?.value, "0");
  assert.equal(panelMaxWidth?.value, "calc(100vw - 24px)");

  const contWidth = container.styleWrites.find((w) => w.prop === "width");
  const contMinWidth = container.styleWrites.find((w) => w.prop === "min-width");
  const contMaxWidth = container.styleWrites.find((w) => w.prop === "max-width");
  assert.equal(contWidth?.value, "max-content");
  assert.equal(contMinWidth?.value, "0");
  assert.equal(contMaxWidth?.value, "calc(100vw - 24px)");
});

test("suspended 403 badge and usage quota label styles wrap inside container and popup width is auto", () => {
  const cssPath = path.resolve(import.meta.dirname, "..", "patches", "antigravity", "live.css");
  const css = fs.readFileSync(cssPath, "utf8");

  const suspBlock = css.match(/\.agy-acct-badge--suspended\s*\{([^}]*)\}/);
  assert.ok(suspBlock, "expected .agy-acct-badge--suspended rule in live.css");
  assert.match(suspBlock[1], /white-space:\s*normal/);
  assert.match(suspBlock[1], /overflow-wrap:\s*anywhere/);
  assert.match(suspBlock[1], /max-width:\s*100%/);

  const labelBlock = css.match(/\.agy-usage-pct--label\s*\{([^}]*)\}/);
  assert.ok(labelBlock, "expected .agy-usage-pct--label rule in live.css");
  assert.match(labelBlock[1], /width:\s*auto/);
  assert.match(labelBlock[1], /white-space:\s*normal/);
  assert.match(labelBlock[1], /overflow-wrap:\s*anywhere/);

  const panelBlock = css.match(/\[data-testid="model-quota-panel"\]\s*\{([^}]*)\}/);
  assert.ok(panelBlock, "expected [data-testid=\"model-quota-panel\"] rule in live.css");
  assert.match(panelBlock[1], /width:\s*max-content/);
  assert.match(panelBlock[1], /min-width:\s*0/);
  assert.match(panelBlock[1], /max-width:\s*calc\(100vw - 24px\)/);

  assert.match(LIVE_SRC, /dashEl\.className\s*=\s*"agy-usage-pct agy-usage-pct--label text-muted-foreground opacity-50"/);
});

test("repositionUsagePopup resets transform when Radix mutates transform with unchanged pos sig", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const rafQueue = [];

  const ctx = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => null },
    document: { body: {}, documentElement: {}, querySelector: () => null, querySelectorAll: () => [] },
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
    },
  });
  const repositionUsagePopup = vm.runInContext(`(() => { ${findFn}\n ${posFn}\n return repositionUsagePopup; })()`, ctx);

  const menuEl = makeFakeElement("div", {
    getBoundingClientRect: () => ({ left: 80, right: 360, top: 260, bottom: 720, width: 280, height: 460 }),
  });
  const container = makeFakeElement("div", {
    getBoundingClientRect: () => ({ left: 366, right: 806, top: 290, bottom: 610, width: 440, height: 320 }),
  });
  const panel = makeFakeElement("div", {
    closest: () => container,
    getBoundingClientRect: () => ({ left: 366, right: 806, top: 290, bottom: 610, width: 440, height: 320 }),
  });
  container.appendChild(panel);
  const trigger = makeFakeElement("button", {
    closest: (sel) => (sel.includes('[role="menu"]') ? menuEl : null),
    getBoundingClientRect: () => ({ left: 88, right: 352, top: 680, bottom: 710, width: 264, height: 30 }),
  });
  trigger.setAttribute("data-testid", "model-selector-view-usage");

  repositionUsagePopup(panel, trigger);
  assert.equal(container.style.transform, "none");

  // Simulate Radix/Floating-UI re-applying a transform after initial positioning.
  container.style.transform = "translate3d(120px, -40px, 0px)";
  repositionUsagePopup(panel, trigger);
  assert.equal(container.style.transform, "none");
});

test("repositionUsagePopup does not cache fallback model-selector-trigger as anchor", () => {
  const findFn = extractFunctionSource(LIVE_SRC, "findUsagePopupContainer");
  const posFn = extractFunctionSource(LIVE_SRC, "repositionUsagePopup");
  const fallbackTrigger = makeFakeElement("button", {
    getBoundingClientRect: () => ({ left: 40, right: 180, top: 740, bottom: 772, width: 140, height: 32 }),
  });

  const ctx = vm.createContext({
    window: { innerWidth: 1280, innerHeight: 800, getComputedStyle: () => null },
    document: {
      body: {},
      documentElement: {},
      querySelector: (sel) => (sel === 'button[data-testid="model-selector-trigger"]' ? fallbackTrigger : null),
      querySelectorAll: () => [],
    },
    requestAnimationFrame: () => 1,
  });
  const repositionUsagePopup = vm.runInContext(`(() => { ${findFn}\n ${posFn}\n return repositionUsagePopup; })()`, ctx);

  const container = makeFakeElement("div", {
    getBoundingClientRect: () => ({ left: 200, right: 600, top: 200, bottom: 500, width: 400, height: 300 }),
  });
  const panel = makeFakeElement("div", {
    closest: () => container,
    getBoundingClientRect: () => ({ left: 200, right: 600, top: 200, bottom: 500, width: 400, height: 300 }),
  });
  container.appendChild(panel);

  repositionUsagePopup(panel);
  assert.equal(panel.__agyUsageAnchor, undefined);
});

test("enhanceOpenUsagePopup includes MiniMax plan in signature and re-renders when plan arrives", () => {
  const enhanceSrc = extractFunctionSource(LIVE_SRC, "enhanceOpenUsagePopup");
  const container = makeFakeElement("div");
  const panel = makeFakeElement("div", { closest: () => container });
  panel.setAttribute("data-testid", "model-quota-panel");
  container.appendChild(panel);

  let limitsRefreshCalls = 0;
  const personaState = {
    accounts: [
      {
        id: "mm-1",
        active: true,
        inPool: true,
        authMode: "oauth",
        plan: "",
        quota: { fiveHour: { remainingFraction: 1 }, weekly: { remainingFraction: 0.5 } },
      },
    ],
  };

  const ctx = vm.createContext({
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Promise,
    document: {
      createElement: (tag) => makeFakeElement(tag),
      querySelector: () => null,
      querySelectorAll: (sel) => (sel === '[data-testid="model-quota-panel"]' ? [panel] : []),
    },
    requestAnimationFrame: () => 1,
    latestStatus: { profiles: [] },
    latestUsage: {},
    cachedPersonaState: personaState,
    cachedProvidersState: {},
    cachedChatGptUsage: null,
    lastMinimaxLimitsFetchAt: Date.now(),
    lastChatGptUsageFetchAt: Date.now(),
    refreshStatus: () => Promise.resolve(),
    refreshUsage: () => Promise.resolve(),
    ensurePersonaStateLoaded: () => Promise.resolve(),
    ensureProvidersStateLoaded: () => Promise.resolve(),
    refreshFreebuffUsageIfStale: () => Promise.resolve(),
    refreshMinimaxLimitsIfStale: () => {
      limitsRefreshCalls += 1;
      return Promise.resolve();
    },
    refreshChatGptUsageIfStale: () => Promise.resolve(),
    getProfileRingSig: () => "",
    getProfileRingBuckets: () => [],
    getProfilePlanLabel: () => "",
    formatResetShort: () => "",
    uniqueLogoSvg: (s) => s,
    stampCooldownBadge: () => {},
    positionSubmenu: () => {},
    findUsagePopupContainer: () => container,
    repositionUsagePopup: () => ({ side: "right", top: 290, left: 366, styleTop: 290, styleLeft: 366, maxHeight: 700 }),
    GEMINI_LOGO_SVG: "",
    MINIMAX_LOGO_SVG: "",
    CLAUDE_LOGO_SVG: "",
    OPENAI_LOGO_SVG: "",
    DEEPSEEK_LOGO_SVG: "",
    OPENCODE_LOGO_SVG: "",
    FREEBUFF_LOGO_SVG: "",
  });

  const enhanceOpenUsagePopup = vm.runInContext(`(() => { ${enhanceSrc}\n return enhanceOpenUsagePopup; })()`, ctx);
  enhanceOpenUsagePopup();
  assert.ok(limitsRefreshCalls >= 1, "missing MiniMax plan should trigger refreshMinimaxLimitsIfStale");
  const sigWithoutPlan = panel.dataset.agyUsageMatrixSig;

  personaState.accounts[0].plan = "M Plan Build";
  enhanceOpenUsagePopup();
  assert.notEqual(panel.dataset.agyUsageMatrixSig, sigWithoutPlan);
  assert.match(panel.dataset.agyUsageMatrixSig, /M Plan Build/);
  const planNodes = panel.querySelectorAll(".agy-usage-acct-plan");
  assert.ok(planNodes.some((n) => n.textContent === "M Plan Build"), "expected M Plan Build in rendered usage row");
});
