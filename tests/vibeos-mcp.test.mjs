import assert from "node:assert/strict";
import crypto from "node:crypto";
import http from "node:http";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { getVibeosConnectorConfig, registerVibeosMcp } from "../patches/vibeos-mcp/index.mjs";
import {
  SESSION_TOOL_DEFINITIONS,
  buildToolDefinitions,
  createHttpServer,
  fetchToolCatalogue,
  handleRpcMessage,
} from "../patches/vibeos-mcp/server.mjs";

/**
 * A stub of the vibeOS session service, so the tests do not need a running
 * vibe-sess. The shapes are the ones the real service returns
 * (rust/crates/vibe-sess/src/routes.rs).
 */
function startStubService() {
  const tools = [
    {
      name: "vm_create",
      description: "Create a headless ephemeral VM.",
      inputSchema: { type: "object", properties: { preset: { type: "string" } } },
    },
    {
      name: "vm_screenshot",
      description: "Screenshot the VM framebuffer.",
      inputSchema: { type: "object", properties: { vm_id: { type: "string" } } },
    },
  ];

  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const auth = String(req.headers.authorization || "");
      if (!auth.startsWith("Bearer ")) {
        res.writeHead(401, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: { status: 401, message: "missing or invalid bearer token" } }));
        return;
      }
      const pathname = String(req.url || "").split("?")[0];
      if (pathname === "/v1/health") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ status: "ok", version: "0.1.0", daemon: { ok: true } }));
        return;
      }
      if (pathname === "/v1/tools") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ tools, count: tools.length, source: "stub mcp tools/list" }));
        return;
      }
      if (pathname.startsWith("/v1/tools/")) {
        const name = pathname.slice("/v1/tools/".length);
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ tool: name, result: { echoed: name } }));
        return;
      }
      if (pathname === "/v1/sessions" && req.method === "GET") {
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ sessions: [], count: 0 }));
        return;
      }
      res.writeHead(404, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: { status: 404, message: "no such route" } }));
    });
  });

  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      resolve({
        port,
        baseUrl: `http://127.0.0.1:${port}/v1`,
        close: () =>
          new Promise((done) => {
            server.closeAllConnections?.();
            server.close(done);
          }),
      });
    });
  });
}

test("vibeos-mcp binds the service catalogue dynamically and registers its config", async () => {
  const stub = await startStubService();
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "vibeos-mcp-home-"));
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const catalogue = await fetchToolCatalogue();
    assert.equal(catalogue.count, 2);
    assert.equal(catalogue.source, "stub mcp tools/list");

    const defs = await buildToolDefinitions();
    const names = defs.map((d) => d.name);
    // Every catalogue tool is offered, with the service's own schema.
    assert.ok(names.includes("vm_create"));
    assert.ok(names.includes("vm_screenshot"));
    const vmCreate = defs.find((d) => d.name === "vm_create");
    assert.equal(vmCreate.inputSchema.properties.preset.type, "string");
    // The session, job and desktop helpers come on top.
    assert.ok(names.includes("vibeos_session_create"));
    assert.ok(names.includes("vibeos_job_submit_and_wait"));
    assert.ok(names.includes("vibeos_health"));
    // Nothing is offered twice.
    assert.equal(new Set(names).size, names.length);

    const reg = registerVibeosMcp({ homeDir: tmpHome });
    assert.equal(reg.serverName, "vibeos-mcp");
    const agyConfig = JSON.parse(
      fs.readFileSync(path.join(tmpHome, ".gemini", "config", "mcp_config.json"), "utf8")
    );
    const entry = agyConfig.mcpServers["vibeos-mcp"];
    assert.ok(entry);
    assert.equal(entry.env.VIBEOS_BASE_URL, "http://127.0.0.1:8798/v1");
    assert.equal(entry.env.VIBEOS_OWNER, "vida");
    assert.ok(entry.args[0].endsWith(path.join("vibeos-mcp", "server.mjs")));
  } finally {
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    fs.rmSync(tmpHome, { recursive: true, force: true });
    await stub.close();
  }
});

