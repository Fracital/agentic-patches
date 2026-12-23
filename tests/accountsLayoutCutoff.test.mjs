import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function getRuleBodies(selector) {
  const bodies = [];
  let pos = 0;
  while (true) {
    const idx = LIVE_CSS.indexOf(selector, pos);
    if (idx < 0) break;
    const open = LIVE_CSS.indexOf("{", idx);
    const close = LIVE_CSS.indexOf("}", open);
    assert.ok(open > idx && close > open, `malformed rule for ${selector}`);
    bodies.push(LIVE_CSS.slice(open, close + 1));
    pos = close + 1;
  }
  assert.ok(bodies.length > 0, `CSS selector missing: ${selector}`);
  return bodies.join("\n");
}

test("sticky account header has opaque background, elevated z-index, matching padding, and prevents top row clipping", () => {
  const headBody = getRuleBodies(".agy-acct-head {");
  assert.match(headBody, /position:\s*sticky;/);
  assert.match(headBody, /top:\s*0;/);
  const zMatch = headBody.match(/z-index:\s*(\d+);/);
  assert.ok(zMatch && Number(zMatch[1]) >= 5, `expected .agy-acct-head z-index >= 5, got ${zMatch?.[1]}`);
  assert.match(headBody, /min-height:\s*40px;/);
  assert.match(headBody, /padding:\s*8px 16px;/);
  assert.match(headBody, /flex-shrink:\s*0;/);
  assert.match(headBody, /background-color:\s*var\(--card,/);
  assert.match(headBody, /isolation:\s*isolate;/);
  assert.doesNotMatch(headBody, /contain:[^;]*paint/);

  const glassDarkHead = getRuleBodies('html.agy-bg-active.agy-bg-glass [role="dialog"] .agy-acct-head {');
  assert.match(glassDarkHead, /background-color:\s*var\(--agy-theme-card,/);
  const glassLightHead = getRuleBodies('html.agy-bg-active.agy-bg-glass.light [role="dialog"] .agy-acct-head {');
  assert.match(glassLightHead, /background-color:\s*var\(--agy-theme-card,/);

  const firstRowGap = getRuleBodies(".agy-acct-head + .agy-acct-row {");
  assert.match(firstRowGap, /margin-top:\s*2px;/);
});

test("Settings Accounts view scrolls cleanly without trapped inner max-height or paint clipping on bottom rows", () => {
  const viewBody = getRuleBodies("#agy-settings-accounts-view {");
  assert.match(viewBody, /min-height:\s*0;/);
  assert.match(viewBody, /overflow-y:\s*auto\s*!important;/);
  assert.match(viewBody, /padding-bottom:\s*24px;/);

  const settingsListBody = getRuleBodies("#agy-settings-accounts-view .agy-acct-list {");
  assert.match(settingsListBody, /max-height:\s*none;/);
  assert.match(settingsListBody, /padding:\s*0 0 12px;/);
  assert.match(settingsListBody, /scroll-padding-top:\s*44px;/);
  assert.match(settingsListBody, /overflow-y:\s*auto;/);
  assert.match(settingsListBody, /overscroll-behavior:\s*contain;/);
  assert.match(settingsListBody, /contain:\s*layout style;/);

  const providerCardBody = getRuleBodies("#agy-settings-accounts-view .agy-provider-card {");
  assert.match(providerCardBody, /overflow:\s*visible;/);

  const providerListBody = getRuleBodies(".agy-provider-list {");
  assert.match(providerListBody, /min-height:\s*0;/);
  assert.match(providerListBody, /overflow:\s*visible;/);

  for (const sel of [".agy-acct-row {", ".agy-m3-pool-item {", ".agy-provider-row {"]) {
    const body = getRuleBodies(sel);
    assert.match(body, /flex-shrink:\s*0;/, `${sel} must not shrink in flex columns`);
    assert.match(body, /contain:\s*layout style;/, `${sel} must keep layout style containment`);
    assert.doesNotMatch(body, /contain:[^;]*paint/, `${sel} must not apply paint containment that clips rows`);
  }
});

test("Settings Accounts top toolbar clears the modal close button on the right", () => {
  const headerBody = getRuleBodies("#agy-settings-accounts-view .agy-provider-header {");
  const padMatch = headerBody.match(/padding-right:\s*(\d+)px;/);
  assert.ok(padMatch && Number(padMatch[1]) >= 40, `expected toolbar padding-right >= 40px, got ${padMatch?.[1]}`);
  assert.match(headerBody, /box-sizing:\s*border-box;/);
});

test("native and provider account rows share consistent spacing, height, and column alignment", () => {
  const sharedGridBody = getRuleBodies(".agy-acct-head,\n.agy-acct-row {");
  assert.match(sharedGridBody, /column-gap:\s*10px;/);
  assert.match(sharedGridBody, /flex-shrink:\s*0;/);

  const rowBody = getRuleBodies(".agy-acct-row {");
  assert.match(rowBody, /padding:\s*10px 16px;/);
  assert.match(rowBody, /column-gap:\s*10px;/);
  assert.doesNotMatch(rowBody, /\bgap:\s*16px;/, ".agy-acct-row must not override shared 10px column-gap");
  assert.match(rowBody, /min-height:\s*52px;/);
  assert.match(rowBody, /contain-intrinsic-size:\s*auto 52px;/);

  const ringsBody = getRuleBodies(".agy-acct-rings {");
  assert.match(ringsBody, /min-width:\s*138px;/);
  assert.match(ringsBody, /flex-shrink:\s*0;/);

  const providerRowBody = getRuleBodies(".agy-provider-row {");
  assert.match(providerRowBody, /padding:\s*10px 16px;/);
  assert.match(providerRowBody, /min-height:\s*52px;/);
  assert.match(providerRowBody, /contain-intrinsic-size:\s*auto 52px;/);
});

test("live.css uses plain ASCII punctuation only", () => {
  assert.doesNotMatch(LIVE_CSS, /\u2014|\u2013|[\u2018\u2019\u201C\u201D]/);
});
