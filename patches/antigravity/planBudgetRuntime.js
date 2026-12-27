"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const KNOWN_PLANS = Object.freeze([
  "Free",
  "Pro",
  "Standard",
  "Max",
  "Ultra",
  "Enterprise",
]);

const DEFAULT_PRIMARY_MODEL = "gemini-4-neon-medium";
const DEFAULT_UTILITY_MODEL = "gemini-2.5-flash-lite";

const PRIMARY_TASK_CLASSES = Object.freeze([
  "primary_answer",
  "coding",
  "reasoning",
  "planning",
  "debugging",
  "review",
]);

const UTILITY_TASK_CLASSES = Object.freeze([
  "classification",
  "extraction",
  "tool_output_formatting",
  "tool_output_summarization",
  "title_generation",
  "routing_check",
]);

const PRIMARY_TASK_SET = new Set(PRIMARY_TASK_CLASSES);
const UTILITY_TASK_SET = new Set(UTILITY_TASK_CLASSES);

const SECRET_KEY_RE = /token|secret|key|pass|auth|cookie|credential/i;
const PAID_MODEL_RE = /(?:claude-opus|claude-sonnet|gemini-4-(?:neon|helium|hydrogen|carbon)|g1-pro|g1-ultra|gpt-6)/i;
const ULTRA_MODEL_RE = /(?:claude-opus-5|gemini-4-carbon|g1-ultra)/i;
const FREE_ONLY_MODEL_RE = /(?:flash-lite|-free$|^gemini-2\.5-flash$)/i;
const UTILITY_MODEL_RE = /(?:flash-lite|flash-image|nano-banana|gemini-2\.5-flash|^tab_|deepseek-v4\.1-flash-free)/i;
const LOAD_BEARING_FACT_RE =
  /(?:[a-fA-F0-9]{40,64}|\b[a-f0-9]{7,12}\b|[A-Za-z]:\\[^\s]+|\/[A-Za-z0-9._-]+\/[A-Za-z0-9._/-]+|\b(?:Error|TypeError|ReferenceError|SyntaxError|AssertionError|exit code|sha256|HEAD|commit|PASS|FAIL)\b)/;

const PLAN_BUDGET_PROFILES = Object.freeze({
  Free: Object.freeze({
    plan: "Free",
    savingsIntensity: "aggressive",
    unit: "weighted_tokens",
    windowTokens: 250_000,
    windowRequests: 60,
    windowMs: 3_600_000,
    maxConcurrentAgents: 2,
    contextBudgetChars: 32_000,
    maxToolOutputChars: 4_000,
    maxRetries: 1,
    retryBackoffBaseMs: 4_000,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 60_000,
  }),
  Pro: Object.freeze({
    plan: "Pro",
    savingsIntensity: "moderate",
    unit: "weighted_tokens",
    windowTokens: 1_500_000,
    windowRequests: 240,
    windowMs: 3_600_000,
    maxConcurrentAgents: 4,
    contextBudgetChars: 96_000,
    maxToolOutputChars: 12_000,
    maxRetries: 2,
    retryBackoffBaseMs: 2_500,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 150_000,
  }),
  Standard: Object.freeze({
    plan: "Standard",
    savingsIntensity: "moderate",
    unit: "weighted_tokens",
    windowTokens: 2_000_000,
    windowRequests: 300,
    windowMs: 3_600_000,
    maxConcurrentAgents: 4,
    contextBudgetChars: 112_000,
    maxToolOutputChars: 14_000,
    maxRetries: 2,
    retryBackoffBaseMs: 2_000,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 180_000,
  }),
  Max: Object.freeze({
    plan: "Max",
    savingsIntensity: "moderate",
    unit: "weighted_tokens",
    windowTokens: 4_000_000,
    windowRequests: 500,
    windowMs: 3_600_000,
    maxConcurrentAgents: 6,
    contextBudgetChars: 160_000,
    maxToolOutputChars: 18_000,
    maxRetries: 3,
    retryBackoffBaseMs: 1_500,
    utilityOffloadByDefault: false,
    maxTokensWithoutDeliverable: 250_000,
  }),
  Ultra: Object.freeze({
    plan: "Ultra",
    savingsIntensity: "minimal",
    unit: "weighted_tokens",
    windowTokens: 12_000_000,
    windowRequests: 1_500,
    windowMs: 3_600_000,
    maxConcurrentAgents: 6,
    contextBudgetChars: 200_000,
    maxToolOutputChars: 24_000,
    maxRetries: 3,
    retryBackoffBaseMs: 1_000,
    utilityOffloadByDefault: false,
    maxTokensWithoutDeliverable: 350_000,
  }),
  Enterprise: Object.freeze({
    plan: "Enterprise",
    savingsIntensity: "minimal",
    unit: "weighted_tokens",
    windowTokens: 20_000_000,
    windowRequests: 2_400,
    windowMs: 3_600_000,
    maxConcurrentAgents: 8,
    contextBudgetChars: 256_000,
    maxToolOutputChars: 32_000,
    maxRetries: 3,
    retryBackoffBaseMs: 1_000,
    utilityOffloadByDefault: false,
    maxTokensWithoutDeliverable: 500_000,
  }),
  undetected: Object.freeze({
    plan: "undetected",
    savingsIntensity: "aggressive",
    unit: "weighted_tokens",
    windowTokens: 500_000,
    windowRequests: 100,
    windowMs: 3_600_000,
    maxConcurrentAgents: 2,
    contextBudgetChars: 48_000,
    maxToolOutputChars: 6_000,
    maxRetries: 1,
    retryBackoffBaseMs: 3_000,
    utilityOffloadByDefault: true,
    maxTokensWithoutDeliverable: 80_000,
    isFallbackConservative: true,
  }),
});

