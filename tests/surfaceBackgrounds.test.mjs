import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

function createMinimalDom() {
  const styles = new Map();
  const storage = new Map();
  const makeEl = (tag) => ({
    tagName: String(tag || "div").toUpperCase(),
    id: "",
    className: "",
    textContent: "",
    innerHTML: "",
    isConnected: true,
    dataset: {},
    style: {
      setProperty() {},
      removeProperty() {},
    },
    classList: {
      add() {},
      remove() {},
      toggle() {},
      contains() { return false; },
    },
    attributes: new Map(),
    setAttribute(k, v) { this.attributes.set(k, String(v)); },
    getAttribute(k) { return this.attributes.get(k) ?? null; },
    removeAttribute(k) { this.attributes.delete(k); },
    appendChild(child) {
      if (child && child.id) styles.set(child.id, child);
      return child;
    },
    prepend() {},
    remove() {
      this.isConnected = false;
      if (this.id) styles.delete(this.id);
    },
    closest() { return null; },
    querySelectorAll() { return []; },
    getContext() { return null; },
  });

  const head = makeEl("head");
  const body = makeEl("body");
  const documentElement = makeEl("html");

  const document = {
    hidden: false,
    head,
    body,
    documentElement,
    createElement: (tag) => makeEl(tag),
    getElementById: (id) => styles.get(id) || null,
    contains: (el) => Boolean(el && el.isConnected),
    querySelectorAll: () => [],
    addEventListener() {},
    removeEventListener() {},
  };

  const windowObj = {
    document,
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    localStorage: {
      getItem: (k) => (storage.has(k) ? storage.get(k) : null),
      setItem: (k, v) => storage.set(k, String(v)),
      removeItem: (k) => storage.delete(k),
    },
    addEventListener() {},
    removeEventListener() {},
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  };

  return { windowObj, document, styles, storage };
}

function loadBackgroundsApi() {
  const src = fs.readFileSync(path.join(ROOT, "patches/antigravity/backgrounds.js"), "utf8");
  const { windowObj, document, styles, storage } = createMinimalDom();
  const sandbox = {
    window: windowObj,
    document,
    localStorage: windowObj.localStorage,
    console,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    requestAnimationFrame: () => 1,
    cancelAnimationFrame: () => {},
    performance: { now: () => 0 },
    URL,
    Blob: class {},
    Worker: undefined,
  };
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: "backgrounds.js" });
  return { api: windowObj.__agyBackgrounds, cleanup: windowObj.__agyBgCleanup, styles, storage };
}

test("backgrounds.js exposes all 8 customizable surfaces and normalizes entries", () => {
  const { api, cleanup } = loadBackgroundsApi();
  try {
    assert.ok(api, "__agyBackgrounds should be defined");
    const ids = api.SURFACE_DEFS.map((d) => d.id);
    assert.deepEqual(Array.from(ids), [
      "codeBlock",
      "markdown",
      "userMessage",
      "composer",
      "sidebar",
      "cards",
      "topBar",
      "popovers",
    ]);

    const norm = api.normalizeSurfaceEntry({
      mode: "gradient",
      color: "#FF00AA",
      color2: "invalid",
      gradientAngle: 999,
      opacity: 1.8,
      blur: -5,
      borderColor: "#00FFCC",
      shaderId: "nonexistent-shader",
    });
    assert.equal(norm.mode, "gradient");
    assert.equal(norm.color, "#ff00aa");
    assert.equal(norm.color2, "#2a1236");
    assert.equal(norm.gradientAngle, 360);
    assert.equal(norm.opacity, 1);
    assert.equal(norm.blur, 0);
    assert.equal(norm.borderColor, "#00ffcc");
    assert.equal(norm.shaderId, "aurora");
  } finally {
    cleanup?.();
  }
});

test("buildSurfaceCss generates rules for color, gradient, wallpaper, and shader modes", () => {
  const { api, cleanup } = loadBackgroundsApi();
  try {
    assert.equal(api.buildSurfaceCss({}), "");

    const css = api.buildSurfaceCss({
      codeBlock: {
        mode: "color",
        color: "#1a1024",
        opacity: 0.9,
        blur: 10,
        borderColor: "#ff2e93",
      },
      markdown: {
        mode: "gradient",
        color: "#101018",
        color2: "#2e1040",
        gradientAngle: 120,
        opacity: 0.75,
        blur: 6,
      },
      composer: {
        mode: "wallpaper",
        color: "#000000",
        mediaUrl: "https://example.com/bg.png",
        mediaType: "image",
        opacity: 0.7,
        blur: 14,
      },
      sidebar: {
        mode: "shader",
        shaderId: "aurora",
        color: "#0b0814",
        color2: "#ff2e93",
        opacity: 0.65,
        blur: 8,
      },
    });

    assert.match(css, /\/\* surface:codeBlock \(color\) \*\//);
    assert.match(css, /rgba\(26, 16, 36, 0\.9\)/);
    assert.match(css, /border-color: #ff2e93 !important;/);
    assert.match(css, /\/\* surface:markdown \(gradient\) \*\//);
    assert.match(css, /linear-gradient\(120deg,/);
    assert.match(css, /\/\* surface:composer \(wallpaper\) \*\//);
    assert.match(css, /url\("https:\/\/example\.com\/bg\.png"\)/);
    assert.match(css, /\/\* surface:sidebar \(shader\) \*\//);
    assert.match(css, /isolation: isolate !important;/);
    assert.match(css, /> :not\(\.agy-surf-fx-layer\)/);
  } finally {
    cleanup?.();
  }
});

test("surfaceEngine persists changes, injects #agy-surface-styles, and resets cleanly", () => {
  const { api, cleanup, styles, storage } = loadBackgroundsApi();
  try {
    const se = api.surfaceEngine;
    assert.ok(se);
    se.setSurface("codeBlock", { mode: "color", color: "#12121a", opacity: 0.85, blur: 8 });
    const styleEl = styles.get("agy-surface-styles");
    assert.ok(styleEl, "#agy-surface-styles should be injected");
    assert.match(styleEl.textContent, /surface:codeBlock \(color\)/);

    const saved = JSON.parse(storage.get("agy_surface_backgrounds_v1"));
    assert.equal(saved.codeBlock.mode, "color");
    assert.equal(saved.codeBlock.color, "#12121a");

    se.resetAll();
    assert.equal(styles.get("agy-surface-styles").textContent, "");
  } finally {
    cleanup?.();
  }
});

test("live.js and live.css wire Surface Backgrounds UI and layer styles", () => {
  const liveSrc = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.js"), "utf8");
  const cssSrc = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.css"), "utf8");
  assert.match(liveSrc, /SURFACE_STORAGE_KEY = "agy_surface_backgrounds_v1"/);
  assert.match(liveSrc, /data-agy-appearance-surfaces/);
  assert.match(liveSrc, /surfaceEngine\.hydrateConfig/);
  assert.match(liveSrc, /publishLocalAppearance\(\{ surfaces:/);
  assert.match(cssSrc, /\.agy-surf-fx-layer/);
  assert.match(cssSrc, /\.agy-ap-surfaces-section/);
  assert.match(cssSrc, /\.agy-surf-shader-grid/);
});
