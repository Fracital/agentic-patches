import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { inspectAsarStatus, sha256Integrity, verifyAsar, writeAsar } from "../core/asar.mjs";
import {
  acquireGuardLock,
  detectAntigravityUpdate,
  getGuardPaths,
  installGuardService,
  readAppVersionFromAsar,
  reseedOrigBackupIfStale,
  resolveGuardedTarget,
  restoreRemoteSyncHubIntoIsolated,
  runGuardCycle,
  uninstallGuardService,
} from "../core/update-guard.mjs";

function sha256File(p) {
  return crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
}

function makeFixtureAsar(asarPath, appVersion = "2.44.0") {
  fs.mkdirSync(path.dirname(asarPath), { recursive: true });
  const files = {
    "package.json": Buffer.from(JSON.stringify({ name: "antigravity", version: appVersion }, null, 2)),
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
  const rootFiles = {};
  const distFiles = {};
  for (const [rel, buf] of Object.entries(files)) {
    const entry = { offset: String(offset), size: buf.length, integrity: sha256Integrity(buf) };
    if (rel.startsWith("dist/")) distFiles[rel.slice(5)] = entry;
    else rootFiles[rel] = entry;
    chunks.push(buf);
    offset += buf.length;
  }
  rootFiles.dist = { files: distFiles };
  writeAsar(asarPath, { files: rootFiles }, chunks);
}

function makeSandbox() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-update-guard-test-"));
  const installDir = path.join(root, "Programs", "antigravity");
  const asarPath = path.join(installDir, "resources", "app.asar");
  const refDir = path.join(root, "Programs", "antigravity-ref");
  const refAsarPath = path.join(refDir, "resources", "app.asar");
  const sharedPatchDir = path.join(root, "antigravity-patch");
  const isolatedPatchDir = path.join(root, "antigravity-patch-antigravity");
  const updaterDir = path.join(root, "antigravity-updater");
  const configDir = path.join(root, "config");

  makeFixtureAsar(asarPath, "2.44.0");
  makeFixtureAsar(refAsarPath, "2.43.1");
  // Place Electron runtime version file (44.9.1) to prove guard NEVER uses it as app version
  fs.writeFileSync(path.join(installDir, "version"), "44.9.1\n", "utf8");
  fs.writeFileSync(path.join(refDir, "version"), "44.9.1\n", "utf8");
  fs.mkdirSync(path.join(updaterDir, "pending"), { recursive: true });
  fs.writeFileSync(
    path.join(updaterDir, "pending", "update-info.json"),
    JSON.stringify({ fileName: "Antigravity-x64.exe", sha512: "abc123", isAdminRightsRequired: false }),
    "utf8"
  );
  fs.mkdirSync(sharedPatchDir, { recursive: true });
  fs.writeFileSync(path.join(sharedPatchDir, "remoteSyncHub.js"), "// shared v1.1.0 remoteSyncHub\nmodule.exports = { v: '1.1.0' };\n", "utf8");
  fs.writeFileSync(path.join(sharedPatchDir, "sentinel.txt"), "DO_NOT_TOUCH", "utf8");

  return {
    root,
    installDir,
    asarPath,
    refDir,
    refAsarPath,
    sharedPatchDir,
    isolatedPatchDir,
    updaterDir,
    configDir,
    cleanup: () => fs.rmSync(root, { recursive: true, force: true }),
  };
}

test("Update Guard: detects real Antigravity update signal via package.json (not runtime version file) and blocks while NSIS runs", async () => {
  const sb = makeSandbox();
  try {
    // Must read real app version 2.44.0 from app.asar/package.json, NOT 44.9.1 from version file
    assert.equal(readAppVersionFromAsar(sb.asarPath), "2.44.0");

    // While NSIS installer is running -> hard block (detected=true, readyToPatch=false)
    const whileInstalling = await detectAntigravityUpdate(
      sb.asarPath,
      { lastVersion: "2.43.1" },
      {
        stabilityMs: 0,
        updaterDir: sb.updaterDir,
        isInstallerRunning: () => true,
      }
    );
    assert.equal(whileInstalling.updateDetected, true);
    assert.equal(whileInstalling.readyToPatch, false);
    assert.equal(whileInstalling.reason, "installer_running");

    // Once installer exits -> unpatched stock ASAR + bumped app version 2.44.0 -> readyToPatch=true
    const afterInstall = await detectAntigravityUpdate(
      sb.asarPath,
      { lastVersion: "2.43.1" },
      {
        stabilityMs: 10,
        updaterDir: sb.updaterDir,
        isInstallerRunning: () => false,
      }
    );
    assert.equal(afterInstall.updateDetected, true);
    assert.equal(afterInstall.readyToPatch, true);
    assert.equal(afterInstall.reason, "version_bumped_and_unpatched");
    assert.equal(afterInstall.version, "2.44.0");
    assert.equal(afterInstall.pendingUpdater?.fileName, "Antigravity-x64.exe");
  } finally {
    sb.cleanup();
  }
});

