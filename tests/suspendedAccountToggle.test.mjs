import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const LIVE_JS = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");

function withIsolatedProfileEnv(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-suspended-toggle-"));
  const home = path.join(root, "home");
  const stateDir = path.join(root, "state");
  const cfgDir = path.join(root, "config");
  const profDir = path.join(stateDir, "profiles", "dingallen47");
  fs.mkdirSync(profDir, { recursive: true });
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.writeFileSync(
    path.join(profDir, "jetski-standalone-oauth-token"),
    JSON.stringify({
      email: "dingallen47@gmail.com",
      access_token: "tok-test",
      refresh_token: "ref-test",
      expiry_date: Date.now() + 3600_000,
    })
  );
  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
  };
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  return Promise.resolve()
    .then(() => fn({ root, home, profDir, stateDir, cfgDir }))
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
      fs.rmSync(root, { recursive: true, force: true });
    });
}

test("enableProfile clears disabledProfiles, cooldowns, and suspended state", async () => {
  await withIsolatedProfileEnv(async () => {
    const mgr = new AccountProxyManager();
    mgr.disabledProfiles.add("dingallen47");
    mgr.markSuspended("dingallen47", 12 * 3600_000);
    mgr.setCooldown("dingallen47", Date.now() + 600_000);

    const before = mgr.getStatus().profiles.find((p) => p.name === "dingallen47");
    assert.ok(before, "Expected dingallen47 profile in status");
    assert.equal(before.suspended, true);
    assert.equal(before.inPool, false);

    mgr.enableProfile("dingallen47");
    const after = mgr.getStatus().profiles.find((p) => p.name === "dingallen47");
    assert.equal(after.suspended, false);
    assert.equal(after.inPool, true);
    assert.equal(after.inCooldown, false);
  });
});

test("switchProfile clears suspended state when clearCooldown is not false", async () => {
  await withIsolatedProfileEnv(async () => {
    const mgr = new AccountProxyManager();
    mgr.markSuspended("dingallen47", 12 * 3600_000);
    assert.equal(mgr.isSuspendedProfile("dingallen47"), true);

    await mgr.switchProfile("dingallen47", { syncDisk: false });
    assert.equal(mgr.isSuspendedProfile("dingallen47"), false);
  });
});

test("live.js never disables account toggle on suspended and clears suspended optimistically", () => {
  assert.match(LIVE_JS, /toggle\.disabled = inPool \? !canDisable : !canEnable;/);
  assert.doesNotMatch(LIVE_JS, /toggle\.disabled = inPool \? !canDisable : suspended \|\| !canEnable;/);
  assert.match(LIVE_JS, /next \? \{ inPool: true, suspended: false \} : \{ inPool: false, active: false \}/);
  assert.match(LIVE_JS, /if \(inPool && typeof bridge\?\.switchProfile === "function"\)/);
  assert.match(LIVE_JS, /applyOptimisticProfileMutation\(profile, \{ active: true, suspended: false \}\)/);
});
