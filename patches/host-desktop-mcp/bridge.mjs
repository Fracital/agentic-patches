#!/usr/bin/env node
/**
 * Loopback-only authenticated host desktop bridge CLI.
 * Listens strictly on 127.0.0.1:<port> (default 17420) and optionally syncs
 * the 0600 bearer token + maintains an SSH reverse tunnel to a remote host
 * such as devbox.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_BRIDGE_PORT,
  DEFAULT_TOKEN_PATH,
  startHostDesktopBridge,
} from "./backend.mjs";

function printHelp() {
  console.log(`host-desktop-mcp bridge - Loopback-only authenticated host desktop RPC bridge

Usage:
  node patches/host-desktop-mcp/bridge.mjs [options]

Options:
  --port <port>         Local loopback port to listen on (default: ${DEFAULT_BRIDGE_PORT})
  --token-path <path>   Bearer token file path (default: ${DEFAULT_TOKEN_PATH})
  --tunnel <ssh-host>   Sync 0600 token to <ssh-host> and maintain ssh -N -R <port>:127.0.0.1:<port>
  -h, --help            Show this help message
`);
}

function getFlagValue(argv, flag) {
  const idx = argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return null;
}

export function syncTokenToRemoteHost(sshHost, tokenPath) {
  const token = fs.readFileSync(tokenPath, "utf8").trim();
  if (!token) throw new Error(`Token file is empty: ${tokenPath}`);

  const remoteCmd =
    "mkdir -p ~/.local/state/agentic-patches && chmod 700 ~/.local/state/agentic-patches && umask 077 && cat > ~/.local/state/agentic-patches/host-desktop-token && chmod 600 ~/.local/state/agentic-patches/host-desktop-token";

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
      if (code === 0) {
        resolve();
      } else {
        reject(new Error(`Token sync to ${sshHost} failed (ssh exit ${code}): ${stderr.trim()}`));
      }
    });
    child.stdin.write(`${token}\n`);
    child.stdin.end();
  });
}

function startReverseTunnelLoop({ sshHost, port, shouldStop }) {
  let activeChild = null;
  let retryTimer = null;
  let backoffMs = 2000;

  const launch = () => {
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
    console.log(`[host-desktop-bridge] opening reverse tunnel: ssh -N -R ${port}:127.0.0.1:${port} ${sshHost}`);
    const startedAt = Date.now();
    const child = spawn("ssh", args, { stdio: ["ignore", "inherit", "inherit"] });
    activeChild = child;

    child.on("exit", (code, signal) => {
      activeChild = null;
      if (shouldStop()) return;
      if (Date.now() - startedAt > 30000) {
        backoffMs = 2000;
      }
      console.error(
        `[host-desktop-bridge] reverse tunnel to ${sshHost} exited (code=${code}, signal=${signal}); reconnecting in ${backoffMs}ms`
      );
      retryTimer = setTimeout(() => {
        retryTimer = null;
        launch();
      }, backoffMs);
      backoffMs = Math.min(15000, backoffMs * 2);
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

export async function runBridgeCli(argv = process.argv.slice(2)) {
  if (argv.includes("-h") || argv.includes("--help")) {
    printHelp();
    return 0;
  }

  const portRaw = getFlagValue(argv, "--port");
  const port = portRaw !== null ? Number(portRaw) : DEFAULT_BRIDGE_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid --port value: ${portRaw}`);
  }
  const tokenPath = getFlagValue(argv, "--token-path") || DEFAULT_TOKEN_PATH;
  const tunnelHost = getFlagValue(argv, "--tunnel");

  const bridge = await startHostDesktopBridge({ port, tokenPath });
  console.log(`[host-desktop-bridge] listening on ${bridge.url} (loopback only)`);
  console.log(`[host-desktop-bridge] auth token file: ${bridge.tokenPath} (${bridge.tokenCreated ? "created 0600" : "existing 0600"})`);

  let stopping = false;
  let tunnelHandle = null;

  if (tunnelHost) {
    console.log(`[host-desktop-bridge] syncing 0600 token to ${tunnelHost}:~/.local/state/agentic-patches/host-desktop-token`);
    await syncTokenToRemoteHost(tunnelHost, bridge.tokenPath);
    console.log(`[host-desktop-bridge] token synced to ${tunnelHost}`);
    tunnelHandle = startReverseTunnelLoop({
      sshHost: tunnelHost,
      port: bridge.port,
      shouldStop: () => stopping,
    });
  }

  await new Promise((resolve) => {
    const onSignal = (sig) => {
      if (stopping) return;
      stopping = true;
      console.log(`[host-desktop-bridge] received ${sig}, shutting down`);
      tunnelHandle?.stop();
      void bridge.close().finally(resolve);
    };
    process.on("SIGINT", () => onSignal("SIGINT"));
    process.on("SIGTERM", () => onSignal("SIGTERM"));
  });

  return 0;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  runBridgeCli().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err?.message || err}`);
      process.exit(1);
    }
  );
}
