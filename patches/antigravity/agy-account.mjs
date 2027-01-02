#!/usr/bin/env node
import { spawn } from "node:child_process";
import dns from "node:dns";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// Prefer IPv4 first across proxy outbound requests so IPv4-only tunnels avoid AAAA stalls.
try {
  dns.setDefaultResultOrder("ipv4first");
} catch {}

const require = createRequire(import.meta.url);
const { getManager, discoverProfiles } = require("./accountProxy.js");
const { RemoteSyncHubServer, resolveAppStoragePath, resolveStateDir } = require("./remoteSyncHub.js");

export const HOT_RELOAD_WATCH_FILES = [
  "accountProxy.js",
  "personaMod.js",
  "chatgptCos.js",
  "systemPromptPreamble.js",
  "orchestratorPolicer.js",
  "toolCompat.js",
];

const EXTRA_HOT_RELOAD_WATCH_FILES = ["cosBridge.js"];

const DEFAULT_HOT_RELOAD_POLL_MS = 2000;
const DEFAULT_HOT_RELOAD_DEBOUNCE_MS = 250;
const DEFAULT_HOT_RELOAD_DRAIN_MS = 10_000;

async function readAsyncFileStatSig(filePath) {
  try {
    const st = await fs.promises.stat(filePath);
    return `${st.mtimeMs}:${st.size}`;
  } catch {
    return "missing";
  }
}

export function resolveHotReloadWatchFiles(baseDir = path.dirname(fileURLToPath(import.meta.url))) {
  const override = String(process.env.AGY_PROXY_HOT_RELOAD_FILES || "").trim();
  if (override) {
    return override
      .split(path.delimiter)
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => path.resolve(p));
  }
  return [...HOT_RELOAD_WATCH_FILES, ...EXTRA_HOT_RELOAD_WATCH_FILES].map((name) =>
    path.join(baseDir, name)
  );
}

export function createHotReloadWatcher({
  files = resolveHotReloadWatchFiles(),
  pollIntervalMs = DEFAULT_HOT_RELOAD_POLL_MS,
  debounceMs = DEFAULT_HOT_RELOAD_DEBOUNCE_MS,
  continuous = false,
  onChange = () => {},
} = {}) {
  const targetFiles = [...new Set((Array.isArray(files) ? files : []).filter(Boolean))];
  const intervalMs = Math.max(25, Number(pollIntervalMs) || DEFAULT_HOT_RELOAD_POLL_MS);
  const settleMs = Math.max(0, Number(debounceMs) || 0);

  let baseline = null;
  let stopped = false;
  let polling = false;
  let triggered = false;
  let pollTimer = null;
  let debounceTimer = null;
  const pendingChanged = new Set();

  const stop = () => {
    stopped = true;
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
  };

  const captureSnapshot = async () => {
    const entries = await Promise.all(
      targetFiles.map(async (filePath) => [filePath, await readAsyncFileStatSig(filePath)])
    );
    return new Map(entries);
  };

  const pollOnce = async () => {
    if (stopped || triggered || polling) return;
    polling = true;
    try {
      const current = await captureSnapshot();
      if (stopped || triggered) return;
      if (!baseline) {
        baseline = current;
        return;
      }
      let sawDiff = false;
      for (const [filePath, sig] of current.entries()) {
        if (baseline.get(filePath) !== sig) {
          pendingChanged.add(filePath);
          baseline.set(filePath, sig);
          sawDiff = true;
        }
      }
      if (sawDiff) {
        if (debounceTimer) clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          debounceTimer = null;
          if (stopped || triggered) return;
          const changedFiles = [...pendingChanged];
          pendingChanged.clear();
          if (!continuous) {
            triggered = true;
            stop();
          }
          try {
            const ret = onChange({ changedFiles });
            if (ret && typeof ret.catch === "function") {
              ret.catch(() => {});
            }
          } catch {}
        }, settleMs);
        debounceTimer.unref?.();
      }
    } catch {
    } finally {
      polling = false;
    }
  };

  // Capture initial baseline asynchronously without blocking the event loop.
  void pollOnce();
  pollTimer = setInterval(() => {
    void pollOnce();
  }, intervalMs);
  pollTimer.unref?.();

  return {
    stop,
    pollOnce,
    getFiles: () => targetFiles.slice(),
  };
}

