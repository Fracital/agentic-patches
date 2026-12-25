import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const LIVE_PATH = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_PATH, "utf8");

test("clickOrchestratorSelectFallback prefers submenu picker rows over submenu trigger", () => {
  const fnMatch = LIVE_SRC.match(/function clickOrchestratorSelectFallback\(popEl\)\s*\{[\s\S]*?\n  \}/);
  assert.ok(fnMatch, "clickOrchestratorSelectFallback must exist");
  const body = fnMatch[0];
  const defaultIdx = body.indexOf('data-testid="orchestrator-picker-default"');
  const rowIdx = body.indexOf('data-testid="orchestrator-picker-row"');
  const triggerIdx = body.indexOf('data-testid="model-selector-orchestrator"');
  assert.ok(defaultIdx > 0 && rowIdx > 0 && triggerIdx > 0);
  assert.ok(defaultIdx < rowIdx, "orchestrator-picker-default must come before orchestrator-picker-row");
  assert.ok(rowIdx < triggerIdx, "orchestrator-picker-row must come before model-selector-orchestrator");
});

test("syncComposerModelTriggerLabel keeps Orchestrator pinned when attrLabel lags behind", () => {
  assert.match(
    LIVE_SRC,
    /const curIsOwnInjected =[\s\S]*?curText === `Orchestrator \$\{activeInfo\.label\}`/,
    "curIsOwnInjected must recognize injected Orchestrator labels"
  );
  assert.match(
    LIVE_SRC,
    /const isOrchestrator =\s*\/\^orchestrator\\b\/i\.test\(attrLabel\) \|\|\s*\/\^orchestrator\\b\/i\.test\(origText\) \|\|\s*hasOrchSubNode \|\|\s*modelBtn\.dataset\?\.agyOrchPinned === "1";/,
    "isOrchestrator must check attrLabel, origText, orchestrator sub-node, and agyOrchPinned independently"
  );
  assert.match(
    LIVE_SRC,
    /if \(!isNativeOrchestrator && modelBtn\.dataset\?\.agyOrchPinned\) \{\s*delete modelBtn\.dataset\.agyOrchPinned;\s*\}/,
    "clearing persona on a non-orchestrator trigger must clear agyOrchPinned"
  );
});

test("orchestrator submenu selection pins Orchestrator and triggers fallback before awaiting save", () => {
  assert.match(
    LIVE_SRC,
    /const selectLevel = async \(ev\) => \{[\s\S]*?suppressNativePersonaClearUntil = Date\.now\(\) \+ 1200;[\s\S]*?setTriggerOrchPinned\(true\);[\s\S]*?clickOrchestratorSelectFallback\(rootPop\);[\s\S]*?await savePersonaConfigPatch\(/,
    "selectLevel must suppress clear, pin Orchestrator, and click fallback before await"
  );
  assert.match(
    LIVE_SRC,
    /const activateRow = async \(ev\) => \{[\s\S]*?suppressNativePersonaClearUntil = Date\.now\(\) \+ 1200;[\s\S]*?setTriggerOrchPinned\(true\);[\s\S]*?clickOrchestratorSelectFallback\(rootPop\);[\s\S]*?await savePersonaConfigPatch\(/,
    "activateRow must suppress clear, pin Orchestrator, and click fallback before await"
  );
  assert.match(
    LIVE_SRC,
    /const lvl = getActiveThinkingLevel\(cachedPersonaState, clickTargetId, scope\);\s*suppressNativePersonaClearUntil = Date\.now\(\) \+ 1200;\s*if \(isOrchestratorSubmenu\) \{\s*setTriggerOrchPinned\(true\);[\s\S]*?clickOrchestratorSelectFallback\(pop\);\s*\} else \{\s*setTriggerOrchPinned\(false\);\s*clickNonOrchestratorSelectFallback\(pop\);\s*\}\s*closeAllModelFlyouts\(\);\s*await savePersonaConfigPatch\(/,
    "provider family row click must suppress clear, pin Orchestrator, and click fallback before await"
  );
});

test("enhanceOpenModelDropdown honors agyOrchPinned and onNativeModelOptionClick clears it", () => {
  assert.match(
    LIVE_SRC,
    /const isOrchestratorSelected =[\s\S]*?triggerBtnEl\?\.dataset\?\.agyOrchPinned === "1"/,
    "isOrchestratorSelected must honor agyOrchPinned"
  );
  assert.match(
    LIVE_SRC,
    /if \(matched\.getAttribute\?\.\("data-testid"\) === "model-selector-orchestrator"\) return;[\s\S]*?setTriggerOrchPinned\(false\);/,
    "clicking a non-orchestrator native option must clear agyOrchPinned"
  );
});
