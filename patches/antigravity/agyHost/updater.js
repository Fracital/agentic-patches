"use strict";

/**
 * Self update for the Antigravity host.
 *
 * The host must always deliver the latest frontend, so it checks the upstream
 * manifest on a cadence, stages the new install, re-applies the agentic
 * patches to it, verifies it, and only then swaps it in. If any step fails
 * the previous install stays in place and the host keeps serving it.
 *
 * The updater itself already exists: /home/dev/bin/antigravity-update. Its
 * flags are --check, --apply, --force and --repatch. It has no --install-dir
 * flag, so the install directory is fixed at /home/dev/Applications/Antigravity-2.0.
 * This module drives that script rather than replacing it.
 *
 * What gets updated:
 *
 *   - The frontend and the language server binary: they ship together in the
 *     tarball the updater downloads. The frontend HTML, main.js, jetbox.css and
 *     compiled_tailwind.css all come out of the same download.
 *   - The patch set: live.js, live.css and the other runtime files are
 *     written by syncRuntimePatchDir (index.mjs) out of the mod suite, so a
 *     new commit is picked up on the next restart or on the next patch sync.
 *
 * What does not get updated here: the hub language server under
 * ~/.antigravity-hub-server/bin/<version>-x64/. That one is a separate
 * download, not part of the app tarball, and the hub keeps the old version
 * side by side with the new one. See findHubLanguageServers below.
 *
 * Rollback keeps two installs:
 *   <install>        the live one
 *   <install>.prev   the previous one, moved back on a failed swap
 *   <install>.failed the broken one, kept for inspection
 */

const fs = require("node:fs");
const path = require("node:path");
const { execFile } = require("node:child_process");

const { readJson, writeJsonAtomic, hostStateDir, ensureDir } = require("./paths");

const DEFAULT_INSTALL_DIR = "/home/dev/Applications/Antigravity-2.0";
const DEFAULT_UPDATER = "/home/dev/bin/antigravity-update";
const DEFAULT_CADENCE_MINUTES = 360;
const HUB_BIN_DIR = path.join(process.env.HOME || "/home/dev", ".antigravity-hub-server", "bin");

function updaterStatePath() {
  return path.join(hostStateDir(), "update-state.json");
}

function loadUpdaterState() {
  const stored = readJson(updaterStatePath(), null);
  return {
    lastCheckedAt: String(stored?.lastCheckedAt || ""),
    lastVersion: String(stored?.lastVersion || ""),
    lastError: String(stored?.lastError || ""),
    lastAction: String(stored?.lastAction || ""),
    stagedVersion: String(stored?.stagedVersion || ""),
    rollbackCount: Number(stored?.rollbackCount || 0),
  };
}

function saveUpdaterState(state) {
  ensureDir(hostStateDir(), 0o700);
  writeJsonAtomic(updaterStatePath(), state, 0o600);
  return state;
}

/** Read the version recorded in an installed app.asar. */
function readInstalledVersion(inDir) {
  const asarPath = path.join(inDir, "resources", "app.asar");
  let raw;
  try {
    raw = fs.readFileSync(asarPath);
  } catch {
    return "";
  }
  try {
    const strLen = raw.readUInt32LE(12);
    const header = JSON.parse(raw.subarray(16, 16 + strLen).toString("utf8"));
    const file = header?.files?.["package.json"];
    if (!file || typeof file.offset !== "string") return "";
    const dataStart = 8 + raw.readUInt32LE(4);
    const pkg = JSON.parse(
      raw
        .subarray(dataStart + Number(file.offset), dataStart + Number(file.offset) + file.size)
        .toString("utf8")
    );
    return String(pkg?.version || "");
  } catch {
    return "";
  }
}

