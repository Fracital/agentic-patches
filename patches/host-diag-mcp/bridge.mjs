#!/usr/bin/env node
/**
 * Loopback-only authenticated host diagnostic bridge CLI.
 * Listens strictly on 127.0.0.1:<port> (default 17421), syncs the 0600 bearer
 * token, maintains an SSH reverse tunnel to devbox, and optionally notifies an
 * active devbox Antigravity conversation as soon as the tunnel connects.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_DIAG_BRIDGE_PORT,
  DEFAULT_DIAG_TOKEN_PATH,
  startHostDiagBridge,
} from "./backend.mjs";

function printHelp() {
  console.log(`host-diag-mcp bridge - Loopback-only diagnostic-only host RPC bridge

Usage:
  node patches/host-diag-mcp/bridge.mjs [options]

Options:
  --port <port>           Local loopback port to listen on (default: ${DEFAULT_DIAG_BRIDGE_PORT})
  --token-path <path>     Bearer token file path (default: ${DEFAULT_DIAG_TOKEN_PATH})
  --tunnel <ssh-host>     Sync 0600 token to <ssh-host> and maintain ssh -N -R <port>:127.0.0.1:<port>
  --notify-conv <convId>  Notify a devbox Antigravity conversation via agy-agents on connect
  -h, --help              Show this help message
`);
}

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return null;
}

export function syncDiagTokenToRemoteHost(sshHost, tokenPath) {
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  if (!token) throw new Error(`Token file is empty: ${tokenPath}`);
  const remoteCmd =
    "mkdir -p ~/.local/state/agentic-patches && chmod 700 ~/.local/state/agentic-patches && umask 077 && cat > ~/.local/state/agentic-patches/host-diag-token && chmod 600 ~/.local/state/agentic-patches/host-diag-token";
  return new Promise((resolve, reject) => {
    const child = spawn("ssh", ["-o", "BatchMode=yes", sshHost, remoteCmd], {
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d.toString("utf8");
    });
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Token sync to ${sshHost} failed (ssh exit ${code}): ${stderr.trim()}`));
    });
    child.stdin.write(`${token}\n`);
    child.stdin.end();
  });
}

function notifyRemoteConversation(sshHost, convId, port) {
  if (!/^[a-zA-Z0-9._-]+$/.test(convId)) return;
  const msg = `Host diagnostic bridge connected on 127.0.0.1:${port} (diagnostic-only, read-only). You can now call host_diag_status / host_diag_system_health / host_diag_network / host_diag_antigravity / host_diag_logs / host_diag_services.`;
  const child = spawn(
    "ssh",
    ["-o", "BatchMode=yes", sshHost, `agy-agents send ${convId} ${JSON.stringify(msg)}`],
    { stdio: ["ignore", "ignore", "pipe"] }
  );
  child.stderr.on("data", (d) => {
    console.error(`[host-diag-bridge] notify stderr: ${d.toString("utf8").trim()}`);
  });
  child.on("close", (code) => {
    if (code === 0) console.log(`[host-diag-bridge] notified ${convId} on ${sshHost}`);
  });
}

function startReverseTunnelLoop({ sshHost, port, tokenPath, notifyConv, shouldStop }) {
  let activeChild = null;
  let retryTimer = null;
  let backoffMs = 2000;
  let notifiedOnce = false;

  const scheduleRetry = (reason) => {
    if (shouldStop()) return;
    console.error(`[host-diag-bridge] ${reason}; reconnecting in ${backoffMs}ms`);
    retryTimer = setTimeout(() => {
      retryTimer = null;
      launch();
    }, backoffMs);
    backoffMs = Math.min(15000, backoffMs * 2);
  };

  const launch = async () => {
    if (shouldStop()) return;
    try {
      await syncDiagTokenToRemoteHost(sshHost, tokenPath);
      console.log(`[host-diag-bridge] token synced to ${sshHost}`);
    } catch (err) {
      scheduleRetry(`token sync to ${sshHost} failed: ${err?.message || err}`);
      return;
    }
    if (shouldStop()) return;
    const args = [
      "-N",
      "-o",
      "ExitOnForwardFailure=yes",
      "-o",
      "ServerAliveInterval=30",
      "-o",
      "ServerAliveCountMax=3",
      "-R",
      `${port}:127.0.0.1:${port}`,
      sshHost,
    ];
    console.log(`[host-diag-bridge] opening reverse tunnel: ssh -N -R ${port}:127.0.0.1:${port} ${sshHost}`);
    const startedAt = Date.now();
    const child = spawn("ssh", args, { stdio: ["ignore", "inherit", "inherit"] });
    activeChild = child;

    if (notifyConv && !notifiedOnce) {
      notifiedOnce = true;
      setTimeout(() => {
        if (!shouldStop() && activeChild && activeChild.exitCode === null) {
          notifyRemoteConversation(sshHost, notifyConv, port);
        }
      }, 1800);
    }

    child.on("exit", (code, signal) => {
      activeChild = null;
      if (shouldStop()) return;
      if (Date.now() - startedAt > 30000) backoffMs = 2000;
      scheduleRetry(`reverse tunnel to ${sshHost} exited (code=${code}, signal=${signal})`);
    });
  };

  launch();

  return {
    stop() {
      if (retryTimer) {
        clearTimeout(retryTimer);
        retryTimer = null;
      }
      if (activeChild && activeChild.exitCode === null) {
        try {
          activeChild.kill("SIGTERM");
        } catch {}
      }
    },
  };
}

export async function runDiagBridgeCli(argv = process.argv.slice(2)) {
  if (argv.includes("-h") || argv.includes("--help")) {
    printHelp();
    return 0;
  }

  const portRaw = getFlagValue(argv, "--port");
  const port = portRaw !== null ? Number(portRaw) : DEFAULT_DIAG_BRIDGE_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid --port value: ${portRaw}`);
  }
  const tokenPath = getFlagValue(argv, "--token-path") || DEFAULT_DIAG_TOKEN_PATH;
  const tunnelHost = getFlagValue(argv, "--tunnel");
  const notifyConv = getFlagValue(argv, "--notify-conv");

  const bridge = await startHostDiagBridge({ port, tokenPath, tunnelHost: tunnelHost || "" });
  console.log(`[host-diag-bridge] listening on ${bridge.url} (loopback only, diagnostic-only)`);
  console.log(
    `[host-diag-bridge] auth token file: ${bridge.tokenPath} (${bridge.tokenCreated ? "created 0600" : "existing 0600"})`
  );

  let stopping = false;
  let tunnelHandle = null;

  if (tunnelHost) {
    tunnelHandle = startReverseTunnelLoop({
      sshHost: tunnelHost,
      port: bridge.port,
      tokenPath: bridge.tokenPath,
      notifyConv,
      shouldStop: () => stopping,
    });
  }

  await new Promise((resolve) => {
    const onSignal = (sig) => {
      if (stopping) return;
      stopping = true;
      console.log(`[host-diag-bridge] received ${sig}, shutting down`);
      tunnelHandle?.stop();
      bridge.close().finally(resolve);
    };
    process.on("SIGINT", () => onSignal("SIGINT"));
    process.on("SIGTERM", () => onSignal("SIGTERM"));
  });
  return 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  runDiagBridgeCli().catch((err) => {
    console.error(`[host-diag-bridge] error: ${err?.message || err}`);
    process.exit(1);
  });
}
