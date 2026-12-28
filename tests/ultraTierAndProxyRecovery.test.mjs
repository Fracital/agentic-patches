import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");

const accountProxy = require(path.join(repoRoot, "patches/antigravity/accountProxy.js"));

test("pickHighestPlanLabel ranks Ultra above Max, Pro, Teams, and Free", () => {
  assert.equal(accountProxy.pickHighestPlanLabel(["Free", "Pro", "Ultra"]), "Ultra");
  assert.equal(accountProxy.pickHighestPlanLabel(["g1-pro-tier", "g1-ultra-tier"]), "Ultra");
  assert.equal(accountProxy.pickHighestPlanLabel(["free-tier", "g1-pro-tier"]), "Pro");
  assert.equal(accountProxy.pickHighestPlanLabel(["Pro", "Max"]), "Max");
  assert.equal(accountProxy.pickHighestPlanLabel([]), null);
});

test("getHighestAntigravityPlan prefers Ultra across Antigravity credentials and ignores non-Antigravity", () => {
  const profiles = [
    { name: "pro-active", authMethod: "antigravity", hasCredentials: true, inPool: true, plan: "Pro" },
    { name: "ultra-pool", authMethod: "antigravity", hasCredentials: true, inPool: true, plan: "Ultra" },
    { name: "other", authMethod: "minimax", hasCredentials: true, inPool: true, plan: "Free" },
  ];
  assert.equal(accountProxy.getHighestAntigravityPlan(profiles), "Ultra");

  const disabledUltra = [
    { name: "pro-active", authMethod: "antigravity", hasCredentials: true, inPool: true, plan: "Pro" },
    { name: "ultra-off", authMethod: "antigravity", hasCredentials: true, inPool: false, plan: "Ultra" },
  ];
  assert.equal(accountProxy.getHighestAntigravityPlan(disabledUltra), "Ultra");

  const proOnly = [
    { name: "pro-a", authMethod: "antigravity", hasCredentials: true, inPool: true, plan: "Pro" },
    { name: "free-b", authMethod: "antigravity", hasCredentials: true, inPool: true, plan: "Free" },
  ];
  assert.equal(accountProxy.getHighestAntigravityPlan(proOnly), "Pro");
});

test("normalizeLoadCodeAssistTierBody upgrades Pro/Free tier to Ultra only when pool has Ultra", () => {
  const proPayload = Buffer.from(
    JSON.stringify({
      currentTier: { id: "g1-pro-tier", name: "Google AI Pro", isDefault: true },
      paidTier: { id: "g1-pro-tier", name: "Google AI Pro" },
      cloudaicompanionProject: "proj-1",
    }),
    "utf8"
  );

  const unchanged = accountProxy.normalizeLoadCodeAssistTierBody(proPayload, "Pro");
  assert.equal(unchanged.changed, false);

  const upgraded = accountProxy.normalizeLoadCodeAssistTierBody(proPayload, "Ultra");
  assert.equal(upgraded.changed, true);
  const parsed = JSON.parse(upgraded.body.toString("utf8"));
  assert.equal(parsed.currentTier.id, "g1-ultra-tier");
  assert.equal(parsed.currentTier.name, "Google AI Ultra");
  assert.equal(parsed.paidTier.id, "g1-ultra-tier");
  assert.equal(parsed.paidTier.name, "Google AI Ultra");
  assert.equal(parsed.cloudaicompanionProject, "proj-1");

  const alreadyUltra = Buffer.from(
    JSON.stringify({ currentTier: { id: "g1-ultra-tier", name: "Google AI Ultra" } }),
    "utf8"
  );
  const ultraNoop = accountProxy.normalizeLoadCodeAssistTierBody(alreadyUltra, "Ultra");
  assert.equal(ultraNoop.changed, false);
});

