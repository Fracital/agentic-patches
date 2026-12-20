import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const customPatches = require("../patches/antigravity/customPatches.js");
const mainLive = require("../patches/antigravity/mainLive.js");

const {
  applyLanguageServerGoEnv,
  prepareLanguageServerSpawn,
  DEFAULT_LS_GOMEMLIMIT,
  DEFAULT_LS_GOGC,
} = customPatches;

const {
  TRANSIENT_RECONNECT_MAX_ATTEMPTS,
  TRANSIENT_RECONNECT_DELAY_MS,
  isTransientRemoteDisconnectError,
  installRemoteTransientReconnectGuard,
} = mainLive;

test("applyLanguageServerGoEnv injects default GOMEMLIMIT and GOGC", () => {
  const env = { PATH: "/usr/bin" };
  applyLanguageServerGoEnv(env, {});
  assert.equal(DEFAULT_LS_GOMEMLIMIT, "12GiB");
  assert.equal(DEFAULT_LS_GOGC, "50");
  assert.equal(env.GOMEMLIMIT, "12GiB");
  assert.equal(env.GOGC, "50");
  assert.equal(env.PATH, "/usr/bin");
});

test("applyLanguageServerGoEnv honors fallbackEnv (process.env) overrides", () => {
  const env = {};
  applyLanguageServerGoEnv(env, { GOMEMLIMIT: "8GiB", GOGC: "25" });
  assert.equal(env.GOMEMLIMIT, "8GiB");
  assert.equal(env.GOGC, "25");
});

test("applyLanguageServerGoEnv honors existing env values and ignores blank strings", () => {
  const env = { GOMEMLIMIT: "6GiB", GOGC: "   " };
  applyLanguageServerGoEnv(env, { GOMEMLIMIT: "10GiB", GOGC: "80" });
  assert.equal(env.GOMEMLIMIT, "6GiB");
  assert.equal(env.GOGC, "80");

  assert.equal(applyLanguageServerGoEnv(null, {}), null);
  assert.equal(applyLanguageServerGoEnv(undefined, {}), undefined);
});

test("prepareLanguageServerSpawn injects Go GC env and respects process.env", () => {
  const prevMem = process.env.GOMEMLIMIT;
  const prevGc = process.env.GOGC;
  try {
    delete process.env.GOMEMLIMIT;
    delete process.env.GOGC;
    const env1 = {};
    prepareLanguageServerSpawn(["--standalone"], env1);
    assert.equal(env1.GOMEMLIMIT, "12GiB");
    assert.equal(env1.GOGC, "50");

    process.env.GOMEMLIMIT = "10GiB";
    process.env.GOGC = "40";
    const env2 = {};
    prepareLanguageServerSpawn(["--standalone"], env2);
    assert.equal(env2.GOMEMLIMIT, "10GiB");
    assert.equal(env2.GOGC, "40");
  } finally {
    if (prevMem === undefined) delete process.env.GOMEMLIMIT;
    else process.env.GOMEMLIMIT = prevMem;
    if (prevGc === undefined) delete process.env.GOGC;
    else process.env.GOGC = prevGc;
  }
});

test("isTransientRemoteDisconnectError classifies transient vs terminal errors", () => {
  assert.equal(isTransientRemoteDisconnectError({ code: "LS_STOPPED", message: "no server is running" }), true);
  assert.equal(isTransientRemoteDisconnectError({ code: "CONNECTION_CLOSED", message: "ECONNREFUSED 127.0.0.1:40943" }), true);
  assert.equal(isTransientRemoteDisconnectError({ message: "devbox reported: no server is running" }), true);
  assert.equal(isTransientRemoteDisconnectError({ message: "socket hang up" }), true);
  assert.equal(isTransientRemoteDisconnectError({ message: "port changed during restart" }), true);

  assert.equal(isTransientRemoteDisconnectError({ code: "CANCELLED", message: "no server is running" }), false);
  assert.equal(isTransientRemoteDisconnectError({ code: "LS_STOPPED", userCancelled: true, message: "no server is running" }), false);
  assert.equal(isTransientRemoteDisconnectError({ code: "AUTH_FAILED", message: "permission denied" }), false);
  assert.equal(isTransientRemoteDisconnectError(null), false);
});

function createFakeRemoteManager() {
  const shownPages = [];
  const reconnectLaterCalls = [];
  class RemoteManager {
    onDisconnected(entry, conn, err) {
      entry.connection = undefined;
      entry.session = undefined;
      conn?.dispose?.();
      if (err.retryable) {
        this.showPage(entry, { state: "connecting" });
        this.reconnectLater(entry);
        return;
      }
      this.showPage(entry, { state: "disconnected", detail: err.message, serverStopped: err.code === "LS_STOPPED" });
    }
    reconnectLater(entry) {
      reconnectLaterCalls.push(entry);
    }
    reconnectNow(entry) {
      return this.connectEntry(entry, { attachOnly: true });
    }
    connectEntry() {
      return Promise.resolve();
    }
    showPage(entry, page) {
      shownPages.push({ hostId: entry.hostId, ...page });
    }
  }
  return { RemoteManager, shownPages, reconnectLaterCalls };
}

