import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import vm from "node:vm";

const ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(ROOT, "patches", "antigravity", "live.js");
const LIVE_CSS_PATH = path.join(ROOT, "patches", "antigravity", "live.css");

const LIVE_JS = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.notEqual(start, -1, `missing function ${name} in live.js`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

test("live.js wires compact code-editor System Prompts UI with search, diff state, and per-line revert", () => {
  assert.ok(LIVE_JS.includes("let systemPromptDiffState = new Map();"), "missing module-scope systemPromptDiffState");
  assert.ok(LIVE_JS.includes('data-agy-sysprompt-search'), "missing search input attribute");
  assert.ok(LIVE_JS.includes("agy-sysprompt-search"), "missing search input class");
  assert.ok(LIVE_JS.includes("agy-sysprompt-gutter"), "missing gutter column class");
  assert.ok(LIVE_JS.includes("agy-sysprompt-diff-mark"), "missing diff marker column class");
  assert.ok(LIVE_JS.includes("agy-sysprompt-inline-editor"), "missing lazy inline editor class");
  assert.ok(LIVE_JS.includes('action: "setLine"'), "missing setLine action");
  assert.ok(LIVE_JS.includes('action: "disableLine"'), "missing disableLine action");
  assert.ok(LIVE_JS.includes('action: "resetLine"'), "missing resetLine action for per-line revert");
  assert.ok(LIVE_JS.includes('action: "appendLine"'), "missing appendLine action");
  assert.ok(LIVE_JS.includes('action: "removeAppended"'), "missing removeAppended action for appended removal");
  assert.ok(LIVE_JS.includes('action: "resetProvider"'), "missing resetProvider action");
  assert.ok(LIVE_JS.includes('action: "resetAll"'), "missing resetAll action");

  // Search filtering toggles row.hidden rather than rebuilding listEl.
  const cardFn = extractFunctionSource(LIVE_JS, "buildSystemPromptsCard");
  assert.ok(cardFn.includes("item.rowEl.hidden = !matched"), "search must toggle row.hidden");
  assert.ok(cardFn.includes('listEl.addEventListener("click"'), "list must use delegated click handler");
  assert.ok(cardFn.includes('listEl.addEventListener("keydown"'), "list must use delegated keydown handler");
});

test("live.css defines compact gutter and diff-marker rules with plain class selectors and no *:has(", () => {
  const strippedCss = LIVE_CSS.replace(/\/\*[\s\S]*?\*\//g, "");

  assert.ok(LIVE_CSS.includes(".agy-sysprompt-gutter"), "missing .agy-sysprompt-gutter rule");
  assert.ok(LIVE_CSS.includes(".agy-sysprompt-diff-mark"), "missing .agy-sysprompt-diff-mark rule");
  assert.ok(LIVE_CSS.includes(".agy-sysprompt-search"), "missing .agy-sysprompt-search rule");
  assert.ok(LIVE_CSS.includes(".agy-sysprompt-code"), "missing .agy-sysprompt-code rule");
  assert.ok(LIVE_CSS.includes(".agy-sysprompt-inline-editor"), "missing .agy-sysprompt-inline-editor rule");

  // Verify zero bare *:has( selectors anywhere in live.css.
  assert.equal(/\*\s*:has\(/i.test(strippedCss), false, "live.css must not contain *:has(");

  // Verify all .agy-sysprompt-* rules use plain class/attribute selectors without :has().
  const syspromptRuleLines = strippedCss
    .split("\n")
    .filter((line) => line.includes(".agy-sysprompt-"));
  assert.ok(syspromptRuleLines.length > 0);
  for (const line of syspromptRuleLines) {
    assert.equal(/:has\(/i.test(line), false, `sysprompt rule must not use :has(): ${line.trim()}`);
  }
});

test("diff tracking helpers preserve dirty drafts across syncs and compute accurate header counts", () => {
  const script = `
    let systemPromptDiffState = new Map();
    ${extractFunctionSource(LIVE_JS, "getSystemPromptProviderDiffMap")}
    ${extractFunctionSource(LIVE_JS, "calcSystemPromptEditorRows")}
    ${extractFunctionSource(LIVE_JS, "getSystemPromptDiffMark")}
    ${extractFunctionSource(LIVE_JS, "syncSystemPromptDiffState")}
    ${extractFunctionSource(LIVE_JS, "summarizeSystemPromptDiff")}
    ({
      systemPromptDiffState,
      getSystemPromptProviderDiffMap,
      calcSystemPromptEditorRows,
      getSystemPromptDiffMark,
      syncSystemPromptDiffState,
      summarizeSystemPromptDiff,
    });
  `;
  const api = vm.runInNewContext(script);

  const entry = {
    effectiveLines: [
      { index: 0, builtin: "Line A", effective: "Line A", modified: false, disabled: false },
      { index: 1, builtin: "Line B", effective: "Line B custom", modified: true, disabled: false },
      { index: 2, builtin: "Line C", effective: "", modified: true, disabled: true },
    ],
    appended: [
      { id: "app_1", text: "Extra rule", disabled: false },
      { id: "app_2", text: "Muted rule", disabled: true },
    ],
  };

  const diffMap = api.syncSystemPromptDiffState("gemini", entry);
  assert.equal(diffMap.has(0), false);
  assert.equal(diffMap.get(1).kind, "modified");
  assert.equal(diffMap.get(2).kind, "removed");
  assert.equal(diffMap.get("app_1").kind, "added");
  assert.equal(diffMap.get("app_2").kind, "disabled");

  const summary = api.summarizeSystemPromptDiff(diffMap);
  assert.deepEqual({ ...summary }, { added: 1, removed: 2, modified: 1, dirty: 0 });

  // Dirty local draft on line 0 survives a subsequent sync (e.g. card re-render).
  diffMap.set(0, { base: "Line A", next: "Line A draft", kind: "modified", dirty: true });
  const afterResync = api.syncSystemPromptDiffState("gemini", entry);
  assert.equal(afterResync.get(0).dirty, true);
  assert.equal(afterResync.get(0).next, "Line A draft");
  assert.deepEqual({ ...api.summarizeSystemPromptDiff(afterResync) }, {
    added: 1,
    removed: 2,
    modified: 2,
    dirty: 1,
  });

  // Editor row sizing stays bounded at 8 rows.
  assert.equal(api.calcSystemPromptEditorRows("short"), 1);
  assert.equal(api.calcSystemPromptEditorRows("a\nb\nc\nd\ne\nf\ng\nh\ni\nj"), 8);
  assert.equal(api.getSystemPromptDiffMark("added"), "+");
  assert.equal(api.getSystemPromptDiffMark("removed"), "-");
  assert.equal(api.getSystemPromptDiffMark("modified"), "~");
  assert.equal(api.getSystemPromptDiffMark("none"), " ");
});
