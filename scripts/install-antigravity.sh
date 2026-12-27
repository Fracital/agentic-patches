#!/usr/bin/env bash
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
DRY_RUN=0
NO_STOP=0
NO_RELAUNCH=0
SKIP_LS=0
SKIP_PREFS=0
ASAR_OVERRIDE=""
PATCH_DIR_OVERRIDE=""
LAUNCH_CMD_OVERRIDE=""
STOP_TIMEOUT_SEC="${AGY_STOP_TIMEOUT_SEC:-15}"

usage() {
  cat <<'EOF'
Usage: scripts/install-antigravity.sh [--dry-run] [--no-stop] [--no-relaunch] [--skip-ls] [--skip-prefs] [--asar <path>] [--patch-dir <dir>] [--launch-cmd <cmd>] [--help]

Stops Antigravity if running (releasing the app.asar lock), backs up app.asar,
applies patches from this repository, relaunches Antigravity, and verifies
the patched ASAR and runtime files against the repository copies.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    --no-stop)
      NO_STOP=1
      shift
      ;;
    --no-relaunch)
      NO_RELAUNCH=1
      shift
      ;;
    --skip-ls)
      SKIP_LS=1
      shift
      ;;
    --skip-prefs)
      SKIP_PREFS=1
      shift
      ;;
    --asar)
      if [[ $# -lt 2 ]]; then
        echo "error: --asar requires a path argument" >&2
        usage >&2
        exit 2
      fi
      ASAR_OVERRIDE="$2"
      shift 2
      ;;
    --patch-dir)
      if [[ $# -lt 2 ]]; then
        echo "error: --patch-dir requires a directory argument" >&2
        usage >&2
        exit 2
      fi
      PATCH_DIR_OVERRIDE="$2"
      shift 2
      ;;
    --launch-cmd)
      if [[ $# -lt 2 ]]; then
        echo "error: --launch-cmd requires a command path argument" >&2
        usage >&2
        exit 2
      fi
      LAUNCH_CMD_OVERRIDE="$2"
      shift 2
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "error: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! command -v node >/dev/null 2>&1; then
  echo "error: Node.js 18+ is required (node not found in PATH)" >&2
  exit 1
fi

NODE_MAJOR="$(node -p "Number(process.versions.node.split('.')[0])")"
if [[ "${NODE_MAJOR}" -lt 18 ]]; then
  echo "error: Node.js 18+ is required (found $(node -v))" >&2
  exit 1
fi

if [[ -n "${ASAR_OVERRIDE}" ]]; then
  export AGY_ASAR_PATH="${ASAR_OVERRIDE}"
fi
if [[ -n "${PATCH_DIR_OVERRIDE}" ]]; then
  export AGY_PATCH_DIR="${PATCH_DIR_OVERRIDE}"
fi

# Step 1: Discover install directory, app.asar, and patch dir via core/platform.mjs
# so detection stays on the repo's single source of truth.
DISCOVERY_OUTPUT="$(
  REPO_ROOT="${REPO_ROOT}" node --input-type=module -e '
    import fs from "node:fs";
    import path from "node:path";
    import { pathToFileURL } from "node:url";

    const repoRoot = process.env.REPO_ROOT;
    const platformMod = await import(pathToFileURL(path.join(repoRoot, "core", "platform.mjs")).href);
    const installs = platformMod.discoverAntigravityInstallations();
    const patchDir = platformMod.getAntigravityPatchDir();

    if (installs.length === 0) {
      const hint = process.env.AGY_ASAR_PATH || "standard install paths";
      console.error(`error: no Antigravity installation found at ${hint} (pass --asar <path>/app.asar or set AGY_ASAR_PATH)`);
      process.exit(1);
    }

    const inst = installs[0];
    const resourcesDir = inst.resourcesDir;
    const installDir =
      process.platform === "darwin" && path.basename(path.dirname(resourcesDir)) === "Contents"
        ? path.dirname(path.dirname(resourcesDir))
        : path.dirname(resourcesDir);

    const binaryCandidates =
      process.platform === "darwin"
        ? [
            path.join(installDir, "Contents", "MacOS", "Antigravity"),
            path.join(installDir, "Contents", "MacOS", "antigravity-app"),
          ]
        : [
            path.join(installDir, "antigravity-app"),
            path.join(installDir, "antigravity"),
            path.join(installDir, "Antigravity"),
          ];
    const detectedBin = binaryCandidates.find((p) => fs.existsSync(p)) || "";

    for (const [k, v] of [
      ["INSTALL_DIR", installDir],
      ["RESOURCES_DIR", resourcesDir],
      ["ASAR_PATH", inst.asarPath],
      ["ORIG_ASAR_PATH", inst.origAsarPath],
      ["PATCH_DIR", patchDir],
      ["DETECTED_BIN", detectedBin],
    ]) {
      console.log(`${k}=${v}`);
    }
  '
)"

INSTALL_DIR=""
RESOURCES_DIR=""
ASAR_PATH=""
ORIG_ASAR_PATH=""
PATCH_DIR=""
DETECTED_BIN=""
while IFS='=' read -r key val; do
  case "${key}" in
    INSTALL_DIR) INSTALL_DIR="${val}" ;;
    RESOURCES_DIR) RESOURCES_DIR="${val}" ;;
    ASAR_PATH) ASAR_PATH="${val}" ;;
    ORIG_ASAR_PATH) ORIG_ASAR_PATH="${val}" ;;
    PATCH_DIR) PATCH_DIR="${val}" ;;
    DETECTED_BIN) DETECTED_BIN="${val}" ;;
  esac
