import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";
import zlib from "node:zlib";

const require = createRequire(import.meta.url);
const {
  parseInputTokenLimitExceeded,
  trimOverLimitGeminiPayload,
  isBareGoalClearRequest,
} = require("../patches/antigravity/accountProxy.js");

function assertValidGeminiContents(c) {
  assert.ok(Array.isArray(c) && c.length > 0, "contents must be non-empty");
  assert.equal(c[0].role, "user", "contents must start with user role");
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
}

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
  assert.match(c[0].parts[0].text, /^\[Context trimmed from start by agy-account-proxy:/);
  assert.notEqual(c[0].parts[0].text, "Initial task prompt");
  assert.equal(c[c.length - 1].parts[0].text, "/compact");
  assertValidGeminiContents(c);
});

test("trimOverLimitGeminiPayload trims single prompt with 40 tool-call pairs from start without orphan responses", () => {
  const chunk = "t".repeat(3000);
  const contents = [{ role: "user", parts: [{ text: "Initial huge task prompt" }] }];
  for (let i = 0; i < 40; i += 1) {
    contents.push({
      role: "model",
      parts: [{ functionCall: { name: "run_cmd", args: { idx: i, body: chunk } } }],
    });
    contents.push({
      role: "user",
      parts: [{ functionResponse: { name: "run_cmd", response: { idx: i, out: chunk } } }],
    });
  }
  const before = Buffer.from(JSON.stringify({ request: { contents } }), "utf8");
  const trimmed = trimOverLimitGeminiPayload(before, 1048576, 1600000, 0);
  assert.ok(trimmed);
  assert.ok(trimmed.droppedTurns >= 3, "should drop initial prompt and oldest tool pairs");
  assert.ok(trimmed.buf.length < before.length);

  const out = JSON.parse(trimmed.buf.toString("utf8"));
  const c = out.request.contents;
  assert.match(c[0].parts[0].text, /^\[Context trimmed from start by agy-account-proxy:/);
  assertValidGeminiContents(c);
  // Last tool pair must stay intact at the tail.
  assert.equal(c[c.length - 2].parts[0].functionCall.args.idx, 39);
  assert.equal(c[c.length - 1].parts[0].functionResponse.response.idx, 39);
});

test("trimOverLimitGeminiPayload drops huge index 0 group from start in multi-turn chat", () => {
  const hugeGroup0 = "H".repeat(60000);
  const small = "s".repeat(1000);
  const payload = {
    request: {
      contents: [
        { role: "user", parts: [{ text: `Huge initial turn ${hugeGroup0}` }] },
        { role: "model", parts: [{ text: `Reply 1 ${small}` }] },
        { role: "user", parts: [{ text: `Turn 2 ${small}` }] },
        { role: "model", parts: [{ text: `Reply 2 ${small}` }] },
        { role: "user", parts: [{ text: "Final question" }] },
      ],
    },
  };
  const before = Buffer.from(JSON.stringify(payload), "utf8");
  const trimmed = trimOverLimitGeminiPayload(before, 1048576, 1500000, 0);
  assert.ok(trimmed);
  assert.ok(trimmed.droppedTurns >= 1);
  const out = JSON.parse(trimmed.buf.toString("utf8"));
  const c = out.request.contents;
  assert.ok(!JSON.stringify(c).includes(hugeGroup0), "huge group 0 must be dropped from start");
  assert.equal(c[c.length - 1].parts[0].text, "Final question");
  assertValidGeminiContents(c);
});

test("trimOverLimitGeminiPayload round-trips gzipped request bodies", () => {
  const chunk = "g".repeat(2000);
  const contents = [{ role: "user", parts: [{ text: "Start gzip test" }] }];
  for (let i = 0; i < 12; i += 1) {
    contents.push({ role: "model", parts: [{ functionCall: { name: "read", args: { i, chunk } } }] });
    contents.push({ role: "user", parts: [{ functionResponse: { name: "read", response: { i, chunk } } }] });
  }
  const gzippedIn = zlib.gzipSync(Buffer.from(JSON.stringify({ request: { contents } }), "utf8"));
  const trimmed = trimOverLimitGeminiPayload(gzippedIn, 1048576, 2000000, 0);
  assert.ok(trimmed);
  assert.ok(trimmed.droppedTurns > 0);
  assert.equal(trimmed.buf[0], 0x1f);
  assert.equal(trimmed.buf[1], 0x8b);

  const out = JSON.parse(zlib.gunzipSync(trimmed.buf).toString("utf8"));
  const c = out.request.contents;
  assert.match(c[0].parts[0].text, /^\[Context trimmed from start by agy-account-proxy:/);
  assert.equal(c[c.length - 1].parts[0].functionResponse.response.i, 11);
  assertValidGeminiContents(c);
});

test("trimOverLimitGeminiPayload drops more aggressively on pass 1 and pass 2", () => {
  const chunk = "z".repeat(2000);
  const contents = [];
  for (let i = 0; i < 20; i += 1) {
    contents.push({ role: "user", parts: [{ text: `user ${i} ${chunk}` }] });
    contents.push({ role: "model", parts: [{ text: `model ${i} ${chunk}` }] });
  }
  const before = Buffer.from(JSON.stringify({ request: { contents } }), "utf8");
  const p0 = trimOverLimitGeminiPayload(before, 1048576, 1200000, 0);
  const p1 = trimOverLimitGeminiPayload(before, 1048576, 1200000, 1);
  const p2 = trimOverLimitGeminiPayload(before, 1048576, 1200000, 2);
  assert.ok(p0 && p1 && p2);
  assert.ok(p1.droppedTurns > p0.droppedTurns, "pass 1 should drop more than pass 0");
  assert.ok(p2.droppedTurns > p1.droppedTurns, "pass 2 should drop more than pass 1");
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

test("isBareGoalClearRequest matches bare /goal and clear variants (plain and wrapped)", () => {
  const mk = (text) => Buffer.from(JSON.stringify({ request: { contents: [{ role: "user", parts: [{ text }] }] } }), "utf8");
  assert.equal(isBareGoalClearRequest(mk("/goal")), true);
  assert.equal(isBareGoalClearRequest(mk("  /goal  ")), true);
  assert.equal(isBareGoalClearRequest(mk("/goal clear")), true);
  assert.equal(isBareGoalClearRequest(mk("/goal stop")), true);
  assert.equal(isBareGoalClearRequest(mk("/goal cancel")), true);
  assert.equal(isBareGoalClearRequest(mk("<USER_REQUEST>\n/goal\n</USER_REQUEST>\n<ADDITIONAL_METADATA>x</ADDITIONAL_METADATA>")), true);
  assert.equal(isBareGoalClearRequest(zlib.gzipSync(mk("/goal"))), true);
  assert.equal(isBareGoalClearRequest(mk("/goal run overnight tests")), false);
  assert.equal(isBareGoalClearRequest(mk("please explain /goal")), false);

  const compiled = (userReq, sysText) =>
    Buffer.from(
      JSON.stringify({
        request: {
          systemInstruction: { parts: [{ text: sysText }] },
          contents: [{ role: "user", parts: [{ text: `<USER_REQUEST>\n${userReq}\n</USER_REQUEST>` }] }],
        },
      }),
      "utf8"
    );
  const goalSys = "The user has marked this task with /goal. Include <!-- GOAL_CANCELLED --> to stop.";
  assert.equal(isBareGoalClearRequest(compiled("", goalSys)), true);
  assert.equal(isBareGoalClearRequest(compiled("   ", goalSys)), true);
  assert.equal(isBareGoalClearRequest(compiled("fix the build", goalSys)), false);
});