/** Compare two dotted version strings. */
function compareVersions(a, b) {
  const left = String(a || "").split(/[.-]/);
  const right = String(b || "").split(/[.-]/);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = Number(left[i] ?? 0);
    const r = Number(right[i] ?? 0);
    if (Number.isNaN(l) || Number.isNaN(r)) {
      const ls = String(left[i] ?? "");
      const rs = String(right[i] ?? "");
      if (ls !== rs) return ls > rs ? 1 : -1;
      continue;
    }
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

/**
 * The hub language servers on this box. Each is a version directory with a
 * language_server binary. The newest version is the one the host should use.
 *
 * The hub installs its own language servers and replaces the binary
 * wholesale, so a hub-side upgrade drops the ELF patches and the persona
 * models with them. The check here is what stops that: a binary that is not
 * patched is reported as unusable, so the selection can skip it.
 */
function findHubLanguageServers() {
  let entries = [];
  try {
    entries = fs.readdirSync(HUB_BIN_DIR, { withFileTypes: true });
  } catch {
    return [];
  }
  const found = [];
  for (const ent of entries) {
    if (!ent.isDirectory()) continue;
    const bin = path.join(HUB_BIN_DIR, ent.name, "language_server");
    if (!fs.existsSync(bin)) continue;
    const version = ent.name.replace(/-x64$/, "");
    found.push({ version, dir: path.join(HUB_BIN_DIR, ent.name), binary: bin });
  }
  return found.sort((a, b) => compareVersions(b.version, a.version));
}

/**
 * The hub language servers that carry the agentic patches.
 *
 * Each candidate is checked with the patch suite's own check mode. A binary
 * that is not patched is skipped, and the reason is kept so the log says
 * which one and why.
 */
async function findPatchedHubLanguageServers() {
  const candidates = findHubLanguageServers();
  const usable = [];
  const skipped = [];
  for (const candidate of candidates) {
    const check = await checkLanguageServerPatch(candidate.binary);
    if (check.ok) {
      usable.push(candidate);
    } else {
      skipped.push({ version: candidate.version, binary: candidate.binary, reason: check.error });
    }
  }
  return { usable, skipped };
}

/**
 * The remote version, read from the upstream manifest without downloading the
 * tarball. The manifest is a YAML file with a version field.
 */
async function readRemoteVersion(manifestUrl) {
  let text = "";
  try {
    const res = await fetch(manifestUrl, { headers: { "user-agent": "agy-host" } });
    if (!res.ok) return "";
    text = await res.text();
  } catch {
    return "";
  }
  const versionMatch = text.match(/^version:\s*(\S+)/m);
  return versionMatch ? String(versionMatch[1]).trim() : "";
}

/**
 * Check for an update. Returns the state without changing anything.
 */
async function checkForUpdate(options = {}) {
  const installDir = options.installDir || DEFAULT_INSTALL_DIR;
  const manifestUrl = options.manifestUrl;
  const state = loadUpdaterState();
  const localVersion = readInstalledVersion(installDir);
  const remoteVersion = await readRemoteVersion(manifestUrl);
  const result = {
    ok: true,
    localVersion,
    remoteVersion,
    updateAvailable: Boolean(remoteVersion && localVersion && remoteVersion !== localVersion),
    lastCheckedAt: state.lastCheckedAt,
    lastError: state.lastError,
  };
  state.lastCheckedAt = new Date().toISOString();
  state.lastVersion = localVersion;
  saveUpdaterState(state);
  return result;
}

/**
 * Run the existing updater. It downloads into a staging dir and patches it,
 * but it does not swap when the app is running. The host server is not the
 * IDE, so the app is usually not running and the swap happens.
 */
function runUpdater(options = {}) {
  const updater = options.updater || DEFAULT_UPDATER;
  const args = [];
  if (options.check) args.push("--check");
  if (options.force) args.push("--force");
  if (options.repatch) args.push("--repatch");
  return new Promise((resolve) => {
    execFile(
      updater,
      args,
      { timeout: 30 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          code: err?.code ?? 0,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          error: err ? String(err.message || err) : "",
        });
      }
    );
  });
}

/**
 * Swap the staged install in. The previous install is kept as <install>.prev so
 * a rollback is a rename away.
 */
function swapInstall(installDir) {
  const prevDir = `${installDir}.prev`;
  const stagedDir = `${installDir}.staged`;
  if (!fs.existsSync(stagedDir)) {
    return { ok: false, error: `no staged install at ${stagedDir}` };
  }
  try {
    if (fs.existsSync(prevDir)) fs.rmSync(prevDir, { recursive: true, force: true });
    if (fs.existsSync(installDir)) fs.renameSync(installDir, prevDir);
    fs.renameSync(stagedDir, installDir);
    return { ok: true, prevDir };
  } catch (err) {
    // Put the old install back if the swap broke halfway.
    try {
      if (!fs.existsSync(installDir) && fs.existsSync(prevDir)) {
        fs.renameSync(prevDir, installDir);
      }
    } catch {
      // The rollback attempt itself failed; report the original error.
    }
    return { ok: false, error: String(err?.message || err) };
  }
}

/**
 * Roll back to the previous install. Used when a new install fails its
 * verification after the swap.
 */
