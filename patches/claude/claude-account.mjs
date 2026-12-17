#!/usr/bin/env node
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  ClaudeAccountPoolManager,
  getClaudePoolManager,
  getClaudeStateDir,
  computePooledUsage,
  REMOTE_CLAUDE_SYNC_PY,
} = require("./claudeAccountPool.js");

export {
  ClaudeAccountPoolManager,
  getClaudePoolManager,
  getClaudeStateDir,
  computePooledUsage,
  REMOTE_CLAUDE_SYNC_PY,
};

function getFlag(argv, name) {
  const idx = argv.indexOf(name);
  if (idx !== -1 && idx + 1 < argv.length) return argv[idx + 1];
  return null;
}

function printUsage() {
  console.log(`claude-account - Claude Desktop & Claude Code account pool manager

Usage:
  claude-account status [--json]
  claude-account list [--json]
  claude-account add <name> --session-key <key> [--label <label>] [--email <email>] [--account-uuid <uuid>] [--activate]
  claude-account remove <name> [--keep-snapshot]
  claude-account enable <name>
  claude-account switch <name>
  claude-account usage [--json]
  claude-account auto-switch <on|off>
  claude-account sync <host> [--user <user>] [--port <port>]
`);
}

export async function runClaudeAccount(argv = process.argv.slice(2), opts = {}) {
  const cmd = argv[0] || "status";
  if (cmd === "--help" || cmd === "-h" || cmd === "help") {
    printUsage();
    return 0;
  }

  const mgr = getClaudePoolManager(opts.stateDir ? { stateDir: opts.stateDir } : undefined);
  const asJson = argv.includes("--json");

  if (cmd === "status" || cmd === "list") {
    const status = mgr.getStatus();
    if (asJson || cmd === "status") {
      console.log(JSON.stringify(status, null, 2));
      return 0;
    }
    if (status.profiles.length === 0) {
      console.log("No Claude accounts in pool.");
      return 0;
    }
    for (const p of status.profiles) {
      const marker = p.active ? "*" : " ";
      const cd = p.cooldownSec > 0 ? ` (cooldown ${p.cooldownSec}s)` : "";
      const poolFlag = p.inPool ? "" : " [excluded]";
      console.log(`${marker} ${p.name}${p.label && p.label !== p.name ? ` (${p.label})` : ""}${poolFlag}${cd}`);
    }
    return 0;
  }

  if (cmd === "add") {
    const name = argv[1];
    const sessionKey = getFlag(argv, "--session-key") || process.env.CLAUDE_SESSION_KEY;
    if (!name || !sessionKey) {
      throw new Error("Usage: claude-account add <name> --session-key <key> [--label <label>]");
    }
    const status = mgr.addProfile(name, {
      sessionKey,
      label: getFlag(argv, "--label") || name,
      email: getFlag(argv, "--email") || "",
      accountUuid: getFlag(argv, "--account-uuid") || "",
      activate: argv.includes("--activate"),
    });
    console.log(JSON.stringify({ added: name, status }, null, 2));
    return 0;
  }

  if (cmd === "remove") {
    const name = argv[1];
    if (!name) throw new Error("Usage: claude-account remove <name> [--keep-snapshot]");
    const status = mgr.removeProfile(name, { deleteSnapshot: !argv.includes("--keep-snapshot") });
    console.log(JSON.stringify({ removed: name, status }, null, 2));
    return 0;
  }

  if (cmd === "enable") {
    const name = argv[1];
    if (!name) throw new Error("Usage: claude-account enable <name>");
    const status = mgr.enableProfile(name);
    console.log(JSON.stringify({ enabled: name, status }, null, 2));
    return 0;
  }

  if (cmd === "switch") {
    const name = argv[1];
    if (!name) throw new Error("Usage: claude-account switch <name>");
    const res = mgr.switchProfile(name);
    console.log(JSON.stringify({ switchedTo: res.switchedTo, status: res.status }, null, 2));
    return 0;
  }

  if (cmd === "usage") {
    const usage = mgr.getPooledUsage();
    console.log(JSON.stringify(usage, null, 2));
    return 0;
  }

  if (cmd === "auto-switch") {
    const val = (argv[1] || "").toLowerCase();
    if (val !== "on" && val !== "off" && val !== "true" && val !== "false") {
      throw new Error("Usage: claude-account auto-switch <on|off>");
    }
    const status = mgr.setAutoSwitch(val === "on" || val === "true");
    console.log(JSON.stringify({ autoSwitch: status.autoSwitch, status }, null, 2));
    return 0;
  }

  if (cmd === "sync") {
    const host = argv[1] || getFlag(argv, "--remote") || mgr.getAgenticConfig().remoteSync?.host;
    if (!host) throw new Error("Usage: claude-account sync <host> [--user <user>] [--port <port>]");
    const user = getFlag(argv, "--user") || "";
    const portRaw = getFlag(argv, "--port");
    const sshPort = portRaw ? Number(portRaw) || 22 : 22;
    const res = await mgr.syncRemoteProfiles({ host, user, sshPort });
    console.log(JSON.stringify(res, null, 2));
    return 0;
  }

  throw new Error(`Unknown claude-account command: ${cmd}`);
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

const isDirect = isMainEntry(import.meta.url);
if (isDirect) {
  runClaudeAccount().then(
    (code) => process.exit(code),
    (err) => {
      console.error(`error: ${err?.message || err}`);
      process.exit(1);
    }
  );
}
