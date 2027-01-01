import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const winPreamble = require(path.join(REPO_ROOT, "patches/antigravity/winSystemPromptPreamble.js"));

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

test("old systemPromptPreamble.js is removed and winSystemPromptPreamble.js contains no Linux paths", () => {
  assert.equal(fs.existsSync(path.join(REPO_ROOT, "patches/antigravity/systemPromptPreamble.js")), false);
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/winSystemPromptPreamble.js"), "utf8");
  assert.equal(src.includes("/home/dev/"), false);
  assert.equal(src.includes("DEFAULT_LINUX_STICKER_MANIFEST_PATH"), false);
  assert.equal(src.includes('".config"'), false);
  assert.ok(src.includes('require("./winAgentMistakesLedger.js")'));
});

test("winSystemPromptPreamble.js builds Windows-native preamble and is idempotent on inject", () => {
  const built = winPreamble.buildAgenticSystemPromptPreamble({
    localAppData: "C:\\Users\\Test\\AppData\\Local",
    artifactDir: "C:\\Users\\Test\\Artifacts",
  });
  assert.ok(built.includes("## Agentic operator preamble"));
  assert.ok(built.includes("C:\\Users\\Test\\AppData\\Local\\antigravity-patch\\stickers\\stickers.json"));
  assert.ok(built.includes("AGENT_MISTAKES.md"));

  const first = winPreamble.injectAgenticSystemPromptPreamble("Base prompt.", {
    localAppData: "C:\\Users\\Test\\AppData\\Local",
    includeLearnedRules: false,
    includeAutoLessons: false,
  });
  const second = winPreamble.injectAgenticSystemPromptPreamble(first, {
    localAppData: "C:\\Users\\Test\\AppData\\Local",
    includeLearnedRules: false,
    includeAutoLessons: false,
  });
  assert.equal(second, first);
});

test("deployed MAIN and REF winSystemPromptPreamble.js match repo HEAD and old file is gone", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));
  if (dirs.length === 0) return;

  const repoHash = sha256(path.join(REPO_ROOT, "patches/antigravity/winSystemPromptPreamble.js"));
  for (const dir of dirs) {
    assert.equal(fs.existsSync(path.join(dir, "systemPromptPreamble.js")), false, `stale systemPromptPreamble.js remains in ${dir}`);
    const dep = path.join(dir, "winSystemPromptPreamble.js");
    assert.ok(fs.existsSync(dep), `missing deployed ${dep}`);
    assert.equal(sha256(dep), repoHash, `SHA-256 mismatch for ${dep}`);
  }
});
