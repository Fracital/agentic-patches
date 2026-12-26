import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const remoteSyncHubPath = path.resolve("patches/antigravity/remoteSyncHub.js");
const accountProxyPath = path.resolve("patches/antigravity/accountProxy.js");
const customPatchesPath = path.resolve("patches/antigravity/customPatches.js");

test("remoteSyncHub routes /account/persona, /account/providers, and /account/tokenmaxxing to dedicated handlers", () => {
  const src = fs.readFileSync(remoteSyncHubPath, "utf8");
  assert.ok(src.includes("targetFn = this.accountManager.handlePersonaApiRequest;"));
  assert.ok(src.includes("targetFn = this.accountManager.handleProvidersApiRequest;"));
  assert.ok(src.includes("targetFn = this.accountManager.handleTokenmaxxingApiRequest;"));
  assert.ok(src.includes('subPath = "/_agy/providers/" + pathname.slice("/account/providers/".length);'));
  assert.ok(src.includes('subPath = "/_agy/tokenmaxxing/" + pathname.slice("/account/tokenmaxxing/".length);'));
  assert.ok(src.includes("await targetFn.call(this.accountManager, subPath, req, res, bodyBuf);"));
});

test("customPatches mergeCredentialBundles preserves and merges minimaxAccounts and providerStores by id/updatedAtMs", () => {
  const src = fs.readFileSync(customPatchesPath, "utf8");
  assert.ok(src.includes("mergeAccountsObject(remote.minimaxAccounts, local.minimaxAccounts)"));
  assert.ok(src.includes("...(minimaxAccounts ? { minimaxAccounts } : {})"));
  assert.ok(src.includes("...(providerStores ? { providerStores } : {})"));
  assert.ok(src.includes("remoteBundle.minimaxAccounts ||"));
  assert.ok(src.includes("remoteBundle.providerStores"));
});

test("accountProxy applyRemoteCredentialBundle declares filesWritten and merges providerStores per id", () => {
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sync-cfg-"));
  const tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), "agy-sync-home-"));
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  const prevHome = process.env.HOME;
  try {
    process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpCfg;
    process.env.HOME = tmpHome;

    // Seed existing claude-providers.json with 1 account that is NEWER than incoming.
    const existingStore = {
      version: 1,
      activeId: "cl_1",
      accounts: [
        { id: "cl_1", label: "Local Newer", apiKey: "sk-local-new", updatedAtMs: 2000 },
        { id: "cl_2", label: "Local Only", apiKey: "sk-local-only", updatedAtMs: 1500 },
      ],
    };
    fs.writeFileSync(path.join(tmpCfg, "claude-providers.json"), JSON.stringify(existingStore, null, 2));

    const { AccountProxyManager } = require(accountProxyPath);
    const mgr = new AccountProxyManager();
    const res = mgr.applyRemoteCredentialBundle(
      {
        providerStores: {
          "claude-providers.json": {
            version: 1,
            activeId: "cl_1",
            accounts: [
              { id: "cl_1", label: "Remote Older", apiKey: "sk-remote-old", updatedAtMs: 1000 },
              { id: "cl_3", label: "Remote New", apiKey: "sk-remote-new", updatedAtMs: 3000 },
            ],
          },
        },
      },
      { syncClaude: false }
    );
    assert.ok(res && typeof res === "object");
    assert.ok(res.filesWritten >= 1);

    const merged = JSON.parse(fs.readFileSync(path.join(tmpCfg, "claude-providers.json"), "utf8"));
    assert.equal(merged.accounts.length, 3);
    assert.equal(merged.accounts.find((a) => a.id === "cl_1").apiKey, "sk-local-new");
    assert.equal(merged.accounts.find((a) => a.id === "cl_2").apiKey, "sk-local-only");
    assert.equal(merged.accounts.find((a) => a.id === "cl_3").apiKey, "sk-remote-new");
    assert.equal(merged.activeId, "cl_1");
  } finally {
    if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    if (prevHome === undefined) delete process.env.HOME;
    else process.env.HOME = prevHome;
    fs.rmSync(tmpCfg, { recursive: true, force: true });
    fs.rmSync(tmpHome, { recursive: true, force: true });
  }
});

