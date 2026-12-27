import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { applyAntigravityPatches } from "../patches/antigravity/index.mjs";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  importNativeAntigravityAccount,
  DECOUPLED_SESSION_EMAIL,
} = require("../patches/antigravity/accountProxy.js");

function makeJwt(payload) {
  const header = Buffer.from(JSON.stringify({ alg: "RS256", typ: "JWT" })).toString("base64url");
  const body = Buffer.from(JSON.stringify(payload)).toString("base64url");
  return `${header}.${body}.sig`;
}

function makeTempRoot(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

test("first-time import snapshots native jetski token and oauth_creds and activates profile", () => {
  const tmpHome = makeTempRoot("agy-first-import-");
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    const stateDir = path.join(tmpHome, ".local", "state", "agy-account");
    fs.mkdirSync(path.join(geminiDir, "antigravity"), { recursive: true });

    const jetskiToken = {
      token: {
        access_token: "ya29.native-access",
        token_type: "Bearer",
        refresh_token: "1//native-refresh",
        expiry: "2030-01-01T00:00:00Z",
      },
      auth_method: "consumer",
      id_token_email: "alice@example.com",
    };
    const oauthCreds = {
      access_token: "ya29.native-oauth",
      refresh_token: "1//native-oauth-refresh",
      id_token: makeJwt({ email: "alice@example.com" }),
    };
    const googleAccounts = { active: "alice@example.com" };

    fs.writeFileSync(path.join(geminiDir, "jetski-standalone-oauth-token"), JSON.stringify(jetskiToken, null, 2));
    fs.writeFileSync(path.join(geminiDir, "oauth_creds.json"), JSON.stringify(oauthCreds, null, 2));
    fs.writeFileSync(path.join(geminiDir, "antigravity", "oauth_creds.json"), JSON.stringify(oauthCreds, null, 2));
    fs.writeFileSync(path.join(geminiDir, "google_accounts.json"), JSON.stringify(googleAccounts, null, 2));

    const res = importNativeAntigravityAccount({ homeDir: tmpHome, stateDir });
    assert.equal(res.ok, true);
    assert.equal(res.imported, true);
    assert.equal(res.profileName, "alice-example.com");
    assert.equal(res.email, "alice@example.com");
    assert.equal(res.activated, true);
    assert.ok(res.copiedFiles.includes("jetski-standalone-oauth-token"));
    assert.ok(res.copiedFiles.includes("oauth_creds.json"));
    assert.ok(res.copiedFiles.includes(path.join("antigravity", "oauth_creds.json")));
    assert.ok(res.copiedFiles.includes("google_accounts.json"));

    const snapDir = path.join(stateDir, "profiles", "alice-example.com");
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(snapDir, "jetski-standalone-oauth-token"), "utf8")),
      jetskiToken
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(snapDir, "oauth_creds.json"), "utf8")),
      oauthCreds
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(snapDir, "antigravity", "oauth_creds.json"), "utf8")),
      oauthCreds
    );

    const proxyState = JSON.parse(fs.readFileSync(path.join(stateDir, "proxy-state.json"), "utf8"));
    assert.equal(proxyState.activeProfile, "alice-example.com");
    assert.deepEqual(proxyState.disabledProfiles, []);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("first-time import extracts email from oauth_creds.json JWT when jetski token is absent", () => {
  const tmpHome = makeTempRoot("agy-oauth-jwt-import-");
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    const stateDir = path.join(tmpHome, "state");
    fs.mkdirSync(geminiDir, { recursive: true });

    const oauthCreds = {
      access_token: "ya29.jwt-only",
      refresh_token: "1//jwt-refresh",
      id_token: makeJwt({ email: "JwtUser@Example.org" }),
    };
    fs.writeFileSync(path.join(geminiDir, "oauth_creds.json"), JSON.stringify(oauthCreds));

    const res = importNativeAntigravityAccount({ homeDir: tmpHome, stateDir });
    assert.equal(res.ok, true);
    assert.equal(res.imported, true);
    assert.equal(res.email, "jwtuser@example.org");
    assert.equal(res.profileName, "jwtuser-example.org");
    assert.equal(res.activated, true);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("second run is idempotent and never duplicates profiles or mutates ~/.gemini files", () => {
  const tmpHome = makeTempRoot("agy-idempotent-import-");
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    const stateDir = path.join(tmpHome, "state");
    fs.mkdirSync(geminiDir, { recursive: true });

    const tokenPath = path.join(geminiDir, "jetski-standalone-oauth-token");
    const rawToken = JSON.stringify({
      token: { access_token: "ya29.same", refresh_token: "1//same" },
      id_token_email: "repeat@example.com",
    });
    fs.writeFileSync(tokenPath, rawToken);
    const beforeStat = fs.statSync(tokenPath);

    const first = importNativeAntigravityAccount({ homeDir: tmpHome, stateDir });
    assert.equal(first.imported, true);
    assert.equal(first.profileName, "repeat-example.com");

    const second = importNativeAntigravityAccount({ homeDir: tmpHome, stateDir });
    assert.equal(second.ok, true);
    assert.equal(second.imported, false);
    assert.equal(second.alreadyImported, true);
    assert.equal(second.profileName, "repeat-example.com");
    assert.deepEqual(second.copiedFiles, []);

    const profiles = fs.readdirSync(path.join(stateDir, "profiles"));
    assert.deepEqual(profiles, ["repeat-example.com"]);

    assert.equal(fs.readFileSync(tokenPath, "utf8"), rawToken);
    assert.equal(fs.statSync(tokenPath).mtimeMs, beforeStat.mtimeMs);
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("does not overwrite an existing profile holding a different email", () => {
  const tmpHome = makeTempRoot("agy-no-overwrite-");
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    const stateDir = path.join(tmpHome, "state");
    const existingDir = path.join(stateDir, "profiles", "default");
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.mkdirSync(existingDir, { recursive: true });

    const bobToken = {
      token: { access_token: "ya29.bob", refresh_token: "1//bob" },
      id_token_email: "bob@example.com",
    };
    fs.writeFileSync(path.join(existingDir, "jetski-standalone-oauth-token"), JSON.stringify(bobToken));
    fs.writeFileSync(
      path.join(stateDir, "proxy-state.json"),
      JSON.stringify({ activeProfile: "default", autoSwitch: true })
    );

    const aliceToken = {
      token: { access_token: "ya29.alice", refresh_token: "1//alice" },
      id_token_email: "alice@example.com",
    };
    fs.writeFileSync(path.join(geminiDir, "jetski-standalone-oauth-token"), JSON.stringify(aliceToken));

    const res = importNativeAntigravityAccount({
      homeDir: tmpHome,
      stateDir,
      profileName: "default",
    });
    assert.equal(res.ok, true);
    assert.equal(res.imported, false);
    assert.equal(res.skipped, true);
    assert.equal(res.reason, "profile-email-mismatch");
    assert.equal(res.existingEmail, "bob@example.com");

    const preserved = JSON.parse(
      fs.readFileSync(path.join(existingDir, "jetski-standalone-oauth-token"), "utf8")
    );
    assert.deepEqual(preserved, bobToken);

    const proxyState = JSON.parse(fs.readFileSync(path.join(stateDir, "proxy-state.json"), "utf8"));
    assert.equal(proxyState.activeProfile, "default");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("ignores decoupled placeholder and signed-out stub tokens and succeeds cleanly when missing", () => {
  const tmpHome = makeTempRoot("agy-missing-native-");
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    const stateDir = path.join(tmpHome, "state");

    const emptyRes = importNativeAntigravityAccount({ homeDir: tmpHome, stateDir });
    assert.equal(emptyRes.ok, true);
    assert.equal(emptyRes.imported, false);
    assert.equal(emptyRes.reason, "no-native-credentials");

    fs.mkdirSync(geminiDir, { recursive: true });
    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        token: { access_token: "agy-decoupled-session-token", refresh_token: "agy-decoupled-refresh-token" },
        id_token_email: DECOUPLED_SESSION_EMAIL,
        agy_decoupled_session: true,
      })
    );
    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token-unified"),
      JSON.stringify({ token: null, aicode_scope_sign_out_attempted_at: 1700000000 })
    );

    const stubRes = importNativeAntigravityAccount({ homeDir: tmpHome, stateDir });
    assert.equal(stubRes.ok, true);
    assert.equal(stubRes.imported, false);
    assert.equal(stubRes.reason, "no-native-credentials");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("applyAntigravityPatches invokes native account import safely on fresh and logged-in homes", () => {
  const tmpHome = makeTempRoot("agy-apply-import-");
  try {
    const patchDir = path.join(tmpHome, "patch-dir");
    const stateDir = path.join(tmpHome, "state");
    const geminiDir = path.join(tmpHome, ".gemini");

    // Fresh machine without ~/.gemini must not fail apply.
    const freshRes = applyAntigravityPatches({
      patchDir,
      liveOnly: true,
      skipPrefs: true,
      homeDir: tmpHome,
      geminiDir,
      stateDir,
    });
    assert.equal(freshRes.nativeAccountImport.ok, true);
    assert.equal(freshRes.nativeAccountImport.imported, false);

    // Logged-in native account gets imported during apply.
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        token: { access_token: "ya29.apply", refresh_token: "1//apply" },
        id_token_email: "applyuser@example.com",
      })
    );
    const applyRes = applyAntigravityPatches({
      patchDir,
      liveOnly: true,
      skipPrefs: true,
      homeDir: tmpHome,
      geminiDir,
      stateDir,
    });
    assert.equal(applyRes.nativeAccountImport.ok, true);
    assert.equal(applyRes.nativeAccountImport.imported, true);
    assert.equal(applyRes.nativeAccountImport.profileName, "applyuser-example.com");
  } finally {
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("AccountProxyManager startup imports native account when profiles dir is empty", async () => {
  const tmpHome = makeTempRoot("agy-mgr-startup-import-");
  const prevHome = process.env.HOME;
  const prevStateDir = process.env.AGY_ACCOUNT_STATE_DIR;
  const prevGeminiDir = process.env.AGY_GEMINI_DIR;
  let mgr = null;
  try {
    const geminiDir = path.join(tmpHome, ".gemini");
    const stateDir = path.join(tmpHome, "state");
    fs.mkdirSync(geminiDir, { recursive: true });
    fs.writeFileSync(
      path.join(geminiDir, "jetski-standalone-oauth-token"),
      JSON.stringify({
        token: { access_token: "ya29.startup", refresh_token: "1//startup" },
        id_token_email: "startup@example.com",
      })
    );

    process.env.HOME = tmpHome;
    process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
    delete process.env.AGY_GEMINI_DIR;

    mgr = new AccountProxyManager();
    await mgr.ensureStarted({ preferredPort: 0 });

    const snapPath = path.join(stateDir, "profiles", "startup-example.com", "jetski-standalone-oauth-token");
    assert.equal(fs.existsSync(snapPath), true);
    assert.equal(mgr.activeProfileOverride, "startup-example.com");
  } finally {
    if (mgr) {
      try { await mgr.stop(); } catch {}
    }
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    if (prevStateDir === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevStateDir;
    if (prevGeminiDir === undefined) delete process.env.AGY_GEMINI_DIR;
    else process.env.AGY_GEMINI_DIR = prevGeminiDir;
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});
