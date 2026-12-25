#!/usr/bin/env node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

export const DEFAULT_CHAT_ID = "cc2d7e88-3b3b-467b-84ff-d5587c44944c";
export const DEFAULT_STATE_DIR = path.join(os.homedir(), ".local", "state", "edge-uptime-watch");
export const DEFAULT_SSH_HOST = "edge";
export const DEFAULT_INTERVAL_MS = 20_000;
export const DEFAULT_FAIL_THRESHOLD = 2;
export const DEFAULT_RESTART_THROTTLE_MS = 60_000;

export const DEFAULT_WATCHED_SERVICES = Object.freeze([
  "abulxt-edge-wisp.service",
  "abulxt-edge-wisp-green.service",
  "abulxt-edge-router.service",
  "edge-mail.service",
  "kn-brain-coord.service",
  "kn-brain-finder.service",
  "kn-rentd.service",
  "kn-v10-bridge.service",
  "kr-server.service",
  "postfix.service",
  "warp-pinned-socks5.service",
]);

export const DEFAULT_BLUE_GREEN_PAIRS = Object.freeze([
  Object.freeze(["abulxt-edge-wisp.service", "abulxt-edge-wisp-green.service"]),
]);

export const IGNORED_FAILED_SERVICES = new Set(["systemd-networkd-wait-online.service"]);

export const DEFAULT_HTTP_PROBES = Object.freeze([
  { name: "wisp.baby", url: "https://wisp.baby/", okStatuses: [200, 301, 302, 304] },
  { name: "fracit.al", url: "https://fracit.al/", okStatuses: [200, 301, 302, 304] },
  { name: "holywisp-mcp", url: "https://holywisp-mcp.int.eli.gift/mcp", okStatuses: [200, 401, 405] },
  { name: "ci.eli.gift", url: "https://ci.eli.gift/", okStatuses: [200, 301, 302, 401] },
]);

const ANSI_ESCAPE_RE = /\x1B(?:[@-Z\\-_]|\[[0-?]*[ -/]*[@-~])/g;

export function sanitizeAscii(text) {
  if (text == null) return "";
  return String(text)
    .replace(ANSI_ESCAPE_RE, "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .replace(/[^\x09\x0A\x20-\x7E]/g, "?");
}

export function createEmptyState() {
  return {
    version: 1,
    ssh: { failCount: 0, down: false, lastError: "" },
    http: {},
    units: {},
    pairs: {},
    failedUnits: {},
  };
}

export function getStatePath(stateDir = DEFAULT_STATE_DIR) {
  return path.join(stateDir, "state.json");
}

export function loadState(stateDir = DEFAULT_STATE_DIR) {
  const filePath = getStatePath(stateDir);
  if (!fs.existsSync(filePath)) return createEmptyState();
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return {
      ...createEmptyState(),
      ...parsed,
      ssh: { ...createEmptyState().ssh, ...(parsed?.ssh || {}) },
      http: parsed?.http && typeof parsed.http === "object" ? parsed.http : {},
      units: parsed?.units && typeof parsed.units === "object" ? parsed.units : {},
      pairs: parsed?.pairs && typeof parsed.pairs === "object" ? parsed.pairs : {},
      failedUnits: parsed?.failedUnits && typeof parsed.failedUnits === "object" ? parsed.failedUnits : {},
    };
  } catch {
    return createEmptyState();
  }
}

export function saveState(state, stateDir = DEFAULT_STATE_DIR) {
  fs.mkdirSync(stateDir, { recursive: true });
  const filePath = getStatePath(stateDir);
  const tmpPath = `${filePath}.tmp.${process.pid}`;
  fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2) + "\n", { mode: 0o600 });
  fs.renameSync(tmpPath, filePath);
}

