import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { ClaudeAccountPoolManager } = require("../patches/claude/claudeAccountPool.js");
const {
  extractOAuthFromDesktopConfig,
  exportActiveDesktopSession,
} = require("../patches/claude/claudeCustomPatches.js");

function tempFixture(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "claude-pool-regression-"));
  const mgr = new ClaudeAccountPoolManager({
    stateDir: path.join(root, "state"),
    configFile: path.join(root, "agentic.json"),
  });
  return Promise.resolve()
    .then(() => fn(root, mgr))
    .finally(() => fs.rmSync(root, { recursive: true, force: true }));
}

const cookie = (value) => ({
  name: "sessionKey",
  value,
  domain: ".claude.ai",
  secure: true,
  httpOnly: true,
});

test("Claude OAuth extraction gets email from sibling account metadata and prefers token-specific accountUuid", () =>
  tempFixture((root) => {
    const config = path.join(root, "config.json");
    fs.writeFileSync(config, JSON.stringify({
      lastKnownAccountUuid: "previous-account",
      "oauth:tokenCacheV2": {
        "org-1:claudeAi": {
          user: { emailAddress: "new-account@example.com" },
          oauth: { accessToken: "sk-ant-oat01-new-account", accountUuid: "current-account" },
        },
      },
    }));
    const result = extractOAuthFromDesktopConfig(null, config);
    assert.equal(result.email, "new-account@example.com");
    assert.equal(result.accountUuid, "current-account");
    assert.equal(result.oauth.accessToken, "sk-ant-oat01-new-account");
  }));

test("Claude session export keeps separately signed-in native accounts and updates the matching profile", () =>
  tempFixture(async (root, mgr) => {
    mgr.addProfile("default", {
      accountUuid: "old-account",
      email: "old@example.com",
      cookies: [cookie("sk-ant-sid-old-account")],
      oauth: { accessToken: "sk-ant-oat-old-account" },
    });
    const config = path.join(root, "config.json");
    fs.writeFileSync(config, JSON.stringify({
      lastKnownAccountUuid: "old-account",
      "oauth:tokenCacheV2": {
        "org-new:claudeAi": {
          accountUuid: "new-account",
          account: { email: "new@example.com" },
          oauth: { accessToken: "sk-ant-oat-new-account" },
        },
      },
    }));
    const ses = { cookies: { get: async () => [cookie("sk-ant-sid-new-account")] } };
    const first = await exportActiveDesktopSession({ ses, safeStorage: null, mgr, configPath: config });
    assert.equal(first.exported, true);
    assert.match(first.profile, /^desktop-[0-9a-f]{10}$/);
    assert.equal(mgr.readProfileSession("default").accountUuid, "old-account");
    assert.equal(mgr.readProfileSession("default").oauth.accessToken, "sk-ant-oat-old-account");
    assert.equal(mgr.readProfileSession(first.profile).email, "new@example.com");
    assert.equal(mgr.readProfileSession(first.profile).accountUuid, "new-account");
    assert.equal(mgr.getStatus().active, first.profile);
    const second = await exportActiveDesktopSession({ ses, safeStorage: null, mgr, configPath: config });
    assert.equal(second.profile, first.profile);
    assert.equal(mgr.getStatus().profiles.length, 2);
  }));

test("Claude session export ignores stale lastKnownAccountUuid when the active cookie belongs to a new account", () =>
  tempFixture(async (root, mgr) => {
    mgr.addProfile("default", {
      accountUuid: "previous-account",
      cookies: [cookie("sk-ant-sid-previous")],
      oauth: { accessToken: "sk-ant-oat-previous" },
    });
    const config = path.join(root, "config.json");
    fs.writeFileSync(config, JSON.stringify({
      lastKnownAccountUuid: "previous-account",
      "oauth:tokenCacheV2": { oauth: { accessToken: "sk-ant-oat-updated" } },
    }));
    const ses = { cookies: { get: async () => [cookie("sk-ant-sid-updated")] } };
    const result = await exportActiveDesktopSession({ ses, mgr, configPath: config });
    assert.match(result.profile, /^desktop-[0-9a-f]{10}$/);
    assert.equal(mgr.readProfileSession("default").cookies[0].value, "sk-ant-sid-previous");
    assert.equal(mgr.readProfileSession(result.profile).accountUuid, "");
    assert.equal(mgr.getStatus().active, result.profile);
  }));

