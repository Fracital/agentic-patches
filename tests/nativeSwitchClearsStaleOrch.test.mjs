import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function makeFakeProxy(initialConfig = {}) {
  const proxy = Object.create(AccountProxyManager.prototype);
  proxy._cfg = JSON.parse(JSON.stringify(initialConfig));
  proxy.pinnedOrchestratorModels = new Map();
  proxy.lastRoutes = new Map();
  proxy.getAgenticConfig = () => proxy._cfg;
  proxy.saveAgenticConfig = (patch) => {
    if (patch?.personaMod) {
      proxy._cfg.personaMod = { ...(proxy._cfg.personaMod || {}), ...patch.personaMod };
    }
    return proxy._cfg;
  };
  return proxy;
}

test("newer native clear in threadVariants clears stale orchestratorThreadVariants and pin", () => {
  const convId = "c83b9aa3-e36d-495d-989c-24b829f94229";
  const proxy = makeFakeProxy({
    mods: { personaMod: true },
    personaMod: {
      orchestratorThreadVariants: {
        [convId]: {
          activeVariantId: "kali-neon@minimax:MiniMax-M3.1-Flash",
          thinkingLevel: "medium",
          updatedAtMs: 1000,
        },
      },
      threadVariants: {
        [convId]: {
          activeVariantId: "",
          thinkingLevel: "",
          updatedAtMs: 2000,
        },
      },
    },
  });
  proxy.setPinnedOrchestratorModel(convId, "kali-neon@minimax:MiniMax-M3.1-Flash", "medium");
  const pin = proxy.pinnedOrchestratorModels.get(convId);
  if (pin) pin.updatedAtMs = 1500;

  const s = proxy.getPersonaSettings(convId);
  assert.equal(s.activeVariantId, "");
  assert.equal(s.orchestratorVariantId, "");
  assert.equal(s.orchestratorThinkingLevel, "");
  assert.equal(proxy.pinnedOrchestratorModels.has(convId), false);
});

test("switching back to MiniMax with newer orchestratorThreadVariants timestamp works", () => {
  const convId = "c83b9aa3-e36d-495d-989c-24b829f94229";
  const proxy = makeFakeProxy({
    mods: { personaMod: true },
    personaMod: {
      threadVariants: {
        [convId]: {
          activeVariantId: "",
          thinkingLevel: "",
          updatedAtMs: 2000,
        },
      },
      orchestratorThreadVariants: {
        [convId]: {
          activeVariantId: "kali-neon@minimax:MiniMax-M3.1-Flash",
          thinkingLevel: "medium",
          updatedAtMs: 3000,
        },
      },
    },
  });

  const s = proxy.getPersonaSettings(convId);
  assert.equal(s.activeVariantId, "");
  assert.equal(s.orchestratorVariantId, "kali-neon@minimax:MiniMax-M3.1-Flash");
  assert.equal(s.orchestratorThinkingLevel, "medium");
});

test("newer native clear in orchestratorThreadVariants clears stale direct threadVariants", () => {
  const convId = "036e8c31-eabc-4b8a-91b6-4315a5a1fe84";
  const proxy = makeFakeProxy({
    mods: { personaMod: true },
    personaMod: {
      threadVariants: {
        [convId]: {
          activeVariantId: "kali-neon@minimax:MiniMax-M3.1-Flash",
          thinkingLevel: "high",
          updatedAtMs: 1000,
        },
      },
      orchestratorThreadVariants: {
        [convId]: {
          activeVariantId: "",
          thinkingLevel: "",
          updatedAtMs: 2000,
        },
      },
    },
  });

  const s = proxy.getPersonaSettings(convId);
  assert.equal(s.activeVariantId, "");
  assert.equal(s.thinkingLevel, "");
  assert.equal(s.orchestratorVariantId, "");
});
