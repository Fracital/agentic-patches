import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, "..");

const { AccountProxyManager } = require(path.join(ROOT, "patches", "antigravity", "accountProxy.js"));
const personaMod = require(path.join(ROOT, "patches", "antigravity", "personaMod.js"));

function makeTempConfigDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-ais-orch-"));
}

function makeMockReq(url, bodyObj, method = "POST") {
  const buf = bodyObj == null ? Buffer.alloc(0) : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length > 0 ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = {};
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
    on() {
      return this;
    },
    once() {
      return this;
    },
    off() {
      return this;
    },
    removeListener() {
      return this;
    },
    getText() {
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

test("orchestrator model routes to AI Studio and logs non-streaming usageMetadata", async () => {
  const tmpDir = makeTempConfigDir();
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;

  const origHandleAiStudio = personaMod.handleAiStudioProxyRequest;
  const capturedCalls = [];
  personaMod.handleAiStudioProxyRequest = async (opts) => {
    capturedCalls.push({
      modelId: opts.modelId,
      apiKey: opts.apiKey,
      hasTools: Array.isArray(opts.reqObj?.request?.tools) && opts.reqObj.request.tools.length > 0,
    });
    opts.res.writeHead(200, { "Content-Type": "application/json" });
    opts.res.end(
      JSON.stringify({
        response: {
          modelVersion: opts.modelId,
          candidates: [
            {
              content: {
                role: "model",
                parts: [{ functionCall: { name: "swarm", args: { action: "status" } } }],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 1200,
            candidatesTokenCount: 300,
            cachedContentTokenCount: 200,
            thoughtsTokenCount: 50,
            totalTokenCount: 1750,
          },
        },
      })
    );
    return { statusCode: 200, modelVersion: opts.modelId };
  };

  try {
    const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    mgr.getAiStudioProviderManager = () => ({
      listAccounts: () => ({
        activeId: "ais-1",
        accounts: [
          { id: "ais-1", label: "Studio Primary", inPool: true, active: true, authMode: "api-key" },
          { id: "ais-2", label: "Studio Backup", inPool: true, active: false, authMode: "api-key" },
        ],
      }),
      getCandidates: () => [{ id: "ais-1", apiKey: "test-key-1" }],
      markCooldown() {},
    });
    mgr.getPersonaSettings = () => ({
      enabled: true,
      conversationId: "conv-orch-1",
      activeVariantId: "",
      thinkingLevel: "",
      orchestratorVariantId: "raw@aistudio:gemini-2.5-pro",
      orchestratorThinkingLevel: "medium",
      threadVariants: {},
      orchestratorThreadVariants: {},
      pendingNewThreadVariant: null,
      pendingNewThreadOrchestratorVariant: null,
      personaDir: "",
    });
    const lastRoutes = [];
    mgr.recordLastRoute = (cid, route) => {
      lastRoutes.push({ cid, ...route });
    };

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("/v1internal:generateContent", {
        model: "gemini-pro-orchestrator-neon",
        request: {
          contents: [{ role: "user", parts: [{ text: "check swarm status" }] }],
          tools: [{ functionDeclarations: [{ name: "swarm", parameters: { type: "OBJECT" } }] }],
        },
      }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.equal(capturedCalls.length, 1);
    assert.equal(capturedCalls[0].modelId, "gemini-2.5-pro");
    assert.equal(capturedCalls[0].apiKey, "test-key-1");
    assert.equal(capturedCalls[0].hasTools, true);

    const aistudioRoute = lastRoutes.find((r) => r.provider === "aistudio");
    assert.ok(aistudioRoute, "expected recorded aistudio route");
    assert.equal(aistudioRoute.role, "planner");
    assert.equal(aistudioRoute.model, "gemini-2.5-pro");

    const usageLogPath = path.join(tmpDir, "minimax-usage.jsonl");
    assert.ok(fs.existsSync(usageLogPath), "expected minimax-usage.jsonl to be written");
    const rows = fs.readFileSync(usageLogPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
    assert.equal(rows.length, 1);
    assert.equal(rows[0].provider, "aistudio");
    assert.equal(rows[0].accountId, "ais-1");
    assert.equal(rows[0].model, "gemini-2.5-pro");
    assert.equal(rows[0].role, "planner");
    assert.equal(rows[0].inputTokens, 1200);
    assert.equal(rows[0].outputTokens, 300);
    assert.equal(rows[0].cacheReadTokens, 200);
    assert.equal(rows[0].thoughtsTokens, 50);
    assert.equal(rows[0].totalTokens, 1750);

    const state = mgr.buildProvidersStatePayload();
    assert.equal(state.aistudio.usage.requests5h, 1);
    assert.equal(state.aistudio.usage.tokens5h, 1750);
    assert.equal(state.aistudio.usage.fiveHour.label, "1 req · 1.8k tok");
    assert.equal(state.aistudio.usage.weekly.label, "1 req · 1.8k tok");
    assert.equal(state.aistudio.accounts[0].usage.requests5h, 1);
    assert.equal(state.aistudio.accounts[0].usage.tokens5h, 1750);
    assert.equal(state.aistudio.accounts[0].usage.byModel["gemini-2.5-pro"].requests, 1);
    assert.equal(state.aistudio.accounts[1].usage.requests5h, 0);
    assert.equal(state.aistudio.accounts[1].usage.fiveHour, null);
  } finally {
    personaMod.handleAiStudioProxyRequest = origHandleAiStudio;
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("bare raw@aistudio:* model ids (including flash-lite) route directly and SSE usage is logged", async () => {
  const tmpDir = makeTempConfigDir();
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;

  const origHandleAiStudio = personaMod.handleAiStudioProxyRequest;
  const capturedModels = [];
  personaMod.handleAiStudioProxyRequest = async (opts) => {
    capturedModels.push(opts.modelId);
    opts.res.writeHead(200, { "Content-Type": "text/event-stream" });
    opts.res.write(
      `data: ${JSON.stringify({
        response: {
          candidates: [{ content: { role: "model", parts: [{ text: "hi" }] } }],
        },
      })}\n\n`
    );
    opts.res.end(
      `data: ${JSON.stringify({
        response: {
          modelVersion: opts.modelId,
          candidates: [{ content: { role: "model", parts: [{ text: " there" }] }, finishReason: "STOP" }],
          usageMetadata: {
            promptTokenCount: 400,
            candidatesTokenCount: 100,
            totalTokenCount: 500,
          },
        },
      })}\n\n`
    );
    return { statusCode: 200, modelVersion: opts.modelId };
  };

  try {
    const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    mgr.getAiStudioProviderManager = () => ({
      listAccounts: () => ({
        activeId: "ais-2",
        accounts: [{ id: "ais-2", label: "Studio Fast", inPool: true, active: true, authMode: "api-key" }],
      }),
      getCandidates: () => [{ id: "ais-2", apiKey: "test-key-2" }],
      markCooldown() {},
    });
    mgr.getPersonaSettings = () => ({
      enabled: true,
      conversationId: "",
      activeVariantId: "",
      thinkingLevel: "",
      threadVariants: {},
      pendingNewThreadVariant: null,
      personaDir: "",
    });

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("/v1internal:streamGenerateContent?alt=sse", {
        model: "raw@aistudio:gemini-2.5-flash-lite",
        request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
      }),
      res
    );

    assert.equal(res.statusCode, 200);
    assert.deepEqual(capturedModels, ["gemini-2.5-flash-lite"]);

    const usageRes = makeMockRes();
    await mgr.handleProvidersApiRequest("/_agy/providers/aistudio/usage", makeMockReq("/_agy/providers/aistudio/usage", null, "GET"), usageRes, Buffer.alloc(0));
    assert.equal(usageRes.statusCode, 200);
    const payload = JSON.parse(usageRes.getText());
    assert.equal(payload.ok, true);
    assert.equal(payload.usage.requests5h, 1);
    assert.equal(payload.usage.tokens5h, 500);
    assert.equal(payload.byAccount["ais-2"].tokens5h, 500);
    assert.equal(payload.byAccount["ais-2"].byModel["gemini-2.5-flash-lite"].totalTokens, 500);
  } finally {
    personaMod.handleAiStudioProxyRequest = origHandleAiStudio;
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("orchestrator with AI Studio returns 401 AISTUDIO_NOT_CONNECTED instead of falling back to native", async () => {
  const tmpDir = makeTempConfigDir();
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;

  try {
    const mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    mgr.getAiStudioProviderManager = () => ({
      listAccounts: () => ({ activeId: "", accounts: [] }),
      getCandidates: () => [],
      markCooldown() {},
    });
    mgr.getPersonaSettings = () => ({
      enabled: true,
      conversationId: "",
      activeVariantId: "",
      thinkingLevel: "",
      orchestratorVariantId: "raw@aistudio:gemini-2.5-pro",
      orchestratorThinkingLevel: "",
      threadVariants: {},
      orchestratorThreadVariants: {},
      pendingNewThreadVariant: null,
      pendingNewThreadOrchestratorVariant: null,
      personaDir: "",
    });

    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("/v1internal:generateContent", {
        model: "gemini-pro-orchestrator-neon",
        request: { contents: [{ role: "user", parts: [{ text: "run orchestrator" }] }] },
      }),
      res
    );

    assert.equal(res.statusCode, 401);
    assert.match(res.getText(), /AI Studio account is not connected/i);
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("handleAiStudioProxyRequest filters coordinator-only tools and returns usageMetadata (non-stream)", async () => {
  const seenPayloads = [];
  const fetchImpl = async (_url, opts) => {
    seenPayloads.push(JSON.parse(opts.body));
    return {
      ok: true,
      async json() {
        return {
          candidates: [
            {
              content: {
                role: "model",
                parts: [
                  { text: "coordinating" },
                  { functionCall: { name: "run_command", args: { CommandLine: "ls" } } },
                  { functionCall: { name: "swarm", args: { action: "status" } } },
                ],
              },
              finishReason: "STOP",
            },
          ],
          usageMetadata: {
            promptTokenCount: 200,
            candidatesTokenCount: 50,
            totalTokenCount: 250,
          },
        };
      },
    };
  };

  const res = makeMockRes();
  const out = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: {
      request: {
        contents: [{ role: "user", parts: [{ text: "check" }] }],
        tools: [
          {
            functionDeclarations: [
              { name: "run_command", parameters: { type: "OBJECT" } },
              { name: "swarm", parameters: { type: "OBJECT" } },
            ],
          },
        ],
      },
    },
    persona: { id: "kali-neon", coordinatorOnly: true },
    modelId: "gemini-2.5-pro",
    apiKey: "test-key",
    res,
    fetchImpl,
  });

  assert.equal(out.statusCode, 200);
  assert.deepEqual(out.usage, {
    promptTokenCount: 200,
    candidatesTokenCount: 50,
    cachedContentTokenCount: 0,
    thoughtsTokenCount: 0,
    totalTokenCount: 250,
  });
  const sentNames = seenPayloads[0].tools[0].functionDeclarations.map((t) => t.name);
  assert.deepEqual(sentNames, ["swarm"]);

  const body = JSON.parse(res.getText());
  const parts = body.response.candidates[0].content.parts;
  assert.equal(parts.length, 2);
  assert.equal(parts[0].text, "coordinating");
  assert.equal(parts[1].functionCall.name, "swarm");
});

test("handleAiStudioProxyRequest filters coordinator-only parts and returns usageMetadata (SSE)", async () => {
  const sseText =
    `data: ${JSON.stringify({
      candidates: [
        {
          content: {
            role: "model",
            parts: [
              { functionCall: { name: "run_command", args: { CommandLine: "id" } } },
              { functionCall: { name: "swarm", args: { action: "status" } } },
            ],
          },
        },
      ],
    })}\n\n` +
    `data: ${JSON.stringify({
      candidates: [{ content: { role: "model", parts: [{ text: "done" }] }, finishReason: "STOP" }],
      usageMetadata: {
        promptTokenCount: 300,
        candidatesTokenCount: 40,
        thoughtsTokenCount: 10,
        totalTokenCount: 350,
      },
    })}\n\n`;

  const fetchImpl = async () => ({
    ok: true,
    async text() {
      return sseText;
    },
  });

  const res = makeMockRes();
  const out = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqObj: {
      request: {
        contents: [{ role: "user", parts: [{ text: "check" }] }],
      },
    },
    persona: { id: "kali-neon", coordinatorOnly: true },
    modelId: "gemini-2.5-flash",
    apiKey: "test-key",
    res,
    fetchImpl,
  });

  assert.equal(out.statusCode, 200);
  assert.deepEqual(out.usage, {
    promptTokenCount: 300,
    candidatesTokenCount: 40,
    cachedContentTokenCount: 0,
    thoughtsTokenCount: 10,
    totalTokenCount: 350,
  });
  const text = res.getText();
  assert.doesNotMatch(text, /"run_command"/);
  assert.match(text, /"swarm"/);
});

test("live.js renders AI Studio usage popup rows and provider account rings", () => {
  const liveSrc = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "live.js"), "utf8");
  assert.match(liveSrc, /const aisState = cachedProvidersState\?\.aistudio;/);
  assert.match(liveSrc, /\[data-agy-aistudio-usage="1"\]/);
  assert.match(liveSrc, /brand:\s*"AI Studio"/);
  assert.match(liveSrc, /attrName:\s*"data-agy-aistudio-usage"/);
  assert.match(liveSrc, /buildQuotaCell\(acct\.usage\?\.fiveHour \|\| null, "AI Studio 5h"\)/);
  assert.match(liveSrc, /buildQuotaCell\(acct\.usage\?\.weekly \|\| null, "AI Studio Weekly"\)/);
  assert.match(liveSrc, /if \(providerId === "aistudio"\)/);
  assert.match(liveSrc, /id: "ais-5h", title: "AI Studio 5h"/);
  assert.match(liveSrc, /id: "ais-wk", title: "AI Studio Weekly"/);
});
