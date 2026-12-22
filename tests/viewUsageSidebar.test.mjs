import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches", "antigravity", "live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches", "antigravity", "live.css");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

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

function makeMiniDom() {
  const docListeners = new Map();

  function makeEl(tag, initial = {}) {
    const attrs = new Map();
    const listeners = new Map();
    const children = [];
    const el = {
      tagName: String(tag || "div").toUpperCase(),
      id: initial.id || "",
      type: "",
      className: initial.className || "",
      title: initial.title || "",
      textContent: initial.textContent || "",
      innerHTML: "",
      parentNode: null,
      parentElement: null,
      children,
      isConnected: true,
      dataset: {},
      style: {},
      setAttribute(k, v) {
        const key = String(k);
        const val = String(v);
        attrs.set(key, val);
        if (key === "id") this.id = val;
        if (key === "class") this.className = val;
        if (key === "title") this.title = val;
      },
      getAttribute(k) {
        const key = String(k);
        if (key === "id") return this.id || null;
        if (key === "class") return this.className || null;
        if (key === "title") return this.title || null;
        return attrs.has(key) ? attrs.get(key) : null;
      },
      hasAttribute(k) {
        return this.getAttribute(k) !== null;
      },
      appendChild(child) {
        child.parentNode = this;
        child.parentElement = this;
        children.push(child);
        return child;
      },
      remove() {
        if (!this.parentNode) return;
        const idx = this.parentNode.children.indexOf(this);
        if (idx >= 0) this.parentNode.children.splice(idx, 1);
        this.parentNode = null;
        this.parentElement = null;
        this.isConnected = false;
      },
      addEventListener(type, fn) {
        if (!listeners.has(type)) listeners.set(type, []);
        listeners.get(type).push(fn);
      },
      dispatchEvent(ev) {
        ev.target = ev.target || this;
        for (const fn of listeners.get(ev.type) || []) {
          fn(ev);
        }
      },
      matches(sel) {
        const parts = String(sel).split(",").map((s) => s.trim()).filter(Boolean);
        for (const part of parts) {
          if (part.startsWith("#")) {
            if (this.id === part.slice(1)) return true;
          } else if (part.startsWith(".")) {
            const cls = this.className.split(/\s+/).filter(Boolean);
            if (cls.includes(part.slice(1))) return true;
          } else if (part.startsWith("[") && part.endsWith("]")) {
            const m = part.slice(1, -1).match(/^([^=\]]+)="([^"]*)"$/);
            if (m && this.getAttribute(m[1]) === m[2]) return true;
          } else if (/^[a-z]+$/i.test(part)) {
            if (this.tagName === part.toUpperCase()) return true;
          }
        }
        return false;
      },
      closest(sel) {
        let cur = this;
        while (cur) {
          if (cur.matches && cur.matches(sel)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(sel) {
        const all = this.querySelectorAll(sel);
        return all[0] || null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (node) => {
          for (const child of node.children || []) {
            if (child.matches && child.matches(sel)) out.push(child);
            walk(child);
          }
        };
        walk(this);
        return out;
      },
    };
    return el;
  }

  const body = makeEl("body");
  const document = {
    body,
    createElement(tag) {
      return makeEl(tag);
    },
    getElementById(id) {
      const walk = (node) => {
        if (node.id === id) return node;
        for (const child of node.children || []) {
          const hit = walk(child);
          if (hit) return hit;
        }
        return null;
      };
      return walk(body);
    },
    querySelector(sel) {
      return body.querySelector(sel);
    },
    querySelectorAll(sel) {
      return body.querySelectorAll(sel);
    },
    addEventListener(type, fn, capture) {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push({ fn, capture: Boolean(capture) });
    },
    dispatchClick(target) {
      let stopped = false;
      let prevented = false;
      const ev = {
        type: "click",
        target,
        isTrusted: true,
        preventDefault() {
          prevented = true;
        },
        stopPropagation() {
          stopped = true;
        },
      };
      for (const entry of docListeners.get("click") || []) {
        if (entry.capture) {
          entry.fn(ev);
          if (stopped) break;
        }
      }
      if (!stopped && typeof target.dispatchEvent === "function") {
        target.dispatchEvent(ev);
      }
      return { ev, stopped, prevented };
    },
  };

  return { document, body, makeEl };
}

test("sidebar View Usage button directly above Overview opens usage modal with quota data and closes cleanly", async () => {
  const { document, body, makeEl } = makeMiniDom();
  let enhanceCalls = 0;
  let refreshUsageCalls = 0;
  let personaLoadCalls = 0;
  let providersLoadCalls = 0;
  let closeMenuCalls = 0;

  const sandbox = {
    document,
    Promise,
    MENU_ID: "agy-account-menu",
    SIDEBAR_USAGE_MODAL_BACKDROP_ID: "agy-sidebar-usage-backdrop",
    SIDEBAR_USAGE_MODAL_ID: "agy-sidebar-usage-modal",
    ACCOUNTS_VIEW_ID: "agy-settings-accounts-view",
    MODS_VIEW_ID: "agy-settings-mods-view",
    MM_VIEW_ID: "agy-settings-multimonitor-view",
    APPEARANCE_PANEL_ID: "agy-appearance-panel",
    SETUP_BACKDROP_ID: "agy-setup-backdrop",
    ADD_ACCOUNT_BACKDROP_ID: "agy-add-account-backdrop",
    menuOpen: false,
    closeMenu() {
      closeMenuCalls += 1;
    },
    syncThemeClass() {},
    refreshUsage: async () => {
      refreshUsageCalls += 1;
      return { ok: true };
    },
    ensurePersonaStateLoaded: async () => {
      personaLoadCalls += 1;
      return { accounts: [{ id: "mm-1", quota: { fiveHour: { remainingFraction: 0.82 } } }] };
    },
    ensureProvidersStateLoaded: async () => {
      providersLoadCalls += 1;
      return { chatgpt: { connected: true } };
    },
    enhanceOpenUsagePopup() {
      enhanceCalls += 1;
      const host = document.querySelector('[data-agy-usage-host="sidebar-modal"]');
      if (host && !host.querySelector(".agy-usage-matrix")) {
        const matrix = makeEl("div", { className: "agy-usage-matrix", textContent: "82% left" });
        host.appendChild(matrix);
      }
    },
  };

  const script = [
    extractFunctionSource(LIVE_SRC, "closeSidebarUsageModal"),
    extractFunctionSource(LIVE_SRC, "isSidebarViewUsageButton"),
    extractFunctionSource(LIVE_SRC, "openSidebarUsageModal"),
    `const onSidebarViewUsageClick = (ev) => {
      const target = ev?.target;
      if (!target || typeof target.closest !== "function") return;
      if (!isSidebarViewUsageButton(target)) return;
      ev.preventDefault();
      ev.stopPropagation();
      if (menuOpen) closeMenu();
      openSidebarUsageModal();
    };
    document.addEventListener("click", onSidebarViewUsageClick, true);`,
    "({ isSidebarViewUsageButton, openSidebarUsageModal, closeSidebarUsageModal })",
  ].join("\n");

  const api = vm.runInNewContext(script, sandbox);

  // Build sidebar with "View Usage" directly above "Overview"
  const sidebar = makeEl("nav", { id: "native-sidebar" });
  const viewUsageBtn = makeEl("button", { textContent: "View Usage" });
  const viewUsageSpan = makeEl("span", { textContent: "View Usage" });
  viewUsageBtn.appendChild(viewUsageSpan);
  const overviewBtn = makeEl("button", { textContent: "Overview" });
  sidebar.appendChild(viewUsageBtn);
  sidebar.appendChild(overviewBtn);
  body.appendChild(sidebar);

  // Also build excluded elements that must NOT trigger the sidebar modal
  const listbox = makeEl("div");
  listbox.setAttribute("role", "listbox");
  const pickerViewUsage = makeEl("button", { textContent: "View Usage" });
  listbox.appendChild(pickerViewUsage);
  body.appendChild(listbox);

  const accountMenu = makeEl("div", { id: "agy-account-menu" });
  const menuViewUsage = makeEl("button", { textContent: "View Usage" });
  accountMenu.appendChild(menuViewUsage);
  body.appendChild(accountMenu);

  assert.equal(api.isSidebarViewUsageButton(viewUsageSpan), true);
  assert.equal(api.isSidebarViewUsageButton(overviewBtn), false);
  assert.equal(api.isSidebarViewUsageButton(pickerViewUsage), false);
  assert.equal(api.isSidebarViewUsageButton(menuViewUsage), false);

  // Click inner span of sidebar "View Usage" button
  const clickRes = document.dispatchClick(viewUsageSpan);
  assert.equal(clickRes.prevented, true);
  assert.equal(clickRes.stopped, true);

  const backdrop = document.getElementById("agy-sidebar-usage-backdrop");
  const modal = document.getElementById("agy-sidebar-usage-modal");
  assert.ok(backdrop, "Usage modal backdrop should be mounted");
  assert.ok(modal, "Usage modal dialog should be mounted");
  assert.equal(modal.getAttribute("role"), "dialog");
  assert.equal(modal.getAttribute("aria-modal"), "true");
  assert.ok(enhanceCalls >= 1, "enhanceOpenUsagePopup should render into sidebar-modal host");
  assert.ok(modal.querySelector(".agy-usage-matrix"), "Usage matrix should be populated inside modal");

  await new Promise((r) => setTimeout(r, 10));
  assert.equal(refreshUsageCalls, 1);
  assert.equal(personaLoadCalls, 1);
  assert.equal(providersLoadCalls, 1);
  assert.equal(closeMenuCalls, 0);

  // Close via close button
  const closeBtn = modal.querySelector(".agy-add-modal-close");
  assert.ok(closeBtn, "Close button should exist");
  closeBtn.dispatchEvent({ type: "click" });
  assert.equal(document.getElementById("agy-sidebar-usage-backdrop"), null);

  // Re-open and close via backdrop click
  document.dispatchClick(viewUsageBtn);
  const backdrop2 = document.getElementById("agy-sidebar-usage-backdrop");
  assert.ok(backdrop2);
  backdrop2.dispatchEvent({ type: "click", target: backdrop2 });
  assert.equal(document.getElementById("agy-sidebar-usage-backdrop"), null);
});

test("onNativeModelOptionClick ignores sidebar View Usage button and modal backdrop", () => {
  assert.match(LIVE_SRC, /isSidebarViewUsageButton\(target\)/);
  assert.match(LIVE_SRC, /#agy-sidebar-usage-backdrop|SIDEBAR_USAGE_MODAL_BACKDROP_ID/);
  assert.match(LIVE_CSS, /#agy-sidebar-usage-backdrop\s*\{/);
  assert.match(LIVE_CSS, /#agy-sidebar-usage-modal\s*\{/);
  assert.match(LIVE_CSS, /\[data-agy-usage-host="sidebar-modal"\]\s+\.agy-usage-matrix/);
});
