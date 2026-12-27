import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");

const CONV_STORE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/conversationStore.js"), "utf8");
const REMOTE_MCP_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/remoteMcpServer.js"), "utf8");
const PROXY_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/accountProxy.js"), "utf8");
const INDEX_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/index.mjs"), "utf8");
const LIVE_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/live.js"), "utf8");
const SYNC_HUB_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/remoteSyncHub.js"), "utf8");
const TABSTRIP_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/tabStrip.js"), "utf8");
const FREEBUFF_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/freebuffProvider.js"), "utf8");
const ELECTRON_MCP_SRC = fs.readFileSync(path.join(REPO_ROOT, "patches/electron-chat-mcp/server.mjs"), "utf8");

test("Finding #1: conversationStore applyUpsert deep-merges annotations so rename keeps pinned and unpin keeps title", () => {
  const convStore = require(path.join(REPO_ROOT, "patches/antigravity/conversationStore.js"));
  const store = convStore.createConversationStore({ autoPersist: false });
  store.applySnapshot([
    { id: "c1", title: "Original", pinned: true, annotations: { title: "Original", pinned: true } },
  ], 1);
  store.applyDelta({ id: "c1", title: "Renamed", annotations: { title: "Renamed" } }, 2);
  let item = store.getList().find((c) => c.id === "c1");
  assert.equal(item.annotations.title, "Renamed");
  assert.equal(item.annotations.pinned, true, "rename delta must preserve annotations.pinned");

  store.applyDelta({ id: "c1", pinned: false, annotations: { pinned: false } }, 3);
  item = store.getList().find((c) => c.id === "c1");
  assert.equal(item.annotations.pinned, false);
  assert.equal(item.annotations.title, "Renamed", "unpin delta must preserve annotations.title");
});

