import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const accountProxy = require("../patches/antigravity/accountProxy.js");
const chatgptCos = require("../patches/antigravity/chatgptCos.js");
const remoteSyncHub = require("../patches/antigravity/remoteSyncHub.js");
const customPatches = require("../patches/antigravity/customPatches.js");

const {
  AccountProxyManager,
  DEBUG_ERROR_MAX_ENTRIES,
  redactDebugErrorText,
  sanitizeDebugErrorDiag,
} = accountProxy;
const { RemoteSyncHubServer, RemoteSyncClient } = remoteSyncHub;

function makeMockRes() {
  const headers = {};
  const chunks = [];
  const res = new EventEmitter();
  res.statusCode = 0;
  res.headersSent = false;
  res.writableEnded = false;
  res.destroyed = false;
  res.writeHead = (status, hdrs = {}) => {
    res.statusCode = status;
    res.headersSent = true;
    for (const [k, v] of Object.entries(hdrs)) {
      headers[k] = v;
    }
  };
  res.write = (chunk) => {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    return true;
  };
  res.end = (chunk) => {
    if (chunk !== undefined && chunk !== null) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    }
    res.writableEnded = true;
    res.emit("finish");
  };
  res.getHeader = (name) => {
    const target = String(name).toLowerCase();
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === target) return v;
    }
    return undefined;
  };
  res.getHeaders = () => ({ ...headers });
  res.getBody = () => Buffer.concat(chunks).toString("utf8");
  res.getJson = () => JSON.parse(res.getBody() || "{}");
  return res;
}

function makeFakeHttpsRequest(handlers) {
  let callIndex = 0;
  const capturedBodies = [];
  const fakeHttpsRequest = (_url, _opts, cb) => {
    const idx = callIndex;
    callIndex += 1;
    const reqChunks = [];
    const fakeReq = new EventEmitter();
    fakeReq.write = (chunk) => {
      reqChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
    };
    fakeReq.destroy = () => {
      fakeReq.destroyed = true;
    };
    fakeReq.end = () => {
      const rawBody = Buffer.concat(reqChunks).toString("utf8");
      let parsedBody = null;
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {}
      capturedBodies.push(parsedBody);
      const spec = typeof handlers[idx] === "function" ? handlers[idx](parsedBody) : handlers[idx];
      const upRes = new EventEmitter();
      upRes.statusCode = spec?.statusCode || 200;
      upRes.headers = spec?.headers || {};
      queueMicrotask(() => {
        cb(upRes);
        if (spec?.body) {
          upRes.emit("data", Buffer.from(spec.body, "utf8"));
        }
        upRes.emit("end");
      });
    };
    return fakeReq;
  };
  fakeHttpsRequest.capturedBodies = capturedBodies;
  return fakeHttpsRequest;
}

test("ring buffer enforces max 200 entries, newest first, and exact event shape", () => {
  const mgr = new AccountProxyManager();
  mgr.clearDebugErrors();

  for (let i = 1; i <= DEBUG_ERROR_MAX_ENTRIES + 25; i += 1) {
    const ev = mgr.recordDebugError({
      conversationId: i % 2 === 0 ? "conv-even" : "conv-odd",
      provider: "minimax",
      backend: "minimax",
      model: "MiniMax-M4",
      account: "acct-1",
      statusCode: 500,
      code: `ERR_${i}`,
      error: `boom ${i}`,
      detail: `detail ${i}`,
      phase: i % 3 === 0 ? "retry" : "fatal",
      attempt: 1,
      retryable: true,
      diag: { seq: i },
    });
    assert.ok(ev.id.startsWith("err_"));
    assert.ok(ev.at);
    assert.equal(ev.trajectoryId, ev.conversationId);
  }

  assert.equal(mgr.debugErrors.length, DEBUG_ERROR_MAX_ENTRIES);
  const all = mgr.getDebugErrors({ limit: 500 });
  assert.equal(all.length, DEBUG_ERROR_MAX_ENTRIES);
  assert.equal(all[0].code, `ERR_${DEBUG_ERROR_MAX_ENTRIES + 25}`);
  assert.equal(all[all.length - 1].code, "ERR_26");

  const filtered = mgr.getDebugErrors({ limit: 10, conversationId: "conv-even" });
  assert.equal(filtered.length, 10);
  for (const ev of filtered) {
    assert.equal(ev.conversationId, "conv-even");
    assert.ok("id" in ev);
    assert.ok("at" in ev);
    assert.ok("trajectoryId" in ev);
    assert.ok("provider" in ev);
    assert.ok("backend" in ev);
    assert.ok("model" in ev);
    assert.ok("account" in ev);
    assert.ok("statusCode" in ev);
    assert.ok("code" in ev);
    assert.ok("error" in ev);
    assert.ok("detail" in ev);
    assert.ok(["retry", "fatal", "stream", "network"].includes(ev.phase));
    assert.ok("attempt" in ev);
    assert.ok("retryable" in ev);
    assert.ok("diag" in ev);
  }
});

