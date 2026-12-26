import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches", "antigravity", "accountProxy.js");
const accountProxy = require(ACCOUNT_PROXY_PATH);
const personaMod = require(path.join(REPO_ROOT, "patches", "antigravity", "personaMod.js"));

test("accountProxy.js applies gemini system-prompt overrides on the win32 MiniMax/Kali path without altering Linux", () => {
  const src = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
  const idx = src.indexOf('if ((isRawMinimax || persona) && parsedVariant.backend === "minimax")');
  assert.ok(idx >= 0, "MiniMax persona branch must exist");
  const block = src.slice(idx, idx + 500);
  assert.match(block, /if \(process\.platform === "win32"\)/, "must be strictly guarded for win32");
  assert.match(
    block,
    /applySystemPromptOverridesToGeminiBody\("gemini",\s*reqBody/,
    "must apply gemini system-prompts.json overrides before handleMinimaxProxyRequest"
  );
});

test("end-to-end: gemini system-prompts.json override flows through applySystemPromptOverridesToGeminiBody into MiniMax Anthropic system prompt", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sp-minimax-"));
  const storePath = path.join(tmpDir, "system-prompts.json");
  try {
    const baseLine = "Follow stock behavioral guideline.";
    const customRule = "Always finish with custom user directive.";
    accountProxy.applySystemPromptOverrides("gemini", baseLine, { storePath });
    const store = accountProxy.loadSystemPromptsStore(storePath);
    accountProxy.mutateSystemPromptsStore(store, {
      action: "setLine",
      provider: "gemini",
      lineIndex: 0,
      text: customRule,
    });
    accountProxy.saveSystemPromptsStore(store, storePath);

    const reqObj = {
      model: "gemini-4-neon-medium",
      request: {
        systemInstruction: { parts: [{ text: baseLine }] },
        contents: [{ role: "user", parts: [{ text: "hello" }] }],
      },
    };
    const res = accountProxy.applySystemPromptOverridesToGeminiBody(
      "gemini",
      Buffer.from(JSON.stringify(reqObj), "utf8"),
      { parsed: reqObj, storePath }
    );
    assert.equal(res.changed, true);

    const personas = personaMod.loadPersonas(personaMod.getDefaultPersonaDirs());
    const kali = personaMod.resolvePersona(personas, "kali-neon");
    assert.ok(kali && typeof kali.system === "string" && kali.system.length > 0);

    const anth = personaMod.geminiRequestToAnthropicMessages(res.parsed, kali, "MiniMax-M3.1-Flash");
    assert.ok(
      typeof anth.system === "string" && anth.system.includes(customRule),
      "outgoing MiniMax system prompt must contain the overridden gemini system-prompts.json line"
    );
    assert.ok(
      anth.system.includes(kali.system.slice(0, 60)),
      "outgoing MiniMax system prompt must also preserve the Kali persona prompt"
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("win32 persona loader rewrites Linux sticker manifest path to Windows antigravity-patch\\stickers\\stickers.json", () => {
  const personas = personaMod.loadPersonas(personaMod.getDefaultPersonaDirs());
  const kaliNeon = personaMod.resolvePersona(personas, "kali-neon");
  const kaliHelium = personaMod.resolvePersona(personas, "kali-helium");
  const kaliEps = personaMod.resolvePersona(personas, "kali-epsilon");
  for (const p of [kaliNeon, kaliHelium, kaliEps]) {
    assert.ok(p && typeof p.system === "string", "persona must load");
    assert.match(p.system, /\[sticker:<(?:id|0-26)>\]/, "persona must include sticker spec");
    if (process.platform === "win32") {
      assert.ok(
        !p.system.includes("/home/dev/NekoWaifu-gif/stickers.json"),
        `${p.id} must not leave hardcoded Linux sticker path on win32`
      );
      assert.ok(
        p.system.includes(path.join("antigravity-patch", "stickers", "stickers.json")),
        `${p.id} must resolve sticker manifest under antigravity-patch\\stickers\\stickers.json on win32`
      );
    }
  }
});
