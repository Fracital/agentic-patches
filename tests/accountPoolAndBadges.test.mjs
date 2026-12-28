import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const { mergeAccountStatuses, mergeCredentialBundles } = require(path.join(repoRoot, "patches/antigravity/customPatches.js"));
const accountProxy = require(path.join(repoRoot, "patches/antigravity/accountProxy.js"));

test("mergeAccountStatuses honors remote inPool:true over stale local inPool:false and disabled lists", () => {
  const remoteSt = {
    activeProfile: "ding",
    disabledProfiles: ["other-remote-off"],
    disabledEmails: ["antigravity:other@example.com"],
    profiles: [
      {
        name: "jeepnut1999",
        authMethod: "antigravity",
        email: "jeepnut1999@gmail.com",
        hasCredentials: true,
        inPool: true,
        plan: "Pro",
      },
      {
        name: "other-remote-off",
        authMethod: "antigravity",
        email: "other@example.com",
        hasCredentials: true,
        inPool: false,
      },
    ],
  };
  const localSt = {
    activeProfile: "ding",
    disabledProfiles: ["jeepnut1999", "local-only-off"],
    disabledEmails: ["antigravity:jeepnut1999@gmail.com", "antigravity:localoff@example.com"],
    profiles: [
      {
        name: "jeepnut1999",
        authMethod: "antigravity",
        email: "jeepnut1999@gmail.com",
        hasCredentials: true,
        inPool: false,
        plan: "Pro",
      },
      {
        name: "other-remote-off",
        authMethod: "antigravity",
        email: "other@example.com",
        hasCredentials: true,
        inPool: true,
      },
      {
        name: "local-only-off",
        authMethod: "antigravity",
        email: "localoff@example.com",
        hasCredentials: true,
        inPool: false,
      },
    ],
  };

  const merged = mergeAccountStatuses(remoteSt, localSt);
  const jeep = merged.profiles.find((p) => p.name === "jeepnut1999");
  const remoteOff = merged.profiles.find((p) => p.name === "other-remote-off");
  const localOff = merged.profiles.find((p) => p.name === "local-only-off");

  assert.equal(jeep.inPool, true);
  assert.equal(remoteOff.inPool, false);
  assert.equal(localOff.inPool, false);
  assert.equal(merged.disabledProfiles.includes("jeepnut1999"), false);
  assert.equal(merged.disabledEmails.includes("antigravity:jeepnut1999@gmail.com"), false);
  assert.equal(merged.disabledProfiles.includes("other-remote-off"), true);
  assert.equal(merged.disabledEmails.includes("antigravity:other@example.com"), true);
  assert.equal(merged.disabledProfiles.includes("local-only-off"), true);
  assert.equal(merged.disabledEmails.includes("antigravity:localoff@example.com"), true);
});

