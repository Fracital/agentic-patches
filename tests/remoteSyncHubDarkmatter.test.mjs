import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const remoteSyncHub = require("../patches/antigravity/remoteSyncHub.js");
const {
  RemoteSyncHubServer,
  SYNC_WORDLIST,
  DARKMATTER_SYNC_CAPABILITIES,
  QR_REDEEM_MAX_FAILURES,
  isAllowedHostHeader,
  normalizeOriginHeader,
  normalizeSyncPhrase,
} = remoteSyncHub;

function makeTmpDir(prefix = "rsh-dm-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function startHttpServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({
        server,
        port: addr.port,
        close: () =>
          new Promise((res) => {
            server.closeAllConnections?.();
            server.close(() => res());
          }),
      });
    });
  });
}

function rawRequest({ port, method = "GET", reqPath = "/", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const payload =
      body === null || body === undefined
        ? null
        : typeof body === "string" || Buffer.isBuffer(body)
          ? Buffer.from(body)
          : Buffer.from(JSON.stringify(body), "utf8");
    const reqHeaders = { ...headers };
    if (payload && reqHeaders["Content-Type"] === undefined) {
      reqHeaders["Content-Type"] = "application/json";
    }
    if (payload && reqHeaders["Content-Length"] === undefined) {
      reqHeaders["Content-Length"] = String(payload.length);
    }
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        method,
        path: reqPath,
        headers: reqHeaders,
        agent: false,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {}
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            text,
            json,
          });
        });
      }
    );
    req.on("error", reject);
    if (payload) req.write(payload);
    req.end();
  });
}

async function createTestHub(t, opts = {}) {
  const tmpDir = makeTmpDir();
  t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
  const hub = new RemoteSyncHubServer({
    stateDir: tmpDir,
    storagePath: path.join(tmpDir, "app_storage.json"),
    hostName: opts.hostName || "test-desktop",
    darkmatterDaemonPort: 0,
    enableDarkmatterDaemonProbe: false,
    ...opts,
  });
  hub.token = opts.token || "hub-master-secret-token";
  const srv = await startHttpServer((req, res) => {
    void hub.handleRequest(req, res);
  });
  t.after(srv.close);
  return { hub, tmpDir, port: srv.port };
}

test("GET /v1/sync/health returns minimal response with zero secrets leaked", async (t) => {
  const { hub, port } = await createTestHub(t);
  const res = await rawRequest({ port, reqPath: "/v1/sync/health" });
  assert.equal(res.statusCode, 200);
  assert.deepEqual(res.json, { ok: true, service: "antigravity-sync-hub" });
  assert.equal(res.text.includes(hub.token), false);
  assert.equal(res.headers["x-content-type-options"], "nosniff");
  assert.equal(res.headers["cache-control"], "no-store");
});

test("unauthenticated requests fail closed with 401 on sessions and qr-code routes", async (t) => {
  const { port } = await createTestHub(t);

  for (const reqPath of ["/v1/sync/sessions", "/api/sync/sessions"]) {
    const res = await rawRequest({ port, reqPath });
    assert.equal(res.statusCode, 401, `${reqPath} must reject unauthenticated callers`);
    assert.deepEqual(res.json, { error: "Unauthorized" });
  }

  for (const reqPath of ["/api/sync/qr-code", "/v1/sync/qr-code"]) {
    const getRes = await rawRequest({ port, method: "GET", reqPath });
    assert.equal(getRes.statusCode, 405, `GET ${reqPath} must return 405`);
    assert.equal(getRes.headers.allow, "POST", `GET ${reqPath} must send Allow: POST`);

    const noAuth = await rawRequest({ port, method: "POST", reqPath });
    assert.equal(noAuth.statusCode, 401, `POST ${reqPath} without auth or CSRF must be 401`);
    const badCsrf = await rawRequest({
      port,
      method: "POST",
      reqPath,
      headers: { "X-CSG-CSRF": "0" },
    });
    assert.equal(badCsrf.statusCode, 401, `POST ${reqPath} with wrong CSRF must be 401`);
    const badBearer = await rawRequest({
      port,
      method: "POST",
      reqPath,
      headers: { Authorization: "Bearer wrong-token" },
    });
    assert.equal(badBearer.statusCode, 401, `POST ${reqPath} with bad bearer must be 401`);
  }
});

