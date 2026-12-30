import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");

const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);

function makeMockRes() {
  let statusCode = 0;
  let headers = {};
  const chunks = [];
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = { ...hdrs };
    },
    end(chunk = "") {
      if (chunk) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
    },
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get rawBody() {
      return Buffer.concat(chunks).toString("utf8");
    },
    json() {
      return JSON.parse(this.rawBody || "{}");
    },
  };
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("GET /_agy/holywisp/envs coalesces concurrent requests, hits TTL cache, returns 304, and invalidates on up/destroy/ssh-sync", async () => {
  const dir = makeTempDir("agy-perf-hw-");
  const sshConfigPath = path.join(dir, "20-holywisp-envs.conf");
  let listCalls = 0;
  let profilesCalls = 0;
  let liveEnvs = [
    {
      id: "infra-1",
      owner: "dev",
      repo: "infra",
      state: "running",
      private_ip: "10.99.0.10",
      ssh_port: 22010,
      int_url: "https://infra-1.env.int.eli.gift/",
      vibeos_url: "https://vibeos.fracit.al/env/infra-1",
    },
  ];
  const sampleProfiles = [{ slug: "infra", toolchain: "ansible", path: "/home/dev/src/infra" }];

  const proxy = Object.create(AccountProxyManager.prototype);
  proxy.holywispBin = "/home/dev/.local/bin/holywisp";
  proxy.holywispSshConfigPath = sshConfigPath;
  proxy.holywispEnvsCacheTtlMs = 5_000;
  proxy._holywispEnvsCache = null;
  proxy._holywispEnvsInFlight = null;
  proxy._holywispEnvsGen = 0;
  proxy.holywispExecFile = (_bin, args, _opts, cb) => {
    if (args[0] === "env" && args[1] === "list") {
      listCalls += 1;
      setTimeout(() => cb(null, JSON.stringify(liveEnvs), ""), 25);
      return;
    }
    if (args[0] === "env" && args[1] === "profiles") {
      profilesCalls += 1;
      setTimeout(() => cb(null, JSON.stringify(sampleProfiles), ""), 25);
      return;
    }
    if (args[0] === "env" && args[1] === "up") {
      const slug = args[2];
      liveEnvs = [
        ...liveEnvs,
        {
          id: `${slug}-2`,
          owner: "dev",
          repo: slug,
          state: "running",
          private_ip: "10.99.0.11",
          ssh_port: 22011,
        },
      ];
      cb(null, `up ${slug}\n`, "");
      return;
    }
    if (args[0] === "env" && args[1] === "destroy") {
      const id = args[2];
      liveEnvs = liveEnvs.filter((e) => e.id !== id);
      cb(null, `destroyed ${id}\n`, "");
      return;
    }
    cb(new Error(`unexpected args: ${args.join(" ")}`), "", "");
  };

  try {
    // 5 concurrent GETs must coalesce into 1 env list + 1 env profiles invocation.
    const concurrentRes = Array.from({ length: 5 }, () => makeMockRes());
    await Promise.all(
      concurrentRes.map((res) =>
        proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "GET", headers: {} }, res, null)
      )
    );
    assert.equal(listCalls, 1, "expected 1 env list call across 5 concurrent GETs");
    assert.equal(profilesCalls, 1, "expected 1 env profiles call across 5 concurrent GETs");
    const firstEtag = concurrentRes[0].headers.ETag;
    assert.ok(firstEtag, "expected ETag header");
    const cacheStatuses = concurrentRes.map((r) => r.headers["X-Agy-Cache"]);
    assert.equal(cacheStatuses.filter((s) => s === "MISS").length, 1);
    assert.equal(cacheStatuses.filter((s) => s === "COALESCE").length, 4);
    for (const r of concurrentRes) {
      assert.equal(r.status, 200);
      assert.equal(r.json().envs.length, 1);
    }

    // Subsequent GET hits TTL cache with 0 new CLI calls.
    const hitRes = makeMockRes();
    await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "GET", headers: {} }, hitRes, null);
    assert.equal(hitRes.status, 200);
    assert.equal(hitRes.headers["X-Agy-Cache"], "HIT");
    assert.equal(listCalls, 1);
    assert.equal(profilesCalls, 1);

    // Matching If-None-Match returns 304 without body.
    const notModRes = makeMockRes();
    await proxy.handleHolywispApiRequest(
      "/_agy/holywisp/envs",
      { method: "GET", headers: { "if-none-match": firstEtag } },
      notModRes,
      null
    );
    assert.equal(notModRes.status, 304);
    assert.equal(notModRes.rawBody, "");
    assert.equal(notModRes.headers["X-Agy-Cache"], "HIT");
    assert.equal(listCalls, 1);

    // POST /envs/up invalidates cache immediately.
    const upRes = makeMockRes();
    await proxy.handleHolywispApiRequest(
      "/_agy/holywisp/envs/up",
      { method: "POST", headers: {} },
      upRes,
      Buffer.from(JSON.stringify({ repoOrName: "vibeos" }))
    );
    assert.equal(upRes.status, 200);
    assert.equal(proxy._holywispEnvsCache, null, "cache must be cleared after /envs/up");

    const afterUpRes = makeMockRes();
    await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "GET", headers: {} }, afterUpRes, null);
    assert.equal(afterUpRes.status, 200);
    assert.equal(afterUpRes.headers["X-Agy-Cache"], "MISS");
    assert.equal(afterUpRes.json().envs.length, 2);
    assert.equal(listCalls, 3); // 1 initial + 1 inside /up + 1 after invalidation

    // POST /envs/destroy invalidates cache immediately.
    const destroyRes = makeMockRes();
    await proxy.handleHolywispApiRequest(
      "/_agy/holywisp/envs/destroy",
      { method: "POST", headers: {} },
      destroyRes,
      Buffer.from(JSON.stringify({ id: "vibeos-2" }))
    );
    assert.equal(destroyRes.status, 200);
    assert.equal(proxy._holywispEnvsCache, null, "cache must be cleared after /envs/destroy");

    const afterDestroyRes = makeMockRes();
    await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "GET", headers: {} }, afterDestroyRes, null);
    assert.equal(afterDestroyRes.status, 200);
    assert.equal(afterDestroyRes.headers["X-Agy-Cache"], "MISS");
    assert.equal(afterDestroyRes.json().envs.length, 1);

    // POST /envs/ssh-sync invalidates cache immediately.
    const syncRes = makeMockRes();
    await proxy.handleHolywispApiRequest("/_agy/holywisp/envs/ssh-sync", { method: "POST", headers: {} }, syncRes, null);
    assert.equal(syncRes.status, 200);
    assert.equal(proxy._holywispEnvsCache, null, "cache must be cleared after /envs/ssh-sync");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("GET /_agy/providers/state caches serialized Buffer and ETag and invalidates on revision change", async () => {
  let buildCount = 0;
  const proxy = Object.create(AccountProxyManager.prototype);
  proxy.statusSeq = 1;
  proxy._agenticConfigRev = 0;
  proxy._providersStateCache = null;
  proxy._personaStateCache = new Map();
  proxy.listeners = new Set();
  proxy.providersStateCacheTtlMs = 2_000;
  proxy.getAiStudioProviderManager = () => ({
    listAccounts: () => ({ connected: false, catalog: [] }),
    refreshModels: async () => {},
  });
  proxy.buildProvidersStatePayload = () => {
    buildCount += 1;
    return {
      seq: proxy.statusSeq,
      claude: { accounts: [{ id: "c1" }] },
      opencode: { models: Array.from({ length: 40 }, (_, i) => ({ id: `m-${i}` })) },
    };
  };

  // First call builds and serializes once.
  const r1 = makeMockRes();
  await proxy.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, r1, null);
  assert.equal(r1.status, 200);
  assert.equal(r1.headers["X-Agy-Cache"], "MISS");
  assert.equal(buildCount, 1);
  const etag1 = r1.headers.ETag;
  assert.ok(etag1);

  // Repeated calls return identical payload with 0 rebuilds.
  for (let i = 0; i < 10; i += 1) {
    const r = makeMockRes();
    await proxy.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, r, null);
    assert.equal(r.status, 200);
    assert.equal(r.headers["X-Agy-Cache"], "HIT");
    assert.equal(r.rawBody, r1.rawBody);
  }
  assert.equal(buildCount, 1, "expected 0 redundant builds on cache hit");

  // If-None-Match returns 304.
  const r304 = makeMockRes();
  await proxy.handleProvidersApiRequest(
    "/_agy/providers/state",
    { method: "GET", headers: { "if-none-match": etag1 } },
    r304,
    null
  );
  assert.equal(r304.status, 304);
  assert.equal(r304.rawBody, "");
  assert.equal(buildCount, 1);

  // Revision bump invalidates cache.
  proxy.emitStateChange(false);
  const r2 = makeMockRes();
  await proxy.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, r2, null);
  assert.equal(r2.status, 200);
  assert.equal(r2.headers["X-Agy-Cache"], "MISS");
  assert.equal(buildCount, 2);
  assert.equal(r2.json().seq, 2);
});