test("vibeos-mcp answers initialize, tools/list and tools/call over MCP", async () => {
  const stub = await startStubService();
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const init = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.equal(init.result.serverInfo.name, "vibeos-mcp");
    assert.equal(init.result.protocolVersion, "2024-11-05");

    const list = await handleRpcMessage({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    assert.equal(list.result.tools.length, 2 + SESSION_TOOL_DEFINITIONS.length);
    const listNames = new Set(list.result.tools.map((t) => t.name));
    for (const def of SESSION_TOOL_DEFINITIONS) {
      assert.ok(listNames.has(def.name), `missing exported tool ${def.name}`);
    }

    const call = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "vm_create", arguments: { preset: "msdos" } },
    });
    assert.equal(call.result.isError, false);
    const payload = JSON.parse(call.result.content[0].text);
    assert.equal(payload.tool, "vm_create");

    // A tool the service does not have is an error, not a silent success.
    const missing = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "not_a_tool", arguments: {} },
    });
    assert.equal(missing.result.isError, true);
    assert.match(missing.result.content[0].text, /Unknown tool/);
  } finally {
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});

test("vibeos-mcp HTTP transport serves the manifest, the MCP endpoint and OAuth", async () => {
  const stub = await startStubService();
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const server = createHttpServer({ port: 0, token: "owner-token", upstreams: [] });
    try {
    await server.start();
    const { port } = server.getState();
    const base = `http://127.0.0.1:${port}`;

    const manifest = await (await fetch(`${base}/.well-known/mcp.json`)).json();
    assert.equal(manifest.mcpServers.vibeos.type, "streamable-http");
    assert.ok(manifest.mcpServers.vibeos.url.endsWith("/mcp"));

    // The MCP endpoint fails closed without a token.
    const denied = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(denied.status, 401);

    const init = await (
      await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer owner-token" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }),
      })
    ).json();
    assert.equal(init.result.serverInfo.name, "vibeos-mcp");

    const list = await (
      await fetch(`${base}/mcp`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer owner-token" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
      })
    ).json();
    assert.equal(list.result.tools.length, 2 + SESSION_TOOL_DEFINITIONS.length);
    const httpListNames = new Set(list.result.tools.map((t) => t.name));
    for (const def of SESSION_TOOL_DEFINITIONS) {
      assert.ok(httpListNames.has(def.name), `missing exported tool ${def.name}`);
    }

    // The OAuth discovery routes are there.
    const resource = await (await fetch(`${base}/.well-known/oauth-protected-resource`)).json();
    assert.ok(resource.resource.endsWith("/mcp"));
    const as = await (await fetch(`${base}/.well-known/oauth-authorization-server`)).json();
    assert.ok(as.authorization_endpoint.endsWith("/oauth/authorize"));
    } finally {
      await server.stop();
    }
  } finally {
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});

