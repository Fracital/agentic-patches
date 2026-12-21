import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function extractFunctionSource(src, name) {
  const marker = `function ${name}(`;
  const start = src.indexOf(marker);
  assert.ok(start >= 0, `Could not find ${marker} in live.js`);
  const braceStart = src.indexOf("{", start);
  let depth = 0;
  let inSingle = false;
  let inDouble = false;
  let inTemplate = false;
  let escaped = false;
  for (let i = braceStart; i < src.length; i += 1) {
    const ch = src[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\") {
      escaped = true;
      continue;
    }
    if (inSingle) {
      if (ch === "'") inSingle = false;
      continue;
    }
    if (inDouble) {
      if (ch === '"') inDouble = false;
      continue;
    }
    if (inTemplate) {
      if (ch === "`") inTemplate = false;
      continue;
    }
    if (ch === "'") {
      inSingle = true;
      continue;
    }
    if (ch === '"') {
      inDouble = true;
      continue;
    }
    if (ch === "`") {
      inTemplate = true;
      continue;
    }
    if (ch === "{") depth += 1;
    else if (ch === "}") {
      depth -= 1;
      if (depth === 0) return src.slice(start, i + 1);
    }
  }
  throw new Error(`Unclosed function ${name}`);
}

function createLogoHarness() {
  const logoStart = LIVE_SRC.indexOf("  const MINIMAX_LOGO_SVG =");
  const logoEnd = LIVE_SRC.indexOf("  let logoSvgSeq = 0;", logoStart);
  assert.ok(logoStart >= 0 && logoEnd > logoStart, "Could not locate logo definitions block in live.js");

  const block = LIVE_SRC.slice(logoStart, logoEnd);
  const humanizeFn = extractFunctionSource(LIVE_SRC, "humanizeModelId");
  const getCatFn = extractFunctionSource(LIVE_SRC, "getProviderCatalog");
  const getProvLabelFn = extractFunctionSource(LIVE_SRC, "getProviderModelLabel");
  const baseLabelFn = extractFunctionSource(LIVE_SRC, "getPersonaBaseLabel");
  const isAdaptiveFn = extractFunctionSource(LIVE_SRC, "isMinimaxAdaptiveOnlyModel");
  const provThinkFn = extractFunctionSource(LIVE_SRC, "getProviderModelThinkingLevels");
  const availThinkFn = extractFunctionSource(LIVE_SRC, "getAvailableThinkingLevels");
  const activeThinkFn = extractFunctionSource(LIVE_SRC, "getActiveThinkingLevel");
  const resolveFn = extractFunctionSource(LIVE_SRC, "resolvePersonaDisplayInfo");
  const claudeTierFn = extractFunctionSource(LIVE_SRC, "formatClaudeTierLabel");

  const ctx = vm.createContext({});
  return vm.runInContext(
    `(() => {
      let cachedProvidersState = null;
      const THINKING_LEVEL_LABELS = { off: "Off", light: "Light", low: "Low", standard: "Standard", medium: "Medium", extended: "Extended", high: "High", heavy: "Heavy", max: "Max" };
      const THINKING_LEVEL_ORDER = ["off", "light", "low", "standard", "medium", "extended", "high", "heavy", "max"];
      ${block}
      ${humanizeFn}
      ${getCatFn}
      ${getProvLabelFn}
      ${baseLabelFn}
      ${isAdaptiveFn}
      ${provThinkFn}
      ${availThinkFn}
      ${activeThinkFn}
      ${resolveFn}
      ${claudeTierFn}
      return {
        MINIMAX_LOGO_SVG,
        MINIMAX_LOGO_DATA_URI,
        KALI_LOGO_SVG,
        KALI_LOGO_DATA_URI,
        CLAUDE_LOGO_SVG,
        CLAUDE_LOGO_DATA_URI,
        AISTUDIO_LOGO_SVG,
        AISTUDIO_LOGO_DATA_URI,
        GEMINI_LOGO_SVG,
        GEMINI_LOGO_DATA_URI,
        OPENAI_LOGO_SVG,
        OPENAI_LOGO_DATA_URI,
        OPENCODE_LOGO_SVG,
        OPENCODE_LOGO_DATA_URI,
        DEEPSEEK_LOGO_SVG,
        DEEPSEEK_LOGO_DATA_URI,
        QWEN_LOGO_SVG,
        QWEN_LOGO_DATA_URI,
        GLM_LOGO_SVG,
        GLM_LOGO_DATA_URI,
        MISTRAL_LOGO_SVG,
        MISTRAL_LOGO_DATA_URI,
        resolveModelFamily,
        getFamilyLogoAssets,
        pickModelLogoSvg,
        resolvePersonaDisplayInfo,
      };
    })()`,
    ctx
  );
}

