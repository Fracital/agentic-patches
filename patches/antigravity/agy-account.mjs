#!/usr/bin/env node
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { getManager, discoverProfiles } = require("./accountProxy.js");
const { RemoteSyncHubServer, resolveAppStoragePath, resolveStateDir } = require("./remoteSyncHub.js");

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
    const shutdown = async () => {
      if (shuttingDown) return;
      shuttingDown = true;
      process.off("SIGINT", onSig);
      process.off("SIGTERM", onSig);
      try {
        unsub();
      } catch {}
      await hub.stop().catch(() => {});
      await mgr.stop().catch(() => {});
      resolve();
    };
    const onSig = () => {
      void shutdown();
    };
    process.on("SIGINT", onSig);
    process.on("SIGTERM", onSig);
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
