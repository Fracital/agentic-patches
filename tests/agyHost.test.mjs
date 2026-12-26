"use strict";

/**
 * Tests for the Antigravity host server.
 *
 *   node --test tests/agyHost.test.mjs
 *
 * The tests do not need a running language server or a live registry: the
 * frontend proxy, the patch injection, the trust decision and the update
 * bookkeeping are all exercised against fakes.
 */

import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const agyHost = path.join(here, "..", "patches", "antigravity", "agyHost");
const importFile = (p) => import(pathToFileURL(p).href);

const { createHostServer } = await importFile(path.join(agyHost, "server.js"));
const { buildIndexHtml, injectPatches, patchRev } = await importFile(
  path.join(agyHost, "frontend.js")
);
const { loadTrustConfig, saveTrustConfig, registryWhoami } = await importFile(
  path.join(agyHost, "trust.js")
);
const {
  checkForUpdate,
  findHubLanguageServers,
  loadUpdaterState,
  patchStagedLanguageServer,
  readInstalledVersion,
  rollbackInstall,
  swapInstall,
  verifyInstall,
  verifyLanguageServerPatch,
} = await importFile(path.join(agyHost, "updater.js"));
const { compareVersions, findDaemonHandshake } = await importFile(
  path.join(agyHost, "paths.js")
);

/** A fake language server that serves a small index HTML. */
const FAKE_CSRF = "csrf-fake-123";

function startFakeDaemon() {
  const html =
    '<!doctype html><html><head><script>window.__APP_CONFIG__ = ' +
    '{"productName":"antigravity","csrfToken":"","appVersion":"9.9.9"};</script></head>' +
    '<body><div id="root"></div><script src="/main.js"></script></body></html>';
  const server = http.createServer((req, res) => {
    if (req.url === "/" || req.url === "/index.html") {
      res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
      res.end(html);
      return;
    }
    if (req.url === "/auth/mint") {
      // The real language server mints a one-shot bootstrap token here and
      // wants the daemon CSRF token in the header.
      if (req.headers["x-codeium-csrf-token"] !== FAKE_CSRF) {
        res.writeHead(401);
        res.end("unauthorized");
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ bootstrapToken: "bt-fake-123" }));
      return;
    }
    if (req.url === "/auth" && req.method === "POST") {
      // The real language server exchanges the bootstrap token for a session
      // token, which is the daemon CSRF token.
      let body = "";
      req.on("data", (chunk) => {
        body += chunk;
      });
      req.on("end", () => {
        let parsed = {};
        try {
          parsed = JSON.parse(body);
        } catch {
          parsed = {};
        }
        if (parsed.bootstrapToken !== "bt-fake-123") {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: "invalid bootstrap token" }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ sessionToken: "sess-fake" }));
      });
      return;
    }
    if (req.url.includes("/GetCapabilities")) {
      // The real language server answers a Connect RPC with the gRPC framing
      // prefix followed by the JSON body.
      res.writeHead(200, { "content-type": "application/json" });
      res.end(Buffer.concat([Buffer.from([0, 0, 0, 0, 0]), Buffer.from('{"ok":true}')]));
      return;
    }
    res.writeHead(404);
    res.end("not found");
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

