import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const VOICE_MAIN_PATH = path.join(ROOT, "patches", "antigravity", "voiceAgentMain.js");
const ACCOUNT_PROXY_PATH = path.join(ROOT, "patches", "antigravity", "accountProxy.js");

const require = createRequire(import.meta.url);
const voiceAgent = require(VOICE_MAIN_PATH);
const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);

const SAMPLE_UUID = "11111111-2222-3333-4444-555555555555";
const OTHER_UUID = "aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee";
const VALID_TOKEN = "a".repeat(48);

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    buffer() {
      return Buffer.concat(chunks);
    },
    text() {
      return this.buffer().toString("utf8");
    },
    json() {
      return JSON.parse(this.text());
    },
  };
}

function makeMockReq(method, url, bodyObj = undefined) {
  const chunks =
    bodyObj === undefined
      ? []
      : [Buffer.from(typeof bodyObj === "string" ? bodyObj : JSON.stringify(bodyObj), "utf8")];
  const req = Readable.from(chunks);
  req.method = method;
  req.url = url;
  req.headers = bodyObj === undefined ? {} : { "content-type": "application/json" };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function withTempEnv(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-voice-test-"));
  const stateDir = path.join(tmpDir, "state");
  const configDir = path.join(tmpDir, "config");
  const xdgConfig = path.join(tmpDir, "xdg-config");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(configDir, { recursive: true });
  fs.mkdirSync(xdgConfig, { recursive: true });

  const prev = {
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    VOICE_AGENT_TOKEN_FILE: process.env.VOICE_AGENT_TOKEN_FILE,
  };
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = configDir;
  process.env.XDG_CONFIG_HOME = xdgConfig;
  delete process.env.VOICE_AGENT_TOKEN_FILE;

  const restore = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  };

  return Promise.resolve()
    .then(() => fn({ tmpDir, stateDir, configDir, xdgConfig }))
    .finally(restore);
}