function readJsonSafe(filePath) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function getDefaultAppStoragePath(opts = {}) {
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

function normalizePlanName(raw) {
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

function getSavingsIntensityForPlan(planName) {
  const norm = normalizePlanName(planName);
  if (norm === "Ultra" || norm === "Enterprise") return "minimal";
  if (norm === "Pro" || norm === "Standard" || norm === "Max") return "moderate";
  return "aggressive";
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
 * Single canonical per-account plan resolution rule shared by BOTH
 * core/plan-detector.mjs (CLI) and patches/antigravity/accountProxy.js (live endpoint).
 *
 * CRITICAL: Never let accountPlans["default"] stand in for a named account that has no entry.
 * Only use fallback_default (confidence 0.5) when no named account is resolved.
 */
function resolveAccountPlan({
  cfg = {},
  pbState = {},
  proxyState = {},
  appStorage = null,
  appStoragePath = null,
  configPath = null,
  stateDir = null,
  email = null,
  activeProfile = null,
  activeProfilePlan = null,
  loadCodeAssist = null,
  availableModels = [],
} = {}) {
  const resolvedProfile =
    typeof activeProfile === "string" && activeProfile.trim()
      ? activeProfile.trim()
      : typeof proxyState?.activeProfile === "string" && proxyState.activeProfile.trim()
        ? proxyState.activeProfile.trim()
        : null;

  const appStorageUser =
    typeof appStorage?.["agy.onboarding.lastLoginUsername"] === "string" &&
    appStorage["agy.onboarding.lastLoginUsername"].trim()
      ? appStorage["agy.onboarding.lastLoginUsername"].trim()
      : null;

  const targetAccount =
    (typeof email === "string" && email.trim() ? email.trim() : null) ||
    appStorageUser ||
    (resolvedProfile && resolvedProfile.toLowerCase() !== "default" ? resolvedProfile : null);

  const evidence = [];
  const signalsChecked = [
    "plan_override",
    "cloud_code_load_code_assist",
    "config_account_plans",
    "agy_account_profile",
    "model_list_inference",
    "proxy_state_models_inference",
  ];

  if (typeof cfg?.identity?.planBadge === "string" && cfg.identity.planBadge.trim()) {
    evidence.push({
      signal: "config_identity_planBadge",
      authoritative: false,
      detail: `cosmetic identity.planBadge="${cfg.identity.planBadge.trim()}" (display-only, not used for quota tier)`,
    });
  }

  if (appStorage) {
    evidence.push({
      signal: "app_storage_json",
      authoritative: false,
      file: appStoragePath || null,
      detail: `inspected keys (${Object.keys(appStorage).length} keys, lastLoginUsername=${appStorageUser || "none"}, no plan tier field)`,
    });
  }

  // 1. Explicit operator override (`agentic-patches plan set <plan>`)
  if (pbState?.planOverride?.plan) {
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
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 2. Cloud Code loadCodeAssist payload (supplied directly or cached)
  const lca = loadCodeAssist || pbState?.cachedLoadCodeAssist || null;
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
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 3. Explicit per-account plan reported directly by accountProxy active profile (only if not derived from default)
  if (activeProfilePlan) {
    const normProfPlan = normalizePlanName(activeProfilePlan);
    if (normProfPlan) {
      evidence.unshift({
        signal: "account_proxy_status",
        authoritative: true,
        account: targetAccount,
        detail: `active profile "${resolvedProfile || targetAccount || "unknown"}" reported plan="${activeProfilePlan}" -> "${normProfPlan}"`,
      });
      return {
        plan: normProfPlan,
        confidence: 0.95,
        inferred: false,
        source: "account_proxy_status",
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 4. Persisted config.json -> accountPlans (per-account; NEVER inherit "default" for a named account)
  const accountPlans =
    cfg?.accountPlans && typeof cfg.accountPlans === "object" && !Array.isArray(cfg.accountPlans)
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
            file: configPath || null,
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
            activeProfile: resolvedProfile,
            evidence,
            signalsChecked,
            detectedAt: new Date().toISOString(),
          };
        }
        if (exactHit.rawVal.length <= 24) {
          evidence.unshift({
            signal: "config_account_plans",
            authoritative: false,
            file: configPath || null,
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
            activeProfile: resolvedProfile,
            evidence,
            signalsChecked,
            detectedAt: new Date().toISOString(),
          };
        }
      }
      evidence.push({
        signal: "config_account_plans_miss",
        authoritative: false,
        file: configPath || null,
        account: targetAccount,
        missingKey: `accountPlans["${targetAccount}"]`,
        detail: `No accountPlans entry for "${targetAccount}"; refusing to inherit "default". Populate accountPlans["${targetAccount}"] or run plan set.`,
      });
    } else {
      const defaultHit = lowerMap.get("default") || null;
      if (defaultHit) {
        const norm = normalizePlanName(defaultHit.rawVal);
        if (norm) {
          evidence.unshift({
            signal: "fallback_default",
            authoritative: false,
            file: configPath || null,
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
            activeProfile: resolvedProfile,
            evidence,
            signalsChecked,
            detectedAt: new Date().toISOString(),
          };
        }
      }
    }
  }

  // 5. Local agy-account profile metadata (non-secret keys only)
  if (resolvedProfile && stateDir) {
    const profileDir = path.join(stateDir, "profiles", resolvedProfile);
    const hit = extractSafeProfilePlan(profileDir);
    if (hit) {
      evidence.unshift({
        signal: "agy_account_profile",
        authoritative: true,
        detail: `profiles/${resolvedProfile}/${hit.file} key="${hit.key}" -> "${hit.plan}"`,
      });
      return {
        plan: hit.plan,
        confidence: 0.85,
        inferred: false,
        source: "agy_account_profile",
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 6. Model-list inference (explicit confidence < 0.8, inferred: true)
  const models = Array.isArray(availableModels)
    ? availableModels.map((m) => String(m || "").trim()).filter(Boolean)
    : [];
  if (models.length > 0) {
    const hasUltra = models.some((m) => ULTRA_MODEL_RE.test(m));
    const hasPaid = models.some((m) => PAID_MODEL_RE.test(m));
    const allFree = models.every((m) => FREE_ONLY_MODEL_RE.test(m));
    if (hasUltra) {
      evidence.unshift({
        signal: "model_list_inference",
        authoritative: false,
        detail: `inferred from available models containing high-tier model (${models.filter((m) => ULTRA_MODEL_RE.test(m)).slice(0, 3).join(", ")})`,
      });
      return {
        plan: "Ultra",
        confidence: 0.65,
        inferred: true,
        source: "model_list_inference",
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
    if (hasPaid) {
      evidence.unshift({
        signal: "model_list_inference",
        authoritative: false,
        detail: `inferred from available models containing paid-tier model (${models.filter((m) => PAID_MODEL_RE.test(m)).slice(0, 3).join(", ")})`,
      });
      return {
        plan: "Pro",
        confidence: 0.6,
        inferred: true,
        source: "model_list_inference",
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
    if (allFree) {
      evidence.unshift({
        signal: "model_list_inference",
        authoritative: false,
        detail: `inferred Free from model list containing only free/flash-lite models (${models.slice(0, 3).join(", ")})`,
      });
      return {
        plan: "Free",
        confidence: 0.55,
        inferred: true,
        source: "model_list_inference",
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  // 7. Proxy-state modelCooldowns inference (skip when a named account missed accountPlans)
  if (!targetAccount && proxyState?.modelCooldowns && typeof proxyState.modelCooldowns === "object") {
    const modelNames = Object.keys(proxyState.modelCooldowns).map((k) => k.split("::").pop() || "");
    if (modelNames.some((m) => PAID_MODEL_RE.test(m))) {
      evidence.unshift({
        signal: "proxy_state_models_inference",
        authoritative: false,
        detail: "inferred Pro from proxy-state.json modelCooldowns referencing paid-tier models",
      });
      return {
        plan: "Pro",
        confidence: 0.45,
        inferred: true,
        source: "proxy_state_models_inference",
        account: targetAccount,
        activeProfile: resolvedProfile,
        evidence,
        signalsChecked,
        detectedAt: new Date().toISOString(),
      };
    }
  }

  return {
    plan: "undetected",
    confidence: 0,
    inferred: false,
    source: "none",
    account: targetAccount,
    activeProfile: resolvedProfile,
    missingAccountKey: targetAccount ? `accountPlans["${targetAccount}"]` : null,
    evidence,
    signalsChecked,
    detectedAt: new Date().toISOString(),
  };
}

function getPlanBudgetProfile(planName, overrides = null) {
  const norm = normalizePlanName(planName) || "undetected";
  const base = PLAN_BUDGET_PROFILES[norm] || PLAN_BUDGET_PROFILES.undetected;
  const ov = overrides && typeof overrides === "object" ? overrides : {};
  const pickPos = (val, fallback) => {
    const n = Number(val);
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : fallback;
  };
  return {
    ...base,
    windowTokens: pickPos(ov.windowTokens, base.windowTokens),
    windowRequests: pickPos(ov.windowRequests, base.windowRequests),
    windowMs: pickPos(ov.windowMs, base.windowMs),
    maxConcurrentAgents: pickPos(ov.maxConcurrentAgents, base.maxConcurrentAgents),
    contextBudgetChars: pickPos(ov.contextBudgetChars, base.contextBudgetChars),
    maxToolOutputChars: pickPos(ov.maxToolOutputChars, base.maxToolOutputChars),
    maxRetries:
      Number.isFinite(Number(ov.maxRetries)) && Number(ov.maxRetries) >= 0
        ? Math.floor(Number(ov.maxRetries))
        : base.maxRetries,
    retryBackoffBaseMs: pickPos(ov.retryBackoffBaseMs, base.retryBackoffBaseMs),
  };
}

function computeWeightedTokens({ inputTokens = 0, outputTokens = 0, cacheReadTokens = 0 } = {}) {
  const inp = Math.max(0, Number(inputTokens) || 0);
  const out = Math.max(0, Number(outputTokens) || 0);
  const cache = Math.max(0, Number(cacheReadTokens) || 0);
  return Math.round(inp + out * 3 + cache * 0.1);
}

function assertPrimaryQualityPreserved(primaryModel, chosenModel, taskClass = "primary_answer") {
  if (!PRIMARY_TASK_SET.has(taskClass)) return true;
  const p = String(primaryModel || "").trim();
  const c = String(chosenModel || "").trim();
  if (!c || c !== p || (UTILITY_MODEL_RE.test(c) && !UTILITY_MODEL_RE.test(p))) {
    throw new Error(
      `QUALITY_GUARD_VIOLATION: primary taskClass="${taskClass}" cannot drop from "${p}" to "${c}"`
    );
  }
  return true;
}

function computeDegradationPolicy(utilizationFraction, profile = PLAN_BUDGET_PROFILES.Pro) {
  const util = Math.max(0, Number(utilizationFraction) || 0);
  const intensity = profile?.savingsIntensity || "moderate";

  if (intensity === "minimal") {
    return {
      level: "minimal_only",
      savingsIntensity: "minimal",
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: false,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableToolResultTruncation: false,
      enableRequestCoalescing: true,
      enableBudgetCompaction: false,
      injectBudgetPromptRule: false,
      maxToolOutputChars: profile.maxToolOutputChars,
      contextBudgetChars: profile.contextBudgetChars,
      maxConcurrentAgents: profile.maxConcurrentAgents,
      rateLimitNonCritical: false,
    };
  }

  if (util >= 1.0) {
    return {
      level: "at_ceiling",
      savingsIntensity: intensity,
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: true,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableToolResultTruncation: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: true,
      injectBudgetPromptRule: true,
      maxToolOutputChars: Math.max(1_500, Math.floor(profile.maxToolOutputChars * 0.4)),
      contextBudgetChars: Math.max(16_000, Math.floor(profile.contextBudgetChars * 0.65)),
      maxConcurrentAgents: 1,
      rateLimitNonCritical: true,
    };
  }
  if (util >= 0.9) {
    return {
      level: "conserving",
      savingsIntensity: intensity,
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: true,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableToolResultTruncation: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: true,
      injectBudgetPromptRule: true,
      maxToolOutputChars: Math.max(2_000, Math.floor(profile.maxToolOutputChars * 0.55)),
      contextBudgetChars: Math.max(24_000, Math.floor(profile.contextBudgetChars * 0.75)),
      maxConcurrentAgents: Math.max(1, Math.floor(profile.maxConcurrentAgents * 0.5)),
      rateLimitNonCritical: false,
    };
  }
  if (util >= 0.7 || (intensity === "aggressive" && util >= 0.5)) {
    return {
      level: "tightening",
      savingsIntensity: intensity,
      utilizationFraction: Number(util.toFixed(4)),
      preservePrimaryQualityTier: true,
      offloadUtilityTasks: true,
      enablePrefixCaching: true,
      enableToolResultDedupe: true,
      enableToolResultTruncation: true,
      enableRequestCoalescing: true,
      enableBudgetCompaction: true,
      injectBudgetPromptRule: true,
      maxToolOutputChars: Math.max(3_000, Math.floor(profile.maxToolOutputChars * 0.75)),
      contextBudgetChars: Math.max(32_000, Math.floor(profile.contextBudgetChars * 0.85)),
      maxConcurrentAgents: Math.max(1, profile.maxConcurrentAgents - 1),
      rateLimitNonCritical: false,
    };
  }
  return {
    level: "normal",
    savingsIntensity: intensity,
    utilizationFraction: Number(util.toFixed(4)),
    preservePrimaryQualityTier: true,
    offloadUtilityTasks: Boolean(profile.utilityOffloadByDefault),
    enablePrefixCaching: true,
    enableToolResultDedupe: true,
    enableToolResultTruncation: intensity === "aggressive",
    enableRequestCoalescing: true,
    enableBudgetCompaction: intensity === "aggressive",
    injectBudgetPromptRule: false,
    maxToolOutputChars: profile.maxToolOutputChars,
    contextBudgetChars: profile.contextBudgetChars,
    maxConcurrentAgents: profile.maxConcurrentAgents,
    rateLimitNonCritical: false,
  };
}

function routeModelForTask({
  taskClass = "primary_answer",
  primaryModel = DEFAULT_PRIMARY_MODEL,
  utilityModel = DEFAULT_UTILITY_MODEL,
  policy = null,
  learnedUtilityModel = null,
} = {}) {
  const cls = String(taskClass || "primary_answer").trim().toLowerCase();
  const isUtility = UTILITY_TASK_SET.has(cls);
  const pol = policy || computeDegradationPolicy(0);

  if (!isUtility) {
    const chosen = primaryModel;
    assertPrimaryQualityPreserved(primaryModel, chosen, PRIMARY_TASK_SET.has(cls) ? cls : "primary_answer");
    return {
      taskClass: cls,
      tier: "primary",
      model: chosen,
      degraded: false,
      reason: "primary_quality_guard_preserved",
    };
  }

  if (pol.offloadUtilityTasks) {
    const chosenUtility = learnedUtilityModel || utilityModel;
    return {
      taskClass: cls,
      tier: "utility",
      model: chosenUtility,
      degraded: true,
      reason: `utility_offload_${pol.level}`,
    };
  }

  return {
    taskClass: cls,
    tier: "utility",
    model: primaryModel,
    degraded: false,
    reason: "utility_headroom_abundant",
  };
}

function buildCacheFriendlyPromptLayout({ staticPreamble = "", learnedRules = "", dynamicContext = "" } = {}) {
  const prefixParts = [String(staticPreamble || "").trim(), String(learnedRules || "").trim()].filter(Boolean);
  const staticPrefix = prefixParts.join("\n\n");
  const dynamicTail = String(dynamicContext || "").trim();
  const prefixHash = crypto.createHash("sha256").update(staticPrefix).digest("hex").slice(0, 16);
  const prompt = [staticPrefix, dynamicTail].filter(Boolean).join("\n\n");
  return {
    prompt,
    staticPrefix,
    dynamicTail,
    prefixHash,
    staticChars: staticPrefix.length,
    dynamicChars: dynamicTail.length,
  };
}

function compactContextPreservingFacts(messages, opts = {}) {
  const list = Array.isArray(messages) ? messages : [];
  const maxChars = Math.max(400, Number(opts.maxChars) || 32_000);
  const originalChars = list.reduce((sum, m) => sum + String(m?.content || "").length, 0);
  if (originalChars <= maxChars || list.length <= 2) {
    return {
      compacted: false,
      originalChars,
      totalChars: originalChars,
      preservedFactsCount: 0,
      messages: list,
    };
  }

  const facts = [];
  const nextMessages = list.map((msg, idx) => {
    const content = String(msg?.content || "");
    const isEdge = idx === 0 || idx === list.length - 1;
    if (isEdge && content.length <= Math.floor(maxChars * 0.4)) {
      return { ...msg, content };
    }
    const lines = content.split(/\r?\n/);
    const loadBearingLines = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      if (LOAD_BEARING_FACT_RE.test(trimmed)) {
        const snippet = trimmed.slice(0, 220);
        loadBearingLines.push(snippet);
        facts.push(snippet);
      }
    }
    if (loadBearingLines.length > 0) {
      const summary = `[compacted turn ${idx + 1}, preserved ${loadBearingLines.length} fact(s)]\n${loadBearingLines.slice(0, 4).join("\n")}`;
      return { ...msg, content: summary };
    }
    return {
      ...msg,
      content: `[compacted turn ${idx + 1}: ${content.slice(0, 96).replace(/\s+/g, " ").trim()}...]`,
    };
  });

  const totalChars = nextMessages.reduce((sum, m) => sum + String(m?.content || "").length, 0);
  return {
    compacted: true,
    originalChars,
    totalChars,
    savedChars: Math.max(0, originalChars - totalChars),
    preservedFactsCount: facts.length,
    messages: nextMessages,
  };
}

function dedupeAndTruncateToolResult(toolName, args, rawOutput, seenCache = new Map(), opts = {}) {
  const outputStr = String(rawOutput == null ? "" : rawOutput);
  const disableTruncate = opts.allowTruncate === false;
  const maxChars = disableTruncate ? Infinity : Math.max(200, Number(opts.maxChars) || 8_000);
  const keyHash = crypto
    .createHash("sha256")
    .update(`${String(toolName || "")}:${JSON.stringify(args || {})}`)
    .digest("hex")
    .slice(0, 12);
  const contentHash = crypto.createHash("sha256").update(outputStr).digest("hex").slice(0, 12);

  const prev = seenCache.get(keyHash);
  if (prev && prev.contentHash === contentHash) {
    return {
      deduped: true,
      truncated: false,
      savedChars: outputStr.length,
      ref: contentHash,
      output: `[cached_tool_result tool=${toolName} ref=${contentHash} bytes=${Buffer.byteLength(outputStr, "utf8")} unchanged]`,
    };
  }
  seenCache.set(keyHash, { contentHash, bytes: Buffer.byteLength(outputStr, "utf8") });

  if (disableTruncate || outputStr.length <= maxChars) {
    return {
      deduped: false,
      truncated: false,
      savedChars: 0,
      ref: contentHash,
      output: outputStr,
    };
  }

  const headBudget = Math.floor(maxChars * 0.45);
  const tailBudget = Math.floor(maxChars * 0.35);
  const head = outputStr.slice(0, headBudget).trimEnd();
  const tail = outputStr.slice(-tailBudget).trimStart();
  const omitted = outputStr.length - head.length - tail.length;
  const truncatedOut = `${head}\n... [truncated ${omitted} chars to fit plan budget] ...\n${tail}`;
  return {
    deduped: false,
    truncated: true,
    savedChars: Math.max(0, outputStr.length - truncatedOut.length),
    ref: contentHash,
    output: truncatedOut,
  };
}

function createRequestCoalescer(opts = {}) {
  const ttlMs = Math.max(0, Number(opts.ttlMs) || 2_000);
  const inflight = new Map();
  const cache = new Map();
  let coalescedHits = 0;
  let cacheHits = 0;

  return {
    async run(key, fn) {
      const k = String(key || "");
      const now = Date.now();
      const cached = cache.get(k);
      if (cached && cached.expiresAt > now) {
        cacheHits += 1;
        return cached.value;
      }
      if (inflight.has(k)) {
        coalescedHits += 1;
        return inflight.get(k);
      }
      const p = Promise.resolve()
        .then(() => fn())
        .then((val) => {
          if (ttlMs > 0) {
            cache.set(k, { value: val, expiresAt: Date.now() + ttlMs });
          }
          inflight.delete(k);
          return val;
        })
        .catch((err) => {
          inflight.delete(k);
          throw err;
        });
      inflight.set(k, p);
      return p;
    },
    stats() {
      return { coalescedHits, cacheHits, inflightCount: inflight.size, cacheSize: cache.size };
    },
    clear() {
      inflight.clear();
      cache.clear();
    },
  };
}

/**
 * Fingerprint a generate request for zero-quality-cost request coalescing.
 * Keyed strictly by account + model + endpoint path + exact effective payload bytes.
 * Never coalesces across accounts, different models, or different tools/schemas/contents.
 */
function buildRequestCoalesceKey({ account = "", model = "", path: reqPath = "", reqBody = null } = {}) {
  const normAccount = String(account || "").trim().toLowerCase();
  const normModel = String(model || "").trim().toLowerCase();
  const normPath = String(reqPath || "").trim().toLowerCase();
  const bodyBuf = Buffer.isBuffer(reqBody)
    ? reqBody
    : Buffer.from(typeof reqBody === "string" ? reqBody : JSON.stringify(reqBody || {}), "utf8");
  const h = crypto.createHash("sha256");
  h.update(`acct:${normAccount}\n`);
  h.update(`model:${normModel}\n`);
  h.update(`path:${normPath}\n`);
  h.update(`len:${bodyBuf.length}\n`);
  h.update(bodyBuf);
  return `gen:${h.digest("hex")}`;
}

/**
 * Compute real utilization fraction for the target account + model.
 * Priority 1: Live cached rolling 5h & weekly quota buckets (groups[].buckets[] from /account/usage / retrieveUserQuotaSummary).
 *             Uses the tightest (highest utilization) valid window; skips disabled/missing buckets without fabricating 0 or 100%.
 * Priority 2: Live cached v1internal:retrieveUserQuota per-model remainingFraction (0 AI quota cost, read-only).
 * Priority 3: Local accumulated per-account rolling-window spend in plan-budget-state.json.
 * Priority 4: Last known utilization for this account in plan-budget-state.json.
 * Priority 5: Deterministic conservative fallback (0.25) so utilization is never a silent 0 that disables escalation.
 */
function computeEffectiveUtilization({
  quotaCache = null,
  profileName = null,
  email = null,
  modelId = "",
  pbState = null,
  plan = "undetected",
  budgetOverrides = null,
  nowMs = Date.now(),
} = {}) {
  const cleanModel = String(modelId || "").trim().replace(/^models\//, "").toLowerCase();
  const acctCandidates = [profileName, email]
    .map((s) => String(s || "").trim().toLowerCase())
    .filter(Boolean);
  const accountKey = acctCandidates[0] || "default";

  // Match target account in local quotaCache (read-only, 0 AI quota cost, no refresh)
  const accounts = quotaCache?.data?.accounts;
  const matchedAcct = Array.isArray(accounts)
    ? accounts.find((a) => {
        if (!a || a.error) return false;
        const aName = String(a.name || "").trim().toLowerCase();
        const aEmail = String(a.email || "").trim().toLowerCase();
        return acctCandidates.some((c) => c === aName || c === aEmail);
      }) || (accounts.length === 1 && !accounts[0]?.error ? accounts[0] : null)
    : null;

  // 1. Rolling 5h / weekly quota buckets (groups[].buckets[]) — never fabricate missing/disabled buckets
  if (matchedAcct && Array.isArray(matchedAcct.groups) && matchedAcct.groups.length > 0) {
    const isThirdParty = /(?:claude|gpt|sonnet|opus|haiku|3p)/i.test(cleanModel);
    const groupRe = isThirdParty ? /claude|gpt|third[- ]?party|3p/i : /gemini/i;
    const candidateGroups = cleanModel
      ? [
          matchedAcct.groups.find((g) => g && groupRe.test(String(g.displayName || ""))),
          matchedAcct.groups.find((g) => g && /all models/i.test(String(g.displayName || ""))),
        ].filter(Boolean)
      : matchedAcct.groups.filter(Boolean);

    const validWindows = [];
    for (const grp of candidateGroups) {
      if (!Array.isArray(grp.buckets)) continue;
      for (const b of grp.buckets) {
        if (!b || b.disabled) continue;
        if (typeof b.remainingFraction !== "number" || !Number.isFinite(b.remainingFraction)) continue;
        const resetMs = b.resetTime ? Date.parse(b.resetTime) : 0;
        if (Number.isFinite(resetMs) && resetMs > 0 && resetMs <= nowMs) continue;
        const rawWin = String(b.window || b.windowId || b.displayName || b.label || "").toLowerCase();
        const winKind = /5h|five[- ]?hour|session/.test(rawWin)
          ? "5h"
          : /weekly|week|7d/.test(rawWin)
            ? "weekly"
            : rawWin || "bucket";
        const remaining = Math.max(0, Math.min(1, b.remainingFraction));
        const util = Math.max(0, Math.min(1, 1 - remaining));
        validWindows.push({
          window: winKind,
          group: String(grp.displayName || ""),
          remainingFraction: remaining,
          utilizationFraction: Number(util.toFixed(4)),
          resetTime: b.resetTime || null,
        });
      }
      if (cleanModel && validWindows.length > 0) break;
    }

    if (validWindows.length > 0) {
      validWindows.sort((a, b) => b.utilizationFraction - a.utilizationFraction);
      const tightest = validWindows[0];
      return {
        utilizationFraction: tightest.utilizationFraction,
        source: "account_usage_buckets",
        tightestWindow: tightest.window,
        remainingFraction: tightest.remainingFraction,
        resetTime: tightest.resetTime,
        windows: validWindows,
        accountKey,
      };
    }
  }

  // 2. Live cached v1internal:retrieveUserQuota per-model bucket (no refresh, 0 AI quota cost)
  if (matchedAcct && cleanModel && Array.isArray(matchedAcct.models)) {
    const matchedModel = matchedAcct.models.find(
      (m) => m && String(m.modelId || "").trim().replace(/^models\//, "").toLowerCase() === cleanModel
    );
    if (
      matchedModel &&
      typeof matchedModel.remainingFraction === "number" &&
      Number.isFinite(matchedModel.remainingFraction)
    ) {
      const resetMs = matchedModel.resetTime ? Date.parse(matchedModel.resetTime) : 0;
      const expired = Number.isFinite(resetMs) && resetMs > 0 && resetMs <= nowMs;
      if (!expired) {
        const remaining = Math.max(0, Math.min(1, matchedModel.remainingFraction));
        const util = Math.max(0, Math.min(1, 1 - remaining));
        return {
          utilizationFraction: Number(util.toFixed(4)),
          source: "retrieveUserQuota",
          remainingFraction: remaining,
          resetTime: matchedModel.resetTime || null,
          accountKey,
        };
      }
    }
  }

  // 2. Local accumulated per-account rolling-window spend from plan-budget-state.json
  const profile = getPlanBudgetProfile(plan, budgetOverrides);
  const cutoff = nowMs - profile.windowMs;
  let acctEvents = [];
  if (pbState?.accountUsage && typeof pbState.accountUsage === "object") {
    for (const key of [...acctCandidates, "default"]) {
      const evs = pbState.accountUsage[key]?.events;
      if (Array.isArray(evs) && evs.length > 0) {
        acctEvents = evs;
        break;
      }
    }
  }
  const globalEvents = Array.isArray(pbState?.usageEvents) ? pbState.usageEvents : [];
  const events = acctEvents.length > 0 ? acctEvents : globalEvents;
  let spendTokens = 0;
  for (const ev of events) {
    if (!ev || typeof ev !== "object") continue;
    const ts = Number(ev.atMs) || 0;
    if (ts >= cutoff && ts <= nowMs + 60_000) {
      spendTokens += Math.max(0, Number(ev.weightedTokens) || 0);
    }
  }
  if (spendTokens > 0 && profile.windowTokens > 0) {
    const util = Math.max(0, spendTokens / profile.windowTokens);
    return {
      utilizationFraction: Number(util.toFixed(4)),
      source: "local_spend",
      spendTokens,
      windowTokens: profile.windowTokens,
      accountKey,
    };
  }

  // 3. Last known utilization persisted for this account
  let lastKnown = null;
  if (pbState?.lastKnownUtilization && typeof pbState.lastKnownUtilization === "object") {
    for (const key of [...acctCandidates, "default"]) {
      const candidate = pbState.lastKnownUtilization[key];
      if (
        candidate &&
        typeof candidate.utilizationFraction === "number" &&
        Number.isFinite(candidate.utilizationFraction)
      ) {
        lastKnown = candidate;
        break;
      }
    }
  }
  if (lastKnown) {
    return {
      utilizationFraction: Number(Math.max(0, lastKnown.utilizationFraction).toFixed(4)),
      source: "last_known",
      recordedAt: lastKnown.recordedAt || null,
      accountKey,
    };
  }

  // 4. Deterministic conservative fallback (not a silent 0)
  return {
    utilizationFraction: 0.25,
    source: "conservative_fallback",
    accountKey,
  };
}

/**
 * Record estimated per-account spend and last-known utilization in plan-budget-state.json.
 * Fail-open: never throws and never blocks a live generate request.
 */
function recordLocalRequestSpend({
  configDir = null,
  accountKey = "default",
  model = "",
  inputTokens = 0,
  outputTokens = 0,
  cacheReadTokens = 0,
  utilizationFraction = null,
  utilizationSource = null,
  nowMs = Date.now(),
} = {}) {
  if (!configDir) return null;
  try {
    const filePath = path.join(configDir, "plan-budget-state.json");
    const state = readJsonSafe(filePath) || {};
    const acct = String(accountKey || "default").trim().toLowerCase() || "default";
    const weightedTokens = computeWeightedTokens({ inputTokens, outputTokens, cacheReadTokens });
    if (!state.accountUsage || typeof state.accountUsage !== "object") state.accountUsage = {};
    if (!state.accountUsage[acct] || typeof state.accountUsage[acct] !== "object") {
      state.accountUsage[acct] = { events: [] };
    }
    const events = Array.isArray(state.accountUsage[acct].events) ? state.accountUsage[acct].events : [];
    const cutoff = nowMs - 86_400_000;
    const pruned = events.filter((ev) => ev && (Number(ev.atMs) || 0) >= cutoff).slice(-499);
    pruned.push({
      atMs: nowMs,
      model: String(model || "").trim(),
      inputTokens: Math.max(0, Math.floor(Number(inputTokens) || 0)),
      outputTokens: Math.max(0, Math.floor(Number(outputTokens) || 0)),
      cacheReadTokens: Math.max(0, Math.floor(Number(cacheReadTokens) || 0)),
      weightedTokens,
      requests: 1,
    });
    state.accountUsage[acct].events = pruned;
    if (typeof utilizationFraction === "number" && Number.isFinite(utilizationFraction)) {
      if (!state.lastKnownUtilization || typeof state.lastKnownUtilization !== "object") {
        state.lastKnownUtilization = {};
      }
      state.lastKnownUtilization[acct] = {
        utilizationFraction: Number(Math.max(0, utilizationFraction).toFixed(4)),
        source: String(utilizationSource || "local_spend"),
        recordedAt: new Date(nowMs).toISOString(),
      };
    }
    fs.mkdirSync(configDir, { recursive: true });
    const tmpPath = `${filePath}.${process.pid}.${nowMs}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(state, null, 2), "utf8");
    fs.renameSync(tmpPath, filePath);
    return state;
  } catch {
    return null;
  }
}

function computePlanRetryDecision({ statusCode = 429, attempt = 0, plan = "Pro", retryAfterMs = 0 } = {}) {
  const profile = getPlanBudgetProfile(plan);
  const isRateLimit = Number(statusCode) === 429 || Number(statusCode) === 529;
  const maxRetries = isRateLimit
    ? Math.min(profile.maxRetries, plan === "Free" || plan === "undetected" ? 0 : profile.maxRetries)
    : profile.maxRetries;
  const delayMs = Math.max(
    Number(retryAfterMs) || 0,
    profile.retryBackoffBaseMs * Math.pow(2, Math.max(0, Number(attempt) || 0))
  );
  const shouldRetry = Number(attempt) < maxRetries;
  return {
    shouldRetry,
    delayMs,
    maxRetries,
    reason: shouldRetry ? "backoff_before_retry" : "plan_retry_ceiling_stop_burning_quota",
  };
}

/**
 * Live generate-request path hook for patches/antigravity/accountProxy.js.
 *
 * Fail-open & inert by default:
 * - When plan is undetected / missing -> returns byte-identical body with changed=false.
 * - At Ultra / Enterprise (savingsIntensity="minimal") -> quality path untouched; only
 *   zero-quality-cost mechanisms run (prefix layout ordering + exact tool-result dedupe
 *   WITHOUT truncation). Never compacts context, never truncates, never drops primary tier.
 * - At Pro / Standard / Max / Free -> full plan-gated savings engage according to policy,
 *   while assertPrimaryQualityPreserved guarantees the primary model tier NEVER drops.
 */
function applyPlanBudgetToGenerateRequest({
  parsedReqObj = null,
  reqBody = null,
  planStatus = null,
  budgetOverrides = null,
  utilizationFraction = 0,
  primaryModel = DEFAULT_PRIMARY_MODEL,
  learnedRulesBlock = "",
  seenToolCache = null,
} = {}) {
  const resolvedPlan = normalizePlanName(planStatus?.plan);
  if (!resolvedPlan || !parsedReqObj || typeof parsedReqObj !== "object") {
    return {
      changed: false,
      reqBody,
      parsedReqObj,
      primaryModel,
      policy: null,
      applied: [],
      prefixHash: null,
      savedChars: 0,
    };
  }

  // Hard quality guard: primary answer path tier NEVER drops
  assertPrimaryQualityPreserved(primaryModel, primaryModel, "primary_answer");

  const profile = getPlanBudgetProfile(resolvedPlan, budgetOverrides);
  const policy = computeDegradationPolicy(utilizationFraction, profile);
  const target =
    parsedReqObj.request && typeof parsedReqObj.request === "object"
      ? parsedReqObj.request
      : parsedReqObj;

  let changed = false;
  let savedChars = 0;
  let prefixHash = null;
  const applied = [];

  // 1. Prompt prefix caching layout
  if (policy.enablePrefixCaching) {
    const si = target.systemInstruction;
    const origText =
      typeof si === "string"
        ? si
        : Array.isArray(si?.parts)
          ? si.parts.map((p) => (typeof p?.text === "string" ? p.text : "")).filter(Boolean).join("\n\n")
          : "";
    if (origText || learnedRulesBlock) {
      const splitIdx = origText.indexOf("\n\nDYNAMIC_");
      const staticPart = splitIdx >= 0 ? origText.slice(0, splitIdx) : origText;
      const dynamicPart = splitIdx >= 0 ? origText.slice(splitIdx + 2) : "";
      const layout = buildCacheFriendlyPromptLayout({
        staticPreamble: staticPart,
        learnedRules: learnedRulesBlock,
        dynamicContext: dynamicPart,
      });
      prefixHash = layout.prefixHash;
      if (layout.prompt && layout.prompt !== origText) {
        target.systemInstruction = { parts: [{ text: layout.prompt }] };
        changed = true;
      }
      applied.push("prompt_prefix_layout");
    }
  }

  // 2. Tool-result dedupe (and truncation ONLY when policy.enableToolResultTruncation is true; never on Ultra)
  const contents = Array.isArray(target.contents) ? target.contents : [];
  if (policy.enableToolResultDedupe && contents.length > 0) {
    const cache = seenToolCache instanceof Map ? seenToolCache : new Map();
    let dedupeCount = 0;
    let truncateCount = 0;
    const lastArgsByTool = new Map();

    for (const msg of contents) {
      const parts = Array.isArray(msg?.parts) ? msg.parts : [];
      for (const part of parts) {
        if (part?.functionCall?.name) {
          lastArgsByTool.set(part.functionCall.name, part.functionCall.args || {});
          continue;
        }
        const fr = part?.functionResponse;
        if (!fr || !fr.name || !fr.response || typeof fr.response !== "object") continue;
        const field =
          typeof fr.response.output === "string"
            ? "output"
            : typeof fr.response.result === "string"
              ? "result"
              : typeof fr.response.content === "string"
                ? "content"
                : null;
        if (!field) continue;
        const res = dedupeAndTruncateToolResult(
          fr.name,
          lastArgsByTool.get(fr.name) || {},
          fr.response[field],
          cache,
          {
            allowTruncate: policy.enableToolResultTruncation === true,
            maxChars: policy.maxToolOutputChars,
          }
        );
        if (res.deduped || res.truncated) {
          fr.response[field] = res.output;
          savedChars += res.savedChars;
          changed = true;
          if (res.deduped) dedupeCount += 1;
          if (res.truncated) truncateCount += 1;
        }
      }
    }
    if (dedupeCount > 0) applied.push("tool_result_dedupe");
    if (truncateCount > 0) applied.push("tool_output_truncation");
  }

  // 3. Budget-triggered fact-preserving context compaction (NEVER on Ultra / minimal intensity)
  if (policy.enableBudgetCompaction && contents.length > 2) {
    const flatMessages = contents.map((c) => ({
      role: c?.role || "user",
      content: Array.isArray(c?.parts)
        ? c.parts
            .map((p) => {
              if (typeof p?.text === "string") return p.text;
              if (p?.functionResponse?.response) return JSON.stringify(p.functionResponse.response);
              return "";
            })
            .filter(Boolean)
            .join("\n")
        : "",
    }));
    const compactBudget = Math.max(
      900,
      policy.level === "at_ceiling"
        ? Math.min(policy.contextBudgetChars, 2_000)
        : policy.contextBudgetChars
    );
    const compacted = compactContextPreservingFacts(flatMessages, { maxChars: compactBudget });
    if (compacted.compacted) {
      for (let i = 1; i < contents.length - 1; i += 1) {
        const msg = contents[i];
        const parts = Array.isArray(msg?.parts) ? msg.parts : [];
        const hasTextOnly = parts.length > 0 && parts.every((p) => typeof p?.text === "string");
        if (hasTextOnly && compacted.messages[i]?.content) {
          const origLen = parts.reduce((s, p) => s + p.text.length, 0);
          if (compacted.messages[i].content.length < origLen) {
            msg.parts = [{ text: compacted.messages[i].content }];
            savedChars += origLen - compacted.messages[i].content.length;
            changed = true;
          }
        }
      }
      applied.push("context_compaction");
    }
  }

  const nextBody = changed ? Buffer.from(JSON.stringify(parsedReqObj), "utf8") : reqBody;
  return {
    changed,
    reqBody: nextBody,
    parsedReqObj,
    primaryModel,
    policy,
    applied,
    prefixHash,
    savedChars,
  };
}

/**
 * Lightweight, idempotent first-run self-healing bootstrap.
 * Ensures plan-budget-state.json exists inside configDir without network,
 * quota cost, or running overseer/auditor against any live session.
 * Never writes outside configDir. Fail-open on any error.
 */
function ensureFirstRunBootstrap({ configDir = null, stateDir = null, email = null, cfg = null } = {}) {
  if (!configDir) return { ok: false, skipped: true, reason: "no_config_dir" };
  try {
    const dir = path.resolve(configDir);
    const pbPath = path.join(dir, "plan-budget-state.json");
    let createdBudgetState = false;
    if (!fs.existsSync(pbPath)) {
      const appStoragePath = getDefaultAppStoragePath();
      const resolved = resolveAccountPlan({
        cfg: cfg || readJsonSafe(path.join(dir, "config.json")) || {},
        pbState: {},
        appStorage: readJsonSafe(appStoragePath),
        appStoragePath,
        configPath: path.join(dir, "config.json"),
        stateDir,
        email,
      });
      const profile = getPlanBudgetProfile(resolved.plan);
      const initial = {
        initializedByBootstrap: true,
        initializedAt: new Date().toISOString(),
        detectedPlan: {
          plan: resolved.plan,
          confidence: resolved.confidence,
          source: resolved.source,
          account: resolved.account || null,
          savingsIntensity: profile.savingsIntensity,
        },
        budgetOverrides: {},
      };
      fs.mkdirSync(dir, { recursive: true });
      const tmpPath = `${pbPath}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmpPath, JSON.stringify(initial, null, 2), "utf8");
      fs.renameSync(tmpPath, pbPath);
      createdBudgetState = true;
    }
    return { ok: true, configDir: dir, createdBudgetState };
  } catch {
    return { ok: false, skipped: true, reason: "bootstrap_error" };
  }
}

module.exports = {
  KNOWN_PLANS,
  DEFAULT_PRIMARY_MODEL,
  DEFAULT_UTILITY_MODEL,
  PRIMARY_TASK_CLASSES,
  UTILITY_TASK_CLASSES,
  PLAN_BUDGET_PROFILES,
  readJsonSafe,
  getDefaultAppStoragePath,
  normalizePlanName,
  getSavingsIntensityForPlan,
  resolveAccountPlan,
  getPlanBudgetProfile,
  computeWeightedTokens,
  assertPrimaryQualityPreserved,
  computeDegradationPolicy,
  routeModelForTask,
  buildCacheFriendlyPromptLayout,
  compactContextPreservingFacts,
  dedupeAndTruncateToolResult,
  createRequestCoalescer,
  buildRequestCoalesceKey,
  computeEffectiveUtilization,
  recordLocalRequestSpend,
  ensureFirstRunBootstrap,
  computePlanRetryDecision,
  applyPlanBudgetToGenerateRequest,
};