export async function probeHttpEndpoints(
  probes = DEFAULT_HTTP_PROBES,
  { fetchImpl = fetch, timeoutMs = 8_000 } = {}
) {
  return Promise.all(
    probes.map(async (probe) => {
      const startMs = Date.now();
      try {
        const opts = { method: "GET", redirect: "manual" };
        if (typeof AbortSignal?.timeout === "function") {
          opts.signal = AbortSignal.timeout(timeoutMs);
        }
        const resp = await fetchImpl(probe.url, opts);
        const latencyMs = Date.now() - startMs;
        const okSet = new Set(probe.okStatuses || [200]);
        const ok = okSet.has(resp.status);
        return {
          name: probe.name,
          url: probe.url,
          ok,
          status: resp.status,
          latencyMs,
          error: ok ? "" : `HTTP ${resp.status}`,
        };
      } catch (err) {
        return {
          name: probe.name,
          url: probe.url,
          ok: false,
          status: 0,
          latencyMs: Date.now() - startMs,
          error: sanitizeAscii(String(err?.message || err)),
        };
      }
    })
  );
}

export function parseSystemdProbeOutput(stdout) {
  const text = String(stdout || "");
  const [showPart = "", afterFailed = ""] = text.split("===FAILED===");
  const [failedPart = "", loadPart = ""] = afterFailed.split("===LOAD===");

  const units = {};
  const blocks = showPart.split(/\n{2,}/);
  for (const block of blocks) {
    const kv = {};
    for (const line of block.split("\n")) {
      const eq = line.indexOf("=");
      if (eq <= 0) continue;
      kv[line.slice(0, eq).trim()] = line.slice(eq + 1).trim();
    }
    if (!kv.Id) continue;
    units[kv.Id] = {
      activeState: kv.ActiveState || "unknown",
      subState: kv.SubState || "unknown",
      nRestarts: Number.parseInt(kv.NRestarts || "0", 10) || 0,
      mainPid: Number.parseInt(kv.MainPID || "0", 10) || 0,
    };
  }

  const failedUnits = [];
  for (const rawLine of failedPart.split("\n")) {
    const cleaned = rawLine.replace(/^[*●]\s*/, "").trim();
    if (!cleaned) continue;
    const unitName = cleaned.split(/\s+/)[0];
    if (unitName && unitName.endsWith(".service")) {
      failedUnits.push(unitName);
    }
  }

  const loadavg = loadPart.trim().split(/\s+/).slice(0, 3).join(" ");
  return { units, failedUnits, loadavg };
}

function getSshBaseArgs(sshHost = DEFAULT_SSH_HOST) {
  return [
    "-o",
    "BatchMode=yes",
    "-o",
    "ConnectTimeout=6",
    "-o",
    "ControlMaster=auto",
    "-o",
    "ControlPersist=120",
    "-o",
    "ControlPath=/tmp/edge-uptime-ssh-%r@%h:%p",
    sshHost,
  ];
}

export async function probeEdgeSystemd(
  services = DEFAULT_WATCHED_SERVICES,
  { sshHost = DEFAULT_SSH_HOST, timeoutMs = 10_000, execFile: runExecFile = execFileAsync } = {}
) {
  const safeServices = services.filter((s) => /^[a-zA-Z0-9@._-]+$/.test(s));
  const remoteCmd = [
    `systemctl show --property=Id,ActiveState,SubState,NRestarts,MainPID ${safeServices.join(" ")}`,
    "echo ===FAILED===",
    "systemctl --failed --type=service --no-pager --no-legend",
    "echo ===LOAD===",
    "cat /proc/loadavg",
  ].join(" ; ");
  try {
    const { stdout } = await runExecFile("ssh", [...getSshBaseArgs(sshHost), remoteCmd], {
      timeout: timeoutMs,
      maxBuffer: 2 * 1024 * 1024,
    });
    return { reachable: true, ...parseSystemdProbeOutput(stdout) };
  } catch (err) {
    return {
      reachable: false,
      error: sanitizeAscii(String(err?.stderr || err?.message || err)).trim().slice(0, 240),
    };
  }
}