test("all model families have distinct, explicit-color SVG data URIs", () => {
  const api = createLogoHarness();
  assert.ok(api.KALI_LOGO_DATA_URI.startsWith("data:image/webp;base64,"), "Kali must keep webp syringe icon");

  const svgLogos = [
    ["minimax", api.MINIMAX_LOGO_SVG, api.MINIMAX_LOGO_DATA_URI],
    ["claude", api.CLAUDE_LOGO_SVG, api.CLAUDE_LOGO_DATA_URI],
    ["gemini", api.GEMINI_LOGO_SVG, api.GEMINI_LOGO_DATA_URI],
    ["chatgpt", api.OPENAI_LOGO_SVG, api.OPENAI_LOGO_DATA_URI],
    ["opencode", api.OPENCODE_LOGO_SVG, api.OPENCODE_LOGO_DATA_URI],
    ["deepseek", api.DEEPSEEK_LOGO_SVG, api.DEEPSEEK_LOGO_DATA_URI],
    ["qwen", api.QWEN_LOGO_SVG, api.QWEN_LOGO_DATA_URI],
    ["glm", api.GLM_LOGO_SVG, api.GLM_LOGO_DATA_URI],
    ["mistral", api.MISTRAL_LOGO_SVG, api.MISTRAL_LOGO_DATA_URI],
  ];

  const seenUris = new Set([api.KALI_LOGO_DATA_URI]);
  for (const [name, svg, uri] of svgLogos) {
    assert.ok(uri.startsWith("data:image/svg+xml;charset=utf-8,"), `${name} must use SVG data URI`);
    assert.ok(!seenUris.has(uri), `${name} icon URI must be distinct`);
    seenUris.add(uri);
    assert.doesNotMatch(svg, /fill="currentColor"|stroke="currentColor"/, `${name} SVG must use explicit color so img data URIs do not render black`);
  }
});

test("resolveModelFamily and pickModelLogoSvg map Kali, DeepSeek, MiniMax, Gemini, Claude, ChatGPT, OpenCode, Qwen, GLM, and Mistral", () => {
  const api = createLogoHarness();
  const cases = [
    ["", "kali-neon", "kali", api.KALI_LOGO_SVG],
    ["", "kali-helium", "kali", api.KALI_LOGO_SVG],
    ["", "kali-epsilon", "kali", api.KALI_LOGO_SVG],
    ["minimax", "DeepSeek-Flash", "deepseek", api.DEEPSEEK_LOGO_SVG],
    ["opencode", "deepseek-r1", "deepseek", api.DEEPSEEK_LOGO_SVG],
    ["minimax", "MiniMax-M4", "minimax", api.MINIMAX_LOGO_SVG],
    ["minimax", "MiniMax-M3.1-Flash", "minimax", api.MINIMAX_LOGO_SVG],
    ["", "gemini-3-neon-medium", "gemini", api.GEMINI_LOGO_SVG],
    ["", "helium", "gemini", api.GEMINI_LOGO_SVG],
    ["", "carbon", "gemini", api.GEMINI_LOGO_SVG],
    ["", "hydrogen", "gemini", api.GEMINI_LOGO_SVG],
    ["aistudio", "gemini-2.5-pro", "gemini", api.GEMINI_LOGO_SVG],
    ["claude", "claude-sonnet-4-6", "claude", api.CLAUDE_LOGO_SVG],
    ["", "opus-4-6", "claude", api.CLAUDE_LOGO_SVG],
    ["", "haiku", "claude", api.CLAUDE_LOGO_SVG],
    ["chatgpt", "gpt-6.3-astra", "chatgpt", api.OPENAI_LOGO_SVG],
    ["", "o3-mini", "chatgpt", api.OPENAI_LOGO_SVG],
    ["", "codex", "chatgpt", api.OPENAI_LOGO_SVG],
    ["opencode", "qwen3-coder", "qwen", api.QWEN_LOGO_SVG],
    ["opencode", "glm-4.6", "glm", api.GLM_LOGO_SVG],
    ["opencode", "mistral-large", "mistral", api.MISTRAL_LOGO_SVG],
    ["opencode", "custom-unknown-model", "opencode", api.OPENCODE_LOGO_SVG],
  ];

  for (const [providerId, modelId, expectedFamily, expectedSvg] of cases) {
    assert.equal(
      api.resolveModelFamily(providerId, modelId),
      expectedFamily,
      `family mismatch for ${providerId}:${modelId}`
    );
    assert.equal(
      api.pickModelLogoSvg(providerId, modelId, "fallback"),
      expectedSvg,
      `logo SVG mismatch for ${providerId}:${modelId}`
    );
  }
});

