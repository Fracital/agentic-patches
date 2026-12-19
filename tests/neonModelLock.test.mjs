import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  isNeonLockAllowedModel,
  applyDefaultNeonMediumToAvailableModels,
  applyNeonModelLockToAvailableModels,
  rewriteLockedGenerateBody,
  parseExplicitPersonaSpec,
  extractRequestThinkingLevel,
} = require("../patches/antigravity/accountProxy.js");
const {
  reconcileAnthropicToolBlocks,
  trimMessagesToContextBudget,
  estimatePayloadTokens,
} = require("../patches/antigravity/toolCompat.js");

const GENERATE_URL = "/v1internal:generateContent";
const STREAM_GENERATE_URL = "/v1internal:streamGenerateContent";

function runRewrite(url, payload) {
  const input = Buffer.from(JSON.stringify(payload), "utf8");
  const out = rewriteLockedGenerateBody(url, input);
  return JSON.parse(out.toString("utf8"));
}

test("isNeonLockAllowedModel accepts allowed models and orchestrators", () => {
  const allowed = [
    ["gemini-4-neon-medium", null],
    ["gemini-4-neon-low", null],
    ["orchestrator-neon-medium", null],
    ["orchestrator", null],
    ["gemini-pro-orchestrator-neon", { displayName: "Orchestrator (Neon)" }],
    // Non-Helium orchestrators are intentionally allowed by isOrchestratorModelEntry
    // so Orchestrator stays visible under the neon lock (even with Carbon/Pro in id or label).
    ["gemini-pro-orchestrator", { displayName: "Orchestrator (Carbon)" }],
    ["orchestrator-gemini-carbon", null],
    ["gemini-flash-worker-agy", null],
    ["gemini-helium-medium", { displayName: "Gemini Helium (Medium)" }],
    ["gemini-helium-low", { displayName: "Gemini Helium (Low)" }],
    ["gemini-4-hydrogen-medium", { displayName: "Gemini Hydrogen (Medium)" }],
    ["gemini-4-hydrogen-low", { displayName: "Gemini Hydrogen (Low)" }],
    ["gemini-3-flash", null],
    ["gemini-3-flash-lite", null],
    ["claude-sonnet-4.5-medium", null],
    ["claude-sonnet-4.5-low", null],
  ];
  for (const [id, entry] of allowed) {
    assert.equal(isNeonLockAllowedModel(id, entry), true, `expected allowed: ${id}`);
  }
});

test("isNeonLockAllowedModel blocks higher-tier models, helium orchestrators, high thinking, and minimal/none/off", () => {
  const blocked = [
    ["gemini-4-carbon", null],
    ["gemini-4-carbon-medium", null],
    // Redundant Helium Orchestrator entries are intentionally hidden by NEON_LOCK_HELIUM_ORCHESTRATOR_RE.
    ["gemini-flash-worker-agy", { displayName: "Gemini Helium (Orchestrator)" }],
    ["gemini-helium-orchestrator", { displayName: "Gemini Helium (Orchestrator)" }],
    ["gemini-4-neon-high", null],
    ["gemini-4-neon-xhigh", null],
    ["gemini-4-neon-minimal", null],
    ["gemini-4-neon-none", null],
    ["gemini-4-neon-off", null],
    ["gemini-helium-high", null],
    ["gemini-4-hydrogen-high", null],
    ["gemini-3-pro", null],
    ["claude-opus-4", null],
    ["claude-sonnet-4.5-high", null],
    ["custom-model", { displayName: "Gemini Neon (High)" }],
    ["custom-model-min", { displayName: "Gemini Neon (Minimal)" }],
    ["custom-model-none", { displayName: "Gemini Neon None" }],
    ["custom-model-off", { displayName: "Gemini Neon (Off)" }],
    ["custom-label", { label: "Gemini 4 Neon Deep" }],
    ["", null],
  ];
  for (const [id, entry] of blocked) {
    assert.equal(isNeonLockAllowedModel(id, entry), false, `expected blocked: ${id} ${JSON.stringify(entry)}`);
  }
});

