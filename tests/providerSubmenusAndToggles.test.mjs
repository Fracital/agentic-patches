import test from "node:test";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const LIVE_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_SRC = fs.readFileSync(LIVE_PATH, "utf8");
const PROXY_SRC = fs.readFileSync(PROXY_PATH, "utf8");

function makeTempConfigDir() {
  const base = fs.existsSync("/dev/shm") ? "/dev/shm" : os.tmpdir();
  const dir = fs.mkdtempSync(path.join(base, "agy-prov-toggle-"));
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = dir;
  return {
    dir,
    cleanup() {
      if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
      else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
      try { fs.rmSync(dir, { recursive: true, force: true }); } catch {}
    },
  };
}

function makeMockRes() {
  const res = {
    statusCode: 200,
    headers: {},
    body: "",
    writeHead(code, headers = {}) {
      this.statusCode = code;
      this.headers = headers;
    },
    end(chunk = "") {
      this.body += String(chunk);
    },
  };
  return res;
}

test("ChatGPT enabled-models persists in config.json and filters snapshot models", async () => {
  const env = makeTempConfigDir();
  try {
    const accountProxy = require(PROXY_PATH);
    const mgr = new accountProxy.AccountProxyManager();

    // Default unset enables all catalog models
    const initial = mgr.getChatGptProviderSnapshot();
    assert.ok(Array.isArray(initial.allModels) && initial.allModels.length >= 2, "expected ChatGPT catalog models");
    assert.equal(initial.models.length, initial.allModels.length, "unset chatgptEnabledModels should default to all catalog models");
    assert.deepEqual(
      initial.enabledModels,
      initial.allModels.map((m) => String(m.id).trim().toLowerCase())
    );

    // Toggle one model off via HTTP route
    const targetOff = String(initial.allModels[0].id).trim().toLowerCase();
    const res1 = makeMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/chatgpt/enabled-models",
      { method: "POST", url: "/_agy/providers/chatgpt/enabled-models" },
      res1,
      Buffer.from(JSON.stringify({ modelId: targetOff, enabled: false }))
    );
    assert.equal(res1.statusCode, 200);
    const data1 = JSON.parse(res1.body);
    assert.ok(!data1.chatgpt.enabledModels.includes(targetOff), "disabled model must be removed from enabledModels");
    assert.ok(!data1.chatgpt.models.some((m) => String(m.id).toLowerCase() === targetOff), "disabled model must be removed from visible models");
    assert.equal(data1.chatgpt.allModels.length, initial.allModels.length, "allModels must keep full catalog");

    // Verify persisted in config.json under personaMod.chatgptEnabledModels
    const saved = JSON.parse(fs.readFileSync(path.join(env.dir, "config.json"), "utf8"));
    assert.ok(Array.isArray(saved?.personaMod?.chatgptEnabledModels));
    assert.ok(!saved.personaMod.chatgptEnabledModels.includes(targetOff));

    // Clear all via enabledModels: []
    const res2 = makeMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/chatgpt/enabled-models",
      { method: "POST", url: "/_agy/providers/chatgpt/enabled-models" },
      res2,
      Buffer.from(JSON.stringify({ enabledModels: [] }))
    );
    assert.equal(res2.statusCode, 200);
    const data2 = JSON.parse(res2.body);
    assert.deepEqual(data2.chatgpt.enabledModels, []);
    assert.deepEqual(data2.chatgpt.models, []);

    // Re-enable single model
    const res3 = makeMockRes();
    await mgr.handleProvidersApiRequest(
      "/_agy/providers/chatgpt/enabled-models",
      { method: "POST", url: "/_agy/providers/chatgpt/enabled-models" },
      res3,
      Buffer.from(JSON.stringify({ modelId: targetOff, enabled: true }))
    );
    assert.equal(res3.statusCode, 200);
    const data3 = JSON.parse(res3.body);
    assert.deepEqual(data3.chatgpt.enabledModels, [targetOff]);
    assert.equal(data3.chatgpt.models.length, 1);
    assert.equal(String(data3.chatgpt.models[0].id).toLowerCase(), targetOff);
  } finally {
    env.cleanup();
  }
});