test("Finding #2, #4, #10: remoteMcpServer handles win32 .cmd/.mjs execFile, drive-root case-insensitive isInsideRoot, and LOCALAPPDATA stickers", () => {
  assert.match(REMOTE_MCP_SRC, /\\\.mjs\$/i, "execFilePromise or agy-agents runner must support .mjs via process.execPath");
  assert.match(REMOTE_MCP_SRC, /path\.relative\(/, "isInsideRoot must use path.relative for Windows drive roots");
  assert.match(REMOTE_MCP_SRC, /toLowerCase\(\)/, "isInsideRoot must normalize case on win32");
  const stickersSlice = REMOTE_MCP_SRC.slice(
    REMOTE_MCP_SRC.indexOf("function defaultStickersManifestPath("),
    REMOTE_MCP_SRC.indexOf("function execFilePromise(")
  );
  assert.match(stickersSlice, /LOCALAPPDATA/, "defaultStickersManifestPath/defaultStickerDirs must check LOCALAPPDATA on win32");
});

test("Finding #3: accountProxy getRemoteMcpManager is win32-aware and index.mjs includes agy-agents.mjs in RUNTIME_ASSETS", () => {
  const mgrStart = PROXY_SRC.indexOf("const agyAgentsBinCandidates =");
  assert.ok(mgrStart > 0);
  const mgrSlice = PROXY_SRC.slice(mgrStart - 160, mgrStart + 900);
  assert.match(mgrSlice, /process\.platform === "win32"/, "getRemoteMcpManager must resolve agyAgentsBin and defaultAllowedRoots for win32");
  assert.match(INDEX_SRC, /"agy-agents\.mjs"/, "RUNTIME_ASSETS must include agy-agents.mjs");
});

test("Finding #5 & #6: live.js and accountProxy.js clear '' orchestrator pin on promotion and promote direct + orchestrator independently", () => {
  const promoStart = LIVE_SRC.indexOf("let promotedOrchVariant = \"\";");
  assert.ok(promoStart > 0);
  const promoSlice = LIVE_SRC.slice(promoStart, promoStart + 2200);
  assert.match(promoSlice, /clearPinnedOrchestratorVariant\?\.\(""\)|clearPinnedOrchestratorVariant\(""\)/, "live.js must clear '' orchestrator pin after promoting");

  const syncStart = LIVE_SRC.indexOf("let promotedDirect = false;");
  assert.ok(syncStart > 0, "syncComposerModelTriggerLabel must track promotedDirect and promotedOrch separately");

  const proxyPromoStart = PROXY_SRC.indexOf("this.setPinnedOrchestratorModel(conversationId, resolvedActiveVariantId, resolvedThinkingLevel);");
  assert.ok(proxyPromoStart > 0);
  const proxyPromoSlice = PROXY_SRC.slice(proxyPromoStart, proxyPromoStart + 400);
  assert.match(proxyPromoSlice, /this\.clearPinnedOrchestratorModel\(""\)/, "accountProxy.js must clear '' orchestrator pin after promoting");
});

test("Finding #7: remoteSyncHub PENDING_VARIANT_MAX_AGE_MS is aligned to 10 minutes", () => {
  assert.match(SYNC_HUB_SRC, /const PENDING_VARIANT_MAX_AGE_MS = 10 \* 60_000;/);
});

test("Finding #8, #11, #12: tabStrip handles DRAG_STATE_KEY removal before !ev.newValue, prunes absent knownPinnedTabs, and publishes mmBridge deltas", () => {
  const onStoreStart = TABSTRIP_SRC.indexOf("function onStorageChange(ev)");
  assert.ok(onStoreStart > 0);
  const onStoreSlice = TABSTRIP_SRC.slice(onStoreStart, onStoreStart + 650);
  const dragIdx = onStoreSlice.indexOf("ev.key === DRAG_STATE_KEY");
  const guardIdx = onStoreSlice.indexOf("!ev.newValue");
  assert.ok(dragIdx > 0 && dragIdx < guardIdx, "DRAG_STATE_KEY must be handled BEFORE the !ev.newValue guard");

  const knownLoopStart = TABSTRIP_SRC.indexOf("for (const [pid, known] of knownPinnedTabs.entries())");
  assert.ok(knownLoopStart > 0);
  const knownLoopSlice = TABSTRIP_SRC.slice(knownLoopStart, knownLoopStart + 500);
  assert.match(knownLoopSlice, /lsConversations\.length > 0 && lsConversations\.length < 100/, "stale knownPinnedTabs must prune when absent from non-truncated ListConversations");

  const unpinStart = TABSTRIP_SRC.indexOf("function unpinConversation(");
  const getStoreStart = TABSTRIP_SRC.indexOf("function getConversationStore(");
  const mutSlice = TABSTRIP_SRC.slice(unpinStart, getStoreStart);
  assert.equal(
    (mutSlice.match(/publishConversationDelta/g) || []).length >= 3,
    true,
    "unpinConversation, archiveConversation, and deleteConversation must all publish multi-monitor deltas"
  );
});

test("Finding #9: freebuffProvider detectFreebuffCli supports win32 candidates, where.exe, and shell:true for .cmd/.bat", () => {
  const fbStart = FREEBUFF_SRC.indexOf("const knownCandidates =");
  assert.ok(fbStart > 0);
  const fbSlice = FREEBUFF_SRC.slice(fbStart, fbStart + 1800);
  assert.match(fbSlice, /where\.exe|where/i, "detectFreebuffCli must use where.exe on win32");
  assert.match(fbSlice, /shell:\s*true|isWinCmd/, "detectFreebuffCli must pass shell:true for .cmd/.bat on win32");
});

test("Finding #13: electron-chat-mcp server.mjs discovers agy-agents on win32 and executes .mjs via process.execPath", () => {
  const ecStart = ELECTRON_MCP_SRC.indexOf("const agyAgentsBin =");
  assert.ok(ecStart > 0);
  const ecSlice = ELECTRON_MCP_SRC.slice(ecStart - 120, ecStart + 700);
  assert.match(ecSlice, /LOCALAPPDATA/, "electron-chat-mcp must search LOCALAPPDATA on win32");
});

test("Finding #14: .gitignore ignores __pycache__/ and *.pyc", () => {
  const gi = fs.readFileSync(path.join(REPO_ROOT, ".gitignore"), "utf8");
  assert.match(gi, /__pycache__\//);
  assert.match(gi, /\*\.pyc/);
});
