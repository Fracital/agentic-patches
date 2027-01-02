import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const PATCH_DIR = path.resolve(import.meta.dirname, "../patches/antigravity");
const ACCOUNT_PROXY_PATH = path.join(PATCH_DIR, "accountProxy.js");
const AGY_ACCOUNT_PATH = path.join(PATCH_DIR, "agy-account.mjs");

const {
  AccountProxyManager,
  MINIMAX_SKIP_WRITE_STATUSES,
  MINIMAX_TRANSIENT_MAX_RETRIES,
  MAX_QUOTA_COOLDOWN_MS,
  NATIVE_HTTPS_AGENT,
  isTransientMinimaxResult,
  isTransientReusedSocketError,
  readFileStatSig,
} = require(ACCOUNT_PROXY_PATH);
const {
  HOT_RELOAD_WATCH_FILES,
  resolveHotReloadWatchFiles,
  createHotReloadWatcher,
} = await import(AGY_ACCOUNT_PATH);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeIsolatedEnv(profileNames = ["acct-a", "acct-b"]) {
  const tmpDir = makeTempDir("agy-resilience-");
  const home = path.join(tmpDir, "home");
  const geminiDir = path.join(home, ".gemini");
  const stateDir = path.join(tmpDir, "state");
  const cfgDir = path.join(tmpDir, "cfg");
  const patchDir = path.join(tmpDir, "patch");
  for (const d of [home, geminiDir, stateDir, cfgDir, patchDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGY_STATE_DIR: process.env.AGY_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    AGY_PATCH_DIR: process.env.AGY_PATCH_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
  };

  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  delete process.env.AGY_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  process.env.AGY_PATCH_DIR = patchDir;
  process.env.XDG_CONFIG_HOME = path.join(home, ".config");
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(home, ".local", "state");

  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  for (const name of profileNames) {
    const pDir = path.join(stateDir, "profiles", name);
    fs.mkdirSync(pDir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(
      path.join(pDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: `${name}@example.com`,
        auth_method: "google",
        token: {
          access_token: `tok-${name}`,
          refresh_token: `ref-${name}`,
          expiry: futureExpiry,
        },
      }),
      { mode: 0o600 }
    );
  }
  if (profileNames.length > 0) {
    const first = profileNames[0];
    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        id_token_email: `${first}@example.com`,
        auth_method: "google",
        token: {
          access_token: `tok-${first}`,
          refresh_token: `ref-${first}`,
          expiry: futureExpiry,
        },
      }),
      { mode: 0o600 }
    );
    fs.writeFileSync(
      path.join(stateDir, "state.json"),
      JSON.stringify({
        mode: "auth-only",
        active_profile: first,
        active_email: `${first}@example.com`,
      }),
      { mode: 0o600 }
    );
  }

  return {
    tmpDir,
    home,
    geminiDir,
    stateDir,
    cfgDir,
    patchDir,
    cleanup() {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(tmpDir, { recursive: true, force: true });
    },
  };
}

function makeMockRes() {
  const chunks = [];
  const listeners = new Map();
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, new Set());
      listeners.get(ev).add(fn);
      return this;
    },
    off(ev, fn) {
      listeners.get(ev)?.delete(fn);
      return this;
    },
    once(ev, fn) {
      const wrap = (...args) => {
        this.off(ev, wrap);
        fn(...args);
      };
      return this.on(ev, wrap);
    },
    emit(ev, ...args) {
      for (const fn of [...(listeners.get(ev) || [])]) fn(...args);
    },
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    write(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      return true;
    },
    end(chunk) {
      if (chunk != null && typeof chunk !== "function") {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
      if (typeof chunk === "function") chunk();
    },
    text() {
      return Buffer.concat(chunks).toString("utf8");
    },
    json() {
      return JSON.parse(this.text() || "{}");
    },
  };
}

function makeMockReq(method, url, bodyObj = null, headers = {}) {
  const buf =
    bodyObj == null
      ? Buffer.alloc(0)
      : typeof bodyObj === "string"
        ? Buffer.from(bodyObj, "utf8")
        : Buffer.from(JSON.stringify(bodyObj), "utf8");
  const req = Readable.from(buf.length ? [buf] : []);
  req.method = method;
  req.url = url;
  req.headers = {
    ...(bodyObj == null ? {} : { "content-type": "application/json" }),
    ...headers,
  };
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

function httpGet(port, urlPath) {
  return new Promise((resolve, reject) => {
    const req = http.get(`http://127.0.0.1:${port}${urlPath}`, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts).toString("utf8") }));
    });
    req.on("error", reject);
  });
}

