import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");

const OWNED_DEPLOYED_MODULES = [
  "winAgentMistakesLedger.js",
  "winSystemPromptPreamble.js",
  "orchestratorPolicer.js",
  "tabStrip.js",
  "askUserQuestion.js",
  "liveJsSelfHeal.js",
  "noSpawnGuard.js",
  "learningLoop.js",
  "accountProxy.js",
];

function parseRuntimeAssetsFromIndexMjs() {
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/index.mjs"), "utf8");
  const m = src.match(/const RUNTIME_ASSETS = \[([\s\S]*?)\];/);
  assert.ok(m, "RUNTIME_ASSETS must exist in patches/antigravity/index.mjs");
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

function parseSyncablePatchFiles(filePath) {
  if (!fs.existsSync(filePath)) return null;
  const src = fs.readFileSync(filePath, "utf8");
  const m = src.match(/const SYNCABLE_PATCH_FILES = Object\.freeze\(\[([\s\S]*?)\]\);/);
  if (!m) return null;
  return [...m[1].matchAll(/"([^"]+)"/g)].map((x) => x[1]);
}

test("index.mjs RUNTIME_ASSETS includes every owned deployed module and excludes deleted systemPromptPreamble.js", () => {
  const assets = parseRuntimeAssetsFromIndexMjs();
  assert.equal(assets.includes("systemPromptPreamble.js"), false, "deleted systemPromptPreamble.js must not remain in RUNTIME_ASSETS");
  for (const mod of OWNED_DEPLOYED_MODULES) {
    assert.ok(assets.includes(mod), `RUNTIME_ASSETS must include owned module: ${mod}`);
  }
});

test("every owned module exists in deployed MAIN and REF runtime directories", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));
  if (dirs.length === 0) return;

  for (const dir of dirs) {
    for (const mod of OWNED_DEPLOYED_MODULES) {
      assert.ok(fs.existsSync(path.join(dir, mod)), `missing owned module in ${dir}: ${mod}`);
    }
    assert.equal(fs.existsSync(path.join(dir, "systemPromptPreamble.js")), false, `deleted systemPromptPreamble.js must not exist in ${dir}`);
  }
});

test("deployed remoteSyncHub.js SYNCABLE_PATCH_FILES (when present) has no missing files", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));
  if (dirs.length === 0) return;

  for (const dir of dirs) {
    const list = parseSyncablePatchFiles(path.join(dir, "remoteSyncHub.js"));
    if (!list) continue;
    const missing = list.filter((name) => !fs.existsSync(path.join(dir, name)));
    assert.deepEqual(missing, [], `${dir}/remoteSyncHub.js SYNCABLE_PATCH_FILES references missing file(s): ${missing.join(", ")}`);
  }
});
