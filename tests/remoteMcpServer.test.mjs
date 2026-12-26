import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";
import crypto from "node:crypto";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createRemoteMcpManager } = require("../patches/antigravity/remoteMcpServer.js");

function makeTmpDir(prefix = "remote-mcp-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeAgyAgents(dir) {
  const binPath = path.join(dir, "agy-agents");
  const script = `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
const cmd = args[0];
if (cmd === "list") {
  console.log(JSON.stringify([{ conversationId: "11111111-1111-1111-1111-111111111111", title: "Alpha", state: "idle", args }]));
} else if (cmd === "get") {
  console.log(JSON.stringify({ conversationId: args[1], title: "Alpha", state: "idle", args }));
} else if (cmd === "send") {
  const body = args.includes("--stdin") ? fs.readFileSync(0, "utf8") : "";
  console.log(JSON.stringify({ ok: true, recipient: args[1], message: body, args }));
} else {
  process.stderr.write("unknown cmd\\n");
  process.exit(1);
}
`;
  fs.writeFileSync(binPath, script, { mode: 0o755 });
  return binPath;
}

function setupFixture() {
  const tmp = makeTmpDir();
  const root = path.join(tmp, "src");
  const outside = path.join(tmp, "src-evil");
  const project = path.join(root, "demo-project");
  const stickerDir = path.join(tmp, "stickers");
  const globalRulesDir = path.join(tmp, "global");

  fs.mkdirSync(project, { recursive: true });
  fs.mkdirSync(outside, { recursive: true });
  fs.mkdirSync(stickerDir, { recursive: true });
  fs.mkdirSync(globalRulesDir, { recursive: true });

  fs.writeFileSync(path.join(project, "AGENTS.md"), "# Demo Rules\nRule one.\n", "utf8");
  fs.writeFileSync(path.join(project, "CLAUDE.md"), "# Claude Notes\nNote one.\n", "utf8");
  fs.writeFileSync(path.join(project, "hello.txt"), "line1\nneedle here\nline3\n", "utf8");
  fs.writeFileSync(path.join(outside, "secret.txt"), "TOP_SECRET", "utf8");
  fs.writeFileSync(path.join(globalRulesDir, "claude.md"), "# Global\nGlobal rule.\n", "utf8");

  // Minimal valid GIF header (GIF89a) for sticker 0.
  const gifBytes = Buffer.from("R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7", "base64");
  fs.writeFileSync(path.join(stickerDir, "s0.gif"), gifBytes);
  const manifestPath = path.join(stickerDir, "manifest.json");
  fs.writeFileSync(
    manifestPath,
    JSON.stringify({
      version: 1,
      stickers: {
        "0": { id: 0, emoji: "😂", gif: "s0.gif" },
        "26": { id: 26, emoji: "🥹", gif: "s26.gif" },
      },
    }),
    "utf8"
  );

  // Symlink escaping allowedRoots.
  fs.symlinkSync(path.join(outside, "secret.txt"), path.join(project, "escape-link.txt"));

  const agyAgentsBin = createFakeAgyAgents(tmp);
  const configPath = path.join(tmp, "remote-mcp.json");

  const manager = createRemoteMcpManager({
    configPath,
    stickersManifestPath: manifestPath,
    stickerDirs: [stickerDir],
    agyAgentsBin,
    defaultAllowedRoots: [root],
    globalClaudeMdPath: path.join(globalRulesDir, "claude.md"),
  });

  manager.updateConfig({ port: 0, enabled: true, tunnelMode: "none", allowExec: true, readOnly: false });

  return { tmp, root, outside, project, stickerDir, manifestPath, configPath, gifBytes, manager };
}

