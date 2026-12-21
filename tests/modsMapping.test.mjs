import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(__dirname, "..");
const antigravityDir = path.join(repoRoot, "patches", "antigravity");
const require = createRequire(import.meta.url);

const liveSrc = fs.readFileSync(path.join(antigravityDir, "live.js"), "utf8");
const proxySrc = fs.readFileSync(path.join(antigravityDir, "accountProxy.js"), "utf8");
const cliSrc = fs.readFileSync(path.join(repoRoot, "bin", "agentic-patches.mjs"), "utf8");

function liveDefaultMods() {
  const block = /const DEFAULT_MODS = \{([\s\S]*?)\};/.exec(liveSrc);
  assert.ok(block, "DEFAULT_MODS block in live.js");
  return [...block[1].matchAll(/^\s*(\w+):/gm)].map((m) => m[1]);
}

function withEnv(patch, fn) {
  const prev = {};
  for (const k of Object.keys(patch)) {
    prev[k] = process.env[k];
    if (patch[k] === undefined) delete process.env[k];
    else process.env[k] = patch[k];
  }
  try {
    return fn();
  } finally {
    for (const k of Object.keys(patch)) {
      if (prev[k] === undefined) delete process.env[k];
      else process.env[k] = prev[k];
    }
  }
}

test("every mod id is mapped in live.js, MOD_DEFINITIONS, customPatches and the CLI", () => {
  const ids = liveDefaultMods();
  assert.ok(ids.length >= 13);

  const defs = [...liveSrc.matchAll(/id: "(\w+)",\s*\n\s*title:/g)].map((m) => m[1]);
  assert.deepEqual([...defs].sort(), [...ids].sort(), "MOD_DEFINITIONS matches DEFAULT_MODS");

  const customPatches = require(path.join(antigravityDir, "customPatches.js"));
  assert.deepEqual([...customPatches.__KNOWN_MODS].sort(), [...ids].sort(), "customPatches KNOWN_MODS");

  const cliBlock = /const KNOWN_MOD_IDS = \[([\s\S]*?)\];/.exec(cliSrc);
  const cliIds = [...cliBlock[1].matchAll(/"(\w+)"/g)].map((m) => m[1]);
  assert.deepEqual([...cliIds].sort(), [...ids].sort(), "CLI KNOWN_MOD_IDS");
});

test("every mod id read by live.js or accountProxy.js is a known mod", () => {
  const ids = new Set(liveDefaultMods());
  const used = new Set();
  for (const m of liveSrc.matchAll(/isModEnabled\("(\w+)"\)/g)) used.add(m[1]);
  for (const m of proxySrc.matchAll(/\bmods\?\.(\w+)/g)) used.add(m[1]);
  for (const m of proxySrc.matchAll(/\bcfg\.mods\.(\w+)/g)) used.add(m[1]);
  // modelPicker and modelHijack are deleted from saved configs on purpose (retired mods).
  used.delete("modelPicker");
  used.delete("modelHijack");
  for (const id of used) assert.ok(ids.has(id), `unmapped mod id: ${id}`);
});

