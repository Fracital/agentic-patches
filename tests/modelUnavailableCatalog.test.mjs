import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const proxyMod = require("../patches/antigravity/accountProxy.js");

test("applyNeonModelLockToAvailableModels does not synthesize absent orchestrator models", () => {
  const out = proxyMod.applyNeonModelLockToAvailableModels({
    models: {
      "gemini-4-neon-medium": {
        displayName: "Gemini Neon (Medium)",
        model: "MODEL_PLACEHOLDER_M533",
        quotaInfo: { remainingFraction: 0.75 },
      },
      "claude-sonnet-5-5-medium": {
        displayName: "Claude Sonnet 5.5 (Medium)",
        quotaInfo: { remainingFraction: 1 },
      },
    },
    agentModelSorts: [
      {
        displayName: "Recommended",
        groups: [{ modelIds: ["gemini-4-neon-medium", "claude-sonnet-5-5-medium"] }],
      },
    ],
  });
  assert.equal(out.models["gemini-pro-orchestrator-neon"], undefined);
  assert.equal(out.models["gemini-pro-orchestrator"], undefined);
  assert.equal(out.models["gemini-flash-worker-agy"], undefined);
  assert.deepEqual(out.agentModelSorts[0].groups[0].modelIds, [
    "gemini-4-neon-medium",
    "claude-sonnet-5-5-medium",
  ]);
});

test("isModelUnavailableResponse recognizes Google NOT_FOUND 404 body", () => {
  const body = JSON.stringify({
    error: {
      code: 404,
      message: "Requested entity was not found.",
      status: "NOT_FOUND",
    },
  });
  assert.equal(proxyMod.isModelUnavailableResponse(404, body), true);
});

test("refreshAvailableModels does not resurrect dropped orchestrator or worker models from stale cache", () => {
  const src = fs.readFileSync(path.resolve("patches/antigravity/accountProxy.js"), "utf8");
  assert.match(
    src,
    /mergeMissingFamilies\(parsed,\s*prevParsed,\s*\{\s*allowOrchestrator:\s*false\s*\}\)/
  );
  assert.match(
    src,
    /!allowOrchestrator && \(isOrchestratorModelEntry\(mid, mentry\) \|\| mid === "gemini-flash-worker-agy"\)/
  );
});