test("mergeAvailableModelsQuota promotes depleted 7% account to pooled 92% headroom and caches warm state", () => {
  const proxyPath = path.resolve("patches/antigravity/accountProxy.js");
  const proxySrc = fs.readFileSync(proxyPath, "utf8");
  assert.match(proxySrc, /void this\.getUsageSummary\(false\)\.catch\(\(\) => \{\}\);/);
  assert.match(proxySrc, /hadQuotaSummary:\s*Boolean\((?:effective|final)Summary\)/);
  assert.match(proxySrc, /if \(this\.availableModelsCache && !this\.availableModelsCache\.hadQuotaSummary\)/);

  const proxyMod = require(proxyPath);
  const mergeFn = proxyMod.mergeAvailableModelsQuota;
  if (typeof mergeFn === "function") {
    const out = mergeFn(
      {
        models: {
          "gemini-4-neon-medium": {
            displayName: "Gemini Neon (Medium)",
            quotaInfo: { remainingFraction: 0.07, resetTime: "2026-12-24T22:24:41Z" },
          },
        },
      },
      {
        mergedModels: [
          {
            modelId: "gemini-4-neon-medium",
            bestRemainingFraction: 0.92,
            bestAccount: "dingallen",
            perAccount: { dingallen: { resetTime: "2026-12-19T21:53:34Z" } },
          },
        ],
        mergedGroups: [],
      }
    );
    assert.equal(out.models["gemini-4-neon-medium"].quotaInfo.remainingFraction, 0.92);
    assert.equal(out.models["gemini-4-neon-medium"].quotaInfo.resetTime, "2026-12-19T21:53:34Z");
  }
});

