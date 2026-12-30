import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  COS_TOOLS,
  cosRequest,
  detectX11Display,
  getCosConfigDir,
  handleRpcMessage,
  normalizeCosRootName,
  readCosControlApiCreds,
  sanitizeCosConfigFile,
  translateCosEvents,
} from "../patches/cos-mcp/server.mjs";

test("normalizeCosRootName and sanitizeCosConfigFile repair invalid COS root names safely", () => {
  assert.equal(normalizeCosRootName("holyWisp"), "holywisp");
  assert.equal(normalizeCosRootName("New user project"), "new-user-project");
  assert.equal(normalizeCosRootName("skills"), "skills-folder");
  assert.equal(normalizeCosRootName("holyWisp", new Set(["holywisp"])), "holywisp-2");
  assert.equal(normalizeCosRootName("a".repeat(50)).length, 32);
  assert.equal(normalizeCosRootName("a".repeat(32), new Set(["a".repeat(32)])).length, 32);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cos-sanitize-"));
  try {
    const cfgPath = path.join(tmpDir, "config.json");
    const original = {
      roots: [
        { name: "infra", path: "/home/dev/src/infra" },
        { name: "holyWisp", path: "/home/dev/src/holyWisp" },
        { name: "New Project", path: "/home/dev/src/new-project" },
        { name: "skills", path: "/home/dev/src/skills" },
      ],
      readOnly: false,
      tunnel: { kind: "openai", tunnelId: "tunnel_abc", binaryPath: "" },
    };
    fs.writeFileSync(cfgPath, `${JSON.stringify(original, null, 2)}\n`);

    const res1 = sanitizeCosConfigFile(tmpDir);
    assert.equal(res1.repaired, true);
    assert.equal(res1.fixes.length, 3);
    assert.ok(fs.existsSync(res1.backupPath));

    const repaired = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    assert.deepEqual(
      repaired.roots.map((r) => r.name),
      ["infra", "holywisp", "new-project", "skills-folder"]
    );
    assert.equal(repaired.tunnel.tunnelId, "tunnel_abc");

    // Idempotent on second call.
    const res2 = sanitizeCosConfigFile(tmpDir);
    assert.equal(res2.repaired, false);

    // Invalid JSON is never overwritten.
    fs.writeFileSync(cfgPath, "{broken");
    const res3 = sanitizeCosConfigFile(tmpDir);
    assert.equal(res3.repaired, false);
    assert.equal(res3.reason, "invalid_json");
    assert.equal(fs.readFileSync(cfgPath, "utf8"), "{broken");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("detectX11Display picks the newest X11 socket when DISPLAY is unset", () => {
  const prevDisplay = process.env.DISPLAY;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cos-x11-"));
  try {
    delete process.env.DISPLAY;
    const x10 = path.join(tmpDir, "X10");
    const x11 = path.join(tmpDir, "X11");
    fs.writeFileSync(x10, "");
    fs.writeFileSync(x11, "");
    fs.utimesSync(x10, 1000, 1000);
    fs.utimesSync(x11, 2000, 2000);
    assert.equal(detectX11Display(tmpDir), ":11");
  } finally {
    if (prevDisplay !== undefined) process.env.DISPLAY = prevDisplay;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("translateCosEvents converts COS events into Antigravity thoughts, toolCalls, workers, and timeline", () => {
  const events = [
    { seq: 1, position: 1, time: 1000, kind: "turn_start", source: "extension", turnId: "t-1" },
    {
      seq: 2,
      position: 2,
      time: 1100,
      kind: "user_message",
      source: "app",
      messageId: "u-1",
      message: { text: "Check server health", chars: 19, truncated: false },
    },
    {
      seq: 3,
      position: 3,
      time: 1200,
      kind: "page_tool",
      source: "extension",
      turnId: "t-1",
      label: "Inspecting local processes",
    },
    {
      seq: 4,
      position: 4,
      time: 1250,
      kind: "progress",
      source: "extension",
      turnId: "t-1",
      message: { text: "Planning command execution", chars: 26, truncated: false },
    },
    {
      seq: 5,
      position: 5,
      time: 1300,
      kind: "tool_call",
      source: "mcp",
      turnId: "t-1",
      tool: {
        callId: "c-1",
        name: "exec_command",
        outcome: "ok",
        durationMs: 142,
        attribution: "attributed",
        summary: { title: "Run health check", detail: "exit 0", metric: "142ms", tone: "ok", kind: "run" },
        args: { text: "{\"cmd\":\"uptime\"}", chars: 16, truncated: false },
        result: { text: "up 4 days", chars: 9, truncated: false },
        changes: [{ path: "src/app.js", added: 3, removed: 1 }],
      },
    },
    {
      seq: 6,
      position: 6,
      time: 1400,
      kind: "agent_message",
      source: "app",
      messageId: "w-1",
      from: "worker-1",
      to: "prime",
      delivery: "delivered",
      message: { text: "Worker finished checks", chars: 22, truncated: false },
    },
    {
      seq: 7,
      position: 7,
      time: 1500,
      kind: "assistant_message",
      source: "extension",
      turnId: "t-1",
      messageId: "a-1",
      final: false,
      state: "streaming",
      message: { text: "Checking...", chars: 11, truncated: false },
    },
    {
      seq: 8,
      position: 7,
      time: 1600,
      kind: "assistant_message",
      source: "extension",
      turnId: "t-1",
      messageId: "a-1",
      final: true,
      state: "final",
      resolvedModel: "gpt-6.3-astra-wm",
      message: { text: "Everything is healthy.", chars: 22, truncated: false },
    },
    { seq: 9, position: 9, time: 1700, kind: "turn_end", source: "extension", turnId: "t-1", outcome: "completed" },
  ];

  const translated = translateCosEvents(events);
  assert.equal(translated.eventCount, 9);
  assert.equal(translated.lastSeq, 9);
  assert.equal(translated.thoughts.length, 2);
  assert.equal(translated.thoughts[0].kind, "page_tool");
  assert.equal(translated.thoughts[1].kind, "progress");
  assert.equal(translated.toolCalls.length, 1);
  assert.equal(translated.toolCalls[0].name, "exec_command");
  assert.deepEqual(translated.toolCalls[0].args, { cmd: "uptime" });
  assert.equal(translated.toolCalls[0].durationMs, 142);
  assert.equal(translated.workers.length, 1);
  assert.equal(translated.workers[0].from, "worker-1");
  // Streaming draft + final revision of a-1 collapse into one message.
  assert.equal(translated.messages.length, 2);
  assert.equal(translated.latestAssistantText, "Everything is healthy.");
  assert.equal(translated.turnCompleted, true);
  assert.equal(translated.lastTurnOutcome, "completed");
  assert.ok(translated.timelineMarkdown.includes("> **Thought** (page_tool): Inspecting local processes"));
  assert.ok(translated.timelineMarkdown.includes("### Tool: `exec_command` (ok, 142ms)"));
  assert.ok(translated.timelineMarkdown.includes("### Worker `worker-1` -> `prime` (delivered)"));
  assert.ok(translated.timelineMarkdown.includes("### Assistant (final) [gpt-6.3-astra-wm]"));
});

test("cos-mcp JSON-RPC lifecycle, SSE streaming notifications, and strict Control API payloads", async () => {
  const token = "test-control-api-token";
  const receivedRequests = [];
  let streamHits = 0;

  const server = http.createServer((req, res) => {
    assert.equal(req.headers.authorization, `Bearer ${token}`);
    const url = new URL(req.url, "http://127.0.0.1");

    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const bodyRaw = Buffer.concat(chunks).toString("utf8");
      const body = bodyRaw ? JSON.parse(bodyRaw) : null;
      receivedRequests.push({ method: req.method, path: url.pathname, query: Object.fromEntries(url.searchParams), body });

      if (url.pathname === "/v1/sessions") {
        // COS strict query validation rejects projectId on GET /v1/sessions.
        assert.equal(url.searchParams.has("projectId"), false);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            sessions: [
              { id: "sess-1", projectId: "proj-a", title: "Alpha" },
              { id: "sess-2", projectId: "proj-b", title: "Beta" },
            ],
            total: 2,
            nextCursor: null,
          })
        );
        return;
      }

      if (url.pathname === "/v1/sessions/sess-1" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ session: { id: "sess-1", activeTurnId: "turn-live-1", title: "Alpha" } }));
        return;
      }

      if (url.pathname === "/v1/sessions/sess-1/stop" && req.method === "POST") {
        assert.equal(body.turnId, "turn-live-1");
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true, stopped: body.turnId }));
        return;
      }

      if (url.pathname === "/v1/sessions/sess-1/events" && req.method === "GET") {
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            total: 2,
            nextFrom: 10,
            events: [
              { seq: 8, position: 8, time: 100, kind: "page_tool", source: "extension", label: "Scanning repo" },
              {
                seq: 9,
                position: 9,
                time: 200,
                kind: "assistant_message",
                source: "extension",
                messageId: "m-9",
                final: true,
                state: "final",
                message: { text: "Done scanning", chars: 13, truncated: false },
              },
            ],
          })
        );
        return;
      }

      if (url.pathname === "/v1/inputs" && req.method === "POST") {
        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ input: { id: body.id, sessionId: body.sessionId || body.id, state: "queued" } }));
        return;
      }

      if (url.pathname === "/v1/sessions/sess-1/events/stream" && req.method === "GET") {
        streamHits += 1;
        res.writeHead(200, {
          "content-type": "text/event-stream; charset=utf-8",
          "cache-control": "no-store",
        });
        res.write(": stream open\n\n");
        if (streamHits === 1) {
          const ev1 = {
            seq: 10,
            position: 10,
            time: 300,
            kind: "page_tool",
            source: "extension",
            turnId: "t-2",
            label: "Thinking about patches",
          };
          res.write(`id: 10\nevent: page_tool\ndata: ${JSON.stringify(ev1)}\n\n`);
          // Simulate COS max_duration forcing reconnect.
          res.end(`event: end\ndata: ${JSON.stringify({ reason: "max_duration" })}\n\n`);
          return;
        }
        // Second connection picks up from seq 11.
        assert.equal(url.searchParams.get("from"), "11");
        const ev2 = {
          seq: 11,
          position: 11,
          time: 350,
          kind: "tool_call",
          source: "mcp",
          turnId: "t-2",
          tool: {
            callId: "tc-11",
            name: "read_file",
            outcome: "ok",
            durationMs: 12,
            summary: { title: "Read server.mjs" },
            args: { text: "{\"path\":\"server.mjs\"}", chars: 21, truncated: false },
            result: { text: "ok", chars: 2, truncated: false },
            changes: [],
          },
        };
        const ev3 = {
          seq: 12,
          position: 12,
          time: 400,
          kind: "assistant_message",
          source: "extension",
          turnId: "t-2",
          messageId: "m-12",
          final: true,
          state: "final",
          message: { text: "Patched cleanly.", chars: 16, truncated: false },
        };
        const ev4 = { seq: 13, position: 13, time: 410, kind: "turn_end", source: "extension", turnId: "t-2", outcome: "completed" };
        res.write(`id: 11\nevent: tool_call\ndata: ${JSON.stringify(ev2)}\n\n`);
        res.write(`id: 12\nevent: assistant_message\ndata: ${JSON.stringify(ev3)}\n\n`);
        res.write(`id: 13\nevent: turn_end\ndata: ${JSON.stringify(ev4)}\n\n`);
        res.end();
        return;
      }

      if (url.pathname.endsWith("/message") && req.method === "POST") {
        assert.deepEqual(body.messages, [{ to: "worker-1", text: "ping" }]);
        res.writeHead(202, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
        return;
      }

      if (url.pathname.endsWith("/ack") && req.method === "POST") {
        assert.deepEqual(body.messageIds, ["rep-1", "rep-2"]);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ acknowledged: body.messageIds }));
        return;
      }

      res.writeHead(404, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: "not_found" }));
    });
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const notifications = [];
  const state = {
    creds: { port, pid: process.pid, token },
    minLogLevel: "info",
    sendNotification: (n) => notifications.push(n),
  };

  try {
    const init = await handleRpcMessage({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, state);
    assert.equal(init.result.serverInfo.name, "chat-on-steroids");
    assert.ok(init.result.capabilities.logging);

    const setLog = await handleRpcMessage(
      { jsonrpc: "2.0", id: 2, method: "logging/setLevel", params: { level: "debug" } },
      state
    );
    assert.deepEqual(setLog.result, {});
    assert.equal(state.minLogLevel, "debug");

    const list = await handleRpcMessage({ jsonrpc: "2.0", id: 3, method: "tools/list", params: {} }, state);
    assert.equal(list.result.tools.length, COS_TOOLS.length);
    const names = list.result.tools.map((t) => t.name);
    assert.ok(names.includes("cos_session_events"));
    assert.ok(names.includes("cos_session_watch"));

    // Client-side projectId filtering on cos_sessions_list.
    const sessList = await handleRpcMessage(
      { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "cos_sessions_list", arguments: { projectId: "proj-a" } } },
      state
    );
    const sessData = JSON.parse(sessList.result.content[0].text);
    assert.equal(sessData.sessions.length, 1);
    assert.equal(sessData.sessions[0].id, "sess-1");

    // cos_session_events returns structured JSON + markdown block.
    const evResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "cos_session_events", arguments: { sessionId: "sess-1" } } },
      state
    );
    assert.equal(evResp.result.content.length, 2);
    const evData = JSON.parse(evResp.result.content[0].text);
    assert.equal(evData.thoughts[0].text, "Scanning repo");
    assert.equal(evData.latestAssistantText, "Done scanning");
    assert.ok(evResp.result.content[1].text.includes("Scanning repo"));

    // cos_send with wait:true + stream:true streams SSE across max_duration reconnect and emits MCP progress & logging notifications.
    const sendResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: {
          name: "cos_send",
          arguments: { sessionId: "sess-1", text: "Apply fix", wait: true, stream: true, timeoutMs: 5000 },
          _meta: { progressToken: "tok-42" },
        },
      },
      state
    );
    const sendData = JSON.parse(sendResp.result.content[0].text);
    assert.equal(streamHits, 2);
    assert.equal(sendData.stopReason, "turn_end");
    assert.equal(sendData.thoughts.length, 1);
    assert.equal(sendData.toolCalls.length, 1);
    assert.equal(sendData.toolCalls[0].name, "read_file");
    assert.equal(sendData.latestAssistantText, "Patched cleanly.");

    const progressNotes = notifications.filter((n) => n.method === "notifications/progress");
    const logNotes = notifications.filter((n) => n.method === "notifications/message");
    assert.ok(progressNotes.length >= 4, `expected >= 4 progress notifications, got ${progressNotes.length}`);
    assert.equal(progressNotes[0].params.progressToken, "tok-42");
    assert.ok(logNotes.length >= 4, `expected >= 4 log notifications, got ${logNotes.length}`);
    assert.equal(logNotes[0].params.logger, "chat-on-steroids");

    // cos_stop resolves activeTurnId automatically.
    const stopResp = await handleRpcMessage(
      { jsonrpc: "2.0", id: 7, method: "tools/call", params: { name: "cos_stop", arguments: { sessionId: "sess-1" } } },
      state
    );
    assert.equal(JSON.parse(stopResp.result.content[0].text).stopped, "turn-live-1");

    // Legacy worker message & ack shapes convert to COS strict schemas.
    const ownerUuid = "00000000-0000-4000-8000-000000000001";
    const msgResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 8,
        method: "tools/call",
        params: { name: "cos_workers_message", arguments: { ownerId: ownerUuid, workerId: "worker-1", text: "ping" } },
      },
      state
    );
    assert.equal(JSON.parse(msgResp.result.content[0].text).ok, true);

    const ackResp = await handleRpcMessage(
      {
        jsonrpc: "2.0",
        id: 9,
        method: "tools/call",
        params: { name: "cos_workers_ack", arguments: { ownerId: ownerUuid, reportIds: ["rep-1", "rep-2"] } },
      },
      state
    );
    assert.deepEqual(JSON.parse(ackResp.result.content[0].text).acknowledged, ["rep-1", "rep-2"]);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("readCosControlApiCreds supports COS_CONFIG_DIR, COS_CONTROL_API_ENDPOINT, and remote endpoint.json", async () => {
  const savedEnv = {
    CHAT_ON_STEROIDS_CONFIG_DIR: process.env.CHAT_ON_STEROIDS_CONFIG_DIR,
    COS_CONFIG_DIR: process.env.COS_CONFIG_DIR,
    COS_CONTROL_API_ENDPOINT: process.env.COS_CONTROL_API_ENDPOINT,
    COS_CONTROL_API_URL: process.env.COS_CONTROL_API_URL,
    COS_CONTROL_API_TOKEN: process.env.COS_CONTROL_API_TOKEN,
    COS_CONTROL_API_TOKEN_FILE: process.env.COS_CONTROL_API_TOKEN_FILE,
  };
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cos-remote-creds-"));
  const server = http.createServer((req, res) => {
    if (req.url === "/v1/health" && req.headers.authorization === "Bearer env-tok-123") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ ok: true, via: "env-endpoint" }));
      return;
    }
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "unauthorized" }));
  });

  try {
    delete process.env.CHAT_ON_STEROIDS_CONFIG_DIR;
    delete process.env.COS_CONTROL_API_ENDPOINT;
    delete process.env.COS_CONTROL_API_URL;
    delete process.env.COS_CONTROL_API_TOKEN;
    delete process.env.COS_CONTROL_API_TOKEN_FILE;

    // 1. COS_CONFIG_DIR with remote endpoint.json skips local PID ESRCH check.
    process.env.COS_CONFIG_DIR = tmpDir;
    assert.equal(getCosConfigDir("/unused"), path.resolve(tmpDir));
    const ctrlDir = path.join(tmpDir, "control-api");
    fs.mkdirSync(ctrlDir, { recursive: true });
    fs.writeFileSync(
      path.join(ctrlDir, "endpoint.json"),
      JSON.stringify({ host: "192.168.1.24", port: 44123, pid: 999999999, remote: true })
    );
    fs.writeFileSync(path.join(ctrlDir, "token"), "remote-tok-abc\n");

    const fileCreds = readCosControlApiCreds("/unused");
    assert.ok(fileCreds);
    assert.equal(fileCreds.host, "192.168.1.24");
    assert.equal(fileCreds.port, 44123);
    assert.equal(fileCreds.baseUrl, "http://192.168.1.24:44123");
    assert.equal(fileCreds.token, "remote-tok-abc");
    assert.equal(fileCreds.remote, true);

    // 2. COS_CONTROL_API_ENDPOINT + COS_CONTROL_API_TOKEN overrides file lookup and works with cosRequest.
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    process.env.COS_CONTROL_API_ENDPOINT = `http://127.0.0.1:${port}`;
    process.env.COS_CONTROL_API_TOKEN = "env-tok-123";

    const envCreds = readCosControlApiCreds("/unused");
    assert.ok(envCreds);
    assert.equal(envCreds.host, "127.0.0.1");
    assert.equal(envCreds.port, port);
    assert.equal(envCreds.token, "env-tok-123");
    assert.equal(envCreds.remote, true);

    const health = await cosRequest("GET", "/v1/health");
    assert.deepEqual(health, { ok: true, via: "env-endpoint" });
  } finally {
    for (const [k, v] of Object.entries(savedEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