async function waitForProxyJson(proxyFile, pid, timeoutMs = 6000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const parsed = JSON.parse(fs.readFileSync(proxyFile, "utf8"));
      if (parsed && parsed.pid === pid && Number(parsed.port) > 0) return parsed;
    } catch {}
    await new Promise((r) => setTimeout(r, 40));
  }
  throw new Error(`Timed out waiting for ${proxyFile} for pid ${pid}`);
}

test("resolveHotReloadWatchFiles includes cosBridge.js and continuous watcher fires across multiple edits", async () => {
  const resolved = resolveHotReloadWatchFiles("/tmp/fake-base");
  for (const name of HOT_RELOAD_WATCH_FILES) {
    assert.ok(resolved.includes(path.join("/tmp/fake-base", name)));
  }
  assert.ok(resolved.includes(path.join("/tmp/fake-base", "cosBridge.js")));

  const dir = makeTempDir("agy-cont-watch-");
  const fileA = path.join(dir, "personaMod.js");
  fs.writeFileSync(fileA, "// v1\n", "utf8");
  const hits = [];
  const watcher = createHotReloadWatcher({
    files: [fileA],
    pollIntervalMs: 25,
    debounceMs: 25,
    continuous: true,
    onChange(info) {
      hits.push(info.changedFiles.slice());
    },
  });
  try {
    await new Promise((r) => setTimeout(r, 80));
    fs.writeFileSync(fileA, "// v2 changed\n", "utf8");
    await new Promise((r) => setTimeout(r, 140));
    fs.writeFileSync(fileA, "// v3 changed again\n", "utf8");
    await new Promise((r) => setTimeout(r, 140));
    assert.ok(hits.length >= 2, `expected continuous watcher to fire >=2 times, got ${hits.length}`);
  } finally {
    watcher.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("adoptRuntimeFrom swaps active handler in place while keeping listening socket open and finishing in-flight request", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const oldMgr = new AccountProxyManager();
  const newMgr = new AccountProxyManager();
  try {
    await oldMgr.ensureStarted({ preferredPort: 0, daemon: false });
    const boundPort = oldMgr.port;
    const origOldHandle = oldMgr.handleProxyRequest.bind(oldMgr);
    let inFlightStarted;
    const startedPromise = new Promise((r) => {
      inFlightStarted = r;
    });
    oldMgr.handleProxyRequest = async (upstream, req, res) => {
      if (req.url === "/_test/inflight") {
        inFlightStarted();
        await new Promise((r) => setTimeout(r, 120));
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("from-old-inflight");
        return;
      }
      if (req.url === "/_test/who") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("old");
        return;
      }
      return origOldHandle(upstream, req, res);
    };

    const origNewHandle = newMgr.handleProxyRequest.bind(newMgr);
    newMgr.handleProxyRequest = async (upstream, req, res) => {
      if (req.url === "/_test/who") {
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.end("new");
        return;
      }
      return origNewHandle(upstream, req, res);
    };

    const fakeHub = { accountManager: oldMgr };
    oldMgr.setSyncHub(fakeHub);

    const inflightReq = httpGet(boundPort, "/_test/inflight");
    await startedPromise;

    // Hot-swap while /_test/inflight is still running.
    newMgr.adoptRuntimeFrom(oldMgr);
    assert.equal(newMgr.port, boundPort);
    assert.equal(fakeHub.accountManager, newMgr);
    assert.equal(oldMgr.started, false);
    assert.equal(newMgr.started, true);

    const [inflightResp, whoResp] = await Promise.all([inflightReq, httpGet(boundPort, "/_test/who")]);
    assert.equal(inflightResp.status, 200);
    assert.equal(inflightResp.body, "from-old-inflight");
    assert.equal(whoResp.status, 200);
    assert.equal(whoResp.body, "new");
  } finally {
    await newMgr.stop().catch(() => {});
    await oldMgr.stop().catch(() => {});
    env.cleanup();
  }
});

test("agy-account daemon hot-reloads accountProxy.js in-place with zero socket drop and rolls back syntax errors", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const stageCopy = path.join(env.tmpDir, "patches");
  fs.mkdirSync(stageCopy, { recursive: true });
  for (const name of fs.readdirSync(PATCH_DIR)) {
    const src = path.join(PATCH_DIR, name);
    if (fs.statSync(src).isFile()) {
      fs.copyFileSync(src, path.join(stageCopy, name));
    }
  }
  const isoAgyPath = path.join(stageCopy, "agy-account.mjs");
  const isoProxyPath = path.join(stageCopy, "accountProxy.js");
  const origProxySrc = fs.readFileSync(isoProxyPath, "utf8");
  const proxyJsonPath = path.join(env.stateDir, "proxy.json");

  const child = spawn(process.execPath, [isoAgyPath, "proxy", "--daemon-child"], {
    stdio: ["ignore", "pipe", "pipe"],
    env: {
      ...process.env,
      AGY_ACCOUNT_STATE_DIR: env.stateDir,
      AGENTIC_PATCHES_CONFIG_DIR: env.cfgDir,
      AGY_PATCH_DIR: env.patchDir,
      HOME: env.home,
      AGY_PROXY_HOT_RELOAD_POLL_MS: "50",
      AGY_PROXY_HOT_RELOAD_DEBOUNCE_MS: "50",
    },
  });

  let stderrBuf = "";
  child.stderr.on("data", (d) => {
    stderrBuf += d.toString("utf8");
  });

  try {
    const meta = await waitForProxyJson(proxyJsonPath, child.pid);
    await new Promise((r) => setTimeout(r, 120));

    // Edit accountProxy.js cleanly and confirm same PID + same port stay live.
    fs.writeFileSync(isoProxyPath, `${origProxySrc}\n// hot-reload probe v2\n`, "utf8");
    const deadline1 = Date.now() + 5000;
    while (Date.now() < deadline1 && !stderrBuf.includes("hot-reloaded accountProxy.js in-place")) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.ok(stderrBuf.includes("hot-reloaded accountProxy.js in-place"), `missing reload log: ${stderrBuf}`);
    assert.equal(child.exitCode, null, "daemon must stay alive on accountProxy.js hot-reload");
    const probe1 = await httpGet(meta.port, "/_agy/health");
    assert.ok(probe1.status > 0, "listening socket must remain open after in-place reload");

    // Break accountProxy.js with a syntax error and confirm rollback keeps the port alive.
    fs.writeFileSync(isoProxyPath, "this is not valid javascript (((\n", "utf8");
    const deadline2 = Date.now() + 5000;
    while (Date.now() < deadline2 && !stderrBuf.includes("failed to reload accountProxy.js in-place")) {
      await new Promise((r) => setTimeout(r, 40));
    }
    assert.ok(stderrBuf.includes("failed to reload accountProxy.js in-place"), `missing rollback log: ${stderrBuf}`);
    assert.equal(child.exitCode, null, "daemon must stay alive when reloaded accountProxy.js has a syntax error");
    const probe2 = await httpGet(meta.port, "/_agy/health");
    assert.ok(probe2.status > 0, "listening socket must remain open after failed reload rollback");
  } finally {
    try {
      process.kill(child.pid, "SIGTERM");
    } catch {}
    await new Promise((r) => {
      const t = setTimeout(r, 2000);
      t.unref?.();
      child.once("exit", () => {
        clearTimeout(t);
        r();
      });
    });
    try {
      process.kill(child.pid, "SIGKILL");
    } catch {}
    env.cleanup();
  }
});

