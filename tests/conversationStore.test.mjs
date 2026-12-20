import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import vm from "node:vm";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const ROOT = path.resolve(import.meta.dirname, "..");
const STORE_PATH = path.join(ROOT, "patches", "antigravity", "conversationStore.js");
const MAIN_LIVE_PATH = path.join(ROOT, "patches", "antigravity", "mainLive.js");
const TAB_STRIP_PATH = path.join(ROOT, "patches", "antigravity", "tabStrip.js");

const {
  DEFAULT_STORAGE_KEY,
  createConversationStore,
} = require(STORE_PATH);
const {
  buildHotBridgeInjectScript,
  createHotMultiMonitorService,
} = require(MAIN_LIVE_PATH);

function makeMemoryStorage(initial = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(k) {
      return data.has(k) ? data.get(k) : null;
    },
    setItem(k, v) {
      data.set(k, String(v));
    },
    removeItem(k) {
      data.delete(k);
    },
  };
}

test("applySnapshot and applyDelta update Map, notify subscribers, and isolate errors", () => {
  let clock = 1000;
  const store = createConversationStore({ now: () => clock, autoPersist: false });
  const events = [];

  store.subscribe(() => {
    throw new Error("boom");
  });
  const unsub = store.subscribe((ev) => {
    events.push({ type: ev.type, rev: ev.rev, count: ev.list.length });
  });

  assert.equal(store.getList().length, 0);
  assert.equal(store.applySnapshot([{ id: "a", title: "Alpha", pinned: true }], 1), true);
  assert.equal(store.getRev(), 1);
  assert.equal(store.get("a")?.title, "Alpha");

  clock = 1500;
  assert.equal(
    store.applyDelta({ id: "b", title: "Beta", pinned: false }, 2),
    true
  );
  assert.equal(store.getList().length, 2);
  assert.equal(store.get("b")?.title, "Beta");

  clock = 2000;
  assert.equal(
    store.applyDelta({ id: "a", title: "Alpha Updated" }, 3),
    true
  );
  assert.equal(store.get("a")?.title, "Alpha Updated");
  assert.equal(store.get("a")?.pinned, true);

  clock = 2500;
  assert.equal(
    store.applyDelta({ upserts: [{ id: "c", title: "Gamma" }], deletes: ["b"] }, 4),
    true
  );
  assert.equal(store.get("b"), undefined);
  assert.equal(store.get("c")?.title, "Gamma");

  clock = 3000;
  assert.equal(store.applyDelta({ type: "delete", id: "c" }, 5), true);
  assert.equal(store.get("c"), undefined);
  assert.equal(store.getList().length, 1);

  assert.deepEqual(events, [
    { type: "snapshot", rev: 1, count: 1 },
    { type: "delta", rev: 2, count: 2 },
    { type: "delta", rev: 3, count: 2 },
    { type: "delta", rev: 4, count: 2 },
    { type: "delta", rev: 5, count: 1 },
  ]);

  unsub();
  store.applyDelta({ id: "d", title: "Delta" }, 6);
  assert.equal(events.length, 5);
});

test("stale rev updates are rejected for both snapshots and deltas", () => {
  const store = createConversationStore({ autoPersist: false });
  assert.equal(store.applySnapshot([{ id: "a", title: "v5" }], 5), true);
  assert.equal(store.getRev(), 5);

  assert.equal(store.applySnapshot([{ id: "stale", title: "v4" }], 4), false);
  assert.equal(store.getRev(), 5);
  assert.equal(store.get("a")?.title, "v5");
  assert.equal(store.get("stale"), undefined);

  assert.equal(store.applyDelta({ id: "a", title: "dup-rev" }, 5), false);
  assert.equal(store.applyDelta({ id: "a", title: "old-rev" }, 3), false);
  assert.equal(store.get("a")?.title, "v5");

  assert.equal(store.applyDelta({ id: "a", title: "v6" }, 6), true);
  assert.equal(store.getRev(), 6);
  assert.equal(store.get("a")?.title, "v6");
});

