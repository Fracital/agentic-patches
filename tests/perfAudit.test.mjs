import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";
import vm from "node:vm";

const require = createRequire(import.meta.url);
const mainLive = require("../patches/antigravity/mainLive.js");
const {
  RemoteSyncHubServer,
  RemoteSyncClient,
  isSyncedStorageKey,
} = require("../patches/antigravity/remoteSyncHub.js");

function makeTempDir(prefix = "agy-perf-audit-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function makeLargeStoragePayload(approxBytes = 150 * 1024) {
  const payload = {
    projectsOrder: '["proj-a","proj-b"]',
    sidebarWidth: "280",
    "antigravity-multi-conversation-layout-v3-c1": '{"panes":2}',
  };
  const chunk = "x".repeat(2048);
  let i = 0;
  while (JSON.stringify(payload).length < approxBytes) {
    payload[`localUnsyncedBlob_${i}`] = chunk;
    i += 1;
  }
  return payload;
}

test("mainLive.extractSafeHubPath fast-path and memoization handle hot nav bursts cleanly", () => {
  assert.equal(mainLive.extractSafeHubPath(""), null);
  assert.equal(mainLive.extractSafeHubPath(null), null);
  assert.equal(mainLive.extractSafeHubPath("about:blank"), null);
  assert.equal(mainLive.extractSafeHubPath("devtools://devtools/bundled/inspector.html"), null);
  assert.equal(mainLive.extractSafeHubPath("https://example.com/c/123"), null);
  assert.equal(mainLive.extractSafeHubPath("http://127.0.0.1:41234/onboarding?step=1"), null);
  assert.equal(mainLive.extractSafeHubPath("http://localhost:41234/c/abc?tab=1#frag"), "/c/abc?tab=1");
  assert.equal(mainLive.extractSafeHubPath("http://127.0.0.1:41234/"), "/");

  const start = performance.now();
  for (let i = 0; i < 20_000; i += 1) {
    const out = mainLive.extractSafeHubPath("http://127.0.0.1:41234/c/hot-thread?view=split");
    if (out !== "/c/hot-thread?view=split") throw new Error("unexpected result");
  }
  for (let i = 0; i < 20_000; i += 1) {
    if (mainLive.extractSafeHubPath("https://accounts.google.com/signin") !== null) {
      throw new Error("unexpected non-null result");
    }
  }
  const elapsedMs = performance.now() - start;
  assert.ok(elapsedMs < 250, `extractSafeHubPath 40k calls took ${elapsedMs.toFixed(1)}ms`);
});

test("mainLive.toggleTray avoids unnecessary allocations and toggles cleanly", () => {
  let closedCount = 0;
  let hiddenCount = 0;
  let shownCount = 0;
  let restoredCount = 0;
  let visible = true;
  let minimized = false;
  let shownPort = 0;
  const openWins = [
    { isDestroyed: () => true, close: () => { throw new Error("should not close destroyed"); } },
    {
      isDestroyed: () => false,
      isVisible: () => visible,
      isMinimized: () => minimized,
      hide: () => { hiddenCount += 1; visible = false; },
      show: () => { shownCount += 1; visible = true; },
      restore: () => { restoredCount += 1; minimized = false; },
      focus: () => {},
      close: () => { closedCount += 1; openWins.length = 0; },
    },
  ];
  const ctx = {
    app: { getName: () => "Antigravity", focus: () => {}, quit: () => {} },
    lsMod: { getLsPort: () => 51234 },
    utilsMod: {
      getHubWindows: () => openWins,
      showOrCreateWindow: (port) => { shownPort = port; },
    },
  };
  mainLive.toggleTray(ctx);
  assert.equal(closedCount, 0);
  assert.equal(hiddenCount, 1);
  assert.equal(shownPort, 0);
  minimized = true;
  mainLive.toggleTray(ctx);
  assert.equal(restoredCount, 1);
  assert.equal(shownCount, 1);
  assert.equal(shownPort, 0);
  openWins.length = 0;
  mainLive.toggleTray(ctx);
  assert.equal(shownPort, 51234);
});