test("forwardOnce enforces bounded firstChunkTimeoutMs and records stage/reusedSocket diagnostics", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const mgr = new AccountProxyManager();
  let stallServer = null;
  try {
    stallServer = http.createServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.flushHeaders();
      // Intentionally send zero body bytes to trigger firstChunkTimeoutMs.
    });
    await new Promise((resolve) => stallServer.listen(0, "127.0.0.1", resolve));
    const stallPort = stallServer.address().port;

    const result = await mgr.forwardOnce(
      `http://127.0.0.1:${stallPort}`,
      { method: "POST", url: "/v1internal:streamGenerateContent", headers: {} },
      Buffer.from("{}"),
      "tok-acct-a",
      { timeoutMs: 2000, connectTimeoutMs: 500, firstChunkTimeoutMs: 120 }
    );
    assert.ok(result.networkError, "expected timeout networkError on stalled SSE body");
    assert.equal(result.networkDiag?.stage, "first_chunk");
    assert.equal(result.networkDiag?.errorCode, "ETIMEDOUT");
    assert.equal(result.networkDiag?.reusedSocket, false);
  } finally {
    if (stallServer) {
      stallServer.closeAllConnections?.();
      await new Promise((resolve) => stallServer.close(resolve));
    }
    env.cleanup();
  }
});

