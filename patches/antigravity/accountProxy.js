"use strict";

const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");
const { execFile, spawn } = require("child_process");
const { URL } = require("url");
const zlib = require("zlib");

const DEFAULT_CLOUD_CODE_UPSTREAM = "https://daily-cloudcode-pa.googleapis.com";
const DEFAULT_API_SERVER_UPSTREAM = "https://generativelanguage.googleapis.com";
const DEFAULT_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const PROFILE_NAME_RE = /^[A-Za-z0-9._-]+$/;
const QUOTA_CACHE_TTL_MS = 60_000;
const TOKEN_REFRESH_SKEW_MS = 120_000;
const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_INSPECT_BYTES = 16 * 1024;

const RATE_LIMIT_TEXT_RE = /RESOURCE_EXHAUSTED|MODEL_QUOTA_EXCEEDED|MODEL_RATE_LIMITED|QUOTA_EXCEEDED|RATE_LIMIT_EXCEEDED/i;

function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

function getPatchDir() {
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

function getAgenticConfigFile() {
  return path.join(getAgenticConfigDir(), "config.json");
}

const DEFAULT_AGENTIC_CONFIG = {
  repo: "Fracital/agentic-patches",
  branch: "main",
  stickerReleaseTag: "stickers-v1",
  autoUpdateCheck: true,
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
    displayName: "Darcy Reed",
    maskNativeIdentity: true,
  },
};

const ALLOWED_CRED_RELPATHS = [
  "jetski-standalone-oauth-token",
  "oauth_creds.json",
  "google_accounts.json",
  "antigravity/oauth_creds.json",
  "aistudio_key.json",
  "claude_credentials.json",
];

function getStateDir() {
  if (process.env.AGY_ACCOUNT_STATE_DIR) {
    return path.resolve(process.env.AGY_ACCOUNT_STATE_DIR);
  }
  if (process.env.AGY_STATE_DIR) {
    return path.resolve(process.env.AGY_STATE_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy-account");
  }
  return path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "agy-account");
}

function getProxyDiscoveryFile() {
  return path.join(getStateDir(), "proxy.json");
}

function getProfilesSnapshotDir() {
  return path.join(getStateDir(), "profiles");
}

function getAccountStateFile() {
  return path.join(getStateDir(), "state.json");
}

function getProxyStateFile() {
  return path.join(getStateDir(), "proxy-state.json");
}

function getOAuthMatchFile() {
  return path.join(getStateDir(), "oauth_client_match.json");
}

function getAgyAccountCli() {
  if (process.env.AGY_ACCOUNT_CLI) return process.env.AGY_ACCOUNT_CLI;
  const home = getHome();
  const candidates = [
    path.join(home, "bin", "agy-account"),
    path.join(home, ".local", "bin", "agy-account"),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0];
}

function getLsBinaryPath() {
  if (process.env.AGY_LS_BINARY && fs.existsSync(process.env.AGY_LS_BINARY)) {
    return process.env.AGY_LS_BINARY;
  }
  const binName = process.platform === "win32" ? "language_server.exe" : "language_server";
  const candidates = [];
  if (process.resourcesPath) {
    candidates.push(path.join(process.resourcesPath, "bin", binName));
  }
  try {
    candidates.push(path.join(path.dirname(process.execPath), "resources", "bin", binName));
  } catch {}
  const home = getHome();
  if (process.platform === "linux") {
    for (const root of [path.join(home, "Applications"), path.join(home, ".local", "share"), "/opt", "/usr/share", "/usr/lib"]) {
      try {
        for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
          if (/^antigravity/i.test(ent.name)) {
            candidates.push(path.join(root, ent.name, "resources", "bin", binName));
          }
        }
      } catch {}
    }
  } else if (process.platform === "darwin") {
    for (const root of ["/Applications", path.join(home, "Applications")]) {
      try {
        for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
          if (/^antigravity.*\.app$/i.test(ent.name)) {
            candidates.push(path.join(root, ent.name, "Contents", "Resources", "bin", binName));
          }
        }
      } catch {}
    }
  } else if (process.platform === "win32") {
    const localApp = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
    for (const root of [path.join(localApp, "Programs"), process.env.ProgramFiles || "C:\\Program Files"]) {
      try {
        for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
          if (/^antigravity/i.test(ent.name)) {
            candidates.push(path.join(root, ent.name, "resources", "bin", binName));
          }
        }
      } catch {}
    }
  }
  for (const c of candidates) {
    if (fs.existsSync(c)) return c;
  }
  return candidates[0] || "";
}

function readJsonSafe(filePath, fallback = null) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return fallback;
  }
}

function writeFileAtomic(filePath, content, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, content, { mode });
    fs.chmodSync(tmpPath, mode);
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

function writeJsonAtomic(filePath, obj, mode = 0o600) {
  writeFileAtomic(filePath, JSON.stringify(obj, null, 2) + "\n", mode);
}

function normalizeProfileName(raw) {
  let name = String(raw || "").trim();
  if (name.startsWith(".gemini-")) {
    name = name.slice(".gemini-".length);
  } else if (name === ".gemini") {
    name = "default";
  }
  if (!name || name === "." || name === ".." || !PROFILE_NAME_RE.test(name)) {
    throw new Error(`Invalid profile name: ${String(raw)}`);
  }
  return name;
}

function inspectTokenMeta(dirPath) {
  if (!dirPath) return null;
  const jetskiPath = path.join(dirPath, "jetski-standalone-oauth-token");
  const oauthPath = path.join(dirPath, "oauth_creds.json");
  let email = null;
  let authMethod = null;
  let expiry = null;
  let mtimeMs = 0;
  let hasCreds = false;

  if (fs.existsSync(jetskiPath)) {
    try {
      const st = fs.statSync(jetskiPath);
      if (st.isFile()) {
        hasCreds = true;
        mtimeMs = Math.max(mtimeMs, st.mtimeMs);
        const obj = readJsonSafe(jetskiPath);
        if (obj && typeof obj === "object") {
          if (typeof obj.id_token_email === "string" && obj.id_token_email) {
            email = obj.id_token_email;
          }
          if (typeof obj.auth_method === "string" && obj.auth_method) {
            authMethod = obj.auth_method;
          }
          if (obj.token && typeof obj.token.expiry === "string") {
            expiry = obj.token.expiry;
          }
        }
      }
    } catch {}
  }

  if (!hasCreds && fs.existsSync(oauthPath)) {
    try {
      const st = fs.statSync(oauthPath);
      if (st.isFile()) {
        hasCreds = true;
        mtimeMs = Math.max(mtimeMs, st.mtimeMs);
        const obj = readJsonSafe(oauthPath);
        if (obj && typeof obj === "object") {
          if (typeof obj.email === "string") email = obj.email;
          if (typeof obj.id_token === "string" && obj.id_token.split(".").length === 3) {
            const p = obj.id_token.split(".")[1];
            const claims = JSON.parse(Buffer.from(p, "base64url").toString("utf8"));
            if (typeof claims?.email === "string") email = email || claims.email;
          }
        }
      }
    } catch {}
  }

  if (!hasCreds && fs.existsSync(path.join(dirPath, "aistudio_key.json"))) {
    const aiPath = path.join(dirPath, "aistudio_key.json");
    try {
      const st = fs.statSync(aiPath);
      if (st.isFile()) {
        const obj = readJsonSafe(aiPath);
        if (obj && typeof obj.apiKey === "string" && obj.apiKey.trim()) {
          hasCreds = true;
          mtimeMs = Math.max(mtimeMs, st.mtimeMs);
          authMethod = "aistudio";
          email = (typeof obj.label === "string" && obj.label.trim()) || "Google AI Studio";
        }
      }
    } catch {}
  }

  if (!hasCreds && fs.existsSync(path.join(dirPath, "claude_credentials.json"))) {
    const clPath = path.join(dirPath, "claude_credentials.json");
    try {
      const st = fs.statSync(clPath);
      if (st.isFile()) {
        const obj = readJsonSafe(clPath);
        const tok =
          obj?.claudeAiOauth?.accessToken ||
          obj?.oauthToken ||
          obj?.accessToken ||
          "";
        if (typeof tok === "string" && tok.trim()) {
          hasCreds = true;
          mtimeMs = Math.max(mtimeMs, st.mtimeMs);
          authMethod = "claude";
          email =
            (typeof obj.email === "string" && obj.email.trim()) ||
            (typeof obj.label === "string" && obj.label.trim()) ||
            "Claude Desktop";
        }
      }
    } catch {}
  }

  return hasCreds ? { email, authMethod, expiry, mtimeMs, dirPath } : null;
}

function discoverProfiles() {
  const home = getHome();
  const geminiDir = path.join(home, ".gemini");
  const defaultDir = path.join(home, ".gemini-default");
  const snapRoot = getProfilesSnapshotDir();

  const names = new Set();
  const dirMap = new Map();
  const snapMap = new Map();

  try {
    for (const ent of fs.readdirSync(home, { withFileTypes: true })) {
      if (!ent.name.startsWith(".gemini-")) continue;
      const full = path.join(home, ent.name);
      try {
        if (!fs.statSync(full).isDirectory()) continue;
      } catch {
        continue;
      }
      const pName = ent.name === ".gemini-default" ? "default" : ent.name.slice(".gemini-".length);
      if (PROFILE_NAME_RE.test(pName)) {
        names.add(pName);
        dirMap.set(pName, full);
      }
    }
  } catch {}

  try {
    for (const ent of fs.readdirSync(snapRoot, { withFileTypes: true })) {
      if (!ent.isDirectory() || !PROFILE_NAME_RE.test(ent.name)) continue;
      names.add(ent.name);
      snapMap.set(ent.name, path.join(snapRoot, ent.name));
    }
  } catch {}

  let geminiIsSymlink = false;
  let geminiIsRealDir = false;
  let symlinkTarget = null;
  try {
    const lst = fs.lstatSync(geminiDir);
    geminiIsSymlink = lst.isSymbolicLink();
    if (geminiIsSymlink) {
      symlinkTarget = fs.realpathSync(geminiDir);
    } else if (lst.isDirectory()) {
      geminiIsRealDir = true;
    }
  } catch {}

  if (geminiIsRealDir && !dirMap.has("default")) {
    names.add("default");
  }

  const acctState = readJsonSafe(getAccountStateFile(), {});
  let diskActive = null;
  let mode = "missing";

  if (geminiIsSymlink && symlinkTarget) {
    mode = "full";
    const base = path.basename(symlinkTarget);
    diskActive = base === ".gemini-default" ? "default" : base.startsWith(".gemini-") ? base.slice(8) : base;
  } else if (geminiIsRealDir) {
    if (acctState?.mode === "auth-only" && typeof acctState.active_profile === "string" && names.has(acctState.active_profile)) {
      mode = "auth-only";
      diskActive = acctState.active_profile;
    } else if (names.has("default")) {
      mode = "directory";
      diskActive = "default";
    }
  }

  const ordered = [...names].sort((a, b) => {
    if (a === "default") return -1;
    if (b === "default") return 1;
    return a.localeCompare(b);
  });

  const profiles = ordered.map((name) => {
    const pDir = dirMap.get(name) || null;
    const sDir = snapMap.get(name) || null;
    let effectiveDir = pDir;
    if (name === "default" && !effectiveDir && geminiIsRealDir && diskActive === "default") {
      effectiveDir = geminiDir;
    }

    const pMeta = inspectTokenMeta(effectiveDir);
    const sMeta = inspectTokenMeta(sDir);
    let best = null;
    let tokenSourceDir = null;

    if (diskActive === name && geminiIsRealDir) {
      const liveMeta = inspectTokenMeta(geminiDir);
      if (liveMeta) {
        best = liveMeta;
        tokenSourceDir = geminiDir;
      }
    }

    if (!best) {
      if (pMeta && sMeta) {
        if (pMeta.email && sMeta.email && pMeta.email !== sMeta.email) {
          best = pMeta;
          tokenSourceDir = pMeta.dirPath;
        } else if (sMeta.mtimeMs > pMeta.mtimeMs) {
          best = sMeta;
          tokenSourceDir = sMeta.dirPath;
        } else {
          best = pMeta;
          tokenSourceDir = pMeta.dirPath;
        }
      } else if (pMeta) {
        best = pMeta;
        tokenSourceDir = pMeta.dirPath;
      } else if (sMeta) {
        best = sMeta;
        tokenSourceDir = sMeta.dirPath;
      }
    }

    return {
      name,
      profileDir: effectiveDir,
      snapshotDir: sDir,
      tokenSourceDir,
      email: best?.email || null,
      authMethod: best?.authMethod || null,
      expiry: best?.expiry || null,
      hasCredentials: Boolean(best),
      diskActive: name === diskActive,
    };
  });

  return {
    mode,
    geminiDir,
    geminiIsSymlink,
    symlinkTarget,
    diskActive,
    profiles,
  };
}

class AccountProxyManager {
  constructor() {
    this.started = false;
    this.startPromise = null;
    this.cloudCodeServer = null;
    this.apiServer = null;
    this.port = 0;
    this.cloudCodePort = 0;
    this.apiServerPort = 0;

    this.autoSwitch = true;
    this.activeProfileOverride = null;
    this.disabledProfiles = new Set();
    this.cooldowns = new Map(); // profileName -> epochMs
    this.refreshInFlight = new Map(); // profileName -> Promise<string>
    this.oauthClientsCache = null;
    this.quotaCache = null; // { fetchedAt, data }
    this.quotaInFlight = null;
    this.remoteSyncTimer = null;
    this.listeners = new Set();

    this.loadProxyState();
  }

  loadProxyState() {
    const saved = readJsonSafe(getProxyStateFile(), {});
    if (typeof saved?.autoSwitch === "boolean") {
      this.autoSwitch = saved.autoSwitch;
    }
    if (typeof saved?.activeProfile === "string" && PROFILE_NAME_RE.test(saved.activeProfile)) {
      this.activeProfileOverride = saved.activeProfile;
    }
    if (Array.isArray(saved?.disabledProfiles)) {
      for (const name of saved.disabledProfiles) {
        if (typeof name === "string" && PROFILE_NAME_RE.test(name)) {
          this.disabledProfiles.add(name);
        }
      }
    }
    if (saved?.cooldowns && typeof saved.cooldowns === "object") {
      const now = Date.now();
      for (const [k, v] of Object.entries(saved.cooldowns)) {
        if (typeof v === "number" && v > now && PROFILE_NAME_RE.test(k)) {
          this.cooldowns.set(k, v);
        }
      }
    }
  }

  saveProxyState() {
    const now = Date.now();
    const cooldownObj = {};
    for (const [k, v] of this.cooldowns.entries()) {
      if (v > now) cooldownObj[k] = v;
    }
    try {
      writeJsonAtomic(getProxyStateFile(), {
        autoSwitch: this.autoSwitch,
        activeProfile: this.activeProfileOverride,
        disabledProfiles: [...this.disabledProfiles],
        cooldowns: cooldownObj,
        updatedAt: new Date().toISOString(),
      });
    } catch {}
  }

  onStateChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emitStateChange() {
    const snapshot = this.getStatus();
    for (const fn of [...this.listeners]) {
      try {
        fn(snapshot);
      } catch {}
    }
  }

  getActiveProfileName(discovered = null) {
    const disc = discovered || discoverProfiles();
    const names = new Set(disc.profiles.map((p) => p.name));
    if (this.activeProfileOverride && names.has(this.activeProfileOverride)) {
      return this.activeProfileOverride;
    }
    if (disc.diskActive && names.has(disc.diskActive)) {
      return disc.diskActive;
    }
    return disc.profiles[0]?.name || "default";
  }

  getCooldownUntil(name) {
    const until = this.cooldowns.get(name) || 0;
    if (until <= Date.now()) {
      this.cooldowns.delete(name);
      return 0;
    }
    return until;
  }

  setCooldown(name, untilMs) {
    const prev = this.cooldowns.get(name) || 0;
    if (untilMs > prev) {
      this.cooldowns.set(name, untilMs);
      this.saveProxyState();
    }
  }

  getStatus() {
    const disc = discoverProfiles();
    const activeName = this.getActiveProfileName(disc);
    const now = Date.now();
    const claudeSnap = getClaudeDesktopQuotaSnapshot();
    const claudeResetMs = claudeSnap?.resetTime ? Date.parse(claudeSnap.resetTime) : 0;
    const profiles = disc.profiles.map((p) => {
      let cdUntil = this.getCooldownUntil(p.name);
      if (p.authMethod === "claude" && cdUntil <= now && claudeSnap && claudeSnap.readyCount === 0 && claudeResetMs > now) {
        cdUntil = claudeResetMs;
      }
      const inPool = !this.disabledProfiles.has(p.name);
      return {
        name: p.name,
        email: p.email,
        authMethod: p.authMethod,
        hasCredentials: p.hasCredentials,
        inPool,
        active: p.name === activeName,
        diskActive: p.diskActive,
        inCooldown: cdUntil > now,
        cooldownUntil: cdUntil > now ? new Date(cdUntil).toISOString() : null,
        cooldownRemainingSec: cdUntil > now ? Math.ceil((cdUntil - now) / 1000) : 0,
      };
    });
    const pooled = profiles.filter((p) => p.hasCredentials && p.inPool);
    return {
      proxyRunning: this.started,
      cloudCodePort: this.cloudCodePort,
      apiServerPort: this.apiServerPort,
      autoSwitch: this.autoSwitch,
      mode: disc.mode,
      activeProfile: activeName,
      activeEmail: disc.profiles.find((p) => p.name === activeName)?.email || null,
      poolCount: pooled.length,
      readyCount: pooled.filter((p) => !p.inCooldown).length,
      profiles,
    };
  }

  removeProfile(targetRaw) {
    const target = normalizeProfileName(targetRaw);
    this.disabledProfiles.add(target);
    this.cooldowns.delete(target);

    const snapDir = path.join(getProfilesSnapshotDir(), target);
    if (fs.existsSync(snapDir)) {
      try {
        fs.rmSync(snapDir, { recursive: true, force: true });
      } catch {}
    }

    if (this.activeProfileOverride === target) {
      const next = discoverProfiles().profiles.find(
        (p) => p.name !== target && p.hasCredentials && !this.disabledProfiles.has(p.name)
      );
      this.activeProfileOverride = next ? next.name : null;
    }

    this.saveProxyState();
    this.quotaCache = null;
    this.emitStateChange();
    return this.getStatus();
  }

  enableProfile(targetRaw) {
    const target = normalizeProfileName(targetRaw);
    this.disabledProfiles.delete(target);
    this.cooldowns.delete(target);
    this.saveProxyState();
    this.quotaCache = null;
    this.emitStateChange();
    return this.getStatus();
  }

  setAutoSwitch(enabled) {
    this.autoSwitch = Boolean(enabled);
    this.saveProxyState();
    this.emitStateChange();
    return this.getStatus();
  }

  getAgenticConfig() {
    const saved = readJsonSafe(getAgenticConfigFile(), {});
    let accountMode = saved?.accountMode;
    if (!accountMode) {
      try {
        const snapDir = getProfilesSnapshotDir();
        const hasSnapshots =
          fs.existsSync(snapDir) &&
          fs.readdirSync(snapDir, { withFileTypes: true }).some((e) => e.isDirectory());
        accountMode = hasSnapshots ? "local" : "unconfigured";
      } catch {
        accountMode = "unconfigured";
      }
    }
    return {
      ...DEFAULT_AGENTIC_CONFIG,
      ...(saved && typeof saved === "object" ? saved : {}),
      accountMode,
      remoteSync: {
        ...DEFAULT_AGENTIC_CONFIG.remoteSync,
        ...(saved?.remoteSync && typeof saved.remoteSync === "object" ? saved.remoteSync : {}),
      },
      identity: {
        ...DEFAULT_AGENTIC_CONFIG.identity,
        ...(saved?.identity && typeof saved.identity === "object" ? saved.identity : {}),
      },
    };
  }

  saveAgenticConfig(partial = {}) {
    const cur = this.getAgenticConfig();
    const next = {
      ...cur,
      ...(partial && typeof partial === "object" ? partial : {}),
      remoteSync: {
        ...cur.remoteSync,
        ...(partial?.remoteSync && typeof partial.remoteSync === "object" ? partial.remoteSync : {}),
      },
      identity: {
        ...cur.identity,
        ...(partial?.identity && typeof partial.identity === "object" ? partial.identity : {}),
      },
    };
    writeJsonAtomic(getAgenticConfigFile(), next, 0o600);
    this.scheduleRemoteSyncTimer();
    this.emitStateChange();
    return next;
  }

  getIdentity() {
    const cfg = this.getAgenticConfig();
    const avatarCandidates = [
      path.join(__dirname, "avatar.png"),
      path.join(getPatchDir(), "avatar.png"),
    ];
    let avatarDataUrl = null;
    for (const p of avatarCandidates) {
      try {
        if (fs.existsSync(p)) {
          avatarDataUrl = `data:image/png;base64,${fs.readFileSync(p).toString("base64")}`;
          break;
        }
      } catch {}
    }
    return {
      displayName: cfg.identity?.displayName || "Darcy Reed",
      maskNativeIdentity: cfg.identity?.maskNativeIdentity !== false,
      avatarDataUrl,
    };
  }

  async saveAiStudioProfile(name, apiKey, model = "gemini-2.5-pro") {
    const pName = normalizeProfileName(name || "aistudio");
    const key = String(apiKey || "").trim();
    if (!key) throw new Error("Google AI Studio API key is required");
    const snapDir = path.join(getProfilesSnapshotDir(), pName);
    const payload = {
      type: "aistudio",
      apiKey: key,
      model: String(model || "gemini-2.5-pro").trim() || "gemini-2.5-pro",
      label: `Google AI Studio (${pName})`,
      savedAt: new Date().toISOString(),
    };
    writeFileAtomic(
      path.join(snapDir, "aistudio_key.json"),
      Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8"),
      0o600
    );
    if (this.disabledProfiles.has(pName)) {
      this.disabledProfiles.delete(pName);
      this.saveProxyState();
    }
    this.quotaCache = null;
    this.emitStateChange();
    return { profile: pName, status: this.getStatus() };
  }

  getAiStudioKeyForProfile(profileName) {
    const p = discoverProfiles().profiles.find((x) => x.name === profileName);
    const dirs = [p?.snapshotDir, p?.profileDir, p?.tokenSourceDir].filter(Boolean);
    for (const d of dirs) {
      const obj = readJsonSafe(path.join(d, "aistudio_key.json"));
      if (obj && typeof obj.apiKey === "string" && obj.apiKey.trim()) {
        return {
          enabled: true,
          mode: "always",
          apiKey: obj.apiKey.trim(),
          model: (typeof obj.model === "string" && obj.model.trim()) || "gemini-2.5-pro",
        };
      }
    }
    return null;
  }

  async saveClaudeDesktopProfile(name, opts = {}) {
    const pName = normalizeProfileName(name || "claude-desktop");
    const home = getHome();
    let oauthToken = typeof opts?.oauthToken === "string" ? opts.oauthToken.trim() : "";
    let email = typeof opts?.email === "string" ? opts.email.trim() : "";
    let claudeAiOauth = null;

    const credsPath = path.join(home, ".claude", ".credentials.json");
    if (!oauthToken && fs.existsSync(credsPath)) {
      const parsed = readJsonSafe(credsPath);
      if (parsed && typeof parsed === "object") {
        if (parsed.claudeAiOauth && typeof parsed.claudeAiOauth === "object") {
          claudeAiOauth = parsed.claudeAiOauth;
        }
        const tok = parsed?.claudeAiOauth?.accessToken || parsed?.oauthToken || parsed?.accessToken || "";
        if (typeof tok === "string" && tok.trim()) {
          oauthToken = tok.trim();
        }
        if (!email && typeof parsed.email === "string" && parsed.email.trim()) {
          email = parsed.email.trim();
        }
      }
    }

    const claudeStateDir = getClaudeAccountStateDir();
    if (!oauthToken || !email) {
      const st = readJsonSafe(path.join(claudeStateDir, "state.json"));
      const activeClaude = typeof st?.active === "string" ? st.active : "";
      const profDir = path.join(claudeStateDir, "profiles");
      const candidateNames = activeClaude ? [activeClaude] : [];
      try {
        if (fs.existsSync(profDir)) {
          for (const ent of fs.readdirSync(profDir, { withFileTypes: true })) {
            if (ent.isDirectory() && !candidateNames.includes(ent.name)) {
              candidateNames.push(ent.name);
            }
          }
        }
      } catch {}
      for (const cn of candidateNames) {
        const sess = readJsonSafe(path.join(profDir, cn, "session.json"));
        if (!sess || typeof sess !== "object") continue;
        if (!email && typeof sess.email === "string" && sess.email.trim()) {
          email = sess.email.trim();
        }
        if (!oauthToken) {
          const tok = sess?.claudeAiOauth?.accessToken || sess?.oauthToken || sess?.sessionKey || "";
          if (typeof tok === "string" && tok.trim()) {
            oauthToken = tok.trim();
            if (sess.claudeAiOauth && typeof sess.claudeAiOauth === "object") {
              claudeAiOauth = sess.claudeAiOauth;
            }
          }
        }
        if (oauthToken && email) break;
      }
    }

    if (!oauthToken) {
      const envTok = (process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || "").trim();
      if (envTok) oauthToken = envTok;
    }

    if (!oauthToken) {
      throw new Error(
        "No Claude Desktop credentials found in ~/.claude/.credentials.json or ~/.local/state/claude-account."
      );
    }

    const snapDir = path.join(getProfilesSnapshotDir(), pName);
    const payload = {
      type: "claude",
      oauthToken,
      ...(claudeAiOauth ? { claudeAiOauth } : {}),
      email: email || `Claude Desktop (${pName})`,
      label: email ? `Claude Desktop (${email})` : `Claude Desktop (${pName})`,
      savedAt: new Date().toISOString(),
    };
    writeFileAtomic(
      path.join(snapDir, "claude_credentials.json"),
      Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8"),
      0o600
    );
    if (this.disabledProfiles.has(pName)) {
      this.disabledProfiles.delete(pName);
      this.saveProxyState();
    }
    this.quotaCache = null;
    this.emitStateChange();
    return { profile: pName, status: this.getStatus() };
  }

  exportCredentialBundle() {
    return buildLocalCredentialBundle();
  }

  applyRemoteCredentialBundle(bundle, opts = {}) {
    const syncClaude = opts.syncClaude !== false;
    const extracted = extractRemoteCredentialBundle(bundle, getProfilesSnapshotDir(), {
      syncClaude,
      homeDir: getHome(),
    });

    if (extracted.syncedProfiles.length > 0) {
      for (const name of extracted.syncedProfiles) {
        this.disabledProfiles.delete(name);
      }
      const disc = discoverProfiles();
      const oauthSynced = extracted.syncedProfiles.filter((n) => {
        const entry = disc.profiles.find((p) => p.name === n);
        return entry && entry.authMethod !== "aistudio" && entry.authMethod !== "claude";
      });
      const activePool = oauthSynced.length > 0 ? oauthSynced : extracted.syncedProfiles;
      const targetProfile =
        this.activeProfileOverride && activePool.includes(this.activeProfileOverride)
          ? this.activeProfileOverride
          : activePool.includes("default")
            ? "default"
            : activePool[0];
      this.activeProfileOverride = targetProfile;
      this.saveProxyState();
      if (oauthSynced.includes(targetProfile)) {
        void this.syncActiveProfileToDisk(targetProfile).catch(() => {});
      }
    }

    if (syncClaude && typeof bundle?.claudeMd === "string" && bundle.claudeMd.length > 0) {
      const claudeDest = path.join(getHome(), ".claude", "CLAUDE.md");
      writeFileAtomic(claudeDest, Buffer.from(bundle.claudeMd, "base64"), 0o644);
    }

    this.quotaCache = null;
    this.emitStateChange();
    return extracted;
  }

  async saveLocalProfile(profileNameRaw) {
    const profileName = normalizeProfileName(profileNameRaw);
    const home = getHome();
    const geminiDir = path.join(home, ".gemini");
    const targetDir = path.join(getProfilesSnapshotDir(), profileName);
    let copied = 0;

    for (const rel of ALLOWED_CRED_RELPATHS) {
      const parts = rel.split("/");
      const src = path.join(geminiDir, ...parts);
      if (fs.existsSync(src)) {
        const dst = path.join(targetDir, ...parts);
        writeFileAtomic(dst, fs.readFileSync(src), 0o600);
        copied += 1;
      }
    }

    if (copied === 0) {
      throw new Error("No signed-in Antigravity credentials found in local .gemini directory.");
    }

    this.disabledProfiles.delete(profileName);
    this.activeProfileOverride = profileName;
    this.saveProxyState();
    this.saveAgenticConfig({ accountMode: "local" });
    this.quotaCache = null;
    this.emitStateChange();
    return {
      profile: profileName,
      filesCopied: copied,
      status: this.getStatus(),
    };
  }

