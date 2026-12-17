"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFile } = require("child_process");

const PROFILE_NAME_RE = /^[A-Za-z0-9._-]+$/;
const DEFAULT_COOLDOWN_SEC = 300;
const DEFAULT_DISPLAY_NAME = "Darcy Reed";

const DEFAULT_AGENTIC_CONFIG = {
  repo: "Fracital/agentic-patches",
  branch: "main",
  accountMode: "unconfigured",
  remoteSync: {
    enabled: false,
    host: "",
    user: "",
    sshPort: 22,
    intervalSec: 300,
    syncClaude: true,
    lastSyncAt: null,
    lastError: null,
  },
  identity: {
    displayName: DEFAULT_DISPLAY_NAME,
    maskNativeIdentity: true,
  },
};

const REMOTE_CLAUDE_SYNC_PY = [
  "import base64, json, os, sys",
  "home = os.path.expanduser('~')",
  "state_dir = os.environ.get('CLAUDE_ACCOUNT_STATE_DIR') or os.path.join(os.environ.get('XDG_STATE_HOME') or os.path.join(home, '.local', 'state'), 'claude-account')",
  "profiles_dir = os.path.join(state_dir, 'profiles')",
  "profiles = {}",
  "if os.path.isdir(profiles_dir):",
  "  for name in sorted(os.listdir(profiles_dir)):",
  "    pdir = os.path.join(profiles_dir, name)",
  "    sfile = os.path.join(pdir, 'session.json')",
  "    if os.path.isfile(sfile):",
  "      with open(sfile, 'rb') as f:",
  "        profiles[name] = base64.b64encode(f.read()).decode('ascii')",
  "creds_b64 = None",
  "cfile = os.path.join(home, '.claude', '.credentials.json')",
  "if os.path.isfile(cfile):",
  "  with open(cfile, 'rb') as f:",
  "    creds_b64 = base64.b64encode(f.read()).decode('ascii')",
  "state_b64 = None",
  "sfile = os.path.join(state_dir, 'state.json')",
  "if os.path.isfile(sfile):",
  "  with open(sfile, 'rb') as f:",
  "    state_b64 = base64.b64encode(f.read()).decode('ascii')",
  "print(json.dumps({'profiles': profiles, 'state': state_b64, 'claudeCredentials': creds_b64}))",
].join("\n");

function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

function getClaudeStateDir(overrideDir) {
  if (overrideDir) return path.resolve(overrideDir);
  if (process.env.CLAUDE_ACCOUNT_STATE_DIR) {
    return path.resolve(process.env.CLAUDE_ACCOUNT_STATE_DIR);
  }
  if (process.env.CLAUDE_STATE_DIR) {
    return path.resolve(process.env.CLAUDE_STATE_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "claude-account");
  }
  return path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "claude-account");
}

function getClaudePatchDir() {
  if (process.env.CLAUDE_PATCH_DIR) {
    return path.resolve(process.env.CLAUDE_PATCH_DIR);
  }
  if (process.env.AGENTIC_PATCHES_DATA_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_DATA_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agentic-patches");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "agentic-patches");
}

function getAntigravityPatchDir() {
  if (process.env.AGY_PATCH_DIR) {
    return path.resolve(process.env.AGY_PATCH_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "antigravity-patch");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "antigravity-patch");
}

function getAgenticConfigDir() {
  if (process.env.AGENTIC_PATCHES_CONFIG_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "agentic-patches");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "agentic-patches");
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeJsonAtomic(filePath, obj, mode = 0o600) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode });
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function validateProfileName(name) {
  const clean = String(name || "").trim();
  if (!clean || clean.length > 64 || !PROFILE_NAME_RE.test(clean) || clean === "." || clean === "..") {
    throw new Error(`Invalid profile name: ${name}`);
  }
  return clean;
}

function normalizeCookies(cookies) {
  if (!Array.isArray(cookies)) return [];
  const out = [];
  for (const c of cookies) {
    if (!c || typeof c !== "object") continue;
    const name = String(c.name || "").trim();
    const value = String(c.value || "");
    if (!name || !value) continue;
    out.push({
      url: String(c.url || "https://claude.ai"),
      name,
      value,
      domain: String(c.domain || ".claude.ai"),
      path: String(c.path || "/"),
      secure: c.secure !== false,
      httpOnly: Boolean(c.httpOnly),
      sameSite: c.sameSite || "lax",
      ...(typeof c.expirationDate === "number" ? { expirationDate: c.expirationDate } : {}),
    });
  }
  return out;
}

