import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  HostDesktopBackend,
  constantTimeTokenEqual,
  parseDesktopKeyChord,
  parsePngDimensions,
  readBridgeToken,
  startHostDesktopBridge,
} from "../patches/host-desktop-mcp/backend.mjs";
import { registerHostDesktopMcp } from "../patches/host-desktop-mcp/index.mjs";
import { HOST_DESKTOP_TOOLS, handleRpcMessage } from "../patches/host-desktop-mcp/server.mjs";

const EXPECTED_TOOLS = [
  "desktop_screen_info",
  "desktop_screenshot",
  "desktop_click",
  "desktop_move",
  "desktop_drag",
  "desktop_scroll",
  "desktop_type",
  "desktop_key",
  "desktop_clipboard_get",
  "desktop_clipboard_set",
  "desktop_open_url",
  "firefox_list_tabs",
  "firefox_navigate",
  "firefox_screenshot",
  "firefox_eval",
  "firefox_click",
];

test("host-desktop-mcp helpers and registerHostDesktopMcp config registration", () => {
  const chord = parseDesktopKeyChord("ctrl+l");
  assert.deepEqual(chord.modifiers, ["ctrl"]);
  assert.equal(chord.xKey, "l");
  assert.equal(chord.xdotoolChord, "ctrl+l");
  assert.deepEqual(chord.evdevMods, [29]);
  assert.equal(chord.evdevKey, 38);

  const ret = parseDesktopKeyChord("Enter");
  assert.equal(ret.xKey, "Return");
  assert.equal(ret.evdevKey, 28);

  const fakePng = Buffer.alloc(24);
  fakePng[0] = 0x89;
  fakePng[1] = 0x50;
  fakePng[2] = 0x4e;
  fakePng[3] = 0x47;
  fakePng.writeUInt32BE(2560, 16);
  fakePng.writeUInt32BE(1440, 20);
  assert.deepEqual(parsePngDimensions(fakePng), { width: 2560, height: 1440 });

  assert.equal(constantTimeTokenEqual("secret-token-123", "secret-token-123"), true);
  assert.equal(constantTimeTokenEqual("secret-token-123", "secret-token-124"), false);
  assert.equal(constantTimeTokenEqual("", "secret-token-123"), false);

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "host-desktop-mcp-reg-"));
  try {
    const agyCfg = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
    const claudeCfg = path.join(tmpHome, ".config", "Claude", "claude_desktop_config.json");
    fs.mkdirSync(path.dirname(agyCfg), { recursive: true });
    fs.mkdirSync(path.dirname(claudeCfg), { recursive: true });
    fs.writeFileSync(agyCfg, JSON.stringify({ mcpServers: { vibebox: { command: "/usr/local/bin/vibebox" } } }));
    fs.writeFileSync(claudeCfg, JSON.stringify({ mcpServers: { existing: { command: "/bin/true" } } }));

    const r1 = registerHostDesktopMcp({
      homeDir: tmpHome,
      scriptPath: "/opt/host-desktop-mcp/server.mjs",
      nodeBin: "/usr/bin/node",
    });
    assert.equal(r1.serverName, "host-desktop-mcp");
    assert.equal(r1.results.length, 2);
    assert.equal(r1.results[0].updated, true);
    assert.equal(r1.results[1].updated, true);

    const parsedAgy = JSON.parse(fs.readFileSync(agyCfg, "utf8"));
    assert.ok(parsedAgy.mcpServers.vibebox);
    assert.deepEqual(parsedAgy.mcpServers["host-desktop-mcp"], {
      command: "/usr/bin/node",
      args: ["/opt/host-desktop-mcp/server.mjs"],
    });

    const parsedClaude = JSON.parse(fs.readFileSync(claudeCfg, "utf8"));
    assert.ok(parsedClaude.mcpServers.existing);
    assert.deepEqual(parsedClaude.mcpServers["host-desktop-mcp"], {
      command: "/usr/bin/node",
      args: ["/opt/host-desktop-mcp/server.mjs"],
    });

    const r2 = registerHostDesktopMcp({
      homeDir: tmpHome,
      scriptPath: "/opt/host-desktop-mcp/server.mjs",
      nodeBin: "/usr/bin/node",
    });
    assert.equal(r2.results[0].updated, false);
    assert.equal(r2.results[1].updated, false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("host-desktop-mcp JSON-RPC initialize, tools/list (all 16 tools), and desktop_screen_info", async () => {
  const backend = new HostDesktopBackend({ env: { PATH: process.env.PATH || "/usr/bin:/bin" } });
  const ctx = { backend, env: { PATH: process.env.PATH || "/usr/bin:/bin" } };

  try {
    const init = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, ctx);
    assert.equal(init.result.protocolVersion, "2024-11-05");
    assert.equal(init.result.serverInfo.name, "host-desktop-mcp");

    const list = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, ctx);
    assert.equal(list.result.tools.length, 16);
    assert.equal(list.result.tools.length, HOST_DESKTOP_TOOLS.length);
    const names = list.result.tools.map((t) => t.name);
    for (const expected of EXPECTED_TOOLS) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }

    const infoResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "desktop_screen_info", arguments: {} },
      },
      ctx
    );
    assert.equal(infoResp.result.isError, false);
    const info = JSON.parse(infoResp.result.content[0].text);
    assert.equal(typeof info.hostname, "string");
    assert.equal(typeof info.sessionType, "string");
    assert.ok(info.backends && typeof info.backends === "object");
    assert.ok(info.firefoxBiDi && typeof info.firefoxBiDi.reachable === "boolean");
  } finally {
    backend.shutdown();
  }
});