function rollbackInstall(installDir) {
  const prevDir = `${installDir}.prev`;
  const badDir = `${installDir}.failed`;
  if (!fs.existsSync(prevDir)) {
    return { ok: false, error: `no previous install at ${prevDir}` };
  }
  try {
    if (fs.existsSync(badDir)) fs.rmSync(badDir, { recursive: true, force: true });
    if (fs.existsSync(installDir)) fs.renameSync(installDir, badDir);
    fs.renameSync(prevDir, installDir);
    const state = loadUpdaterState();
    state.rollbackCount = state.rollbackCount + 1;
    state.lastAction = `rollback at ${new Date().toISOString()}`;
    saveUpdaterState(state);
    return { ok: true, failedInstallKeptAt: badDir };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

/**
 * Verify an install. The frontend bundle and the language server binary have
 * to exist, and the version has to parse.
 */
function verifyInstall(installDir) {
  const problems = [];
  const asarPath = path.join(installDir, "resources", "app.asar");
  if (!fs.existsSync(asarPath)) {
    problems.push(`missing ${asarPath}`);
  }
  const lsBin = path.join(installDir, "resources", "bin", "language_server");
  if (!fs.existsSync(lsBin)) {
    problems.push(`missing ${lsBin}`);
  }
  const version = readInstalledVersion(installDir);
  if (!version) problems.push("could not read the version from app.asar");
  return { ok: problems.length === 0, version, problems };
}

/**
 * Verify that the language server in an install carries the agentic patches.
 *
 * The updater script downloads a fresh language_server binary and only
 * patches app.asar. The binary itself needs the ELF patches from the patch
 * suite: the cross project patch and the hubCustomModels guard patch.
 * Without the guard patch the language server stops accepting the hub
 * custom_models_config, so the persona models disappear from the state file
 * and every seat pinned to a persona id loses its model.
 *
 * The check is the patch suite's own check mode, so it reads the same bytes
 * the patcher would write. It is run as a subprocess so the updater does not
 * need the patch suite's modules on its own import path.
 */
function verifyLanguageServerPatch(installDir) {
  const lsPath = path.join(installDir, "resources", "bin", "language_server");
  return checkLanguageServerPatch(lsPath);
}

/**
 * The same check, on a language server binary directly.
 *
 * The hub installs its own language servers under
 * ~/.antigravity-hub-server/bin/<version>-x64/language_server, so the check
 * has to work on a binary path and not only on an app install directory.
 */
function checkLanguageServerPatch(lsPath) {
  if (!fs.existsSync(lsPath)) {
    return Promise.resolve({ ok: false, error: `no language server at ${lsPath}` });
  }
  const checker = path.join(
    process.env.AGY_PATCH_SUITE || path.resolve(__dirname, ".."),
    "patch_ls_custom_models.mjs"
  );
  if (!fs.existsSync(checker)) {
    // Without the checker the patch state cannot be proven. Say so instead of
    // pretending the binary is fine.
    return Promise.resolve({ ok: false, error: `no patch checker at ${checker}` });
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [checker, "--check", lsPath],
      { timeout: 2 * 60 * 1000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        const text = String(stdout || "");
        // The checker prints JSON with a status field. In check mode a
        // patched binary reports "patched", an unpatched one "unpatched", and
        // a build without the guard "skipped" with the reason
        // CUSTOM_MODELS_SKIP_REASON.
        let parsed = {};
        try {
          parsed = JSON.parse(text);
        } catch {
          parsed = {};
        }
        const status = String(parsed.status || "");
        const ok = !err && status === "patched";
        resolve({
          ok,
          status,
          reason: String(parsed.reason || ""),
          stdout: text,
          stderr: String(stderr || ""),
          error: ok ? "" : patchFailureText(status, parsed.reason, err),
        });
      }
    );
  });
}

/**
 * The text for a refused patch state.
 *
 * A build without the hubCustomModels guard reports "skipped" with the
 * reason "hubCustomModels guard not present in this build". That build can
 * never carry persona models, so refusing it is right, but the message has
 * to say that, otherwise a maintainer cannot tell a broken patch from a
 * build that never had the guard.
 */
function patchFailureText(status, reason, err) {
  if (status === "skipped") {
    return `the build has no hubCustomModels guard (${reason || "guard not present in this build"}), so it cannot carry persona models`;
  }
  if (status === "unpatched") {
    return "the language server is not patched: the hubCustomModels guard is still in place";
  }
  if (err) return String(err.message || err);
  return `patch status is ${status || "unknown"}`;
}

