import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const require = createRequire(import.meta.url);

function extractFunction(src, name) {
  const start = src.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `missing ${name}`);
  let depth = 0;
  for (let i = src.indexOf("{", start); i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}" && --depth === 0) return src.slice(start, i + 1);
  }
  throw new Error("unbalanced");
}

function levelsFor(catalogEntry, pid = "opencode") {
  const code = `${extractFunction(LIVE_SRC, "getProviderModelThinkingLevels")}; getProviderModelThinkingLevels`;
  const fn = vm.runInNewContext(code, {
    THINKING_LEVEL_LABELS: { low: "Low", medium: "Medium", high: "High", standard: "Standard", extended: "Extended" },
    getProviderCatalog: () => [catalogEntry],
  });
  return fn(pid, catalogEntry.id);
}

test("object-shaped thinkingEfforts normalize to string levels", () => {
  const levels = levelsFor({ id: "m1", thinkingEfforts: [{ id: "low" }, { id: "High" }, "medium"] });
  assert.deepEqual(levels, ["low", "high", "medium"]);
});

test("catalog filter keeps object efforts as id strings", () => {
  assert.match(LIVE_SRC, /typeof effort === "string" \? effort : effort\?\.id/);
});

test("found.efforts is honored for a non-freebuff provider", () => {
  assert.deepEqual(levelsFor({ id: "m1", efforts: ["low", "high"] }, "opencode"), ["low", "high"]);
});

test("configurableThinkingEffort false disables efforts for any provider", () => {
  assert.equal(levelsFor({ id: "m1", thinkingEfforts: ["low"], configurableThinkingEffort: false }).length, 0);
});

test("normalizeModelList preserves defaultThinkingLevel and efforts", () => {
  const { normalizeModelList } = require("../patches/antigravity/accountProxy.js");
  const [m] = normalizeModelList([
    { id: "m1", label: "M1", defaultThinkingLevel: "medium", efforts: ["low", "high"], thinkingEfforts: [{ id: "low" }] },
  ]);
  assert.equal(m.defaultThinkingLevel, "medium");
  assert.deepEqual(m.efforts, ["low", "high"]);
});

test("injected persona variants carry effort metadata", () => {
  const { injectPersonaVariantsIntoAvailableModels } = require("../patches/antigravity/personaMod.js");
  const out = injectPersonaVariantsIntoAvailableModels(
    { models: {} },
    [{ id: "kali", name: "Kali" }],
    [{ id: "mm-x", label: "MM X", thinkingEfforts: [{ id: "low" }], configurableThinkingEffort: true, defaultThinkingLevel: "low" }]
  );
  const entry = out.models["persona:kali@minimax:mm-x"];
  assert.ok(entry, "persona entry missing");
  assert.deepEqual(entry.thinkingEfforts, [{ id: "low" }]);
  assert.equal(entry.configurableThinkingEffort, true);
  assert.equal(entry.defaultThinkingLevel, "low");
  assert.equal(entry.supportsThinking, true);
});

test("effort click updates cached thinking level before the flyout closes", () => {
  const start = LIVE_SRC.indexOf("const selectLevel = async (ev) =>");
  assert.ok(start > 0);
  const body = LIVE_SRC.slice(start, start + 1500);
  const cacheAt = body.indexOf("cachedPersonaState = {");
  const closeAt = body.indexOf("closeAllModelFlyouts()");
  const saveAt = body.indexOf("await savePersonaConfigPatch");
  assert.ok(cacheAt > 0 && cacheAt < closeAt, "cache must be set before close");
  assert.ok(saveAt > closeAt, "save is still awaited");
  assert.match(body, /thinkingLevel: lvl/);
});

test("fallback chain wraps later attempts in a deadline", () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
  assert.equal((src.match(/executeFallbackChainWithDeadline\(\{/g) || []).length, 3);
  assert.match(src, /attemptIndex\) > 0/);
});

test("Kali persona row exposes an effort trigger that opens the effort flyout", () => {
  const start = LIVE_SRC.indexOf("const pRow = buildOptionRow(");
  assert.ok(start > 0);
  const body = LIVE_SRC.slice(start, start + 4500);
  assert.match(body, /buildOptionRow\([^)]*inlineBase, true\)/);
  assert.match(body, /data-agy-effort-inline-label="1"/);
  assert.match(body, /openEffortFlyout\(pRow, targetId, isActive, isOrchestratorSubmenu, pop/);
  assert.match(body, /openKaliBaseModelFlyout\(pRow, persona, pop\)/, "base-model flyout kept");
});

test("openEffortFlyout lists every available level for the persona target", () => {
  const start = LIVE_SRC.indexOf("const openEffortFlyout = (");
  const body = LIVE_SRC.slice(start, start + 6500);
  assert.match(body, /getAvailableThinkingLevels\(cachedPersonaState, targetId\)/);
  assert.match(body, /for \(const lvl of levels\)/);
  assert.match(body, /agy-model-selector-effort-flyout-item/);
});