test("MiniMax transient retry rotates across accounts, retries single account on 503/thrown ECONNRESET, and never retries 400(2013)", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const mgr = new AccountProxyManager();
  const personaMod = require(path.join(PATCH_DIR, "personaMod.js"));
  const origHandle = personaMod.handleMinimaxProxyRequest;
  const origGetMgr = mgr.getMinimaxLoginManager.bind(mgr);
  try {
    assert.ok(MINIMAX_SKIP_WRITE_STATUSES.includes(502));
    assert.ok(MINIMAX_SKIP_WRITE_STATUSES.includes(503));
    assert.ok(MINIMAX_SKIP_WRITE_STATUSES.includes(504));
    assert.equal(isTransientMinimaxResult({ statusCode: 503, retryable: true }), true);
    assert.equal(isTransientMinimaxResult({ networkError: true }), true);
    assert.equal(isTransientMinimaxResult({ statusCode: 400, retryable: false }), false);
    assert.equal(isTransientMinimaxResult({ statusCode: 429, errorKind: "quota_exhausted" }), false);
    assert.equal(isTransientMinimaxResult({ statusCode: 429, errorKind: "rate_limit" }), true);
    assert.equal(isTransientReusedSocketError("ECONNRESET"), true);
    assert.equal(isTransientReusedSocketError("EINVAL"), false);

    // Case 1: Single account hits thrown ECONNRESET, then 503, then succeeds with 200.
    const calls = [];
    const seenSkipLists = [];
    mgr.getMinimaxLoginManager = () => ({
      getCandidateAccounts: async () => [{ id: "mm_1", authMode: "oauth", accessToken: "t1", region: "en" }],
      setActiveAccount() {},
      markAccountCooldown() {},
      forceRefreshAccount: async () => null,
    });
    personaMod.handleMinimaxProxyRequest = async (opts) => {
      calls.push(opts.accountId);
      seenSkipLists.push(opts.skipWriteOnStatus);
      if (calls.length === 1) {
        const err = new Error("socket hang up");
        err.code = "ECONNRESET";
        throw err;
      }
      if (calls.length === 2) {
        return { statusCode: 503, retryable: true, errorCode: "UPSTREAM_503", detail: "temp blip" };
      }
      opts.res.writeHead(200, { "Content-Type": "application/json" });
      opts.res.end(JSON.stringify({ ok: true }));
      return { statusCode: 200, retryable: false };
    };

    const res1 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "raw@minimax:MiniMax-M4",
        request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
      }),
      res1
    );
    assert.equal(res1.statusCode, 200, "single MiniMax account must recover after ECONNRESET + 503");
    assert.equal(calls.length, MINIMAX_TRANSIENT_MAX_RETRIES + 1);
    for (const list of seenSkipLists) {
      assert.ok(list.includes(502) && list.includes(503) && list.includes(504));
    }

    // Case 2: Multiple accounts rotate cleanly on 502 from first account.
    const rotated = [];
    mgr.getMinimaxLoginManager = () => ({
      getCandidateAccounts: async () => [
        { id: "mm_a", authMode: "oauth", accessToken: "ta", region: "en" },
        { id: "mm_b", authMode: "oauth", accessToken: "tb", region: "en" },
      ],
      setActiveAccount() {},
      markAccountCooldown() {},
      forceRefreshAccount: async () => null,
    });
    personaMod.handleMinimaxProxyRequest = async (opts) => {
      rotated.push(opts.accountId);
      if (opts.accountId === "mm_a") {
        return { statusCode: 502, retryable: true, errorCode: "UPSTREAM_502", detail: "bad gateway" };
      }
      opts.res.writeHead(200, { "Content-Type": "application/json" });
      opts.res.end(JSON.stringify({ ok: true, acct: opts.accountId }));
      return { statusCode: 200, retryable: false };
    };
    const res2 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "raw@minimax:MiniMax-M4",
        request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
      }),
      res2
    );
    assert.equal(res2.statusCode, 200);
    assert.deepEqual(rotated, ["mm_a", "mm_b"]);

    // Case 3: Non-transient 400 (2013) must NOT retry.
    let badReqCalls = 0;
    personaMod.handleMinimaxProxyRequest = async (opts) => {
      badReqCalls += 1;
      opts.res.writeHead(400, { "Content-Type": "application/json" });
      opts.res.end(JSON.stringify({ error: "invalid params 2013" }));
      return { statusCode: 400, retryable: false, errorCode: "2013" };
    };
    const res3 = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "raw@minimax:MiniMax-M4",
        request: { contents: [{ role: "user", parts: [{ text: "hi" }] }] },
      }),
      res3
    );
    assert.equal(res3.statusCode, 400);
    assert.equal(badReqCalls, 1);
  } finally {
    personaMod.handleMinimaxProxyRequest = origHandle;
    mgr.getMinimaxLoginManager = origGetMgr;
    env.cleanup();
  }
});