test("accountProxy orchestrator candidate discovery honors toggled chatgpt and opencode models", () => {
  assert.match(PROXY_SRC, /const cgSnapshot = this\.getChatGptProviderSnapshot\(\);/);
  assert.doesNotMatch(PROXY_SRC, /variantId:\s*"raw@chatgpt:gpt-5\.4"/);
  assert.match(PROXY_SRC, /const enabledOcModels = Array\.isArray\(ocSnapshot\.models\) \? ocSnapshot\.models : \[\];/);
});

test("live.js renders every provider family as a clean submenu without counter or checkboxes", () => {
  // MiniMax uses buildProviderFamilyRow
  assert.match(
    LIVE_SRC,
    /buildProviderFamilyRow\("minimax",\s*"MiniMax",\s*mmModels,\s*MINIMAX_LOGO_SVG\)/,
    "MiniMax must render as its own submenu"
  );
  // All providerGroups go through buildProviderFamilyRow
  assert.match(
    LIVE_SRC,
    /listEl\.appendChild\(buildProviderFamilyRow\(pid,\s*title,\s*pModels,\s*pLogo\)\);/,
    "All providerGroups must render via buildProviderFamilyRow"
  );
  // Model-picker submenu triggers and rows stay clean (no enabled/total badge or inline checkboxes)
  assert.doesNotMatch(LIVE_SRC, /data-agy-provider-count/);
  assert.doesNotMatch(LIVE_SRC, /data-agy-model-toggle/);
  assert.doesNotMatch(LIVE_SRC, /data-agy-model-enabled/);
  // ChatGPT models card exists and is mounted in Settings
  assert.match(LIVE_SRC, /function buildChatGptModelsCard\(\)/);
  assert.match(LIVE_SRC, /data-agy-chatgpt-card",\s*"1"/);
  assert.match(LIVE_SRC, /panel\.appendChild\(buildChatGptModelsCard\(\)\);/);
  // OpenCode submenu stays visible even when 0 models enabled; AI Studio stays absent while disconnected
  assert.match(LIVE_SRC, /if \(pid === "opencode"\) \{[\s\S]{0,200}toggleInfo\.allModels\.length > 0/);
  assert.match(LIVE_SRC, /else if \(pid === "freebuff" \|\| pid === "chatgpt"\) \{[\s\S]{0,120}if \(hasPooled \|\| entry\?\.connected\)/);
});

test("live.js getConnectedProviderModels and getProviderToggleInfo honor chatgpt enabledModels", () => {
  const start = LIVE_SRC.indexOf("  function getProviderCatalog(");
  const end = LIVE_SRC.indexOf("  function humanizeModelId(");
  assert.ok(start > 0 && end > start, "could not locate provider helper block");
  const snippet = LIVE_SRC.slice(start, end);
  const api = vm.runInNewContext(
    `(() => {\nconst cachedProvidersState = null;\n${snippet}\nreturn { getProviderCatalog, getConnectedProviderModels, getProviderToggleInfo };\n})()`,
    {}
  );

  const mockState = {
    chatgpt: {
      connected: true,
      accounts: [{ id: "cg_1", inPool: true }],
      allModels: [{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra" }, { id: "gpt-6-luna", label: "GPT-6 Luna" }],
      catalog: [{ id: "gpt-6.3-astra", label: "GPT-6.3 Astra" }, { id: "gpt-6-luna", label: "GPT-6 Luna" }],
      models: [{ id: "gpt-6-luna", label: "GPT-6 Luna" }],
      enabledModels: ["gpt-6-luna"],
    },
    aistudio: {
      connected: false,
      accounts: [],
      catalog: [{ id: "gemini-2.5-pro", label: "Gemini 2.5 Pro" }],
    },
  };

  assert.deepEqual(
    Array.from(api.getConnectedProviderModels("chatgpt", mockState)).map((m) => m.id),
    ["gpt-6-luna"]
  );
  assert.deepEqual(Array.from(api.getConnectedProviderModels("aistudio", mockState)), []);
  const info = api.getProviderToggleInfo("chatgpt", mockState);
  assert.equal(info.toggleable, true);
  assert.equal(info.allModels.length, 2);
  assert.equal(info.enabledSet.has("gpt-6-luna"), true);
  assert.equal(info.enabledSet.has("gpt-6.3-astra"), false);
});
