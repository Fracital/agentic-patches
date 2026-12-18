import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import { PRELOAD_BRIDGE_SNIPPET } from "../core/asar.mjs";

const require = createRequire(import.meta.url);
const { AccountProxyManager, normalizePlanLabel } = require("../patches/antigravity/accountProxy.js");
const { mergeAccountStatuses } = require("../patches/antigravity/customPatches.js");
const { RemoteSyncHubServer } = require("../patches/antigravity/remoteSyncHub.js");

function withIsolatedEnv(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-plan-nick-"));
  const home = path.join(root, "home");
  const stateDir = path.join(root, "agy-state");
  const cfgDir = path.join(root, "agentic-cfg");
  const claudeStateDir = path.join(root, "claude-state");
  const claudeCfgDir = path.join(root, "claude-cfg");
  for (const d of [home, stateDir, cfgDir, claudeStateDir, claudeCfgDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGY_STATE_DIR: process.env.AGY_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    CLAUDE_ACCOUNT_STATE_DIR: process.env.CLAUDE_ACCOUNT_STATE_DIR,
    CLAUDE_STATE_DIR: process.env.CLAUDE_STATE_DIR,
    CLAUDE_DESKTOP_CONFIG_DIR: process.env.CLAUDE_DESKTOP_CONFIG_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
    AGY_UPSTREAM_CLOUD_CODE: process.env.AGY_UPSTREAM_CLOUD_CODE,
  };

  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  delete process.env.AGY_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  process.env.CLAUDE_ACCOUNT_STATE_DIR = claudeStateDir;
  delete process.env.CLAUDE_STATE_DIR;
  process.env.CLAUDE_DESKTOP_CONFIG_DIR = claudeCfgDir;
  process.env.XDG_CONFIG_HOME = path.join(home, ".config");
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(home, ".local", "state");

  const cleanup = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(root, { recursive: true, force: true });
  };

  return Promise.resolve()
    .then(() => fn({ root, home, stateDir, cfgDir, claudeStateDir, claudeCfgDir }))
    .finally(cleanup);
}