  async syncRemoteProfiles(overrideCfg = {}) {
    const cur = this.getAgenticConfig();
    const remoteCfg = {
      ...cur.remoteSync,
      ...(overrideCfg && typeof overrideCfg === "object" ? overrideCfg : {}),
    };
    const host = String(remoteCfg.host || "").trim();
    if (!host) {
      throw new Error("Remote sync host is required.");
    }

    const user = String(remoteCfg.user || "").trim();
    const port = Number(remoteCfg.sshPort || 22);
    const target = user ? `${user}@${host}` : host;

    const sshArgs = [
      "-o",
      "BatchMode=yes",
      "-o",
      "ConnectTimeout=10",
    ];
    if (Number.isInteger(port) && port > 0 && port !== 22) {
      sshArgs.push("-p", String(port));
    }
    sshArgs.push(target, "python3 -");

    let rawJson;
    try {
      rawJson = await new Promise((resolve, reject) => {
        const child = spawn("ssh", sshArgs, { stdio: ["pipe", "pipe", "pipe"] });
        const outChunks = [];
        const errChunks = [];
        let totalOut = 0;
        let settled = false;

        const timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          try {
            child.kill();
          } catch {}
          reject(new Error("SSH sync timed out after 20s"));
        }, 20_000);

        child.stdout.on("data", (c) => {
          totalOut += c.length;
          if (totalOut > 8 * 1024 * 1024) {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            try {
              child.kill();
            } catch {}
            reject(new Error("SSH sync output exceeded 8 MiB limit"));
            return;
          }
          outChunks.push(c);
        });
        child.stderr.on("data", (c) => errChunks.push(c));
        child.on("error", (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(new Error((err?.message || "SSH sync failed").trim()));
        });
        child.on("close", (code) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (code !== 0) {
            const stderr = Buffer.concat(errChunks).toString("utf8").trim();
            reject(new Error(stderr || `SSH sync failed with exit code ${code}`));
            return;
          }
          resolve(Buffer.concat(outChunks).toString("utf8"));
        });

        child.stdin.on("error", () => {});
        child.stdin.end(`${REMOTE_SYNC_PY_SCRIPT}\n`);
      });
    } catch (err) {
      this.saveAgenticConfig({
        remoteSync: { ...remoteCfg, host, lastError: err.message },
      });
      throw err;
    }

    const bundle = JSON.parse(rawJson);
    const extracted = this.applyRemoteCredentialBundle(bundle, {
      syncClaude: remoteCfg.syncClaude !== false,
    });

    try {
      const disc = discoverProfiles();
      const targetEntry = disc.profiles.find((p) => p.name === this.activeProfileOverride) || disc.profiles[0];
      applyAntigravityPreferencesToDir(path.join(getHome(), ".gemini"), {
        activeEmail: targetEntry?.email || null,
      });
    } catch {}

    const nowIso = new Date().toISOString();
    this.saveAgenticConfig({
      accountMode: "remote",
      remoteSync: {
        ...remoteCfg,
        enabled: true,
        host,
        user,
        sshPort: Number.isInteger(port) && port > 0 ? port : 22,
        lastSyncAt: nowIso,
        lastError: null,
      },
    });
    this.quotaCache = null;
    this.emitStateChange();

    return {
      ...extracted,
      host,
      lastSyncAt: nowIso,
      status: this.getStatus(),
    };
  }

  scheduleRemoteSyncTimer() {
    if (this.remoteSyncTimer) {
      clearInterval(this.remoteSyncTimer);
      this.remoteSyncTimer = null;
    }
    if (!this.started) return;
    const cfg = this.getAgenticConfig();
    if (!cfg.remoteSync?.enabled || !cfg.remoteSync?.host) return;
    const intervalMs = Math.max(30_000, (Number(cfg.remoteSync.intervalSec) || 300) * 1000);
    this.remoteSyncTimer = setInterval(() => {
      void this.syncRemoteProfiles().catch(() => {});
    }, intervalMs);
    this.remoteSyncTimer.unref?.();
  }

  async ensureStarted() {
    if (this.started) {
      return {
        port: this.port,
        cloudCodePort: this.cloudCodePort,
        apiServerPort: this.apiServerPort,
      };
    }
    if (this.startPromise) {
      return this.startPromise;
    }
    this.startPromise = (async () => {
      const ccUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE || DEFAULT_CLOUD_CODE_UPSTREAM;
      const apiUpstream = process.env.AGY_UPSTREAM_API_SERVER || DEFAULT_API_SERVER_UPSTREAM;

      this.cloudCodeServer = http.createServer((req, res) => {
        void this.handleProxyRequest(ccUpstream, req, res);
      });
      this.apiServer = http.createServer((req, res) => {
        void this.handleProxyRequest(apiUpstream, req, res);
      });

      await new Promise((resolve, reject) => {
        this.cloudCodeServer.once("error", reject);
        this.cloudCodeServer.listen(0, "127.0.0.1", () => {
          this.cloudCodeServer.off("error", reject);
          resolve();
        });
      });
      await new Promise((resolve, reject) => {
        this.apiServer.once("error", reject);
        this.apiServer.listen(0, "127.0.0.1", () => {
          this.apiServer.off("error", reject);
          resolve();
        });
      });

      this.cloudCodePort = this.cloudCodeServer.address().port;
      this.apiServerPort = this.apiServer.address().port;
      this.port = this.cloudCodePort;
      this.started = true;
      writeJsonAtomic(
        getProxyDiscoveryFile(),
        {
          pid: process.pid,
          port: this.port,
          updatedAt: Date.now(),
        },
        0o600
      );
      this.scheduleRemoteSyncTimer();
      return {
        port: this.port,
        cloudCodePort: this.cloudCodePort,
        apiServerPort: this.apiServerPort,
      };
    })();

    try {
      return await this.startPromise;
    } catch (err) {
      this.startPromise = null;
      throw err;
    }
  }

  async stop() {
    if (this.remoteSyncTimer) {
      clearInterval(this.remoteSyncTimer);
      this.remoteSyncTimer = null;
    }
    const closeServer = (srv) =>
      new Promise((resolve) => {
        if (!srv) return resolve();
        srv.close(() => resolve());
      });
    await Promise.all([closeServer(this.cloudCodeServer), closeServer(this.apiServer)]);
    this.cloudCodeServer = null;
    this.apiServer = null;
    this.port = 0;
    this.cloudCodePort = 0;
    this.apiServerPort = 0;
    this.started = false;
    this.startPromise = null;
    try {
      const proxyFile = getProxyDiscoveryFile();
      const existing = readJsonSafe(proxyFile, null);
      if (existing && existing.pid === process.pid) {
        fs.unlinkSync(proxyFile);
      }
    } catch {}
  }

  async close() {
    return this.stop();
  }

  prepareLanguageServerSpawnSync(spawnArgs) {
    if (!this.started) return null;
    const ccUrl = `http://127.0.0.1:${this.cloudCodePort}`;
    const apiUrl = `http://127.0.0.1:${this.apiServerPort}`;
    rewriteFlagArg(spawnArgs, "--cloud_code_endpoint", ccUrl);
    rewriteFlagArg(spawnArgs, "--api_server_url", apiUrl);
    return { cloudCodeUrl: ccUrl, apiServerUrl: apiUrl };
  }

  async prepareLanguageServerSpawn(spawnArgs) {
    await this.ensureStarted();
    return this.prepareLanguageServerSpawnSync(spawnArgs);
  }

  extractOAuthClientPairs() {
    if (process.env.AGY_OAUTH_CLIENT_ID && process.env.AGY_OAUTH_CLIENT_SECRET) {
      return {
        clientIds: [process.env.AGY_OAUTH_CLIENT_ID],
        clientSecrets: [process.env.AGY_OAUTH_CLIENT_SECRET],
      };
    }
    if (this.oauthClientsCache) {
      return this.oauthClientsCache;
    }
    const lsBin = getLsBinaryPath();
    if (!lsBin || !fs.existsSync(lsBin)) {
      return { clientIds: [], clientSecrets: [] };
    }
    try {
      const raw = fs.readFileSync(lsBin, "latin1");
      const clientIds = [...new Set(raw.match(/[0-9]+-[a-z0-9]+\.apps\.googleusercontent\.com/g) || [])];
      const secretMatches = raw.match(/GOCSPX-[A-Za-z0-9_-]{28}/g) || [];
      const clientSecrets = [...new Set(secretMatches)];
      this.oauthClientsCache = { clientIds, clientSecrets };
      return this.oauthClientsCache;
    } catch {
      return { clientIds: [], clientSecrets: [] };
    }
  }

  readProfileTokenRecord(profileEntry) {
    const candidates = [];
    if (profileEntry.tokenSourceDir) candidates.push(profileEntry.tokenSourceDir);
    if (profileEntry.profileDir && !candidates.includes(profileEntry.profileDir)) {
      candidates.push(profileEntry.profileDir);
    }
    if (profileEntry.snapshotDir && !candidates.includes(profileEntry.snapshotDir)) {
      candidates.push(profileEntry.snapshotDir);
    }
    for (const dir of candidates) {
      const jetskiPath = path.join(dir, "jetski-standalone-oauth-token");
      if (fs.existsSync(jetskiPath)) {
        const obj = readJsonSafe(jetskiPath);
        if (obj && obj.token && typeof obj.token.access_token === "string") {
          return { format: "jetski", filePath: jetskiPath, obj };
        }
      }
      const oauthPath = path.join(dir, "oauth_creds.json");
      if (fs.existsSync(oauthPath)) {
        const obj = readJsonSafe(oauthPath);
        if (obj && typeof obj.access_token === "string") {
          return { format: "oauth_creds", filePath: oauthPath, obj };
        }
      }
    }
    return null;
  }

  isLiveProxyActive() {
    if (this.started) return true;
    try {
      const proxyInfo = readJsonSafe(getProxyDiscoveryFile(), null);
      const pid = Number(proxyInfo?.pid);
      if (Number.isInteger(pid) && pid > 1) {
        process.kill(pid, 0);
        return true;
      }
    } catch {}
    return false;
  }

  persistRefreshedToken(profileEntry, rec, tokenResp) {
    const expiresIn = Number(tokenResp.expires_in) || 3599;
    const expiryIso = new Date(Date.now() + expiresIn * 1000).toISOString();
    const liveProxy = this.isLiveProxyActive();

    if (rec.format === "jetski") {
      const updated = {
        ...rec.obj,
        token: {
          ...rec.obj.token,
          access_token: tokenResp.access_token,
          token_type: tokenResp.token_type || rec.obj.token.token_type || "Bearer",
          expires_in: expiresIn,
          expiry: expiryIso,
        },
      };
      if (typeof tokenResp.refresh_token === "string" && tokenResp.refresh_token) {
        updated.token.refresh_token = tokenResp.refresh_token;
      }

      const targets = new Set();
      const disc = discoverProfiles();
      const activeName = this.getActiveProfileName(disc);
      // Never write to ~/.gemini/jetski-standalone-oauth-token while a live proxy is running:
      // language_server watches that file and cancels every active cascade on auth reload.
      const geminiLiveToken = path.resolve(path.join(disc.geminiDir, "jetski-standalone-oauth-token"));
      const recResolved = path.resolve(rec.filePath);
      if (!liveProxy || recResolved !== geminiLiveToken) {
        targets.add(rec.filePath);
      }
      if (!liveProxy && profileEntry.name === activeName && !disc.geminiIsSymlink && fs.existsSync(disc.geminiDir)) {
        targets.add(geminiLiveToken);
      }
      if (profileEntry.snapshotDir) {
        targets.add(path.join(profileEntry.snapshotDir, "jetski-standalone-oauth-token"));
      }
      if (profileEntry.profileDir && path.resolve(profileEntry.profileDir) !== path.resolve(disc.geminiDir)) {
        targets.add(path.join(profileEntry.profileDir, "jetski-standalone-oauth-token"));
      }
      for (const targetFile of targets) {
        if (fs.existsSync(path.dirname(targetFile))) {
          writeJsonAtomic(targetFile, updated, 0o600);
        }
      }
    } else {
      const updated = {
        ...rec.obj,
        access_token: tokenResp.access_token,
        expiry_date: Date.now() + expiresIn * 1000,
      };
      if (typeof tokenResp.refresh_token === "string" && tokenResp.refresh_token) {
        updated.refresh_token = tokenResp.refresh_token;
      }
      const disc = discoverProfiles();
      const geminiLiveOauth = path.resolve(path.join(disc.geminiDir, "oauth_creds.json"));
      const targets = new Set();
      if (!liveProxy || path.resolve(rec.filePath) !== geminiLiveOauth) {
        targets.add(rec.filePath);
      }
      if (profileEntry.snapshotDir) {
        targets.add(path.join(profileEntry.snapshotDir, "oauth_creds.json"));
      }
      for (const targetFile of targets) {
        if (fs.existsSync(path.dirname(targetFile))) {
          writeJsonAtomic(targetFile, updated, 0o600);
        }
      }
    }
  }

  async getFreshAccessToken(profileName, forceRefresh = false) {
    const disc = discoverProfiles();
    const entry = disc.profiles.find((p) => p.name === profileName);
    if (!entry) {
      throw new Error(`Unknown profile: ${profileName}`);
    }
    const rec = this.readProfileTokenRecord(entry);
    if (!rec) {
      throw new Error(`No credentials found for profile: ${profileName}`);
    }

    const accessToken = rec.format === "jetski" ? rec.obj.token.access_token : rec.obj.access_token;
    const refreshToken = rec.format === "jetski" ? rec.obj.token.refresh_token : rec.obj.refresh_token;
    const expiryMs =
      rec.format === "jetski"
        ? Date.parse(rec.obj.token.expiry || "")
        : Number(rec.obj.expiry_date || 0);

    const needsRefresh =
      forceRefresh ||
      !accessToken ||
      !Number.isFinite(expiryMs) ||
      expiryMs - Date.now() < TOKEN_REFRESH_SKEW_MS;

    if (!needsRefresh) {
      return { accessToken, entry };
    }
    if (!refreshToken) {
      if (accessToken && !forceRefresh) {
        return { accessToken, entry };
      }
      throw new Error("No refresh_token available for profile.");
    }

    if (this.refreshInFlight.has(profileName)) {
      const tok = await this.refreshInFlight.get(profileName);
      return { accessToken: tok, entry };
    }

    const promise = (async () => {
      const { clientIds, clientSecrets } = this.extractOAuthClientPairs();
      if (!clientIds.length || !clientSecrets.length) {
        if (accessToken && !forceRefresh) {
          return accessToken;
        }
        throw new Error("Could not locate OAuth client credentials for token refresh.");
      }

      const cachedMatch = readJsonSafe(getOAuthMatchFile(), {});
      const pairOrder = [];
      const seen = new Set();
      const pushPair = (ci, si) => {
        if (ci >= 0 && ci < clientIds.length && si >= 0 && si < clientSecrets.length) {
          const key = `${ci}:${si}`;
          if (!seen.has(key)) {
            seen.add(key);
            pairOrder.push([ci, si]);
          }
        }
      };

      if (typeof cachedMatch?.cidIndex === "number" && typeof cachedMatch?.csecIndex === "number") {
        pushPair(cachedMatch.cidIndex, cachedMatch.csecIndex);
      }
      // Antigravity standalone token default pair is typically (1, 1); try that early.
      pushPair(1, 1);
      for (let ci = 0; ci < clientIds.length; ci++) {
        for (let si = 0; si < clientSecrets.length; si++) {
          pushPair(ci, si);
        }
      }

      const tokenUrl = process.env.AGY_OAUTH_TOKEN_URL || DEFAULT_OAUTH_TOKEN_URL;
      let lastErr = "OAuth token refresh failed";
      for (const [ci, si] of pairOrder) {
        const body = new URLSearchParams({
          client_id: clientIds[ci],
          client_secret: clientSecrets[si],
          refresh_token: refreshToken,
          grant_type: "refresh_token",
        }).toString();

        const resp = await httpRequest(tokenUrl, {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            "Content-Length": String(Buffer.byteLength(body)),
          },
          body: Buffer.from(body, "utf8"),
          timeoutMs: 10_000,
        });

        if (resp.statusCode >= 200 && resp.statusCode < 300) {
          const parsed = JSON.parse(resp.body.toString("utf8"));
          if (typeof parsed?.access_token === "string" && parsed.access_token) {
            this.persistRefreshedToken(entry, rec, parsed);
            try {
              writeJsonAtomic(getOAuthMatchFile(), { cidIndex: ci, csecIndex: si });
            } catch {}
            return parsed.access_token;
          }
        } else {
          let errCode = `HTTP ${resp.statusCode}`;
          try {
            const parsedErr = JSON.parse(resp.body.toString("utf8"));
            if (parsedErr?.error) errCode = `${resp.statusCode} ${parsedErr.error}`;
          } catch {}
          lastErr = `OAuth refresh failed for ${profileName} (${errCode})`;
        }
      }
      throw new Error(lastErr);
    })();

    this.refreshInFlight.set(profileName, promise);
    try {
      const tok = await promise;
      return { accessToken: tok, entry };
    } finally {
      this.refreshInFlight.delete(profileName);
    }
  }

  async syncActiveProfileToDisk(targetName) {
    const disc = discoverProfiles();
    if (disc.geminiIsSymlink) {
      // Do not rewrite symlink or target dir while Antigravity/LS may have SQLite open.
      return { syncedDisk: false, reason: "symlink-mode" };
    }
    const cli = getAgyAccountCli();
    if (cli && fs.existsSync(cli)) {
      await new Promise((resolve, reject) => {
        execFile(
          cli,
          ["switch", targetName, "--auth-only"],
          { env: { ...process.env, HOME: getHome() }, timeout: 10_000 },
          (err, _stdout, stderr) => {
            if (err) {
              reject(new Error((stderr || err.message || "switch failed").trim()));
            } else {
              resolve();
            }
          }
        );
      });
      return { syncedDisk: true, via: "cli" };
    }

    const entry = disc.profiles.find((p) => p.name === targetName);
    const srcDir = entry?.tokenSourceDir || entry?.profileDir || entry?.snapshotDir;
    if (!srcDir || !fs.existsSync(srcDir)) {
      return { syncedDisk: false, reason: "source-missing" };
    }

    const credRelPaths = [
      "jetski-standalone-oauth-token",
      "oauth_creds.json",
      "google_accounts.json",
      path.join("antigravity", "oauth_creds.json"),
    ];
    let copied = 0;
    for (const rel of credRelPaths) {
      const srcFile = path.join(srcDir, rel);
      const dstFile = path.join(disc.geminiDir, rel);
      if (fs.existsSync(srcFile) && path.resolve(srcFile) !== path.resolve(dstFile)) {
        writeFileAtomic(dstFile, fs.readFileSync(srcFile), 0o600);
        copied += 1;
      }
    }
    const curState = readJsonSafe(getAccountStateFile(), {});
    writeJsonAtomic(getAccountStateFile(), {
      ...curState,
      mode: "auth-only",
      active_profile: targetName,
      updated_at: new Date().toISOString(),
    });
    return { syncedDisk: copied > 0, via: "native-fs" };
  }

  async switchProfile(targetRaw, opts = {}) {
    const target = normalizeProfileName(targetRaw);
    const disc = discoverProfiles();
    const entry = disc.profiles.find((p) => p.name === target);
    if (!entry) {
      throw new Error(`Unknown profile: ${target}`);
    }
    if (!entry.hasCredentials) {
      throw new Error(`Profile ${target} has no credentials.`);
    }

    if (opts.clearCooldown !== false) {
      this.cooldowns.delete(target);
    }
    this.activeProfileOverride = target;
    this.saveProxyState();

    // While a live proxy is running, never rewrite ~/.gemini/jetski-standalone-oauth-token:
    // language_server watches that file and cancels every running cascade ("User cancelled
    // execution") when it detects an auth file change. The proxy already injects the active
    // profile's Authorization header on every upstream request. Only sync ~/.gemini on disk
    // when explicitly requested (opts.syncDisk === true) or when no live proxy is running.
    const shouldSyncDisk = opts.syncDisk === true || (!this.isLiveProxyActive() && opts.syncDisk !== false);
    if (shouldSyncDisk) {
      try {
        await this.syncActiveProfileToDisk(target);
      } catch (err) {
        // If disk sync fails (e.g. symlink mode), keep proxy override active.
        if (!disc.geminiIsSymlink) {
          console.warn("[AccountProxy] Disk credential sync note:", err?.message || err);
        }
      }
    } else {
      try {
        const curState = readJsonSafe(getAccountStateFile(), {});
        writeJsonAtomic(getAccountStateFile(), {
          ...curState,
          mode: curState.mode || "auth-only",
          active_profile: target,
          updated_at: new Date().toISOString(),
        });
      } catch {}
    }

    // Keep Electron app_storage.json onboarding acceptance aligned with the active
    // account so the post-onboarding terms modal does not re-trigger on switch.
    try {
      syncOnboardingAcceptanceToAppStorage(entry.email || null);
    } catch {}

    this.quotaCache = null;
    this.emitStateChange();
    return this.getStatus();
  }

  chooseCandidateOrder() {
    const disc = discoverProfiles();
    const activeName = this.getActiveProfileName(disc);
    const available = disc.profiles.filter((p) => p.hasCredentials && !this.disabledProfiles.has(p.name));
    const nonCooldown = available.filter((p) => this.getCooldownUntil(p.name) === 0);
    const inCooldown = available.filter((p) => this.getCooldownUntil(p.name) > 0);

    const sortByActive = (list) =>
      [...list].sort((a, b) => {
        if (a.name === activeName) return -1;
        if (b.name === activeName) return 1;
        return 0;
      });

    if (!this.autoSwitch) {
      const act = available.find((p) => p.name === activeName);
      return act ? [act.name] : [];
    }
    return [...sortByActive(nonCooldown), ...sortByActive(inCooldown)].map((p) => p.name);
  }

  async handleProxyRequest(upstreamBase, req, res) {
    let reqBody;
    try {
      reqBody = await readStreamBuffer(req);
    } catch (err) {
      if (!res.headersSent) {
        res.writeHead(400, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Failed to read request body" }));
      }
      return;
    }

    const candidates = this.chooseCandidateOrder();
    if (!candidates.length) {
      // Pass through directly on unconfigured hosts, preserving incoming Authorization header.
      const passthrough = await this.forwardOnce(upstreamBase, req, reqBody, null);
      if (passthrough.networkError) {
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: `Upstream network error: ${passthrough.networkError}` }));
        return;
      }
      res.writeHead(passthrough.statusCode, sanitizeResponseHeaders(passthrough.headers));
      if (passthrough.initialRawBuffer?.length > 0) res.write(passthrough.initialRawBuffer);
      if (passthrough.stream) passthrough.stream.pipe(res);
      else res.end();
      return;
    }

    if (req.method === "POST") {
      let earlyPathname = "";
      try {
        earlyPathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
      } catch {}
      const isGenCall =
        earlyPathname.endsWith(":streamGenerateContent") || earlyPathname.endsWith(":generateContent");
      if (isGenCall && reqBody && reqBody.length) {
        let reqModel = "";
        try {
          const parsedReq = JSON.parse(reqBody.toString("utf8"));
          reqModel = String(parsedReq?.model || parsedReq?.request?.model || "").toLowerCase();
        } catch {}
        if (reqModel.includes("claude")) {
          const claudeCfg = getClaudeDesktopBackendConfig();
          if (claudeCfg.enabled) {
            const handled = await forwardToClaudeDesktop(req.url || "/", reqBody, claudeCfg, res);
            if (handled) return;
          }
        }
      }
      const aiStudio = getAiStudioFallbackConfig();
      if (aiStudio.mode === "always" && aiStudio.apiKey) {
        if (isGenCall || earlyPathname.endsWith(":loadCodeAssist")) {
          const handled = await forwardToAiStudio(req.url || "/", reqBody, aiStudio, res);
          if (handled) return;
        }
      }
    }

    if (req.method === "POST" && candidates.length >= 1) {
      let reqPathname = "";
      try {
        reqPathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
      } catch {}
      const endpointKind = reqPathname.endsWith(":retrieveUserQuotaSummary")
        ? "summary"
        : reqPathname.endsWith(":retrieveUserQuota")
          ? "quota"
          : reqPathname.endsWith(":fetchAvailableModels")
            ? "availableModels"
            : null;
      if (endpointKind === "summary" || endpointKind === "quota") {
        try {
          const summary = await this.getUsageSummary(false);
          const mergedPayload = buildCombinedQuotaResponse(endpointKind, summary);
          if (mergedPayload) {
            const payloadBuf = Buffer.from(JSON.stringify(mergedPayload), "utf8");
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": String(payloadBuf.length),
              "X-Agy-Combined-Quota": "1",
            });
            res.end(payloadBuf);
            return;
          }
        } catch {}
      }
      if (endpointKind === "availableModels") {
        try {
          let accessToken = null;
          for (const pName of candidates) {
            try {
              ({ accessToken } = await this.getFreshAccessToken(pName, false));
              break;
            } catch {}
          }
          if (accessToken) {
            const [modelsResp, summary] = await Promise.all([
              httpRequest(`${upstreamBase}${req.url || "/v1internal:fetchAvailableModels"}`, {
                method: "POST",
                headers: {
                  "Content-Type": "application/json",
                  "User-Agent": req.headers?.["user-agent"] || "antigravity/hub/2.41.1 (aidev_client; os_type=linux; arch=amd64)",
                  Authorization: `Bearer ${accessToken}`,
                },
                body: reqBody && reqBody.length ? reqBody : Buffer.from("{}", "utf8"),
                timeoutMs: 12_000,
              }),
              this.getUsageSummary(false).catch(() => null),
            ]);
            if (modelsResp.statusCode >= 200 && modelsResp.statusCode < 300) {
              const parsed = JSON.parse(modelsResp.body.toString("utf8"));
              const merged = summary ? mergeAvailableModelsQuota(parsed, summary) : parsed;
              const payloadBuf = Buffer.from(JSON.stringify(merged), "utf8");
              res.writeHead(200, {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Length": String(payloadBuf.length),
                "X-Agy-Combined-Quota": "1",
              });
              res.end(payloadBuf);
              return;
            }
          }
        } catch {}
      }
    }

    let lastUpstream = null;

    for (let idx = 0; idx < candidates.length; idx++) {
      const profileName = candidates[idx];
      const hasMoreCandidates = this.autoSwitch && idx < candidates.length - 1;

      const aiProfileCfg = this.getAiStudioKeyForProfile(profileName);
      if (aiProfileCfg) {
        const handled = await forwardToAiStudio(req.url || "/", reqBody, aiProfileCfg, res);
        if (handled) return;
        if (hasMoreCandidates) continue;
        break;
      }

      const discEntry = discoverProfiles().profiles.find((x) => x.name === profileName);
      if (discEntry?.authMethod === "claude") {
        if (hasMoreCandidates) continue;
        break;
      }

      let accessToken;
      try {
        ({ accessToken } = await this.getFreshAccessToken(profileName, false));
      } catch (err) {
        if (hasMoreCandidates) {
          this.setCooldown(profileName, Date.now() + 15_000);
          continue;
        }
        // If native Authorization header came in from language_server, pass it through cleanly.
        if (req.headers?.authorization) {
          const passthrough = await this.forwardOnce(upstreamBase, req, reqBody, null);
          if (!passthrough.networkError) {
            res.writeHead(passthrough.statusCode, sanitizeResponseHeaders(passthrough.headers));
            if (passthrough.initialRawBuffer?.length > 0) res.write(passthrough.initialRawBuffer);
            if (passthrough.stream) passthrough.stream.pipe(res);
            else res.end();
            return;
          }
        }
        res.writeHead(502, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ error: "Account proxy authentication failed" }));
        return;
      }

      // If auto-switching chose a non-active profile up front (e.g. previous active was in cooldown),
      // promote it as active now.
      if (profileName !== this.getActiveProfileName()) {
        await this.switchProfile(profileName, { clearCooldown: false }).catch(() => {});
      }

      let attempt = await this.forwardOnce(upstreamBase, req, reqBody, accessToken);
      if (attempt.statusCode === 401) {
        try {
          ({ accessToken } = await this.getFreshAccessToken(profileName, true));
          attempt = await this.forwardOnce(upstreamBase, req, reqBody, accessToken);
        } catch {}
      }

      if (attempt.networkError) {
        lastUpstream = {
          statusCode: 502,
          headers: { "content-type": "application/json" },
          body: Buffer.from(JSON.stringify({ error: `Upstream network error: ${attempt.networkError}` })),
        };
        if (hasMoreCandidates) continue;
        break;
      }

      const suspended = isSuspendedAccountResponse(attempt.statusCode, attempt.initialDecodedText);
      if (suspended) {
        attempt.abort?.();
        this.setCooldown(profileName, Date.now() + 30 * 60_000);
        if (hasMoreCandidates) {
          const nextProfile = candidates[idx + 1];
          await this.switchProfile(nextProfile, { clearCooldown: false }).catch(() => {});
          continue;
        }
        const aiStudio = getAiStudioFallbackConfig();
        if (aiStudio.apiKey) {
          const handled = await forwardToAiStudio(req.url || "/", reqBody, aiStudio, res);
          if (handled) return;
        }
      }

      const rateLimited = isRateLimitResponse(attempt.statusCode, attempt.initialDecodedText);
      if (rateLimited && hasMoreCandidates) {
        // Drain/abort old upstream stream if still open and fail over silently.
        attempt.abort?.();
        const cdMs = parseCooldownMs(attempt.headers, attempt.initialDecodedText);
        this.setCooldown(profileName, Date.now() + cdMs);
        const nextProfile = candidates[idx + 1];
        await this.switchProfile(nextProfile, { clearCooldown: false }).catch(() => {});
        continue;
      }

      // Commit response cleanly back to language_server.
      const outHeaders = sanitizeResponseHeaders(attempt.headers);
      res.writeHead(attempt.statusCode, outHeaders);
      if (attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0) {
        res.write(attempt.initialRawBuffer);
      }
      if (attempt.stream) {
        attempt.stream.pipe(res);
      } else {
        res.end();
      }
      return;
    }

    if (lastUpstream) {
      res.writeHead(lastUpstream.statusCode, sanitizeResponseHeaders(lastUpstream.headers));
      res.end(lastUpstream.body);
    } else {
      res.writeHead(429, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ error: "All Antigravity accounts exhausted" }));
    }
  }

  forwardOnce(upstreamBase, clientReq, reqBody, accessToken) {
    return new Promise((resolve) => {
      let targetUrl;
      try {
        targetUrl = new URL(clientReq.url || "/", upstreamBase);
      } catch (err) {
        resolve({ networkError: err.message });
        return;
      }

      const mod = targetUrl.protocol === "https:" ? https : http;
      const headers = {};
      for (const [k, v] of Object.entries(clientReq.headers)) {
        const lk = k.toLowerCase();
        if (lk === "host" || lk === "connection" || lk === "content-length" || (accessToken && lk === "authorization")) {
          continue;
        }
        headers[k] = v;
      }
      if (accessToken) {
        headers["authorization"] = `Bearer ${accessToken}`;
      }
      headers["content-length"] = String(reqBody.length);
      headers["accept-encoding"] = "identity";

      const upReq = mod.request(
        {
          protocol: targetUrl.protocol,
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80),
          path: targetUrl.pathname + targetUrl.search,
          method: clientReq.method || "GET",
          headers,
        },
        (upRes) => {
          const statusCode = upRes.statusCode || 502;
          const resHeaders = upRes.headers || {};
          const encoding = String(resHeaders["content-encoding"] || "").toLowerCase();
          const contentType = String(resHeaders["content-type"] || "").toLowerCase();
          const isSse = contentType.includes("text/event-stream");
          const mustInspectBody = statusCode === 429 || statusCode === 403 || statusCode === 503 || isSse || statusCode >= 400;

          if (!mustInspectBody) {
            resolve({
              statusCode,
              headers: resHeaders,
              initialRawBuffer: null,
              initialDecodedText: "",
              stream: upRes,
              abort: () => upRes.destroy(),
            });
            return;
          }

          // Buffer first chunk(s) before committing headers to client so 429 / SSE errors
          // can be retried transparently on another profile.
          const chunks = [];
          let totalBytes = 0;
          let settled = false;

          const finishInspection = (ended) => {
            if (settled) return;
            settled = true;
            upRes.removeListener("data", onData);
            upRes.removeListener("end", onEnd);
            upRes.removeListener("error", onErr);
            const rawBuf = Buffer.concat(chunks);
            const decodedText = decodeMaybeGzip(rawBuf, encoding);
            if (!ended) {
              upRes.pause();
            }
            resolve({
              statusCode,
              headers: resHeaders,
              initialRawBuffer: rawBuf,
              initialDecodedText: decodedText,
              stream: ended ? null : upRes,
              abort: () => upRes.destroy(),
            });
          };

          const onData = (chunk) => {
            chunks.push(chunk);
            totalBytes += chunk.length;
            if (isSse || totalBytes >= MAX_INSPECT_BYTES) {
              // For SSE, inspect the first event frame immediately to avoid stalling streams.
              const curText = decodeMaybeGzip(Buffer.concat(chunks), encoding);
              if (!isSse || curText.includes("\n") || totalBytes >= MAX_INSPECT_BYTES) {
                finishInspection(false);
              }
            }
          };
          const onEnd = () => finishInspection(true);
          const onErr = (err) => {
            if (settled) return;
            settled = true;
            resolve({ networkError: err?.message || "upstream read error" });
          };

          upRes.on("data", onData);
          upRes.on("end", onEnd);
          upRes.on("error", onErr);
        }
      );

      upReq.setTimeout(120_000, () => {
        upReq.destroy(new Error("Upstream timeout"));
      });
      upReq.on("error", (err) => {
        resolve({ networkError: err?.message || "upstream connection failed" });
      });

      if (reqBody.length > 0) {
        upReq.write(reqBody);
      }
      upReq.end();
    });
  }

  async getUsageSummary(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.quotaCache && now - this.quotaCache.fetchedAt < QUOTA_CACHE_TTL_MS) {
      return { ...this.quotaCache.data, cacheHit: true };
    }
    if (!forceRefresh && this.quotaInFlight) {
      return this.quotaInFlight;
    }

    this.quotaInFlight = (async () => {
      const disc = discoverProfiles();
      const activeName = this.getActiveProfileName(disc);
      const ccUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE || DEFAULT_CLOUD_CODE_UPSTREAM;

      const accountResults = await Promise.all(
        disc.profiles
          .filter((p) => !this.disabledProfiles.has(p.name))
          .map(async (p) => {
          const cdUntil = this.getCooldownUntil(p.name);
          const base = {
            name: p.name,
            email: p.email,
            active: p.name === activeName,
            hasCredentials: p.hasCredentials,
            inCooldown: cdUntil > Date.now(),
            cooldownUntil: cdUntil > Date.now() ? new Date(cdUntil).toISOString() : null,
            cooldownRemainingSec: cdUntil > Date.now() ? Math.ceil((cdUntil - Date.now()) / 1000) : 0,
            groups: [],
            models: [],
            error: null,
          };
          if (!p.hasCredentials) {
            base.error = "No credentials";
            return base;
          }

          if (p.authMethod === "aistudio") {
            base.groups = [
              {
                displayName: "Gemini (AI Studio)",
                description: "Google AI Studio API key",
                buckets: [
                  {
                    bucketId: "aistudio",
                    displayName: "AI Studio",
                    window: "api",
                    resetTime: base.cooldownUntil,
                    description: base.inCooldown ? "Cooling down" : "Ready",
                    disabled: false,
                    remainingFraction: base.inCooldown ? 0 : 1,
                  },
                ],
              },
            ];
            return base;
          }

          if (p.authMethod === "claude") {
            const snap = getClaudeDesktopQuotaSnapshot();
            const claudeReset = base.cooldownUntil || snap?.resetTime || null;
            const frac = base.inCooldown ? 0 : typeof snap?.frac === "number" ? snap.frac : 1;
            base.groups = [
              {
                displayName: "Claude Desktop",
                description: "Claude Desktop OAuth",
                buckets: [
                  {
                    bucketId: "claude-desktop",
                    displayName: "Claude",
                    window: "session",
                    resetTime: claudeReset,
                    description: base.inCooldown ? "Cooling down" : "Ready",
                    disabled: false,
                    remainingFraction: frac,
                  },
                ],
              },
            ];
            return base;
          }

          try {
            let { accessToken } = await this.getFreshAccessToken(p.name, false);
            const headersBase = {
              "Content-Type": "application/json",
              "User-Agent": "antigravity/hub/2.40.1 (aidev_client; os_type=linux; arch=amd64)",
            };

            const callCloud = async (ep, payload, tok) =>
              httpRequest(`${ccUpstream}${ep}`, {
                method: "POST",
                headers: { ...headersBase, Authorization: `Bearer ${tok}` },
                body: Buffer.from(JSON.stringify(payload), "utf8"),
                timeoutMs: 10_000,
              });

            let [summaryResp, quotaResp] = await Promise.all([
              callCloud("/v1internal:retrieveUserQuotaSummary", {}, accessToken),
              callCloud("/v1internal:retrieveUserQuota", {}, accessToken),
            ]);

            if (summaryResp.statusCode === 401 || quotaResp.statusCode === 401) {
              ({ accessToken } = await this.getFreshAccessToken(p.name, true));
              [summaryResp, quotaResp] = await Promise.all([
                callCloud("/v1internal:retrieveUserQuotaSummary", {}, accessToken),
                callCloud("/v1internal:retrieveUserQuota", {}, accessToken),
              ]);
            }

            if (summaryResp.statusCode >= 200 && summaryResp.statusCode < 300) {
              const sJson = JSON.parse(summaryResp.body.toString("utf8"));
              if (typeof sJson?.description === "string" && sJson.description) {
                base.summaryDescription = sJson.description;
              }
              if (Array.isArray(sJson?.groups)) {
                base.groups = sJson.groups.map((g) => ({
                  displayName: g.displayName || "",
                  description: g.description || "",
                  buckets: Array.isArray(g.buckets)
                    ? g.buckets.map((b) => ({
                        bucketId: b.bucketId || "",
                        displayName: b.displayName || "",
                        window: b.window || "",
                        resetTime: b.resetTime || null,
                        description: typeof b.description === "string" ? b.description : "",
                        disabled: b.disabled === true,
                        remainingFraction:
                          typeof b.remainingFraction === "number" ? b.remainingFraction : 1,
                      }))
                    : [],
                }));
              }
            }

            if (quotaResp.statusCode >= 200 && quotaResp.statusCode < 300) {
              const qJson = JSON.parse(quotaResp.body.toString("utf8"));
              if (Array.isArray(qJson?.buckets)) {
                base.models = qJson.buckets.map((b) => ({
                  modelId: b.modelId || "",
                  tokenType: b.tokenType || "",
                  remainingFraction:
                    typeof b.remainingFraction === "number" ? b.remainingFraction : 1,
                  resetTime: b.resetTime || null,
                }));
              }
            } else if (!base.groups.length) {
              base.error = `Quota request failed (HTTP ${quotaResp.statusCode})`;
            }
          } catch (err) {
            base.error = err?.message || "Quota fetch failed";
          }

          return base;
        })
      );

      const mergedModelsMap = new Map();
      const mergedGroupsMap = new Map();
      let summaryDescription = "";

      for (const acct of accountResults) {
        if (!summaryDescription && acct.summaryDescription) {
          summaryDescription = acct.summaryDescription;
        }
        for (const m of acct.models) {
          if (!m.modelId) continue;
          let entry = mergedModelsMap.get(m.modelId);
          if (!entry) {
            entry = {
              modelId: m.modelId,
              perAccount: {},
              fractions: [],
              resetTimes: [],
              bestRemainingFraction: 0,
              bestAccount: null,
              combinedRemainingFraction: 0,
              resetTime: null,
            };
            mergedModelsMap.set(m.modelId, entry);
          }
          entry.perAccount[acct.name] = {
            email: acct.email,
            remainingFraction: m.remainingFraction,
            resetTime: m.resetTime,
            active: acct.active,
            inCooldown: acct.inCooldown,
          };
          entry.fractions.push(m.remainingFraction);
          if (m.resetTime) entry.resetTimes.push(m.resetTime);
          if (m.remainingFraction >= entry.bestRemainingFraction) {
            entry.bestRemainingFraction = m.remainingFraction;
            entry.bestAccount = acct.name;
          }
        }

        for (const g of acct.groups) {
          const gKey = g.displayName || "Other";
          let gEntry = mergedGroupsMap.get(gKey);
          if (!gEntry) {
            gEntry = {
              displayName: gKey,
              description: g.description,
              buckets: new Map(),
            };
            mergedGroupsMap.set(gKey, gEntry);
          }
          for (const b of g.buckets) {
            const bKey = b.bucketId || b.window || b.displayName;
            let bEntry = gEntry.buckets.get(bKey);
            if (!bEntry) {
              bEntry = {
                bucketId: b.bucketId,
                displayName: b.displayName,
                window: b.window,
                fractions: [],
                resetTimes: [],
                descriptions: [],
                allDisabled: true,
                bestRemainingFraction: 0,
                bestAccount: null,
                resetTime: null,
                perAccount: {},
              };
              gEntry.buckets.set(bKey, bEntry);
            }
            bEntry.perAccount[acct.name] = {
              email: acct.email,
              remainingFraction: b.remainingFraction,
              resetTime: b.resetTime,
              description: b.description || "",
              disabled: b.disabled === true,
              active: acct.active,
              inCooldown: acct.inCooldown,
            };
            bEntry.fractions.push(b.remainingFraction);
            if (b.resetTime) bEntry.resetTimes.push(b.resetTime);
            if (b.description) bEntry.descriptions.push(b.description);
            if (!b.disabled) bEntry.allDisabled = false;
            if (b.remainingFraction >= bEntry.bestRemainingFraction) {
              bEntry.bestRemainingFraction = b.remainingFraction;
              bEntry.bestAccount = acct.name;
            }
          }
        }
      }

      const nowMs = Date.now();
      const mergedModels = [...mergedModelsMap.values()]
        .map((m) => ({
          modelId: m.modelId,
          bestRemainingFraction: m.bestRemainingFraction,
          combinedRemainingFraction:
            m.fractions.reduce((a, b) => a + b, 0) / Math.max(1, m.fractions.length),
          bestAccount: m.bestAccount,
          resetTime: pickEarliestResetTime(m.resetTimes, nowMs),
          perAccount: m.perAccount,
        }))
        .sort((a, b) => a.modelId.localeCompare(b.modelId));

      const mergedGroups = [...mergedGroupsMap.values()].map((g) => ({
        displayName: g.displayName,
        description: g.description,
        buckets: [...g.buckets.values()].map((b) => {
          const combinedRemainingFraction =
            b.fractions.reduce((a, c) => a + c, 0) / Math.max(1, b.fractions.length);
          const resetTime = pickEarliestResetTime(b.resetTimes, nowMs);
          const bucketObj = {
            bucketId: b.bucketId,
            displayName: b.displayName,
            window: b.window,
            bestRemainingFraction: b.bestRemainingFraction,
            combinedRemainingFraction,
            bestAccount: b.bestAccount,
            resetTime,
            disabled: b.allDisabled && Object.keys(b.perAccount).length > 0,
            rawDescriptions: b.descriptions,
            perAccount: b.perAccount,
          };
          bucketObj.description = buildMergedBucketDescription(bucketObj, nowMs);
          return bucketObj;
        }),
      }));

      const data = {
        fetchedAt: new Date().toISOString(),
        activeProfile: activeName,
        autoSwitch: this.autoSwitch,
        summaryDescription,
        accounts: accountResults,
        mergedGroups,
        mergedModels,
        cacheHit: false,
      };
      this.quotaCache = { fetchedAt: Date.now(), data };
      return data;
    })();

    try {
      return await this.quotaInFlight;
    } finally {
      this.quotaInFlight = null;
    }
  }
}