test("applyRemoteCredentialBundle clears stale local disabledProfiles and disabledEmails for enabled synced profiles", async (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bundle-test-"));
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevHome = process.env.HOME;
  process.env.AGY_ACCOUNT_STATE_DIR = path.join(tmpRoot, "state");
  process.env.HOME = path.join(tmpRoot, "home");
  fs.mkdirSync(process.env.AGY_ACCOUNT_STATE_DIR, { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });

  t.after(() => {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const mgr = new accountProxy.AccountProxyManager();
  mgr.disabledProfiles = new Set(["jeepnut1999", "local-only-off", "remote-disabled"]);
  mgr.disabledEmails = new Set([
    "antigravity:jeepnut1999@gmail.com",
    "antigravity:localonly@example.com",
    "antigravity:remotedisabled@example.com",
  ]);
  mgr.emitStateChange = () => {};
  mgr.syncActiveProfileToDisk = async () => {};

  const makeCredsB64 = (email) =>
    Buffer.from(
      JSON.stringify({
        email,
        access_token: "ya29.test",
        refresh_token: "1//test",
        expiry_date: Date.now() + 3600_000,
      }),
      "utf8"
    ).toString("base64");

  const bundle = {
    profiles: {
      jeepnut1999: {
        "google_accounts.json": Buffer.from(JSON.stringify({ active: "jeepnut1999@gmail.com" })).toString("base64"),
        "oauth_creds.json": makeCredsB64("jeepnut1999@gmail.com"),
      },
      "remote-disabled": {
        "google_accounts.json": Buffer.from(JSON.stringify({ active: "remotedisabled@example.com" })).toString("base64"),
        "oauth_creds.json": makeCredsB64("remotedisabled@example.com"),
      },
    },
    disabledProfiles: ["remote-disabled"],
    disabledEmails: ["antigravity:remotedisabled@example.com"],
  };

  mgr.applyRemoteCredentialBundle(bundle);

  assert.equal(mgr.disabledProfiles.has("jeepnut1999"), false);
  assert.equal(mgr.disabledEmails.has("antigravity:jeepnut1999@gmail.com"), false);
  assert.equal(mgr.disabledProfiles.has("remote-disabled"), true);
  assert.equal(mgr.disabledEmails.has("antigravity:remotedisabled@example.com"), true);
  assert.equal(mgr.disabledProfiles.has("local-only-off"), true);
  assert.equal(mgr.disabledEmails.has("antigravity:localonly@example.com"), true);
});

test("live.js removes inconsistent Cooldown duration badges from account rows while keeping status badges", () => {
  const src = fs.readFileSync(path.join(repoRoot, "patches/antigravity/live.js"), "utf8");
  assert.equal(src.includes("`Cooldown ${formatCooldown("), false);
  assert.equal(src.includes('addBadge("agy-acct-badge--suspended", "Suspended")'), true);
  assert.equal(src.includes('addBadge("agy-acct-badge--off", "Off")'), true);
  assert.equal(src.includes('addBadge("agy-acct-badge--suspended", "Auth expired")'), true);
  assert.equal(src.includes('addBadge("agy-acct-badge--cooldown", "Re-sign in")'), true);
  assert.equal(src.includes('const badgeLabel = "Re-auth";'), true);
});

test("non-daemon saveProxyState does not clobber proxy-state.json while a live daemon is recorded", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-nondaemon-save-"));
  const stateDir = path.join(tmpRoot, "state");
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevHome = process.env.HOME;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.HOME = path.join(tmpRoot, "home");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });

  t.after(() => {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const proxyStatePath = path.join(stateDir, "proxy-state.json");
  const daemonState = {
    autoSwitch: true,
    activeProfile: "ding",
    disabledProfiles: [],
    disabledEmails: [],
  };
  fs.writeFileSync(proxyStatePath, JSON.stringify(daemonState), "utf8");
  fs.writeFileSync(
    path.join(stateDir, "proxy.json"),
    JSON.stringify({ pid: process.ppid > 1 ? process.ppid : process.pid, port: 29413, daemon: true }),
    "utf8"
  );

  const mgr = new accountProxy.AccountProxyManager();
  mgr.isDaemon = false;
  mgr.disabledProfiles = new Set(["jeepnut1999"]);
  mgr.disabledEmails = new Set(["antigravity:jeepnut1999@gmail.com"]);
  mgr.saveProxyState();

  const onDisk = JSON.parse(fs.readFileSync(proxyStatePath, "utf8"));
  assert.deepEqual(onDisk.disabledProfiles, []);
  assert.deepEqual(onDisk.disabledEmails, []);
});

test("exportCredentialBundle uses in-memory disabled sets even when proxy-state.json is stale on disk", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-bundle-mem-"));
  const stateDir = path.join(tmpRoot, "state");
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevHome = process.env.HOME;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.HOME = path.join(tmpRoot, "home");
  fs.mkdirSync(path.join(stateDir, "profiles", "jeepnut1999"), { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });

  t.after(() => {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  fs.writeFileSync(
    path.join(stateDir, "profiles", "jeepnut1999", "google_accounts.json"),
    JSON.stringify({ active: "jeepnut1999@gmail.com" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(stateDir, "profiles", "jeepnut1999", "oauth_creds.json"),
    JSON.stringify({
      email: "jeepnut1999@gmail.com",
      access_token: "ya29.test",
      refresh_token: "1//test",
      expiry_date: Date.now() + 3600_000,
    }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(stateDir, "proxy-state.json"),
    JSON.stringify({
      disabledProfiles: ["jeepnut1999"],
      disabledEmails: ["antigravity:jeepnut1999@gmail.com"],
    }),
    "utf8"
  );

  const mgr = new accountProxy.AccountProxyManager();
  mgr.disabledProfiles = new Set();
  mgr.disabledEmails = new Set();

  const bundle = mgr.exportCredentialBundle();
  assert.equal(bundle.disabledProfiles.includes("jeepnut1999"), false);
  assert.equal(bundle.disabledEmails.includes("antigravity:jeepnut1999@gmail.com"), false);
  assert.ok(bundle.profiles.jeepnut1999);
});

test("applyRemoteCredentialBundle clears disabledEmails and alias disabledProfiles sharing the same email", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-alias-bundle-"));
  const stateDir = path.join(tmpRoot, "state");
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevHome = process.env.HOME;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.HOME = path.join(tmpRoot, "home");
  fs.mkdirSync(path.join(stateDir, "profiles", "acct-3"), { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });

  t.after(() => {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  const makeCreds = (email) =>
    JSON.stringify({
      email,
      access_token: "ya29.test",
      refresh_token: "1//test",
      expiry_date: Date.now() + 3600_000,
    });

  fs.writeFileSync(
    path.join(stateDir, "profiles", "acct-3", "google_accounts.json"),
    JSON.stringify({ active: "ghostchappie@gmail.com" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(stateDir, "profiles", "acct-3", "oauth_creds.json"),
    makeCreds("ghostchappie@gmail.com"),
    "utf8"
  );

  const mgr = new accountProxy.AccountProxyManager();
  mgr.disabledProfiles = new Set(["acct-3", "ding"]);
  mgr.disabledEmails = new Set(["antigravity:ghostchappie@gmail.com"]);
  mgr.emitStateChange = () => {};
  mgr.syncActiveProfileToDisk = async () => {};

  mgr.applyRemoteCredentialBundle({
    profiles: {
      ding: {
        "google_accounts.json": Buffer.from(JSON.stringify({ active: "ghostchappie@gmail.com" })).toString("base64"),
        "oauth_creds.json": Buffer.from(makeCreds("ghostchappie@gmail.com")).toString("base64"),
      },
    },
    disabledProfiles: [],
    disabledEmails: [],
  });

  assert.equal(mgr.disabledProfiles.has("ding"), false);
  assert.equal(mgr.disabledProfiles.has("acct-3"), false);
  assert.equal(mgr.disabledEmails.has("antigravity:ghostchappie@gmail.com"), false);
});

test("enableProfile clears email key and local alias even when remote profile name is absent locally", (t) => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-enable-email-"));
  const stateDir = path.join(tmpRoot, "state");
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevHome = process.env.HOME;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.HOME = path.join(tmpRoot, "home");
  fs.mkdirSync(path.join(stateDir, "profiles", "acct-3"), { recursive: true });
  fs.mkdirSync(process.env.HOME, { recursive: true });

  t.after(() => {
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  });

  fs.writeFileSync(
    path.join(stateDir, "profiles", "acct-3", "google_accounts.json"),
    JSON.stringify({ active: "ghostchappie@gmail.com" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(stateDir, "profiles", "acct-3", "oauth_creds.json"),
    JSON.stringify({
      email: "ghostchappie@gmail.com",
      access_token: "ya29.test",
      refresh_token: "1//test",
      expiry_date: Date.now() + 3600_000,
    }),
    "utf8"
  );

  const mgr = new accountProxy.AccountProxyManager();
  mgr.disabledProfiles = new Set(["acct-3"]);
  mgr.disabledEmails = new Set(["antigravity:ghostchappie@gmail.com"]);
  mgr.emitStateChange = () => {};

  mgr.enableProfile("ding", { email: "ghostchappie@gmail.com" });

  assert.equal(mgr.disabledProfiles.has("acct-3"), false);
  assert.equal(mgr.disabledEmails.has("antigravity:ghostchappie@gmail.com"), false);
});

test("mergeCredentialBundles preserves disabledProfiles and disabledEmails from remote with local fallback", () => {
  const withRemote = mergeCredentialBundles(
    {
      profiles: {},
      disabledProfiles: ["remote-off"],
      disabledEmails: ["antigravity:remote@example.com"],
    },
    {
      profiles: {},
      disabledProfiles: ["jeepnut1999"],
      disabledEmails: ["antigravity:jeepnut1999@gmail.com"],
    }
  );
  assert.deepEqual(withRemote.disabledProfiles, ["remote-off"]);
  assert.deepEqual(withRemote.disabledEmails, ["antigravity:remote@example.com"]);

  const fallbackLocal = mergeCredentialBundles(
    { profiles: {} },
    {
      profiles: {},
      disabledProfiles: ["local-off"],
      disabledEmails: ["antigravity:local@example.com"],
    }
  );
  assert.deepEqual(fallbackLocal.disabledProfiles, ["local-off"]);
  assert.deepEqual(fallbackLocal.disabledEmails, ["antigravity:local@example.com"]);
});
