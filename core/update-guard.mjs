import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { inspectAsarStatus, readAsar, verifyAsar } from "./asar.mjs";
import { loadConfig, writeJsonAtomic } from "./config.mjs";
import { discoverAntigravityInstallations, getAntigravityPatchDir, getConfigDir } from "./platform.mjs";
import { REPO_ROOT, checkForUpdates, updateFromGitHub } from "./updater.mjs";
import {
  SRC_DIR as ANTIGRAVITY_SRC_DIR,
  applyAntigravityPatches,
  checkAsarCustomPatchesSkew,
  filterAntigravityInstallations,
  getInstallDirName,
  resolveInstallPatchDir,
} from "../patches/antigravity/index.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const CLI_ENTRY_PATH = path.resolve(__dirname, "..", "bin", "agentic-patches.mjs");
export const GUARD_TASK_NAME = "AgenticPatchesUpdateGuard";
export const GUARD_SYSTEMD_SERVICE_NAME = "agy-update-guard.service";

export const DEFAULT_POLL_INTERVAL_MS = 5_000;
export const DEFAULT_PATCH_CHECK_INTERVAL_MS = 30 * 60_000;
export const DEFAULT_STABILITY_MS = 2_000;
export const DEFAULT_CLOSE_TIMEOUT_MS = 15_000;
export const DEFAULT_CLOSE_POLICY = "polite"; // "polite" | "wait" | "defer"
// Files owned by external parallel workflows (e.g. LowGravity LAN/mDNS v1.1.x) that do not
// block an auto-pull; all other tracked repo/patch files remain strictly guard-managed.
export const DEFAULT_TOLERATED_DIRTY_FILES = ["patches/antigravity/remoteSyncHub.js"];