done <<< "${DISCOVERY_OUTPUT}"

LAUNCH_CMD="${LAUNCH_CMD_OVERRIDE:-${DETECTED_BIN}}"

if [[ ! -f "${ASAR_PATH}" || ! -r "${ASAR_PATH}" ]]; then
  echo "error: app.asar missing or unreadable at ${ASAR_PATH}" >&2
  exit 1
fi

PREFIX=""
if [[ "${DRY_RUN}" -eq 1 ]]; then
  PREFIX="[dry-run] "
fi

echo "${PREFIX}step 1/5: detected Antigravity install=${INSTALL_DIR} asar=${ASAR_PATH} patch_dir=${PATCH_DIR}"

# Detect main Antigravity process and Electron/crashpad/LS helpers scoped to INSTALL_DIR.
# Ancestor PIDs are excluded so this script and any test runner never match themselves.
detect_running_pids() {
  INSTALL_DIR="${INSTALL_DIR}" LAUNCH_CMD="${LAUNCH_CMD}" ASAR_PATH="${ASAR_PATH}" SELF_PID="$$" \
    node --input-type=module -e '
      import { execFileSync } from "node:child_process";
      import fs from "node:fs";
      import path from "node:path";

      const installDir = path.resolve(process.env.INSTALL_DIR);
      const installPrefix = installDir.endsWith(path.sep) ? installDir : installDir + path.sep;
      const launchCmd = process.env.LAUNCH_CMD ? path.resolve(process.env.LAUNCH_CMD) : "";
      const asarPath = path.resolve(process.env.ASAR_PATH);

      const exclude = new Set([process.pid, Number(process.env.SELF_PID) || 0]);
      const ppidMap = new Map();
      const rows = [];

      if (process.platform === "linux" && fs.existsSync("/proc")) {
        for (const ent of fs.readdirSync("/proc")) {
          if (!/^\d+$/.test(ent)) continue;
          const pid = Number(ent);
          let stat = "";
          try {
            stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8");
          } catch {
            continue;
          }
          const rparen = stat.lastIndexOf(")");
          if (rparen === -1) continue;
          const fields = stat.slice(rparen + 2).split(" ");
          const ppid = Number(fields[1]);
          if (Number.isInteger(ppid)) ppidMap.set(pid, ppid);

          let cmdRaw = "";
          try {
            cmdRaw = fs.readFileSync(`/proc/${pid}/cmdline`, "utf8");
          } catch {
            continue;
          }
          if (!cmdRaw) continue;
          const argv = cmdRaw.split("\0").filter(Boolean);
          if (argv.length === 0) continue;
          let exe = "";
          try {
            exe = fs.readlinkSync(`/proc/${pid}/exe`);
          } catch {}
          rows.push({ pid, argv0: argv[0], exe, joined: argv.join(" ") });
        }
      } else {
        const out = execFileSync("ps", ["-eo", "pid=,ppid=,args="], { encoding: "utf8" });
        for (const line of out.split("\n")) {
          const m = /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(line);
          if (!m) continue;
          const pid = Number(m[1]);
          const ppid = Number(m[2]);
          const args = m[3];
          ppidMap.set(pid, ppid);
          const argv0 = args.split(/\s+/)[0] || "";
          rows.push({ pid, argv0, exe: "", joined: args });
        }
      }

      let cur = process.pid;
      for (let i = 0; i < 64 && cur > 1; i += 1) {
        exclude.add(cur);
        const next = ppidMap.get(cur);
        if (!next || exclude.has(next)) break;
        cur = next;
      }

      const matched = [];
      for (const row of rows) {
        if (exclude.has(row.pid)) continue;
        const a0 = row.argv0;
        const exe = row.exe;
        const inInstall =
          a0.startsWith(installPrefix) ||
          (exe && exe.startsWith(installPrefix)) ||
          (launchCmd && (a0 === launchCmd || exe === launchCmd)) ||
          row.joined.includes(`--app-path=${asarPath}`);
        if (inInstall) {
          matched.push(row.pid);
        }
      }

      matched.sort((a, b) => a - b);
      if (matched.length > 0) {
        console.log(matched.join(" "));
      }
    '
}