test("strict Host validation blocks DNS rebinding and hostile Origins return 403", async (t) => {
  const { port } = await createTestHub(t, { allowedHosts: ["hub.local.test"] });

  const hostileHosts = [
    "evil.com",
    "127.0.0.1.evil.com",
    "rebind.example:29414",
    "localhost@evil.com",
    "localhost:99999",
    "[::1]bad",
    "evil.com, 127.0.0.1",
  ];
  for (const host of hostileHosts) {
    const res = await rawRequest({
      port,
      reqPath: "/v1/sync/health",
      headers: { Host: host },
    });
    assert.equal(res.statusCode, 403, `Host ${host} must be rejected with 403`);
  }

  for (const goodHost of ["127.0.0.1", `127.0.0.1:${port}`, `localhost:${port}`, "hub.local.test"]) {
    assert.equal(isAllowedHostHeader(goodHost, new Set(["127.0.0.1", "localhost", "::1", "hub.local.test"])), true);
  }
  const customHostRes = await rawRequest({
    port,
    reqPath: "/v1/sync/health",
    headers: { Host: "hub.local.test" },
  });
  assert.equal(customHostRes.statusCode, 200);

  const hostileOrigins = [
    "https://evil.example",
    "https://kali.best.evil.com",
    "https://darkmatter-8v9.pages.dev.evil.com",
    "https://darkmatter-8v9.pages.dev",
    "https://a.b.darkmatter-8v9.pages.dev",
    "https://x.y.z.darkmatter-8v9.pages.dev",
    "http://kali.best",
    "https://kali.best:8443",
    "https://evil.darkmatter-8v9.pages.dev:8443",
    "null",
    "https://user@kali.best",
    "https://kali.best/path",
  ];
  for (const origin of hostileOrigins) {
    assert.equal(normalizeOriginHeader(origin), null, `Origin ${origin} must be rejected`);
    const res = await rawRequest({
      port,
      method: "OPTIONS",
      reqPath: "/v1/sync/sessions",
      headers: { Origin: origin },
    });
    assert.equal(res.statusCode, 403, `OPTIONS with hostile origin ${origin} must be 403`);
    const getRes = await rawRequest({
      port,
      reqPath: "/v1/sync/health",
      headers: { Origin: origin },
    });
    assert.equal(getRes.statusCode, 403, `GET with hostile origin ${origin} must be 403`);
  }
});

test("CORS preflight succeeds with exact echoed Origin for kali.best, pages.dev preview, and localhost", async (t) => {
  const { port } = await createTestHub(t);

  const allowedOrigins = [
    "https://kali.best",
    "https://preview-abc123.darkmatter-8v9.pages.dev",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
  ];
  for (const origin of allowedOrigins) {
    const res = await rawRequest({
      port,
      method: "OPTIONS",
      reqPath: "/v1/sync/sessions",
      headers: {
        Origin: origin,
        "Access-Control-Request-Method": "GET",
        "Access-Control-Request-Headers": "Authorization, X-CSG-CSRF",
      },
    });
    assert.equal(res.statusCode, 204, `Preflight for ${origin} must return 204`);
    assert.equal(res.headers["access-control-allow-origin"], origin);
    assert.equal(res.headers["access-control-allow-credentials"], "true");
    assert.match(res.headers["access-control-allow-headers"] || "", /X-CSG-CSRF/);
    assert.match(res.headers["access-control-allow-methods"] || "", /POST/);
    assert.equal(res.headers["access-control-allow-origin"] === "*", false);
  }
});