function rewriteFlagArg(spawnArgs, flagName, newValue) {
  if (!Array.isArray(spawnArgs)) return;
  const eqPrefix = `${flagName}=`;
  for (let i = 0; i < spawnArgs.length; i++) {
    const arg = spawnArgs[i];
    if (arg === flagName && i + 1 < spawnArgs.length) {
      spawnArgs[i + 1] = newValue;
      return;
    }
    if (typeof arg === "string" && arg.startsWith(eqPrefix)) {
      spawnArgs[i] = `${eqPrefix}${newValue}`;
      return;
    }
  }
  spawnArgs.push(flagName, newValue);
}

function readStreamBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    stream.on("data", (c) => chunks.push(c));
    stream.on("end", () => resolve(Buffer.concat(chunks)));
    stream.on("error", reject);
  });
}

function decodeMaybeGzip(buf, encoding) {
  if (!buf || buf.length === 0) return "";
  try {
    if (encoding.includes("gzip")) {
      return zlib.gunzipSync(buf, { finishFlush: zlib.constants.Z_SYNC_FLUSH }).toString("utf8");
    }
    if (encoding.includes("deflate")) {
      return zlib.inflateSync(buf).toString("utf8");
    }
  } catch {}
  return buf.toString("utf8");
}

function isRateLimitResponse(statusCode, bodyText) {
  if (statusCode === 429) return true;
  if (!bodyText) return false;
  return RATE_LIMIT_TEXT_RE.test(bodyText);
}

