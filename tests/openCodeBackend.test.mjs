import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createOpenCodeBackend,
  DEFAULT_OPENCODE_SERVER_URL,
  extractOpenCodeTranscript,
  fetchOpenCodeFreeModels,
  OpenCodeBackend,
  OpenCodeBackendError,
  OPENCODE_FREE_CATALOG_URL,
  selectFreeModels,
} from "../patches/bridge/openCodeBackend.mjs";

const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });

function mockedFetch(routes) {
  const calls = [];
  const fetchFn = async (url, init) => {
    const u = new URL(url);
    const key = `${init.method} ${u.pathname}`;
    calls.push({ url, init, key });
    const handler = routes[key];
    if (!handler) throw new Error(`Unexpected request ${key}`);
    return typeof handler === "function" ? handler(url, init, calls) : handler;
  };
  return { fetchFn, calls };
}

function makeClient(fetchFn, opts = {}) {
  return new OpenCodeBackend({ fetchFn, env: {}, ...opts });
}

test("client defaults to loopback and honors OPENCODE_SERVER_URL", () => {
  const client = createOpenCodeBackend({ env: {}, fetchFn: async () => json({}) });
  assert.equal(client.baseUrl, DEFAULT_OPENCODE_SERVER_URL);
  assert.equal(
    createOpenCodeBackend({ env: { OPENCODE_SERVER_URL: "https://host.example/api/" }, fetchFn: async () => json({}) }).baseUrl,
    "https://host.example/api"
  );
  assert.throws(
    () => createOpenCodeBackend({ baseUrl: "http://user:secret@host.local", env: {} }),
    /without credentials/
  );
});

test("basic and bearer auth are configurable, and server errors never echo secrets", async () => {
  const basic = mockedFetch({ "GET /api/info": json({ status: "ok" }) });
  const client = makeClient(basic.fetchFn, {
    auth: { username: "robot", password: "super-secret" },
  });
  await client.info();
  assert.equal(
    basic.calls[0].init.headers.Authorization,
    `Basic ${Buffer.from("robot:super-secret").toString("base64")}`
  );

  const bearer = mockedFetch({ "GET /api/info": json({ error: { message: "my-private-token" } }, 401) });
  const tokenClient = makeClient(bearer.fetchFn, { token: "my-private-token" });
  await assert.rejects(tokenClient.info(), (err) => {
    assert.ok(err instanceof OpenCodeBackendError);
    assert.equal(err.code, "unauthorized");
    assert.equal(err.status, 401);
    assert.ok(!err.message.includes("my-private-token"));
    return true;
  });
  assert.equal(bearer.calls[0].init.headers.Authorization, "Bearer my-private-token");
});

test("v2 info is direct JSON while models and providers use {location,data}", async () => {
  const mock = mockedFetch({
    "GET /api/info": json({ version: "2.0.1", name: "OpenCode" }),
    "GET /api/model": json({
      location: { directory: "/project" },
      data: [{ id: "opencode/a", providerID: "opencode", modelID: "a" }],
    }),
    "GET /api/provider": json({ location: { directory: "/project" }, data: [{ id: "opencode" }] }),
  });
  const client = makeClient(mock.fetchFn);
  assert.equal((await client.info()).version, "2.0.1");
  assert.equal((await client.listModels({ location: "/project" })).data[0].modelID, "a");
  assert.equal((await client.listProviders()).data[0].id, "opencode");
  assert.equal(new URL(mock.calls[1].url).searchParams.get("location[directory]"), "/project");
});

test("v2 sessions list, creation, and model switching retain wire envelopes", async () => {
  const mock = mockedFetch({
    "GET /api/session": json({
      data: [{ id: "ses_1", title: "Sample" }],
      cursor: { next: "opaque", previous: null },
    }),
    "POST /api/session": json({ data: { id: "ses_new", title: "A title" } }),
    "POST /api/session/ses_new/model": new Response(null, { status: 204 }),
  });
  const client = makeClient(mock.fetchFn);
  const list = await client.listSessions({ limit: 5, order: "desc" });
  assert.equal(list.cursor.next, "opaque");
  assert.equal(new URL(mock.calls[0].url).searchParams.get("limit"), "5");
  const result = await client.createSession({
    title: "A title", model: { providerID: "opencode", id: "deepseek-v4.1-flash-free" },
  });
  assert.equal(result.data.id, "ses_new");
  assert.deepEqual(JSON.parse(mock.calls[1].init.body), {
    title: "A title",
    model: { id: "deepseek-v4.1-flash-free", providerID: "opencode" },
  });
  assert.equal(await client.switchModel("ses_new", { providerID: "opencode", id: "big-pickle" }), null);
  assert.deepEqual(JSON.parse(mock.calls[2].init.body), {
    model: { id: "big-pickle", providerID: "opencode" },
  });
});

