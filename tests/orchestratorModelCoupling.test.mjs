import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const PROXY_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
const require = createRequire(import.meta.url);
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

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

function makeFakeProxy(initialConfig = {}) {
  const proxy = Object.create(AccountProxyManager.prototype);
  proxy._cfg = JSON.parse(JSON.stringify(initialConfig));
  proxy.pinnedOrchestratorModels = new Map();
  proxy.lastRoutes = new Map();
  proxy.getAgenticConfig = () => proxy._cfg;
  proxy.saveAgenticConfig = (patch) => {
    if (patch?.personaMod) {
      proxy._cfg.personaMod = { ...(proxy._cfg.personaMod || {}), ...patch.personaMod };
    }
    return proxy._cfg;
  };
  return proxy;
}

test("accountProxy getPersonaSettings keeps direct and orchestrator state strictly separate", () => {
  const proxy = makeFakeProxy({
    mods: { personaMod: true },
    personaMod: {
      threadVariants: {
        "conv-1": { activeVariantId: "raw@minimax:minimax-m4", thinkingLevel: "medium", updatedAtMs: 1000 },
      },
    },
  });

  const s1 = proxy.getPersonaSettings("conv-1");
  assert.equal(s1.activeVariantId, "raw@minimax:minimax-m4");
  assert.equal(s1.thinkingLevel, "medium");
  assert.equal(s1.orchestratorVariantId, "");
  assert.equal(s1.orchestratorThinkingLevel, "");
  assert.equal(proxy.pinnedOrchestratorModels.size, 0, "direct selection must not pin orchestrator");

  // Backward compatibility: legacy config JSON without orchestrator keys defaults cleanly.
  const legacyProxy = makeFakeProxy({
    personaMod: { activeVariantId: "raw@minimax:minimax-m4", thinkingLevel: "high" },
  });
  const sLegacy = legacyProxy.getPersonaSettings("");
  assert.equal(sLegacy.activeVariantId, "raw@minimax:minimax-m4");
  assert.equal(sLegacy.thinkingLevel, "high");
  assert.equal(sLegacy.orchestratorVariantId, "");
  assert.equal(sLegacy.orchestratorThinkingLevel, "");
  assert.deepEqual(sLegacy.orchestratorThreadVariants, {});
  assert.equal(sLegacy.pendingNewThreadOrchestratorVariant, null);

  // Separate orchestrator thread variant does not overwrite direct chat-bar variant.
  const splitProxy = makeFakeProxy({
    personaMod: {
      threadVariants: {
        "conv-2": { activeVariantId: "raw@minimax:minimax-m4", thinkingLevel: "low", updatedAtMs: 1000 },
      },
      orchestratorThreadVariants: {
        "conv-2": { activeVariantId: "raw@claude:claude-opus-4-6", thinkingLevel: "high", updatedAtMs: 2000 },
      },
    },
  });
  const s2 = splitProxy.getPersonaSettings("conv-2");
  assert.equal(s2.activeVariantId, "raw@minimax:minimax-m4");
  assert.equal(s2.thinkingLevel, "low");
  assert.equal(s2.orchestratorVariantId, "raw@claude:claude-opus-4-6");
  assert.equal(s2.orchestratorThinkingLevel, "high");
  assert.equal(splitProxy.getPinnedOrchestratorModel("conv-2")?.activeVariantId, "raw@claude:claude-opus-4-6");
});

test("accountProxy POST /_agy/persona/config splits direct vs orchestrator updates", () => {
  const start = PROXY_SRC.indexOf('if (earlyPath === "/_agy/persona/config" && req.method === "POST")');
  assert.ok(start > 0);
  const end = PROXY_SRC.indexOf("if (typeof body.useMinimaxCodePrompt", start);
  assert.ok(end > start);
  const block = PROXY_SRC.slice(start, end);
  assert.match(block, /body\.scope === "orchestrator" \|\| body\.isOrchestratorSubmenu === true/);
  assert.match(block, /patch\.orchestratorThreadVariants = personaMod\.pruneThreadVariants/);
  assert.match(block, /patch\.threadVariants = personaMod\.pruneThreadVariants/);

  // Direct update block must not touch pinnedOrchestratorModels.
  const directStart = block.indexOf("if (hasDirectUpdate)");
  assert.ok(directStart > 0);
  const directBlock = block.slice(directStart);
  assert.doesNotMatch(directBlock, /setPinnedOrchestratorModel|clearPinnedOrchestratorModel/);
});

