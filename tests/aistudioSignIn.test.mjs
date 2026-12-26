import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
const LIVE_JS_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/live.js");
const ACCOUNT_PROXY_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/accountProxy.js");
const PERSONA_MOD_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/personaMod.js");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-aistudio-signin-"));
}

test("no custom GCP project OAuth client remains in AI Studio source files", () => {
  for (const filePath of [LIVE_JS_PATH, ACCOUNT_PROXY_PATH, PERSONA_MOD_PATH]) {
    const src = fs.readFileSync(filePath, "utf8");
    assert.doesNotMatch(src, /smiling-spider-518505-p2/);
    assert.doesNotMatch(src, /623956225505-p4842fn79tdd8v8s1lfbdpg3ldgamhjr\.apps\.googleusercontent\.com/);
    assert.doesNotMatch(src, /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/);
    assert.doesNotMatch(src, /resolveAiStudioOAuthConfig/);
  }
});

test("buildGoogleSapisidAuthHeader computes SAPISIDHASH, SAPISID1PHASH, and SAPISID3PHASH", () => {
  const hdr = personaMod.buildGoogleSapisidAuthHeader(
    {
      SAPISID: "sapisid-val",
      "__Secure-1PAPISID": "p1-val",
      "__Secure-3PAPISID": "p3-val",
      SID: "sid-val",
    },
    "https://aistudio.google.com",
    1700000000
  );
  assert.match(hdr, /^SAPISIDHASH 1700000000_[0-9a-f]{40} SAPISID1PHASH 1700000000_[0-9a-f]{40} SAPISID3PHASH 1700000000_[0-9a-f]{40}$/);
});

test("extractAiStudioWebConfig extracts WIu0Nc API key and email from AI Studio HTML", () => {
  const fakeKey1 = "AIzaSy" + "A".repeat(33);
  const fakeKey2 = "AIzaSy" + "B".repeat(33);
  const html = `<html><script>var W = {"PeqOqb":"${fakeKey1}","WIu0Nc":"${fakeKey2}","email":"tester@gmail.com","host":"https://alkalimakersuite-pa.clients6.google.com"};</script></html>`;
  const cfg = personaMod.extractAiStudioWebConfig(html);
  assert.equal(cfg.apiKey, fakeKey2);
  assert.equal(cfg.email, "tester@gmail.com");
  assert.equal(cfg.makersuiteHost, "https://alkalimakersuite-pa.clients6.google.com");
  assert.equal(cfg.hasSignInPrompt, false);
});

test("parseMakerSuiteModelsResponse maps JSPB model arrays and filters generateContent models", () => {
  const data = [
    [
      [
        "models/gemini-3.8-flash",
        null,
        "3.0",
        "Gemini 3.8 Flash",
        "Fast model",
        1048576,
        65536,
        ["generateContent", "countTokens"],
      ],
      [
        "models/gemini-decision-2",
        null,
        "1.0",
        "Gemini Decision 2",
        "Decision only",
        1000,
        100,
        ["createDecision"],
      ],
    ],
  ];
  const parsed = personaMod.parseMakerSuiteModelsResponse(data);
  assert.deepEqual(parsed, [
    {
      id: "gemini-3.8-flash",
      label: "Gemini 3.8 Flash",
      contextWindow: 1048576,
      maxOutput: 65536,
      builtin: false,
    },
  ]);
});