test("live OpenCode 1.19.6 prompt wraps payload as {prompt:{text}}", async () => {
  const mock = mockedFetch({
    "POST /api/session/ses_1/prompt": json({ data: { id: "msg_1", admittedSeq: 1, sessionID: "ses_1" } }),
  });
  const result = await makeClient(mock.fetchFn).prompt("ses_1", "Hello world", { id: "msg_1" });
  assert.equal(result.data.admittedSeq, 1);
  assert.deepEqual(JSON.parse(mock.calls[0].init.body), { prompt: { text: "Hello world", id: "msg_1" } });
});

test("documented flat {text} prompt variant is retried only on rejected HTTP 400", async () => {
  let attempts = 0;
  const mock = mockedFetch({
    "POST /api/session/ses_1/prompt": () => {
      attempts++;
      return attempts === 1
        ? json({ error: { message: "Missing key prompt" } }, 400)
        : json({ data: { id: "msg_2", type: "user" } });
    },
  });
  const result = await makeClient(mock.fetchFn).prompt("ses_1", "Hello");
  assert.equal(result.data.id, "msg_2");
  assert.equal(mock.calls.length, 2);
  assert.deepEqual(JSON.parse(mock.calls[0].init.body), { prompt: { text: "Hello" } });
  assert.deepEqual(JSON.parse(mock.calls[1].init.body), { text: "Hello" });
});

test("prompt does not retry authentication failures or network errors", async () => {
  const mock = mockedFetch({
    "POST /api/session/ses_1/prompt": json({ error: "denied" }, 401),
  });
  await assert.rejects(makeClient(mock.fetchFn).prompt("ses_1", "Hello"), { code: "unauthorized" });
  assert.equal(mock.calls.length, 1);
});

test("wait and interrupt handle 204 empty responses", async () => {
  const mock = mockedFetch({
    "POST /api/experimental/session/ses_1/wait": new Response(null, { status: 204 }),
    "POST /api/session/ses_1/interrupt": new Response(null, { status: 204 }),
  });
  const client = makeClient(mock.fetchFn);
  assert.equal(await client.wait("ses_1"), null);
  assert.equal(await client.interrupt("ses_1"), null);
});

test("SPA fallback at experimental wait route is rejected as unsupported", async () => {
  const mock = mockedFetch({
    "POST /api/experimental/session/ses_1/wait":
      new Response("<!DOCTYPE html><html><title>OpenCode</title></html>", {
        status: 200,
        headers: { "Content-Type": "text/html; charset=utf-8" },
      }),
  });
  await assert.rejects(makeClient(mock.fetchFn).wait("ses_1"), (error) => {
    assert.equal(error.code, "unsupported_wait");
    assert.equal(error.status, 200);
    return true;
  });
});

test("extract transcript uses the v2 user.text and assistant.content text parts", () => {
  const messages = [
    { type: "system", id: "sys", text: "internal instruction" },
    { type: "user", id: "u1", time: { created: 1 }, text: "Hello" },
    { type: "assistant", id: "a1", model: { providerID: "opencode", id: "one" }, content: [
      { type: "reasoning", text: "hidden reasoning" },
      { type: "text", text: "Hi!" },
      { type: "tool", name: "bash", state: { input: "private input" } },
      { type: "text", text: "Can I help?" },
    ] },
    { type: "synthetic", text: "internal synthetic" },
    { type: "shell", command: "secret script" },
  ];
  const result = extractOpenCodeTranscript(messages);
  assert.equal(result.entries.length, 2);
  assert.equal(result.transcript, "User: Hello\n\nAssistant: Hi!\nCan I help?");
  assert.ok(!result.transcript.includes("hidden reasoning"));
  assert.ok(!result.transcript.includes("private input"));
  assert.equal(extractOpenCodeTranscript(messages, { includeSystem: true }).entries.length, 3);
});