function readJsonIfPidMatches(filePath, pid) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && parsed.pid === pid && Number(parsed.port) > 0) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function isPidAlive(pid) {
  const num = Number(pid);
  if (!Number.isInteger(num) || num <= 1) return false;
  try {
    process.kill(num, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

function readLiveDaemonMeta(proxyPath, hubPath) {
  try {
    const proxyMeta = JSON.parse(fs.readFileSync(proxyPath, "utf8"));
    const hubMeta = JSON.parse(fs.readFileSync(hubPath, "utf8"));
    if (
      proxyMeta?.daemon === true &&
      hubMeta?.daemon === true &&
      Number.isInteger(proxyMeta.pid) &&
      proxyMeta.pid === hubMeta.pid &&
      Number(proxyMeta.port) > 0 &&
      Number(hubMeta.port) > 0 &&
      isPidAlive(proxyMeta.pid)
    ) {
      return { pid: proxyMeta.pid, proxyPort: proxyMeta.port, hubPort: hubMeta.port };
    }
  } catch {}
  return null;
}

async function runProxySubcommand(mgr, argv) {
  const isDaemon = argv.includes("--daemon");
  const isDaemonChild = argv.includes("--daemon-child");
  const stateDir = resolveStateDir();

  if (isDaemon) {
    fs.mkdirSync(stateDir, { recursive: true, mode: 0o700 });
    const proxyPath = path.join(stateDir, "proxy.json");
    const hubPath = path.join(stateDir, "sync-hub.json");
    const existing = readLiveDaemonMeta(proxyPath, hubPath);
    if (existing) {
      console.log(JSON.stringify({ ok: true, reused: true, ...existing }));
      return 0;
    }
    const logPath = path.join(stateDir, "proxy-daemon.log");
    const logFd = fs.openSync(logPath, "a", 0o600);
    const entryPath = fileURLToPath(import.meta.url);
    const child = spawn(process.execPath, [entryPath, "proxy", "--daemon-child"], {
      detached: true,
      stdio: ["ignore", logFd, logFd],
      env: { ...process.env, AGY_PROXY_DAEMON: "1" },
    });
    fs.closeSync(logFd);

    let exitInfo = null;
    child.once("exit", (code, signal) => {
      exitInfo = { code, signal };
    });

    const deadline = Date.now() + 8000;
    let proxyMeta = null;
    let hubMeta = null;

    while (Date.now() < deadline) {
      if (exitInfo) {
        throw new Error(`Proxy daemon exited early (code=${exitInfo.code}, signal=${exitInfo.signal})`);
      }
      proxyMeta = readJsonIfPidMatches(proxyPath, child.pid);
      hubMeta = readJsonIfPidMatches(hubPath, child.pid);
      if (proxyMeta && hubMeta) break;
      await new Promise((r) => setTimeout(r, 40));
    }

    if (!proxyMeta || !hubMeta) {
      try {
        process.kill(child.pid, "SIGTERM");
      } catch {}
      throw new Error("Timed out waiting for proxy daemon startup");
    }

    child.unref();
    console.log(
      JSON.stringify({
        ok: true,
        pid: child.pid,
        proxyPort: proxyMeta.port,
        hubPort: hubMeta.port,
      })
    );
    return 0;
  }

  const pollIntervalMs = Number(process.env.AGY_PROXY_HOT_RELOAD_POLL_MS) || DEFAULT_HOT_RELOAD_POLL_MS;
  const debounceMs =
    process.env.AGY_PROXY_HOT_RELOAD_DEBOUNCE_MS !== undefined
      ? Number(process.env.AGY_PROXY_HOT_RELOAD_DEBOUNCE_MS)
      : DEFAULT_HOT_RELOAD_DEBOUNCE_MS;
  const drainTimeoutMs = Number(process.env.AGY_PROXY_DRAIN_TIMEOUT_MS) || DEFAULT_HOT_RELOAD_DRAIN_MS;

  // Register signal handlers before ensureStarted() writes proxy.json so an early
  // SIGHUP or SIGTERM during hub startup never hits the default OS terminate action.
  let pendingShutdownOpts = null;
  let pendingReload = false;
  let triggerShutdown = null;
  let triggerReload = null;
  const onSig = () => {
    const opts = { gracefulDrainMs: 0, reason: "signal" };
    if (triggerShutdown) void triggerShutdown(opts);
    else pendingShutdownOpts = opts;
  };
  // Reload account state and caches in-place on SIGHUP because the daemon runs
  // unsupervised (detached and unref'd), so exiting on SIGHUP would leave it down.
  const onReloadSig = () => {
    if (triggerReload) triggerReload("SIGHUP");
    else pendingReload = true;
  };
  process.on("SIGINT", onSig);
  process.on("SIGTERM", onSig);
  process.on("SIGHUP", onReloadSig);

  await mgr.ensureStarted({ daemon: true });
  const hub = new RemoteSyncHubServer({
    accountManager: mgr,
    storagePath: resolveAppStoragePath(),
    stateDir,
    hostName: os.hostname(),
    daemon: true,
  });
  await hub.start();
  hub.updateProxyPort(mgr.port);
  const unsub = mgr.onStateChange((status) => {
    hub.broadcastAccount(status);
  });

  if (!isDaemonChild) {
    console.log(
      JSON.stringify({
        ok: true,
        pid: process.pid,
        proxyPort: mgr.port,
        hubPort: hub.port,
      })
    );
  }

  await new Promise((resolve) => {
    let shuttingDown = false;
    let watcher = null;
    let activeMgr = mgr;
    let activeUnsub = unsub;
    let reloadMode = String(process.env.AGY_PROXY_HOT_RELOAD_MODE || "inplace").trim().toLowerCase();
    if (reloadMode !== "exit") reloadMode = "inplace";
    const accountProxyPath = require.resolve("./accountProxy.js");

    const swapAccountProxyInPlace = (reason = "file-change:accountProxy.js") => {
      if (shuttingDown) return false;
      const prevCache = require.cache[accountProxyPath];
      delete require.cache[accountProxyPath];
      let freshMod;
      try {
        freshMod = require(accountProxyPath);
      } catch (err) {
        if (prevCache) require.cache[accountProxyPath] = prevCache;
        try {
          console.error(`[agy-account] failed to reload accountProxy.js in-place (${reason}); keeping active module on port ${activeMgr.port}: ${err?.message || err}`);
        } catch {}
        return false;
      }
      if (
        !freshMod ||
        typeof freshMod.AccountProxyManager !== "function" ||
        typeof freshMod.AccountProxyManager.prototype.adoptRuntimeFrom !== "function"
      ) {
        if (prevCache) require.cache[accountProxyPath] = prevCache;
        try {
          console.error(`[agy-account] reloaded accountProxy.js lacks adoptRuntimeFrom (${reason}); keeping active module on port ${activeMgr.port}`);
        } catch {}
        return false;
      }
      try {
        const nextMgr = new freshMod.AccountProxyManager();
        nextMgr.adoptRuntimeFrom(activeMgr);
        try {
          activeUnsub?.();
        } catch {}
        activeMgr = nextMgr;
        activeUnsub = activeMgr.onStateChange((status) => {
          hub.broadcastAccount(status);
        });
        hub.updateProxyPort(activeMgr.port);
        activeMgr.emitStateChange?.(false);
        console.error(`[agy-account] hot-reloaded accountProxy.js in-place without dropping port ${activeMgr.port} (${reason})`);
        return true;
      } catch (err) {
        if (prevCache) require.cache[accountProxyPath] = prevCache;
        try {
          console.error(`[agy-account] failed to adopt runtime into reloaded accountProxy.js (${reason}); keeping active module on port ${activeMgr.port}: ${err?.message || err}`);
        } catch {}
        return false;
      }
    };

    const reloadInPlace = (reason = "SIGHUP", changedFiles = []) => {
      if (shuttingDown) return;
      const touchedAccountProxy = changedFiles.some((f) => {
        try {
          return path.resolve(f) === path.resolve(accountProxyPath);
        } catch {
          return path.basename(String(f || "")) === "accountProxy.js";
        }
      });
      if (touchedAccountProxy) {
        swapAccountProxyInPlace(reason);
        return;
      }
      try {
        if (typeof activeMgr.reloadHotModules === "function") {
          const reloadRes = activeMgr.reloadHotModules({ force: true });
          if (reloadRes && reloadRes.ok === false) {
            console.error(`[agy-account] partial in-place module reload (${reason}); kept last-good modules: ${reloadRes.error || "unknown error"}`);
          }
        } else {
          activeMgr.resetPersonaManagersIfReloaded?.({ force: true });
        }
        activeMgr.loadProxyState?.();
        activeMgr.invalidateResponseCaches?.();
        activeMgr.invalidateAvailableModelsCache?.();
        activeMgr.invalidateHolywispEnvsCache?.();
        activeMgr.emitStateChange?.(false);
        console.error(`[agy-account] reloaded account state and config in-place (${reason})`);
      } catch (err) {
        try {
          console.error(`[agy-account] in-place reload failed (${reason}): ${err?.message || err}`);
        } catch {}
      }
    };
    const shutdown = async ({ gracefulDrainMs = 0, reason = "signal" } = {}) => {
      if (shuttingDown) return;
      shuttingDown = true;
      try {
        watcher?.stop();
      } catch {}
      process.off("SIGINT", onSig);
      process.off("SIGTERM", onSig);
      process.off("SIGHUP", onReloadSig);
      try {
        activeUnsub?.();
      } catch {}
      if (gracefulDrainMs > 0) {
        try {
          console.error(`[agy-account] hot-reload triggered (${reason}), draining up to ${gracefulDrainMs}ms`);
        } catch {}
      }
      await Promise.all([
        hub.stop().catch(() => {}),
        activeMgr.stop({ gracefulDrainMs }).catch(() => {}),
      ]);
      resolve();
    };
    triggerShutdown = shutdown;
    triggerReload = reloadInPlace;
    if (pendingShutdownOpts) {
      void shutdown(pendingShutdownOpts);
      return;
    }
    if (pendingReload) {
      pendingReload = false;
      reloadInPlace("SIGHUP");
    }
    watcher = createHotReloadWatcher({
      files: resolveHotReloadWatchFiles(),
      pollIntervalMs,
      debounceMs,
      continuous: reloadMode !== "exit",
      onChange: ({ changedFiles }) => {
        const names = changedFiles.map((f) => path.basename(f)).join(",");
        if (reloadMode === "exit") {
          void shutdown({ gracefulDrainMs: drainTimeoutMs, reason: `file-change:${names}` });
          return;
        }
        reloadInPlace(`file-change:${names}`, changedFiles);
      },
    });
  });
  return 0;
}

export async function runAgyAccount(argv = process.argv.slice(2)) {
  const cmd = argv[0] || "status";
  const asJson = argv.includes("--json");
  const mgr = getManager();

  if (cmd === "list" || cmd === "status") {
    const status = mgr.getStatus();
    if (asJson) {
      console.log(JSON.stringify(status, null, 2));
      return 0;
    }
    console.log(`Active profile: ${status.activeProfile}${status.activeEmail ? ` (${status.activeEmail})` : ""}`);
    console.log(`Auto-switch: ${status.autoSwitch ? "on" : "off"} | Mode: ${status.mode}`);
    for (const p of status.profiles) {
      const mark = p.active ? "*" : " ";
      const email = p.email || "(no email)";
      const creds = p.hasCredentials ? "ready" : "missing-creds";
      const cd = p.inCooldown ? ` | cooldown ${p.cooldownRemainingSec}s` : "";
      console.log(`${mark} ${p.name.padEnd(14)} ${email.padEnd(32)} ${creds}${cd}`);
    }
    return 0;
  }

  if (cmd === "current") {
    const disc = discoverProfiles();
    const active = mgr.getActiveProfileName(disc);
    if (asJson) {
      console.log(JSON.stringify({ activeProfile: active }));
    } else {
      console.log(active);
    }
    return 0;
  }

  if (cmd === "switch") {
    const target = argv.slice(1).find((a) => !a.startsWith("-"));
    if (!target) throw new Error("Usage: agy-account switch <profile>");
    const forceDisk = argv.includes("--force-disk");
    const isAuthOnly = argv.includes("--auth-only");
    // Never rewrite ~/.gemini/jetski-standalone-oauth-token while a live proxy is running
    // (or when invoked with --auth-only from an older in-memory proxy): language_server
    // watches that file and cancels every active cascade on auth file changes.
    const syncDisk = forceDisk ? true : isAuthOnly ? false : undefined;
    const res = await mgr.switchProfile(target, { syncDisk });
    if (asJson) {
      console.log(JSON.stringify(res, null, 2));
    } else {
      console.log(`Switched active profile to ${res.activeProfile}${res.activeEmail ? ` (${res.activeEmail})` : ""}`);
    }
    return 0;
  }

  if (cmd === "usage") {
    const force = argv.includes("--force");
    const summary = await mgr.getUsageSummary(force);
    console.log(JSON.stringify(summary, null, 2));
    return 0;
  }

  if (cmd === "auto-switch") {
    const val = argv[1];
    if (val !== "on" && val !== "off") {
      throw new Error("Usage: agy-account auto-switch <on|off>");
    }
    const res = mgr.setAutoSwitch(val === "on");
    console.log(`Auto-switch: ${res.autoSwitch ? "on" : "off"}`);
    return 0;
  }

  if (cmd === "proxy") {
    return runProxySubcommand(mgr, argv);
  }

  console.log("Usage: agy-account <status|list|current|switch <name>|usage|auto-switch <on|off>|proxy [--daemon]> [--json]");
  return 0;
}

function isMainEntry(metaUrl) {
  if (!process.argv[1]) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return fs.realpathSync(process.argv[1]) === fs.realpathSync(selfPath);
  } catch {
    return path.resolve(process.argv[1]) === path.resolve(selfPath);
  }
}

const isEntry = isMainEntry(import.meta.url);
if (isEntry) {
  runAgyAccount().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err.message}`);
      process.exit(1);
    }
  );
}