test("secret redaction strips tokens, cookies, API keys, and prompt bodies", () => {
  const dirty = [
    "Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123def456",
    "key=AIzaSyA1234567890abcdefghijklmnop",
    "sk-proj-1234567890abcdef123456",
    "ya29.a0AfH6SMBx1234567890",
    "ghp_1234567890abcdef123456",
    "__Secure-next-auth.session-token=super_secret_cookie_value",
    "https://example.com/api?api_key=my_secret_qp&ok=1",
  ].join(" ");
  const clean = redactDebugErrorText(dirty, 1000);
  assert.ok(!clean.includes("eyJhbGciOiJIUzI1NiJ9"));
  assert.ok(!clean.includes("AIzaSyA1234567890"));
  assert.ok(!clean.includes("sk-proj-1234567890"));
  assert.ok(!clean.includes("ya29.a0AfH6SMBx1234567890"));
  assert.ok(!clean.includes("ghp_1234567890abcdef123456"));
  assert.ok(!clean.includes("super_secret_cookie_value"));
  assert.ok(!clean.includes("my_secret_qp"));
  assert.ok(clean.includes("[REDACTED"));

  const diag = sanitizeDebugErrorDiag({
    model: "gpt-6.3-astra",
    authorization: "Bearer topsecret12345678",
    cookie: "cf_clearance=secret",
    apiKey: "sk-1234567890abcdef",
    prompt: "raw user prompt text",
    contents: [{ role: "user", parts: [{ text: "secret" }] }],
    messages: [{ role: "user", content: "secret" }],
    note: "failed with sk-abcdef1234567890",
  });
  assert.equal(diag.model, "gpt-6.3-astra");
  assert.equal(diag.authorization, "[REDACTED]");
  assert.equal(diag.cookie, "[REDACTED]");
  assert.equal(diag.apiKey, "[REDACTED]");
  assert.equal(diag.prompt, "[OMITTED]");
  assert.equal(diag.contents, "[OMITTED]");
  assert.equal(diag.messages, "[OMITTED]");
  assert.ok(!diag.note.includes("sk-abcdef1234567890"));
});

test("GET and POST /_agy/debug-errors endpoints behave as specified", async () => {
  const mgr = new AccountProxyManager();
  mgr.clearDebugErrors();
  mgr.recordDebugError({
    conversationId: "conv-a",
    provider: "claude",
    backend: "claude",
    statusCode: 500,
    error: "first",
    phase: "fatal",
  });
  mgr.recordDebugError({
    conversationId: "conv-b",
    provider: "chatgpt",
    backend: "chatgpt",
    statusCode: 403,
    error: "second",
    phase: "retry",
  });

  // GET all
  const resGet = makeMockRes();
  await mgr.handleDebugErrorsApiRequest("/_agy/debug-errors", { method: "GET", url: "/_agy/debug-errors?limit=10" }, resGet, Buffer.alloc(0));
  assert.equal(resGet.statusCode, 200);
  const bodyGet = resGet.getJson();
  assert.equal(bodyGet.ok, true);
  assert.equal(bodyGet.count, 2);
  assert.equal(bodyGet.events[0].error, "second");
  assert.equal(bodyGet.events[1].error, "first");

  // GET filtered by conversationId
  const resFilter = makeMockRes();
  await mgr.handleDebugErrorsApiRequest(
    "/_agy/debug-errors",
    { method: "GET", url: "/_agy/debug-errors?limit=50&conversationId=conv-a" },
    resFilter,
    Buffer.alloc(0)
  );
  const bodyFilter = resFilter.getJson();
  assert.equal(bodyFilter.ok, true);
  assert.equal(bodyFilter.count, 1);
  assert.equal(bodyFilter.events[0].conversationId, "conv-a");

  // POST unsupported action
  const resBad = makeMockRes();
  await mgr.handleDebugErrorsApiRequest(
    "/_agy/debug-errors",
    { method: "POST", url: "/_agy/debug-errors" },
    resBad,
    Buffer.from(JSON.stringify({ action: "nope" }))
  );
  assert.equal(resBad.statusCode, 400);

  // POST clear
  const resClear = makeMockRes();
  await mgr.handleDebugErrorsApiRequest(
    "/_agy/debug-errors",
    { method: "POST", url: "/_agy/debug-errors" },
    resClear,
    Buffer.from(JSON.stringify({ action: "clear" }))
  );
  assert.equal(resClear.statusCode, 200);
  assert.deepEqual(resClear.getJson(), { ok: true, cleared: true });

  const resAfter = makeMockRes();
  await mgr.handleDebugErrorsApiRequest("/_agy/debug-errors", { method: "GET", url: "/_agy/debug-errors" }, resAfter, Buffer.alloc(0));
  assert.deepEqual(resAfter.getJson(), { ok: true, count: 0, events: [] });
});