test("Update Guard: re-seeds stale OR missing app.asar.orig + saves external rollback backup + clean skew check", async () => {
  const sb = makeSandbox();
  try {
    const newStockSha = sha256File(sb.asarPath);
    const origPath = `${sb.asarPath}.orig`;

    // Case A: stale .orig from OLD version 2.43.1 while app.asar is NEW stock 2.44.0
    makeFixtureAsar(origPath, "2.43.1");
    assert.notEqual(sha256File(origPath), newStockSha);

    const repatched = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: false,
      skipLs: true,
      isInstallerRunning: () => false,
      listProcesses: () => [],
      probeFileLock: () => ({ unlocked: true }),
    });
    assert.equal(repatched.action, "repatched");
    assert.equal(repatched.verified, true);
    assert.equal(repatched.origReseed.reseeded, true);
    assert.equal(sha256File(origPath), newStockSha, "stale .orig must be refreshed to match newly-landed stock 2.44.0");
    assert.equal(readAppVersionFromAsar(sb.asarPath), "2.44.0", "patched app.asar must remain 2.44.0 (not rolled back to 2.43.1)");
    assert.equal(repatched.skewCheck?.drifted, false, "post-update skew check must report clean");

    // External rollback backup outside $INSTDIR must exist and match stock 2.44.0
    const extBackup = path.join(getGuardPaths(sb.configDir).backupRootDir, "2.44.0", "app.asar.orig");
    assert.equal(fs.existsSync(extBackup), true, "external rollback backup must exist outside $INSTDIR");
    assert.equal(sha256File(extBackup), newStockSha);

    // Case B: missing .orig (NSIS uninstaller wiped $INSTDIR) -> reseedOrigBackupIfStale recreates it cleanly
    fs.unlinkSync(origPath);
    makeFixtureAsar(sb.asarPath, "2.45.0");
    const v245Sha = sha256File(sb.asarPath);
    const reseedMissing = reseedOrigBackupIfStale(sb.asarPath, {
      backupRootDir: getGuardPaths(sb.configDir).backupRootDir,
      version: "2.45.0",
    });
    assert.equal(reseedMissing.reseeded, true);
    assert.equal(sha256File(origPath), v245Sha);
    assert.equal(sha256File(path.join(getGuardPaths(sb.configDir).backupRootDir, "2.45.0", "app.asar.orig")), v245Sha);
  } finally {
    sb.cleanup();
  }
});