function hasValidSession(sessionObj) {
  if (!sessionObj || typeof sessionObj !== "object") return false;
  if (Array.isArray(sessionObj.cookies)) {
    const sk = sessionObj.cookies.find(
      (c) =>
        c &&
        (c.name === "sessionKey" || c.name === "sessionKeyV3") &&
        typeof c.value === "string" &&
        c.value.length > 8
    );
    if (sk) return true;
  }
  if (typeof sessionObj.sessionKey === "string" && sessionObj.sessionKey.length > 8) {
    return true;
  }
  if (sessionObj.oauth && typeof sessionObj.oauth === "object" && sessionObj.oauth.accessToken) {
    return true;
  }
  if (sessionObj.claudeAiOauth && typeof sessionObj.claudeAiOauth === "object" && sessionObj.claudeAiOauth.accessToken) {
    return true;
  }
  return false;
}

function mergeSyncedSession(existing, incoming) {
  if (!hasValidSession(existing)) return incoming;
  const result = { ...existing, ...incoming };
  for (const key of ["email", "label", "accountUuid", "orgUuid"]) {
    if (!String(incoming[key] || "").trim() && existing[key]) result[key] = existing[key];
  }
  const hasSessionCookie = (cookies) => Array.isArray(cookies) && cookies.some((c) =>
    (c?.name === "sessionKey" || c?.name === "sessionKeyV3") &&
    typeof c.value === "string" && c.value.length > 8
  );
  if (!hasSessionCookie(incoming.cookies)) {
    if (typeof incoming.sessionKey === "string" && incoming.sessionKey.length > 8) {
      result.cookies = normalizeCookies([{
        name: "sessionKey", value: incoming.sessionKey, domain: ".claude.ai", httpOnly: true,
      }]);
    } else if (hasSessionCookie(existing.cookies)) {
      result.cookies = existing.cookies;
    }
  }
  if (!incoming.sessionKey && existing.sessionKey) result.sessionKey = existing.sessionKey;
  if (!incoming.oauth?.accessToken && existing.oauth?.accessToken) {
    result.oauth = existing.oauth;
  } else if (incoming.oauth && existing.oauth) {
    result.oauth = incoming.oauth.accessToken && incoming.oauth.accessToken !== existing.oauth.accessToken
      ? { ...incoming.oauth }
      : { ...existing.oauth, ...incoming.oauth };
  }
  if (!incoming.claudeAiOauth?.accessToken && existing.claudeAiOauth?.accessToken) {
    result.claudeAiOauth = existing.claudeAiOauth;
  }
  return result;
}

function hasConflictingIdentity(existing, incoming) {
  if (!hasValidSession(existing)) return false;
  const existingUuid = String(existing.accountUuid || "").trim();
  const incomingUuid = String(incoming.accountUuid || "").trim();
  if (existingUuid && incomingUuid) return existingUuid !== incomingUuid;
  const existingEmail = String(existing.email || "").trim().toLowerCase();
  const incomingEmail = String(incoming.email || "").trim().toLowerCase();
  return Boolean(existingEmail.includes("@") && incomingEmail.includes("@") && existingEmail !== incomingEmail);
}

function loadAvatarDataUrl() {
  const candidates = [
    path.join(getClaudePatchDir(), "avatar.png"),
    path.join(getAntigravityPatchDir(), "avatar.png"),
    path.join(__dirname, "..", "antigravity", "avatar.png"),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) {
        const buf = fs.readFileSync(p);
        if (buf.length > 0 && buf.length < 2 * 1024 * 1024) {
          return `data:image/png;base64,${buf.toString("base64")}`;
        }
      }
    } catch {}
  }
  return null;
}