test("isSyncedStorageKey Set lookup stays O(1) under high throughput", () => {
  assert.equal(isSyncedStorageKey("projectsOrder"), true);
  assert.equal(isSyncedStorageKey("sidebar_collapsed"), true);
  assert.equal(isSyncedStorageKey("randomLocalKey"), false);

  const keys = [
    "projectsOrder",
    "sidebarWidth",
    "aux-pane-123",
    "antigravity-multi-conversation-layout-v3-xyz",
    "unrelated_key_1",
    "unrelated_key_2",
    "unrelated_key_3",
  ];
  const start = performance.now();
  let hits = 0;
  for (let i = 0; i < 50_000; i += 1) {
    if (isSyncedStorageKey(keys[i % keys.length])) hits += 1;
  }
  const elapsedMs = performance.now() - start;
  assert.ok(hits > 0);
  assert.ok(elapsedMs < 200, `isSyncedStorageKey 50k lookups took ${elapsedMs.toFixed(1)}ms`);
});

test("RemoteSyncHubServer runs zero idle ping timers and starts/stops ping timer on SSE demand", async () => {
  const dir = makeTempDir();
  const stateDir = path.join(dir, "state");
  const storagePath = path.join(dir, "app_storage.json");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(storagePath, JSON.stringify({ projectsOrder: '["a"]' }));

  const hub = new RemoteSyncHubServer({ storagePath, stateDir, hostName: "idle-test" });
  let sseReq = null;
  try {
    const started = await hub.start();
    assert.equal(hub.pingTimer, null, "pingTimer must not run while zero SSE clients are connected");

    await new Promise((resolve, reject) => {
      sseReq = http.request(
        {
          hostname: "127.0.0.1",
          port: started.port,
          path: "/sync/events",
          method: "GET",
          headers: { Authorization: `Bearer ${started.token}` },
        },
        (res) => {
          res.once("data", () => resolve());
        }
      );
      sseReq.on("error", reject);
      sseReq.end();
    });

    assert.notEqual(hub.pingTimer, null, "pingTimer must run while an SSE client is connected");
    sseReq.destroy();
    sseReq = null;

    await new Promise((r) => setTimeout(r, 60));
    assert.equal(hub.sseClients.size, 0);
    assert.equal(hub.pingTimer, null, "pingTimer must stop immediately once last SSE client disconnects");
  } finally {
    if (sseReq) sseReq.destroy();
    await hub.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RemoteSyncHubServer caches 150KB app_storage.json via stat signature and skips no-op writes", async () => {
  const dir = makeTempDir();
  const stateDir = path.join(dir, "state");
  const storagePath = path.join(dir, "app_storage.json");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(storagePath, JSON.stringify(makeLargeStoragePayload(150 * 1024)));

  const hub = new RemoteSyncHubServer({ storagePath, stateDir, hostName: "cache-test" });
  const origReadFile = fs.promises.readFile;
  const origReadFileSync = fs.readFileSync;
  let asyncStorageReads = 0;
  let syncStorageReads = 0;

  try {
    await hub.start();

    fs.promises.readFile = function patchedAsyncRead(p, ...rest) {
      if (path.resolve(String(p)) === path.resolve(storagePath)) asyncStorageReads += 1;
      return origReadFile.call(this, p, ...rest);
    };
    fs.readFileSync = function patchedSyncRead(p, ...rest) {
      if (path.resolve(String(p)) === path.resolve(storagePath)) syncStorageReads += 1;
      return origReadFileSync.call(this, p, ...rest);
    };

    // Repeated snapshot reads against an unchanged 150KB file must hit stat-sig cache with 0 file reads.
    const t0 = performance.now();
    for (let i = 0; i < 20; i += 1) {
      const snap = await hub.getSnapshotAsync();
      assert.equal(snap.storage.projectsOrder, '["proj-a","proj-b"]');
    }
    for (let i = 0; i < 20; i += 1) {
      const snap = hub.getSnapshot();
      assert.equal(snap.storage.sidebarWidth, "280");
    }
    const readElapsedMs = performance.now() - t0;
    assert.equal(asyncStorageReads, 0, "unchanged file must not trigger async readFile");
    assert.equal(syncStorageReads, 0, "unchanged file must not trigger sync readFileSync");
    assert.ok(readElapsedMs < 150, `40 cached snapshots took ${readElapsedMs.toFixed(1)}ms`);

    // Pushing an identical synced key value must be a zero-I/O no-op.
    const statBefore = fs.statSync(storagePath);
    const revBefore = hub.rev;
    const noopRes = await hub.applyIncomingStorageAsync({ projectsOrder: '["proj-a","proj-b"]' }, "client-1");
    assert.equal(noopRes.rev, revBefore);
    assert.deepEqual(noopRes.changes, {});
    const statAfter = fs.statSync(storagePath);
    assert.equal(statAfter.ino, statBefore.ino, "no-op storage push must not rewrite file");
    assert.equal(statAfter.mtimeMs, statBefore.mtimeMs, "no-op storage push must not touch mtime");

    // Concurrent distinct async writes serialize cleanly without clobbering each other.
    const [r1, r2] = await Promise.all([
      hub.applyIncomingStorageAsync({ projectsOrder: '["proj-a","proj-b","proj-c"]' }, "c1"),
      hub.applyIncomingStorageAsync({ sidebarWidth: "320" }, "c2"),
    ]);
    assert.equal(r1.ok, true);
    assert.equal(r2.ok, true);
    assert.equal(hub.rev, revBefore + 2);
    const finalDisk = JSON.parse(origReadFileSync(storagePath, "utf8"));
    assert.equal(finalDisk.projectsOrder, '["proj-a","proj-b","proj-c"]');
    assert.equal(finalDisk.sidebarWidth, "320");
  } finally {
    fs.promises.readFile = origReadFile;
    fs.readFileSync = origReadFileSync;
    await hub.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RemoteSyncHubServer skips idle Claude getStatus calls, deduplicates drafts, and skips unchanged proxyPort writes", async () => {
  const dir = makeTempDir();
  const stateDir = path.join(dir, "state");
  const storagePath = path.join(dir, "app_storage.json");
  fs.mkdirSync(stateDir, { recursive: true });
  fs.writeFileSync(storagePath, "{}\n");

  let statusCalls = 0;
  const mockMgr = {
    quotaCache: { cached: true },
    getStatus() {
      statusCalls += 1;
      return { activeProfile: "p1", poolCount: 1, profiles: [] };
    },
  };

  const hub = new RemoteSyncHubServer({
    accountManager: mockMgr,
    storagePath,
    stateDir,
    hostName: "dedupe-test",
  });
  let client = null;
  try {
    const started = await hub.start();

    // With 0 SSE clients, notifyClaudePoolChanged must invalidate quotaCache without calling getStatus().
    hub.notifyClaudePoolChanged();
    assert.equal(mockMgr.quotaCache, null);
    assert.equal(statusCalls, 0, "must not call getStatus() when no SSE clients are connected");

    // Calling updateProxyPort with unchanged value must not rewrite sync-hub.json.
    hub.updateProxyPort(34567);
    const discPath = hub.getHubDiscoveryPath();
    const discBefore = fs.statSync(discPath);
    hub.updateProxyPort(34567);
    const discAfter = fs.statSync(discPath);
    assert.equal(discAfter.ino, discBefore.ino, "unchanged proxyPort must not rewrite discovery file");

    // Connect an SSE client and verify duplicate drafts only broadcast once.
    const events = [];
    client = new RemoteSyncClient({
      hostId: "local",
      hubInfo: { port: started.port, token: started.token, hostName: "dedupe-test" },
    });
    client.onEvent((ev) => events.push(ev));
    await client.start();
    await new Promise((r) => setTimeout(r, 80));

    // Now that an SSE client IS connected, notifyClaudePoolChanged should call getStatus() and broadcast.
    hub.notifyClaudePoolChanged();
    assert.equal(statusCalls, 1);

    const draftPayload = {
      conversationId: "conv-dedupe",
      clientId: "peer-1",
      clientLabel: "laptop",
      text: "hello world",
      selectionStart: 11,
      selectionEnd: 11,
      typing: true,
      seq: 1,
    };
    hub.receiveDraft(draftPayload);
    hub.receiveDraft({ ...draftPayload, seq: 2 });
    hub.receiveDraft({ ...draftPayload, text: "hello world!", seq: 3 });

    await new Promise((r) => setTimeout(r, 100));
    const draftEvents = events.filter((e) => e.type === "draft" && e.data?.conversationId === "conv-dedupe");
    assert.equal(draftEvents.length, 2, "identical draft payload must not trigger duplicate SSE broadcast");
    assert.equal(draftEvents[0].data.text, "hello world");
    assert.equal(draftEvents[1].data.text, "hello world!");
  } finally {
    client?.stop();
    await hub.stop();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("RemoteSyncClient deduplicates concurrent ensureHubInfo discovery calls (single-flight)", async () => {
  let discoverCalls = 0;
  const client = new RemoteSyncClient({
    destination: "devbox",
    socksPort: 1080,
    discoverFn: async () => {
      discoverCalls += 1;
      await new Promise((r) => setTimeout(r, 30));
      return { port: 44444, token: "tok-single-flight", hostName: "devbox" };
    },
  });

  const results = await Promise.all([
    client.ensureHubInfo(true),
    client.ensureHubInfo(true),
    client.ensureHubInfo(true),
    client.ensureHubInfo(true),
    client.ensureHubInfo(true),
  ]);
  assert.equal(discoverCalls, 1, "5 concurrent ensureHubInfo calls must spawn only 1 discovery");
  for (const r of results) {
    assert.equal(r.port, 44444);
    assert.equal(r.token, "tok-single-flight");
  }
  client.stop();
});

const PATCH_DIR = path.resolve(import.meta.dirname, "../patches/antigravity");

function readPatchFile(name) {
  return fs.readFileSync(path.join(PATCH_DIR, name), "utf8");
}

test("static perf gate: tabStrip.js has no synthetic PopStateEvent('popstate') blasts", () => {
  const src = readPatchFile("tabStrip.js");
  const matches = [...src.matchAll(/new\s+PopStateEvent\(\s*["']popstate["'][^)]*\)/g)];
  assert.equal(
    matches.length,
    0,
    `tabStrip.js must not dispatch synthetic PopStateEvent('popstate'), found ${matches.length}`
  );
});

test("static perf gate: live.js and tabStrip.js integrate domBus / __agyDomBus", () => {
  const re = /\b(?:domBus|__agyDomBus)\b/;
  for (const file of ["live.js", "tabStrip.js"]) {
    const src = readPatchFile(file);
    assert.equal(
      re.test(src),
      true,
      `${file} must integrate budgeted observer domBus / __agyDomBus`
    );
  }
});

test("static perf gate: accountProxy.js has no blocking 2500ms getUsageSummary race", () => {
  const src = readPatchFile("accountProxy.js");
  assert.equal(
    /setTimeout\s*\(\s*\(\)\s*=>\s*r\(\s*null\s*\)\s*,\s*2500\s*\)/.test(src),
    false,
    "accountProxy.js must not use blocking setTimeout(() => r(null), 2500)"
  );
  assert.equal(
    /getUsageSummary\s*\([^)]*\)[\s\S]{0,200}setTimeout\s*\([^,]+,\s*2500\s*\)/.test(src),
    false,
    "accountProxy.js must not race getUsageSummary against a 2500ms timeout"
  );
});

test("static perf gate: multiMonitor.js has no blind 150ms linux move timer", () => {
  const src = readPatchFile("multiMonitor.js");
  assert.equal(
    /!this\.electron\s*&&\s*process\.platform\s*===\s*["']linux["'][\s\S]{0,400},\s*150\s*\)/.test(src),
    false,
    "multiMonitor.js must not use a blind 150ms !this.electron && process.platform === 'linux' move timer"
  );
});

test("isDiscardedGenerationResponse detects discarded finishReason, blockReason, and empty candidates", async () => {
  const { isDiscardedGenerationResponse } = await import("../patches/antigravity/accountProxy.js");
  assert.equal(
    isDiscardedGenerationResponse(200, '{"candidates":[{"finishReason":"MALFORMED_FUNCTION_CALL"}]}'),
    true
  );
  assert.equal(
    isDiscardedGenerationResponse(200, 'data: {"response":{"candidates":[{"finishReason":"UNEXPECTED_TOOL_CALL"}]}}'),
    true
  );
  assert.equal(
    isDiscardedGenerationResponse(200, '{"promptFeedback":{"blockReason":"SAFETY"}}'),
    true
  );
  assert.equal(
    isDiscardedGenerationResponse(200, '{"candidates":[]}'),
    true
  );
  assert.equal(
    isDiscardedGenerationResponse(200, '{"candidates":[{"finishReason":"STOP","content":{"parts":[{"text":"ok"}]}}]}'),
    false
  );
  assert.equal(
    isDiscardedGenerationResponse(200, '{"candidates":[{"finishReason":"MAX_TOKENS","content":{"parts":[{"text":"cut"}]}}]}'),
    false
  );
  assert.equal(
    isDiscardedGenerationResponse(200, '{"promptFeedback":{"blockReason":"BLOCK_REASON_UNSPECIFIED"}}'),
    false
  );
  assert.equal(
    isDiscardedGenerationResponse(500, '{"candidates":[{"finishReason":"MALFORMED_FUNCTION_CALL"}]}'),
    false
  );
});

test("live.js wires bounded autoRecoverGenerationErrors watchdog", () => {
  const src = readPatchFile("live.js");
  assert.ok(src.includes("function autoRecoverGenerationErrors()"));
  assert.ok(src.includes("autoRecoverGenerationErrors();"));
  assert.ok(src.includes("AUTO_RETRY_MAX_PER_WINDOW = 3"));
  assert.ok(src.includes("AUTO_RETRY_WINDOW_MS = 5 * 60 * 1000"));
  assert.ok(src.includes("retry|reconnect"));
  assert.ok(src.includes("lost connection"));
});

test("remoteSyncHub.js configures TCP keepalive, SSH ServerAlive, and 90s SSE idle timeout", () => {
  const src = readPatchFile("remoteSyncHub.js");
  assert.ok(src.includes("sock.setKeepAlive?.(true, 15_000)"));
  assert.ok(src.includes("req.setTimeout(90_000"));
  assert.ok(src.includes("ServerAliveInterval=15"));
  assert.ok(src.includes("ServerAliveCountMax=4"));
});

test("mods, theme, and background stay local per machine and respect explicit none background", () => {
  assert.equal(isSyncedStorageKey("agy.mods.v1"), false);
  const liveSrc = readPatchFile("live.js");
  assert.ok(liveSrc.includes("hasExplicitLocalNone"));
  assert.ok(liveSrc.includes("if (prevThemeJson === null)"));
  assert.ok(liveSrc.includes("if (existingLocalBg === null)"));
  assert.equal(liveSrc.includes('pushStorage({ "agy.mods.v1"'), false);
});

test("static perf gate: live.css has zero bare *:has( selectors", () => {
  const src = readPatchFile("live.css").replace(/\/\*[\s\S]*?\*\//g, "");
  const matches = [...src.matchAll(/(?:^|[,;\r\n{}])\s*\*:has\(/gm)];
  assert.equal(
    matches.length,
    0,
    `live.css must not use bare *:has( selectors, found ${matches.length}`
  );
});

test("static perf gate: index.mjs and customPatches.js wire domBus.js and conversationStore.js", () => {
  const indexSrc = readPatchFile("index.mjs");
  const runtimeAssetsMatch = indexSrc.match(/const\s+RUNTIME_ASSETS\s*=\s*\[([\s\S]*?)\];/);
  assert.ok(runtimeAssetsMatch, "index.mjs must define RUNTIME_ASSETS array");
  const prependMatch = indexSrc.match(/for\s*\(\s*const\s+dep\s+of\s*\[([\s\S]*?)\]\s*\)/);
  assert.ok(prependMatch, "index.mjs must define live.js prepend dep array");

  const customPatchesSrc = readPatchFile("customPatches.js");
  const watcherMatch = customPatchesSrc.match(/function\s+ensureWatcher\s*\([\s\S]*?\n\}/);
  assert.ok(watcherMatch, "customPatches.js must define ensureWatcher()");

  for (const dep of ["domBus.js", "conversationStore.js"]) {
    assert.ok(
      runtimeAssetsMatch[1].includes(`"${dep}"`),
      `index.mjs RUNTIME_ASSETS must include "${dep}"`
    );
    assert.ok(
      prependMatch[1].includes(`"${dep}"`),
      `index.mjs prepend array must include "${dep}"`
    );
    assert.ok(
      watcherMatch[0].includes(`filename !== "${dep}"`),
      `customPatches.js ensureWatcher must watch "${dep}"`
    );
  }
});

test("static perf gate: remoteSyncHub.js configures SSH ControlMaster multiplexing", () => {
  const src = readPatchFile("remoteSyncHub.js");
  assert.ok(src.includes("ControlMaster="), "remoteSyncHub.js must configure SSH ControlMaster");
  assert.ok(src.includes("ControlPath="), "remoteSyncHub.js must configure SSH ControlPath");
  assert.ok(src.includes("ControlPersist="), "remoteSyncHub.js must configure SSH ControlPersist");
});

test("static perf gate: multiMonitorUi.js pauses polling on hidden visibility and subscribes to agy:route-change", () => {
  const src = readPatchFile("multiMonitorUi.js");
  assert.ok(
    /function\s+isDocumentVisible\s*\(/.test(src) && src.includes("doc.hidden === true") && src.includes('doc.visibilityState === "visible"'),
    "multiMonitorUi.js must check document hidden/visibilityState"
  );
  assert.ok(
    src.includes('"visibilitychange"') && /["']visibilitychange["'][\s\S]{0,120}syncPollTimer\s*\(/.test(src),
    "multiMonitorUi.js must pause/resume polling on visibilitychange via syncPollTimer()"
  );
  assert.ok(
    /addEventListener\(\s*["']agy:route-change["']/.test(src),
    "multiMonitorUi.js must subscribe to agy:route-change"
  );
});

test("static perf gate: customPatches.js ensureWatcher hot-reloads themePresets.js and remoteSyncHub.js", () => {
  const src = readPatchFile("customPatches.js");
  const watcherMatch = src.match(/function\s+ensureWatcher\s*\([\s\S]*?\n\}/);
  assert.ok(watcherMatch, "customPatches.js must define ensureWatcher()");
  assert.ok(
    watcherMatch[0].includes('filename !== "themePresets.js"'),
    "customPatches.js ensureWatcher must watch themePresets.js"
  );
  assert.ok(
    watcherMatch[0].includes('filename === "remoteSyncHub.js"') && watcherMatch[0].includes("reloadRemoteSyncHub()"),
    "customPatches.js ensureWatcher must hot-reload remoteSyncHub.js"
  );
  assert.ok(
    /exports\.reloadRemoteSyncHub\s*=\s*reloadRemoteSyncHub/.test(src) && /function\s+reloadRemoteSyncHub\s*\(/.test(src),
    "customPatches.js must export reloadRemoteSyncHub()"
  );
});

test("static perf gate: live.js autoRecoverGenerationErrors covers connect-websocket and language server without reload", () => {
  const src = readPatchFile("live.js");
  assert.match(src, /AUTO_RETRY_ERR_RE[\s\S]*connect-websocket/);
  assert.match(src, /AUTO_RETRY_ERR_RE[\s\S]*language server/);
  assert.doesNotMatch(src, /AUTO_RELOAD_LS_RE/);
  assert.doesNotMatch(src, /\(\?:retry\|reconnect\|reload\)/i);
});

test("autoRecoverGenerationErrors never clicks reload, prose-quoted buttons, oversized, deep, or nested-content containers", () => {
  const src = readPatchFile("live.js");
  const start = src.indexOf("const autoRetryHistoryByConv = new Map();");
  const end = src.indexOf("function scheduleDomScan(", start);
  assert.ok(start > 0 && end > start, "could not extract autoRecoverGenerationErrors block");
  const snippet = `${src.slice(start, end)}\n;autoRecoverGenerationErrors;`;

  function makeMatcher(selector) {
    const parts = selector.split(",").map((s) => s.trim());
    return (node) => {
      if (!node || !node.attrs) return false;
      return parts.some((p) => {
        if (p.startsWith(".")) {
          const cls = p.slice(1);
          return String(node.attrs.class || "").split(/\s+/).includes(cls);
        }
        if (p === '[data-testid*="message"]') {
          return String(node.attrs["data-testid"] || "").includes("message");
        }
        return node.tag === p;
      });
    };
  }

  function makeNode({ tag = "div", attrs = {}, text = "", children = [], parent = null } = {}) {
    const node = {
      tag,
      attrs,
      textContent: text,
      dataset: {},
      children,
      parentElement: parent,
      isConnected: true,
      disabled: false,
      hidden: false,
      clicked: 0,
      click() {
        this.clicked += 1;
      },
      closest(selector) {
        const matches = makeMatcher(selector);
        let cur = this;
        while (cur) {
          if (matches(cur)) return cur;
          cur = cur.parentElement;
        }
        return null;
      },
      querySelector(selector) {
        const matches = makeMatcher(selector);
        const stack = [...this.children];
        while (stack.length > 0) {
          const cur = stack.shift();
          if (matches(cur)) return cur;
          if (cur.children && cur.children.length > 0) {
            stack.push(...cur.children);
          }
        }
        return null;
      },
    };
    for (const child of children) {
      child.parentElement = node;
    }
    return node;
  }

  function runWithButtons(buttons) {
    const scheduled = [];
    const context = vm.createContext({
      document: {
        querySelectorAll(sel) {
          return sel === "button" ? buttons : [];
        },
      },
      getActiveConversationId: () => "conv-test",
      Date,
      Map,
      setTimeout(fn) {
        scheduled.push(fn);
        return scheduled.length;
      },
    });
    const fn = vm.runInContext(snippet, context);
    fn();
    for (const cb of scheduled) cb();
  }

  // 1. Reload button in a tight banner must never be clicked.
  const reloadBtn = makeNode({ tag: "button", text: "Reload" });
  makeNode({ text: "lost connection to the language server (connect-websocket)", children: [reloadBtn] });
  runWithButtons([reloadBtn]);
  assert.equal(reloadBtn.clicked, 0, "Reload button must never be auto-clicked");

  // 2. Buttons inside .prose, .markdown, article, or [data-testid*="message"] must never be clicked.
  for (const attrs of [
    { class: "prose" },
    { class: "markdown" },
    { tag: "article" },
    { "data-testid": "user-message-1" },
  ]) {
    const btn = makeNode({ tag: "button", text: "Retry" });
    const inner = makeNode({ text: "connect-websocket failed to language server", children: [btn] });
    makeNode({ tag: attrs.tag || "div", attrs, text: "connect-websocket failed to language server", children: [inner] });
    runWithButtons([btn]);
    assert.equal(btn.clicked, 0, `button inside ${JSON.stringify(attrs)} must not be clicked`);
  }

  // 3. Oversized container (>= 500 chars) must never trigger a click.
  const bigBtn = makeNode({ tag: "button", text: "Retry" });
  makeNode({
    text: `connect-websocket error ${"x".repeat(500)}`,
    children: [bigBtn],
  });
  runWithButtons([bigBtn]);
  assert.equal(bigBtn.clicked, 0, "oversized container must not trigger click");

  // 4. Container at depth >= 4 must never trigger a click.
  const deepBtn = makeNode({ tag: "button", text: "Reconnect" });
  const d0 = makeNode({ text: "wrap0", children: [deepBtn] });
  const d1 = makeNode({ text: "wrap1", children: [d0] });
  const d2 = makeNode({ text: "wrap2", children: [d1] });
  const d3 = makeNode({ text: "wrap3", children: [d2] });
  makeNode({ text: "lost connection to the language server", children: [d3] });
  runWithButtons([deepBtn]);
  assert.equal(deepBtn.clicked, 0, "container at depth >= 4 must not trigger click");

  // 5. Container with nested .prose/.markdown/article must never trigger a click.
  for (const nestedSpec of [
    { tag: "div", attrs: { class: "prose" } },
    { tag: "div", attrs: { class: "markdown" } },
    { tag: "article", attrs: {} },
  ]) {
    const sibBtn = makeNode({ tag: "button", text: "Retry" });
    const nested = makeNode({ ...nestedSpec, text: "quoted text" });
    makeNode({ text: "connect-websocket error", children: [sibBtn, nested] });
    runWithButtons([sibBtn]);
    assert.equal(sibBtn.clicked, 0, `container with nested ${JSON.stringify(nestedSpec)} must not trigger click`);
  }

  // 6. Genuine tight banners with Retry and Reconnect must still click.
  const tightRetry = makeNode({ tag: "button", text: "Retry" });
  makeNode({ text: "Error: connect-websocket timed out", children: [tightRetry] });
  const tightReconnect = makeNode({ tag: "button", text: "Reconnect" });
  makeNode({ text: "Lost connection to the language server", children: [tightReconnect] });
  runWithButtons([tightRetry, tightReconnect]);
  assert.equal(tightRetry.clicked, 1, "genuine tight Retry banner must click");
  assert.equal(tightReconnect.clicked, 1, "genuine tight Reconnect banner must click");
});

test("static perf gate: settings host clears view overflow lock on hide and unlocks panel flex ancestors", () => {
  const liveJs = readPatchFile("live.js");
  const liveCss = readPatchFile("live.css");
  assert.match(liveJs, /function clearSettingsViewHost\(\)/);
  assert.match(liveJs, /data-agy-settings-ancestor/);
  assert.match(liveJs, /restoreHiddenSettingsContentPane\("data-agy-hidden-by-mm"\);\s*clearSettingsViewHost\(\);/);
  assert.match(liveJs, /restoreHiddenSettingsContentPane\("data-agy-hidden-by-mods"\);\s*clearSettingsViewHost\(\);/);
  assert.match(liveJs, /restoreHiddenSettingsContentPane\("data-agy-hidden-by-accounts"\);\s*clearSettingsViewHost\(\);/);
  assert.match(liveCss, /\[role="dialog"\]\s+\[data-agy-settings-ancestor="1"\]\s*\{[\s\S]*?min-height:\s*0\s*!important;/);
  assert.doesNotMatch(liveCss, /\*:has\(/);
});

test("static perf gate: live.js stamps info.contentPane and filters split IDs against conversation store", () => {
  const liveJs = readPatchFile("live.js");
  assert.match(liveJs, /stampSettingsHost\(info\.contentPane,\s*"panel"\)/);
  assert.match(liveJs, /const RESERVED_ROUTE_SEGMENTS = new Set\(/);
  assert.match(liveJs, /function filterValidSplitIds\(/);
  assert.match(liveJs, /window\.__agyConversationStore\?\.getList\?\.\(\)/);
});

test("static perf gate: live.js wires capture-phase passive onSettingsWheelGuard and removes it on cleanup", () => {
  const liveJs = readPatchFile("live.js");
  assert.match(liveJs, /function onSettingsWheelGuard\(ev\)/);
  assert.match(liveJs, /#agy-settings-accounts-view, #agy-settings-mods-view, #agy-settings-multimonitor-view, \[role='dialog'\] \[data-agy-settings-host='panel'\]/);
  assert.match(liveJs, /document\.addEventListener\("wheel",\s*onSettingsWheelGuard,\s*\{\s*capture:\s*true,\s*passive:\s*true\s*\}\)/);
  assert.match(liveJs, /document\.removeEventListener\("wheel",\s*onSettingsWheelGuard,\s*\{\s*capture:\s*true\s*\}\)/);
  assert.match(liveJs, /ev\.stopPropagation\(\)/);
});
