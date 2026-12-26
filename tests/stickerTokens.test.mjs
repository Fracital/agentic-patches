import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";

function loadStickerResolver() {
  const src = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const start = src.indexOf("  const STICKER_COUNT = 27;");
  const end = src.indexOf("  function replaceStickerTokensInTextNode");
  assert.ok(start > 0 && end > start, "sticker resolver helpers must exist in live.js");
  const snippet = src.slice(start, end) + "\nmodule.exports = { resolveStickerTokenId };";
  const sandbox = { module: { exports: {} }, Math, Number, String, Object, Set };
  vm.runInNewContext(snippet, sandbox);
  return sandbox.module.exports.resolveStickerTokenId;
}

test("resolveStickerTokenId handles numbers, aliases, emojis, wrap, unknown slugs, and ignores placeholders", () => {
  const resolveStickerTokenId = loadStickerResolver();
  assert.equal(resolveStickerTokenId("11"), 11);
  assert.equal(resolveStickerTokenId("0"), 0);
  assert.equal(resolveStickerTokenId("26"), 26);
  assert.equal(resolveStickerTokenId("99"), 99 % 27);

  assert.equal(resolveStickerTokenId("ok"), 2);
  assert.equal(resolveStickerTokenId("OK"), 2);
  assert.equal(resolveStickerTokenId("thumbs-up"), 2);
  assert.equal(resolveStickerTokenId("happy"), 25);
  assert.equal(resolveStickerTokenId("👍"), 2);
  assert.equal(resolveStickerTokenId("🥹"), 26);

  const shipA = resolveStickerTokenId("shipit");
  const shipB = resolveStickerTokenId("shipit");
  assert.equal(shipA, shipB);
  assert.ok(Number.isInteger(shipA) && shipA >= 0 && shipA <= 26);

  assert.equal(resolveStickerTokenId("<0-26>"), null);
  assert.equal(resolveStickerTokenId("0-26"), null);
  assert.equal(resolveStickerTokenId("id"), null);
  assert.equal(resolveStickerTokenId("num"), null);
  assert.equal(resolveStickerTokenId("number"), null);
  assert.equal(resolveStickerTokenId("n"), null);
  assert.equal(resolveStickerTokenId("not a token"), null);
});

test("live.js sticker token regex supports word and emoji tokens and preserves standalone code guard", () => {
  const src = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  assert.match(src, /const re = \/\\\[sticker:\(\[\^\\\[\\\]\\s\]\{1,32\}\)\\\]\/gi;/);
  assert.match(src, /\(\?:\\s\*\\\[sticker:\[\^\\\[\\\]\\s\]\{1,32\}\\\]\\s\*\)\+/);
  assert.match(src, /resolveStickerTokenId\(match\[1\]\)/);
});
