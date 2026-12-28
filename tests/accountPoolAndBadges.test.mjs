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

const { mergeAccountStatuses } = require(path.join(repoRoot, "patches/antigravity/customPatches.js"));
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
