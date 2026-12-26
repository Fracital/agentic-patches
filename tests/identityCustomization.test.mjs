import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const accountProxy = require("../patches/antigravity/accountProxy.js");

const SAMPLE_PNG_DATA_URL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

function withTempConfig(fn) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-identity-"));
  const cfgDir = path.join(tmpDir, "cfg");
  const stateDir = path.join(tmpDir, "state");
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  try {
    const mgr = new accountProxy.AccountProxyManager();
    return fn(mgr);
  } finally {
    if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

test("getIdentity defaults to Darcy Reed and bundled avatar.png", () => {
  withTempConfig((mgr) => {
    const id = mgr.getIdentity();
    assert.equal(id.displayName, "Darcy Reed");
    assert.equal(id.defaultDisplayName, "Darcy Reed");
    assert.equal(id.maskNativeIdentity, true);
    assert.equal(id.hasCustomAvatar, false);
    assert.ok(typeof id.avatarDataUrl === "string" && id.avatarDataUrl.startsWith("data:image/png;base64,"));
  });
});

test("saveAgenticConfig persists custom displayName and avatarDataUrl, and reset restores defaults", () => {
  withTempConfig((mgr) => {
    mgr.saveAgenticConfig({
      identity: {
        displayName: "Nova",
        avatarDataUrl: SAMPLE_PNG_DATA_URL,
      },
    });
    const custom = mgr.getIdentity();
    assert.equal(custom.displayName, "Nova");
    assert.equal(custom.avatarDataUrl, SAMPLE_PNG_DATA_URL);
    assert.equal(custom.hasCustomAvatar, true);

    mgr.saveAgenticConfig({
      identity: {
        displayName: "",
        avatarDataUrl: "",
      },
    });
    const reset = mgr.getIdentity();
    assert.equal(reset.displayName, "Darcy Reed");
    assert.equal(reset.hasCustomAvatar, false);
    assert.notEqual(reset.avatarDataUrl, SAMPLE_PNG_DATA_URL);
  });
});

test("saveAgenticConfig rejects invalid or non-image avatarDataUrl values", () => {
  withTempConfig((mgr) => {
    mgr.saveAgenticConfig({
      identity: {
        avatarDataUrl: "data:text/html;base64,PHNjcmlwdD5hbGVydCgxKTwvc2NyaXB0Pg==",
      },
    });
    assert.equal(mgr.getIdentity().hasCustomAvatar, false);

    mgr.saveAgenticConfig({
      identity: {
        avatarDataUrl: "javascript:alert(1)",
      },
    });
    assert.equal(mgr.getIdentity().hasCustomAvatar, false);
  });
});

test("live.js exposes Profile Identity controls with Upload PFP and Reset", () => {
  const liveSrc = fs.readFileSync(
    path.resolve(path.dirname(new URL(import.meta.url).pathname), "../patches/antigravity/live.js"),
    "utf8"
  );
  assert.ok(liveSrc.includes('data-agy-appearance-identity", "1"'));
  assert.ok(liveSrc.includes('"Upload PFP"'));
  assert.ok(liveSrc.includes("applyIdentityUpdate({ displayName: DEFAULT_DISPLAY_NAME, avatarDataUrl: \"\" })"));
});