test("vibeos-mcp completes full ChatGPT OAuth 2.1 PKCE S256 flow and connector config", async () => {
  const stub = await startStubService();
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const publicUrl = "https://vibeos.example.test";
    const connectorCfg = getVibeosConnectorConfig({ publicUrl });
    assert.equal(connectorCfg.publicUrlConfigured, true);
    assert.equal(connectorCfg.mcpUrl, `${publicUrl}/mcp`);
    assert.equal(connectorCfg.connector.mcpServers.vibeos.url, `${publicUrl}/mcp`);

    const server = createHttpServer({ port: 0, token: "owner-token", publicUrl, upstreams: [] });
    try {
    await server.start();
    const { port } = server.getState();
    const base = `http://127.0.0.1:${port}`;

    const manifest = await (await fetch(`${base}/.well-known/mcp.json`)).json();
    assert.equal(manifest.mcpServers.vibeos.url, `${publicUrl}/mcp`);

    const redirectUri = "https://chatgpt.com/connector_platform_oauth_redirect";
    const regRes = await fetch(`${base}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client_name: "ChatGPT", redirect_uris: [redirectUri] }),
    });
    assert.equal(regRes.status, 201);
    const { client_id: clientId } = await regRes.json();
    assert.ok(clientId.startsWith("mcp_"));

    const verifier = "vibeos-pkce-verifier-0123456789abcdef0123456789abcdef";
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");
    const state = "state-xyz";

    const authFormRes = await fetch(
      `${base}/oauth/authorize?client_id=${encodeURIComponent(clientId)}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${encodeURIComponent(state)}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&response_type=code`
    );
    assert.equal(authFormRes.status, 200);
    const html = await authFormRes.text();
    assert.match(html, /name="code_challenge_method" value="S256"/);
    assert.match(html, /id="owner_token" type="password"/);

    const authPostRes = await fetch(`${base}/oauth/authorize`, {
      method: "POST",
      redirect: "manual",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
        response_type: "code",
        scope: "mcp",
        owner_token: "owner-token",
      }),
    });
    assert.equal(authPostRes.status, 302);
    const location = authPostRes.headers.get("location");
    assert.ok(location);
    const callback = new URL(location);
    assert.equal(`${callback.origin}${callback.pathname}`, redirectUri);
    assert.equal(callback.searchParams.get("state"), state);
    const code = callback.searchParams.get("code");
    assert.ok(code);

    const tokRes = await fetch(`${base}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        code_verifier: verifier,
        redirect_uri: redirectUri,
        client_id: clientId,
      }),
    });
    assert.equal(tokRes.status, 200);
    const tokJson = await tokRes.json();
    assert.equal(tokJson.token_type, "Bearer");
    assert.ok(tokJson.access_token);

    const mcpRes = await fetch(`${base}/mcp`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${tokJson.access_token}`,
      },
      body: JSON.stringify({ jsonrpc: "2.0", id: 9, method: "initialize", params: {} }),
    });
    assert.equal(mcpRes.status, 200);
    const mcpJson = await mcpRes.json();
    assert.equal(mcpJson.result.serverInfo.name, "vibeos-mcp");
    } finally {
      await server.stop();
    }
  } finally {
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});

test("vibeos-mcp HTTP gateway federates stdio MCP upstreams and reports dashboard counts", async () => {
  const stub = await startStubService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibeos-fed-test-"));
  const fakeUpstream = path.join(tmpDir, "fake-mcp.mjs");
  fs.writeFileSync(
    fakeUpstream,
    `import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin, terminal: false });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-03-26", capabilities: { tools: {} }, serverInfo: { name: "fake-suite", version: "1.0.0" } } }) + "\\n");
  } else if (msg.method === "tools/list") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "fake_ping", description: "Ping fake suite", inputSchema: { type: "object", properties: {} } }] } }) + "\\n");
  } else if (msg.method === "tools/call") {
    process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: JSON.stringify({ pong: true, echoed: msg.params.name, args: msg.params.arguments }) }], isError: false } }) + "\\n");
  }
});
`,
    "utf8"
  );
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const server = createHttpServer({
      port: 0,
      token: "owner-token",
      upstreams: [
        { name: "fakesuite", command: process.execPath, args: [fakeUpstream] },
        { name: "missing", command: path.join(tmpDir, "does-not-exist"), args: [] },
      ],
    });
    try {
    await server.start();
    const { port } = server.getState();
    const base = `http://127.0.0.1:${port}`;
    const headers = { "Content-Type": "application/json", Authorization: "Bearer owner-token" };

    const list = await (
      await fetch(`${base}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
      })
    ).json();
    assert.ok(list.result.tools.some((t) => t.name === "vm_create"));
    assert.ok(list.result.tools.some((t) => t.name === "vibeos_quick_open"));
    assert.ok(list.result.tools.some((t) => t.name === "fake_ping"));

    const call = await (
      await fetch(`${base}/mcp`, {
        method: "POST",
        headers,
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/call",
          params: { name: "fake_ping", arguments: { hello: "world" } },
        }),
      })
    ).json();
    assert.equal(call.result.isError, false);
    const body = JSON.parse(call.result.content[0].text);
    assert.equal(body.pong, true);
    assert.equal(body.echoed, "fake_ping");
    assert.deepEqual(body.args, { hello: "world" });

    const dash = await (await fetch(`${base}/dashboard?format=json`)).json();
    assert.equal(dash.tools.federated_count, 1);
    const fakeStatus = dash.upstreams.find((u) => u.name === "fakesuite");
    const missingStatus = dash.upstreams.find((u) => u.name === "missing");
    assert.equal(fakeStatus.ok, true);
    assert.equal(fakeStatus.tool_count, 1);
    assert.equal(missingStatus.ok, false);
    assert.match(missingStatus.error, /missing/);
    } finally {
      await server.stop();
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});

test("vibeos-mcp computer-free dev tools work and refuse secret files", async () => {
  const stub = await startStubService();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "vibeos-dev-tools-"));
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const testFile = path.join(tmpDir, "sample.txt");
    const writeRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: { name: "vibeos_fs_write", arguments: { path: testFile, content: "alpha\nbeta\ngamma\n" } },
    });
    assert.equal(writeRes.result.isError, false);

    const readRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: { name: "vibeos_fs_read", arguments: { path: testFile, start_line: 2, end_line: 2 } },
    });
    assert.equal(readRes.result.isError, false);
    const readJson = JSON.parse(readRes.result.content[0].text);
    assert.equal(readJson.content, "2: beta");

    const editRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "vibeos_fs_edit", arguments: { path: testFile, target: "beta", replacement: "DELTA" } },
    });
    assert.equal(editRes.result.isError, false);

    const searchRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "vibeos_fs_search", arguments: { query: "DELTA", path: tmpDir } },
    });
    assert.equal(searchRes.result.isError, false);
    const searchJson = JSON.parse(searchRes.result.content[0].text);
    assert.match(searchJson.stdout, /DELTA/);

    const bashRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "vibeos_bash", arguments: { command: "echo hi-from-vibeos", cwd: tmpDir } },
    });
    assert.equal(bashRes.result.isError, false);
    const bashJson = JSON.parse(bashRes.result.content[0].text);
    assert.equal(bashJson.ok, true);
    assert.match(bashJson.stdout, /hi-from-vibeos/);

    // Secret refusal on read and write.
    const secretFile = path.join(tmpDir, "my-secret.env");
    const secretWrite = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "vibeos_fs_write", arguments: { path: secretFile, content: "nope" } },
    });
    assert.equal(secretWrite.result.isError, true);
    assert.match(secretWrite.result.content[0].text, /refused access to secret file/);

    const tokenRead = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "vibeos_fs_read", arguments: { path: path.join(tmpDir, "token.txt") } },
    });
    assert.equal(tokenRead.result.isError, true);
    assert.match(tokenRead.result.content[0].text, /refused access to secret file/);

    // Git read-only check.
    const gitRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 8,
      method: "tools/call",
      params: { name: "vibeos_git", arguments: { repo_path: "/home/dev/src/agentic-patches", action: "branch", args: ["--show-current"] } },
    });
    assert.equal(gitRes.result.isError, false);
    const gitJson = JSON.parse(gitRes.result.content[0].text);
    assert.equal(gitJson.ok, true);

    // Estrogen version check (never invokes npm).
    const estRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 9,
      method: "tools/call",
      params: { name: "vibeos_estrogen", arguments: { action: "version" } },
    });
    assert.equal(estRes.result.isError, false);
    const estJson = JSON.parse(estRes.result.content[0].text);
    assert.equal(estJson.ok, true);
    assert.match(estJson.stdout, /estrogen/i);

    // CI firehose status check.
    const fhRes = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 10,
      method: "tools/call",
      params: { name: "vibeos_ci_firehose", arguments: { action: "status" } },
    });
    assert.equal(fhRes.result.isError, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});

test("vibeos-mcp supports concurrent per-project routing and initialize instructions", async () => {
  const stub = await startStubService();
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const init = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} });
    assert.match(init.result.instructions || "", /vida/);
    assert.match(init.result.instructions || "", /project/);

    const [vibeRes, hwRes] = await Promise.all([
      handleRpcMessage({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: { name: "vibeos_bash", arguments: { project: "vibeos", command: "pwd" } },
      }),
      handleRpcMessage({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "vibeos_bash", arguments: { project: "agentic-patches", command: "pwd" } },
      }),
    ]);
    assert.equal(vibeRes.result.isError, false);
    assert.equal(hwRes.result.isError, false);
    assert.equal(JSON.parse(vibeRes.result.content[0].text).stdout.trim(), "/home/dev/src/vibeos");
    assert.equal(JSON.parse(hwRes.result.content[0].text).stdout.trim(), "/home/dev/src/agentic-patches");

    const relRead = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "vibeos_fs_read",
        arguments: { project: "agentic-patches", path: "patches/vibeos-mcp/connector.json", start_line: 1, end_line: 3 },
      },
    });
    assert.equal(relRead.result.isError, false);
    assert.match(JSON.parse(relRead.result.content[0].text).content, /mcpServers/);

    const projGit = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "vibeos_git", arguments: { project: "agentic-patches", action: "branch", args: ["--show-current"] } },
    });
    assert.equal(projGit.result.isError, false);
    assert.equal(JSON.parse(projGit.result.content[0].text).ok, true);
  } finally {
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});

test("vibeos-mcp git commit signs via SSH, blocks AI attribution, and blocks github2 push", async () => {
  const stub = await startStubService();
  const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), "vibeos-git-sign-"));
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "vibeos-git-home-"));
  const previousHome = process.env.HOME;
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.HOME = tmpHome;
    fs.mkdirSync(path.join(tmpHome, ".ssh"), { recursive: true });
    execFileSync("ssh-keygen", ["-q", "-t", "ed25519", "-N", "", "-f", path.join(tmpHome, ".ssh", "id_projects_rsa")]);
    const publicKey = fs.readFileSync(path.join(tmpHome, ".ssh", "id_projects_rsa.pub"), "utf8").trim().split(/\s+/).slice(0, 2).join(" ");
    const allowedSignersPath = path.join(tmpHome, ".ssh", "allowed_signers");
    fs.writeFileSync(allowedSignersPath, `test@example.com ${publicKey}\n`);
    fs.writeFileSync(path.join(tmpHome, ".gitconfig"), `[gpg "ssh"]\n\tallowedSignersFile = ${allowedSignersPath}\n`);
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    await handleRpcMessage({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "vibeos_bash",
        arguments: {
          cwd: tmpRepo,
          command: "git init -b main && git config user.name 'Test User' && git config user.email test@example.com && git remote add origin git@github2:e9x/test.git && echo hi > a.txt",
        },
      },
    });

    const badMsg = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/call",
      params: {
        name: "vibeos_git_commit",
        arguments: { repo_path: tmpRepo, message: "test\n\nCo-Authored-By: Bot <bot@example.com>", files: ["a.txt"] },
      },
    });
    assert.equal(badMsg.result.isError, true);
    assert.match(badMsg.result.content[0].text, /AI attribution/);

    const goodCommit = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "vibeos_git_commit",
        arguments: { repo_path: tmpRepo, message: "test signed commit", files: ["a.txt"] },
      },
    });
    assert.equal(goodCommit.result.isError, false);
    const commitJson = JSON.parse(goodCommit.result.content[0].text);
    assert.equal(commitJson.ok, true);
    assert.equal(commitJson.signed, true);
    assert.ok(commitJson.sha);
    assert.match(commitJson.signature || "", /^[GU]$/);

    const badPush = await handleRpcMessage({
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: {
        name: "vibeos_git_push",
        arguments: { repo_path: tmpRepo, remote: "origin", dry_run: true },
      },
    });
    assert.equal(badPush.result.isError, true);
    assert.match(badPush.result.content[0].text, /non-e9x remote/);
  } finally {
    fs.rmSync(tmpRepo, { recursive: true, force: true });
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    if (previousHome === undefined) delete process.env.HOME;
    else process.env.HOME = previousHome;
    fs.rmSync(tmpHome, { recursive: true, force: true });
    await stub.close();
  }
});

test("vibeos_batch runs sequential, parallel, rejects nested, and calls federated tools", async () => {
  const stub = await startStubService();
  const previousBase = process.env.VIBEOS_BASE_URL;
  const previousToken = process.env.VIBEOS_TOKEN;
  try {
    process.env.VIBEOS_BASE_URL = stub.baseUrl;
    process.env.VIBEOS_TOKEN = "test-token";

    const fedCalls = [];
    const federation = {
      hasTool: (name) => name === "fed_echo",
      listAllTools: async () => ({ tools: [{ name: "fed_echo", description: "echo", inputSchema: { type: "object" } }] }),
      callTool: async (name, args) => {
        fedCalls.push({ name, args });
        return { content: [{ type: "text", text: JSON.stringify({ echoed: args }) }], isError: false };
      },
    };

    const defs = await buildToolDefinitions();
    assert.ok(defs.some((d) => d.name === "vibeos_batch"));

    // Sequential with project inheritance and stop_on_error: true
    const seqResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 10,
        method: "tools/call",
        params: {
          name: "vibeos_batch",
          arguments: {
            mode: "sequential",
            project: "holywisp",
            stop_on_error: true,
            calls: [
              { id: "c1", tool: "fed_echo", arguments: { step: 1 } },
              { id: "c2", tool: "vibeos_batch", arguments: { calls: [] } },
              { id: "c3", tool: "fed_echo", arguments: { step: 3 } },
            ],
          },
        },
      },
      { federation }
    );
    assert.equal(seqResp.result.isError, false);
    const seq = JSON.parse(seqResp.result.content[0].text);
    assert.equal(seq.ok, false);
    assert.equal(seq.total, 3);
    assert.equal(seq.completed, 2);
    assert.equal(seq.succeeded, 1);
    assert.equal(seq.failed, 1);
    assert.equal(seq.stopped_early, true);
    assert.equal(fedCalls.length, 1);
    assert.equal(fedCalls[0].args.project, "holywisp");
    assert.match(seq.results[1].text, /nested vibeos_batch/);

    // Parallel with stop_on_error: false runs all items and preserves order
    const parResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 11,
        method: "tools/call",
        params: {
          name: "vibeos_batch",
          arguments: {
            mode: "parallel",
            concurrency: 2,
            stop_on_error: false,
            calls: [
              { id: "p0", tool: "fed_echo", arguments: { i: 0 } },
              { id: "p1", tool: "vibeos_batch", arguments: { calls: [] } },
              { id: "p2", tool: "fed_echo", arguments: { i: 2 } },
            ],
          },
        },
      },
      { federation }
    );
    assert.equal(parResp.result.isError, false);
    const par = JSON.parse(parResp.result.content[0].text);
    assert.equal(par.ok, false);
    assert.equal(par.completed, 3);
    assert.equal(par.succeeded, 2);
    assert.equal(par.failed, 1);
    assert.equal(par.stopped_early, false);
    assert.deepEqual(
      par.results.map((r) => r.id),
      ["p0", "p1", "p2"]
    );
  } finally {
    if (previousBase === undefined) delete process.env.VIBEOS_BASE_URL;
    else process.env.VIBEOS_BASE_URL = previousBase;
    if (previousToken === undefined) delete process.env.VIBEOS_TOKEN;
    else process.env.VIBEOS_TOKEN = previousToken;
    await stub.close();
  }
});