test("applyNeonModelLockToAvailableModels keeps only low/medium thinking, forces defaults, sets isRecommended, and copies orchestrator icons", () => {
  const originalOverrideConfig = { modelId: "gemini-4-carbon", temperature: 0.2 };
  const payload = {
    defaultAgentModelId: "gemini-4-carbon",
    defaultModelId: "claude-opus-4",
    defaultAgentModelOverride: "gemini-3-pro",
    defaultOverrideModelConfig: originalOverrideConfig,
    models: {
      "gemini-4-carbon": { displayName: "Gemini 4 Carbon", isRecommended: true },
      "orchestrator-gemini-hydrogen": { displayName: "Orchestrator Hydrogen" },
      "gemini-4-neon-high": { displayName: "Gemini 4 Neon High" },
      "gemini-helium-high": { displayName: "Gemini Helium (High)", model: "MODEL_PLACEHOLDER_M556" },
      "gemini-4-neon-minimal": { displayName: "Gemini 4 Neon Minimal" },
      "gemini-4-neon-none": { displayName: "Gemini 4 Neon None" },
      "gemini-4-neon-off": { displayName: "Gemini 4 Neon Off" },
      "gemini-3-pro": { displayName: "Gemini 3 Pro" },
      "claude-opus-4": { displayName: "Claude Opus 4" },
      "claude-sonnet-4.5-high": { displayName: "Claude Sonnet 4.5 High" },
      "custom-model": { displayName: "Gemini Neon (High)" },
      "orchestrator-neon-medium": {
        displayName: "Orchestrator Neon Medium",
        isRecommended: true,
        supportedThinkingLevels: ["low", "medium", "minimal", "none", "off", "high"],
      },
      "gemini-4-neon-medium": {
        displayName: "Gemini 4 Neon Medium",
        isRecommended: false,
        modelProvider: "MODEL_PROVIDER_GOOGLE",
        provider: "google",
        icon: "gemini-spark",
        iconName: "gemini",
        logoUrl: "https://example.invalid/gemini.svg",
        modelIcon: "sparkle",
        supportedThinkingLevels: ["low", "medium", "minimal", "none", "off", "high", "xhigh", "max"],
        thinkingEfforts: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "minimal", label: "Minimal" },
          { id: "none", label: "None" },
          { id: "off", label: "Off" },
          { id: "high", label: "High" },
          { level: "max", name: "Max" },
          { thinkingSuffix: "low", label: "Off" },
        ],
      },
      "gemini-4-neon-low": {
        displayName: "Gemini 4 Neon Low",
        isRecommended: true,
        supportedThinkingLevels: ["high", "xhigh", "minimal", "none", "off"],
      },
      "gemini-3-flash": { displayName: "Gemini 3 Flash", isRecommended: true },
      "claude-sonnet-4.5-medium": { displayName: "Claude Sonnet 4.5 Medium", isRecommended: true },
      "proactive-observer": { displayName: "Proactive Observer" },
    },
    agentModelSorts: [
      {
        name: "default",
        groups: [
          {
            name: "all",
            modelIds: [
              "claude-sonnet-4.5-medium",
              "gemini-3-flash",
              "gemini-4-carbon",
              "gemini-4-neon-low",
              "orchestrator-neon-medium",
              "gemini-4-neon-medium",
              "gemini-4-neon-high",
            ],
          },
        ],
      },
    ],
    groupedModels: {
      "gemini-4-carbon": { displayName: "Gemini 4 Carbon" },
      "gemini-4-neon-medium": {
        displayName: "Gemini 4 Neon Medium",
        supportedThinkingLevels: [
          { thinkingSuffix: "low", label: "Low" },
          { thinkingSuffix: "medium", label: "Medium" },
          { thinkingSuffix: "minimal", label: "Minimal" },
          { thinkingSuffix: "none", label: "None" },
          { thinkingSuffix: "off", label: "Off" },
          { thinkingSuffix: "high", label: "High" },
          { thinkingSuffix: "xhigh", label: "Extra High" },
        ],
      },
      "orchestrator-neon-medium": {
        displayName: "Orchestrator Neon Medium",
        iconName: "custom-orch-icon",
        thinkingEfforts: ["medium", "minimal", "none", "off", "max", "deep", "low"],
      },
    },
  };

  const out = applyNeonModelLockToAvailableModels(payload);

  assert.equal(out.defaultAgentModelId, "gemini-4-neon-medium");
  assert.equal(out.defaultModelId, "gemini-4-neon-medium");
  assert.equal(out.defaultAgentModelOverride, "gemini-4-neon-medium");
  assert.equal(out.defaultOverrideModelConfig.modelId, "gemini-4-neon-medium");
  assert.equal(out.defaultOverrideModelConfig.temperature, 0.2);
  assert.equal(originalOverrideConfig.modelId, "gemini-4-carbon");

  const allowedIds = [
    "claude-sonnet-4.5-medium",
    "gemini-3-flash",
    "gemini-4-neon-low",
    "gemini-4-neon-medium",
    "orchestrator-gemini-hydrogen",
    "orchestrator-neon-medium",
    "proactive-observer",
  ];
  const blockedIds = [
    "claude-opus-4",
    "claude-sonnet-4.5-high",
    "custom-model",
    "gemini-3-pro",
    "gemini-4-carbon",
    "gemini-4-neon-high",
    "gemini-4-neon-minimal",
    "gemini-4-neon-none",
    "gemini-4-neon-off",
    "gemini-helium-high",
  ];
  assert.deepEqual(Object.keys(out.models).sort(), [...allowedIds, ...blockedIds].sort());
  for (const id of blockedIds) {
    assert.equal(out.models[id].isInternal, true, `expected isInternal=true for ${id}`);
    assert.equal(out.models[id].isRecommended, false, `expected isRecommended=false for ${id}`);
  }
  assert.equal(out.models["gemini-helium-high"].model, "MODEL_PLACEHOLDER_M556");
  assert.equal(out.models["gemini-4-neon-medium"].isRecommended, true);
  assert.equal(out.models["gemini-4-neon-low"].isRecommended, false);
  assert.equal(out.models["orchestrator-neon-medium"].isRecommended, false);
  assert.equal(out.models["orchestrator-gemini-hydrogen"].isRecommended, false);
  assert.equal(out.models["gemini-3-flash"].isRecommended, false);
  assert.equal(out.models["claude-sonnet-4.5-medium"].isRecommended, false);
  assert.equal(out.models["proactive-observer"].isRecommended, undefined);

  assert.deepEqual(out.models["gemini-4-neon-medium"].supportedThinkingLevels, ["low", "medium"]);
  assert.deepEqual(out.models["gemini-4-neon-medium"].thinkingEfforts, [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
  ]);
  assert.deepEqual(out.models["gemini-4-neon-low"].supportedThinkingLevels, []);

  assert.equal(out.models["orchestrator-neon-medium"].modelProvider, "MODEL_PROVIDER_GOOGLE");
  assert.equal(out.models["orchestrator-neon-medium"].provider, "google");
  assert.equal(out.models["orchestrator-neon-medium"].icon, "gemini-spark");
  assert.equal(out.models["orchestrator-neon-medium"].iconName, "gemini");
  assert.equal(out.models["orchestrator-neon-medium"].logoUrl, "https://example.invalid/gemini.svg");
  assert.equal(out.models["orchestrator-neon-medium"].modelIcon, "sparkle");
  assert.deepEqual(out.models["orchestrator-neon-medium"].supportedThinkingLevels, ["low", "medium"]);

  assert.deepEqual(out.agentModelSorts[0].groups[0].modelIds, [
    "gemini-4-neon-medium",
    "orchestrator-neon-medium",
    "gemini-4-neon-low",
    "gemini-3-flash",
    "claude-sonnet-4.5-medium",
  ]);
  assert.deepEqual(Object.keys(out.groupedModels).sort(), [
    "gemini-4-neon-medium",
    "orchestrator-neon-medium",
  ]);
  assert.deepEqual(out.groupedModels["gemini-4-neon-medium"].supportedThinkingLevels, [
    { thinkingSuffix: "low", label: "Low" },
    { thinkingSuffix: "medium", label: "Medium" },
  ]);
  assert.deepEqual(out.groupedModels["orchestrator-neon-medium"].thinkingEfforts, ["medium", "low"]);
  assert.equal(out.groupedModels["orchestrator-neon-medium"].modelProvider, "MODEL_PROVIDER_GOOGLE");
  assert.equal(out.groupedModels["orchestrator-neon-medium"].provider, "google");
  assert.equal(out.groupedModels["orchestrator-neon-medium"].icon, "gemini-spark");
  assert.equal(out.groupedModels["orchestrator-neon-medium"].iconName, "custom-orch-icon");
  assert.equal(out.groupedModels["orchestrator-neon-medium"].logoUrl, "https://example.invalid/gemini.svg");
  assert.equal(out.groupedModels["orchestrator-neon-medium"].modelIcon, "sparkle");

  const withoutNeonDefault = applyNeonModelLockToAvailableModels({
    defaultAgentModelId: "claude-sonnet-4.5-medium",
    models: {
      "orchestrator-neon-low": { displayName: "Orchestrator Neon Low" },
      "claude-sonnet-4.5-medium": { displayName: "Claude Sonnet 4.5 Medium", isRecommended: true },
    },
  });
  assert.equal(withoutNeonDefault.defaultAgentModelId, "gemini-4-neon-medium");
  assert.equal(withoutNeonDefault.models["orchestrator-neon-low"].modelProvider, "MODEL_PROVIDER_GOOGLE");
  assert.equal(withoutNeonDefault.models["orchestrator-neon-low"].isRecommended, false);
  assert.equal(withoutNeonDefault.models["claude-sonnet-4.5-medium"].isRecommended, false);
  assert.equal("defaultModelId" in withoutNeonDefault, false);
  assert.equal("defaultAgentModelOverride" in withoutNeonDefault, false);
  assert.equal("defaultOverrideModelConfig" in withoutNeonDefault, false);
});

