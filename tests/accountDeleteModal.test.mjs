import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const LIVE_JS_PATH = path.join(repoRoot, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(repoRoot, "patches/antigravity/live.css");
const { AccountProxyManager } = require(path.join(repoRoot, "patches/antigravity/accountProxy.js"));

function extractFunctionBody(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `found function ${name}`);
  const nextFn = src.indexOf("\n  function ", start + 1);
  return nextFn > start ? src.slice(start, nextFn) : src.slice(start);
}

function createMockDom() {
  const docListeners = new Map();
  class MockEl {
    constructor(tagName) {
      this.tagName = String(tagName || "div").toUpperCase();
      this.id = "";
      this.className = "";
      this.type = "";
      this.title = "";
      this.textContent = "";
      this.innerHTML = "";
      this.disabled = false;
      this.checked = false;
      this.dataset = {};
      this.attributes = new Map();
      this.children = [];
      this.parentElement = null;
      this.listeners = new Map();
      this.focused = false;
    }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "id") this.id = String(v);
    }
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    }
    appendChild(child) {
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    focus() {
      this.focused = true;
    }
    click() {
      const ev = {
        target: this,
        stopPropagation() {},
        preventDefault() {},
      };
      for (const fn of [...(this.listeners.get("click") || [])]) {
        fn(ev);
      }
    }
    find(pred) {
      if (pred(this)) return this;
      for (const ch of this.children) {
        const hit = ch.find(pred);
        if (hit) return hit;
      }
      return null;
    }
  }

  const body = new MockEl("body");
  const document = {
    body,
    createElement: (tag) => new MockEl(tag),
    getElementById: (id) => body.find((el) => el.id === id),
    addEventListener: (type, fn) => {
      if (!docListeners.has(type)) docListeners.set(type, []);
      docListeners.get(type).push(fn);
    },
    removeEventListener: (type, fn) => {
      const list = docListeners.get(type);
      if (!list) return;
      const idx = list.indexOf(fn);
      if (idx >= 0) list.splice(idx, 1);
    },
  };
  return { document, body };
}

test("clicking delete on simswapgod@outlook.com shows in-DOM confirm modal even when window.confirm returns false", async () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
  assert.ok(css.includes("#agy-confirm-modal-backdrop"), "live.css defines #agy-confirm-modal-backdrop");
  assert.ok(css.includes("#agy-confirm-modal"), "live.css defines #agy-confirm-modal");

  const confirmFnSrc = extractFunctionBody(src, "showAgyConfirmModal");
  const buildRowSrc = extractFunctionBody(src, "buildAccountRow");
  assert.ok(!buildRowSrc.includes("window.confirm("), "buildAccountRow must not rely on window.confirm");

  const { document, body } = createMockDom();
  const removedNames = [];
  const windowObj = {
    confirm: () => false,
    agyAccountBridge: {
      removeProfile: async (name) => {
        removedNames.push(name);
        return { profiles: [] };
      },
      enableProfile: async () => ({ profiles: [] }),
      disableProfile: async () => ({ profiles: [] }),
      switchProfile: async () => ({ profiles: [] }),
    },
  };

  const factory = new Function(
    "window",
    "document",
    "CONFIRM_MODAL_BACKDROP_ID",
    "CONFIRM_MODAL_ID",
    "getProfileNickname",
    "getProfileDisplayLabel",
    "isHideAccountPiiEnabled",
    "getProfileTypeLabel",
    "getProfilePlanLabel",
    "getPlanBucketKey",
    "isProfileActive",
    "getProfileRingBuckets",
    "buildRingEl",
    "buildAccountRefreshButton",
    "refreshSingleAccountFromUi",
    "applyOptimisticProfileMutation",
    "runProfileBridgeCall",
    "isAutoSwitchOn",
    "saveProfileNicknameFromUi",
    "suppressIntrusivePopups",
    `${confirmFnSrc}\n${buildRowSrc}\nreturn { showAgyConfirmModal, buildAccountRow };`
  );

  const { buildAccountRow } = factory(
    windowObj,
    document,
    "agy-confirm-modal-backdrop",
    "agy-confirm-modal",
    () => "",
    (p) => p.email || p.name,
    () => false,
    () => "Claude Desktop",
    () => "",
    () => "unknown",
    () => false,
    () => [],
    () => document.createElement("span"),
    () => document.createElement("button"),
    async () => {},
    () => {},
    async (_p, fn) => {
      await fn();
      return true;
    },
    () => true,
    async () => {},
    () => {}
  );

  const profile = {
    name: "claude-default",
    email: "simswapgod@outlook.com",
    authMethod: "claude",
    inPool: false,
    hasCredentials: true,
  };
  const row = buildAccountRow(profile, {});
  body.appendChild(row);

  const rmBtn = row.find((el) => el.className.includes("agy-acct-delete"));
  assert.ok(rmBtn, "delete button rendered on account row");
  assert.equal(rmBtn.disabled, false, "delete button is enabled when bridge.removeProfile exists");

  // First click: modal appears; clicking Cancel does NOT delete.
  rmBtn.click();
  let backdrop = document.getElementById("agy-confirm-modal-backdrop");
  assert.ok(backdrop, "confirm modal backdrop appears in DOM");
  const modal = document.getElementById("agy-confirm-modal");
  assert.ok(modal, "confirm modal dialog appears in DOM");
  assert.equal(modal.getAttribute("role"), "alertdialog");
  const cancelBtn = modal.find((el) => el.className.includes("agy-confirm-cancel"));
  assert.ok(cancelBtn, "cancel button present");
  cancelBtn.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(document.getElementById("agy-confirm-modal-backdrop"), null, "modal dismissed on cancel");
  assert.deepEqual(removedNames, [], "removeProfile not called when cancelled");

  // Second click: clicking Confirm deletes claude-default.
  rmBtn.click();
  backdrop = document.getElementById("agy-confirm-modal-backdrop");
  assert.ok(backdrop, "confirm modal re-opens on second click");
  const okBtn = backdrop.find((el) => el.className.includes("agy-confirm-ok"));
  assert.ok(okBtn, "confirm button present");
  okBtn.click();
  await new Promise((r) => setImmediate(r));
  assert.equal(document.getElementById("agy-confirm-modal-backdrop"), null, "modal dismissed on confirm");
  assert.deepEqual(removedNames, ["claude-default"], "bridge.removeProfile called with claude-default");
});

