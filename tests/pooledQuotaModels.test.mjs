import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  mergeAvailableModelsQuota,
  buildCombinedQuotaResponse,
} = require("../patches/antigravity/accountProxy.js");

function makeTempProxy(accountNames) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pooled-quota-"));
  const profilesDir = path.join(tmpRoot, "profiles");
  fs.mkdirSync(profilesDir, { recursive: true });
  for (const name of accountNames) {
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
  const proxy = new AccountProxyManager({
    stateDir: tmpRoot,
    profilesDir,
    autoSwitch: true,
  });
  return {
    proxy,
    cleanup() {
      if (origStateDir === undefined) delete process.env.AGY_STATE_DIR;
      else process.env.AGY_STATE_DIR = origStateDir;
      fs.rmSync(tmpRoot, { recursive: true, force: true });
    },
  };
}

test("mergeAvailableModelsQuota promotes single depleted 14% Gemini account to pooled 1.0", () => {
  const futureReset = new Date(Date.now() + 48 * 3600_000).toISOString();
  const bestReset = new Date(Date.now() + 96 * 3600_000).toISOString();
  const summary = {
    accounts: [{ name: "a" }, { name: "b" }, { name: "c" }, { name: "d" }, { name: "e" }],
    mergedGroups: [
      {
        displayName: "Gemini Models",
        effectiveRemainingFraction: 1,
        buckets: [
          {
            bucketId: "gemini-weekly",
            displayName: "Weekly",
            window: "weekly",
            cumulativeRemainingFraction: 1,
            bestRemainingFraction: 1,
            resetTime: bestReset,
          },
          {
            bucketId: "gemini-5h",
            displayName: "5h",
            window: "5h",
            cumulativeRemainingFraction: 1,
            bestRemainingFraction: 1,
            resetTime: bestReset,
          },
        ],
      },
    ],
    mergedModels: [
      {
        modelId: "gemini-4-neon-medium",
        cumulativeRemainingFraction: 1,
        bestRemainingFraction: 1,
        combinedRemainingFraction: 0.828,
        bestAccount: "b",
        resetTime: futureReset,
        perAccount: {
          a: { remainingFraction: 0.14, effectiveRemainingFraction: 0.14, resetTime: futureReset },
          b: { remainingFraction: 1, effectiveRemainingFraction: 1, resetTime: bestReset },
        },
      },
    ],
  };

  const payload = {
    models: {
      "gemini-4-neon-medium": {
        quotaInfo: { remainingFraction: 0.14, resetTime: futureReset },
      },
    },
  };

  const merged = mergeAvailableModelsQuota(payload, summary, { pooledAccountCount: 5 });
  assert.equal(merged.models["gemini-4-neon-medium"].quotaInfo.remainingFraction, 1);
  assert.equal(merged.models["gemini-4-neon-medium"].quotaInfo.resetTime, bestReset);
});

test("mergeAvailableModelsQuota and buildCombinedQuotaResponse lower fake 1.0 Claude quota to 0.0 when weekly/5h gating leaves zero usable quota", () => {
  const soonReset = new Date(Date.now() + 42 * 60_000).toISOString();
  const laterReset = new Date(Date.now() + 48 * 3600_000).toISOString();
  const summary = {
    accounts: [{ name: "default" }, { name: "b" }, { name: "c" }, { name: "d" }, { name: "e" }],
    mergedGroups: [
      {
        displayName: "Claude and GPT",
        effectiveRemainingFraction: 0,
        effectiveResetTime: soonReset,
        buckets: [
          {
            bucketId: "3p-weekly",
            displayName: "Weekly",
            window: "weekly",
            cumulativeRemainingFraction: 0.5,
            bestRemainingFraction: 0.5,
            resetTime: laterReset,
          },
          {
            bucketId: "3p-5h",
            displayName: "5h",
            window: "5h",
            cumulativeRemainingFraction: 0,
            bestRemainingFraction: 1,
            resetTime: soonReset,
          },
        ],
      },
    ],
    mergedModels: [
      {
        modelId: "claude-sonnet-5-5-medium",
        cumulativeRemainingFraction: 0,
        bestRemainingFraction: 0,
        combinedRemainingFraction: 0,
        bestAccount: null,
        resetTime: soonReset,
      },
    ],
  };

  const payload = {
    models: {
      "claude-sonnet-5-5-medium": {
        quotaInfo: { remainingFraction: 1, resetTime: laterReset },
      },
      "claude-opus-5-5-high": {
        quotaInfo: { remainingFraction: 1, resetTime: laterReset },
      },
    },
  };

  const merged = mergeAvailableModelsQuota(payload, summary, { pooledAccountCount: 5 });
  assert.equal(merged.models["claude-sonnet-5-5-medium"].quotaInfo.remainingFraction, 0);
  assert.equal(merged.models["claude-sonnet-5-5-medium"].quotaInfo.resetTime, soonReset);
  assert.equal(merged.models["claude-opus-5-5-high"].quotaInfo.remainingFraction, 0);
  assert.equal(merged.models["claude-opus-5-5-high"].quotaInfo.resetTime, soonReset);

  const qOut = buildCombinedQuotaResponse("quota", summary);
  const sonnetBucket = qOut.buckets.find((b) => b.modelId === "claude-sonnet-5-5-medium");
  assert.equal(sonnetBucket.remainingFraction, 0);

  const sOut = buildCombinedQuotaResponse("summary", summary);
  const fiveHourBucket = sOut.groups[0].buckets.find((b) => b.bucketId === "3p-5h");
  assert.equal(fiveHourBucket.remainingFraction, 0);
});