test("getTranscript follows v2 cursor pagination and never invents message roles", async () => {
  const mock = mockedFetch({
    "GET /api/session/ses_1/message": (url) => {
      const cursor = new URL(url).searchParams.get("cursor");
      return cursor
        ? json({ data: [{ type: "assistant", id: "a", content: [{ type: "text", text: "Answer" }] }], cursor: { next: null } })
        : json({ data: [{ type: "user", id: "u", text: "Question" }], cursor: { next: "page2" } });
    },
  });
  const result = await makeClient(mock.fetchFn).getTranscript("ses_1");
  assert.equal(result.messages.length, 2);
  assert.equal(result.transcript, "User: Question\n\nAssistant: Answer");
  assert.equal(result.complete, true);
  assert.equal(new URL(mock.calls[1].url).searchParams.has("order"), false);
});

test("sendPrompt creates, queues, waits, and reads the reply using v2 semantics", async () => {
  const order = [];
  const mock = mockedFetch({
    "POST /api/session": () => { order.push("create"); return json({ data: { id: "ses_new" } }); },
    "POST /api/session/ses_new/prompt": () => {
      order.push("queue");
      return json({ data: { id: "msg_4", sessionID: "ses_new", admittedSeq: 1 } });
    },
    "POST /api/experimental/session/ses_new/wait": () => {
      order.push("wait");
      return new Response(null, { status: 204 });
    },
    "GET /api/session/ses_new/message": () => {
      order.push("messages");
      return json({
        data: [
          { type: "user", id: "u", text: "Question" },
          { type: "assistant", id: "a", content: [{ type: "text", text: "Final answer" }] },
        ],
        cursor: { next: null },
      });
    },
  });
  const result = await makeClient(mock.fetchFn).sendPrompt({ title: "New", text: "Question" });
  assert.deepEqual(order, ["create", "queue", "wait", "messages"]);
  assert.equal(result.sessionId, "ses_new");
  assert.equal(result.reply, "Final answer");
  assert.equal(result.prompt.admittedSeq, 1);
  assert.equal(result.completed, true);
  assert.equal(result.status, "completed");
});

test("sendPrompt reports admitted queued state when live 1.19.6 wait route is absent", async () => {
  const mock = mockedFetch({
    "POST /api/session/ses_1/prompt": () => json({ data: { id: "msg_6", admittedSeq: 1 } }),
    "POST /api/experimental/session/ses_1/wait": () =>
      new Response("<html>OpenCode SPA</html>", {
        status: 200, headers: { "Content-Type": "text/html" },
      }),
  });
  const response = await makeClient(mock.fetchFn).sendPrompt({ sessionId: "ses_1", text: "Hello" });
  assert.deepEqual({
    status: response.status, completed: response.completed, reply: response.reply,
    waitSupported: response.waitSupported, waitError: response.waitError,
  }, { status: "queued", completed: false, reply: null, waitSupported: false, waitError: "unsupported_wait" });
  assert.equal(mock.calls.length, 2);
  await assert.rejects(
    makeClient(mock.fetchFn).sendPrompt({
      sessionId: "ses_1", text: "Hello", allowQueuedOnUnsupportedWait: false,
    }),
    { code: "unsupported_wait" }
  );
});

test("other text/html API responses are invalid rather than accepted as JSON", async () => {
  const mock = mockedFetch({
    "GET /api/info": new Response("<html>not an API</html>", {
      status: 200, headers: { "Content-Type": "text/html" },
    }),
  });
  await assert.rejects(makeClient(mock.fetchFn).info(), { code: "invalid_response" });
});

test("external abort interrupts an active session and does not leak an arbitrary reason", async () => {
  const controller = new AbortController();
  const mock = mockedFetch({
    "POST /api/session/ses_1/prompt": json({ data: { id: "msg_5" } }),
    "POST /api/experimental/session/ses_1/wait": (_url, init) => {
      controller.abort(new Error("do-not-print-secret"));
      return new Promise((_resolve, reject) => {
        if (init.signal.aborted) reject(new Error("sensitive abort detail"));
        else init.signal.addEventListener("abort", () => reject(new Error("sensitive abort detail")));
      });
    },
    "POST /api/session/ses_1/interrupt": new Response(null, { status: 204 }),
  });
  const client = makeClient(mock.fetchFn);
  await assert.rejects(
    client.sendPrompt({ sessionId: "ses_1", text: "Hello", signal: controller.signal }),
    (err) => {
      assert.equal(err.code, "cancelled");
      assert.ok(!err.message.includes("secret"));
      assert.ok(!err.message.includes("sensitive"));
      return true;
    }
  );
  assert.equal(mock.calls.at(-1).key, "POST /api/session/ses_1/interrupt");
});

