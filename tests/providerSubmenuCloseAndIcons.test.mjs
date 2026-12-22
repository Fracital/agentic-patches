import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");

function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `Could not find ${marker} in live.js`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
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
  throw new Error(`Unclosed function ${name}`);
}

function makeMockEl(attrsInit = {}) {
  const attrs = new Map(Object.entries(attrsInit).map(([k, v]) => [k, String(v)]));
  const el = {
    isConnected: true,
    removed: false,
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    hasAttribute(k) { return attrs.has(k); },
    removeAttribute(k) { attrs.delete(k); },
    remove() {
      this.removed = true;
      this.isConnected = false;
    },
    matches(sel) {
      if (sel.includes("data-agy-provider-flyout") && attrs.has("data-agy-provider-flyout")) return true;
      if (sel.includes("data-agy-kali-flyout") && attrs.has("data-agy-kali-flyout")) return true;
      if (sel.includes("data-agy-kali-base-flyout") && attrs.has("data-agy-kali-base-flyout")) return true;
      if (sel.includes("data-agy-effort-flyout") && attrs.has("data-agy-effort-flyout")) return true;
      return false;
    },
    closest(sel) {
      return this.matches(sel) ? this : null;
    },
    querySelectorAll() { return []; },
    querySelector() { return null; },
  };
  return el;
}

test("closeAllModelFlyouts removes active flyouts, sweeps orphaned submenu DOM nodes, and resets aria-expanded", () => {
  const helperStart = LIVE_SRC.indexOf("  let activeEffortFlyout = null;");
  const helperEnd = LIVE_SRC.indexOf("  function positionEffortFlyout(", helperStart);
  assert.ok(helperStart >= 0 && helperEnd > helperStart, "Could not locate flyout helper block");
  const helperSrc = LIVE_SRC.slice(helperStart, helperEnd);

  const orphanProvider = makeMockEl({ role: "menu", "data-agy-provider-flyout": "opencode" });
  const orphanEffort = makeMockEl({ role: "menu", "data-agy-effort-flyout": "1" });
  const expandedRow = makeMockEl({ "data-agy-provider-family": "opencode", "aria-expanded": "true" });
  const activeKaliEl = makeMockEl({ role: "menu", "data-agy-provider-flyout": "minimax" });
  const activeKaliRow = makeMockEl({ "data-agy-provider-family": "minimax", "aria-expanded": "true" });

  let modelPickerOpen = true;
  const ctx = vm.createContext({
    setTimeout,
    clearTimeout,
    document: {
      removeEventListener() {},
      querySelector(sel) {
        if (sel.includes("model-selector-scroll-container")) {
          return modelPickerOpen ? {} : null;
        }
        return null;
      },
      querySelectorAll(sel) {
        if (sel.includes("data-agy-provider-flyout")) {
          return [orphanProvider, orphanEffort].filter((e) => !e.removed);
        }
        if (sel.includes("aria-expanded")) {
          return [expandedRow];
        }
        return [];
      },
    },
  });

  const api = vm.runInContext(
    `(() => {
      ${helperSrc}
      return {
        setActiveKali(v) { activeKaliFlyout = v; },
        getActiveKali() { return activeKaliFlyout; },
        setActiveEffort(v) { activeEffortFlyout = v; },
        getActiveEffort() { return activeEffortFlyout; },
        hasOpenModelSelector,
        closeAllModelFlyouts,
        scheduleCloseKaliFlyout,
        scheduleCloseEffortFlyout,
      };
    })()`,
    ctx
  );

  api.setActiveKali({ el: activeKaliEl, row: activeKaliRow, popEl: {}, timer: null });
  assert.equal(api.hasOpenModelSelector(), true);
  modelPickerOpen = false;
  assert.equal(api.hasOpenModelSelector(), false);

  api.closeAllModelFlyouts();
  assert.equal(api.getActiveKali(), null);
  assert.equal(activeKaliEl.removed, true);
  assert.equal(activeKaliRow.getAttribute("aria-expanded"), "false");
  assert.equal(orphanProvider.removed, true);
  assert.equal(orphanEffort.removed, true);
  assert.equal(expandedRow.getAttribute("aria-expanded"), "false");
});

test("enhanceOpenModelDropdown excludes flyout role='menu' nodes and closes dangling flyouts when no picker is open", () => {
  const enhanceSrc = extractFunctionSource(LIVE_SRC, "enhanceOpenModelDropdown");
  assert.match(
    enhanceSrc,
    /el\.matches\?\.\(MODEL_FLYOUT_SELECTOR\)\s*\|\|\s*el\.closest\?\.\(MODEL_FLYOUT_SELECTOR\)/,
    "enhanceOpenModelDropdown must exclude floating flyout role='menu' nodes from popoverSet"
  );
  assert.match(
    enhanceSrc,
    /if\s*\(popovers\.length === 0 \|\| !hasOpenModelSelector\(\)\)\s*\{\s*closeAllModelFlyouts\(\);\s*return;\s*\}/,
    "enhanceOpenModelDropdown must call closeAllModelFlyouts when no model selector is open"
  );

  let closeCalls = 0;
  const orphanFlyout = makeMockEl({ role: "menu", "data-agy-provider-flyout": "opencode" });
  const ctx = vm.createContext({
    MODEL_FLYOUT_SELECTOR:
      "[data-agy-provider-flyout], [data-agy-kali-flyout], [data-agy-kali-base-flyout], [data-agy-effort-flyout]",
    isModEnabled: () => true,
    hasOpenModelSelector: () => false,
    closeAllModelFlyouts: () => { closeCalls += 1; },
    closeActiveEffortFlyout: () => {},
    activeKaliFlyout: null,
    activeEffortFlyout: null,
    document: {
      querySelectorAll(sel) {
        if (sel.includes('[role="listbox"]')) return [orphanFlyout];
        return [];
      },
    },
  });

  const enhanceOpenModelDropdown = vm.runInContext(`(${enhanceSrc})`, ctx);
  enhanceOpenModelDropdown();
  assert.equal(closeCalls, 1, "orphaned role='menu' flyout must not prevent closeAllModelFlyouts");
});