test("PC sync preserves localCloudCodePort, includes minimax-accounts.json, and resolves proxy base dynamically", () => {
  const customSrc = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
  const proxySrc = fs.readFileSync(path.resolve("patches/antigravity/accountProxy.js"), "utf8");
  const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");

  assert.match(customSrc, /localCloudCodePort:\s*localSt\.cloudCodePort \|\| null,/);
  assert.match(proxySrc, /allowedStores = new Set\(\[[\s\S]*?"minimax-accounts\.json"/);
  assert.match(proxySrc, /const files = \[[\s\S]*?"minimax-accounts\.json"/);
  assert.match(proxySrc, /'minimaxAccounts': minimax_accounts, 'providerStores': provider_stores/);
  assert.match(liveSrc, /async function resolvePersonaProxyCandidates\(/);
  assert.match(liveSrc, /LOCAL_PROXY_BASE_STORAGE_KEY = "agy\.localPersonaProxyBase\.v1"/);
  assert.match(liveSrc, /latestStatus\?\.localCloudCodePort/);
  assert.match(liveSrc, /DEFAULT_PERSONA_PROXY_BASE = "http:\/\/127\.0\.0\.1:29413"/);
  assert.match(customSrc, /window\.__agyPersonaProxyBase = "http:\/\/127\.0\.0\.1:/);
  assert.match(customSrc, /localCloudCodePort:\s*localPort/);
});

test("model unavailable failover, remoteSyncClient forwarding, conflict pill climb, and flyout pointerdown guard", () => {
  const proxyPath = path.resolve("patches/antigravity/accountProxy.js");
  const proxyMod = require(proxyPath);
  const proxySrc = fs.readFileSync(proxyPath, "utf8");
  const customSrc = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
  const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");

  assert.equal(proxyMod.isModelUnavailableResponse(503, "Service unavailable"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(404, "Requested entity was not found"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(400, "model is unavailable for this account"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(200, "ok"), false);
  assert.equal(proxyMod.isModelUnavailableResponse(400, "invalid JSON syntax"), false);

  assert.match(proxySrc, /setRemoteSyncClient\(client\)/);
  assert.match(proxySrc, /tryForwardToRemoteHub\(/);
  assert.match(customSrc, /setRemoteSyncClient\?\.\(client\)/);
  assert.match(customSrc, /setRemoteSyncClient\?\.\(null\)/);
  assert.match(liveSrc, /const climbConflictPill = /);
  assert.match(liveSrc, /flyEl\.addEventListener\("pointerdown", \(ev\) => \{ ev\.stopPropagation\(\); ev\.preventDefault\(\); \}\)/);
});

test("applyNeonModelLockToAvailableModels keeps/synthesizes visible Orchestrator model without model key collision", () => {
  const proxyMod = require(path.resolve("patches/antigravity/accountProxy.js"));
  const applyLock = proxyMod.applyNeonModelLockToAvailableModels;
  if (typeof applyLock === "function") {
    const out = applyLock({
      models: {
        "gemini-4-neon-medium": {
          displayName: "Gemini Neon (Medium)",
          model: "MODEL_PLACEHOLDER_M533",
          quotaInfo: { remainingFraction: 0.9 },
        },
      },
      agentModelSorts: [{ groups: [{ modelIds: ["gemini-4-neon-medium"] }] }],
    });
    const orch = out.models["gemini-pro-orchestrator-neon"];
    assert.ok(orch && orch.isInternal !== true);
    assert.equal(orch.displayName, "Orchestrator (Neon)");
    assert.equal(orch.model, undefined);
    assert.ok(out.agentModelSorts[0].groups[0].modelIds.includes("gemini-pro-orchestrator-neon"));
  }
  const proxySrc = fs.readFileSync(path.resolve("patches/antigravity/accountProxy.js"), "utf8");
  assert.match(proxySrc, /if \(isOrchestratorModelEntry\(id, entry\)\)\s*\{\s*return true;\s*\}/);
  assert.match(proxySrc, /out\.models\["gemini-pro-orchestrator-neon"\] = applyOrchestratorIconMetadata/);
});

test("model unavailable failover, remote hub forwarding, conflict pill climb, and flyout pointer guard", () => {
  const proxyMod = require(path.resolve("patches/antigravity/accountProxy.js"));
  assert.equal(typeof proxyMod.isModelUnavailableResponse, "function");
  assert.equal(proxyMod.isModelUnavailableResponse(503, "Service Unavailable"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(404, "Requested entity was not found (model)"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(400, "User does not have access to model foo"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(200, "ok"), false);
  assert.equal(proxyMod.isModelUnavailableResponse(400, "Invalid JSON syntax"), false);

  const proxySrc = fs.readFileSync(path.resolve("patches/antigravity/accountProxy.js"), "utf8");
  const customSrc = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
  const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");

  assert.match(proxySrc, /setRemoteSyncClient\(client\)/);
  assert.match(proxySrc, /async tryForwardToRemoteHub\(/);
  assert.match(proxySrc, /isModelUnavailableResponse\(attempt\.statusCode, attempt\.initialDecodedText\)/);
  assert.match(customSrc, /getProxyManager\(\)\?\.setRemoteSyncClient\?\.\(client\);/);
  assert.match(customSrc, /getProxyManager\(\)\?\.setRemoteSyncClient\?\.\(null\);/);
  assert.match(liveSrc, /const climbConflictPill = \(startEl, baseLen\) =>/);
  assert.match(liveSrc, /window\.addEventListener\("pointerdown", onFlyoutPointerGuard, true\);/);
});

test("modelUnavailable failover, sync broadcast, and settings pane non-clipping CSS", () => {
  const proxyMod = require(path.resolve("patches/antigravity/accountProxy.js"));
  assert.equal(proxyMod.isModelUnavailableResponse(503, ""), true);
  assert.equal(proxyMod.isModelUnavailableResponse(404, '{"error":"Requested entity was not found"}'), true);
  assert.equal(proxyMod.isModelUnavailableResponse(400, '{"error":"Model does not exist or is unavailable"}'), true);
  assert.equal(proxyMod.isModelUnavailableResponse(400, "model gemini-pro-orchestrator-neon is unavailable"), true);
  assert.equal(proxyMod.isModelUnavailableResponse(200, '{"ok":true}'), false);
  assert.equal(proxyMod.isModelUnavailableResponse(400, "invalid JSON syntax"), false);

  const customSrc = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
  assert.match(customSrc, /if \(extracted && Number\(extracted\.filesWritten\) > 0\)/);

  const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  assert.match(liveSrc, /usageFetchedAt = 0;\s*\n\s*void refreshPersonaStateCache\?\.\(\);/);

  const cssSrc = fs.readFileSync(path.resolve("patches/antigravity/live.css"), "utf8");
  assert.match(cssSrc, /#agy-appearance-panel\s*\{[^}]*flex:\s*0 0 auto;[^}]*overflow:\s*visible;/);
  assert.match(cssSrc, /#agy-models-persona-panel\s*\{[^}]*overflow:\s*visible;/);

  const proxySrc = fs.readFileSync(path.resolve("patches/antigravity/accountProxy.js"), "utf8");
  assert.match(proxySrc, /setRemoteSyncClient\(client\)/);
  assert.match(proxySrc, /tryForwardToRemoteHub\(earlyPath, req, res, reqBody\)/);
  assert.match(customSrc, /setRemoteSyncClient\?\.\(client\)/);
  assert.match(customSrc, /setRemoteSyncClient\?\.\(null\)/);
  assert.match(liveSrc, /const climbConflictPill = \(startEl, baseLen\) =>/);
});

test("syncRuntimePatchDir embeds discovered local proxy port into live.js for cross-origin remote windows", async () => {
  const { syncRuntimePatchDir } = await import("../patches/antigravity/index.mjs");
  const tmpState = fs.mkdtempSync(path.join(os.tmpdir(), "agy-proxy-state-"));
  const tmpPatch = fs.mkdtempSync(path.join(os.tmpdir(), "agy-patch-dir-"));
  const prevState = process.env.AGY_ACCOUNT_STATE_DIR;
  try {
    process.env.AGY_ACCOUNT_STATE_DIR = tmpState;
    fs.writeFileSync(path.join(tmpState, "proxy.json"), JSON.stringify({ port: 31999 }));
    syncRuntimePatchDir(tmpPatch);
    const syncedLive = fs.readFileSync(path.join(tmpPatch, "live.js"), "utf8");
    assert.ok(syncedLive.startsWith("window.__agyDiscoveredProxyPort = 31999;\n"));

    const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
    assert.match(liveSrc, /addPort\(window\.__agyDiscoveredProxyPort\);/);

    const customSrc = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
    assert.match(customSrc, /if \(mgr && !mgr\.started && typeof mgr\.ensureStarted === "function"\)/);
  } finally {
    if (prevState === undefined) delete process.env.AGY_ACCOUNT_STATE_DIR;
    else process.env.AGY_ACCOUNT_STATE_DIR = prevState;
    fs.rmSync(tmpState, { recursive: true, force: true });
    fs.rmSync(tmpPatch, { recursive: true, force: true });
  }
});

test("mainLive IPC bridge routes __agy_proxy_api__ over local HTTP and delegates normal listProviderModels calls", async () => {
  const http = require("node:http");
  const mainLive = require(path.resolve("patches/antigravity/mainLive.js"));
  assert.equal(typeof mainLive.forwardProxyApiHttp, "function");
  assert.equal(typeof mainLive.installProxyApiIpcBridge, "function");

  const srv = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ ok: true, path: req.url, method: req.method }));
  });
  await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
  const { port } = srv.address();

  const origSaved = globalThis.__agyOrigListProviderModelsHandler;
  delete globalThis.__agyOrigListProviderModelsHandler;
  try {
    const handlers = new Map();
    handlers.set("agy-account:listProviderModels", async (_ev, provider) => ({
      ok: true,
      delegated: provider,
    }));
    const mockElectron = {
      ipcMain: {
        _invokeHandlers: handlers,
        removeHandler: (ch) => handlers.delete(ch),
        handle: (ch, fn) => handlers.set(ch, fn),
      },
    };
    const installed = mainLive.installProxyApiIpcBridge(mockElectron, port);
    assert.equal(installed, true);

    const handler = handlers.get("agy-account:listProviderModels");
    const proxyRes = await handler({}, "__agy_proxy_api__", { apiPath: "/_agy/persona/state", method: "GET" });
    assert.equal(proxyRes.__agyProxyApi, true);
    assert.equal(proxyRes.ok, true);
    assert.equal(proxyRes.data.path, "/_agy/persona/state");

    const delegatedRes = await handler({}, "antigravity", {});
    assert.equal(delegatedRes.delegated, "antigravity");

    const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
    assert.match(liveSrc, /window\.agyAccountBridge\.listProviderModels\("__agy_proxy_api__"/);
    const customSrc = fs.readFileSync(path.resolve("patches/antigravity/customPatches.js"), "utf8");
    assert.match(customSrc, /if \(provider === "__agy_proxy_api__"\)/);
  } finally {
    if (origSaved === undefined) delete globalThis.__agyOrigListProviderModelsHandler;
    else globalThis.__agyOrigListProviderModelsHandler = origSaved;
    await new Promise((resolve) => srv.close(() => resolve()));
  }
});

test("saveAgenticConfig folds per-thread personaMod into threadVariants without clobbering top-level defaults", () => {
  const tmpCfg = fs.mkdtempSync(path.join(os.tmpdir(), "agy-pm-cfg-"));
  const prevCfg = process.env.AGENTIC_PATCHES_CONFIG_DIR;
  try {
    process.env.AGENTIC_PATCHES_CONFIG_DIR = tmpCfg;
    const { AccountProxyManager } = require(accountProxyPath);
    const mgr = new AccountProxyManager();

    mgr.saveAgenticConfig({
      personaMod: { activeVariantId: "raw@minimax:MiniMax-M4", thinkingLevel: "high" },
    });
    const savedThread = mgr.saveAgenticConfig({
      personaMod: {
        conversationId: "11111111-2222-3333-4444-555555555555",
        activeVariantId: "kali-beta@minimax:MiniMax-M3.1-Flash",
        thinkingLevel: "medium",
      },
    });
    assert.equal(savedThread.personaMod.activeVariantId, "raw@minimax:MiniMax-M4");
    assert.equal(savedThread.personaMod.conversationId, undefined);
    assert.equal(
      savedThread.personaMod.threadVariants["11111111-2222-3333-4444-555555555555"].activeVariantId,
      "kali-beta@minimax:MiniMax-M3.1-Flash"
    );
    assert.equal(
      savedThread.personaMod.threadVariants["11111111-2222-3333-4444-555555555555"].thinkingLevel,
      "medium"
    );

    const cleared = mgr.saveAgenticConfig({
      personaMod: {
        threadVariants: {
          "11111111-2222-3333-4444-555555555555": null,
        },
      },
    });
    assert.equal(cleared.personaMod.threadVariants["11111111-2222-3333-4444-555555555555"], undefined);

    const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
    assert.match(liveSrc, /function overlayHostPersonaConfig\(/);
    assert.match(liveSrc, /const merged = overlayHostPersonaConfig\(st, convId, hostCfg\);/);
    assert.match(liveSrc, /finalState = overlayHostPersonaConfig\(st, savedConvId, savedCfg\);/);
  } finally {
    if (prevCfg === undefined) delete process.env.AGENTIC_PATCHES_CONFIG_DIR;
    else process.env.AGENTIC_PATCHES_CONFIG_DIR = prevCfg;
    fs.rmSync(tmpCfg, { recursive: true, force: true });
  }
});

test("getActiveConversationId checks data-conv-id, data-active tab, tabStrip state, and sidebar row fallbacks", () => {
  const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  assert.match(liveSrc, /\["data-conv-id", "data-conversation-id", "data-cascade-id", "data-thread-id"\]/);
  assert.match(liveSrc, /#agy-browser-tabstrip \.agy-tab\[data-active="1"\]/);
  assert.match(liveSrc, /\["data-conv-id", "data-conversation-id", "data-cascade-id", "data-tab-id", "href"\]/);
  assert.match(liveSrc, /window\.__agyTabStrip\?\.getState\?\.\(\)\?\.activeId/);
  assert.match(liveSrc, /\[data-testid="conversation-row-sidebar"\]\[aria-current="page"\]/);
});

test("donor merge keeps neon/claude/helium/hydrogen, synthesized Orchestrator omits duplicate model key, and live.js prioritizes location + wraps history", () => {
  const proxyMod = require("../patches/antigravity/accountProxy.js");
  const locked = proxyMod.applyNeonModelLockToAvailableModels({
    models: {
      "gemini-4-neon-medium": { displayName: "Gemini Neon (Medium)", model: "MODEL_PLACEHOLDER_M533" },
      "gemini-helium-medium": { displayName: "Gemini Helium (Medium)", model: "MODEL_PLACEHOLDER_M557" },
    },
    agentModelSorts: [{ groups: [{ modelIds: ["gemini-4-neon-medium", "gemini-helium-medium"] }] }],
  });
  assert.equal(locked.models["gemini-4-neon-medium"].model, "MODEL_PLACEHOLDER_M533");
  assert.ok(locked.models["gemini-pro-orchestrator-neon"]);
  assert.equal(
    locked.models["gemini-pro-orchestrator-neon"].model,
    undefined,
    "synthesized Orchestrator must not collide with MODEL_PLACEHOLDER_M533"
  );

  const proxySrc = fs.readFileSync(path.resolve("patches/antigravity/accountProxy.js"), "utf8");
  assert.match(proxySrc, /\(\?:neon\|helium\|hydrogen\|claude\)\/i/);
  assert.match(proxySrc, /bundle\.personaMod/);

  const liveSrc = fs.readFileSync(path.resolve("patches/antigravity/live.js"), "utf8");
  const locIdx = liveSrc.indexOf("const loc = window.location;", liveSrc.indexOf("function getActiveConversationId("));
  const tabIdx = liveSrc.indexOf("const activeTab = document.querySelector", liveSrc.indexOf("function getActiveConversationId("));
  assert.ok(locIdx > 0 && tabIdx > 0 && locIdx < tabIdx, "window.location must be checked before #agy-browser-tabstrip");
  assert.match(liveSrc, /function agyPushState\(/);
  assert.match(liveSrc, /function agyReplaceState\(/);
  assert.match(liveSrc, /const hostTs = Number\(tv\?\.updatedAtMs \|\| 0\);/);
});

test("mainLive installSharedLsStartupAttach and hotSwitchToSharedLanguageServer attach to shared agy-hub-ssh LS without killing it on quit", async () => {
  const mainLive = require("../patches/antigravity/mainLive.js");
  const prevAttached = globalThis.__agyAttachedSharedLsPid;
  const prevOrigStop = globalThis.__agyOrigStopLanguageServer;
  try {
    delete globalThis.__agyAttachedSharedLsPid;
    delete globalThis.__agyOrigStopLanguageServer;

    let startCalled = 0;
    let stopCalled = 0;
    let authState = { port: 40307, csrfToken: "old" };
    let portChangedTo = null;
    const loadedUrls = [];

    const lsMod = {
      startAndMonitorLanguageServer: async () => {
        startCalled += 1;
        return { port: 40307, process: { pid: 999999 }, exitPromise: Promise.resolve({}) };
      },
      stopLanguageServer: async () => {
        stopCalled += 1;
      },
      setIntentionalTermination() {},
    };
    const authBootstrapMod = {
      getActiveLsPort: () => authState.port,
      setActiveLanguageServerAuth: (next) => {
        authState = { ...authState, ...next };
      },
    };
    const utilsMod = {
      getLocalHubWindows: () => [
        {
          isDestroyed: () => false,
          webContents: {
            isDestroyed: () => false,
            getURL: () => "http://127.0.0.1:40307/c/11111111-2222-3333-4444-555555555555?tab=1",
          },
          loadURL: async (u) => {
            loadedUrls.push(u);
          },
        },
      ],
    };
    const fakeShared = {
      pid: process.pid,
      httpPort: 34223,
      csrfToken: "shared-csrf",
      bootstrapToken: "shared-tok",
    };

    const switched = await mainLive.hotSwitchToSharedLanguageServer({
      forcePlatform: "linux",
      lsMod,
      authBootstrapMod,
      utilsMod,
      discoverFn: async () => fakeShared,
    });
    assert.equal(switched.switched, true);
    assert.equal(switched.port, 34223);
    assert.equal(authState.port, 34223);
    assert.equal(authState.csrfToken, "shared-csrf");
    assert.deepEqual(loadedUrls, [
      "http://127.0.0.1:34223/c/11111111-2222-3333-4444-555555555555?tab=1#t=shared-tok",
    ]);
    assert.equal(stopCalled, 1, "redundant old child LS must be stopped once on hot switch");

    // Calling stopLanguageServer later must NOT kill the attached shared LS.
    await lsMod.stopLanguageServer();
    assert.equal(stopCalled, 1, "shared LS must stay alive across Electron window quits");

    // Subsequent startAndMonitorLanguageServer attaches instead of spawning a duplicate.
    const attached = await lsMod.startAndMonitorLanguageServer(0, "ignored", {
      onPortChanged: (p) => {
        portChangedTo = p;
      },
    });
    assert.equal(startCalled, 0);
    assert.equal(attached.port, 34223);
    assert.equal(attached.process, null);
    assert.equal(portChangedTo, 34223);
  } finally {
    if (prevAttached === undefined) delete globalThis.__agyAttachedSharedLsPid;
    else globalThis.__agyAttachedSharedLsPid = prevAttached;
    if (prevOrigStop === undefined) delete globalThis.__agyOrigStopLanguageServer;
    else globalThis.__agyOrigStopLanguageServer = prevOrigStop;
  }
});

test("mainLive watchTimer reattaches when shared LS PID exits and reloads windows onto the new port", async () => {
  const mainLive = require("../patches/antigravity/mainLive.js");
  const prevAttached = globalThis.__agyAttachedSharedLsPid;
  const prevOrigStop = globalThis.__agyOrigStopLanguageServer;
  const prevWatch = globalThis.__agySharedLsWatchTimer;
  const prevReattach = globalThis.__agySharedLsReattachTimer;
  try {
    delete globalThis.__agyAttachedSharedLsPid;
    delete globalThis.__agyOrigStopLanguageServer;
    if (globalThis.__agySharedLsWatchTimer) clearInterval(globalThis.__agySharedLsWatchTimer);
    if (globalThis.__agySharedLsReattachTimer) clearInterval(globalThis.__agySharedLsReattachTimer);
    globalThis.__agySharedLsWatchTimer = null;
    globalThis.__agySharedLsReattachTimer = null;

    let currentPort = 40307;
    let alivePid = 11111;
    let discoverCount = 0;
    const loadedUrls = [];

    const lsMod = {
      startAndMonitorLanguageServer: async () => ({ port: 40307, process: null, exitPromise: Promise.resolve({}) }),
      stopLanguageServer: async () => {},
      setIntentionalTermination() {},
    };
    const authBootstrapMod = {
      getActiveLsPort: () => currentPort,
      setActiveLanguageServerAuth: (next) => {
        if (next?.port) currentPort = next.port;
      },
    };
    const utilsMod = {
      getLocalHubWindows: () => [
        {
          isDestroyed: () => false,
          webContents: {
            isDestroyed: () => false,
            getURL: () => `http://127.0.0.1:${currentPort}/c/test-conv`,
          },
          loadURL: async (u) => {
            loadedUrls.push(u);
          },
        },
      ],
    };

    const discoverFn = async () => {
      discoverCount += 1;
      if (discoverCount === 1) {
        return { pid: 11111, httpPort: 34223, csrfToken: "csrf-1", bootstrapToken: "tok-1" };
      }
      return { pid: 22222, httpPort: 37019, csrfToken: "csrf-2", bootstrapToken: "tok-2" };
    };

    const first = await mainLive.hotSwitchToSharedLanguageServer({
      forcePlatform: "linux",
      lsMod,
      authBootstrapMod,
      utilsMod,
      discoverFn,
      isPidAliveFn: (pid) => pid === alivePid,
      watchIntervalMs: 15,
      pollIntervalMs: 15,
      maxAttempts: 10,
    });
    assert.equal(first.switched, true);
    assert.equal(first.port, 34223);

    // Simulate the first shared LS restarting on a new PID and port.
    alivePid = 22222;
    await new Promise((r) => setTimeout(r, 120));

    assert.equal(currentPort, 37019);
    assert.equal(globalThis.__agyAttachedSharedLsPid, 22222);
    assert.deepEqual(loadedUrls, [
      "http://127.0.0.1:34223/c/test-conv#t=tok-1",
      "http://127.0.0.1:37019/c/test-conv#t=tok-2",
    ]);
  } finally {
    if (globalThis.__agySharedLsWatchTimer) clearInterval(globalThis.__agySharedLsWatchTimer);
    if (globalThis.__agySharedLsReattachTimer) clearInterval(globalThis.__agySharedLsReattachTimer);
    globalThis.__agySharedLsWatchTimer = prevWatch || null;
    globalThis.__agySharedLsReattachTimer = prevReattach || null;
    if (prevAttached === undefined) delete globalThis.__agyAttachedSharedLsPid;
    else globalThis.__agyAttachedSharedLsPid = prevAttached;
    if (prevOrigStop === undefined) delete globalThis.__agyOrigStopLanguageServer;
    else globalThis.__agyOrigStopLanguageServer = prevOrigStop;
  }
});

test("mainLive installSharedLsFailLoadRecovery recovers main-frame ERR_CONNECTION_REFUSED on local Hub ports", async () => {
  const mainLive = require("../patches/antigravity/mainLive.js");
  const { EventEmitter } = require("node:events");
  const app = new EventEmitter();
  const wc = new EventEmitter();
  const calls = [];
  let reattachCalls = 0;

  assert.equal(
    mainLive.installSharedLsFailLoadRecovery(app, {
      forcePlatform: "linux",
      debounceMs: 50,
      hotSwitchFn: async () => {
        calls.push("switch");
        return { switched: true, port: 37019 };
      },
      reattachFn: () => {
        reattachCalls += 1;
      },
    }),
    true
  );

  app.emit("web-contents-created", {}, wc);

  // Ignored cases: non-main-frame, wrong error code, account proxy port, external host.
  wc.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://127.0.0.1:36279/", false);
  wc.emit("did-fail-load", {}, -3, "ERR_ABORTED", "http://127.0.0.1:36279/", true);
  wc.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://127.0.0.1:29413/v1", true);
  wc.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "https://example.com/", true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 0);

  // Matching main-frame ERR_CONNECTION_REFUSED triggers switch.
  wc.emit("did-fail-load", {}, -102, "ERR_CONNECTION_REFUSED", "http://127.0.0.1:36279/c/abc", true);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(calls.length, 1);
  assert.equal(reattachCalls, 0);
});

test("customPatches marks listProviderModels with __agySupportsProxyApi and attaches watcher error handler", () => {
  const mainLiveSrc = fs.readFileSync(
    new URL("../patches/antigravity/mainLive.js", import.meta.url),
    "utf8"
  );
  const customSrc = fs.readFileSync(
    new URL("../patches/antigravity/customPatches.js", import.meta.url),
    "utf8"
  );
  assert.match(mainLiveSrc, /existing\.__agySupportsProxyApi === true/);
  assert.match(customSrc, /channels\["agy-account:listProviderModels"\]\.__agySupportsProxyApi = true;/);
  assert.match(customSrc, /watcher\.on\("error"/);
});