export async function fetchEdgeUnitJournal(
  unit,
  { sshHost = DEFAULT_SSH_HOST, lines = 12, execFile: runExecFile = execFileAsync } = {}
) {
  if (!unit || !/^[a-zA-Z0-9@._-]+$/.test(unit)) return [];
  try {
    const { stdout } = await runExecFile(
      "ssh",
      [...getSshBaseArgs(sshHost), `journalctl -u ${unit} -n ${Math.max(1, lines)} --no-pager -o cat`],
      { timeout: 6_000, maxBuffer: 512 * 1024 }
    );
    return sanitizeAscii(stdout || "")
      .trimEnd()
      .split("\n")
      .filter(Boolean)
      .slice(-lines)
      .map((l) => (l.length > 180 ? `${l.slice(0, 177)}...` : l));
  } catch {
    return [];
  }
}

export function isUnitActiveRunning(info) {
  return Boolean(info && info.activeState === "active" && info.subState === "running");
}

export async function restartEdgeUnit(
  unit,
  { sshHost = DEFAULT_SSH_HOST, timeoutMs = 15_000, execFile: runExecFile = execFileAsync } = {}
) {
  if (!unit || !/^[a-zA-Z0-9@._-]+$/.test(unit)) return { ok: false, unit, error: "invalid_unit" };
  try {
    await runExecFile("ssh", [...getSshBaseArgs(sshHost), `systemctl restart ${unit}`], {
      timeout: timeoutMs,
      maxBuffer: 256 * 1024,
    });
    return { ok: true, unit };
  } catch (err) {
    return {
      ok: false,
      unit,
      error: sanitizeAscii(String(err?.stderr || err?.message || err)).trim().slice(0, 240),
    };
  }
}

export async function defaultSendChat(message, { chatId = process.env.EDGE_UPTIME_CHAT_ID || DEFAULT_CHAT_ID } = {}) {
  const cleanMsg = sanitizeAscii(message);
  await execFileAsync(
    "agy-agents",
    ["send", "--raw", "--title", "Edge Uptime", chatId, cleanMsg],
    { timeout: 20_000, maxBuffer: 2 * 1024 * 1024 }
  );
  return { ok: true, chatId };
}