# Step 2: Handle running Antigravity processes.
RUNNING_PIDS="$(detect_running_pids)"
if [[ -n "${RUNNING_PIDS}" ]]; then
  read -r -a PID_ARRAY <<< "${RUNNING_PIDS}"
  PID_COUNT="${#PID_ARRAY[@]}"
  if [[ "${NO_STOP}" -eq 1 ]]; then
    echo "error: Antigravity is running (${PID_COUNT} process(es) under ${INSTALL_DIR}: ${RUNNING_PIDS}); app.asar is locked at ${ASAR_PATH}; close it or omit --no-stop" >&2
    exit 1
  fi
  if [[ "${DRY_RUN}" -eq 1 ]]; then
    echo "[dry-run] step 2/5: Antigravity is running (${PID_COUNT} process(es): ${RUNNING_PIDS}); would send SIGTERM and wait up to ${STOP_TIMEOUT_SEC}s for exit before touching ${ASAR_PATH}"
  else
    echo "step 2/5: stopping ${PID_COUNT} running Antigravity process(es) under ${INSTALL_DIR} (pids: ${RUNNING_PIDS})"
    kill -TERM "${PID_ARRAY[@]}" 2>/dev/null || true
    WAITED=0
    MAX_TICKS=$((STOP_TIMEOUT_SEC * 4))
    while [[ "${WAITED}" -lt "${MAX_TICKS}" ]]; do
      REMAINING="$(detect_running_pids)"
      if [[ -z "${REMAINING}" ]]; then
        break
      fi
      sleep 0.25
      WAITED=$((WAITED + 1))
    done
    REMAINING="$(detect_running_pids)"
    if [[ -n "${REMAINING}" ]]; then
      read -r -a REM_ARRAY <<< "${REMAINING}"
      kill -KILL "${REM_ARRAY[@]}" 2>/dev/null || true
      KILL_WAIT=0
      while [[ "${KILL_WAIT}" -lt 20 ]]; do
        REMAINING="$(detect_running_pids)"
        if [[ -z "${REMAINING}" ]]; then
          break
        fi
        sleep 0.25
        KILL_WAIT=$((KILL_WAIT + 1))
      done
    fi
    REMAINING="$(detect_running_pids)"
    if [[ -n "${REMAINING}" ]]; then
      echo "error: failed to stop Antigravity process(es) (${REMAINING}) holding ${ASAR_PATH}" >&2
      exit 1
    fi
    echo "step 2/5: all Antigravity processes under ${INSTALL_DIR} exited cleanly"
  fi
else
  echo "${PREFIX}step 2/5: no running Antigravity processes found under ${INSTALL_DIR}"
fi

# Step 3: Back up app.asar to a timestamped .bak file and never delete backups.
TIMESTAMP="$(date -u +%Y%m%d-%H%M%S)"
BACKUP_PATH="${ASAR_PATH}.bak.${TIMESTAMP}"
if [[ -e "${BACKUP_PATH}" ]]; then
  BACKUP_PATH="${BACKUP_PATH}.$$"
fi

if [[ "${DRY_RUN}" -eq 1 ]]; then
  echo "[dry-run] step 3/5: would back up ${ASAR_PATH} -> ${BACKUP_PATH} (existing .bak and .orig backups are never deleted)"
