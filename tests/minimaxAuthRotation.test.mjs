import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");
const LIVE_JS_PATH = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../patches/antigravity/live.js");

test("markAccountCooldown(auth_expired) persists authExpired, rotates activeId, and excludes dead account from candidates", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-auth-rot-"));
  let fakeNow = 1_800_000_000_000;
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath: path.join(dir, "minimax-accounts.json"),
      now: () => fakeNow,
    });

    const a1 = mgr.addOrUpdateAccount({
      email: "first@example.com",
      label: "first@example.com",
      accessToken: "tok-1",
      refreshToken: "ref-1",
      expiresAtMs: fakeNow + 86_400_000,
      inPool: true,
      setActive: true,
    });
    const a2 = mgr.addOrUpdateAccount({
      email: "second@example.com",
      label: "second@example.com",
      accessToken: "tok-2",
      refreshToken: "ref-2",
      expiresAtMs: fakeNow + 86_400_000,
      inPool: true,
    });

    assert.equal(mgr.listAccounts().activeAccountId, a1.id);

    mgr.markAccountCooldown(a1.id, 60_000, { reason: "auth_expired", errorCode: "HTTP_401" });

    const listed = mgr.listAccounts();
    assert.equal(listed.activeAccountId, a2.id, "activeAccountId should auto-rotate to healthy pooled account");
    const firstSummary = listed.accounts.find((a) => a.id === a1.id);
    assert.equal(firstSummary.authExpired, true);
    assert.equal(firstSummary.authExpiredReason, "HTTP_401");

    // Even after the cooldown window passes, authExpired stays true until re-authenticated.
    fakeNow = Math.max(fakeNow + 120_000, (firstSummary.cooldownUntilMs || fakeNow) + 1_000);
    const listedAfter = mgr.listAccounts();
    const firstAfter = listedAfter.accounts.find((a) => a.id === a1.id);
    assert.equal(firstAfter.authExpired, true);
    assert.equal(firstAfter.inCooldown, false);

    const candidates = await mgr.getCandidateAccounts("en");
    assert.deepEqual(
      candidates.map((c) => c.id),
      [a2.id],
      "expired account must not be returned ahead of or alongside healthy accounts"
    );

    // Re-authenticating clears authExpired and cooldown.
    mgr.addOrUpdateAccount({
      email: "first@example.com",
      label: "first@example.com",
      accessToken: "tok-1-fresh",
      refreshToken: "ref-1-fresh",
      expiresAtMs: fakeNow + 3_600_000,
      inPool: true,
    });
    const healed = mgr.listAccounts().accounts.find((a) => a.id === a1.id);
    assert.equal(healed.authExpired, false);
    assert.equal(healed.inCooldown, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("live.js renders Auth expired badge on MiniMax account rows", () => {
  const src = fs.readFileSync(LIVE_JS_PATH, "utf8");
  assert.match(src, /const isAuthExpired =[\s\S]{0,200}cooldownReason === "auth_expired"/);
  assert.match(src, /addBadge\("agy-acct-badge--suspended", "Auth expired"\)/);
});

test("transient OAuth refresh timeout does not mark authExpired and rotates cleanly to healthy sibling", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-refresh-timeout-"));
  const fakeNow = 1_800_000_000_000;
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath: path.join(dir, "minimax-accounts.json"),
      now: () => fakeNow,
      fetchImpl: async () => {
        const err = new Error("timeout");
        err.name = "TimeoutError";
        throw err;
      },
    });
    const a1 = mgr.addOrUpdateAccount({
      email: "timeout@example.com",
      label: "timeout@example.com",
      accessToken: "tok-old",
      refreshToken: "ref-1",
      expiresAtMs: fakeNow - 60_000,
      inPool: true,
      setActive: true,
    });
    const a2 = mgr.addOrUpdateAccount({
      email: "healthy@example.com",
      label: "healthy@example.com",
      accessToken: "tok-ok",
      refreshToken: "ref-2",
      expiresAtMs: fakeNow + 86_400_000,
      inPool: true,
    });

    const candidates = await mgr.getCandidateAccounts("en");
    assert.deepEqual(candidates.map((c) => c.id), [a2.id]);
    const s1 = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(s1.authExpired, false);
    assert.equal(s1.cooldownReason, "rate_limit");
    assert.equal(s1.inCooldown, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("getCandidateAccounts recovers authExpired account after cooldown elapses when refresh succeeds", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-auth-recover-"));
  let fakeNow = 1_800_000_000_000;
  let shouldSucceed = false;
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath: path.join(dir, "minimax-accounts.json"),
      now: () => fakeNow,
      fetchImpl: async () => {
        if (!shouldSucceed) {
          return {
            ok: false,
            status: 400,
            json: async () => ({ error: "invalid_grant", error_description: "expired" }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            access_token: "tok-recovered",
            refresh_token: "ref-recovered",
            token_type: "Bearer",
            expires_in: 3600,
          }),
        };
      },
    });
    const a1 = mgr.addOrUpdateAccount({
      email: "only@example.com",
      label: "only@example.com",
      accessToken: "tok-dead",
      refreshToken: "ref-1",
      expiresAtMs: fakeNow - 60_000,
      inPool: true,
      setActive: true,
    });

    const firstTry = await mgr.getCandidateAccounts("en");
    assert.deepEqual(firstTry, []);
    const sDead = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(sDead.authExpired, true);
    assert.equal(sDead.authExpiredReason, "expired");

    // Advance past cooldown and let refresh succeed.
    fakeNow = (sDead.cooldownUntilMs || fakeNow) + 1_000;
    shouldSucceed = true;
    const recovered = await mgr.getCandidateAccounts("en");
    assert.deepEqual(recovered.map((c) => c.id), [a1.id]);
    assert.equal(recovered[0].accessToken, "tok-recovered");
    const sHealed = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(sHealed.authExpired, false);
    assert.equal(sHealed.inCooldown, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("importAccountsBundle keeps higher-expiresAtMs refreshToken when incoming has newer updatedAtMs from quota fetch", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-bundle-merge-"));
  const fakeNow = 1_800_000_000_000;
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath: path.join(dir, "minimax-accounts.json"),
      now: () => fakeNow,
    });
    const localAcct = mgr.addOrUpdateAccount({
      email: "user@example.com",
      label: "user@example.com",
      accountId: "acct-123",
      accessToken: "tok-rotated",
      refreshToken: "ref-rotated",
      expiresAtMs: fakeNow + 12 * 3_600_000,
      updatedAtMs: fakeNow,
      inPool: true,
    });

    mgr.importAccountsBundle({
      version: 1,
      activeId: localAcct.id,
      accounts: [
        {
          id: localAcct.id,
          email: "user@example.com",
          accountId: "acct-123",
          authMode: "oauth",
          accessToken: "tok-stale",
          refreshToken: "ref-stale",
          expiresAtMs: fakeNow + 3_600_000,
          updatedAtMs: fakeNow + 60_000,
          quota: { modelName: "general", fiveHour: { remainingPercent: 77 } },
        },
      ],
    });

    const exported = mgr.exportAccountsBundle();
    const after = exported.accounts.find((a) => a.id === localAcct.id);
    assert.equal(after.accessToken, "tok-rotated");
    assert.equal(after.refreshToken, "ref-rotated");
    assert.equal(after.expiresAtMs, fakeNow + 12 * 3_600_000);
    assert.equal(after.quota?.fiveHour?.remainingPercent, 77);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshAccountIfNeeded re-reads disk and skips upstream fetch when another process rotated tokens", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-disk-recheck-"));
  const fakeNow = 1_800_000_000_000;
  let fetchCalls = 0;
  try {
    const accountsPath = path.join(dir, "minimax-accounts.json");
    const authPath = path.join(dir, "minimax-auth.json");
    const mgr1 = personaMod.createMinimaxLoginManager({
      authPath,
      accountsPath,
      now: () => fakeNow,
      fetchImpl: async () => {
        fetchCalls += 1;
        throw new Error("should not call upstream when disk already holds rotated token");
      },
    });
    const stale = mgr1.addOrUpdateAccount({
      email: "race@example.com",
      label: "race@example.com",
      accessToken: "tok-old",
      refreshToken: "ref-old",
      expiresAtMs: fakeNow + 30_000,
      inPool: true,
    });

    // Simulate another process rotating the token on disk before mgr1 checks inside the lock.
    const store = JSON.parse(fs.readFileSync(accountsPath, "utf8"));
    store.accounts[0].accessToken = "tok-other-proc";
    store.accounts[0].refreshToken = "ref-other-proc";
    store.accounts[0].expiresAtMs = fakeNow + 12 * 3_600_000;
    fs.writeFileSync(accountsPath, JSON.stringify(store, null, 2));

    const refreshed = await mgr1.getCandidateAccounts("en");
    assert.equal(fetchCalls, 0);
    assert.equal(refreshed.length, 1);
    assert.equal(refreshed[0].id, stale.id);
    assert.equal(refreshed[0].accessToken, "tok-other-proc");
    assert.equal(refreshed[0].refreshToken, "ref-other-proc");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("onTokensUpdated fires after refresh and refreshExpiringAccounts rotates tokens within margin", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-proactive-refresh-"));
  const fakeNow = 1_800_000_000_000;
  const updated = [];
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath: path.join(dir, "minimax-accounts.json"),
      now: () => fakeNow,
      onTokensUpdated: (info) => updated.push(info),
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: "tok-proactive",
          refresh_token: "ref-proactive",
          token_type: "Bearer",
          expires_in: 43200,
        }),
      }),
    });
    const expiring = mgr.addOrUpdateAccount({
      email: "expiring@example.com",
      label: "expiring@example.com",
      accessToken: "tok-soon",
      refreshToken: "ref-soon",
      expiresAtMs: fakeNow + 30 * 60_000,
      inPool: true,
    });
    const farFuture = mgr.addOrUpdateAccount({
      email: "fresh@example.com",
      label: "fresh@example.com",
      accessToken: "tok-far",
      refreshToken: "ref-far",
      expiresAtMs: fakeNow + 8 * 3_600_000,
      inPool: true,
    });

    updated.length = 0;
    const results = await mgr.refreshExpiringAccounts("en", 60 * 60_000);
    assert.deepEqual(
      results.map((r) => ({ id: r.id, ok: r.ok })),
      [{ id: expiring.id, ok: true }]
    );
    assert.equal(updated.length, 1);
    assert.equal(updated[0].id, expiring.id);
    const exported = mgr.exportAccountsBundle();
    assert.equal(exported.accounts.find((a) => a.id === expiring.id).refreshToken, "ref-proactive");
    assert.equal(exported.accounts.find((a) => a.id === farFuture.id).refreshToken, "ref-far");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshExpiringAccounts also refreshes unpooled (inPool: false) OAuth accounts", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-unpooled-refresh-"));
  const fakeNow = 1_800_000_000_000;
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath: path.join(dir, "minimax-accounts.json"),
      now: () => fakeNow,
      fetchImpl: async () => ({
        ok: true,
        status: 200,
        json: async () => ({
          access_token: "tok-backup-fresh",
          refresh_token: "ref-backup-fresh",
          token_type: "Bearer",
          expires_in: 43200,
        }),
      }),
    });
    const backup = mgr.addOrUpdateAccount({
      email: "backup@example.com",
      label: "backup@example.com",
      accessToken: "tok-backup-old",
      refreshToken: "ref-backup-old",
      expiresAtMs: fakeNow + 30 * 60_000,
      inPool: false,
    });

    const results = await mgr.refreshExpiringAccounts("en", 4 * 60 * 60_000);
    assert.deepEqual(
      results.map((r) => ({ id: r.id, ok: r.ok })),
      [{ id: backup.id, ok: true }]
    );
    const exported = mgr.exportAccountsBundle();
    const after = exported.accounts.find((a) => a.id === backup.id);
    assert.equal(after.inPool, false);
    assert.equal(after.accessToken, "tok-backup-fresh");
    assert.equal(after.refreshToken, "ref-backup-fresh");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("refreshAccountIfNeeded recovers when another host rotated single-use refresh token on disk mid-flight", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-mm-midflight-rotate-"));
  const fakeNow = 1_800_000_000_000;
  const accountsPath = path.join(dir, "minimax-accounts.json");
  let fetchCalls = 0;
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: path.join(dir, "minimax-auth.json"),
      accountsPath,
      now: () => fakeNow,
      fetchImpl: async () => {
        fetchCalls += 1;
        // Simulate another host writing a newly rotated token while our refresh call is in flight.
        const store = JSON.parse(fs.readFileSync(accountsPath, "utf8"));
        store.accounts[0].accessToken = "tok-remote-host";
        store.accounts[0].refreshToken = "ref-remote-host";
        store.accounts[0].expiresAtMs = fakeNow + 12 * 3_600_000;
        store.accounts[0].authExpired = false;
        fs.writeFileSync(accountsPath, JSON.stringify(store, null, 2));
        return {
          ok: false,
          status: 400,
          json: async () => ({ error: "invalid_grant", error_description: "refresh token already used" }),
        };
      },
    });
    const acct = mgr.addOrUpdateAccount({
      email: "shared@example.com",
      label: "shared@example.com",
      accessToken: "tok-old",
      refreshToken: "ref-old",
      expiresAtMs: fakeNow + 10 * 60_000,
      inPool: true,
    });

    const recovered = await mgr.forceRefreshAccount(acct.id);
    assert.equal(fetchCalls, 1);
    assert.ok(recovered);
    assert.equal(recovered.id, acct.id);
    assert.equal(recovered.accessToken, "tok-remote-host");
    assert.equal(recovered.refreshToken, "ref-remote-host");
    assert.equal(recovered.authExpired, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