function writeAntigravityProfile(stateDir, name, email, accessToken = "tok-valid") {
  const dir = path.join(stateDir, "profiles", name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  fs.writeFileSync(
    path.join(dir, "jetski-standalone-oauth-token"),
    JSON.stringify({
      id_token_email: email,
      auth_method: "google",
      token: {
        access_token: accessToken,
        refresh_token: "ref-token",
        expiry: futureExpiry,
      },
    }),
    { mode: 0o600 }
  );
}

function writeClaudeProfile(claudeStateDir, name, email, extra = {}) {
  const dir = path.join(claudeStateDir, "profiles", name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  fs.writeFileSync(
    path.join(dir, "session.json"),
    JSON.stringify({
      email,
      sessionKey: "sk-ant-sid-1234567890",
      ...extra,
    }),
    { mode: 0o600 }
  );
}

test("normalizePlanLabel maps known Cloud Code and Claude tiers and rejects long unknown strings", () => {
  assert.equal(normalizePlanLabel("g1-ultra-tier"), "Ultra");
  assert.equal(normalizePlanLabel("Google AI Ultra"), "Ultra");
  assert.equal(normalizePlanLabel("g1-pro-tier"), "Pro");
  assert.equal(normalizePlanLabel("Google AI Pro"), "Pro");
  assert.equal(normalizePlanLabel("enterprise-seat"), "Enterprise");
  assert.equal(normalizePlanLabel("standard-tier"), "Standard");
  assert.equal(normalizePlanLabel("default_claude_max_20x"), "Max");
  assert.equal(normalizePlanLabel("claude_max"), "Max");
  assert.equal(normalizePlanLabel("free-tier"), "Free");
  assert.equal(normalizePlanLabel("Free Plan"), "Free");
  assert.equal(normalizePlanLabel("  Team  "), "Team");
  assert.equal(normalizePlanLabel("Gemini Code Assist"), "Gemini Code Assist");
  assert.equal(normalizePlanLabel("x".repeat(25)), null);
  assert.equal(normalizePlanLabel("   "), null);
  assert.equal(normalizePlanLabel(null), null);
  assert.equal(normalizePlanLabel(undefined), null);
});

test("setProfileNickname sets, updates, trims/caps, clears, and preserves unrelated config entries", () =>
  withIsolatedEnv(({ stateDir }) => {
    writeAntigravityProfile(stateDir, "alpha", "Alpha@Example.com");
    writeAntigravityProfile(stateDir, "beta", "beta@example.com");

    const mgr = new AccountProxyManager();
    mgr.saveAgenticConfig({
      accountNicknames: { beta: "Secondary" },
      accountPlans: { alpha: "Pro", beta: "Free" },
    });

    const st1 = mgr.setProfileNickname("alpha", "  Main Work  ");
    const alpha1 = st1.profiles.find((p) => p.name === "alpha");
    const beta1 = st1.profiles.find((p) => p.name === "beta");
    assert.equal(alpha1.nickname, "Main Work");
    assert.equal(alpha1.plan, "Pro");
    assert.equal(beta1.nickname, "Secondary");
    assert.equal(beta1.plan, "Free");
    assert.equal(st1.activePlan, "Pro");

    const cfgAfterSet = mgr.getAgenticConfig();
    assert.equal(cfgAfterSet.accountNicknames.alpha, "Main Work");
    assert.equal(cfgAfterSet.accountNicknames["alpha@example.com"], "Main Work");
    assert.equal(cfgAfterSet.accountNicknames.beta, "Secondary");

    // Partial save unrelated to nicknames/plans must keep both maps intact.
    mgr.saveAgenticConfig({ remoteSync: { enabled: true } });
    const cfgAfterPartial = mgr.getAgenticConfig();
    assert.equal(cfgAfterPartial.accountNicknames.alpha, "Main Work");
    assert.equal(cfgAfterPartial.accountNicknames.beta, "Secondary");
    assert.equal(cfgAfterPartial.accountPlans.alpha, "Pro");

    // Lookup and update by email (case-insensitive), with 64-char cap.
    const longNick = "N".repeat(80);
    const st2 = mgr.setProfileNickname("ALPHA@example.com", longNick);
    const alpha2 = st2.profiles.find((p) => p.name === "alpha");
    assert.equal(alpha2.nickname, "N".repeat(64));

    // Clearing deletes both profile name and email keys without disturbing other profiles.
    const st3 = mgr.setProfileNickname("alpha", "   ");
    const alpha3 = st3.profiles.find((p) => p.name === "alpha");
    assert.equal(alpha3.nickname, null);
    const cfgAfterClear = mgr.getAgenticConfig();
    assert.equal(Object.prototype.hasOwnProperty.call(cfgAfterClear.accountNicknames, "alpha"), false);
    assert.equal(
      Object.prototype.hasOwnProperty.call(cfgAfterClear.accountNicknames, "alpha@example.com"),
      false
    );
    assert.equal(cfgAfterClear.accountNicknames.beta, "Secondary");

    // Invalid non-email name should throw.
    assert.throws(() => mgr.setProfileNickname("../bad", "Oops"), /Invalid profile name/);
  }));

test("switchProfile supports opts.nickname alias", () =>
  withIsolatedEnv(async ({ stateDir }) => {
    writeAntigravityProfile(stateDir, "work", "work@example.com");
    const mgr = new AccountProxyManager();

    const stSet = await mgr.switchProfile("work", { nickname: "Office" });
    assert.equal(stSet.profiles.find((p) => p.name === "work").nickname, "Office");

    const stClear = await mgr.switchProfile("work", { nickname: "" });
    assert.equal(stClear.profiles.find((p) => p.name === "work").nickname, null);
  }));

test("getStatus exposes nickname, plan, and activePlan including Claude subscription plan", () =>
  withIsolatedEnv(({ stateDir, claudeStateDir }) => {
    writeAntigravityProfile(stateDir, "primary", "primary@example.com");
    writeClaudeProfile(claudeStateDir, "maxacct", "claude@example.com", {
      claudeAiOauth: {
        accessToken: "sk-ant-oat-123",
        rateLimitTier: "default_claude_max_20x",
      },
    });

    const mgr = new AccountProxyManager();
    mgr.saveAgenticConfig({
      accountPlans: { "primary@example.com": "Ultra" },
      accountNicknames: { "claude@example.com": "Claude Box" },
    });

    const st = mgr.getStatus();
    const primary = st.profiles.find((p) => p.name === "primary");
    const claude = st.profiles.find((p) => p.name === "claude-maxacct");
    assert.equal(primary.plan, "Ultra");
    assert.equal(primary.nickname, null);
    assert.equal(st.activePlan, "Ultra");
    assert.equal(claude.plan, "Max");
    assert.equal(claude.nickname, "Claude Box");
  }));

test("getUsageSummary queries loadCodeAssist, caches plans, persists them, and tolerates failures", () =>
  withIsolatedEnv(async ({ stateDir, claudeStateDir }) => {
    writeAntigravityProfile(stateDir, "acct1", "acct1@example.com", "tok-1");
    writeAntigravityProfile(stateDir, "acct2", "acct2@example.com", "tok-2");
    writeClaudeProfile(claudeStateDir, "proacct", "pro@example.com", {
      subscriptionType: "pro",
    });

    let loadCalls = 0;
    const seenBodies = [];
    const srv = http.createServer((req, res) => {
      const chunks = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        const auth = req.headers.authorization || "";
        if (req.url === "/v1internal:loadCodeAssist") {
          loadCalls += 1;
          seenBodies.push(JSON.parse(body || "{}"));
          if (auth.includes("tok-1")) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                currentTier: { id: "free-tier", name: "Free" },
                paidTier: { id: "g1-ultra-tier", name: "Google AI Ultra" },
              })
            );
            return;
          }
          res.writeHead(500, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ error: "boom" }));
          return;
        }
        if (req.url === "/v1internal:retrieveUserQuotaSummary") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify({ groups: [] }));
          return;
        }
        if (req.url === "/v1internal:retrieveUserQuota") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              buckets: [
                {
                  modelId: "gemini-2.5-pro",
                  tokenType: "REQUESTS",
                  remainingFraction: 0.75,
                  resetTime: new Date(Date.now() + 3600_000).toISOString(),
                },
              ],
            })
          );
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });

    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    try {
      const { port } = srv.address();
      process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${port}`;

      const mgr = new AccountProxyManager();
      mgr.getFreshAccessToken = async (name) => ({
        accessToken: name === "acct1" ? "tok-1" : "tok-2",
      });

      const summary = await mgr.getUsageSummary(true);
      const acct1 = summary.accounts.find((a) => a.name === "acct1");
      const acct2 = summary.accounts.find((a) => a.name === "acct2");
      const claude = summary.accounts.find((a) => a.name === "claude-proacct");

      assert.equal(acct1.plan, "Ultra");
      assert.equal(acct1.error, null);
      assert.equal(acct2.plan, null);
      assert.equal(acct2.error, null);
      assert.equal(claude.plan, "Pro");
      assert.equal(loadCalls, 2);
      assert.deepEqual(seenBodies[0], {
        metadata: { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" },
      });

      // Persisted into config so cold-start getStatus() sees it immediately.
      const freshMgr = new AccountProxyManager();
      const coldSt = freshMgr.getStatus();
      assert.equal(coldSt.profiles.find((p) => p.name === "acct1").plan, "Ultra");
      assert.equal(coldSt.activePlan, "Ultra");

      // Second forceRefresh of quota while clearing quotaCache only should reuse 15-min planCache.
      mgr.quotaCache = null;
      const callsBefore = loadCalls;
      await mgr.getUsageSummary(false);
      // acct1 is cached, acct2 failed so it is retried.
      assert.equal(loadCalls - callsBefore, 1);
    } finally {
      await new Promise((resolve) => srv.close(resolve));
    }
  }));

test("mergeAccountStatuses preserves nickname, plan, and activePlan across remote and local", () => {
  const remoteSt = {
    activeProfile: "work",
    activeEmail: "work@example.com",
    activePlan: null,
    profiles: [
      {
        name: "work",
        email: "work@example.com",
        authMethod: "google",
        hasCredentials: true,
        inPool: true,
        active: true,
        nickname: null,
        plan: "Ultra",
      },
      {
        name: "disabled-acct",
        email: "dis@example.com",
        authMethod: "google",
        hasCredentials: true,
        inPool: false,
        active: false,
        nickname: "Old Remote",
        plan: null,
      },
    ],
  };

  const localSt = {
    activeProfile: "other",
    activeEmail: "other@example.com",
    activePlan: "Free",
    profiles: [
      {
        name: "work",
        email: "work@example.com",
        authMethod: "google",
        hasCredentials: true,
        inPool: true,
        active: false,
        nickname: "Work Local",
        plan: null,
      },
      {
        name: "disabled-acct",
        email: "dis@example.com",
        authMethod: "google",
        hasCredentials: true,
        inPool: true,
        active: false,
        nickname: null,
        plan: "Pro",
      },
    ],
  };

  const merged = mergeAccountStatuses(remoteSt, localSt);
  const work = merged.profiles.find((p) => p.name === "work");
  const dis = merged.profiles.find((p) => p.name === "disabled-acct");

  assert.equal(work.nickname, "Work Local");
  assert.equal(work.plan, "Ultra");
  assert.equal(dis.inPool, false);
  assert.equal(dis.nickname, "Old Remote");
  assert.equal(dis.plan, "Pro");
  assert.equal(merged.activePlan, "Ultra");

  // Remote activePlan wins when present.
  const mergedRemoteActivePlan = mergeAccountStatuses(
    { ...remoteSt, activePlan: "Enterprise" },
    localSt
  );
  assert.equal(mergedRemoteActivePlan.activePlan, "Enterprise");

  // Cleared on both sides stays null.
  const mergedCleared = mergeAccountStatuses(
    {
      activeProfile: "work",
      activeEmail: "work@example.com",
      activePlan: null,
      profiles: [{ name: "work", email: "work@example.com", authMethod: "google", hasCredentials: true, inPool: true, active: true, nickname: null, plan: null }],
    },
    {
      activeProfile: "other",
      activeEmail: "other@example.com",
      activePlan: "Free",
      profiles: [{ name: "work", email: "work@example.com", authMethod: "google", hasCredentials: true, inPool: true, active: false, nickname: null, plan: null }],
    }
  );
  assert.equal(mergedCleared.profiles[0].nickname, null);
  assert.equal(mergedCleared.activePlan, null);
});

test("RemoteSyncHubServer POST /account/nickname delegates to accountManager.setProfileNickname", () =>
  withIsolatedEnv(async ({ root }) => {
    const calls = [];
    const hub = new RemoteSyncHubServer({
      storagePath: path.join(root, "app_storage.json"),
      stateDir: path.join(root, "sync-state"),
      accountManager: {
        setProfileNickname: (name, nickname) => {
          calls.push({ name, nickname });
          return { ok: true, name, nickname };
        },
      },
    });
    const info = await hub.start();
    try {
      const resp = await fetch(`http://127.0.0.1:${info.port}/account/nickname`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${info.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ name: "work", nickname: "Main" }),
      });
      assert.equal(resp.status, 200);
      const body = await resp.json();
      assert.deepEqual(body, { ok: true, name: "work", nickname: "Main" });
      assert.deepEqual(calls, [{ name: "work", nickname: "Main" }]);
    } finally {
      await hub.stop();
    }
  }));

test("PRELOAD_BRIDGE_SNIPPET exposes setNickname IPC bridge method", () => {
  assert.match(
    PRELOAD_BRIDGE_SNIPPET,
    /setNickname:\s*\(name,\s*nickname\)\s*=>\s*electron_1\.ipcRenderer\.invoke\('agy-account:setNickname',\s*name,\s*nickname\)/
  );
});