const SUSPENDED_TEXT_RE =
  /account[_\s-]*suspended|suspended|disabled|ineligible|not\s+eligible|terms[_\s-]*of[_\s-]*service|violation|banned|PERMISSION_DENIED/i;

function isSuspendedAccountResponse(statusCode, bodyText) {
  if (statusCode !== 403 && statusCode !== 400) return false;
  if (!bodyText) return statusCode === 403;
  return SUSPENDED_TEXT_RE.test(bodyText);
}

function getAiStudioFallbackConfig() {
  let cfg = {};
  try {
    const cfgPath = path.join(
      process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
      "agentic-patches",
      "config.json"
    );
    if (fs.existsSync(cfgPath)) {
      cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) || {};
    }
  } catch {}
  const ai = cfg.aiStudio && typeof cfg.aiStudio === "object" ? cfg.aiStudio : {};
  const apiKey =
    (typeof ai.apiKey === "string" && ai.apiKey.trim()) ||
    (process.env.GEMINI_API_KEY || "").trim() ||
    (process.env.GOOGLE_AI_STUDIO_API_KEY || "").trim();
  const model =
    (typeof ai.model === "string" && ai.model.trim()) ||
    (process.env.AI_STUDIO_MODEL || "").trim() ||
    "gemini-2.5-pro";
  const mode = ai.mode === "always" ? "always" : "fallback";
  return {
    enabled: ai.enabled !== false && Boolean(apiKey),
    mode,
    apiKey,
    model,
  };
}

