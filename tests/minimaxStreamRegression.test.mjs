import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { EventEmitter } from "node:events";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const personaModPath = path.join(__dirname, "..", "patches", "antigravity", "personaMod.js");

function makeMockRes() {
  const res = new EventEmitter();
  res.statusCode = 0;
  res.headers = null;
  res.chunks = [];
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.writeHead = (code, headers) => {
    res.statusCode = code;
    res.headers = headers || {};
    res.headersSent = true;
  };
  res.write = (chunk) => {
    res.chunks.push(Buffer.isBuffer(chunk) ? chunk.toString("utf8") : String(chunk));
  };
  res.end = (chunk) => {
    if (chunk !== undefined) res.write(chunk);
    res.writableEnded = true;
    res.emit("finish");
  };
  return res;
}

function makeSseResponse(events) {
  const payload = events.map((e) => `event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`).join("");
  const encoder = new TextEncoder();
  const stream = new ReadableStream({
    start(controller) {
      controller.enqueue(encoder.encode(payload));
      controller.close();
    },
  });
  return new Response(stream, {
    status: 200,
    headers: { "content-type": "text/event-stream" },
  });
}

test("handleMinimaxProxyRequest streams Anthropic SSE text without throwing ReferenceError", async () => {
  const res = makeMockRes();
  const reqObj = {
    request: {
      contents: [{ role: "user", parts: [{ text: "Say pong" }] }],
    },
  };
  const fetchImpl = async () =>
    makeSseResponse([
      {
        event: "message_start",
        data: {
          type: "message_start",
          message: {
            model: "MiniMax-M3.1-Flash",
            usage: { input_tokens: 12, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          },
        },
      },
      {
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "text_delta", text: "pong" },
        },
      },
      {
        event: "message_delta",
        data: {
          type: "message_delta",
          delta: { stop_reason: "end_turn" },
          usage: { output_tokens: 1 },
        },
      },
    ]);

  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqBody: Buffer.from(JSON.stringify(reqObj), "utf8"),
    reqObj,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    region: "en",
    req: null,
    res,
    fetchImpl,
    usageLogPath: null,
    enableWafStageCache: false,
  });

  assert.equal(result.statusCode, 200);
  assert.equal(res.statusCode, 200);
  assert.equal(res.writableEnded, true);
  const body = res.chunks.join("");
  assert.match(body, /"text":"pong"/);
  assert.match(body, /"finishReason":"STOP"/);
});

test("handleMinimaxProxyRequest streams Anthropic SSE tool_use without throwing ReferenceError", async () => {
  const res = makeMockRes();
  const reqObj = {
    request: {
      contents: [{ role: "user", parts: [{ text: "Call ping tool" }] }],
      tools: [
        {
          functionDeclarations: [
            {
              name: "ping",
              description: "Ping host",
              parameters: { type: "object", properties: { host: { type: "string" } } },
            },
          ],
        },
      ],
    },
  };
  const fetchImpl = async () =>
    makeSseResponse([
      {
        event: "message_start",
        data: {
          type: "message_start",
          message: {
            model: "MiniMax-M3.1-Flash",
            usage: { input_tokens: 20, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 },
          },
        },
      },
      {
        event: "content_block_start",
        data: {
          type: "content_block_start",
          index: 0,
          content_block: { type: "tool_use", id: "call_1", name: "ping", input: {} },
        },
      },
      {
        event: "content_block_delta",
        data: {
          type: "content_block_delta",
          index: 0,
          delta: { type: "input_json_delta", partial_json: '{"host":"example.com"}' },
        },
      },
      {
        event: "content_block_stop",
        data: { type: "content_block_stop", index: 0 },
      },
      {
        event: "message_delta",
        data: {
          type: "message_delta",
          delta: { stop_reason: "tool_use" },
          usage: { output_tokens: 8 },
        },
      },
    ]);

  const result = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqBody: Buffer.from(JSON.stringify(reqObj), "utf8"),
    reqObj,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    region: "en",
    req: null,
    res,
    fetchImpl,
    usageLogPath: null,
    enableWafStageCache: false,
  });

  assert.equal(result.statusCode, 200);
  const body = res.chunks.join("");
  assert.match(body, /"name":"ping"/);
  assert.match(body, /"host":"example\.com"/);
});

test("personaMod only references isBrowserSession inside handleAiStudioProxyRequest", () => {
  const src = fs.readFileSync(personaModPath, "utf8");
  const aiStart = src.indexOf("async function handleAiStudioProxyRequest(");
  assert.ok(aiStart > 0, "handleAiStudioProxyRequest must exist");
  const aiEnd = src.indexOf("\nasync function ", aiStart + 10);
  assert.ok(aiEnd > aiStart, "handleAiStudioProxyRequest end must exist");

  const before = src.slice(0, aiStart);
  const after = src.slice(aiEnd);
  assert.equal(before.includes("isBrowserSession"), false, "isBrowserSession leaked before handleAiStudioProxyRequest");
  assert.equal(after.includes("isBrowserSession"), false, "isBrowserSession leaked after handleAiStudioProxyRequest");
  assert.equal(src.slice(aiStart, aiEnd).includes("isBrowserSession"), true, "handleAiStudioProxyRequest must keep isBrowserSession");
});