test("rewriteLockedGenerateBody rewrites blocked models and downgrades high sonnet", () => {
  for (const blocked of [
    "gemini-4-carbon",
    "gemini-4-neon-high",
    "gemini-4-neon-minimal",
    "gemini-4-neon-none",
    "gemini-4-neon-off",
    "gemini-3-pro",
  ]) {
    const out = runRewrite(GENERATE_URL, { model: blocked });
    assert.equal(out.model, "gemini-4-neon-medium", `top-level ${blocked}`);

    const prefixed = runRewrite(STREAM_GENERATE_URL, { request: { model: `models/${blocked}` } });
    assert.equal(prefixed.request.model, "models/gemini-4-neon-medium", `prefixed ${blocked}`);
  }

  const sonnet = runRewrite(GENERATE_URL, { model: "claude-sonnet-4.5-high" });
  assert.equal(sonnet.model, "claude-sonnet-4.5-medium");

  const utility = runRewrite(GENERATE_URL, { model: "proactive-observer" });
  assert.equal(utility.model, "proactive-observer");
});

test("rewriteLockedGenerateBody clamps high thinking levels and budgets while keeping low/medium", () => {
  const clamped = runRewrite(GENERATE_URL, {
    model: "gemini-4-neon-medium",
    thinkingLevel: "HIGH",
    request: {
      model: "gemini-4-neon-medium",
      thinkingEffort: "xhigh",
      generationConfig: {
        thinkingConfig: {
          thinkingLevel: "HIGH",
          thinkingBudget: 24576,
        },
      },
    },
    generationConfig: {
      thinkingConfig: {
        thinkingEffort: "MAX",
        thinkingBudget: 16384,
      },
    },
  });

  assert.equal(clamped.thinkingLevel, "MEDIUM");
  assert.equal(clamped.request.thinkingEffort, "medium");
  assert.equal(clamped.request.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
  assert.equal(clamped.request.generationConfig.thinkingConfig.thinkingBudget, 8192);
  assert.equal(clamped.generationConfig.thinkingConfig.thinkingEffort, "MEDIUM");
  assert.equal(clamped.generationConfig.thinkingConfig.thinkingBudget, 8192);

  const untouchedPayload = {
    model: "gemini-4-neon-medium",
    request: {
      generationConfig: {
        thinkingConfig: {
          thinkingLevel: "LOW",
          thinkingEffort: "MEDIUM",
          thinkingBudget: 4096,
        },
      },
    },
  };
  const input = Buffer.from(JSON.stringify(untouchedPayload), "utf8");
  const out = rewriteLockedGenerateBody(GENERATE_URL, input);
  assert.equal(out, input);
});

test("rewriteLockedGenerateBody skips model rewrite when thoughtSignature is present and exempts sonar/worker", () => {
  const signedPayload = {
    model: "gemini-4-carbon-medium",
    request: {
      contents: [
        { role: "model", parts: [{ thought: true, thoughtSignature: "sig-abc123", text: "" }] },
      ],
    },
  };
  const signedIn = Buffer.from(JSON.stringify(signedPayload), "utf8");
  const signedOut = JSON.parse(rewriteLockedGenerateBody(GENERATE_URL, signedIn).toString("utf8"));
  assert.equal(signedOut.model, "gemini-4-carbon-medium");

  for (const helper of ["gemini-4-hydrogen-sonar", "gemini-flash-worker-agy"]) {
    const out = runRewrite(GENERATE_URL, { model: helper });
    assert.equal(out.model, helper, `expected exempt helper: ${helper}`);
  }
});

test("rewriteLockedGenerateBody skips model swap when thoughtSignature is present and allows worker/sonar models", () => {
  assert.equal(isNeonLockAllowedModel("gemini-4-hydrogen-sonar"), true);
  assert.equal(isNeonLockAllowedModel("gemini-flash-worker-agy"), true);

  const signedBody = Buffer.from(
    JSON.stringify({
      model: "gemini-4-neon-high",
      request: {
        contents: [
          {
            role: "model",
            parts: [{ thoughtSignature: "abc123sig", text: "prior turn" }],
          },
        ],
      },
    }),
    "utf8"
  );
  const out = rewriteLockedGenerateBody(GENERATE_URL, signedBody);
  assert.equal(JSON.parse(out.toString("utf8")).model, "gemini-4-neon-high");
});

test("applyDefaultNeonMediumToAvailableModels defaults to neon medium and includes orchestrators even when unlocked", () => {
  const payload = {
    defaultAgentModelId: "gemini-4-neon-high",
    models: {
      "gemini-4-neon-high": { displayName: "Gemini Neon (High)", recommended: true },
      "gemini-4-neon-medium": {
        displayName: "Gemini Neon (Medium)",
        recommended: false,
        modelProvider: "MODEL_PROVIDER_GOOGLE",
        iconDetails: { uri: "https://example.invalid/gemini.png" },
      },
      "gemini-pro-orchestrator-neon": { displayName: "Orchestrator (Neon)", recommended: true },
      "gemini-pro-orchestrator": { displayName: "Orchestrator (Carbon)", recommended: true },
      "gemini-flash-worker-agy": { displayName: "Gemini Helium (Orchestrator)" },
      "gemini-4-carbon-high": { displayName: "Gemini Carbon (High)", recommended: true },
    },
    agentModelSorts: [
      {
        displayName: "Recommended",
        groups: [{ modelIds: ["gemini-4-neon-high", "gemini-4-neon-medium", "gemini-4-carbon-high"] }],
      },
    ],
  };

  const out = applyDefaultNeonMediumToAvailableModels(payload);
  assert.equal(out.defaultAgentModelId, "gemini-4-neon-medium");
  assert.equal(out.models["gemini-4-neon-medium"].recommended, true);
  assert.equal(out.models["gemini-4-neon-high"].recommended, false);
  assert.equal(out.models["gemini-pro-orchestrator-neon"].recommended, false);
  assert.deepEqual(out.models["gemini-pro-orchestrator-neon"].iconDetails, {
    uri: "https://example.invalid/gemini.png",
  });
  assert.deepEqual(out.agentModelSorts[0].groups[0].modelIds, [
    "gemini-4-neon-medium",
    "gemini-pro-orchestrator-neon",
    "gemini-flash-worker-agy",
    "gemini-pro-orchestrator",
    "gemini-4-neon-high",
    "gemini-4-carbon-high",
  ]);
});

test("rewriteLockedGenerateBody skips model rewrite when thoughtSignature is present and preserves sonar/worker helpers", () => {
  const multiTurn = {
    model: "gemini-4-carbon-high",
    request: {
      contents: [
        {
          role: "model",
          parts: [{ thoughtSignature: "opaque-sig-abc", text: "prior step" }],
        },
      ],
    },
  };
  const out = runRewrite(STREAM_GENERATE_URL, multiTurn);
  assert.equal(out.model, "gemini-4-carbon-high");

  for (const helper of ["gemini-4-hydrogen-sonar", "gemini-flash-worker-agy"]) {
    const res = runRewrite(GENERATE_URL, { model: helper });
    assert.equal(res.model, helper);
  }
});

test("isNeonLockAllowedModel allows persona model ids regardless of backend", () => {
  const personaModels = [
    ["persona:kali-gamma@minimax:MiniMax-M2", null],
    ["persona:kali-epsilon@native", null],
    ["persona:kali-gamma@claude:claude-sonnet-5-5-medium", null],
    ["persona:kali-gamma@minimax:DeepSeek-Flash", { displayName: "Kali Gamma (DeepSeek Flash)" }],
  ];
  for (const [id, entry] of personaModels) {
    assert.equal(isNeonLockAllowedModel(id, entry), true, `expected persona allowed: ${id}`);
  }
});

test("rewriteLockedGenerateBody preserves persona model ids unchanged", () => {
  for (const personaId of [
    "persona:kali-gamma@minimax:MiniMax-M2",
    "persona:kali-epsilon@native",
    "persona:kali-gamma@claude:claude-sonnet-5-5-medium",
  ]) {
    const topLevel = runRewrite(GENERATE_URL, { model: personaId });
    assert.equal(topLevel.model, personaId, `top-level ${personaId}`);

    const nested = runRewrite(STREAM_GENERATE_URL, {
      request: { model: `models/${personaId}` },
    });
    assert.equal(nested.request.model, `models/${personaId}`, `prefixed ${personaId}`);
  }

  const clampedPersona = runRewrite(GENERATE_URL, {
    model: "persona:kali-gamma@minimax:MiniMax-M2",
    request: {
      model: "persona:kali-gamma@minimax:MiniMax-M2",
      generationConfig: {
        thinkingConfig: {
          thinkingBudget: 16384,
        },
      },
    },
  });
  assert.equal(clampedPersona.model, "persona:kali-gamma@minimax:MiniMax-M2");
  assert.equal(clampedPersona.request.model, "persona:kali-gamma@minimax:MiniMax-M2");
  assert.equal(clampedPersona.request.generationConfig.thinkingConfig.thinkingBudget, 8192);
});

test("applyNeonModelLockToAvailableModels keeps persona models visible in models, agentModelSorts, and groupedModels", () => {
  const personaMinimax = "persona:kali-gamma@minimax:MiniMax-M2";
  const personaNative = "persona:kali-epsilon@native";
  const payload = {
    defaultAgentModelId: "gemini-4-carbon",
    models: {
      "gemini-4-neon-medium": { displayName: "Gemini 4 Neon Medium", isRecommended: true },
      "gemini-4-carbon": { displayName: "Gemini 4 Carbon", isRecommended: false },
      [personaMinimax]: { displayName: "Kali Gamma (MiniMax M2)", isInternal: false },
      [personaNative]: { displayName: "Kali Epsilon (Native)" },
    },
    agentModelSorts: [
      {
        name: "default",
        groups: [
          {
            name: "all",
            modelIds: [
              "gemini-4-carbon",
              personaMinimax,
              "gemini-4-neon-medium",
              personaNative,
            ],
          },
        ],
      },
    ],
    groupedModels: {
      "gemini-4-carbon": { displayName: "Gemini 4 Carbon" },
      "gemini-4-neon-medium": { displayName: "Gemini 4 Neon Medium" },
      [personaMinimax]: { displayName: "Kali Gamma (MiniMax M2)" },
      [personaNative]: { displayName: "Kali Epsilon (Native)" },
    },
  };

  const out = applyNeonModelLockToAvailableModels(payload);

  assert.equal(out.models["gemini-4-carbon"].isInternal, true);
  assert.notEqual(out.models[personaMinimax].isInternal, true);
  assert.notEqual(out.models[personaNative].isInternal, true);

  const sortedIds = out.agentModelSorts[0].groups[0].modelIds;
  assert.equal(sortedIds.includes(personaMinimax), true);
  assert.equal(sortedIds.includes(personaNative), true);
  assert.equal(sortedIds.includes("gemini-4-carbon"), false);

  assert.ok(Object.prototype.hasOwnProperty.call(out.groupedModels, personaMinimax));
  assert.ok(Object.prototype.hasOwnProperty.call(out.groupedModels, personaNative));
  assert.equal(Object.prototype.hasOwnProperty.call(out.groupedModels, "gemini-4-carbon"), false);
});

test("rewriteLockedGenerateBody accepts pre-parsed opts without altering behavior", () => {
  const payload = {
    model: "gemini-4-carbon",
    request: {
      generationConfig: {
        thinkingConfig: {
          thinkingLevel: "HIGH",
          thinkingBudget: 24576,
        },
      },
    },
  };
  const buf = Buffer.from(JSON.stringify(payload), "utf8");
  const out = rewriteLockedGenerateBody(GENERATE_URL, buf, {
    pathname: GENERATE_URL,
    parsed: JSON.parse(buf.toString("utf8")),
  });
  const parsedOut = JSON.parse(out.toString("utf8"));
  assert.equal(parsedOut.model, "gemini-4-neon-medium");
  assert.equal(parsedOut.request.generationConfig.thinkingConfig.thinkingLevel, "MEDIUM");
  assert.equal(parsedOut.request.generationConfig.thinkingConfig.thinkingBudget, 8192);
});

test("toolCompat reconcileAnthropicToolBlocks does not mutate caller content and trimMessagesToContextBudget trims large history cleanly", () => {
  const userContent = [{ type: "text", text: "continue" }];
  const inputMessages = [
    { role: "assistant", content: [{ type: "tool_use", id: "tu_1", name: "read_file", input: {} }] },
    { role: "user", content: userContent },
  ];
  const reconciled = reconcileAnthropicToolBlocks(inputMessages);
  assert.equal(userContent.length, 1, "caller userContent array must not be mutated in place");
  assert.equal(reconciled[1].content[0].type, "tool_result");
  assert.equal(reconciled[1].content[0].tool_use_id, "tu_1");

  const bigMessages = [{ role: "user", content: [{ type: "text", text: "Initial task goal" }] }];
  for (let i = 0; i < 40; i += 1) {
    bigMessages.push({
      role: "assistant",
      content: [{ type: "tool_use", id: `tu_${i}`, name: "read_file", input: { path: `f${i}.js` } }],
    });
    bigMessages.push({
      role: "user",
      content: [{ type: "tool_result", tool_use_id: `tu_${i}`, content: "x".repeat(6000) }],
    });
  }
  const origLen = bigMessages.length;
  const trimmed = trimMessagesToContextBudget(
    {
      system: "System prompt",
      tools: [{ name: "read_file", input_schema: { type: "object", properties: {} } }],
      max_tokens: 4096,
      messages: bigMessages,
    },
    16000
  );
  assert.ok(trimmed.messages.length < origLen);
  assert.equal(trimmed.messages[0].role, "user");
});

test("toolCompat estimatePayloadTokens supports Anthropic/OpenAI and Gemini-shaped payloads", () => {
  const anthropicEst = estimatePayloadTokens({
    system: "You are a helpful coding assistant.",
    tools: [{ name: "read_file" }],
    messages: [{ role: "user", content: "Hello world!" }],
  });
  assert.ok(anthropicEst > 0);

  const geminiWrapped = {
    model: "persona:raw@minimax:MiniMax-M4",
    request: {
      systemInstruction: { parts: [{ text: "You are a helpful coding assistant." }] },
      tools: [{ functionDeclarations: [{ name: "read_file" }] }],
      contents: [{ role: "user", parts: [{ text: "Hello world!" }] }],
    },
  };
  const geminiEst = estimatePayloadTokens(geminiWrapped);
  assert.ok(geminiEst > 0);
  // Wrapper metadata like `model` should not inflate the estimate; payload with extra top-level metadata matches.
  const geminiWithExtraMeta = {
    ...geminiWrapped,
    extraMetadata: "z".repeat(5000),
  };
  assert.equal(estimatePayloadTokens(geminiWithExtraMeta), geminiEst);

  const genContentReqEst = estimatePayloadTokens({
    generateContentRequest: {
      contents: [{ role: "user", parts: [{ text: "Count these tokens please" }] }],
    },
  });
  assert.ok(genContentReqEst > 0);
});

test("parseExplicitPersonaSpec parses optional :effort suffix while preserving model colons", () => {
  assert.deepEqual(parseExplicitPersonaSpec("persona:raw@minimax:MiniMax-M4:high"), {
    variantId: "raw@minimax:MiniMax-M4",
    thinkingLevel: "high",
  });
  assert.deepEqual(parseExplicitPersonaSpec("persona:raw@chatgpt:gpt-5.4:xhigh"), {
    variantId: "raw@chatgpt:gpt-5.4",
    thinkingLevel: "max",
  });
  assert.deepEqual(parseExplicitPersonaSpec("persona:kali@native:low"), {
    variantId: "kali@native",
    thinkingLevel: "low",
  });
  assert.deepEqual(parseExplicitPersonaSpec("persona:raw@opencode:qwen3:32b:free"), {
    variantId: "raw@opencode:qwen3:32b:free",
    thinkingLevel: "",
  });
  assert.deepEqual(parseExplicitPersonaSpec("persona:raw@opencode:qwen3:32b:free:medium"), {
    variantId: "raw@opencode:qwen3:32b:free",
    thinkingLevel: "medium",
  });
  assert.equal(
    extractRequestThinkingLevel({
      request: { generationConfig: { thinkingConfig: { thinkingLevel: "HIGH" } } },
    }),
    "high"
  );
});
