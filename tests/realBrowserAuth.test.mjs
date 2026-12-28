import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { test } from "node:test";
import { syncRuntimePatchDir } from "../patches/antigravity/index.mjs";

const require = createRequire(import.meta.url);
const browserAuth = require("../patches/antigravity/realBrowserAuth.js");

const {
  createWebProviderSessions,
  detectBrowserBinary,
  sanitizeProviderName,
  resolveProviderProfileDir,
  resolveProviderMetaPath,
  buildChromeCdpArgs,
} = browserAuth;

test("Chrome auth launch uses an isolated profile and no automation flags", () => {
  const args = browserAuth.buildChromeLaunchArgs("/tmp/agy-auth-test", "https://accounts.google.com/o/oauth2/v2/auth", {
    enableCdp: false,
  });
  assert.ok(args.includes("--user-data-dir=/tmp/agy-auth-test"));
  assert.ok(args.includes("https://accounts.google.com/o/oauth2/v2/auth"));
  assert.ok(!args.some((arg) => /--enable-automation|--headless|--remote-debugging-port/.test(arg)));
});

test("realBrowserAuth exposes native Google OAuth helpers without ChatGPT/AI Studio scrapers", () => {
  assert.equal(typeof browserAuth.runGoogleOAuthLoopback, "function");
  assert.equal(typeof browserAuth.openUrlInRealBrowser, "function");
  assert.equal(typeof browserAuth.findRealBrowserBinary, "function");
  assert.equal(typeof browserAuth.buildChromeLaunchArgs, "function");
  assert.equal(browserAuth.signInWithRealBrowser, undefined);
  assert.equal(browserAuth.buildImportedWebSession, undefined);
  assert.equal(browserAuth.extractAiStudioSapisid, undefined);
  assert.equal(browserAuth.CdpClient, undefined);
});