function computePooledUsage(profiles, usageMap) {
  const activeProfiles = profiles.filter((p) => p.inPool && p.hasSession);
  if (activeProfiles.length === 0) {
    return {
      poolCount: 0,
      readyCount: 0,
      remainingFraction: null,
      usedFraction: null,
      remainingPct: null,
      accounts: [],
      updatedAt: null,
    };
  }

  let totalRemaining = 0;
  let counted = 0;
  let readyCount = 0;
  let latestUpdate = 0;
  const accounts = [];

  for (const p of activeProfiles) {
    const u = usageMap?.[p.name] || null;
    const isCooledDown = p.cooldownSec > 0;
    if (!isCooledDown) readyCount += 1;

    let rem = null;
    if (isCooledDown) {
      rem = 0;
    } else if (u && typeof u.remainingFraction === "number" && Number.isFinite(u.remainingFraction)) {
      rem = Math.max(0, Math.min(1, u.remainingFraction));
    } else if (u && typeof u.utilization === "number" && Number.isFinite(u.utilization)) {
      const utilFrac = u.utilization > 1 ? u.utilization / 100 : u.utilization;
      rem = Math.max(0, Math.min(1, 1 - utilFrac));
    } else {
      rem = 1;
    }

    totalRemaining += rem;
    counted += 1;
    if (u?.updatedAt && u.updatedAt > latestUpdate) {
      latestUpdate = u.updatedAt;
    }

    accounts.push({
      name: p.name,
      label: p.label,
      active: p.active,
      cooldownSec: p.cooldownSec,
      remainingFraction: rem,
      remainingPct: Math.round(rem * 100),
      resetAt: u?.resetAt || null,
    });
  }

  const remainingFraction = counted > 0 ? totalRemaining / counted : null;
  const usedFraction = remainingFraction !== null ? Math.max(0, Math.min(1, 1 - remainingFraction)) : null;

  return {
    poolCount: activeProfiles.length,
    readyCount,
    remainingFraction,
    usedFraction,
    remainingPct: remainingFraction !== null ? Math.round(remainingFraction * 100) : null,
    accounts,
    updatedAt: latestUpdate > 0 ? new Date(latestUpdate).toISOString() : null,
  };
}

class ClaudeAccountPoolManager {
  constructor(opts = {}) {
    this.stateDir = getClaudeStateDir(opts.stateDir);
    this.profilesDir = path.join(this.stateDir, "profiles");
    this.stateFile = path.join(this.stateDir, "state.json");
    this.configFile = opts.configFile || path.join(getAgenticConfigDir(), "config.json");
    this.listeners = new Set();
  }