async function rpcCall(baseUrl, token, method, params, sessionId) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (sessionId) headers["Mcp-Session-Id"] = sessionId;
  const res = await fetch(`${baseUrl}/mcp`, {
    method: "POST",
    headers,
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  const text = await res.text();
  return {
    status: res.status,
    headers: res.headers,
    json: text ? JSON.parse(text) : null,
  };
}

function parseToolResult(rpcJson) {
  assert.ok(rpcJson && rpcJson.result, "expected JSON-RPC result");
  const first = rpcJson.result.content?.[0]?.text || "";
  return { isError: Boolean(rpcJson.result.isError), text: first, data: tryJson(first) };
}

function tryJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

test("config persistence (0600), state shape, and token rotation", async () => {
  const fx = setupFixture();
  try {
    const mode = fs.statSync(fx.configPath).mode & 0o777;
    if (process.platform !== "win32") assert.equal(mode, 0o600);

    const st = fx.manager.getState();
    assert.equal(st.mcpPath, "/mcp");
    assert.equal(st.hasToken, true);
    assert.equal(st.tunnelMode, "none");
    assert.equal(st.readOnly, false);
    assert.equal(st.allowExec, true);
    assert.ok(st.tokenMasked.includes("..."));

    const full1 = fx.manager.getFullToken();
    assert.equal(full1.token.length, 64);
    assert.ok(full1.mcpUrl.endsWith("/mcp"));
    assert.ok(full1.oauthMetadataUrl.endsWith("/.well-known/oauth-protected-resource"));

    fx.manager.rotateToken();
    const full2 = fx.manager.getFullToken();
    assert.notEqual(full2.token, full1.token);
    if (process.platform !== "win32") assert.equal(fs.statSync(fx.configPath).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("auth fails closed (401), supports Bearer and ?token=, and CORS for chatgpt/gemini", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token } = fx.manager.getFullToken();

    // Unauthenticated POST/GET/DELETE fail closed.
    const unauthPost = await rpcCall(baseUrl, "", "ping", {});
    assert.equal(unauthPost.status, 401);
    assert.ok(String(unauthPost.headers.get("www-authenticate") || "").includes("oauth-protected-resource"));

    const badPost = await rpcCall(baseUrl, "wrong-token", "ping", {});
    assert.equal(badPost.status, 401);

    const unauthGet = await fetch(`${baseUrl}/mcp`);
    assert.equal(unauthGet.status, 401);

    const unauthDel = await fetch(`${baseUrl}/mcp`, { method: "DELETE" });
    assert.equal(unauthDel.status, 401);

    // CORS preflight for chatgpt.com and gemini.google.com.
    for (const origin of ["https://chatgpt.com", "https://gemini.google.com"]) {
      const pre = await fetch(`${baseUrl}/mcp`, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST" },
      });
      assert.equal(pre.status, 204);
      assert.equal(pre.headers.get("access-control-allow-origin"), origin);
    }

    // Valid Bearer auth + initialize + notification + ping + tools/list + DELETE.
    const init = await rpcCall(baseUrl, token, "initialize", {});
    assert.equal(init.status, 200);
    const sid = init.headers.get("mcp-session-id");
    assert.ok(sid);

    const notif = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}`, "Mcp-Session-Id": sid },
      body: JSON.stringify({ jsonrpc: "2.0", method: "notifications/initialized" }),
    });
    assert.equal(notif.status, 202);

    const ping = await rpcCall(baseUrl, token, "ping", {}, sid);
    assert.equal(ping.status, 200);
    assert.deepEqual(ping.json.result, {});

    // Query parameter ?token=.
    const qPing = await fetch(`${baseUrl}/mcp?token=${encodeURIComponent(token)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "ping" }),
    });
    assert.equal(qPing.status, 200);

    const listRes = await rpcCall(baseUrl, token, "tools/list", {}, sid);
    const names = listRes.json.result.tools.map((t) => t.name);
    for (const expected of [
      "get_project_instructions",
      "read_file",
      "write_file",
      "edit_file",
      "list_dir",
      "search_files",
      "run_command",
      "list_threads",
      "inspect_thread",
      "send_thread_message",
      "list_stickers",
      "render_sticker",
    ]) {
      assert.ok(names.includes(expected), `missing tool ${expected}`);
    }

    const del = await fetch(`${baseUrl}/mcp`, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${token}`, "Mcp-Session-Id": sid },
    });
    assert.equal(del.status, 200);
    const delJson = await del.json();
    assert.equal(delJson.closed, true);
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("OAuth 2.1 discovery, dynamic registration, owner approval, and PKCE S256", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token: ownerToken } = fx.manager.getFullToken();

    const pr = await (await fetch(`${baseUrl}/.well-known/oauth-protected-resource`)).json();
    assert.equal(pr.resource, `${baseUrl}/mcp`);

    const asMeta = await (await fetch(`${baseUrl}/.well-known/oauth-authorization-server`)).json();
    assert.equal(asMeta.authorization_endpoint, `${baseUrl}/oauth/authorize`);
    assert.deepEqual(asMeta.code_challenge_methods_supported, ["S256"]);

    // Register client.
    const regRes = await fetch(`${baseUrl}/oauth/register`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        client_name: "ChatGPT Test",
        redirect_uris: ["https://chatgpt.com/callback"],
      }),
    });
    assert.equal(regRes.status, 201);
    const client = await regRes.json();
    assert.ok(client.client_id);

    const verifier = "super-secret-pkce-verifier-string-12345";
    const challenge = crypto.createHash("sha256").update(verifier).digest("base64url");

    // GET authorize renders HTML form.
    const formHtml = await (
      await fetch(
        `${baseUrl}/oauth/authorize?client_id=${encodeURIComponent(client.client_id)}&redirect_uri=${encodeURIComponent("https://chatgpt.com/callback")}&code_challenge=${encodeURIComponent(challenge)}&code_challenge_method=S256&state=xyz`
      )
    ).text();
    assert.ok(formHtml.includes("owner_token"));

    // Wrong owner token rejected (403).
    const denyRes = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        owner_token: "bad-owner-token",
        client_id: client.client_id,
        redirect_uri: "https://chatgpt.com/callback",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "xyz",
      }),
    });
    assert.equal(denyRes.status, 403);

    // Valid owner token issues code.
    const okAuth = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        owner_token: ownerToken,
        client_id: client.client_id,
        redirect_uri: "https://chatgpt.com/callback",
        code_challenge: challenge,
        code_challenge_method: "S256",
        state: "xyz",
      }),
    });
    assert.equal(okAuth.status, 200);
    const { code } = await okAuth.json();
    assert.ok(code);

    // Wrong verifier fails.
    const badTok = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code,
        client_id: client.client_id,
        redirect_uri: "https://chatgpt.com/callback",
        code_verifier: "wrong-verifier",
      }),
    });
    assert.equal(badTok.status, 400);

    // Re-issue code (single-use consumed above) and exchange with valid verifier.
    const okAuth2 = await fetch(`${baseUrl}/oauth/authorize`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        owner_token: ownerToken,
        client_id: client.client_id,
        redirect_uri: "https://chatgpt.com/callback",
        code_challenge: challenge,
        code_challenge_method: "S256",
      }),
    });
    const { code: code2 } = await okAuth2.json();

    const tokRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        grant_type: "authorization_code",
        code: code2,
        client_id: client.client_id,
        redirect_uri: "https://chatgpt.com/callback",
        code_verifier: verifier,
      }),
    });
    assert.equal(tokRes.status, 200);
    const tokens = await tokRes.json();
    assert.ok(tokens.access_token);
    assert.ok(tokens.refresh_token);

    // Use issued OAuth access token against /mcp.
    const mcpRes = await rpcCall(baseUrl, tokens.access_token, "ping", {});
    assert.equal(mcpRes.status, 200);

    // Refresh token rotation.
    const refRes = await fetch(`${baseUrl}/oauth/token`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ grant_type: "refresh_token", refresh_token: tokens.refresh_token }),
    });
    assert.equal(refRes.status, 200);
    const refTokens = await refRes.json();
    assert.ok(refTokens.access_token);
    assert.notEqual(refTokens.access_token, tokens.access_token);

    // Owner token rotation revokes issued OAuth access tokens.
    fx.manager.rotateToken();
    const revoked = await rpcCall(baseUrl, refTokens.access_token, "ping", {});
    assert.equal(revoked.status, 401);
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("once-per-project instructions cache, hint, and hash invalidation", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token } = fx.manager.getFullToken();
    const sid = (await rpcCall(baseUrl, token, "initialize", {})).headers.get("mcp-session-id");

    // First workspace tool returns compact projectInstructionsLoaded hint.
    const r1 = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "read_file", arguments: { path: path.join(fx.project, "hello.txt") } }, sid)).json
    );
    assert.equal(r1.isError, false);
    assert.ok(r1.data.projectInstructionsLoaded);
    assert.equal(r1.data.projectInstructionsLoaded.projectRoot, fx.project);

    // Second workspace tool does not repeat the hint.
    const r2 = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "read_file", arguments: { path: path.join(fx.project, "hello.txt") } }, sid)).json
    );
    assert.equal(r2.data.projectInstructionsLoaded, undefined);

    // First get_project_instructions returns full text.
    const i1 = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "get_project_instructions", arguments: { path: fx.project } }, sid)).json
    );
    assert.equal(i1.data.alreadyLoaded, false);
    assert.ok(i1.data.instructions.includes("Rule one."));
    assert.ok(i1.data.instructions.includes("Note one."));
    assert.ok(i1.data.instructions.includes("Global rule."));
    const hash1 = i1.data.hash;

    // Repeat call with unchanged hash returns alreadyLoaded: true without full text.
    const i2 = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "get_project_instructions", arguments: { path: fx.project } }, sid)).json
    );
    assert.deepEqual(i2.data, { alreadyLoaded: true, projectRoot: fx.project, hash: hash1 });

    // Changing AGENTS.md invalidates hash and resends updated text.
    fs.writeFileSync(path.join(fx.project, "AGENTS.md"), "# Demo Rules\nRule two UPDATED.\n", "utf8");
    const i3 = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "get_project_instructions", arguments: { path: fx.project } }, sid)).json
    );
    assert.equal(i3.data.alreadyLoaded, false);
    assert.notEqual(i3.data.hash, hash1);
    assert.ok(i3.data.instructions.includes("Rule two UPDATED."));
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("path jail rejects traversal, sibling prefix, and symlink escape", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token } = fx.manager.getFullToken();

    const traversal = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "read_file", arguments: { path: "../../etc/passwd" } })).json
    );
    assert.equal(traversal.isError, true);
    assert.ok(traversal.text.includes("allowedRoots"));

    const prefixTrick = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "read_file", arguments: { path: path.join(fx.outside, "secret.txt") } })).json
    );
    assert.equal(prefixTrick.isError, true);
    assert.ok(prefixTrick.text.includes("allowedRoots"));

    const symlinkEsc = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "read_file", arguments: { path: path.join(fx.project, "escape-link.txt") } })).json
    );
    assert.equal(symlinkEsc.isError, true);
    assert.ok(symlinkEsc.text.includes("allowedRoots"));

    // Valid write, edit, list_dir, search_files, and run_command work inside jail.
    const targetFile = path.join(fx.project, "created.txt");
    const wr = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "write_file", arguments: { path: targetFile, content: "alpha beta" } })).json
    );
    assert.equal(wr.isError, false);

    const ed = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "edit_file", arguments: { path: targetFile, target: "beta", replacement: "gamma" } })).json
    );
    assert.equal(ed.isError, false);
    assert.equal(fs.readFileSync(targetFile, "utf8"), "alpha gamma");

    const ls = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "list_dir", arguments: { path: fx.project } })).json
    );
    assert.ok(ls.data.entries.some((e) => e.name === "created.txt"));

    const sr = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "search_files", arguments: { path: fx.project, pattern: "needle" } })).json
    );
    assert.ok(sr.data.matches.length >= 1);

    const cmd = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "run_command", arguments: { command: "echo hi-mcp", cwd: fx.project } })).json
    );
    assert.equal(cmd.isError, false);
    assert.ok(cmd.data.stdout.includes("hi-mcp"));
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("readOnly and allowExec enforcement", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token } = fx.manager.getFullToken();

    fx.manager.updateConfig({ allowExec: false });
    const noExec = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "run_command", arguments: { command: "echo nope" } })).json
    );
    assert.equal(noExec.isError, true);
    assert.ok(noExec.text.includes("allowExec"));

    fx.manager.updateConfig({ readOnly: true, allowExec: true });
    for (const [name, args] of [
      ["write_file", { path: path.join(fx.project, "ro.txt"), content: "x" }],
      ["edit_file", { path: path.join(fx.project, "hello.txt"), target: "line1", replacement: "x" }],
      ["run_command", { command: "echo nope" }],
      ["send_thread_message", { recipient: "alpha", message: "hello" }],
    ]) {
      const res = parseToolResult((await rpcCall(baseUrl, token, "tools/call", { name, arguments: args })).json);
      assert.equal(res.isError, true, `${name} should fail in readOnly mode`);
      assert.ok(res.text.includes("readOnly"));
    }
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("sticker tools and public GIF route validate IDs strictly", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token } = fx.manager.getFullToken();

    const list = parseToolResult((await rpcCall(baseUrl, token, "tools/call", { name: "list_stickers", arguments: {} })).json);
    assert.equal(list.isError, false);
    assert.equal(list.data.count, 2);

    const rendered = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "render_sticker", arguments: { id: 0, caption: "lol" } })).json
    );
    assert.equal(rendered.isError, false);
    assert.ok(rendered.data.markdown.includes(`![sticker](${baseUrl}/stickers/0.gif)`));
    assert.ok(rendered.data.markdown.includes("[sticker:0]"));

    const invalid = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "render_sticker", arguments: { id: 99 } })).json
    );
    assert.equal(invalid.isError, true);

    // Public GIF fetch without Bearer token succeeds.
    const gifRes = await fetch(`${baseUrl}/stickers/0.gif`);
    assert.equal(gifRes.status, 200);
    assert.equal(gifRes.headers.get("content-type"), "image/gif");
    assert.deepEqual(Buffer.from(await gifRes.arrayBuffer()), fx.gifBytes);

    // Out-of-range and traversal paths rejected.
    const outOfRange = await fetch(`${baseUrl}/stickers/27.gif`);
    assert.equal(outOfRange.status, 404);
    const badPath = await fetch(`${baseUrl}/stickers/..%2fsecret.gif`);
    assert.equal(badPath.status, 400);
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});

test("agy-agents thread tools wire through execFile", async () => {
  const fx = setupFixture();
  try {
    const state = await fx.manager.start();
    const baseUrl = state.localUrl;
    const { token } = fx.manager.getFullToken();

    const list = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "list_threads", arguments: { project: "infra", running: true } })).json
    );
    assert.equal(list.isError, false);
    assert.equal(list.data[0].title, "Alpha");
    assert.ok(list.data[0].args.includes("--running"));
    assert.ok(list.data[0].args.includes("infra"));

    const insp = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "inspect_thread", arguments: { target: "Alpha" } })).json
    );
    assert.equal(insp.isError, false);
    assert.equal(insp.data.conversationId, "Alpha");

    const send = parseToolResult(
      (await rpcCall(baseUrl, token, "tools/call", { name: "send_thread_message", arguments: { recipient: "Alpha", message: "ping body", title: "Hi" } })).json
    );
    assert.equal(send.isError, false);
    assert.equal(send.data.ok, true);
    assert.equal(send.data.message, "ping body");
    assert.ok(send.data.args.includes("--stdin"));
  } finally {
    await fx.manager.stop();
    fs.rmSync(fx.tmp, { recursive: true, force: true });
  }
});
