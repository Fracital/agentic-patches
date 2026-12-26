import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BG_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/backgrounds.js");
const THEME_PRESETS_PATH = path.join(REPO_ROOT, "patches/antigravity/themePresets.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const themePresets = require(THEME_PRESETS_PATH);

function createMockDomEnv({ initialStorage = {}, saveConfigImpl = null, enableWorker = false, initialMods = null } = {}) {
  const storageMap = new Map(Object.entries(initialStorage));
  if (initialMods !== null) {
    storageMap.set("agy.mods.v1", JSON.stringify(initialMods));
  }

  class MockClassList {
    constructor() {
      this._set = new Set();
    }
    add(...names) {
      for (const n of names) if (n) this._set.add(n);
    }
    remove(...names) {
      for (const n of names) this._set.delete(n);
    }
    toggle(name, force) {
      if (force === undefined) {
        if (this._set.has(name)) {
          this._set.delete(name);
          return false;
        }
        this._set.add(name);
        return true;
      }
      if (force) {
        this._set.add(name);
        return true;
      }
      this._set.delete(name);
      return false;
    }
    contains(name) {
      return this._set.has(name);
    }
  }

  class MockStyle {
    constructor() {
      this._props = new Map();
    }
    setProperty(k, v) {
      this._props.set(k, String(v));
    }
    removeProperty(k) {
      this._props.delete(k);
    }
    getPropertyValue(k) {
      return this._props.get(k) || "";
    }
  }

  class MockElement {
    constructor(tagName) {
      this.tagName = String(tagName || "DIV").toUpperCase();
      this.id = "";
      this.className = "";
      this.classList = new MockClassList();
      this.style = new MockStyle();
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this._listeners = new Map();
      this.width = 0;
      this.height = 0;
      this.readyState = 0;
      this.paused = true;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === "src") this.src = "";
    }
    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    prepend(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.unshift(child);
    }
    insertBefore(child, ref) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      const idx = this.children.indexOf(ref);
      if (idx === -1) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx !== -1) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    addEventListener(type, fn) {
      if (!this._listeners.has(type)) this._listeners.set(type, new Set());
      this._listeners.get(type).add(fn);
    }
    removeEventListener(type, fn) {
      this._listeners.get(type)?.delete(fn);
    }
    dispatchEvent(ev) {
      const fns = [...(this._listeners.get(ev.type) || [])];
      for (const fn of fns) fn(ev);
    }
    matchesSelector(sel) {
      return sel
        .split(",")
        .map((s) => s.trim())
        .some((part) => {
          if (part.startsWith(".")) {
            const cls = part.slice(1);
            return this.className.split(/\s+/).includes(cls) || this.classList.contains(cls);
          }
          if (part.startsWith("#")) return this.id === part.slice(1);
          return this.tagName === part.toUpperCase();
        });
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = (node) => {
        for (const ch of node.children) {
          if (ch.matchesSelector(sel)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    }
    getContext(kind) {
      if (kind === "2d") {
        return {
          fillStyle: "",
          fillRect() {},
          beginPath() {},
          moveTo() {},
          arc() {},
          fill() {},
          createRadialGradient() {
            return { addColorStop() {} };
          },
        };
      }
      return null;
    }
    pause() {
      this.paused = true;
    }
    play() {
      this.paused = false;
      return Promise.resolve();
    }
    load() {}
  }

  const documentElement = new MockElement("HTML");
  const body = new MockElement("BODY");
  documentElement.appendChild(body);

  function findById(node, id) {
    if (node.id === id) return node;
    for (const ch of node.children) {
      const found = findById(ch, id);
      if (found) return found;
    }
    return null;
  }

  function containsNode(root, target) {
    if (root === target) return true;
    for (const ch of root.children) {
      if (containsNode(ch, target)) return true;
    }
    return false;
  }

  const docListeners = new Map();
  const winListeners = new Map();
  const pendingImages = [];
  const createdWorkers = [];
  let rafSeq = 0;
  const activeRafs = new Map();

  class MockImage {
    constructor() {
      this.onload = null;
      this.onerror = null;
      this.complete = false;
      this.naturalWidth = 0;
      this._src = "";
      pendingImages.push(this);
    }
    get src() {
      return this._src;
    }
    set src(val) {
      this._src = String(val || "");
    }
    triggerLoad() {
      this.complete = true;
      this.naturalWidth = 1920;
      if (typeof this.onload === "function") this.onload();
    }
    triggerError() {
      if (typeof this.onerror === "function") this.onerror();
    }
  }

  class MockWorker {
    constructor(url) {
      this.url = url;
      this.messages = [];
      this.terminated = false;
      this.onmessage = null;
      this.onerror = null;
      createdWorkers.push(this);
    }
    postMessage(msg) {
      this.messages.push(msg);
    }
    terminate() {
      this.terminated = true;
    }
    emit(data) {
      if (this.terminated) return;
      if (typeof this.onmessage === "function") this.onmessage({ data });
    }
  }

  const document = {
    hidden: false,
    documentElement,
    body,
    hasFocus: () => true,
    contains: (el) => containsNode(documentElement, el),
    getElementById: (id) => findById(documentElement, id),
    createElement: (tag) => {
      const el = new MockElement(tag);
      if (enableWorker && String(tag).toLowerCase() === "canvas") {
        el.transferControlToOffscreen = () => ({ width: el.width, height: el.height });
      }
      return el;
    },
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, new Set());
      docListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      docListeners.get(type)?.delete(fn);
    },
  };

  const localStorage = {
    getItem: (k) => (storageMap.has(k) ? storageMap.get(k) : null),
    setItem: (k, v) => {
      storageMap.set(k, String(v));
    },
    removeItem: (k) => {
      storageMap.delete(k);
    },
  };

  const saveCalls = [];
  const window = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    localStorage,
    document,
    agyAccountBridge: {
      saveConfig: (partial) => {
        saveCalls.push(partial);
        if (typeof saveConfigImpl === "function") return saveConfigImpl(partial);
        return Promise.resolve({ ok: true });
      },
    },
    addEventListener: (type, fn) => {
      if (!winListeners.has(type)) winListeners.set(type, new Set());
      winListeners.get(type).add(fn);
    },
    removeEventListener: (type, fn) => {
      winListeners.get(type)?.delete(fn);
    },
    dispatchWindowEvent: (type, ev) => {
      for (const fn of [...(winListeners.get(type) || [])]) fn(ev);
    },
    requestAnimationFrame: (fn) => {
      const id = ++rafSeq;
      activeRafs.set(id, fn);
      return id;
    },
    cancelAnimationFrame: (id) => {
      activeRafs.delete(id);
    },
  };

  const sandbox = {
    window,
    document,
    Image: MockImage,
    Blob: class MockBlob {
      constructor(parts, opts) {
        this.parts = parts;
        this.opts = opts;
      }
    },
    URL: {
      createObjectURL: () => `blob:mock-${createdWorkers.length + 1}`,
      revokeObjectURL: () => {},
    },
    Worker: enableWorker ? MockWorker : undefined,
    requestAnimationFrame: window.requestAnimationFrame,
    cancelAnimationFrame: window.cancelAnimationFrame,
    setTimeout,
    clearTimeout,
    performance,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Set,
    Map,
    Promise,
    JSON,
    Float32Array,
    console,
  };
  sandbox.globalThis = sandbox;
  sandbox.self = sandbox;

  const bgSource = fs.readFileSync(BG_JS_PATH, "utf8");
  vm.runInNewContext(bgSource, sandbox, { filename: BG_JS_PATH });

  return {
    window,
    document,
    localStorage,
    storageMap,
    saveCalls,
    pendingImages,
    createdWorkers,
    activeRafs,
    bg: window.__agyBackgrounds,
    cleanup: () => window.__agyBgCleanup?.(),
  };
}