  onChange(fn) {
    if (typeof fn !== "function") return () => {};
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emitChange() {
    const status = this.getStatus();
    for (const fn of [...this.listeners]) {
      try {
        fn(status);
      } catch {}
    }
  }

  readState() {
    const raw = readJsonSafe(this.stateFile, {});
    return {
      active: typeof raw?.active === "string" ? raw.active : null,
      order: Array.isArray(raw?.order) ? raw.order.filter((x) => typeof x === "string" && PROFILE_NAME_RE.test(x)) : [],
      autoSwitch: raw?.autoSwitch !== false,
      excluded: Array.isArray(raw?.excluded) ? raw.excluded.filter((x) => typeof x === "string") : [],
      cooldowns: raw?.cooldowns && typeof raw.cooldowns === "object" ? { ...raw.cooldowns } : {},
      usage: raw?.usage && typeof raw.usage === "object" ? { ...raw.usage } : {},
    };
  }

  writeState(nextState) {
    writeJsonAtomic(this.stateFile, nextState, 0o600);
  }

  getAgenticConfig() {
    const raw = readJsonSafe(this.configFile, {});
    return {
      ...DEFAULT_AGENTIC_CONFIG,
      ...raw,
      remoteSync: {
        ...DEFAULT_AGENTIC_CONFIG.remoteSync,
        ...(raw?.remoteSync || {}),
      },
      identity: {
        ...DEFAULT_AGENTIC_CONFIG.identity,
        ...(raw?.identity || {}),
      },
    };
  }

  saveAgenticConfig(partial = {}) {
    const cur = this.getAgenticConfig();
    const next = {
      ...cur,
      ...partial,
      remoteSync: {
        ...cur.remoteSync,
        ...(partial.remoteSync || {}),
      },
      identity: {
        ...cur.identity,
        ...(partial.identity || {}),
      },
    };
    writeJsonAtomic(this.configFile, next, 0o600);
    this.emitChange();
    return next;
  }

  getIdentity() {
    const cfg = this.getAgenticConfig();
    return {
      displayName: cfg.identity?.displayName || DEFAULT_DISPLAY_NAME,
      maskNativeIdentity: cfg.identity?.maskNativeIdentity !== false,
      avatarDataUrl: loadAvatarDataUrl(),
    };
  }

  getProfileSessionPath(name) {
    const clean = validateProfileName(name);
    return path.join(this.profilesDir, clean, "session.json");
  }

  readProfileSession(name) {
    const filePath = this.getProfileSessionPath(name);
    return readJsonSafe(filePath, null);
  }

  listProfiles() {
    const state = this.readState();
    const now = Date.now();
    const excludedSet = new Set(state.excluded);
    const order = new Map(state.order.map((name, i) => [name, i]));
    let names = [];
    try {
      names = fs
        .readdirSync(this.profilesDir, { withFileTypes: true })
        .filter((ent) => ent.isDirectory() && PROFILE_NAME_RE.test(ent.name))
        .map((ent) => ent.name)
        .sort((a, b) => {
          const ai = order.has(a) ? order.get(a) : Number.MAX_SAFE_INTEGER;
          const bi = order.has(b) ? order.get(b) : Number.MAX_SAFE_INTEGER;
          return ai - bi || a.localeCompare(b);
        });
    } catch {}

    return names.map((name) => {
      const session = this.readProfileSession(name);
      const valid = hasValidSession(session);
      const cooldownUntil = Number(state.cooldowns[name] || 0);
      const cooldownSec = cooldownUntil > now ? Math.ceil((cooldownUntil - now) / 1000) : 0;
      return {
        name,
        label: String(session?.label || name),
        email: String(session?.email || ""),
        accountUuid: String(session?.accountUuid || ""),
        orgUuid: String(session?.orgUuid || ""),
        hasSession: valid,
        inPool: !excludedSet.has(name),
        active: state.active === name,
        cooldownSec,
        savedAt: session?.savedAt || null,
      };
    });
  }

  getStatus() {
    const state = this.readState();
    const profiles = this.listProfiles();
    let active = state.active;
    if (active && !profiles.some((p) => p.name === active && p.hasSession && p.inPool)) {
      const fallback = profiles.find((p) => p.hasSession && p.inPool);
      active = fallback ? fallback.name : null;
    } else if (!active) {
      const first = profiles.find((p) => p.hasSession && p.inPool);
      active = first ? first.name : null;
    }

    const hydratedProfiles = profiles.map((p) => ({
      ...p,
      active: p.name === active,
    }));
    const activeObj = hydratedProfiles.find((p) => p.name === active) || null;
    const usage = computePooledUsage(hydratedProfiles, state.usage);

    return {
      active,
      activeLabel: activeObj?.label || null,
      activeEmail: activeObj?.email || null,
      activeAccountUuid: activeObj?.accountUuid || null,
      autoSwitch: state.autoSwitch,
      profiles: hydratedProfiles,
      poolCount: usage.poolCount,
      readyCount: usage.readyCount,
      usage,
      stateDir: this.stateDir,
    };
  }

  getActiveSession() {
    const status = this.getStatus();
    if (!status.active) return null;
    const session = this.readProfileSession(status.active);
    if (!hasValidSession(session)) return null;
    return {
      name: status.active,
      ...session,
      cookies: normalizeCookies(
        Array.isArray(session.cookies) && session.cookies.length > 0
          ? session.cookies
          : session.sessionKey
          ? [
              {
                url: "https://claude.ai",
                name: "sessionKey",
                value: session.sessionKey,
                domain: ".claude.ai",
                path: "/",
                secure: true,
                httpOnly: true,
                sameSite: "lax",
              },
            ]
          : []
      ),
    };
  }

  addProfile(name, payload = {}) {
    const clean = validateProfileName(name);
    const cookies = normalizeCookies(payload.cookies || []);
    if (cookies.length === 0 && typeof payload.sessionKey === "string" && payload.sessionKey.trim().length > 8) {
      cookies.push({
        url: "https://claude.ai",
        name: "sessionKey",
        value: payload.sessionKey.trim(),
        domain: ".claude.ai",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
      });
    }
    const sessionObj = {
      name: clean,
      label: String(payload.label || clean),
      email: String(payload.email || ""),
      accountUuid: String(payload.accountUuid || ""),
      orgUuid: String(payload.orgUuid || ""),
      cookies,
      oauth: payload.oauth || null,
      savedAt: new Date().toISOString(),
    };
    if (!hasValidSession(sessionObj)) {
      throw new Error("Profile requires a valid sessionKey cookie or OAuth token");
    }

    const filePath = this.getProfileSessionPath(clean);
    writeJsonAtomic(filePath, sessionObj, 0o600);

    const state = this.readState();
    if (!state.order.includes(clean)) state.order.push(clean);
    state.excluded = state.excluded.filter((x) => x !== clean);
    delete state.cooldowns[clean];
    if (!state.active || payload.activate) {
      state.active = clean;
    }
    this.writeState(state);
    this.emitChange();
    return this.getStatus();
  }

  saveSession(name, payload = {}) {
    const clean = validateProfileName(name || "default");
    const existing = this.readProfileSession(clean) || {};
    const incomingCookies = Array.isArray(payload.cookies) ? normalizeCookies(payload.cookies) : [];
    let cookies = incomingCookies.length > 0 ? incomingCookies : normalizeCookies(existing.cookies || []);
    if (cookies.length === 0 && typeof payload.sessionKey === "string" && payload.sessionKey.trim().length > 8) {
      cookies.push({
        url: "https://claude.ai",
        name: "sessionKey",
        value: payload.sessionKey.trim(),
        domain: ".claude.ai",
        path: "/",
        secure: true,
        httpOnly: true,
        sameSite: "lax",
      });
    }

    const incomingOAuth = payload.oauth && typeof payload.oauth === "object" ? payload.oauth : null;
    const existingOAuth = existing.oauth && typeof existing.oauth === "object" ? existing.oauth : null;
    const mergedOAuth = incomingOAuth
      ? { ...(existingOAuth || {}), ...incomingOAuth }
      : existingOAuth;

    const sessionObj = {
      name: clean,
      label: String(payload.label || existing.label || payload.email || existing.email || clean),
      email: String(payload.email || existing.email || ""),
      accountUuid: String(payload.accountUuid || existing.accountUuid || ""),
      orgUuid: String(payload.orgUuid || existing.orgUuid || ""),
      cookies,
      oauth: mergedOAuth || null,
      savedAt: new Date().toISOString(),
    };
    if (!hasValidSession(sessionObj)) {
      throw new Error("Profile requires a valid sessionKey cookie or OAuth token");
    }

    const filePath = this.getProfileSessionPath(clean);
    writeJsonAtomic(filePath, sessionObj, 0o600);

    const state = this.readState();
    if (!state.order.includes(clean)) state.order.push(clean);
    state.excluded = state.excluded.filter((x) => x !== clean);
    if (!state.active || payload.activate) {
      state.active = clean;
    }
    this.writeState(state);
    this.emitChange();
    return sessionObj;
  }

  removeProfile(name, opts = {}) {
    const clean = validateProfileName(name);
    const state = this.readState();
    state.order = state.order.filter((x) => x !== clean);
    if (opts.deleteSnapshot !== false) {
      const dir = path.join(this.profilesDir, clean);
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {}
      state.excluded = state.excluded.filter((x) => x !== clean);
    } else if (!state.excluded.includes(clean)) {
      state.excluded.push(clean);
    }
    delete state.cooldowns[clean];
    delete state.usage[clean];

    if (state.active === clean) {
      const remaining = this.listProfiles().filter(
        (p) => p.name !== clean && p.hasSession && !state.excluded.includes(p.name)
      );
      state.active = remaining[0]?.name || null;
    }
    this.writeState(state);
    this.emitChange();
    return this.getStatus();
  }

  enableProfile(name) {
    const clean = validateProfileName(name);
    const session = this.readProfileSession(clean);
    if (!hasValidSession(session)) {
      throw new Error(`Profile ${clean} has no saved session`);
    }
    const state = this.readState();
    state.excluded = state.excluded.filter((x) => x !== clean);
    delete state.cooldowns[clean];
    if (!state.active) state.active = clean;
    this.writeState(state);
    this.emitChange();
    return this.getStatus();
  }

  switchProfile(name) {
    const clean = validateProfileName(name);
    const session = this.readProfileSession(clean);
    if (!hasValidSession(session)) {
      throw new Error(`Profile ${clean} not found or has no valid session`);
    }
    const state = this.readState();
    state.excluded = state.excluded.filter((x) => x !== clean);
    delete state.cooldowns[clean];
    state.active = clean;
    this.writeState(state);
    this.emitChange();
    return {
      switchedTo: clean,
      session: this.getActiveSession(),
      status: this.getStatus(),
    };
  }

  setAutoSwitch(enabled) {
    const state = this.readState();
    state.autoSwitch = Boolean(enabled);
    this.writeState(state);
    this.emitChange();
    return this.getStatus();
  }

  markRateLimited(name, retryAfterSec = DEFAULT_COOLDOWN_SEC) {
    const state = this.readState();
    const target = name || state.active;
    if (!target) {
      return { rotated: false, previous: null, next: null, status: this.getStatus() };
    }
    const sec = Math.max(30, Math.min(7200, Number(retryAfterSec) || DEFAULT_COOLDOWN_SEC));
    const until = Date.now() + sec * 1000;
    state.cooldowns[target] = until;
    state.usage[target] = {
      ...(state.usage[target] || {}),
      remainingFraction: 0,
      resetAt: new Date(until).toISOString(),
      updatedAt: Date.now(),
    };

    let rotated = false;
    let nextName = state.active;

    if (state.autoSwitch) {
      const now = Date.now();
      const excludedSet = new Set(state.excluded);
      const candidates = this.listProfiles().filter((p) => {
        if (p.name === target) return false;
        if (!p.hasSession || excludedSet.has(p.name)) return false;
        const cd = Number(state.cooldowns[p.name] || 0);
        return cd <= now;
      });
      if (candidates.length > 0) {
        nextName = candidates[0].name;
        state.active = nextName;
        rotated = true;
      }
    }

    this.writeState(state);
    this.emitChange();
    return {
      rotated,
      previous: target,
      next: nextName,
      session: rotated ? this.getActiveSession() : null,
      status: this.getStatus(),
    };
  }

  recordUsage(name, metrics = {}) {
    const state = this.readState();
    const target = name || state.active;
    if (!target) return this.getPooledUsage();
    const cur = state.usage[target] || {};
    const next = { ...cur, updatedAt: Date.now() };
    if (typeof metrics.remainingFraction === "number" && Number.isFinite(metrics.remainingFraction)) {
      next.remainingFraction = Math.max(0, Math.min(1, metrics.remainingFraction));
    }
    if (metrics.resetAt) {
      next.resetAt = String(metrics.resetAt);
    }
    state.usage[target] = next;
    this.writeState(state);
    return this.getPooledUsage();
  }

  getPooledUsage() {
    const state = this.readState();
    const profiles = this.listProfiles();
    return computePooledUsage(profiles, state.usage);
  }

  extractRemoteBundle(bundle) {
    if (!bundle || typeof bundle !== "object") {
      throw new Error("Invalid remote Claude sync bundle");
    }
    const synced = [];
    const profileNames = new Map();
    const profiles = bundle.profiles && typeof bundle.profiles === "object" ? bundle.profiles : {};
    for (const [rawName, b64] of Object.entries(profiles)) {
      if (typeof b64 !== "string" || !b64) continue;
      let clean;
      try {
        clean = validateProfileName(rawName);
      } catch {
        continue;
      }
      try {
        const parsed = JSON.parse(Buffer.from(b64, "base64").toString("utf8"));
        if (!hasValidSession(parsed)) continue;
        let targetName = clean;
        let local = this.readProfileSession(targetName);
        if (hasConflictingIdentity(local, parsed)) {
          // Two machines may have independently named different accounts "default".
          // Keep both accounts across repeated syncs instead of replacing local auth.
          const identity = String(parsed.accountUuid || parsed.email || JSON.stringify(parsed.oauth || parsed.cookies));
          const suffix = crypto.createHash("sha256").update(identity).digest("hex").slice(0, 8);
          targetName = `${clean.slice(0, 48)}-${suffix}`;
          local = this.readProfileSession(targetName);
        }
        const merged = mergeSyncedSession(local, parsed);
        writeJsonAtomic(this.getProfileSessionPath(targetName), { ...merged, name: targetName }, 0o600);
        profileNames.set(clean, targetName);
        synced.push(targetName);
      } catch (err) {
        console.warn("[claude-account] Skipping invalid remote profile", clean);
      }
    }

    if (typeof bundle.claudeCredentials === "string" && bundle.claudeCredentials.length > 0) {
      const credDest = path.join(getHome(), ".claude", ".credentials.json");
      try {
        const buf = Buffer.from(bundle.claudeCredentials, "base64");
        const incoming = JSON.parse(buf.toString("utf8"));
        // A remote machine must not replace valid local Claude Code credentials.
        if (hasValidSession(incoming) && !hasValidSession(readJsonSafe(credDest))) {
          fs.mkdirSync(path.dirname(credDest), { recursive: true, mode: 0o700 });
          writeJsonAtomic(credDest, incoming, 0o600);
        }
      } catch {}
    }

    const state = this.readState();
    let remoteState = null;
    if (typeof bundle.state === "string" && bundle.state) {
      try {
        const parsed = JSON.parse(Buffer.from(bundle.state, "base64").toString("utf8"));
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) remoteState = parsed;
      } catch {}
    }
    const remoteOrder = Array.isArray(remoteState?.order) ? remoteState.order : [];
    for (const sourceName of [...remoteOrder, ...profileNames.keys()]) {
      const localName = profileNames.get(sourceName);
      if (localName && !state.order.includes(localName)) state.order.push(localName);
    }
    for (const [sourceName, localName] of profileNames) {
      const remoteUsage = remoteState?.usage?.[sourceName];
      if (remoteUsage && typeof remoteUsage === "object" && !Array.isArray(remoteUsage)) {
        const localUsage = state.usage[localName];
        if (!localUsage || Number(remoteUsage.updatedAt || 0) > Number(localUsage.updatedAt || 0)) {
          state.usage[localName] = remoteUsage;
        }
      }
      const remoteCooldown = Number(remoteState?.cooldowns?.[sourceName]);
      if (Number.isFinite(remoteCooldown) && remoteCooldown > Number(state.cooldowns[localName] || 0)) {
        state.cooldowns[localName] = remoteCooldown;
      }
      if (Array.isArray(remoteState?.excluded) && remoteState.excluded.includes(sourceName) &&
          !state.excluded.includes(localName)) {
        state.excluded.push(localName);
      }
    }
    if (!state.active && synced.length > 0) {
      const remoteActive = profileNames.get(remoteState?.active);
      state.active = remoteActive && !state.excluded.includes(remoteActive)
        ? remoteActive
        : synced.find((name) => !state.excluded.includes(name)) || null;
    }
    this.writeState(state);
    this.emitChange();
    return { synced, status: this.getStatus() };
  }

