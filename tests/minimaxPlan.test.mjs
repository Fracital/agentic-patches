import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

test("normalizeMinimaxPlanLabel strips billing cadence prefixes", () => {
  assert.equal(personaMod.normalizeMinimaxPlanLabel("Monthly M Plan Go"), "M Plan Go");
  assert.equal(personaMod.normalizeMinimaxPlanLabel("Monthly M Plan Explore"), "M Plan Explore");
  assert.equal(personaMod.normalizeMinimaxPlanLabel("Yearly M Plan Build"), "M Plan Build");
  assert.equal(personaMod.normalizeMinimaxPlanLabel("Annual Token Plan Max"), "Token Plan Max");
  assert.equal(personaMod.normalizeMinimaxPlanLabel("Quarterly M Plan Scale"), "M Plan Scale");
  assert.equal(personaMod.normalizeMinimaxPlanLabel("  M Plan Go  "), "M Plan Go");
  assert.equal(personaMod.normalizeMinimaxPlanLabel(""), "");
  assert.equal(personaMod.normalizeMinimaxPlanLabel(null), "");
});

test("fetchMinimaxAccountPlan prefers combo subscribe title and normalizes it", async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return {
      ok: true,
      async json() {
        return {
          current_subscribe: {
            current_subscribe_title: "Monthly M Plan Explore",
          },
          base_resp: { status_code: 0, status_msg: "success" },
        };
      },
    };
  };

  const plan = await personaMod.fetchMinimaxAccountPlan({
    region: "en",
    accessToken: "tok_test",
    opGroupId: "grp_1",
    fetchImpl,
  });

  assert.equal(plan, "M Plan Explore");
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /cycle_audio_resource_package\?biz_line=2&cycle_type=1&resource_package_type=7/);
  assert.equal(calls[0].opts.headers.Authorization, "Bearer tok_test");
  assert.equal(calls[0].opts.headers["X-Group-Id"], "grp_1");
});

test("fetchMinimaxAccountPlan falls back to get_membership_info when combo title is empty", async () => {
  const fetchImpl = async (url) => {
    if (url.includes("cycle_audio_resource_package")) {
      return {
        ok: true,
        async json() {
          return { current_subscribe: { current_subscribe_title: "" } };
        },
      };
    }
    if (url.includes("get_membership_info")) {
      return {
        ok: true,
        async json() {
          return { data: { has_token_plan: true, token_plan_tier: "Max" } };
        },
      };
    }
    return { ok: false, async json() { return {}; } };
  };

  const plan = await personaMod.fetchMinimaxAccountPlan({
    region: "en",
    accessToken: "tok_test",
    accountId: "12345",
    fetchImpl,
  });

  assert.equal(plan, "Token Plan Max");
});

test("fetchMinimaxAccountPlan returns empty string on network errors", async () => {
  const plan = await personaMod.fetchMinimaxAccountPlan({
    region: "en",
    accessToken: "tok_test",
    fetchImpl: async () => {
      throw new Error("boom");
    },
  });
  assert.equal(plan, "");
});

test("createMinimaxLoginManager stores and exposes plan via refreshAllQuotas and listAccounts", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-plan-"));
  const authPath = path.join(tmpDir, "minimax-auth.json");
  const accountsPath = path.join(tmpDir, "minimax-accounts.json");
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath,
      accountsPath,
      now: () => 1_800_000_000_000,
      fetchImpl: async (url) => {
        if (url.includes("cycle_audio_resource_package")) {
          return {
            ok: true,
            async json() {
              return { current_subscribe: { current_subscribe_title: "Monthly M Plan Build" } };
            },
          };
        }
        if (url.includes("coding_plan/remains")) {
          return {
            ok: true,
            async json() {
              return {
                model_remains: [
                  {
                    model_name: "general",
                    current_interval_remaining_percent: 95,
                    current_weekly_remaining_percent: 60,
                  },
                ],
                base_resp: { status_code: 0 },
              };
            },
          };
        }
        return { ok: false, async json() { return {}; } };
      },
    });

    mgr.addOrUpdateAccount({
      region: "en",
      authMode: "oauth",
      accessToken: "tok_abc",
      refreshToken: "ref_abc",
      expiresAtMs: 1_800_099_000_000,
      accountId: "591",
      email: "test@example.com",
      userName: "TestUser",
    });

    const refreshed = await mgr.refreshAllQuotas("en");
    const refreshedList = Array.isArray(refreshed) ? refreshed : refreshed.accounts;
    assert.equal(refreshedList.length, 1);
    assert.equal(refreshedList[0].plan, "M Plan Build");

    const listed = mgr.listAccounts("en");
    const listArr = Array.isArray(listed) ? listed : listed.accounts;
    assert.equal(listArr[0].plan, "M Plan Build");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
