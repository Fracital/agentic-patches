import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import http from "node:http";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const { AccountProxyManager, isNativeOrchestratorPlanTurn } = require(
  path.join(ROOT, "patches", "antigravity", "accountProxy.js")
);
const personaMod = require(path.join(ROOT, "patches", "antigravity", "personaMod.js"));

function makeMockReq(url, bodyObj, method = "POST", headers = {}) {
  const buf = bodyObj == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length > 0 ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = { ...headers };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    on() { return this; },
    once() { return this; },
    off() { return this; },
    removeListener() { return this; },
    emit() { return false; },
    writeHead(code, statusMessage, hdrsArg) {
      this.statusCode = code;
      const hdrs =
        hdrsArg && typeof hdrsArg === "object"
          ? hdrsArg
          : statusMessage && typeof statusMessage === "object"
            ? statusMessage
            : {};
      this.headers = { ...this.headers, ...hdrs };
      this.headersSent = true;
    },
    write(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      return true;
    },
    end(chunk) {
      if (chunk != null && typeof chunk !== "function") {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    getText() {
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

test("isNativeOrchestratorPlanTurn detects exit_plan_mode and ignores direct and executor payloads", () => {
  assert.equal(
    isNativeOrchestratorPlanTurn({
      model: "gemini-4-neon-medium",
      request: {
        contents: [{ role: "user", parts: [{ text: "plan this" }] }],
        tools: [{ functionDeclarations: [{ name: "read_file" }, { name: "exit_plan_mode" }] }],
      },
    }),
    true
  );

  assert.equal(
    isNativeOrchestratorPlanTurn({
      model: "gemini-4-neon-medium",
      request: {
        contents: [{ role: "user", parts: [{ text: "normal chat" }] }],
        tools: [{ functionDeclarations: [{ name: "read_file" }, { name: "run_command" }] }],
      },
    }),
    false
  );

  assert.equal(
    isNativeOrchestratorPlanTurn({
      model: "gemini-4-neon-medium",
      request: {
        contents: [{ role: "user", parts: [{ text: "execute step" }] }],
        tools: [{ functionDeclarations: [{ name: "enter_plan_mode" }] }],
      },
    }),
    false
  );

  assert.equal(
    isNativeOrchestratorPlanTurn({
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: {
          parts: [{ text: "<plan_execute_protocol>\nPlan mode is on for this turn.\n</plan_execute_protocol>" }],
        },
        contents: [{ role: "user", parts: [{ text: "count me" }] }],
      },
    }),
    true
  );

  assert.equal(
    isNativeOrchestratorPlanTurn({
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: {
          parts: [{ text: "<plan_execute_protocol>\nPlan mode is on for this turn.\n</plan_execute_protocol>" }],
        },
        tools: [{ functionDeclarations: [{ name: "enter_plan_mode" }] }],
        contents: [{ role: "user", parts: [{ text: "exec overrides" }] }],
      },
    }),
    false
  );
});

test("handleProxyRequest routes gemini-4-neon-medium planner turn to orchestratorThreadVariants and keeps direct separate", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-native-orch-"));
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;

  const origHandleAiStudio = personaMod.handleAiStudioProxyRequest;
  const capturedCalls = [];
  personaMod.handleAiStudioProxyRequest = async (opts) => {
    capturedCalls.push({ modelId: opts.modelId });
    opts.res.writeHead(200, { "Content-Type": "application/json" });
    opts.res.end(
      JSON.stringify({
        response: {
          modelVersion: opts.modelId,
          candidates: [{ content: { role: "model", parts: [{ text: "planned" }] }, finishReason: "STOP" }],
        },
      })
    );
    return { statusCode: 200, modelVersion: opts.modelId };
  };

  let upstreamHits = 0;
  const server = http.createServer((req, res) => {
    upstreamHits += 1;
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        response: {
          modelVersion: "gemini-4-neon-medium",
          candidates: [{ content: { role: "model", parts: [{ text: "native-direct" }] }, finishReason: "STOP" }],
        },
      })
    );
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  const upstreamBase = `http://127.0.0.1:${addr.port}`;

  try {
    const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    mgr.getAiStudioProviderManager = () => ({
      listAccounts: () => ({
        activeId: "ais-1",
        accounts: [{ id: "ais-1", label: "Studio Primary", inPool: true, active: true, authMode: "api-key" }],
      }),
      getCandidates: () => [{ id: "ais-1", apiKey: "test-key-1" }],
      markCooldown() {},
    });
    mgr.getPersonaSettings = () => ({
      enabled: true,
      conversationId: "conv-native-orch",
      activeVariantId: "",
      thinkingLevel: "",
      orchestratorVariantId: "kali-neon@aistudio:gemini-2.5-pro",
      orchestratorThinkingLevel: "medium",
      threadVariants: {
        "conv-native-orch": { activeVariantId: "", thinkingLevel: "", updatedAtMs: 1000 },
      },
      orchestratorThreadVariants: {
        "conv-native-orch": {
          activeVariantId: "kali-neon@aistudio:gemini-2.5-pro",
          thinkingLevel: "medium",
          updatedAtMs: 2000,
        },
      },
      pendingNewThreadVariant: null,
      pendingNewThreadOrchestratorVariant: null,
      personaDir: "",
    });
    const lastRoutes = [];
    mgr.recordLastRoute = (cid, route) => {
      lastRoutes.push({ cid, ...route });
    };

    // 1. Native Orchestrator planner turn: model is gemini-4-neon-medium with exit_plan_mode tool.
    const planRes = makeMockRes();
    await mgr.handleProxyRequest(
      upstreamBase,
      makeMockReq(
        "/v1internal:generateContent",
        {
          model: "gemini-4-neon-medium",
          request: {
            contents: [{ role: "user", parts: [{ text: "plan task" }] }],
            tools: [{ functionDeclarations: [{ name: "exit_plan_mode", parameters: { type: "OBJECT" } }] }],
          },
        },
        "POST",
        { "x-conversation-id": "conv-native-orch" }
      ),
      planRes
    );

    assert.equal(planRes.statusCode, 200);
    assert.equal(capturedCalls.length, 1);
    assert.equal(capturedCalls[0].modelId, "gemini-2.5-pro");
    assert.equal(upstreamHits, 0);
    const plannerRoute = lastRoutes.find((r) => r.provider === "aistudio");
    assert.ok(plannerRoute, "expected aistudio route for native Orchestrator plan turn");
    assert.equal(plannerRoute.role, "planner");
    assert.equal(plannerRoute.model, "gemini-2.5-pro");

    // 2. Direct turn: model is gemini-4-neon-medium WITHOUT exit_plan_mode -> must NOT use orchestratorThreadVariants.
    const directRes = makeMockRes();
    await mgr.handleProxyRequest(
      upstreamBase,
      makeMockReq(
        "/v1internal:generateContent",
        {
          model: "gemini-4-neon-medium",
          request: {
            contents: [{ role: "user", parts: [{ text: "direct chat" }] }],
            tools: [{ functionDeclarations: [{ name: "read_file", parameters: { type: "OBJECT" } }] }],
          },
        },
        "POST",
        { "x-conversation-id": "conv-native-orch" }
      ),
      directRes
    );

    assert.equal(directRes.statusCode, 200);
    assert.equal(capturedCalls.length, 1, "direct turn must not route through orchestratorThreadVariants");
    assert.equal(upstreamHits, 1, "direct turn must go to native upstream");
  } finally {
    personaMod.handleAiStudioProxyRequest = origHandleAiStudio;
    await new Promise((resolve) => server.close(resolve));
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("isSelectableAiStudioChatModel and parseMakerSuiteModelsResponse reject non-chat models", () => {
  const rejected = [
    "gemini-2.5-flash-preview-tts",
    "gemini-2.5-pro-preview-tts",
    "models/gemini-2.5-flash-preview-tts",
    "text-embedding-004",
    "imagen-3.0-generate-002",
    "gemini-2.5-flash-image-preview",
    "veo-2.0-generate-001",
    "aqa",
    "gemini-robotics-er-1.5-preview",
    "lyria-realtime-exp",
  ];
  for (const id of rejected) {
    assert.equal(personaMod.isSelectableAiStudioChatModel(id), false, `expected ${id} to be rejected`);
  }

  const accepted = [
    "gemini-2.5-pro",
    "gemini-2.5-flash",
    "gemini-2.5-flash-lite",
    "gemini-3.1-pro-preview",
    "gemma-3-27b-it",
  ];
  for (const id of accepted) {
    assert.equal(personaMod.isSelectableAiStudioChatModel(id), true, `expected ${id} to be accepted`);
  }

  const rows = [...rejected, ...accepted].map((id) => [
    id.startsWith("models/") ? id : `models/${id}`,
    null,
    null,
    id,
    null,
    1048576,
    65536,
    ["generateContent"],
  ]);
  const parsed = personaMod.parseMakerSuiteModelsResponse([rows]);
  assert.deepEqual(
    parsed.map((m) => m.id),
    accepted
  );
});
