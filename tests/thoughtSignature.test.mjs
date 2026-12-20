import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const toolCompat = require("../patches/antigravity/toolCompat.js");
const accountProxy = require("../patches/antigravity/accountProxy.js");

const VALID_GEMINI_SIG_1 =
  "EoYBCkYICxABGhxzd2FybS13b3JrZXItdGhvdWdodC1zaWduYXR1cmUtMDEyMzQ1Njc4OWFiY2RlZg==";
const VALID_GEMINI_SIG_2 =
  "CjkBCjUICxACGhlwb3NpdGlvbi0yLXJ1bi1jb21tYW5kLXNpZ25hdHVyZS11cmxTYWZlXzAxMjM0NTY3";
const MINIMAX_HEX_SIG =
  "a1b2c3d4e5f60718293a4b5c6d7e8f90a1b2c3d4e5f60718293a4b5c6d7e8f90";
const CLAUDE_BASE64_SIG =
  "Eq0BCkYICxgCKkBjbGF1ZGUtYW50aHJvcGljLXRoaW5raW5nLXNpZ25hdHVyZS1leGFtcGxlLTEyMzQ1Njc4OTA=";

test("isValidGeminiThoughtSignature accepts valid Gemini base64 and bypass tokens and rejects hex/malformed", () => {
  assert.equal(toolCompat.isValidGeminiThoughtSignature(VALID_GEMINI_SIG_1), true);
  assert.equal(toolCompat.isValidGeminiThoughtSignature(VALID_GEMINI_SIG_2), true);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("skip_thought_signature_validator"), true);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("context_engineering_is_the_way_to_go"), true);

  // MiniMax hex signatures must be rejected even when length is a multiple of 4.
  assert.equal(toolCompat.isValidGeminiThoughtSignature(MINIMAX_HEX_SIG), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature(MINIMAX_HEX_SIG.toUpperCase()), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("deadbeefcafebabe0123456789abcdef"), false);

  // Short, empty, malformed, or non-string inputs must be rejected.
  assert.equal(toolCompat.isValidGeminiThoughtSignature(""), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("sig1"), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("sig-abc123"), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("not valid base64!@#$%^&*()"), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("abcdefghijklmnopq"), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature("abc=defghijklmnop"), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature(null), false);
  assert.equal(toolCompat.isValidGeminiThoughtSignature(12345), false);
});

test("sanitizeGeminiThoughtSignatures preserves valid Gemini signatures untouched on text and functionCall parts", () => {
  const contents = [
    { role: "user", parts: [{ text: "run tests" }] },
    {
      role: "model",
      parts: [
        { thought: true, text: "checking workspace", thoughtSignature: VALID_GEMINI_SIG_1 },
        { text: "Running command." },
        {
          functionCall: { id: "call_1", name: "default_api:run_command", args: { CommandLine: "npm test" } },
          thoughtSignature: VALID_GEMINI_SIG_2,
        },
        {
          // Parallel function call in the same model turn does not require a second signature.
          functionCall: { id: "call_2", name: "default_api:read_file", args: { Path: "/tmp/a" } },
        },
      ],
    },
  ];

  const res = toolCompat.sanitizeGeminiThoughtSignatures(contents);
  assert.equal(res.changed, false);
  assert.equal(res.contents, contents);
  assert.equal(res.contents[1].parts[0].thoughtSignature, VALID_GEMINI_SIG_1);
  assert.equal(res.contents[1].parts[2].thoughtSignature, VALID_GEMINI_SIG_2);
  assert.equal("thoughtSignature" in res.contents[1].parts[3], false);
});