test("isFresh tracks snapshot/delta age accurately", () => {
  let clock = 10000;
  const store = createConversationStore({ now: () => clock, autoPersist: false });
  assert.equal(store.isFresh(5000), false);

  store.applySnapshot([{ id: "a", title: "Alpha" }], 1);
  assert.equal(store.isFresh(5000), true);

  clock = 15000;
  assert.equal(store.isFresh(5000), true);

  clock = 15001;
  assert.equal(store.isFresh(5000), false);

  store.applyDelta({ id: "a", title: "Alpha 2" }, 2);
  assert.equal(store.isFresh(5000), true);
  assert.equal(store.isFresh(-1), false);
});

test("LRU prefetch queue maintains MRU ordering and evicts oldest entries", () => {
  const store = createConversationStore({ maxPrefetch: 3, autoPersist: false });
  store.enqueuePrefetch("t1");
  store.enqueuePrefetch("t2");
  store.enqueuePrefetch("t3");
  assert.deepEqual(store.getPrefetchQueue(), ["t3", "t2", "t1"]);

  store.touchPrefetch("t1");
  assert.deepEqual(store.getPrefetchQueue(), ["t1", "t3", "t2"]);

  store.enqueuePrefetch("t4");
  assert.deepEqual(store.getPrefetchQueue(), ["t4", "t1", "t3"]);
  assert.equal(store.hasPrefetch("t2"), false);

  store.syncPrefetchPins(["p1", "p2"]);
  assert.deepEqual(store.getPrefetchQueue(), ["p1", "p2", "t4"]);

  assert.equal(store.dequeuePrefetch(), "p1");
  assert.deepEqual(store.getPrefetchQueue(), ["p2", "t4"]);

  store.clearPrefetch();
  assert.deepEqual(store.getPrefetchQueue(), []);
});

test("sessionStorage warm-boot hydrate and persist handle valid and throwing storage safely", () => {
  const storage = makeMemoryStorage();
  let clock = 5000;
  const writer = createConversationStore({
    now: () => clock,
    sessionStorage: storage,
    autoPersist: true,
  });
  writer.applySnapshot(
    [
      { id: "c1", title: "First", pinned: true },
      { id: "c2", title: "Second", pinned: false },
    ],
    7
  );
  assert.ok(storage.getItem(DEFAULT_STORAGE_KEY));

  clock = 6000;
  const reader = createConversationStore({
    now: () => clock,
    sessionStorage: storage,
    hydrateOnCreate: true,
    autoPersist: false,
  });
  assert.equal(reader.getRev(), 7);
  assert.equal(reader.get("c1")?.title, "First");
  assert.equal(reader.getList().length, 2);
  assert.equal(reader.isFresh(2000), true);

  // Older persisted snapshot must not overwrite newer in-memory rev.
  reader.applySnapshot([{ id: "newer", title: "Newer" }], 10);
  assert.equal(reader.hydrateFromSessionStorage(storage), false);
  assert.equal(reader.getRev(), 10);
  assert.equal(reader.get("newer")?.title, "Newer");

  // Throwing sessionStorage must not throw out of store helpers.
  const brokenStorage = {
    getItem() {
      throw new Error("denied");
    },
    setItem() {
      throw new Error("quota");
    },
  };
  const safeStore = createConversationStore({
    sessionStorage: brokenStorage,
    hydrateOnCreate: true,
    autoPersist: true,
  });
  assert.equal(safeStore.applySnapshot([{ id: "x", title: "Safe" }], 1), true);
  assert.equal(safeStore.persistToSessionStorage(brokenStorage), false);
  assert.equal(safeStore.hydrateFromSessionStorage(brokenStorage), false);
});