test("resolvePersonaDisplayInfo returns matching family icon across raw, persona, provider, and bare IDs", () => {
  const api = createLogoHarness();
  const state = {
    thinkingLevel: "high",
    personas: [
      { id: "kali-neon", name: "Kali Neon", levels: ["low", "medium", "high"] },
    ],
  };

  assert.equal(api.resolvePersonaDisplayInfo(state, "kali-neon@minimax:DeepSeek-Flash").logoDataUri, api.KALI_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@minimax:DeepSeek-Flash").logoDataUri, api.DEEPSEEK_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@minimax:DeepSeek-Flash").kind, "deepseek");
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@minimax:MiniMax-M4").logoDataUri, api.MINIMAX_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@aistudio:gemini-2.5-pro").logoDataUri, api.GEMINI_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@claude:claude-sonnet-4-6").logoDataUri, api.CLAUDE_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@chatgpt:gpt-6.3-astra").logoDataUri, api.OPENAI_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@opencode:qwen3-coder").logoDataUri, api.QWEN_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "raw@opencode:glm-4.6").logoDataUri, api.GLM_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "gemini-3-neon-medium").logoDataUri, api.GEMINI_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "DeepSeek-Flash").logoDataUri, api.DEEPSEEK_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "claude-sonnet-4-6").logoDataUri, api.CLAUDE_LOGO_DATA_URI);
  assert.equal(api.resolvePersonaDisplayInfo(state, "gpt-6.3-astra").logoDataUri, api.OPENAI_LOGO_DATA_URI);
});