test("removeProfile permanently hides external claude-pool account (simswapgod@outlook.com) from getStatus while disableProfile keeps it visible", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-del-claude-pool-"));
  const prevHome = process.env.HOME;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevXdgState = process.env.XDG_STATE_HOME;
  process.env.HOME = tmpRoot;
  process.env.XDG_STATE_HOME = path.join(tmpRoot, ".local", "state");
  process.env.AGY_ACCOUNT_STATE_DIR = path.join(tmpRoot, ".local", "state", "agy-account");

  t.after(() => {
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    if (prevXdgState === undefined) delete process.env.XDG_STATE_HOME;
    else process.env.XDG_STATE_HOME = prevXdgState;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const claudeDir = path.join(tmpRoot, ".local", "state", "claude-account", "profiles", "default");
  fs.mkdirSync(claudeDir, { recursive: true });
  fs.writeFileSync(
    path.join(claudeDir, "session.json"),
    JSON.stringify({
      email: "simswapgod@outlook.com",
      claudeAiOauth: { accessToken: "sk-ant-oat01-test-token" },
    })
  );

  const mgr = new AccountProxyManager();
  mgr.emitStateChange = () => mgr.getStatus();

  const initial = mgr.getStatus();
  assert.ok(
    initial.profiles.some((p) => p.email === "simswapgod@outlook.com"),
    "external claude-pool account initially appears in status.profiles"
  );

  // disableProfile keeps it visible in the list as Off (inPool: false).
  const disabled = mgr.disableProfile("claude-default");
  const disabledEntry = disabled.profiles.find((p) => p.email === "simswapgod@outlook.com");
  assert.ok(disabledEntry, "disableProfile keeps account visible in status.profiles");
  assert.equal(disabledEntry.inPool, false);

  // removeProfile permanently removes it from status.profiles and persists across restart.
  const removed = mgr.removeProfile("claude-default");
  assert.equal(
    removed.profiles.some((p) => p.email === "simswapgod@outlook.com"),
    false,
    "removeProfile removes external claude-pool account from status.profiles"
  );

  const mgrReloaded = new AccountProxyManager();
  assert.equal(
    mgrReloaded.getStatus().profiles.some((p) => p.email === "simswapgod@outlook.com"),
    false,
    "deleted tombstone persists across AccountProxyManager reload"
  );
});
