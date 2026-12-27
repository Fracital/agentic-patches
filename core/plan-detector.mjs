import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { writeJsonAtomic } from "./config.mjs";
import { getConfigDir } from "./platform.mjs";

export const PLAN_BUDGET_STATE_FILENAME = "plan-budget-state.json";

export const KNOWN_PLANS = Object.freeze([
  "Free",
  "Pro",
  "Standard",
  "Max",
  "Ultra",
  "Enterprise",
]);

const SECRET_KEY_RE = /token|secret|key|pass|auth|cookie|credential/i;
const PAID_MODEL_RE = /(?:claude-opus|claude-sonnet|gemini-4-(?:neon|helium|hydrogen|carbon)|g1-pro|g1-ultra|gpt-6)/i;
const ULTRA_MODEL_RE = /(?:claude-opus-5|gemini-4-carbon|g1-ultra)/i;
const FREE_ONLY_MODEL_RE = /(?:flash-lite|-free$|^gemini-2\.5-flash$)/i;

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

export function getDefaultAppStoragePath(opts = {}) {
  if (opts.appStoragePath) return path.resolve(opts.appStoragePath);
  const home = opts.home || process.env.USERPROFILE || process.env.HOME || os.homedir();
  if (process.platform === "win32") {
    const appData = opts.appData || process.env.APPDATA || path.join(home, "AppData", "Roaming");
    return path.join(appData, "Antigravity", "app_storage.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Antigravity", "app_storage.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "Antigravity", "app_storage.json");
}

/**
 * Canonicalize plan labels using the same tier mapping as patches/antigravity/accountProxy.js:2537.
 * Returns null if raw cannot be recognized.
 */
export function normalizePlanName(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (lower === "undetected" || lower === "unknown" || lower === "none") return null;
  if (/ultra/i.test(s) || lower === "g1-ultra-tier") return "Ultra";
  if (/enterprise/i.test(s)) return "Enterprise";
  if (/standard/i.test(s)) return "Standard";
  if (/max/i.test(s)) return "Max";
  if (/pro/i.test(s) || lower === "g1-pro-tier") return "Pro";
  if (/free/i.test(s) || lower === "free-tier") return "Free";
  return null;
}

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

function extractSafeProfilePlan(profileDir) {
  if (!profileDir || !fs.existsSync(profileDir)) return null;
  const candidates = ["google_accounts.json", "account.json", "metadata.json"];
  for (const name of candidates) {
    const data = readJsonSafe(path.join(profileDir, name));
    if (!data) continue;
    for (const [k, v] of Object.entries(data)) {
      if (SECRET_KEY_RE.test(k)) continue;
      if (/(?:plan|tier|subscription)/i.test(k) && typeof v === "string") {
        const norm = normalizePlanName(v);
        if (norm) return { plan: norm, file: name, key: k };
      }
    }
  }
  return null;
}

/**
 * Detect the active user's plan from real local signals on this box.
 * Never fabricates a hardcoded guess: when no signal resolves a plan, returns
 * `{ plan: "undetected", confidence: 0, inferred: false, source: "none" }`.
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
  const activeProfile =
    typeof opts.activeProfile === "string" && opts.activeProfile.trim()
      ? opts.activeProfile.trim()
      : typeof proxyState.activeProfile === "string" && proxyState.activeProfile.trim()
        ? proxyState.activeProfile.trim()
        : null;

  // Per-account target resolution: explicit opts.email -> install's app_storage.json lastLoginUsername -> named activeProfile
  const appStorageUser =
    typeof appStorage?.["agy.onboarding.lastLoginUsername"] === "string" &&
    appStorage["agy.onboarding.lastLoginUsername"].trim()
      ? appStorage["agy.onboarding.lastLoginUsername"].trim()
      : null;
  const targetAccount =
    (typeof opts.email === "string" && opts.email.trim() ? opts.email.trim() : null) ||
    appStorageUser ||
    (activeProfile && activeProfile.toLowerCase() !== "default" ? activeProfile : null);

  const evidence = [];
  const signalsChecked = [
    "plan_override",
    "cloud_code_load_code_assist",
    "config_account_plans",
    "agy_account_profile",
    "model_list_inference",
    "proxy_state_models_inference",
  ];

  // Record informational UI badge only (never authoritative)
  if (typeof cfg?.identity?.planBadge === "string" && cfg.identity.planBadge.trim()) {
    evidence.push({
      signal: "config_identity_planBadge",
      authoritative: false,
      detail: `cosmetic identity.planBadge="${cfg.identity.planBadge.trim()}" (display-only, not used for quota tier)`,
    });
  }

  // Record app_storage.json presence when explicitly inspected
  if (appStorage) {
    evidence.push({
      signal: "app_storage_json",
      authoritative: false,
      file: appStoragePath,
      detail: `inspected keys (${Object.keys(appStorage).length} keys, lastLoginUsername=${appStorageUser || "none"}, no plan tier field)`,
    });
  }

  // 1. Explicit operator override (`agentic-patches plan set <plan>`)
  if (pbState.planOverride?.plan) {
    const norm = normalizePlanName(pbState.planOverride.plan);
    if (norm) {
      evidence.unshift({
        signal: "explicit_override",
        authoritative: true,
        detail: `plan-budget-state.json planOverride.plan="${norm}" (setAt=${pbState.planOverride.setAt || "unknown"})`,
      });
      return {
        plan: norm,
        confidence: 1,
        inferred: false,
        source: "explicit_override",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 2. Cloud Code loadCodeAssist payload (supplied directly or cached)
  const lca = opts.loadCodeAssist || pbState.cachedLoadCodeAssist || null;
  if (lca && typeof lca === "object") {
    const rawTier =
      lca?.paidTier?.id ||
      lca?.paidTier?.name ||
      lca?.currentTier?.id ||
      lca?.currentTier?.name ||
      null;
    const norm = normalizePlanName(rawTier);
    if (norm) {
      evidence.unshift({
        signal: "cloud_code_load_code_assist",
        authoritative: true,
        detail: `loadCodeAssist tier="${rawTier}" -> "${norm}"`,
      });
      return {
        plan: norm,
        confidence: 0.98,
        inferred: false,
        source: "cloud_code_load_code_assist",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 3. Persisted config.json -> accountPlans (server-populated by accountProxy.js from loadCodeAssist).
  // CRITICAL: Resolve PER ACCOUNT. Never let accountPlans["default"] stand in for a named account
  // that has no entry (e.g. a throwaway account must NOT inherit master's Ultra plan).
  const accountPlans =
    cfg.accountPlans && typeof cfg.accountPlans === "object" && !Array.isArray(cfg.accountPlans)
      ? cfg.accountPlans
      : null;
  if (accountPlans) {
    const lowerMap = new Map();
    for (const [k, v] of Object.entries(accountPlans)) {
      if (typeof v === "string" && v.trim()) {
        lowerMap.set(k.trim().toLowerCase(), { origKey: k, rawVal: v.trim() });
      }
    }

    if (targetAccount) {
      const acctLower = targetAccount.toLowerCase();
      const acctSlug = acctLower.replace(/@/g, "-");
      const exactHit = lowerMap.get(acctLower) || lowerMap.get(acctSlug) || null;
      if (exactHit) {
        const norm = normalizePlanName(exactHit.rawVal);
        if (norm) {
          evidence.unshift({
            signal: "config_account_plans",
            authoritative: true,
            file: configPath,
            key: `accountPlans["${exactHit.origKey}"]`,
            rawValue: exactHit.rawVal,
            account: targetAccount,
            detail: `config.json accountPlans["${exactHit.origKey}"]="${exactHit.rawVal}" resolved for account "${targetAccount}"`,
          });
          return {
            plan: norm,
            confidence: 1,
            inferred: false,
            source: "config_account_plans",
            account: targetAccount,
            activeProfile,
            evidence,
            signalsChecked,
            detectedAt: new Date().toISOString(),
          };
        }
        if (exactHit.rawVal.length <= 24) {
          evidence.unshift({
            signal: "config_account_plans",
            authoritative: false,
            file: configPath,
            key: `accountPlans["${exactHit.origKey}"]`,
            rawValue: exactHit.rawVal,
            account: targetAccount,
            detail: `config.json accountPlans["${exactHit.origKey}"]="${exactHit.rawVal}" (verbatim passthrough for "${targetAccount}")`,
          });
          return {
            plan: exactHit.rawVal,
            confidence: 0.7,
            inferred: true,
            source: "config_account_plans_passthrough",
            account: targetAccount,
            activeProfile,
            evidence,
            signalsChecked,
            detectedAt: new Date().toISOString(),
          };
        }
      }
      // Named account has NO entry in accountPlans -> refuse to inherit "default"
      evidence.push({
        signal: "config_account_plans_miss",
        authoritative: false,
        file: configPath,
        account: targetAccount,
        missingKey: `accountPlans["${targetAccount}"]`,
        detail: `No accountPlans entry for "${targetAccount}"; refusing to inherit "default". Populate accountPlans["${targetAccount}"] or run plan set.`,
      });
    } else {
      // Account is genuinely unknown/unauthenticated: "default" may only be used as a lower-confidence fallback
      const defaultHit = lowerMap.get("default") || null;
      if (defaultHit) {
        const norm = normalizePlanName(defaultHit.rawVal);
        if (norm) {
          evidence.unshift({
            signal: "fallback_default",
            authoritative: false,
            file: configPath,
            key: `accountPlans["${defaultHit.origKey}"]`,
            rawValue: defaultHit.rawVal,
            account: null,
            detail: `No named account resolved; using fallback_default config.json accountPlans["default"]="${defaultHit.rawVal}" at reduced confidence`,
          });
          return {
            plan: norm,
            confidence: 0.5,
            inferred: true,
            source: "fallback_default",
            account: null,
            activeProfile,
            evidence,
            signalsChecked,
            detectedAt: new Date().toISOString(),
          };
        }
      }
    }
  }

  // 4. Local agy-account profile metadata (non-secret keys only)
  if (activeProfile) {
    const profileDir = path.join(stateDir, "profiles", activeProfile);
    const hit = extractSafeProfilePlan(profileDir);
    if (hit) {
      evidence.unshift({
        signal: "agy_account_profile",
        authoritative: true,
        detail: `profiles/${activeProfile}/${hit.file} key="${hit.key}" -> "${hit.plan}"`,
      });
      return {
        plan: hit.plan,
        confidence: 0.85,
        inferred: false,
        source: "agy_account_profile",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 5. Model-list inference (explicit confidence < 0.8, inferred: true)
  const availableModels = Array.isArray(opts.availableModels)
    ? opts.availableModels.map((m) => String(m || "").trim()).filter(Boolean)
    : [];
  if (availableModels.length > 0) {
    const hasUltra = availableModels.some((m) => ULTRA_MODEL_RE.test(m));
    const hasPaid = availableModels.some((m) => PAID_MODEL_RE.test(m));
    const allFree = availableModels.every((m) => FREE_ONLY_MODEL_RE.test(m));
    if (hasUltra) {
      evidence.unshift({
        signal: "model_list_inference",
        authoritative: false,
        detail: `inferred from available models containing high-tier model (${availableModels.filter((m) => ULTRA_MODEL_RE.test(m)).slice(0, 3).join(", ")})`,
      });
      return {
        plan: "Ultra",
        confidence: 0.65,
        inferred: true,
        source: "model_list_inference",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
    if (hasPaid) {
      evidence.unshift({
        signal: "model_list_inference",
        authoritative: false,
        detail: `inferred from available models containing paid-tier model (${availableModels.filter((m) => PAID_MODEL_RE.test(m)).slice(0, 3).join(", ")})`,
      });
      return {
        plan: "Pro",
        confidence: 0.6,
        inferred: true,
        source: "model_list_inference",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
    if (allFree) {
      evidence.unshift({
        signal: "model_list_inference",
        authoritative: false,
        detail: `inferred Free from model list containing only free/flash-lite models (${availableModels.slice(0, 3).join(", ")})`,
      });
      return {
        plan: "Free",
        confidence: 0.55,
        inferred: true,
        source: "model_list_inference",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 6. Proxy-state modelCooldowns inference (weakest real signal; skip when a named account missed accountPlans)
  if (!targetAccount && proxyState.modelCooldowns && typeof proxyState.modelCooldowns === "object") {
    const modelNames = Object.keys(proxyState.modelCooldowns).map((k) => k.split("::").pop() || "");
    if (modelNames.some((m) => PAID_MODEL_RE.test(m))) {
      evidence.unshift({
        signal: "proxy_state_models_inference",
        authoritative: false,
        detail: `inferred Pro from proxy-state.json modelCooldowns referencing paid-tier models`,
      });
      return {
        plan: "Pro",
        confidence: 0.45,
        inferred: true,
        source: "proxy_state_models_inference",
        activeProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 7. No signal resolved -> undetected with confidence 0 (never guess)
  return {
    plan: "undetected",
    confidence: 0,
    inferred: false,
    source: "none",
    account: targetAccount,
    activeProfile,
    missingAccountKey: targetAccount ? `accountPlans["${targetAccount}"]` : null,
    evidence,
    signalsChecked,
    detectedAt: new Date().toISOString(),
  };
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

export function getSavingsIntensityForPlan(planName) {
  const norm = normalizePlanName(planName);
  if (norm === "Ultra" || norm === "Enterprise") return "minimal";
  if (norm === "Pro" || norm === "Standard" || norm === "Max") return "moderate";
  return "aggressive";
}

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