test("sanitizeGeminiThoughtSignatures strips foreign hex signatures and repairs missing functionCall signatures", () => {
  const cache = new Map();
  const convId = "conv-swarm-worker-1";

  // Turn 1: observe a valid Gemini signature on a functionCall so it is cached.
  const firstTurn = [
    {
      role: "model",
      parts: [
        {
          functionCall: { id: "fc_run_1", name: "default_api:run_command", args: { CommandLine: "ls" } },
          thoughtSignature: VALID_GEMINI_SIG_2,
        },
      ],
    },
  ];
  const firstRes = toolCompat.sanitizeGeminiThoughtSignatures(firstTurn, {
    signatureCache: cache,
    conversationId: convId,
  });
  assert.equal(firstRes.changed, false);

  // Turn 2: foreign hex on text, missing sig on cached call fc_run_1, and hex sig on uncached call fc_run_2.
  const secondTurn = [
    {
      role: "model",
      parts: [
        { thought: true, text: "minimax thought", thoughtSignature: MINIMAX_HEX_SIG },
        { functionCall: { id: "fc_run_1", name: "default_api:run_command", args: { CommandLine: "ls" } } },
      ],
    },
    {
      role: "user",
      parts: [{ functionResponse: { id: "fc_run_1", name: "default_api:run_command", response: { ok: true } } }],
    },
    {
      role: "model",
      parts: [
        {
          functionCall: { id: "fc_run_2", name: "default_api:run_command", args: { CommandLine: "pwd" } },
          thoughtSignature: MINIMAX_HEX_SIG,
        },
      ],
    },
  ];

  const secondRes = toolCompat.sanitizeGeminiThoughtSignatures(secondTurn, {
    signatureCache: cache,
    conversationId: convId,
  });
  assert.equal(secondRes.changed, true);
  assert.equal("thoughtSignature" in secondRes.contents[0].parts[0], false);
  // Cached signature is restored for fc_run_1.
  assert.equal(secondRes.contents[0].parts[1].thoughtSignature, VALID_GEMINI_SIG_2);
  // Uncached fc_run_2 gets the documented Gemini bypass token instead of a hex signature or missing signature.
  assert.equal(secondRes.contents[2].parts[0].thoughtSignature, toolCompat.GEMINI_THOUGHT_SIG_BYPASS);
});

test("reconcileGeminiToolTurns preserves valid Gemini thoughtSignature and drops foreign hex signatures", () => {
  const reconciled = toolCompat.reconcileGeminiToolTurns([
    {
      role: "model",
      parts: [
        {
          functionCall: { id: "c1", name: "default_api:run_command", args: { cmd: "echo ok" } },
          thoughtSignature: VALID_GEMINI_SIG_1,
        },
      ],
    },
    {
      role: "user",
      parts: [{ functionResponse: { id: "c1", name: "default_api:run_command", response: { out: "ok" } } }],
    },
    {
      role: "model",
      parts: [
        {
          functionCall: { id: "c2", name: "default_api:read_file", args: { path: "/tmp/x" } },
          thoughtSignature: MINIMAX_HEX_SIG,
        },
      ],
    },
    {
      role: "user",
      parts: [{ functionResponse: { id: "c2", name: "default_api:read_file", response: { text: "hi" } } }],
    },
  ]);

  assert.equal(reconciled[0].parts[0].thoughtSignature, VALID_GEMINI_SIG_1);
  assert.equal("thoughtSignature" in reconciled[2].parts[0], false);
});

test("rewriteThirdPartyFallbackBody strips foreign signatures and stamps bypass token on functionCall parts", () => {
  const claudePayload = {
    model: "claude-sonnet-4-6",
    request: {
      contents: [
        { role: "user", parts: [{ text: "check status" }] },
        {
          role: "model",
          parts: [
            { thought: true, text: "thinking", thoughtSignature: CLAUDE_BASE64_SIG },
            {
              functionCall: { id: "toolu_1", name: "default_api:run_command", args: { CommandLine: "git status" } },
              thoughtSignature: CLAUDE_BASE64_SIG,
            },
          ],
        },
      ],
    },
  };

  const outBuf = accountProxy.rewriteThirdPartyFallbackBody(
    "/v1internal:streamGenerateContent?alt=sse",
    Buffer.from(JSON.stringify(claudePayload), "utf8")
  );
  assert.ok(outBuf);
  const out = JSON.parse(outBuf.toString("utf8"));
  assert.equal(out.model, "gemini-4-neon-medium");
  assert.equal("thoughtSignature" in out.request.contents[1].parts[0], false);
  assert.equal(out.request.contents[1].parts[1].thoughtSignature, toolCompat.GEMINI_THOUGHT_SIG_BYPASS);
});

test("rewriteLockedGenerateBody detects both camelCase thoughtSignature and snake_case thought_signature", () => {
  const snakePayload = {
    model: "gemini-4-carbon-medium",
    request: {
      contents: [
        {
          role: "model",
          parts: [
            {
              function_call: { name: "default_api:run_command", args: {} },
              thought_signature: VALID_GEMINI_SIG_1,
            },
          ],
        },
      ],
    },
  };
  const input = Buffer.from(JSON.stringify(snakePayload), "utf8");
  const outBuf = accountProxy.rewriteLockedGenerateBody("/v1internal:streamGenerateContent?alt=sse", input);
  const out = JSON.parse(outBuf.toString("utf8"));
  assert.equal(out.model, "gemini-4-carbon-medium");
  assert.equal(out.request.contents[0].parts[0].thought_signature, VALID_GEMINI_SIG_1);
});

