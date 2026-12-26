import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const personaMod = require("../patches/antigravity/personaMod.js");

function makeTmpStore(prefix = "mm-cooldown-") {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  return {
    dir,
    authPath: path.join(dir, "minimax-auth.json"),
    accountsPath: path.join(dir, "minimax-accounts.json"),
    cleanup: () => fs.rmSync(dir, { recursive: true, force: true }),
  };
}

function seedAccount(mgr, accountsPath, { label, token, fiveHourPct, weeklyPct, fiveHourReset, weeklyReset, setActive = false }) {
  const acct = mgr.addOrUpdateAccount({
    label,
    region: "en",
    authMode: "oauth",
    accessToken: token,
    refreshToken: `ref_${token}`,
    expiresAtMs: Date.now() + 3_600_000,
    setActive,
  });
  const store = JSON.parse(fs.readFileSync(accountsPath, "utf8"));
  const target = store.accounts.find((a) => a.id === acct.id);
  if (fiveHourPct !== undefined || weeklyPct !== undefined) {
    target.quota = {
      modelName: "general",
      fiveHour: fiveHourPct !== undefined ? {
        remainingFraction: fiveHourPct / 100,
        remainingPercent: fiveHourPct,
        resetTime: fiveHourReset || new Date(Date.now() + 4 * 3_600_000).toISOString(),
      } : null,
      weekly: weeklyPct !== undefined ? {
        remainingFraction: weeklyPct / 100,
        remainingPercent: weeklyPct,
        resetTime: weeklyReset || new Date(Date.now() + 5 * 24 * 3_600_000).toISOString(),
      } : null,
    };
  }
  fs.writeFileSync(accountsPath, JSON.stringify(store));
  return acct;
}

test("classifyMinimaxError differentiates 1039 TPM, 2056 quota exhaustion, 401, and 2013 400", () => {
  const tpm = personaMod.classifyMinimaxError(
    429,
    '{"type":"error","error":{"type":"rate_limit_error","message":"rate limit exceeded(TPM) (1039)"}}'
  );
  assert.equal(tpm.kind, "tpm_limit");
  assert.equal(tpm.code, "1039");
  assert.ok(tpm.defaultCooldownMs >= 5_000 && tpm.defaultCooldownMs <= 15_000);

  const quota = personaMod.classifyMinimaxError(
    429,
    '{"type":"error","error":{"type":"rate_limit_error","message":"Token Plan usage limit reached: Upgrade your Token Plan or purchase Credits for more usage. (2056)"}}'
  );
  assert.equal(quota.kind, "quota_exhausted");
  assert.equal(quota.code, "2056");
  assert.ok(quota.defaultCooldownMs >= 30 * 60_000);

  const invalid = personaMod.classifyMinimaxError(
    400,
    '{"type":"error","error":{"type":"invalid_request_error","message":"invalid params, 400 (2013)"}}'
  );
  assert.equal(invalid.kind, "invalid_params");
  assert.equal(invalid.code, "2013");
  assert.equal(invalid.defaultCooldownMs, 0);

  const auth = personaMod.classifyMinimaxError(401, "unauthorized");
  assert.equal(auth.kind, "auth_error");
  assert.ok(auth.defaultCooldownMs > 0);

  const balance = personaMod.classifyMinimaxError(402, '{"error":"insufficient balance (1008)"}');
  assert.equal(balance.kind, "quota_exhausted");
  assert.equal(balance.code, "1008");
  assert.ok(balance.defaultCooldownMs >= 30 * 60_000);
});

test("expired OAuth account failing refresh is marked auth_expired and excluded from readyCount", async () => {
  const tmp = makeTmpStore("mm-expired-");
  try {
    const nowMs = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        text: async () => '{"error":"invalid_grant"}',
        json: async () => ({ error: "invalid_grant" }),
      }),
    });
    const acct = mgr.addOrUpdateAccount({
      label: "DeadOAuth",
      region: "en",
      authMode: "oauth",
      accessToken: "expired_tok",
      refreshToken: "dead_ref",
      expiresAtMs: nowMs - 60_000,
      setActive: true,
    });
    const candidates = await mgr.getCandidateAccounts("en");
    assert.equal(candidates.length, 0);
    const pool = mgr.getPoolStatus("en");
    assert.equal(pool.readyCount, 0);
    assert.equal(pool.authExpiredCount, 1);
    assert.equal(pool.reason, "auth_expired");
    const listed = mgr.listAccounts("en");
    const target = listed.accounts.find((a) => a.id === acct.id);
    assert.equal(target.cooldownReason, "auth_expired");
  } finally {
    tmp.cleanup();
  }
});

