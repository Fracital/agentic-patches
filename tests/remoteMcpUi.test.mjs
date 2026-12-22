import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function makeMockRes() {
  let statusCode = 0;
  let headers = {};
  let body = "";
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = { ...hdrs };
    },
    end(chunk = "") {
      body += chunk ? String(chunk) : "";
    },
    get status() { return statusCode; },
    get headers() { return headers; },
    get rawBody() { return body; },
    json() { return JSON.parse(body || "{}"); },
  };
}

function makeMockManager(overrides = {}) {
  const calls = [];
  const state = {
    running: false,
    port: 39441,
    tunnelMode: "cloudflare",
    tunnelRunning: false,
    tunnelUrl: "",
    customUrl: "",
    maskedToken: "rmcp_...abcd",
    readOnly: false,
    allowShell: false,
    allowedRoots: ["/home/dev/src"],
    activeSessions: 1,
    totalCalls: 4,
    recentCalls: [{ tool: "workspace", ok: true, durationMs: 12, at: "2026-12-22T12:00:00Z" }],
  };
  const mgr = {
    calls,
    async getState() {
      calls.push(["getState"]);
      return { ...state };
    },
    async getFullToken() {
      calls.push(["getFullToken"]);
      return "rmcp_full_secret_token_1234";
    },
    async updateConfig(patch) {
      calls.push(["updateConfig", patch]);
      Object.assign(state, patch);
      return { ok: true, ...state };
    },
    async rotateToken() {
      calls.push(["rotateToken"]);
      state.maskedToken = "rmcp_...wxyz";
      return { ok: true, maskedToken: state.maskedToken };
    },
    async start() {
      calls.push(["start"]);
      state.running = true;
      return { ok: true, running: true, port: state.port };
    },
    async stop() {
      calls.push(["stop"]);
      state.running = false;
      return { ok: true, running: false };
    },
    async startTunnel(mode) {
      calls.push(["startTunnel", mode]);
      state.tunnelMode = mode || state.tunnelMode;
      state.tunnelRunning = true;
      state.tunnelUrl = mode === "custom" ? state.customUrl : "https://demo.trycloudflare.com";
      return { ok: true, tunnelRunning: true, tunnelUrl: state.tunnelUrl };
    },
    async stopTunnel() {
      calls.push(["stopTunnel"]);
      state.tunnelRunning = false;
      state.tunnelUrl = "";
      return { ok: true, tunnelRunning: false };
    },
    ...overrides,
  };
  return mgr;
}

function makeProxyWithManager(remoteMcpManager) {
  const ctx = Object.create(AccountProxyManager.prototype);
  ctx.remoteMcpManager = remoteMcpManager;
  ctx._remoteMcpModule = null;
  return ctx;
}

test("all 8 /_agy/remote-mcp routes delegate to the manager contract", async () => {
  const mgr = makeMockManager();
  const proxy = makeProxyWithManager(mgr);

  // 1. GET /state
  {
    const res = makeMockRes();
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/state", { method: "GET" }, res, null);
    assert.equal(res.status, 200);
    const data = res.json();
    assert.equal(data.ok, true);
    assert.equal(data.port, 39441);
    assert.equal(data.totalCalls, 4);
  }

  // 2. GET /token
  {
    const res = makeMockRes();
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/token", { method: "GET" }, res, null);
    assert.equal(res.status, 200);
    assert.deepEqual(res.json(), { ok: true, token: "rmcp_full_secret_token_1234" });
  }

  // 3. POST /start
  {
    const res = makeMockRes();
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/start", { method: "POST" }, res, null);
    assert.equal(res.status, 200);
    assert.equal(res.json().running, true);
  }

  // 4. POST /config
  {
    const res = makeMockRes();
    const body = Buffer.from(JSON.stringify({ readOnly: true, allowShell: true, allowedRoots: ["/home/dev/src"] }));
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/config", { method: "POST" }, res, body);
    assert.equal(res.status, 200);
    assert.equal(res.json().readOnly, true);
    assert.equal(res.json().allowShell, true);
  }

  // 5. POST /rotate-token
  {
    const res = makeMockRes();
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/rotate-token", { method: "POST" }, res, null);
    assert.equal(res.status, 200);
    assert.equal(res.json().maskedToken, "rmcp_...wxyz");
  }

  // 6. POST /tunnel/start
  {
    const res = makeMockRes();
    const body = Buffer.from(JSON.stringify({ mode: "cloudflare" }));
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/tunnel/start", { method: "POST" }, res, body);
    assert.equal(res.status, 200);
    assert.equal(res.json().tunnelUrl, "https://demo.trycloudflare.com");
  }

  // 7. POST /tunnel/stop
  {
    const res = makeMockRes();
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/tunnel/stop", { method: "POST" }, res, null);
    assert.equal(res.status, 200);
    assert.equal(res.json().tunnelRunning, false);
  }

  // 8. POST /stop
  {
    const res = makeMockRes();
    await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/stop", { method: "POST" }, res, null);
    assert.equal(res.status, 200);
    assert.equal(res.json().running, false);
  }

  assert.deepEqual(
    mgr.calls.map((c) => c[0]),
    ["getState", "getFullToken", "start", "updateConfig", "rotateToken", "startTunnel", "stopTunnel", "stop"]
  );
  assert.equal(mgr.calls[5][1], "cloudflare");
});

