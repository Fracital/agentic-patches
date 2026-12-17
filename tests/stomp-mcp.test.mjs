import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { registerStompMcp } from "../patches/stomp-mcp/index.mjs";
import {
  STOMP_TOOLS,
  StompBrowserPool,
  findBrowserBinary,
  handleRpcMessage,
  parseKeyChord,
  parsePngDimensions,
  resolveTargetUrl,
} from "../patches/stomp-mcp/server.mjs";

test("stomp-mcp helpers and MCP config registration", async () => {
  assert.equal(resolveTargetUrl("https://wisp.baby/", false), "https://wisp.baby/");
  assert.equal(
    resolveTargetUrl("https://wisp.baby/", true, "https://stomp.fracit.al/"),
    "https://stomp.fracit.al/?url=https%3A%2F%2Fwisp.baby%2F"
  );
  assert.equal(
    resolveTargetUrl("https://stomp.fracit.al/?url=abc", true, "https://stomp.fracit.al/"),
    "https://stomp.fracit.al/?url=abc"
  );

  const chord = parseKeyChord("Control+k");
  assert.equal(chord.modifiers, 2);
  assert.equal(chord.key, "k");
  assert.equal(chord.code, "KeyK");
  assert.equal(chord.text, "");

  const enter = parseKeyChord("Enter");
  assert.equal(enter.modifiers, 0);
  assert.equal(enter.key, "Enter");
  assert.equal(enter.windowsVirtualKeyCode, 13);

  const fakePng = Buffer.alloc(24);
  fakePng[0] = 0x89;
  fakePng[1] = 0x50;
  fakePng[2] = 0x4e;
  fakePng[3] = 0x47;
  fakePng.writeUInt32BE(1280, 16);
  fakePng.writeUInt32BE(800, 20);
  assert.deepEqual(parsePngDimensions(fakePng), { width: 1280, height: 800 });

  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "stomp-mcp-reg-"));
  try {
    const agyCfg = path.join(tmpHome, ".gemini", "config", "mcp_config.json");
    fs.mkdirSync(path.dirname(agyCfg), { recursive: true });
    fs.writeFileSync(agyCfg, JSON.stringify({ mcpServers: { vibebox: { command: "/usr/local/bin/vibebox" } } }));

    const r1 = registerStompMcp({ homeDir: tmpHome, scriptPath: "/opt/stomp-mcp/server.mjs", nodeBin: "/usr/bin/node" });
    assert.equal(r1.results[0].updated, true);
    const parsed = JSON.parse(fs.readFileSync(agyCfg, "utf8"));
    assert.ok(parsed.mcpServers.vibebox);
    assert.deepEqual(parsed.mcpServers["stomp-mcp"], {
      command: "/usr/bin/node",
      args: ["/opt/stomp-mcp/server.mjs"],
    });

    const r2 = registerStompMcp({ homeDir: tmpHome, scriptPath: "/opt/stomp-mcp/server.mjs", nodeBin: "/usr/bin/node" });
    assert.equal(r2.results[0].updated, false);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("stomp-mcp JSON-RPC lifecycle and live headless browser tools", async (t) => {
  const browserBin = findBrowserBinary();
  if (!browserBin) {
    t.skip("No headless Chromium/Brave binary installed on this host");
    return;
  }

  const server = http.createServer((req, res) => {
    if (req.url === "/api/status") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, engine: "holywisp-c11", page_bundle: true, pb_gen: 7, uptime: 42, requests: 9 }));
      return;
    }
    if (req.url === "/missing") {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(`<!doctype html>
      <html>
        <head><title>Stomp Test App</title></head>
        <body>
          <h1>Stomp Test Heading</h1>
          <input id="q" type="text" placeholder="Type here" />
          <button id="go">Submit</button>
          <div id="out">initial</div>
          <div id="shadow-host"></div>
          <script>
            console.log("app boot ok");
            console.error("[vdomWorker] synthetic guest error");
            fetch("/missing").catch(() => {});
            const host = document.getElementById("shadow-host");
            const sr = host.attachShadow({ mode: "open" });
            sr.innerHTML = "<iframe id='guest-frame' src='about:blank'></iframe>";
            window.__pmActiveShadow = {
              url: "https://example.test/guest",
              isLoading: false,
              viewport: { rootEl: host },
              eval: async (code) => ({ evaluated: code, answer: 42 })
            };
            document.getElementById("go").addEventListener("click", () => {
              document.getElementById("out").textContent = "typed:" + document.getElementById("q").value;
              document.body.style.background = "#112233";
            });
          </script>
        </body>
      </html>`);
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpShots = fs.mkdtempSync(path.join(os.tmpdir(), "stomp-mcp-shots-"));
  const pool = new StompBrowserPool({ screenshotDir: tmpShots });

  try {
    const init = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, pool);
    assert.equal(init.result.serverInfo.name, "stomp-mcp");

    const list = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list", params: {} }, pool);
    assert.equal(list.result.tools.length, STOMP_TOOLS.length);
    const names = list.result.tools.map((x) => x.name);
    for (const expected of [
      "stomp_open",
      "stomp_navigate",
      "stomp_screenshot",
      "stomp_dom_snapshot",
      "stomp_click",
      "stomp_type",
      "stomp_key",
      "stomp_eval",
      "stomp_console_logs",
      "stomp_network_log",
      "stomp_perf_probe",
      "stomp_wait_idle",
      "stomp_wait_screen_change",
      "stomp_list_sessions",
      "stomp_close",
      "stomp_shadow_inspect",
      "stomp_shadow_eval",
      "stomp_edge_status",
    ]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }

    const openResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "stomp_open", arguments: { id: "demo", url: baseUrl } } },
      pool
    );
    assert.equal(openResp.result.isError, false);
    const openData = JSON.parse(openResp.result.content[0].text);
    assert.equal(openData.title, "Stomp Test App");

    const idleResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "stomp_wait_idle", arguments: { id: "demo", idleMs: 150 } } },
      pool
    );
    assert.equal(JSON.parse(idleResp.result.content[0].text).idle, true);

    const shotResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "stomp_screenshot", arguments: { id: "demo" } } },
      pool
    );
    const shotMeta = JSON.parse(shotResp.result.content[0].text);
    assert.equal(shotMeta.width, 1280);
    assert.equal(shotMeta.height, 800);
    assert.ok(fs.existsSync(shotMeta.path));
    assert.equal(shotResp.result.content[1].type, "image");
    assert.equal(shotResp.result.content[1].mimeType, "image/png");

    const domResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 6, method: "tools/call", params: { name: "stomp_dom_snapshot", arguments: { id: "demo" } } },
      pool
    );
    const domData = JSON.parse(domResp.result.content[0].text);
    assert.equal(domData.headings[0].text, "Stomp Test Heading");
    assert.ok(domData.interactiveCount >= 2);

    await handleRpcMessage(
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "stomp_type", arguments: { id: "demo", selector: "#q", text: "hello" } } },
      pool
    );
    await handleRpcMessage(
      { jsonrpc: "2.0", id: 8, method: "tools/call", params: { name: "stomp_click", arguments: { id: "demo", selector: "#go" } } },
      pool
    );
    const evalResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 9, method: "tools/call", params: { name: "stomp_eval", arguments: { id: "demo", expression: "document.getElementById('out').textContent" } } },
      pool
    );
    assert.equal(JSON.parse(evalResp.result.content[0].text).value, "typed:hello");

    const logsResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "stomp_console_logs", arguments: { id: "demo", onlyVdomWorker: true } } },
      pool
    );
    const logsData = JSON.parse(logsResp.result.content[0].text);
    assert.equal(logsData.vdomWorkerErrors, 1);
    assert.equal(logsData.entries[0].vdomWorker, true);

    const netErrResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "stomp_network_log", arguments: { id: "demo", onlyErrors: true } } },
      pool
    );
    const netErrData = JSON.parse(netErrResp.result.content[0].text);
    assert.ok(netErrData.entries.some((e) => e.url.endsWith("/missing") && e.status === 404));

    const perfResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 12, method: "tools/call", params: { name: "stomp_perf_probe", arguments: { id: "demo", sampleMs: 200 } } },
      pool
    );
    const perfData = JSON.parse(perfResp.result.content[0].text);
    assert.ok(perfData.domNodeCount > 0);
    assert.ok(perfData.fps > 0);

    const shadowInsp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 13, method: "tools/call", params: { name: "stomp_shadow_inspect", arguments: { id: "demo" } } },
      pool
    );
    const shadowData = JSON.parse(shadowInsp.result.content[0].text);
    assert.equal(shadowData.found, true);
    assert.equal(shadowData.url, "https://example.test/guest");
    assert.equal(shadowData.iframeCount, 1);

    const shadowEv = await handleRpcMessage(
      { jsonrpc: "2.0", id: 14, method: "tools/call", params: { name: "stomp_shadow_eval", arguments: { id: "demo", expression: "1+1" } } },
      pool
    );
    assert.deepEqual(JSON.parse(shadowEv.result.content[0].text).value, { evaluated: "1+1", answer: 42 });

    const edgeResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 15, method: "tools/call", params: { name: "stomp_edge_status", arguments: { baseUrl } } },
      pool
    );
    const edgeData = JSON.parse(edgeResp.result.content[0].text);
    assert.equal(edgeData.status, 200);
    assert.equal(edgeData.engine, "holywisp-c11");
    assert.equal(edgeData.page_bundle, true);
    assert.equal(edgeData.pb_gen, 7);

    const closeResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 16, method: "tools/call", params: { name: "stomp_close", arguments: { id: "demo" } } },
      pool
    );
    assert.deepEqual(JSON.parse(closeResp.result.content[0].text), { closed: ["demo"], remaining: 0 });
  } finally {
    await pool.shutdown();
    server.close();
    fs.rmSync(tmpShots, { recursive: true, force: true });
  }
});