test("ChatGPT 422 fix normalizes body and retries once without sticky conversation or thinking_effort", async () => {
  // Sticky without parentMessageId must not emit conversation_id
  const reqNoParent = chatgptCos.translateGeminiToChatGptRequest(
    { contents: [{ role: "user", parts: [{ text: "hi\u0000" }] }] },
    "chatgpt:gpt-6.3-astra@high",
    { conversationId: "conv-123" },
    "high"
  );
  assert.equal(reqNoParent.model, "gpt-6.3-astra");
  assert.equal(reqNoParent.conversation_id, undefined);
  assert.equal(reqNoParent.messages[0].content.parts[0], "User:\nhi");

  // omitThinkingEffort strips thinking_effort
  const reqOmitted = chatgptCos.translateGeminiToChatGptRequest(
    { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
    "gpt-6.3-astra",
    null,
    "high",
    { omitThinkingEffort: true }
  );
  assert.equal(reqOmitted.thinking_effort, undefined);

  const tmpUsage = path.join(os.tmpdir(), `agy-cg-usage-${process.pid}-${Date.now()}.jsonl`);
  const debugEvents = [];
  const fakeHttps = makeFakeHttpsRequest([
    { statusCode: 422, body: JSON.stringify({ detail: "Invalid conversation body" }) },
    {
      statusCode: 200,
      headers: { "content-type": "text/event-stream" },
      body: `data: ${JSON.stringify({
        conversation_id: "conv-fresh",
        message: { id: "msg-1", author: { role: "assistant" }, content: { parts: ["ok!"] } },
      })}\n\ndata: [DONE]\n\n`,
    },
  ]);

  const res = makeMockRes();
  const result = await chatgptCos.handleChatGptProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
    modelId: "gpt-6.3-astra",
    account: { id: "cg_1", accessToken: "tok_test_12345" },
    conversationId: "conv-422",
    thinkingLevel: "high",
    res,
    usageLogPath: tmpUsage,
    httpsRequestImpl: fakeHttps,
    sentinelHeadersImpl: async () => ({}),
    onDebugError: (info) => {
      const ev = { id: `dbg_${debugEvents.length + 1}`, ...info };
      debugEvents.push(ev);
      return ev;
    },
  });

  try { fs.unlinkSync(tmpUsage); } catch {}
  assert.equal(result.statusCode, 200);
  assert.equal(fakeHttps.capturedBodies.length, 2);
  assert.ok(fakeHttps.capturedBodies[0].thinking_effort);
  assert.equal(fakeHttps.capturedBodies[1].thinking_effort, undefined);
  assert.equal(fakeHttps.capturedBodies[1].conversation_id, undefined);
  assert.equal(debugEvents.length, 1);
  assert.equal(debugEvents[0].phase, "retry");
  assert.equal(debugEvents[0].code, "CHATGPT_422_RETRY");
});

