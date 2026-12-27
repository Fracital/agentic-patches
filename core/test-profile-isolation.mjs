import fs from "node:fs";
import os from "node:os";
import path from "node:path";

function normalizeForCompare(p) {
  if (!p) return "";
  return path.resolve(String(p)).replace(/\\/g, "/").toLowerCase();
}

export function getRealAccountSensitivePaths(opts = {}) {
  const home = opts.home || process.env.USERPROFILE || process.env.HOME || os.homedir();
  const appData = opts.appData || process.env.APPDATA || path.join(home, "AppData", "Roaming");
  const localAppData = opts.localAppData || process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
  return [
    path.join(appData, "agentic-patches"),
    path.join(appData, "Antigravity"),
    path.join(localAppData, "agy-account"),
    path.join(localAppData, "agy-ref"),
    path.join(localAppData, "antigravity-patch"),
    path.join(localAppData, "Programs", "antigravity"),
  ];
}

/**
 * Create a fully isolated test-profile sandbox directory and environment map.
 * All test runs should use this by default so master's real account config, tokens,
 * user-data-dir, and shared patch dir are never touched.
 */
export function createIsolatedTestProfile(label = "test", opts = {}) {
  const safeLabel = String(label || "test").replace(/[^a-zA-Z0-9_-]+/g, "-").slice(0, 32) || "test";
  const baseRoot = opts.baseDir || os.tmpdir();
  const rootDir = fs.mkdtempSync(path.join(baseRoot, `agy-isolated-${safeLabel}-`));
  const configDir = path.join(rootDir, "config");
  const dataDir = path.join(rootDir, "data");
  const stateDir = path.join(rootDir, "agy-account");
  const patchDir = path.join(rootDir, "patch-dir");
  const userDataDir = path.join(rootDir, "user-data");

  for (const dir of [configDir, dataDir, stateDir, patchDir, userDataDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  const env = {
    AGENTIC_PATCHES_CONFIG_DIR: configDir,
    AGENTIC_PATCHES_DATA_DIR: dataDir,
    AGY_STATE_DIR: stateDir,
    AGY_PATCH_DIR: patchDir,
    AGY_USER_DATA_DIR: userDataDir,
    AGY_TEST_IDENTITY: `test-sandbox-${safeLabel}`,
    AGY_TEST_ACCOUNT_MODE: "isolated-test",
  };

  return {
    rootDir,
    configDir,
    dataDir,
    stateDir,
    patchDir,
    userDataDir,
    env,
    cleanup() {
      try {
        fs.rmSync(rootDir, { recursive: true, force: true });
      } catch {}
    },
  };
}

/**
 * Verify that an environment / path configuration is isolated from master's real account.
 * Throws if any real-account path is targeted without explicit `allowRealAccount: true`.
 */
export function assertIsolatedTestEnv(envObj = process.env, opts = {}) {
  const allowRealAccount = Boolean(opts.allowRealAccount);
  const sensitive = getRealAccountSensitivePaths(opts).map(normalizeForCompare);
  const env = envObj && typeof envObj === "object" ? envObj : {};

  const checkedKeys = [
    "AGENTIC_PATCHES_CONFIG_DIR",
    "AGENTIC_PATCHES_DATA_DIR",
    "AGY_STATE_DIR",
    "AGY_PATCH_DIR",
    "AGY_USER_DATA_DIR",
  ];

  const violations = [];
  for (const key of checkedKeys) {
    const val = env[key];
    if (!val) continue;
    const norm = normalizeForCompare(val);
    for (const bad of sensitive) {
      if (norm === bad || norm.startsWith(`${bad}/`)) {
        violations.push({ key, value: val, matchedSensitivePath: bad });
      }
    }
  }

  if (violations.length > 0) {
    if (allowRealAccount) {
      return {
        isolated: false,
        explicitOptOut: true,
        violations,
      };
    }
    const detail = violations.map((v) => `${v.key}=${v.value}`).join(", ");
    throw new Error(
      `Refusing to run against master's real account paths without explicit opt-out (--allow-real-account). Use an isolated test profile instead. Violations: ${detail}`
    );
  }

  return {
    isolated: true,
    explicitOptOut: false,
    violations: [],
  };
}

/**
 * Hard-enforced live-turn quota budget counter for authenticated throwaway-profile tests.
 * Prevents runaway quota burn by throwing BEFORE a network call when consumed >= maxTurns.
 */
export function createLiveTurnBudget(maxTurns = 2) {
  const cap = Number.isFinite(Number(maxTurns)) ? Math.max(0, Math.floor(Number(maxTurns))) : 2;
  let consumed = 0;
  const history = [];

  return {
    maxTurns: cap,
    get consumed() {
      return consumed;
    },
    remaining() {
      return Math.max(0, cap - consumed);
    },
    consume(meta = {}) {
      if (consumed >= cap) {
        throw new Error(
          `Live turn quota budget exceeded: attempted turn ${consumed + 1} with hard cap ${cap} (model=${meta.model || "unknown"}, endpoint=${meta.endpoint || "unknown"})`
        );
      }
      consumed += 1;
      const entry = {
        turn: consumed,
        model: String(meta.model || "unknown"),
        endpoint: String(meta.endpoint || "unknown"),
        at: new Date().toISOString(),
      };
      history.push(entry);
      return entry;
    },
    summary() {
      return {
        maxTurns: cap,
        consumed,
        remaining: Math.max(0, cap - consumed),
        history: [...history],
      };
    },
  };
}

