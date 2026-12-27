import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { writeJsonAtomic } from "./config.mjs";
import { getConfigDir } from "./platform.mjs";

const require = createRequire(import.meta.url);
const planBudgetRuntime = require("../patches/antigravity/planBudgetRuntime.js");

export const PLAN_BUDGET_STATE_FILENAME = "plan-budget-state.json";

export const KNOWN_PLANS = planBudgetRuntime.KNOWN_PLANS;

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export function getDefaultStateDir(opts = {}) {
  if (opts.stateDir) return path.resolve(opts.stateDir);
  if (process.env.AGY_STATE_DIR) return path.resolve(process.env.AGY_STATE_DIR);
  const home = opts.home || process.env.USERPROFILE || process.env.HOME || os.homedir();
  if (process.platform === "win32") {
    const localApp = opts.localAppData || process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    return path.join(localApp, "agy-account");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "agy-account");
}

export const getDefaultAppStoragePath = planBudgetRuntime.getDefaultAppStoragePath;

/**
 * Canonicalize plan labels using the single shared rule in patches/antigravity/planBudgetRuntime.js.
 * Returns null if raw cannot be recognized.
 */
export const normalizePlanName = planBudgetRuntime.normalizePlanName;

export function getPlanBudgetStatePath(configDir = getConfigDir()) {
  return path.join(path.resolve(configDir), PLAN_BUDGET_STATE_FILENAME);
}

export function readPlanBudgetState(configDir = getConfigDir()) {
  const filePath = getPlanBudgetStatePath(configDir);
  const raw = readJsonSafe(filePath);
  return {
    planOverride: raw?.planOverride && typeof raw.planOverride === "object" ? raw.planOverride : null,
    cachedLoadCodeAssist:
      raw?.cachedLoadCodeAssist && typeof raw.cachedLoadCodeAssist === "object" ? raw.cachedLoadCodeAssist : null,
    budgetOverrides:
      raw?.budgetOverrides && typeof raw.budgetOverrides === "object" ? raw.budgetOverrides : {},
    usageWindow: Array.isArray(raw?.usageWindow) ? raw.usageWindow : [],
    taskOutcomes:
      raw?.taskOutcomes && typeof raw.taskOutcomes === "object" ? raw.taskOutcomes : {},
    updatedAt: raw?.updatedAt || null,
  };
}

export function writePlanBudgetState(configDir, state) {
  const filePath = getPlanBudgetStatePath(configDir);
  const payload = {
    ...state,
    updatedAt: new Date().toISOString(),
  };
  writeJsonAtomic(filePath, payload, 0o600);
  return payload;
}

/**
 * Detect the active user's plan from real local signals using the single shared
 * resolver in patches/antigravity/planBudgetRuntime.js so CLI and live proxy endpoint
 * never disagree.
 */
export function detectPlan(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const stateDir = getDefaultStateDir(opts);
  const configPath = path.join(configDir, "config.json");
  const proxyStatePath = path.join(stateDir, "proxy-state.json");
  const appStoragePath = opts.appStoragePath ? path.resolve(opts.appStoragePath) : null;
  const appStorage = appStoragePath ? readJsonSafe(appStoragePath) : null;

  const pbState = readPlanBudgetState(configDir);
  const cfg = readJsonSafe(configPath) || {};
  const proxyState = readJsonSafe(proxyStatePath) || {};

  return planBudgetRuntime.resolveAccountPlan({
    cfg,
    pbState,
    proxyState,
    appStorage,
    appStoragePath,
    configPath,
    stateDir,
    email: opts.email || null,
    activeProfile: opts.activeProfile || null,
    activeProfilePlan: opts.activeProfilePlan || null,
    loadCodeAssist: opts.loadCodeAssist || null,
    availableModels: opts.availableModels || [],
  });
}

export function setPlanOverride(configDir, planName, opts = {}) {
  const norm = normalizePlanName(planName);
  if (!norm) {
    throw new Error(`Invalid plan name "${planName}". Supported plans: ${KNOWN_PLANS.join(", ")}`);
  }
  const dryRun = Boolean(opts.dryRun);
  const statePath = getPlanBudgetStatePath(configDir);
  const overrideObj = {
    plan: norm,
    setAt: new Date().toISOString(),
    reason: typeof opts.reason === "string" && opts.reason.trim() ? opts.reason.trim() : "cli_override",
  };
  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      plan: norm,
      statePath,
      planOverride: overrideObj,
    };
  }
  const state = readPlanBudgetState(configDir);
  state.planOverride = overrideObj;
  writePlanBudgetState(configDir, state);
  return {
    ok: true,
    dryRun: false,
    plan: norm,
    statePath,
    planOverride: overrideObj,
  };
}

export function clearPlanOverride(configDir, opts = {}) {
  const dryRun = Boolean(opts.dryRun);
  const statePath = getPlanBudgetStatePath(configDir);
  if (dryRun) {
    return { ok: true, dryRun: true, cleared: false, statePath };
  }
  const state = readPlanBudgetState(configDir);
  const hadOverride = Boolean(state.planOverride);
  state.planOverride = null;
  writePlanBudgetState(configDir, state);
  return { ok: true, dryRun: false, cleared: hadOverride, statePath };
}

export const getSavingsIntensityForPlan = planBudgetRuntime.getSavingsIntensityForPlan;

export function getPlanStatus(opts = {}) {
  const configDir = path.resolve(opts.configDir || getConfigDir());
  const detected = detectPlan({ ...opts, configDir });
  const pbState = readPlanBudgetState(configDir);
  return {
    ...detected,
    savingsIntensity: getSavingsIntensityForPlan(detected.plan),
    hasOverride: Boolean(pbState.planOverride?.plan),
    planOverride: pbState.planOverride,
    knownPlans: [...KNOWN_PLANS],
    statePath: getPlanBudgetStatePath(configDir),
  };
}
