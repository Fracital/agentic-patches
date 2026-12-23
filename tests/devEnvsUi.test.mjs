import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const REPO_ROOT = path.resolve(import.meta.dirname, "..");
const ACCOUNT_PROXY_PATH = path.join(REPO_ROOT, "patches/antigravity/accountProxy.js");
const LIVE_JS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.js");
const LIVE_CSS_PATH = path.join(REPO_ROOT, "patches/antigravity/live.css");

const {
  AccountProxyManager,
  HOLYWISP_BIN,
  HOLYWISP_SSH_CONFIG_PATH,
  HOLYWISP_SLUG_RE,
  isValidHolywispSlug,
  formatHolywispSshConfig,
  syncHolywispSshConfig,
} = require(ACCOUNT_PROXY_PATH);

const ACCOUNT_PROXY_SRC = fs.readFileSync(ACCOUNT_PROXY_PATH, "utf8");
const LIVE_SRC = fs.readFileSync(LIVE_JS_PATH, "utf8");
const LIVE_CSS = fs.readFileSync(LIVE_CSS_PATH, "utf8");

function makeMockRes() {
  let statusCode = 0;
  let headers = {};
  let body = "";
  return {
    writeHead(code, hdrs = {}) {
      statusCode = code;
      headers = { ...hdrs };
    },
    end(chunk = "") {
      body += chunk ? String(chunk) : "";
    },
    get status() {
      return statusCode;
    },
    get headers() {
      return headers;
    },
    get rawBody() {
      return body;
    },
    json() {
      return JSON.parse(body || "{}");
    },
  };
}

function makeTempSshConfigPath() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-holywisp-test-"));
  return { dir, filePath: path.join(dir, "20-holywisp-envs.conf") };
}

test("isValidHolywispSlug accepts valid slugs and rejects unsafe input", () => {
  assert.equal(HOLYWISP_BIN, "/home/dev/.local/bin/holywisp");
  assert.equal(HOLYWISP_SSH_CONFIG_PATH, "/home/dev/.ssh/config.d/20-holywisp-envs.conf");
  assert.equal(String(HOLYWISP_SLUG_RE), "/^[a-zA-Z0-9._-]+$/");

  for (const valid of ["infra", "wisp.baby", "agentic-patches", "holyWisp", "env_01", "v1.2-rc3"]) {
    assert.equal(isValidHolywispSlug(valid), true, `expected valid: ${valid}`);
  }

  for (const invalid of [
    "",
    ".",
    "..",
    "../etc/passwd",
    "foo/bar",
    "foo bar",
    "foo;rm -rf /",
    "$(whoami)",
    "foo|bar",
    "foo\nbar",
    null,
    undefined,
    123,
  ]) {
    assert.equal(isValidHolywispSlug(invalid), false, `expected invalid: ${String(invalid)}`);
  }
});