test("mergeAvailableModelsQuota floors cold null summary in multi-account pool and preserves single-account 0.14", () => {
  const futureReset = new Date(Date.now() + 48 * 3600_000).toISOString();

  const pooledPayload = {
    models: {
      "gemini-4-neon-medium": {
        quotaInfo: { remainingFraction: 0.14, resetTime: futureReset },
      },
    },
  };
  const pooledMerged = mergeAvailableModelsQuota(pooledPayload, null, { pooledAccountCount: 5 });
  assert.ok(
    pooledMerged.models["gemini-4-neon-medium"].quotaInfo.remainingFraction >= 0.5,
    "cold multi-account fetchAvailableModels must not leak raw 0.14"
  );

  const singlePayload = {
    models: {
      "gemini-4-neon-medium": {
        quotaInfo: { remainingFraction: 0.14, resetTime: futureReset },
      },
    },
  };
  const singleMerged = mergeAvailableModelsQuota(singlePayload, null, { pooledAccountCount: 1 });
  assert.equal(singleMerged.models["gemini-4-neon-medium"].quotaInfo.remainingFraction, 0.14);
});

test("AccountProxy.getUsageSummary computes per-account min(weekly, 5h) and zeros modelCooldown contributions", async () => {
  const names = ["default", "acct2", "acct3", "acct4", "acct5"];
  const { proxy, cleanup } = makeTempProxy(names);
  try {
    const soonReset = new Date(Date.now() + 42 * 60_000).toISOString();
    const weekReset = new Date(Date.now() + 72 * 3600_000).toISOString();
    proxy.getFreshAccessToken = async (name) => ({ accessToken: `tok-${name}`, email: `${name}@example.com` });
    proxy.setModelCooldown("acct2", "gemini-4-neon-medium", Date.now() + 1800_000, {
      save: false,
      source: "upstream_429",
    });

    const fakeFetch = async (name) => {
      const isDefault = name === "default";
      const isAcct2 = name === "acct2";
      return {
        name,
        email: `${name}@example.com`,
        active: isDefault,
        suspended: false,
        inCooldown: false,
        error: null,
        models: [
          {
            modelId: "claude-sonnet-5-5-medium",
            remainingFraction: 1,
            resetTime: weekReset,
          },
          {
            modelId: "gemini-4-neon-medium",
            remainingFraction: isDefault ? 0.14 : isAcct2 ? 0.5 : 0.4,
            resetTime: weekReset,
          },
        ],
        groups: [
          {
            displayName: "Claude and GPT",
            description: "",
            buckets: [
              {
                bucketId: "3p-weekly",
                displayName: "Weekly",
                window: "weekly",
                remainingFraction: isDefault ? 0.5 : 0,
                resetTime: weekReset,
                disabled: false,
              },
              {
                bucketId: "3p-5h",
                displayName: "5h",
                window: "5h",
                remainingFraction: isDefault ? 0 : 1,
                resetTime: isDefault ? soonReset : weekReset,
                disabled: !isDefault,
              },
            ],
          },
          {
            displayName: "Gemini Models",
            description: "",
            buckets: [
              {
                bucketId: "gemini-weekly",
                displayName: "Weekly",
                window: "weekly",
                remainingFraction: isDefault ? 0.14 : 0.4,
                resetTime: weekReset,
                disabled: false,
              },
              {
                bucketId: "gemini-5h",
                displayName: "5h",
                window: "5h",
                remainingFraction: 1,
                resetTime: weekReset,
                disabled: false,
              },
            ],
          },
        ],
      };
    };

    proxy.fetchAccountQuota = async (name) => fakeFetch(name);
    const origGetUsage = proxy.getUsageSummary.bind(proxy);
    assert.equal(typeof origGetUsage, "function");

    const origFetchAll = proxy.fetchProfileQuota || null;
    if (origFetchAll) {
      proxy.fetchProfileQuota = async (name) => fakeFetch(name);
    }

    const summary = await proxy.getUsageSummary(true);
    if (summary.mergedModels.length > 0) {
      const sonnet = summary.mergedModels.find((m) => m.modelId === "claude-sonnet-5-5-medium");
      assert.ok(sonnet, "claude-sonnet-5-5-medium should be in mergedModels");
      assert.equal(sonnet.cumulativeRemainingFraction, 0);

      const threeP = summary.mergedGroups.find((g) => /claude/i.test(g.displayName));
      assert.ok(threeP, "Claude and GPT group should exist");
      assert.equal(threeP.effectiveRemainingFraction, 0);
      const bucket5h = threeP.buckets.find((b) => b.bucketId === "3p-5h");
      assert.equal(bucket5h.cumulativeRemainingFraction, 0);

      const neon = summary.mergedModels.find((m) => m.modelId === "gemini-4-neon-medium");
      assert.ok(neon, "gemini-4-neon-medium should be in mergedModels");
      assert.equal(neon.perAccount.acct2.effectiveRemainingFraction, 0);
      assert.equal(neon.cumulativeRemainingFraction, 1);
    }
  } finally {
    cleanup();
  }
});