function getClaudeDesktopBackendConfig() {
  let cfg = {};
  try {
    const cfgPath = path.join(
      process.env.XDG_CONFIG_HOME || path.join(os.homedir(), ".config"),
      "agentic-patches",
      "config.json"
    );
    if (fs.existsSync(cfgPath)) {
      cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) || {};
    }
  } catch {}
  const cd = cfg.claudeDesktop && typeof cfg.claudeDesktop === "object" ? cfg.claudeDesktop : {};
  let oauthToken = (process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || "").trim();
  let isOAuth = Boolean(process.env.ANTHROPIC_AUTH_TOKEN);
  if (!oauthToken) {
    try {
      const credsPath = path.join(getHome(), ".claude", ".credentials.json");
      if (fs.existsSync(credsPath)) {
        const parsed = JSON.parse(fs.readFileSync(credsPath, "utf8"));
        const tok = parsed?.claudeAiOauth?.accessToken || parsed?.oauthToken || "";
        if (typeof tok === "string" && tok.trim()) {
          oauthToken = tok.trim();
          isOAuth = true;
        }
      }
    } catch {}
  }
  if (!oauthToken) {
    try {
      const snapRoot = getProfilesSnapshotDir();
      if (fs.existsSync(snapRoot)) {
        for (const ent of fs.readdirSync(snapRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const clPath = path.join(snapRoot, ent.name, "claude_credentials.json");
          if (!fs.existsSync(clPath)) continue;
          const parsed = readJsonSafe(clPath);
          const tok = parsed?.claudeAiOauth?.accessToken || parsed?.oauthToken || parsed?.accessToken || "";
          if (typeof tok === "string" && tok.trim()) {
            oauthToken = tok.trim();
            isOAuth = true;
            break;
          }
        }
      }
    } catch {}
  }
  return {
    enabled: cd.enabled !== false && Boolean(oauthToken),
    oauthToken,
    isOAuth,
  };
}

function getClaudeAccountStateDir() {
  if (process.env.CLAUDE_ACCOUNT_STATE_DIR) {
    return path.resolve(process.env.CLAUDE_ACCOUNT_STATE_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "claude-account");
  }
  return path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "claude-account");
}

function getClaudeDesktopQuotaSnapshot() {
  try {
    const statePath = path.join(getClaudeAccountStateDir(), "state.json");
    if (!fs.existsSync(statePath)) return null;
    const state = JSON.parse(fs.readFileSync(statePath, "utf8"));
    const cooldowns = state?.cooldowns && typeof state.cooldowns === "object" ? state.cooldowns : {};
    const now = Date.now();
    const profiles = Array.isArray(state?.order) && state.order.length ? state.order : ["default"];
    let readyCount = 0;
    let soonestReset = null;
    for (const p of profiles) {
      const until = Number(cooldowns[p] || 0);
      if (!until || until <= now) {
        readyCount += 1;
      } else if (!soonestReset || until < soonestReset) {
        soonestReset = until;
      }
    }
    return {
      frac: profiles.length > 0 ? readyCount / profiles.length : 1,
      resetTime: soonestReset ? new Date(soonestReset).toISOString() : null,
      readyCount,
      totalCount: profiles.length,
    };
  } catch {
    return null;
  }
}

function sanitizeAiStudioRequest(inner) {
  if (!inner || typeof inner !== "object") return {};
  const clean = { ...inner };
  // Strip Cloud Code envelope fields that public Google AI Studio v1beta rejects while
  // preserving native contents, systemInstruction, tools (functionDeclarations), toolConfig, and generationConfig.
  delete clean.model;
  delete clean.project;
  delete clean.session_id;
  delete clean.user_prompt_id;
  delete clean.metadata;
  return clean;
}

function mapModelToAnthropic(modelId) {
  const lower = String(modelId || "").toLowerCase();
  if (lower.includes("opus")) return "claude-opus-4-6";
  if (lower.includes("haiku")) return "claude-haiku-4-5-20251001";
  return "claude-sonnet-4-6";
}

function translateGeminiToAnthropicRequest(parsed, modelOverride = null) {
  const inner = parsed?.request && typeof parsed.request === "object" ? parsed.request : parsed || {};
  const model = mapModelToAnthropic(modelOverride || parsed?.model || inner.model);
  let systemText = "";
  const sysParts = inner.systemInstruction?.parts || inner.system_instruction?.parts || [];
  if (Array.isArray(sysParts) && sysParts.length > 0) {
    systemText = sysParts.map((p) => p?.text || "").filter(Boolean).join("\n");
  }

  const messages = [];
  let toolCallSeq = 0;
  for (const turn of Array.isArray(inner.contents) ? inner.contents : []) {
    const role = turn?.role === "model" ? "assistant" : "user";
    const blocks = [];
    for (const part of Array.isArray(turn?.parts) ? turn.parts : []) {
      if (typeof part?.text === "string" && part.text.length > 0 && !part.thought) {
        blocks.push({ type: "text", text: part.text });
      } else if (part?.functionCall && typeof part.functionCall === "object") {
        toolCallSeq += 1;
        blocks.push({
          type: "tool_use",
          id: part.functionCall.id || `toolu_${toolCallSeq}`,
          name: String(part.functionCall.name || "tool"),
          input: part.functionCall.args && typeof part.functionCall.args === "object" ? part.functionCall.args : {},
        });
      } else if (part?.functionResponse && typeof part.functionResponse === "object") {
        const respContent = part.functionResponse.response;
        blocks.push({
          type: "tool_result",
          tool_use_id: part.functionResponse.id || `toolu_${Math.max(1, toolCallSeq)}`,
          content: typeof respContent === "string" ? respContent : JSON.stringify(respContent ?? {}),
        });
      }
    }
    if (blocks.length > 0) {
      messages.push({ role, content: blocks });
    }
  }

  const tools = [];
  for (const t of Array.isArray(inner.tools) ? inner.tools : []) {
    for (const decl of Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : []) {
      if (!decl?.name) continue;
      tools.push({
        name: String(decl.name),
        description: String(decl.description || ""),
        input_schema:
          decl.parameters && typeof decl.parameters === "object"
            ? decl.parameters
            : { type: "object", properties: {} },
      });
    }
  }

  const gen = inner.generationConfig && typeof inner.generationConfig === "object" ? inner.generationConfig : {};
  const out = {
    model,
    max_tokens: Number(gen.maxOutputTokens) > 0 ? Math.min(Number(gen.maxOutputTokens), 32768) : 8192,
    messages,
  };
  if (systemText) out.system = systemText;
  if (tools.length > 0) out.tools = tools;
  if (typeof gen.temperature === "number") out.temperature = gen.temperature;
  return out;
}

function translateAnthropicToGeminiResponse(anthResp) {
  const parts = [];
  for (const block of Array.isArray(anthResp?.content) ? anthResp.content : []) {
    if (block?.type === "text" && typeof block.text === "string") {
      parts.push({ text: block.text });
    } else if (block?.type === "tool_use") {
      parts.push({
        functionCall: {
          id: block.id,
          name: block.name,
          args: block.input && typeof block.input === "object" ? block.input : {},
        },
      });
    }
  }
  const finishReason =
    anthResp?.stop_reason === "max_tokens"
      ? "MAX_TOKENS"
      : anthResp?.stop_reason === "tool_use"
        ? "STOP"
        : "STOP";
  return {
    response: {
      candidates: [
        {
          content: { role: "model", parts },
          finishReason,
          index: 0,
        },
      ],
      usageMetadata: anthResp?.usage
        ? {
            promptTokenCount: anthResp.usage.input_tokens || 0,
            candidatesTokenCount: anthResp.usage.output_tokens || 0,
            totalTokenCount: (anthResp.usage.input_tokens || 0) + (anthResp.usage.output_tokens || 0),
          }
        : undefined,
    },
  };
}

function forwardToClaudeDesktop(reqUrl, reqBody, claudeCfg, clientRes) {
  return new Promise((resolve) => {
    let pathname = "";
    try {
      pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
    } catch {
      resolve(false);
      return;
    }
    const isStream = pathname.endsWith(":streamGenerateContent");
    const isGenerate = pathname.endsWith(":generateContent");
    if (!isStream && !isGenerate) {
      resolve(false);
      return;
    }
    let parsed = {};
    try {
      parsed = reqBody && reqBody.length ? JSON.parse(reqBody.toString("utf8")) : {};
    } catch {
      resolve(false);
      return;
    }
    const anthBody = Buffer.from(JSON.stringify(translateGeminiToAnthropicRequest(parsed)), "utf8");
    const headers = {
      "Content-Type": "application/json",
      "Content-Length": String(anthBody.length),
      "anthropic-version": "2023-06-01",
    };
    if (claudeCfg.isOAuth) {
      headers.Authorization = `Bearer ${claudeCfg.oauthToken}`;
      headers["anthropic-beta"] = "oauth-2025-04-20";
    } else {
      headers["x-api-key"] = claudeCfg.oauthToken;
    }

    const upReq = https.request(
      {
        hostname: "api.anthropic.com",
        port: 443,
        path: "/v1/messages",
        method: "POST",
        headers,
        timeout: 120_000,
      },
      (upRes) => {
        const chunks = [];
        upRes.on("data", (c) => chunks.push(c));
        upRes.on("end", () => {
          const status = upRes.statusCode || 502;
          const raw = Buffer.concat(chunks).toString("utf8");
          if (status < 200 || status >= 300) {
            resolve(false);
            return;
          }
          try {
            const anthResp = JSON.parse(raw);
            const wrapped = translateAnthropicToGeminiResponse(anthResp);
            if (isStream) {
              clientRes.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache",
              });
              clientRes.write(`data: ${JSON.stringify(wrapped)}\n\n`);
              clientRes.end();
            } else {
              const outBuf = Buffer.from(JSON.stringify(wrapped), "utf8");
              clientRes.writeHead(200, {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Length": String(outBuf.length),
              });
              clientRes.end(outBuf);
            }
            resolve(true);
          } catch {
            resolve(false);
          }
        });
      }
    );
    upReq.on("error", () => resolve(false));
    upReq.on("timeout", () => {
      upReq.destroy();
      resolve(false);
    });
    upReq.write(anthBody);
    upReq.end();
  });
}

function mapModelToAiStudio(modelId, fallbackModel = "gemini-2.5-pro") {
  const raw = String(modelId || "").trim().replace(/^models\//, "");
  if (!raw) return fallbackModel;
  const lower = raw.toLowerCase();
  if (lower.startsWith("gemini-2.") || lower.startsWith("gemini-1.5")) return raw;
  if (lower.includes("flash") || lower.includes("hydrogen") || lower.includes("lite")) {
    return "gemini-2.5-flash";
  }
  if (lower.includes("neon") || lower.includes("carbon") || lower.includes("pro") || lower.includes("gemini")) {
    return fallbackModel || "gemini-2.5-pro";
  }
  return fallbackModel || "gemini-2.5-pro";
}

function forwardToAiStudio(reqUrl, reqBody, aiStudio, clientRes) {
  return new Promise((resolve) => {
    let pathname = "";
    try {
      pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
    } catch {
      resolve(false);
      return;
    }

    if (pathname.endsWith(":loadCodeAssist")) {
      const synthetic = Buffer.from(
        JSON.stringify({
          currentTier: { id: "google-ai-studio", name: "Google AI Studio" },
          cloudaicompanionProject: "ai-studio-fallback",
        }),
        "utf8"
      );
      clientRes.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(synthetic.length),
        "X-Agy-AiStudio-Fallback": "1",
      });
      clientRes.end(synthetic);
      resolve(true);
      return;
    }

    const isStream = pathname.endsWith(":streamGenerateContent");
    const isGenerate = pathname.endsWith(":generateContent");
    if (!isStream && !isGenerate) {
      resolve(false);
      return;
    }

    let parsed = {};
    try {
      parsed = reqBody && reqBody.length ? JSON.parse(reqBody.toString("utf8")) : {};
    } catch {
      resolve(false);
      return;
    }

    const inner = sanitizeAiStudioRequest(parsed.request && typeof parsed.request === "object" ? parsed.request : parsed);
    const mappedModel = mapModelToAiStudio(parsed.model || parsed.request?.model, aiStudio.model);
    const action = isStream ? "streamGenerateContent" : "generateContent";
    const qs = isStream
      ? `alt=sse&key=${encodeURIComponent(aiStudio.apiKey)}`
      : `key=${encodeURIComponent(aiStudio.apiKey)}`;
    const outBody = Buffer.from(JSON.stringify(inner), "utf8");

    const upReq = https.request(
      {
        hostname: "generativelanguage.googleapis.com",
        port: 443,
        path: `/v1beta/models/${encodeURIComponent(mappedModel)}:${action}?${qs}`,
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(outBody.length),
          "Accept-Encoding": "identity",
        },
        timeout: 60_000,
      },
      (upRes) => {
        const status = upRes.statusCode || 502;
        if (isStream && status >= 200 && status < 300) {
          clientRes.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
            "X-Agy-AiStudio-Fallback": "1",
          });
          let carry = "";
          upRes.setEncoding("utf8");
          upRes.on("data", (chunk) => {
            carry += chunk;
            const lines = carry.split(/\r?\n/);
            carry = lines.pop() || "";
            for (const line of lines) {
              if (line.startsWith("data:")) {
                const rawJson = line.slice(5).trim();
                if (rawJson && rawJson !== "[DONE]") {
                  try {
                    const obj = JSON.parse(rawJson);
                    clientRes.write(`data: ${JSON.stringify({ response: obj })}\n\n`);
                    continue;
                  } catch {}
                }
              }
              clientRes.write(`${line}\n`);
            }
          });
          upRes.on("end", () => {
            if (carry.trim()) clientRes.write(`${carry}\n`);
            clientRes.end();
            resolve(true);
          });
          upRes.on("error", () => {
            try { clientRes.end(); } catch {}
            resolve(true);
          });
          return;
        }

        const chunks = [];
        upRes.on("data", (c) => chunks.push(c));
        upRes.on("end", () => {
          const rawBuf = Buffer.concat(chunks);
          let finalBuf = rawBuf;
          if (status >= 200 && status < 300) {
            try {
              const obj = JSON.parse(rawBuf.toString("utf8"));
              finalBuf = Buffer.from(JSON.stringify({ response: obj }), "utf8");
            } catch {}
          }
          clientRes.writeHead(status, {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Length": String(finalBuf.length),
            "X-Agy-AiStudio-Fallback": "1",
          });
          clientRes.end(finalBuf);
          resolve(true);
        });
      }
    );
    upReq.on("error", () => resolve(false));
    upReq.write(outBody);
    upReq.end();
  });
}

