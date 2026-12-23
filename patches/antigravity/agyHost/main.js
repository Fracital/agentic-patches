"use strict";

/**
 * The Antigravity host entry point.
 *
 * Run it with:
 *   node agyHost/main.js --port 8781
 *
 * It wires the host server to the agentic patches' remote MCP server, so the
 * same port serves the frontend and the MCP endpoint. ChatGPT or any other MCP
 * client talks to /mcp with a bearer token; a browser talks to / with the
 * device's registry token.
 *
 * Options:
 *   --port N           the port to bind (default 8781)
 *   --host H           the address to bind (default 127.0.0.1)
 *   --no-trust         skip the registry identity check on the frontend
 *   --update-cadence N minutes between update checks (default 360)
 *   --no-update        do not check for updates
 *   --install-dir DIR  the Antigravity install to update
 *   --manifest URL     the upstream manifest URL
 */

const path = require("node:path");
const fs = require("node:fs");

const { createHostServer } = require("./server");
const { createRemoteMcpManager } = require("../remoteMcpServer");

const DEFAULT_MANIFEST =
  "https://antigravity-hub-auto-updater-974169037036.us-central1.run.app/manifest/latest-x64-linux.yml";
const DEFAULT_INSTALL_DIR = "/home/dev/Applications/Antigravity-2.0";

function parseArgs(argv) {
  const opts = {
    port: 8781,
    host: "127.0.0.1",
    requireTrust: true,
    updateCadenceMinutes: 360,
    update: true,
    installDir: DEFAULT_INSTALL_DIR,
    manifestUrl: DEFAULT_MANIFEST,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--port") opts.port = Number(argv[++i]);
    else if (arg === "--host") opts.host = String(argv[++i]);
    else if (arg === "--no-trust") opts.requireTrust = false;
    else if (arg === "--update-cadence") opts.updateCadenceMinutes = Number(argv[++i]);
    else if (arg === "--no-update") opts.update = false;
    else if (arg === "--install-dir") opts.installDir = String(argv[++i]);
    else if (arg === "--manifest") opts.manifestUrl = String(argv[++i]);
    else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    }
  }
  return opts;
}

function usage() {
  console.log(
    [
      "agy-host: the Antigravity host server",
      "",
      "  --port N            port to bind (default 8781)",
      "  --host H            address to bind (default 127.0.0.1)",
      "  --no-trust          skip the registry identity check on the frontend",
      "  --update-cadence N  minutes between update checks (default 360)",
      "  --no-update         do not check for updates",
      "  --install-dir DIR   the Antigravity install to update",
      "  --manifest URL      the upstream manifest URL",
    ].join("\n")
  );
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    usage();
    return 0;
  }

  // The remote MCP server keeps its own config and token under
  // ~/.config/antigravity-patch/remote-mcp.json.
  const remoteMcp = createRemoteMcpManager({});
  const mcpState = remoteMcp.getState();
  if (!mcpState.enabled) {
    remoteMcp.updateConfig({ enabled: true, port: 0 });
  }
  if (!remoteMcp.getState().token) {
    remoteMcp.rotateToken();
  }
  const mcp = remoteMcp.getState();
  console.log(`[agy-host] remote mcp enabled, token ${mcp.token ? "present" : "missing"}`);
  console.log(
    `[agy-host] connector url: http://127.0.0.1:${opts.port}/mcp (bearer token from ` +
      `${path.join(process.env.HOME || "", ".config", "antigravity-patch", "remote-mcp.json")})`
  );

  const host = createHostServer({
    host: opts.host,
    port: opts.port,
    requireTrust: opts.requireTrust,
    manifestUrl: opts.manifestUrl,
    installDir: opts.installDir,
    updateCadenceMinutes: opts.updateCadenceMinutes,
    updateOnStart: opts.update,
    remoteMcp,
  });

  await host.start();

  const shutdown = async (signal) => {
    console.log(`[agy-host] ${signal} received, stopping`);
    await host.stop();
    await remoteMcp.stop();
    process.exit(0);
  };
  process.on("SIGINT", () => shutdown("SIGINT"));
  process.on("SIGTERM", () => shutdown("SIGTERM"));

  return 0;
}

if (require.main === module) {
  main()
    .then((code) => {
      if (code !== 0) process.exit(code);
    })
    .catch((err) => {
      console.error("[agy-host] failed to start:", err?.message || err);
      process.exit(1);
    });
}

module.exports = { main, parseArgs };
