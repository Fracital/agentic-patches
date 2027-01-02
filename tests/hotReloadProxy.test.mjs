import test from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const PERSONA_MOD_PATH = path.join(REPO_ROOT, "patches/antigravity/personaMod.js");
const CHATGPT_COS_PATH = path.join(REPO_ROOT, "patches/antigravity/chatgptCos.js");
const AGY_ACCOUNT_PATH = path.join(REPO_ROOT, "patches/antigravity/agy-account.mjs");
const CLI_PATH = fs.existsSync(path.join(REPO_ROOT, "bin/agentic-patches.mjs"))
  ? path.join(REPO_ROOT, "bin/agentic-patches.mjs")
  : "/home/dev/src/agentic-patches/bin/agentic-patches.mjs";

const {
  AccountProxyManager,
  discoverProfiles,
  loadSystemPromptsStore,
} = require(ACCOUNT_PROXY_PATH);
const personaMod = require(PERSONA_MOD_PATH);
const chatgptCos = require(CHATGPT_COS_PATH);
const { createHotReloadWatcher, HOT_RELOAD_WATCH_FILES } = await import(AGY_ACCOUNT_PATH);

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeIsolatedEnv(profileNames = ["acct-a", "acct-b"]) {
  const tmpDir = makeTempDir("agy-hot-reload-");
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

test("external disk edits to proxy-state.json, state.json, config.json, and system-prompts.json hot-reload immediately", async () => {
  const env = makeIsolatedEnv(["acct-a", "acct-b"]);
  try {
    const proxyStatePath = path.join(env.stateDir, "proxy-state.json");
    const accountStatePath = path.join(env.stateDir, "state.json");
    const cfgPath = path.join(env.cfgDir, "config.json");
    const sysPromptsPath = path.join(env.cfgDir, "system-prompts.json");

    fs.writeFileSync(
      proxyStatePath,
      JSON.stringify({ autoSwitch: true, activeProfile: "acct-a", disabledProfiles: [] }),
      { mode: 0o600 }
    );
    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ accountMode: "local", personaMod: { region: "global" } }),
      { mode: 0o600 }
    );
    fs.writeFileSync(
      sysPromptsPath,
      JSON.stringify({ version: 1, providers: { gemini: { builtinLines: ["v1"], overrides: [], appended: [] } } }),
      { mode: 0o600 }
    );

    const mgr = new AccountProxyManager();
    const s1 = mgr.getStatus();
    assert.equal(s1.autoSwitch, true);
    assert.equal(s1.activeProfile, "acct-a");
    assert.deepEqual(mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium"), ["acct-a", "acct-b"]);

    // Externally edit proxy-state.json on disk without touching mgr methods.
    fs.writeFileSync(
      proxyStatePath,
      JSON.stringify({
        autoSwitch: false,
        activeProfile: "acct-b",
        disabledProfiles: ["acct-a"],
        updatedAt: new Date(Date.now() + 5000).toISOString(),
      }),
      { mode: 0o600 }
    );

    const s2 = mgr.getStatus();
    assert.equal(s2.autoSwitch, false, "proxy-state.json autoSwitch must hot-reload immediately");
    assert.equal(s2.activeProfile, "acct-b", "proxy-state.json activeProfile must hot-reload immediately");
    assert.deepEqual(
      mgr.chooseCandidateOrder("gemini", "gemini-4-neon-medium"),
      ["acct-b"],
      "proxy-state.json disabledProfiles must hot-reload immediately"
    );

    // Externally edit state.json while _discoverProfilesCache is warm (< 10s TTL).
    const disc1 = discoverProfiles({ skipClaudeDesktop: true });
    assert.equal(disc1.diskActive, "acct-a");
    fs.writeFileSync(
      accountStatePath,
      JSON.stringify({
        mode: "auth-only",
        active_profile: "acct-b",
        active_email: "acct-b@example.com",
        extra: "hot-reload-check",
      }),
      { mode: 0o600 }
    );
    const disc2 = discoverProfiles({ skipClaudeDesktop: true });
    assert.equal(disc2.diskActive, "acct-b", "discoverProfiles must immediately reflect external state.json edit");

    // External edit to config.json must immediately bust GET /_agy/providers/state cache.
    let buildCount = 0;
    mgr.providersStateCacheTtlMs = 10_000;
    mgr.getAiStudioProviderManager = () => ({
      listAccounts: () => ({ connected: false, catalog: [] }),
      refreshModels: async () => {},
    });
    mgr.buildProvidersStatePayload = () => {
      buildCount += 1;
      return { region: mgr.getAgenticConfig().personaMod?.region || "" };
    };

    const r1 = makeMockRes();
    await mgr.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, r1, null);
    assert.equal(r1.headers["X-Agy-Cache"], "MISS");
    assert.equal(r1.json().region, "global");
    assert.equal(buildCount, 1);

    const rHit = makeMockRes();
    await mgr.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, rHit, null);
    assert.equal(rHit.headers["X-Agy-Cache"], "HIT");
    assert.equal(buildCount, 1);

    fs.writeFileSync(
      cfgPath,
      JSON.stringify({ accountMode: "local", personaMod: { region: "cn" }, changed: true }),
      { mode: 0o600 }
    );
    const r2 = makeMockRes();
    await mgr.handleProvidersApiRequest("/_agy/providers/state", { method: "GET", headers: {} }, r2, null);
    assert.equal(r2.headers["X-Agy-Cache"], "MISS", "external config.json edit must bust providers state cache");
    assert.equal(r2.json().region, "cn");
    assert.equal(buildCount, 2);

    // External edit to system-prompts.json reloads immediately.
    const sp1 = loadSystemPromptsStore(sysPromptsPath);
    assert.deepEqual(sp1.providers.gemini.builtinLines, ["v1"]);
    fs.writeFileSync(
      sysPromptsPath,
      JSON.stringify({ version: 1, providers: { gemini: { builtinLines: ["v1", "v2"], overrides: [], appended: [] } } }),
      { mode: 0o600 }
    );
    const sp2 = loadSystemPromptsStore(sysPromptsPath);
    assert.deepEqual(sp2.providers.gemini.builtinLines, ["v1", "v2"]);
  } finally {
    env.cleanup();
  }
});