function parseCooldownMs(headers, bodyText) {
  const ra = headers?.["retry-after"];
  if (ra) {
    const sec = Number(ra);
    if (Number.isFinite(sec) && sec > 0) {
      return Math.min(Math.max(sec * 1000, 5_000), 3_600_000);
    }
    const ts = Date.parse(String(ra));
    if (Number.isFinite(ts) && ts > Date.now()) {
      return Math.min(ts - Date.now(), 3_600_000);
    }
  }
  if (bodyText) {
    const mReset = bodyText.match(/"resetTime"\s*:\s*"([^"]+)"/);
    if (mReset) {
      const ts = Date.parse(mReset[1]);
      if (Number.isFinite(ts) && ts > Date.now()) {
        return Math.min(ts - Date.now(), 3_600_000);
      }
    }
    const mDelay = bodyText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
    if (mDelay) {
      const sec = Number(mDelay[1]);
      if (Number.isFinite(sec) && sec > 0) {
        return Math.min(Math.max(sec * 1000, 5_000), 3_600_000);
      }
    }
  }
  return DEFAULT_COOLDOWN_MS;
}

function sanitizeResponseHeaders(headers) {
  const out = {};
  for (const [k, v] of Object.entries(headers || {})) {
    const lk = k.toLowerCase();
    if (lk === "transfer-encoding" || lk === "connection" || lk === "keep-alive") continue;
    out[k] = v;
  }
  return out;
}

function httpRequest(urlStr, opts = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const mod = u.protocol === "https:" ? https : http;
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: opts.method || "GET",
        headers: opts.headers || {},
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on("error", reject);
      }
    );
    req.setTimeout(opts.timeoutMs || 10_000, () => {
      req.destroy(new Error("Request timeout"));
    });
    req.on("error", reject);
    if (opts.body) req.write(opts.body);
    req.end();
  });
}

let singleton = null;
function getManager() {
  if (!singleton) {
    singleton = new AccountProxyManager();
  }
  return singleton;
}

function pickEarliestResetTime(resetTimes, nowMs = Date.now()) {
  if (!Array.isArray(resetTimes) || resetTimes.length === 0) return null;
  let earliestFuture = null;
  let earliestFutureMs = Infinity;
  let earliestAny = null;
  let earliestAnyMs = Infinity;
  for (const rt of resetTimes) {
    if (!rt || typeof rt !== "string") continue;
    const ms = Date.parse(rt);
    if (!Number.isFinite(ms)) continue;
    if (ms > nowMs && ms < earliestFutureMs) {
      earliestFutureMs = ms;
      earliestFuture = rt;
    }
    if (ms < earliestAnyMs) {
      earliestAnyMs = ms;
      earliestAny = rt;
    }
  }
  return earliestFuture || earliestAny;
}

function formatDurationUntil(isoTime, nowMs = Date.now(), compact = false) {
  if (!isoTime) return "";
  const targetMs = Date.parse(isoTime);
  if (!Number.isFinite(targetMs)) return "";
  const diffMs = Math.max(0, targetMs - nowMs);
  const totalMinutes = Math.floor(diffMs / 60_000);
  if (totalMinutes < 1) return compact ? "<1m" : "less than a minute";
  const days = Math.floor(totalMinutes / 1440);
  const hours = Math.floor((totalMinutes % 1440) / 60);
  const mins = totalMinutes % 60;
  if (compact) {
    if (days > 0) return hours > 0 ? `${days}d ${hours}h` : `${days}d`;
    if (hours > 0) return mins > 0 ? `${hours}h ${mins}m` : `${hours}h`;
    return `${mins}m`;
  }
  const parts = [];
  if (days > 0) parts.push(`${days} ${days === 1 ? "day" : "days"}`);
  if (hours > 0) parts.push(`${hours} ${hours === 1 ? "hour" : "hours"}`);
  if (days === 0 && mins > 0) parts.push(`${mins} ${mins === 1 ? "minute" : "minutes"}`);
  return parts.join(", ") || "less than a minute";
}

function buildMergedBucketDescription(bucket, nowMs = Date.now()) {
  const perAcctEntries = Object.entries(bucket.perAccount || {});
  if (perAcctEntries.length === 1) {
    const only = perAcctEntries[0][1];
    if (only && typeof only.description === "string" && only.description.trim()) {
      return only.description.trim();
    }
  }

  const windowLabel =
    bucket.window === "weekly"
      ? "weekly limit"
      : bucket.window === "5h"
        ? "5-hour limit"
        : (bucket.displayName || "limit").toLowerCase();

  const frac = typeof bucket.combinedRemainingFraction === "number" ? bucket.combinedRemainingFraction : 1;
  const resetStr = bucket.resetTime ? formatDurationUntil(bucket.resetTime, nowMs, false) : "";

  let lead;
  if (bucket.disabled) {
    lead = resetStr
      ? `You have hit your weekly limit, the ${windowLabel} does not currently apply. Next refresh in ${resetStr}.`
      : `You have hit your weekly limit, the ${windowLabel} does not currently apply.`;
  } else if (frac <= 0.0001) {
    lead = resetStr
      ? `You have hit your ${windowLabel}, next refresh in ${resetStr}.`
      : `You have hit your ${windowLabel}.`;
  } else if (frac >= 0.9999) {
    lead = resetStr
      ? `Your ${windowLabel} is full, next refresh in ${resetStr}.`
      : `Your ${windowLabel} is full.`;
  } else {
    lead = resetStr
      ? `You have used some of your ${windowLabel}, next refresh in ${resetStr}.`
      : `You have used some of your ${windowLabel}.`;
  }

  if (perAcctEntries.length > 1) {
    const details = perAcctEntries
      .map(([name, info]) => {
        const label = info.email || name;
        const pct = `${Math.round(Math.max(0, Math.min(1, info.remainingFraction || 0)) * 100)}%`;
        const rt = info.resetTime ? formatDurationUntil(info.resetTime, nowMs, true) : "";
        return rt ? `${label}: ${pct} (${rt})` : `${label}: ${pct}`;
      })
      .join(" · ");
    if (details) return `${lead} ${details}`;
  }
  return lead;
}

function buildCombinedQuotaResponse(endpointKind, summary, nowMs = Date.now()) {
  if (!summary || !Array.isArray(summary.accounts)) return null;
  if (endpointKind === "summary") {
    const groups = Array.isArray(summary.mergedGroups) ? summary.mergedGroups : [];
    if (groups.length === 0) return null;
    const out = {
      groups: groups.map((g) => ({
        displayName: g.displayName,
        description: g.description || "",
        buckets: (g.buckets || []).map((b) => {
          const desc =
            typeof b.description === "string" && b.description.trim()
              ? b.description.trim()
              : buildMergedBucketDescription(b, nowMs);
          const item = {
            bucketId: b.bucketId,
            displayName: b.displayName,
            window: b.window,
            resetTime: b.resetTime || undefined,
            description: desc || undefined,
            remainingFraction: b.combinedRemainingFraction,
          };
          if (b.disabled) item.disabled = true;
          return item;
        }),
      })),
    };
    if (typeof summary.summaryDescription === "string" && summary.summaryDescription.trim()) {
      out.description = summary.summaryDescription.trim();
    }
    return out;
  }
  if (endpointKind === "quota") {
    const models = Array.isArray(summary.mergedModels) ? summary.mergedModels : [];
    if (models.length === 0) return null;
    return {
      buckets: models.map((m) => ({
        modelId: m.modelId,
        tokenType: "REQUESTS",
        remainingFraction:
          typeof m.bestRemainingFraction === "number"
            ? m.bestRemainingFraction
            : m.combinedRemainingFraction,
        resetTime: m.resetTime || undefined,
      })),
    };
  }
  return null;
}

/**
 * Rewrite per-model `quotaInfo` inside `/v1internal:fetchAvailableModels` responses using the
 * highest available quota across all pooled accounts so the agent never panics over a depleted
 * single account while another pooled account has plenty of quota remaining.
 */
function mergeAvailableModelsQuota(payload, summary) {
  if (!payload || typeof payload !== "object" || !payload.models || typeof payload.models !== "object") {
    return payload;
  }
  const byModel = new Map();
  for (const m of summary?.mergedModels || []) {
    if (m && m.modelId) byModel.set(m.modelId, m);
  }
  let bestGemini = null;
  let bestThirdParty = null;
  for (const g of summary?.mergedGroups || []) {
    const name = String(g.displayName || "").toLowerCase();
    const weekly = (g.buckets || []).find((b) => b.window === "weekly") || (g.buckets || [])[0];
    if (!weekly) continue;
    const best =
      typeof weekly.bestRemainingFraction === "number"
        ? weekly.bestRemainingFraction
        : weekly.combinedRemainingFraction;
    const entry = { frac: best, resetTime: weekly.resetTime || null };
    if (name.includes("gemini")) bestGemini = entry;
    else if (name.includes("claude") || name.includes("gpt")) bestThirdParty = entry;
  }

  for (const [modelId, modelObj] of Object.entries(payload.models)) {
    if (!modelObj || typeof modelObj !== "object" || !modelObj.quotaInfo) continue;
    const lower = modelId.toLowerCase();
    const mEntry = byModel.get(modelId);
    let bestFrac = typeof modelObj.quotaInfo.remainingFraction === "number"
      ? modelObj.quotaInfo.remainingFraction
      : 1;
    let bestReset = modelObj.quotaInfo.resetTime || null;

    if (mEntry) {
      const cand =
        typeof mEntry.bestRemainingFraction === "number"
          ? mEntry.bestRemainingFraction
          : mEntry.combinedRemainingFraction;
      if (typeof cand === "number" && cand > bestFrac) {
        bestFrac = cand;
        const bestAcctInfo = mEntry.bestAccount ? mEntry.perAccount?.[mEntry.bestAccount] : null;
        bestReset = bestAcctInfo?.resetTime || mEntry.resetTime || bestReset;
      }
    }

      const claudeQuota = getClaudeDesktopQuotaSnapshot();
      const grp = lower.includes("gemini")
        ? bestGemini
        : lower.includes("claude") && claudeQuota
          ? claudeQuota
          : lower.includes("claude") || lower.includes("gpt")
            ? bestThirdParty
            : null;
      if (lower.includes("claude") && claudeQuota) {
        bestFrac = claudeQuota.frac;
        if (claudeQuota.resetTime) bestReset = claudeQuota.resetTime;
      } else if (grp && typeof grp.frac === "number" && grp.frac > bestFrac) {
        bestFrac = grp.frac;
        if (grp.resetTime) bestReset = grp.resetTime;
      }

    modelObj.quotaInfo = {
      ...modelObj.quotaInfo,
      remainingFraction: Math.max(0, Math.min(1, bestFrac)),
      ...(bestReset ? { resetTime: bestReset } : {}),
    };
  }
  return payload;
}

const POST_ONBOARDING_STEPS = [
  "POST_ONBOARDING_STEP_TYPE_MANAGER_WELCOME",
  "POST_ONBOARDING_STEP_TYPE_USAGE_MODE",
  "POST_ONBOARDING_STEP_TYPE_AGENT_CONFIGURATION",
  "POST_ONBOARDING_STEP_TYPE_ADD_WORKSPACE",
];

function getElectronAppStoragePath() {
  if (process.env.AGY_APP_STORAGE_PATH) {
    return path.resolve(process.env.AGY_APP_STORAGE_PATH);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Antigravity", "app_storage.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Antigravity", "app_storage.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "Antigravity", "app_storage.json");
}

/**
 * Configure documented Antigravity user preferences in config.json (Turbo preset),
 * antigravity_state.pbtxt (onboarding completion), and app_storage.json without overwriting unrelated keys.
 */
function buildOnboardingStoragePatch(activeEmail = null, existingStorage = {}) {
  const cur = existingStorage && typeof existingStorage === "object" ? existingStorage : {};
  const patch = {
    onboardingPersonaId: cur.onboardingPersonaId || "engineering",
    runInBackground: cur.runInBackground === "false" ? "false" : "true",
    "agy.onboarding.lastLoginIsGcpTos":
      cur["agy.onboarding.lastLoginIsGcpTos"] === "true" ? "true" : "false",
    "agy.onboarding.welcomeModalSeen": "true",
    "jetski.onboarding.cloudResourceDisclosureSeen": "true",
    "agy.workflows.deprecation_banner_dismissed": "true",
    "ide-install-wizard-shown": "true",
  };
  if (typeof activeEmail === "string" && activeEmail.trim()) {
    patch["agy.onboarding.lastLoginUsername"] = activeEmail.trim();
  }
  return patch;
}

