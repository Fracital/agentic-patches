import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import {
  STOMP_TOOLS,
  StompBrowserPool,
  findBrowserBinary,
  handleRpcMessage,
} from "../patches/stomp-mcp/server.mjs";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let count = 0;
  let idx = 0;
  while ((idx = haystack.indexOf(needle, idx)) !== -1) {
    count++;
    idx += needle.length;
  }
  return count;
}

test("KALI_BROWSER_ADDENDUM is appended once to every Kali persona and absent from non-Kali personas", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "kali-browser-personas-"));
  try {
    const baseSystem = "Base Kali persona instructions.";
    for (const id of ["kali-epsilon", "kali-gamma", "kali-beta"]) {
      fs.writeFileSync(
        path.join(tmpDir, `${id}.json`),
        JSON.stringify({
          id,
          name: id,
          base_model: "MiniMax-M4",
          provider: "minimax",
          system: baseSystem,
          tool_use: true,
        }),
        "utf8"
      );
    }
    fs.writeFileSync(
      path.join(tmpDir, "gemini-helper.json"),
      JSON.stringify({
        id: "gemini-helper",
        name: "Gemini Helper",
        base_model: "gemini-2.5-pro",
        provider: "gemini",
        system: "Standard Gemini helper prompt.",
        tool_use: true,
      }),
      "utf8"
    );
    fs.writeFileSync(
      path.join(tmpDir, "custom-coder.json"),
      JSON.stringify({
        id: "custom-coder",
        name: "Custom Coder",
        base_model: "claude-sonnet",
        provider: "claude",
        system: "Standard coding prompt.",
        tool_use: true,
      }),
      "utf8"
    );

    const personas = personaMod.loadPersonas([tmpDir]);
    const byId = new Map(personas.map((p) => [p.id, p]));

    for (const id of ["kali-epsilon", "kali-gamma", "kali-beta", "kali-helium"]) {
      const p = byId.get(id);
      assert.ok(p, `expected persona ${id} to be loaded`);
      assert.equal(
        countOccurrences(p.system, personaMod.KALI_BROWSER_ADDENDUM_MARKER),
        1,
        `${id} must contain KALI_BROWSER_ADDENDUM exactly once`
      );
      for (const expectedToken of [
        "stomp_open",
        "stomp_navigate",
        "stomp_click",
        "stomp_type",
        "stomp_key",
        "stomp_eval",
        "stomp_dom_snapshot",
        "stomp_screenshot",
        "stomp_network_log",
        "stomp_console_logs",
        "stomp_settings",
        "stomp_wait_idle",
        "stomp_wait_screen_change",
        "stomp_list_sessions",
        "stomp_close",
        "stomp_account_login",
        "desktop_click",
        "firefox_navigate",
        "never solve or bypass a challenge",
      ]) {
        assert.ok(p.system.includes(expectedToken), `${id} system prompt missing ${expectedToken}`);
      }
    }

    const neon = byId.get("kali-neon");
    assert.ok(neon, "expected kali-neon to be loaded");
    assert.equal(
      countOccurrences(neon.system, personaMod.KALI_BROWSER_ADDENDUM_MARKER),
      0,
      "kali-neon must not include KALI_BROWSER_ADDENDUM because its direct tools are disabled"
    );

    for (const nonKaliId of ["gemini-helper", "custom-coder"]) {
      const p = byId.get(nonKaliId);
      assert.ok(p, `expected non-Kali persona ${nonKaliId} to be loaded`);
      assert.equal(
        countOccurrences(p.system, personaMod.KALI_BROWSER_ADDENDUM_MARKER),
        0,
        `${nonKaliId} must not include KALI_BROWSER_ADDENDUM`
      );
    }

    const once = personaMod.appendKaliBrowserAddendum("Hello");
    const twice = personaMod.appendKaliBrowserAddendum(once);
    assert.equal(twice, once, "appendKaliBrowserAddendum must be idempotent");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("stomp-mcp advertises stomp_account_login and stomp_open persistent/CDP options", () => {
  const openTool = STOMP_TOOLS.find((t) => t.name === "stomp_open");
  assert.ok(openTool, "stomp_open tool must exist");
  for (const prop of ["cdpEndpoint", "userDataDir", "headful"]) {
    assert.ok(openTool.inputSchema.properties[prop], `stomp_open missing property ${prop}`);
  }

  const loginTool = STOMP_TOOLS.find((t) => t.name === "stomp_account_login");
  assert.ok(loginTool, "stomp_account_login tool must exist");
  assert.deepEqual(loginTool.inputSchema.required, ["provider"]);
  assert.deepEqual(loginTool.inputSchema.properties.provider.enum, ["google", "chatgpt", "opencode"]);
  for (const prop of ["provider", "cdpEndpoint", "userDataDir", "headful", "timeoutMs", "sessionId"]) {
    assert.ok(loginTool.inputSchema.properties[prop], `stomp_account_login missing property ${prop}`);
  }
});

test("stomp_account_login completes local mock Google OAuth redirect, detects challenge gates, and rejects manual-only providers", async (t) => {
  const browserBin = findBrowserBinary();
  if (!browserBin) {
    t.skip("No headless Chromium/Brave binary installed on this host");
    return;
  }

  const sessions = new Map();
  let mode = "redirect";
  let seq = 1;

  const readJsonBody = (req) =>
    new Promise((resolve) => {
      let buf = "";
      req.on("data", (chunk) => {
        buf += chunk;
      });
      req.on("end", () => {
        try {
          resolve(buf ? JSON.parse(buf) : {});
        } catch {
          resolve({});
        }
      });
    });

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, `http://${req.headers.host}`);
    if (req.method === "POST" && url.pathname === "/_agy/providers/google/accounts/login-start") {
      const id = `sess-${seq++}`;
      const state = `state-${id}`;
      sessions.set(state, { sessionId: id, state, status: "pending", email: "", profileName: "", error: "" });
      const authPath = mode === "challenge" ? `/mock-challenge?state=${state}` : `/mock-auth?state=${state}`;
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          sessionId: id,
          state,
          authUrl: `${url.origin}${authPath}`,
          redirectUri: `${url.origin}/oauth2callback`,
        })
      );
      return;
    }

    if (req.method === "GET" && url.pathname === "/mock-auth") {
      const state = url.searchParams.get("state") || "";
      res.writeHead(302, { Location: `/oauth2callback?code=mock-code-42&state=${encodeURIComponent(state)}` });
      res.end();
      return;
    }

    if (req.method === "GET" && url.pathname === "/oauth2callback") {
      const state = url.searchParams.get("state") || "";
      const code = url.searchParams.get("code") || "";
      const s = sessions.get(state);
      if (s && code) {
        s.status = "complete";
        s.email = "vida@example.test";
        s.profileName = "Vida Mainframe";
      }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end("<!doctype html><html><head><title>Signed In</title></head><body>OK</body></html>");
      return;
    }

    if (req.method === "GET" && url.pathname === "/mock-challenge") {
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      res.end(
        '<!doctype html><html><head><title>Security Check</title></head><body><div class="g-recaptcha"></div><p>Please verify you are human.</p></body></html>'
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/_agy/providers/google/accounts/login-poll") {
      const body = await readJsonBody(req);
      const s = sessions.get(String(body.state || ""));
      if (!s) {
        res.writeHead(404, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ ok: false, error: "not found" }));
        return;
      }
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          status: s.status,
          email: s.email,
          profileName: s.profileName,
          error: s.error,
        })
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/_agy/providers/opencode/accounts/login-start") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "manual_key",
          mode: "manual_key",
          authUrl: "https://opencode.ai/auth",
          instructions: "Sign in at opencode.ai/auth and paste your API key.",
        })
      );
      return;
    }

    if (req.method === "POST" && url.pathname === "/_agy/providers/chatgpt/accounts/login-start") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          status: "pending",
          authUrl: "https://chatgpt.com/",
          message: "Sign in to ChatGPT in the browser window, then paste your session or click Sync.",
        })
      );
      return;
    }

    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end("<!doctype html><html><head><title>Home</title></head><body>Ready</body></html>");
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;
  const tmpShots = fs.mkdtempSync(path.join(os.tmpdir(), "stomp-login-shots-"));
  const persistentProfile = fs.mkdtempSync(path.join(os.tmpdir(), "stomp-login-profile-"));
  const pool = new StompBrowserPool({ screenshotDir: tmpShots, accountProxyBase: baseUrl });
  const attachedPool = new StompBrowserPool({ screenshotDir: tmpShots, accountProxyBase: baseUrl });

  try {
    // 1. Successful Google OAuth redirect capture via mock server
    mode = "redirect";
    const googleResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: "stomp_account_login",
          arguments: { provider: "google", timeoutMs: 15000, userDataDir: persistentProfile },
        },
      },
      pool
    );
    assert.equal(googleResp.result.isError, false);
    const googleData = JSON.parse(googleResp.result.content[0].text);
    assert.equal(googleData.ok, true);
    assert.equal(googleData.status, "complete");
    assert.equal(googleData.email, "vida@example.test");
    assert.equal(googleData.profileName, "Vida Mainframe");

    // 2. Challenge gate detection stops without bypassing
    mode = "challenge";
    const challengeResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 2,
        method: "tools/call",
        params: {
          name: "stomp_account_login",
          arguments: { provider: "google", timeoutMs: 15000, sessionId: "challenge-tab" },
        },
      },
      pool
    );
    assert.equal(challengeResp.result.isError, false);
    const challengeData = JSON.parse(challengeResp.result.content[0].text);
    assert.equal(challengeData.ok, false);
    assert.equal(challengeData.status, "challenge");
    assert.equal(challengeData.challenge.kind, "captcha");
    assert.ok(challengeData.challenge.url.includes("/mock-challenge"));

    // 3. OpenCode and ChatGPT return clear errors instead of faking success
    const ocResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "stomp_account_login", arguments: { provider: "opencode" } },
      },
      pool
    );
    const ocData = JSON.parse(ocResp.result.content[0].text);
    assert.equal(ocData.ok, false);
    assert.ok(ocData.error.length > 0);

    const cgResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "stomp_account_login", arguments: { provider: "chatgpt" } },
      },
      pool
    );
    const cgData = JSON.parse(cgResp.result.content[0].text);
    assert.equal(cgData.ok, false);
    assert.ok(cgData.error.length > 0);

    // 4. Attach to an already running browser via cdpEndpoint and shut down without killing it
    const defaultHandle = pool.browserHandles.get("default");
    assert.ok(defaultHandle?.wsOrigin, "default browser handle should be running");
    const cdpHttpEndpoint = defaultHandle.wsOrigin.replace(/^ws:/i, "http:");
    const attachedOpen = await attachedPool.open({
      id: "attached-tab",
      url: baseUrl,
      cdpEndpoint: cdpHttpEndpoint,
    });
    assert.equal(attachedOpen.attached, true);
    assert.equal(attachedOpen.title, "Home");
    await attachedPool.shutdown();
    assert.equal(defaultHandle.child.exitCode, null, "shutting down an attached pool must not kill the host browser");
  } finally {
    await attachedPool.shutdown();
    await pool.shutdown();
    server.close();
    assert.ok(fs.existsSync(persistentProfile), "persistent userDataDir must not be deleted on shutdown");
    fs.rmSync(persistentProfile, { recursive: true, force: true });
    fs.rmSync(tmpShots, { recursive: true, force: true });
  }
});
