import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Readable } from "node:stream";
import { createRequire } from "node:module";

const ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(ROOT, "patches", "antigravity", "accountProxy.js");

const require = createRequire(import.meta.url);
const { AccountProxyManager } = require(ACCOUNT_PROXY_PATH);

function makeMockRes() {
  const chunks = [];
  return {
    statusCode: 0,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(code, hdrs = {}) {
      this.statusCode = code;
      this.headers = hdrs;
      this.headersSent = true;
    },
    end(chunk) {
      if (chunk != null) {
        chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      }
      this.writableEnded = true;
    },
    buffer() {
      return Buffer.concat(chunks);
    },
    text() {
      return this.buffer().toString("utf8");
    },
    json() {
      return JSON.parse(this.text());
    },
  };
}

function makeMockReq(method, url) {
  const req = Readable.from([]);
  req.method = method;
  req.url = url;
  req.headers = {};
  req.socket = { remoteAddress: "127.0.0.1" };
  return req;
}

test("OPTIONS /_agy/stickers* returns 204 with CORS headers", async () => {
  const mgr = new AccountProxyManager();

  const optManifest = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("OPTIONS", "/_agy/stickers"), optManifest);
  assert.equal(optManifest.statusCode, 204);
  assert.equal(optManifest.headers["Access-Control-Allow-Origin"], "*");

  const optItem = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("OPTIONS", "/_agy/stickers/2"), optItem);
  assert.equal(optItem.statusCode, 204);
  assert.equal(optItem.headers["Access-Control-Allow-Origin"], "*");
});

test("GET /_agy/stickers returns valid JSON manifest containing id 2", async () => {
  const mgr = new AccountProxyManager();
  const res = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers"), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  assert.equal(res.headers["Cache-Control"], "public, max-age=300");

  const manifest = res.json();
  assert.ok(manifest && typeof manifest === "object");
  assert.ok(manifest["2"], "manifest should contain id 2");
  assert.equal(manifest["2"].gif, "file_4486136.gif");
});

test("GET /_agy/stickers/2 and /_agy/stickers/2.gif return 200 image/gif with GIF8 magic bytes", async () => {
  const mgr = new AccountProxyManager();

  for (const url of ["/_agy/stickers/2", "/_agy/stickers/2.gif"]) {
    const res = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", url), res);

    assert.equal(res.statusCode, 200, `expected 200 for ${url}`);
    assert.equal(res.headers["Content-Type"], "image/gif");
    assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
    assert.equal(res.headers["Cache-Control"], "public, max-age=31536000, immutable");

    const buf = res.buffer();
    assert.ok(buf.length > 4, "GIF buffer should be non-empty");
    assert.equal(buf.subarray(0, 4).toString("ascii"), "GIF8");
  }
});

test("GET /_agy/stickers/file_4486136.gif returns 200 with Content-Type image/gif", async () => {
  const mgr = new AccountProxyManager();
  const res = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers/file_4486136.gif"), res);

  assert.equal(res.statusCode, 200);
  assert.equal(res.headers["Content-Type"], "image/gif");
  assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
  assert.equal(res.headers["Cache-Control"], "public, max-age=31536000, immutable");
  assert.equal(res.buffer().subarray(0, 4).toString("ascii"), "GIF8");
});

test("Path traversal attempts return 400 or 404 JSON", async () => {
  const mgr = new AccountProxyManager();
  const cases = [
    "/_agy/stickers/..%2F..%2Fetc%2Fpasswd",
    "/_agy/stickers/../stickers.json",
    "/_agy/stickers/..%5Cstickers.json",
    "/_agy/stickers/stickers.json",
  ];

  for (const url of cases) {
    const res = makeMockRes();
    await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", url), res);
    assert.ok(res.statusCode === 400 || res.statusCode === 404, `expected 400 or 404 for ${url}, got ${res.statusCode}`);
    assert.equal(res.headers["Content-Type"], "application/json");
    assert.equal(res.json().ok, false);
  }
});

test("Unknown numeric ID 999 returns 404 JSON", async () => {
  const mgr = new AccountProxyManager();
  const res = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers/999"), res);

  assert.equal(res.statusCode, 404);
  assert.equal(res.headers["Content-Type"], "application/json");
  assert.equal(res.json().ok, false);
});

test("AccountProxyManager loads bundled stickers/manifest.json format ({ version: 1, stickers: ... })", async () => {
  const mgr = new AccountProxyManager();
  mgr.stickerManifestPath = path.join(ROOT, "stickers", "manifest.json");
  mgr.allowStickerAutoFetch = false;

  const resManifest = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers"), resManifest);
  assert.equal(resManifest.statusCode, 200);
  const manifest = resManifest.json();
  assert.ok(manifest["24"], "normalized manifest should expose id 24 at top level");
  assert.equal(manifest["24"].gif, "file_4486159.gif");
  assert.ok(manifest["24"].url.includes("stickers-v1/file_4486159.gif"));

  const res24 = makeMockRes();
  await mgr.handleProxyRequest("http://127.0.0.1:1", makeMockReq("GET", "/_agy/stickers/24"), res24);
  assert.equal(res24.statusCode, 200);
  assert.equal(res24.headers["Content-Type"], "image/gif");
  assert.equal(res24.buffer().subarray(0, 4).toString("ascii"), "GIF8");
});

test("live.js refreshStickerProxyUrls skips loaded stickers, resets errStep on broken ones, and wires step-3 retry", async () => {
  const fs = await import("node:fs");
  const src = fs.readFileSync(path.join(ROOT, "patches", "antigravity", "live.js"), "utf8");
  assert.ok(src.includes("if (img.complete === true && Number(img.naturalWidth) > 0)"));
  assert.ok(src.includes('if (img.dataset) img.dataset.agyStickerErrStep = "0";'));
  assert.ok(src.includes('if (step < 3)'));
  assert.ok(src.includes('img.dataset.agyStickerErrStep = "3";'));
  assert.ok(src.includes('img.addEventListener("load", () => {'));
});
