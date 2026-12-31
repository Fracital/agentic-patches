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

test("noSpawnGuard exports Defender-pattern scanners", () => {
  const guard = require(GUARD_PATH);
  assert.equal(typeof guard.scanSourceForDefenderPatterns, "function");
  assert.equal(typeof guard.scanDirectoryForDefenderPatterns, "function");
});

test("Defender-pattern scanner catches planted Defender-bait patterns in a temp copy", () => {
  const guard = require(GUARD_PATH);
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-defender-test-"));
  try {
    const badFile = path.join(tmpDir, "bad.js");
    fs.writeFileSync(
      badFile,
      [
        'execFileSync("powershell.exe", ["-EncodedCommand", "AAAA"]);',
        'execFileSync("powershell.exe", ["-WindowStyle", "Hidden", "-Command", "ls"]);',
        'const s = "WScript.Shell";',
        'execFileSync("schtasks.exe", ["/Create", "/TN", "evil"]);',
        'execFileSync("powershell.exe", ["-Command", "Add-MpPreference -ExclusionPath C:\\\\"]);',
        'execFileSync("powershell.exe", ["-Command", "Invoke-Expression $x"]);',
        'execFileSync("powershell.exe", ["-ExecutionPolicy", "Bypass", "-File", "a.ps1"]);',
        'execFileSync("powershell.exe", ["-Command", "Start-Process cmd -Verb RunAs"]);',
      ].join("\n"),
      "utf8"
    );
    const hits = guard.scanDirectoryForDefenderPatterns(tmpDir);
    assert.equal(hits.length >= 6, true, `Expected >=6 Defender hits, got ${JSON.stringify(hits)}`);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ALL runtime files under patches/antigravity/ contain zero Defender-bait patterns", () => {
  const guard = require(GUARD_PATH);
  const runtimeDir = path.join(REPO_ROOT, "patches/antigravity");
  const hits = guard.scanDirectoryForDefenderPatterns(runtimeDir);
  assert.deepEqual(
    hits,
    [],
    `Defender-bait patterns found:\n${hits.map((h) => `${h.file}:${h.line} [${h.kind}] ${h.snippet}`).join("\n")}`
  );
});

test("core/efficiency-overseer.mjs contains no schtasks.exe or WScript.Shell persistence", () => {
  const guard = require(GUARD_PATH);
  const overseerPath = path.join(REPO_ROOT, "core/efficiency-overseer.mjs");
  const src = fs.readFileSync(overseerPath, "utf8");
  const hits = guard.scanSourceForDefenderPatterns(src, "core/efficiency-overseer.mjs");
  assert.deepEqual(
    hits,
    [],
    `Defender-bait persistence found in core/efficiency-overseer.mjs:\n${hits.map((h) => `${h.file}:${h.line} [${h.kind}] ${h.snippet}`).join("\n")}`
  );
});