test("Claude session export fills missing OAuth email from authenticated first-party account response", () =>
  tempFixture(async (root, mgr) => {
    const session = {
      cookies: { get: async () => [cookie("sk-ant-sid-first-party-email")] },
      fetch: async (url, opts) => {
        assert.equal(url, "https://claude.ai/api/account");
        assert.equal(opts.credentials, "include");
        return { ok: true, json: async () => ({ account: { email: "account@example.com" } }) };
      },
    };
    const result = await exportActiveDesktopSession({
      ses: session,
      mgr,
      configPath: path.join(root, "missing-config.json"),
    });
    assert.equal(result.exported, true);
    assert.equal(mgr.readProfileSession("default").email, "account@example.com");
  }));

test("Claude remote pool sync merges incomplete profiles and preserves conflicting local accounts", () =>
  tempFixture((root, mgr) => {
    mgr.addProfile("default", {
      accountUuid: "local-account",
      email: "local@example.com",
      cookies: [cookie("sk-ant-sid-local-account")],
      oauth: { accessToken: "sk-ant-oat-local-account" },
    });
    const remote = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64");
    const bundle = {
      profiles: {
        default: remote({
          name: "default",
          accountUuid: "remote-account",
          email: "remote@example.com",
          cookies: [cookie("sk-ant-sid-remote-account")],
        }),
        partial: remote({
          name: "partial",
          email: "",
          cookies: [cookie("sk-ant-sid-partial")],
          oauth: { accessToken: "sk-ant-oat-partial" },
        }),
        broken: "invalid-json-b64",
      },
    };
    const first = mgr.extractRemoteBundle(bundle);
    assert.equal(first.synced.length, 2);
    assert.ok(first.synced.includes("partial"));
    const alias = first.synced.find((name) => name !== "partial");
    assert.match(alias, /^default-[0-9a-f]{8}$/);
    assert.equal(mgr.readProfileSession("default").accountUuid, "local-account");
    assert.equal(mgr.readProfileSession(alias).accountUuid, "remote-account");
    const second = mgr.extractRemoteBundle(bundle);
    assert.ok(second.synced.includes(alias));
    assert.equal(mgr.getStatus().profiles.length, 3);

    const partialBundle = { profiles: {
      partial: remote({ name: "partial", email: "partial@example.com", oauth: { accessToken: "sk-ant-oat-partial-refreshed" } }),
    } };
    mgr.extractRemoteBundle(partialBundle);
    const merged = mgr.readProfileSession("partial");
    assert.equal(merged.email, "partial@example.com");
    assert.equal(merged.oauth.accessToken, "sk-ant-oat-partial-refreshed");
    assert.equal(merged.cookies[0].value, "sk-ant-sid-partial");
    if (process.platform !== "win32") assert.equal(fs.statSync(mgr.getProfileSessionPath("partial")).mode & 0o777, 0o600);

    mgr.extractRemoteBundle({ profiles: { partial: remote({
      name: "partial", sessionKey: "sk-ant-sid-rotated-partial",
    }) } });
    const rekeyed = mgr.getActiveSession()?.name === "partial"
      ? mgr.getActiveSession() : mgr.readProfileSession("partial");
    assert.equal(rekeyed.cookies[0].value, "sk-ant-sid-rotated-partial");
    assert.equal(rekeyed.email, "partial@example.com");
  }));

test("Claude remote pool state sync keeps account order, cooldown and freshest usage", () =>
  tempFixture((root, mgr) => {
    const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString("base64");
    const bundle = {
      profiles: {
        alpha: encode({ accountUuid: "alpha-uuid", cookies: [cookie("sk-ant-sid-alpha")] }),
        beta: encode({ accountUuid: "beta-uuid", cookies: [cookie("sk-ant-sid-beta")] }),
      },
      state: encode({
        active: "beta",
        order: ["beta", "alpha"],
        usage: { beta: { remainingFraction: 0.24, updatedAt: 5000 } },
        cooldowns: { alpha: Date.now() + 120000 },
      }),
    };
    const initial = mgr.extractRemoteBundle(bundle).status;
    assert.equal(initial.active, "beta");
    assert.deepEqual(initial.profiles.map((p) => p.name), ["beta", "alpha"]);
    assert.equal(initial.profiles.find((p) => p.name === "alpha").cooldownSec > 0, true);
    assert.equal(mgr.readState().usage.beta.remainingFraction, 0.24);

    mgr.recordUsage("beta", { remainingFraction: 0.81 });
    const refreshed = mgr.extractRemoteBundle(bundle).status;
    assert.equal(refreshed.active, "beta");
    assert.equal(mgr.readState().usage.beta.remainingFraction, 0.81);
    assert.deepEqual(refreshed.profiles.map((p) => p.name), ["beta", "alpha"]);
  }));