/**
 * Patch the language server in a staged install.
 *
 * The staged install holds a fresh binary from the upstream tarball. The
 * patch suite writes <binary>.orig with the unpatched copy and patches the
 * binary in place. The .orig has to be written for the NEW binary, so the
 * stale .orig from the previous version is removed first. Without that, a
 * rollback would restore the old binary.
 */
async function patchStagedLanguageServer(stagedDir) {
  const lsPath = path.join(stagedDir, "resources", "bin", "language_server");
  if (!fs.existsSync(lsPath)) {
    return { ok: false, error: `no language server at ${lsPath}` };
  }
  const patcher = path.join(
    process.env.AGY_PATCH_SUITE || path.resolve(__dirname, ".."),
    "patch_ls_custom_models.mjs"
  );
  if (!fs.existsSync(patcher)) {
    return { ok: false, error: `no patcher at ${patcher}` };
  }
  // The patcher keeps the unpatched copy in <binary>.orig and only writes it
  // when it is absent. A leftover .orig from the previous version would be
  // the wrong binary for a rollback, so it goes before the patch.
  const origPath = `${lsPath}.orig`;
  try {
    if (fs.existsSync(origPath)) fs.rmSync(origPath);
  } catch (err) {
    return { ok: false, error: `could not clear ${origPath}: ${err?.message || err}` };
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [patcher, lsPath],
      { timeout: 2 * 60 * 1000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        let parsed = {};
        try {
          parsed = JSON.parse(String(stdout || ""));
        } catch {
          parsed = {};
        }
        const status = String(parsed.status || "");
        // The write path reports "patched" for a fresh patch and
        // "already_patched" for a binary that was already patched. Both are
        // a good outcome.
        const ok =
          !err && (status === "patched" || status === "already_patched" || parsed.alreadyPatched === true);
        resolve({
          ok,
          status,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          error: ok ? "" : patchFailureText(status, parsed.reason, err),
        });
      }
    );
  });
}

/**
 * Re-apply the patch suite to the hub language servers.
 *
 * The hub installs its own language servers over SSH and replaces the binary
 * wholesale, so they lose the patches. The patch suite's apply path covers
 * them, so the updater calls it after a swap.
 */
async function repairHubLanguageServers() {
  const cli = path.join(
    process.env.AGY_PATCH_SUITE || path.resolve(__dirname, "..", "..", ".."),
    "bin",
    "agentic-patches.mjs"
  );
  if (!fs.existsSync(cli)) {
    return { ok: false, error: `no patch CLI at ${cli}` };
  }
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      [cli, "apply"],
      { timeout: 10 * 60 * 1000, maxBuffer: 4 * 1024 * 1024 },
      (err, stdout, stderr) => {
        resolve({
          ok: !err,
          stdout: String(stdout || "").slice(-2000),
          stderr: String(stderr || "").slice(-2000),
          error: err ? String(err.message || err) : "",
        });
      }
    );
  });
}

/**
 * The full update cycle: check, download and stage, verify the staged install,
 * swap, then verify again and roll back if the new install is broken.
 */