test("GET /_agy/persona/state caches serialized Buffer per conversationId and invalidates on recordLastRoute", async () => {
  let buildCount = 0;
  const proxy = Object.create(AccountProxyManager.prototype);
  proxy.statusSeq = 1;
  proxy._agenticConfigRev = 0;
  proxy._lastRouteRev = 0;
  proxy._personaStateCache = new Map();
  proxy.personaStateCacheTtlMs = 1_500;
  proxy.getMinimaxLoginManager = () => ({ refreshAllLimits: async () => {} });
  proxy.getPersonaSettings = () => ({});
  proxy.buildPersonaStatePayload = (_override, cid) => {
    buildCount += 1;
    return {
      conversationId: String(cid || "").trim().toLowerCase(),
      routeRev: proxy._lastRouteRev,
      accounts: [],
      variants: [],
    };
  };

  const r1 = makeMockRes();
  await proxy.handlePersonaApiRequest(
    "/_agy/persona/state",
    { method: "GET", url: "/_agy/persona/state?conversationId=conv-a", headers: {} },
    r1,
    null
  );
  assert.equal(r1.status, 200);
  assert.equal(r1.headers["X-Agy-Cache"], "MISS");
  assert.equal(buildCount, 1);

  const rHit = makeMockRes();
  await proxy.handlePersonaApiRequest(
    "/_agy/persona/state",
    { method: "GET", url: "/_agy/persona/state?conversationId=conv-a", headers: {} },
    rHit,
    null
  );
  assert.equal(rHit.status, 200);
  assert.equal(rHit.headers["X-Agy-Cache"], "HIT");
  assert.equal(rHit.rawBody, r1.rawBody);
  assert.equal(buildCount, 1);

  // If-None-Match returns 304.
  const r304 = makeMockRes();
  await proxy.handlePersonaApiRequest(
    "/_agy/persona/state",
    {
      method: "GET",
      url: "/_agy/persona/state?conversationId=conv-a",
      headers: { "if-none-match": r1.headers.ETag },
    },
    r304,
    null
  );
  assert.equal(r304.status, 304);
  assert.equal(buildCount, 1);

  // recordLastRoute invalidates persona state cache.
  proxy.recordLastRoute("conv-a", { provider: "minimax", model: "minimax-m4" });
  const r2 = makeMockRes();
  await proxy.handlePersonaApiRequest(
    "/_agy/persona/state",
    { method: "GET", url: "/_agy/persona/state?conversationId=conv-a", headers: {} },
    r2,
    null
  );
  assert.equal(r2.status, 200);
  assert.equal(r2.headers["X-Agy-Cache"], "MISS");
  assert.equal(buildCount, 2);
  assert.equal(r2.json().routeRev, 1);
});

