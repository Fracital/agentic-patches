import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const proxyMod = require("../patches/antigravity/accountProxy.js");

test("applyNeonModelLockToAvailableModels synthesizes Orchestrator (Neon) without placeholder collision", () => {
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
  const orch = out.models["gemini-pro-orchestrator-neon"];
  assert.ok(orch);
  assert.equal(orch.displayName, "Orchestrator (Neon)");
  assert.equal(orch.isInternal, false);
  assert.equal(orch.isRecommended, false);
  assert.equal(orch.model, undefined);
  assert.equal(out.models["gemini-pro-orchestrator"], undefined);
  assert.equal(out.models["gemini-flash-worker-agy"], undefined);
  assert.deepEqual(out.agentModelSorts[0].groups[0].modelIds, [
    "gemini-4-neon-medium",
    "gemini-pro-orchestrator-neon",
    "claude-sonnet-5-5-medium",
  ]);
});

test("rewriteAbsentOrchestratorRequestBody maps absent orchestrator and worker IDs to real upstream models", () => {
  const rawOrch = Buffer.from(
    JSON.stringify({
      project: "a",
      model: "gemini-pro-orchestrator-neon",
      request: {
        contents: [{ role: "user", parts: [{ text: "hi", thoughtSignature: "sig123" }] }],
      },
    })
  );
  const rewritten = proxyMod.rewriteAbsentOrchestratorRequestBody(
    "/v1internal:streamGenerateContent?alt=sse",
    rawOrch
  );
  const parsed = JSON.parse(rewritten.toString("utf8"));
  assert.equal(parsed.model, "gemini-4-neon-medium");

  const rawWorker = Buffer.from(
    JSON.stringify({
      project: "a",
      model: "models/gemini-flash-worker-agy",
      request: { model: "gemini-pro-orchestrator" },
    })
  );
  const rewrittenWorker = proxyMod.rewriteAbsentOrchestratorRequestBody(
    "/v1internal:streamGenerateContent?alt=sse",
    rawWorker
  );
  const parsedWorker = JSON.parse(rewrittenWorker.toString("utf8"));
  assert.equal(parsedWorker.model, "models/gemini-4-hydrogen-medium");
  assert.equal(parsedWorker.request.model, "gemini-4-neon-medium");

  const rawRegular = Buffer.from(
    JSON.stringify({
      project: "a",
      model: "gemini-4-neon-medium",
      request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    })
  );
  const kept = proxyMod.rewriteAbsentOrchestratorRequestBody(
    "/v1internal:streamGenerateContent?alt=sse",
    rawRegular
  );
  assert.equal(kept, rawRegular);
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
