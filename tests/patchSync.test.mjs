import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  RemoteSyncHubServer,
  RemoteSyncClient,
  buildPatchManifest,
  readSyncPatchFile,
  isValidSyncPatchFilename,
  syncPatchDirFromRemote,
} = require("../patches/antigravity/remoteSyncHub.js");
const { AccountProxyManager } = require("../patches/antigravity/accountProxy.js");

function sha256(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function httpGet(port, reqPath, headers = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: reqPath, method: "GET", headers }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () => {
        resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks) });
      });
    });
    req.on("error", reject);
    req.end();
  });
}

describe("patch sync manifest and file helpers", () => {
  it("validates only allowlisted runtime filenames", () => {
    assert.equal(isValidSyncPatchFilename("live.js"), true);
    assert.equal(isValidSyncPatchFilename("live.css"), true);
    assert.equal(isValidSyncPatchFilename("remoteSyncHub.js"), true);
    assert.equal(isValidSyncPatchFilename("customPatches.js"), true);
    assert.equal(isValidSyncPatchFilename("multimonitor-hot.json"), false);
    assert.equal(isValidSyncPatchFilename("../live.js"), false);
    assert.equal(isValidSyncPatchFilename("sub/live.js"), false);
    assert.equal(isValidSyncPatchFilename("live.js\0.png"), false);
    assert.equal(isValidSyncPatchFilename("proxy-state.json"), false);
  });

  it("builds sha256 manifest excluding non-allowlisted files and symlinks", () => {
    const dir = makeTempDir("agy-patch-manifest-");
    try {
      const liveBytes = Buffer.from("console.log('aistudio');\n", "utf8");
      const cssBytes = Buffer.from("body { color: #fff; }\n", "utf8");
      fs.writeFileSync(path.join(dir, "live.js"), liveBytes);
      fs.writeFileSync(path.join(dir, "live.css"), cssBytes);
      fs.writeFileSync(path.join(dir, "multimonitor-hot.json"), "{\"secret\":true}\n");
      const outside = path.join(dir, "outside.txt");
      fs.writeFileSync(outside, "nope");
      fs.symlinkSync(outside, path.join(dir, "personaMod.js"));

      const manifest = buildPatchManifest(dir);
      assert.equal(manifest.ok, true);
      assert.match(manifest.rev, /^[0-9a-f]{64}$/);
      assert.deepEqual(
        manifest.files.map((f) => f.name),
        ["live.js", "live.css"]
      );
      assert.equal(manifest.files[0].sha256, sha256(liveBytes));
      assert.equal(manifest.files[0].size, liveBytes.length);
      assert.equal(readSyncPatchFile("personaMod.js", dir), null);
      assert.equal(readSyncPatchFile("multimonitor-hot.json", dir), null);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("RemoteSyncHubServer and RemoteSyncClient patch sync", () => {
  it("requires auth and serves allowlisted patch files with sha256 verification", async () => {
    const srcDir = makeTempDir("agy-patch-src-");
    const dstDir = makeTempDir("agy-patch-dst-");
    const stateDir = makeTempDir("agy-patch-state-");
    const storagePath = path.join(stateDir, "storage.json");
    fs.writeFileSync(storagePath, "{}\n");

    const liveBytes = Buffer.from("window.__agyAiStudio = true;\n", "utf8");
    const cssBytes = Buffer.from(".aistudio { display: flex; }\n", "utf8");
    fs.writeFileSync(path.join(srcDir, "live.js"), liveBytes);
    fs.writeFileSync(path.join(srcDir, "live.css"), cssBytes);
    fs.writeFileSync(path.join(srcDir, "multimonitor-hot.json"), "{\"skip\":1}\n");

    const hub = new RemoteSyncHubServer({
      storagePath,
      stateDir,
      patchDir: srcDir,
      hostName: "devbox-test",
    });
    const info = await hub.start();
    try {
      const unauth = await httpGet(info.port, "/sync/patch/manifest");
      assert.equal(unauth.status, 401);

      const authHeaders = { Authorization: `Bearer ${info.token}` };
      const traversal = await httpGet(info.port, "/sync/patch/file/..%2Flive.js", authHeaders);
      assert.equal(traversal.status, 400);

      const nonAllow = await httpGet(info.port, "/sync/patch/file/multimonitor-hot.json", authHeaders);
      assert.equal(nonAllow.status, 400);

      const missing = await httpGet(info.port, "/sync/patch/file/personaMod.js", authHeaders);
      assert.equal(missing.status, 404);

      const client = new RemoteSyncClient({
        hubInfo: { port: info.port, token: info.token, hostName: "devbox-test" },
      });

      const first = await syncPatchDirFromRemote(client, { patchDir: dstDir, force: true });
      assert.equal(first.ok, true);
      assert.deepEqual(first.updated, ["live.js", "live.css"]);
      assert.deepEqual(first.unchanged, []);
      assert.deepEqual(first.failed, []);
      assert.deepEqual(fs.readFileSync(path.join(dstDir, "live.js")), liveBytes);
      assert.deepEqual(fs.readFileSync(path.join(dstDir, "live.css")), cssBytes);
      assert.equal(fs.existsSync(path.join(dstDir, "multimonitor-hot.json")), false);

      const second = await syncPatchDirFromRemote(client, { patchDir: dstDir, force: true });
      assert.equal(second.ok, true);
      assert.deepEqual(second.updated, []);
      assert.deepEqual(second.unchanged, ["live.js", "live.css"]);

      client.stop();
    } finally {
      hub.stop();
      fs.rmSync(srcDir, { recursive: true, force: true });
      fs.rmSync(dstDir, { recursive: true, force: true });
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });

  it("refuses to overwrite local files when downloaded sha256 mismatches manifest", async () => {
    const dstDir = makeTempDir("agy-patch-mismatch-");
    try {
      const original = Buffer.from("good-local-copy\n", "utf8");
      const dstFile = path.join(dstDir, "live.js");
      fs.writeFileSync(dstFile, original);

      const badClient = {
        async fetchPatchManifest() {
          return {
            ok: true,
            rev: "a".repeat(64),
            files: [{ name: "live.js", size: 10, sha256: "b".repeat(64) }],
          };
        },
        async fetchPatchFile() {
          return Buffer.from("corrupted!", "utf8");
        },
      };

      const res = await syncPatchDirFromRemote(badClient, { patchDir: dstDir, force: true });
      assert.equal(res.ok, false);
      assert.deepEqual(res.updated, []);
      assert.equal(res.failed.length, 1);
      assert.equal(res.failed[0].name, "live.js");
      assert.equal(res.failed[0].error, "sha256_mismatch");
      assert.deepEqual(fs.readFileSync(dstFile), original);
    } finally {
      fs.rmSync(dstDir, { recursive: true, force: true });
    }
  });

  it("serves /_agy/patch/manifest and /_agy/patch/file/<name> from accountProxy", async () => {
    const patchDir = makeTempDir("agy-patch-proxy-");
    const stateDir = makeTempDir("agy-patch-proxy-state-");
    const liveBytes = Buffer.from("console.log('via-29413');\n", "utf8");
    fs.writeFileSync(path.join(patchDir, "live.js"), liveBytes);

    const mgr = new AccountProxyManager({ stateDir });
    mgr.patchDir = patchDir;
    const srv = http.createServer((req, res) => {
      void mgr.handlePatchApiRequest(String(req.url || "/").split("?")[0], req, res);
    });
    await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
    const port = srv.address().port;
    try {
      const mRes = await httpGet(port, "/_agy/patch/manifest");
      assert.equal(mRes.status, 200);
      const manifest = JSON.parse(mRes.body.toString("utf8"));
      assert.equal(manifest.ok, true);
      assert.equal(manifest.files.length, 1);
      assert.equal(manifest.files[0].name, "live.js");
      assert.equal(manifest.files[0].sha256, sha256(liveBytes));

      const fRes = await httpGet(port, "/_agy/patch/file/live.js");
      assert.equal(fRes.status, 200);
      assert.equal(fRes.headers["x-patch-sha256"], sha256(liveBytes));
      assert.deepEqual(fRes.body, liveBytes);

      const badRes = await httpGet(port, "/_agy/patch/file/..%2Fsecret");
      assert.equal(badRes.status, 400);
    } finally {
      srv.close();
      fs.rmSync(patchDir, { recursive: true, force: true });
      fs.rmSync(stateDir, { recursive: true, force: true });
    }
  });
});
