import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function getSeamlessSection() {
  const marker = "/* Seamless sidebar divider:";
  const start = LIVE_CSS.indexOf(marker);
  assert.ok(start !== -1, "expected Seamless sidebar divider section in live.css");
  return LIVE_CSS.slice(start);
}

test("seamless sidebar rules neutralize resting vertical borders and shadows", () => {
  const section = getSeamlessSection();

  for (const selector of [
    '[role="navigation"][aria-label="Sidebar"]',
    'aside[aria-label="Sidebar"]',
    '[data-testid="sidebar"]',
    '[data-agy-native-sidebar-wrap="1"]',
    ".sidebar",
    ".agy-inset-shell",
    '[data-testid="sidebar-split"]',
    '[data-agy-native-shell="1"]',
  ]) {
    assert.ok(section.includes(selector), `missing sidebar/shell selector: ${selector}`);
  }

  assert.match(section, /border-left:\s*0\s*!important;/);
  assert.match(section, /border-right:\s*0\s*!important;/);
  assert.match(section, /border-left-color:\s*transparent\s*!important;/);
  assert.match(section, /border-right-color:\s*transparent\s*!important;/);
  assert.match(section, /box-shadow:\s*none\s*!important;/);
});

test("seamless sidebar rules are scoped away from dialogs, popovers, and composer card", () => {
  const section = getSeamlessSection();

  assert.ok(section.includes(':not([role="dialog"] *)'), "must exclude dialogs");
  assert.ok(section.includes(':not([role="alertdialog"] *)'), "must exclude alertdialogs");
  assert.ok(section.includes(':not([role="menu"] *)'), "must exclude menus");
  assert.ok(section.includes(':not([role="listbox"] *)'), "must exclude listboxes");
  assert.ok(!section.includes(".surface-composer"), "must not target composer card");
  assert.ok(!section.includes("*:has("), "must not use expensive *:has( selector");
});

test("resize sash stays transparent at rest and preserves hover/drag highlight affordance", () => {
  const section = getSeamlessSection();

  for (const sashSelector of [
    '[data-testid="sidebar-sash"]',
    '[data-agy-native-sidebar-resizer="1"]',
  ]) {
    assert.ok(section.includes(sashSelector), `missing sash selector: ${sashSelector}`);
  }

  assert.match(section, /background:\s*transparent\s*!important;/);
  assert.match(section, /background-color:\s*transparent\s*!important;/);
  assert.match(section, /cursor:\s*col-resize;/);
  assert.match(section, /::before/);
  assert.match(section, /::after/);
  assert.match(
    section,
    /:is\(:hover,\s*:active,\s*:focus-visible,\s*\[data-dragging="true"\],\s*\[data-active="true"\]\)/
  );
  assert.match(
    section,
    /background-color:\s*color-mix\(in srgb,\s*var\(--agy-theme-accent,\s*var\(--agy-m3-accent,\s*#8ab4f8\)\)\s*\d+%,\s*transparent\)\s*!important;/
  );
});

test("seamless sidebar section uses plain ASCII punctuation only", () => {
  const section = getSeamlessSection();
  assert.ok(!/[\u2013\u2014\u2018\u2019\u201C\u201D\u2026]/.test(section));
});
