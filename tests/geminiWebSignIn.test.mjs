import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

const LIVE_JS_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/live.js");
const LIVE_CSS_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/live.css");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-geminiweb-signin-"));
}

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...headers };
      this.headersSent = true;
    },
    write(chunk) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
    },
    end(chunk) {
      if (chunk !== undefined) this.write(chunk);
      this.writableEnded = true;
    },
    getText() {
      return Buffer.concat(chunks).toString("utf8");
    },
    getJson() {
      return JSON.parse(this.getText());
    },
  };
}

test("parseVariantId and getProviderModelLimits support geminiweb backend", () => {
  assert.deepEqual(personaMod.parseVariantId("raw@geminiweb:gemini-2.5-pro"), {
    personaId: "raw",
    backend: "geminiweb",
    modelId: "gemini-2.5-pro",
  });
  assert.deepEqual(personaMod.parseVariantId("persona:kali@geminiweb:gemini-2.5-flash"), {
    personaId: "kali",
    backend: "geminiweb",
    modelId: "gemini-2.5-flash",
  });
  assert.deepEqual(personaMod.getProviderModelLimits("geminiweb:gemini-2.5-pro", { backend: "geminiweb" }), {
    contextWindow: 1048576,
    maxOutput: 65536,
  });
  assert.deepEqual(personaMod.getProviderModelLimits("gemini-2.0-flash", { backend: "geminiweb" }), {
    contextWindow: 1048576,
    maxOutput: 8192,
  });
});

test("extractGeminiWebConfig parses SNlM0e, build label, session id, email, and sign-in state", () => {
  const signedInHtml =
    '<html><script>WIZ_global_data = {"SNlM0e":"AJvZy_token123","cfb2h":"boq_assistant-bard-web-server_2026","FdrFJe":"987654321","oPEP7c":"vida@gmail.com"};</script></html>';
  const cfg = personaMod.extractGeminiWebConfig(signedInHtml);
  assert.equal(cfg.atToken, "AJvZy_token123");
  assert.equal(cfg.bl, "boq_assistant-bard-web-server_2026");
  assert.equal(cfg.fSid, "987654321");
  assert.equal(cfg.email, "vida@gmail.com");
  assert.equal(cfg.hasSignInPrompt, false);

  const signedOutHtml = '<html><a href="https://accounts.google.com/ServiceLogin">Sign in to Gemini</a></html>';
  const outCfg = personaMod.extractGeminiWebConfig(signedOutHtml);
  assert.equal(outCfg.atToken, "");
  assert.equal(outCfg.hasSignInPrompt, true);
});

test("parseGeminiWebStreamResponse parses wrb.fr envelopes and DOM plain-text fallback", () => {
  const inner = JSON.stringify([null, ["c_1", "r_1"], null, null, [["rc_1", ["Hello from Gemini Web!"]]]]);
  const rawEnvelope = `)]}'\n\n123\n${JSON.stringify([["wrb.fr", null, inner]])}\n`;
  const parsed = personaMod.parseGeminiWebStreamResponse(rawEnvelope, "gemini-2.5-pro");
  assert.equal(parsed.modelVersion, "gemini-2.5-pro");
  assert.equal(parsed.candidates[0].content.parts[0].text, "Hello from Gemini Web!");
  assert.equal(parsed.candidates[0].finishReason, "STOP");

  const domFallback = personaMod.parseGeminiWebStreamResponse("Rendered DOM answer", "gemini-2.5-flash");
  assert.equal(domFallback.candidates[0].content.parts[0].text, "Rendered DOM answer");
});

