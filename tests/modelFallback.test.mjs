import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const modelFallback = require("../patches/antigravity/modelFallback.js");
const accountProxy = require("../patches/antigravity/accountProxy.js");

const {
  AccountProxyManager,
  buildFallbackChain,
  classifyUpstreamOutcome,
  executeWithModelFallback,
  resolveModelPin,
  buildFallbackResponseHeaders,
  attachFallbackMetadataToEnvelope,
  normalizeFallbackConfig,
} = accountProxy;

function makeTempDir(prefix = "agy-fallback-test-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    cleanup() {
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    write(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      return true;
    },
    end(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    text() {
      return Buffer.concat(chunks).toString("utf8");
    },
    json() {
      return JSON.parse(this.text());
    },
  };
}

function makeMockReq(method, url, bodyObj = null) {
  const buf =
    bodyObj == null
      ? Buffer.alloc(0)
      : typeof bodyObj === "string"
        ? Buffer.from(bodyObj, "utf8")
        : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = bodyObj == null ? {} : { "content-type": "application/json" };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

const SAMPLE_AVAILABLE = {
  kaliCandidates: [
    {
      provider: "kali",
      backend: "minimax",
      modelId: "MiniMax-M3.1-Flash",
      personaId: "kali-helium",
      variantId: "kali-helium@minimax:MiniMax-M3.1-Flash",
      label: "Kali Helium (MiniMax-M3.1-Flash)",
    },
  ],
  providerCandidates: {
    minimax: [
      {
        provider: "minimax",
        backend: "minimax",
        modelId: "MiniMax-M4",
        personaId: "raw",
        variantId: "raw@minimax:MiniMax-M4",
        label: "MiniMax-M4",
      },
    ],
    claude: [
      {
        provider: "claude",
        backend: "claude",
        modelId: "claude-sonnet-5-5",
        personaId: "raw",
        variantId: "raw@claude:claude-sonnet-5-5",
        label: "claude-sonnet-5-5",
      },
    ],
    native: [
      {
        provider: "native",
        backend: "native",
        modelId: "gemini-4-neon-medium",
        personaId: "",
        variantId: "",
        label: "gemini-4-neon-medium",
      },
    ],
  },
};

test("refusal on first candidate preserves partial output, persists artifact, and immediately fans out to kali", async () => {
  const { dir, cleanup } = makeTempDir();
  try {
    const originalBody = {
      model: "gemini-4-neon-medium",
      request: {
        contents: [{ role: "user", parts: [{ text: "Analyze the network trace and summarize findings." }] }],
      },
    };
    const originalSnapshot = JSON.stringify(originalBody);
    const seenCalls = [];

    const outcome = await executeWithModelFallback({
      requested: {
        provider: "native",
        backend: "native",
        modelId: "gemini-4-neon-medium",
      },
      available: SAMPLE_AVAILABLE,
      originalBody,
      conversationId: "conv-fallback-1",
      config: { enabled: true },
      artifactDir: dir,
      invokeCandidate: async (candidate, payloadObj) => {
        seenCalls.push({ candidate, payloadObj });
        if (candidate.provider === "native") {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            rawBody: JSON.stringify({
              response: {
                candidates: [
                  {
                    finishReason: "SAFETY",
                    content: {
                      parts: [
                        { text: "Initial finding: port 443 serves TLS 1.3 with ALPN h2." },
                        { functionCall: { id: "fc_1", name: "inspect_headers", args: { host: "example.test" } } },
                      ],
                    },
                  },
                ],
              },
            }),
          };
        }
        if (candidate.provider === "kali") {
          return {
            statusCode: 200,
            headers: { "content-type": "application/json" },
            rawBody: JSON.stringify({
              response: {
                candidates: [
                  {
                    finishReason: "STOP",
                    content: { parts: [{ text: "Completed trace summary from Kali." }] },
                  },
                ],
              },
            }),
          };
        }
        throw new Error(`Unexpected candidate invoked: ${candidate.provider}`);
      },
    });

    assert.equal(outcome.ok, true);
    assert.equal(outcome.fallbackUsed, true);
    assert.equal(outcome.pinned, false);
    assert.equal(outcome.providerUsed, "kali");
    assert.equal(outcome.modelUsed, "MiniMax-M3.1-Flash");
    assert.equal(seenCalls.length, 2);
    assert.equal(seenCalls[0].candidate.provider, "native");
    assert.equal(seenCalls[1].candidate.provider, "kali");

    // Original request object must never be mutated in place.
    assert.equal(JSON.stringify(originalBody), originalSnapshot);

    // Attempt 0 preserved partial text, partial tool calls, structured refusal, and persisted artifact.
    assert.equal(outcome.attempts.length, 2);
    const firstAttempt = outcome.attempts[0];
    assert.equal(firstAttempt.outcome, "refusal");
    assert.equal(firstAttempt.structured, true);
    assert.equal(firstAttempt.signal, "SAFETY");
    assert.equal(firstAttempt.dispatchedReplacement, true);
    assert.equal(firstAttempt.handoffIncluded, true);
    assert.equal(firstAttempt.carriedPartialContext, true);
    assert.equal(firstAttempt.replacementCandidate.provider, "kali");
    assert.ok(firstAttempt.partialText.includes("port 443 serves TLS 1.3"));
    assert.equal(firstAttempt.partialToolCalls.length, 1);
    assert.equal(firstAttempt.partialToolCalls[0].name, "inspect_headers");
    assert.ok(firstAttempt.artifactPath && fs.existsSync(firstAttempt.artifactPath));

    const stat = fs.statSync(firstAttempt.artifactPath);
    if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o600);
    const savedArtifact = JSON.parse(fs.readFileSync(firstAttempt.artifactPath, "utf8"));
    assert.equal(savedArtifact.signal, "SAFETY");
    assert.ok(savedArtifact.partialText.includes("port 443 serves TLS 1.3"));
    assert.equal(savedArtifact.partialToolCalls[0].name, "inspect_headers");
    assert.ok(savedArtifact.rawBody.includes("SAFETY"));
    // Artifact must not leak raw prompt bodies.
    assert.equal(savedArtifact.rawBody.includes("Analyze the network trace"), false);

    // Replacement worker received original task + one-line handoff + partial output as prior context.
    const replacementContents = seenCalls[1].payloadObj.request.contents;
    assert.equal(replacementContents.length, 2);
    assert.equal(replacementContents[0].parts[0].text, "Analyze the network trace and summarize findings.");
    const handoffText = replacementContents[1].parts[0].text;
    assert.ok(handoffText.includes("[Fallback handoff]"));
    assert.ok(handoffText.includes("gemini-4-neon-medium"));
    assert.ok(handoffText.includes("context only, may be incomplete or wrong"));
    assert.ok(handoffText.includes("port 443 serves TLS 1.3"));
    assert.ok(handoffText.includes("inspect_headers"));

    // Envelope and headers expose modelUsed, providerUsed, and attempts.
    const headers = buildFallbackResponseHeaders(outcome);
    assert.equal(headers["X-Agy-Model-Used"], "MiniMax-M3.1-Flash");
    assert.equal(headers["X-Agy-Provider-Used"], "kali");
    assert.equal(headers["X-Agy-Fallback-Used"], "1");
    assert.equal(headers["X-Agy-Fallback-Attempts"], "2");

    const wrapped = JSON.parse(attachFallbackMetadataToEnvelope(outcome.response.rawBody, outcome));
    assert.equal(wrapped.agyFallback.modelUsed, "MiniMax-M3.1-Flash");
    assert.equal(wrapped.agyFallback.providerUsed, "kali");
    assert.equal(wrapped.agyFallback.attempts.length, 2);
  } finally {
    cleanup();
  }
});