test("savePersonaConfigPatch optimistically merges personaBaseModels, updates open dropdown and trigger synchronously, and rolls back on failure", async () => {
  const saveFnSrc = extractFunctionSource(LIVE_SRC, "savePersonaConfigPatch");
  let resolveFetch;
  let rejectFetch;
  let fetchMode = "pending";
  const events = [];

  const ctx = vm.createContext({
    Object,
    String,
    Number,
    Array,
    Date,
    Promise,
    window: {},
    latestConfig: null,
    personaMutationSeq: 0,
    personaStateCacheByConv: new Map(),
    lastActiveConversationId: "conv-1",
    cachedPersonaState: {
      conversationId: "conv-1",
      activeVariantId: "kali-neon@minimax:MiniMax-M4",
      thinkingLevel: "high",
      personaBaseModels: { "kali-neon": "minimax:MiniMax-M4" },
    },
    getActiveConversationId: () => "conv-1",
    setCachedPersonaStateForConv: (convId, st) => {
      events.push({ type: "cache", convId, base: st.personaBaseModels?.["kali-neon"], active: st.activeVariantId });
    },
    syncComposerModelTriggerLabel: () => {
      events.push({ type: "trigger", base: ctx.cachedPersonaState.personaBaseModels?.["kali-neon"], active: ctx.cachedPersonaState.activeVariantId });
    },
    enhanceOpenModelDropdown: (forceRefresh) => {
      events.push({ type: "dropdown", forceRefresh, base: ctx.cachedPersonaState.personaBaseModels?.["kali-neon"], active: ctx.cachedPersonaState.activeVariantId });
    },
    overlayHostPersonaConfig: (st) => st,
    orchestratorModelRolesPatch: { syncSwarmPersonaCustomModels: async () => {} },
    personaApiFetch: () =>
      new Promise((res, rej) => {
        if (fetchMode === "reject") {
          rejectFetch = rej;
        } else {
          resolveFetch = res;
        }
      }),
  });

  const savePersonaConfigPatch = vm.runInContext(`(async ${saveFnSrc})`, ctx);

  // Trigger Kali sub-model change while backend request is still in flight.
  const pending = savePersonaConfigPatch({
    personaBaseModels: { "kali-neon": "minimax:DeepSeek-Flash" },
    activeVariantId: "kali-neon@minimax:DeepSeek-Flash",
  });

  assert.equal(ctx.cachedPersonaState.personaBaseModels["kali-neon"], "minimax:DeepSeek-Flash");
  assert.equal(ctx.cachedPersonaState.activeVariantId, "kali-neon@minimax:DeepSeek-Flash");
  assert.ok(events.some((e) => e.type === "trigger" && e.base === "minimax:DeepSeek-Flash"));
  assert.ok(events.some((e) => e.type === "dropdown" && e.forceRefresh === true && e.base === "minimax:DeepSeek-Flash"));

  resolveFetch({
    conversationId: "conv-1",
    activeVariantId: "kali-neon@minimax:DeepSeek-Flash",
    thinkingLevel: "high",
    personaBaseModels: { "kali-neon": "minimax:DeepSeek-Flash" },
  });
  await pending;

  // Verify rollback if backend rejects the next update.
  events.length = 0;
  fetchMode = "reject";
  const failed = savePersonaConfigPatch({
    personaBaseModels: { "kali-neon": "claude:claude-sonnet-4-6" },
    activeVariantId: "kali-neon@claude:claude-sonnet-4-6",
  });
  assert.equal(ctx.cachedPersonaState.personaBaseModels["kali-neon"], "claude:claude-sonnet-4-6");
  rejectFetch(new Error("boom"));
  await assert.rejects(failed, /boom/);
  assert.equal(ctx.cachedPersonaState.personaBaseModels["kali-neon"], "minimax:DeepSeek-Flash");
  assert.equal(ctx.cachedPersonaState.activeVariantId, "kali-neon@minimax:DeepSeek-Flash");
  assert.ok(events.some((e) => e.type === "dropdown" && e.forceRefresh === true && e.base === "minimax:DeepSeek-Flash"));
});