test("formatHolywispSshConfig and syncHolywispSshConfig write mode 0600 entries", async () => {
  const envs = [
    {
      id: "vibeos-1",
      owner: "dev",
      private_ip: "10.99.0.12",
      ssh_port: 22001,
      state: "running",
      repo: "vibeos",
    },
    {
      id: "holyWisp-2",
      owner: "vida",
      private_ip: "10.99.0.13",
      ssh_port: 22002,
      state: "running",
      repo: "holyWisp",
    },
  ];

  const text = formatHolywispSshConfig(envs);
  assert.match(text, /Host hw-env-vibeos-1/);
  assert.match(text, /HostName 10\.99\.0\.12/);
  assert.match(text, /Port 22001/);
  assert.match(text, /User dev/);
  assert.match(text, /Host hw-env-holyWisp-2/);
  assert.match(text, /HostName 10\.99\.0\.13/);
  assert.match(text, /Port 22002/);
  assert.match(text, /User vida/);
  assert.match(text, /IdentitiesOnly yes/);

  const { dir, filePath } = makeTempSshConfigPath();
  try {
    const res = await syncHolywispSshConfig(envs, filePath);
    assert.equal(res.sshConfigPath, filePath);
    assert.equal(res.entryCount, 2);
    const stat = fs.statSync(filePath);
    assert.equal(stat.mode & 0o777, 0o600);
    const written = fs.readFileSync(filePath, "utf8");
    assert.equal(written, text);

    const emptyRes = await syncHolywispSshConfig([], filePath);
    assert.equal(emptyRes.entryCount, 0);
    assert.match(fs.readFileSync(filePath, "utf8"), /No active holywisp environments/);
    assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("holywisp API routes handle GET, up, destroy, ssh-sync, OPTIONS, and validation", async () => {
  const { dir, filePath } = makeTempSshConfigPath();
  const calls = [];
  let liveEnvs = [
    {
      id: "infra-1",
      owner: "dev",
      repo: "infra",
      state: "running",
      private_ip: "10.99.0.10",
      ssh_port: 22010,
      int_url: "https://infra-1.env.int.eli.gift/",
      vibeos_url: "https://vibeos.fracit.al/env/infra-1",
    },
  ];
  const sampleProfiles = [
    { slug: "infra", toolchain: "ansible", path: "/home/dev/src/infra" },
    { slug: "vibeos", toolchain: "rust,node", path: "/home/dev/src/vibeos" },
  ];

  const proxy = Object.create(AccountProxyManager.prototype);
  proxy.holywispBin = "/home/dev/.local/bin/holywisp";
  proxy.holywispSshConfigPath = filePath;
  proxy.holywispExecFile = (bin, args, _opts, cb) => {
    calls.push({ bin, args: [...args] });
    if (args[0] === "env" && args[1] === "list") {
      cb(null, JSON.stringify(liveEnvs), "");
      return;
    }
    if (args[0] === "env" && args[1] === "profiles") {
      cb(null, JSON.stringify(sampleProfiles), "");
      return;
    }
    if (args[0] === "env" && args[1] === "up") {
      const slug = args[2];
      liveEnvs = [
        ...liveEnvs,
        {
          id: `${slug}-2`,
          owner: "dev",
          repo: slug,
          state: "running",
          private_ip: "10.99.0.11",
          ssh_port: 22011,
          int_url: `https://${slug}-2.env.int.eli.gift/`,
          vibeos_url: `https://vibeos.fracit.al/env/${slug}-2`,
        },
      ];
      cb(null, `up ${slug}\n`, "");
      return;
    }
    if (args[0] === "env" && args[1] === "destroy") {
      const id = args[2];
      liveEnvs = liveEnvs.filter((e) => e.id !== id);
      cb(null, `destroyed ${id}\n`, "");
      return;
    }
    cb(new Error(`unexpected args: ${args.join(" ")}`), "", "");
  };

  try {
    // OPTIONS CORS preflight
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "OPTIONS" }, res, null);
      assert.equal(res.status, 204);
      assert.equal(res.headers["Access-Control-Allow-Origin"], "*");
    }

    // GET /_agy/holywisp/envs
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/envs", { method: "GET" }, res, null);
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.sshConfigPath, filePath);
      assert.equal(data.envs.length, 1);
      assert.equal(data.envs[0].sshHost, "hw-env-infra-1");
      assert.equal(data.profiles.length, 2);
    }

    // POST /_agy/holywisp/envs/up rejects invalid slug
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/up",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ repoOrName: "bad;id" }))
      );
      assert.equal(res.status, 400);
      assert.equal(res.json().ok, false);
    }

    // POST /_agy/holywisp/envs/up provisions and writes SSH config (0600)
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/up",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ repoOrName: "vibeos" }))
      );
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.envs.length, 2);
      assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
      const cfg = fs.readFileSync(filePath, "utf8");
      assert.match(cfg, /Host hw-env-infra-1/);
      assert.match(cfg, /Host hw-env-vibeos-2/);
    }

    // POST /_agy/holywisp/envs/destroy rejects invalid id
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/destroy",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ id: "../nope" }))
      );
      assert.equal(res.status, 400);
      assert.equal(res.json().ok, false);
    }

    // POST /_agy/holywisp/envs/destroy removes env and re-syncs SSH config
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest(
        "/_agy/holywisp/envs/destroy",
        { method: "POST" },
        res,
        Buffer.from(JSON.stringify({ id: "vibeos-2" }))
      );
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.envs.length, 1);
      const cfg = fs.readFileSync(filePath, "utf8");
      assert.match(cfg, /Host hw-env-infra-1/);
      assert.doesNotMatch(cfg, /Host hw-env-vibeos-2/);
    }

    // POST /_agy/holywisp/envs/ssh-sync regenerates SSH config
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/envs/ssh-sync", { method: "POST" }, res, null);
      assert.equal(res.status, 200);
      const data = res.json();
      assert.equal(data.ok, true);
      assert.equal(data.entryCount, 1);
      assert.equal(fs.statSync(filePath).mode & 0o777, 0o600);
    }

    // Unknown endpoint -> 404
    {
      const res = makeMockRes();
      await proxy.handleHolywispApiRequest("/_agy/holywisp/unknown", { method: "GET" }, res, null);
      assert.equal(res.status, 404);
      assert.equal(res.json().ok, false);
    }

    assert.ok(calls.some((c) => c.args.join(" ") === "env up vibeos"));
    assert.ok(calls.some((c) => c.args.join(" ") === "env destroy vibeos-2"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("accountProxy.js dispatches /_agy/holywisp and uses execFile", () => {
  assert.match(
    ACCOUNT_PROXY_SRC,
    /earlyPath === "\/_agy\/holywisp" \|\| earlyPath\.startsWith\("\/_agy\/holywisp\/"\)/
  );
  assert.match(ACCOUNT_PROXY_SRC, /const \{ execFile, spawn, spawnSync \} = require\("child_process"\)/);
  assert.match(ACCOUNT_PROXY_SRC, /handleHolywispApiRequest\(/);
});

test("live.js and live.css wire Dev Envs footer trigger, modal, actions, and cleanup", () => {
  for (const route of [
    "/_agy/holywisp/envs",
    "/_agy/holywisp/envs/up",
    "/_agy/holywisp/envs/destroy",
    "/_agy/holywisp/envs/ssh-sync",
  ]) {
    assert.ok(LIVE_SRC.includes(route), `live.js missing route ${route}`);
  }

  for (const marker of [
    'data-testid", "agy-dev-envs-trigger"',
    'data-testid", "agy-dev-envs-modal"',
    'data-testid", "agy-dev-envs-ssh-sync"',
    'data-testid", "agy-dev-envs-active-list"',
    'data-testid", "agy-dev-envs-profiles-list"',
    "Dev Envs",
    "Copy SSH",
    "Open URL",
    "Open vibeOS",
    "Destroy",
    "Sync SSH Config",
    "closeDevEnvsModal();",
    "ensureDevEnvsTrigger(",
  ]) {
    assert.ok(LIVE_SRC.includes(marker), `live.js missing UI hook: ${marker}`);
  }

  for (const cssSelector of [
    "#agy-dev-envs-trigger",
    "#agy-dev-envs-backdrop",
    "#agy-dev-envs-modal",
    ".agy-dev-envs-profiles-grid",
    ".agy-dev-envs-card",
  ]) {
    assert.ok(LIVE_CSS.includes(cssSelector), `live.css missing selector: ${cssSelector}`);
  }
});