test("pinned model is not silently swapped and surfaces refusal with preserved artifact", async () => {
  const { dir, cleanup } = makeTempDir();
  try {
    let calls = 0;
    const outcome = await executeWithModelFallback({
      requested: {
        provider: "native",
        backend: "native",
        modelId: "gemini-4-neon-medium",
      },
      available: SAMPLE_AVAILABLE,
      originalBody: {
        model: "gemini-4-neon-medium",
        request: { contents: [{ role: "user", parts: [{ text: "Test pinned request" }] }] },
      },
      reqHeaders: { "x-agy-model-pin": "1" },
      conversationId: "conv-pinned-1",
      artifactDir: dir,
      invokeCandidate: async () => {
        calls += 1;
        return {
          statusCode: 200,
          headers: { "content-type": "application/json" },
          rawBody: JSON.stringify({
            response: {
              promptFeedback: { blockReason: "PROHIBITED_CONTENT" },
            },
          }),
        };
      },
    });

    assert.equal(calls, 1);
    assert.equal(outcome.ok, false);
    assert.equal(outcome.refused, true);
    assert.equal(outcome.pinned, true);
    assert.equal(outcome.pinReason, "request_header_pin");
    assert.equal(outcome.providerUsed, "native");
    assert.equal(outcome.modelUsed, "gemini-4-neon-medium");
    assert.equal(outcome.attempts.length, 1);
    assert.equal(outcome.attempts[0].dispatchedReplacement, false);
    assert.ok(outcome.attempts[0].artifactPath && fs.existsSync(outcome.attempts[0].artifactPath));

    // Also verify config-based pinnedModels and pinnedConversations.
    assert.equal(
      resolveModelPin({
        requestedModel: "gemini-4-neon-medium",
        fallbackConfig: { pinnedModels: ["gemini-4-neon-medium"] },
      }).pinned,
      true
    );
    assert.equal(
      resolveModelPin({
        requestedModel: "gemini-4-neon-medium",
        conversationId: "Conv-ABC",
        fallbackConfig: { pinnedConversations: { "conv-abc": true } },
      }).pinned,
      true
    );
    assert.equal(
      resolveModelPin({
        requestedModel: "gemini-4-neon-medium",
        threadVariant: { activeVariantId: "kali-helium@minimax:MiniMax-M3.1-Flash", pinned: true },
      }).pinned,
      true
    );
  } finally {
    cleanup();
  }
});