test("live.css defines crisp object-fit sizing, left ordering, and margin for Orchestrator family icons", () => {
  assert.match(LIVE_CSS, /img\[data-testid="model-selector-icon"\]\[data-agy-model-logo\]/);
  assert.match(LIVE_CSS, /img\[data-agy-orch-family-icon="1"\]/);
  assert.match(LIVE_CSS, /margin-right:\s*4px/);
  assert.match(LIVE_CSS, /order:\s*-1/);
  assert.match(LIVE_CSS, /\[data-agy-orch-label-host="1"\] > span:not\(\[data-agy-hidden-for-persona="1"\]\)/);
  assert.match(LIVE_CSS, /\.agy-native-picker-model-icon\s*\{[\s\S]*?margin-right:\s*4px;/);
  assert.doesNotMatch(LIVE_CSS, /margin-left:\s*3px;/);
  assert.match(LIVE_CSS, /\[data-agy-orch-label-host="1"\][\s\S]*?margin-left:\s*0;/);
  assert.match(LIVE_CSS, /\.agy-glm-logo\s*\{/);
  assert.match(LIVE_CSS, /\.agy-opencode-logo\s*\{/);
  assert.match(LIVE_CSS, /object-fit:\s*contain/);
});

test("live.css keeps Hot Pink and glass-mode dropdown menus solid opaque and prevents model row truncation", () => {
  assert.match(
    LIVE_CSS,
    /html\.agy-custom-theme-active\.agy-bg-active\.agy-bg-glass\[data-agy-theme\] \[role="menu"\]/
  );
  assert.match(
    LIVE_CSS,
    /html\.agy-custom-theme-active\.agy-bg-active\.agy-bg-glass\[data-agy-theme\] \[role="listbox"\]/
  );
  assert.doesNotMatch(
    LIVE_CSS,
    /html\.agy-bg-active\.agy-bg-glass \[role="menu"\][\s\S]{0,400}94%,\s*transparent/
  );
  assert.match(
    LIVE_CSS,
    /\[role="menu"\]:has\(\[data-testid="model-selector-scroll-container"\]\)/
  );
  assert.match(LIVE_CSS, /min-width:\s*min\(320px,\s*calc\(100vw - 24px\)\)/);
  assert.match(LIVE_CSS, /\[data-agy-effort-inline-label="1"\]/);
  assert.match(LIVE_CSS, /\[data-agy-new-badge="1"\][\s\S]*?font-size:\s*10px;/);
});

test("buildSystemPromptsCard mounts only in Models and Usage panel, not in Mods panel", () => {
  const calls = LIVE_SRC.match(/(?<!function\s)buildSystemPromptsCard\(\)/g) || [];
  assert.equal(calls.length, 1, "buildSystemPromptsCard() should have exactly one call site");

  const modelsPanelSrc = extractFunctionSource(LIVE_SRC, "syncModelsPersonaPanel");
  assert.match(
    modelsPanelSrc,
    /panel\.appendChild\(buildSystemPromptsCard\(\)\);/,
    "syncModelsPersonaPanel must mount buildSystemPromptsCard()"
  );

  const modsPanelStart = LIVE_SRC.indexOf("    wrap.appendChild(listCard);");
  assert.ok(modsPanelStart >= 0, "Could not locate Mods panel listCard append");
  const modsPanelTail = LIVE_SRC.slice(modsPanelStart, modsPanelStart + 120);
  assert.doesNotMatch(
    modsPanelTail,
    /buildSystemPromptsCard/,
    "Mods panel must not mount buildSystemPromptsCard()"
  );
  assert.doesNotMatch(
    modsPanelTail,
    /data-agy-sysprompt-card/,
    "Mods panel must not render [data-agy-sysprompt-card='1']"
  );
});

test("syncFallbackSvgIcon places Orchestrator family icon to the left of label text with margin-right", () => {
  const syncFnSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");
  assert.match(
    syncFnSrc,
    /placeOrchIconBeforeLabel\(/,
    "syncFallbackSvgIcon must place the injected icon before the label anchor"
  );
  assert.match(
    syncFnSrc,
    /\[data-agy-orch-label-host="1"\]/,
    "findOrchLabelAnchor must reuse an existing [data-agy-orch-label-host='1'] across DOM passes"
  );
  assert.match(
    syncFnSrc,
    /data-agy-orch-family-icon/,
    "findOrchLabelAnchor must ignore injected icon children when matching label elements"
  );
  assert.match(
    syncFnSrc,
    /margin-right:4px;/,
    "syncFallbackSvgIcon must set inline margin-right:4px on newly injected icon"
  );
  assert.match(
    syncFnSrc,
    /marginRight\s*=\s*"4px"/,
    "syncFallbackSvgIcon must preserve marginRight: 4px when updating an existing icon"
  );
  assert.match(
    syncFnSrc,
    /compareDocumentPosition\(labelEl\)\s*&\s*2/,
    "placeOrchIconBeforeLabel must re-anchor before labelEl when candidateSvg precedes or follows labelEl"
  );
});

test("syncComposerModelTriggerLabel resolves native Gemini/Claude icon when activeVariantId is empty in Orchestrator", () => {
  const api = createLogoHarness();
  assert.equal(api.resolveModelFamily("", "Gemini Neon Medium"), "gemini");
  assert.equal(api.resolveModelFamily("", "Neon Medium"), "gemini");
  assert.equal(api.resolveModelFamily("", "Gemini Helium"), "gemini");
  assert.equal(api.resolveModelFamily("", "Claude Sonnet"), "claude");

  const syncFnSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");
  assert.match(
    syncFnSrc,
    /const resolveNativeOrchIconInfo =/,
    "syncComposerModelTriggerLabel must define resolveNativeOrchIconInfo for native Orchestrator models"
  );
  assert.match(
    syncFnSrc,
    /const nativeOrchIconInfo = isNativeOrchestrator/,
    "syncComposerModelTriggerLabel must resolve native Orchestrator icon when activeInfo is null"
  );
  assert.match(
    syncFnSrc,
    /findNativeFamilyIconSrc\(/,
    "resolveNativeOrchIconInfo must prefer native Gemini img[data-testid='model-selector-icon'] src from the DOM"
  );
});

test("GEMINI_LOGO_SVG and GEMINI_LOGO_DATA_URI use the 4-color Google Gemini palette", () => {
  const api = createLogoHarness();
  for (const hex of ["#EA4335", "#FBBC04", "#34A853", "#4285F4"]) {
    assert.ok(
      api.GEMINI_LOGO_SVG.includes(hex),
      `GEMINI_LOGO_SVG must include ${hex}`
    );
    assert.ok(
      decodeURIComponent(api.GEMINI_LOGO_DATA_URI).includes(hex),
      `GEMINI_LOGO_DATA_URI must include ${hex}`
    );
  }
  assert.notEqual(
    api.GEMINI_LOGO_DATA_URI,
    api.AISTUDIO_LOGO_DATA_URI,
    "GEMINI_LOGO_DATA_URI must not fall back to the 2-stop AISTUDIO blue/purple gradient"
  );
});

test("Orchestrator row hides leftover icon-only wrapper and aligns flush with no indent gap", () => {
  const syncFnSrc = extractFunctionSource(LIVE_SRC, "syncComposerModelTriggerLabel");
  assert.match(
    syncFnSrc,
    /hideOrigIconWrappers\(/,
    "syncFallbackSvgIcon must hide empty wrapper elements around the hidden native SVG"
  );
  assert.match(
    syncFnSrc,
    /restoreOrigIconWrappers\(/,
    "syncFallbackSvgIcon must restore hidden icon-only wrappers when reverting to native icons"
  );
  assert.match(
    syncFnSrc,
    /margin-left:0;/,
    "syncFallbackSvgIcon must set inline margin-left:0 on newly injected icon"
  );
  assert.match(
    syncFnSrc,
    /marginLeft\s*=\s*"0"/,
    "syncFallbackSvgIcon must preserve marginLeft: 0 when updating an existing icon"
  );
  assert.match(
    LIVE_CSS,
    /\[data-agy-hidden-orig-icon-wrapper="1"\]\s*\{\s*display:\s*none\s*!important;/,
    "live.css must force-hide leftover empty icon wrappers"
  );
  assert.match(
    LIVE_CSS,
    /\[data-agy-orch-label-host="1"\][\s\S]*?margin-left:\s*0;[\s\S]*?padding-left:\s*0;/,
    "live.css must zero left margin and padding on [data-agy-orch-label-host='1']"
  );
  assert.match(
    LIVE_CSS,
    /\[data-testid="model-selector-orchestrator"\]\s+span\[data-icon\]\[aria-hidden="true"\]:empty\s*\{\s*display:\s*none\s*!important;/,
    "live.css must hide the empty native n2(reserveSlot: true) span[data-icon] spacer on model-selector-orchestrator"
  );
  assert.match(
    LIVE_SRC,
    /const buildOptionRow\s*=[\s\S]*?row\.className\s*=\s*`[^`]*\bpr-2\b[^`]*\bpl-1\.5\b[^`]*\bgap-1\.5\b/,
    "live.js buildOptionRow must use native Tailwind pr-2, pl-1.5, and gap-1.5 classes"
  );
  assert.doesNotMatch(
    LIVE_CSS,
    /\[data-testid="model-selector-effort-group-row"\][\s\S]*?\[data-testid="model-selector-item"\][\s\S]*?padding-left:\s*6px\s*!important;/,
    "live.css must not force !important 6px left padding across orchestrator, effort-group-row, and item rows"
  );
  assert.match(
    LIVE_CSS,
    /\[data-testid="model-selector-trigger"\]\s*\{\s*padding-right:\s*4px\s*!important;/,
    "live.css must match native 4px right padding on [data-testid='model-selector-trigger']"
  );
});
