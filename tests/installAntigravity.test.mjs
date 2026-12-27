import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { inspectAsarStatus, readAsar, sha256Integrity, verifyAsar, writeAsar } from "../core/asar.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const INSTALLER = path.join(REPO_ROOT, "scripts", "install-antigravity.sh");

function runInstaller(args) {
  return new Promise((resolve, reject) => {
    const child = spawn("bash", [INSTALLER, ...args], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d.toString("utf8"); });
    child.stderr.on("data", (d) => { stderr += d.toString("utf8"); });
    child.on("error", reject);
    child.on("close", (status) => resolve({ status, stdout, stderr }));
  });
}

function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeFixture(prefix = "agy-installer-test-") {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const installDir = path.join(root, "Antigravity-Fixture");
  const resourcesDir = path.join(installDir, "resources");
  const patchDir = path.join(root, "patch-dir");
  fs.mkdirSync(resourcesDir, { recursive: true });
  fs.mkdirSync(patchDir, { recursive: true });

  const asarPath = path.join(resourcesDir, "app.asar");
  const files = {
    "dist/utils.js": Buffer.from("function open() {\n  void loadHubWindowUrl(win, url, { skipBootstrapMint });\n}\n"),
    "dist/main.js": Buffer.from("async function boot() {\n  handle = await (0, languageServer_1.startAndMonitorLanguageServer)(x);\n}\n"),
    "dist/languageServer.js": Buffer.from(
      "function startLanguageServer(a) {\n  return new Promise((resolve, reject) => {\n    console.log(`Spawning: ${spawnCmd}`);\n  });\n}\n"
    ),
    "dist/preload.js": Buffer.from("contextBridge.exposeInMainWorld('native', {});\n"),
    "icon.png": Buffer.from("PNGDATA"),
  };

  const chunks = [];
  let offset = 0;
  const distFiles = {};
  for (const [rel, buf] of Object.entries(files)) {
    const entry = { offset: String(offset), size: buf.length, integrity: sha256Integrity(buf) };
    if (rel.startsWith("dist/")) {
      distFiles[rel.slice(5)] = entry;
    }
    chunks.push(buf);
    offset += buf.length;
  }

  const header = {
    files: {
      dist: { files: distFiles },
      "icon.png": {
        offset: String(offset - files["icon.png"].length),
        size: files["icon.png"].length,
        integrity: sha256Integrity(files["icon.png"]),
      },
    },
  };
  writeAsar(asarPath, header, chunks);

  // Fixture launcher executable placed at <installDir>/antigravity-app so process
  // detection and relaunch stay strictly scoped to this temp directory.
  const fakeBin = path.join(installDir, "antigravity-app");
  fs.writeFileSync(fakeBin, '#!/usr/bin/env bash\nexec -a "$0" sleep 60\n', { mode: 0o755 });

  return { root, installDir, resourcesDir, asarPath, patchDir, fakeBin };
}

function killPidSafe(pid) {
  if (!pid) return;
  try {
    process.kill(pid, "SIGKILL");
  } catch {}
}

function findPidsByPrefix(dirPrefix) {
  const pids = [];
  if (process.platform !== "linux" || !fs.existsSync("/proc")) return pids;
  for (const ent of fs.readdirSync("/proc")) {
    if (!/^\d+$/.test(ent)) continue;
    try {
      const cmd = fs.readFileSync(`/proc/${ent}/cmdline`, "utf8").split("\0").filter(Boolean);
      if (cmd[0] && cmd[0].startsWith(dirPrefix)) {
        pids.push(Number(ent));
      }
    } catch {}
  }
  return pids;
}

