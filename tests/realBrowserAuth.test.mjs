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
  const args = browserAuth.buildChromeLaunchArgs("/tmp/agy-auth-test", "https://chatgpt.com", {
    enableCdp: true,
  });
  assert.ok(args.includes("--user-data-dir=/tmp/agy-auth-test"));
  assert.ok(args.includes("--remote-debugging-port=0"));
  assert.ok(args.includes("https://chatgpt.com"));
  assert.ok(!args.some((arg) => /--enable-automation|--headless/.test(arg)));
});

test("Cookie imports filter cross-site cookies from Chrome JSON exports", async () => {
  const input = JSON.stringify({
    email: "person@example.test",
    authUser: "1",
    cookies: [
      { domain: ".google.com", name: "SAPISID", value: "google-secret", path: "/" },
      { domain: ".google.com", name: "SID", value: "google-sid", path: "/" },
      { domain: ".chatgpt.com", name: "__Secure-next-auth.session-token", value: "chatgpt-secret" },
      { domain: ".unrelated.example", name: "sso-token", value: "unrelated-secret" },
    ],
  });
  const session = await browserAuth.buildImportedWebSession("aistudio", input);
  assert.equal(session.sapisid, "google-secret");
  assert.equal(session.email, "person@example.test");
  assert.equal(session.authUser, "1");
  assert.equal(session.cookies.length, 2);
  assert.ok(!session.cookieHeader.includes("chatgpt-secret"));
  assert.ok(!session.cookieHeader.includes("unrelated-secret"));
});

test("Netscape cookies.txt and plain Cookie headers import cleanly", () => {
  const netscape = [
    "# Netscape HTTP Cookie File",
    ".chatgpt.com\tTRUE\t/\tTRUE\t123456\t__Secure-next-auth.session-token\tsecret",
    ".example.com\tTRUE\t/\tFALSE\t123456\toutside\tignore",
  ].join("\n");
  const parsed = browserAuth.parseImportedCookies(netscape, "chatgpt");
  assert.equal(parsed.length, 1);
  assert.equal(parsed[0].name, "__Secure-next-auth.session-token");
  const header = browserAuth.parseImportedCookies("Cookie: SAPISID=one; SID=two", "aistudio");
  assert.equal(header.length, 2);
  assert.equal(header[0].domain, ".google.com");
});

test("JSON sessions with a Cookie header and accessToken can be imported", async () => {
  const imported = await browserAuth.buildImportedWebSession("chatgpt", {
    cookieHeader: "Cookie: __Secure-next-auth.session-token=token",
    accessToken: "access",
  });
  assert.equal(imported.accessToken, "access");
  assert.equal(imported.cookies.length, 1);
});

test("ChatGPT cookie import resolves an access token and returns no cross-provider cookies", async () => {
  const input = {
    cookies: [
      { domain: ".chatgpt.com", name: "__Secure-next-auth.session-token", value: "session-secret" },
      { domain: ".google.com", name: "SAPISID", value: "google-secret" },
    ],
  };
  let receivedHeader = "";
  const session = await browserAuth.buildImportedWebSession("chatgpt", input, {
    fetchSession: async (header) => {
      receivedHeader = header;
      return { accessToken: "access-secret", user: { email: "person@example.test" } };
    },
  });
  assert.equal(session.accessToken, "access-secret");
  assert.equal(session.email, "person@example.test");
  assert.ok(receivedHeader.includes("session-secret"));
  assert.ok(!receivedHeader.includes("google-secret"));
  assert.equal(session.cookies.length, 1);
});

test("ChatGPT import rejects cookies without a usable access token without disclosing cookies", async () => {
  await assert.rejects(
    browserAuth.buildImportedWebSession(
      "chatgpt",
      [{ domain: ".chatgpt.com", name: "__Secure-next-auth.session-token", value: "private-cookie" }],
      { fetchSession: async () => null }
    ),
    (err) => {
      assert.match(err.message, /did not yield an access token/);
      assert.ok(!err.message.includes("private-cookie"));
      return true;
    }
  );
  await assert.rejects(
    browserAuth.buildImportedWebSession("aistudio", "[invalid json"),
    /not valid JSON/
  );
});

test("Runtime sync installs realBrowserAuth.js alongside customPatches.js", () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "agy-real-auth-assets-"));
  try {
    const result = syncRuntimePatchDir(target);
    assert.ok(result.updated.some((p) => p === path.join(target, "realBrowserAuth.js")));
    assert.ok(fs.readFileSync(path.join(target, "realBrowserAuth.js"), "utf8").includes("signInWithRealBrowser"));
    assert.ok(fs.existsSync(path.join(target, "customPatches.js")));
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});