test("Runtime sync installs realBrowserAuth.js alongside customPatches.js without stickyThreads.mjs", () => {
  const target = fs.mkdtempSync(path.join(os.tmpdir(), "agy-real-auth-assets-"));
  try {
    const result = syncRuntimePatchDir(target);
    assert.ok(result.updated.some((p) => p === path.join(target, "realBrowserAuth.js")));
    assert.ok(fs.readFileSync(path.join(target, "realBrowserAuth.js"), "utf8").includes("runGoogleOAuthLoopback"));
    assert.ok(fs.existsSync(path.join(target, "customPatches.js")));
    assert.equal(fs.existsSync(path.join(target, "stickyThreads.mjs")), false);
  } finally {
    fs.rmSync(target, { recursive: true, force: true });
  }
});
function makeTempDir(prefix = "agy-web-session-test-") {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function createFakeLauncher(behavior = {}) {
  const launches = [];
  const handles = [];

  const launch = async (opts) => {
    launches.push({ ...opts });
    if (typeof behavior.onLaunch === "function") {
      const custom = await behavior.onLaunch(opts, launches.length);
      if (custom) {
        handles.push(custom);
        return custom;
      }
    }

    let currentUrl = opts.url || "about:blank";
    let alive = true;
    let closedCount = 0;
    let evalCount = 0;
    const navigatedUrls = [];

    const handle = {
      sessionId: `fake-${opts.provider}-${launches.length}`,
      headless: opts.headless,
      userDataDir: opts.userDataDir,
      navigatedUrls,
      get closedCount() {
        return closedCount;
      },
      isAlive() {
        return alive;
      },
      async navigate(url) {
        if (typeof behavior.onNavigate === "function") {
          await behavior.onNavigate(url, opts, handle);
        }
        navigatedUrls.push(url);
        currentUrl = url;
      },
      async getUrl() {
        if (typeof behavior.getUrl === "function") {
          return behavior.getUrl(opts, evalCount, currentUrl);
        }
        return currentUrl;
      },
      async getCookies() {
        if (typeof behavior.getCookies === "function") {
          return behavior.getCookies(opts, evalCount);
        }
        return [];
      },
      async evaluate(expression) {
        evalCount += 1;
        if (typeof behavior.onEvaluate === "function") {
          return behavior.onEvaluate(expression, opts, evalCount, handle);
        }
        return {
          url: currentUrl,
          signedIn: false,
          evidence: "unauthenticated",
          accountEmail: null,
        };
      },
      async close() {
        closedCount += 1;
        alive = false;
      },
      forceExit() {
        alive = false;
      },
    };

    handles.push(handle);
    return handle;
  };

  return { launch, launches, handles };
}

test("getState and getSession return the expected shape for configured providers", () => {
  const tmpDir = makeTempDir();
  try {
    const fake = createFakeLauncher();
    const mgr = createWebProviderSessions({
      browserBin: "/usr/bin/google-chrome-stable",
      userDataDir: tmpDir,
      headless: true,
      providers: ["gemini", "chatgpt"],
      defaultUrl: {
        gemini: "https://gemini.google.com",
        chatgpt: "https://chatgpt.com",
      },
      launcher: fake,
    });

    const state = mgr.getState();
    assert.equal(state.headless, true);
    assert.equal(state.browserBin, "/usr/bin/google-chrome-stable");
    assert.equal(state.userDataDir, path.resolve(tmpDir));
    assert.deepEqual(Object.keys(state.providers).sort(), ["chatgpt", "gemini"]);

    for (const p of ["gemini", "chatgpt"]) {
      assert.equal(state.providers[p].signedIn, false);
      assert.equal(state.providers[p].lastCheckedAt, null);
      assert.equal(state.providers[p].sessionId, null);
      assert.equal(state.providers[p].error, null);
      assert.ok(state.providers[p].url.startsWith("https://"));
    }

    const gemSession = mgr.getSession("gemini");
    assert.equal(gemSession.provider, "gemini");
    assert.equal(gemSession.signedIn, false);
    assert.deepEqual(gemSession.cookies, []);
    assert.equal(gemSession.userDataDir, path.join(path.resolve(tmpDir), "gemini"));
    assert.equal(gemSession.url, "https://gemini.google.com");
    assert.equal(gemSession.active, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("ensureSession launches headless browser, navigates, and reuses active handle", async () => {
  const tmpDir = makeTempDir();
  try {
    const fake = createFakeLauncher({
      getCookies: () => [{ name: "__Secure-1PSID", value: "tok-123", domain: ".google.com" }],
    });
    const mgr = createWebProviderSessions({
      browserBin: "google-chrome-stable",
      userDataDir: tmpDir,
      launcher: fake,
    });

    const s1 = await mgr.ensureSession("gemini");
    assert.equal(fake.launches.length, 1);
    assert.equal(fake.launches[0].headless, true);
    assert.equal(fake.launches[0].userDataDir, path.join(path.resolve(tmpDir), "gemini"));
    assert.equal(s1.active, true);
    assert.equal(s1.sessionId, "fake-gemini-1");
    assert.equal(s1.url, "https://gemini.google.com");
    assert.equal(s1.cookies.length, 1);
    assert.equal(s1.cookies[0].name, "__Secure-1PSID");

    // Second ensureSession reuses the live headless browser instead of spawning a duplicate.
    const s2 = await mgr.ensureSession("gemini");
    assert.equal(fake.launches.length, 1);
    assert.equal(s2.sessionId, s1.sessionId);

    await mgr.closeAll();
    assert.equal(fake.handles[0].closedCount, 1);
    assert.equal(mgr.getSession("gemini").active, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("waitForAuth succeeds once page reports authenticated state and updates metadata", async () => {
  const tmpDir = makeTempDir();
  try {
    let calls = 0;
    const fake = createFakeLauncher({
      onEvaluate: () => {
        calls += 1;
        if (calls < 3) {
          return {
            url: "https://accounts.google.com/v3/signin",
            signedIn: false,
            evidence: "redirected_to_google_signin",
            accountEmail: null,
          };
        }
        return {
          url: "https://gemini.google.com/app",
          signedIn: true,
          evidence: "gemini_input_and_account_badge",
          accountEmail: "vida@example.com",
        };
      },
      getCookies: () => [{ name: "__Secure-1PSID", value: "live-sid", domain: ".google.com" }],
    });

    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: fake,
    });

    await mgr.ensureSession("gemini");
    const res = await mgr.waitForAuth("gemini", { timeoutMs: 2_000, pollMs: 15 });
    assert.equal(res.signedIn, true);
    assert.equal(res.url, "https://gemini.google.com/app");
    assert.equal(res.evidence, "gemini_input_and_account_badge");
    assert.equal(res.accountEmail, "vida@example.com");

    const state = mgr.getState();
    assert.equal(state.providers.gemini.signedIn, true);
    assert.equal(state.providers.gemini.accountEmail, "vida@example.com");
    assert.equal(state.providers.gemini.error, null);
    assert.ok(Number.isFinite(state.providers.gemini.lastCheckedAt));

    await mgr.closeAll();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("waitForAuth returns signedIn false on timeout and records error", async () => {
  const tmpDir = makeTempDir();
  try {
    const fake = createFakeLauncher({
      onEvaluate: () => ({
        url: "https://auth.openai.com/log-in",
        signedIn: false,
        evidence: "redirected_to_openai_signin",
        accountEmail: null,
      }),
    });

    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: fake,
    });

    await mgr.ensureSession("chatgpt");
    const res = await mgr.waitForAuth("chatgpt", { timeoutMs: 80, pollMs: 15 });
    assert.equal(res.signedIn, false);
    assert.equal(res.url, "https://auth.openai.com/log-in");
    assert.equal(res.evidence, "redirected_to_openai_signin");

    const state = mgr.getState();
    assert.equal(state.providers.chatgpt.signedIn, false);
    assert.match(String(state.providers.chatgpt.error || ""), /Timed out waiting for chatgpt authentication/);

    await mgr.closeAll();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("openVisibleSignIn reuses the same profile dir visibly, persists 0600 metadata, and closes the window", async () => {
  const tmpDir = makeTempDir();
  try {
    let evalTick = 0;
    const fake = createFakeLauncher({
      onEvaluate: (_expr, opts) => {
        evalTick += 1;
        if (opts.headless === false && evalTick >= 2) {
          return {
            url: "https://chatgpt.com/",
            signedIn: true,
            evidence: "chatgpt_profile_or_history",
            accountEmail: "dev@example.com",
          };
        }
        return {
          url: "https://chatgpt.com/auth/login",
          signedIn: false,
          evidence: "redirected_to_openai_signin",
          accountEmail: null,
        };
      },
      getCookies: () => [{ name: "__Secure-next-auth.session-token", value: "cgpt-tok", domain: "chatgpt.com" }],
    });

    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      headless: true,
      launcher: fake,
    });

    // Start a headless session first to confirm openVisibleSignIn closes it before opening the visible window.
    await mgr.ensureSession("chatgpt");
    assert.equal(fake.launches.length, 1);
    assert.equal(fake.launches[0].headless, true);

    const signInRes = await mgr.openVisibleSignIn("chatgpt", { timeoutMs: 2_000, pollMs: 15 });
    assert.equal(signInRes.signedIn, true);
    assert.equal(signInRes.url, "https://chatgpt.com/");
    assert.equal(signInRes.evidence, "chatgpt_profile_or_history");
    assert.equal(signInRes.accountEmail, "dev@example.com");

    // Headless handle was closed, visible handle launched on the exact same profile dir, then closed after auth.
    assert.equal(fake.launches.length, 2);
    assert.equal(fake.launches[1].headless, false);
    assert.equal(fake.launches[1].userDataDir, fake.launches[0].userDataDir);
    assert.equal(fake.handles[0].closedCount, 1);
    assert.equal(fake.handles[1].closedCount, 1);
    assert.equal(mgr.getSession("chatgpt").active, false);

    // Metadata file exists with 0600 permissions and survives restart in a new manager instance.
    const metaPath = resolveProviderMetaPath(tmpDir, "chatgpt");
    const st = fs.statSync(metaPath);
    if (process.platform !== "win32") assert.equal(st.mode & 0o777, 0o600);

    const mgr2 = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: createFakeLauncher(),
    });
    const loaded = mgr2.getSession("chatgpt");
    assert.equal(loaded.signedIn, true);
    assert.equal(loaded.accountEmail, "dev@example.com");
    assert.equal(loaded.url, "https://chatgpt.com/");
    assert.equal(loaded.cookies.length, 1);
    assert.equal(loaded.cookies[0].name, "__Secure-next-auth.session-token");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("saveSession and loadSession round-trip metadata with mode 0600", () => {
  const tmpDir = makeTempDir();
  try {
    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: createFakeLauncher(),
    });

    assert.equal(mgr.loadSession("gemini"), null);
    const saved = mgr.saveSession("gemini");
    assert.equal(saved.provider, "gemini");
    assert.equal(saved.userDataDir, resolveProviderProfileDir(tmpDir, "gemini"));

    const metaPath = resolveProviderMetaPath(tmpDir, "gemini");
    const metaStat = fs.statSync(metaPath);
    if (process.platform !== "win32") assert.equal(metaStat.mode & 0o777, 0o600);

    const profileStat = fs.statSync(resolveProviderProfileDir(tmpDir, "gemini"));
    if (process.platform !== "win32") assert.equal(profileStat.mode & 0o777, 0o700);

    const reloaded = mgr.loadSession("gemini");
    assert.equal(reloaded.provider, "gemini");
    assert.equal(reloaded.signedIn, false);
    assert.equal(reloaded.url, "https://gemini.google.com");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("launch timeout kills late-resolving browser handle and leaves no active session", async () => {
  const tmpDir = makeTempDir();
  try {
    let lateHandleClosed = false;
    const hangingLauncher = async () => {
      await new Promise((r) => setTimeout(r, 90));
      return {
        sessionId: "late-handle",
        isAlive: () => !lateHandleClosed,
        async close() {
          lateHandleClosed = true;
        },
      };
    };

    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: hangingLauncher,
    });

    await assert.rejects(
      () => mgr.ensureSession("gemini", { timeoutMs: 25 }),
      /Browser launch timed out/
    );

    // Wait for the late launcher promise to resolve so the cleanup hook runs.
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(lateHandleClosed, true);
    assert.equal(mgr.getSession("gemini").active, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("close and closeAll terminate every active provider and are idempotent", async () => {
  const tmpDir = makeTempDir();
  try {
    const fake = createFakeLauncher();
    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: fake,
    });

    await mgr.ensureSession("gemini");
    await mgr.ensureSession("chatgpt");
    assert.equal(mgr.getSession("gemini").active, true);
    assert.equal(mgr.getSession("chatgpt").active, true);

    await mgr.close("gemini");
    assert.equal(mgr.getSession("gemini").active, false);
    assert.equal(mgr.getSession("chatgpt").active, true);
    await mgr.close("gemini"); // idempotent
    assert.equal(fake.handles[0].closedCount, 1);

    await mgr.closeAll();
    assert.equal(mgr.getSession("chatgpt").active, false);
    assert.equal(fake.handles[1].closedCount, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("runPrompt submits prompt into page DOM and extracts stabilized assistant reply", async () => {
  const tmpDir = makeTempDir();
  try {
    let readCount = 0;
    const fake = createFakeLauncher({
      onEvaluate: (expr) => {
        if (expr.includes("redirected_to_google_signin")) {
          return {
            url: "https://gemini.google.com/app",
            signedIn: true,
            evidence: "gemini_prompt_input",
            accountEmail: null,
          };
        }
        if (expr.includes("insertText")) {
          return "button";
        }
        if (expr.includes("model-response")) {
          readCount += 1;
          if (readCount === 1) return { count: 0, text: "", streaming: false };
          if (readCount === 2) return { count: 1, text: "Hello", streaming: true };
          return { count: 1, text: "Hello from Gemini Web", streaming: false };
        }
        return null;
      },
    });

    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      launcher: fake,
    });

    const reply = await mgr.runPrompt("gemini", "Say hello", { timeoutMs: 2_000, pollMs: 15 });
    assert.equal(reply.provider, "gemini");
    assert.equal(reply.text, "Hello from Gemini Web");
    assert.ok(reply.durationMs >= 0);

    await assert.rejects(() => mgr.runPrompt("gemini", "   "), /Cannot send empty prompt/);
    await mgr.closeAll();
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("path safety rejects traversal, slashes, hidden names, and unknown providers", () => {
  const tmpDir = makeTempDir();
  try {
    const badNames = ["../etc", "..", "a/b", "a\\b", ".hidden", "", "   ", "bad\0name", "UPPER/slash", null, 42];
    for (const bad of badNames) {
      assert.throws(() => sanitizeProviderName(bad), /Invalid provider name|Provider name must be/);
      assert.throws(() => resolveProviderProfileDir(tmpDir, bad));
      assert.throws(() => resolveProviderMetaPath(tmpDir, bad));
    }

    assert.equal(sanitizeProviderName("Gemini"), "gemini");
    assert.equal(sanitizeProviderName("chat-gpt_2"), "chat-gpt_2");

    const mgr = createWebProviderSessions({
      userDataDir: tmpDir,
      providers: ["gemini", "chatgpt"],
      launcher: createFakeLauncher(),
    });
    assert.throws(() => mgr.getSession("../passwd"), /Invalid provider name/);
    assert.throws(() => mgr.getSession("claude"), /Unknown provider/);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("detectBrowserBinary and buildChromeCdpArgs configure real browser launch safely", () => {
  const headlessArgs = buildChromeCdpArgs({
    profileDir: "/tmp/test-profile",
    port: 9333,
    headless: true,
    initialUrl: "about:blank",
  });
  assert.ok(headlessArgs.includes("--user-data-dir=/tmp/test-profile"));
  assert.ok(headlessArgs.includes("--remote-debugging-port=9333"));
  assert.ok(headlessArgs.includes("--headless=new"));
  assert.ok(!headlessArgs.includes("--enable-automation"));

  const visibleArgs = buildChromeCdpArgs({
    profileDir: "/tmp/test-profile",
    port: 9334,
    headless: false,
    initialUrl: "https://gemini.google.com",
  });
  assert.ok(!visibleArgs.some((a) => a.startsWith("--headless")));
  assert.ok(visibleArgs.includes("https://gemini.google.com"));

  const detected = detectBrowserBinary();
  assert.ok(detected === null || (typeof detected === "string" && detected.length > 0));
});

async function startMockOAuthServer(httpMod) {
  const server = httpMod.createServer((req, res) => {
    const reqUrl = new URL(req.url || "/", "http://127.0.0.1");
    res.writeHead(200, { "Content-Type": "application/json" });
    if (reqUrl.pathname === "/token") {
      res.end(
        JSON.stringify({
          access_token: "mock-access-token",
          refresh_token: "mock-refresh-token",
          expires_in: 3600,
        })
      );
      return;
    }
    if (reqUrl.pathname === "/userinfo") {
      res.end(JSON.stringify({ email: "snoot@example.com" }));
      return;
    }
    res.end("{}");
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const addr = server.address();
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test("runGoogleOAuthLoopback waits for callback after immediate exit code 0 handoff", async () => {
  const { EventEmitter } = await import("node:events");
  const httpMod = await import("node:http");
  const mock = await startMockOAuthServer(httpMod);
  let callbackStatus = 0;
  try {
    await assert.rejects(
      () =>
        browserAuth.runGoogleOAuthLoopback({
          clientId: "test-client",
          clientSecret: "test-secret",
          tokenUrl: `${mock.baseUrl}/token`,
          userInfoUrl: `${mock.baseUrl}/userinfo`,
          timeoutMs: 3000,
          handoffGraceMs: 4000,
          exitGraceMs: 50,
          openInRealBrowser: (authUrl) => {
            const u = new URL(authUrl);
            const redirectUri = u.searchParams.get("redirect_uri");
            const state = u.searchParams.get("state");
            const child = new EventEmitter();
            child.stderr = new EventEmitter();
            setTimeout(() => child.emit("exit", 0, null), 10);
            setTimeout(() => {
              httpMod.get(`${redirectUri}?code=ok-code&state=${encodeURIComponent(state)}`, (r) => {
                callbackStatus = r.statusCode || 0;
                r.resume();
              });
            }, 120);
            return { child, close: async () => {} };
          },
          openSystemBrowser: () => {
            throw new Error("should not fall back on exit code 0 handoff");
          },
        }),
      (err) => {
        // Reaching the HTTPS token exchange (instead of aborting on browser exit) confirms handoff succeeded.
        assert.doesNotMatch(err.message, /Browser closed before Google OAuth completed/);
        assert.match(err.message, /EPROTO|wrong version number/);
        return true;
      }
    );
    assert.equal(callbackStatus, 200);
  } finally {
    await mock.close();
  }
});

test("runGoogleOAuthLoopback falls back to system browser on immediate non-zero exit", async () => {
  const { EventEmitter } = await import("node:events");
  const httpMod = await import("node:http");
  const mock = await startMockOAuthServer(httpMod);
  let fallbackCalls = 0;
  let callbackStatus = 0;
  try {
    await assert.rejects(
      () =>
        browserAuth.runGoogleOAuthLoopback({
          clientId: "test-client",
          clientSecret: "test-secret",
          tokenUrl: `${mock.baseUrl}/token`,
          userInfoUrl: `${mock.baseUrl}/userinfo`,
          timeoutMs: 3000,
          handoffGraceMs: 4000,
          exitGraceMs: 50,
          openInRealBrowser: () => {
            const child = new EventEmitter();
            child.stderr = new EventEmitter();
            setTimeout(() => {
              child.stderr.emit("data", Buffer.from("profile locked"));
              child.emit("exit", 1, null);
            }, 10);
            return { child, close: async () => {} };
          },
          openSystemBrowser: (authUrl) => {
            fallbackCalls += 1;
            const u = new URL(authUrl);
            const redirectUri = u.searchParams.get("redirect_uri");
            const state = u.searchParams.get("state");
            setTimeout(() => {
              httpMod.get(`${redirectUri}?code=fb-code&state=${encodeURIComponent(state)}`, (r) => {
                callbackStatus = r.statusCode || 0;
                r.resume();
              });
            }, 60);
            return { fallback: true, close: async () => {} };
          },
        }),
      (err) => {
        assert.doesNotMatch(err.message, /Browser closed before Google OAuth completed/);
        assert.match(err.message, /EPROTO|wrong version number/);
        return true;
      }
    );
    assert.equal(fallbackCalls, 1);
    assert.equal(callbackStatus, 200);
  } finally {
    await mock.close();
  }
});

test("runGoogleOAuthLoopback still rejects when user closes browser after handoff grace period", async () => {
  const { EventEmitter } = await import("node:events");
  await assert.rejects(
    () =>
      browserAuth.runGoogleOAuthLoopback({
        clientId: "test-client",
        clientSecret: "test-secret",
        timeoutMs: 3000,
        handoffGraceMs: 25,
        exitGraceMs: 40,
        openInRealBrowser: () => {
          const child = new EventEmitter();
          child.stderr = new EventEmitter();
          setTimeout(() => child.emit("exit", 0, null), 60);
          return { child, close: async () => {} };
        },
        openSystemBrowser: () => {
          throw new Error("should not fall back after handoff grace period");
        },
      }),
    /Browser closed before Google OAuth completed/
  );
});