test("accountProxy discarded-generation retry preserves valid Gemini thoughtSignature on functionCall parts", async () => {
  const seenBodies = [];
  const upstream = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      seenBodies.push(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (seenBodies.length === 1) {
        // Trigger isDiscardedGenerationResponse on attempt 1 (SSE, matching real Antigravity).
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        res.end(
          `data: ${JSON.stringify({
            response: {
              candidates: [{ finishReason: "OTHER", content: { role: "model", parts: [] } }],
            },
          })}\n\n`
        );
        return;
      }
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.end(
        `data: ${JSON.stringify({
          response: {
            candidates: [{ finishReason: "STOP", content: { role: "model", parts: [{ text: "done" }] } }],
          },
        })}\n\n`
      );
    });
  });

  await new Promise((resolve) => upstream.listen(0, "127.0.0.1", resolve));
  const upstreamPort = upstream.address().port;
  const upstreamBase = `http://127.0.0.1:${upstreamPort}`;

  const mgr = new accountProxy.AccountProxyManager();
  mgr.getAgenticConfig = () => ({ mods: { neonModelLock: false }, personaMod: { enabled: false } });
  mgr.getPersonaSettings = () => ({ enabled: false, activeVariantId: "", thinkingLevel: "", threadVariants: {} });
  mgr.chooseCandidateOrder = () => ["acct-1"];
  mgr.getFreshAccessToken = async () => ({ accessToken: "fake-token" });
  mgr.getActiveProfileName = () => "acct-1";
  mgr.waitWithDisconnectAbort = async () => true;
  mgr.recordLastRoute = () => {};

  const proxyServer = http.createServer((req, res) => {
    mgr.handleProxyRequest(upstreamBase, req, res).catch((err) => {
      if (!res.headersSent) res.writeHead(500);
      res.end(String(err));
    });
  });
  await new Promise((resolve) => proxyServer.listen(0, "127.0.0.1", resolve));
  const proxyPort = proxyServer.address().port;

  try {
    const payload = {
      model: "gemini-4-neon-medium",
      request: {
        contents: [
          { role: "user", parts: [{ text: "inspect repo" }] },
          {
            role: "model",
            parts: [
              { thought: true, text: "step 1", thoughtSignature: VALID_GEMINI_SIG_1 },
              { text: "Running command" },
              {
                functionCall: { id: "call_pos2", name: "default_api:run_command", args: { CommandLine: "pwd" } },
                thoughtSignature: VALID_GEMINI_SIG_2,
              },
            ],
          },
          {
            role: "user",
            parts: [{ functionResponse: { id: "call_pos2", name: "default_api:run_command", response: { out: "/" } } }],
          },
        ],
      },
    };

    const resp = await fetch(`http://127.0.0.1:${proxyPort}/v1internal:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    assert.equal(resp.status, 200);
    await resp.text();
    assert.equal(seenBodies.length, 2);
    // Both initial attempt and discarded-generation retry must keep the valid Gemini signature intact.
    assert.equal(seenBodies[0].request.contents[1].parts[2].thoughtSignature, VALID_GEMINI_SIG_2);
    assert.equal(seenBodies[1].request.contents[1].parts[0].thoughtSignature, VALID_GEMINI_SIG_1);
    assert.equal(seenBodies[1].request.contents[1].parts[2].thoughtSignature, VALID_GEMINI_SIG_2);

    // Outbound Gemini request with foreign hex signature and missing functionCall signature
    // must strip the hex signature and stamp the bypass token before hitting upstream.
    const dirtyPayload = {
      model: "gemini-4-neon-medium",
      request: {
        contents: [
          {
            role: "model",
            parts: [
              { thought: true, text: "from minimax", thoughtSignature: MINIMAX_HEX_SIG },
              { functionCall: { id: "call_dirty", name: "default_api:run_command", args: { CommandLine: "id" } } },
            ],
          },
          {
            role: "user",
            parts: [{ functionResponse: { id: "call_dirty", name: "default_api:run_command", response: { out: "ok" } } }],
          },
        ],
      },
    };
    const resp2 = await fetch(`http://127.0.0.1:${proxyPort}/v1internal:streamGenerateContent?alt=sse`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(dirtyPayload),
    });
    assert.equal(resp2.status, 200);
    await resp2.text();
    assert.equal(seenBodies.length, 3);
    assert.equal("thoughtSignature" in seenBodies[2].request.contents[0].parts[0], false);
    assert.equal(
      seenBodies[2].request.contents[0].parts[1].thoughtSignature,
      toolCompat.GEMINI_THOUGHT_SIG_BYPASS
    );
  } finally {
    proxyServer.closeAllConnections?.();
    upstream.closeAllConnections?.();
    await new Promise((resolve) => proxyServer.close(resolve));
    await new Promise((resolve) => upstream.close(resolve));
  }
});