test("Update Guard: handles app-relaunched-itself (--force-run), file-lock probe, idempotency, Half (B) auto-update, and no-write invariants", async () => {
  const sb = makeSandbox();
  try {
    const refAsarBefore = sha256File(sb.refAsarPath);
    const sharedRshBefore = sha256File(path.join(sb.sharedPatchDir, "remoteSyncHub.js"));
    const sharedFilesBefore = fs.readdirSync(sb.sharedPatchDir).sort();

    // Guard must refuse to target excluded antigravity-ref even if explicitly requested
    assert.throws(
      () =>
        resolveGuardedTarget({
          installations: [sb.asarPath, sb.refAsarPath],
          installName: "antigravity-ref",
          config: { excludedInstalls: ["*-ref"] },
          sharedPatchDir: sb.sharedPatchDir,
        }),
      /No eligible Antigravity install found/
    );

    // 1) Exclusive file-lock probe failing -> defers cleanly with action=deferred_locked
    const locked = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: false,
      isInstallerRunning: () => false,
      listProcesses: () => [],
      probeFileLock: () => ({ unlocked: false, reason: "asar_file_locked" }),
    });
    assert.equal(locked.action, "deferred_locked");
    assert.equal(inspectAsarStatus(sb.asarPath).patched, false);

    // 2) App relaunched itself (--force-run): closePolicy=polite closes ONLY target PID, checks lock, repacks, restores remoteSyncHub.js, verifies, relaunches
    const events = [];
    let isRunning = true;
    const repatched = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: false,
      closePolicy: "polite",
      closeTimeoutMs: 2000,
      skipLs: true,
      isInstallerRunning: () => false,
      listProcesses: () =>
        isRunning ? [{ pid: 14396, name: "Antigravity.exe", executablePath: path.join(sb.installDir, "Antigravity.exe") }] : [],
      requestClose: (pids) => {
        events.push({ step: "close", pids });
        isRunning = false;
        return pids;
      },
      probeFileLock: () => {
        events.push({ step: "probe_lock", isRunning });
        return { unlocked: !isRunning };
      },
      relaunch: (dir) => {
        events.push({ step: "relaunch", dir });
        return { launched: true, pid: 9999, exePath: path.join(dir, "Antigravity.exe") };
      },
    });
    assert.equal(repatched.action, "repatched");
    assert.equal(repatched.verified, true);
    assert.equal(repatched.relaunch.launched, true);
    assert.deepEqual(
      events.map((e) => e.step),
      ["close", "probe_lock", "relaunch"]
    );
    assert.deepEqual(events[0].pids, [14396]);
    assert.equal(inspectAsarStatus(sb.asarPath).patched, true);
    assert.doesNotThrow(() => verifyAsar(sb.asarPath));

    // Isolated dir has restored remoteSyncHub.js matching shared dir byte-for-byte
    assert.equal(sha256File(path.join(sb.isolatedPatchDir, "remoteSyncHub.js")), sharedRshBefore);

    // Hard invariants: antigravity-ref ASAR and shared patch dir are 100% untouched
    assert.equal(sha256File(sb.refAsarPath), refAsarBefore, "antigravity-ref ASAR must NEVER be modified");
    assert.equal(inspectAsarStatus(sb.refAsarPath).patched, false);
    assert.equal(sha256File(path.join(sb.sharedPatchDir, "remoteSyncHub.js")), sharedRshBefore);
    assert.deepEqual(fs.readdirSync(sb.sharedPatchDir).sort(), sharedFilesBefore, "shared dir must have ZERO writes");

    // 3) Idempotency: second cycle is a NO-OP and leaves ASAR byte-identical
    const asarHashAfterFirst = sha256File(sb.asarPath);
    const second = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: false,
      isInstallerRunning: () => false,
      listProcesses: () => [],
      probeFileLock: () => ({ unlocked: true }),
    });
    assert.equal(second.action, "noop");
    assert.equal(second.reason, "already_patched");
    assert.equal(sha256File(sb.asarPath), asarHashAfterFirst);

    // 4) Half (B) Patch Auto-Updater: new upstream commit triggers repatch via same cycle
    let appliedForNewCommit = false;
    const autoUpd = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: true,
      forcePatchCheck: true,
      isInstallerRunning: () => false,
      listProcesses: () => [],
      probeFileLock: () => ({ unlocked: true }),
      checkForUpdates: async () => ({ updateAvailable: true, localSha: "aaa111", remoteSha: "bbb222" }),
      updateFromGitHub: async () => ({ updated: true, before: "aaa111", after: "bbb222" }),
      applyPatches: async (args) => {
        appliedForNewCommit = true;
        assert.equal(args.isolatedPatchDir, sb.isolatedPatchDir);
        assert.equal(args.skipMcp, true);
        assert.equal(args.inProcess, true);
        return { ok: true };
      },
    });
    assert.equal(appliedForNewCommit, true);
    assert.equal(autoUpd.action, "repatched");
    assert.equal(autoUpd.reason, "new_patch_commit");

    const logText = fs.readFileSync(getGuardPaths(sb.configDir).logPath, "utf8");
    assert.match(logText, /Repatch triggered/);
    assert.match(logText, /Repatch completed and verified/);
  } finally {
    sb.cleanup();
  }
});