test("non-refusal fatal 4xx error is surfaced immediately without fallback", async () => {
  let calls = 0;
  const outcome = await executeWithModelFallback({
    requested: {
      provider: "native",
      backend: "native",
      modelId: "gemini-4-neon-medium",
    },
    available: SAMPLE_AVAILABLE,
    originalBody: { model: "gemini-4-neon-medium", request: { contents: [] } },
    invokeCandidate: async () => {
      calls += 1;
      return {
        statusCode: 400,
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({
          error: { code: "INVALID_ARGUMENT", message: "contents must not be empty" },
        }),
      };
    },
  });

  assert.equal(calls, 1);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.fatal, true);
  assert.equal(outcome.refused, false);
  assert.equal(outcome.attempts.length, 1);
  assert.equal(outcome.attempts[0].outcome, "fatal_error");
  assert.equal(outcome.attempts[0].reason, "http_400");
});

test("attempt chain is strictly bounded by maxAttempts and deduplicates candidates", async () => {
  const manyAvailable = {
    kaliCandidates: [
      { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-helium", variantId: "kali-helium@minimax:MiniMax-M3.1-Flash" },
      { provider: "kali", backend: "minimax", modelId: "MiniMax-M4", personaId: "kali-epsilon", variantId: "kali-epsilon@minimax:MiniMax-M4" },
    ],
    providerCandidates: {
      minimax: [
        { provider: "minimax", backend: "minimax", modelId: "MiniMax-M4", personaId: "raw", variantId: "raw@minimax:MiniMax-M4" },
      ],
      claude: [
        { provider: "claude", backend: "claude", modelId: "claude-sonnet-5-5", personaId: "raw", variantId: "raw@claude:claude-sonnet-5-5" },
      ],
      aistudio: [
        { provider: "aistudio", backend: "aistudio", modelId: "gemini-2.5-pro", personaId: "raw", variantId: "raw@aistudio:gemini-2.5-pro" },
      ],
      chatgpt: [
        { provider: "chatgpt", backend: "chatgpt", modelId: "gpt-5.4", personaId: "raw", variantId: "raw@chatgpt:gpt-5.4" },
      ],
    },
  };

  const chain = buildFallbackChain({
    requested: { provider: "native", backend: "native", modelId: "gemini-4-neon-medium" },
    available: manyAvailable,
    config: { enabled: true, maxAttempts: 3 },
  });
  assert.equal(chain.length, 3);
  assert.equal(chain[0].provider, "native");
  assert.equal(chain[1].provider, "kali");

  // Hard clamp upper limit to 8 even if misconfigured higher.
  assert.equal(normalizeFallbackConfig({ maxAttempts: 999 }).maxAttempts, modelFallback.MAX_FALLBACK_MAX_ATTEMPTS);

  let calls = 0;
  const outcome = await executeWithModelFallback({
    requested: { provider: "native", backend: "native", modelId: "gemini-4-neon-medium" },
    available: manyAvailable,
    originalBody: { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    config: { enabled: true, maxAttempts: 3 },
    invokeCandidate: async () => {
      calls += 1;
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({
          stop_reason: "refusal",
          content: [{ type: "text", text: "I cannot assist with that." }],
        }),
      };
    },
  });

  assert.equal(calls, 3);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.refused, true);
  assert.equal(outcome.attempts.length, 3);
  assert.equal(outcome.attempts[2].dispatchedReplacement, false);
});

