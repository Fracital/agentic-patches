import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  parseInputTokenLimitExceeded,
  trimOverLimitGeminiPayload,
} = require("../patches/antigravity/accountProxy.js");

test("parseInputTokenLimitExceeded parses exact Google HTTP 400 payload and ignores others", () => {
  const errPayload = JSON.stringify({
    error: {
      code: 400,
      message:
        "The input token count exceeds the maximum number of tokens allowed (1048576); input token count: 1179816.",
      status: "INVALID_ARGUMENT",
    },
  });
  assert.deepEqual(parseInputTokenLimitExceeded(errPayload), {
    limit: 1048576,
    actual: 1179816,
  });
  assert.equal(parseInputTokenLimitExceeded('{"error":{"message":"Invalid JSON"}}'), null);
  assert.equal(parseInputTokenLimitExceeded(""), null);
});

test("trimOverLimitGeminiPayload trims wrapped request.contents preserving atomic function pairs and roles", () => {
  const big = "x".repeat(4000);
  const payload = {
    request: {
      contents: [
        { role: "user", parts: [{ text: "Initial task prompt" }] },
        { role: "model", parts: [{ text: `resp1 ${big}` }] },
        { role: "user", parts: [{ text: `follow2 ${big}` }] },
        { role: "model", parts: [{ functionCall: { name: "run", args: { cmd: big } } }] },
        { role: "user", parts: [{ functionResponse: { name: "run", response: { out: big } } }] },
        { role: "model", parts: [{ text: `resp2 ${big}` }] },
        { role: "user", parts: [{ text: `follow3 ${big}` }] },
        { role: "model", parts: [{ text: `resp3 ${big}` }] },
        { role: "user", parts: [{ text: "/compact" }] },
      ],
    },
  };
  const before = Buffer.from(JSON.stringify(payload), "utf8");
  const trimmed = trimOverLimitGeminiPayload(before, 1048576, 1500000, 0);
  assert.ok(trimmed);
  assert.ok(trimmed.droppedTurns > 0);
  assert.ok(trimmed.buf.length < before.length);

  const out = JSON.parse(trimmed.buf.toString("utf8"));
  const c = out.request.contents;
  assert.equal(c[0].parts[0].text, "Initial task prompt");
  assert.equal(c[c.length - 1].parts[0].text, "/compact");

  for (let i = 0; i < c.length; i += 1) {
    if (i > 0) {
      assert.notEqual(c[i].role, c[i - 1].role, `adjacent duplicate role at ${i}`);
    }
    const isFuncResp = c[i].parts.every((p) => p.functionResponse || p.function_response);
    if (isFuncResp) {
      assert.ok(i > 0, "functionResponse cannot be first");
      assert.ok(
        c[i - 1].parts.some((p) => p.functionCall || p.function_call),
        "functionResponse must stay paired with preceding functionCall"
      );
    }
  }
});

test("trimOverLimitGeminiPayload strips inlineData and huge tool output on top-level contents", () => {
  const hugeImg = "A".repeat(40000);
  const hugeOut = "B".repeat(30000);
  const payload = {
    contents: [
      { role: "user", parts: [{ inlineData: { mimeType: "image/png", data: hugeImg } }] },
      { role: "model", parts: [{ functionCall: { name: "read", args: {} } }] },
      { role: "user", parts: [{ functionResponse: { name: "read", response: { data: hugeOut } } }] },
      { role: "model", parts: [{ text: "ok" }] },
      { role: "user", parts: [{ text: "Keep this final prompt" }] },
    ],
  };
  const before = Buffer.from(JSON.stringify(payload), "utf8");
  const trimmed = trimOverLimitGeminiPayload(before, 1048576, 1800000, 1);
  assert.ok(trimmed);
  assert.ok(trimmed.strippedParts > 0 || trimmed.droppedTurns > 0);
  assert.ok(trimmed.buf.length < before.length);
  const out = JSON.parse(trimmed.buf.toString("utf8"));
  assert.equal(out.contents[out.contents.length - 1].parts[0].text, "Keep this final prompt");
});