test("host-desktop-mcp authenticated loopback bridge round-trip and bad token rejection", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "host-desktop-bridge-"));
  const tokenPath = path.join(tmpDir, "host-desktop-token");
  const bridge = await startHostDesktopBridge({
    port: 0,
    tokenPath,
    env: { PATH: process.env.PATH || "/usr/bin:/bin", XDG_SESSION_TYPE: "wayland", WAYLAND_DISPLAY: "wayland-0" },
  });

  try {
    assert.equal(bridge.host, "127.0.0.1");
    assert.ok(bridge.port > 0);
    const stat = fs.statSync(tokenPath);
    if (process.platform !== "win32") assert.equal(stat.mode & 0o777, 0o600);
    const token = readBridgeToken(tokenPath, {});
    assert.ok(token && token.length >= 32);

    const healthRes = await fetch(`${bridge.url}/health`);
    assert.equal(healthRes.status, 200);
    const healthJson = await healthRes.json();
    assert.equal(healthJson.ok, true);

    const noAuthRes = await fetch(`${bridge.url}/rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tool: "desktop_screen_info", args: {} }),
    });
    assert.equal(noAuthRes.status, 401);

    const badAuthRes = await fetch(`${bridge.url}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: "Bearer wrong-token-value",
      },
      body: JSON.stringify({ tool: "desktop_screen_info", args: {} }),
    });
    assert.equal(badAuthRes.status, 401);

    const okRes = await fetch(`${bridge.url}/rpc`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ tool: "desktop_screen_info", args: {} }),
    });
    assert.equal(okRes.status, 200);
    const okJson = await okRes.json();
    assert.equal(okJson.ok, true);
    assert.equal(okJson.result.data.sessionType, "wayland");

    const proxied = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: { name: "desktop_screen_info", arguments: {} },
      },
      {
        bridgeUrl: bridge.url,
        bridgeToken: token,
        env: {},
      }
    );
    assert.equal(proxied.result.isError, false);
    const proxiedData = JSON.parse(proxied.result.content[0].text);
    assert.equal(proxiedData.sessionType, "wayland");
    assert.equal(proxiedData.viaBridge, bridge.url);
  } finally {
    await bridge.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
