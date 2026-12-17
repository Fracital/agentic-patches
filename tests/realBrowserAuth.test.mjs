import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import { syncRuntimePatchDir } from "../patches/antigravity/index.mjs";

const require = createRequire(import.meta.url);
const browserAuth = require("../patches/antigravity/realBrowserAuth.js");

test("Chrome auth launch uses an isolated profile and no automation flags", () => {
  const args = browserAuth.buildChromeLaunchArgs("/tmp/agy-auth-test", "https://accounts.google.com/o/oauth2/v2/auth", {
    enableCdp: false,
  });
  assert.ok(args.includes("--user-data-dir=/tmp/agy-auth-test"));
  assert.ok(args.includes("https://accounts.google.com/o/oauth2/v2/auth"));
  assert.ok(!args.some((arg) => /--enable-automation|--headless|--remote-debugging-port/.test(arg)));
});

test("realBrowserAuth exposes native Google OAuth helpers without ChatGPT/AI Studio scrapers", () => {
  assert.equal(typeof browserAuth.runGoogleOAuthLoopback, "function");
  assert.equal(typeof browserAuth.openUrlInRealBrowser, "function");
  assert.equal(typeof browserAuth.findRealBrowserBinary, "function");
  assert.equal(typeof browserAuth.buildChromeLaunchArgs, "function");
  assert.equal(browserAuth.signInWithRealBrowser, undefined);
  assert.equal(browserAuth.buildImportedWebSession, undefined);
  assert.equal(browserAuth.extractAiStudioSapisid, undefined);
  assert.equal(browserAuth.CdpClient, undefined);
});

test("Runtime sync installs realBrowserAuth.js alongside customPatches.js without stickyThreads.mjs", () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "agy-real-auth-assets-"));
  try {
    const result = syncRuntimePatchDir(target);
    assert.ok(result.updated.some((p) => p === path.join(target, "realBrowserAuth.js")));
    assert.ok(fs.readFileSync(path.join(target, "realBrowserAuth.js"), "utf8").includes("runGoogleOAuthLoopback"));
    assert.ok(fs.existsSync(path.join(target, "customPatches.js")));
    assert.equal(fs.existsSync(path.join(target, "stickyThreads.mjs")), false);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});