async function startMockCompanion(expectedToken = VALID_TOKEN) {
  const calls = [];
  const events = [
    {
      id: 1,
      kind: "command.final",
      intent: "prompt",
      command: "Hey agent, run the tests",
      target: { conversationId: SAMPLE_UUID },
    },
    {
      id: 2,
      kind: "command.final",
      intent: "cancel",
      command: "Hey agent stop the agent",
      target: { conversationId: OTHER_UUID },
    },
  ];
  const server = http.createServer((req, res) => {
    const auth = req.headers.authorization || "";
    if (expectedToken && auth !== `Bearer ${expectedToken}`) {
      const errBuf = Buffer.from(JSON.stringify({ error: "unauthorized" }));
      res.writeHead(401, { "content-type": "application/json", "content-length": errBuf.length });
      res.end(errBuf);
      return;
    }
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const raw = Buffer.concat(chunks).toString("utf8");
      const parsedBody = raw ? JSON.parse(raw) : null;
      calls.push({ method: req.method, url: req.url, body: parsedBody });
      const send = (obj) => {
        const buf = Buffer.from(JSON.stringify(obj));
        res.writeHead(200, { "content-type": "application/json", "content-length": buf.length });
        res.end(buf);
      };
      if (req.url === "/healthz") {
        send({
          ok: true,
          recording: false,
          wakeActive: true,
          computeConnected: true,
          capture: { ready: true, state: { mode: "wake" } },
        });
      } else if (req.url.startsWith("/events")) {
        const u = new URL(req.url, "http://127.0.0.1");
        const after = Number(u.searchParams.get("after") || 0);
        const filtered = events.filter((e) => e.id > after);
        send({ events: filtered, cursor: events.at(-1)?.id || 0 });
      } else {
        send({ ok: true });
      }
    });
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  return {
    port,
    calls,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("default config matches Shared HTTP Contract and normalizes bounds", () => {
  assert.deepEqual(voiceAgent.DEFAULT_VOICE_AGENT_CONFIG, {
    enabled: true,
    wakeEnabled: true,
    wakeAction: "send",
    continuousJournal: false,
    emotionEnabled: true,
    cueEnabled: false,
    ttsEnabled: true,
    autoSpeak: false,
    ttsVoice: "af_heart",
    ttsSpeed: 1,
    retentionDays: 30,
    wakePhrase: "hey agent",
    wakePhrases: ["hey agent"],
    stopPhrase: "green apple",
    voiceAliases: [],
    wakeSensitivity: 0.6,
    companionPort: 18764,
    computeUrl: "http://127.0.0.1:18765",
    ttsVolume: 100,
    micGain: 100,
    chimeVolume: 70,
    masterMuted: false,
    inputDeviceId: "",
    outputDeviceId: "",
  });

  const normalized = voiceAgent.normalizeVoiceAgentConfig({
    wakeAction: "draft",
    ttsSpeed: 9,
    retentionDays: -5,
    companionPort: 99999,
    wakePhrase: "  yo agent  ",
    wakePhrases: ["yo agent", "hey mainframe", "YO AGENT"],
    stopPhrase: "   ",
    wakeSensitivity: 5,
    ttsVolume: 150,
    micGain: 500,
    chimeVolume: -10,
    masterMuted: true,
    autoSpeak: true,
    computeUrl: "http://127.0.0.1:19999/",
    voiceAliases: [
      { phrase: "run checks", action: "prompt", value: "run all tests" },
      { phrase: "RUN CHECKS", action: "draft", value: "dup" },
      { phrase: "halt now", action: "stop_agent", value: "" },
    ],
  });
  assert.equal(normalized.wakeAction, "draft");
  assert.equal(normalized.ttsSpeed, 2);
  assert.equal(normalized.retentionDays, 30);
  assert.equal(normalized.companionPort, 18764);
  assert.equal(normalized.wakePhrase, "yo agent");
  assert.deepEqual(normalized.wakePhrases, ["yo agent", "hey mainframe"]);
  assert.equal(normalized.stopPhrase, "green apple");
  assert.equal(normalized.wakeSensitivity, 1);
  assert.equal(normalized.ttsVolume, 100);
  assert.equal(normalized.micGain, 200);
  assert.equal(normalized.chimeVolume, 0);
  assert.equal(normalized.masterMuted, true);
  assert.equal(normalized.autoSpeak, true);
  assert.equal(normalized.computeUrl, "http://127.0.0.1:19999");
  assert.deepEqual(normalized.voiceAliases, [
    { phrase: "run checks", action: "prompt", value: "run all tests" },
    { phrase: "halt now", action: "stop_agent", value: "" },
  ]);
});

test("parseVoiceCommand handles wake, stop, summarize, and stop phrase variants", () => {
  const wakeOnly = voiceAgent.parseVoiceCommand("Hey agent.");
  assert.equal(wakeOnly.matched, true);
  assert.equal(wakeOnly.kind, "wake");
  assert.equal(wakeOnly.intent, "wake_only");

  const pluralPrompt = voiceAgent.parseVoiceCommand("Hey agents, check the build logs!");
  assert.equal(pluralPrompt.matched, true);
  assert.equal(pluralPrompt.kind, "command");
  assert.equal(pluralPrompt.intent, "prompt");
  assert.equal(pluralPrompt.command, "check the build logs!");

  const stopAgent = voiceAgent.parseVoiceCommand("Hey agent stop the agent");
  assert.equal(stopAgent.matched, true);
  assert.equal(stopAgent.intent, "cancel");

  const summarize = voiceAgent.parseVoiceCommand("Hey agent, summarize this chat.");
  assert.equal(summarize.matched, true);
  assert.equal(summarize.intent, "summary");

  const stopPhrase = voiceAgent.parseVoiceCommand("okay green apple please");
  assert.equal(stopPhrase.matched, true);
  assert.equal(stopPhrase.intent, "stop_phrase");
  assert.equal(stopPhrase.matchedPhrase, "green apple");

  const plain = voiceAgent.parseVoiceCommand("just a normal sentence");
  assert.equal(plain.matched, false);
  assert.equal(plain.intent, "none");

  const customWake = voiceAgent.parseVoiceCommand("yo mainframe, check status", {
    wakePhrases: ["hey agent", "yo mainframe"],
    stopPhrase: "green apple",
  });
  assert.equal(customWake.matched, true);
  assert.equal(customWake.intent, "prompt");
  assert.equal(customWake.command, "check status");

  const aliasCmd = voiceAgent.parseVoiceCommand("run checks", {
    voiceAliases: [{ phrase: "run checks", action: "prompt", value: "run node --test" }],
  });
  assert.equal(aliasCmd.matched, true);
  assert.equal(aliasCmd.intent, "prompt");
  assert.equal(aliasCmd.command, "run node --test");
});

test("extractConversationId supports Antigravity UUIDs and /c/<uuid> URLs", () => {
  assert.equal(voiceAgent.extractConversationId(SAMPLE_UUID), SAMPLE_UUID);
  assert.equal(voiceAgent.extractConversationId(`/c/${SAMPLE_UUID}`), SAMPLE_UUID);
  assert.equal(voiceAgent.extractConversationId(`http://127.0.0.1:4123/c/${SAMPLE_UUID}?tab=1`), SAMPLE_UUID);
  assert.equal(voiceAgent.extractConversationId(`local_${SAMPLE_UUID}`), SAMPLE_UUID);
  assert.equal(voiceAgent.extractConversationId({ url: `http://localhost:8000/c/${OTHER_UUID}` }), OTHER_UUID);
  assert.equal(voiceAgent.extractConversationId("not-a-uuid"), null);
});

test("loadCompanionToken discovers tokens in priority order and ignores short files", () =>
  withTempEnv(({ tmpDir, xdgConfig }) => {
    const primary = path.join(xdgConfig, "agentic-patches", "voice-agent", "token");
    const cuimod = path.join(xdgConfig, "cuimod-voice", "token");
    const dotState = path.join(tmpDir, ".state", "voice-agent", "token");

    fs.mkdirSync(path.dirname(dotState), { recursive: true });
    fs.writeFileSync(dotState, "s".repeat(40));
    assert.equal(voiceAgent.loadCompanionToken({ homeDir: tmpDir, modDir: tmpDir })?.token, "s".repeat(40));

    fs.mkdirSync(path.dirname(cuimod), { recursive: true });
    fs.writeFileSync(cuimod, "c".repeat(40));
    assert.equal(voiceAgent.loadCompanionToken({ homeDir: tmpDir, modDir: tmpDir })?.token, "c".repeat(40));

    fs.mkdirSync(path.dirname(primary), { recursive: true });
    fs.writeFileSync(primary, "short");
    assert.equal(voiceAgent.loadCompanionToken({ homeDir: tmpDir, modDir: tmpDir })?.token, "c".repeat(40));

    fs.writeFileSync(primary, "p".repeat(40));
    assert.equal(voiceAgent.loadCompanionToken({ homeDir: tmpDir, modDir: tmpDir })?.token, "p".repeat(40));

    const candidates = voiceAgent.getCandidateTokenPaths({ homeDir: tmpDir, modDir: tmpDir });
    assert.ok(candidates.some((p) => p.endsWith(path.join("agy-voice", "state", "token"))));
    assert.ok(candidates.some((p) => p.endsWith(path.join("agy-voice", "token"))));
  }));

test("/_agy/voice/* endpoints enforce contract, persist config, and talk to companion", () =>
  withTempEnv(async ({ xdgConfig }) => {
    const tokenPath = path.join(xdgConfig, "agentic-patches", "voice-agent", "token");
    fs.mkdirSync(path.dirname(tokenPath), { recursive: true });
    fs.writeFileSync(tokenPath, VALID_TOKEN);

    const companion = await startMockCompanion(VALID_TOKEN);
    try {
      const mgr = new AccountProxyManager();

      // GET config defaults
      const cfgRes1 = makeMockRes();
      await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/voice/config"), cfgRes1);
      assert.equal(cfgRes1.statusCode, 200);
      assert.equal(cfgRes1.json().ok, true);
      assert.equal(cfgRes1.json().config.wakePhrase, "hey agent");
      assert.equal(cfgRes1.json().config.companionPort, 18764);

      // POST config partial patch -> persists and syncs to companion
      const cfgRes2 = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("POST", "/_agy/voice/config", { companionPort: companion.port, wakeAction: "draft" }),
        cfgRes2
      );
      assert.equal(cfgRes2.statusCode, 200);
      assert.equal(cfgRes2.json().ok, true);
      assert.equal(cfgRes2.json().config.companionPort, companion.port);
      assert.equal(cfgRes2.json().config.wakeAction, "draft");
      assert.equal(mgr.getVoiceAgentConfig().companionPort, companion.port);
      assert.ok(companion.calls.some((c) => c.url === "/configure" && c.body.stopPhrase === "green apple"));

      // GET status online
      const statusRes = makeMockRes();
      await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/voice/status"), statusRes);
      assert.equal(statusRes.statusCode, 200);
      const statusJson = statusRes.json();
      assert.equal(statusJson.ok, true);
      assert.equal(statusJson.available, true);
      assert.equal(statusJson.companionConnected, true);
      assert.equal(statusJson.computeConnected, true);
      assert.equal(statusJson.wakeActive, true);
      assert.equal(statusJson.recording, false);
      assert.equal(statusJson.state, "wake");

      // POST dictation start/stop
      const dictStart = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("POST", "/_agy/voice/dictation", { action: "start", conversationId: SAMPLE_UUID }),
        dictStart
      );
      assert.equal(dictStart.statusCode, 200);
      assert.deepEqual(dictStart.json(), { ok: true, recording: true });

      const dictStop = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("POST", "/_agy/voice/dictation", { action: "stop", conversationId: SAMPLE_UUID }),
        dictStop
      );
      assert.equal(dictStop.statusCode, 200);
      assert.deepEqual(dictStop.json(), { ok: true, recording: false });

      // POST speak & stop-tts
      const speakRes = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("POST", "/_agy/voice/speak", { text: "Hello master", voice: "af_heart", speed: 1.1 }),
        speakRes
      );
      assert.equal(speakRes.statusCode, 200);
      assert.equal(speakRes.json().ok, true);
      assert.ok(companion.calls.some((c) => c.url === "/speak" && c.body.text === "Hello master"));

      const stopRes = makeMockRes();
      await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("POST", "/_agy/voice/stop-tts", {}), stopRes);
      assert.equal(stopRes.statusCode, 200);
      assert.equal(stopRes.json().ok, true);

      // GET events filtered by conversationId + ack
      const evRes = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("GET", `/_agy/voice/events?since=0&conversationId=${SAMPLE_UUID}`),
        evRes
      );
      assert.equal(evRes.statusCode, 200);
      const evJson = evRes.json();
      assert.equal(evJson.ok, true);
      assert.equal(evJson.events.length, 1);
      assert.equal(evJson.events[0].conversationId, SAMPLE_UUID);
      assert.equal(evJson.events[0].parsed.intent, "prompt");

      const ackRes = makeMockRes();
      await mgr.handleProxyRequest(
        "http://127.0.0.1:1",
        makeMockReq("POST", "/_agy/voice/events/ack", { cursor: 2 }),
        ackRes
      );
      assert.equal(ackRes.statusCode, 200);
      assert.equal(ackRes.json().ok, true);
    } finally {
      await companion.close();
    }
  }));