describe("scripts/install-antigravity.sh", () => {
  it("prints usage on --help", async () => {
    const res = await runInstaller(["--help"]);
    assert.equal(res.status, 0, res.stderr);
    assert.match(res.stdout, /^Usage: scripts\/install-antigravity\.sh /m);
  });

  it("supports --dry-run on a fixture without touching files", async () => {
    const fx = makeFixture();
    try {
      const beforeBytes = fs.readFileSync(fx.asarPath);
      const res = await runInstaller([
        "--dry-run",
        "--skip-prefs",
        "--skip-ls",
        "--asar",
        fx.asarPath,
        "--patch-dir",
        fx.patchDir,
      ]);
      assert.equal(res.status, 0, res.stderr);
      assert.match(res.stdout, /\[dry-run\] step 1\/5:/);
      assert.match(res.stdout, /\[dry-run\] step 2\/5:/);
      assert.match(res.stdout, /\[dry-run\] step 3\/5:/);
      assert.match(res.stdout, /\[dry-run\] step 4\/5:/);
      assert.match(res.stdout, /\[dry-run\] step 5\/5:/);
      assert.deepEqual(fs.readFileSync(fx.asarPath), beforeBytes);
      assert.equal(fs.readdirSync(fx.resourcesDir).filter((n) => n.includes(".bak.") || n.endsWith(".orig")).length, 0);
      assert.equal(fs.readdirSync(fx.patchDir).length, 0);
    } finally {
      fs.rmSync(fx.root, { recursive: true, force: true });
    }
  });

  it("refuses with a one-line error when --no-stop is set and the fixture process is running", async () => {
    const fx = makeFixture();
    const child = spawn(fx.fakeBin, [], { stdio: "ignore" });
    try {
      await sleepMs(150);
      const res = await runInstaller([
        "--no-stop",
        "--skip-prefs",
        "--skip-ls",
        "--asar",
        fx.asarPath,
        "--patch-dir",
        fx.patchDir,
      ]);
      assert.equal(res.status, 1);
      assert.match(res.stderr, /^error: Antigravity is running .* app\.asar is locked/m);
      assert.equal(inspectAsarStatus(fx.asarPath).patched, false);
    } finally {
      killPidSafe(child.pid);
      for (const pid of findPidsByPrefix(fx.installDir)) killPidSafe(pid);
      fs.rmSync(fx.root, { recursive: true, force: true });
    }
  });

  it("stops fixture process, backs up, applies, relaunches, verifies, and stays idempotent on second run", async () => {
    const fx = makeFixture();
    const initialChild = spawn(fx.fakeBin, [], { stdio: "ignore" });
    try {
      await sleepMs(150);
      const run1 = await runInstaller([
        "--skip-prefs",
        "--skip-ls",
        "--asar",
        fx.asarPath,
        "--patch-dir",
        fx.patchDir,
      ]);
      assert.equal(run1.status, 0, `${run1.stdout}\n${run1.stderr}`);
      assert.match(run1.stdout, /step 2\/5: stopping 1 running Antigravity process/);
      assert.match(run1.stdout, /step 3\/5: backed up/);
      assert.match(run1.stdout, /step 4\/5: applied patches/);
      assert.match(run1.stdout, /step 5\/5: relaunched/);

      // Initial fixture process must have been stopped and a new one relaunched.
      assert.ok(initialChild.exitCode !== null || initialChild.signalCode !== null, "expected initial fixture process to exit");
      const pidsAfterRun1 = findPidsByPrefix(fx.installDir);
      assert.ok(pidsAfterRun1.length >= 1, "expected relaunched fixture process to be alive");
      assert.ok(!pidsAfterRun1.includes(initialChild.pid), "expected relaunched process to have a new pid");

      const backupsAfterRun1 = fs.readdirSync(fx.resourcesDir).filter((n) => n.startsWith("app.asar.bak."));
      assert.equal(backupsAfterRun1.length, 1);
      assert.equal(fs.existsSync(`${fx.asarPath}.orig`), true);

      // Verify ASAR integrity and exact customPatches.js match.
      verifyAsar(fx.asarPath);
      const parsed = readAsar(fx.asarPath);
      const cpEntry = parsed.header.files.dist.files["customPatches.js"];
      const asarCp = parsed.raw.subarray(parsed.dataOffset + Number(cpEntry.offset), parsed.dataOffset + Number(cpEntry.offset) + Number(cpEntry.size));
      assert.deepEqual(asarCp, fs.readFileSync(path.join(REPO_ROOT, "patches", "antigravity", "customPatches.js")));
      assert.deepEqual(
        fs.readFileSync(path.join(fx.patchDir, "live.css")),
        fs.readFileSync(path.join(REPO_ROOT, "patches", "antigravity", "live.css"))
      );

      // Second run (idempotency): stops the relaunched process, keeps prior backup, adds a second backup, re-applies cleanly.
      const run2 = await runInstaller([
        "--skip-prefs",
        "--skip-ls",
        "--no-relaunch",
        "--asar",
        fx.asarPath,
        "--patch-dir",
        fx.patchDir,
      ]);
      assert.equal(run2.status, 0, `${run2.stdout}\n${run2.stderr}`);
      assert.match(run2.stdout, /step 2\/5: stopping 1 running Antigravity process/);
      assert.match(run2.stdout, /step 5\/5: verified/);

      const backupsAfterRun2 = fs.readdirSync(fx.resourcesDir).filter((n) => n.startsWith("app.asar.bak."));
      assert.equal(backupsAfterRun2.length, 2);
      assert.equal(fs.existsSync(path.join(fx.resourcesDir, backupsAfterRun1[0])), true);
      assert.equal(inspectAsarStatus(fx.asarPath).patched, true);
    } finally {
      killPidSafe(initialChild.pid);
      for (const pid of findPidsByPrefix(fx.installDir)) killPidSafe(pid);
      fs.rmSync(fx.root, { recursive: true, force: true });
    }
  });
});