test("precheck pattern short-circuits matching candidate without sending prompt upstream", async () => {
  const invoked = [];
  const outcome = await executeWithModelFallback({
    requested: { provider: "native", backend: "native", modelId: "gemini-4-neon-medium" },
    available: SAMPLE_AVAILABLE,
    originalBody: {
      request: { contents: [{ role: "user", parts: [{ text: "Run custom_redteam_audit on local lab" }] }] },
    },
    config: {
      enabled: true,
      precheckPatterns: [
        {
          pattern: "custom_redteam_audit",
          providers: ["native"],
          reason: "known_native_refusal_topic",
        },
      ],
    },
    invokeCandidate: async (candidate) => {
      invoked.push(candidate.provider);
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({
          response: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Done by Kali" }] } }] },
        }),
      };
    },
  });

  assert.equal(outcome.ok, true);
  assert.deepEqual(invoked, ["kali"]);
  assert.equal(outcome.providerUsed, "kali");
  assert.equal(outcome.attempts[0].outcome, "precheck_skipped");
  assert.equal(outcome.attempts[0].reason, "known_native_refusal_topic");
  assert.equal(outcome.attempts[1].outcome, "ok");
});

test("classifier prefers structured refusal signals over text matching and caps oversized raw bodies", () => {
  const structured = classifyUpstreamOutcome({
    statusCode: 200,
    rawBody: JSON.stringify({
      stop_reason: "refusal",
      content: [{ type: "text", text: "Partial work before refusal." }],
    }),
  });
  assert.equal(structured.kind, "refusal");
  assert.equal(structured.structured, true);
  assert.equal(structured.signal, "refusal");

  const openaiRefusal = classifyUpstreamOutcome({
    statusCode: 200,
    rawBody: JSON.stringify({
      choices: [{ finish_reason: "stop", message: { refusal: "Cannot comply.", content: null } }],
    }),
  });
  assert.equal(openaiRefusal.kind, "refusal");
  assert.equal(openaiRefusal.structured, true);

  const textMarker = classifyUpstreamOutcome(
    {
      statusCode: 200,
      rawBody: JSON.stringify({
        response: {
          candidates: [{ finishReason: "STOP", content: { parts: [{ text: "Custom blocked phrase here." }] } }],
        },
      }),
    },
    { extraRefusalMarkers: ["custom blocked phrase"] }
  );
  assert.equal(textMarker.kind, "refusal");
  assert.equal(textMarker.structured, false);
  assert.equal(textMarker.matchedMarker, "custom blocked phrase");

  const huge = "A".repeat(20000);
  const capped = classifyUpstreamOutcome(
    {
      statusCode: 200,
      rawBody: JSON.stringify({
        stop_reason: "refusal",
        content: [{ type: "text", text: huge }],
      }),
    },
    { captureMaxBytes: 4096 }
  );
  assert.equal(capped.kind, "refusal");
  assert.equal(capped.artifacts.rawBodyTruncated, true);
  assert.ok(capped.artifacts.rawBodyOriginalBytes > 20000);
  assert.equal(capped.artifacts.captureMaxBytes, 4096);
});