test("timeout aborts a hung request with a short actionable error", async () => {
  const client = makeClient((_url, init) => new Promise((_resolve, reject) => {
    init.signal.addEventListener("abort", () => reject(new Error("internal-token-data")));
  }), { timeoutMs: 5 });
  await assert.rejects(client.info(), (err) => {
    assert.equal(err.code, "timeout");
    assert.ok(!err.message.includes("internal-token-data"));
    return true;
  });
});

test("model list without v2 data envelope fails explicitly", async () => {
  const mock = mockedFetch({ "GET /api/model": json({ models: [{ id: "wrong-shape" }] }) });
  await assert.rejects(makeClient(mock.fetchFn).listModels(), { code: "invalid_response" });
});

function publicEntry(id, { input = 0, output = 0, canonical_id, type = "chat", context = 200000 } = {}) {
  return {
    id, name: id, type, ...(canonical_id !== undefined ? { canonical_id } : {}),
    cost: { text: { input: { price: input }, output: { price: output } } },
    limit: { context },
    capabilities: { reasoning: { supported: true }, tools: { supported: true } },
  };
}

test("curated free models are verified from live numeric zero input and output costs", () => {
  const preferred = [
    "deepseek-v4.1-flash-free", "mimo-v2.6-flash-free", "subq-savant-1.4-free",
    "nemotron-3.5-super-vl-free", "muse-ember-1.1-free", "hy4-flash-free",
    "flint-v1.1-free",
  ];
  const result = selectFreeModels({
    data: [
      ...preferred.map((id) => publicEntry(id, { canonical_id: "verified/" + id })),
      publicEntry("big-pickle"),
      publicEntry("decision-free", { type: "decision" }),
      publicEntry("name-says-free-but-paid", { input: 0.1 }),
      publicEntry("output-is-paid-free", { output: 1 }),
      { id: "no-prices", type: "chat" },
    ],
  }, { includeAllFree: true });
  assert.deepEqual(result.curated.map((m) => m.id), preferred);
  assert.equal(result.curated.length, 7);
  assert.equal(result.totalFree, 9);
  assert.equal(result.allFree.length, 9);
  assert.equal(result.curated.some((m) => m.type === "decision"), false);
  const stealthUnknown = result.allFree.find((m) => m.id === "big-pickle");
  assert.equal(stealthUnknown.canonical_id, null);
  assert.equal(stealthUnknown.canonicalKnown, false);
  assert.equal(stealthUnknown.identity, "unknown");
  assert.equal(result.restrictedToOpenCode, true);
  assert.ok(!("allFree" in selectFreeModels({ data: [] })));
});

test("public model catalog fetch never forwards local OpenCode auth and does not cache static data", async () => {
  let sequence = 0;
  const mock = mockedFetch({
    "GET /inference/v1/models": () => {
      sequence++;
      return json({ data: [publicEntry(sequence === 1 ? "first" : "second")] });
    },
  });
  const client = makeClient(mock.fetchFn, { token: "private-auth" });
  const first = await client.freeModels({ includeAllFree: true });
  const second = await fetchOpenCodeFreeModels({ fetchFn: mock.fetchFn, includeAllFree: true });
  assert.equal(first.allFree[0].id, "first");
  assert.equal(second.allFree[0].id, "second");
  assert.ok(mock.calls.every((call) => call.url === OPENCODE_FREE_CATALOG_URL));
  assert.ok(mock.calls.every((call) => !Object.hasOwn(call.init.headers, "Authorization")));
});

test("free catalog never fabricates entries if prices or response structure are unknown", async () => {
  const noPrices = selectFreeModels({ data: [publicEntry("looks-free", { output: 0.3 })] });
  assert.equal(noPrices.totalFree, 0);
  assert.equal(noPrices.curated.length, 0);
  await assert.rejects(
    fetchOpenCodeFreeModels({ fetchFn: async () => json({ free: ["invented"] }) }),
    { code: "invalid_response" }
  );
});
