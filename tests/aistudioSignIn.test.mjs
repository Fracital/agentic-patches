import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";
import { Readable } from "node:stream";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");
const LIVE_JS_PATH = path.resolve(import.meta.dirname, "../patches/antigravity/live.js");

function makeTempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-aistudio-signin-"));
}

test("createAiStudioProviderManager exposes honest manual_key browser login flow", () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const mgr = personaMod.createAiStudioProviderManager({ storePath });

    const started = mgr.startBrowserLogin();
    assert.equal(started.ok, true);
    assert.equal(started.status, "manual_key");
    assert.equal(started.mode, "manual_key");
    assert.equal(started.authUrl, "https://aistudio.google.com/app/apikey");
    assert.equal(started.verificationUri, "https://aistudio.google.com/app/apikey");
    assert.match(started.instructions, /aistudio\.google\.com\/app\/apikey/);

    const polledBefore = mgr.pollBrowserLogin();
    assert.equal(polledBefore.status, "manual_key");
    assert.equal(polledBefore.connected, false);
    assert.equal(polledBefore.accounts.length, 0);
    assert.deepEqual(polledBefore.catalog, []);

    const cancelled = mgr.cancelBrowserLogin();
    assert.equal(cancelled.status, "cancelled");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createAiStudioProviderManager stores API key with 0600 mode, deduplicates, and rejects empty key", () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const mgr = personaMod.createAiStudioProviderManager({ storePath });

    assert.throws(
      () => mgr.addApiKey({ label: "Empty", apiKey: "   " }),
      (err) => err.statusCode === 400 && /API key is required/i.test(err.message)
    );

    const first = mgr.addApiKey({ label: "Studio Primary", apiKey: "AIzaTestFixtureKey001", setActive: true });
    assert.equal(first.label, "Studio Primary");
    assert.equal(first.authMode, "api-key");
    assert.equal(first.hasToken, true);
    assert.equal(first.active, true);

    const mode = fs.statSync(storePath).mode & 0o777;
    assert.equal(mode, 0o600);

    const polledAfter = mgr.pollBrowserLogin();
    assert.equal(polledAfter.connected, true);
    assert.equal(polledAfter.activeAccountId, first.id);
    assert.equal(polledAfter.accounts.length, 1);

    // Re-adding the same key updates instead of duplicating.
    const dup = mgr.addApiKey({ label: "Studio Renamed", apiKey: "AIzaTestFixtureKey001", setActive: true });
    assert.equal(dup.id, first.id);
    assert.equal(mgr.listAccounts().accounts.length, 1);
    assert.equal(mgr.listAccounts().accounts[0].label, "Studio Renamed");

    mgr.removeAccount(first.id);
    assert.equal(mgr.listAccounts().connected, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("createAiStudioProviderManager.refreshModels sends x-goog-api-key and filters generateContent models", async () => {
  const tmpDir = makeTempDir();
  try {
    const storePath = path.join(tmpDir, "aistudio-accounts.json");
    const seen = [];
    const stubFetch = async (url, opts) => {
      seen.push({ url, headers: opts?.headers || {} });
      return {
        ok: true,
        async json() {
          return {
            models: [
              {
                name: "models/gemini-2.5-pro",
                displayName: "Gemini 2.5 Pro",
                inputTokenLimit: 1048576,
                outputTokenLimit: 65536,
                supportedGenerationMethods: ["generateContent"],
              },
              {
                name: "models/text-embedding-004",
                displayName: "Embedding",
                supportedGenerationMethods: ["embedContent"],
              },
            ],
          };
        },
      };
    };

    const mgr = personaMod.createAiStudioProviderManager({ storePath, fetchImpl: stubFetch });
    mgr.addApiKey({ label: "Studio 1", apiKey: "AIzaStubKeyForModels" });

    const catalog = await mgr.refreshModels();
    assert.equal(seen.length, 1);
    assert.equal(seen[0].url, "https://generativelanguage.googleapis.com/v1beta/models");
    assert.equal(seen[0].headers["x-goog-api-key"], "AIzaStubKeyForModels");
    assert.deepEqual(
      catalog.map((m) => m.id),
      ["gemini-2.5-pro"]
    );
    const activeAcct = mgr.listAccounts().accounts[0];
    mgr.removeAccount(activeAcct.id);
    assert.deepEqual(mgr.listAccounts().catalog, []);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("live.js AI Studio sign-in launches browser, handles empty key, cancel, refresh, and error recovery", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /const AISTUDIO_API_KEYS_URL = "https:\/\/aistudio\.google\.com\/app\/apikey";/);
  assert.match(src, /aisLoginBtn\.textContent = "Open AI Studio API Keys";/);
  assert.match(src, /const launchAiStudioBrowserFlow = async \(\) => \{/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/login-start", \{ method: "POST" \}\)/);
  assert.match(src, /openExternalAuthUrl\(targetUrl\);/);
  assert.match(src, /aisLoginBtn\.addEventListener\("click", \(\) => \{\s*void launchAiStudioBrowserFlow\(\);/);
  assert.match(
    src,
    /aistudioBtn\.addEventListener\("click", \(\) => \{\s*const open = aistudioPanel\.style\.display === "flex";\s*collapseProviderPanels\(\);\s*if \(!open\) \{\s*aistudioPanel\.style\.display = "flex";\s*void launchAiStudioBrowserFlow\(\);/
  );
  assert.match(src, /aisKeyCancelBtn\.addEventListener\("click"/);
  assert.match(src, /Paste an AI Studio API key \(AIza\.\.\.\) first\./);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/accounts\/add-key"/);
  assert.match(src, /personaApiFetch\("\/_agy\/providers\/aistudio\/models", \{ method: "POST" \}\)/);
  assert.match(src, /aisKeySaveBtn\.disabled = false;\s*\}\s*\}\);/);
  // Ensure we did not invent a fake device-code poll timer for AI Studio.
  assert.doesNotMatch(src, /activeDeviceFlow\s*=\s*"aistudio"|kind\s*===\s*"aistudio"/);
});

test("accountProxy wires /_agy/providers/aistudio/accounts/login-{start,poll,cancel}", async () => {
  const tmpDir = makeTempDir();
  const prevCfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpDir;

  const callRoute = async (routePath) => {
    const req = Readable.from([]);
    req.method = "POST";
    req.url = routePath;
    req.headers = {};
    req.socket = { remoteAddress: "127.0.0.1" };
    const chunks = [];
    const res = {
      statusCode: 0,
      headers: {},
      headersSent: false,
      writableEnded: false,
      writeHead(code, hdrs) {
        this.statusCode = code;
        this.headers = { ...this.headers, ...(hdrs || {}) };
        this.headersSent = true;
      },
      end(chunk) {
        if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        this.writableEnded = true;
      },
      getJson() {
        return JSON.parse(Buffer.concat(chunks).toString("utf8"));
      },
    };
    await mgr.handleProvidersApiRequest(routePath, req, res, Buffer.alloc(0));
    return res;
  };

  let mgr;
  try {
    mgr = new AccountProxyManager({ mode: "auto", autoSwitch: true });
    const startRes = await callRoute("/_agy/providers/aistudio/accounts/login-start");
    assert.equal(startRes.statusCode, 200);
    const startJson = startRes.getJson();
    assert.equal(startJson.ok, true);
    assert.equal(startJson.status, "manual_key");
    assert.equal(startJson.mode, "manual_key");
    assert.equal(startJson.authUrl, "https://aistudio.google.com/app/apikey");

    const pollRes = await callRoute("/_agy/providers/aistudio/accounts/login-poll");
    assert.equal(pollRes.statusCode, 200);
    const pollJson = pollRes.getJson();
    assert.equal(pollJson.status, "manual_key");
    assert.equal(pollJson.connected, false);

    const cancelRes = await callRoute("/_agy/providers/aistudio/accounts/login-cancel");
    assert.equal(cancelRes.statusCode, 200);
    assert.equal(cancelRes.getJson().status, "cancelled");
  } finally {
    if (prevCfgDir === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfgDir;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