test("proxy-state.json persists modelCooldownSources, clamps oversized cooldowns, prunes expired entries, and clears stale quotaCache on 200", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  try {
    const statePath = path.join(env.stateDir, "proxy-state.json");
    const now = Date.now();
    const futureValid = now + 3600_000;
    const pastExpired = now - 60_000;
    const absurdFuture = now + MAX_QUOTA_COOLDOWN_MS * 10;

    fs.writeFileSync(
      statePath,
      JSON.stringify({
        autoSwitch: true,
        activeProfile: "acct-a",
        cooldowns: {
          "acct-a": absurdFuture,
          "acct-expired": pastExpired,
        },
        modelCooldowns: {
          "acct-a::gemini-4-neon-medium": futureValid,
          "acct-a::old-model": pastExpired,
        },
        modelCooldownSources: {
          "acct-a::gemini-4-neon-medium": "upstream_429",
          "acct-a::old-model": "quota_sync",
          "acct-a::orphan": "manual",
        },
      }),
      { mode: 0o600 }
    );

    const mgr = new AccountProxyManager();
    const sig = readFileStatSig(statePath);
    assert.equal(sig.split(":").length, 3, "readFileStatSig must include ino:mtimeMs:size");
    assert.ok(mgr.cooldowns.get("acct-a") <= now + MAX_QUOTA_COOLDOWN_MS + 1000);
    assert.equal(mgr.cooldowns.has("acct-expired"), false);
    assert.equal(mgr.modelCooldowns.has("acct-a::old-model"), false);
    assert.equal(mgr.modelCooldownSources.get("acct-a::gemini-4-neon-medium"), "upstream_429");
    assert.equal(mgr.modelCooldownSources.has("acct-a::orphan"), false);

    // Inject an expired entry directly and confirm buildProxyStateSnapshot prunes in-memory maps.
    mgr.modelCooldowns.set("acct-a::stale-mem", pastExpired);
    mgr.modelCooldownSources.set("acct-a::stale-mem", "quota_sync");
    const snap = mgr.buildProxyStateSnapshot();
    assert.equal(mgr.modelCooldowns.has("acct-a::stale-mem"), false);
    assert.equal(mgr.modelCooldownSources.has("acct-a::stale-mem"), false);
    assert.equal(snap.modelCooldownSources["acct-a::gemini-4-neon-medium"], "upstream_429");

    // clearCachedModelExhausted clears stale remainingFraction=0 in quotaCache.
    mgr.quotaCache = {
      fetchedAt: Date.now(),
      data: {
        accounts: [
          {
            name: "acct-a",
            models: [
              {
                modelId: "gemini-4-neon-medium",
                remainingFraction: 0,
                resetTime: new Date(futureValid).toISOString(),
              },
            ],
          },
        ],
      },
    };
    assert.ok(mgr.getCachedModelExhaustedResetMs("acct-a", "gemini-4-neon-medium", "gemini") > now);
    assert.equal(mgr.clearCachedModelExhausted("acct-a", "gemini-4-neon-medium"), true);
    assert.equal(mgr.getCachedModelExhaustedResetMs("acct-a", "gemini-4-neon-medium", "gemini"), 0);
  } finally {
    env.cleanup();
  }
});

test("reused socket ECONNRESET immediately evicts idle NATIVE_HTTPS_AGENT sockets", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const mgr = new AccountProxyManager();
  try {
    let destroyed = 0;
    const origFree = NATIVE_HTTPS_AGENT.freeSockets;
    const fakeSock = {
      destroy() {
        destroyed += 1;
      },
    };
    NATIVE_HTTPS_AGENT.freeSockets = { "fake:443:": [fakeSock] };
    let calls = 0;
    mgr.forwardOnce = async () => {
      calls += 1;
      if (calls === 1) {
        return {
          networkError: "read ECONNRESET",
          networkDiag: { stage: "headers", reusedSocket: true, errorCode: "ECONNRESET" },
        };
      }
      return {
        statusCode: 200,
        headers: { "content-type": "application/json" },
        initialRawBuffer: Buffer.from('{"ok":true}'),
        initialDecodedText: '{"ok":true}',
        stream: null,
        abort() {},
      };
    };
    const res = makeMockRes();
    await mgr.handleProxyRequest(
      "https://daily-cloudcode-pa.googleapis.com",
      makeMockReq("POST", "/v1internal:generateContent", {
        model: "gemini-4-neon-medium",
        request: { contents: [{ role: "user", parts: [{ text: "hello" }] }] },
      }),
      res
    );
    NATIVE_HTTPS_AGENT.freeSockets = origFree;
    assert.equal(res.statusCode, 200);
    assert.equal(destroyed, 1, "first reusedSocket ECONNRESET must evict idle pooled sockets immediately");
  } finally {
    env.cleanup();
  }
});