test("1039 TPM sets a short cooldown and rotates without marking sibling accounts", async () => {
  const tmp = makeTmpStore("mm-tpm-");
  try {
    let nowMs = 1_700_000_000_000;
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });
    const a1 = seedAccount(mgr, tmp.accountsPath, {
      label: "A1",
      token: "tok_a1",
      fiveHourPct: 88,
      weeklyPct: 97,
      setActive: true,
    });
    const a2 = seedAccount(mgr, tmp.accountsPath, {
      label: "A2",
      token: "tok_a2",
      fiveHourPct: 75,
      weeklyPct: 80,
    });

    // Even if a caller passes a long duration (e.g. 60s), tpm_limit caps it to <= 15s.
    mgr.markAccountCooldown(a1.id, 60_000, { reason: "tpm_limit" });

    const listed = mgr.listAccounts("en");
    const s1 = listed.accounts.find((a) => a.id === a1.id);
    const s2 = listed.accounts.find((a) => a.id === a2.id);

    assert.equal(s1.inCooldown, true);
    assert.equal(s1.cooldownReason, "tpm_limit");
    assert.ok(s1.cooldownUntilMs > nowMs);
    assert.ok(s1.cooldownUntilMs - nowMs <= 15_000);

    // Sibling account must NOT be affected.
    assert.equal(s2.inCooldown, false);
    assert.equal(s2.cooldownUntilMs, 0);

    // Candidate selection skips cooling a1 and returns healthy a2.
    const candidates = await mgr.getCandidateAccounts("en");
    assert.deepEqual(candidates.map((c) => c.id), [a2.id]);

    // After 16s, a1 automatically leaves cooldown.
    nowMs += 16_000;
    const listedAfter = mgr.listAccounts("en");
    assert.equal(listedAfter.accounts.find((a) => a.id === a1.id).inCooldown, false);
  } finally {
    tmp.cleanup();
  }
});

test("2056 quota exhaustion excludes exhausted account and avoids tight retry loops", async () => {
  const tmp = makeTmpStore("mm-quota-2056-");
  try {
    const nowMs = Date.now();
    const fiveHourReset = new Date(nowMs + 2 * 3_600_000).toISOString();
    const weeklyReset = new Date(nowMs + 6 * 24 * 3_600_000).toISOString();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => nowMs,
    });

    // Mirrors real observed fleet:
    // weekly 0% (exhausted), 5h 0% (exhausted), healthy 88%/97%
    const aWeeklyZero = seedAccount(mgr, tmp.accountsPath, {
      label: "WeeklyZero",
      token: "tok_wz",
      fiveHourPct: 78,
      weeklyPct: 0,
      weeklyReset,
    });
    const aFiveZero = seedAccount(mgr, tmp.accountsPath, {
      label: "FiveZero",
      token: "tok_fz",
      fiveHourPct: 0,
      weeklyPct: 29,
      fiveHourReset,
    });
    const aHealthy = seedAccount(mgr, tmp.accountsPath, {
      label: "Healthy",
      token: "tok_ok",
      fiveHourPct: 88,
      weeklyPct: 97,
      setActive: true,
    });

    assert.equal(personaMod.isQuotaExhausted(mgr.listAccounts("en").accounts.find((a) => a.id === aWeeklyZero.id), nowMs), true);
    assert.equal(personaMod.isQuotaExhausted(mgr.listAccounts("en").accounts.find((a) => a.id === aFiveZero.id), nowMs), true);
    assert.equal(personaMod.isQuotaExhausted(mgr.listAccounts("en").accounts.find((a) => a.id === aHealthy.id), nowMs), false);

    // Exhausted accounts are excluded even without cooldownUntilMs set.
    const candidates1 = await mgr.getCandidateAccounts("en");
    assert.deepEqual(candidates1.map((c) => c.id), [aHealthy.id]);

    // Marking quota_exhausted uses a long backoff (not 60s).
    mgr.markAccountCooldown(aWeeklyZero.id, 60_000, { reason: "quota_exhausted" });
    const sWz = mgr.listAccounts("en").accounts.find((a) => a.id === aWeeklyZero.id);
    assert.equal(sWz.cooldownReason, "quota_exhausted");
    assert.ok(sWz.cooldownUntilMs - nowMs >= 30 * 60_000);

    // If the last healthy account hits 2056 quota_exhausted, pool returns empty
    // and getPoolStatus reports quota_exhausted with a clean backoff instead of tight-looping.
    mgr.markAccountCooldown(aHealthy.id, undefined, { reason: "quota_exhausted" });
    const candidates2 = await mgr.getCandidateAccounts("en");
    assert.deepEqual(candidates2, []);

    const status = mgr.getPoolStatus("en");
    assert.equal(status.totalPooled, 3);
    assert.equal(status.readyCount, 0);
    assert.equal(status.exhaustedCount, 2);
    assert.equal(status.reason, "quota_exhausted");
    assert.ok(status.retryAfterMs >= 30 * 60_000);
  } finally {
    tmp.cleanup();
  }
});

