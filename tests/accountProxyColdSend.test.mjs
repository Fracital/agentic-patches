import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const {
  AccountProxyManager,
  formatAgyTimingHeader,
  hedgeFirstSuccess,
} = require("../patches/antigravity/accountProxy.js");

function withIsolatedEnv(fn) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agy-coldsend-"));
  const home = path.join(root, "home");
  const stateDir = path.join(root, "agy-state");
  const cfgDir = path.join(root, "agentic-cfg");
  const claudeStateDir = path.join(root, "claude-state");
  const claudeCfgDir = path.join(root, "claude-cfg");
  for (const d of [home, stateDir, cfgDir, claudeStateDir, claudeCfgDir]) {
    fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  }

  const prev = {
    HOME: process.env.HOME,
    USERPROFILE: process.env.USERPROFILE,
    AGY_ACCOUNT_STATE_DIR: process.env.AGY_ACCOUNT_STATE_DIR,
    AGY_STATE_DIR: process.env.AGY_STATE_DIR,
    AGENTIC_PATCHES_CONFIG_DIR: process.env.AGENTIC_PATCHES_CONFIG_DIR,
    CLAUDE_ACCOUNT_STATE_DIR: process.env.CLAUDE_ACCOUNT_STATE_DIR,
    CLAUDE_STATE_DIR: process.env.CLAUDE_STATE_DIR,
    CLAUDE_DESKTOP_CONFIG_DIR: process.env.CLAUDE_DESKTOP_CONFIG_DIR,
    XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME,
    XDG_DATA_HOME: process.env.XDG_DATA_HOME,
    XDG_STATE_HOME: process.env.XDG_STATE_HOME,
    AGY_UPSTREAM_CLOUD_CODE: process.env.AGY_UPSTREAM_CLOUD_CODE,
  };

  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.AGY_ACCOUNT_STATE_DIR = stateDir;
  delete process.env.AGY_STATE_DIR;
  process.env.AGENTIC_PATCHES_CONFIG_DIR = cfgDir;
  process.env.CLAUDE_ACCOUNT_STATE_DIR = claudeStateDir;
  delete process.env.CLAUDE_STATE_DIR;
  process.env.CLAUDE_DESKTOP_CONFIG_DIR = claudeCfgDir;
  process.env.XDG_CONFIG_HOME = path.join(home, ".config");
  process.env.XDG_DATA_HOME = path.join(home, ".local", "share");
  process.env.XDG_STATE_HOME = path.join(home, ".local", "state");

  const cleanup = () => {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(root, { recursive: true, force: true });
  };

  return Promise.resolve()
    .then(() => fn({ root, home, stateDir, cfgDir }))
    .finally(cleanup);
}

function writeAntigravityProfile(stateDir, name, email, accessToken = "tok-valid") {
  const dir = path.join(stateDir, "profiles", name);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const futureExpiry = new Date(Date.now() + 3600_000).toISOString();
  fs.writeFileSync(
    path.join(dir, "jetski-standalone-oauth-token"),
    JSON.stringify({
      id_token_email: email,
      auth_method: "google",
      token: {
        access_token: accessToken,
        refresh_token: "ref-token",
        expiry: futureExpiry,
      },
    }),
    { mode: 0o600 }
  );
}

function postJson(port, reqPath, body = {}) {
  const payload = Buffer.from(JSON.stringify(body), "utf8");
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(payload.length),
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    req.write(payload);
    req.end();
  });
}

function sampleModelsPayload() {
  return {
    models: {
      "gemini-4-neon-medium": { displayName: "Gemini 4 Neon (Medium)" },
      "gemini-helium-medium": { displayName: "Gemini Helium (Medium)" },
      "claude-sonnet-4.5-medium": { displayName: "Claude Sonnet 4.5 (Medium)" },
      "orchestrator-neon-medium": { displayName: "Orchestrator (Neon)" },
    },
    agentModelSorts: [
      {
        name: "default",
        groups: [
          {
            name: "all",
            modelIds: [
              "gemini-4-neon-medium",
              "gemini-helium-medium",
              "claude-sonnet-4.5-medium",
              "orchestrator-neon-medium",
            ],
          },
        ],
      },
    ],
  };
}