test("getAgenticConfig avoids redundant fs.readFileSync on cache hit", () => {
  const dir = makeTempDir("agy-perf-cfg-");
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = dir;
  const cfgPath = path.join(dir, "config.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({ accountMode: "local", personaMod: { region: "global" } }, null, 2) + "\n",
    "utf8"
  );

  let readCalls = 0;
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patchedRead(target, ...rest) {
    if (String(target) === cfgPath) readCalls += 1;
    return origReadFileSync.call(this, target, ...rest);
  };

  try {
    const proxy = Object.create(AccountProxyManager.prototype);
    proxy._agenticConfigCache = null;

    const c1 = proxy.getAgenticConfig();
    assert.equal(c1.accountMode, "local");
    assert.equal(readCalls, 1);

    for (let i = 0; i < 20; i += 1) {
      const ci = proxy.getAgenticConfig();
      assert.equal(ci, c1, "expected cached config reference on unchanged mtime/size");
    }
    assert.equal(readCalls, 1, "expected zero redundant readFileSync calls on cache hit");

    // External modification (size change) refreshes cache.
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ accountMode: "local", personaMod: { region: "cn" }, extraField: true }, null, 2) + "\n",
      "utf8"
    );
    const c2 = proxy.getAgenticConfig();
    assert.equal(c2.extraField, true);
    assert.equal(readCalls, 2);
  } finally {
    fs.readFileSync = origReadFileSync;
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("isBareGoalClearRequest reuses preParsed payload without re-parsing buffer", () => {
  const { isBareGoalClearRequest } = require(ACCOUNT_PROXY_PATH);
  const badBuf = Buffer.from("{not-valid-json", "utf8");
  const goalClearObj = {
    request: {
      contents: [{ role: "user", parts: [{ text: "/goal" }] }],
    },
  };
  const normalObj = {
    request: {
      contents: [{ role: "user", parts: [{ text: "hello world" }] }],
    },
  };
  assert.equal(isBareGoalClearRequest(badBuf, goalClearObj), true);
  assert.equal(isBareGoalClearRequest(badBuf, normalObj), false);
});

test("loadSystemPromptsStore caches disk reads by mtime/size and invalidates on save", () => {
  const { loadSystemPromptsStore, saveSystemPromptsStore } = require(ACCOUNT_PROXY_PATH);
  const dir = makeTempDir("agy-perf-sysprompt-");
  const storePath = path.join(dir, "system-prompts.json");
  fs.writeFileSync(
    storePath,
    JSON.stringify({
      version: 1,
      providers: {
        gemini: { builtinLines: ["line-1"], overrides: [], appended: [] },
      },
    }),
    "utf8"
  );

  let readCalls = 0;
  const origReadFileSync = fs.readFileSync;
  fs.readFileSync = function patchedRead(target, ...rest) {
    if (String(target) === storePath) readCalls += 1;
    return origReadFileSync.call(this, target, ...rest);
  };

  try {
    const s1 = loadSystemPromptsStore(storePath);
    assert.deepEqual(s1.providers.gemini.builtinLines, ["line-1"]);
    assert.equal(readCalls, 1);

    for (let i = 0; i < 15; i += 1) {
      const si = loadSystemPromptsStore(storePath);
      assert.deepEqual(si.providers.gemini.builtinLines, ["line-1"]);
    }
    assert.equal(readCalls, 1, "expected zero redundant readFileSync calls on system-prompts cache hit");

    s1.providers.gemini.builtinLines.push("line-2");
    saveSystemPromptsStore(s1, storePath);
    const s2 = loadSystemPromptsStore(storePath);
    assert.deepEqual(s2.providers.gemini.builtinLines, ["line-1", "line-2"]);
    assert.equal(readCalls, 2);
  } finally {
    fs.readFileSync = origReadFileSync;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("scheduleSaveProxyState debounces and writes proxy-state.json asynchronously", async () => {
  const dir = makeTempDir("agy-perf-pstate-");
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  process.env.AGY_ACCOUNT_STATE_DIR = dir;
  const stateFile = path.join(dir, "proxy-state.json");

  try {
    const proxy = Object.create(AccountProxyManager.prototype);
    proxy.isDaemon = true;
    proxy.autoSwitch = true;
    proxy.activeProfileOverride = "acct-a";
    proxy.disabledProfiles = new Set();
    proxy.disabledEmails = new Set();
    proxy.deletedProfiles = new Set();
    proxy.deletedEmails = new Set();
    proxy.suspended = new Map();
    proxy.cooldowns = new Map();
    proxy.modelCooldowns = new Map();
    proxy.hasLiveDaemonDiscovery = () => false;

    proxy.scheduleSaveProxyState(15);
    proxy.activeProfileOverride = "acct-b";
    proxy.scheduleSaveProxyState(15);
    assert.equal(fs.existsSync(stateFile), false, "debounced write must not block synchronously");

    await new Promise((r) => setTimeout(r, 80));
    assert.equal(fs.existsSync(stateFile), true, "debounced async write must land on disk");
    const written = JSON.parse(fs.readFileSync(stateFile, "utf8"));
    assert.equal(written.activeProfile, "acct-b");
  } finally {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("chatgptCos exposes keepAlive HTTPS agent, handles single-file cookie path, and preserves split UTF-8 SSE chunks", async () => {
  const chatgptCos = require(path.join(REPO_ROOT, "patches/antigravity/chatgptCos.js"));
  const { EventEmitter } = require("node:events");
  const crypto = require("node:crypto");

  assert.equal(chatgptCos.CHATGPT_HTTPS_AGENT?.keepAlive, true);

  // Single-file path argument must not iterate characters of the string.
  const dir = makeTempDir("agy-perf-cg-");
  const fakeDb = path.join(dir, "Cookies");
  fs.writeFileSync(fakeDb, "", "utf8");
  try {
    assert.equal(chatgptCos.readCosCookiesSafe(fakeDb), null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }

  // Optimized PoW produces valid gAAAAAB token with 16-element JSON array matching difficulty.
  const seed = "test-seed-42";
  const token = chatgptCos.solveChatGptSentinelPow(seed, "00");
  assert.ok(token.startsWith("gAAAAAB"));
  const b64 = token.slice("gAAAAAB".length);
  const decoded = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
  assert.equal(Array.isArray(decoded), true);
  assert.equal(decoded.length, 16);
  const hash = crypto.createHash("sha3-512").update(seed + b64).digest("hex");
  assert.ok(hash.slice(0, 2) <= "00");

  // Multi-byte UTF-8 emoji split across SSE TCP chunks must decode cleanly without U+FFFD.
  const fullLine = Buffer.from(
    `data: ${JSON.stringify({ o: "append", p: "/message/content/parts/0", v: "hi \u{1F680} ok" })}\n\n`,
    "utf8"
  );
  const emojiOffset = fullLine.indexOf(Buffer.from("\u{1F680}", "utf8"));
  const part1 = fullLine.subarray(0, emojiOffset + 2);
  const part2 = fullLine.subarray(emojiOffset + 2);

  const written = [];
  const mockRes = {
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead() {
      this.headersSent = true;
    },
    write(chunk) {
      written.push(String(chunk));
    },
    end() {
      this.writableEnded = true;
    },
    on() {},
    off() {},
  };
  const fakeHttpsRequest = (_url, _opts, cb) => {
    const req = new EventEmitter();
    req.write = () => {};
    req.end = () => {
      const upRes = new EventEmitter();
      upRes.statusCode = 200;
      upRes.headers = { "content-type": "text/event-stream" };
      cb(upRes);
      upRes.emit("data", part1);
      upRes.emit("data", part2);
      upRes.emit("end");
    };
    req.destroy = () => {};
    return req;
  };

  const result = await chatgptCos.handleChatGptProxyRequest({
    reqUrl: "/v1internal:streamGenerateContent?alt=sse",
    reqObj: { request: { contents: [{ role: "user", parts: [{ text: "ping" }] }] } },
    modelId: "gpt-6.3-astra",
    account: { id: "cg_1", accessToken: "tok_test" },
    res: mockRes,
    usageLogPath: "",
    httpsRequestImpl: fakeHttpsRequest,
    sentinelHeadersImpl: async () => ({}),
  });
  assert.equal(result.statusCode, 200);
  const combined = written.join("");
  assert.ok(combined.includes("hi \u{1F680} ok"), `expected intact UTF-8 emoji in SSE output, got: ${combined}`);
  assert.equal(combined.includes("\uFFFD"), false, "expected zero UTF-8 replacement characters");
});