test("Update Guard: single-instance lockfile prevents duplicates, reclaims stale locks, and dry-run Scheduled Task install/uninstall works", () => {
  const sb = makeSandbox();
  try {
    const paths = getGuardPaths(sb.configDir);
    const lock1 = acquireGuardLock(paths.lockPath, { installName: "antigravity" });
    assert.equal(lock1.acquired, true);
    const lock2 = acquireGuardLock(paths.lockPath, { installName: "antigravity" });
    assert.equal(lock2.acquired, false);
    assert.equal(lock2.ownerPid, process.pid);
    lock1.release();
    assert.equal(fs.existsSync(paths.lockPath), false);

    // Stale lock with nonexistent PID is reclaimed automatically
    fs.writeFileSync(paths.lockPath, JSON.stringify({ pid: 99999999, startedAt: "2020-01-01T00:00:00Z" }), "utf8");
    const lock3 = acquireGuardLock(paths.lockPath);
    assert.equal(lock3.acquired, true);
    lock3.release();

    // restoreRemoteSyncHubIntoIsolated refuses same-dir writes
    const sameDirRes = restoreRemoteSyncHubIntoIsolated(sb.sharedPatchDir, sb.sharedPatchDir);
    assert.equal(sameDirRes.restored, false);
    assert.equal(sameDirRes.reason, "same_dir_refused");

    // Windows Scheduled Task dry-run writes hidden WScript VBS launcher running `guard once --install antigravity --isolated-patch-dir --skip-mcp`
    const inst = installGuardService({ platform: "win32", configDir: sb.configDir, dryRun: true, installName: "antigravity" });
    assert.equal(inst.installed, true);
    assert.equal(inst.scheduleMinutes, 5);
    assert.equal(fs.existsSync(inst.launcherVbsPath), true);
    const vbs = fs.readFileSync(inst.launcherVbsPath, "utf8");
    assert.match(vbs, /guard"" ""once/);
    assert.match(vbs, /--isolated-patch-dir/);
    assert.match(vbs, /--skip-mcp/);
    const uninst = uninstallGuardService({ platform: "win32", configDir: sb.configDir, dryRun: true });
    assert.equal(uninst.uninstalled, true);
    assert.equal(uninst.removedLauncher, true);
    assert.equal(fs.existsSync(inst.launcherVbsPath), false);
  } finally {
    sb.cleanup();
  }
});

test("Update Guard: --dry-run prints complete plan without closing, patching, writing state, or relaunching; never relaunches when app was closed", async () => {
  const sb = makeSandbox();
  try {
    const asarBefore = sha256File(sb.asarPath);
    let closedCalled = false;
    let relaunchedCalled = false;
    const dry = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: false,
      dryRun: true,
      closePolicy: "polite",
      isInstallerRunning: () => false,
      listProcesses: () => [{ pid: 14396, name: "Antigravity.exe", executablePath: path.join(sb.installDir, "Antigravity.exe") }],
      probeFileLock: () => ({ unlocked: false, reason: "asar_file_locked" }),
      requestClose: () => { closedCalled = true; },
      relaunch: () => { relaunchedCalled = true; },
    });
    assert.equal(dry.action, "dry_run");
    assert.equal(dry.dryRun, true);
    assert.equal(dry.plan.wouldRepatch, true);
    assert.equal(dry.plan.detectedVersion, "2.44.0");
    assert.equal(dry.plan.stockOrPatched, "stock");
    assert.deepEqual(dry.plan.wouldClosePids, [14396]);
    assert.equal(dry.plan.wouldReseedOrig, true);
    assert.equal(dry.plan.isolatedPatchDir, sb.isolatedPatchDir);
    assert.equal(dry.plan.wouldRestoreRemoteSyncHub, true);
    assert.equal(dry.plan.wouldRelaunch, true);
    assert.equal(closedCalled, false, "dry-run must NOT close any process");
    assert.equal(relaunchedCalled, false, "dry-run must NOT relaunch any process");
    assert.equal(sha256File(sb.asarPath), asarBefore, "dry-run must NOT modify app.asar");
    assert.equal(fs.existsSync(getGuardPaths(sb.configDir).statePath), false, "dry-run must NOT write state");

    // When app was NOT running and --relaunch was NOT passed -> must NOT launch the app after repatch
    const repatchClosedApp = await runGuardCycle({
      installations: [sb.asarPath, sb.refAsarPath],
      installName: "antigravity",
      config: { excludedInstalls: ["*-ref"] },
      configDir: sb.configDir,
      sharedPatchDir: sb.sharedPatchDir,
      isolatedPatchDir: sb.isolatedPatchDir,
      updaterDir: sb.updaterDir,
      stabilityMs: 0,
      autoUpdate: false,
      skipLs: true,
      isInstallerRunning: () => false,
      listProcesses: () => [],
      probeFileLock: () => ({ unlocked: true }),
      relaunch: () => { relaunchedCalled = true; return { launched: true }; },
    });
    assert.equal(repatchClosedApp.action, "repatched");
    assert.equal(repatchClosedApp.wasRunning, false);
    assert.equal(repatchClosedApp.relaunch.launched, false);
    assert.equal(relaunchedCalled, false, "must NOT launch an app the user intentionally closed");
  } finally {
    sb.cleanup();
  }
});