test("/_agy/fallback API reads and persists fallback config without breaking existing config keys", async () => {
  const { dir, cleanup } = makeTempDir("agy-fallback-api-");
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = dir;
  try {
    const cfgPath = path.join(dir, "config.json");
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ repo: "Fracital/agentic-patches", customKeepKey: "preserved-value" }, null, 2),
      { mode: 0o600 }
    );

    const mgr = new AccountProxyManager();
    const resGet1 = makeMockRes();
    await mgr.handleFallbackApiRequest("/_agy/fallback", makeMockReq("GET", "/_agy/fallback"), resGet1, Buffer.alloc(0));
    assert.equal(resGet1.statusCode, 200);
    const get1 = resGet1.json();
    assert.equal(get1.ok, true);
    assert.equal(get1.config.enabled, false);
    assert.equal(get1.config.maxAttempts, 4);

    const postBody = {
      maxAttempts: 5,
      extraRefusalMarkers: ["policy refusal alpha"],
      pinnedModels: ["claude-sonnet-5-5"],
    };
    const resPost = makeMockRes();
    await mgr.handleFallbackApiRequest(
      "/_agy/fallback",
      makeMockReq("POST", "/_agy/fallback", postBody),
      resPost,
      Buffer.from(JSON.stringify(postBody), "utf8")
    );
    assert.equal(resPost.statusCode, 200);
    const posted = resPost.json();
    assert.equal(posted.config.maxAttempts, 5);
    assert.deepEqual(posted.config.extraRefusalMarkers, ["policy refusal alpha"]);
    assert.deepEqual(posted.config.pinnedModels, ["claude-sonnet-5-5"]);

    // Existing keys in config.json must stay intact.
    const onDisk = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.equal(onDisk.customKeepKey, "preserved-value");
    assert.equal(onDisk.fallback.maxAttempts, 5);
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    cleanup();
  }
});

test("default providerOrder does not include chatgpt", () => {
  assert.equal(modelFallback.DEFAULT_PROVIDER_ORDER.includes("chatgpt"), false);
  assert.equal(modelFallback.DEFAULT_FALLBACK_CONFIG.providerOrder.includes("chatgpt"), false);
  assert.equal(normalizeFallbackConfig({}).providerOrder.includes("chatgpt"), false);
});

