import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const TABSTRIP_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), "utf8");

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error(`unbalanced braces in ${name}`);
}

function makeLink(href, { inside = [] } = {}) {
  const insideSet = new Set(inside);
  return {
    tagName: "A",
    clicked: 0,
    getAttribute(k) {
      return k === "href" ? href : null;
    },
    closest(sel) {
      for (const token of insideSet) {
        if (sel.includes(token)) return {};
      }
      return null;
    },
    click() {
      this.clicked += 1;
    },
  };
}

function runClickNative(convId, { rowLinks = [], exactLinks = [] } = {}) {
  const isExactSrc = extractFunction(LIVE_SRC, "isExactConversationLink");
  const clickSrc = extractFunction(LIVE_SRC, "clickNativeConversationRow");
  const row =
    rowLinks.length > 0
      ? {
          querySelectorAll() {
            return rowLinks;
          },
          querySelector() {
            return rowLinks[0] || null;
          },
        }
      : null;
  const ctx = vm.createContext({
    URL,
    window: { location: { origin: "http://127.0.0.1:3000" } },
    document: {
      querySelector(sel) {
        if (sel.includes('[data-testid="conversation-row-sidebar"]')) return row;
        return null;
      },
      querySelectorAll(sel) {
        if (sel === `a[href="/c/${convId}"]`) return exactLinks;
        return [];
      },
    },
  });
  const fn = vm.runInContext(`${isExactSrc}\n${clickSrc}\nclickNativeConversationRow`, ctx);
  return fn(convId);
}

test("clickNativeConversationRow rejects subagent, split-pane, and prose links", () => {
  const convId = "2411d36b-d176-4ac1-ad5c-993c757cc7ed";
  const subLink = makeLink(`/c/${convId}?tab=subagent_convo__11111111-2222-3333-4444-555555555555`, {
    inside: ['[role="navigation"]'],
  });
  assert.equal(runClickNative(convId, { rowLinks: [subLink] }), false);
  assert.equal(subLink.clicked, 0);

  const splitLink = makeLink(`/c/aaaa1111-2222-3333-4444-555555555555+${convId}?focused=${convId}`, {
    inside: ['[role="navigation"]'],
  });
  assert.equal(runClickNative(convId, { rowLinks: [splitLink] }), false);
  assert.equal(splitLink.clicked, 0);

  const proseLink = makeLink(`/c/${convId}`, { inside: [".prose"] });
  assert.equal(runClickNative(convId, { exactLinks: [proseLink] }), false);
  assert.equal(proseLink.clicked, 0);
});

test("clickNativeConversationRow clicks exact sidebar conversation link only", () => {
  const convId = "2411d36b-d176-4ac1-ad5c-993c757cc7ed";
  const exactSidebarLink = makeLink(`/c/${convId}`, { inside: ['[role="navigation"]'] });
  assert.equal(runClickNative(convId, { rowLinks: [exactSidebarLink] }), true);
  assert.equal(exactSidebarLink.clicked, 1);

  const exactFallbackSidebarLink = makeLink(`/c/${convId}`, { inside: ["aside"] });
  assert.equal(runClickNative(convId, { exactLinks: [exactFallbackSidebarLink] }), true);
  assert.equal(exactFallbackSidebarLink.clicked, 1);
});

test("live.js removes substring href*= fallback and tabStrip.js skips subagent rows", () => {
  assert.doesNotMatch(LIVE_SRC, /document\.querySelector\(`a\[href\*="\/c\/\$\{escaped\}"\]`\)/);
  assert.match(
    TABSTRIP_SRC,
    /const rowHref = String\(link\?\.getAttribute\?\.\("href"\) \|\| ""\);\s*if \(rowHref && \/\(\?:subagent_convo__\|subagent=\)\/i\.test\(rowHref\)\) continue;/
  );
});
