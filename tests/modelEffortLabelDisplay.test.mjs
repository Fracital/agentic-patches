import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");

function extractFunction(name) {
  const start = SRC.indexOf(`  function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  const open = SRC.indexOf("{", SRC.indexOf(")", start));
  let depth = 0;
  for (let i = open; i < SRC.length; i += 1) {
    if (SRC[i] === "{") depth += 1;
    else if (SRC[i] === "}" && --depth === 0) return SRC.slice(start, i + 1);
  }
  throw new Error(`unterminated ${name}`);
}

function extractConst(name) {
  const m = SRC.match(new RegExp(`  const ${name} = [\\s\\S]*?;\\n`));
  assert.ok(m, `missing ${name}`);
  return m[0];
}

function loadLevels(catalog) {
  const code = [
    extractConst("THINKING_LEVEL_LABELS"),
    extractConst("THINKING_LEVEL_ORDER"),
    extractFunction("isMinimaxAdaptiveOnlyModel"),
    extractFunction("getProviderModelThinkingLevels"),
    extractFunction("getAvailableThinkingLevels"),
    extractFunction("getActiveThinkingLevel"),
    "({ THINKING_LEVEL_LABELS, THINKING_LEVEL_ORDER, getAvailableThinkingLevels, getActiveThinkingLevel });",
  ].join("\n");
  return vm.runInNewContext(code, { getProviderCatalog: () => catalog });
}

test("THINKING_LEVEL_LABELS has xhigh and order places it after high", () => {
  const m = loadLevels([]);
  assert.equal(m.THINKING_LEVEL_LABELS.xhigh, "XHigh");
  const o = m.THINKING_LEVEL_ORDER;
  assert.ok(o.indexOf("xhigh") === o.indexOf("high") + 1);
  for (const k of ["off", "light", "low", "standard", "medium", "extended", "high", "heavy", "max"]) {
    assert.ok(m.THINKING_LEVEL_LABELS[k] && o.includes(k), k);
  }
});

test("model without thinkingEfforts still shows the persisted thinkingLevel", () => {
  const m = loadLevels([{ id: "gpt-x" }]);
  const state = { thinkingLevel: "xhigh", personas: [] };
  assert.deepEqual(Array.from(m.getAvailableThinkingLevels(state, "raw@chatgpt:gpt-x")), ["xhigh"]);
  assert.equal(m.getActiveThinkingLevel(state, "raw@chatgpt:gpt-x"), "xhigh");
  assert.equal(m.getActiveThinkingLevel({ personas: [] }, "raw@chatgpt:gpt-x"), "");
});

test("explicitly non-configurable model stays without effort", () => {
  const m = loadLevels([{ id: "gpt-y", configurableThinkingEffort: false }]);
  assert.equal(m.getActiveThinkingLevel({ thinkingLevel: "high", personas: [] }, "raw@chatgpt:gpt-y"), "");
});

test("provider family row sub-label appends the effort label", () => {
  const fn = extractFunction("syncComposerModelTriggerLabel") && SRC;
  const i = SRC.indexOf("const buildProviderFamilyRow");
  const body = SRC.slice(i, i + 4500);
  assert.match(body, /getActiveThinkingLevel\(cachedPersonaState, activeVariant\)/);
  assert.match(body, /subLbl\.appendChild\(famEffortEl\)/);
  assert.match(body, /data-agy-effort-inline-label", "1"/);
  assert.ok(fn);
});

test("Kali persona row inline label is base plus effort", () => {
  assert.match(
    SRC,
    /const inlineBase = \[baseLabel, personaEffortLabel\]\.filter\(Boolean\)\.join\(" "\);\s+const pRow = buildOptionRow\(targetId, persona\.name, isActive, KALI_LOGO_SVG, isOrchestratorSubmenu, pop, inlineBase, true\)/
  );
});

test("non-orchestrator trigger derives effort when activeInfo has none", () => {
  const i = SRC.indexOf("if (!activeInfo.effortLabel) {");
  assert.ok(i > 0);
  const block = SRC.slice(i, i + 600);
  assert.match(block, /getActiveThinkingLevel\(cachedPersonaState, activeId\)/);
  assert.match(block, /activeInfo\.effortLabel = `\$\{activeInfo\.baseLabel \|\| ""\} \$\{derivedLabel\}`\.trim\(\)/);
});