else
  if [[ -e "${ORIG_ASAR_PATH}" && ! -r "${ORIG_ASAR_PATH}" ]]; then
    echo "error: existing original backup is unreadable at ${ORIG_ASAR_PATH}; refusing to overwrite ${ASAR_PATH}" >&2
    exit 1
  fi
  cp -p "${ASAR_PATH}" "${BACKUP_PATH}"
  if [[ ! -f "${BACKUP_PATH}" || ! -r "${BACKUP_PATH}" || ! -s "${BACKUP_PATH}" ]]; then
    echo "error: backup missing or unreadable at ${BACKUP_PATH}; refusing to overwrite ${ASAR_PATH}" >&2
    exit 1
  fi
  ASAR_PATH="${ASAR_PATH}" BACKUP_PATH="${BACKUP_PATH}" node --input-type=module -e '
    import crypto from "node:crypto";
    import fs from "node:fs";
    const h = (p) => crypto.createHash("sha256").update(fs.readFileSync(p)).digest("hex");
    const a = h(process.env.ASAR_PATH);
    const b = h(process.env.BACKUP_PATH);
    if (a !== b) {
      console.error(`error: backup checksum mismatch (${process.env.BACKUP_PATH} != ${process.env.ASAR_PATH}); refusing to overwrite`);
      process.exit(1);
    }
  '
  echo "step 3/5: backed up ${ASAR_PATH} -> ${BACKUP_PATH}"
fi

# Step 4: Apply patch payload using the repository's existing apply path.
if [[ "${DRY_RUN}" -eq 1 ]]; then
  if [[ "${SKIP_PREFS}" -eq 1 ]]; then
    echo "[dry-run] step 4/5: would apply Antigravity ASAR and runtime patches to ${ASAR_PATH} and ${PATCH_DIR} via patches/antigravity/index.mjs (skipPrefs=true, skipLs=${SKIP_LS})"
  else
    APPLY_FLAGS="--antigravity-only"
    if [[ "${SKIP_LS}" -eq 1 ]]; then
      APPLY_FLAGS="${APPLY_FLAGS} --skip-ls"
    fi
    echo "[dry-run] step 4/5: would run node ${REPO_ROOT}/bin/agentic-patches.mjs apply ${APPLY_FLAGS}"
  fi
else
  # Refuse to overwrite app.asar if the backup is missing or unreadable.
  if [[ ! -f "${BACKUP_PATH}" || ! -r "${BACKUP_PATH}" || ! -s "${BACKUP_PATH}" ]]; then
    echo "error: backup missing or unreadable at ${BACKUP_PATH}; refusing to overwrite ${ASAR_PATH}" >&2
    exit 1
  fi
  if [[ "${SKIP_PREFS}" -eq 1 ]]; then
    REPO_ROOT="${REPO_ROOT}" ASAR_PATH="${ASAR_PATH}" PATCH_DIR="${PATCH_DIR}" SKIP_LS="${SKIP_LS}" \
      node --input-type=module -e '
        import path from "node:path";
        import { pathToFileURL } from "node:url";
        const mod = await import(pathToFileURL(path.join(process.env.REPO_ROOT, "patches", "antigravity", "index.mjs")).href);
        const res = mod.applyAntigravityPatches({
          asarPath: process.env.ASAR_PATH,
          patchDir: process.env.PATCH_DIR,
          skipLs: process.env.SKIP_LS === "1",
          skipPrefs: true,
        });
        const bad = (res.asarResults || []).find((r) => !r.patched);
        if (bad) {
          console.error(`error: ASAR patch failed for ${bad.asarPath || process.env.ASAR_PATH}: ${bad.error || "unknown error"}`);
          process.exit(1);
        }
      '
  else
    APPLY_ARGS=("apply" "--antigravity-only")
    if [[ "${SKIP_LS}" -eq 1 ]]; then
      APPLY_ARGS+=("--skip-ls")
    fi
    AGY_ASAR_PATH="${ASAR_PATH}" AGY_PATCH_DIR="${PATCH_DIR}" \
      node "${REPO_ROOT}/bin/agentic-patches.mjs" "${APPLY_ARGS[@]}" >/dev/null
  fi
  echo "step 4/5: applied patches to ${ASAR_PATH} and ${PATCH_DIR}"
fi

# Step 5: Relaunch Antigravity and verify patched contents match repo copies.
if [[ "${DRY_RUN}" -eq 1 ]]; then
  if [[ "${NO_RELAUNCH}" -eq 1 ]]; then
    echo "[dry-run] step 5/5: would skip relaunch (--no-relaunch) and verify ${ASAR_PATH} plus ${PATCH_DIR} against ${REPO_ROOT}/patches/antigravity"
  else
    echo "[dry-run] step 5/5: would relaunch ${LAUNCH_CMD:-${INSTALL_DIR}/antigravity-app}, confirm process alive, and verify ${ASAR_PATH} plus ${PATCH_DIR} against ${REPO_ROOT}/patches/antigravity"
  fi
  exit 0
fi