test("formatAgyTimingHeader formats timing metadata cleanly", () => {
  assert.equal(formatAgyTimingHeader(null), "");
  assert.equal(
    formatAgyTimingHeader({
      cache: "miss",
      total: 123.7,
      quota: "stale",
      hedge: 2,
      winnerMs: -4,
      ignoredEmpty: "",
      ignoredNull: null,
      ignoredUndef: undefined,
      note: "a; b=c",
    }),
    "cache=miss; total=124; quota=stale; hedge=2; winnerMs=0; note=a_b_c"
  );
});

test("hedgeFirstSuccess returns fast 2xx ahead of hung candidate and aborts loser", async () => {
  let hungAborted = false;
  const startedAt = Date.now();
  const res = await hedgeFirstSuccess(
    ["hung", "fast", "third"],
    (name, { signal }) =>
      new Promise((resolve) => {
        if (name === "hung") {
          const t = setTimeout(() => resolve({ statusCode: 200, name }), 5000);
          t.unref?.();
          signal.addEventListener("abort", () => {
            hungAborted = true;
            clearTimeout(t);
            resolve(null);
          });
          return;
        }
        if (name === "fast") {
          setTimeout(() => resolve({ statusCode: 200, name }), 20);
          return;
        }
        resolve({ statusCode: 200, name });
      }),
    {
      staggerMs: 40,
      maxParallel: 2,
      isSuccess: (r) => Boolean(r && r.statusCode >= 200 && r.statusCode < 300),
    }
  );
  const elapsed = Date.now() - startedAt;

  assert.equal(res.ok, true);
  assert.equal(res.winner, "fast");
  assert.equal(res.winnerIndex, 1);
  assert.equal(res.attempts, 2);
  assert.equal(hungAborted, true);
  assert.ok(elapsed < 1000, `expected fast hedge, got ${elapsed}ms`);
});

test("hedgeFirstSuccess enforces maxParallel and advances immediately on failure", async () => {
  let inFlight = 0;
  let maxObserved = 0;
  const startedAt = Date.now();
  const res = await hedgeFirstSuccess(
    ["fail1", "slow", "ok"],
    (name) => {
      inFlight += 1;
      maxObserved = Math.max(maxObserved, inFlight);
      if (name === "fail1") {
        inFlight -= 1;
        return Promise.resolve({ statusCode: 500 });
      }
      if (name === "slow") {
        return new Promise((resolve) => {
          const t = setTimeout(() => {
            inFlight -= 1;
            resolve({ statusCode: 200, name });
          }, 1000);
          t.unref?.();
        });
      }
      return new Promise((resolve) => {
        setTimeout(() => {
          inFlight -= 1;
          resolve({ statusCode: 200, name });
        }, 15);
      });
    },
    {
      staggerMs: 40,
      maxParallel: 2,
      isSuccess: (r) => Boolean(r && r.statusCode === 200),
    }
  );
  const elapsed = Date.now() - startedAt;

  assert.equal(res.ok, true);
  assert.equal(res.winner, "ok");
  assert.ok(elapsed < 500, `expected immediate advance + hedge, got ${elapsed}ms`);
  assert.ok(maxObserved <= 2, `maxObserved=${maxObserved} exceeded maxParallel=2`);
});