test("mainLive client bridge forwards conversations and conversation-delta SSE events to __agyConversationStore", () => {
  const esListeners = new Map();
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.closed = false;
    }
    addEventListener(type, fn) {
      if (!esListeners.has(type)) esListeners.set(type, []);
      esListeners.get(type).push(fn);
    }
    close() {
      this.closed = true;
    }
  }

  const store = createConversationStore({ autoPersist: false });
  const win = {
    __agyConversationStore: store,
    dispatchEvent() {},
  };
  const script = buildHotBridgeInjectScript({
    baseUrl: "http://127.0.0.1:4321",
    token: "tok",
    windowId: 1,
  });
  vm.runInNewContext(script, {
    window: win,
    EventSource: MockEventSource,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail ?? null;
      }
    },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });

  assert.equal(esListeners.has("conversations"), true);
  assert.equal(esListeners.has("conversation-delta"), true);

  const bridgeEvents = [];
  win.__agyMmHotBridge.onConversationChange((ev) => bridgeEvents.push(ev.type));

  for (const fn of esListeners.get("conversations")) {
    fn({
      data: JSON.stringify({
        rev: 3,
        conversations: [{ id: "conv-1", title: "Hello", pinned: true }],
      }),
    });
  }
  assert.equal(store.getRev(), 3);
  assert.equal(store.get("conv-1")?.title, "Hello");

  for (const fn of esListeners.get("conversation-delta")) {
    fn({
      data: JSON.stringify({
        rev: 4,
        delta: { id: "conv-1", title: "Hello World" },
      }),
    });
  }
  assert.equal(store.getRev(), 4);
  assert.equal(store.get("conv-1")?.title, "Hello World");

  // Stale delta is ignored by the store.
  for (const fn of esListeners.get("conversation-delta")) {
    fn({
      data: JSON.stringify({
        rev: 2,
        delta: { id: "conv-1", title: "Stale" },
      }),
    });
  }
  assert.equal(store.getRev(), 4);
  assert.equal(store.get("conv-1")?.title, "Hello World");
  assert.deepEqual(bridgeEvents, ["snapshot", "delta", "delta"]);

  win.__agyMmHotBridge._dispose();
});