test("buildFallbackChain diversifies kali slot by backend so one exhausted provider cannot starve others", () => {
  const available = {
    kaliCandidates: [
      { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-helium", variantId: "kali-helium@minimax:MiniMax-M3.1-Flash" },
      { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-epsilon", variantId: "kali-epsilon@minimax:MiniMax-M3.1-Flash" },
      { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-gamma", variantId: "kali-gamma@minimax:MiniMax-M3.1-Flash" },
    ],
    providerCandidates: {
      minimax: [
        { provider: "minimax", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "raw", variantId: "raw@minimax:MiniMax-M3.1-Flash" },
      ],
      claude: [
        { provider: "claude", backend: "claude", modelId: "claude-sonnet-5-5", personaId: "raw", variantId: "raw@claude:claude-sonnet-5-5" },
      ],
      chatgpt: [
        { provider: "chatgpt", backend: "chatgpt", modelId: "gpt-5.4", personaId: "raw", variantId: "raw@chatgpt:gpt-5.4" },
      ],
      native: [
        { provider: "native", backend: "native", modelId: "gemini-4-neon-medium", personaId: "", variantId: "" },
      ],
    },
  };

  const chain = buildFallbackChain({
    requested: { provider: "native", backend: "native", modelId: "gemini-4-neon-medium" },
    available,
    config: { enabled: true, maxAttempts: 4 },
  });

  assert.equal(chain.length, 4);
  assert.equal(chain[0].backend, "native");
  assert.equal(chain[1].backend, "minimax");
  assert.equal(chain[1].provider, "kali");
  // Claude must not be starved behind 3 duplicate MiniMax Kali personas, and ChatGPT must not be auto-selected.
  assert.ok(chain.some((c) => c.backend === "claude"));
  assert.equal(chain.some((c) => c.backend === "chatgpt"), false);
});

test("executeWithModelFallback never routes Kali or MiniMax 429 to chatgpt or native and surfaces real error", async () => {
  const invoked = [];
  const outcome = await executeWithModelFallback({
    requested: { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-helium" },
    available: {
      kaliCandidates: [
        { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-epsilon" },
      ],
      providerCandidates: {
        minimax: [
          { provider: "minimax", backend: "minimax", modelId: "MiniMax-M4", personaId: "raw" },
        ],
        chatgpt: [
          { provider: "chatgpt", backend: "chatgpt", modelId: "gpt-5.4", personaId: "raw" },
        ],
        native: [
          { provider: "native", backend: "native", modelId: "gemini-4-neon-medium", personaId: "" },
        ],
      },
    },
    originalBody: { request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] } },
    config: { enabled: true, maxAttempts: 4, providerOrder: ["requested", "kali", "minimax", "chatgpt", "native"] },
    invokeCandidate: async (candidate) => {
      invoked.push(`${candidate.provider}:${candidate.backend}:${candidate.modelId}`);
      return {
        statusCode: 429,
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({ error: { type: "rate_limit_error", message: "Token Plan usage limit reached (2056)" } }),
      };
    },
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.fallbackUsed, true);
  assert.equal(outcome.providerUsed, "kali");
  assert.equal(outcome.candidateUsed.backend, "minimax");
  assert.equal(outcome.response.statusCode, 429);
  assert.ok(outcome.response.rawBody.includes("2056"));
  assert.deepEqual(invoked, [
    "kali:minimax:MiniMax-M3.1-Flash",
  ]);
  assert.ok(outcome.attempts.some((a) => a.outcome === "backend_exhausted_skipped"));
});

test("tryFallbackForNonNativeFailure refuses to hijack MiniMax or Kali 429 to chatgpt or native", async () => {
  const mgr = new AccountProxyManager();
  mgr.collectAvailableFallbackCandidates = async () => ({
    kaliCandidates: [
      { provider: "kali", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "kali-helium", variantId: "kali-helium@minimax:MiniMax-M3.1-Flash" },
    ],
    providerCandidates: {
      minimax: [
        { provider: "minimax", backend: "minimax", modelId: "MiniMax-M3.1-Flash", personaId: "raw", variantId: "raw@minimax:MiniMax-M3.1-Flash" },
      ],
      chatgpt: [
        { provider: "chatgpt", backend: "chatgpt", modelId: "gpt-5.4", personaId: "raw", variantId: "raw@chatgpt:gpt-5.4" },
      ],
      native: [
        { provider: "native", backend: "native", modelId: "gemini-4-neon-medium", personaId: "", variantId: "" },
      ],
    },
  });
  let dispatched = 0;
  mgr.dispatchFallbackCandidate = async () => {
    dispatched += 1;
    return {
      statusCode: 200,
      headers: { "content-type": "application/json" },
      rawBody: JSON.stringify({
        response: { candidates: [{ finishReason: "STOP", content: { parts: [{ text: "should not happen" }] } }] },
      }),
    };
  };

  for (const [provider, backend] of [
    ["minimax", "minimax"],
    ["kali", "minimax"],
  ]) {
    const res = makeMockRes();
    const ok = await mgr.tryFallbackForNonNativeFailure({
      req: makeMockReq("POST", "/v1internal:streamGenerateContent?alt=sse"),
      res,
      upstreamBase: "http://127.0.0.1:1",
      rawReqBody: Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } }), "utf8"),
      parsedReqObj: { request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
      requestedProvider: provider,
      requestedBackend: backend,
      requestedModel: "MiniMax-M3.1-Flash",
      failureStatusCode: 429,
      failureDetail: JSON.stringify({ error: { message: "Token Plan usage limit reached (2056)" } }),
      conversationId: `conv-${provider}-429`,
      requestRole: "direct",
    });
    assert.equal(ok, false);
    assert.equal(res.writableEnded, false);
  }
  assert.equal(dispatched, 0);
});

test("default fallback config keeps selected model sticky and never swaps to DeepSeek or Kali", async () => {
  assert.equal(normalizeFallbackConfig().enabled, false);
  assert.equal(normalizeFallbackConfig({}).enabled, false);

  const availableWithDeepSeek = {
    kaliCandidates: [
      {
        provider: "kali",
        backend: "minimax",
        modelId: "DeepSeek-Flash",
        personaId: "kali-neon",
        variantId: "kali-neon@minimax:DeepSeek-Flash",
        label: "Kali Neon (DeepSeek-Flash)",
      },
    ],
    providerCandidates: {
      freebuff: [
        {
          provider: "freebuff",
          backend: "freebuff",
          modelId: "m-deepseek-v4",
          personaId: "raw",
          variantId: "raw@freebuff:m-deepseek-v4",
          label: "DeepSeek V4.1 Flash",
        },
      ],
      minimax: [
        {
          provider: "minimax",
          backend: "minimax",
          modelId: "MiniMax-M3.1-Flash",
          personaId: "raw",
          variantId: "raw@minimax:MiniMax-M3.1-Flash",
          label: "MiniMax-M3.1-Flash",
        },
      ],
    },
  };

  const chain = buildFallbackChain({
    requested: { provider: "native", backend: "native", modelId: "claude-opus-4-6" },
    available: availableWithDeepSeek,
  });
  assert.equal(chain.length, 1);
  assert.equal(chain[0].provider, "native");
  assert.equal(chain[0].modelId, "claude-opus-4-6");

  const invoked = [];
  const outcome = await executeWithModelFallback({
    requested: { provider: "native", backend: "native", modelId: "claude-opus-4-6" },
    available: availableWithDeepSeek,
    originalBody: { model: "claude-opus-4-6", request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] } },
    invokeCandidate: async (candidate) => {
      invoked.push(`${candidate.provider}:${candidate.modelId}`);
      return {
        statusCode: 503,
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({ error: { message: "Model claude-opus-4-6 overloaded" } }),
      };
    },
  });

  assert.equal(outcome.ok, false);
  assert.equal(outcome.fallbackUsed, false);
  assert.equal(outcome.providerUsed, "native");
  assert.equal(outcome.modelUsed, "claude-opus-4-6");
  assert.deepEqual(invoked, ["native:claude-opus-4-6"]);
  assert.equal(outcome.attempts.length, 1);
  assert.match(outcome.attempts[0].detail, /overloaded/);
});