test("rate-limit locks out IP with 429 after 5 failed QR redemptions", async (t) => {
  const { hub, port } = await createTestHub(t);

  const mint = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-code",
    headers: { Authorization: `Bearer ${hub.token}` },
  });
  assert.equal(mint.statusCode, 200);

  for (let i = 1; i <= QR_REDEEM_MAX_FAILURES; i += 1) {
    const bad = await rawRequest({
      port,
      method: "POST",
      reqPath: "/api/sync/qr-redeem",
      body: { code: "0".repeat(32) },
    });
    assert.equal(bad.statusCode, 401, `Failure ${i} should return 401`);
  }

  // Attempt 6 (even with the real valid code) must be locked out with 429.
  const locked = await rawRequest({
    port,
    method: "POST",
    reqPath: "/v1/trust/qr-redeem",
    body: { code: mint.json.code },
  });
  assert.equal(locked.statusCode, 429);
  assert.ok(Number(locked.headers["retry-after"]) >= 1);
  assert.ok(locked.json.retryAfterSeconds >= 1);
});

test("QR mint -> single-use redeem -> replay rejected -> zero-nag repeated /v1/sync/sessions", async (t) => {
  const { hub, tmpDir, port } = await createTestHub(t, { hostName: "studio-pc" });

  // Mint with owner bearer token from https://kali.best (no ambient credentials echoed).
  const mint = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-code",
    headers: { Authorization: `Bearer ${hub.token}`, Origin: "https://kali.best" },
  });
  assert.equal(mint.statusCode, 200);
  assert.equal(mint.headers["access-control-allow-origin"], "https://kali.best");
  assert.equal(mint.headers["access-control-allow-credentials"], undefined);
  assert.equal(mint.json.ok, true);
  assert.equal(mint.json.v, 2);
  assert.equal(mint.json.ttlSeconds, 300);
  assert.match(mint.json.code, /^[0-9a-f]{32}$/);
  assert.equal(Array.isArray(mint.json.words), true);
  assert.equal(mint.json.words.length, 25);
  assert.equal(mint.json.phrase, mint.json.words.join(" "));
  assert.match(mint.json.uri, /^darkmatter:\/\/sync\?code=/);
  assert.match(mint.json.uri, /&hub=/);

  // Redeem once -> 200 + persistent enrolled bearer token + syncChainId.
  const redeem = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-redeem",
    headers: { Origin: "https://kali.best" },
    body: { code: mint.json.code, label: "phone-safari" },
  });
  assert.equal(redeem.statusCode, 200);
  assert.equal(redeem.headers["access-control-allow-origin"], "https://kali.best");
  assert.equal(redeem.json.ok, true);
  assert.equal(redeem.json.persistent, true);
  assert.equal(redeem.json.tokenType, "Bearer");
  assert.equal(redeem.json.syncChainId, mint.json.syncChainId);
  assert.match(redeem.json.token, /^[0-9a-f]{64}$/);
  assert.notEqual(redeem.json.token, hub.token);

  // Replay with the same code AND with its 25-word phrase must both fail closed with 401.
  const replayCode = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-redeem",
    body: { code: mint.json.code },
  });
  assert.equal(replayCode.statusCode, 401);

  const replayPhrase = await rawRequest({
    port,
    method: "POST",
    reqPath: "/v1/trust/qr-redeem",
    body: { phrase: mint.json.phrase },
  });
  assert.equal(replayPhrase.statusCode, 401);

  // Enrolled bearer token gives zero-nag repeated 200 access on both session endpoints.
  for (let i = 0; i < 3; i += 1) {
    const r1 = await rawRequest({
      port,
      reqPath: "/v1/sync/sessions",
      headers: { Authorization: `Bearer ${redeem.json.token}`, Origin: "https://kali.best" },
    });
    assert.equal(r1.statusCode, 200);
    assert.equal(r1.headers["access-control-allow-origin"], "https://kali.best");
    assert.equal(r1.json.ok, true);
    assert.equal(r1.json.syncChainId, mint.json.syncChainId);
    assert.equal(r1.json.sessions.length, 1);
    const s = r1.json.sessions[0];
    assert.equal(s.kind, "antigravity");
    assert.equal(s.name, "studio-pc");
    assert.equal(s.host, "studio-pc");
    assert.equal(s.pid, process.pid);
    assert.equal(typeof s.version, "string");
    assert.deepEqual(s.capabilities, [...DARKMATTER_SYNC_CAPABILITIES]);
    assert.equal(s.syncChainId, mint.json.syncChainId);
    assert.equal(s.qrReady, true);
    assert.equal(typeof s.ts, "number");

    const r2 = await rawRequest({
      port,
      reqPath: "/api/sync/sessions",
      headers: { Authorization: `Bearer ${redeem.json.token}` },
    });
    assert.equal(r2.statusCode, 200);
    assert.equal(r2.json.sessions[0].kind, "antigravity");
  }

  // Raw enrolled token must never be persisted to disk (only its SHA-256 hash).
  const stateFile = path.join(tmpDir, "darkmatter-sync-chain.json");
  assert.equal(fs.existsSync(stateFile), true);
  const rawDisk = fs.readFileSync(stateFile, "utf8");
  assert.equal(rawDisk.includes(redeem.json.token), false);

  // New hub instance loading the same stateDir accepts the enrolled token immediately (zero-nag restart).
  const restarted = await createTestHubWithStateDir(t, tmpDir);
  const afterRestart = await rawRequest({
    port: restarted.port,
    reqPath: "/v1/sync/sessions",
    headers: { Authorization: `Bearer ${redeem.json.token}` },
  });
  assert.equal(afterRestart.statusCode, 200);
  assert.equal(afterRestart.json.syncChainId, mint.json.syncChainId);

  // Hub master token must remain distinct and still work on /v1/sync/sessions,
  // while enrolled token must NOT unlock /account/bundle.
  const hubAuthSessions = await rawRequest({
    port,
    reqPath: "/v1/sync/sessions",
    headers: { Authorization: `Bearer ${hub.token}` },
  });
  assert.equal(hubAuthSessions.statusCode, 200);

  const enrolledAccount = await rawRequest({
    port,
    reqPath: "/account/bundle",
    headers: { Authorization: `Bearer ${redeem.json.token}` },
  });
  assert.equal(enrolledAccount.statusCode, 401);
});