export async function reconcileEdgeSnapshot(
  state,
  snapshot,
  {
    failThreshold = DEFAULT_FAIL_THRESHOLD,
    restartThrottleMs = DEFAULT_RESTART_THROTTLE_MS,
    nowMs = Date.now(),
    blueGreenPairs = DEFAULT_BLUE_GREEN_PAIRS,
    fetchJournal = fetchEdgeUnitJournal,
    restartUnit = null,
    sendChat = defaultSendChat,
    dryRun = false,
    chatId = process.env.EDGE_UPTIME_CHAT_ID || DEFAULT_CHAT_ID,
  } = {}
) {
  const alerts = [];
  const emit = async (type, message) => {
    const clean = sanitizeAscii(message);
    alerts.push({ type, message: clean });
    if (!dryRun && typeof sendChat === "function") {
      await sendChat(clean, { chatId });
    }
  };

  // 1. Edge SSH reachability
  const ssh = snapshot?.ssh || { reachable: false, error: "no_data" };
  if (!ssh.reachable) {
    state.ssh.failCount = (Number(state.ssh.failCount) || 0) + 1;
    state.ssh.lastError = ssh.error || "unreachable";
    if (!state.ssh.down && state.ssh.failCount >= failThreshold) {
      state.ssh.down = true;
      await emit(
        "edge_down",
        [
          `[EDGE UNRESPONSIVE] edge (172.16.5.10) unreachable for ${state.ssh.failCount} checks`,
          `error: ${state.ssh.lastError}`,
          "action: check `ssh root@91.199.82.174 pct status 201` and edge load/network.",
        ].join("\n")
      );
    }
  } else {
    if (state.ssh.down) {
      await emit(
        "edge_recovered",
        `[EDGE RECOVERED] edge (172.16.5.10) is reachable again (load ${ssh.loadavg || "n/a"})`
      );
    }
    state.ssh.failCount = 0;
    state.ssh.down = false;
    state.ssh.lastError = "";

    // 2. Watched systemd services (with blue/green pair support)
    const units = ssh.units || {};
    const pairStateMap = state.pairs && typeof state.pairs === "object" ? state.pairs : (state.pairs = {});
    const pairMembers = new Set();

    for (const pair of blueGreenPairs || []) {
      const [blue, green] = pair;
      if (!blue || !green) continue;
      const blueInfo = units[blue] || null;
      const greenInfo = units[green] || null;
      if (!blueInfo && !greenInfo) continue;

      pairMembers.add(blue);
      pairMembers.add(green);

      const pairKey = `${blue}|${green}`;
      const prevPair = pairStateMap[pairKey] || null;
      const blueHealthy = isUnitActiveRunning(blueInfo);
      const greenHealthy = isUnitActiveRunning(greenInfo);
      const pairHealthy = blueHealthy || greenHealthy;
      const pairExplicitFail =
        !pairHealthy && (blueInfo?.activeState === "failed" || greenInfo?.activeState === "failed");
      const nextFailCount = pairHealthy ? 0 : (Number(prevPair?.failCount) || 0) + 1;
      const wasDown = Boolean(prevPair?.down);
      let nowDown = wasDown;

      if (!pairHealthy && !wasDown && (pairExplicitFail || nextFailCount >= failThreshold)) {
        nowDown = true;
        const tailBlue = fetchJournal && blueInfo ? await fetchJournal(blue) : [];
        const tailGreen = fetchJournal && greenInfo ? await fetchJournal(green) : [];
        const bState = blueInfo ? `${blueInfo.activeState}/${blueInfo.subState}` : "missing";
        const gState = greenInfo ? `${greenInfo.activeState}/${greenInfo.subState}` : "missing";
        let restartNote = "";
        if (!dryRun && typeof restartUnit === "function") {
          const res = await restartUnit(blue);
          restartNote = res?.ok === false
            ? `auto-restart ${blue}: failed (${res.error || "unknown"})`
            : `auto-restart ${blue}: triggered`;
        }
        const lines = [
          `[EDGE SERVICE DOWN] ${blue} (pair ${blue}=${bState}, ${green}=${gState})`,
          ...(restartNote ? [restartNote] : []),
          ...(ssh.loadavg ? [`edge load: ${ssh.loadavg}`] : []),
          ...(tailBlue.length > 0 ? [`journal tail (${blue}):`, ...tailBlue.map((l) => `  ${l}`)] : []),
          ...(tailGreen.length > 0 ? [`journal tail (${green}):`, ...tailGreen.map((l) => `  ${l}`)] : []),
        ];
        await emit("service_down", lines.join("\n"));
      } else if (pairHealthy && wasDown) {
        nowDown = false;
        const activeName = blueHealthy ? blue : green;
        const activeInfo = blueHealthy ? blueInfo : greenInfo;
        await emit(
          "service_recovered",
          `[EDGE SERVICE RECOVERED] ${activeName} (pair ${blue}/${green}) is active/${activeInfo.subState} (pid=${activeInfo.mainPid}, restarts=${activeInfo.nRestarts})`
        );
      }

      pairStateMap[pairKey] = {
        failCount: nextFailCount,
        down: nowDown,
        blueHealthy,
        greenHealthy,
      };

      for (const unitName of [blue, green]) {
        const info = units[unitName];
        if (!info) continue;
        const prev = state.units[unitName] || null;
        let lastRestartAlertAtMs = Number(prev?.lastRestartAlertAtMs) || 0;
        if (
          prev &&
          Number.isFinite(prev.nRestarts) &&
          info.nRestarts > prev.nRestarts &&
          (!lastRestartAlertAtMs || nowMs - lastRestartAlertAtMs >= restartThrottleMs)
        ) {
          lastRestartAlertAtMs = nowMs;
          const tail = fetchJournal ? await fetchJournal(unitName) : [];
          const lines = [
            `[EDGE SERVICE CRASHED/RESTARTED] ${unitName} NRestarts ${prev.nRestarts}->${info.nRestarts} state=${info.activeState}/${info.subState}`,
            ...(tail.length > 0 ? ["journal tail:", ...tail.map((l) => `  ${l}`)] : []),
          ];
          await emit("service_restarted", lines.join("\n"));
        }

        state.units[unitName] = {
          activeState: info.activeState,
          subState: info.subState,
          nRestarts: info.nRestarts,
          mainPid: info.mainPid,
          failCount: pairHealthy ? 0 : nextFailCount,
          down: pairHealthy ? false : nowDown,
          lastRestartAlertAtMs,
        };
      }
    }

    for (const [unitName, info] of Object.entries(units)) {
      if (pairMembers.has(unitName)) continue;
      const prev = state.units[unitName] || null;
      const isHealthy = info.activeState === "active";
      const isExplicitFail = info.activeState === "failed";
      const nextFailCount = isHealthy ? 0 : (Number(prev?.failCount) || 0) + 1;
      const wasDown = Boolean(prev?.down);
      let nowDown = wasDown;

      if (!isHealthy && !wasDown && (isExplicitFail || nextFailCount >= failThreshold)) {
        nowDown = true;
        const tail = fetchJournal ? await fetchJournal(unitName) : [];
        const lines = [
          `[EDGE SERVICE DOWN] ${unitName} state=${info.activeState}/${info.subState} pid=${info.mainPid} restarts=${info.nRestarts}`,
          ...(ssh.loadavg ? [`edge load: ${ssh.loadavg}`] : []),
          ...(tail.length > 0 ? ["journal tail:", ...tail.map((l) => `  ${l}`)] : []),
        ];
        await emit("service_down", lines.join("\n"));
      } else if (isHealthy && wasDown) {
        nowDown = false;
        await emit(
          "service_recovered",
          `[EDGE SERVICE RECOVERED] ${unitName} is active/${info.subState} (pid=${info.mainPid}, restarts=${info.nRestarts})`
        );
      }

      let lastRestartAlertAtMs = Number(prev?.lastRestartAlertAtMs) || 0;
      if (
        prev &&
        Number.isFinite(prev.nRestarts) &&
        info.nRestarts > prev.nRestarts &&
        (!lastRestartAlertAtMs || nowMs - lastRestartAlertAtMs >= restartThrottleMs)
      ) {
        lastRestartAlertAtMs = nowMs;
        const tail = fetchJournal ? await fetchJournal(unitName) : [];
        const lines = [
          `[EDGE SERVICE CRASHED/RESTARTED] ${unitName} NRestarts ${prev.nRestarts}->${info.nRestarts} state=${info.activeState}/${info.subState}`,
          ...(tail.length > 0 ? ["journal tail:", ...tail.map((l) => `  ${l}`)] : []),
        ];
        await emit("service_restarted", lines.join("\n"));
      }

      state.units[unitName] = {
        activeState: info.activeState,
        subState: info.subState,
        nRestarts: info.nRestarts,
        mainPid: info.mainPid,
        failCount: nextFailCount,
        down: nowDown,
        lastRestartAlertAtMs,
      };
    }

    // 3. Unexpected failed units
    const currentFailed = new Set(
      (ssh.failedUnits || []).filter((u) => u && !IGNORED_FAILED_SERVICES.has(u) && !units[u])
    );
    for (const unitName of currentFailed) {
      if (!state.failedUnits[unitName]) {
        state.failedUnits[unitName] = { atMs: nowMs };
        const tail = fetchJournal ? await fetchJournal(unitName) : [];
        const lines = [
          `[EDGE SERVICE FAILED] ${unitName} entered systemd failed state`,
          ...(tail.length > 0 ? ["journal tail:", ...tail.map((l) => `  ${l}`)] : []),
        ];
        await emit("service_down", lines.join("\n"));
      }
    }
    for (const prevUnit of Object.keys(state.failedUnits)) {
      if (!currentFailed.has(prevUnit)) {
        delete state.failedUnits[prevUnit];
        await emit("service_recovered", `[EDGE SERVICE RECOVERED] ${prevUnit} cleared failed state`);
      }
    }
  }

  // 4. HTTP endpoint probes
  for (const probe of snapshot?.http || []) {
    const prev = state.http[probe.name] || { failCount: 0, down: false };
    if (!probe.ok) {
      const failCount = (Number(prev.failCount) || 0) + 1;
      let down = Boolean(prev.down);
      if (!down && failCount >= failThreshold) {
        down = true;
        await emit(
          "http_down",
          `[EDGE HTTP DOWN] ${probe.name} (${probe.url}) failed ${failCount} checks: ${probe.error || `HTTP ${probe.status}`} (${probe.latencyMs}ms)`
        );
      }
      state.http[probe.name] = { failCount, down, status: probe.status, error: probe.error };
    } else {
      if (prev.down) {
        await emit(
          "http_recovered",
          `[EDGE HTTP RECOVERED] ${probe.name} (${probe.url}) is back up (HTTP ${probe.status}, ${probe.latencyMs}ms)`
        );
      }
      state.http[probe.name] = { failCount: 0, down: false, status: probe.status, error: "" };
    }
  }

  return alerts;
}