function sleepMs(ms) {
  return new Promise((resolve) => {
    setTimeout(resolve, Math.max(0, Number(ms) || 0));
  });
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

/**
 * Read the REAL Antigravity app version from `package.json` inside `app.asar`
 * (NEVER from `resources/version`, which holds the Electron runtime version e.g. 44.9.1).
 */
export function readAppVersionFromAsar(asarPath) {
  try {
    const parsed = readAsar(asarPath);
    const pkgEntry = parsed?.header?.files?.["package.json"];
    if (!pkgEntry || pkgEntry.files) return "";
    const offset = Number(pkgEntry.offset || 0);
    const size = Number(pkgEntry.size || 0);
    if (!Number.isFinite(offset) || !Number.isFinite(size) || size <= 0) return "";
    const fd = fs.openSync(asarPath, "r");
    try {
      const buf = Buffer.alloc(size);
      fs.readSync(fd, buf, 0, size, parsed.dataOffset + offset);
      const pkg = JSON.parse(buf.toString("utf8"));
      return typeof pkg?.version === "string" ? pkg.version.trim() : "";
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return "";
  }
}

/**
 * Exclusive file-lock probe for `app.asar`: verifies no running process holds an open handle
 * (stronger than a process scan; prevents EPERM on renameSync).
 */
export function probeAsarUnlocked(asarPath, opts = {}) {
  const platform = opts.platform || process.platform;
  if (!fs.existsSync(asarPath)) {
    return { unlocked: false, reason: "asar_missing" };
  }
  if (platform === "win32") {
    try {
      const ps =
        "param($p); $s = [System.IO.File]::Open($p, [System.IO.FileMode]::Open, [System.IO.FileAccess]::ReadWrite, [System.IO.FileShare]::None); $s.Dispose()";
      execFileSync("powershell.exe", ["-NoProfile", "-Command", ps, asarPath], {
        stdio: "ignore",
        timeout: 5_000,
      });
      return { unlocked: true };
    } catch (err) {
      return { unlocked: false, reason: "asar_file_locked", error: String(err?.message || err) };
    }
  }
  try {
    const fd = fs.openSync(asarPath, "r+");
    fs.closeSync(fd);
    return { unlocked: true };
  } catch (err) {
    return { unlocked: false, reason: "asar_file_locked", error: String(err?.message || err) };
  }
}

/**
 * Re-seed `<asarPath>.orig` from a newly-landed stock (unpatched, verified) `app.asar`,
 * and also save an external rollback copy outside `$INSTDIR` (since NSIS cleans `$INSTDIR` on upgrade).
 */
function isReadableAsar(asarPath) {
  try {
    const parsed = readAsar(asarPath);
    return Boolean(parsed?.header?.files && parsed.raw && parsed.raw.length >= parsed.dataOffset);
  } catch {
    return false;
  }
}

export function reseedOrigBackupIfStale(asarPath, opts = {}) {
  const status = inspectAsarStatus(asarPath);
  if (status.patched) {
    return { reseeded: false, reason: "asar_already_patched" };
  }
  if (!isReadableAsar(asarPath)) {
    return { reseeded: false, reason: "asar_integrity_invalid" };
  }
  const origPath = `${asarPath}.orig`;
  const stockSha = sha256File(asarPath);
  const version = opts.version || readAppVersionFromAsar(asarPath) || "unknown";

  // External rollback backup outside $INSTDIR
  let externalBackupPath = null;
  if (opts.backupRootDir) {
    const safeVer = String(version).replace(/[^a-zA-Z0-9._-]+/g, "_") || "unknown";
    const extDir = path.join(path.resolve(opts.backupRootDir), safeVer);
    externalBackupPath = path.join(extDir, "app.asar.orig");
    fs.mkdirSync(extDir, { recursive: true });
    let extMatches = false;
    try {
      if (fs.existsSync(externalBackupPath)) extMatches = sha256File(externalBackupPath) === stockSha;
    } catch {}
    if (!extMatches) {
      const extTmp = `${externalBackupPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
      try {
        fs.copyFileSync(asarPath, extTmp);
        fs.renameSync(extTmp, externalBackupPath);
      } finally {
        try {
          if (fs.existsSync(extTmp)) fs.unlinkSync(extTmp);
        } catch {}
      }
    }
  }

  let origMatches = false;
  if (fs.existsSync(origPath)) {
    try {
      origMatches = sha256File(origPath) === stockSha;
    } catch {}
  }
  if (origMatches) {
    return { reseeded: false, reason: "orig_already_matches_stock", stockSha, externalBackupPath };
  }
  const tmpPath = `${origPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.copyFileSync(asarPath, tmpPath);
    fs.renameSync(tmpPath, origPath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
  return { reseeded: true, origPath, stockSha, externalBackupPath };
}

function normalizeWinPath(p) {
  return path.resolve(String(p || "")).replace(/\\/g, "/").toLowerCase();
}

export function getGuardPaths(configDir = getConfigDir()) {
  const dir = path.resolve(configDir);
  return {
    configDir: dir,
    lockPath: path.join(dir, "update-guard.lock.json"),
    statePath: path.join(dir, "update-guard-state.json"),
    logPath: path.join(dir, "update-guard.log"),
    launcherVbsPath: path.join(dir, "update-guard-launcher.vbs"),
    backupRootDir: path.join(dir, "backups"),
  };
}

export function appendGuardLog(logPath, level, message, extra = null) {
  const ts = new Date().toISOString();
  const suffix = extra && typeof extra === "object" ? ` ${JSON.stringify(extra)}` : "";
  const line = `[${ts}] [${String(level || "INFO").toUpperCase()}] ${message}${suffix}\n`;
  try {
    fs.mkdirSync(path.dirname(logPath), { recursive: true });
    fs.appendFileSync(logPath, line, "utf8");
  } catch {}
  return line;
}

export function readGuardState(statePath) {
  try {
    return JSON.parse(fs.readFileSync(statePath, "utf8")) || {};
  } catch {
    return {};
  }
}

export function writeGuardState(statePath, state) {
  writeJsonAtomic(statePath, state, 0o600);
  return state;
}

export function isProcessAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 0) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/**
 * Acquire a single-instance lockfile. Automatically reclaims stale locks whose PID is no longer alive.
 * Returns { acquired, ownerPid, lockPath, release }.
 */
export function acquireGuardLock(lockPath, meta = {}) {
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  const payload = {
    pid: process.pid,
    startedAt: new Date().toISOString(),
    ...meta,
  };

  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockPath, "wx", 0o600);
      try {
        fs.writeFileSync(fd, `${JSON.stringify(payload, null, 2)}\n`, "utf8");
      } finally {
        fs.closeSync(fd);
      }
      return {
        acquired: true,
        ownerPid: process.pid,
        lockPath,
        release: () => {
          try {
            const cur = JSON.parse(fs.readFileSync(lockPath, "utf8"));
            if (cur?.pid === process.pid) fs.unlinkSync(lockPath);
          } catch {}
        },
      };
    } catch (err) {
      if (err?.code !== "EEXIST") throw err;
      let existing = null;
      try {
        existing = JSON.parse(fs.readFileSync(lockPath, "utf8"));
      } catch {}
      const alive = existing?.pid && isProcessAlive(existing.pid);
      if (alive) {
        return {
          acquired: false,
          ownerPid: existing.pid,
          startedAt: existing.startedAt || null,
          lockPath,
          release: () => {},
        };
      }
      // Stale lock from dead process: remove and retry once.
      try {
        fs.unlinkSync(lockPath);
      } catch {}
    }
  }
  return { acquired: false, ownerPid: null, lockPath, release: () => {} };
}

export function readPendingUpdaterInfo(updaterDir) {
  if (!updaterDir) return null;
  try {
    const infoPath = path.join(updaterDir, "pending", "update-info.json");
    if (!fs.existsSync(infoPath)) return null;
    const raw = JSON.parse(fs.readFileSync(infoPath, "utf8"));
    const stat = fs.statSync(infoPath);
    return {
      infoPath,
      fileName: raw?.fileName || "",
      sha512: raw?.sha512 || "",
      mtimeMs: stat.mtimeMs,
    };
  } catch {
    return null;
  }
}

export function getDefaultUpdaterDir(platform = process.platform) {
  if (platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    return path.join(localAppData, "antigravity-updater");
  }
  return path.join(os.homedir(), ".cache", "antigravity-updater");
}

/**
 * List running processes whose executable path lives strictly inside `installDir` (never sibling installs like antigravity-ref).
 */
export function listInstallProcesses(installDir, opts = {}) {
  const platform = opts.platform || process.platform;
  const targetPrefix = `${normalizeWinPath(installDir)}/`;
  if (platform === "win32") {
    try {
      const psScript =
        "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId, Name, ExecutablePath | ConvertTo-Json -Compress";
      const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
        encoding: "utf8",
        timeout: 10_000,
        stdio: ["ignore", "pipe", "ignore"],
      }).trim();
      if (!out) return [];
      const parsed = JSON.parse(out);
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list
        .filter((p) => {
          const exe = normalizeWinPath(p?.ExecutablePath || "");
          return exe.startsWith(targetPrefix);
        })
        .map((p) => ({
          pid: Number(p.ProcessId),
          name: String(p.Name || ""),
          executablePath: String(p.ExecutablePath || ""),
        }))
        .filter((p) => Number.isInteger(p.pid) && p.pid > 0);
    } catch {
      return [];
    }
  }
  if (platform === "linux" && fs.existsSync("/proc")) {
    const procs = [];
    for (const ent of fs.readdirSync("/proc")) {
      if (!/^\d+$/.test(ent)) continue;
      try {
        const exe = normalizeWinPath(fs.readlinkSync(`/proc/${ent}/exe`));
        if (exe.startsWith(targetPrefix)) {
          procs.push({ pid: Number(ent), name: path.basename(exe), executablePath: exe });
        }
      } catch {}
    }
    return procs;
  }
  return [];
}

/**
 * Detect whether an NSIS / electron-updater installer is currently running for Antigravity.
 */