# Verify patched ASAR integrity, customPatches.js byte equality, and runtime assets.
REPO_ROOT="${REPO_ROOT}" ASAR_PATH="${ASAR_PATH}" PATCH_DIR="${PATCH_DIR}" \
  node --input-type=module -e '
    import fs from "node:fs";
    import path from "node:path";
    import { pathToFileURL } from "node:url";

    const repoRoot = process.env.REPO_ROOT;
    const asarPath = process.env.ASAR_PATH;
    const patchDir = process.env.PATCH_DIR;
    const srcDir = path.join(repoRoot, "patches", "antigravity");

    const asarMod = await import(pathToFileURL(path.join(repoRoot, "core", "asar.mjs")).href);
    asarMod.verifyAsar(asarPath);

    const parsed = asarMod.readAsar(asarPath);
    const cpEntry = parsed.header?.files?.dist?.files?.["customPatches.js"];
    if (!cpEntry) {
      console.error(`error: dist/customPatches.js missing in ${asarPath}`);
      process.exit(1);
    }
    const off = parsed.dataOffset + Number(cpEntry.offset);
    const asarCp = parsed.raw.subarray(off, off + Number(cpEntry.size));
    const repoCpPath = path.join(srcDir, "customPatches.js");
    const repoCp = fs.readFileSync(repoCpPath);
    if (!asarCp.equals(repoCp)) {
      console.error(`error: dist/customPatches.js in ${asarPath} does not match ${repoCpPath}`);
      process.exit(1);
    }

    const staticAssets = [
      "live.css",
      "domBus.js",
      "conversationStore.js",
      "themePresets.js",
      "backgrounds.js",
      "tabStrip.js",
      "tabAutocomplete.js",
      "multiMonitor.js",
      "multiMonitorUi.js",
      "cosBridge.js",
      "cosEmbedded.js",
      "cosUi.js",
      "voiceAgentMain.js",
      "voiceAgentUi.js",
      "mainLive.js",
      "accountProxy.js",
      "systemPromptPreamble.js",
      "toolCompat.js",
      "chatgptCos.js",
      "personaMod.js",
      "orchestratorPolicer.js",
      "modelFallback.js",
      "freebuffProvider.js",
      "realBrowserAuth.js",
      "remoteSyncHub.js",
      "customPatches.js",
      "package.json",
      "icon-2.0.png",
      "avatar.png",
    ];

    for (const fname of staticAssets) {
      const srcPath = path.join(srcDir, fname);
      if (!fs.existsSync(srcPath)) continue;
      const dstPath = path.join(patchDir, fname);
      if (!fs.existsSync(dstPath)) {
        console.error(`error: missing runtime asset ${dstPath}`);
        process.exit(1);
      }
      if (!fs.readFileSync(dstPath).equals(fs.readFileSync(srcPath))) {
        console.error(`error: runtime asset ${dstPath} does not match ${srcPath}`);
        process.exit(1);
      }
    }

    const liveDst = path.join(patchDir, "live.js");
    const liveSrc = path.join(srcDir, "live.js");
    if (!fs.existsSync(liveDst)) {
      console.error(`error: missing runtime asset ${liveDst}`);
      process.exit(1);
    }
    const liveDstBuf = fs.readFileSync(liveDst);
    const liveSrcBuf = fs.readFileSync(liveSrc);
    if (liveDstBuf.length < liveSrcBuf.length || !liveDstBuf.subarray(liveDstBuf.length - liveSrcBuf.length).equals(liveSrcBuf)) {
      console.error(`error: runtime asset ${liveDst} does not end with ${liveSrc}`);
      process.exit(1);
    }
  '

if [[ "${NO_RELAUNCH}" -eq 1 ]]; then
  echo "step 5/5: verified ${ASAR_PATH} and ${PATCH_DIR} (relaunch skipped via --no-relaunch)"
  exit 0
fi

if [[ -z "${LAUNCH_CMD}" || ! -x "${LAUNCH_CMD}" ]]; then
  echo "error: Antigravity binary not found or not executable at ${LAUNCH_CMD:-${INSTALL_DIR}/antigravity-app}" >&2
  exit 1
fi

nohup "${LAUNCH_CMD}" </dev/null >/dev/null 2>&1 &
LAUNCH_PID="$!"
sleep 1

ALIVE_PIDS="$(detect_running_pids)"
if ! kill -0 "${LAUNCH_PID}" 2>/dev/null && [[ -z "${ALIVE_PIDS}" ]]; then
  echo "error: Antigravity exited immediately after relaunch (${LAUNCH_CMD})" >&2
  exit 1
fi

echo "step 5/5: relaunched ${LAUNCH_CMD} (pid ${LAUNCH_PID}) and verified ${ASAR_PATH} plus ${PATCH_DIR} against ${REPO_ROOT}/patches/antigravity"
