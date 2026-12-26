import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const LIVE_JS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "patches/antigravity/live.css");

test("SETTINGS_NAV_LABELS includes Agents, Customizations, and modern settings tabs", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const match = src.match(/const SETTINGS_NAV_LABELS = new Set\(\[([\s\S]*?)\]\);/);
  assert.ok(match, "SETTINGS_NAV_LABELS set found in live.js");
  for (const label of [
    "general",
    "appearance",
    "models",
    "browser",
    "agents",
    "customizations",
    "plugins",
    "mcp",
    "skills",
    "rules",
    "hooks",
    "extensions",
  ]) {
    assert.ok(match[1].includes(`"${label}"`), `missing settings label: ${label}`);
  }
});

test("settings navigation collects all native sidebar buttons and resets custom views on delegated click", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /function restoreHiddenSettingsContentPane\(/);
  assert.match(src, /dataset\.agyBoundSidebarReset/);
  assert.match(src, /info\.sidebarCol\.addEventListener\(\s*"click"/);
  assert.match(src, /handleNativeSettingsTabClick\(clickedBtn\)/);

  // Extract restoreHiddenSettingsContentPane and verify it restores both attr-marked and cached contentPane.
  const fnStart = src.indexOf("function restoreHiddenSettingsContentPane(");
  assert.ok(fnStart >= 0);
  const fnEnd = src.indexOf("\n  function hideMultiMonitorView(", fnStart);
  assert.ok(fnEnd > fnStart);
  const fnSrc = src.slice(fnStart, fnEnd);

  const mkPane = () => {
    const attrs = new Map([["data-agy-hidden-by-accounts", "1"]]);
    return {
      style: { display: "none" },
      removeAttribute(k) {
        attrs.delete(k);
      },
      hasAttribute(k) {
        return attrs.has(k);
      },
    };
  };

  const attrPane = mkPane();
  const cachedPane = { style: { display: "none" } };
  const fakeDoc = {
    querySelectorAll(sel) {
      if (sel === "[data-agy-hidden-by-accounts='1']") return [attrPane];
      return [];
    },
  };
  const runRestore = new Function(
    "document",
    "accountsTabActive",
    "modsTabActive",
    "mmTabActive",
    "cachedSettingsNavInfo",
    `${fnSrc}\nreturn restoreHiddenSettingsContentPane;`
  )(fakeDoc, false, false, false, { contentPane: cachedPane });

  runRestore("data-agy-hidden-by-accounts");
  assert.equal(attrPane.style.display, "");
  assert.equal(attrPane.hasAttribute("data-agy-hidden-by-accounts"), false);
  assert.equal(cachedPane.style.display, "");

  // When a custom view is still active, cachedPane stays hidden.
  const stillHiddenPane = { style: { display: "none" } };
  const runRestoreActive = new Function(
    "document",
    "accountsTabActive",
    "modsTabActive",
    "mmTabActive",
    "cachedSettingsNavInfo",
    `${fnSrc}\nreturn restoreHiddenSettingsContentPane;`
  )({ querySelectorAll: () => [] }, true, false, false, { contentPane: stillHiddenPane });

  runRestoreActive("data-agy-hidden-by-mods");
  assert.equal(stillHiddenPane.style.display, "none");
});

test("delegated sidebar click handler resets custom view for dynamically added Agents/Customizations tabs", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const start = src.indexOf("if (info.sidebarCol && !info.sidebarCol.dataset.agyBoundSidebarReset)");
  assert.ok(start >= 0);
  const end = src.indexOf("\n    for (const sib of info.siblingBtns)", start);
  assert.ok(end > start);
  const block = src.slice(start, end);

  class FakeElement {
    constructor(tag, text = "", attrs = {}) {
      this.tag = tag;
      this.textContent = text;
      this.attrs = { ...attrs };
      this.dataset = {};
      this.parent = null;
      this.children = [];
      this.listeners = [];
    }
    append(child) {
      child.parent = this;
      this.children.push(child);
    }
    contains(node) {
      let cur = node;
      while (cur) {
        if (cur === this) return true;
        cur = cur.parent;
      }
      return false;
    }
    getAttribute(k) {
      return this.attrs[k] ?? null;
    }
    closest(selector) {
      const tokens = selector.split(",").map((s) => s.trim());
      let cur = this;
      while (cur) {
        for (const tok of tokens) {
          if (tok.startsWith("#") && cur.attrs.id === tok.slice(1)) return cur;
          if (tok === '[data-agy-role="settings-search"]' && cur.attrs["data-agy-role"] === "settings-search") return cur;
          if (tok === "button" && cur.tag === "button") return cur;
          if (tok === "[role='tab']" && cur.attrs.role === "tab") return cur;
          if (tok === "a" && cur.tag === "a") return cur;
          if (tok === "[role='button']" && cur.attrs.role === "button") return cur;
        }
        cur = cur.parent;
      }
      return null;
    }
    addEventListener(type, fn, capture) {
      this.listeners.push({ type, fn, capture: Boolean(capture) });
    }
  }

  const sidebar = new FakeElement("div");
  const agentsBtn = new FakeElement("button", "Agents");
  const customBtn = new FakeElement("button", "Customizations");
  const accountsBtn = new FakeElement("button", "Accounts", { id: "agy-settings-tab-accounts" });
  const closeBtn = new FakeElement("button", "", { "aria-label": "Close settings" });
  sidebar.append(agentsBtn);
  sidebar.append(customBtn);
  sidebar.append(accountsBtn);
  sidebar.append(closeBtn);

  const calls = [];
  const runBind = new Function(
    "info",
    "Element",
    "SETTINGS_TAB_ID",
    "SETTINGS_MODS_TAB_ID",
    "SETTINGS_MM_TAB_ID",
    "handleNativeSettingsTabClick",
    block
  );
  runBind(
    { sidebarCol: sidebar },
    FakeElement,
    "agy-settings-tab-accounts",
    "agy-settings-tab-mods",
    "agy-settings-tab-multimonitor",
    (btn) => calls.push(btn.textContent)
  );

  assert.equal(sidebar.listeners.length, 1);
  assert.equal(sidebar.listeners[0].capture, true);
  const fire = (target) => sidebar.listeners[0].fn({ target });

  fire(agentsBtn);
  fire(customBtn);
  fire(accountsBtn);
  fire(closeBtn);

  assert.deepEqual(calls, ["Agents", "Customizations"]);
});