test("createAiStudioProviderManager returns browser_unavailable when launcher is absent", () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const mgr = personaMod.createAiStudioProviderManager({ storePath });

    const started = mgr.startBrowserLogin();
    assert.equal(started.ok, false);
    assert.equal(started.status, "browser_unavailable");
    assert.equal(started.mode, "browser_session");
    assert.equal(started.backend, "makersuite");
    assert.equal(started.authUrl, "https://aistudio.google.com/prompts/new_chat");
    assert.doesNotMatch(started.instructions, /oauthClientId|oauthClientSecret|AIza/i);

    const polledBefore = mgr.pollBrowserLogin();
    assert.equal(polledBefore.status, "browser_unavailable");
    assert.equal(polledBefore.connected, false);
    assert.equal(polledBefore.accounts.length, 0);
    assert.deepEqual(polledBefore.catalog, []);

    const cancelled = mgr.cancelBrowserLogin();
    assert.equal(cancelled.status, "cancelled");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createAiStudioProviderManager browser-session stores cookies with 0600, lists models, and proxies GenerateContent", async () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const seen = [];
    const fakeKey = "AIzaSy" + "C".repeat(33);
    const stubFetch = async (url, opts) => {
      seen.push({ url, method: opts?.method || "GET", headers: opts?.headers || {}, body: opts?.body || "" });
      if (url.endsWith("/prompts/new_chat")) {
        return {
          ok: true,
          url,
          async text() {
            return `<html>{"WIu0Nc":"${fakeKey}","email":"session@gmail.com"}</html>`;
          },
        };
      }
      if (url.endsWith("MakerSuiteService/ListModels")) {
        return {
          ok: true,
          async json() {
            return [
              [
                [
                  "models/gemini-3.8-flash",
                  null,
                  "3.0",
                  "Gemini 3.8 Flash",
                  "Gemini 3.8 Flash",
                  1048576,
                  65536,
                  ["generateContent", "countTokens"],
                ],
              ],
            ];
          },
        };
      }
      if (url.endsWith("MakerSuiteService/GenerateContent")) {
        return {
          ok: true,
          async json() {
            const part = [null, "OK"];
            const content = [[part], "model"];
            const cand = [content, "STOP"];
            const chunk = [[cand], null, [4, 1, 5]];
            return [[chunk]];
          },
        };
      }
      throw new Error(`unexpected url: ${url}`);
    };

    const mgr = personaMod.createAiStudioProviderManager({
      storePath,
      fetchImpl: stubFetch,
    });
    const cookies = {
      SAPISID: "sapi-123",
      "__Secure-3PAPISID": "p3-456",
      SID: "sid-789",
    };
    const imported = await mgr.importBrowserSession({ cookies });
    assert.equal(imported.ok, true);
    assert.equal(imported.email, "session@gmail.com");
    assert.equal(imported.backend, "makersuite");
    assert.equal(imported.account.authMode, "browser-session");
    assert.equal(imported.account.cookies, undefined);
    if (process.platform !== "win32") assert.equal(fs.statSync(storePath).mode & 0o777, 0o600);
    assert.deepEqual(
      imported.catalog.map((m) => m.id),
      ["gemini-3.8-flash"]
    );
    assert.equal(
      seen[1].url,
      "https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/ListModels"
    );
    assert.match(seen[1].headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}/);
    assert.equal(seen[1].headers["X-Goog-Api-Key"], fakeKey);

    let wroteBody = "";
    const fakeRes = {
      statusCode: 0,
      headersSent: false,
      writableEnded: false,
      writeHead(code) { this.statusCode = code; this.headersSent = true; },
      end(chunk) { wroteBody += String(chunk || ""); this.writableEnded = true; },
    };
    const proxyRes = await personaMod.handleAiStudioProxyRequest({
      reqUrl: "/v1internal:generateContent",
      reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] })),
      persona: null,
      modelId: "gemini-3.8-flash",
      authMode: "browser-session",
      cookies,
      webApiKey: fakeKey,
      res: fakeRes,
      fetchImpl: stubFetch,
    });
    assert.equal(proxyRes.statusCode, 200);
    assert.equal(
      seen[2].url,
      "https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/GenerateContent"
    );
    assert.match(seen[2].headers.Authorization, /^SAPISIDHASH \d+_[0-9a-f]{40}/);
    assert.equal(seen[2].headers["X-Goog-Api-Key"], fakeKey);
    const parsedOut = JSON.parse(wroteBody);
    assert.equal(parsedOut.response.candidates[0].content.parts[0].text, "OK");
    assert.equal(parsedOut.response.usageMetadata.totalTokenCount, 5);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("handleAiStudioProxyRequest surfaces actionable 403 error on MakerSuite GenerateContent", async () => {
  let wroteBody = "";
  const fakeRes = {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    writeHead(code) { this.statusCode = code; this.headersSent = true; },
    end(chunk) { wroteBody += String(chunk || ""); this.writableEnded = true; },
  };
  const res = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "hi" }] }] })),
    persona: null,
    modelId: "gemini-3.8-flash",
    authMode: "browser-session",
    cookies: { SAPISID: "s", SID: "id" },
    webApiKey: "AIzaSy" + "D".repeat(33),
    res: fakeRes,
    fetchImpl: async () => ({
      ok: false,
      status: 403,
      headers: { get: () => "" },
      async text() {
        return '[,[7,"The caller does not have permission"]]';
      },
    }),
  });
  assert.equal(res.statusCode, 403);
  assert.match(res.error, /waa|attestation/i);
  assert.match(wroteBody, /waa|attestation/i);
});