test("ChatGPT 403 sets 5m cooldown, marks retryable, emits debug error, and attaches X-Agy-Debug-Error-Id", async () => {
  const mgr = new AccountProxyManager();
  mgr.clearDebugErrors();
  const fakeHttps = makeFakeHttpsRequest([
    { statusCode: 403, body: JSON.stringify({ detail: "Forbidden by edge" }) },
  ]);
  const res = makeMockRes();
  const result = await chatgptCos.handleChatGptProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqObj: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
    modelId: "gpt-6.3-astra",
    account: { id: "cg_1", accessToken: "tok_test_12345" },
    conversationId: "conv-403",
    res,
    httpsRequestImpl: fakeHttps,
    sentinelHeadersImpl: async () => ({}),
    onDebugError: mgr.makeDebugErrorEmitter({
      conversationId: "conv-403",
      provider: "chatgpt",
      backend: "chatgpt",
      model: "gpt-6.3-astra",
      account: "cg_1",
    }),
  });

  assert.equal(result.statusCode, 403);
  assert.equal(result.retryable, true);
  assert.equal(result.retryAfterMs, 5 * 60_000);
  assert.equal(res.statusCode, 403);
  const hdrId = res.getHeader("X-Agy-Debug-Error-Id");
  assert.ok(hdrId && hdrId.startsWith("err_"));
  const events = mgr.getDebugErrors({ conversationId: "conv-403" });
  assert.equal(events.length, 1);
  assert.equal(events[0].id, hdrId);
  assert.equal(events[0].code, "CHATGPT_FORBIDDEN");
  assert.equal(events[0].phase, "fatal");

  // Confirm accountProxy ChatGPT rotation includes 403 in skipWriteOnStatus and markCooldown
  const proxySrc = fs.readFileSync(
    path.resolve("patches/antigravity/accountProxy.js"),
    "utf8"
  );
  assert.ok(proxySrc.includes("skipWriteOnStatus: isLast ? [] : [429, 401, 403]"));
  assert.ok(proxySrc.includes("result.statusCode === 429 || result.statusCode === 401 || result.statusCode === 403"));
  assert.ok(proxySrc.includes("result?.statusCode === 403 && isLast && acct.id"));
});

test("remoteSyncHub syncs /sync/debug-errors GET, POST clear, and SSE debug-error broadcast", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sync-dbg-"));
  const mgr = new AccountProxyManager();
  mgr.clearDebugErrors();
  const hub = new RemoteSyncHubServer({
    accountManager: mgr,
    storagePath: path.join(tmpDir, "app_storage.json"),
    stateDir: tmpDir,
    hostName: "devbox-test",
  });

  const info = await hub.start();
  const client = new RemoteSyncClient({
    hostId: "devbox-test",
    hubInfo: { port: info.port, token: info.token, hostName: "devbox-test" },
    cachePath: null,
  });

  const receivedSse = [];
  client.onEvent((evt) => {
    if (evt?.type === "debug-error") {
      receivedSse.push(evt.data);
    }
  });

  try {
    await client.start();
    // Give SSE connection a moment to establish.
    await new Promise((r) => setTimeout(r, 120));

    const ev1 = mgr.recordDebugError({
      conversationId: "conv-1",
      provider: "minimax",
      backend: "minimax",
      model: "MiniMax-M2.5",
      statusCode: 500,
      code: "MM_500",
      error: "first remote error",
      phase: "fatal",
    });
    const ev2 = mgr.recordDebugError({
      conversationId: "conv-2",
      provider: "claude",
      backend: "claude",
      model: "claude-sonnet",
      statusCode: 429,
      code: "CL_429",
      error: "second remote error",
      phase: "retry",
    });

    // Wait briefly for SSE delivery.
    for (let i = 0; i < 20 && receivedSse.length < 2; i += 1) {
      await new Promise((r) => setTimeout(r, 25));
    }
    assert.equal(receivedSse.length, 2);
    assert.equal(receivedSse[0].id, ev1.id);
    assert.equal(receivedSse[1].id, ev2.id);

    // GET /sync/debug-errors returns newest first and supports conversationId filter.
    const allRes = await client.getDebugErrors({ limit: 50 });
    assert.equal(allRes.ok, true);
    assert.equal(allRes.count, 2);
    assert.equal(allRes.events[0].id, ev2.id);
    assert.equal(allRes.events[1].id, ev1.id);

    const filteredRes = await client.getDebugErrors({ limit: 50, conversationId: "conv-1" });
    assert.equal(filteredRes.ok, true);
    assert.equal(filteredRes.count, 1);
    assert.equal(filteredRes.events[0].id, ev1.id);

    // POST /sync/debug-errors/clear clears both hub and attached accountManager.
    const clearRes = await client.clearDebugErrors();
    assert.deepEqual(clearRes, { ok: true, cleared: true });
    assert.equal(mgr.getDebugErrors({ limit: 50 }).length, 0);

    const afterRes = await client.getDebugErrors({ limit: 50 });
    assert.deepEqual(afterRes, { ok: true, count: 0, events: [] });
  } finally {
    client.stop();
    await hub.stop();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
});