test("Settings Accounts .agy-acct-list uses bounded scroll container with overscroll contain", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  const match = css.match(/#agy-settings-accounts-view\s+\.agy-acct-list\s*\{([^}]*)\}/);
  assert.ok(match, "#agy-settings-accounts-view .agy-acct-list rule must exist");
  const block = match[1];
  assert.match(block, /overflow-y:\s*auto\s*;/);
  assert.match(block, /overscroll-behavior:\s*contain\s*;/);
  assert.doesNotMatch(block, /max-height:\s*none\s*;/);
});

test("System Prompts mounts under Models & Usage even when personaMod is off", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const fnMatch = src.match(/function isModelsNavLabel\(label\) \{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "isModelsNavLabel must exist in live.js");
  const isModelsNavLabel = new Function(`${fnMatch[0]}\nreturn isModelsNavLabel;`)();
  assert.equal(isModelsNavLabel("models"), true);
  assert.equal(isModelsNavLabel("Models & Usage"), true);
  assert.equal(isModelsNavLabel("Models and Usage"), true);
  assert.equal(isModelsNavLabel("appearance"), false);

  const syncMatch = src.match(/function syncModelsPersonaPanel\(info\) \{[\s\S]*?\n  \}/);
  assert.ok(syncMatch, "syncModelsPersonaPanel must exist in live.js");
  const syncBody = syncMatch[0];
  assert.match(syncBody, /panel\.appendChild\(buildSystemPromptsCard\(\)\);/);
  assert.match(syncBody, /if \(isModEnabled\("personaMod"\)\)/);
  assert.match(syncBody, /insertPanelIntoNativeSettingsColumn\(info\.contentPane,\s*panel,\s*MODELS_HEADER_TITLES\)/);
  assert.match(src, /const MODELS_HEADER_TITLES = \["models & usage",\s*"models and usage",\s*"models"\];/);
});

test("Darcy Reed sidebar profile bar enforces horizontal row layout", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  for (const sel of ["#agy-sidebar-profile-bar", "\\.agy-sidebar-profile-left", "\\.agy-sidebar-profile-text"]) {
    const m = css.match(new RegExp(`${sel}\\s*\\{([^}]*)\\}`));
    assert.ok(m, `${sel} CSS rule must exist`);
    assert.match(m[1], /flex-direction:\s*row\s*!important\s*;/);
    assert.match(m[1], /flex-wrap:\s*nowrap\s*!important\s*;/);
  }
});

test("applyIdentityMask and updateSidebarProfileBarContent deduplicate Darcy Reed avatars", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /const inlineImgs = Array\.from\(\s*rowScope\.querySelectorAll\?\.\("\.agy-darcy-inline-avatar"\)/);
  assert.match(src, /for \(const dup of inlineImgs\) dup\.remove\(\);/);
  assert.match(src, /const avatarImgs = Array\.from\(bar\.querySelectorAll\?\.\("\.agy-sidebar-profile-avatar"\)/);
  assert.match(src, /parentRow\.querySelector\?\.\("img:not\(\.agy-darcy-inline-avatar\)"\)/);
});

test("Settings Account single-line masked card enforces horizontal row layout", () => {
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  const m = css.match(/\[data-agy-single-line="1"\]:not\(\[data-agy-account-anchor="1"\]\)\s*\{([^}]*)\}/);
  assert.ok(m, "[data-agy-single-line='1']:not([data-agy-account-anchor='1']) rule must exist");
  assert.match(m[1], /flex-direction:\s*row\s*!important\s*;/);
  assert.match(m[1], /align-items:\s*center\s*!important\s*;/);
});
