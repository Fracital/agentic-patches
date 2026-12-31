"use strict";

/**
 * The Antigravity host server.
 *
 * One long running service on devbox that:
 *
 *   - serves the current Antigravity web frontend, with the agentic patches
 *     injected, so a browser gets the same UI the IDE gets;
 *   - proxies the frontend's API calls to the language server, same origin, so
 *     the browser needs no CORS relaxation;
 *   - exposes the agentic patches' remote MCP server on /mcp, so chatgpt.com
 *     or any other MCP client can drive the host;
 *   - answers a health check at /health;
 *   - keeps itself updated, so the frontend it serves is the latest one.
 *
 * Trust is holyWisp's job. The host asks the registry who is calling and asks
 * the edge RBAC plane what the caller may do. See trust.js.
 *
 * The server binds to loopback by default. A reverse proxy in front of it does
 * TLS and the public name.
 */

const http = require("node:http");
const fs = require("node:fs");
const path = require("node:path");
const https = require("node:https");
const { URL } = require("node:url");

const {
  ensureDir,
  ensureHostToken,
  findDaemonHandshake,
  hostStateDir,
  mintBootstrapToken,
  readHostToken,
  tokenEquals,
} = require("./paths");
const {
  buildIndexHtml,
  patchRev,
  readPatchAsset,
  PATCH_LOADER,
  PATCH_REV_PATH,
  PATCH_SCRIPT_PATH,
  PATCH_STYLE_PATH,
} = require("./frontend");
const { evaluateTrust, listDevices, loadTrustConfig } = require("./trust");
const { checkForUpdate, loadUpdaterState, startUpdateLoop } = require("./updater");

const DEFAULT_PORT = 8781;
const DEFAULT_HOST = "127.0.0.1";
const MAX_BODY_BYTES = 4 * 1024 * 1024;

/** The path the frontend index lives on upstream. */
const INDEX_PATHS = new Set(["/", "/index.html"]);

/**
 * The cookie that marks the fragment redirect as done.
 *
 * The browser keeps the fragment in the address bar but never sends it with
 * a request. So after the redirect to #t=<token> the host cannot tell from
 * the next request whether the fragment is there. The cookie answers that:
 * the redirect sets it, the request that carries it is the one that gets the
 * page.
 */
const FRAGMENT_COOKIE = "agy_frag";

/** Paths the host serves itself rather than proxying. */
const HOST_PATHS = new Set([
  "/health",
  "/healthz",
  "/version",
  "/__agy/patches.js",
  "/__agy/patches.css",
  "/__agy/backgrounds.js",
  "/__agy/live.js",
  "/__agy/rev",
  "/__agy/devices",
  "/__agy/trust",
  PATCH_REV_PATH,
]);

function sendJson(res, status, body, headers) {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "content-length": Buffer.byteLength(text),
    "cache-control": "no-store",
    ...(headers || {}),
  });
  res.end(text);
}

function sendText(res, status, text, contentType, headers) {
  const buf = Buffer.from(text, "utf8");
  res.writeHead(status, {
    "content-type": contentType || "text/plain; charset=utf-8",
    "content-length": buf.length,
    ...(headers || {}),
  });
  res.end(buf);
}

function readRawBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error("body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

/** Pull a bearer token out of the request. */
function bearerFrom(req, url) {
  const auth = String(req.headers.authorization || "");
  if (auth.toLowerCase().startsWith("bearer ")) return auth.slice(7).trim();
  const headerToken = String(req.headers["x-agy-token"] || "").trim();
  if (headerToken) return headerToken;
  const queryToken = url?.searchParams?.get("token");
  return queryToken ? queryToken.trim() : "";
}

/**
 * The proxy to the language server.
 *
 * The language server speaks HTTP/1.1 with keep-alive. A request that carries
 * an Upgrade header is a WebSocket handshake, so it is passed through with the
 * upgrade handled by the server's own 'upgrade' event.
 */
function proxyToDaemon(req, res, daemon, options) {
  const headers = { ...req.headers };
  // The language server checks the Origin against its own address, so the
  // proxy rewrites Origin to the upstream one. The browser sees the host's
  // origin, the server sees a matching one.
  headers.host = `127.0.0.1:${daemon.port}`;
  headers.origin = `http://127.0.0.1:${daemon.port}`;
  headers["x-forwarded-host"] = String(req.headers.host || "");
  headers["x-forwarded-proto"] = "http";
  headers["x-forwarded-for"] = String(req.socket.remoteAddress || "");
  // Hop-by-hop headers must not be forwarded.
  for (const name of ["connection", "keep-alive", "proxy-authenticate", "proxy-authorization", "te", "trailer", "transfer-encoding", "upgrade"]) {
    delete headers[name];
  }

  // The proxy does not compress. If the browser says it accepts gzip, the
  // language server answers with a compressed body. Forwarding that body
  // while dropping the content-encoding header hands the browser compressed
  // bytes labelled as plain text, and every script fails to parse with
  // "Invalid or unexpected token". So the proxy asks for plain bytes.
  headers["accept-encoding"] = "identity";

  const upstream = http.request(
    {
      host: "127.0.0.1",
      port: daemon.port,
      method: req.method,
      path: req.url,
      headers,
    },
    (upstreamRes) => {
      const outHeaders = { ...upstreamRes.headers };
      delete outHeaders["content-length"];
      delete outHeaders["content-encoding"];
      delete outHeaders["transfer-encoding"];
      res.writeHead(upstreamRes.statusCode || 502, outHeaders);
      upstreamRes.pipe(res);
    }
  );
  upstream.on("error", (err) => {
    if (options?.onError) options.onError(err);
    if (res.headersSent) {
      res.destroy();
      return;
    }
    sendJson(res, 502, { error: "upstream_unreachable", detail: String(err?.message || err) });
  });
  req.pipe(upstream);
}

/**
 * Create the host server. It does not listen until start() is called.
 */
function createHostServer(options = {}) {
  const config = {
    host: options.host || DEFAULT_HOST,
    port: Number(options.port ?? DEFAULT_PORT),
    requireTrust: options.requireTrust !== false,
    manifestUrl: options.manifestUrl || "",
    installDir: options.installDir || "",
    updateCadenceMinutes: Number(options.updateCadenceMinutes || 360),
    updateOnStart: options.updateOnStart !== false,
    daemonPort: Number(options.daemonPort || 0),
    daemonCsrfToken: String(options.daemonCsrfToken || ""),
    remoteMcp: options.remoteMcp || null,
    logRequests: options.logRequests !== false,
  };

  let server = null;
  let boundPort = config.port;
  let startedAt = new Date().toISOString();
  let requestCount = 0;
  let updateLoop = null;
  let lastDaemon = null;
  let lastBootstrapToken = "";
  let lastBootstrapAt = 0;
  const sockets = new Set();

  function log(...args) {
    console.log(`[agy-host ${new Date().toISOString()}]`, ...args);
  }

  /**
   * The language server the host proxies to.
   *
   * By default it is the live one, found from the daemon handshake files. A
   * fixed port overrides that, which is what the tests use.
   */
  function daemon() {
    if (config.daemonPort) {
      return {
        port: config.daemonPort,
        csrfToken: config.daemonCsrfToken || "",
        pid: 0,
        lsVersion: "fixed",
      };
    }
    const found = findDaemonHandshake();
    if (found) lastDaemon = found;
    return lastDaemon;
  }

  /**
   * The bootstrap token for the frontend. It is short lived and single use:
   * the language server answers 401 when the same token is presented twice,
   * so it is minted fresh for every index request.
   */
  async function bootstrapToken() {
    const info = daemon();
    const token = await mintBootstrapToken(info);
    if (token) {
      lastBootstrapToken = token;
      lastBootstrapAt = Date.now();
    }
    return token;
  }

  /**
   * The trust check for a request. The host's own routes need a token; the
   * frontend routes need the registry identity.
   */
  async function checkTrust(req, url) {
    if (!config.requireTrust) return { trusted: true, reason: "trust checks disabled" };
    const token = bearerFrom(req, url);
    if (!token) {
      return { trusted: false, reason: "no bearer token" };
    }
    return evaluateTrust({ bearerToken: token, source: "http", ip: req.socket.remoteAddress || "" });
  }

  /**
   * The session token for the frontend.
   *
   * The language server mints a one-shot bootstrap token at POST /auth/mint
   * and exchanges it for a session token at POST /auth. The session token is
   * the daemon CSRF token, so it is what the frontend sends in the
   * x-codeium-csrf-token header on every Connect call.
   *
   * The host does the exchange server side and puts the result in
   * __APP_CONFIG__.csrfToken, which is what the IDE does.
   */
  async function sessionTokenFor(info) {
    if (!info) return "";
    const token = await bootstrapToken();
    if (!token) return "";
    try {
      const res = await fetch(`http://127.0.0.1:${info.port}/auth`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          host: `127.0.0.1:${info.port}`,
          origin: `http://127.0.0.1:${info.port}`,
        },
        body: JSON.stringify({ bootstrapToken: token }),
      });
      if (!res.ok) return "";
      const body = await res.json();
      return String(body?.sessionToken || "");
    } catch {
      return "";
    }
  }

  /**
   * Serve the frontend index with the patches injected.
   */
  async function serveIndex(req, res) {
    const info = daemon();
    if (!info) {
      sendJson(res, 503, {
        error: "language_server_not_found",
        detail: "no language server handshake file in the daemon dir",
      });
      return;
    }

    // The frontend reads the bootstrap token from the URL fragment, once, at
    // boot, inside eXe() in the bundle (offset 13902939 in the 2.43.0
    // frontend). It reads window.location.hash synchronously, so a script that
    // sets the hash later does not help: the app has already started.
    //
    // There is a second path. E6() in the same bundle (offset 13903364) reads
    // the CSRF token from window.__APP_CONFIG__.csrfToken when there is no
    // session token yet, and A6e() (offset 14537457) reads a csrfToken cookie.
    // The IDE path puts the daemon CSRF token in __APP_CONFIG__.csrfToken, and
    // that is what the host does too: it mints the bootstrap token, exchanges
    // it for the session token server side, and writes the session token into
    // __APP_CONFIG__.csrfToken. The browser then has a working CSRF token on
    // the first paint, with no fragment and no redirect.
    //
    // The fragment path still works, for the IDE and for anything that
    // navigates with #t= already in the URL.
    const url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    const sessionToken = await sessionTokenFor(info);
    if (!sessionToken) {
      sendJson(res, 503, {
        error: "session_token_unavailable",
        detail: "the language server refused to mint a session token",
      });
      return;
    }

    let upstreamHtml = "";
    try {
      const upstream = await fetch(`http://127.0.0.1:${info.port}/`, {
        headers: { host: `127.0.0.1:${info.port}`, origin: `http://127.0.0.1:${info.port}` },
      });
      if (!upstream.ok) throw new Error(`upstream returned ${upstream.status}`);
      upstreamHtml = await upstream.text();
    } catch (err) {
      sendJson(res, 502, { error: "frontend_unreachable", detail: String(err?.message || err) });
      return;
    }
    const html = buildIndexHtml(upstreamHtml, {
      rev: patchRev(),
      csrfToken: sessionToken,
    });
    sendText(res, 200, html, "text/html; charset=utf-8", {
      "cache-control": "no-store",
    });
  }

  /**
   * The patch assets, served from the runtime patch dir.
   */
  function servePatchAsset(res, name) {
    const asset = readPatchAsset(name);
    if (!asset.text) {
      sendJson(res, 404, { error: "patch_not_found", name });
      return;
    }
    const type = name.endsWith(".css") ? "text/css; charset=utf-8" : "text/javascript; charset=utf-8";
    sendText(res, 200, asset.text, type, { "cache-control": "no-store" });
  }

  async function handleRequest(req, res) {
    requestCount += 1;
    let url;
    try {
      url = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`);
    } catch {
      sendJson(res, 400, { error: "bad_request" });
      return;
    }
    const pathname = url.pathname;
    const method = (req.method || "GET").toUpperCase();

    // The MCP server has its own auth and its own routes. It is mounted under
    // /mcp so it shares the host's port.
    if (pathname === "/mcp" || pathname.startsWith("/mcp/")) {
      if (config.remoteMcp && typeof config.remoteMcp.handleHttpRequest === "function") {
        await config.remoteMcp.handleHttpRequest(req, res);
        return;
      }
      sendJson(res, 503, { error: "remote_mcp_not_configured" });
      return;
    }

    if (method === "GET" && (pathname === "/health" || pathname === "/healthz")) {
      const info = daemon();
      sendJson(res, 200, {
        ok: true,
        service: "agy-host",
        startedAt,
        uptimeSecs: Math.round((Date.now() - Date.parse(startedAt)) / 1000),
        requests: requestCount,
        port: boundPort,
        languageServer: info
          ? { port: info.port, version: info.lsVersion, pid: info.pid }
          : null,
        patches: { rev: patchRev() },
        updater: loadUpdaterState(),
        trust: {
          registry: loadTrustConfig().registry,
          edgeHost: loadTrustConfig().edgeHost,
          requireRbac: loadTrustConfig().requireRbac,
          devices: listDevices().length,
        },
      });
      return;
    }

    if (method === "GET" && pathname === "/version") {
      const state = loadUpdaterState();
      sendJson(res, 200, {
        service: "agy-host",
        appVersion: state.lastVersion || "",
        patchRev: patchRev(),
      });
      return;
    }

    if (method === "GET" && pathname === PATCH_SCRIPT_PATH) {
      sendText(res, 200, PATCH_LOADER, "text/javascript; charset=utf-8", {
        "cache-control": "no-store",
      });
      return;
    }

    if (method === "GET" && pathname === PATCH_STYLE_PATH) {
      servePatchAsset(res, "live.css");
      return;
    }

    if (method === "GET" && (pathname === "/__agy/backgrounds.js" || pathname === "/__agy/live.js")) {
      const name = pathname.endsWith("backgrounds.js") ? "backgrounds.js" : "live.js";
      servePatchAsset(res, name);
      return;
    }

    if (method === "GET" && pathname === PATCH_REV_PATH) {
      sendText(res, 200, patchRev(), "text/plain; charset=utf-8", {
        "cache-control": "no-store",
      });
      return;
    }

    if (method === "GET" && pathname === "/__agy/devices") {
      const trust = await checkTrust(req, url);
      if (!trust.trusted) {
        sendJson(res, 401, { error: "not_trusted", reason: trust.reason });
        return;
      }
      sendJson(res, 200, { devices: listDevices() });
      return;
    }

    if (method === "GET" && pathname === "/__agy/trust") {
      const trust = await checkTrust(req, url);
      sendJson(res, trust.trusted ? 200 : 401, {
        trusted: trust.trusted,
        reason: trust.reason,
        user: trust.user,
        device: trust.device,
        username: trust.username,
        rbac: trust.rbac,
      });
      return;
    }

    // The frontend. It needs the registry identity of the caller.
    if (method === "GET" && INDEX_PATHS.has(pathname)) {
      const trust = await checkTrust(req, url);
      if (!trust.trusted) {
        sendJson(res, 401, {
          error: "not_trusted",
          reason: trust.reason,
          hint: "send the device's registry token as Authorization: Bearer <token>",
        });
        return;
      }
      await serveIndex(req, res);
      return;
    }

    // Everything else goes to the language server.
    const info = daemon();
    if (!info) {
      sendJson(res, 503, { error: "language_server_not_found" });
      return;
    }
    proxyToDaemon(req, res, info);
  }

  function handleUpgrade(req, socket, head) {
    const info = daemon();
    if (!info) {
      socket.end("HTTP/1.1 503 Service Unavailable\r\n\r\n");
      return;
    }
    const headers = { ...req.headers };
    headers.host = `127.0.0.1:${info.port}`;
    headers.origin = `http://127.0.0.1:${info.port}`;
    const upstream = http.request({
      host: "127.0.0.1",
      port: info.port,
      method: req.method,
      path: req.url,
      headers,
    });
    upstream.on("upgrade", (upstreamRes, upstreamSocket, upstreamHead) => {
      socket.write(
        `HTTP/1.1 ${upstreamRes.statusCode} ${upstreamRes.statusMessage}\r\n` +
          Object.entries(upstreamRes.headers)
            .map(([k, v]) => `${k}: ${Array.isArray(v) ? v.join(", ") : v}`)
            .join("\r\n") +
          "\r\n\r\n"
      );
      if (upstreamHead && upstreamHead.length) socket.write(upstreamHead);
      upstreamSocket.pipe(socket);
      socket.pipe(upstreamSocket);
      socket.on("error", () => upstreamSocket.destroy());
      upstreamSocket.on("error", () => socket.destroy());
    });
    upstream.on("error", () => socket.destroy());
    if (head && head.length) upstream.write(head);
    upstream.end();
  }

  async function start() {
    if (server) return { ok: true, port: boundPort };
    ensureDir(hostStateDir(), 0o700);
    ensureHostToken();
    server = http.createServer((req, res) => {
      handleRequest(req, res).catch((err) => {
        if (!res.headersSent) {
          sendJson(res, 500, { error: "internal_error", detail: String(err?.message || err) });
        } else {
          res.destroy();
        }
      });
    });
    server.on("upgrade", handleUpgrade);
    server.on("clientError", (err, socket) => {
      if (socket.writable) socket.end("HTTP/1.1 400 Bad Request\r\n\r\n");
    });
    // Keep track of the open sockets so stop() does not wait on the keep-alive
    // connections a browser or the fetch pool holds open.
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise((resolve, reject) => {
      server.once("error", reject);
      server.listen(config.port, config.host, () => {
        server.removeListener("error", reject);
        resolve();
      });
    });
    boundPort = server.address()?.port || config.port;
    startedAt = new Date().toISOString();
    log(`listening on http://${config.host}:${boundPort}`);
    const info = daemon();
    log(
      info
        ? `language server on port ${info.port} (version ${info.lsVersion})`
        : "no language server handshake found yet"
    );

    if (config.updateOnStart && config.manifestUrl) {
      updateLoop = startUpdateLoop({
        manifestUrl: config.manifestUrl,
        installDir: config.installDir,
        cadenceMinutes: config.updateCadenceMinutes,
        onResult: (result) => {
          if (result?.updated) {
            log(`updated to ${result.to}, previous kept at ${result.previousKeptAt}`);
          } else if (result?.error) {
            log(`update failed: ${result.error}`);
          }
        },
      });
      log(`self update check every ${config.updateCadenceMinutes} minutes`);
    }
    return { ok: true, port: boundPort };
  }

  async function stop() {
    if (updateLoop) updateLoop.stop();
    updateLoop = null;
    if (!server) return { ok: true };
    const srv = server;
    server = null;
    // The keep-alive connections are still open, so close() alone waits for
    // them and never calls back. Cut them first.
    for (const socket of sockets) socket.destroy();
    sockets.clear();
    if (typeof srv.closeAllConnections === "function") srv.closeAllConnections();
    await new Promise((resolve) => srv.close(() => resolve()));
    return { ok: true };
  }

  return {
    config,
    getState() {
      const info = daemon();
      return {
        ok: true,
        service: "agy-host",
        host: config.host,
        port: boundPort,
        startedAt,
        requests: requestCount,
        languageServer: info ? { port: info.port, version: info.lsVersion } : null,
        patches: { rev: patchRev() },
        updater: loadUpdaterState(),
      };
    },
    start,
    stop,
    handleRequest,
  };
}

module.exports = {
  DEFAULT_HOST,
  DEFAULT_PORT,
  createHostServer,
};
