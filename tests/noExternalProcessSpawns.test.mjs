import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUARD_PATH = path.join(REPO_ROOT, "patches/antigravity/noSpawnGuard.js");
const ZERO_SPAWN_MODULES = [
  "patches/antigravity/noSpawnGuard.js",
  "patches/antigravity/learningLoop.js",
  "patches/antigravity/winSystemPromptPreamble.js",
  "patches/antigravity/tabStrip.js",
  "patches/antigravity/toolCompat.js",
  "patches/antigravity/backgrounds.js",
];

test("noSpawnGuard exports scanner and runtime self-check hook", () => {
  assert.equal(fs.existsSync(GUARD_PATH), true, `Expected ${GUARD_PATH} to exist`);
  const guard = require(GUARD_PATH);
  assert.equal(typeof guard.scanSourceForForbiddenSpawns, "function");
  assert.equal(typeof guard.scanDirectoryForForbiddenSpawns, "function");
  assert.equal(typeof guard.installRuntimeNoSpawnGuard, "function");
  const status = guard.installRuntimeNoSpawnGuard({ dryRun: true });
  assert.equal(status.active, true);
  assert.equal(typeof status.violations, "number");
});

test("static scanner catches a planted process-spawn violation in a temp copy", () => {
  const guard = require(GUARD_PATH);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-nospawn-test-"));
  try {
    const cleanFile = path.join(tmpDir, "clean.js");
    const badFile = path.join(tmpDir, "bad.js");
    fs.writeFileSync(cleanFile, '"use strict";\nmodule.exports = { ok: true };\n', "utf8");
    fs.writeFileSync(
      badFile,
      'const cp = require("child_process");\ncp.spawn("powershell.exe", ["-Command", "echo hi"]);\n',
      "utf8"
    );

    const cleanHits = guard.scanSourceForForbiddenSpawns(fs.readFileSync(cleanFile, "utf8"), cleanFile);
    assert.deepEqual(cleanHits, []);

    const dirHits = guard.scanDirectoryForForbiddenSpawns(tmpDir);
    assert.equal(dirHits.length >= 2, true, `Expected scanner to catch planted violation, got ${JSON.stringify(dirHits)}`);
    assert.ok(dirHits.some((h) => h.file === badFile && h.line === 1));
    assert.ok(dirHits.some((h) => h.file === badFile && h.line === 2));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("core zero-spawn runtime modules contain zero forbidden process-spawning APIs", () => {
  const guard = require(GUARD_PATH);
  const allViolations = [];
  for (const rel of ZERO_SPAWN_MODULES) {
    const full = path.join(REPO_ROOT, rel);
    assert.equal(fs.existsSync(full), true, `Missing module: ${rel}`);
    const src = fs.readFileSync(full, "utf8");
    const hits = guard.scanSourceForForbiddenSpawns(src, rel);
    for (const h of hits) allViolations.push(`${h.file}:${h.line} [${h.kind}] ${h.snippet}`);
  }
  assert.deepEqual(allViolations, [], `Forbidden spawn APIs found:\n${allViolations.join("\n")}`);
});

test("noSpawnGuard and learningLoop are actively wired into runtime entrypoints", () => {
  const accountProxySrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
  const askUserSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js"), "utf8");
  const preambleSrc = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/winSystemPromptPreamble.js"), "utf8");

  assert.ok(accountProxySrc.includes('require("./noSpawnGuard.js").installRuntimeNoSpawnGuard({ scanDir: __dirname })'));
  assert.ok(accountProxySrc.includes('require("./learningLoop.js").recordFailureLesson('));
  assert.ok(askUserSrc.includes('require("./learningLoop.js").recordFailureLesson('));
  assert.ok(preambleSrc.includes('require("./learningLoop.js")'));
});
