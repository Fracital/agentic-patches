import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const liveJsPath = path.resolve(__dirname, "../patches/antigravity/live.js");
const liveSrc = fs.readFileSync(liveJsPath, "utf8");

function extractHelperFn(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `expected ${name} in live.js`);
  let braceStart = src.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unclosed function ${name}`);
}

function makeNode(tag, text = "", children = []) {
  const node = {
    tagName: tag.toUpperCase(),
    nodeType: 1,
    childNodes: [],
    children: [],
    attributes: new Map(),
    get textContent() {
      return this.childNodes.map((c) => (c.nodeType === 3 ? c.nodeValue : c.textContent)).join("");
    },
    getAttribute(k) {
      return this.attributes.has(k) ? this.attributes.get(k) : null;
    },
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
    },
    querySelectorAll(sel) {
      const tags = sel.split(",").map((s) => s.trim().toUpperCase());
      const out = [];
      const walk = (el) => {
        for (const ch of el.children) {
          if (tags.includes(ch.tagName)) out.push(ch);
          walk(ch);
        }
      };
      walk(this);
      return out;
    },
  };
  if (text) {
    node.childNodes.push({ nodeType: 3, nodeValue: text });
  }
  for (const ch of children) {
    node.childNodes.push(ch);
    if (ch.nodeType === 1) node.children.push(ch);
  }
  return node;
}

test("model picker strips redundant thinking-level suffix from display label only when badge is present", () => {
  const fnSrc = [
    'const REDUNDANT_THINKING_SUFFIX_RE = /\\s*\\((?:Off|Light|Low|Standard|Medium|Extended|High|XHigh|Extra High|Heavy|Max|Minimal)\\)\\s*$/i;',
    'const THINKING_BADGE_TEXT_RE = /^(?:Off|Light|Low|Standard|Medium|Extended|High|XHigh|Extra High|Heavy|Max|Minimal)$/i;',
    extractHelperFn(liveSrc, "stripRedundantThinkingSuffix"),
    extractHelperFn(liveSrc, "stripRedundantThinkingLevelSuffixFromRow"),
    "return { stripRedundantThinkingSuffix, stripRedundantThinkingLevelSuffixFromRow };",
  ].join("\n");
  const { stripRedundantThinkingSuffix, stripRedundantThinkingLevelSuffixFromRow } = new Function(fnSrc)();

  assert.equal(stripRedundantThinkingSuffix("Gemini 3 Pro (Low)"), "Gemini 3 Pro");
  assert.equal(stripRedundantThinkingSuffix("Gemini Neon (Medium)"), "Gemini Neon");
  assert.equal(stripRedundantThinkingSuffix("Gemini 3 Pro"), "Gemini 3 Pro");

  // Row WITH a separate thinking badge: strip "(Low)" from display label only, keep badge and data-model-label.
  const labelSpan = makeNode("span", "Gemini 3 Pro (Low)");
  const badgeSpan = makeNode("span", "Low");
  const rowWithBadge = makeNode("div", "", [labelSpan, badgeSpan]);
  rowWithBadge.setAttribute("data-model-label", "Gemini 3 Pro (Low)");
  rowWithBadge.setAttribute("data-agy-target-id", "gemini-3-pro-low");

  const changed = stripRedundantThinkingLevelSuffixFromRow(rowWithBadge);
  assert.equal(changed, true);
  assert.equal(labelSpan.textContent, "Gemini 3 Pro");
  assert.equal(badgeSpan.textContent, "Low");
  assert.equal(rowWithBadge.getAttribute("data-model-label"), "Gemini 3 Pro (Low)");
  assert.equal(rowWithBadge.getAttribute("data-agy-target-id"), "gemini-3-pro-low");

  // Row WITHOUT a separate thinking badge: leave label intact so flat rows remain distinguishable.
  const flatLabelSpan = makeNode("span", "Gemini Neon (Low)");
  const rowNoBadge = makeNode("div", "", [flatLabelSpan]);
  assert.equal(stripRedundantThinkingLevelSuffixFromRow(rowNoBadge), false);
  assert.equal(flatLabelSpan.textContent, "Gemini Neon (Low)");
});

test("nativeKaliModels in live.js uses bare model labels with separate effort badges and preserves model ids", () => {
  assert.match(liveSrc, /\{\s*id:\s*"gemini-4-neon-low",\s*label:\s*"Gemini Neon",\s*effort:\s*"Low"/);
  assert.match(liveSrc, /\{\s*id:\s*"gemini-4-neon-medium",\s*label:\s*"Gemini Neon",\s*effort:\s*"Medium"/);
  assert.match(liveSrc, /\{\s*id:\s*"gemini-4-helium-low",\s*label:\s*"Gemini Helium",\s*effort:\s*"Low"/);
  assert.match(liveSrc, /\{\s*id:\s*"gemini-4-hydrogen-low",\s*label:\s*"Gemini Hydrogen",\s*effort:\s*"Low"/);
  assert.match(liveSrc, /stripRedundantThinkingLevelSuffixFromRow\(nativeRow\)/);
});