test("handleMinimaxProxyRequest returns classified metadata for 1039/2056 and does not trigger cooldown on 2013 400", async () => {
  const mkRes = () => {
    const out = { statusCode: 0, headers: {}, body: "", headersSent: false, writableEnded: false, destroyed: false };
    out.writeHead = (code, h) => {
      out.statusCode = code;
      out.headers = h || {};
      out.headersSent = true;
    };
    out.end = (chunk) => {
      if (chunk) out.body += String(chunk);
      out.writableEnded = true;
    };
    return out;
  };
  const baseBody = Buffer.from(
    JSON.stringify({
      model: "MiniMax-M3.1-Flash",
      contents: [{ role: "user", parts: [{ text: "hi" }] }],
    })
  );

  // 1039 TPM
  const res1039 = mkRes();
  const r1039 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: baseBody,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    region: "en",
    req: null,
    res: res1039,
    skipWriteOnStatus: [429, 401],
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      headers: { get: () => "" },
      text: async () => '{"type":"error","error":{"type":"rate_limit_error","message":"rate limit exceeded(TPM) (1039)"}}',
    }),
  });
  assert.equal(r1039.statusCode, 429);
  assert.equal(r1039.errorKind, "tpm_limit");
  assert.equal(r1039.errorCode, "1039");
  assert.ok(r1039.retryAfterMs >= 5_000 && r1039.retryAfterMs <= 15_000);

  // 2056 quota exhaustion
  const res2056 = mkRes();
  const r2056 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: baseBody,
    persona: null,
    modelId: "MiniMax-M3.1-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    region: "en",
    req: null,
    res: res2056,
    skipWriteOnStatus: [429, 401],
    fetchImpl: async () => ({
      ok: false,
      status: 429,
      headers: { get: () => "" },
      text: async () =>
        '{"type":"error","error":{"type":"rate_limit_error","message":"Token Plan usage limit reached: Upgrade your Token Plan or purchase Credits for more usage. (2056)"}}',
    }),
  });
  assert.equal(r2056.statusCode, 429);
  assert.equal(r2056.errorKind, "quota_exhausted");
  assert.equal(r2056.errorCode, "2056");
  assert.ok(r2056.retryAfterMs >= 30 * 60_000);

  // 2013 400 must NOT be marked retryable (never enters account cooldown)
  const res2013 = mkRes();
  const r2013 = await personaMod.handleMinimaxProxyRequest({
    reqUrl: "/v1internal:generateContent",
    reqBody: baseBody,
    persona: null,
    modelId: "DeepSeek-Flash",
    authMode: "oauth",
    accessToken: "tok_test",
    region: "en",
    req: null,
    res: res2013,
    skipWriteOnStatus: [429, 401],
    fetchImpl: async () => ({
      ok: false,
      status: 400,
      headers: { get: () => "" },
      text: async () => '{"type":"error","error":{"type":"invalid_request_error","message":"invalid params, 400 (2013)"}}',
    }),
  });
  assert.equal(r2013.statusCode, 400);
  assert.equal(Boolean(r2013.retryable), false);
});

test("account selection prefers healthy/high-quota account when active is exhausted or <=5%", async () => {
  const tmp = makeTmpStore("mm-select-");
  try {
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
    });
    const aLow = seedAccount(mgr, tmp.accountsPath, {
      label: "Low",
      token: "tok_low",
      fiveHourPct: 3,
      weeklyPct: 50,
      setActive: true,
    });
    const aMid = seedAccount(mgr, tmp.accountsPath, {
      label: "Mid",
      token: "tok_mid",
      fiveHourPct: 40,
      weeklyPct: 45,
    });
    const aHigh = seedAccount(mgr, tmp.accountsPath, {
      label: "High",
      token: "tok_high",
      fiveHourPct: 88,
      weeklyPct: 97,
    });
    const aExhausted = seedAccount(mgr, tmp.accountsPath, {
      label: "Exhausted",
      token: "tok_ex",
      fiveHourPct: 90,
      weeklyPct: 0,
    });

    const candidates = await mgr.getCandidateAccounts("en");
    assert.deepEqual(
      candidates.map((c) => c.id),
      [aHigh.id, aMid.id, aLow.id]
    );
    assert.equal(candidates.some((c) => c.id === aExhausted.id), false);
  } finally {
    tmp.cleanup();
  }
});