test("external disk edits to personas/*.json and provider stores hot-reload immediately via (mtimeMs, size)", () => {
  const dir = makeTempDir("agy-hot-providers-");
  try {
    // 1. In-place edit to personas/*.json (dir mtime unchanged) must reload immediately within TTL.
    const personaDir = path.join(dir, "personas");
    fs.mkdirSync(personaDir, { recursive: true });
    const pFile = path.join(personaDir, "custom-hot.json");
    fs.writeFileSync(
      pFile,
      JSON.stringify({ id: "custom-hot", name: "Custom Hot", system: "Prompt version one." }),
      "utf8"
    );
    const loaded1 = personaMod.loadPersonas([personaDir]);
    assert.equal(loaded1.find((p) => p.id === "custom-hot")?.system, "Prompt version one.");

    fs.writeFileSync(
      pFile,
      JSON.stringify({ id: "custom-hot", name: "Custom Hot", system: "Prompt version two updated in place." }),
      "utf8"
    );
    const loaded2 = personaMod.loadPersonas([personaDir]);
    assert.equal(
      loaded2.find((p) => p.id === "custom-hot")?.system,
      "Prompt version two updated in place.",
      "in-place persona file edit must bypass dir-only fast path and reload immediately"
    );

    // 2. MiniMax accounts store
    const mmAuthPath = path.join(dir, "minimax-auth.json");
    const mmAccountsPath = path.join(dir, "minimax-accounts.json");
    fs.writeFileSync(
      mmAccountsPath,
      JSON.stringify({ version: 1, activeId: "mm_1", accounts: [{ id: "mm_1", label: "One", apiKey: "k1", inPool: true }] }),
      "utf8"
    );
    const mmMgr = personaMod.createMinimaxLoginManager({ authPath: mmAuthPath, accountsPath: mmAccountsPath });
    assert.equal(mmMgr.listAccounts().accounts.length, 1);
    fs.writeFileSync(
      mmAccountsPath,
      JSON.stringify({
        version: 1,
        activeId: "mm_2",
        accounts: [
          { id: "mm_1", label: "One", apiKey: "k1", inPool: true },
          { id: "mm_2", label: "Two", apiKey: "k2", inPool: true },
        ],
      }),
      "utf8"
    );
    assert.equal(mmMgr.listAccounts().accounts.length, 2);
    assert.equal(mmMgr.listAccounts().activeAccountId, "mm_2");

    // 3. Claude provider store
    const claudePath = path.join(dir, "claude-providers.json");
    fs.writeFileSync(
      claudePath,
      JSON.stringify({ version: 1, activeId: "cl_1", accounts: [{ id: "cl_1", label: "C1", accessToken: "t1", inPool: true }] }),
      "utf8"
    );
    const claudeMgr = personaMod.createClaudeProviderManager({ storePath: claudePath });
    assert.equal(claudeMgr.listAccounts().accounts.length, 1);
    fs.writeFileSync(
      claudePath,
      JSON.stringify({
        version: 1,
        activeId: "cl_2",
        accounts: [
          { id: "cl_1", label: "C1", accessToken: "t1", inPool: true },
          { id: "cl_2", label: "C2", accessToken: "t2", inPool: true },
        ],
      }),
      "utf8"
    );
    assert.equal(claudeMgr.listAccounts().accounts.length, 2);

    // 4. OpenCode provider store
    const ocPath = path.join(dir, "opencode-accounts.json");
    fs.writeFileSync(
      ocPath,
      JSON.stringify({ version: 1, activeId: "oc_1", accounts: [{ id: "oc_1", label: "O1", apiKey: "k1", inPool: true }] }),
      "utf8"
    );
    const ocMgr = personaMod.createOpencodeProviderManager({ storePath: ocPath, modelsJsonPath: path.join(dir, "missing-models.json") });
    assert.equal(ocMgr.listAccounts().accounts.length, 1);
    fs.writeFileSync(
      ocPath,
      JSON.stringify({
        version: 1,
        activeId: "oc_2",
        accounts: [
          { id: "oc_1", label: "O1", apiKey: "k1", inPool: true },
          { id: "oc_2", label: "O2", apiKey: "k2", inPool: true },
        ],
      }),
      "utf8"
    );
    assert.equal(ocMgr.listAccounts().accounts.length, 2);

    // 5. ChatGPT provider store
    const cgPath = path.join(dir, "chatgpt-accounts.json");
    fs.writeFileSync(
      cgPath,
      JSON.stringify({ version: 1, activeId: "cg_1", accounts: [{ id: "cg_1", label: "G1", accessToken: "t1", inPool: true }] }),
      "utf8"
    );
    const cgMgr = chatgptCos.createChatGptProviderManager({ storePath: cgPath, autoSyncCos: false, usageLogPath: "" });
    assert.equal(cgMgr.listAccounts().accounts.length, 1);
    fs.writeFileSync(
      cgPath,
      JSON.stringify({
        version: 1,
        activeId: "cg_2",
        accounts: [
          { id: "cg_1", label: "G1", accessToken: "t1", inPool: true },
          { id: "cg_2", label: "G2", accessToken: "t2", inPool: true },
        ],
      }),
      "utf8"
    );
    assert.equal(cgMgr.listAccounts().accounts.length, 2);

    // 6. TokenMaxxing accounts store
    const tmPath = path.join(dir, "tokenmaxxing-accounts.json");
    fs.writeFileSync(
      tmPath,
      JSON.stringify({ version: 1, activeId: "tm_1", accounts: [{ id: "tm_1", login: "u1", token: "tok1" }] }),
      "utf8"
    );
    const tmMgr = personaMod.createTokenmaxxingManager({ accountsPath: tmPath, usageLogPath: path.join(dir, "u.jsonl") });
    assert.equal(tmMgr.listAccounts().accounts.length, 1);
    fs.writeFileSync(
      tmPath,
      JSON.stringify({
        version: 1,
        activeId: "tm_2",
        accounts: [
          { id: "tm_1", login: "u1", token: "tok1" },
          { id: "tm_2", login: "u2", token: "tok2" },
        ],
      }),
      "utf8"
    );
    assert.equal(tmMgr.listAccounts().accounts.length, 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("createHotReloadWatcher detects mtime/size changes asynchronously and debounces rapid writes", async () => {
  assert.deepEqual(HOT_RELOAD_WATCH_FILES, [
    "accountProxy.js",
    "personaMod.js",
    "chatgptCos.js",
    "systemPromptPreamble.js",
    "orchestratorPolicer.js",
    "toolCompat.js",
  ]);
  const dir = makeTempDir("agy-watcher-");
  const fileA = path.join(dir, "accountProxy.js");
  const fileB = path.join(dir, "personaMod.js");
  fs.writeFileSync(fileA, "// v1\n", "utf8");
  fs.writeFileSync(fileB, "// v1\n", "utf8");

  let calls = 0;
  let changed = [];
  let resolveHit;
  const hitPromise = new Promise((r) => {
    resolveHit = r;
  });

  const watcher = createHotReloadWatcher({
    files: [fileA, fileB],
    pollIntervalMs: 30,
    debounceMs: 60,
    onChange(info) {
      calls += 1;
      changed = info.changedFiles;
      resolveHit(info);
    },
  });

  try {
    // Wait for initial baseline capture.
    await new Promise((r) => setTimeout(r, 80));
    assert.equal(calls, 0);

    // Mutate both files rapidly; debounce must coalesce into one trigger.
    fs.writeFileSync(fileA, "// v2 updated\n", "utf8");
    await new Promise((r) => setTimeout(r, 20));
    fs.writeFileSync(fileB, "// v2 updated too\n", "utf8");

    await Promise.race([
      hitPromise,
      new Promise((_, reject) => setTimeout(() => reject(new Error("watcher did not trigger")), 3000)),
    ]);
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(calls, 1, "rapid edits must debounce to a single hot-reload trigger");
    assert.ok(changed.includes(fileA), "changedFiles must include fileA");
  } finally {
    watcher.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("AccountProxyManager.stop({ gracefulDrainMs }) lets in-flight HTTP requests complete before closing", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const mgr = new AccountProxyManager();
  try {
    await mgr.ensureStarted({ preferredCloudCodePort: 0, preferredApiPort: 0, daemon: false });
    let requestStartedResolve;
    const requestStarted = new Promise((r) => {
      requestStartedResolve = r;
    });
    const origHandle = mgr.handleProxyRequest.bind(mgr);
    mgr.handleProxyRequest = async (upstream, req, res) => {
      if (req.url === "/_test/slow-stream") {
        requestStartedResolve();
        res.writeHead(200, { "Content-Type": "text/plain" });
        res.write("chunk-1:");
        await new Promise((r) => setTimeout(r, 150));
        res.end("chunk-2");
        return;
      }
      return origHandle(upstream, req, res);
    };

    const reqPromise = new Promise((resolve, reject) => {
      const req = http.get(`http://127.0.0.1:${mgr.port}/_test/slow-stream`, (res) => {
        const parts = [];
        res.on("data", (d) => parts.push(d));
        res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts).toString("utf8") }));
      });
      req.on("error", reject);
    });

    await requestStarted;
    const stopPromise = mgr.stop({ gracefulDrainMs: 2000 });
    const [resp] = await Promise.all([reqPromise, stopPromise]);
    assert.equal(resp.status, 200);
    assert.equal(resp.body, "chunk-1:chunk-2", "in-flight stream must complete cleanly during graceful drain");
  } finally {
    await mgr.stop().catch(() => {});
    env.cleanup();
  }
});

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

test("agy-account proxy daemon reloads in-place on SIGHUP and watched file change, and exits 0 in exit mode", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const watchedFile = path.join(env.tmpDir, "watched-runtime.js");
  fs.writeFileSync(watchedFile, "// baseline\n", "utf8");
  const proxyJsonPath = path.join(env.stateDir, "proxy.json");

  const spawnDaemon = (extraEnv = {}) =>
    spawn(process.execPath, [AGY_ACCOUNT_PATH, "proxy", "--daemon-child"], {
      stdio: ["ignore", "pipe", "pipe"],
      env: {
        ...process.env,
        AGY_ACCOUNT_STATE_DIR: env.stateDir,
        AGENTIC_PATCHES_CONFIG_DIR: env.cfgDir,
        AGY_PATCH_DIR: env.patchDir,
        HOME: env.home,
        AGY_PROXY_HOT_RELOAD_FILES: watchedFile,
        AGY_PROXY_HOT_RELOAD_POLL_MS: "50",
        AGY_PROXY_HOT_RELOAD_DEBOUNCE_MS: "50",
        AGY_PROXY_DRAIN_TIMEOUT_MS: "2000",
        ...extraEnv,
      },
    });

  try {
    // Case 1: SIGHUP reloads state in-place without exiting; SIGTERM shuts down cleanly with exit 0.
    const child1 = spawnDaemon();
    const exit1 = new Promise((resolve) => child1.once("exit", (code, signal) => resolve({ code, signal })));
    let child1Stderr = "";
    let resolveReloadLog;
    const reloadLogSeen = new Promise((resolve) => {
      resolveReloadLog = resolve;
    });
    child1.stderr.on("data", (chunk) => {
      child1Stderr += chunk.toString("utf8");
      if (child1Stderr.includes("[agy-account] reloaded account state and config in-place (SIGHUP)")) {
        resolveReloadLog();
      }
    });
    try {
      await waitForProxyJson(proxyJsonPath, child1.pid);
      process.kill(child1.pid, "SIGHUP");
      await Promise.race([
        reloadLogSeen,
        exit1.then((r) => {
          throw new Error(`daemon exited prematurely on SIGHUP (code=${r.code}, signal=${r.signal})`);
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("SIGHUP in-place reload log timeout")), 5000)),
      ]);
      assert.equal(child1.exitCode, null, "daemon must stay alive after SIGHUP");
      assert.equal(child1.signalCode, null, "daemon must not be terminated by SIGHUP");
      assert.doesNotThrow(() => process.kill(child1.pid, 0), "daemon pid must remain live after SIGHUP");

      process.kill(child1.pid, "SIGTERM");
      const res1 = await Promise.race([
        exit1,
        new Promise((_, reject) => setTimeout(() => reject(new Error("SIGTERM exit timeout")), 5000)),
      ]);
      assert.equal(res1.code, 0, "daemon must exit 0 on SIGTERM");
      assert.equal(res1.signal, null);
    } finally {
      try {
        process.kill(child1.pid, "SIGKILL");
      } catch {}
    }

    // Case 2: Watched JS file mtime/size change reloads in-place by default without exiting.
    const childInPlace = spawnDaemon();
    const exitInPlace = new Promise((resolve) => childInPlace.once("exit", (code, signal) => resolve({ code, signal })));
    let inPlaceStderr = "";
    let resolveFileReloadLog;
    const fileReloadLogSeen = new Promise((resolve) => {
      resolveFileReloadLog = resolve;
    });
    childInPlace.stderr.on("data", (chunk) => {
      inPlaceStderr += chunk.toString("utf8");
      if (inPlaceStderr.includes("reloaded account state and config in-place (file-change:")) {
        resolveFileReloadLog();
      }
    });
    try {
      await waitForProxyJson(proxyJsonPath, childInPlace.pid);
      await new Promise((r) => setTimeout(r, 120));
      fs.writeFileSync(watchedFile, "// hot-updated runtime patch\n", "utf8");
      await Promise.race([
        fileReloadLogSeen,
        exitInPlace.then((r) => {
          throw new Error(`daemon exited prematurely on file change in inplace mode (code=${r.code}, signal=${r.signal})`);
        }),
        new Promise((_, reject) => setTimeout(() => reject(new Error("file-change in-place reload log timeout")), 5000)),
      ]);
      assert.equal(childInPlace.exitCode, null, "daemon must stay alive on file change in default inplace mode");
      process.kill(childInPlace.pid, "SIGTERM");
      const resInPlace = await Promise.race([
        exitInPlace,
        new Promise((_, reject) => setTimeout(() => reject(new Error("SIGTERM exit timeout")), 5000)),
      ]);
      assert.equal(resInPlace.code, 0);
    } finally {
      try {
        process.kill(childInPlace.pid, "SIGKILL");
      } catch {}
    }

    // Case 3: Explicit AGY_PROXY_HOT_RELOAD_MODE=exit drains gracefully and exits 0.
    const child2 = spawnDaemon({ AGY_PROXY_HOT_RELOAD_MODE: "exit" });
    const exit2 = new Promise((resolve) => child2.once("exit", (code, signal) => resolve({ code, signal })));
    try {
      await waitForProxyJson(proxyJsonPath, child2.pid);
      // Let initial async stat baseline settle before editing the watched file.
      await new Promise((r) => setTimeout(r, 120));
      fs.writeFileSync(watchedFile, "// hot-updated runtime patch exit mode\n", "utf8");
      const res2 = await Promise.race([
        exit2,
        new Promise((_, reject) => setTimeout(() => reject(new Error("file-change exit timeout")), 5000)),
      ]);
      assert.equal(res2.code, 0, "daemon must exit 0 on watched JS file change in exit mode");
      assert.equal(res2.signal, null);
    } finally {
      try {
        process.kill(child2.pid, "SIGKILL");
      } catch {}
    }
  } finally {
    env.cleanup();
  }
});