test("mainLive server POST /conversation-delta broadcasts SSE events and replays snapshot on /events", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-convstore-test-"));
  const mmPath = path.join(tmpDir, "multiMonitor.js");
  fs.writeFileSync(
    mmPath,
    `class MultiMonitorController {
      init() {}
      dispose() {}
      getState() { return { enabled: false }; }
      attachWindow() {}
    }
    module.exports = { MultiMonitorController };\n`,
    "utf8"
  );

  const service = createHotMultiMonitorService(
    { utilsMod: { getHubWindows: () => [] } },
    { patchDir: tmpDir, writeStateFile: false }
  );
  assert.ok(service);
  const { port } = await service.readyPromise;
  const token = service.getToken();

  const postJson = (pathname, body) =>
    new Promise((resolve, reject) => {
      const payload = Buffer.from(JSON.stringify(body), "utf8");
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: pathname,
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "Content-Length": String(payload.length),
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            resolve({
              status: res.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          });
        }
      );
      req.on("error", reject);
      req.write(payload);
      req.end();
    });

  try {
    // Open an SSE client and collect frames.
    let sseBuf = "";
    const sseReq = await new Promise((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${port}/events?token=${encodeURIComponent(token)}`,
        (res) => {
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            sseBuf += chunk;
          });
          resolve({ req, res });
        }
      );
      req.on("error", reject);
    });

    const snapRes = await postJson("/conversation-delta", {
      type: "snapshot",
      rev: 1,
      conversations: [{ id: "s1", title: "Snap 1" }],
    });
    assert.equal(snapRes.status, 200);
    assert.equal(snapRes.body.event, "conversations");

    const deltaRes = await postJson("/conversation-delta", {
      type: "delta",
      rev: 2,
      delta: { id: "s1", title: "Snap 1 Updated" },
    });
    assert.equal(deltaRes.status, 200);
    assert.equal(deltaRes.body.event, "conversation-delta");

    await new Promise((r) => setTimeout(r, 40));
    assert.match(sseBuf, /event: conversations\n/);
    assert.match(sseBuf, /"Snap 1"/);
    assert.match(sseBuf, /event: conversation-delta\n/);
    assert.match(sseBuf, /"Snap 1 Updated"/);

    sseReq.req.destroy();

    // Newly connecting client should immediately receive cached conversations snapshot.
    let replayBuf = "";
    await new Promise((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${port}/events?token=${encodeURIComponent(token)}`,
        (res) => {
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            replayBuf += chunk;
            if (replayBuf.includes("event: conversations")) {
              req.destroy();
              resolve();
            }
          });
        }
      );
      req.on("error", reject);
    });
    assert.match(replayBuf, /event: conversations\n/);
    assert.match(replayBuf, /"s1"/);
  } finally {
    service.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("tabStrip.js routes ListConversations through __agyConversationStore and drops blind 6x retry loop", () => {
  const src = fs.readFileSync(TAB_STRIP_PATH, "utf8");
  assert.match(src, /window\.__agyConversationStore/);
  assert.match(src, /store\.applySnapshot\(/);
  assert.match(src, /store\.subscribe\(/);
  assert.match(src, /scheduleLsRetryBackoff/);
  assert.match(src, /LS_RETRY_BACKOFF_MS\s*=\s*\[1200,\s*2500,\s*5000,\s*10000\]/);
  assert.equal(/lsBootRetryCount\s*<\s*6/.test(src), false);
});

test("prefetch(id, fetcher) executes real fetch, dedupes in-flight, skips fresh, and evicts with LRU", async () => {
  let clock = 1000;
  const store = createConversationStore({ now: () => clock, maxPrefetch: 2, autoPersist: false });

  // Concurrent calls for the same id share a single in-flight promise.
  let calls = 0;
  let resolveFirst;
  const firstFetcher = () => {
    calls += 1;
    return new Promise((resolve) => {
      resolveFirst = resolve;
    });
  };
  const p1 = store.prefetch("conv-a", firstFetcher);
  const p2 = store.prefetch("conv-a", firstFetcher);
  assert.equal(p1, p2);
  assert.equal(calls, 1);
  assert.equal(store.stats().inFlightPrefetches, 1);

  resolveFirst({ id: "conv-a", title: "Alpha Full" });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual(r1, { id: "conv-a", title: "Alpha Full" });
  assert.deepEqual(r2, r1);
  assert.equal(store.stats().inFlightPrefetches, 0);
  assert.equal(store.isPrefetchFresh("conv-a", 5000), true);
  assert.deepEqual(store.getPrefetched("conv-a"), { id: "conv-a", title: "Alpha Full" });

  // Fresh entry in RAM skips invoking fetcher.
  clock = 3000;
  let freshCalls = 0;
  const cached = await store.prefetch(
    "conv-a",
    () => {
      freshCalls += 1;
      return Promise.resolve({ id: "conv-a", title: "Should Not Run" });
    },
    { maxAgeMs: 5000 }
  );
  assert.equal(freshCalls, 0);
  assert.equal(cached.title, "Alpha Full");

  // Once stale, fetcher runs again.
  clock = 7000;
  assert.equal(store.isPrefetchFresh("conv-a", 5000), false);
  const refreshed = await store.prefetch(
    "conv-a",
    () => {
      freshCalls += 1;
      return Promise.resolve({ id: "conv-a", title: "Alpha Refreshed" });
    },
    { maxAgeMs: 5000 }
  );
  assert.equal(freshCalls, 1);
  assert.equal(refreshed.title, "Alpha Refreshed");

  // Rejected fetch clears in-flight state so retry succeeds.
  await assert.rejects(
    store.prefetch("conv-err", () => Promise.reject(new Error("rpc fail"))),
    /rpc fail/
  );
  assert.equal(store.stats().inFlightPrefetches, 0);
  const retried = await store.prefetch("conv-err", () => Promise.resolve({ id: "conv-err", ok: true }));
  assert.deepEqual(retried, { id: "conv-err", ok: true });

  // LRU order & eviction: conv-err is MRU, conv-a is LRU. Adding conv-b evicts conv-a and its cache.
  assert.deepEqual(store.getPrefetchQueue(), ["conv-err", "conv-a"]);
  await store.prefetch("conv-b", () => Promise.resolve({ id: "conv-b", ok: true }));
  assert.deepEqual(store.getPrefetchQueue(), ["conv-b", "conv-err"]);
  assert.equal(store.getPrefetched("conv-a"), undefined);
  assert.equal(store.stats().prefetchedCacheSize, 2);

  // Deleting a conversation via applyDelta also clears its prefetched data.
  store.applyDelta({ type: "delete", id: "conv-err" }, 2);
  assert.equal(store.getPrefetched("conv-err"), undefined);
});

test("tabStrip.js binds one delegated pointerenter hover-intent prefetch listener and tears it down", () => {
  const src = fs.readFileSync(TAB_STRIP_PATH, "utf8");
  assert.match(src, /HOVER_PREFETCH_DELAY_MS\s*=\s*80/);
  assert.match(src, /rootEl\.addEventListener\("pointerenter",\s*onTabStripPointerEnter,\s*true\)/);
  assert.match(src, /rootEl\.addEventListener\("pointerleave",\s*onTabStripPointerLeave,\s*true\)/);
  assert.match(src, /hoverPrefetchBoundRoot\.removeEventListener\?\.\("pointerenter",\s*onTabStripPointerEnter,\s*true\)/);
  assert.match(src, /hoverPrefetchBoundRoot\.removeEventListener\?\.\("pointerleave",\s*onTabStripPointerLeave,\s*true\)/);
  assert.match(src, /store\.isPrefetchFresh\(id\)/);
  assert.match(src, /store\.prefetch\(id,/);
  assert.match(src, /callConversationRpc\("GetConversation",\s*\{\s*conversationId:\s*targetId\s*\}\)/);
});

test("hot-reloading conversationStore.js upgrades legacy window.__agyConversationStore and migrates state", () => {
  const vm = require("vm");
  const code = fs.readFileSync(STORE_PATH, "utf8");
  const legacyStore = {
    getList: () => [{ id: "legacy-1", title: "Legacy Chat" }],
    getRev: () => 42,
    getPrefetchQueue: () => ["legacy-1"],
  };
  const win = { __agyConversationStore: legacyStore };
  vm.runInNewContext(code, { window: win, module: { exports: {} }, exports: {} });
  const upgraded = win.__agyConversationStore;
  assert.notEqual(upgraded, legacyStore);
  assert.equal(upgraded.version, 2);
  assert.equal(typeof upgraded.prefetch, "function");
  assert.equal(upgraded.getRev(), 42);
  assert.equal(upgraded.get("legacy-1")?.title, "Legacy Chat");
  assert.deepEqual(Array.from(upgraded.getPrefetchQueue()), ["legacy-1"]);

  // Re-running with current version preserves existing instance so live subscribers stay intact.
  const sentinel = () => {};
  upgraded.subscribe(sentinel);
  vm.runInNewContext(code, { window: win, module: { exports: {} }, exports: {} });
  assert.equal(win.__agyConversationStore, upgraded);
});

test("mainLive server keeps separate snapshots per origin, stamps origin on broadcasts, and drops autoEnable on /move", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-convstore-origin-"));
  const mmPath = path.join(tmpDir, "multiMonitor.js");
  const moveCalls = [];
  globalThis.__testMoveCalls = moveCalls;
  fs.writeFileSync(
    mmPath,
    `class MultiMonitorController {
      init() {}
      dispose() {}
      getState() { return { enabled: false }; }
      attachWindow() {}
      moveConversation(...args) {
        globalThis.__testMoveCalls.push(args);
        return { ok: true, args };
      }
    }
    module.exports = { MultiMonitorController };\n`,
    "utf8"
  );

  const service = createHotMultiMonitorService(
    { utilsMod: { getHubWindows: () => [] } },
    { patchDir: tmpDir, writeStateFile: false }
  );
  assert.ok(service);
  const { port } = await service.readyPromise;
  const token = service.getToken();

  const postJson = (pathname, body, extraHeaders = {}) =>
    new Promise((resolve, reject) => {
      const payload = Buffer.from(JSON.stringify(body), "utf8");
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port,
          path: pathname,
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
            "Content-Length": String(payload.length),
            ...extraHeaders,
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            resolve({
              status: res.statusCode,
              body: JSON.parse(Buffer.concat(chunks).toString("utf8")),
            });
          });
        }
      );
      req.on("error", reject);
      req.write(payload);
      req.end();
    });

  const parseSseEvents = (raw) => {
    const out = [];
    for (const block of raw.split("\n\n")) {
      let event = "";
      let data = "";
      for (const line of block.split("\n")) {
        if (line.startsWith("event: ")) event = line.slice(7).trim();
        else if (line.startsWith("data: ")) data = line.slice(6);
      }
      if (event && data) {
        out.push({ event, data: JSON.parse(data) });
      }
    }
    return out;
  };

  try {
    const originA = "http://127.0.0.1:10001";
    const originB = "http://127.0.0.1:10002";

    let sseBuf = "";
    const sseReq = await new Promise((resolve, reject) => {
      const req = http.get(
        `http://127.0.0.1:${port}/events?token=${encodeURIComponent(token)}`,
        (res) => {
          res.setEncoding("utf8");
          res.on("data", (chunk) => {
            sseBuf += chunk;
          });
          resolve({ req, res });
        }
      );
      req.on("error", reject);
    });

    const snapA = await postJson(
      "/conversation-delta",
      {
        type: "snapshot",
        rev: 1,
        conversations: [{ id: "a1", title: "Local Chat" }],
      },
      { Origin: originA }
    );
    assert.equal(snapA.status, 200);
    assert.equal(snapA.body.event, "conversations");
    assert.equal(snapA.body.origin, originA);

    const snapB = await postJson("/conversation-delta", {
      type: "snapshot",
      rev: 1,
      origin: originB,
      conversations: [{ id: "b1", title: "SSH Chat" }],
    });
    assert.equal(snapB.status, 200);
    assert.equal(snapB.body.event, "conversations");
    assert.equal(snapB.body.origin, originB);

    const deltaB = await postJson(
      "/conversation-delta",
      {
        type: "delta",
        rev: 2,
        delta: { id: "b1", title: "SSH Chat Updated" },
      },
      { Origin: originB }
    );
    assert.equal(deltaB.status, 200);
    assert.equal(deltaB.body.event, "conversation-delta");
    assert.equal(deltaB.body.origin, originB);

    await new Promise((r) => setTimeout(r, 40));
    sseReq.req.destroy();

    const liveEvents = parseSseEvents(sseBuf).filter(
      (e) => e.event === "conversations" || e.event === "conversation-delta"
    );
    assert.equal(liveEvents.length, 3);
    assert.equal(liveEvents[0].data.origin, originA);
    assert.equal(liveEvents[0].data.conversations[0].id, "a1");
    assert.equal(liveEvents[1].data.origin, originB);
    assert.equal(liveEvents[1].data.conversations[0].id, "b1");
    assert.equal(liveEvents[2].event, "conversation-delta");
    assert.equal(liveEvents[2].data.origin, originB);
    assert.equal(liveEvents[2].data.delta.title, "SSH Chat Updated");

    // Replaying /events for originA returns only originA's snapshot.
    const replayForOrigin = (headers, queryOrigin = "") =>
      new Promise((resolve, reject) => {
        let buf = "";
        const suffix = queryOrigin ? `&origin=${encodeURIComponent(queryOrigin)}` : "";
        const req = http.request(
          {
            hostname: "127.0.0.1",
            port,
            path: `/events?token=${encodeURIComponent(token)}${suffix}`,
            method: "GET",
            headers,
          },
          (res) => {
            res.setEncoding("utf8");
            res.on("data", (chunk) => {
              buf += chunk;
            });
          }
        );
        req.on("error", reject);
        req.end();
        setTimeout(() => {
          req.destroy();
          resolve(parseSseEvents(buf).filter((e) => e.event === "conversations"));
        }, 40);
      });

    const replayA = await replayForOrigin({ Origin: originA });
    assert.equal(replayA.length, 1);
    assert.equal(replayA[0].data.origin, originA);
    assert.equal(replayA[0].data.conversations[0].id, "a1");

    const replayB = await replayForOrigin({}, originB);
    assert.equal(replayB.length, 1);
    assert.equal(replayB[0].data.origin, originB);
    assert.equal(replayB[0].data.conversations[0].id, "b1");

    // /move must never forward autoEnable.
    const moveRes = await postJson("/move", {
      conversationId: "a1",
      targetSide: "right",
      autoEnable: true,
    });
    assert.equal(moveRes.status, 200);
    assert.equal(moveCalls.length, 1);
    assert.deepEqual(moveCalls[0], ["a1", "right"]);
  } finally {
    delete globalThis.__testMoveCalls;
    service.dispose();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("mainLive client bridge filters conversations and conversation-delta SSE events by window.location.origin", () => {
  const esListeners = new Map();
  class MockEventSource {
    constructor(url) {
      this.url = url;
      this.closed = false;
    }
    addEventListener(type, fn) {
      if (!esListeners.has(type)) esListeners.set(type, []);
      esListeners.get(type).push(fn);
    }
    close() {
      this.closed = true;
    }
  }

  const localOrigin = "http://127.0.0.1:10001";
  const remoteOrigin = "http://127.0.0.1:10002";
  const store = createConversationStore({ autoPersist: false });
  const win = {
    location: { origin: localOrigin },
    __agyConversationStore: store,
    dispatchEvent() {},
  };
  const script = buildHotBridgeInjectScript({
    baseUrl: "http://127.0.0.1:4321",
    token: "tok",
    windowId: 1,
  });
  vm.runInNewContext(script, {
    window: win,
    EventSource: MockEventSource,
    CustomEvent: class CustomEvent {
      constructor(type, init) {
        this.type = type;
        this.detail = init?.detail ?? null;
      }
    },
    fetch: async () => ({ ok: true, json: async () => ({}) }),
  });

  const bridgeEvents = [];
  win.__agyMmHotBridge.onConversationChange((ev) => bridgeEvents.push(ev));

  // Matching origin snapshot applies.
  for (const fn of esListeners.get("conversations")) {
    fn({
      data: JSON.stringify({
        origin: localOrigin,
        rev: 1,
        conversations: [{ id: "local-1", title: "Local" }],
      }),
    });
  }
  assert.equal(store.getRev(), 1);
  assert.equal(store.get("local-1")?.title, "Local");

  // Mismatched origin snapshot is ignored.
  for (const fn of esListeners.get("conversations")) {
    fn({
      data: JSON.stringify({
        origin: remoteOrigin,
        rev: 10,
        conversations: [{ id: "remote-1", title: "Remote" }],
      }),
    });
  }
  assert.equal(store.getRev(), 1);
  assert.equal(store.get("remote-1"), undefined);

  // Unstamped snapshot is ignored when window.location.origin is set.
  for (const fn of esListeners.get("conversations")) {
    fn({
      data: JSON.stringify({
        rev: 11,
        conversations: [{ id: "unstamped-1", title: "Unstamped" }],
      }),
    });
  }
  assert.equal(store.getRev(), 1);
  assert.equal(store.get("unstamped-1"), undefined);

  // Mismatched origin delta is ignored.
  for (const fn of esListeners.get("conversation-delta")) {
    fn({
      data: JSON.stringify({
        origin: remoteOrigin,
        rev: 12,
        delta: { id: "local-1", title: "Overwritten" },
      }),
    });
  }
  assert.equal(store.getRev(), 1);
  assert.equal(store.get("local-1")?.title, "Local");

  // Matching origin delta applies.
  for (const fn of esListeners.get("conversation-delta")) {
    fn({
      data: JSON.stringify({
        origin: localOrigin,
        rev: 2,
        delta: { id: "local-1", title: "Local Updated" },
      }),
    });
  }
  assert.equal(store.getRev(), 2);
  assert.equal(store.get("local-1")?.title, "Local Updated");
  assert.equal(bridgeEvents.length, 2);
  assert.deepEqual(
    bridgeEvents.map((e) => e.type),
    ["snapshot", "delta"]
  );

  win.__agyMmHotBridge._dispose();
});