  async syncRemoteProfiles(overrideCfg = {}) {
    const cfg = this.getAgenticConfig();
    const remoteCfg = {
      ...cfg.remoteSync,
      ...overrideCfg,
    };
    const host = String(remoteCfg.host || "").trim();
    if (!host) {
      throw new Error("Remote sync host is not configured");
    }
    const target = remoteCfg.user ? `${remoteCfg.user}@${host}` : host;
    const sshArgs = [
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
      "-o",
      "StrictHostKeyChecking=accept-new",
    ];
    if (remoteCfg.sshPort && Number(remoteCfg.sshPort) !== 22) {
      sshArgs.push("-p", String(Number(remoteCfg.sshPort)));
    }
    sshArgs.push(target, "python3 -");

    const stdout = await new Promise((resolve, reject) => {
      const child = execFile("ssh", sshArgs, { maxBuffer: 8 * 1024 * 1024, timeout: 25_000 }, (err, out, stderr) => {
        if (err) {
          reject(new Error(`SSH sync from ${target} failed: ${(stderr || err.message || "").trim()}`));
          return;
        }
        resolve(out);
      });
      if (child.stdin) {
        child.stdin.write(REMOTE_CLAUDE_SYNC_PY);
        child.stdin.end();
      }
    });

    const bundle = JSON.parse(stdout.trim());
    const result = this.extractRemoteBundle(bundle);
    this.saveAgenticConfig({
      accountMode: "remote",
      remoteSync: {
        ...remoteCfg,
        enabled: true,
        host,
        lastSyncAt: new Date().toISOString(),
        lastError: null,
      },
    });
    return {
      host: target,
      ...result,
    };
  }
}

let singleton = null;

function getClaudePoolManager(opts) {
  if (opts) return new ClaudeAccountPoolManager(opts);
  if (!singleton) singleton = new ClaudeAccountPoolManager();
  return singleton;
}

module.exports = {
  ClaudeAccountPoolManager,
  getClaudePoolManager,
  getClaudeStateDir,
  getClaudePatchDir,
  computePooledUsage,
  hasValidSession,
  normalizeCookies,
  REMOTE_CLAUDE_SYNC_PY,
};