test("flyout open helpers guard on connected popEl, anchor, and open model selector", () => {
  const enhanceSrc = extractFunctionSource(LIVE_SRC, "enhanceOpenModelDropdown");
  for (const [name, anchorVar] of [
    ["openEffortFlyout", "rowEl"],
    ["openProviderFamilyFlyout", "anchorEl"],
    ["openKaliBaseModelFlyout", "anchorEl"],
  ]) {
    const re = new RegExp(
      `const ${name} = [\\s\\S]{0,260}if \\(!popEl\\?\\.isConnected \\|\\| !${anchorVar}\\?\\.isConnected \\|\\| \\(typeof hasOpenModelSelector === "function" && !hasOpenModelSelector\\(\\)\\)\\) \\{\\s*closeAllModelFlyouts\\(\\);\\s*return;\\s*\\}`
    );
    assert.match(enhanceSrc, re, `${name} must guard on connected popEl, ${anchorVar}, and hasOpenModelSelector()`);
  }
});

test("global Escape, outside pointerdown, and MutationObserver removedNodes close dangling flyouts", () => {
  const ptrSrc = extractFunctionSource(LIVE_SRC, "onGlobalPointerDown");
  assert.match(ptrSrc, /closeAllModelFlyouts\(\)/, "onGlobalPointerDown must close model flyouts on outside click");
  assert.match(ptrSrc, /clearModelPickerTimers\(\)/, "onGlobalPointerDown must cancel pending modelPickerTimers");

  const keySrc = extractFunctionSource(LIVE_SRC, "onGlobalKeyDown");
  assert.match(keySrc, /closeAllModelFlyouts\(\)/, "onGlobalKeyDown Escape must close model flyouts");
  assert.match(keySrc, /clearModelPickerTimers\(\)/, "onGlobalKeyDown Escape must cancel pending modelPickerTimers");

  assert.match(
    LIVE_SRC,
    /m\.removedNodes[\s\S]{0,400}needCloseFlyouts = true/,
    "popupInstantObserver must detect removed model picker nodes and close dangling flyouts"
  );
});

test("Nemotron, MiMo, and Hy4 use distinct official vendor SVGs and never fall back to purple OpenCode square", () => {
  const logoStart = LIVE_SRC.indexOf("  const MINIMAX_LOGO_SVG =");
  const logoEnd = LIVE_SRC.indexOf("  let logoSvgSeq = 0;", logoStart);
  const block = LIVE_SRC.slice(logoStart, logoEnd);
  const ctx = vm.createContext({});
  const api = vm.runInContext(
    `(() => {
      ${block}
      return {
        OPENCODE_LOGO_SVG,
        NEMOTRON_LOGO_SVG,
        MIMO_LOGO_SVG,
        HUNYUAN_LOGO_SVG,
        resolveModelFamily,
        pickModelLogoSvg,
      };
    })()`,
    ctx
  );

  assert.match(api.OPENCODE_LOGO_SVG, /#8b5cf6/i);
  assert.match(api.NEMOTRON_LOGO_SVG, /#74B71B/i);
  assert.match(api.MIMO_LOGO_SVG, /#FF6900/i);
  assert.match(api.HUNYUAN_LOGO_SVG, /#0055E9/i);

  const cases = [
    ["opencode", "nemotron-3.5-super-vl-free", "nemotron", api.NEMOTRON_LOGO_SVG],
    ["opencode", "Nemotron 3.5 Lightning nemotron-3.5-lightning-free", "nemotron", api.NEMOTRON_LOGO_SVG],
    ["opencode", "mimo-v2.6-flash-free", "mimo", api.MIMO_LOGO_SVG],
    ["opencode", "MiMo v2.6 Flash mimo-v2.6-flash-free", "mimo", api.MIMO_LOGO_SVG],
    ["opencode", "hy4-flash-free", "hunyuan", api.HUNYUAN_LOGO_SVG],
    ["opencode", "Hy4 Flash hy4-flash-free", "hunyuan", api.HUNYUAN_LOGO_SVG],
    ["opencode", "Hy 4 Flash", "hunyuan", api.HUNYUAN_LOGO_SVG],
    ["opencode", "hy-4-flash", "hunyuan", api.HUNYUAN_LOGO_SVG],
  ];

  for (const [pid, labelOrId, expectedFamily, expectedSvg] of cases) {
    assert.equal(api.resolveModelFamily(pid, labelOrId), expectedFamily, `family for ${labelOrId}`);
    const chosen = api.pickModelLogoSvg(pid, labelOrId, api.OPENCODE_LOGO_SVG);
    assert.equal(chosen, expectedSvg, `svg for ${labelOrId}`);
    assert.notEqual(chosen, api.OPENCODE_LOGO_SVG, `${labelOrId} must not use OpenCode purple square`);
  }

  // Verify openProviderFamilyFlyout passes pickModelLogoSvg to buildOptionRow.
  assert.match(
    LIVE_SRC,
    /const optRow = buildOptionRow\([\s\S]{0,200}pickModelLogoSvg\(providerId, `\$\{m\?\.displayName \|\| m\?\.label \|\| m\?\.name \|\| ""\} \$\{mid\}`, logoSvg\)/,
    "openProviderFamilyFlyout must call pickModelLogoSvg for every model row"
  );
});
