import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const LIVE_PATH = path.resolve("patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_PATH, "utf8");

function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `Could not find ${marker}`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  for (let i = braceStart; i < src.length; i += 1) {
    if (src[i] === "{") depth += 1;
    else if (src[i] === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

test("humanizeModelId preserves brand, acronym, and version casing", () => {
  const fnSrc = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const humanizeModelId = vm.runInNewContext(`(${fnSrc})`);

  assert.equal(humanizeModelId("opencode", "deepseek-v4.1-flash-free"), "DeepSeek V4.1 Flash Free");
  assert.equal(humanizeModelId("opencode", "nemotron-3.5-super-vl-free"), "Nemotron 3.5 Super VL Free");
  assert.equal(humanizeModelId("opencode", "mimo-v2.6-flash-free"), "MiMo V2.6 Flash Free");
  assert.equal(humanizeModelId("opencode", "glm-4.7-free"), "GLM 4.7 Free");
  assert.equal(humanizeModelId("opencode", "qwen-2.5-coder-32b-free"), "Qwen 2.5 Coder 32B Free");
  assert.equal(humanizeModelId("opencode", "llama-3.3-70b-free"), "Llama 3.3 70B Free");
  assert.equal(humanizeModelId("minimax", "minimax-m4"), "MiniMax M4");
  assert.equal(humanizeModelId("minimax", "MiniMax-M3.1-Flash"), "MiniMax M3.1 Flash");
  assert.equal(humanizeModelId("chatgpt", "gpt-5.1-codex"), "GPT-5.1 Codex");
  assert.equal(humanizeModelId("aistudio", "gemini-2.5-flash"), "Gemini 2.5 Flash");
  assert.equal(humanizeModelId("claude", "claude-opus-4-6"), "Claude Opus 4.6");
});

test("getProviderCatalog and getProviderModelLabel resolve OpenCode labels from allModels when catalog is empty", () => {
  const getCatSrc = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getLabelSrc = extractFunctionSource(LIVE_SRC, "getProviderModelLabel");
  const humanizeSrc = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const getProviderModelLabel = vm.runInNewContext(`(() => {
    ${getCatSrc}
    ${humanizeSrc}
    ${getLabelSrc}
    return getProviderModelLabel;
  })()`);

  const providersState = {
    opencode: {
      connected: false,
      freeModelsEnabled: true,
      enabledModels: [],
      catalog: [],
      models: [],
      allModels: [
        { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash 1214 Free" },
        { id: "nemotron-3.5-super-vl-free", name: "Nemotron 3.5 Super VL Free" },
      ],
    },
  };

  assert.equal(
    getProviderModelLabel("opencode", "deepseek-v4.1-flash-free", providersState),
    "DeepSeek V4.1 Flash 1214 Free"
  );
  assert.equal(
    getProviderModelLabel("opencode", "nemotron-3.5-super-vl-free", providersState),
    "Nemotron 3.5 Super VL Free"
  );
  assert.equal(
    getProviderModelLabel("opencode", "deepseek-v4.1-flash-free", { opencode: { allModels: [], catalog: [], models: [] } }),
    "DeepSeek V4.1 Flash Free"
  );
});

test("getPersonaBaseLabel resolves OpenCode labels from state.opencodeAllModels", () => {
  const fnSrc = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");
  const humanizeSrc = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const getPersonaBaseLabel = vm.runInNewContext(`(() => {
    ${humanizeSrc}
    const getProviderModelLabel = (pid, mId) => humanizeModelId(pid, mId);
    ${fnSrc}
    return getPersonaBaseLabel;
  })()`);

  const state = {
    opencodeAllModels: [
      { id: "deepseek-v4.1-flash-free", name: "DeepSeek V4.1 Flash 1214 Free" },
    ],
  };
  assert.equal(getPersonaBaseLabel(state, "opencode:deepseek-v4.1-flash-free"), "DeepSeek V4.1 Flash 1214 Free");
  assert.equal(getPersonaBaseLabel({}, "opencode:deepseek-v4.1-flash-free"), "DeepSeek V4.1 Flash Free");
});

test("onNativeModelOptionClick ignores clicks inside injected provider/kali/effort flyouts", () => {
  const match = LIVE_SRC.match(/const onNativeModelOptionClick = \(ev\) => \{[\s\S]*?\n  \};/);
  assert.ok(match, "onNativeModelOptionClick must exist");
  const body = match[0];
  for (const attr of [
    "[data-agy-provider-flyout]",
    "[data-agy-kali-flyout]",
    "[data-agy-kali-base-flyout]",
    "[data-agy-effort-flyout]",
  ]) {
    assert.ok(body.includes(attr), `onNativeModelOptionClick must ignore ${attr}`);
  }
});

test("activateRow resyncs trigger label on requestAnimationFrame after saving", () => {
  assert.match(
    LIVE_SRC,
    /const activateRow = async \(ev\) => \{[\s\S]*?await savePersonaConfigPatch\(patch\)\.catch\(\(\) => \{\}\);\s*syncComposerModelTriggerLabel\(\);\s*if \(typeof requestAnimationFrame === "function"\) \{\s*requestAnimationFrame\(\(\) => syncComposerModelTriggerLabel\(\)\);\s*\}/
  );
});