test("rapid A -> B -> C switching never reverts when stale async hydrations or storage events arrive out of order", async () => {
  const deferredSaves = [];
  const env = createMockDomEnv({
    saveConfigImpl: (payload) =>
      new Promise((resolve) => {
        deferredSaves.push({ payload, resolve });
      }),
  });

  try {
    const observedIds = [];
    env.bg.onChange((cfg) => observedIds.push(cfg.id));

    // Rapid user clicks: aurora -> balatro -> galaxy
    env.bg.setConfig({ id: "aurora" });
    env.bg.setConfig({ id: "balatro" });
    env.bg.setConfig({ id: "galaxy" });

    assert.equal(env.bg.getConfig().id, "galaxy");
    assert.deepEqual(observedIds, ["aurora", "balatro", "galaxy"]);
    // Serialized write queue sends the first save immediately and coalesces subsequent saves.
    assert.equal(deferredSaves.length, 1);
    assert.equal(deferredSaves[0].payload.background.id, "aurora");
    assert.equal(env.bg.getStateMeta().inFlightSaves, 1);

    // Simulate unpatched live.js clobbering localStorage with stale A before calling setConfig(..., { persist: false }).
    env.localStorage.setItem("agy.customBackground.v1", JSON.stringify({ id: "aurora" }));
    env.bg.setConfig({ id: "aurora" }, { persist: false });
    assert.equal(env.bg.getConfig().id, "galaxy");
    assert.equal(JSON.parse(env.localStorage.getItem("agy.customBackground.v1")).id, "galaxy");

    // Simulate stale hydrateConfig with B while save is in flight.
    env.bg.hydrateConfig({ background: { id: "balatro" } });
    assert.equal(env.bg.getConfig().id, "galaxy");

    // Simulate stale cross-window storage event with A.
    env.window.dispatchWindowEvent("storage", {
      key: "agy.customBackground.v1",
      newValue: JSON.stringify({ id: "aurora" }),
    });
    assert.equal(env.bg.getConfig().id, "galaxy");

    // Finish first save -> queue automatically flushes coalesced latest state ("galaxy"), skipping redundant "balatro".
    deferredSaves[0].resolve({ ok: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(deferredSaves.length, 2);
    assert.equal(deferredSaves[1].payload.background.id, "galaxy");

    // Finish second save -> dirty-window guard STILL blocks trailing emitStateChange hydration with old A or B.
    deferredSaves[1].resolve({ ok: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(env.bg.getStateMeta().inFlightSaves, 0);

    env.bg.hydrateConfig({ background: { id: "aurora" } });
    env.bg.hydrateConfig({ background: { id: "balatro" } });
    assert.equal(env.bg.getConfig().id, "galaxy");
    assert.deepEqual(observedIds, ["aurora", "balatro", "galaxy"]);

    // Even after dirty window is bypassed via guardMs: 0, a strictly older revision is STILL rejected.
    const currentRev = env.bg.getRevision();
    assert.ok(currentRev >= 3);
    env.bg.hydrateConfig({ background: { id: "aurora", _rev: currentRev - 1 } }, { guardMs: 0 });
    assert.equal(env.bg.getConfig().id, "galaxy");

    // A genuinely newer revision outside the dirty window IS accepted cleanly.
    env.bg.hydrateConfig({ background: { id: "plasma", _rev: currentRev + 1 } }, { guardMs: 0 });
    assert.equal(env.bg.getConfig().id, "plasma");
  } finally {
    env.cleanup();
  }
});

test("generation counter cancels stale wallpaper image loads and guarantees single active layer with zero blank gap", () => {
  const env = createMockDomEnv();

  try {
    const host = () => env.document.getElementById("agy-fx-bg-host");
    const activeLayers = () =>
      host().querySelectorAll(".agy-fx-bg-canvas, .agy-fx-bg-image, .agy-fx-bg-video");

    // Initial shader canvas is mounted.
    assert.equal(activeLayers().length, 1);

    // Rapidly switch wallpaper A -> B -> C before any image finishes loading.
    env.bg.setConfig({ id: "custom-wallpaper", customMediaUrl: "https://example.test/wp-a.png", customMediaType: "image" });
    env.bg.setConfig({ id: "custom-wallpaper", customMediaUrl: "https://example.test/wp-b.png", customMediaType: "image" });
    env.bg.setConfig({ id: "custom-wallpaper", customMediaUrl: "https://example.test/wp-c.png", customMediaType: "image" });

    assert.equal(env.pendingImages.length, 3);
    // Outgoing shader canvas stays mounted while wp-c is loading (no blank background flash).
    assert.equal(activeLayers().length, 1);
    assert.equal(activeLayers()[0].tagName, "CANVAS");

    // Resolve wp-a and wp-b out of order -> both must be cancelled by generation guard.
    env.pendingImages[0].triggerLoad();
    env.pendingImages[1].triggerLoad();
    assert.equal(activeLayers().length, 1);
    assert.equal(activeLayers()[0].tagName, "CANVAS");

    // Resolve wp-c -> atomically swaps in wp-c and removes outgoing canvas.
    env.pendingImages[2].triggerLoad();
    const layersAfter = activeLayers();
    assert.equal(layersAfter.length, 1);
    assert.equal(layersAfter[0].className, "agy-fx-bg-image");
    assert.equal(layersAfter[0].dataset.agyMediaUrl, "https://example.test/wp-c.png");

    // Changing only opacity/dim/blur keeps the exact same image DOM node without remounting or preloading again.
    const mountedNode = layersAfter[0];
    env.bg.setConfig({ dim: 0.25, dimExplicit: true, panelBlur: 14 });
    assert.equal(env.pendingImages.length, 3);
    assert.equal(activeLayers().length, 1);
    assert.equal(activeLayers()[0], mountedNode);
  } finally {
    env.cleanup();
  }
});

test("OffscreenCanvas worker transitions use atomic double-buffered swap and cancel stale workers", () => {
  const env = createMockDomEnv({ enableWorker: true });

  try {
    const host = () => env.document.getElementById("agy-fx-bg-host");
    const canvases = () => host().querySelectorAll(".agy-fx-bg-canvas");

    // Initial GPU worker for "threads"
    assert.equal(env.createdWorkers.length, 1);
    const gpuWorker1 = env.createdWorkers[0];
    gpuWorker1.emit({ type: "alive" });
    gpuWorker1.emit({ type: "ready", backend: "webgpu", resolutionScale: 0.75 });
    assert.equal(canvases().length, 1);
    assert.equal(env.bg.getRuntimeInfo().backend, "webgpu");

    // Switch to 2D worker shader ("antigravity") -> stages new canvas while keeping gpuWorker1 visible.
    env.bg.setConfig({ id: "antigravity" });
    assert.equal(env.createdWorkers.length, 2);
    const worker2d = env.createdWorkers[1];
    assert.equal(gpuWorker1.terminated, false);
    assert.equal(canvases().length, 2);
    assert.equal(canvases().filter((c) => c.dataset.agyStaging === "1").length, 1);

    // Before 2D worker finishes booting, user switches back to GPU shader ("aurora"):
    // stale 2D worker must be terminated immediately and GPU worker updated in-place!
    env.bg.setConfig({ id: "aurora" });
    assert.equal(worker2d.terminated, true);
    assert.equal(gpuWorker1.terminated, false);
    assert.equal(canvases().length, 1);

    // A late message from the terminated 2D worker cannot disturb state.
    worker2d.emit({ type: "ready", backend: "2d-worker" });
    assert.equal(env.bg.getRuntimeInfo().backend, "webgpu");
    assert.equal(canvases().length, 1);

    // Now switch to 2D shader and let it finish cleanly -> atomic swap removes old GPU worker.
    env.bg.setConfig({ id: "dot-grid" });
    assert.equal(env.createdWorkers.length, 3);
    const worker2dFinal = env.createdWorkers[2];
    worker2dFinal.emit({ type: "alive" });
    worker2dFinal.emit({ type: "ready", backend: "2d-worker", resolutionScale: 0.75 });
    assert.equal(gpuWorker1.terminated, true);
    assert.equal(canvases().length, 1);
    assert.equal(canvases()[0].dataset.agyStaging, undefined);
    assert.equal(env.bg.getRuntimeInfo().backend, "2d-worker");
  } finally {
    env.cleanup();
  }
});

test("mods.customTheme defaults to true when unset and disables theme and background cleanly when false", () => {
  // themePresets.js mod helpers
  assert.equal(themePresets.isCustomThemeModEnabled(undefined), true);
  assert.equal(themePresets.isCustomThemeModEnabled({}), true);
  assert.equal(themePresets.isCustomThemeModEnabled({ customTheme: true }), true);
  assert.equal(themePresets.isCustomThemeModEnabled({ customTheme: false }), false);

  const disabledTheme = themePresets.resolveEffectiveTheme({ name: "pink" }, { customTheme: false });
  assert.equal(disabledTheme.active, false);
  assert.equal(disabledTheme.tokens.name, "default");

  const enabledTheme = themePresets.resolveEffectiveTheme({ name: "pink" }, undefined);
  assert.equal(enabledTheme.active, true);
  assert.equal(enabledTheme.tokens.name, "pink");

  // backgrounds.js respects mods.customTheme without destroying the user's saved background id
  const env = createMockDomEnv({
    initialStorage: {
      "agy.customBackground.v1": JSON.stringify({ id: "threads" }),
    },
    initialMods: { customTheme: false },
  });

  try {
    // Starts cleanly disabled when mods.customTheme is false
    assert.equal(env.bg.isModEnabled(), false);
    assert.equal(env.document.getElementById("agy-fx-bg-host"), null);
    assert.equal(env.document.documentElement.classList.contains("agy-bg-active"), false);
    assert.equal(env.bg.getConfig().id, "threads");

    // Enabling the mod restores the saved "threads" background immediately
    env.bg.setModEnabled(true);
    assert.equal(env.bg.isModEnabled(), true);
    assert.ok(env.document.getElementById("agy-fx-bg-host"));
    assert.equal(env.document.documentElement.classList.contains("agy-bg-active"), true);

    // Hydrating config with mods.customTheme: false disables again cleanly
    env.bg.hydrateConfig({ mods: { customTheme: false }, background: { id: "threads" } }, { guardMs: 0 });
    assert.equal(env.bg.isModEnabled(), false);
    assert.equal(env.document.getElementById("agy-fx-bg-host"), null);
    assert.equal(env.document.documentElement.classList.contains("agy-bg-active"), false);
  } finally {
    env.cleanup();
  }
});

test("preset color updates and background changes stay synchronized without oscillation", async () => {
  const deferredSaves = [];
  const env = createMockDomEnv({
    saveConfigImpl: (payload) =>
      new Promise((resolve) => {
        deferredSaves.push({ payload, resolve });
      }),
  });

  try {
    const pink = themePresets.resolveThemeTokens("pink");
    const dracula = themePresets.resolveThemeTokens("dracula");

    // User picks Aurora shader and then switches theme to Hot Pink, then Dracula.
    env.bg.setConfig({ id: "aurora" });
    env.bg.setConfig({ accent: pink.accent, bgColor: pink.bg, ribbonColor: pink.ribbon });
    env.bg.setConfig({ accent: dracula.accent, bgColor: dracula.bg, ribbonColor: dracula.ribbon });

    assert.equal(env.bg.getConfig().id, "aurora");
    assert.equal(env.bg.getConfig().bgColor, dracula.bg);
    assert.equal(env.bg.getConfig().accent, dracula.accent);

    // Stale hydration carrying old "threads" + Hot Pink colors arrives while saves are in flight.
    env.bg.setConfig(
      { id: "threads", accent: pink.accent, bgColor: pink.bg, ribbonColor: pink.ribbon },
      { persist: false }
    );
    assert.equal(env.bg.getConfig().id, "aurora");
    assert.equal(env.bg.getConfig().bgColor, dracula.bg);
    assert.equal(env.bg.getConfig().accent, dracula.accent);

    // Drain coalesced save queue -> final persisted payload has both Aurora and Dracula colors.
    deferredSaves[0].resolve({ ok: true });
    await new Promise((r) => setTimeout(r, 10));
    assert.equal(deferredSaves.length, 2);
    assert.equal(deferredSaves[1].payload.background.id, "aurora");
    assert.equal(deferredSaves[1].payload.background.bgColor, dracula.bg);
    deferredSaves[1].resolve({ ok: true });
    await new Promise((r) => setTimeout(r, 10));
  } finally {
    env.cleanup();
  }
});

test("Hot Pink and all theme presets enforce WCAG AA/AAA readable text contrast on hover, focus, selected, and links", () => {
  const pink = themePresets.resolveThemeTokens("pink");
  assert.equal(pink.bg, "#d9468f");
  assert.equal(pink.accent, "#ff2e93");
  assert.equal(pink.fg, "#ffffff");

  // Hot Pink hover & selected surfaces must give AAA-grade contrast (>= 7.0:1) for crisp white text.
  const pinkHoverRatio = themePresets.contrastRatio(pink.hoverFg, pink.hoverBg);
  const pinkSelectedRatio = themePresets.contrastRatio(pink.selectedFg, pink.selectedBg);
  const pinkCardRatio = themePresets.contrastRatio(pink.fg, pink.card);
  const pinkSidebarRatio = themePresets.contrastRatio(pink.fg, pink.sidebar);
  const pinkSecondaryRatio = themePresets.contrastRatio(pink.fg, pink.secondary);
  const pinkInputRatio = themePresets.contrastRatio(pink.fg, pink.inputBg);
  const pinkInputFocusRatio = themePresets.contrastRatio(pink.fg, pink.inputFocusBg);
  const pinkMutedRatio = themePresets.contrastRatio(pink.fgMuted, pink.card);
  const pinkLinkRatio = themePresets.contrastRatio(pink.linkColor, pink.card);

  assert.ok(pinkHoverRatio >= 7.0, `Expected Hot Pink hover contrast >= 7.0, got ${pinkHoverRatio.toFixed(2)}`);
  assert.ok(pinkSelectedRatio >= 7.0, `Expected Hot Pink selected contrast >= 7.0, got ${pinkSelectedRatio.toFixed(2)}`);
  assert.ok(pinkCardRatio >= 4.5, `Expected Hot Pink card contrast >= 4.5, got ${pinkCardRatio.toFixed(2)}`);
  assert.ok(pinkSidebarRatio >= 4.5, `Expected Hot Pink sidebar contrast >= 4.5, got ${pinkSidebarRatio.toFixed(2)}`);
  assert.ok(pinkSecondaryRatio >= 4.5, `Expected Hot Pink secondary contrast >= 4.5, got ${pinkSecondaryRatio.toFixed(2)}`);
  assert.ok(pinkInputRatio >= 4.5, `Expected Hot Pink input contrast >= 4.5, got ${pinkInputRatio.toFixed(2)}`);
  assert.ok(pinkInputFocusRatio >= 4.5, `Expected Hot Pink inputFocus contrast >= 4.5, got ${pinkInputFocusRatio.toFixed(2)}`);
  assert.ok(pinkMutedRatio >= 4.5, `Expected Hot Pink muted text contrast >= 4.5, got ${pinkMutedRatio.toFixed(2)}`);
  assert.ok(pinkLinkRatio >= 4.5, `Expected Hot Pink link contrast >= 4.5, got ${pinkLinkRatio.toFixed(2)}`);

  // Every single preset must meet >= 4.5:1 WCAG AA contrast on hover and selected states.
  for (const preset of themePresets.THEME_PRESETS) {
    const hoverRatio = themePresets.contrastRatio(preset.hoverFg, preset.hoverBg);
    const selRatio = themePresets.contrastRatio(preset.selectedFg, preset.selectedBg);
    assert.ok(
      hoverRatio >= 4.5,
      `Preset "${preset.name}" hover contrast ${hoverRatio.toFixed(2)} (${preset.hoverFg} on ${preset.hoverBg}) < 4.5`
    );
    assert.ok(
      selRatio >= 4.5,
      `Preset "${preset.name}" selected contrast ${selRatio.toFixed(2)} (${preset.selectedFg} on ${preset.selectedBg}) < 4.5`
    );
  }

  // Generated Hot Pink CSS must wire hover/selected variables and explicit hover foreground rules.
  const pinkCss = themePresets.buildThemeCss("pink");
  assert.match(pinkCss, /--agy-theme-hover-bg:\s*#8e1854/);
  assert.match(pinkCss, /--agy-theme-hover-fg:\s*#ffffff/);
  assert.match(pinkCss, /--agy-hover-bg:\s*#8e1854/);
  assert.match(pinkCss, /--vscode-list-hoverForeground:\s*#ffffff\s*!important/);
  assert.match(pinkCss, /\[role="menuitem"\]:hover/);
  assert.match(pinkCss, /\[role="option"\]\[data-highlighted\]/);
  assert.match(pinkCss, /\.agy-sidebar-row:hover/);
  assert.match(pinkCss, /html\.agy-custom-theme-active\.agy-bg-active/);
});

test("live.css hardens background host against flash, compacts Mod Manager rows horizontally, and preserves hover fg contrast", () => {
  const liveCss = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  // Background host has fallback background color and no transitions.
  assert.match(liveCss, /#agy-fx-bg-host\s*\{[^}]*background-color:\s*var\(--agy-bg-fallback/s);
  assert.match(liveCss, /#agy-fx-bg-host\s*\{[^}]*transition:\s*none\s*!important/s);
  assert.match(liveCss, /\.agy-fx-bg-canvas\[data-agy-staging="1"\]/);

  // Mod Manager row override comes AFTER .agy-card and uses native Antigravity row metrics.
  const cardMatch = liveCss.match(/\n\.agy-card(?:\s*,\s*body\[data-agy-theme\]\s*\.agy-card)?\s*\{/);
  const cardIdx = cardMatch ? cardMatch.index : -1;
  const modRowIdx = liveCss.indexOf("\n.agy-card.agy-mod-row {");
  assert.ok(cardIdx !== -1 && modRowIdx !== -1 && modRowIdx > cardIdx, ".agy-card.agy-mod-row must follow .agy-card");
  assert.match(liveCss, /\.agy-card\.agy-mod-row\s*\{[^}]*flex-direction:\s*row\s*!important/s);
  assert.match(liveCss, /\.agy-card\.agy-mod-row\s*\{[^}]*padding:\s*12px 16px\s*!important/s);
  assert.match(liveCss, /\.agy-card\.agy-mod-row\s*\{[^}]*gap:\s*16px\s*!important/s);

  // Hover rules in live.css wire readable hover foreground color.
  assert.match(liveCss, /\.agy-m3-pool-item:hover\s*\{[^}]*--agy-theme-hover-fg/s);
  assert.match(liveCss, /\.agy-theme-card:hover\s*\{[^}]*--agy-theme-hover-fg/s);
  assert.match(liveCss, /\.agy-bg-card:hover\s*\{[^}]*--agy-theme-hover-fg/s);
  assert.match(liveCss, /#agy-sidebar-profile-bar:hover[\s\S]*?--agy-theme-hover-fg/);
  assert.match(liveCss, /\[data-agy-role="ssh-pill"\]:hover\s*\{[^}]*--agy-theme-hover-fg/s);
  assert.match(liveCss, /\[role="listbox"\][\s\S]*?backdrop-filter:\s*none\s*!important/);
});

test("Hot Pink theme (default and bgOverride #b95085) emits sidebar/accent hover tokens, >= 6.0 contrast, and no menu blur", () => {
  for (const opts of [undefined, { bgOverride: "#b95085" }]) {
    const tokens = themePresets.resolveThemeTokens("pink", opts);
    const ratio = themePresets.contrastRatio(tokens.hoverFg, tokens.hoverBg);
    assert.ok(ratio >= 6.0, `Expected Hot Pink hover contrast >= 6.0, got ${ratio.toFixed(2)}`);

    const css = themePresets.buildThemeCss("pink", opts);
    assert.match(css, /--sidebar-accent:\s*#[0-9a-f]{6}\s*!important/i);
    assert.match(css, /--color-sidebar-accent:\s*#[0-9a-f]{6}\s*!important/i);
    assert.match(css, /--color-accent:\s*#[0-9a-f]{6}\s*!important/i);
    assert.match(css, /--hover-bg:\s*#[0-9a-f]{6}\s*!important/i);
    assert.match(css, /--hover-fg:\s*#[0-9a-f]{6}\s*!important/i);
    assert.match(css, /nav button:not\(\.agy-btn-primary\):not\(\[role="switch"\]\):hover \*/);
    assert.match(css, /\[role="button"\]:not[\s\S]*?:hover \*/);
    const glassMenuIdx = css.indexOf("html.agy-custom-theme-active.agy-bg-active.agy-bg-glass [role=\"menu\"]");
    assert.notEqual(glassMenuIdx, -1, "expected glass [role='menu']/[role='listbox'] rule");
    const glassBlock = css.slice(glassMenuIdx, css.indexOf("}", glassMenuIdx) + 1);
    assert.match(glassBlock, /backdrop-filter:\s*none\s*!important/);
    assert.doesNotMatch(glassBlock, /backdrop-filter:\s*blur/);
  }
});

test("backgrounds.js balanced and quality tiers run at full scale (1.0) with high DPR and adaptive floor >= 0.75", () => {
  const bgSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/backgrounds.js"), "utf8");
  assert.match(bgSrc, /quality:\s*\{\s*label:\s*"Quality",\s*scale:\s*1\.0,\s*dpr:\s*2\.0,\s*maxFps:\s*60\s*\}/);
  assert.match(bgSrc, /balanced:\s*\{\s*label:\s*"Balanced",\s*scale:\s*1\.0,\s*dpr:\s*1\.5,\s*maxFps:\s*60\s*\}/);
  assert.match(bgSrc, /adaptiveScale > 0\.75/);
  assert.match(bgSrc, /Math\.max\(0\.75,/);
});