test("offline companion degrades gracefully without throwing", () =>
  withTempEnv(async () => {
    const mgr = new AccountProxyManager();
    const statusRes = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/voice/status"), statusRes);
    assert.equal(statusRes.statusCode, 200);
    const json = statusRes.json();
    assert.equal(json.ok, true);
    assert.equal(json.available, false);
    assert.equal(json.recording, false);
    assert.equal(json.wakeActive, false);
    assert.equal(json.companionConnected, false);
    assert.equal(json.computeConnected, false);
    assert.equal(json.state, "offline");
    assert.ok(json.error);

    const dictRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/voice/dictation", { action: "start" }),
      dictRes
    );
    assert.equal(dictRes.statusCode, 200);
    assert.equal(dictRes.json().ok, true);
    assert.equal(dictRes.json().recording, false);

    // /_agy/voice/tts returns 503 JSON when Kokoro compute server is offline
    const ttsRes = makeMockRes();
    await mgr.handleProxyRequest(
      "http://127.0.0.1:1",
      makeMockReq("POST", "/_agy/voice/tts", { text: "Hello", computeUrl: "http://127.0.0.1:1" }),
      ttsRes
    );
    assert.equal(ttsRes.statusCode, 503);
    assert.equal(ttsRes.json().ok, false);
    assert.equal(ttsRes.json().offline, true);
  }));