test("patches stand down only when every mod is off, patchesEnabled is false, or the env forces it", () => {
  const customPatches = require(path.join(antigravityDir, "customPatches.js"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-gate-"));
  const cfgFile = path.join(dir, "config.json");
  const ids = customPatches.__KNOWN_MODS;
  const probe = (cfg, env = {}) =>
    withEnv({ AGENTIC_PATCHES_CONFIG_DIR: dir, AGY_PATCHES_DISABLED: undefined, ...env }, () => {
      fs.writeFileSync(cfgFile, JSON.stringify(cfg));
      customPatches.__resetPatchesGateForTests();
      return customPatches.isPatchesDisabled();
    });
  try {
    const allOff = Object.fromEntries(ids.map((id) => [id, false]));
    assert.equal(probe({ mods: allOff }), true);
    assert.equal(probe({ mods: { ...allOff, personaMod: true } }), false);
    // A missing key means "on" (live.js sanitizeModsObject), so a partial all-false list is not a full off.
    assert.equal(probe({ mods: { accountSwitcher: false } }), false);
    assert.equal(probe({}), false);
    assert.equal(probe({ patchesEnabled: false, mods: { personaMod: true } }), true);
    assert.equal(probe({ mods: allOff }, { AGY_PATCHES_DISABLED: "0" }), false);
    assert.equal(probe({ mods: { personaMod: true } }, { AGY_PATCHES_DISABLED: "1" }), true);
  } finally {
    customPatches.__resetPatchesGateForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("attachHubPatches and prepareLanguageServerSpawn leave stock behavior alone when patches are off", () => {
  const customPatches = require(path.join(antigravityDir, "customPatches.js"));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-gate-off-"));
  try {
    withEnv(
      {
        AGENTIC_PATCHES_CONFIG_DIR: dir,
        AGY_PATCHES_DISABLED: "1",
        HOME: dir,
        AGY_ACCOUNT_STATE_DIR: path.join(dir, "state"),
      },
      () => {
        customPatches.__resetPatchesGateForTests();
        let onCalls = 0;
        const wc = { on: () => (onCalls += 1), once: () => (onCalls += 1), session: null, isDestroyed: () => false };
        customPatches.attachHubPatches({ on() {}, once() {} }, wc);
        assert.equal(onCalls, 0, "no listeners, no live.js/css injection");

        const args = ["--cloud_code_endpoint", "https://daily-cloudcode-pa.googleapis.com", "--api_server_url", "x"];
        const before = [...args];
        const env = {};
        customPatches.prepareLanguageServerSpawn(args, env);
        assert.deepEqual(args, before, "spawn args untouched");
        assert.equal(env.GOMEMLIMIT, undefined, "env untouched");
      }
    );
  } finally {
    customPatches.__resetPatchesGateForTests();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("stripPersonaCustomModels removes the persona block and keeps the rest", () => {
  const customPatches = require(path.join(antigravityDir, "customPatches.js"));
  const sample = [
    "agent_onboarding_completed: AGENT_ONBOARDING_STATE_COMPLETED",
    "custom_models_config: {",
    "  custom_models: {",
    '    key: "persona:kali-beta@minimax:MiniMax-M3.1-Flash"',
    "    value: {",
    '      display_name: "Kali Beta (MiniMax {M3.1} Flash)"',
    "    }",
    "  }",
    "}",
    "seen_nuxs: {",
    "  uids: 24",
    "}",
    "",
  ].join("\n");
  const out = customPatches.__stripPersonaCustomModels(sample);
  assert.equal(
    out,
    ["agent_onboarding_completed: AGENT_ONBOARDING_STATE_COMPLETED", "seen_nuxs: {", "  uids: 24", "}", ""].join("\n")
  );
  assert.equal(customPatches.__stripPersonaCustomModels("seen_nuxs: {\n  uids: 24\n}\n"), null);
  const native = 'custom_models_config: {\n  custom_models: {\n    key: "my-own-model"\n  }\n}\n';
  assert.equal(customPatches.__stripPersonaCustomModels(native), null, "user-owned custom models stay");
});

test("a signed-out token stub is healed with the decoupled placeholder when the pool has no real login", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-heal-"));
  try {
    withEnv({ HOME: dir, AGY_ACCOUNT_STATE_DIR: path.join(dir, "state") }, () => {
      const proxy = require(path.join(antigravityDir, "accountProxy.js"));
      const gem = path.join(dir, ".gemini");
      fs.mkdirSync(gem, { recursive: true });
      const unified = path.join(gem, "jetski-standalone-oauth-token-unified");
      fs.writeFileSync(unified, JSON.stringify({ token: null, aicode_scope_sign_out_attempted_at: 1797830329 }));
      assert.equal(proxy.isSignedOutTokenStub({ token: null }), true);
      assert.equal(proxy.isSignedOutTokenStub({ token: { access_token: "abc" } }), false);

      proxy.ensureDecoupledSessionToken({ force: false });
      const healed = JSON.parse(fs.readFileSync(unified, "utf8"));
      assert.equal(proxy.isDecoupledSessionToken(healed), true);
      assert.ok(healed.token.access_token);
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("restoreStockSessionToken swaps the placeholder for the active profile's real login", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-stock-"));
  try {
    withEnv({ HOME: dir, AGY_ACCOUNT_STATE_DIR: path.join(dir, "state") }, () => {
      const proxy = require(path.join(antigravityDir, "accountProxy.js"));
      const gem = path.join(dir, ".gemini");
      const prof = path.join(dir, "state", "profiles", "default");
      fs.mkdirSync(gem, { recursive: true });
      fs.mkdirSync(prof, { recursive: true });
      fs.writeFileSync(path.join(dir, "state", "state.json"), JSON.stringify({ active_profile: "default" }));
      fs.writeFileSync(
        path.join(prof, "oauth_creds.json"),
        JSON.stringify({ access_token: "real-access", refresh_token: "real-refresh", expiry_date: 1900000000000, email: "me@example.com" })
      );
      // Seed the fake placeholder by hand: ensureDecoupledSessionToken now heals straight to the real login.
      for (const name of ["jetski-standalone-oauth-token", "jetski-standalone-oauth-token-unified"]) {
        fs.writeFileSync(path.join(gem, name), JSON.stringify({ token: { access_token: "agy-decoupled-session-token" }, agy_decoupled_session: true }));
      }
      const res = proxy.restoreStockSessionToken();
      assert.equal(res.ok, true);
      assert.equal(res.action, "restored");
      for (const name of ["jetski-standalone-oauth-token", "jetski-standalone-oauth-token-unified"]) {
        const obj = JSON.parse(fs.readFileSync(path.join(gem, name), "utf8"));
        assert.equal(obj.token.access_token, "real-access", name);
        assert.equal(proxy.isDecoupledSessionToken(obj), false, name);
        assert.ok(Number.isInteger(obj.aicode_scope_sign_out_attempted_at) && obj.aicode_scope_sign_out_attempted_at > 0, name);
      }
      assert.equal(proxy.restoreStockSessionToken().action, "already-real", "second run is a no-op");

      // Existing real token without aicode_scope_sign_out_attempted_at gets stamped in place without changing its token.
      const existingPath = path.join(gem, "jetski-standalone-oauth-token");
      fs.writeFileSync(
        existingPath,
        JSON.stringify({ token: { access_token: "keep-this-token", refresh_token: "r" }, auth_method: "consumer" })
      );
      const stampRes = proxy.restoreStockSessionToken();
      assert.equal(stampRes.ok, true);
      assert.equal(stampRes.action, "stamped");
      const stampedObj = JSON.parse(fs.readFileSync(existingPath, "utf8"));
      assert.equal(stampedObj.token.access_token, "keep-this-token");
      assert.ok(Number.isInteger(stampedObj.aicode_scope_sign_out_attempted_at) && stampedObj.aicode_scope_sign_out_attempted_at > 0);
      assert.equal(proxy.restoreStockSessionToken().action, "already-real", "after stamping, next run is a no-op");
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a signed-out token stub is healed with a real pooled login when one exists", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-heal-real-"));
  try {
    withEnv({ HOME: dir, AGY_ACCOUNT_STATE_DIR: path.join(dir, "state") }, () => {
      const proxy = require(path.join(antigravityDir, "accountProxy.js"));
      const gem = path.join(dir, ".gemini");
      const live = path.join(dir, "state", "profiles", "live");
      const off = path.join(dir, "state", "profiles", "off");
      fs.mkdirSync(gem, { recursive: true });
      fs.mkdirSync(live, { recursive: true });
      fs.mkdirSync(off, { recursive: true });
      const creds = (tag, email) => JSON.stringify({ access_token: `${tag}-access`, refresh_token: `${tag}-refresh`, expiry_date: 1900000000000, email });
      fs.writeFileSync(path.join(off, "oauth_creds.json"), creds("off", "off@example.com"));
      fs.writeFileSync(path.join(live, "oauth_creds.json"), creds("live", "live@example.com"));
      fs.writeFileSync(path.join(dir, "state", "proxy-state.json"), JSON.stringify({ disabledProfiles: ["off"] }));
      fs.writeFileSync(path.join(gem, "jetski-standalone-oauth-token-unified"), JSON.stringify({ token: null }));
      const res = proxy.ensureDecoupledSessionToken({ force: false });
      assert.equal(res.ok, true);
      for (const name of ["jetski-standalone-oauth-token", "jetski-standalone-oauth-token-unified"]) {
        const obj = JSON.parse(fs.readFileSync(path.join(gem, name), "utf8"));
        assert.equal(obj.token.access_token, "live-access", name);
        assert.equal(proxy.isDecoupledSessionToken(obj), false, name);
      }
    });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