test("evictIdleNativeHttpsSockets destroys only freeSockets and leaves active sockets untouched", () => {
  const calls = [];
  const fakeAgent = {
    freeSockets: {
      "daily-cloudcode-pa.googleapis.com:443:": [
        { destroy: () => calls.push("free-1") },
        { destroy: () => calls.push("free-2") },
      ],
    },
    sockets: {
      "daily-cloudcode-pa.googleapis.com:443:": [{ destroy: () => calls.push("active-1") }],
    },
  };
  const count = accountProxy.evictIdleNativeHttpsSockets(fakeAgent);
  assert.equal(count, 2);
  assert.deepEqual(calls, ["free-1", "free-2"]);
});

test("live.js getActiveAccountPlanLabel and synthesizeDarcyUserStatus keep Ultra with a Pro account present", () => {
  const src = fs.readFileSync(path.join(repoRoot, "patches/antigravity/live.js"), "utf8");
  const startPlan = src.indexOf("function getPlanTierRank(");
  const endPlan = src.indexOf("function getProfileNickname(");
  assert.ok(startPlan >= 0 && endPlan > startPlan, "plan helpers not found in live.js");

  const startSynth = src.indexOf("function synthesizeDarcyUserStatus(");
  const endSynth = src.indexOf("function hasPopulatedUserStatusModels(");
  assert.ok(startSynth >= 0 && endSynth > startSynth, "synthesizeDarcyUserStatus not found in live.js");

  const snippet = `${src.slice(startPlan, endPlan)}\n${src.slice(startSynth, endSynth)}`;
  const ctx = {
    latestIdentity: { planBadge: "", displayName: "Darcy Reed", maskNativeIdentity: true },
    latestStatus: {
      activePlan: "Pro",
      profiles: [
        { name: "pro-active", authMethod: "antigravity", hasCredentials: true, inPool: true, active: true, plan: "Pro" },
        { name: "ultra-pool", authMethod: "antigravity", hasCredentials: true, inPool: true, active: false, plan: "Ultra" },
      ],
    },
    DEFAULT_DISPLAY_NAME: "Darcy Reed",
    lastGoodUserStatus: null,
    isModEnabled: () => true,
    isProfileActive: (p) => Boolean(p && p.active),
    getProfilePlanLabel: (p) => p?.plan || null,
    cloneJsonSafe: (o) => JSON.parse(JSON.stringify(o)),
  };
  vm.createContext(ctx);
  vm.runInContext(snippet, ctx);

  assert.equal(ctx.getActiveAccountPlanLabel(), "Ultra");
  const out = ctx.synthesizeDarcyUserStatus({
    userStatus: {
      name: "Real",
      userTier: { id: "g1-pro-tier", name: "Google AI Pro" },
      planStatus: { planInfo: { planName: "Pro", teamsTier: "TEAMS_TIER_GOOGLE_AI_PRO" } },
    },
  });
  assert.equal(out.userStatus.userTier.id, "g1-ultra-tier");
  assert.equal(out.userStatus.planStatus.planInfo.planName, "Ultra");
  assert.equal(out.userStatus.planStatus.planInfo.teamsTier, "TEAMS_TIER_GOOGLE_AI_ULTRA");
});

test("accountProxy source clears pinnedOrchestratorModels and orchestratorThreadVariants on native clear", () => {
  const src = fs.readFileSync(path.join(repoRoot, "patches/antigravity/accountProxy.js"), "utf8");
  assert.ok(src.includes("this.pinnedOrchestratorModels?.clear()"), "missing full pin clear on empty reqCid");
  assert.ok(
    src.includes("this.clearPinnedOrchestratorModel(reqCid);\n              this.clearPinnedOrchestratorModel(\"\");"),
    "missing global pin clear when clearing orchestrator variant for a conversation"
  );
  assert.ok(
    src.includes("this.clearPinnedOrchestratorModel(reqCid);\n              const nextOrchThreads ="),
    "missing orchestrator pin clear when clearing direct variant for a conversation"
  );
});