test("handleDebugErrorsProxyApi merges remote hub errors with local events deduped by id and newest first", async () => {
  customPatches.clearCachedRemoteDebugErrors();

  const sharedId = "err_shared_1";
  const localOlder = {
    id: "err_local_old",
    at: "2026-12-21T00:00:01.000Z",
    conversationId: "conv-x",
    trajectoryId: "conv-x",
    error: "local old",
  };
  const sharedLocal = {
    id: sharedId,
    at: "2026-12-21T00:00:02.000Z",
    conversationId: "conv-x",
    trajectoryId: "conv-x",
    error: "shared event",
  };
  const remoteNewest = {
    id: "err_remote_new",
    at: "2026-12-21T00:00:05.000Z",
    conversationId: "conv-x",
    trajectoryId: "conv-x",
    error: "remote newest",
  };
  const remoteSseCached = {
    id: "err_remote_sse",
    at: "2026-12-21T00:00:04.000Z",
    conversationId: "conv-y",
    trajectoryId: "conv-y",
    error: "remote sse",
  };

  customPatches.ingestRemoteDebugError("devbox", remoteSseCached);

  const calls = [];
  const fakeRemoteClient = {
    hostId: "devbox",
    requestJson: async (method, reqPath) => {
      calls.push({ method, reqPath });
      if (method === "GET" && reqPath.startsWith("/sync/debug-errors")) {
        return { ok: true, count: 2, events: [remoteNewest, sharedLocal] };
      }
      if (method === "POST" && reqPath === "/sync/debug-errors/clear") {
        return { ok: true, cleared: true };
      }
      throw new Error(`Unexpected call: ${method} ${reqPath}`);
    },
  };

  let localCleared = false;
  const forwardLocal = async (_port, _headers) => ({
    __agyProxyApi: true,
    ok: true,
    status: 200,
    data: { ok: true, count: 2, events: [sharedLocal, localOlder] },
    error: null,
  });

  const mergedRes = await customPatches.handleDebugErrorsProxyApi({
    apiPath: "/_agy/debug-errors?limit=10",
    method: "GET",
    senderCtx: { hostId: "devbox", client: fakeRemoteClient },
    forwardLocal,
    mgr: { cloudCodePort: 29413 },
  });

  assert.equal(mergedRes.ok, true);
  assert.equal(mergedRes.status, 200);
  assert.equal(mergedRes.data.count, 4);
  assert.deepEqual(
    mergedRes.data.events.map((e) => e.id),
    ["err_remote_new", "err_remote_sse", sharedId, "err_local_old"]
  );
  assert.deepEqual(calls[0], { method: "GET", reqPath: "/sync/debug-errors?limit=10" });

  // Clear forwards to both local and remote hub and clears the cached SSE ring.
  const clearRes = await customPatches.handleDebugErrorsProxyApi({
    apiPath: "/_agy/debug-errors",
    method: "POST",
    body: { action: "clear" },
    senderCtx: { hostId: "devbox", client: fakeRemoteClient },
    forwardLocal: async () => {
      localCleared = true;
      return { __agyProxyApi: true, ok: true, status: 200, data: { ok: true, cleared: true }, error: null };
    },
    mgr: { cloudCodePort: 29413 },
  });
  assert.equal(clearRes.ok, true);
  assert.equal(localCleared, true);
  assert.deepEqual(calls[1], { method: "POST", reqPath: "/sync/debug-errors/clear" });
  assert.equal(customPatches.getCachedRemoteDebugErrors("devbox").length, 0);
});

test("handlePersonaApiRequest strips query string so /_agy/persona/state?conversationId=... returns 200", async () => {
  const mgr = new AccountProxyManager({ skipDiskInit: true });
  let statusCode = 0;
  let body = "";
  const req = { method: "GET", url: "/_agy/persona/state?conversationId=test-123", headers: {} };
  const res = {
    writeHead(code) {
      statusCode = code;
    },
    end(chunk) {
      body += chunk ? String(chunk) : "";
    },
  };
  await mgr.handlePersonaApiRequest("/_agy/persona/state?conversationId=test-123", req, res, Buffer.alloc(0));
  assert.equal(statusCode, 200);
  const parsed = JSON.parse(body);
  assert.ok(Array.isArray(parsed.personas));
});
