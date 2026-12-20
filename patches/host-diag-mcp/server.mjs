#!/usr/bin/env node
/**
 * host-diag-mcp: secure, strictly diagnostic-only MCP server (JSON-RPC 2.0
 * over stdio) for troubleshooting the user's host desktop over a loopback
 * SSH reverse tunnel (127.0.0.1:17421), with an explicit consent-request tool
 * for upgrading to host-desktop-mcp control (127.0.0.1:17420).
 */
import readline from "node:readline";
import { fileURLToPath } from "node:url";
import {
  DEFAULT_CONTROL_BRIDGE_PORT,
  DEFAULT_DIAG_BRIDGE_PORT,
  DEFAULT_DIAG_TOKEN_PATH,
  HostDiagClient,
  execReadOnly,
  redactSecrets,
} from "./backend.mjs";

const SERVER_INFO = {
  name: "host-diag-mcp",
  version: "1.0.0",
};

const PROTOCOL_VERSION = "2024-11-05";
const CONNECT_CMD = "agentic-patches host-diag bridge --tunnel wisp.baby";
const CONTROL_CONNECT_CMD = "agentic-patches host-desktop bridge --tunnel wisp.baby";

export const HOST_DIAG_TOOLS = [
  {
    name: "host_diag_status",
    description:
      "Check whether the host diagnostic-only bridge (127.0.0.1:17421) is connected and return host identity/uptime metadata. Falls back to a read-only `ssh host-bench` ping if the tunnel is down.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "host_diag_wait_for_connection",
    description:
      "Block briefly (up to timeoutSec, default 60, max 300) waiting for the host diagnostic bridge to connect over SSH reverse tunnel, returning immediately once connected.",
    inputSchema: {
      type: "object",
      properties: {
        timeoutSec: { type: "number", description: "Seconds to wait for the host to connect (default 60, max 300)." },
        pollMs: { type: "number", description: "Polling interval in milliseconds (default 1000)." },
      },
    },
  },
  {
    name: "host_diag_system_health",
    description:
      "Read-only host health snapshot: uptime, load average, memory/swap/zram, disk usage, and top RSS processes (secrets redacted).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "host_diag_network",
    description:
      "Read-only host network snapshot: IPv4 addresses, routes, listening TCP sockets, resolv.conf, and WireGuard peer status (private keys redacted).",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "host_diag_antigravity",
    description:
      "Read-only Antigravity diagnostics on host: installs, .orig backups, patch file mtimes, MCP server names (no env/secrets), and recent error lines from main.log and language_server.log.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "host_diag_logs",
    description:
      "Tail an allowlisted diagnostic log source on host with secret redaction.",
    inputSchema: {
      type: "object",
      properties: {
        source: {
          type: "string",
          enum: ["antigravity-main", "antigravity-ls", "agy-proxy", "journal-user-err", "dmesg-err"],
          description: "Allowlisted log source.",
        },
        lines: { type: "integer", description: "Number of lines to return (1-200, default 50)." },
      },
      required: ["source"],
    },
  },
  {
    name: "host_diag_services",
    description:
      "Read-only systemd diagnostics: failed user/system units and optional status for one validated unit name.",
    inputSchema: {
      type: "object",
      properties: {
        unit: { type: "string", description: "Optional systemd unit name (strict allowlist regex)." },
        userScope: { type: "boolean", description: "Query user scope (--user, default true)." },
      },
    },
  },
  {
    name: "host_diag_request_control",
    description:
      "Request explicit user approval via a native desktop consent dialog (zenity/kdialog/yad) to launch a time-bounded host-desktop-mcp control bridge (127.0.0.1:17420). Never enables control without explicit user approval; falls back to returning the manual command if no dialog backend is available or the request is denied.",
    inputSchema: {
      type: "object",
      properties: {
        reason: { type: "string", description: "Clear explanation of why interactive control is needed." },
        durationMin: {
          type: "integer",
          description: "Requested duration in minutes (1-60, default 15). Control auto-revokes when expired.",
        },
        notifyDesktop: {
          type: "boolean",
          description: "If true and the dialog is unavailable, also show an informational desktop notification (default true).",
        },
      },
      required: ["reason"],
    },
  },
  {
    name: "host_diag_revoke_control",
    description:
      "Immediately revoke and stop any active consent-launched host-desktop-mcp control bridge session on the host.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
];

function formatTextResult(obj) {
  return {
    content: [{ type: "text", text: JSON.stringify(obj, null, 2) }],
  };
}

export function createHostDiagHandler({
  port = Number(process.env.HOST_DIAG_PORT) || DEFAULT_DIAG_BRIDGE_PORT,
  controlPort = Number(process.env.HOST_DESKTOP_PORT) || DEFAULT_CONTROL_BRIDGE_PORT,
  tokenPath = process.env.HOST_DIAG_TOKEN_PATH || DEFAULT_DIAG_TOKEN_PATH,
  allowSshFallback = process.env.HOST_DIAG_ALLOW_SSH_FALLBACK !== "0",
} = {}) {
  const client = new HostDiagClient({ port, tokenPath });

  return async function handleToolCall(name, args = {}) {
    switch (name) {
      case "host_diag_status": {
        try {
          const info = await client.ping();
          const ctrl = await client.call("diag_control_status", { controlPort }).catch(() => null);
          return formatTextResult({
            connected: true,
            mode: "diag-only-bridge",
            port,
            info,
            controlBridgeConnected: Boolean(ctrl?.controlBridgeConnected),
          });
        } catch (err) {
          let sshFallback = null;
          if (allowSshFallback) {
            const probe = await execReadOnly("ssh", [
              "-o",
              "BatchMode=yes",
              "-o",
              "ConnectTimeout=3",
              "host-bench",
              "hostname; uname -r",
            ]);
            if (probe.ok) sshFallback = { reachable: true, output: probe.output };
          }
          return formatTextResult({
            connected: false,
            mode: sshFallback ? "ssh-fallback" : "disconnected",
            port,
            error: err?.message || String(err),
            sshFallback,
            connectCommand: CONNECT_CMD,
          });
        }
      }
      case "host_diag_wait_for_connection": {
        const res = await client.waitForConnection({
          timeoutSec: Number(args?.timeoutSec) || 60,
          pollMs: Number(args?.pollMs) || 1000,
        });
        return formatTextResult({
          ...res,
          port,
          ...(res.connected ? {} : { connectCommand: CONNECT_CMD }),
        });
      }
      case "host_diag_system_health":
        return formatTextResult(await client.call("diag_system_health", {}));
      case "host_diag_network":
        return formatTextResult(await client.call("diag_network", {}));
      case "host_diag_antigravity":
        return formatTextResult(await client.call("diag_antigravity", {}));
      case "host_diag_logs":
        return formatTextResult(
          await client.call("diag_logs", { source: args?.source, lines: args?.lines })
        );
      case "host_diag_services":
        return formatTextResult(
          await client.call("diag_services", {
            unit: args?.unit,
            userScope: args?.userScope,
          })
        );
      case "host_diag_request_control": {
        const reason = redactSecrets(String(args?.reason || "")).trim();
        if (!reason) throw new Error("reason is required for host_diag_request_control");
        const durationMin = Math.max(1, Math.min(60, Math.round(Number(args?.durationMin) || 15)));
        let alreadyConnected = false;
        let desktopNotified = false;
        let bridgeReachable = false;
        let dialogRes = null;
        try {
          const ctrl = await client.call("diag_control_status", { controlPort });
          bridgeReachable = true;
          alreadyConnected = Boolean(ctrl?.controlBridgeConnected);
          if (alreadyConnected) {
            return formatTextResult({
              ok: true,
              approved: true,
              controlEnabled: true,
              alreadyConnected: true,
              controlPort,
              message: "host-desktop-mcp control bridge is already running on the host.",
            });
          }
          dialogRes = await client.call(
            "diag_request_control_dialog",
            { reason, durationMin, controlPort },
            { timeoutMs: 70_000 }
          );
          if (dialogRes?.approved) {
            return formatTextResult({
              ok: true,
              approved: true,
              controlEnabled: true,
              backend: dialogRes.backend || null,
              controlPort: dialogRes.controlPort || controlPort,
              durationMin: dialogRes.durationMin || durationMin,
              expiresAt: dialogRes.expiresAt || null,
              pid: dialogRes.pid || null,
              starting: Boolean(dialogRes.starting),
              message:
                "User approved interactive desktop control via host dialog. You may now use host-desktop-mcp tools.",
            });
          }
          if (dialogRes?.deniedReason === "no_dialog_backend" && args?.notifyDesktop !== false) {
            const n = await client.call("diag_notify_control_request", { reason }).catch(() => null);
            desktopNotified = Boolean(n?.notified);
          }
        } catch {
          if (bridgeReachable && args?.notifyDesktop !== false) {
            const n = await client.call("diag_notify_control_request", { reason }).catch(() => null);
            desktopNotified = Boolean(n?.notified);
          }
        }
        return formatTextResult({
          ok: true,
          approved: false,
          controlEnabled: false,
          requiresUserApproval: true,
          alreadyConnected,
          desktopNotified,
          deniedReason: dialogRes?.deniedReason || (bridgeReachable ? "dialog_failed" : "bridge_disconnected"),
          reason,
          promptToUser: `Permission request: I would like interactive control access on your host desktop to: ${reason}. If you approve, run: ${CONTROL_CONNECT_CMD}`,
          hostCommand: CONTROL_CONNECT_CMD,
        });
      }
      case "host_diag_revoke_control": {
        return formatTextResult(await client.call("diag_revoke_control", {}));
      }
      default:
        throw new Error(`Unknown tool: ${name}`);
    }
  };
}

function writeJsonRpc(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

function startStdioServer() {
  const handleToolCall = createHostDiagHandler();
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });

  rl.on("line", async (line) => {
    const trimmed = line.trim();
    if (!trimmed) return;
    let req;
    try {
      req = JSON.parse(trimmed);
    } catch {
      writeJsonRpc({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }

    const { id, method, params } = req || {};
    if (method === "notifications/initialized" || method === "initialized") {
      return;
    }

    if (method === "initialize") {
      writeJsonRpc({
        jsonrpc: "2.0",
        id,
        result: {
          protocolVersion: PROTOCOL_VERSION,
          capabilities: { tools: {} },
          serverInfo: SERVER_INFO,
        },
      });
      return;
    }

    if (method === "ping") {
      writeJsonRpc({ jsonrpc: "2.0", id, result: {} });
      return;
    }

    if (method === "tools/list") {
      writeJsonRpc({ jsonrpc: "2.0", id, result: { tools: HOST_DIAG_TOOLS } });
      return;
    }

    if (method === "tools/call") {
      try {
        const result = await handleToolCall(params?.name, params?.arguments || {});
        writeJsonRpc({ jsonrpc: "2.0", id, result });
      } catch (err) {
        writeJsonRpc({
          jsonrpc: "2.0",
          id,
          result: {
            isError: true,
            content: [{ type: "text", text: redactSecrets(err?.message || String(err)) }],
          },
        });
      }
      return;
    }

    if (id !== undefined) {
      writeJsonRpc({
        jsonrpc: "2.0",
        id,
        error: { code: -32601, message: `Method not found: ${method}` },
      });
    }
  });
}

if (process.argv[1] && process.argv[1] === fileURLToPath(import.meta.url)) {
  startStdioServer();
}
