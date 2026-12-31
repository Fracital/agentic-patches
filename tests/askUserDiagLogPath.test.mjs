import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, "..");
const HARDCODED_REF_LITERAL = 'antigravity-patch-antigravity-ref\\\\ask-user-diagnostics.log';

test("askUserQuestion.js derives diagnostics log path outside patch dirs", () => {
  const src = fs.readFileSync(path.join(REPO_ROOT, "patches/antigravity/askUserQuestion.js"), "utf8");
  assert.equal(src.includes(HARDCODED_REF_LITERAL), false, "must not hardcode REF patch dir log path");
  assert.ok(src.includes("function resolveAskUserDiagLogPath()"), "must define resolveAskUserDiagLogPath()");
  assert.ok(src.includes('"agentic-patches", "logs", "ask-user-diagnostics.log"'), "must store log under agentic-patches/logs");
  assert.ok(src.includes("if (!ASK_USER_DIAG_LOG_PATH) return;"), "must guard empty log path");
});

test("deployed MAIN and REF live.js use derived diagnostics log path and no log remains in patch dirs", () => {
  const dirs = [
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch"),
    process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, "antigravity-patch-antigravity-ref"),
  ].filter((p) => p && fs.existsSync(p));

  if (dirs.length === 0) return;

  for (const dir of dirs) {
    const livePath = path.join(dir, "live.js");
    const live = fs.readFileSync(livePath, "utf8");
    assert.equal(live.includes(HARDCODED_REF_LITERAL), false, `${livePath} must not contain hardcoded REF log path`);
    assert.ok(live.includes("function resolveAskUserDiagLogPath()"), `${livePath} must contain resolveAskUserDiagLogPath()`);
    const staleLog = path.join(dir, "ask-user-diagnostics.log");
    assert.equal(fs.existsSync(staleLog), false, `diagnostics log must not remain inside patch dir: ${staleLog}`);
  }
});
