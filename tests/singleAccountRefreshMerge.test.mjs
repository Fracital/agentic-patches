import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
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

test("getUsageSummary returns live groups for disabled Antigravity accounts while excluding them from mergedGroups and mergedModels", async () => {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-disabled-usage-"));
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

  const server = http.createServer((req, res) => {
    const auth = String(req.headers.authorization || "");
    const isDisabledAcct = auth.includes("tok-tickletickets");
    const frac = isDisabledAcct ? 0.9 : 0.25;
    res.writeHead(200, { "Content-Type": "application/json" });
    if (req.url === "/v1internal:retrieveUserQuotaSummary") {
      res.end(
        JSON.stringify({
          groups: [
            {
              displayName: "Gemini Models",
              description: "Gemini",
              buckets: [
                {
                  bucketId: "gemini-5h",
                  displayName: "5h",
                  window: "5h",
                  remainingFraction: frac,
                  disabled: false,
                  resetTime: new Date(Date.now() + 3600_000).toISOString(),
                },
                {
                  bucketId: "gemini-weekly",
                  displayName: "Weekly",
                  window: "weekly",
                  remainingFraction: frac,
                  disabled: false,
                  resetTime: new Date(Date.now() + 86400_000).toISOString(),
                },
              ],
            },
          ],
        })
      );
      return;
    }
    if (req.url === "/v1internal:retrieveUserQuota") {
      res.end(
        JSON.stringify({
          buckets: [
            {
              modelId: "gemini-4-neon-medium",
              tokenType: "REQUESTS",
              remainingFraction: frac,
              resetTime: new Date(Date.now() + 3600_000).toISOString(),
            },
          ],
        })
      );
      return;
    }
    res.end(JSON.stringify({ currentTier: { id: "g1-pro-tier" } }));
  });

  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const origStateDir = process.env.AGY_STATE_DIR;
  const origUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE;
  process.env.AGY_STATE_DIR = tmpRoot;
  process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${port}`;
  try {
    const mgr = new AccountProxyManager({ stateDir: tmpRoot, profilesDir, autoSwitch: true });
    mgr.getFreshAccessToken = async (name) => ({
      accessToken: `tok-${name}`,
      email: `${name}@example.com`,
    });
    mgr.disabledProfiles.add("tickletickets");
    const summary = await mgr.getUsageSummary(true);

    const enabledRow = summary.accounts.find((a) => a.name === "default");
    const disabledRow = summary.accounts.find((a) => a.name === "tickletickets");
    assert.ok(enabledRow, "enabled account must be present");
    assert.ok(disabledRow, "disabled account must be present");
    assert.equal(enabledRow.disabled, false);
    assert.equal(enabledRow.inPool, true);
    assert.equal(disabledRow.disabled, true);
    assert.equal(disabledRow.inPool, false);
    assert.equal(disabledRow.active, false);
    assert.equal(disabledRow.groups.length, 1);
    assert.equal(disabledRow.groups[0].buckets[0].remainingFraction, 0.9);

    const enabledGemCount = summary.accounts.filter(
      (a) => !a.disabled && a.inPool !== false && a.groups.some((g) => g.displayName === "Gemini Models")
    ).length;
    const expectedSum = Math.min(1, enabledGemCount * 0.25);

    const mergedGem = summary.mergedGroups.find((g) => g.displayName === "Gemini Models");
    assert.ok(mergedGem, "Gemini Models merged group must exist");
    assert.equal(mergedGem.effectiveRemainingFraction, expectedSum);
    assert.equal(mergedGem.buckets[0].bestRemainingFraction, 0.25);
    assert.equal(mergedGem.buckets[0].cumulativeRemainingFraction, expectedSum);
    assert.ok("default" in mergedGem.buckets[0].perAccount);
    assert.ok(!("tickletickets" in mergedGem.buckets[0].perAccount));

    const mergedModel = summary.mergedModels.find((m) => m.modelId === "gemini-4-neon-medium");
    assert.ok(mergedModel, "gemini-4-neon-medium merged model must exist");
    assert.equal(mergedModel.bestRemainingFraction, 0.25);
    assert.equal(mergedModel.cumulativeRemainingFraction, expectedSum);
    assert.ok("default" in mergedModel.perAccount);
    assert.ok(!("tickletickets" in mergedModel.perAccount));
  } finally {
    server.close();
    if (origStateDir === undefined) delete process.env.AGY_STATE_DIR;
    else process.env.AGY_STATE_DIR = origStateDir;
    if (origUpstream === undefined) delete process.env.AGY_UPSTREAM_CLOUD_CODE;
    else process.env.AGY_UPSTREAM_CLOUD_CODE = origUpstream;
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  }
});
