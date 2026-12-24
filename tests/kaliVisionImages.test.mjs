import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const LIVE_SRC = fs.readFileSync(
  path.resolve(import.meta.dirname, "..", "patches/antigravity/live.js"),
  "utf8"
);

// Minimal 1x1 PNG bytes.
const TINY_PNG_B64 =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=";

test("kali-neon and kali-helium expose vision=true and supportsImages=true on multimodal models", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-kali-vis-"));
  try {
    fs.writeFileSync(
      path.join(dir, "kali-epsilon.json"),
      JSON.stringify({
        id: "kali-epsilon",
        name: "Kali Epsilon",
        system: "BASE_PROMPT",
        levels: ["low", "medium", "high", "max"],
        vision: false,
        tool_use: true,
        reasoning: true,
      }),
      "utf8"
    );
    const personas = personaMod.loadPersonas([dir]);
    const neon = personas.find((p) => p.id === "kali-neon");
    const helium = personas.find((p) => p.id === "kali-helium");
    assert.equal(neon?.vision, true);
    assert.equal(helium?.vision, true);

    const variants = personaMod.buildPersonaVariants(personas, personaMod.MINIMAX_BUILTIN_CATALOG);
    const neonM4 = variants.find((v) => v.id === "kali-neon@minimax:MiniMax-M4");
    const heliumM31 = variants.find((v) => v.id === "kali-helium@minimax:MiniMax-M3.1-Flash");
    assert.equal(neonM4?.supportsImages, true);
    assert.equal(heliumM31?.supportsImages, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("geminiRequestToAnthropicMessages converts file:// images and functionResponse.parts images into Anthropic image blocks", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-kali-img-"));
  const imgPath = path.join(dir, "shot.png");
  fs.writeFileSync(imgPath, Buffer.from(TINY_PNG_B64, "base64"));
  try {
    const reqObj = {
      request: {
        contents: [
          {
            role: "user",
            parts: [
              { text: "inspect this screenshot" },
              { fileData: { fileUri: `file://${imgPath}`, mimeType: "image/png" } },
            ],
          },
          {
            role: "model",
            parts: [{ functionCall: { id: "call_1", name: "read_file", args: { Path: imgPath } } }],
          },
          {
            role: "user",
            parts: [
              {
                functionResponse: {
                  id: "call_1",
                  name: "read_file",
                  response: { ok: true },
                  parts: [{ inlineData: { mimeType: "image/png", data: TINY_PNG_B64 } }],
                },
              },
            ],
          },
        ],
      },
    };
    const payload = personaMod.geminiRequestToAnthropicMessages(
      reqObj,
      { id: "kali-neon", system: "SYS" },
      "MiniMax-M4"
    );
    const firstUser = payload.messages.find(
      (m) => m.role === "user" && Array.isArray(m.content) && m.content.some((b) => b.text === "inspect this screenshot")
    );
    const imgBlock = firstUser?.content?.find((b) => b.type === "image");
    assert.ok(imgBlock, "file:// image must become an Anthropic base64 image block");
    assert.equal(imgBlock.source.type, "base64");
    assert.equal(imgBlock.source.media_type, "image/png");
    assert.equal(imgBlock.source.data, TINY_PNG_B64);

    const toolResMsg = payload.messages.find(
      (m) => m.role === "user" && Array.isArray(m.content) && m.content.some((b) => b.type === "tool_result")
    );
    const toolResBlock = toolResMsg?.content?.find((b) => b.type === "tool_result");
    assert.ok(Array.isArray(toolResBlock?.content), "tool_result with fr.parts images must use content block array");
    const trImg = toolResBlock.content.find((b) => b.type === "image");
    assert.ok(trImg, "functionResponse.parts image must be preserved inside tool_result");
    assert.equal(trImg.source.data, TINY_PNG_B64);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("geminiRequestToOpenAIChat converts local file:// images and preserves functionResponse.parts images", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-kali-oai-img-"));
  const imgPath = path.join(dir, "shot.png");
  fs.writeFileSync(imgPath, Buffer.from(TINY_PNG_B64, "base64"));
  try {
    const reqObj = {
      request: {
        contents: [
          {
            role: "user",
            parts: [
              { text: "check this" },
              { fileData: { fileUri: `file://${imgPath}`, mimeType: "image/png" } },
            ],
          },
          {
            role: "model",
            parts: [{ functionCall: { id: "call_2", name: "read_file", args: { Path: imgPath } } }],
          },
          {
            role: "user",
            parts: [
              {
                functionResponse: {
                  id: "call_2",
                  name: "read_file",
                  response: { ok: true },
                  parts: [{ inlineData: { mimeType: "image/png", data: TINY_PNG_B64 } }],
                },
              },
            ],
          },
        ],
      },
    };
    const payload = personaMod.geminiRequestToOpenAIChat(reqObj, { id: "kali-neon", system: "SYS" }, "MiniMax-M4");
    const userMsgs = payload.messages.filter((m) => m.role === "user");
    assert.ok(
      userMsgs.some(
        (m) =>
          Array.isArray(m.content) &&
          m.content.some((p) => p.type === "image_url" && p.image_url?.url === `data:image/png;base64,${TINY_PNG_B64}`)
      ),
      "local file:// image must be base64 data-URI encoded for OpenAI format"
    );
    const tailUser = userMsgs[userMsgs.length - 1];
    assert.ok(
      Array.isArray(tailUser?.content) &&
        tailUser.content.some((p) => p.type === "image_url" && p.image_url?.url === `data:image/png;base64,${TINY_PNG_B64}`),
      "functionResponse.parts image must be forwarded in follow-up user message for OpenAI format"
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("live.js buildFeatures enables supportsImages for persona variants when model supports images", () => {
  assert.match(LIVE_SRC, /supportsImages:\s*Boolean\(personaMeta\.vision \|\| modelSupportsImages\)/);
});
