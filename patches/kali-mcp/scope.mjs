import { execFile } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const EXIT_AUTHORIZED = 0;
export const EXIT_DENIED = 3;
export const EXIT_ERROR = 4;

export const AUTHORIZATION_REQUIREMENTS_SUMMARY = [
  "Written authorization is required before any active or passive assessment against external targets:",
  "1. Asset owner sign-off from an authorized representative.",
  "2. Named approver and verifiable email contact.",
  "3. Explicit list of authorized domains or IP addresses.",
  "4. Permitted assessment techniques and scope boundaries.",
  "5. Defined start and end time window (UTC ISO-8601).",
  "6. Rules of engagement (rate limits, exclusions, escalation contact).",
].join("\n");

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const DOMAIN_LABEL_RE = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const IPV4_RE = /^(?:\d{1,3}\.){3}\d{1,3}$/;

export class ScopeGateError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "ScopeGateError";
    this.code = details.code || "SCOPE_DENIED";
    this.exitCode = details.exitCode ?? null;
    this.domain = details.domain || "";
    this.checkResult = details.checkResult || null;
  }
}

export function normalizeTargetHost(raw) {
  if (typeof raw !== "string") return "";
  let s = raw.trim().toLowerCase();
  if (!s) return "";
  if (s.includes("://")) {
    try {
      const u = new URL(s);
      s = u.hostname.toLowerCase();
    } catch {
      return "";
    }
  } else {
    // Strip path/query/fragment if someone passed host/path
    const slashIdx = s.search(/[/?#]/);
    if (slashIdx !== -1) s = s.slice(0, slashIdx);
    // Strip port for host:port (not IPv6 bracketed)
    if (s.startsWith("[")) {
      const closeIdx = s.indexOf("]");
      if (closeIdx !== -1) s = s.slice(1, closeIdx);
    } else if (s.includes(":") && s.indexOf(":") === s.lastIndexOf(":")) {
      s = s.slice(0, s.indexOf(":"));
    }
  }
  s = s.replace(/\.+$/, "");
  if (!s || s.startsWith("*.")) return "";
  return s;
}

export function isValidTargetHost(host) {
  if (!host || host.length > 253) return false;
  if (IPV4_RE.test(host)) {
    return host.split(".").every((octet) => {
      const n = Number(octet);
      return Number.isInteger(n) && n >= 0 && n <= 255;
    });
  }
  if (host.includes(":")) {
    // Basic IPv6 sanity check
    return /^[0-9a-f:]+$/i.test(host);
  }
  const labels = host.split(".");
  if (labels.length < 1) return false;
  return labels.every((label) => DOMAIN_LABEL_RE.test(label));
}

export function isScopeGateDisabled(env = process.env) {
  return String(env.KALI_SCOPE_GATE || "").trim().toLowerCase() === "off";
}

export function getProxygateCachePath(env = process.env, homeDir = os.homedir()) {
  if (env.PROXYGATE_CACHE_FILE && String(env.PROXYGATE_CACHE_FILE).trim()) {
    return path.resolve(String(env.PROXYGATE_CACHE_FILE).trim());
  }
  if (env.XDG_CACHE_HOME && String(env.XDG_CACHE_HOME).trim()) {
    return path.join(String(env.XDG_CACHE_HOME).trim(), "proxygate", "grants.json");
  }
  return path.join(homeDir, ".cache", "proxygate", "grants.json");
}

export function getLocalGrantsPath(env = process.env, homeDir = os.homedir()) {
  if (env.KALI_LOCAL_GRANTS_FILE && String(env.KALI_LOCAL_GRANTS_FILE).trim()) {
    return path.resolve(String(env.KALI_LOCAL_GRANTS_FILE).trim());
  }
  return path.join(homeDir, ".local", "state", "kali-mcp", "local-grants.json");
}

function runCommand(bin, args, options = {}) {
  const timeoutMs = options.timeoutMs ?? 15000;
  return new Promise((resolve) => {
    execFile(
      bin,
      args,
      {
        env: options.env || process.env,
        timeout: timeoutMs,
        maxBuffer: 1024 * 1024,
      },
      (err, stdout, stderr) => {
        if (!err) {
          resolve({ exitCode: 0, stdout: String(stdout || ""), stderr: String(stderr || ""), spawnError: null });
          return;
        }
        if (typeof err.code === "number") {
          resolve({ exitCode: err.code, stdout: String(stdout || ""), stderr: String(stderr || ""), spawnError: null });
          return;
        }
        resolve({
          exitCode: EXIT_ERROR,
          stdout: String(stdout || ""),
          stderr: String(stderr || ""),
          spawnError: err.message || String(err),
        });
      }
    );
  });
}

export async function checkScope(rawDomain, options = {}) {
  const env = options.env || process.env;
  const domain = normalizeTargetHost(rawDomain);
  if (!domain || !isValidTargetHost(domain)) {
    return {
      authorized: false,
      domain: String(rawDomain || ""),
      exit_code: EXIT_ERROR,
      mode: "enforced",
      error: `Invalid target domain or host: "${String(rawDomain || "")}"`,
    };
  }

  if (isScopeGateDisabled(env)) {
    return {
      authorized: true,
      domain,
      exit_code: EXIT_AUTHORIZED,
      mode: "lab_bypass",
      grant_id: null,
      approver_email: null,
      warning: "KALI_SCOPE_GATE=off: scope gate disabled for local lab mode.",
    };
  }

  const bin = String(env.PROXYGATE_BIN || "proxygate").trim() || "proxygate";
  const args = ["check", "--domain", domain, "--json"];
  if (options.configPath) {
    args.push("--config", String(options.configPath));
  }

  const res = await runCommand(bin, args, { env, timeoutMs: options.timeoutMs ?? 15000 });
  let parsed = null;
  if (res.stdout.trim()) {
    try {
      parsed = JSON.parse(res.stdout.trim());
    } catch {
      parsed = null;
    }
  }

  if (res.spawnError) {
    return {
      authorized: false,
      domain,
      exit_code: EXIT_ERROR,
      mode: "enforced",
      error: `Scope gate failed closed: could not execute "${bin}": ${res.spawnError}`,
    };
  }

  if (res.exitCode === EXIT_AUTHORIZED) {
    if (parsed && parsed.authorized === false) {
      return {
        authorized: false,
        domain,
        exit_code: EXIT_DENIED,
        mode: "enforced",
        grant_id: parsed.grant_id ?? null,
        approver_email: parsed.approver_email ?? null,
        error: `Target "${domain}" is not authorized according to proxygate response.`,
      };
    }
    return {
      authorized: true,
      domain,
      exit_code: EXIT_AUTHORIZED,
      mode: "enforced",
      grant_id: parsed?.grant_id ?? null,
      target_domain: parsed?.target_domain ?? domain,
      approver_name: parsed?.approver_name ?? null,
      approver_email: parsed?.approver_email ?? null,
      authorization_ref: parsed?.authorization_ref ?? null,
      techniques_allowed: parsed?.techniques_allowed ?? null,
      window_start: parsed?.window_start ?? null,
      window_end: parsed?.window_end ?? null,
      from_cache: Boolean(parsed?.from_cache),
    };
  }

  if (res.exitCode === EXIT_DENIED) {
    return {
      authorized: false,
      domain,
      exit_code: EXIT_DENIED,
      mode: "enforced",
      grant_id: parsed?.grant_id ?? null,
      approver_email: parsed?.approver_email ?? null,
      error: `Scope denied (exit 3): no active authorization grant covers "${domain}".`,
    };
  }

  const stderrDetail = res.stderr.trim() ? ` (${res.stderr.trim()})` : "";
  return {
    authorized: false,
    domain,
    exit_code: res.exitCode,
    mode: "enforced",
    error: `Scope gate failed closed (exit ${res.exitCode}) for "${domain}"${stderrDetail}.`,
  };
}

export async function enforceScope(rawDomain, options = {}) {
  const result = await checkScope(rawDomain, options);
  if (!result.authorized) {
    const code = result.exit_code === EXIT_DENIED ? "SCOPE_DENIED" : "GATE_ERROR";
    throw new ScopeGateError(result.error || `Target "${result.domain}" is not authorized.`, {
      code,
      exitCode: result.exit_code,
      domain: result.domain,
      checkResult: result,
    });
  }
  return result;
}

function readJsonFileSafe(filePath) {
  if (!filePath || !fs.existsSync(filePath)) return null;
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

function isGrantActive(grant, nowMs) {
  if (!grant || typeof grant !== "object") return false;
  if (grant.status && String(grant.status).toLowerCase() !== "active") return false;
  if (grant.window_end) {
    const endMs = Date.parse(grant.window_end);
    if (!Number.isFinite(endMs) || endMs <= nowMs) return false;
  }
  if (grant.window_start) {
    const startMs = Date.parse(grant.window_start);
    if (Number.isFinite(startMs) && startMs > nowMs) return false;
  }
  return true;
}

export async function getScopeStatus(args = {}, options = {}) {
  const env = options.env || process.env;
  const homeDir = options.homeDir || os.homedir();
  const nowMs = options.nowMs ?? Date.now();
  const gateDisabled = isScopeGateDisabled(env);

  let refreshResult = null;
  if (args.refresh && !gateDisabled) {
    const bin = String(env.PROXYGATE_BIN || "proxygate").trim() || "proxygate";
    const cmdArgs = ["cache"];
    if (args.config_path) cmdArgs.push("--config", String(args.config_path));
    const res = await runCommand(bin, cmdArgs, { env, timeoutMs: options.timeoutMs ?? 15000 });
    refreshResult = {
      ok: res.exitCode === 0 && !res.spawnError,
      exit_code: res.exitCode,
      error: res.spawnError || (res.exitCode !== 0 ? res.stderr.trim() || `exit ${res.exitCode}` : null),
    };
  }

  const cachePath = args.cache_path ? path.resolve(String(args.cache_path)) : getProxygateCachePath(env, homeDir);
  const localGrantsPath = getLocalGrantsPath(env, homeDir);

  const cacheData = readJsonFileSafe(cachePath);
  const localData = readJsonFileSafe(localGrantsPath);

  const activeGrants = [];
  const authorizedDomains = new Set();

  if (cacheData && Array.isArray(cacheData.grants)) {
    for (const g of cacheData.grants) {
      if (isGrantActive(g, nowMs)) {
        activeGrants.push({ source: "proxygate_cache", ...g });
        if (g.target_domain) authorizedDomains.add(normalizeTargetHost(g.target_domain));
      }
    }
  }
  if (cacheData && cacheData.checks && typeof cacheData.checks === "object") {
    for (const [dom, entry] of Object.entries(cacheData.checks)) {
      const res = entry?.result;
      if (res?.authorized && (!res.window_end || Date.parse(res.window_end) > nowMs)) {
        authorizedDomains.add(normalizeTargetHost(res.target_domain || dom));
      }
    }
  }
  if (localData && Array.isArray(localData.grants)) {
    for (const g of localData.grants) {
      if (isGrantActive(g, nowMs)) {
        activeGrants.push({ source: "local_store", ...g });
        if (Array.isArray(g.domains)) {
          for (const d of g.domains) {
            const norm = normalizeTargetHost(d);
            if (norm) authorizedDomains.add(norm);
          }
        } else if (g.target_domain) {
          authorizedDomains.add(normalizeTargetHost(g.target_domain));
        }
      }
    }
  }

  let domainCheck = null;
  if (args.domain) {
    domainCheck = await checkScope(args.domain, options);
  }

  return {
    gate_mode: gateDisabled ? "lab_bypass" : "enforced",
    ...(gateDisabled ? { warning: "KALI_SCOPE_GATE=off: scope gate disabled for local lab mode." } : {}),
    cache_path: cachePath,
    cache_refreshed_at: cacheData?.refreshed_at ?? null,
    local_grants_path: localGrantsPath,
    ...(refreshResult ? { refresh: refreshResult } : {}),
    authorized_domains: [...authorizedDomains].filter(Boolean).sort(),
    active_grants: activeGrants,
    ...(domainCheck ? { domain_check: domainCheck } : {}),
  };
}

function writeJsonAtomic(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(4).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmpPath, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // Ignore cleanup error.
    }
  }
}

export async function authorizeScope(args = {}, options = {}) {
  const env = options.env || process.env;
  const homeDir = options.homeDir || os.homedir();
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  const rawChoice = args.confirmation ?? args.consent;
  const choice = typeof rawChoice === "string" ? rawChoice.trim().toLowerCase() : "";
  const explanation = typeof args.confirmation_explanation === "string" ? args.confirmation_explanation.trim() : "";

  const errors = [];
  if (!["yes", "no", "other"].includes(choice)) {
    errors.push('confirmation (or consent) must be one of "yes", "no", or "other".');
  }

  const approverName = typeof args.approver_name === "string" ? args.approver_name.trim() : "";
  const approverEmail = typeof args.approver_email === "string" ? args.approver_email.trim() : "";
  const authorizationRef = typeof args.authorization_ref === "string" ? args.authorization_ref.trim() : "";

  if (!approverName) {
    errors.push("approver_name is required.");
  }
  if (!approverEmail || !EMAIL_RE.test(approverEmail)) {
    errors.push("A valid approver_email is required.");
  }

  const rawDomains = Array.isArray(args.domains)
    ? args.domains
    : typeof args.domains === "string"
      ? [args.domains]
      : [];
  const normalizedDomains = [];
  const seen = new Set();
  for (const d of rawDomains) {
    const norm = normalizeTargetHost(String(d || ""));
    if (!norm || !isValidTargetHost(norm)) {
      errors.push(`Invalid domain in domains list: "${String(d || "")}".`);
      continue;
    }
    if (!seen.has(norm)) {
      seen.add(norm);
      normalizedDomains.push(norm);
    }
  }
  if (normalizedDomains.length === 0) {
    errors.push("domains must be a non-empty array of valid domains or IPs.");
  }

  const nowMs = options.nowMs ?? Date.now();
  const windowStartStr = args.window_start ? String(args.window_start).trim() : new Date(nowMs).toISOString();
  const windowEndStr = args.window_end ? String(args.window_end).trim() : "";

  const startMs = Date.parse(windowStartStr);
  const endMs = Date.parse(windowEndStr);
  if (!Number.isFinite(startMs)) {
    errors.push("window_start must be a valid ISO-8601 timestamp.");
  }
  if (!windowEndStr || !Number.isFinite(endMs)) {
    errors.push("window_end is required and must be a valid ISO-8601 timestamp.");
  } else if (Number.isFinite(startMs) && endMs <= startMs) {
    errors.push("window_end must be later than window_start.");
  } else if (endMs <= nowMs) {
    errors.push("window_end must be in the future.");
  }

  const techniquesAllowed = Array.isArray(args.techniques_allowed)
    ? args.techniques_allowed.map((t) => String(t).trim()).filter(Boolean).join(", ")
    : typeof args.techniques_allowed === "string"
      ? args.techniques_allowed.trim()
      : "";
  const rulesOfEngagement = typeof args.rules_of_engagement === "string" ? args.rules_of_engagement.trim() : "";

  if (choice === "no") {
    return {
      accepted: false,
      confirmation: "no",
      reason: "Authorization declined by caller (confirmation is \"no\"). No grant was recorded.",
      requirements_summary: AUTHORIZATION_REQUIREMENTS_SUMMARY,
      errors,
    };
  }

  if (choice === "other") {
    return {
      accepted: false,
      confirmation: "other",
      confirmation_explanation: explanation || null,
      reason: "Explicit \"yes\" confirmation is required before recording an authorization grant.",
      requirements_summary: AUTHORIZATION_REQUIREMENTS_SUMMARY,
      errors,
    };
  }

  if (errors.length > 0) {
    return {
      accepted: false,
      confirmation: choice || null,
      reason: "Authorization request failed validation.",
      requirements_summary: AUTHORIZATION_REQUIREMENTS_SUMMARY,
      errors,
    };
  }

  const apiBase = String(env.ESTROHELP_API_BASE || "").trim().replace(/\/+$/, "");
  const apiKey = String(env.ESTROHELP_API_KEY || "").trim();
  const useRemote = Boolean(apiBase && apiKey && !args.offline);

  if (useRemote) {
    const remoteResults = [];
    for (const domain of normalizedDomains) {
      const payload = {
        target_domain: domain,
        target_scope: normalizedDomains.join(","),
        approver_name: approverName,
        approver_email: approverEmail,
        authorization_ref: authorizationRef,
        techniques_allowed: techniquesAllowed || "passive_recon,authorized_assessment",
        rules_of_engagement: rulesOfEngagement,
        window_start: new Date(startMs).toISOString(),
        window_end: new Date(endMs).toISOString(),
      };
      const resp = await fetchImpl(`${apiBase}/api/account/authorizations`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) {
        const errText = await resp.text().catch(() => "");
        throw new Error(`estrohelp API returned HTTP ${resp.status} for ${domain}: ${errText.slice(0, 200)}`);
      }
      const data = await resp.json().catch(() => ({}));
      remoteResults.push({ domain, grant: data });
    }
    return {
      accepted: true,
      storage: "estrohelp_api",
      confirmation: "yes",
      approver_name: approverName,
      approver_email: approverEmail,
      authorization_ref: authorizationRef || null,
      domains: normalizedDomains,
      window_start: new Date(startMs).toISOString(),
      window_end: new Date(endMs).toISOString(),
      techniques_allowed: techniquesAllowed || "passive_recon,authorized_assessment",
      rules_of_engagement: rulesOfEngagement,
      grants: remoteResults,
      requirements_summary: AUTHORIZATION_REQUIREMENTS_SUMMARY,
    };
  }

  // Offline / local grant store (supports expanding domain scope by authorization_ref).
  const storePath = getLocalGrantsPath(env, homeDir);
  const existing = readJsonFileSafe(storePath);
  const grants = Array.isArray(existing?.grants) ? existing.grants : [];

  let updatedGrant = null;
  if (authorizationRef) {
    const idx = grants.findIndex(
      (g) => g && g.authorization_ref === authorizationRef && g.approver_email === approverEmail && g.status === "active"
    );
    if (idx !== -1) {
      const prev = grants[idx];
      const mergedDomains = [...new Set([...(Array.isArray(prev.domains) ? prev.domains : [prev.target_domain].filter(Boolean)), ...normalizedDomains])].sort();
      updatedGrant = {
        ...prev,
        domains: mergedDomains,
        target_domain: mergedDomains[0],
        target_scope: mergedDomains.join(","),
        approver_name: approverName,
        techniques_allowed: techniquesAllowed || prev.techniques_allowed || "passive_recon,authorized_assessment",
        rules_of_engagement: rulesOfEngagement || prev.rules_of_engagement || "",
        window_start: new Date(startMs).toISOString(),
        window_end: new Date(endMs).toISOString(),
        updated_at: new Date(nowMs).toISOString(),
      };
      grants[idx] = updatedGrant;
    }
  }

  if (!updatedGrant) {
    const nextId = grants.reduce((max, g) => Math.max(max, Number(g?.id) || 0), 0) + 1;
    updatedGrant = {
      id: nextId,
      target_domain: normalizedDomains[0],
      domains: normalizedDomains,
      target_scope: normalizedDomains.join(","),
      approver_name: approverName,
      approver_email: approverEmail,
      authorization_ref: authorizationRef || `local-${nextId}`,
      techniques_allowed: techniquesAllowed || "passive_recon,authorized_assessment",
      rules_of_engagement: rulesOfEngagement,
      window_start: new Date(startMs).toISOString(),
      window_end: new Date(endMs).toISOString(),
      status: "active",
      created_at: new Date(nowMs).toISOString(),
    };
    grants.push(updatedGrant);
  }

  writeJsonAtomic(storePath, {
    updated_at: new Date(nowMs).toISOString(),
    grants,
  });

  return {
    accepted: true,
    storage: "local_store",
    store_path: storePath,
    confirmation: "yes",
    grant_id: updatedGrant.id,
    approver_name: updatedGrant.approver_name,
    approver_email: updatedGrant.approver_email,
    authorization_ref: updatedGrant.authorization_ref,
    domains: updatedGrant.domains,
    window_start: updatedGrant.window_start,
    window_end: updatedGrant.window_end,
    techniques_allowed: updatedGrant.techniques_allowed,
    rules_of_engagement: updatedGrant.rules_of_engagement,
    requirements_summary: AUTHORIZATION_REQUIREMENTS_SUMMARY,
  };
}