async function runOnce({ stateDir, dryRun, chatId }) {
  const state = loadState(stateDir);
  const [ssh, http] = await Promise.all([
    probeEdgeSystemd(DEFAULT_WATCHED_SERVICES),
    probeHttpEndpoints(DEFAULT_HTTP_PROBES),
  ]);
  const alerts = await reconcileEdgeSnapshot(
    state,
    { ssh, http },
    { dryRun, chatId, restartUnit: restartEdgeUnit }
  );
  if (!dryRun) saveState(state, stateDir);
  return { ssh, http, alerts };
}

async function main() {
  const args = process.argv.slice(2);
  const mode = args.find((a) => !a.startsWith("-")) || "once";
  const dryRun = args.includes("--dry-run");
  const stateDir = process.env.EDGE_UPTIME_STATE_DIR || DEFAULT_STATE_DIR;
  const chatId = process.env.EDGE_UPTIME_CHAT_ID || DEFAULT_CHAT_ID;
  const intervalMs = Math.max(5_000, Number(process.env.EDGE_UPTIME_INTERVAL_MS) || DEFAULT_INTERVAL_MS);

  if (mode === "status") {
    console.log(JSON.stringify(loadState(stateDir), null, 2));
    return;
  }

  if (mode === "once") {
    const res = await runOnce({ stateDir, dryRun, chatId });
    console.log(
      JSON.stringify(
        {
          sshReachable: res.ssh.reachable,
          loadavg: res.ssh.loadavg || "",
          watchedCount: Object.keys(res.ssh.units || {}).length,
          failedUnits: res.ssh.failedUnits || [],
          http: res.http.map((h) => ({ name: h.name, ok: h.ok, status: h.status, latencyMs: h.latencyMs })),
          alertsCount: res.alerts.length,
        },
        null,
        2
      )
    );
    return;
  }

  if (mode === "watch") {
    let stopping = false;
    const stop = (sig) => {
      console.log(`[${new Date().toISOString()}] edge-uptime-watch: received ${sig}, shutting down`);
      stopping = true;
    };
    process.on("SIGTERM", () => stop("SIGTERM"));
    process.on("SIGINT", () => stop("SIGINT"));

    console.log(
      `[${new Date().toISOString()}] edge-uptime-watch: started (chat=${chatId}, intervalMs=${intervalMs}, services=${DEFAULT_WATCHED_SERVICES.length}, http=${DEFAULT_HTTP_PROBES.length})`
    );
    while (!stopping) {
      try {
        const res = await runOnce({ stateDir, dryRun, chatId });
        if (res.alerts.length > 0) {
          console.log(
            `[${new Date().toISOString()}] edge-uptime-watch: emitted ${res.alerts.length} alert(s): ${res.alerts.map((a) => a.type).join(", ")}`
          );
        }
      } catch (err) {
        console.error(`[${new Date().toISOString()}] edge-uptime-watch: tick error: ${sanitizeAscii(err?.message || err)}`);
      }
      if (stopping) break;
      await new Promise((r) => setTimeout(r, intervalMs));
    }
    return;
  }

  console.error("Usage: edge-uptime-watch.mjs <once|watch|status> [--dry-run]");
  process.exit(1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((err) => {
    console.error(sanitizeAscii(err?.stack || err));
    process.exit(1);
  });
}