test("bin/agentic-patches.mjs apply --live-only wires plugin sync and SIGHUP proxy reload", () => {
  const src = fs.readFileSync(CLI_PATH, "utf8");
  assert.ok(src.includes("sync-plugins.sh"), "apply must sync scripts/sync-plugins.sh when present");
  assert.ok(src.includes("proxy.json"), "apply must read agy-account proxy.json");
  assert.ok(src.includes("meta?.daemon !== true"), "apply must not SIGHUP non-daemon embedded Electron proxy");
  assert.ok(src.includes("embedded_non_daemon"), "apply must report embedded_non_daemon skip reason");
  assert.ok(src.includes('process.kill(pid, "SIGHUP")'), "apply must send non-fatal SIGHUP to live proxy PID");
});

test("minimaxRefreshTimer starts unconditionally in daemon mode with remoteSync disabled and cleans up on stop()", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const cfgPath = path.join(env.cfgDir, "config.json");
  fs.writeFileSync(
    cfgPath,
    JSON.stringify({
      accountMode: "local",
      remoteSync: { enabled: false, host: "" },
    }),
    { mode: 0o600 }
  );

  const daemonMgr = new AccountProxyManager();
  const nonDaemonMgr = new AccountProxyManager();
  try {
    // Non-daemon mode must not start the daemon refresh timer.
    await nonDaemonMgr.ensureStarted({ preferredPort: 0, daemon: false });
    assert.equal(nonDaemonMgr.isDaemon, false);
    assert.equal(nonDaemonMgr.minimaxRefreshTimer, null);
    await nonDaemonMgr.stop();

    // Daemon mode must start minimaxRefreshTimer even when remoteSync.enabled is false and host is empty.
    await daemonMgr.ensureStarted({ preferredPort: 0, daemon: true });
    assert.equal(daemonMgr.isDaemon, true);
    assert.equal(daemonMgr.remoteSyncTimer, null, "remoteSyncTimer stays null when remoteSync is disabled");
    assert.ok(daemonMgr.minimaxRefreshTimer, "minimaxRefreshTimer must start unconditionally in daemon mode");

    // Re-running scheduleRemoteSyncTimer with remoteSync disabled must not clear minimaxRefreshTimer.
    daemonMgr.scheduleRemoteSyncTimer();
    assert.ok(daemonMgr.minimaxRefreshTimer, "minimaxRefreshTimer must survive scheduleRemoteSyncTimer()");

    await daemonMgr.stop();
    assert.equal(daemonMgr.minimaxRefreshTimer, null, "minimaxRefreshTimer must be cleared in stop()");
  } finally {
    await nonDaemonMgr.stop().catch(() => {});
    await daemonMgr.stop().catch(() => {});
    env.cleanup();
  }
});

