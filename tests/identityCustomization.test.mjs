import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

test("getIdentity defaults to Darcy Reed, empty planBadge, and bundled avatar.png", () => {
  withTempConfig((mgr) => {
    const id = mgr.getIdentity();
    assert.equal(id.displayName, "Darcy Reed");
    assert.equal(id.defaultDisplayName, "Darcy Reed");
    assert.equal(id.planBadge, "");
    assert.equal(id.maskNativeIdentity, true);
    assert.equal(id.hasCustomAvatar, false);
    assert.ok(typeof id.avatarDataUrl === "string" && id.avatarDataUrl.startsWith("data:image/png;base64,"));
  });
});

test("saveAgenticConfig persists custom displayName, planBadge, and avatarDataUrl, and reset restores defaults", () => {
  withTempConfig((mgr) => {
    mgr.saveAgenticConfig({
      identity: {
        displayName: "Nova",
        planBadge: "Max",
        maskNativeIdentity: false,
        avatarDataUrl: SAMPLE_PNG_DATA_URL,
      },
    });
    const custom = mgr.getIdentity();
    assert.equal(custom.displayName, "Nova");
    assert.equal(custom.planBadge, "Max");
    assert.equal(custom.maskNativeIdentity, false);
    assert.equal(custom.avatarDataUrl, SAMPLE_PNG_DATA_URL);
    assert.equal(custom.hasCustomAvatar, true);

    mgr.saveAgenticConfig({
      identity: {
        displayName: "",
        planBadge: "",
        maskNativeIdentity: true,
        avatarDataUrl: "",
      },
    });
    const reset = mgr.getIdentity();
    assert.equal(reset.displayName, "Darcy Reed");
    assert.equal(reset.planBadge, "");
    assert.equal(reset.maskNativeIdentity, true);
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

test("saveAgenticConfig normalizes and persists festive toggles", () => {
  withTempConfig((mgr) => {
    const def = mgr.getAgenticConfig().festive;
    assert.deepEqual(def, { snow: true, frost: true, christmasHat: true });

    mgr.saveAgenticConfig({ festive: { snow: false, frost: false, christmasHat: false } });
    assert.deepEqual(mgr.getAgenticConfig().festive, { snow: false, frost: false, christmasHat: false });
  });
});

test("live.js uses clickable PFP (no Upload PFP button or Default caption) and toggles native chat-bar holiday hat", () => {
  const liveSrc = fs.readFileSync(
    path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../patches/antigravity/live.js"),
    "utf8"
  );
  assert.ok(liveSrc.includes('data-agy-appearance-identity", "1"'));
  assert.ok(liveSrc.includes("agy-ap-identity-avatar-btn"));
  assert.ok(!liveSrc.includes('"Upload PFP"'));
  assert.ok(!liveSrc.includes("Default: ${DEFAULT_DISPLAY_NAME}"));
  assert.ok(liveSrc.includes('data-agy-appearance-festive", "1"'));
  assert.ok(liveSrc.includes("Holiday Snow"));
  assert.ok(liveSrc.includes("Composer Frost"));
  assert.ok(liveSrc.includes("Christmas Hat"));
  assert.ok(!liveSrc.includes("agy-santa-hat"));
  assert.ok(!liveSrc.includes("SANTA_HAT_SVG"));
  assert.ok(liveSrc.includes('[data-testid="holiday-hat-button"]'));
  assert.ok(liveSrc.includes('[data-testid^="holiday-hat-"]'));
});
