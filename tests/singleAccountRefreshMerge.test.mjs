import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function loadMergeUsageSnapshot() {
  const src = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const start = src.indexOf("  function mergeUsageSnapshot(");
  const end = src.indexOf("  async function refreshSingleAccountFromUi(");
  assert.ok(start > 0 && end > start, "mergeUsageSnapshot must exist in live.js");
  const sandbox = { module: { exports: {} }, Map, Array, Object, String, Boolean };
  vm.runInNewContext(`${src.slice(start, end)}\nmodule.exports = { mergeUsageSnapshot };`, sandbox);
  return sandbox.module.exports.mergeUsageSnapshot;
}

test("mergeUsageSnapshot preserves all accounts when reloading tickletickets or default", () => {
  const mergeUsageSnapshot = loadMergeUsageSnapshot();
  const initial = {
    activeProfile: "default",
    accounts: [
      { name: "default", email: "default@example.com", groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.8 }] }] },
      { name: "ding", email: "ding@example.com", groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.6 }] }] },
    ],
    mergedGroups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 1 }] }],
    mergedModels: [{ modelId: "gemini-4-neon-medium", cumulativeRemainingFraction: 1 }],
  };

  // Reloading tickletickets (partial single-account response) must not unload default or ding.
  const afterTickle = mergeUsageSnapshot(
    initial,
    {
      partial: true,
      accounts: [{ name: "tickletickets", email: "tickletickets@outlook.com", groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.2 }] }] }],
      mergedGroups: [],
      mergedModels: [],
    },
    null
  );
  assert.equal(afterTickle.accounts.length, 3);
  assert.deepEqual([...afterTickle.accounts].map((a) => a.name).sort(), ["default", "ding", "tickletickets"]);
  assert.equal(afterTickle.mergedGroups.length, 1);
  assert.equal(afterTickle.mergedModels.length, 1);

  // Subsequent full refresh containing only enabled accounts merged with preserved tickletickets keeps all 3.
  const afterOther = mergeUsageSnapshot(
    afterTickle,
    {
      partial: false,
      accounts: [
        { name: "default", email: "default@example.com", groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.75 }] }] },
        { name: "ding", email: "ding@example.com", groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.55 }] }] },
      ],
      mergedGroups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 1 }] }],
      mergedModels: [{ modelId: "gemini-4-neon-medium", cumulativeRemainingFraction: 1 }],
    },
    null
  );
  assert.equal(afterOther.accounts.length, 3);
  assert.equal(afterOther.accounts.find((a) => a.name === "default").groups[0].buckets[0].remainingFraction, 0.75);
  assert.equal(afterOther.accounts.find((a) => a.name === "tickletickets").groups[0].buckets[0].remainingFraction, 0.2);
});

test("AccountProxyManager marks single-account cold cache partial and preserves disabled account rows on full refresh", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-single-refresh-"));
  const profilesDir = path.join(tmpRoot, "profiles");
  fs.mkdirSync(profilesDir, { recursive: true });
  for (const name of ["default", "tickletickets"]) {
    const dir = path.join(profilesDir, name);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(
      path.join(dir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        email: `${name}@example.com`,
        access_token: `tok-${name}`,
        refresh_token: `ref-${name}`,
        expiry_date: Date.now() + 3600_000,
      })
    );
  }
  const origStateDir = process.env.AGY_STATE_DIR;
  process.env.AGY_STATE_DIR = tmpRoot;
  try {
    const mgr = new AccountProxyManager({ stateDir: tmpRoot, profilesDir, autoSwitch: true });
    mgr.disabledProfiles.add("tickletickets");
    // Simulate a prior single-account cold refresh of disabled tickletickets.
    mgr.quotaCache = {
      fetchedAt: Date.now(),
      partial: true,
      data: {
        fetchedAt: new Date().toISOString(),
        activeProfile: "default",
        partial: true,
        accounts: [
          {
            name: "tickletickets",
            email: "tickletickets@example.com",
            groups: [{ displayName: "Gemini", buckets: [{ remainingFraction: 0.4, window: "weekly", disabled: false }] }],
            models: [{ modelId: "gemini-4-neon-medium", remainingFraction: 0.4 }],
          },
        ],
        mergedGroups: [],
        mergedModels: [],
      },
    };

    // triggerQuotaRefreshIfStale must NOT treat a partial cache as a hit.
    const origGetUsage = mgr.getUsageSummary.bind(mgr);
    let getUsageCalled = false;
    mgr.getUsageSummary = async (force) => {
      getUsageCalled = true;
      return origGetUsage(force);
    };
    const state = mgr.triggerQuotaRefreshIfStale();
    assert.notEqual(state, "hit");
    assert.equal(getUsageCalled, true);
    mgr.getUsageSummary = origGetUsage;

    // getUsageSummary(false) must run a full fetch rather than returning the 1-account partial cache.
    const summary = await mgr.getUsageSummary(false);
    assert.equal(summary.cacheHit, false);
    assert.equal(mgr.quotaCache.partial, false);
  } finally {
    if (origStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = origStateDir;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