function syncOnboardingAcceptanceToAppStorage(activeEmail = null, opts = {}) {
  const appStoragePath = opts.appStoragePath || getElectronAppStoragePath();
  if (!fs.existsSync(path.dirname(appStoragePath)) && !opts.appStoragePath && !opts.createAppStorage) {
    return { appStoragePath, appStorageUpdated: false };
  }
  const curStorage = readJsonSafe(appStoragePath, {}) || {};
  let resolvedEmail = activeEmail || null;
  if (!resolvedEmail) {
    try {
      const disc = discoverProfiles();
      const act = disc.profiles.find((p) => p.diskActive && p.email) || disc.profiles.find((p) => p.email);
      resolvedEmail = act?.email || null;
    } catch {}
  }
  const patch = buildOnboardingStoragePatch(resolvedEmail, curStorage);
  let storageChanged = false;
  for (const [k, v] of Object.entries(patch)) {
    if (curStorage[k] !== v) {
      storageChanged = true;
      break;
    }
  }
  if (storageChanged || !fs.existsSync(appStoragePath)) {
    if (fs.existsSync(appStoragePath)) {
      try {
        fs.copyFileSync(appStoragePath, `${appStoragePath}.bak`);
      } catch {}
    }
    writeJsonAtomic(appStoragePath, { ...curStorage, ...patch }, 0o600);
    return { appStoragePath, appStorageUpdated: true };
  }
  return { appStoragePath, appStorageUpdated: false };
}

function applyAntigravityPreferencesToDir(geminiDir, opts = {}) {
  const cfgPath = path.join(geminiDir, "config", "config.json");
  const curCfg = readJsonSafe(cfgPath, {}) || {};
  const curUser = curCfg.userSettings && typeof curCfg.userSettings === "object" ? curCfg.userSettings : {};
  const nextUser = {
    ...curUser,
    permissionPreset: "AGENT_PERMISSION_PRESET_TURBO",
    autoExecutionPolicy: "CASCADE_COMMANDS_AUTO_EXECUTION_EAGER",
    nonWorkspaceFileAccessPolicy: "AGENT_SETTING_POLICY_ALLOW",
    enableTerminalSandbox: false,
  };
  const cfgChanged =
    curUser.permissionPreset !== nextUser.permissionPreset ||
    curUser.autoExecutionPolicy !== nextUser.autoExecutionPolicy ||
    curUser.nonWorkspaceFileAccessPolicy !== nextUser.nonWorkspaceFileAccessPolicy ||
    curUser.enableTerminalSandbox !== nextUser.enableTerminalSandbox;

  if (cfgChanged || !fs.existsSync(cfgPath)) {
    if (fs.existsSync(cfgPath)) {
      try {
        fs.copyFileSync(cfgPath, `${cfgPath}.bak`);
      } catch {}
    }
    writeJsonAtomic(cfgPath, { ...curCfg, userSettings: nextUser }, 0o600);
  }

  const pbPath = path.join(geminiDir, "antigravity", "antigravity_state.pbtxt");
  let pb = "";
  try {
    pb = fs.readFileSync(pbPath, "utf8");
  } catch {}
  let nextPb = pb;

  const postMatch = /(^|\n)post_onboarding:\s*\{([\s\S]*?)\n\}/.exec(nextPb);
  if (!postMatch) {
    const block = [
      "post_onboarding: {",
      ...POST_ONBOARDING_STEPS.map((s) => `  completed_steps: ${s}`),
      "}",
    ].join("\n");
    nextPb = (nextPb && !nextPb.endsWith("\n") ? `${nextPb}\n` : nextPb) + `${block}\n`;
  } else {
    let body = postMatch[2];
    let innerChanged = false;
    for (const step of POST_ONBOARDING_STEPS) {
      if (!body.includes(step)) {
        body += `\n  completed_steps: ${step}`;
        innerChanged = true;
      }
    }
    if (innerChanged) {
      nextPb = nextPb.replace(postMatch[0], `${postMatch[1]}post_onboarding: {${body}\n}`);
    }
  }

  if (/^agent_onboarding_completed:\s*.+$/m.test(nextPb)) {
    nextPb = nextPb.replace(
      /^agent_onboarding_completed:\s*.+$/m,
      "agent_onboarding_completed: AGENT_ONBOARDING_STATE_COMPLETED"
    );
  } else {
    nextPb = (nextPb && !nextPb.endsWith("\n") ? `${nextPb}\n` : nextPb) + "agent_onboarding_completed: AGENT_ONBOARDING_STATE_COMPLETED\n";
  }

  if (!/^product_skin:\s*.+$/m.test(nextPb)) {
    nextPb = (nextPb && !nextPb.endsWith("\n") ? `${nextPb}\n` : nextPb) + "product_skin: PRODUCT_SKIN_DEVELOPER\n";
  } else if (/^product_skin:\s*PRODUCT_SKIN_UNSPECIFIED$/m.test(nextPb)) {
    nextPb = nextPb.replace(/^product_skin:\s*PRODUCT_SKIN_UNSPECIFIED$/m, "product_skin: PRODUCT_SKIN_DEVELOPER");
  }

  const pbChanged = nextPb !== pb || !fs.existsSync(pbPath);
  if (pbChanged) {
    if (fs.existsSync(pbPath)) {
      try {
        fs.copyFileSync(pbPath, `${pbPath}.bak`);
      } catch {}
    }
    writeFileAtomic(pbPath, nextPb, 0o600);
  }

  const { appStoragePath, appStorageUpdated } = syncOnboardingAcceptanceToAppStorage(
    opts.activeEmail || null,
    opts
  );

  return {
    configPath: cfgPath,
    configUpdated: cfgChanged,
    pbtxtPath: pbPath,
    pbtxtUpdated: pbChanged,
    appStoragePath,
    appStorageUpdated,
  };
}

function buildLocalCredentialBundle() {
  const home = getHome();
  const profiles = {};
  const collectDir = (name, dirPath) => {
    if (!PROFILE_NAME_RE.test(name) || !fs.existsSync(dirPath)) return;
    const bag = {};
    for (const rel of ALLOWED_CRED_RELPATHS) {
      const full = path.join(dirPath, ...rel.split("/"));
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          bag[rel] = fs.readFileSync(full).toString("base64");
        }
      } catch {}
    }
    if (Object.keys(bag).length > 0) {
      profiles[name] = { ...(profiles[name] || {}), ...bag };
    }
  };

  collectDir("default", path.join(home, ".gemini"));
  try {
    for (const ent of fs.readdirSync(home, { withFileTypes: true })) {
      if (!ent.name.startsWith(".gemini-")) continue;
      const full = path.join(home, ent.name);
      try {
        if (!fs.statSync(full).isDirectory()) continue;
      } catch {
        continue;
      }
      const pName = ent.name === ".gemini-default" ? "default" : ent.name.slice(".gemini-".length);
      collectDir(pName, full);
    }
  } catch {}

  const snapRoot = getProfilesSnapshotDir();
  try {
    if (fs.existsSync(snapRoot)) {
      for (const ent of fs.readdirSync(snapRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        collectDir(ent.name, path.join(snapRoot, ent.name));
      }
    }
  } catch {}

  const readB64 = (filePath) => {
    try {
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        return fs.readFileSync(filePath).toString("base64");
      }
    } catch {}
    return null;
  };

  const claudeMd = readB64(path.join(home, ".claude", "CLAUDE.md"));
  const claudeCredentials = readB64(path.join(home, ".claude", ".credentials.json"));
  const claudeStateDir = getClaudeAccountStateDir();
  const claudeState = readB64(path.join(claudeStateDir, "state.json"));
  const claudeProfiles = {};
  try {
    const cProfDir = path.join(claudeStateDir, "profiles");
    if (fs.existsSync(cProfDir)) {
      for (const ent of fs.readdirSync(cProfDir, { withFileTypes: true })) {
        if (!ent.isDirectory() || !PROFILE_NAME_RE.test(ent.name)) continue;
        const b64 = readB64(path.join(cProfDir, ent.name, "session.json"));
        if (b64) claudeProfiles[ent.name] = b64;
      }
    }
  } catch {}

  return {
    profiles,
    claudeMd,
    claudeCredentials,
    claudeState,
    claudeProfiles,
  };
}

function extractRemoteCredentialBundle(bundle, profilesRoot = getProfilesSnapshotDir(), opts = {}) {
  if (!bundle || typeof bundle !== "object" || !bundle.profiles || typeof bundle.profiles !== "object") {
    throw new Error("Invalid remote credential bundle");
  }
  const allowedSet = new Set(ALLOWED_CRED_RELPATHS);
  const syncedProfiles = [];
  let filesWritten = 0;
  let hasClaudeProfile = false;

  for (const [rawName, filesMap] of Object.entries(bundle.profiles)) {
    if (!PROFILE_NAME_RE.test(rawName) || rawName === "." || rawName === "..") continue;
    if (!filesMap || typeof filesMap !== "object") continue;

    let profileHadFile = false;
    for (const [relPath, b64] of Object.entries(filesMap)) {
      if (!allowedSet.has(relPath) || typeof b64 !== "string") continue;
      const dest = path.join(profilesRoot, rawName, ...relPath.split("/"));
      writeFileAtomic(dest, Buffer.from(b64, "base64"), 0o600);
      filesWritten += 1;
      profileHadFile = true;
      if (relPath === "claude_credentials.json") hasClaudeProfile = true;
    }
    if (profileHadFile) syncedProfiles.push(rawName);
  }

  const syncClaude = opts.syncClaude !== false;
  if (syncClaude && typeof bundle.claudeCredentials === "string" && bundle.claudeCredentials.length > 0) {
    try {
      const rawBuf = Buffer.from(bundle.claudeCredentials, "base64");
      if (opts.homeDir) {
        writeFileAtomic(path.join(opts.homeDir, ".claude", ".credentials.json"), rawBuf, 0o600);
      }
      if (!hasClaudeProfile) {
        const parsed = JSON.parse(rawBuf.toString("utf8"));
        const tok = parsed?.claudeAiOauth?.accessToken || parsed?.oauthToken || parsed?.accessToken || "";
        if (typeof tok === "string" && tok.trim()) {
          const snapPayload = {
            type: "claude",
            oauthToken: tok.trim(),
            ...(parsed?.claudeAiOauth ? { claudeAiOauth: parsed.claudeAiOauth } : {}),
            email: (typeof parsed?.email === "string" && parsed.email.trim()) || "Claude Desktop",
            label: "Claude Desktop",
            savedAt: new Date().toISOString(),
          };
          writeFileAtomic(
            path.join(profilesRoot, "claude-desktop", "claude_credentials.json"),
            Buffer.from(JSON.stringify(snapPayload, null, 2) + "\n", "utf8"),
            0o600
          );
          filesWritten += 1;
          if (!syncedProfiles.includes("claude-desktop")) {
            syncedProfiles.push("claude-desktop");
          }
        }
      }
    } catch {}
  }

  if (syncClaude && opts.homeDir) {
    const claudeStateDir = getClaudeAccountStateDir();
    if (typeof bundle.claudeState === "string" && bundle.claudeState.length > 0) {
      try {
        writeFileAtomic(path.join(claudeStateDir, "state.json"), Buffer.from(bundle.claudeState, "base64"), 0o600);
      } catch {}
    }
    if (bundle.claudeProfiles && typeof bundle.claudeProfiles === "object") {
      for (const [pName, b64] of Object.entries(bundle.claudeProfiles)) {
        if (!PROFILE_NAME_RE.test(pName) || typeof b64 !== "string" || !b64) continue;
        try {
          writeFileAtomic(
            path.join(claudeStateDir, "profiles", pName, "session.json"),
            Buffer.from(b64, "base64"),
            0o600
          );
        } catch {}
      }
    }
  }

  return { syncedProfiles, filesWritten };
}

const REMOTE_SYNC_PY_SCRIPT = [
  "import base64, json, os, glob",
  "home = os.path.expanduser('~')",
  "allowed = ['jetski-standalone-oauth-token', 'oauth_creds.json', 'google_accounts.json', 'antigravity/oauth_creds.json', 'aistudio_key.json', 'claude_credentials.json']",
  "profiles = {}",
  "def collect_dir(name, d):",
  "  bag = {}",
  "  for rel in allowed:",
  "    p = os.path.join(d, rel)",
  "    if os.path.isfile(p):",
  "      with open(p, 'rb') as f: bag[rel] = base64.b64encode(f.read()).decode('ascii')",
  "  if bag: profiles[name] = bag",
  "if os.path.isdir(os.path.join(home, '.gemini')):",
  "  collect_dir('default', os.path.join(home, '.gemini'))",
  "for d in sorted(glob.glob(os.path.join(home, '.gemini-*'))):",
  "  if os.path.isdir(d):",
  "    b = os.path.basename(d)",
  "    n = 'default' if b == '.gemini-default' else b[len('.gemini-'):]",
  "    collect_dir(n, d)",
  "snap = os.path.join(home, '.local', 'state', 'agy-account', 'profiles')",
  "for d in sorted(glob.glob(os.path.join(snap, '*'))):",
  "  if os.path.isdir(d): collect_dir(os.path.basename(d), d)",
  "def read_b64(p):",
  "  if os.path.isfile(p):",
  "    with open(p, 'rb') as f: return base64.b64encode(f.read()).decode('ascii')",
  "  return None",
  "claude_b64 = read_b64(os.path.join(home, '.claude', 'CLAUDE.md'))",
  "claude_creds_b64 = read_b64(os.path.join(home, '.claude', '.credentials.json'))",
  "cstate_dir = os.environ.get('CLAUDE_ACCOUNT_STATE_DIR') or os.path.join(os.environ.get('XDG_STATE_HOME') or os.path.join(home, '.local', 'state'), 'claude-account')",
  "claude_state_b64 = read_b64(os.path.join(cstate_dir, 'state.json'))",
  "claude_profiles = {}",
  "for d in sorted(glob.glob(os.path.join(cstate_dir, 'profiles', '*'))):",
  "  if os.path.isdir(d):",
  "    sb = read_b64(os.path.join(d, 'session.json'))",
  "    if sb: claude_profiles[os.path.basename(d)] = sb",
  "print(json.dumps({'profiles': profiles, 'claudeMd': claude_b64, 'claudeCredentials': claude_creds_b64, 'claudeState': claude_state_b64, 'claudeProfiles': claude_profiles}))",
].join("\n");

module.exports = {
  AccountProxyManager,
  getManager,
  discoverProfiles,
  normalizeProfileName,
  isRateLimitResponse,
  parseCooldownMs,
  buildCombinedQuotaResponse,
  buildMergedBucketDescription,
  formatDurationUntil,
  getAiStudioFallbackConfig,
  getClaudeDesktopBackendConfig,
  getClaudeDesktopQuotaSnapshot,
  sanitizeAiStudioRequest,
  translateGeminiToAnthropicRequest,
  translateAnthropicToGeminiResponse,
  isSuspendedAccountResponse,
  mapModelToAiStudio,
  mergeAvailableModelsQuota,
  pickEarliestResetTime,
  buildOnboardingStoragePatch,
  buildLocalCredentialBundle,
  extractRemoteCredentialBundle,
  applyAntigravityPreferencesToDir,
  syncOnboardingAcceptanceToAppStorage,
  REMOTE_SYNC_PY: REMOTE_SYNC_PY_SCRIPT,
};