test("markAccountCooldown keeps auth_expired cooled for at least 1h and advances activeAccountId", async () => {
  const tmp = makeTmpStore("mm-auth-cd-");
  try {
    const baseNow = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => baseNow,
    });
    const a1 = seedAccount(mgr, tmp.accountsPath, { label: "A1", token: "tok1", setActive: true });
    const a2 = seedAccount(mgr, tmp.accountsPath, { label: "A2", token: "tok2" });

    mgr.markAccountCooldown(a1.id, 10_000, { reason: "auth_expired" });
    const listed = mgr.listAccounts("en");
    assert.equal(listed.activeAccountId, a2.id, "activeAccountId should advance to healthy pooled account");
    const s1 = listed.accounts.find((a) => a.id === a1.id);
    assert.equal(s1.cooldownReason, "auth_expired");
    assert.ok(s1.cooldownUntilMs - baseNow >= 60 * 60_000, "auth_expired must stay cooled for at least 1h, not 15s");
  } finally {
    tmp.cleanup();
  }
});

test("markAccountCooldown advances activeAccountId on quota_exhausted", async () => {
  const tmp = makeTmpStore("mm-quota-advance-");
  try {
    const baseNow = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => baseNow,
    });
    const a1 = seedAccount(mgr, tmp.accountsPath, { label: "A1", token: "tok1", setActive: true });
    const a2 = seedAccount(mgr, tmp.accountsPath, { label: "A2", token: "tok2" });

    mgr.markAccountCooldown(a1.id, 30 * 60_000, { reason: "quota_exhausted" });
    assert.equal(mgr.listAccounts("en").activeAccountId, a2.id);
  } finally {
    tmp.cleanup();
  }
});

test("getCandidateAccounts cools invalid_grant refresh errors for >=1h even before expiry", async () => {
  const tmp = makeTmpStore("mm-invalid-grant-");
  try {
    const baseNow = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => baseNow,
      fetchImpl: async () => ({
        ok: false,
        status: 400,
        json: async () => ({ error: "invalid_grant", error_description: "revoked" }),
        text: async () => '{"error":"invalid_grant","error_description":"revoked"}',
      }),
    });
    const a1 = mgr.addOrUpdateAccount({
      label: "Revoked",
      region: "en",
      authMode: "oauth",
      accessToken: "tok_revoked",
      refreshToken: "ref_revoked",
      expiresAtMs: baseNow + 30_000,
      setActive: true,
    });
    const a2 = seedAccount(mgr, tmp.accountsPath, { label: "Healthy", token: "tok_healthy" });

    const candidates = await mgr.getCandidateAccounts("en");
    assert.deepEqual(candidates.map((c) => c.id), [a2.id]);
    const listed = mgr.listAccounts("en");
    const s1 = listed.accounts.find((a) => a.id === a1.id);
    assert.equal(s1.cooldownReason, "auth_expired");
    assert.ok(s1.cooldownUntilMs - baseNow >= 60 * 60_000);
    assert.equal(listed.activeAccountId, a2.id);
  } finally {
    tmp.cleanup();
  }
});

test("addOrUpdateAccount clears stale auth_expired cooldown on fresh credentials", () => {
  const tmp = makeTmpStore("mm-reauth-");
  try {
    const baseNow = Date.now();
    const mgr = personaMod.createMinimaxLoginManager({
      authPath: tmp.authPath,
      accountsPath: tmp.accountsPath,
      homeDir: tmp.dir,
      now: () => baseNow,
    });
    const a1 = seedAccount(mgr, tmp.accountsPath, { label: "A1", token: "tok_old", setActive: true });
    mgr.markAccountCooldown(a1.id, 60 * 60_000, { reason: "auth_expired" });

    mgr.addOrUpdateAccount({
      id: a1.id,
      label: "A1",
      region: "en",
      authMode: "oauth",
      accessToken: "tok_new",
      refreshToken: "ref_new",
      expiresAtMs: baseNow + 3_600_000,
    });
    const s1 = mgr.listAccounts("en").accounts.find((a) => a.id === a1.id);
    assert.equal(s1.cooldownUntilMs, 0);
    assert.equal(s1.cooldownReason, "");
  } finally {
    tmp.cleanup();
  }
});