async function performUpdate(options = {}) {
  const installDir = options.installDir || DEFAULT_INSTALL_DIR;
  const state = loadUpdaterState();
  state.lastCheckedAt = new Date().toISOString();

  const check = await checkForUpdate({ installDir, manifestUrl: options.manifestUrl });
  if (!check.updateAvailable) {
    state.lastAction = `no update (local ${check.localVersion})`;
    state.lastError = "";
    saveUpdaterState(state);
    return { ok: true, updated: false, ...check };
  }

  const run = await runUpdater({ updater: options.updater, force: options.force });
  if (!run.ok) {
    state.lastError = `updater failed: ${run.error || run.stderr}`.slice(0, 500);
    state.lastAction = "update failed";
    saveUpdaterState(state);
    return { ok: false, updated: false, error: state.lastError };
  }

  const stagedDir = `${installDir}.staged`;
  if (!fs.existsSync(stagedDir)) {
    // The updater already swapped when the app was not running. There is
    // nothing left to stage, so verify what is live now.
    const live = verifyInstall(installDir);
    if (!live.ok) {
      const back = rollbackInstall(installDir);
      state.lastError = `installed version failed verification: ${live.problems.join(", ")}`;
      state.lastAction = "rolled back";
      saveUpdaterState(state);
      return { ok: false, updated: false, error: state.lastError, rollback: back };
    }
    state.lastAction = `updated to ${live.version}`;
    state.lastVersion = live.version;
    saveUpdaterState(state);
    return { ok: true, updated: true, to: live.version, previousKeptAt: `${installDir}.prev` };
  }

  const staged = verifyInstall(stagedDir);
  if (!staged.ok) {
    state.lastError = `staged install failed verification: ${staged.problems.join(", ")}`;
    state.lastAction = "staged install rejected";
    saveUpdaterState(state);
    return { ok: false, updated: false, error: state.lastError };
  }

  // A fresh language_server binary needs the ELF patches from the patch
  // suite. The upstream update script only patches app.asar, so the binary
  // would be swapped in unpatched and the persona models would be lost.
  //
  // So the staged binary is patched first, then checked. The patch goes on
  // before the swap so the .orig backup belongs to the new binary.
  const patched = await patchStagedLanguageServer(stagedDir);
  if (!patched.ok) {
    state.lastError = `could not patch the staged language server: ${patched.error || patched.stderr}`.slice(0, 500);
    state.lastAction = "staged install rejected";
    saveUpdaterState(state);
    return { ok: false, updated: false, error: state.lastError };
  }

  const lsPatch = await verifyLanguageServerPatch(stagedDir);
  if (!lsPatch.ok) {
    state.lastError = `staged language server is not patched: ${lsPatch.error || lsPatch.stderr}`.slice(0, 500);
    state.lastAction = "staged install rejected";
    saveUpdaterState(state);
    return { ok: false, updated: false, error: state.lastError };
  }

  const swap = swapInstall(installDir);
  if (!swap.ok) {
    state.lastError = `swap failed: ${swap.error}`;
    state.lastAction = "swap failed";
    saveUpdaterState(state);
    return { ok: false, updated: false, error: state.lastError };
  }

  const live = verifyInstall(installDir);
  if (!live.ok) {
    const back = rollbackInstall(installDir);
    state.lastError = `new install failed verification: ${live.problems.join(", ")}`;
    state.lastAction = "rolled back";
    saveUpdaterState(state);
    return { ok: false, updated: false, error: state.lastError, rollback: back };
  }

  // The hub language servers are separate downloads and lose their patches
  // when the hub replaces the binary. The patch suite repairs them.
  const hub = await repairHubLanguageServers();
  if (!hub.ok) {
    // The app install is fine, so this is not a failed update. The hub
    // servers are repaired by the next apply or by a restart.
    state.lastError = `the app install updated, but the hub language servers were not repaired: ${hub.error}`.slice(0, 500);
  }

  state.lastAction = `updated to ${live.version}`;
  state.lastVersion = live.version;
  state.stagedVersion = "";
  state.lastError = "";
  saveUpdaterState(state);
  return {
    ok: true,
    updated: true,
    to: live.version,
    previousKeptAt: swap.prevDir,
  };
}

/**
 * The update loop. It checks on a cadence and calls the onResult callback with
 * what happened.
 */
function startUpdateLoop(options = {}) {
  const cadenceMs =
    Math.max(1, Number(options.cadenceMinutes || DEFAULT_CADENCE_MINUTES)) * 60 * 1000;
  let stopped = false;
  let timer = null;

  const tick = async () => {
    if (stopped) return;
    try {
      const result = await performUpdate(options);
      if (options.onResult) options.onResult(result);
    } catch (err) {
      if (options.onResult) {
        options.onResult({ ok: false, updated: false, error: String(err?.message || err) });
      }
    }
    if (stopped) return;
    timer = setTimeout(tick, cadenceMs);
    if (timer.unref) timer.unref();
  };

  // The first check runs two seconds after start, so the server is up before
  // a download competes with it for the disk.
  timer = setTimeout(tick, 2000);
  if (timer.unref) timer.unref();

  return {
    stop() {
      stopped = true;
      if (timer) clearTimeout(timer);
      timer = null;
    },
  };
}

module.exports = {
  DEFAULT_CADENCE_MINUTES,
  DEFAULT_INSTALL_DIR,
  DEFAULT_UPDATER,
  checkForUpdate,
  compareVersions,
  findHubLanguageServers,
  loadUpdaterState,
  performUpdate,
  readInstalledVersion,
  readRemoteVersion,
  rollbackInstall,
  runUpdater,
  saveUpdaterState,
  startUpdateLoop,
  swapInstall,
  patchStagedLanguageServer,
  repairHubLanguageServers,
  checkLanguageServerPatch,
  findPatchedHubLanguageServers,
  verifyInstall,
  verifyLanguageServerPatch,
};