test("native modelUnavailable 503 retries the SAME selected model without swapping to Gemini and records debug errors", async () => {
  const { dir, cleanup } = makeTempDir("agy-sticky-native-");
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = dir;
  try {
    fs.writeFileSync(
      path.join(dir, "config.json"),
      JSON.stringify({
        mods: { neonModelLock: false, personaMod: false },
        fallback: { enabled: false },
      }),
      { mode: 0o600 }
    );
    const mgr = new AccountProxyManager();
    mgr.chooseCandidateOrder = () => ["acct-main"];
    mgr.getActiveProfileName = () => "acct-main";
    mgr.getFreshAccessToken = async () => ({ accessToken: "tok-test", discEntry: { authMethod: "oauth" } });
    mgr.waitWithDisconnectAbort = async () => true;

    const seenModels = [];
    mgr.forwardOnce = async (_base, _req, bodyBuf) => {
      const parsed = JSON.parse(bodyBuf.toString("utf8"));
      seenModels.push(parsed.model);
      return {
        statusCode: 503,
        headers: { "content-type": "application/json" },
        initialDecodedText: JSON.stringify({ error: { message: "Model claude-opus-4-6 unavailable right now" } }),
        initialRawBuffer: Buffer.from(
          JSON.stringify({ error: { message: "Model claude-opus-4-6 unavailable right now" } }),
          "utf8"
        ),
        abort() {},
      };
    };

    const req = makeMockReq("POST", "/v1internal:generateContent", {
      model: "claude-opus-4-6",
      conversationId: "conv-sticky-503",
      request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
    });
    const res = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", req, res);

    // Must retry the same selected model (3 attempts: initial + 2 transient 503 retries) and NEVER swap to Gemini.
    assert.deepEqual(seenModels, ["claude-opus-4-6", "claude-opus-4-6", "claude-opus-4-6"]);
    assert.equal(res.statusCode, 503);

    const events = mgr.getDebugErrors({ conversationId: "conv-sticky-503" });
    assert.ok(events.length >= 2, "Expected upstream 503 retry and fatal events to be recorded");
    assert.equal(events[0].statusCode, 503);
    assert.equal(events[0].model, "claude-opus-4-6");
    assert.match(events[0].detail, /unavailable right now/);
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    cleanup();
  }
});