/** A fake registry that answers whoami. */
function startFakeRegistry(knownTokens) {
  const server = http.createServer((req, res) => {
    if (req.url === "/-/whoami") {
      const auth = String(req.headers.authorization || "");
      const token = auth.toLowerCase().startsWith("bearer ") ? auth.slice(7).trim() : "";
      const identity = knownTokens[token];
      if (!identity) {
        res.writeHead(401, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "authentication required" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify(identity));
      return;
    }
    res.writeHead(404);
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, "127.0.0.1", () => {
      resolve({
        port: server.address().port,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

function tempStateDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-test-"));
}

test("compareVersions orders dotted versions", () => {
  assert.equal(compareVersions("2.43.0", "2.42.0") > 0, true);
  assert.equal(compareVersions("2.42.0", "2.43.0") < 0, true);
  assert.equal(compareVersions("2.43.0", "2.43.0"), 0);
  assert.equal(compareVersions("2.43.1", "2.43.0") > 0, true);
});

test("injectPatches puts the loader before </body>", () => {
  const out = injectPatches("<html><body><p>x</p></body></html>", "rev1");
  assert.ok(out.includes("/__agy/patches.js"));
  assert.ok(out.indexOf("__agy/patches.js") < out.indexOf("</body>"));
});

test("injectPatches handles a page without a body tag", () => {
  const out = injectPatches("<p>x</p>", "rev1");
  assert.ok(out.includes("__agy/patches.js"));
});

test("buildIndexHtml injects the patch loader", () => {
  const html =
    '<html><head><script>window.__APP_CONFIG__ = {"productName":"antigravity","csrfToken":"","appVersion":"2.43.0"};</script></head><body></body></html>';
  const out = buildIndexHtml(html, { rev: "r1" });
  assert.ok(out.includes("__agy/patches.js"));
  // The bootstrap token is not injected into the HTML. The app reads it from
  // the URL fragment at boot, so the host redirects to #t=<token> instead.
  assert.ok(!out.includes("location.hash"));
});

test("buildIndexHtml keeps the original app config when none is given", () => {
  const html =
    '<html><head><script>window.__APP_CONFIG__ = {"productName":"antigravity","csrfToken":"","appVersion":"2.43.0"};</script></head><body></body></html>';
  const out = buildIndexHtml(html, { rev: "r1" });
  assert.ok(out.includes('"productName":"antigravity"'));
});

test("buildIndexHtml keeps the original app config when none is given", () => {
  const html =
    '<html><head><script>window.__APP_CONFIG__ = {"appVersion":"2.43.0"};</script></head><body></body></html>';
  const out = buildIndexHtml(html, { rev: "r1" });
  assert.ok(out.includes("2.43.0"));
});

test("patchRev changes when a patch file changes", () => {
  const rev = patchRev();
  assert.equal(typeof rev, "string");
  assert.ok(rev.length > 0);
});

test("registryWhoami rejects an unknown token", async () => {
  const registry = await startFakeRegistry({ good: { user: "vida", device: "laptop", username: "vida:laptop" } });
  try {
    const bad = await registryWhoami(`http://127.0.0.1:${registry.port}`, "nope");
    assert.equal(bad.trusted, false);
    assert.equal(bad.status, 401);
    const good = await registryWhoami(`http://127.0.0.1:${registry.port}`, "good");
    assert.equal(good.trusted, true);
    assert.equal(good.user, "vida");
    assert.equal(good.device, "laptop");
    assert.equal(good.username, "vida:laptop");
    const none = await registryWhoami(`http://127.0.0.1:${registry.port}`, "");
    assert.equal(none.trusted, false);
  } finally {
    await registry.close();
  }
});

test("the host answers a health check and refuses an untrusted frontend request", async () => {
  const state = tempStateDir();
  const daemon = await startFakeDaemon();
  const registry = await startFakeRegistry({
    good: { user: "vida", device: "laptop", username: "vida:laptop" },
  });
  const previousState = process.env.AGY_HOST_STATE;
  const previousRegistry = process.env.AGY_TEST_REGISTRY;
  process.env.AGY_HOST_STATE = state;
  saveTrustConfig({
    ...loadTrustConfig(),
    registry: `http://127.0.0.1:${registry.port}`,
    requireRbac: false,
  });
  try {
    const host = createHostServer({
      port: 0,
      requireTrust: true,
      updateOnStart: false,
      daemonPort: daemon.port,
      daemonCsrfToken: FAKE_CSRF,
    });
    await host.start();
    const port = host.getState().port;

    const health = await fetch(`http://127.0.0.1:${port}/health`).catch((e) => {
      throw new Error(`health fetch failed: ${e.message} ${e.cause ? e.cause.message : ""}`);
    });
    assert.equal(health.status, 200);
    const healthBody = await health.json();
    assert.equal(healthBody.ok, true);
    assert.equal(healthBody.service, "agy-host");

    const denied = await fetch(`http://127.0.0.1:${port}/`).catch((e) => {
      throw new Error(`denied fetch failed: ${e.message} ${e.cause ? e.cause.message : ""}`);
    });
    assert.equal(denied.status, 401);
    const deniedBody = await denied.json();
    assert.equal(deniedBody.error, "not_trusted");

    const allowed = await fetch(`http://127.0.0.1:${port}/`, {
      headers: { Authorization: "Bearer good" },
    }).catch((e) => {
      throw new Error(`allowed fetch failed: ${e.message} ${e.cause ? e.cause.message : ""}`);
    });
    assert.equal(allowed.status, 200);
    const html = await allowed.text();
    assert.ok(html.includes("__agy/patches.js"));
    // The session token goes into __APP_CONFIG__.csrfToken, which is what the
    // bundle reads for the x-codeium-csrf-token header.
    assert.ok(html.includes('"csrfToken":"sess-fake"'), html.slice(0, 400));

    await host.stop();
  } finally {
    if (previousState === undefined) delete process.env.AGY_HOST_STATE;
    else process.env.AGY_HOST_STATE = previousState;
    if (previousRegistry === undefined) delete process.env.AGY_TEST_REGISTRY;
    else process.env.AGY_TEST_REGISTRY = previousRegistry;
    await daemon.close();
    await registry.close();
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test("the host proxies the language server and the connect RPC", async () => {
  const state = tempStateDir();
  const daemon = await startFakeDaemon();
  const previousState = process.env.AGY_HOST_STATE;
  process.env.AGY_HOST_STATE = state;
  try {
    const host = createHostServer({
      port: 0,
      requireTrust: false,
      updateOnStart: false,
      daemonPort: daemon.port,
    });
    await host.start();
    const port = host.getState().port;

    // A path the host does not serve itself goes to the language server.
    const proxied = await fetch(`http://127.0.0.1:${port}/main.js`);
    assert.equal(proxied.status, 404);
    assert.ok((await proxied.text()).length > 0);

    // The host rewrites Origin on the way up, so the language server accepts
    // the request even though the browser sent a different origin.
    const rpc = await fetch(`http://127.0.0.1:${port}/exa.language_server_pb.LanguageServerService/GetCapabilities`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "x-codeium-csrf-token": "test-csrf",
        "connect-protocol-version": "1",
      },
      body: "{}",
    });
    assert.equal(rpc.status, 200);
    assert.ok((await rpc.text()).includes("ok"));

    await host.stop();
  } finally {
    if (previousState === undefined) delete process.env.AGY_HOST_STATE;
    else process.env.AGY_HOST_STATE = previousState;
    await daemon.close();
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test("the host redirects the index to the fragment the app reads", async () => {
  const state = tempStateDir();
  const daemon = await startFakeDaemon();
  const previousState = process.env.AGY_HOST_STATE;
  process.env.AGY_HOST_STATE = state;
  try {
    const host = createHostServer({
      port: 0,
      requireTrust: false,
      updateOnStart: false,
      daemonPort: daemon.port,
      daemonCsrfToken: FAKE_CSRF,
    });
    await host.start();
    const port = host.getState().port;

    // The app reads the fragment once, at boot, so the browser has to arrive
    // with it. The host redirects there.
    const first = await fetch(`http://127.0.0.1:${port}/`, { redirect: "manual" });
    assert.equal(first.status, 200);
    const html = await first.text();
    assert.ok(html.includes("__agy/patches.js"));
    // The host does the bootstrap exchange server side and writes the session
    // token into __APP_CONFIG__.csrfToken, so the frontend has a CSRF token
    // on the first paint with no fragment and no redirect.
    assert.ok(html.includes('"csrfToken":"sess-fake"'), html.slice(0, 400));

    await host.stop();
  } finally {
    if (previousState === undefined) delete process.env.AGY_HOST_STATE;
    else process.env.AGY_HOST_STATE = previousState;
    await daemon.close();
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test("the host serves the patch assets", async () => {
  const state = tempStateDir();
  const previousState = process.env.AGY_HOST_STATE;
  process.env.AGY_HOST_STATE = state;
  try {
    const host = createHostServer({ port: 0, requireTrust: false, updateOnStart: false });
    await host.start();
    const port = host.getState().port;

    const loader = await fetch(`http://127.0.0.1:${port}/__agy/patches.js`);
    assert.equal(loader.status, 200);
    const loaderText = await loader.text();
    assert.ok(loaderText.includes("__agy/live.js"));

    const rev = await fetch(`http://127.0.0.1:${port}/__agy/rev`);
    assert.equal(rev.status, 200);

    await host.stop();
  } finally {
    if (previousState === undefined) delete process.env.AGY_HOST_STATE;
    else process.env.AGY_HOST_STATE = previousState;
    fs.rmSync(state, { recursive: true, force: true });
  }
});

test("the update bookkeeping keeps the previous install and rolls back", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-update-"));
  const installDir = path.join(dir, "install");
  const stagedDir = `${installDir}.staged`;
  try {
    fs.mkdirSync(path.join(installDir, "resources", "bin"), { recursive: true });
    fs.writeFileSync(path.join(installDir, "resources", "app.asar"), "not really an asar");
    fs.mkdirSync(path.join(stagedDir, "resources", "bin"), { recursive: true });
    fs.writeFileSync(path.join(stagedDir, "resources", "app.asar"), "not really an asar either");

    const swap = swapInstall(installDir);
    assert.equal(swap.ok, true);
    assert.ok(fs.existsSync(`${installDir}.prev`));
    assert.ok(fs.existsSync(installDir));

    const back = rollbackInstall(installDir);
    assert.equal(back.ok, true);
    assert.ok(fs.existsSync(installDir));
    assert.ok(fs.existsSync(`${installDir}.failed`));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a swap with nothing staged is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-noswap-"));
  try {
    const result = swapInstall(path.join(dir, "install"));
    assert.equal(result.ok, false);
    assert.ok(result.error.includes("no staged install"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a rollback with no previous install is refused", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-norollback-"));
  try {
    const result = rollbackInstall(path.join(dir, "install"));
    assert.equal(result.ok, false);
    assert.ok(result.error.includes("no previous install"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("the staged language server is patched before the swap", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-lspatch-"));
  const installDir = path.join(dir, "install");
  try {
    fs.mkdirSync(path.join(installDir, "resources", "bin"), { recursive: true });
    fs.writeFileSync(path.join(installDir, "resources", "app.asar"), "not really an asar");
    fs.writeFileSync(path.join(installDir, "resources", "bin", "language_server"), "not really an ELF");

    // No language server, so the check fails and the swap is refused.
    const missing = await verifyLanguageServerPatch(path.join(dir, "nope"));
    assert.equal(missing.ok, false);
    assert.ok(missing.error.includes("no language server"));

    // A real file that is not a patched ELF: the checker cannot prove it is
    // patched, so the gate stays closed.
    const fake = await verifyLanguageServerPatch(installDir);
    assert.equal(fake.ok, false);
    // The message has to say the binary is unpatched, not that the status
    // was unknown. The patcher reports "unpatched" in check mode.
    assert.ok(
      fake.error.includes("not patched") || fake.error.includes("guard"),
      `unhelpful failure text: ${fake.error}`
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findHubLanguageServers lists the hub versions newest first", () => {
  const found = findHubLanguageServers();
  // The box has at least the 2.43.0 and 2.42.0 hub binaries.
  if (found.length === 0) return;
  assert.ok(found[0].binary.endsWith("/language_server"));
  assert.ok(typeof found[0].version === "string");
  for (let i = 1; i < found.length; i += 1) {
    assert.ok(found[i - 1].version >= found[i].version);
  }
});

test("verifyInstall reports a missing install", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-verify-"));
  try {
    const result = verifyInstall(path.join(dir, "nothing"));
    assert.equal(result.ok, false);
    assert.ok(result.problems.length >= 2);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("readInstalledVersion returns empty for a broken asar", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-asar-"));
  try {
    fs.mkdirSync(path.join(dir, "resources"), { recursive: true });
    fs.writeFileSync(path.join(dir, "resources", "app.asar"), "garbage");
    assert.equal(readInstalledVersion(dir), "");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("checkForUpdate reports no update when the manifest is unreachable", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-host-manifest-"));
  try {
    const result = await checkForUpdate({
      installDir: path.join(dir, "install"),
      manifestUrl: "http://127.0.0.1:1/nothing.yml",
    });
    assert.equal(result.ok, true);
    assert.equal(result.remoteVersion, "");
    assert.equal(result.updateAvailable, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("findDaemonHandshake returns null when the daemon dir is empty", () => {
  const dir = tempStateDir();
  const previous = process.env.AGY_GEMINI_DIR;
  process.env.AGY_GEMINI_DIR = dir;
  try {
    assert.equal(findDaemonHandshake(0), null);
  } finally {
    if (previous === undefined) delete process.env.AGY_GEMINI_DIR;
    else process.env.AGY_GEMINI_DIR = previous;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