test("cold fetchAvailableModels does not block on slow getUsageSummary and emits X-Agy-Timing", () =>
  withIsolatedEnv(async ({ stateDir }) => {
    writeAntigravityProfile(stateDir, "acct1", "acct1@example.com", "tok-1");
    writeAntigravityProfile(stateDir, "acct2", "acct2@example.com", "tok-2");

    const srv = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        if (req.url === "/v1internal:fetchAvailableModels") {
          res.writeHead(200, { "Content-Type": "application/json" });
          res.end(JSON.stringify(sampleModelsPayload()));
          return;
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const { port: upstreamPort } = srv.address();
    process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${upstreamPort}`;

    const mgr = new AccountProxyManager();
    let usageCalls = 0;
    let releaseUsage = null;
    mgr.getUsageSummary = () => {
      usageCalls += 1;
      return new Promise((resolve) => {
        releaseUsage = () => resolve({ accounts: [], totalRemaining: 1 });
        const t = setTimeout(() => releaseUsage?.(), 5000);
        t.unref?.();
      });
    };
    await mgr.ensureStarted();

    try {
      const startMs = Date.now();
      const first = await postJson(mgr.cloudCodePort, "/v1internal:fetchAvailableModels", {});
      const firstElapsed = Date.now() - startMs;

      assert.equal(first.statusCode, 200);
      assert.equal(first.headers["x-agy-models-cache"], "miss");
      assert.ok(firstElapsed < 1000, `cold fetchAvailableModels blocked for ${firstElapsed}ms`);
      assert.ok(usageCalls >= 1, "expected background SWR quota refresh to be triggered");

      const timing1 = String(first.headers["x-agy-timing"] || "");
      assert.match(timing1, /cache=miss/);
      assert.match(timing1, /quota=miss/);
      assert.match(timing1, /hedge=\d+/);
      assert.match(timing1, /total=\d+/);

      const second = await postJson(mgr.cloudCodePort, "/v1internal:fetchAvailableModels", {});
      assert.equal(second.statusCode, 200);
      assert.equal(second.headers["x-agy-models-cache"], "hit");
      const timing2 = String(second.headers["x-agy-timing"] || "");
      assert.match(timing2, /cache=hit/);
      assert.match(timing2, /total=\d+/);
    } finally {
      releaseUsage?.();
      await mgr.stop();
      await new Promise((r) => srv.close(r));
    }
  }));

test("cold fetchAvailableModels hedges past hung primary and preserves 401 token refresh", () =>
  withIsolatedEnv(async ({ stateDir }) => {
    writeAntigravityProfile(stateDir, "acct1", "acct1@example.com", "tok-hung");
    writeAntigravityProfile(stateDir, "acct2", "acct2@example.com", "tok-stale");

    let refreshedAcct2 = false;
    let hungClosed = false;
    const srv = http.createServer((req, res) => {
      req.resume();
      req.on("end", () => {
        const auth = String(req.headers.authorization || "");
        if (req.url === "/v1internal:fetchAvailableModels") {
          if (auth.includes("tok-hung")) {
            req.on("close", () => {
              hungClosed = true;
            });
            // Intentionally hang past the test timeout unless aborted by hedge winner.
            const t = setTimeout(() => {
              if (!res.writableEnded) {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(JSON.stringify(sampleModelsPayload()));
              }
            }, 10_000);
            t.unref?.();
            return;
          }
          if (auth.includes("tok-stale")) {
            res.writeHead(401, { "Content-Type": "application/json" });
            res.end(JSON.stringify({ error: "unauthorized" }));
            return;
          }
          if (auth.includes("tok-fresh-2")) {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(JSON.stringify(sampleModelsPayload()));
            return;
          }
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise((r) => srv.listen(0, "127.0.0.1", r));
    const { port: upstreamPort } = srv.address();
    process.env.AGY_UPSTREAM_CLOUD_CODE = `http://127.0.0.1:${upstreamPort}`;

    const mgr = new AccountProxyManager();
    mgr.chooseCandidateOrder = () => ["acct1", "acct2"];
    mgr.getUsageSummary = async () => ({ accounts: [], totalRemaining: 1 });
    mgr.getFreshAccessToken = async (name, forceRefresh) => {
      if (name === "acct1") return { accessToken: "tok-hung" };
      if (name === "acct2" && forceRefresh) {
        refreshedAcct2 = true;
        return { accessToken: "tok-fresh-2" };
      }
      return { accessToken: "tok-stale" };
    };
    await mgr.ensureStarted();

    try {
      const startMs = Date.now();
      const resp = await postJson(mgr.cloudCodePort, "/v1internal:fetchAvailableModels", {});
      const elapsed = Date.now() - startMs;

      assert.equal(resp.statusCode, 200);
      assert.equal(refreshedAcct2, true, "expected 401 token refresh on acct2");
      assert.ok(elapsed < 2000, `expected hedged completion well under 12s, got ${elapsed}ms`);
      assert.match(String(resp.headers["x-agy-timing"] || ""), /hedge=2/);
      await new Promise((r) => setTimeout(r, 30));
      assert.equal(hungClosed, true, "expected hung primary request to be aborted after winner");
    } finally {
      await mgr.stop();
      await new Promise((r) => srv.close(r));
    }
  }));