async function createTestHubWithStateDir(t, stateDir) {
  const hub = new RemoteSyncHubServer({
    stateDir,
    storagePath: path.join(stateDir, "app_storage.json"),
    hostName: "studio-pc-restarted",
    darkmatterDaemonPort: 0,
    enableDarkmatterDaemonProbe: false,
  });
  hub.token = "new-master-token";
  const srv = await startHttpServer((req, res) => {
    void hub.handleRequest(req, res);
  });
  t.after(srv.close);
  return { hub, port: srv.port };
}

test("25-word Sync Chain phrase redeems on /v1/trust/qr-redeem and expires cleanly", async (t) => {
  const { hub, port } = await createTestHub(t);

  const mint = await rawRequest({
    port,
    method: "POST",
    reqPath: "/v1/sync/qr-code",
    headers: { Authorization: `Bearer ${hub.token}` },
  });
  assert.equal(mint.statusCode, 200);
  assert.equal(normalizeSyncPhrase(mint.json.words), mint.json.phrase);

  const upperSpaced = "  " + mint.json.words.map((w) => w.toUpperCase()).join("   ") + "  ";
  const redeem = await rawRequest({
    port,
    method: "POST",
    reqPath: "/v1/trust/qr-redeem",
    body: { phrase: upperSpaced },
  });
  assert.equal(redeem.statusCode, 200);
  assert.equal(redeem.json.ok, true);

  // Single-use burn prevents redeeming via code after phrase was redeemed.
  const replay = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-redeem",
    body: { code: mint.json.code },
  });
  assert.equal(replay.statusCode, 401);

  // Expired pending entry must fail closed.
  const mint2 = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-code",
    headers: { Authorization: `Bearer ${hub.token}` },
  });
  for (const entry of hub.pendingQrCodes.values()) {
    entry.expiresAt = Date.now() - 1;
  }
  const expired = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-redeem",
    body: { code: mint2.json.code },
  });
  assert.equal(expired.statusCode, 401);
});