test("createGeminiWebProviderManager handles browser_unavailable, login state transitions, persistence, and disconnect", async () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "geminiweb-accounts.json");
    const unavailableMgr = personaMod.createGeminiWebProviderManager({ storePath });
    const noLauncher = unavailableMgr.startBrowserLogin();
    assert.equal(noLauncher.ok, false);
    assert.equal(noLauncher.status, "browser_unavailable");
    assert.equal(noLauncher.authUrl, "https://gemini.google.com/app");

    let pollStatus = "pending";
    const mgr = personaMod.createGeminiWebProviderManager({
      storePath,
      fetchImpl: async () => ({
        ok: true,
        url: "https://gemini.google.com/app",
        async text() {
          return '<html>{"SNlM0e":"xsrf-tok-99","oPEP7c":"webuser@gmail.com"}</html>';
        },
      }),
      startBrowserSessionLogin: () => ({
        ok: true,
        state: "gw-state-1",
        sessionId: "gw-sess-1",
        authUrl: "https://gemini.google.com/app",
      }),
      pollBrowserSessionLogin: ({ state }) => ({
        status: state === "gw-state-1" ? pollStatus : "expired",
        email: pollStatus === "complete" ? "webuser@gmail.com" : "",
      }),
      cancelBrowserSessionLogin: () => {
        pollStatus = "cancelled";
      },
    });

    const started = mgr.startBrowserLogin();
    assert.equal(started.ok, true);
    assert.equal(started.status, "browser_login");
    assert.equal(started.mode, "browser_session");
    assert.equal(started.backend, "geminiweb");
    assert.equal(started.state, "gw-state-1");

    const polledPending = mgr.pollBrowserLogin({ state: "gw-state-1", sessionId: "gw-sess-1" });
    assert.equal(polledPending.status, "pending");
    assert.equal(polledPending.connected, false);

    // Reject import with missing cookies
    await assert.rejects(
      () => mgr.importBrowserSession({ cookies: {}, cookieDbPath: path.join(tmpDir, "missing.sqlite") }),
      /No signed-in Google session cookies found/
    );

    // Import valid browser session cookies and verify 0600 persistence
    const imported = await mgr.importBrowserSession({
      cookies: {
        SAPISID: "sapisid-test",
        SID: "sid-test",
        "__Secure-1PSID": "psid-test",
      },
      setActive: true,
    });
    assert.equal(imported.ok, true);
    assert.equal(imported.email, "webuser@gmail.com");
    assert.equal(imported.backend, "geminiweb");
    assert.ok(Array.isArray(imported.catalog) && imported.catalog.length >= 4);

    const st = fs.statSync(storePath);
    if (process.platform !== "win32") assert.equal(st.mode & 0o777, 0o600);

    pollStatus = "complete";
    const polledDone = mgr.pollBrowserLogin({ state: "gw-state-1", sessionId: "gw-sess-1" });
    assert.equal(polledDone.status, "complete");
    assert.equal(polledDone.connected, true);
    assert.equal(polledDone.accounts.length, 1);

    // Disconnect account
    mgr.removeAccount(imported.account.id);
    assert.equal(mgr.listAccounts().connected, false);
    assert.equal(mgr.listAccounts().accounts.length, 0);

    const cancelled = mgr.cancelBrowserLogin({ state: "gw-state-1" });
    assert.equal(cancelled.status, "cancelled");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("handleGeminiWebProxyRequest enforces auth, surfaces CDP errors, and streams responses", async () => {
  const debugEvents = [];
  const res401 = makeMockRes();
  const r401 = await personaMod.handleGeminiWebProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    modelId: "gemini-2.5-pro",
    cookies: null,
    res: res401,
    onDebugError: (ev) => {
      debugEvents.push(ev);
      return { id: "dbg-401" };
    },
  });
  assert.equal(r401.statusCode, 401);
  assert.equal(res401.statusCode, 401);
  assert.equal(debugEvents[0].code, "GEMINIWEB_UNAUTHORIZED");

  const validCookies = { SAPISID: "s1", SID: "s2" };
  const res502 = makeMockRes();
  const r502 = await personaMod.handleGeminiWebProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    modelId: "gemini-2.5-pro",
    cookies: validCookies,
    res: res502,
    browserGenerateImpl: async () => {
      throw new Error("CDP port 9222 unreachable");
    },
    onDebugError: (ev) => {
      debugEvents.push(ev);
      return { id: "dbg-502" };
    },
  });
  assert.equal(r502.statusCode, 502);
  assert.equal(res502.statusCode, 502);
  assert.equal(debugEvents[1].code, "GEMINIWEB_BROWSER_CDP_ERROR");

  const inner = JSON.stringify([null, ["c_1", "r_1"], null, null, [["rc_1", ["Live Gemini Web reply"]]]]);
  const envelope = `)]}'\n\n99\n${JSON.stringify([["wrb.fr", null, inner]])}\n`;
  const resStream = makeMockRes();
  const rStream = await personaMod.handleGeminiWebProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqObj: { contents: [{ role: "user", parts: [{ text: "say hi" }] }] },
    modelId: "gemini-2.5-flash",
    cookies: validCookies,
    res: resStream,
    browserGenerateImpl: async ({ modelId }) => ({
      status: 200,
      text: envelope,
      modelVersion: modelId,
    }),
  });
  assert.equal(rStream.statusCode, 200);
  assert.equal(resStream.statusCode, 200);
  assert.equal(resStream.headers["Content-Type"], "text/event-stream");
  assert.match(resStream.getText(), /Live Gemini Web reply/);
});