test("live.js AI Studio sign-in uses aistudio.google.com browser session with no custom GCP OAuth or API key UI", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.doesNotMatch(src, /AISTUDIO_API_KEYS_URL/);
  assert.doesNotMatch(src, /aistudio\.google\.com\/app\/apikey/);
  assert.doesNotMatch(src, /\/_agy\/providers\/aistudio\/accounts\/add-key/);
  assert.doesNotMatch(src, /aiStudio\.oauthClientId/);
  assert.doesNotMatch(src, /aiStudio\.oauthClientSecret/);
  assert.doesNotMatch(src, /generativelanguage\.googleapis\.com/);
  assert.match(src, /alkalimakersuite-pa\.clients6\.google\.com/);
  assert.match(src, /aisLoginBtn\.textContent = "Sign in with Google";/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-start", \{ method: "POST" \}\)/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-poll"/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-cancel"/);
  assert.match(src, /res\?\.mode === "browser_session"/);
});

test("accountProxy wires /_agy/providers/aistudio/accounts/login-{start,poll,cancel} to browser_session", async () => {
  const tmpDir = makeTempDir();
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevStateDir = process.env.AGY_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;
  process.env.AGY_STATE_DIR = tmpDir;

  const callRoute = async (routePath, bodyObj = {}) => {
    const buf = Buffer.from(JSON.stringify(bodyObj));
    const req = Readable.from([buf]);
    req.method = "POST";
    req.url = routePath;
    req.headers = { "content-type": "application/json" };
    req.socket = { remoteAddress: "127.0.0.1" };
    const chunks = [];
    const res = {
      statusCode: 0,
      headers: {},
      headersSent: false,
      writableEnded: false,
      writeHead(code, hdrs) {
        this.statusCode = code;
        this.headers = { ...this.headers, ...(hdrs || {}) };
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        this.writableEnded = true;
      },
      getJson() {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      },
    };
    await mgr.handleProvidersApiRequest(routePath, req, res, buf);
    return res;
  };

  let mgr;
  try {
    mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    // Avoid spawning a visible browser window inside unit tests.
    mgr.startAiStudioBrowserSessionLogin = () => {
      const state = "test-state-1";
      const sessionId = "test-sid-1";
      mgr.aistudioBrowserLoginSessions = new Map([
        [
          state,
          {
            state,
            sessionId,
            authUrl: "https://aistudio.google.com/prompts/new_chat",
            createdAt: Date.now(),
            status: "pending",
            email: "",
            profileName: "",
            error: "",
            checking: true,
          },
        ],
      ]);
      return {
        ok: true,
        state,
        sessionId,
        authUrl: "https://aistudio.google.com/prompts/new_chat",
      };
    };

    const startRes = await callRoute("/_agy/providers/aistudio/accounts/login-start");
    assert.equal(startRes.statusCode, 200);
    const startJson = startRes.getJson();
    assert.equal(startJson.ok, true);
    assert.equal(startJson.status, "browser_login");
    assert.equal(startJson.mode, "browser_session");
    assert.equal(startJson.backend, "makersuite");
    assert.equal(startJson.authUrl, "https://aistudio.google.com/prompts/new_chat");

    const pollRes = await callRoute("/_agy/providers/aistudio/accounts/login-poll", {
      state: startJson.state,
      sessionId: startJson.sessionId,
    });
    assert.equal(pollRes.statusCode, 200);
    const pollJson = pollRes.getJson();
    assert.equal(pollJson.status, "pending");
    assert.equal(pollJson.mode, "browser_session");
    assert.equal(pollJson.backend, "makersuite");

    const cancelRes = await callRoute("/_agy/providers/aistudio/accounts/login-cancel", {
      state: startJson.state,
      sessionId: startJson.sessionId,
    });
    assert.equal(cancelRes.statusCode, 200);
    assert.equal(cancelRes.getJson().status, "cancelled");
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    if (prevStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = prevStateDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("flattenGeminiPayloadToPrompt keeps single turn verbatim and formats multi-turn with system", () => {
  assert.equal(
    personaMod.flattenGeminiPayloadToPrompt({
      contents: [{ role: "user", parts: [{ text: "Reply with OK" }] }],
    }),
    "Reply with OK"
  );
  assert.equal(
    personaMod.flattenGeminiPayloadToPrompt({
      systemInstruction: { parts: [{ text: "Be concise." }] },
      contents: [
        { role: "user", parts: [{ text: "Hi" }] },
        { role: "model", parts: [{ text: "Hello" }] },
        { role: "user", parts: [{ text: "2+2?" }] },
      ],
    }),
    "System:\nBe concise.\n\nUser:\nHi\n\nAssistant:\nHello\n\nUser:\n2+2?"
  );
});

test("parseMakerSuiteGenerateContentResponse skips empty thoughtSignature-only trailing chunk", () => {
  const realShape = [
    [
      [
        [[[[[null, "4"]], "model"]]],
        null,
        [233, 2, 291, null, [[1, 233]], null, [[1, 2]], null, null, 56],
      ],
      [
        [[[[[null, "", null, null, null, null, null, null, null, null, null, null, null, null, "sig123"]], "model"], 1]],
        null,
        [233, 2, 291, null, [[1, 233]], null, [[1, 2]], null, null, 56],
      ],
    ],
  ];
  const parsed = personaMod.parseMakerSuiteGenerateContentResponse(realShape, "gemini-4-hydrogen");
  assert.equal(parsed.modelVersion, "gemini-4-hydrogen");
  assert.equal(parsed.candidates.length, 1);
  assert.equal(parsed.candidates[0].content.parts[0].text, "4");
  assert.deepEqual(parsed.usageMetadata, {
    promptTokenCount: 233,
    candidatesTokenCount: 2,
    totalTokenCount: 291,
  });
});

test("handleAiStudioProxyRequest routes browser-session through browserGenerateImpl for JSON and SSE", async () => {
  const realBody = JSON.stringify([
    [
      [
        [[[[[null, "OK"]], "model"]]],
        null,
        [10, 1, 11],
      ],
    ],
  ]);
  const calls = [];
  const stubBrowser = async (opts) => {
    calls.push(opts);
    return { status: 200, text: realBody, modelVersion: "gemini-4-hydrogen" };
  };

  let wroteJson = "";
  const jsonRes = {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    writeHead(code, h) { this.statusCode = code; this.headers = h || {}; this.headersSent = true; },
    end(chunk) { wroteJson += String(chunk || ""); this.writableEnded = true; },
  };
  const r1 = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] })),
    persona: null,
    modelId: "gemini-2.5-flash",
    authMode: "browser-session",
    cookies: { SAPISID: "s", SID: "id" },
    cdpBaseUrl: "http://127.0.0.1:9222",
    browserGenerateImpl: stubBrowser,
    res: jsonRes,
  });
  assert.equal(r1.statusCode, 200);
  assert.equal(jsonRes.statusCode, 200);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].cdpBaseUrl, "http://127.0.0.1:9222");
  const out1 = JSON.parse(wroteJson);
  assert.equal(out1.response.candidates[0].content.parts[0].text, "OK");
  assert.equal(out1.response.modelVersion, "gemini-4-hydrogen");

  let wroteSse = "";
  const sseRes = {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    writeHead(code, h) { this.statusCode = code; this.headers = h || {}; this.headersSent = true; },
    write(chunk) { wroteSse += String(chunk || ""); },
    end(chunk) { if (chunk) wroteSse += String(chunk); this.writableEnded = true; },
  };
  const r2 = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] })),
    persona: null,
    modelId: "gemini-2.5-flash",
    authMode: "browser-session",
    cookies: { SAPISID: "s", SID: "id" },
    browserGenerateImpl: stubBrowser,
    res: sseRes,
  });
  assert.equal(r2.statusCode, 200);
  assert.equal(sseRes.headers["Content-Type"], "text/event-stream");
  assert.match(wroteSse, /^data: \{/);
  assert.equal(JSON.parse(wroteSse.replace(/^data:\s*/, "").trim()).response.candidates[0].content.parts[0].text, "OK");

  let wroteErr = "";
  const errRes = {
    statusCode: 0,
    headersSent: false,
    writableEnded: false,
    writeHead(code) { this.statusCode = code; this.headersSent = true; },
    end(chunk) { wroteErr += String(chunk || ""); this.writableEnded = true; },
  };
  const r3 = await personaMod.handleAiStudioProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: Buffer.from(JSON.stringify({ contents: [{ role: "user", parts: [{ text: "ping" }] }] })),
    persona: null,
    modelId: "gemini-2.5-flash",
    authMode: "browser-session",
    cookies: { SAPISID: "s", SID: "id" },
    browserGenerateImpl: async () => { throw new Error("CDP unreachable"); },
    res: errRes,
  });
  assert.equal(r3.statusCode, 502);
  assert.equal(errRes.statusCode, 502);
  assert.match(wroteErr, /CDP unreachable/);
});
