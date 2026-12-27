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