test("Update Guard: checkForUpdates(useGitRemote:true) uses tracking remote (no GitHub API) and tolerates only non-guard-managed dirty files", async () => {
  const { execFileSync } = await import("node:child_process");
  const { checkForUpdates, updateFromGitHub } = await import("../core/updater.mjs");
  const { DEFAULT_TOLERATED_DIRTY_FILES } = await import("../core/update-guard.mjs");

  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-git-remote-test-"));
  const bareDir = path.join(root, "remote.git");
  const cloneA = path.join(root, "clone-a");
  const cloneB = path.join(root, "clone-b");
  const git = (cwd, args) =>
    execFileSync("git", args, {
      cwd,
      encoding: "utf8",
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: "Test",
        GIT_AUTHOR_EMAIL: "test@example.com",
        GIT_COMMITTER_NAME: "Test",
        GIT_COMMITTER_EMAIL: "test@example.com",
      },
    }).trim();

  try {
    fs.mkdirSync(bareDir, { recursive: true });
    git(bareDir, ["init", "--bare"]);

    fs.mkdirSync(cloneA, { recursive: true });
    git(cloneA, ["init", "-b", "feature/win32"]);
    git(cloneA, ["remote", "add", "fork", bareDir]);
    fs.mkdirSync(path.join(cloneA, "patches", "antigravity"), { recursive: true });
    fs.writeFileSync(path.join(cloneA, "patches", "antigravity", "remoteSyncHub.js"), "// v1\n", "utf8");
    fs.writeFileSync(path.join(cloneA, "notes.txt"), "v1\n", "utf8");
    git(cloneA, ["add", "."]);
    git(cloneA, ["commit", "-m", "init"]);
    git(cloneA, ["push", "-u", "fork", "feature/win32"]);

    // 1) Same SHA on tracking remote -> updateAvailable MUST be false and MUST NOT call fetchImpl (GitHub API)
    const sameRes = await checkForUpdates({
      repoDir: cloneA,
      useGitRemote: true,
      fetchImpl: () => {
        throw new Error("GitHub API must NOT be called when useGitRemote: true");
      },
    });
    assert.equal(sameRes.remote, "fork");
    assert.equal(sameRes.branch, "feature/win32");
    assert.equal(sameRes.updateAvailable, false);
    assert.equal(sameRes.localSha, sameRes.remoteSha);

    // 2) Push a new commit from cloneB to bare remote -> updateAvailable MUST become true
    git(root, ["clone", "-b", "feature/win32", bareDir, cloneB]);
    fs.writeFileSync(path.join(cloneB, "notes.txt"), "v2\n", "utf8");
    git(cloneB, ["add", "notes.txt"]);
    git(cloneB, ["commit", "-m", "v2"]);
    git(cloneB, ["push", "origin", "feature/win32"]);

    const diffRes = await checkForUpdates({
      repoDir: cloneA,
      useGitRemote: true,
      fetchImpl: () => {
        throw new Error("GitHub API must NOT be called when useGitRemote: true");
      },
    });
    assert.equal(diffRes.updateAvailable, true);
    assert.notEqual(diffRes.localSha, diffRes.remoteSha);

    // 3) Dirty guard-managed file -> hard refusal
    fs.writeFileSync(path.join(cloneA, "notes.txt"), "dirty-local\n", "utf8");
    await assert.rejects(
      () =>
        updateFromGitHub({
          repoDir: cloneA,
          requireCleanTree: true,
          toleratedDirtyFiles: DEFAULT_TOLERATED_DIRTY_FILES,
        }),
      /Refusing auto-pull on dirty working tree/
    );
    git(cloneA, ["checkout", "--", "notes.txt"]);

    // 4) Dirty ONLY tolerated file (patches/antigravity/remoteSyncHub.js) -> warns & pulls cleanly
    fs.writeFileSync(path.join(cloneA, "patches", "antigravity", "remoteSyncHub.js"), "// parallel agent edit\n", "utf8");
    const pullRes = await updateFromGitHub({
      repoDir: cloneA,
      requireCleanTree: true,
      toleratedDirtyFiles: DEFAULT_TOLERATED_DIRTY_FILES,
    });
    assert.equal(pullRes.updated, true);
    assert.equal(pullRes.remote, "fork");
    assert.equal(pullRes.branch, "feature/win32");
    assert.deepEqual(pullRes.toleratedDirty, ["patches/antigravity/remoteSyncHub.js"]);
    assert.equal(fs.readFileSync(path.join(cloneA, "notes.txt"), "utf8").trim(), "v2");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
