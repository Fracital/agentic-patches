import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("tabAutocomplete never clobbers textContent on managed rich editors and skips @-mention triggers", async () => {
  const { createTabAutocomplete } = require("../patches/antigravity/tabAutocomplete.js");

  const listeners = new Map();
  const doc = {
    body: { appendChild() {} },
    getElementById: () => null,
    createElement: () => ({
      id: "",
      className: "",
      textContent: "",
      style: {},
      setAttribute() {},
      appendChild() {},
      remove() {},
      querySelector: () => null,
    }),
    querySelectorAll: () => [],
    addEventListener: (type, fn) => listeners.set(type, fn),
    removeEventListener: (type) => listeners.delete(type),
    execCommand: () => false,
  };
  const win = {
    getComputedStyle: () => ({ fontFamily: "sans-serif", fontSize: "14px", lineHeight: "20px" }),
    getSelection: () => null,
  };

  let requested = 0;
  const ac = createTabAutocomplete({
    document: doc,
    window: win,
    debounceMs: 0,
    setTimeout: (fn) => {
      fn();
      return 1;
    },
    clearTimeout: () => {},
    requestCompletion: async () => {
      requested += 1;
      return { suggestion: " world" };
    },
  });

  let textContentWrites = 0;
  let innerText = "hello @ali";
  const richComposer = {
    tagName: "DIV",
    isContentEditable: true,
    classList: { contains: (c) => c === "ProseMirror" },
    getAttribute: (k) => (k === "contenteditable" ? "true" : null),
    matches: (sel) => sel.includes("ProseMirror") || sel.includes("contenteditable"),
    closest: () => null,
    focus() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 400, bottom: 30, width: 400, height: 30 }),
    get textContent() {
      return innerText;
    },
    set textContent(v) {
      textContentWrites += 1;
      innerText = v;
    },
    dispatchEvent() {},
  };

  const onInput = listeners.get("input");
  const onKeyDown = listeners.get("keydown");
  assert.equal(typeof onInput, "function");
  assert.equal(typeof onKeyDown, "function");

  // Active @-mention trigger must suppress completion request.
  onInput({ target: richComposer });
  await Promise.resolve();
  assert.equal(requested, 0, "must not request completion during active @-mention");

  // Non-mention text gets a suggestion; accepting via Tab when execCommand returns false must NOT clobber textContent.
  innerText = "hello everyone";
  onInput({ target: richComposer });
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(requested, 1);

  onKeyDown({
    target: richComposer,
    key: "Tab",
    shiftKey: false,
    ctrlKey: false,
    altKey: false,
    metaKey: false,
    preventDefault() {},
    stopPropagation() {},
  });
  assert.equal(textContentWrites, 0, "must not overwrite textContent on managed rich editor");
  ac.destroy();
});

test("live.js skips sticker replacement in rich editors and @-mention popovers", () => {
  const src = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.js"), "utf8");
  const fnMatch = src.match(/function shouldSkipStickerTextParent\(el\) \{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "shouldSkipStickerTextParent must exist in live.js");
  const body = fnMatch[0];
  for (const selector of [
    "[contenteditable]",
    '[role="textbox"]',
    ".ProseMirror",
    '[data-lexical-editor="true"]',
    '[role="listbox"]',
    '[role="option"]',
    '[role="menu"]',
    '[role="menuitem"]',
    "[cmdk-list]",
    "[cmdk-item]",
    "[data-radix-popper-content-wrapper]",
  ]) {
    assert.ok(body.includes(selector), `shouldSkipStickerTextParent must skip ${selector}`);
  }
});

test("live.js installReactDomSafetyGuard wraps removeChild and insertBefore against NotFoundError", () => {
  const src = fs.readFileSync(path.join(ROOT, "patches/antigravity/live.js"), "utf8");
  const fnMatch = src.match(/function installReactDomSafetyGuard\(\) \{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "installReactDomSafetyGuard must exist in live.js");

  class FakeNode {
    constructor(name) {
      this.name = name;
      this.parentNode = null;
      this.children = [];
    }
    removeChild(child) {
      const idx = this.children.indexOf(child);
      if (idx === -1) {
        throw new Error("NotFoundError: The node to be removed is not a child of this node.");
      }
      this.children.splice(idx, 1);
      child.parentNode = null;
      return child;
    }
    insertBefore(newNode, refNode) {
      if (refNode === null) {
        this.children.push(newNode);
        newNode.parentNode = this;
        return newNode;
      }
      const idx = this.children.indexOf(refNode);
      if (idx === -1) {
        throw new Error("NotFoundError: The node before which the new node is to be inserted is not a child of this node.");
      }
      this.children.splice(idx, 0, newNode);
      newNode.parentNode = this;
      return newNode;
    }
  }

  const sandbox = {
    window: {},
    Node: FakeNode,
  };
  vm.runInNewContext(`${fnMatch[0]}\ninstallReactDomSafetyGuard();\ninstallReactDomSafetyGuard();`, sandbox);
  assert.equal(sandbox.window.__agyReactDomGuardInstalled, true);

  const parent = new FakeNode("parent");
  const orphan = new FakeNode("orphan");
  const fresh = new FakeNode("fresh");

  // Guarded removeChild returns orphan instead of throwing.
  assert.equal(parent.removeChild(orphan), orphan);
  // Guarded insertBefore appends instead of throwing when referenceNode is not a child.
  assert.equal(parent.insertBefore(fresh, orphan), fresh);
  assert.equal(parent.children.length, 1);
  assert.equal(parent.children[0], fresh);
  // Normal removeChild still removes child properly.
  assert.equal(parent.removeChild(fresh), fresh);
  assert.equal(parent.children.length, 0);
});