test("accountProxy routes planner turns through orchestratorVariantId and skips premature native lastRoute", () => {
  const roleIdx = PROXY_SRC.indexOf('const requestRole = /orchestrator/i.test(cleanRequestModel)');
  assert.ok(roleIdx > 0);
  const afterRole = PROXY_SRC.slice(roleIdx, roleIdx + 400);
  assert.doesNotMatch(
    afterRole,
    /this\.recordLastRoute\(/,
    "must not record native planner lastRoute before checking activeVariantStr"
  );

  const plannerIdx = PROXY_SRC.indexOf('const isPlannerTurn = requestRole === "planner";');
  assert.ok(plannerIdx > 0);
  const routingBlock = PROXY_SRC.slice(plannerIdx, plannerIdx + 600);
  assert.match(
    routingBlock,
    /let resolvedActiveVariantId = isPlannerTurn \? pSettings\.orchestratorVariantId : pSettings\.activeVariantId;/
  );
  assert.match(
    routingBlock,
    /let resolvedThinkingLevel = isPlannerTurn \? pSettings\.orchestratorThinkingLevel : pSettings\.thinkingLevel;/
  );

  const fallbackRouteIdx = PROXY_SRC.indexOf("if (!interceptedByVariant && cleanRequestModel && !explicitPersonaSpec)");
  assert.ok(fallbackRouteIdx > plannerIdx, "native lastRoute must be recorded only when not intercepted by a variant");
});

test("live.js picker handlers pass explicit scope and decouple orchestrator pin from direct picks", () => {
  const selectStart = LIVE_SRC.indexOf("const selectLevel = async (ev) =>");
  assert.ok(selectStart > 0);
  const selectBody = LIVE_SRC.slice(selectStart, selectStart + 1800);
  assert.match(selectBody, /const scope = isOrchestratorSubmenu \? "orchestrator" : "direct";/);
  assert.ok(
    selectBody.indexOf("clickNonOrchestratorSelectFallback(rootPop)") < selectBody.indexOf("closeAllModelFlyouts()"),
    "selectLevel must switch native picker off Orchestrator before closing flyouts"
  );
  assert.match(selectBody, /setTriggerOrchPinned\(false\)/);

  const flyoutStart = LIVE_SRC.indexOf("const openEffortFlyout =");
  assert.ok(flyoutStart > 0);
  const flyoutBody = LIVE_SRC.slice(flyoutStart, flyoutStart + 1400);
  assert.match(
    flyoutBody,
    /getActiveThinkingLevel\(\s*cachedPersonaState,\s*targetId,\s*isOrchestratorSubmenu \? "orchestrator" : "direct"\s*\)/,
    "openEffortFlyout must pass orchestrator/direct scope to getActiveThinkingLevel"
  );

  const activateStart = LIVE_SRC.indexOf("const activateRow = async (ev) =>");
  assert.ok(activateStart > 0);
  const activateBody = LIVE_SRC.slice(activateStart, activateStart + 2600);
  assert.match(activateBody, /const scope = isOrchestratorSubmenu \? "orchestrator" : "direct";/);
  assert.ok(
    activateBody.indexOf("clickNonOrchestratorSelectFallback(rootPop)") < activateBody.indexOf("closeAllModelFlyouts()"),
    "activateRow must switch native picker off Orchestrator before closing flyouts"
  );

  const familyClickIdx = LIVE_SRC.indexOf("const lvl = getActiveThinkingLevel(cachedPersonaState, clickTargetId, scope);");
  assert.ok(familyClickIdx > 0);
  const familyBody = LIVE_SRC.slice(familyClickIdx - 120, familyClickIdx + 900);
  assert.match(familyBody, /const scope = isOrchestratorSubmenu \? "orchestrator" : "direct";/);
  assert.ok(
    familyBody.indexOf("clickNonOrchestratorSelectFallback(pop)") < familyBody.indexOf("closeAllModelFlyouts()"),
    "buildProviderFamilyRow click must switch native picker off Orchestrator before closing flyouts"
  );

  // Picker highlighting must use orchestratorVariantId for orchestrator submenu and activeVariantId for direct picker.
  assert.match(LIVE_SRC, /const scopedActiveVariant = isOrchestratorSubmenu \? orchVariantGlobal : activeVariantGlobal;/);
  assert.match(LIVE_SRC, /const activeVariant = scopedActiveVariant;/);

  // Native option click handler must isolate orchestrator clears from direct clears.
  const nativeClickStart = LIVE_SRC.indexOf("const onNativeModelOptionClick = (ev) =>");
  assert.ok(nativeClickStart > 0);
  const nativeClickEnd = LIVE_SRC.indexOf('document.addEventListener("click", onNativeModelOptionClick, true);', nativeClickStart);
  const nativeClickBody = LIVE_SRC.slice(nativeClickStart, nativeClickEnd > nativeClickStart ? nativeClickEnd : nativeClickStart + 8500);
  assert.match(nativeClickBody, /const isOrchestratorPickerClick =/);
  assert.match(nativeClickBody, /scope: "orchestrator"/);
  assert.match(nativeClickBody, /scope: "direct"/);
});

test("clickNonOrchestratorSelectFallback switches native picker off Orchestrator even when trigger text was overwritten", () => {
  const fnSrc = extractFunction(LIVE_SRC, "clickNonOrchestratorSelectFallback");
  const makeEl = ({ testId = "", text = "", attrs = {}, dataset = {}, children = [] } = {}) => {
    const attrMap = new Map(Object.entries(attrs));
    if (testId) attrMap.set("data-testid", testId);
    const el = {
      isConnected: true,
      textContent: text,
      dataset: { ...dataset },
      clicked: 0,
      getAttribute(k) {
        return attrMap.has(k) ? attrMap.get(k) : null;
      },
      closest() {
        return null;
      },
      querySelector(sel) {
        if (sel === '[data-testid="menu-item-check"]') {
          return children.find((c) => c.getAttribute("data-testid") === "menu-item-check") || null;
        }
        if (sel === '[data-testid="model-selector-orchestrator-model"]') {
          return children.find((c) => c.getAttribute("data-testid") === "model-selector-orchestrator-model") || null;
        }
        return null;
      },
      querySelectorAll() {
        return children;
      },
      click() {
        this.clicked += 1;
      },
    };
    return el;
  };

  // Case 1: Trigger text already overwritten to "MiniMax M4", no native item selected -> must still click Gemini.
  const nativeGemini = makeEl({ testId: "model-selector-item", text: "Gemini 3.1 Pro" });
  const orchRow = makeEl({ testId: "model-selector-orchestrator", text: "Orchestrator" });
  const popEl = makeEl({ children: [orchRow, nativeGemini] });
  const triggerOverwritten = makeEl({ testId: "model-selector-trigger", text: "MiniMax M4" });

  const runCase = (trigger, pop, scroll) => {
    const fn = vm.runInNewContext(`${fnSrc}; clickNonOrchestratorSelectFallback`, {
      document: {
        querySelector(sel) {
          if (sel === 'button[data-testid="model-selector-trigger"]') return trigger;
          if (sel === '[data-testid="model-selector-scroll-container"]') return scroll;
          return null;
        },
        querySelectorAll() {
          return [];
        },
      },
    });
    return fn(pop);
  };

  assert.equal(runCase(triggerOverwritten, popEl, popEl), true);
  assert.equal(nativeGemini.clicked, 1);

  // Case 2: Trigger is non-orchestrator AND a native non-orchestrator item is already selected -> no extra click.
  const selectedGemini = makeEl({
    testId: "model-selector-item",
    text: "Gemini 3.1 Pro",
    attrs: { "aria-selected": "true" },
  });
  const popSelected = makeEl({ children: [orchRow, selectedGemini] });
  const triggerDirect = makeEl({
    testId: "model-selector-trigger",
    text: "Gemini 3.1 Pro",
    attrs: { "data-model-label": "Gemini 3.1 Pro" },
  });
  assert.equal(runCase(triggerDirect, popSelected, popSelected), false);
  assert.equal(selectedGemini.clicked, 0);
});
