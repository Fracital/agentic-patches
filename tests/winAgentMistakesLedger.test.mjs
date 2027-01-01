import test from "node:test";
import assert from "node:assert/strict";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const PARENT_WORKSPACE = path.resolve(REPO_ROOT, "..");

const winLedger = require(path.join(REPO_ROOT, "patches/antigravity/winAgentMistakesLedger.js"));
const policer = require(path.join(REPO_ROOT, "patches/antigravity/orchestratorPolicer.js"));

function sha256(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex").toUpperCase();
}

test("orchestratorPolicer.js removes original inline ledger definitions and delegates to winAgentMistakesLedger.js", () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/orchestratorPolicer.js"), "utf8");
  const removedDefs = [
    "function formatMistakeLedgerEntry(",
    "function appendMistakeToLedger(",
    "function parseMistakesLedger(",
    "function readMistakesLedger(",
    "function tokenizeForRelevance(",
    "function selectRelevantPreventionRules(",
    "function buildPreventionRulesBlock(",
    "function injectPreventionRulesIntoBrief(",
    'const PREVENTION_RULES_OPEN_TAG = "<prevention_rules>";',
    'const PREVENTION_RULES_CLOSE_TAG = "</prevention_rules>";',
  ];
  for (const def of removedDefs) {
    assert.equal(src.includes(def), false, `orchestratorPolicer.js must not retain original definition: ${def}`);
  }
  assert.ok(src.includes('require("./winAgentMistakesLedger.js")'), "must delegate to winAgentMistakesLedger.js");
  assert.equal(policer.appendMistakeToLedger, winLedger.appendMistakeToLedger);
  assert.equal(policer.readMistakesLedger, winLedger.readMistakesLedger);
  assert.equal(policer.injectPreventionRulesIntoBrief, winLedger.injectPreventionRulesIntoBrief);
});

test("deployed MAIN and REF winAgentMistakesLedger.js and orchestratorPolicer.js match repo HEAD", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));
  if (dirs.length === 0) return;

  for (const dir of dirs) {
    for (const f of ["winAgentMistakesLedger.js", "orchestratorPolicer.js"]) {
      const repoFile = path.join(REPO_ROOT, "patches/antigravity", f);
      const depFile = path.join(dir, f);
      assert.ok(fs.existsSync(depFile), `missing deployed file: ${depFile}`);
      assert.equal(sha256(depFile), sha256(repoFile), `SHA-256 mismatch for ${depFile}`);
    }
  }
});

test("winAgentMistakesLedger resolves child repo ledgers from parent workspace and is no-op on empty dir", () => {
  const brief = "Task: Fix askUserQuestion.js hover tooltip and verify live.js deployed bundle.";
  const fromParent = winLedger.injectPreventionRulesIntoBrief(brief, {
    workspaceRoot: PARENT_WORKSPACE,
    taskType: "bugfix",
  });
  assert.ok(fromParent.includes("<prevention_rules>"), "must discover child repo ledger from parent workspace");
  assert.ok(fromParent.includes("</prevention_rules>"));
  assert.ok(fromParent.length > brief.length);

  const emptyDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-win-empty-"));
  try {
    const outEmpty = winLedger.injectPreventionRulesIntoBrief(brief, { workspaceRoot: emptyDir, repos: [] });
    assert.equal(outEmpty, brief);
  } finally {
    fs.rmSync(emptyDir, { recursive: true, force: true });
  }
});

test("winAgentMistakesLedger supports BOM-free append/parse roundtrip, top-5 cap, and EBUSY retry", () => {
  const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "agy-win-ledger-"));
  try {
    const realLedger = path.join(REPO_ROOT, "AGENT_MISTAKES.md");
    const tempLedger = path.join(tempRoot, "AGENT_MISTAKES.md");
    const realHashBefore = sha256(realLedger);

    // Prepend a UTF-8 BOM to verify BOM-free normalization
    fs.writeFileSync(tempLedger, "\uFEFF" + fs.readFileSync(realLedger, "utf8"), "utf8");
    const beforeCount = winLedger.readMistakesLedger(tempRoot).length;
    assert.ok(beforeCount >= 25);

    const res = winLedger.appendMistakeToLedger(tempRoot, {
      date: "2027-01-01",
      title: "Win32 ledger roundtrip smoke test",
      whatWentWrong: "Synthetic entry appended to temp copy only.",
      symptom: "Temp roundtrip test check.",
      rootCause: "Testing winAgentMistakesLedger write path.",
      fixOrRule: "Remove temp directory after test.",
      prevention: "Keep write tests strictly on temp copies.",
    });
    assert.equal(res.ok, true);
    assert.equal(res.appended, true);

    const afterRaw = fs.readFileSync(tempLedger);
    assert.equal(afterRaw[0] === 0xEF && afterRaw[1] === 0xBB && afterRaw[2] === 0xBF, false, "must write BOM-free UTF-8");
    const afterParsed = winLedger.parseMistakesLedger(afterRaw.toString("utf8"));
    assert.equal(afterParsed.length, beforeCount + 1);

    const top5 = winLedger.selectRelevantPreventionRules(afterParsed, { briefText: "live.js tabStrip.js askUserQuestion.js", limit: 5 });
    assert.equal(top5.length, 5);
    for (const r of top5) assert.ok(r.length <= 220);

    // Retry behavior on transient EBUSY
    let attempts = 0;
    const retried = winLedger.withWin32LockRetry(() => {
      attempts += 1;
      if (attempts < 3) {
        const err = new Error("busy");
        err.code = "EBUSY";
        throw err;
      }
      return "ok";
    }, { maxAttempts: 4, backoffMs: 5 });
    assert.equal(retried, "ok");
    assert.equal(attempts, 3);

    assert.equal(sha256(realLedger), realHashBefore, "real ledger must remain untouched");
  } finally {
    fs.rmSync(tempRoot, { recursive: true, force: true });
  }
});