test("installRemoteTransientReconnectGuard retries LS_STOPPED on fixed 1.5s interval and is idempotent", async () => {
  const { RemoteManager, shownPages } = createFakeRemoteManager();
  const scheduled = [];
  const logs = [];
  let nextTimerId = 1;
  const opts = {
    setTimeout: (fn, ms) => {
      const t = { id: nextTimerId++, fn, ms, unref() {} };
      scheduled.push(t);
      return t;
    },
    clearTimeout: () => {},
    now: () => 100000,
    log: (m) => logs.push(m),
  };

  assert.equal(installRemoteTransientReconnectGuard({ RemoteManager }, opts), true);
  const firstWrapped = RemoteManager.prototype.onDisconnected;
  assert.equal(installRemoteTransientReconnectGuard({ RemoteManager }, opts), true);
  assert.equal(RemoteManager.prototype.onDisconnected, firstWrapped);

  const mgr = new RemoteManager();
  const entry = { hostId: "devbox", label: "devbox", connectedAt: 0, connection: {}, session: {} };
  const conn = { disposed: false, dispose() { this.disposed = true; } };
  const lsStoppedErr = Object.assign(new Error("no server is running"), {
    code: "LS_STOPPED",
    retryable: false,
    reportedByRemote: true,
  });

  mgr.onDisconnected(entry, conn, lsStoppedErr);
  assert.equal(conn.disposed, true);
  assert.equal(shownPages.at(-1).state, "connecting");
  assert.equal(scheduled.length, 1);
  assert.equal(scheduled[0].ms, TRANSIENT_RECONNECT_DELAY_MS);
  assert.equal(TRANSIENT_RECONNECT_DELAY_MS, 1500);
  assert.equal(TRANSIENT_RECONNECT_MAX_ATTEMPTS, 10);
  assert.equal(entry.__agyTransientRetries, 1);

  // Fail attempt 2 (triggers retry 2), fail attempt 3 (triggers retry 3), succeed on attempt 4.
  let attempts = 0;
  mgr.connectEntry = async () => {
    attempts += 1;
    if (attempts < 3) throw lsStoppedErr;
    return { ok: true };
  };

  await mgr.reconnectNow(entry);
  assert.equal(entry.__agyTransientRetries, 2);
  assert.equal(shownPages.at(-1).state, "connecting");
  await mgr.reconnectNow(entry);
  assert.equal(entry.__agyTransientRetries, 3);
  await mgr.reconnectNow(entry);
  assert.equal(entry.__agyTransientRetries, 0);
  assert.ok(logs.some((l) => l.includes("retry 1/10 in 1500ms")));
});

test("installRemoteTransientReconnectGuard stops after maxAttempts and skips intentional stop", async () => {
  const { RemoteManager, shownPages } = createFakeRemoteManager();
  const scheduled = [];
  const opts = {
    maxAttempts: 3,
    delayMs: 1500,
    setTimeout: (fn, ms) => {
      const t = { fn, ms, unref() {} };
      scheduled.push(t);
      return t;
    },
    clearTimeout: () => {},
    now: () => 100000,
    log: () => {},
  };
  installRemoteTransientReconnectGuard({ RemoteManager }, opts);
  const mgr = new RemoteManager();
  const lsStoppedErr = Object.assign(new Error("no server is running"), {
    code: "LS_STOPPED",
    retryable: false,
    reportedByRemote: true,
  });

  // Intentional stop must bypass auto-retry.
  const stoppingEntry = { hostId: "devbox", label: "devbox", stopPhase: "stopping", connection: {}, session: {} };
  mgr.onDisconnected(stoppingEntry, { dispose() {} }, lsStoppedErr);
  assert.equal(scheduled.length, 0);
  assert.equal(shownPages.at(-1).state, "disconnected");

  // Exhaust maxAttempts = 3 on transient LS_STOPPED.
  const retryEntry = { hostId: "devbox", label: "devbox", connectedAt: 0, __agyTransientRetries: 0 };
  mgr.connectEntry = async () => {
    throw lsStoppedErr;
  };
  await mgr.reconnectNow(retryEntry); // schedules retry 1
  await mgr.reconnectNow(retryEntry); // schedules retry 2
  await mgr.reconnectNow(retryEntry); // schedules retry 3
  assert.equal(retryEntry.__agyTransientRetries, 3);
  await mgr.reconnectNow(retryEntry); // exhausted -> disconnected screen
  assert.equal(shownPages.at(-1).state, "disconnected");
  assert.equal(shownPages.at(-1).serverStopped, true);
  assert.equal(shownPages.at(-1).detail, "devbox reported: no server is running");

  // Non-transient error shows disconnected immediately without scheduling retry.
  const schedBefore = scheduled.length;
  const authEntry = { hostId: "devbox", label: "devbox", __agyTransientRetries: 0 };
  mgr.connectEntry = async () => {
    throw Object.assign(new Error("permission denied"), { code: "AUTH_FAILED", retryable: false });
  };
  await mgr.reconnectNow(authEntry);
  assert.equal(scheduled.length, schedBefore);
  assert.equal(shownPages.at(-1).state, "disconnected");
  assert.equal(shownPages.at(-1).detail, "permission denied");
});

test.after(() => {
  // prepareLanguageServerSpawn triggers attachMainPatches(), which starts the
  // local account proxy server on an active handle inside this test process.
  setTimeout(() => process.exit(process.exitCode || 0), 50);
});