test("AccountProxyManager exposes geminiweb in /_agy/providers/state and routes login/session endpoints", async () => {
  const tmpDir = makeTempDir();
  const prevXdg = process.env.XDG_CONFIG_HOME;
  process.env.XDG_CONFIG_HOME = tmpDir;
  try {
    const mgr = new AccountProxyManager({ port: 0 });
    // Prevent spawning a real browser during unit test
    mgr.startGeminiWebBrowserSessionLogin = () => ({
      ok: true,
      sessionId: "test-gw-sess",
      state: "test-gw-state",
      authUrl: "https://gemini.google.com/app",
      instructions: "Sign in to Google at gemini.google.com in the opened browser window.",
    });

    const stateRes = makeMockRes();
    await mgr.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, stateRes, Buffer.alloc(0));
    assert.equal(stateRes.statusCode, 200);
    const stateBody = stateRes.getJson();
    assert.ok(stateBody.geminiweb, "providers/state must include geminiweb");
    assert.equal(stateBody.geminiweb.connected, false);
    assert.ok(Array.isArray(stateBody.geminiweb.catalog) && stateBody.geminiweb.catalog.length >= 4);

    const startRes = makeMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/geminiweb/accounts/login-start",
      { method: "POST", headers: {} },
      startRes,
      Buffer.alloc(0)
    );
    assert.equal(startRes.statusCode, 200);
    const startBody = startRes.getJson();
    assert.equal(startBody.ok, true);
    assert.equal(startBody.status, "browser_login");
    assert.equal(startBody.state, "test-gw-state");

    const cancelRes = makeMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/geminiweb/accounts/login-cancel",
      { method: "POST", headers: {} },
      cancelRes,
      Buffer.from(JSON.stringify({ state: "test-gw-state" }))
    );
    assert.equal(cancelRes.statusCode, 200);
    assert.equal(cancelRes.getJson().status, "cancelled");

    const modelsRes = makeMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/geminiweb/models",
      { method: "POST", headers: {} },
      modelsRes,
      Buffer.alloc(0)
    );
    assert.equal(modelsRes.statusCode, 200);
    assert.ok(Array.isArray(modelsRes.getJson().geminiweb.catalog));
  } finally {
    if (prevXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = prevXdg;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("Settings UI (live.js and live.css) wires Sign in with Gemini Web and ChatGPT Web buttons, headless/visible controls, real logos, and COS fallback", () => {
  const liveJs = fs.readFileSync(LIVE_JS_PATH, "utf8");
  const liveCss = fs.readFileSync(LIVE_CSS_PATH, "utf8");

  assert.match(liveJs, /buildOAuthProviderButton\("Sign in with Gemini Web",\s*GEMINI_LOGO_SVG,\s*false\)/);
  assert.match(liveJs, /buildOAuthProviderButton\("Sign in with ChatGPT Web",\s*OPENAI_LOGO_SVG,\s*false\)/);
  assert.match(liveJs, /\/_agy\/providers\/geminiweb\/accounts\/login-start/);
  assert.match(liveJs, /\/_agy\/providers\/geminiweb\/accounts\/login-poll/);
  assert.match(liveJs, /\/_agy\/providers\/geminiweb\/accounts\/login-cancel/);
  assert.match(liveJs, /\/_agy\/providers\/geminiweb\/accounts\/import-session/);
  assert.match(liveJs, /\/_agy\/providers\/chatgpt\/accounts\/login-start/);
  assert.match(liveJs, /\/_agy\/providers\/chatgpt\/accounts\/login-poll/);
  assert.match(liveJs, /\/_agy\/providers\/chatgpt\/accounts\/login-cancel/);
  assert.match(liveJs, /\/_agy\/providers\/chatgpt\/accounts\/import-session/);
  assert.match(liveJs, /Open Visible Browser Window/);
  assert.match(liveJs, /Fallback: Sync from Chat-on-Steroids or paste session/);
  assert.match(liveJs, /\["geminiweb",\s*"Gemini Web",\s*GEMINI_LOGO_SVG\]/);
  assert.match(liveJs, /agy-geminiweb-spinner/);
  assert.match(liveCss, /\.agy-geminiweb-spinner\s*\{/);
});

test("realBrowserAuth supports headless=new Chrome args and once-per-project AGENTS.md/CLAUDE.md injection", () => {
  const realBrowserAuth = require("../patches/antigravity/realBrowserAuth.js");
  const headlessArgs = realBrowserAuth.buildChromeLaunchArgs("/tmp/prof", "https://gemini.google.com/app", {
    headless: true,
    enableCdp: true,
    cdpPort: 9333,
  });
  assert.ok(headlessArgs.includes("--headless=new"));
  assert.ok(headlessArgs.includes("--remote-debugging-port=9333"));
  assert.ok(!headlessArgs.includes("--enable-automation"));

  const visibleArgs = realBrowserAuth.buildChromeLaunchArgs("/tmp/prof", "https://chatgpt.com/", {
    headless: false,
    enableCdp: true,
  });
  assert.ok(!visibleArgs.includes("--headless=new"));
  assert.ok(visibleArgs.includes("--remote-debugging-port=0"));

  const tmpDir = makeTempDir();
  try {
    fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "# Repo Rules\nAlways test locally.\n", "utf8");
    const cache = new Map();
    const first = realBrowserAuth.buildOncePerProjectInstructionsInjection({
      conversationId: "conv-1",
      workspaceDir: tmpDir,
      injectedCache: cache,
    });
    assert.equal(first.injected, true);
    assert.match(first.text, /Always test locally\./);

    const second = realBrowserAuth.buildOncePerProjectInstructionsInjection({
      conversationId: "conv-1",
      workspaceDir: tmpDir,
      injectedCache: cache,
    });
    assert.equal(second.injected, false);
    assert.equal(second.alreadyInjected, true);
    assert.equal(second.text, "");

    // Modifying AGENTS.md invalidates the hash and re-injects once
    fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "# Repo Rules\nUpdated rule.\n", "utf8");
    const third = realBrowserAuth.buildOncePerProjectInstructionsInjection({
      conversationId: "conv-1",
      workspaceDir: tmpDir,
      injectedCache: cache,
    });
    assert.equal(third.injected, true);
    assert.match(third.text, /Updated rule\./);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ChatGPT Web headless browser login, session import, cancel, and browserGenerateImpl proxy work end to end", async () => {
  const chatgptCos = require("../patches/antigravity/chatgptCos.js");
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "chatgpt-accounts.json");
    const mgr = chatgptCos.createChatGptProviderManager({
      storePath,
      cosDirs: [],
      fetchImpl: async (url) => {
        if (String(url).includes("/api/auth/session")) {
          return {
            ok: true,
            async json() {
              return { accessToken: "cg-tok-123", user: { email: "chatgpt-web@example.com" } };
            },
          };
        }
        return { ok: false, status: 404, async json() { return {}; } };
      },
    });

    const started = await mgr.startBrowserLogin({ headless: true, openBrowser: false });
    assert.equal(started.ok, true);
    assert.equal(started.status, "browser_login");
    assert.equal(started.mode, "browser_session");
    assert.equal(started.headless, true);
    assert.ok(started.state);

    const imported = await mgr.importBrowserSession({
      cookieHeader: "__Secure-next-auth.session-token=sess-xyz; oai-did=did-1",
      setActive: true,
    });
    assert.equal(imported.ok, true);
    assert.equal(imported.email, "chatgpt-web@example.com");
    assert.equal(mgr.listAccounts().connected, true);

    const cancelled = mgr.cancelBrowserLogin({ state: started.state });
    assert.equal(cancelled.status, "cancelled");

    // Verify browserGenerateImpl + once-per-project AGENTS.md injection
    fs.writeFileSync(path.join(tmpDir, "AGENTS.md"), "Follow strict ChatGPT Web rules.", "utf8");
    const seenPrompts = [];
    const res = makeMockRes();
    const rawAcct = mgr.getCandidates()[0];
    assert.ok(rawAcct && rawAcct.accessToken === "cg-tok-123");
    const result = await chatgptCos.handleChatGptProxyRequest({
      reqUrl: "/v1internal:streamGenerateContent?alt=sse",
      reqObj: { contents: [{ role: "user", parts: [{ text: "hello chatgpt web" }] }] },
      modelId: "gpt-6.3-astra",
      account: rawAcct,
      conversationId: "cg-conv-1",
      workspaceDir: tmpDir,
      res,
      browserGenerateImpl: async ({ promptText, modelId }) => {
        seenPrompts.push(promptText);
        return { status: 200, text: "Reply from headless ChatGPT Web", modelVersion: modelId };
      },
    });
    assert.equal(result.statusCode, 200);
    assert.equal(res.statusCode, 200);
    assert.match(res.getText(), /Reply from headless ChatGPT Web/);
    assert.match(seenPrompts[0], /Follow strict ChatGPT Web rules\./);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