test("MiniMax allAuthExpired response surfaces authExpiredReason when present", async () => {
  const env = makeIsolatedEnv(["acct-a"]);
  const mgr = new AccountProxyManager();
  try {
    await mgr.ensureStarted({ preferredPort: 0, daemon: false });

    const sendMinimaxRequest = () =>
      new Promise((resolve, reject) => {
        const body = JSON.stringify({
          model: "raw@minimax:MiniMax-M2.5",
          request: { contents: [{ role: "user", parts: [{ text: "ping" }] }] },
        });
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port: mgr.port,
            path: "/v1internal:generateContent",
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "Content-Length": Buffer.byteLength(body),
            },
          },
          (res) => {
            const chunks = [];
            res.on("data", (d) => chunks.push(d));
            res.on("end", () => {
              const raw = Buffer.concat(chunks).toString("utf8");
              resolve({ status: res.statusCode, body: JSON.parse(raw || "{}") });
            });
          }
        );
        req.on("error", reject);
        req.end(body);
      });

    // Case 1: authExpiredReason present on pooled account must be surfaced.
    mgr.getMinimaxLoginManager = () => ({
      getCandidateAccounts: async () => [],
      getPoolStatus: () => ({
        totalPooled: 1,
        readyCount: 0,
        coolingCount: 1,
        exhaustedCount: 0,
        authExpiredCount: 1,
        earliestRetryAtMs: Date.now() + 60_000,
        retryAfterMs: 60_000,
        reason: "auth_expired",
      }),
      listAccounts: () => ({
        accounts: [
          {
            id: "mm_1",
            inPool: true,
            inCooldown: true,
            cooldownReason: "auth_expired",
            authExpired: true,
            authExpiredReason: "invalid_grant: refresh token revoked",
          },
        ],
      }),
    });

    const resWithReason = await sendMinimaxRequest();
    assert.equal(resWithReason.status, 400);
    assert.equal(resWithReason.body.errorCode, "MINIMAX_AUTH_EXPIRED");
    assert.equal(resWithReason.body.errorKind, "auth_expired");
    assert.equal(resWithReason.body.authExpiredReason, "invalid_grant: refresh token revoked");
    assert.ok(
      resWithReason.body.error.message.includes("invalid_grant: refresh token revoked"),
      `expected authExpiredReason in error.message, got: ${resWithReason.body.error.message}`
    );
    assert.ok(
      !resWithReason.body.error.message.includes("invalid access token"),
      "must not fall back to generic invalid access token message when authExpiredReason is set"
    );

    // Case 2: empty authExpiredReason falls back to the generic message.
    mgr.getMinimaxLoginManager = () => ({
      getCandidateAccounts: async () => [],
      getPoolStatus: () => ({
        totalPooled: 1,
        readyCount: 0,
        coolingCount: 1,
        exhaustedCount: 0,
        authExpiredCount: 1,
        earliestRetryAtMs: Date.now() + 60_000,
        retryAfterMs: 60_000,
        reason: "auth_expired",
      }),
      listAccounts: () => ({
        accounts: [
          {
            id: "mm_1",
            inPool: true,
            inCooldown: true,
            cooldownReason: "auth_expired",
            authExpired: true,
            authExpiredReason: "",
          },
        ],
      }),
    });

    const resFallback = await sendMinimaxRequest();
    assert.equal(resFallback.status, 400);
    assert.equal(resFallback.body.errorCode, "MINIMAX_AUTH_EXPIRED");
    assert.equal(resFallback.body.authExpiredReason, undefined);
    assert.ok(
      resFallback.body.error.message.includes("HTTP 401 (invalid access token)"),
      `expected fallback message, got: ${resFallback.body.error.message}`
    );
  } finally {
    await mgr.stop().catch(() => {});
    env.cleanup();
  }
});