test("remote-mcp handler handles OPTIONS, invalid JSON, unknown route, and missing module cleanly", async () => {
  const mgr = makeMockManager();
  const proxy = makeProxyWithManager(mgr);

  const optRes = makeMockRes();
  await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/state", { method: "OPTIONS" }, optRes, null);
  assert.equal(optRes.status, 204);
  assert.equal(optRes.headers["Access-Control-Allow-Origin"], "*");

  const badJsonRes = makeMockRes();
  await proxy.handleRemoteMcpApiRequest(
    "/_agy/remote-mcp/config",
    { method: "POST" },
    badJsonRes,
    Buffer.from("{not-json")
  );
  assert.equal(badJsonRes.status, 400);
  assert.equal(badJsonRes.json().ok, false);

  const unknownRes = makeMockRes();
  await proxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/nope", { method: "GET" }, unknownRes, null);
  assert.equal(unknownRes.status, 404);

  const missingProxy = makeProxyWithManager(null);
  const missingRes = makeMockRes();
  await missingProxy.handleRemoteMcpApiRequest("/_agy/remote-mcp/state", { method: "GET" }, missingRes, null);
  assert.equal(missingRes.status, 503);
  assert.equal(missingRes.json().ok, false);
});

test("accountProxy.js dispatches /_agy/remote-mcp and lazy-requires remoteMcpServer.js", () => {
  const src = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
  assert.match(src, /earlyPath === "\/_agy\/remote-mcp" \|\| earlyPath\.startsWith\("\/_agy\/remote-mcp\/"\)/);
  assert.match(src, /require\("\.\/remoteMcpServer\.js"\)/);
  assert.match(src, /createRemoteMcpManager\(/);
  assert.match(src, /stickersManifestPath/);
  assert.match(src, /stickerDirs/);
  assert.match(src, /agyAgentsBin/);
  assert.match(src, /defaultAllowedRoots/);
});

test("live.js renders Remote MCP settings panel wired to all 8 routes and styled in live.css", () => {
  const requiredRoutes = [
    "/_agy/remote-mcp/state",
    "/_agy/remote-mcp/token",
    "/_agy/remote-mcp/start",
    "/_agy/remote-mcp/stop",
    "/_agy/remote-mcp/config",
    "/_agy/remote-mcp/rotate-token",
    "/_agy/remote-mcp/tunnel/start",
    "/_agy/remote-mcp/tunnel/stop",
  ];
  for (const route of requiredRoutes) {
    assert.ok(LIVE_SRC.includes(route), `live.js missing route ${route}`);
  }

  const requiredStrings = [
    "Remote MCP",
    "Cloudflare Quick Tunnel",
    "Custom HTTPS URL (holyWisp Edge)",
    "Local Only",
    "Connector URL",
    "chatgpt.com",
    "gemini.google.com",
    "Bearer Token",
    "Read-only mode",
    "Allow shell commands",
    "Allowed workspace roots",
    "workspace",
    "get_project_instructions",
    "once-per-project cache",
    "agy-agents",
    "render_sticker",
    "Recent Call Audit Log",
    "data-agy-rmcp-card",
    "data-agy-rmcp-status",
    "data-agy-rmcp-stats",
    "data-agy-rmcp-toggle-btn",
    "data-agy-rmcp-tunnel-mode",
    "data-agy-rmcp-custom-url",
    "data-agy-rmcp-tunnel-btn",
    "data-agy-rmcp-connector-url",
    "data-agy-rmcp-token-input",
    "data-agy-rmcp-token-show",
    "data-agy-rmcp-token-copy",
    "data-agy-rmcp-token-rotate",
    "data-agy-rmcp-readonly",
    "data-agy-rmcp-shell",
    "data-agy-rmcp-roots",
    "data-agy-rmcp-save-roots",
    "data-agy-rmcp-audit",
  ];
  for (const token of requiredStrings) {
    assert.ok(LIVE_SRC.includes(token), `live.js missing UI token: ${token}`);
  }

  const requiredCss = [
    ".agy-rmcp-card",
    ".agy-rmcp-header",
    ".agy-rmcp-status-badge",
    ".agy-rmcp-section",
    ".agy-rmcp-row",
    ".agy-rmcp-tools-grid",
    ".agy-rmcp-audit",
    ".agy-rmcp-feedback",
  ];
  for (const selector of requiredCss) {
    assert.ok(LIVE_CSS.includes(selector), `live.css missing selector: ${selector}`);
  }
});