test("merges reachable local darkmatter-daemon session using ephemeral loopback server", async (t) => {
  const daemon = await startHttpServer((req, res) => {
    if (req.url === "/v1/sync/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          service: "darkmatter-daemon",
          id: "dm-ephemeral-1",
          version: "0.2.0",
          capabilities: ["sync", "qr", "relay"],
          secret: "must-not-leak",
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  t.after(daemon.close);

  const { hub, port } = await createTestHub(t, {
    darkmatterDaemonPort: daemon.port,
    enableDarkmatterDaemonProbe: true,
  });

  const res = await rawRequest({
    port,
    reqPath: "/v1/sync/sessions",
    headers: { Authorization: `Bearer ${hub.token}` },
  });
  assert.equal(res.statusCode, 200);
  assert.equal(res.json.sessions.length, 2);
  assert.equal(res.json.sessions[0].kind, "antigravity");
  assert.equal(res.json.sessions[1].kind, "darkmatter-daemon");
  assert.equal(res.json.sessions[1].id, "dm-ephemeral-1");
  assert.equal(res.json.sessions[1].port, daemon.port);
  assert.equal(res.text.includes("must-not-leak"), false);
});

test("backward compatibility of all existing remoteSyncHub.js exports and wordlist invariants", () => {
  const expectedExports = [
    "SYNC_STORAGE_PREFIXES",
    "SYNC_STORAGE_EXACT_KEYS",
    "SYNCABLE_PATCH_FILES",
    "DEBUG_ERROR_MAX_ENTRIES",
    "PENDING_VARIANT_MAX_AGE_MS",
    "isSyncedStorageKey",
    "mergeThreadVariantMaps",
    "filterIncomingPendingVariant",
    "sanitizeIncomingPersonaMod",
    "isValidSyncPatchFilename",
    "resolveDefaultPatchDir",
    "buildPatchManifest",
    "readSyncPatchFile",
    "syncPatchDirFromRemote",
    "mergeDebugErrors",
    "resolveAppStoragePath",
    "resolveStateDir",
    "RemoteSyncHubServer",
    "socks5Connect",
    "discoverRemoteHub",
    "buildSshDiscoveryArgs",
    "resolveSshControlPath",
    "resolveRemoteHubCachePath",
    "RemoteSyncClient",
    "deepEqual",
  ];
  for (const name of expectedExports) {
    assert.ok(name in remoteSyncHub, `Missing existing export: ${name}`);
  }
  assert.equal(SYNC_WORDLIST.length, 256);
  assert.equal(new Set(SYNC_WORDLIST).size, 256);
  assert.equal(
    SYNC_WORDLIST.every((w) => /^[a-z]+$/.test(w)),
    true
  );
});

test("security regression: GET qr-code returns 405 with Allow: POST and does not mint", async (t) => {
  const { hub, port } = await createTestHub(t);

  for (const reqPath of ["/api/sync/qr-code", "/v1/sync/qr-code"]) {
    const authedGet = await rawRequest({
      port,
      method: "GET",
      reqPath,
      headers: { Authorization: `Bearer ${hub.token}`, "X-CSG-CSRF": "1" },
    });
    assert.equal(authedGet.statusCode, 405, `Authenticated GET ${reqPath} must be 405`);
    assert.equal(authedGet.headers.allow, "POST");
    assert.equal(hub.pendingQrCodes.size, 0);
  }
});

test("security regression: blocks cross-origin loopback and untrusted preview QR mint bypass", async (t) => {
  const { hub, port } = await createTestHub(t);

  const untrustedOrigins = [
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "https://preview-abc123.darkmatter-8v9.pages.dev",
    "https://a.b.darkmatter-8v9.pages.dev",
    "https://evil.example",
  ];
  for (const reqPath of ["/api/sync/qr-code", "/v1/sync/qr-code"]) {
    for (const origin of untrustedOrigins) {
      const preflight = await rawRequest({
        port,
        method: "OPTIONS",
        reqPath,
        headers: {
          Origin: origin,
          "Access-Control-Request-Method": "POST",
          "Access-Control-Request-Headers": "Content-Type, X-CSG-CSRF",
        },
      });
      assert.equal(preflight.statusCode, 403, `OPTIONS ${reqPath} from ${origin} must be 403`);
      assert.equal(preflight.headers["access-control-allow-origin"], undefined);
      assert.equal(preflight.headers["access-control-allow-credentials"], undefined);

      const post = await rawRequest({
        port,
        method: "POST",
        reqPath,
        headers: { Origin: origin, "X-CSG-CSRF": "1" },
      });
      assert.equal(post.statusCode, 403, `POST ${reqPath} from ${origin} with CSRF must be 403`);
      assert.equal(post.headers["access-control-allow-origin"], undefined);
      assert.equal(post.headers["access-control-allow-credentials"], undefined);
    }

    // Remote kali.best cannot mint without owner bearer token (even with X-CSG-CSRF: 1).
    const kaliNoAuth = await rawRequest({
      port,
      method: "POST",
      reqPath,
      headers: { Origin: "https://kali.best", "X-CSG-CSRF": "1" },
    });
    assert.equal(kaliNoAuth.statusCode, 403);
    assert.equal(kaliNoAuth.headers["access-control-allow-origin"], undefined);
    assert.equal(kaliNoAuth.headers["access-control-allow-credentials"], undefined);

    // Sec-Fetch-Site: cross-site and untrusted Referer are blocked without owner bearer.
    const crossSite = await rawRequest({
      port,
      method: "POST",
      reqPath,
      headers: { "Sec-Fetch-Site": "cross-site", "X-CSG-CSRF": "1" },
    });
    assert.equal(crossSite.statusCode, 403);

    const badReferer = await rawRequest({
      port,
      method: "POST",
      reqPath,
      headers: { Referer: "http://localhost:9999/attack", "X-CSG-CSRF": "1" },
    });
    assert.equal(badReferer.statusCode, 403);
  }
  assert.equal(hub.pendingQrCodes.size, 0);

  // Exact same-origin loopback UI match + X-CSG-CSRF: 1 succeeds without ACAO credentials.
  const sameOrigin = `http://127.0.0.1:${port}`;
  const sameOriginMint = await rawRequest({
    port,
    method: "POST",
    reqPath: "/api/sync/qr-code",
    headers: {
      Host: `127.0.0.1:${port}`,
      Origin: sameOrigin,
      "X-CSG-CSRF": "1",
    },
  });
  assert.equal(sameOriginMint.statusCode, 200);
  assert.equal(sameOriginMint.headers["access-control-allow-origin"], sameOrigin);
  assert.equal(sameOriginMint.headers["access-control-allow-credentials"], undefined);

  // Pinned allowedUiOrigins permits only that exact origin (not sibling ports).
  const pinned = await createTestHub(t, { allowedUiOrigins: ["http://127.0.0.1:4173"] });
  const pinnedOk = await rawRequest({
    port: pinned.port,
    method: "POST",
    reqPath: "/api/sync/qr-code",
    headers: { Origin: "http://127.0.0.1:4173", "X-CSG-CSRF": "1" },
  });
  assert.equal(pinnedOk.statusCode, 200);
  assert.equal(pinnedOk.headers["access-control-allow-origin"], "http://127.0.0.1:4173");
  assert.equal(pinnedOk.headers["access-control-allow-credentials"], undefined);

  const pinnedSibling = await rawRequest({
    port: pinned.port,
    method: "POST",
    reqPath: "/api/sync/qr-code",
    headers: { Origin: "http://127.0.0.1:4174", "X-CSG-CSRF": "1" },
  });
  assert.equal(pinnedSibling.statusCode, 403);
  assert.equal(pinnedSibling.headers["access-control-allow-origin"], undefined);
  assert.equal(pinnedSibling.headers["access-control-allow-credentials"], undefined);

  // Enrolled bearer token still gets zero-nag 200 on both session endpoints.
  const redeem = await rawRequest({
    port: pinned.port,
    method: "POST",
    reqPath: "/api/sync/qr-redeem",
    body: { code: pinnedOk.json.code, label: "regression-device" },
  });
  assert.equal(redeem.statusCode, 200);
  for (const reqPath of ["/v1/sync/sessions", "/api/sync/sessions"]) {
    const sess = await rawRequest({
      port: pinned.port,
      reqPath,
      headers: { Authorization: `Bearer ${redeem.json.token}` },
    });
    assert.equal(sess.statusCode, 200);
    assert.equal(sess.json.ok, true);
  }
});

test("security regression: qr-redeem enforces 4096-byte body cap", async (t) => {
  const { port } = await createTestHub(t);
  const oversized = JSON.stringify({ code: "a".repeat(4100) });
  assert.ok(Buffer.byteLength(oversized, "utf8") > 4096);

  for (const reqPath of ["/api/sync/qr-redeem", "/v1/trust/qr-redeem"]) {
    const res = await rawRequest({
      port,
      method: "POST",
      reqPath,
      body: oversized,
    });
    assert.equal(res.statusCode, 413, `${reqPath} must reject >4096-byte payload with 413`);
  }
});

test("security regression: daemon metadata strings are capped at 128 chars", async (t) => {
  const longStr = "x".repeat(300);
  const daemon = await startHttpServer((req, res) => {
    if (req.url === "/v1/sync/health") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(
        JSON.stringify({
          ok: true,
          service: longStr,
          id: longStr,
          host: longStr,
          version: longStr,
          capabilities: ["sync", "c".repeat(60)],
        })
      );
      return;
    }
    res.writeHead(404);
    res.end();
  });
  t.after(daemon.close);

  const { hub, port } = await createTestHub(t, {
    darkmatterDaemonPort: daemon.port,
    enableDarkmatterDaemonProbe: true,
  });
  const res = await rawRequest({
    port,
    reqPath: "/v1/sync/sessions",
    headers: { Authorization: `Bearer ${hub.token}` },
  });
  assert.equal(res.statusCode, 200);
  const ds = res.json.sessions[1];
  assert.equal(ds.kind, "darkmatter-daemon");
  assert.equal(ds.id.length, 128);
  assert.equal(ds.name.length, 128);
  assert.equal(ds.host.length, 128);
  assert.equal(ds.version.length, 128);
  assert.deepEqual(ds.capabilities, ["sync"]);

  // Also verify injected probeFn output is sanitized identically.
  const injected = await createTestHub(t, {
    enableDarkmatterDaemonProbe: true,
    darkmatterDaemonProbeFn: async () => [
      { id: longStr, kind: longStr, name: longStr, host: longStr, version: longStr, port: 29415 },
    ],
  });
  const res2 = await rawRequest({
    port: injected.port,
    reqPath: "/api/sync/sessions",
    headers: { Authorization: `Bearer ${injected.hub.token}` },
  });
  assert.equal(res2.statusCode, 200);
  const ds2 = res2.json.sessions[1];
  assert.equal(ds2.id.length, 128);
  assert.equal(ds2.kind.length, 128);
  assert.equal(ds2.name.length, 128);
  assert.equal(ds2.host.length, 128);
  assert.equal(ds2.version.length, 128);
});

test("hygiene: module.exports has no duplicate keys", () => {
  const src = fs.readFileSync(
    path.resolve(path.dirname(new URL(import.meta.url).pathname), "../patches/antigravity/remoteSyncHub.js"),
    "utf8"
  );
  const match = /module\.exports\s*=\s*\{([\s\S]*?)\};/.exec(src);
  assert.ok(match, "module.exports block must exist");
  const keys = match[1]
    .split("\n")
    .map((line) => line.replace(/\/\/.*$/, "").trim().replace(/,$/, ""))
    .filter(Boolean);
  assert.equal(new Set(keys).size, keys.length, `Duplicate module.exports keys found: ${keys.join(", ")}`);
  assert.equal(keys.filter((k) => k === "isSyncedStorageKey").length, 1);
});