export function isUpdaterInstallerRunning(updaterDir, installDir, opts = {}) {
  const platform = opts.platform || process.platform;
  if (platform !== "win32") return false;
  const updaterPrefix = updaterDir ? `${normalizeWinPath(updaterDir)}/` : "";
  const installPrefix = installDir ? `${normalizeWinPath(installDir)}/` : "";
  try {
    const psScript =
      "Get-CimInstance Win32_Process | Where-Object { $_.ExecutablePath } | Select-Object ProcessId, Name, ExecutablePath | ConvertTo-Json -Compress";
    const out = execFileSync("powershell.exe", ["-NoProfile", "-Command", psScript], {
      encoding: "utf8",
      timeout: 10_000,
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (!out) return false;
    const parsed = JSON.parse(out);
    const list = Array.isArray(parsed) ? parsed : [parsed];
    return list.some((p) => {
      const exe = normalizeWinPath(p?.ExecutablePath || "");
      const name = String(p?.Name || "").toLowerCase();
      if (updaterPrefix && exe.startsWith(updaterPrefix)) return true;
      if (installPrefix && exe.startsWith(installPrefix) && /uninstall|installer|setup/i.test(name)) return true;
      return false;
    });
  } catch {
    return false;
  }
}

/**
 * Request polite termination of ONLY the specified PIDs (no /F force kill unless opts.force === true).
 */
export function requestPoliteClose(pids, opts = {}) {
  const platform = opts.platform || process.platform;
  const force = Boolean(opts.force);
  const signaled = [];
  for (const pid of pids) {
    const num = Number(pid);
    if (!Number.isInteger(num) || num <= 0 || num === process.pid) continue;
    try {
      if (platform === "win32") {
        const args = force ? ["/PID", String(num), "/T", "/F"] : ["/PID", String(num)];
        execFileSync("taskkill.exe", args, { stdio: "ignore", timeout: 5_000 });
      } else {
        process.kill(num, force ? "SIGKILL" : "SIGTERM");
      }
      signaled.push(num);
    } catch {}
  }
  return signaled;
}

export function launchAntigravityInstall(installDir, opts = {}) {
  const platform = opts.platform || process.platform;
  const exePath =
    opts.exePath ||
    (platform === "win32" ? path.join(installDir, "Antigravity.exe") : path.join(installDir, "antigravity"));
  if (!fs.existsSync(exePath)) {
    return { launched: false, reason: "executable_not_found", exePath };
  }
  const child = spawn(exePath, [], {
    cwd: installDir,
    detached: true,
    stdio: "ignore",
  });
  child.unref();
  return { launched: true, pid: child.pid || null, exePath };
}

/**
 * Inspect the target install and determine whether an Antigravity update has landed and is stable/ready to repatch.
 */
export async function detectAntigravityUpdate(asarPath, prevState = {}, opts = {}) {
  const installDir = path.resolve(path.dirname(asarPath), "..");
  const stabilityMs = opts.stabilityMs !== undefined ? Number(opts.stabilityMs) : DEFAULT_STABILITY_MS;
  const updaterDir = opts.updaterDir !== undefined ? opts.updaterDir : getDefaultUpdaterDir(opts.platform);
  const checkInstallerRunning = opts.isInstallerRunning || isUpdaterInstallerRunning;

  if (!fs.existsSync(asarPath)) {
    return {
      updateDetected: false,
      readyToPatch: false,
      reason: "asar_missing",
      asarPath,
      installDir,
    };
  }

  if (checkInstallerRunning(updaterDir, installDir, opts)) {
    return {
      updateDetected: true,
      readyToPatch: false,
      reason: "installer_running",
      asarPath,
      installDir,
    };
  }

  const stat1 = fs.statSync(asarPath);
  if (stabilityMs > 0) {
    await sleepMs(stabilityMs);
    if (!fs.existsSync(asarPath)) {
      return { updateDetected: false, readyToPatch: false, reason: "asar_vanished", asarPath, installDir };
    }
    const stat2 = fs.statSync(asarPath);
    if (stat1.size !== stat2.size || stat1.mtimeMs !== stat2.mtimeMs) {
      return {
        updateDetected: true,
        readyToPatch: false,
        reason: "asar_still_writing",
        asarPath,
        installDir,
      };
    }
  }

  let asarStatus;
  try {
    if (!isReadableAsar(asarPath)) {
      return {
        updateDetected: true,
        readyToPatch: false,
        reason: "asar_integrity_invalid",
        asarPath,
        installDir,
      };
    }
    asarStatus = inspectAsarStatus(asarPath);
  } catch (err) {
    return {
      updateDetected: true,
      readyToPatch: false,
      reason: "asar_unreadable",
      error: String(err?.message || err),
      asarPath,
      installDir,
    };
  }

  const version = readAppVersionFromAsar(asarPath);
  const pendingUpdater = readPendingUpdaterInfo(updaterDir);
  const asarSha256 = sha256File(asarPath);
  const versionChanged = Boolean(version && prevState.lastVersion && version !== prevState.lastVersion);
  const asarHashChanged = Boolean(prevState.lastAsarSha256 && asarSha256 !== prevState.lastAsarSha256);
  const unpatched = !asarStatus.patched;

  if (unpatched) {
    const reason = versionChanged
      ? "version_bumped_and_unpatched"
      : asarHashChanged
        ? "asar_changed_and_unpatched"
        : "asar_unpatched_after_update";
    return {
      updateDetected: true,
      readyToPatch: true,
      reason,
      asarPath,
      installDir,
      version,
      previousVersion: prevState.lastVersion || "",
      versionChanged,
      asarHashChanged,
      asarSha256,
      asarSize: stat1.size,
      asarMtimeMs: stat1.mtimeMs,
      pendingUpdater,
    };
  }

  return {
    updateDetected: false,
    readyToPatch: false,
    reason: "already_patched",
    asarPath,
    installDir,
    version,
    asarSha256,
    asarSize: stat1.size,
    asarMtimeMs: stat1.mtimeMs,
    pendingUpdater,
  };
}

/**
 * Restore remoteSyncHub.js from the shared patch dir (READ-ONLY source) into the isolated patch dir (WRITE-ONLY target).
 * Never writes to the shared patch dir.
 */
export function restoreRemoteSyncHubIntoIsolated(isolatedPatchDir, sharedPatchDir = getAntigravityPatchDir()) {
  const isoResolved = path.resolve(isolatedPatchDir);
  const sharedResolved = path.resolve(sharedPatchDir);
  if (normalizeWinPath(isoResolved) === normalizeWinPath(sharedResolved)) {
    return { restored: false, reason: "same_dir_refused" };
  }
  const srcPath = path.join(sharedResolved, "remoteSyncHub.js");
  const dstPath = path.join(isoResolved, "remoteSyncHub.js");
  if (!fs.existsSync(srcPath)) {
    return { restored: false, reason: "shared_source_missing", srcPath };
  }
  const srcBuf = fs.readFileSync(srcPath);
  const srcHash = crypto.createHash("sha256").update(srcBuf).digest("hex");
  let dstHash = "";
  try {
    if (fs.existsSync(dstPath)) {
      dstHash = crypto.createHash("sha256").update(fs.readFileSync(dstPath)).digest("hex");
    }
  } catch {}
  if (dstHash === srcHash) {
    return { restored: false, reason: "already_identical", size: srcBuf.length, sha256: srcHash, dstPath };
  }
  fs.mkdirSync(isoResolved, { recursive: true });
  fs.writeFileSync(dstPath, srcBuf);
  return { restored: true, size: srcBuf.length, sha256: srcHash, srcPath, dstPath };
}

/**
 * Resolve the single guarded target installation, strictly honoring config/CLI exclusions (e.g. antigravity-ref).
 */
export function resolveGuardedTarget(opts = {}) {
  const cfg = opts.config || loadConfig();
  const rawDiscovered = opts.installations || discoverAntigravityInstallations();
  const discovered = (rawDiscovered || []).map((inst) =>
    typeof inst === "string" ? { asarPath: inst, resourcesDir: path.dirname(path.resolve(inst)) } : inst
  );
  const installFilter = opts.installName ? [opts.installName] : [];
  const excludeInstalls = Array.isArray(opts.excludeInstalls) ? opts.excludeInstalls : [];
  const { targeted, excluded } = filterAntigravityInstallations(discovered, {
    includeInstalls: installFilter,
    excludeInstalls,
    configExcludedInstalls: cfg.excludedInstalls || [],
    forceIncludeExcluded: false, // Guard NEVER overrides excluded installs (e.g. antigravity-ref).
  });
  if (targeted.length === 0) {
    const names = discovered.map((p) => getInstallDirName(p));
    throw new Error(
      `No eligible Antigravity install found for guard (install=${opts.installName || "auto"}, discovered=[${names.join(", ")}], excluded=${excluded.length})`
    );
  }
  const targetInst = targeted[0];
  const asarPath = targetInst.asarPath;
  const installName = getInstallDirName(targetInst);
  const installDir = path.resolve(path.dirname(asarPath), "..");
  const sharedPatchDir = path.resolve(opts.sharedPatchDir || getAntigravityPatchDir());
  const isolatedPatchDir = opts.isolatedPatchDir
    ? path.resolve(opts.isolatedPatchDir)
    : resolveInstallPatchDir(targetInst, { defaultPatchDir: sharedPatchDir, isolatedPatchDir: true });
  if (normalizeWinPath(isolatedPatchDir) === normalizeWinPath(sharedPatchDir)) {
    throw new Error(
      `Guard refuses to write to shared patch dir (${sharedPatchDir}); isolated patch dir required.`
    );
  }
  return {
    targetInst,
    asarPath,
    installName,
    installDir,
    isolatedPatchDir,
    sharedPatchDir,
    excluded,
  };
}

/**
 * Execute one serialized guard cycle:
 *   1. Half (B) Patch Auto-Updater (when due): check & fast-forward pull newer patches from remote.
 *   2. Half (A) Update Interceptor: detect if Antigravity updated (unpatched ASAR) or new patches landed.
 *   3. Ensure target install is closed per closePolicy (polite | wait | defer), never touching excluded installs.
 *   4. Apply patches with isolated patch dir + skipMcp + restore remoteSyncHub.js into isolated dir.
 *   5. Verify ASAR patched + valid, relaunch if appropriate, persist state & log.
 */
export async function runGuardCycle(opts = {}) {
  const paths = getGuardPaths(opts.configDir || getConfigDir());
  const log = (level, msg, extra) => appendGuardLog(paths.logPath, level, msg, extra);
  const state = readGuardState(paths.statePath);
  const nowMs = typeof opts.now === "function" ? opts.now() : Date.now();
  const target = resolveGuardedTarget(opts);

  const listProcs = opts.listProcesses || listInstallProcesses;
  const politeClose = opts.requestClose || requestPoliteClose;
  const relaunchFn = opts.relaunch || launchAntigravityInstall;
  const closePolicy = opts.closePolicy || DEFAULT_CLOSE_POLICY;
  const closeTimeoutMs = opts.closeTimeoutMs !== undefined ? Number(opts.closeTimeoutMs) : DEFAULT_CLOSE_TIMEOUT_MS;
  const autoUpdate = opts.autoUpdate !== false;
  const patchCheckIntervalMs =
    opts.patchCheckIntervalMs !== undefined ? Number(opts.patchCheckIntervalMs) : DEFAULT_PATCH_CHECK_INTERVAL_MS;

  // --- Half (B): Patch Auto-Updater ---
  let patchUpdate = { checked: false, updated: false, skipped: !autoUpdate };
  const lastPatchCheckMs = Number(state.lastPatchCheckMs || 0);
  const patchCheckDue = autoUpdate && (Boolean(opts.forcePatchCheck) || nowMs - lastPatchCheckMs >= patchCheckIntervalMs);

  if (patchCheckDue) {
    try {
      const checkFn = opts.checkForUpdates || checkForUpdates;
      const pullFn = opts.updateFromGitHub || updateFromGitHub;
      const check = await checkFn({ repoDir: opts.repoDir || REPO_ROOT, remote: opts.remote, useGitRemote: true });
      if (!opts.dryRun) state.lastPatchCheckMs = nowMs;
      patchUpdate = { checked: true, updated: false, check };
      if (check.updateAvailable && !opts.dryRun) {
        log("INFO", "Newer patch commits detected; pulling fast-forward update", {
          localSha: check.localSha,
          remoteSha: check.remoteSha,
        });
        const pullRes = await pullFn({
          repoDir: opts.repoDir || REPO_ROOT,
          remote: opts.remote,
          requireCleanTree: true,
          toleratedDirtyFiles: opts.toleratedDirtyFiles || DEFAULT_TOLERATED_DIRTY_FILES,
        });
        if (Array.isArray(pullRes.toleratedDirty) && pullRes.toleratedDirty.length > 0) {
          log("WARN", "Continuing auto-pull with tolerated non-guard-managed dirty file(s)", {
            toleratedDirty: pullRes.toleratedDirty,
          });
        }
        patchUpdate = { checked: true, updated: Boolean(pullRes.updated), ...pullRes };
        if (pullRes.updated) {
          state.pendingPatchCommit = pullRes.after;
          log("INFO", "Pulled newer patches", { before: pullRes.before, after: pullRes.after });
        }
      }
    } catch (err) {
      patchUpdate = { checked: true, updated: false, error: String(err?.message || err) };
      if (!opts.dryRun) log("WARN", "Patch auto-update check/pull failed", { error: patchUpdate.error });
    }
  }

  // --- Half (A): Antigravity Update Interceptor ---
  const detection = await detectAntigravityUpdate(target.asarPath, state, {
    stabilityMs: opts.stabilityMs,
    updaterDir: opts.updaterDir,
    isInstallerRunning: opts.isInstallerRunning,
    platform: opts.platform,
  });

  const needsPatchFromRepoUpdate = Boolean(
    (state.pendingPatchCommit && state.pendingPatchCommit !== state.lastAppliedPatchCommit) ||
      (opts.dryRun && patchUpdate.check?.updateAvailable)
  );
  const needsRepatch = Boolean(
    (detection.updateDetected && detection.readyToPatch) || needsPatchFromRepoUpdate || opts.forceRepatch
  );

  // --- Dry-run mode: compute complete plan with ZERO mutations, closes, patches, or relaunches ---
  if (opts.dryRun) {
    const runningNow = listProcs(target.installDir, opts);
    const probeLock = opts.probeFileLock || probeAsarUnlocked;
    const lockProbe = probeLock(target.asarPath, opts);
    const asarStatus = inspectAsarStatus(target.asarPath);
    const origPath = `${target.asarPath}.orig`;
    const stockSha = !asarStatus.patched && fs.existsSync(target.asarPath) ? sha256File(target.asarPath) : null;
    const wouldReseedOrig = Boolean(
      !asarStatus.patched && (!fs.existsSync(origPath) || (stockSha && sha256File(origPath) !== stockSha))
    );
    const triggerReason = detection.updateDetected
      ? detection.reason
      : needsPatchFromRepoUpdate
        ? "new_patch_commit"
        : opts.forceRepatch
          ? "forced_repatch"
          : detection.reason;
    const wouldClosePids =
      needsRepatch && runningNow.length > 0 && closePolicy === "polite" ? runningNow.map((p) => p.pid) : [];
    const wouldRelaunch = Boolean(
      needsRepatch && opts.relaunch !== false && (runningNow.length > 0 || opts.alwaysRelaunch === true)
    );
    return {
      action: "dry_run",
      dryRun: true,
      plan: {
        wouldRepatch: needsRepatch,
        triggerReason,
        installName: target.installName,
        asarPath: target.asarPath,
        detectedVersion: detection.version || readAppVersionFromAsar(target.asarPath),
        stockOrPatched: asarStatus.patched ? "patched" : "stock",
        runningPids: runningNow.map((p) => p.pid),
        closePolicy,
        wouldClosePids,
        lockUnlocked: Boolean(lockProbe.unlocked),
        wouldReseedOrig,
        isolatedPatchDir: target.isolatedPatchDir,
        wouldRestoreRemoteSyncHub: fs.existsSync(path.join(target.sharedPatchDir, "remoteSyncHub.js")),
        wouldRelaunch,
        patchUpdateAvailable: Boolean(patchUpdate.check?.updateAvailable),
      },
      detection,
      patchUpdate,
    };
  }

  if (!needsRepatch) {
    const noopAction = detection.updateDetected ? "deferred_updating" : "noop";
    if (detection.updateDetected && !detection.readyToPatch) {
      log("INFO", "Antigravity update in progress; deferring repatch until stable", {
        reason: detection.reason,
        install: target.installName,
      });
    }
    if (detection.version) state.lastVersion = detection.version;
    state.lastAction = noopAction;
    state.lastCheckedAt = new Date(nowMs).toISOString();
    writeGuardState(paths.statePath, state);
    return {
      action: noopAction,
      reason: detection.reason,
      target: {
        installName: target.installName,
        asarPath: target.asarPath,
        isolatedPatchDir: target.isolatedPatchDir,
      },
      detection,
      patchUpdate,
    };
  }

  const triggerReason = detection.updateDetected
    ? detection.reason
    : needsPatchFromRepoUpdate
      ? "new_patch_commit"
      : "forced_repatch";

  if (detection.updateDetected) {
    state.lastDetectedAt = new Date(nowMs).toISOString();
  }

  log("INFO", "Repatch triggered", {
    install: target.installName,
    reason: triggerReason,
    version: detection.version,
    isolatedPatchDir: target.isolatedPatchDir,
  });

  // --- Process Lock / EPERM Handling ---
  let running = listProcs(target.installDir, opts);
  const wasRunning = running.length > 0;

  if (wasRunning) {
    if (closePolicy === "defer") {
      log("INFO", "Target install is running and closePolicy=defer; deferring repatch", {
        install: target.installName,
        pids: running.map((p) => p.pid),
      });
      state.lastAction = "deferred_running";
      state.lastCheckedAt = new Date(nowMs).toISOString();
      writeGuardState(paths.statePath, state);
      return {
        action: "deferred_running",
        reason: "target_process_running",
        runningPids: running.map((p) => p.pid),
        target: { installName: target.installName, asarPath: target.asarPath, isolatedPatchDir: target.isolatedPatchDir },
        detection,
        patchUpdate,
      };
    }

    if (closePolicy === "polite") {
      const pids = running.map((p) => p.pid);
      log("INFO", "Politely closing target Antigravity processes before ASAR repack", {
        install: target.installName,
        pids,
      });
      politeClose(pids, { platform: opts.platform, force: Boolean(opts.forceClose) });
    } else {
      log("INFO", "Waiting for target Antigravity processes to exit (closePolicy=wait)", {
        install: target.installName,
        pids: running.map((p) => p.pid),
      });
    }

    const deadline = Date.now() + Math.max(0, closeTimeoutMs);
    const pollStep = Math.min(250, Math.max(25, Math.floor(closeTimeoutMs / 10) || 50));
    while (running.length > 0 && Date.now() < deadline) {
      await sleepMs(pollStep);
      running = listProcs(target.installDir, opts);
    }

    if (running.length > 0) {
      log("WARN", "Target Antigravity still running after close timeout; deferring repatch to avoid EPERM", {
        install: target.installName,
        pids: running.map((p) => p.pid),
        closeTimeoutMs,
      });
      state.lastAction = "deferred_running";
      state.lastCheckedAt = new Date(nowMs).toISOString();
      writeGuardState(paths.statePath, state);
      return {
        action: "deferred_running",
        reason: "close_timeout_exceeded",
        runningPids: running.map((p) => p.pid),
        target: { installName: target.installName, asarPath: target.asarPath, isolatedPatchDir: target.isolatedPatchDir },
        detection,
        patchUpdate,
      };
    }
  }

  // --- Exclusive file-lock probe (stronger than process scan; catches locks before renameSync) ---
  const probeLock = opts.probeFileLock || probeAsarUnlocked;
  const lockProbe = probeLock(target.asarPath, opts);
  if (!lockProbe.unlocked) {
    log("WARN", "app.asar exclusive file-lock probe failed; deferring repatch to avoid EPERM", {
      install: target.installName,
      reason: lockProbe.reason,
    });
    state.lastAction = "deferred_locked";
    state.lastCheckedAt = new Date(nowMs).toISOString();
    writeGuardState(paths.statePath, state);
    return {
      action: "deferred_locked",
      reason: lockProbe.reason || "asar_file_locked",
      target: { installName: target.installName, asarPath: target.asarPath, isolatedPatchDir: target.isolatedPatchDir },
      detection,
      patchUpdate,
    };
  }

  // --- Re-seed stale or missing app.asar.orig + external rollback backup outside $INSTDIR ---
  const origReseed = reseedOrigBackupIfStale(target.asarPath, {
    backupRootDir: paths.backupRootDir,
    version: detection.version,
  });
  if (origReseed.reseeded) {
    log("INFO", "Refreshed app.asar.orig from newly-landed stock app.asar", {
      origPath: origReseed.origPath,
      stockSha: origReseed.stockSha,
      externalBackupPath: origReseed.externalBackupPath,
    });
  }

  // --- Single unified in-process apply path (inside the same lockfile & mutex — NEVER spawns a second apply) ---
  let applyResult;
  try {
    if (typeof opts.applyPatches === "function") {
      applyResult = await opts.applyPatches({
        asarPath: target.asarPath,
        installName: target.installName,
        isolatedPatchDir: target.isolatedPatchDir,
        skipMcp: true,
        inProcess: true,
      });
    } else {
      applyResult = applyAntigravityPatches({
        asarPath: target.asarPath,
        patchDir: target.isolatedPatchDir,
        isolatedPatchDir: true,
        skipMcp: true,
        skipLs: Boolean(opts.skipLs),
      });
    }
  } catch (err) {
    const errMsg = String(err?.message || err);
    log("ERROR", "Repatch apply failed", { install: target.installName, error: errMsg });
    state.lastAction = "failed";
    state.lastError = { at: new Date(nowMs).toISOString(), error: errMsg };
    writeGuardState(paths.statePath, state);
    return {
      action: "failed",
      reason: "apply_error",
      error: errMsg,
      target: { installName: target.installName, asarPath: target.asarPath, isolatedPatchDir: target.isolatedPatchDir },
      detection,
      patchUpdate,
    };
  }

  // --- Restore remoteSyncHub.js (READ-ONLY shared -> WRITE-ONLY isolated) ---
  const rshRestore = restoreRemoteSyncHubIntoIsolated(target.isolatedPatchDir, target.sharedPatchDir);

  // --- Verify Repack & Skew ---
  const postStatus = inspectAsarStatus(target.asarPath);
  let postVerifyOk = false;
  let postVerifyError = null;
  try {
    verifyAsar(target.asarPath);
    postVerifyOk = true;
  } catch (err) {
    postVerifyError = String(err?.message || err);
  }
  let skewCheck = null;
  try {
    skewCheck = checkAsarCustomPatchesSkew(target.asarPath, path.join(ANTIGRAVITY_SRC_DIR, "customPatches.js"));
  } catch {}
  const verified = Boolean(postStatus.patched && postVerifyOk && skewCheck?.drifted !== true);
  if (!verified) {
    log("ERROR", "Post-apply ASAR verification failed", {
      install: target.installName,
      patched: postStatus.patched,
      valid: postVerifyOk,
      drifted: Boolean(skewCheck?.drifted),
      error: postVerifyError,
    });
    state.lastAction = "failed";
    state.lastCheckedAt = new Date(nowMs).toISOString();
    writeGuardState(paths.statePath, state);
    return {
      action: "failed",
      reason: skewCheck?.drifted ? "skew_detected" : "verify_failed",
      postStatus,
      postVerifyOk,
      postVerifyError,
      skewCheck,
      origReseed,
      rshRestore,
      target: { installName: target.installName, asarPath: target.asarPath, isolatedPatchDir: target.isolatedPatchDir },
    };
  }

  // --- Relaunch current binary ONLY if app was running before or --relaunch explicitly requested, and NSIS is NOT running ---
  let relaunch = { launched: false, skipped: true };
  const checkInstallerRunning = opts.isInstallerRunning || isUpdaterInstallerRunning;
  const updaterDir = opts.updaterDir !== undefined ? opts.updaterDir : getDefaultUpdaterDir(opts.platform);
  if (opts.relaunch !== false && (wasRunning || opts.alwaysRelaunch === true)) {
    if (checkInstallerRunning(updaterDir, target.installDir, opts)) {
      relaunch = { launched: false, skipped: true, reason: "installer_running" };
      log("WARN", "Skipped relaunch because NSIS installer is running", relaunch);
    } else {
      relaunch = relaunchFn(target.installDir, opts);
      log("INFO", "Relaunched Antigravity after repatch", relaunch);
    }
  }

  state.lastAction = "repatched";
  state.lastVersion = readAppVersionFromAsar(target.asarPath) || detection.version || "";
  state.lastAsarSha256 = sha256File(target.asarPath);
  state.lastRepatchedAt = new Date(nowMs).toISOString();
  state.lastTriggerReason = triggerReason;
  if (state.pendingPatchCommit) {
    state.lastAppliedPatchCommit = state.pendingPatchCommit;
  }
  state.lastCheckedAt = new Date(nowMs).toISOString();
  delete state.lastError;
  writeGuardState(paths.statePath, state);

  log("INFO", "Repatch completed and verified", {
    install: target.installName,
    version: state.lastVersion,
    origReseeded: origReseed.reseeded,
    drifted: Boolean(skewCheck?.drifted),
    rshRestored: rshRestore.restored,
    relaunched: relaunch.launched,
  });

  return {
    action: "repatched",
    reason: triggerReason,
    verified: true,
    wasRunning,
    relaunch,
    origReseed,
    skewCheck,
    rshRestore,
    applyResult,
    target: { installName: target.installName, asarPath: target.asarPath, isolatedPatchDir: target.isolatedPatchDir },
    detection,
    patchUpdate,
  };
}

/**
 * Start the continuous serialized guard daemon (single-instance lock + in-process mutex).
 */
export async function runGuardDaemon(opts = {}) {
  const paths = getGuardPaths(opts.configDir || getConfigDir());
  const lock = acquireGuardLock(paths.lockPath, {
    installName: opts.installName || "antigravity",
    closePolicy: opts.closePolicy || DEFAULT_CLOSE_POLICY,
  });
  if (!lock.acquired) {
    const msg = `Update guard already running (pid=${lock.ownerPid}, lock=${lock.lockPath})`;
    appendGuardLog(paths.logPath, "WARN", msg);
    return { started: false, alreadyRunning: true, ownerPid: lock.ownerPid, lockPath: lock.lockPath };
  }

  const pollMs = Math.max(500, Number(opts.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS);
  let stopped = false;
  let inFlight = false;
  let timer = null;

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearInterval(timer);
    timer = null;
    lock.release();
    appendGuardLog(paths.logPath, "INFO", "Update guard stopped");
  };

  const tick = async () => {
    if (stopped || inFlight) return null;
    inFlight = true;
    try {
      return await runGuardCycle(opts);
    } catch (err) {
      appendGuardLog(paths.logPath, "ERROR", "Guard cycle threw unexpected error", {
        error: String(err?.message || err),
      });
      return { action: "error", error: String(err?.message || err) };
    } finally {
      inFlight = false;
    }
  };

  appendGuardLog(paths.logPath, "INFO", "Update guard started", {
    pid: process.pid,
    installName: opts.installName || "antigravity",
    pollMs,
    patchCheckIntervalMs: opts.patchCheckIntervalMs || DEFAULT_PATCH_CHECK_INTERVAL_MS,
    closePolicy: opts.closePolicy || DEFAULT_CLOSE_POLICY,
  });

  if (opts.once) {
    try {
      const result = await tick();
      return { started: true, once: true, result };
    } finally {
      stop();
    }
  }

  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await tick();
  timer = setInterval(() => {
    void tick();
  }, pollMs);

  return { started: true, pid: process.pid, lockPath: lock.lockPath, stop };
}

/**
 * Install background startup service:
 * - Windows: per-user Scheduled Task (`/SC MINUTE /MO 5`, no elevation) launching a hidden WScript VBS wrapper running `guard once`.
 * - Linux: ~/.config/systemd/user/agy-update-guard.service (matching host-diag-mcp convention).
 */
export function installGuardService(opts = {}) {
  const platform = opts.platform || process.platform;
  const configDir = opts.configDir || getConfigDir();
  const paths = getGuardPaths(configDir);
  const nodeBin = opts.nodeBin || process.execPath || "node";
  const cliPath = opts.cliPath || CLI_ENTRY_PATH;
  const installName = opts.installName || "antigravity";
  const closePolicy = opts.closePolicy || DEFAULT_CLOSE_POLICY;
  const pollMs = Number(opts.pollIntervalMs) || DEFAULT_POLL_INTERVAL_MS;
  const patchCheckMs = Number(opts.patchCheckIntervalMs) || DEFAULT_PATCH_CHECK_INTERVAL_MS;

  const guardMode = platform === "win32" ? "once" : "run";
  const intervalMinutes = Math.max(1, Math.round((Number(opts.scheduleMinutes) || 5)));
  const guardArgs = [
    cliPath,
    "guard",
    guardMode,
    "--install",
    installName,
    "--isolated-patch-dir",
    "--skip-mcp",
    "--close-policy",
    closePolicy,
    "--poll-ms",
    String(pollMs),
    "--patch-check-ms",
    String(patchCheckMs),
  ];
  if (opts.autoUpdate === false) guardArgs.push("--no-auto-update");
  if (opts.relaunch === false) guardArgs.push("--no-relaunch");

  if (platform === "win32") {
    fs.mkdirSync(paths.configDir, { recursive: true });
    const q = (s) => `"${String(s).replace(/"/g, '""')}"`;
    const cmdLine = `${q(nodeBin)} ${guardArgs.map(q).join(" ")}`;
    const vbsContent = [
      "' Auto-generated by agentic-patches guard install-service",
      'Set WshShell = CreateObject("WScript.Shell")',
      `WshShell.Run "${cmdLine.replace(/"/g, '""')}", 0, False`,
      "",
    ].join("\r\n");
    fs.writeFileSync(paths.launcherVbsPath, vbsContent, "utf8");

    const tr = `wscript.exe //B //Nologo "${paths.launcherVbsPath}"`;
    if (opts.dryRun) {
      return {
        installed: true,
        dryRun: true,
        platform: "win32",
        taskName: GUARD_TASK_NAME,
        scheduleMinutes: intervalMinutes,
        launcherVbsPath: paths.launcherVbsPath,
        command: tr,
      };
    }

    // Per-user Scheduled Task running every N minutes under the current user (no elevation required).
    execFileSync(
      "schtasks.exe",
      ["/Create", "/F", "/SC", "MINUTE", "/MO", String(intervalMinutes), "/TN", GUARD_TASK_NAME, "/TR", tr],
      { stdio: "ignore", timeout: 15_000 }
    );
    return {
      installed: true,
      platform: "win32",
      taskName: GUARD_TASK_NAME,
      scheduleMinutes: intervalMinutes,
      launcherVbsPath: paths.launcherVbsPath,
      command: tr,
    };
  }

  if (platform === "linux") {
    const homeDir = opts.homeDir || os.homedir();
    const unitDir = path.join(homeDir, ".config", "systemd", "user");
    const unitPath = path.join(unitDir, GUARD_SYSTEMD_SERVICE_NAME);
    const execLine = [nodeBin, ...guardArgs]
      .map((a) => (/\s/.test(a) ? `"${a.replace(/"/g, '\\"')}"` : a))
      .join(" ");
    const unitContent = `[Unit]
Description=Antigravity Update Interceptor & Patch Auto-Updater
After=network-online.target graphical-session.target
Wants=network-online.target

[Service]
Type=simple
ExecStart=${execLine}
Restart=always
RestartSec=5

[Install]
WantedBy=default.target
`;
    fs.mkdirSync(unitDir, { recursive: true });
    fs.writeFileSync(unitPath, unitContent, { mode: 0o644 });
    if (!opts.dryRun && opts.enable !== false) {
      execFileSync("systemctl", ["--user", "daemon-reload"], { stdio: "ignore" });
      execFileSync("systemctl", ["--user", "enable", "--now", GUARD_SYSTEMD_SERVICE_NAME], { stdio: "ignore" });
    }
    return {
      installed: true,
      platform: "linux",
      serviceName: GUARD_SYSTEMD_SERVICE_NAME,
      unitPath,
    };
  }

  return { installed: false, skipped: true, reason: `unsupported_platform:${platform}` };
}

export function uninstallGuardService(opts = {}) {
  const platform = opts.platform || process.platform;
  const paths = getGuardPaths(opts.configDir || getConfigDir());

  if (platform === "win32") {
    if (!opts.dryRun) {
      try {
        execFileSync("schtasks.exe", ["/Delete", "/F", "/TN", GUARD_TASK_NAME], { stdio: "ignore", timeout: 10_000 });
      } catch {}
    }
    let removedLauncher = false;
    try {
      if (fs.existsSync(paths.launcherVbsPath)) {
        fs.unlinkSync(paths.launcherVbsPath);
        removedLauncher = true;
      }
    } catch {}
    return { uninstalled: true, platform: "win32", taskName: GUARD_TASK_NAME, removedLauncher };
  }

  if (platform === "linux") {
    const homeDir = opts.homeDir || os.homedir();
    const unitPath = path.join(homeDir, ".config", "systemd", "user", GUARD_SYSTEMD_SERVICE_NAME);
    if (!opts.dryRun) {
      try {
        execFileSync("systemctl", ["--user", "disable", "--now", GUARD_SYSTEMD_SERVICE_NAME], { stdio: "ignore" });
      } catch {}
    }
    const existed = fs.existsSync(unitPath);
    if (existed) fs.unlinkSync(unitPath);
    return { uninstalled: true, platform: "linux", serviceName: GUARD_SYSTEMD_SERVICE_NAME, removedUnit: existed };
  }

  return { uninstalled: false, skipped: true, reason: `unsupported_platform:${platform}` };
}

export function getGuardServiceStatus(opts = {}) {
  const platform = opts.platform || process.platform;
  const paths = getGuardPaths(opts.configDir || getConfigDir());
  const state = readGuardState(paths.statePath);
  let lock = null;
  let running = false;
  try {
    if (fs.existsSync(paths.lockPath)) {
      lock = JSON.parse(fs.readFileSync(paths.lockPath, "utf8"));
      running = Boolean(lock?.pid && isProcessAlive(lock.pid));
    }
  } catch {}

  let serviceInstalled = false;
  let lastRunTime = null;
  let nextRunTime = null;
  if (platform === "win32") {
    if (opts.skipOsQuery) {
      serviceInstalled = fs.existsSync(paths.launcherVbsPath);
    } else {
      try {
        const out = execFileSync("schtasks.exe", ["/Query", "/TN", GUARD_TASK_NAME, "/FO", "LIST", "/V"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
          timeout: 5_000,
        });
        serviceInstalled = true;
        const mLast = out.match(/Last Run Time:\s*(.+)/i);
        const mNext = out.match(/Next Run Time:\s*(.+)/i);
        if (mLast) lastRunTime = mLast[1].trim();
        if (mNext) nextRunTime = mNext[1].trim();
      } catch {
        serviceInstalled = false;
      }
    }
  } else if (platform === "linux") {
    const homeDir = opts.homeDir || os.homedir();
    serviceInstalled = fs.existsSync(path.join(homeDir, ".config", "systemd", "user", GUARD_SYSTEMD_SERVICE_NAME));
  }

  let currentInstall = null;
  try {
    const target = resolveGuardedTarget(opts);
    const asarStatus = inspectAsarStatus(target.asarPath);
    currentInstall = {
      installName: target.installName,
      asarPath: target.asarPath,
      version: readAppVersionFromAsar(target.asarPath),
      state: asarStatus.patched ? "patched" : "stock",
      patched: asarStatus.patched,
      isolatedPatchDir: target.isolatedPatchDir,
    };
  } catch {}

  let recentLogs = [];
  try {
    if (fs.existsSync(paths.logPath)) {
      recentLogs = fs.readFileSync(paths.logPath, "utf8").trim().split(/\r?\n/).slice(-10);
    }
  } catch {}

  return {
    platform,
    running,
    lock,
    serviceInstalled,
    taskName: platform === "win32" ? GUARD_TASK_NAME : GUARD_SYSTEMD_SERVICE_NAME,
    lastRunTime,
    nextRunTime,
    lastAction: state.lastAction || null,
    lastDetectedAt: state.lastDetectedAt || null,
    lastRepatchedAt: state.lastRepatchedAt || null,
    lastAppliedPatchCommit: state.lastAppliedPatchCommit || null,
    currentInstall,
    paths,
    state,
    recentLogs,
  };
}
