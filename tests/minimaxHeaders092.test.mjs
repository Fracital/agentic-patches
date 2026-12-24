import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const toolCompat = require("../patches/antigravity/toolCompat.js");
const personaMod = require("../patches/antigravity/personaMod.js");

test("getWireProfile minimax-code emits 0.9.2 managed headers including X-Mavis-Turn-Id and X-Mavis-Turn-Phase", () => {
  const profile = toolCompat.getWireProfile("minimax-code", {
    isStream: true,
    accessToken: "tok_test_value",
    conversationId: "conv-092-test",
    turnId: "turn_custom_092",
    turnPhase: "iteration",
  });

  assert.equal(profile.profile, "minimax-code");
  assert.equal(profile.headers["User-Agent"], "MiniMaxAgent");
  assert.equal(profile.headers.Authorization, "Bearer tok_test_value");
  assert.equal(profile.headers["x-api-key"], "sk-xxx");
  assert.equal(profile.headers["anthropic-version"], "2023-06-01");
  assert.match(profile.headers["X-Mavis-Session-Id"], /^[0-9a-f]{16}$/);
  assert.equal(profile.headers["X-Mavis-Agent-Id"], "main");
  assert.match(profile.headers["X-Mavis-Timezone-Offset"], /^-?\d+$/);
  assert.equal(profile.headers["X-Mavis-Turn-Id"], "turn_custom_092");
  assert.equal(profile.headers["X-Mavis-Turn-Phase"], "iteration");
  assert.equal(profile.turnId, "turn_custom_092");
});

test("getWireProfile minimax-code generates unique X-Mavis-Turn-Id when omitted and validates X-Mavis-Turn-Phase", () => {
  const first = toolCompat.getWireProfile("minimax-code", {
    isStream: false,
    accessToken: "tok_test_value",
    turnPhase: "initial",
  });
  const second = toolCompat.getWireProfile("minimax-code", {
    isStream: false,
    accessToken: "tok_test_value",
    turnPhase: "compaction",
  });
  const invalid = toolCompat.getWireProfile("minimax-code", {
    isStream: false,
    accessToken: "tok_test_value",
    turnPhase: "bogus",
  });
  const omitted = toolCompat.getWireProfile("minimax-code", {
    isStream: false,
    accessToken: "tok_test_value",
  });

  assert.ok(first.headers["X-Mavis-Turn-Id"]);
  assert.ok(second.headers["X-Mavis-Turn-Id"]);
  assert.notEqual(first.headers["X-Mavis-Turn-Id"], second.headers["X-Mavis-Turn-Id"]);
  assert.equal(first.headers["X-Mavis-Turn-Phase"], "initial");
  assert.equal(second.headers["X-Mavis-Turn-Phase"], "compaction");
  assert.equal(invalid.headers["X-Mavis-Turn-Phase"], undefined);
  assert.equal(omitted.headers["X-Mavis-Turn-Phase"], undefined);
});

test("getWireProfile minimax-code omits managed headers for apiKey mode", () => {
  const profile = toolCompat.getWireProfile("minimax-code", {
    isStream: false,
    apiKey: "key_test_value",
    turnId: "turn_should_not_emit",
    turnPhase: "initial",
  });

  assert.equal(profile.headers.Authorization, "Bearer key_test_value");
  assert.equal(profile.headers["x-api-key"], undefined);
  assert.equal(profile.headers["anthropic-version"], undefined);
  assert.equal(profile.headers["X-Mavis-Session-Id"], undefined);
  assert.equal(profile.headers["X-Mavis-Agent-Id"], undefined);
  assert.equal(profile.headers["X-Mavis-Timezone-Offset"], undefined);
  assert.equal(profile.headers["X-Mavis-Turn-Id"], undefined);
  assert.equal(profile.headers["X-Mavis-Turn-Phase"], undefined);
});

test("resolveMinimaxRegionEndpoints cn uses agent.minimaxi.com managed endpoint", () => {
  const cn = personaMod.resolveMinimaxRegionEndpoints("cn");
  assert.equal(cn.managedMessagesUrl, "https://agent.minimaxi.com/mavis/api/v1/llm/v1/messages");

  const en = personaMod.resolveMinimaxRegionEndpoints("en");
  assert.equal(en.managedMessagesUrl, "https://agent.minimax.io/mavis/api/v1/llm/v1/messages");
});
