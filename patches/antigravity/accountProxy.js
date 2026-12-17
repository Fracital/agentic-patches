"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");
const { execFile, spawn, spawnSync } = require("child_process");
const { URL } = require("url");
const zlib = require("zlib");

const DEFAULT_CLOUD_CODE_UPSTREAM = "https://daily-cloudcode-pa.googleapis.com";
const DEFAULT_API_SERVER_UPSTREAM = "https://generativelanguage.googleapis.com";
const DEFAULT_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
// Outside Linux's default ephemeral range (32768-60999) so persistent SSH language_server
// processes keep a stable --cloud_code_endpoint across daemon restarts.
const DEFAULT_DAEMON_PROXY_PORT = 29413;
const PROFILE_NAME_RE = /^[A-Za-z0-9._-]+$/;
const QUOTA_CACHE_TTL_MS = 60_000;
const TOKEN_REFRESH_SKEW_MS = 120_000;
const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_INSPECT_BYTES = 16 * 1024;

const RATE_LIMIT_TEXT_RE = /RESOURCE_EXHAUSTED|MODEL_QUOTA_EXCEEDED|MODEL_RATE_LIMITED|QUOTA_EXCEEDED|RATE_LIMIT_EXCEEDED/i;

function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

const DEVBOX_HOST_ALIASES = new Set(["devbox", "wisp.baby"]);

// True when the configured remote-sync host resolves to this same machine, so
// the UI can hide "sync from devbox" instead of offering a sync to self.
function isRemoteSyncSelf(configuredHost) {
  const selfHost = String(os.hostname() || "").trim().toLowerCase();
  if (!selfHost) return false;
  const selfShort = selfHost.split(".")[0];
  const effectiveHost = String(configuredHost || "devbox").trim().toLowerCase();
  if (!effectiveHost) return false;
  const targetShort = effectiveHost.split(".")[0];
  if (selfShort === targetShort) return true;
  const selfIsDevbox = selfShort === "devbox";
  return selfIsDevbox && DEVBOX_HOST_ALIASES.has(effectiveHost);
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
  "aistudio_session.json",
  "chatgpt_session.json",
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

function jsonValuesEqual(a, b) {
  if (a === b) return true;
  if (a === null || b === null || typeof a !== typeof b) return false;
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
    return a.every((v, i) => jsonValuesEqual(v, b[i]));
  }
  if (typeof a === "object") {
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    if (ka.length !== kb.length) return false;
    return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && jsonValuesEqual(a[k], b[k]));
  }
  return false;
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
  const jetskiCandidates = [
    path.join(dirPath, "jetski-standalone-oauth-token"),
    path.join(dirPath, "jetski-standalone-oauth-token-unified"),
    path.join(dirPath, "antigravity-cli", "antigravity-oauth-token-unified"),
  ];
  const jetskiPath = jetskiCandidates.find((p) => fs.existsSync(p)) || jetskiCandidates[0];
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

  if (hasCreds && !email && !authMethod) {
    const gaPath = path.join(dirPath, "google_accounts.json");
    try {
      if (fs.existsSync(gaPath)) {
        const st = fs.statSync(gaPath);
        if (st.isFile()) {
          mtimeMs = Math.max(mtimeMs, st.mtimeMs);
          const obj = readJsonSafe(gaPath);
          if (obj && typeof obj === "object" && typeof obj.active === "string" && obj.active.trim()) {
            email = obj.active.trim();
          }
        }
      }
    } catch {}
  }

  if (!hasCreds && fs.existsSync(path.join(dirPath, "aistudio_session.json"))) {
    const aiPath = path.join(dirPath, "aistudio_session.json");
    try {
      const st = fs.statSync(aiPath);
      if (st.isFile()) {
        const obj = readJsonSafe(aiPath);
        const sapisid = extractAiStudioSapisid(obj);
        if (obj && (sapisid || (typeof obj.cookieHeader === "string" && obj.cookieHeader.trim()))) {
          hasCreds = true;
          mtimeMs = Math.max(mtimeMs, st.mtimeMs);
          authMethod = "aistudio";
          email =
            (typeof obj.email === "string" && obj.email.trim()) ||
            (typeof obj.label === "string" && obj.label.trim()) ||
            "Google AI Studio";
        }
      }
    } catch {}
  }

  if (!hasCreds && fs.existsSync(path.join(dirPath, "chatgpt_session.json"))) {
    const cgPath = path.join(dirPath, "chatgpt_session.json");
    try {
      const st = fs.statSync(cgPath);
      if (st.isFile()) {
        const obj = readJsonSafe(cgPath);
        if (
          obj &&
          ((typeof obj.accessToken === "string" && obj.accessToken.trim()) ||
            (typeof obj.cookieHeader === "string" && obj.cookieHeader.trim()))
        ) {
          hasCreds = true;
          mtimeMs = Math.max(mtimeMs, st.mtimeMs);
          authMethod = "chatgpt";
          email =
            (typeof obj.email === "string" && obj.email.trim()) ||
            (typeof obj.label === "string" && obj.label.trim()) ||
            "ChatGPT";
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
        const tok = extractTokenFromClaudeSession(obj);
        if (tok) {
          hasCreds = true;
          mtimeMs = Math.max(mtimeMs, st.mtimeMs);
          authMethod = "claude";
          email =
            (typeof obj.email === "string" && obj.email.trim()) ||
            (typeof obj.label === "string" && obj.label.trim()) ||
            (typeof obj.name === "string" && obj.name.trim()) ||
            "Claude Desktop";
        }
      }
    } catch {}
  }

  return hasCreds ? { email, authMethod, expiry, mtimeMs, dirPath } : null;
}

function normalizeProviderKey(authMethod) {
  const raw = String(authMethod || "").trim().toLowerCase();
  if (raw === "aistudio" || raw === "chatgpt" || raw === "claude" || raw === "opencode") {
    return raw;
  }
  return "antigravity";
}

function getProfileDedupeKey(profile) {
  const providerKey = normalizeProviderKey(profile?.authMethod);
  const rawEmail = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
  if (rawEmail && rawEmail.includes("@")) {
    return `${providerKey}:${rawEmail}`;
  }
  return `${providerKey}:name:${String(profile?.name || "").trim().toLowerCase()}`;
}

function scoreProfileForDedupe(profile, opts = {}) {
  const disabledSet = opts.disabledProfiles instanceof Set ? opts.disabledProfiles : null;
  const activeName = typeof opts.activeProfile === "string" ? opts.activeProfile : null;
  const inPool =
    typeof profile.inPool === "boolean"
      ? profile.inPool
      : !(disabledSet && disabledSet.has(profile.name)) && !profile.claudeExcluded;
  const isActive =
    typeof profile.active === "boolean"
      ? profile.active
      : Boolean(activeName && profile.name === activeName);

  let score = 0;
  if (inPool) score += 1000;
  if (isActive) score += 500;
  if (profile.hasCredentials) score += 200;
  if (profile.diskActive) score += 100;
  if (!profile.externalReadOnly) score += 50;
  if (profile.name === "default") score += 20;
  return score;
}

function deduplicateProfiles(profiles, opts = {}) {
  if (!Array.isArray(profiles) || profiles.length <= 1) {
    return Array.isArray(profiles) ? profiles : [];
  }
  const byKey = new Map();
  const order = [];
  for (const p of profiles) {
    if (!p || !p.name) continue;
    const key = getProfileDedupeKey(p);
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, p);
      order.push(key);
      continue;
    }
    const existingScore = scoreProfileForDedupe(existing, opts);
    const candidateScore = scoreProfileForDedupe(p, opts);
    if (
      candidateScore > existingScore ||
      (candidateScore === existingScore && (Number(p.mtimeMs) || 0) > (Number(existing.mtimeMs) || 0))
    ) {
      byKey.set(key, p);
    }
  }
  return order.map((k) => byKey.get(k)).filter(Boolean);
}

function getClaudeAccountStateDirs() {
  const dirs = [];
  const primary = getClaudeAccountStateDir();
  if (primary) dirs.push(path.resolve(primary));
  const home = getHome();
  const shareDir = path.resolve(
    process.env.XDG_DATA_HOME
      ? path.join(process.env.XDG_DATA_HOME, "claude-account")
      : path.join(home, ".local", "share", "claude-account")
  );
  if (!dirs.includes(shareDir)) dirs.push(shareDir);
  return dirs;
}

function hasValidClaudeDesktopSession(sessionObj) {
  if (!sessionObj || typeof sessionObj !== "object") return false;
  if (Array.isArray(sessionObj.cookies)) {
    const sk = sessionObj.cookies.find(
      (c) =>
        c &&
        (c.name === "sessionKey" || c.name === "sessionKeyV3") &&
        typeof c.value === "string" &&
        c.value.trim().length > 8
    );
    if (sk) return true;
  }
  if (typeof sessionObj.sessionKey === "string" && sessionObj.sessionKey.trim().length > 8) {
    return true;
  }
  const tok =
    sessionObj?.claudeAiOauth?.accessToken ||
    sessionObj?.oauth?.accessToken ||
    sessionObj?.oauthToken ||
    sessionObj?.accessToken ||
    sessionObj?.token ||
    "";
  return typeof tok === "string" && tok.trim().length > 0;
}

function discoverClaudeDesktopProfiles() {
  try {
    discoverClaudeDesktopCookiesSession();
  } catch {}
  const found = [];
  const seenTokens = new Set();
  const seenNames = new Set();
  const home = getHome();
  const desktopCfgOAuth = readClaudeDesktopConfigOAuth();

  for (const stateDir of getClaudeAccountStateDirs()) {
    const profilesDir = path.join(stateDir, "profiles");
    const state = readJsonSafe(path.join(stateDir, "state.json"), {}) || {};
    const excludedSet = new Set(Array.isArray(state.excluded) ? state.excluded : []);
    const cooldowns = state.cooldowns && typeof state.cooldowns === "object" ? state.cooldowns : {};
    const usageMap = state.usage && typeof state.usage === "object" ? state.usage : {};

    let entries = [];
    try {
      if (fs.existsSync(profilesDir)) {
        entries = fs
          .readdirSync(profilesDir, { withFileTypes: true })
          .filter((ent) => ent.isDirectory() && PROFILE_NAME_RE.test(ent.name))
          .sort((a, b) => a.name.localeCompare(b.name));
      }
    } catch {}

    for (const ent of entries) {
      const rawName = ent.name;
      // Check session.json first, fall back to jetski-standalone-oauth-token
      // (the format Claude Code's account pool uses on devbox).
      const sessPath = path.join(profilesDir, rawName, "session.json");
      const jetskiPath = path.join(profilesDir, rawName, "jetski-standalone-oauth-token");
      const activePath = fs.existsSync(sessPath) ? sessPath : fs.existsSync(jetskiPath) ? jetskiPath : null;
      if (!activePath) continue;
      const sess = readJsonSafe(activePath);
      if (!hasValidClaudeDesktopSession(sess)) continue;

      let mtimeMs = 0;
      try {
        mtimeMs = fs.statSync(activePath).mtimeMs || 0;
      } catch {}

      const poolName = rawName.startsWith("claude-") ? rawName : `claude-${rawName}`;
      if (seenNames.has(poolName)) continue;
      seenNames.add(poolName);

      const tok = extractTokenFromClaudeSession(sess);
      if (tok) {
        seenTokens.add(tok);
      }

      const email =
        (typeof sess.email === "string" && sess.email.trim()) ||
        (typeof sess.id_token_email === "string" && sess.id_token_email.trim()) ||
        (tok &&
        desktopCfgOAuth?.accessToken === tok &&
        typeof desktopCfgOAuth.email === "string" &&
        desktopCfgOAuth.email.includes("@")
          ? desktopCfgOAuth.email.trim()
          : "") ||
        (typeof sess.label === "string" && sess.label.trim()) ||
        (typeof sess.name === "string" && sess.name.trim()) ||
        rawName ||
        "Claude (devbox)";

      found.push({
        name: poolName,
        profileDir: null,
        snapshotDir: null,
        tokenSourceDir: path.join(profilesDir, rawName),
        email,
        authMethod: "claude",
        expiry: null,
        mtimeMs,
        hasCredentials: true,
        hasToken: Boolean(tok),
        diskActive: state.active === rawName,
        externalReadOnly: true,
        claudeSource: "claude-pool",
        claudeProfileName: rawName,
        claudeStateDir: stateDir,
        claudeExcluded: excludedSet.has(rawName),
        claudeCooldownUntil: Number(cooldowns[rawName] || 0) || 0,
        claudeUsage: usageMap[rawName] || null,
      });
    }
  }

  const credsPath = path.join(home, ".claude", ".credentials.json");
  if (fs.existsSync(credsPath)) {
    try {
      const st = fs.statSync(credsPath);
      if (st.isFile()) {
        const parsed = readJsonSafe(credsPath);
        const tok = extractTokenFromClaudeSession(parsed);
        if (tok) {
          const cleanTok = tok;
          const rawEmail =
            (typeof parsed?.email === "string" && parsed.email.trim()) ||
            (typeof parsed?.claudeAiOauth?.email === "string" && parsed.claudeAiOauth.email.trim()) ||
            (typeof parsed?.oauth?.email === "string" && parsed.oauth.email.trim()) ||
            (typeof parsed?.label === "string" && parsed.label.trim()) ||
            "";
          const alreadyMatchedByToken = seenTokens.has(cleanTok);
          const alreadyMatchedByEmail =
            rawEmail &&
            found.some(
              (p) => typeof p.email === "string" && p.email.trim().toLowerCase() === rawEmail.toLowerCase()
            );
          if (!alreadyMatchedByToken && !alreadyMatchedByEmail && (rawEmail || found.length === 0)) {
            seenTokens.add(cleanTok);
            const poolName = seenNames.has("claude-desktop") ? "claude-active" : "claude-desktop";
            seenNames.add(poolName);
            found.push({
              name: poolName,
              profileDir: null,
              snapshotDir: null,
              tokenSourceDir: path.dirname(credsPath),
              email: rawEmail || "Claude Desktop",
              authMethod: "claude",
              expiry: null,
              mtimeMs: st.mtimeMs || 0,
              hasCredentials: true,
              hasToken: true,
              diskActive: false,
              externalReadOnly: true,
              claudeSource: "claude-credentials",
              claudeProfileName: "default",
              claudeStateDir: getClaudeAccountStateDir(),
              claudeExcluded: false,
              claudeCooldownUntil: 0,
              claudeUsage: null,
            });
          }
        }
      }
    } catch {}
  }

  // Fallback: jack directly into plaintext oauth:tokenCacheV2 / oauth:tokenCache in ~/.config/Claude/config.json
  if (desktopCfgOAuth && desktopCfgOAuth.accessToken) {
    const cleanTok = desktopCfgOAuth.accessToken;
    const rawEmail = desktopCfgOAuth.email || "";
    const alreadyMatchedByToken = seenTokens.has(cleanTok);
    const alreadyMatchedByEmail =
      rawEmail &&
      found.some((p) => typeof p.email === "string" && p.email.trim().toLowerCase() === rawEmail.toLowerCase());
    if (!alreadyMatchedByToken && !alreadyMatchedByEmail) {
      seenTokens.add(cleanTok);
      const poolName = seenNames.has("claude-desktop-config") ? "claude-config" : "claude-desktop-config";
      seenNames.add(poolName);
      found.push({
        name: poolName,
        profileDir: null,
        snapshotDir: null,
        tokenSourceDir: getClaudeDesktopConfigDir(),
        email: rawEmail || desktopCfgOAuth.label || "Claude Desktop",
        authMethod: "claude",
        expiry: desktopCfgOAuth.expiresAt || null,
        mtimeMs: desktopCfgOAuth.mtimeMs || 0,
        hasCredentials: true,
        hasToken: true,
        diskActive: found.length === 0,
        externalReadOnly: true,
        claudeSource: "claude-desktop-config",
        claudeProfileName: "default",
        claudeStateDir: getClaudeAccountStateDir(),
        claudeExcluded: false,
        claudeCooldownUntil: 0,
        claudeUsage: null,
      });
    }
  }

  return found;
}

function discoverProfiles(opts = {}) {
  const home = getHome();
  const geminiDir = path.join(home, ".gemini");
  const defaultDir = path.join(home, ".gemini-default");
  try {
    discoverChatOnSteroidsSession();
  } catch {}
  try {
    discoverClaudeDesktopCookiesSession();
  } catch {}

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

  const rawProfiles = ordered.map((name) => {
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
      const profileEmail = (pMeta?.email || sMeta?.email || "").toLowerCase();
      const liveEmail = (liveMeta?.email || "").toLowerCase();
      if (liveMeta && (!profileEmail || !liveEmail || profileEmail === liveEmail)) {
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
      mtimeMs: best?.mtimeMs || 0,
      hasCredentials: Boolean(best),
      diskActive: name === diskActive,
    };
  });

  const existingNames = new Set(rawProfiles.map((p) => p.name));
  for (const cl of discoverClaudeDesktopProfiles()) {
    if (!existingNames.has(cl.name)) {
      rawProfiles.push(cl);
      existingNames.add(cl.name);
    }
  }

  const cosSession = discoverChatOnSteroidsSession();
  if (cosSession && !existingNames.has("chatgpt-cos")) {
    const hasAnyChatGpt = rawProfiles.some((p) => p.authMethod === "chatgpt" && p.hasCredentials);
    if (!hasAnyChatGpt) {
      rawProfiles.push({
        name: "chatgpt-cos",
        profileDir: null,
        snapshotDir: path.dirname(cosSession.filePath),
        tokenSourceDir: path.dirname(cosSession.filePath),
        email: cosSession.email || "ChatGPT (chat-on-steroids)",
        authMethod: "chatgpt",
        expiry: null,
        mtimeMs: cosSession.mtimeMs || Date.now(),
        hasCredentials: true,
        hasToken: true,
        diskActive: false,
      });
      existingNames.add("chatgpt-cos");
    }
  }

  let disabledProfiles = opts.disabledProfiles instanceof Set ? opts.disabledProfiles : null;
  let activeProfile = typeof opts.activeProfile === "string" ? opts.activeProfile : null;
  if (!disabledProfiles || activeProfile === null) {
    const savedProxy = readJsonSafe(getProxyStateFile(), {});
    if (!disabledProfiles) {
      disabledProfiles = new Set(
        Array.isArray(savedProxy?.disabledProfiles)
          ? savedProxy.disabledProfiles.filter((x) => typeof x === "string")
          : []
      );
    }
    if (activeProfile === null && typeof savedProxy?.activeProfile === "string") {
      activeProfile = savedProxy.activeProfile;
    }
  }

  const profiles = deduplicateProfiles(rawProfiles, {
    disabledProfiles,
    activeProfile: activeProfile || diskActive,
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
    const disc = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      activeProfile: this.activeProfileOverride,
    });
    const activeName = this.getActiveProfileName(disc);
    const now = Date.now();
    const claudeSnap = getClaudeDesktopQuotaSnapshot();
    const claudeResetMs = claudeSnap?.resetTime ? Date.parse(claudeSnap.resetTime) : 0;
    const chatgptSnap = getChatGptWebQuotaSnapshot();
    const mapped = disc.profiles.map((p) => {
      let cdUntil = this.getCooldownUntil(p.name);
      if (p.authMethod === "claude") {
        if (typeof p.claudeCooldownUntil === "number" && p.claudeCooldownUntil > now && p.claudeCooldownUntil > cdUntil) {
          cdUntil = p.claudeCooldownUntil;
        } else if (cdUntil <= now && claudeSnap && claudeSnap.readyCount === 0 && claudeResetMs > now) {
          cdUntil = claudeResetMs;
        }
      }
      const inPool = !this.disabledProfiles.has(p.name) && !p.claudeExcluded;
      const entry = {
        name: p.name,
        email: p.email,
        authMethod: p.authMethod,
        hasCredentials: p.hasCredentials,
        hasToken: Boolean(p.hasToken ?? p.hasCredentials),
        inPool,
        active: p.name === activeName,
        diskActive: p.diskActive,
        inCooldown: cdUntil > now,
        cooldownUntil: cdUntil > now ? new Date(cdUntil).toISOString() : null,
        cooldownRemainingSec: cdUntil > now ? Math.ceil((cdUntil - now) / 1000) : 0,
        mtimeMs: p.mtimeMs || 0,
        externalReadOnly: Boolean(p.externalReadOnly),
      };
      if (p.authMethod === "claude") {
        const usageFrac =
          typeof p.claudeUsage?.remainingFraction === "number"
            ? p.claudeUsage.remainingFraction
            : cdUntil > now
              ? 0
              : typeof claudeSnap?.frac === "number"
                ? claudeSnap.frac
                : 1;
        entry.quotaSnapshot = {
          remainingFraction: Math.max(0, Math.min(1, usageFrac)),
          resetTime: entry.cooldownUntil || p.claudeUsage?.resetAt || claudeSnap?.resetTime || null,
          readyCount: claudeSnap?.readyCount ?? (cdUntil > now ? 0 : 1),
          totalCount: claudeSnap?.totalCount ?? 1,
        };
      } else if (p.authMethod === "chatgpt") {
        const cgFrac = cdUntil > now ? 0 : typeof chatgptSnap?.frac === "number" ? chatgptSnap.frac : 1;
        entry.quotaSnapshot = {
          remainingFraction: Math.max(0, Math.min(1, cgFrac)),
          resetTime: entry.cooldownUntil || chatgptSnap?.resetTime || null,
          planTier: chatgptSnap?.planTier || null,
          readyCount: chatgptSnap?.readyCount ?? (cdUntil > now ? 0 : 1),
          totalCount: chatgptSnap?.totalCount ?? 1,
        };
      }
      return entry;
    });
    const profiles = deduplicateProfiles(mapped, {
      disabledProfiles: this.disabledProfiles,
      activeProfile: activeName,
    }).map(({ mtimeMs: _mtime, externalReadOnly: _ext, ...rest }) => rest);
    const pooled = profiles.filter((p) => p.hasCredentials && p.inPool);
    return {
      proxyRunning: this.started,
      cloudCodePort: this.cloudCodePort,
      apiServerPort: this.apiServerPort,
      autoSwitch: this.autoSwitch,
      mode: disc.mode,
      activeProfile: activeName,
      activeEmail: profiles.find((p) => p.name === activeName)?.email || null,
      poolCount: pooled.length,
      readyCount: pooled.filter((p) => !p.inCooldown).length,
      chatgptUsage: chatgptSnap,
      // Hide "sync from devbox" when this machine IS the sync target (syncing to self).
      isSyncSelf: isRemoteSyncSelf(this.getAgenticConfig()?.remoteSync?.host),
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
      aiStudio: {
        ...(cur.aiStudio && typeof cur.aiStudio === "object" ? cur.aiStudio : {}),
        ...(partial?.aiStudio && typeof partial.aiStudio === "object" ? partial.aiStudio : {}),
      },
      chatgpt: {
        ...(cur.chatgpt && typeof cur.chatgpt === "object" ? cur.chatgpt : {}),
        ...(partial?.chatgpt && typeof partial.chatgpt === "object" ? partial.chatgpt : {}),
      },
      claudeDesktop: {
        ...(cur.claudeDesktop && typeof cur.claudeDesktop === "object" ? cur.claudeDesktop : {}),
        ...(partial?.claudeDesktop && typeof partial.claudeDesktop === "object" ? partial.claudeDesktop : {}),
      },
      opencode: {
        ...(cur.opencode && typeof cur.opencode === "object" ? cur.opencode : {}),
        ...(partial?.opencode && typeof partial.opencode === "object" ? partial.opencode : {}),
      },
    };
    if (jsonValuesEqual(cur, next)) {
      return cur;
    }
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

  async saveAiStudioWebProfile(name, sessionObj, opts = {}) {
    if (!sessionObj || typeof sessionObj !== "object") {
      throw new Error("Google AI Studio web session payload is required");
    }
    const cookies = Array.isArray(sessionObj.cookies) ? sessionObj.cookies : [];
    const cookieHeader =
      (typeof sessionObj.cookieHeader === "string" && sessionObj.cookieHeader.trim()) ||
      buildCookieHeaderFromList(cookies);
    const sapisid = extractAiStudioSapisid({ ...sessionObj, cookies, cookieHeader });
    if (!sapisid || !cookieHeader) {
      throw new Error("Google AI Studio web session requires SAPISID cookie and cookieHeader");
    }
    const email = typeof sessionObj.email === "string" ? sessionObj.email.trim() : "";
    const derivedName =
      String(name || "").trim() ||
      (email ? `aistudio-${email.split("@")[0].replace(/[^a-zA-Z0-9._-]+/g, "-")}` : "aistudio");
    const pName = normalizeProfileName(derivedName);
    const snapDir = path.join(getProfilesSnapshotDir(), pName);
    let availableModels = normalizeModelList(sessionObj.availableModels);
    const payload = {
      type: "aistudio-web",
      email,
      cookies,
      cookieHeader,
      sapisid,
      clientKey: typeof sessionObj.clientKey === "string" ? sessionObj.clientKey.trim() : "",
      authUser: String(sessionObj.authUser || "0").trim() || "0",
      model: String(sessionObj.model || "gemini-2.5-pro").trim() || "gemini-2.5-pro",
      availableModels,
      capturedAt: sessionObj.capturedAt || new Date().toISOString(),
    };
    if (opts?.fetchModels === true || sessionObj.fetchModels === true) {
      try {
        const fetched = await fetchAiStudioModels(payload, { timeoutMs: 6000 });
        if (fetched.length > 0) {
          availableModels = fetched;
          payload.availableModels = fetched;
          payload.modelsFetchedAt = new Date().toISOString();
        }
      } catch {}
    }
    writeFileAtomic(
      path.join(snapDir, "aistudio_session.json"),
      Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8"),
      0o600
    );
    if (this.disabledProfiles.has(pName)) {
      this.disabledProfiles.delete(pName);
      this.saveProxyState();
    }
    this.quotaCache = null;
    this.emitStateChange();
    return {
      profile: pName,
      email: payload.email,
      model: payload.model,
      availableModels,
      status: this.getStatus(),
    };
  }

  getAiStudioSessionForProfile(profileName) {
    const p = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      activeProfile: this.activeProfileOverride,
    }).profiles.find((x) => x.name === profileName);
    const dirs = [p?.snapshotDir, p?.profileDir, p?.tokenSourceDir].filter(Boolean);
    for (const d of dirs) {
      const filePath = path.join(d, "aistudio_session.json");
      const obj = readJsonSafe(filePath);
      const sapisid = extractAiStudioSapisid(obj);
      if (obj && sapisid) {
        const cookies = Array.isArray(obj.cookies) ? obj.cookies : [];
        const cookieHeader =
          (typeof obj.cookieHeader === "string" && obj.cookieHeader.trim()) ||
          buildCookieHeaderFromList(cookies);
        return {
          enabled: true,
          mode: "always",
          type: "aistudio-web",
          filePath,
          email: typeof obj.email === "string" ? obj.email.trim() : "",
          cookies,
          cookieHeader,
          sapisid,
          clientKey: typeof obj.clientKey === "string" ? obj.clientKey.trim() : "",
          authUser: String(obj.authUser || "0").trim() || "0",
          model: (typeof obj.model === "string" && obj.model.trim()) || "gemini-2.5-pro",
          availableModels: normalizeModelList(obj.availableModels),
          capturedAt: obj.capturedAt || null,
        };
      }
    }
    return null;
  }

  async saveChatGptWebProfile(name, sessionObj, opts = {}) {
    if (!sessionObj || typeof sessionObj !== "object") {
      throw new Error("ChatGPT web session payload is required");
    }
    const cookies = Array.isArray(sessionObj.cookies) ? sessionObj.cookies : [];
    const cookieHeader =
      (typeof sessionObj.cookieHeader === "string" && sessionObj.cookieHeader.trim()) ||
      buildCookieHeaderFromList(cookies);
    const accessToken = typeof sessionObj.accessToken === "string" ? sessionObj.accessToken.trim() : "";
    if (!accessToken) {
      throw new Error("ChatGPT web session requires accessToken");
    }
    const email = typeof sessionObj.email === "string" ? sessionObj.email.trim() : "";
    const derivedName =
      String(name || "").trim() ||
      (email ? `chatgpt-${email.split("@")[0].replace(/[^a-zA-Z0-9._-]+/g, "-")}` : "chatgpt");
    const pName = normalizeProfileName(derivedName);
    const snapDir = path.join(getProfilesSnapshotDir(), pName);
    let availableModels = normalizeModelList(sessionObj.availableModels);
    const payload = {
      type: "chatgpt-web",
      email,
      accessToken,
      cookies,
      cookieHeader,
      model: String(sessionObj.model || "gpt-4o").trim() || "gpt-4o",
      availableModels,
      capturedAt: sessionObj.capturedAt || new Date().toISOString(),
    };
    if (opts?.fetchModels === true || sessionObj.fetchModels === true) {
      try {
        const fetched = await fetchChatGptModels(payload, { timeoutMs: 6000 });
        if (fetched.length > 0) {
          availableModels = fetched;
          payload.availableModels = fetched;
          payload.modelsFetchedAt = new Date().toISOString();
        }
      } catch {}
    }
    writeFileAtomic(
      path.join(snapDir, "chatgpt_session.json"),
      Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8"),
      0o600
    );
    if (this.disabledProfiles.has(pName)) {
      this.disabledProfiles.delete(pName);
      this.saveProxyState();
    }
    this.quotaCache = null;
    this.emitStateChange();
    return {
      profile: pName,
      email: payload.email,
      model: payload.model,
      availableModels,
      status: this.getStatus(),
    };
  }

  getChatGptSessionForProfile(profileName) {
    const p = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      activeProfile: this.activeProfileOverride,
    }).profiles.find((x) => x.name === profileName);
    const dirs = [p?.snapshotDir, p?.profileDir, p?.tokenSourceDir].filter(Boolean);
    for (const d of dirs) {
      const filePath = path.join(d, "chatgpt_session.json");
      const obj = readJsonSafe(filePath);
      if (obj && typeof obj.accessToken === "string" && obj.accessToken.trim()) {
        const cookies = Array.isArray(obj.cookies) ? obj.cookies : [];
        const cookieHeader =
          (typeof obj.cookieHeader === "string" && obj.cookieHeader.trim()) ||
          buildCookieHeaderFromList(cookies);
        return {
          type: "chatgpt-web",
          filePath,
          email: typeof obj.email === "string" ? obj.email.trim() : "",
          accessToken: obj.accessToken.trim(),
          cookies,
          cookieHeader,
          model: (typeof obj.model === "string" && obj.model.trim()) || "gpt-4o",
          availableModels: normalizeModelList(obj.availableModels),
          capturedAt: obj.capturedAt || null,
        };
      }
    }
    return null;
  }

  async listProviderModels(providerRaw, opts = {}) {
    if (String(providerRaw || "").trim().toLowerCase() === "all") {
      const ids = ["antigravity", "claude", "aistudio", "chatgpt", "opencode"];
      const settled = await Promise.allSettled(ids.map((id) => this.listProviderModels(id, opts)));
      const providers = {};
      const models = [];
      for (let i = 0; i < ids.length; i += 1) {
        const result = settled[i];
        const entry = result.status === "fulfilled" ? result.value : {
          provider: ids[i],
          models: [],
          source: "unavailable",
          error: result.reason?.message || String(result.reason),
        };
        providers[ids[i]] = entry;
        for (const model of entry.models || []) models.push({ ...model, provider: ids[i] });
      }
      return {
        provider: "all",
        providers,
        models,
        source: "unified",
        fetchedAt: new Date().toISOString(),
      };
    }
    const provider = normalizeProviderKey(providerRaw);
    const fetchedAt = new Date().toISOString();

    if (provider === "chatgpt") {
      const session =
        (opts.profileName ? this.getChatGptSessionForProfile(opts.profileName) : null) ||
        findFirstChatGptWebSession();
      if (!session) {
        return {
          provider,
          models: [...FALLBACK_CHATGPT_MODELS],
          source: "fallback",
          fetchedAt,
          error: "No ChatGPT session available",
        };
      }
      const cached = normalizeModelList(session.availableModels);
      if (!opts.forceRefresh && cached.length > 0 && opts.preferCache) {
        return { provider, models: cached, source: "cache", fetchedAt, error: null };
      }
      try {
        const live = await fetchChatGptModels(session, opts);
        if (live.length > 0) {
          if (session.filePath && fs.existsSync(session.filePath)) {
            try {
              const raw = readJsonSafe(session.filePath, {}) || {};
              writeJsonAtomic(session.filePath, {
                ...raw,
                ...(session.accessToken ? { accessToken: session.accessToken } : {}),
                ...(session.email ? { email: session.email } : {}),
                availableModels: live,
                modelsFetchedAt: fetchedAt,
              });
            } catch {}
          }
          return { provider, models: live, source: "live", fetchedAt, error: null };
        }
      } catch (err) {
        if (cached.length > 0) {
          return {
            provider,
            models: cached,
            source: "cache",
            fetchedAt,
            error: err?.message || null,
          };
        }
        return {
          provider,
          models: [...FALLBACK_CHATGPT_MODELS],
          source: "fallback",
          fetchedAt,
          error: err?.message || "Failed to fetch ChatGPT models",
        };
      }
      return {
        provider,
        models: cached.length > 0 ? cached : [...FALLBACK_CHATGPT_MODELS],
        source: cached.length > 0 ? "cache" : "fallback",
        fetchedAt,
        error: null,
      };
    }

    if (provider === "aistudio") {
      const session =
        (opts.profileName ? this.getAiStudioSessionForProfile(opts.profileName) : null) ||
        findFirstAiStudioWebSession();
      if (!session) {
        return { provider, models: [], source: "fallback", fetchedAt, error: "No Google AI Studio session available" };
      }
      const cached = normalizeModelList(session.availableModels);
      if (!opts.forceRefresh && cached.length > 0 && opts.preferCache) {
        return { provider, models: cached, source: "cache", fetchedAt, error: null };
      }
      try {
        const live = await fetchAiStudioModels(session, opts);
        if (live.length > 0) {
          if (session.filePath && fs.existsSync(session.filePath)) {
            try {
              const raw = readJsonSafe(session.filePath, {}) || {};
              writeJsonAtomic(session.filePath, {
                ...raw,
                availableModels: live,
                modelsFetchedAt: fetchedAt,
              });
            } catch {}
          }
          return { provider, models: live, source: "live", fetchedAt, error: null };
        }
      } catch (err) {
        if (cached.length > 0) {
          return { provider, models: cached, source: "cache", fetchedAt, error: err?.message || null };
        }
        return { provider, models: [], source: "fallback", fetchedAt, error: err?.message || "Failed to fetch AI Studio models" };
      }
      return {
        provider,
        models: cached,
        source: cached.length > 0 ? "cache" : "fallback",
        fetchedAt,
        error: null,
      };
    }

    if (provider === "claude") {
      const claudeCfg = getClaudeDesktopBackendConfig();
      if (claudeCfg.enabled && claudeCfg.hasToken && claudeCfg.oauthToken) {
        try {
          const live = await fetchAnthropicModels(claudeCfg, opts);
          if (live.length > 0) {
            return { provider, models: live, source: "live", fetchedAt, error: null };
          }
        } catch (err) {
          return {
            provider,
            models: [...FALLBACK_CLAUDE_MODELS],
            source: "fallback",
            fetchedAt,
            error: err?.message || null,
          };
        }
      }
      return { provider, models: [...FALLBACK_CLAUDE_MODELS], source: "fallback", fetchedAt, error: null };
    }

    if (provider === "opencode") {
      const home = getHome();
      const configCandidates = [
        path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "opencode", "opencode.jsonc"),
        path.join(home, ".opencode", "config.json"),
      ];
      for (const cfgPath of configCandidates) {
        try {
          if (!fs.existsSync(cfgPath)) continue;
          const raw = fs.readFileSync(cfgPath, "utf8").replace(/\/\/[^\n]*/g, "").replace(/,\s*([\]}])/g, "$1");
          const cfg = JSON.parse(raw);
          if (cfg?.provider?.model) {
            const models = normalizeModelList(
              Array.isArray(cfg.provider.models)
                ? cfg.provider.models
                : [{ id: cfg.provider.model, label: formatModelDisplayLabel(cfg.provider.model) }]
            );
            if (models.length > 0) {
              return { provider, models, source: "config", fetchedAt, error: null };
            }
          }
        } catch {}
      }
      try {
        const ocBin = [path.join(home, ".local", "bin", "opencode"), path.join(home, "bin", "opencode")]
          .find((p) => fs.existsSync(p)) || "opencode";
        const res = spawnSync(ocBin, ["models", "list", "--json"], {
          encoding: "utf8",
          timeout: 5000,
          maxBuffer: 1024 * 1024,
        });
        if (res.status === 0 && res.stdout) {
          const parsed = JSON.parse(res.stdout);
          const models = normalizeModelList(
            Array.isArray(parsed) ? parsed : Array.isArray(parsed?.models) ? parsed.models : []
          );
          if (models.length > 0) {
            return { provider, models, source: "cli", fetchedAt, error: null };
          }
        }
      } catch {}
      return { provider, models: [...FALLBACK_OPENCODE_MODELS], source: "fallback", fetchedAt, error: null };
    }

    // Default: Antigravity models from Cloud Code fetchAvailableModels or getUsageSummary().
    const disc = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      activeProfile: this.activeProfileOverride,
    });
    const oauthProfiles = disc.profiles.filter(
      (p) =>
        p.hasCredentials &&
        !this.disabledProfiles.has(p.name) &&
        normalizeProviderKey(p.authMethod) === "antigravity"
    );
    const ccUpstream = opts.upstreamUrl || process.env.AGY_UPSTREAM_CLOUD_CODE || DEFAULT_CLOUD_CODE_UPSTREAM;
    let lastErr = null;
    for (const p of oauthProfiles) {
      try {
        const { accessToken } = await this.getFreshAccessToken(p.name, false);
        const resp = await httpRequest(`${ccUpstream}/v1internal:fetchAvailableModels`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": "antigravity/hub/2.41.1 (aidev_client; os_type=linux; arch=amd64)",
            Authorization: `Bearer ${accessToken}`,
          },
          body: Buffer.from("{}", "utf8"),
          timeoutMs: opts.timeoutMs || 10_000,
        });
        if (resp.statusCode >= 200 && resp.statusCode < 300) {
          const parsed = JSON.parse(resp.body.toString("utf8"));
          const models = parseAntigravityModelsResponse(parsed);
          if (models.length > 0) {
            return { provider: "antigravity", models, source: "live", fetchedAt, error: null };
          }
        }
      } catch (err) {
        lastErr = err?.message || String(err);
      }
    }

    try {
      const summary = await this.getUsageSummary(false);
      const fromSummary = normalizeModelList(
        (summary?.mergedModels || []).map((m) => ({
          id: m.modelId,
          label: formatModelDisplayLabel(m.modelId),
        }))
      );
      if (fromSummary.length > 0) {
        return { provider: "antigravity", models: fromSummary, source: "cache", fetchedAt, error: lastErr };
      }
    } catch {}

    return { provider: "antigravity", models: [], source: "fallback", fetchedAt, error: lastErr };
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
          const tok = extractTokenFromClaudeSession(sess);
          if (tok) {
            oauthToken = tok;
            if (sess.claudeAiOauth && typeof sess.claudeAiOauth === "object") {
              claudeAiOauth = sess.claudeAiOauth;
            } else if (sess.oauth && typeof sess.oauth === "object") {
              claudeAiOauth = sess.oauth;
            }
          }
        }
        if (oauthToken && email) break;
      }
    }

    if (!oauthToken) {
      const cookieSess = discoverClaudeDesktopCookiesSession();
      if (cookieSess) {
        const tok = extractTokenFromClaudeSession(cookieSess);
        if (tok) oauthToken = tok;
        if (!email && cookieSess.email) email = cookieSess.email;
      }
    }

    if (!oauthToken) {
      const cfgOauth = readClaudeDesktopConfigOAuth();
      if (cfgOauth?.accessToken) {
        oauthToken = cfgOauth.accessToken;
        claudeAiOauth = cfgOauth;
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
        return entry && entry.authMethod !== "aistudio" && entry.authMethod !== "claude" && entry.authMethod !== "chatgpt";
      });
      const existingActiveValid =
        this.activeProfileOverride &&
        disc.profiles.some(
          (p) =>
            p.name === this.activeProfileOverride &&
            p.hasCredentials &&
            !this.disabledProfiles.has(p.name)
        );
      if (!existingActiveValid) {
        const activePool = oauthSynced.length > 0 ? oauthSynced : extracted.syncedProfiles;
        const targetProfile = activePool.includes("default") ? "default" : activePool[0];
        this.activeProfileOverride = targetProfile;
        this.saveProxyState();
        if (oauthSynced.includes(targetProfile)) {
          void this.syncActiveProfileToDisk(targetProfile).catch(() => {});
        }
      } else {
        this.saveProxyState();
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
    const target = !host.includes("@") && user ? `${user}@${host}` : host;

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

  isPidAlive(pid) {
    const num = Number(pid);
    if (!Number.isInteger(num) || num <= 1) return false;
    try {
      process.kill(num, 0);
      return true;
    } catch (err) {
      return err?.code === "EPERM";
    }
  }

  hasLiveDaemonDiscovery() {
    const existing = readJsonSafe(getProxyDiscoveryFile(), null);
    if (!existing || existing.daemon !== true) return false;
    const pid = Number(existing.pid);
    const port = Number(existing.port);
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
    return this.isPidAlive(pid);
  }

  async listenServerWithFallback(server, preferredPort) {
    const bind = (port) =>
      new Promise((resolve, reject) => {
        const onErr = (err) => {
          server.off("listening", onListen);
          reject(err);
        };
        const onListen = () => {
          server.off("error", onErr);
          resolve();
        };
        server.once("error", onErr);
        server.once("listening", onListen);
        server.listen(port, "127.0.0.1");
      });

    if (Number.isInteger(preferredPort) && preferredPort > 0 && preferredPort <= 65535) {
      try {
        await bind(preferredPort);
        return;
      } catch (err) {
        if (err?.code !== "EADDRINUSE" && err?.code !== "EACCES") {
          throw err;
        }
      }
    }
    await bind(0);
  }

  async ensureStarted(opts = {}) {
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
      const isDaemon = Boolean(opts?.daemon) || process.env.AGY_PROXY_DAEMON === "1";
      const envCcPort = Number(process.env.AGY_PROXY_PORT);
      const envApiPort = Number(process.env.AGY_API_PROXY_PORT);
      const preferredCcPort =
        Number.isInteger(opts?.preferredPort) && opts.preferredPort > 0 && opts.preferredPort <= 65535
          ? opts.preferredPort
          : Number.isInteger(envCcPort) && envCcPort > 0 && envCcPort <= 65535
            ? envCcPort
            : isDaemon
              ? DEFAULT_DAEMON_PROXY_PORT
              : 0;
      const preferredApiPort =
        Number.isInteger(envApiPort) && envApiPort > 0 && envApiPort <= 65535 ? envApiPort : 0;

      this.cloudCodeServer = http.createServer((req, res) => {
        void this.handleProxyRequest(ccUpstream, req, res);
      });
      this.apiServer = http.createServer((req, res) => {
        void this.handleProxyRequest(apiUpstream, req, res);
      });

      await this.listenServerWithFallback(this.cloudCodeServer, preferredCcPort);
      await this.listenServerWithFallback(this.apiServer, preferredApiPort);

      this.cloudCodePort = this.cloudCodeServer.address().port;
      this.apiServerPort = this.apiServer.address().port;
      this.port = this.cloudCodePort;
      this.isDaemon = isDaemon;
      this.started = true;
      // Do not clobber a live headless daemon's proxy.json when a transient desktop
      // window starts/exits, or persistent SSH language_server instances lose their proxy.
      if (isDaemon || !this.hasLiveDaemonDiscovery()) {
        writeJsonAtomic(
          getProxyDiscoveryFile(),
          {
            pid: process.pid,
            port: this.port,
            daemon: isDaemon,
            updatedAt: Date.now(),
          },
          0o600
        );
      }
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
      for (const rel of [
        "jetski-standalone-oauth-token",
        "jetski-standalone-oauth-token-unified",
        path.join("antigravity-cli", "antigravity-oauth-token-unified"),
      ]) {
        const jetskiPath = path.join(dir, rel);
        if (fs.existsSync(jetskiPath)) {
          const obj = readJsonSafe(jetskiPath);
          if (obj && obj.token && typeof obj.token.access_token === "string") {
            return { format: "jetski", filePath: jetskiPath, obj };
          }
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

    if (req.method === "POST" && Boolean(this.getAgenticConfig()?.mods?.modelHijack)) {
      let earlyPathname = "";
      try {
        earlyPathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
      } catch {}
      const modelHijackEnabled = Boolean(this.getAgenticConfig()?.mods?.modelHijack);
      const isGenCall =
        modelHijackEnabled &&
        (earlyPathname.endsWith(":streamGenerateContent") || earlyPathname.endsWith(":generateContent"));
      if (isGenCall) {
        let reqModel = "";
        if (reqBody && reqBody.length) {
          try {
            const parsedReq = JSON.parse(reqBody.toString("utf8"));
            reqModel = String(parsedReq?.model || parsedReq?.request?.model || "").toLowerCase();
          } catch {}
        }
        if (!reqModel) {
          reqModel = earlyPathname.toLowerCase();
        }
        let cleanReqModel = reqModel.replace(/^models\//, "");
        const pathModelMatch = /\/models\/([^/:]+)/i.exec(cleanReqModel);
        if (pathModelMatch) cleanReqModel = pathModelMatch[1];

        const activeOverride = this.getAgenticConfig()?.activeProviderModel || null;
        if (
          activeOverride &&
          activeOverride.modelId &&
          !/^gpt-|^o[134](-|$)|^chatgpt/i.test(cleanReqModel)
        ) {
          cleanReqModel = String(activeOverride.modelId).trim();
          try {
            const parsedOverrideBody = JSON.parse(reqBody.toString("utf8"));
            if (parsedOverrideBody && typeof parsedOverrideBody === "object") {
              parsedOverrideBody.model = cleanReqModel;
              reqBody = Buffer.from(JSON.stringify(parsedOverrideBody), "utf8");
            }
          } catch {}
        }

        if (cleanReqModel.includes("claude")) {
          const claudeCfg = getClaudeDesktopBackendConfig();
          if (claudeCfg.enabled) {
            if (!claudeCfg.hasToken) {
              res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  error: {
                    code: 401,
                    status: "UNAUTHENTICATED",
                    message:
                      "Claude Desktop account pool has no synced token on this host yet. Open Claude Desktop or reconnect SSH to sync your Claude pool (blocked fallback to Google Antigravity/Gemini).",
                  },
                })
              );
              return;
            }
            const handled = await forwardToClaudeDesktop(req.url || "/", reqBody, claudeCfg, res);
            if (!handled && !res.headersSent) {
              res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  error: {
                    code: 502,
                    status: "UNAVAILABLE",
                    message:
                      "Claude Desktop backend request failed (blocked fallback to Google Antigravity/Gemini).",
                  },
                })
              );
            }
            return;
          }
        }

        if (/^gpt-|^o[134](-|$)|^chatgpt/i.test(cleanReqModel)) {
          const chatgptCfg = getChatGptBackendConfig();
          if (chatgptCfg.enabled) {
            if (!chatgptCfg.hasSession) {
              res.writeHead(401, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  error: {
                    code: 401,
                    status: "UNAUTHENTICATED",
                    message:
                      "ChatGPT web session is not connected on this host yet (blocked fallback to Google Antigravity/Gemini).",
                  },
                })
              );
              return;
            }
            const handled = await forwardToChatGptWeb(
              req.url || "/",
              reqBody,
              chatgptCfg.session,
              res,
              this.getAgenticConfig()
            );
            if (!handled && !res.headersSent) {
              res.writeHead(502, { "Content-Type": "application/json; charset=utf-8" });
              res.end(
                JSON.stringify({
                  error: {
                    code: 502,
                    status: "UNAVAILABLE",
                    message:
                      "ChatGPT web backend request failed (blocked fallback to Google Antigravity/Gemini).",
                  },
                })
              );
            }
            return;
          }
        }
      }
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

    if (req.method === "POST" && Boolean(this.getAgenticConfig()?.mods?.modelHijack)) {
      let earlyPathname = "";
      try {
        earlyPathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
      } catch {}
      const modelHijackEnabled = Boolean(this.getAgenticConfig()?.mods?.modelHijack);
      const isGenCall =
        modelHijackEnabled &&
        (earlyPathname.endsWith(":streamGenerateContent") || earlyPathname.endsWith(":generateContent"));
      const aiStudio = getAiStudioFallbackConfig();
      if (aiStudio.mode === "always" && aiStudio.session) {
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
              const merged = mergeAvailableModelsQuota(parsed, summary);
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
          const chatgptCfg = getChatGptBackendConfig();
          if (chatgptCfg.enabled && chatgptCfg.hasSession) {
            const summary = await this.getUsageSummary(false).catch(() => null);
            const fallbackMerged = mergeAvailableModelsQuota({ models: {} }, summary);
            if (fallbackMerged?.models && Object.keys(fallbackMerged.models).length > 0) {
              const payloadBuf = Buffer.from(JSON.stringify(fallbackMerged), "utf8");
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

      const aiProfileCfg = this.getAiStudioSessionForProfile(profileName);
      if (aiProfileCfg) {
        const handled = await forwardToAiStudio(req.url || "/", reqBody, aiProfileCfg, res);
        if (handled) return;
        if (hasMoreCandidates) continue;
        break;
      }

      const discEntry = discoverProfiles().profiles.find((x) => x.name === profileName);
      if (discEntry?.authMethod === "claude" || discEntry?.authMethod === "chatgpt") {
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
        if (aiStudio.session) {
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
      const disc = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        activeProfile: this.activeProfileOverride,
      });
      const activeName = this.getActiveProfileName(disc);
      const ccUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE || DEFAULT_CLOUD_CODE_UPSTREAM;

      const accountResults = await Promise.all(
        disc.profiles
          .filter((p) => !this.disabledProfiles.has(p.name) && !p.claudeExcluded)
          .map(async (p) => {
          let cdUntil = this.getCooldownUntil(p.name);
          if (p.authMethod === "claude" && typeof p.claudeCooldownUntil === "number" && p.claudeCooldownUntil > cdUntil) {
            cdUntil = p.claudeCooldownUntil;
          }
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
                description: "Google AI Studio web session",
                buckets: [
                  {
                    bucketId: "aistudio",
                    displayName: "AI Studio",
                    window: "web",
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

          if (p.authMethod === "chatgpt") {
            const cgSnap = getChatGptWebQuotaSnapshot();
            const cgFrac = base.inCooldown ? 0 : typeof cgSnap?.frac === "number" ? cgSnap.frac : 1;
            const cgReset = base.cooldownUntil || cgSnap?.resetTime || null;
            const cgDesc =
              base.inCooldown
                ? "Cooling down"
                : cgSnap?.description || "ChatGPT Web session";
            base.groups = [
              {
                displayName: "ChatGPT (Web)",
                description: cgDesc,
                buckets: [
                  {
                    bucketId: "chatgpt",
                    displayName: cgSnap?.planTier ? `ChatGPT ${cgSnap.planTier}` : "ChatGPT",
                    window: "web",
                    resetTime: cgReset,
                    description: cgDesc,
                    disabled: false,
                    remainingFraction: cgFrac,
                  },
                ],
              },
            ];
            return base;
          }

          if (p.authMethod === "claude") {
            const snap = getClaudeDesktopQuotaSnapshot();
            const usage = p.claudeUsage && typeof p.claudeUsage === "object" ? p.claudeUsage : null;
            const claudeReset = usage?.resetAt || base.cooldownUntil || snap?.resetTime || null;
            let frac = base.inCooldown ? 0 : typeof snap?.frac === "number" ? snap.frac : 1;
            if (!base.inCooldown && usage) {
              if (typeof usage.remainingFraction === "number" && Number.isFinite(usage.remainingFraction)) {
                frac = Math.max(0, Math.min(1, usage.remainingFraction));
              } else if (typeof usage.utilization === "number" && Number.isFinite(usage.utilization)) {
                const utilFrac = usage.utilization > 1 ? usage.utilization / 100 : usage.utilization;
                frac = Math.max(0, Math.min(1, 1 - utilFrac));
              }
            }
            const desc =
              snap?.description ||
              (base.inCooldown ? "Cooling down" : "Claude Desktop pool");
            base.groups = [
              {
                displayName: "Claude Desktop",
                description: desc,
                buckets: [
                  {
                    bucketId: "claude-desktop",
                    displayName: "Claude",
                    window: "session",
                    resetTime: claudeReset,
                    description: desc,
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

            const claudeDesktopEnabled = getClaudeDesktopBackendConfig().enabled;
            const isClaudeRelated = (s) => /claude|anthropic/i.test(String(s || ""));

            if (summaryResp.statusCode >= 200 && summaryResp.statusCode < 300) {
              const sJson = JSON.parse(summaryResp.body.toString("utf8"));
              if (typeof sJson?.description === "string" && sJson.description) {
                base.summaryDescription = sJson.description;
              }
              if (Array.isArray(sJson?.groups)) {
                const mappedGroups = [];
                for (const g of sJson.groups) {
                  const gName = g.displayName || "";
                  let buckets = Array.isArray(g.buckets)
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
                    : [];
                  if (claudeDesktopEnabled) {
                    if (isClaudeRelated(gName)) {
                      // Drop Google's built-in Claude quota group when Claude Desktop owns Claude models.
                      continue;
                    }
                    buckets = buckets.filter(
                      (b) => !isClaudeRelated(b.bucketId) && !isClaudeRelated(b.displayName)
                    );
                    if (buckets.length === 0) continue;
                  }
                  mappedGroups.push({
                    displayName: gName,
                    description: g.description || "",
                    buckets,
                  });
                }
                base.groups = mappedGroups;
              }
            }

            if (quotaResp.statusCode >= 200 && quotaResp.statusCode < 300) {
              const qJson = JSON.parse(quotaResp.body.toString("utf8"));
              if (Array.isArray(qJson?.buckets)) {
                base.models = qJson.buckets
                  .filter((b) => !(claudeDesktopEnabled && isClaudeRelated(b.modelId)))
                  .map((b) => ({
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

      const claudeDesktopBackend = getClaudeDesktopBackendConfig();
      if (claudeDesktopBackend.enabled && !mergedGroupsMap.has("Claude Desktop")) {
        const snap = getClaudeDesktopQuotaSnapshot();
        const frac = typeof snap?.frac === "number" ? snap.frac : 0;
        const resetTime = snap?.resetTime || null;
        const desc =
          snap?.description ||
          (claudeDesktopBackend.hasToken
            ? "Claude Desktop pool"
            : "Claude Desktop pool (connect/sync Claude Desktop)");
        mergedGroupsMap.set("Claude Desktop", {
          displayName: "Claude Desktop",
          description: desc,
          buckets: new Map([
            [
              "claude-desktop",
              {
                bucketId: "claude-desktop",
                displayName: "Claude",
                window: "session",
                fractions: [frac],
                resetTimes: resetTime ? [resetTime] : [],
                descriptions: [desc],
                allDisabled: false,
                bestRemainingFraction: frac,
                bestAccount: "claude-desktop",
                resetTime,
                perAccount: {
                  "claude-desktop": {
                    email: "Claude Desktop",
                    remainingFraction: frac,
                    resetTime,
                    description: desc,
                    disabled: false,
                    active: true,
                    inCooldown: frac <= 0,
                  },
                },
              },
            ],
          ]),
        });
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

      const chatgptUsage = getChatGptWebQuotaSnapshot();
      const data = {
        fetchedAt: new Date().toISOString(),
        activeProfile: activeName,
        autoSwitch: this.autoSwitch,
        summaryDescription,
        accounts: accountResults,
        mergedGroups,
        mergedModels,
        chatgptUsage,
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

const AI_STUDIO_WEB_ORIGIN = "https://aistudio.google.com";
const AI_STUDIO_WEB_RPC_URL =
  "https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/GenerateContent";
const AI_STUDIO_LIST_MODELS_RPC_URL =
  "https://alkalimakersuite-pa.clients6.google.com/$rpc/google.internal.alkali.applications.makersuite.v1.MakerSuiteService/ListModels";
const CHATGPT_MODELS_URL = "https://chatgpt.com/backend-api/models";
const CHATGPT_AUTH_SESSION_URL = "https://chatgpt.com/api/auth/session";
const CHATGPT_ACCOUNTS_CHECK_URL = "https://chatgpt.com/backend-api/accounts/check/v4-2023-04-27";
const ANTHROPIC_MODELS_URL = "https://api.anthropic.com/v1/models";
const CHROME_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const FALLBACK_CLAUDE_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
  { id: "claude-opus-4-8", label: "Claude Opus 4.8" },
  { id: "claude-opus-4-7", label: "Claude Opus 4.7" },
  { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
];
const FALLBACK_CHATGPT_MODELS = [
  { id: "gpt-6.3-astra", label: "GPT-6.3 Astra", thinkingEfforts: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
    { id: "xhigh", label: "Extra High" },
    { id: "max", label: "Max" },
  ], configurableThinkingEffort: true },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol", thinkingEfforts: [
    { id: "none", label: "None" },
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
    { id: "xhigh", label: "Extra High" },
  ], configurableThinkingEffort: true },
  { id: "gpt-6.1-terra", label: "GPT-6.1 Terra", thinkingEfforts: [
    { id: "low", label: "Low" },
    { id: "medium", label: "Medium" },
    { id: "high", label: "High" },
  ], configurableThinkingEffort: true },
  { id: "gpt-6-luna", label: "GPT-6 Luna" },
  { id: "gpt-4o", label: "GPT-4o" },
  { id: "o4-mini", label: "o4-mini" },
];
const FALLBACK_OPENCODE_MODELS = [
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5 (OpenCode)" },
  { id: "gpt-6.2-sol", label: "GPT-6.2 Sol (OpenCode)" },
  { id: "gpt-6-luna", label: "GPT-6 Luna (OpenCode)" },
];

function buildCookieHeaderFromList(cookies) {
  if (!Array.isArray(cookies) || cookies.length === 0) return "";
  const byName = new Map();
  for (const c of cookies) {
    if (!c || !c.name || typeof c.value !== "string") continue;
    byName.set(String(c.name), String(c.value));
  }
  return [...byName.entries()].map(([k, v]) => `${k}=${v}`).join("; ");
}

function extractCookieValue(session, cookieName) {
  if (!session || typeof session !== "object") return "";
  if (Array.isArray(session.cookies)) {
    for (const c of session.cookies) {
      if (c && c.name === cookieName && typeof c.value === "string" && c.value.trim()) {
        return c.value.trim();
      }
    }
  }
  if (typeof session.cookieHeader === "string" && session.cookieHeader) {
    for (const part of session.cookieHeader.split(";")) {
      const idx = part.indexOf("=");
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      if (k === cookieName) return part.slice(idx + 1).trim();
    }
  }
  return "";
}

function extractAiStudioSapisid(session) {
  if (!session || typeof session !== "object") return "";
  if (typeof session.sapisid === "string" && session.sapisid.trim()) {
    return session.sapisid.trim();
  }
  return (
    extractCookieValue(session, "SAPISID") ||
    extractCookieValue(session, "__Secure-3PAPISID") ||
    extractCookieValue(session, "__Secure-1PAPISID") ||
    ""
  );
}

function computeSapisidHash(sapisid, origin = AI_STUDIO_WEB_ORIGIN, tsSec = Math.floor(Date.now() / 1000)) {
  const cleanSap = String(sapisid || "").trim();
  if (!cleanSap) throw new Error("SAPISID cookie value is required for SAPISIDHASH");
  const digest = crypto.createHash("sha1").update(`${tsSec} ${cleanSap} ${origin}`, "utf8").digest("hex");
  return `${tsSec}_${digest}`;
}

function buildAiStudioWebAuthHeader(session, origin = AI_STUDIO_WEB_ORIGIN, tsSec = Math.floor(Date.now() / 1000)) {
  const sapisid = extractAiStudioSapisid(session);
  if (!sapisid) {
    throw new Error("AI Studio web session expired: click Sign in to Google AI Studio to refresh");
  }
  const tokens = [`SAPISIDHASH ${computeSapisidHash(sapisid, origin, tsSec)}`];
  const p1 = extractCookieValue(session, "__Secure-1PAPISID");
  if (p1) tokens.push(`SAPISID1PHASH ${computeSapisidHash(p1, origin, tsSec)}`);
  const p3 = extractCookieValue(session, "__Secure-3PAPISID");
  if (p3) tokens.push(`SAPISID3PHASH ${computeSapisidHash(p3, origin, tsSec)}`);
  return tokens.join(" ");
}

function buildAiStudioWebHeaders(session, opts = {}) {
  const origin = opts.origin || AI_STUDIO_WEB_ORIGIN;
  const tsSec = opts.tsSec ?? Math.floor(Date.now() / 1000);
  const cookieHeader =
    (typeof session?.cookieHeader === "string" && session.cookieHeader.trim()) ||
    buildCookieHeaderFromList(session?.cookies);
  const headers = {
    Authorization: buildAiStudioWebAuthHeader(session, origin, tsSec),
    Cookie: cookieHeader,
    Origin: origin,
    Referer: `${origin}/`,
    "X-Goog-AuthUser": String(session?.authUser || "0"),
    "Content-Type": "application/json",
    "Accept-Encoding": "identity",
    "User-Agent":
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  };
  if (typeof session?.clientKey === "string" && session.clientKey.trim()) {
    headers["X-Goog-Api-Key"] = session.clientKey.trim();
  }
  return headers;
}

function formatModelDisplayLabel(modelId) {
  const clean = String(modelId || "").trim().replace(/^models\//, "");
  if (!clean) return "";
  return clean
    .split(/[-_]+/)
    .filter(Boolean)
    .map((part) => {
      if (/^gpt$/i.test(part)) return "GPT";
      if (/^[0-9]+(\.[0-9]+)?$/.test(part)) return part;
      if (/^o[0-9]+/i.test(part)) return part.toLowerCase();
      return part.charAt(0).toUpperCase() + part.slice(1);
    })
    .join(" ");
}

function cleanModelDisplayLabel(rawLabel, modelId = "") {
  let label = String(rawLabel || "").trim();
  label = label.replace(/^(?:ChatGPT|Claude|Anthropic|OpenAI|Google AI Studio)\s*:\s*/i, "");
  label = label.replace(/^models\//i, "").trim();
  if (!label && modelId) {
    label = formatModelDisplayLabel(modelId);
  }
  return label || String(modelId || "").trim().replace(/^models\//i, "");
}

function normalizeModelList(rawModels) {
  if (!Array.isArray(rawModels)) return [];
  const seen = new Set();
  const out = [];
  for (const item of rawModels) {
    let id = "";
    let label = "";
    if (typeof item === "string") {
      id = item.trim().replace(/^models\//, "");
      label = formatModelDisplayLabel(id);
    } else if (item && typeof item === "object") {
      id = String(item.id || item.slug || item.modelId || item.name || "")
        .trim()
        .replace(/^models\//, "");
      label = String(item.label || item.title || item.displayName || item.display_name || "").trim();
    }
    if (!id) continue;
    const key = id.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const model = { id, label: cleanModelDisplayLabel(label, id) || id };
    if (item && typeof item === "object") {
      const thinkingEfforts = Array.isArray(item.thinkingEfforts) ? item.thinkingEfforts : [];
      if (thinkingEfforts.length) model.thinkingEfforts = thinkingEfforts;
      if (typeof item.reasoningType === "string") model.reasoningType = item.reasoningType;
      if (typeof item.configurableThinkingEffort === "boolean") {
        model.configurableThinkingEffort = item.configurableThinkingEffort;
      }
    }
    out.push(model);
  }
  return out;
}

function parseChatGptModelsResponse(rawData) {
  let obj = rawData;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return [];
    }
  }
  if (!obj || typeof obj !== "object") return [];
  const list = Array.isArray(obj.models) ? obj.models : Array.isArray(obj.data) ? obj.data : [];
  const mapped = [];
  for (const m of list) {
    if (!m || typeof m !== "object") continue;
    const id = String(m.slug || m.id || "").trim();
    if (!id) continue;
    const label = String(m.title || m.display_name || m.name || "").trim() || formatModelDisplayLabel(id);
    const rawEfforts = Array.isArray(m.thinking_efforts) ? m.thinking_efforts : [];
    const thinkingEfforts = rawEfforts
      .map((effort) => {
        const value = typeof effort === "string" ? effort : String(effort?.thinking_effort || effort?.id || "");
        if (!value) return null;
        const label = typeof effort === "string"
          ? value
          : String(effort?.short_label || effort?.full_label || value);
        return { id: value, label };
      })
      .filter(Boolean);
    mapped.push({
      id,
      label,
      ...(thinkingEfforts.length ? { thinkingEfforts } : {}),
      ...(typeof m.reasoning_type === "string" ? { reasoningType: m.reasoning_type } : {}),
      ...(typeof m.configurable_thinking_effort === "boolean"
        ? { configurableThinkingEffort: m.configurable_thinking_effort }
        : {}),
    });
  }
  return normalizeModelList(mapped);
}

function parseAiStudioModelsResponse(rawData) {
  let obj = rawData;
  if (typeof obj === "string") {
    const cleaned = obj.replace(/^\)\]\}'\s*/, "");
    try {
      obj = JSON.parse(cleaned);
    } catch {
      return [];
    }
  }
  if (!obj) return [];

  if (!Array.isArray(obj) && typeof obj === "object") {
    const list = Array.isArray(obj.models) ? obj.models : Array.isArray(obj.data) ? obj.data : [];
    const mapped = [];
    for (const m of list) {
      if (!m || typeof m !== "object") continue;
      const rawName = String(m.name || m.id || m.modelId || "").trim();
      const id = rawName.replace(/^models\//, "");
      if (!id) continue;
      const label = String(m.displayName || m.title || m.label || "").trim() || formatModelDisplayLabel(id);
      mapped.push({ id, label });
    }
    if (mapped.length > 0) return normalizeModelList(mapped);
  }

  // Handle Alkali protobuf-array encoded ListModels responses.
  const collected = [];
  const modelRe = /^models\/([a-z0-9][a-z0-9._-]+)$/i;
  const walk = (node) => {
    if (!node) return;
    if (Array.isArray(node)) {
      let matchedId = "";
      let matchedLabel = "";
      for (const item of node) {
        if (typeof item === "string") {
          const m = modelRe.exec(item.trim());
          if (m && !matchedId) {
            matchedId = m[1];
          } else if (
            matchedId &&
            !matchedLabel &&
            item.trim().length > 1 &&
            item.trim().length <= 80 &&
            !/^models\//.test(item.trim()) &&
            /(gemini|gemma|learnlm|imagen|veo|palm)/i.test(item)
          ) {
            matchedLabel = item.trim();
          }
        }
      }
      if (matchedId) {
        collected.push({ id: matchedId, label: matchedLabel || formatModelDisplayLabel(matchedId) });
      }
      for (const item of node) {
        if (item && typeof item === "object") walk(item);
      }
    } else if (typeof node === "object") {
      if (typeof node.name === "string" && modelRe.test(node.name.trim())) {
        const id = node.name.trim().replace(/^models\//, "");
        const label =
          (typeof node.displayName === "string" && node.displayName.trim()) || formatModelDisplayLabel(id);
        collected.push({ id, label });
      }
      for (const val of Object.values(node)) {
        if (val && typeof val === "object") walk(val);
      }
    }
  };
  walk(obj);
  return normalizeModelList(collected);
}

function parseAnthropicModelsResponse(rawData) {
  let obj = rawData;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return [];
    }
  }
  if (!obj || typeof obj !== "object") return [];
  const list = Array.isArray(obj.data) ? obj.data : Array.isArray(obj.models) ? obj.models : [];
  return normalizeModelList(
    list
      .filter((m) => m && typeof m === "object" && typeof m.id === "string" && m.id.trim())
      .map((m) => ({
        id: m.id.trim(),
        label: String(m.display_name || m.displayName || m.label || "").trim() || formatModelDisplayLabel(m.id),
      }))
  );
}

function parseAntigravityModelsResponse(rawData) {
  let obj = rawData;
  if (typeof obj === "string") {
    try {
      obj = JSON.parse(obj);
    } catch {
      return [];
    }
  }
  if (!obj || typeof obj !== "object") return [];
  if (obj.models && typeof obj.models === "object" && !Array.isArray(obj.models)) {
    const mapped = Object.entries(obj.models).map(([id, info]) => ({
      id,
      label:
        (info && typeof info === "object" && (info.displayName || info.title || info.label)) ||
        formatModelDisplayLabel(id),
    }));
    return normalizeModelList(mapped);
  }
  if (Array.isArray(obj.models)) {
    return normalizeModelList(obj.models);
  }
  return [];
}

async function fetchChatGptAuthSession(cookieHeader, opts = {}) {
  const cleanCookie = typeof cookieHeader === "string" ? cookieHeader.trim() : "";
  if (!cleanCookie) return null;
  const resp = await httpRequest(opts.authSessionUrl || CHATGPT_AUTH_SESSION_URL, {
    method: "GET",
    headers: {
      Cookie: cleanCookie,
      Accept: "application/json",
      "User-Agent": CHROME_USER_AGENT,
      "Accept-Encoding": "identity",
    },
    timeoutMs: opts.timeoutMs || 10_000,
  });
  if (resp.statusCode < 200 || resp.statusCode >= 300) return null;
  try {
    const parsed = JSON.parse(resp.body.toString("utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function parseChatGptAccountCheckResponse(rawText, headers = {}) {
  let obj = null;
  try {
    obj = typeof rawText === "string" ? JSON.parse(rawText) : rawText;
  } catch {
    obj = null;
  }
  const accounts = obj?.accounts && typeof obj.accounts === "object" ? obj.accounts : null;
  let planType = "";
  let email = "";
  let accountId = "";
  if (accounts) {
    const defaultId =
      typeof obj.account_ordering?.[0] === "string"
        ? obj.account_ordering[0]
        : Object.keys(accounts).find((k) => k !== "default") || "default";
    const entry = accounts[defaultId] || accounts.default || Object.values(accounts)[0];
    const acct = entry?.account || {};
    const ent = entry?.entitlement || {};
    accountId = String(acct.account_id || defaultId || "").trim();
    planType = String(ent.subscription_plan || acct.plan_type || "").trim().toLowerCase();
    email = String(entry?.user?.email || obj?.user?.email || "").trim();
  }
  if (!planType && typeof obj?.plan_type === "string") {
    planType = obj.plan_type.trim().toLowerCase();
  }
  const tierMap = {
    chatgptproplan: "Pro",
    pro: "Pro",
    chatgptplusplan: "Plus",
    plus: "Plus",
    chatgptteamplan: "Team",
    team: "Team",
    chatgptenterpriseplan: "Enterprise",
    enterprise: "Enterprise",
    free: "Free",
  };
  const planTier = tierMap[planType] || (planType ? planType[0].toUpperCase() + planType.slice(1) : null);

  let remainingFraction = 1;
  let resetTime = null;
  const hdrs = headers && typeof headers === "object" ? headers : {};
  const remReq = Number(hdrs["x-ratelimit-remaining-requests"] ?? hdrs["x-ratelimit-remaining"]);
  const limReq = Number(hdrs["x-ratelimit-limit-requests"] ?? hdrs["x-ratelimit-limit"]);
  if (Number.isFinite(remReq) && Number.isFinite(limReq) && limReq > 0) {
    remainingFraction = Math.max(0, Math.min(1, remReq / limReq));
  }
  const rlObj = obj?.rate_limit || obj?.rate_limits || null;
  if (rlObj && typeof rlObj === "object") {
    const rem = Number(rlObj.remaining ?? rlObj.messages_remaining);
    const lim = Number(rlObj.limit ?? rlObj.messages_cap);
    if (Number.isFinite(rem) && Number.isFinite(lim) && lim > 0) {
      remainingFraction = Math.max(0, Math.min(1, rem / lim));
    }
    const rst = rlObj.reset_at || rlObj.resetAt || rlObj.resets_at || null;
    if (rst) {
      const ts = typeof rst === "number" ? (rst < 1e12 ? rst * 1000 : rst) : Date.parse(String(rst));
      if (Number.isFinite(ts) && ts > 0) resetTime = new Date(ts).toISOString();
    }
  }
  const resetHdr = hdrs["x-ratelimit-reset-requests"] || hdrs["x-ratelimit-reset"] || null;
  if (!resetTime && resetHdr) {
    const parsedTs = Date.parse(String(resetHdr));
    if (Number.isFinite(parsedTs) && parsedTs > 0) {
      resetTime = new Date(parsedTs).toISOString();
    }
  }

  return {
    planTier,
    planType: planType || null,
    email,
    accountId: accountId || null,
    remainingFraction,
    resetTime,
    checkedAt: new Date().toISOString(),
  };
}

async function fetchChatGptWebUsage(session, opts = {}) {
  if (!session || typeof session !== "object") return null;
  let accessToken = typeof session.accessToken === "string" ? session.accessToken.trim() : "";
  const cookieHeader =
    (typeof session.cookieHeader === "string" && session.cookieHeader.trim()) ||
    buildCookieHeaderFromList(session.cookies);
  if (!accessToken && cookieHeader) {
    const auth = await fetchChatGptAuthSession(cookieHeader, opts);
    if (auth?.accessToken && typeof auth.accessToken === "string") {
      accessToken = auth.accessToken.trim();
      session.accessToken = accessToken;
      if (!session.email && typeof auth?.user?.email === "string" && auth.user.email.trim()) {
        session.email = auth.user.email.trim();
      }
    }
  }
  if (!accessToken && !cookieHeader) return null;
  const headers = {
    Accept: "application/json",
    "User-Agent": CHROME_USER_AGENT,
    "Accept-Encoding": "identity",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (cookieHeader) headers.Cookie = cookieHeader;
  const resp = await httpRequest(opts.accountsCheckUrl || CHATGPT_ACCOUNTS_CHECK_URL, {
    method: "GET",
    headers,
    timeoutMs: opts.timeoutMs || 10_000,
  });
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`ChatGPT account check failed (HTTP ${resp.statusCode})`);
  }
  return parseChatGptAccountCheckResponse(resp.body.toString("utf8"), resp.headers || {});
}

async function fetchChatGptModels(session, opts = {}) {
  let accessToken = typeof session?.accessToken === "string" ? session.accessToken.trim() : "";
  const cookieHeader =
    (typeof session?.cookieHeader === "string" && session.cookieHeader.trim()) ||
    buildCookieHeaderFromList(session?.cookies);
  if (!accessToken && cookieHeader) {
    try {
      const auth = await fetchChatGptAuthSession(cookieHeader, opts);
      if (auth?.accessToken && typeof auth.accessToken === "string" && auth.accessToken.trim()) {
        accessToken = auth.accessToken.trim();
        if (session && typeof session === "object") {
          session.accessToken = accessToken;
          if (!session.email && typeof auth?.user?.email === "string" && auth.user.email.trim()) {
            session.email = auth.user.email.trim();
          }
        }
      }
    } catch {}
  }
  if (!accessToken && !cookieHeader) return [];
  const headers = {
    Accept: "application/json",
    "User-Agent": CHROME_USER_AGENT,
    "Accept-Encoding": "identity",
  };
  if (accessToken) headers.Authorization = `Bearer ${accessToken}`;
  if (cookieHeader) headers.Cookie = cookieHeader;
  const resp = await httpRequest(opts.modelsUrl || CHATGPT_MODELS_URL, {
    method: "GET",
    headers,
    timeoutMs: opts.timeoutMs || 10_000,
  });
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`ChatGPT models fetch failed (HTTP ${resp.statusCode})`);
  }
  return parseChatGptModelsResponse(resp.body.toString("utf8"));
}

async function fetchAiStudioModels(session, opts = {}) {
  const headers = buildAiStudioWebHeaders(session, opts);
  const bodyBuf = Buffer.from(JSON.stringify({ pageSize: 100 }), "utf8");
  const resp = await httpRequest(opts.modelsUrl || AI_STUDIO_LIST_MODELS_RPC_URL, {
    method: "POST",
    headers: {
      ...headers,
      "Content-Length": String(bodyBuf.length),
    },
    body: bodyBuf,
    timeoutMs: opts.timeoutMs || 10_000,
  });
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`AI Studio ListModels RPC failed (HTTP ${resp.statusCode})`);
  }
  return parseAiStudioModelsResponse(resp.body.toString("utf8"));
}

async function fetchAnthropicModels(claudeCfg, opts = {}) {
  if (!claudeCfg?.oauthToken) return [];
  const headers = {
    "anthropic-version": "2023-06-01",
    Accept: "application/json",
    "Accept-Encoding": "identity",
  };
  if (claudeCfg.isOAuth) {
    headers.Authorization = `Bearer ${claudeCfg.oauthToken}`;
    headers["anthropic-beta"] = "oauth-2025-04-20";
  } else {
    headers["x-api-key"] = claudeCfg.oauthToken;
  }
  const resp = await httpRequest(opts.modelsUrl || ANTHROPIC_MODELS_URL, {
    method: "GET",
    headers,
    timeoutMs: opts.timeoutMs || 10_000,
  });
  if (resp.statusCode < 200 || resp.statusCode >= 300) {
    throw new Error(`Anthropic models fetch failed (HTTP ${resp.statusCode})`);
  }
  return parseAnthropicModelsResponse(resp.body.toString("utf8"));
}

function findFirstAiStudioWebSession() {
  const home = getHome();
  const dirsToCheck = [
    getProfilesSnapshotDir(),
    path.join(home, ".local", "share", "agy-account", "profiles"),
  ];
  for (const root of dirsToCheck) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const sf = path.join(root, ent.name, "aistudio_session.json");
        if (!fs.existsSync(sf)) continue;
        const obj = readJsonSafe(sf);
        const sapisid = extractAiStudioSapisid(obj);
        if (obj && sapisid) {
          const cookies = Array.isArray(obj.cookies) ? obj.cookies : [];
          const cookieHeader =
            (typeof obj.cookieHeader === "string" && obj.cookieHeader.trim()) ||
            buildCookieHeaderFromList(cookies);
          return {
            type: "aistudio-web",
            filePath: sf,
            email: typeof obj.email === "string" ? obj.email.trim() : "",
            cookies,
            cookieHeader,
            sapisid,
            clientKey: typeof obj.clientKey === "string" ? obj.clientKey.trim() : "",
            authUser: String(obj.authUser || "0").trim() || "0",
            model: (typeof obj.model === "string" && obj.model.trim()) || "gemini-2.5-pro",
            availableModels: normalizeModelList(obj.availableModels),
            capturedAt: obj.capturedAt || null,
          };
        }
      }
    } catch {}
  }
  return null;
}

const COS_DISCOVERY_CACHE = new Map();

function getChatOnSteroidsDirs() {
  const dirs = [];
  if (process.env.CHAT_ON_STEROIDS_CONFIG_DIR) {
    dirs.push(path.resolve(process.env.CHAT_ON_STEROIDS_CONFIG_DIR));
    return dirs;
  }
  const home = path.resolve(getHome());
  const xdgConfig = process.env.XDG_CONFIG_HOME && path.resolve(process.env.XDG_CONFIG_HOME);
  const xdgData = process.env.XDG_DATA_HOME && path.resolve(process.env.XDG_DATA_HOME);
  const cfgBase = xdgConfig && xdgConfig.startsWith(home) ? xdgConfig : path.join(home, ".config");
  const dataBase = xdgData && xdgData.startsWith(home) ? xdgData : path.join(home, ".local", "share");
  for (const candidate of [path.join(cfgBase, "chat-on-steroids"), path.join(dataBase, "chat-on-steroids")]) {
    const resolved = path.resolve(candidate);
    if (!dirs.includes(resolved)) dirs.push(resolved);
  }
  return dirs;
}

function decryptChromiumLinuxCookieValue(encBuf) {
  if (!Buffer.isBuffer(encBuf) || encBuf.length < 4) return "";
  const prefix = encBuf.subarray(0, 3).toString("ascii");
  if (prefix !== "v10" && prefix !== "v11") return "";
  try {
    const key = crypto.pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
    const iv = Buffer.alloc(16, 0x20);
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    const decrypted = Buffer.concat([decipher.update(encBuf.subarray(3)), decipher.final()]);
    const raw = decrypted.toString("utf8");
    // Chromium 130+ prepends a 32-byte SHA-256 host_key digest to encrypted cookie values.
    if (decrypted.length > 32) {
      const head = decrypted.subarray(0, 32).toString("utf8");
      const tail = decrypted.subarray(32).toString("utf8");
      if (/[\x00-\x1f\x7f\ufffd]/.test(head) && tail.length > 0 && !/[\x00-\x1f\x7f\ufffd]/.test(tail)) {
        return tail;
      }
    }
    return raw;
  } catch {
    return "";
  }
}

const CLAUDE_DESKTOP_COOKIE_NAMES = new Set([
  "sessionKey",
  "sessionKeyV3",
  "lastActiveOrg",
  "routingHint",
]);
const CLAUDE_COOKIES_DISCOVERY_CACHE = new Map();

function getClaudeDesktopCookieDbPaths(configDir = getClaudeDesktopConfigDir()) {
  const results = [];
  if (!configDir || !fs.existsSync(configDir)) return results;

  const candidates = [
    path.join(configDir, "Cookies"),
    path.join(configDir, "Network", "Cookies"),
  ];
  const partRoot = path.join(configDir, "Partitions");
  try {
    if (fs.existsSync(partRoot)) {
      for (const ent of fs.readdirSync(partRoot, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        candidates.push(path.join(partRoot, ent.name, "Cookies"));
        candidates.push(path.join(partRoot, ent.name, "Network", "Cookies"));
      }
    }
  } catch {}

  for (const dbPath of candidates) {
    try {
      if (!fs.existsSync(dbPath)) continue;
      const st = fs.statSync(dbPath);
      if (st.isFile()) {
        results.push({ dbPath, mtimeMs: st.mtimeMs || 0 });
      }
    } catch {}
  }

  results.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return results;
}

function readClaudeDesktopCookies(configDir = getClaudeDesktopConfigDir()) {
  const dbEntries = getClaudeDesktopCookieDbPaths(configDir);
  if (dbEntries.length === 0) return null;

  const pyScript = [
    "import json, sqlite3, sys",
    "p = sys.argv[1]",
    "try:",
    "  con = sqlite3.connect(f'file:{p}?mode=ro', uri=True)",
    "  rows = con.execute(\"SELECT host_key, name, path, is_secure, is_httponly, value, hex(encrypted_value) FROM cookies WHERE host_key LIKE '%claude.ai%'\").fetchall()",
    "  con.close()",
    "except sqlite3.OperationalError:",
    "  con = sqlite3.connect(f'file:{p}?mode=ro&immutable=1', uri=True)",
    "  rows = con.execute(\"SELECT host_key, name, path, is_secure, is_httponly, value, hex(encrypted_value) FROM cookies WHERE host_key LIKE '%claude.ai%'\").fetchall()",
    "  con.close()",
    "print(json.dumps(rows))",
  ].join("\n");

  for (const { dbPath, mtimeMs } of dbEntries) {
    const res = spawnSync("python3", ["-c", pyScript, dbPath], {
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) continue;

    let rows = [];
    try {
      rows = JSON.parse(res.stdout);
    } catch {
      continue;
    }
    if (!Array.isArray(rows) || rows.length === 0) continue;

    const byName = new Map();
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 7) continue;
      const [hostKey, name, cookiePath, isSecure, isHttpOnly, plainVal, encHex] = r;
      if (!name || typeof name !== "string" || !CLAUDE_DESKTOP_COOKIE_NAMES.has(name)) continue;
      let val = typeof plainVal === "string" ? plainVal.trim() : "";
      if (!val && typeof encHex === "string" && encHex.length > 0) {
        val = decryptChromiumLinuxCookieValue(Buffer.from(encHex, "hex")).trim();
      }
      if (!val) continue;
      byName.set(name, {
        name,
        value: val,
        domain: String(hostKey || ".claude.ai"),
        path: String(cookiePath || "/"),
        secure: Boolean(isSecure),
        httpOnly: Boolean(isHttpOnly),
      });
    }

    const sessionCookie = byName.get("sessionKey") || byName.get("sessionKeyV3");
    if (!sessionCookie || sessionCookie.value.length <= 8) continue;

    const cookies = Array.from(byName.values());
    const lastActiveOrg = byName.get("lastActiveOrg")?.value || "";
    const routingHint = byName.get("routingHint")?.value || "";

    return {
      cookies,
      cookieHeader: buildCookieHeaderFromList(cookies),
      sessionKey: sessionCookie.value,
      lastActiveOrg,
      routingHint,
      sourcePath: dbPath,
      mtimeMs,
    };
  }
  return null;
}

function discoverClaudeDesktopCookiesSession(opts = {}) {
  const configDir = opts.configDir ? path.resolve(opts.configDir) : getClaudeDesktopConfigDir();
  const claudeStateDir = opts.claudeStateDir
    ? path.resolve(opts.claudeStateDir)
    : getClaudeAccountStateDir();
  const destPath = path.join(claudeStateDir, "profiles", "desktop-auto", "session.json");

  const dbEntries = getClaudeDesktopCookieDbPaths(configDir);
  if (dbEntries.length === 0) return null;

  const cacheKey = `${dbEntries.map((e) => `${e.dbPath}:${e.mtimeMs}`).join("|")}|${destPath}`;
  if (!opts.force && CLAUDE_COOKIES_DISCOVERY_CACHE.has(cacheKey)) {
    const cached = CLAUDE_COOKIES_DISCOVERY_CACHE.get(cacheKey);
    if (!cached || fs.existsSync(destPath)) return cached;
  }

  const extracted = readClaudeDesktopCookies(configDir);
  if (!extracted || !extracted.sessionKey) {
    CLAUDE_COOKIES_DISCOVERY_CACHE.set(cacheKey, null);
    return null;
  }

  const existing = readJsonSafe(destPath, null);
  const desktopCfgOAuth = readClaudeDesktopConfigOAuth(configDir);

  const payload = {
    name: "desktop-auto",
    source: "claude-desktop-cookies",
    email:
      (typeof existing?.email === "string" && existing.email.trim()) ||
      (desktopCfgOAuth?.email || ""),
    label:
      (typeof existing?.label === "string" && existing.label.trim()) ||
      (desktopCfgOAuth?.label || "Claude Desktop"),
    sessionKey: extracted.sessionKey,
    ...(extracted.lastActiveOrg ? { lastActiveOrg: extracted.lastActiveOrg } : {}),
    ...(extracted.routingHint ? { routingHint: extracted.routingHint } : {}),
    ...(desktopCfgOAuth?.accessToken
      ? {
          oauth: {
            accessToken: desktopCfgOAuth.accessToken,
            ...(desktopCfgOAuth.refreshToken ? { refreshToken: desktopCfgOAuth.refreshToken } : {}),
            ...(desktopCfgOAuth.expiresAt ? { expiresAt: desktopCfgOAuth.expiresAt } : {}),
          },
        }
      : existing?.oauth && typeof existing.oauth === "object"
        ? { oauth: existing.oauth }
        : {}),
    cookies: extracted.cookies,
    cookieHeader: extracted.cookieHeader,
    capturedAt: new Date().toISOString(),
  };

  try {
    writeFileAtomic(destPath, Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8"), 0o600);
  } catch {}

  try {
    const statePath = path.join(claudeStateDir, "state.json");
    const state = readJsonSafe(statePath, null);
    const nextState =
      state && typeof state === "object" && !Array.isArray(state) ? { ...state } : {};
    const order = Array.isArray(nextState.order) ? [...nextState.order] : [];
    let stateChanged = false;
    if (!order.includes("desktop-auto")) {
      order.push("desktop-auto");
      nextState.order = order;
      stateChanged = true;
    }
    if (!nextState.active || typeof nextState.active !== "string" || !nextState.active.trim()) {
      nextState.active = "desktop-auto";
      stateChanged = true;
    }
    if (stateChanged || !fs.existsSync(statePath)) {
      writeFileAtomic(statePath, Buffer.from(JSON.stringify(nextState, null, 2) + "\n", "utf8"), 0o600);
    }
  } catch {}

  const result = {
    ...payload,
    filePath: destPath,
    sourcePath: extracted.sourcePath,
    mtimeMs: extracted.mtimeMs,
  };
  CLAUDE_COOKIES_DISCOVERY_CACHE.set(cacheKey, result);
  return result;
}

function readChatOnSteroidsCookies(dirs = getChatOnSteroidsDirs()) {
  const cookieDbPaths = [];
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const direct = path.join(dir, "Cookies");
    if (fs.existsSync(direct)) cookieDbPaths.push(direct);
    const partRoot = path.join(dir, "Partitions");
    try {
      if (fs.existsSync(partRoot)) {
        for (const ent of fs.readdirSync(partRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const pCookies = path.join(partRoot, ent.name, "Cookies");
          if (fs.existsSync(pCookies)) cookieDbPaths.push(pCookies);
        }
      }
    } catch {}
  }

  for (const dbPath of cookieDbPaths) {
    let mtimeMs = 0;
    try {
      const st = fs.statSync(dbPath);
      if (!st.isFile()) continue;
      mtimeMs = st.mtimeMs || 0;
    } catch {
      continue;
    }

    const pyScript = [
      "import json, sqlite3, sys",
      "p = sys.argv[1]",
      "con = sqlite3.connect(f'file:{p}?mode=ro', uri=True)",
      "rows = con.execute(\"SELECT host_key, name, path, is_secure, is_httponly, value, hex(encrypted_value) FROM cookies WHERE host_key LIKE '%chatgpt.com%' OR host_key LIKE '%openai.com%'\").fetchall()",
      "con.close()",
      "print(json.dumps(rows))",
    ].join("\n");

    const res = spawnSync("python3", ["-c", pyScript, dbPath], {
      encoding: "utf8",
      timeout: 5000,
      maxBuffer: 4 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) continue;

    let rows = [];
    try {
      rows = JSON.parse(res.stdout);
    } catch {
      continue;
    }
    if (!Array.isArray(rows) || rows.length === 0) continue;

    const cookies = [];
    for (const r of rows) {
      if (!Array.isArray(r) || r.length < 7) continue;
      const [hostKey, name, cookiePath, isSecure, isHttpOnly, plainVal, encHex] = r;
      if (!name || typeof name !== "string") continue;
      let val = typeof plainVal === "string" ? plainVal : "";
      if (!val && typeof encHex === "string" && encHex.length > 0) {
        val = decryptChromiumLinuxCookieValue(Buffer.from(encHex, "hex"));
      }
      if (!val) continue;
      cookies.push({
        name,
        value: val,
        domain: String(hostKey || ""),
        path: String(cookiePath || "/"),
        secure: Boolean(isSecure),
        httpOnly: Boolean(isHttpOnly),
      });
    }

    const hasSessionToken = cookies.some((c) => c.name.startsWith("__Secure-next-auth.session-token"));
    if (!hasSessionToken) continue;

    return {
      cookies,
      cookieHeader: buildCookieHeaderFromList(cookies),
      sourcePath: dbPath,
      mtimeMs,
    };
  }
  return null;
}

function discoverChatOnSteroidsSession(opts = {}) {
  const dirs = Array.isArray(opts.dirs) ? opts.dirs : getChatOnSteroidsDirs();
  const snapRoot = opts.profilesRoot ? path.resolve(opts.profilesRoot) : getProfilesSnapshotDir();
  const destPath = path.join(snapRoot, "chatgpt-cos", "chatgpt_session.json");

  let latestDb = null;
  let latestMtime = 0;
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const candidates = [path.join(dir, "Cookies")];
    const partRoot = path.join(dir, "Partitions");
    try {
      if (fs.existsSync(partRoot)) {
        for (const ent of fs.readdirSync(partRoot, { withFileTypes: true })) {
          if (ent.isDirectory()) candidates.push(path.join(partRoot, ent.name, "Cookies"));
        }
      }
    } catch {}
    for (const c of candidates) {
      try {
        if (fs.existsSync(c)) {
          const st = fs.statSync(c);
          if (st.isFile() && st.mtimeMs >= latestMtime) {
            latestMtime = st.mtimeMs;
            latestDb = c;
          }
        }
      } catch {}
    }
  }
  if (!latestDb) return null;

  const cacheKey = `${latestDb}|${latestMtime}|${destPath}`;
  if (!opts.force && COS_DISCOVERY_CACHE.has(cacheKey)) {
    const cached = COS_DISCOVERY_CACHE.get(cacheKey);
    if (!cached || fs.existsSync(destPath)) return cached;
  }

  const extracted = readChatOnSteroidsCookies(dirs);
  if (!extracted || !extracted.cookieHeader) {
    COS_DISCOVERY_CACHE.set(cacheKey, null);
    return null;
  }

  const existing = readJsonSafe(destPath, null);
  const payload = {
    type: "chatgpt-web",
    source: "chat-on-steroids",
    email:
      (typeof existing?.email === "string" && existing.email.trim()) ||
      "ChatGPT (chat-on-steroids)",
    accessToken: typeof existing?.accessToken === "string" ? existing.accessToken.trim() : "",
    cookies: extracted.cookies,
    cookieHeader: extracted.cookieHeader,
    model: (typeof existing?.model === "string" && existing.model.trim()) || "gpt-5",
    availableModels: normalizeModelList(existing?.availableModels),
    usage: existing?.usage && typeof existing.usage === "object" ? existing.usage : null,
    capturedAt: new Date().toISOString(),
  };

  try {
    writeFileAtomic(destPath, Buffer.from(JSON.stringify(payload, null, 2) + "\n", "utf8"), 0o600);
  } catch {}

  const result = {
    ...payload,
    filePath: destPath,
    mtimeMs: extracted.mtimeMs,
  };
  COS_DISCOVERY_CACHE.set(cacheKey, result);
  return result;
}

function getChatGptWebQuotaSnapshot(sessionOverride = null) {
  const session = sessionOverride || findFirstChatGptWebSession();
  if (!session) {
    return {
      hasAccounts: false,
      frac: 0,
      readyCount: 0,
      totalCount: 0,
      planTier: null,
      resetTime: null,
      models: [],
      description: "ChatGPT Web (not connected)",
    };
  }
  const usage = session.usage && typeof session.usage === "object" ? session.usage : null;
  const frac =
    typeof usage?.remainingFraction === "number" && Number.isFinite(usage.remainingFraction)
      ? Math.max(0, Math.min(1, usage.remainingFraction))
      : 1;
  const planTier = typeof usage?.planTier === "string" && usage.planTier.trim() ? usage.planTier.trim() : null;
  const resetTime = usage?.resetTime ? String(usage.resetTime) : null;
  const models =
    Array.isArray(session.availableModels) && session.availableModels.length > 0
      ? session.availableModels
      : FALLBACK_CHATGPT_MODELS;
  const label = planTier ? `ChatGPT ${planTier} (Web)` : "ChatGPT Web session";
  return {
    hasAccounts: true,
    frac,
    readyCount: frac > 0 ? 1 : 0,
    totalCount: 1,
    planTier,
    resetTime,
    models,
    email: session.email || "ChatGPT",
    source: session.source || "chatgpt-web",
    description: `${label}: ${Math.round(frac * 100)}% ready`,
  };
}

function findFirstChatGptWebSession() {
  const home = getHome();
  const dirsToCheck = [
    getProfilesSnapshotDir(),
    path.join(home, ".local", "share", "agy-account", "profiles"),
  ];
  for (const root of dirsToCheck) {
    try {
      if (!fs.existsSync(root)) continue;
      for (const ent of fs.readdirSync(root, { withFileTypes: true })) {
        if (!ent.isDirectory()) continue;
        const sf = path.join(root, ent.name, "chatgpt_session.json");
        if (!fs.existsSync(sf)) continue;
        const obj = readJsonSafe(sf);
        const accessToken = typeof obj?.accessToken === "string" ? obj.accessToken.trim() : "";
        const cookies = Array.isArray(obj?.cookies) ? obj.cookies : [];
        const cookieHeader =
          (typeof obj?.cookieHeader === "string" && obj.cookieHeader.trim()) ||
          buildCookieHeaderFromList(cookies);
        const hasSessionCookie =
          cookieHeader.includes("__Secure-next-auth.session-token") ||
          cookies.some((c) => typeof c?.name === "string" && c.name.startsWith("__Secure-next-auth.session-token"));
        if (obj && (accessToken || hasSessionCookie)) {
          return {
            type: "chatgpt-web",
            source: typeof obj.source === "string" ? obj.source : "chatgpt-web",
            filePath: sf,
            email: typeof obj.email === "string" ? obj.email.trim() : "",
            accessToken,
            cookies,
            cookieHeader,
            model: (typeof obj.model === "string" && obj.model.trim()) || "gpt-5",
            availableModels: normalizeModelList(obj.availableModels),
            usage: obj.usage && typeof obj.usage === "object" ? obj.usage : null,
            capturedAt: obj.capturedAt || null,
          };
        }
      }
    } catch {}
  }
  return discoverChatOnSteroidsSession();
}

function getChatGptBackendConfig() {
  let cfg = {};
  try {
    const cfgPath = getAgenticConfigFile();
    if (fs.existsSync(cfgPath)) {
      cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) || {};
    }
  } catch {}
  const cg = cfg.chatgpt && typeof cfg.chatgpt === "object" ? cfg.chatgpt : {};
  const enabled = cg.enabled !== false;
  const session = enabled ? findFirstChatGptWebSession() : null;
  return {
    enabled,
    hasSession: Boolean(session),
    session,
  };
}

function getAiStudioFallbackConfig() {
  let cfg = {};
  try {
    const cfgPath = path.join(
      process.env.XDG_CONFIG_HOME || path.join(getHome(), ".config"),
      "agentic-patches",
      "config.json"
    );
    if (fs.existsSync(cfgPath)) {
      cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) || {};
    }
  } catch {}
  const ai = cfg.aiStudio && typeof cfg.aiStudio === "object" ? cfg.aiStudio : {};
  const session = findFirstAiStudioWebSession();
  const model =
    (typeof ai.model === "string" && ai.model.trim()) ||
    (session && session.model) ||
    (process.env.AI_STUDIO_MODEL || "").trim() ||
    "gemini-2.5-pro";
  const mode = ai.mode === "always" ? "always" : "fallback";
  return {
    enabled: ai.enabled !== false && Boolean(session),
    mode,
    model,
    session,
  };
}

function extractTokenFromClaudeSession(sess) {
  if (!sess || typeof sess !== "object") return "";
  const direct =
    sess?.claudeAiOauth?.accessToken ||
    sess?.oauth?.accessToken ||
    sess?.oauthToken ||
    sess?.accessToken ||
    sess?.token ||
    sess?.sessionKey ||
    "";
  if (typeof direct === "string" && direct.trim()) {
    return direct.trim();
  }
  if (Array.isArray(sess.cookies)) {
    const sk = sess.cookies.find(
      (c) =>
        c &&
        (c.name === "sessionKey" || c.name === "sessionKeyV3") &&
        typeof c.value === "string" &&
        c.value.trim().length > 8
    );
    if (sk) return sk.value.trim();
  }
  return "";
}

function getClaudeDesktopBackendConfig() {
  let cfg = {};
  try {
    const cfgPath = getAgenticConfigFile();
    if (fs.existsSync(cfgPath)) {
      cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8")) || {};
    }
  } catch {}
  const cd = cfg.claudeDesktop && typeof cfg.claudeDesktop === "object" ? cfg.claudeDesktop : {};
  const enabled = cd.enabled !== false;

  let oauthToken = (process.env.ANTHROPIC_AUTH_TOKEN || process.env.ANTHROPIC_API_KEY || "").trim();
  let isOAuth = Boolean(process.env.ANTHROPIC_AUTH_TOKEN);
  let profileName = oauthToken ? "env" : null;

  if (!oauthToken) {
    try {
      discoverClaudeDesktopCookiesSession();
    } catch {}
    const now = Date.now();
    let fallbackToken = "";
    let fallbackIsOAuth = true;
    let fallbackProfile = null;

    for (const stateDir of getClaudeAccountStateDirs()) {
      const profilesDir = path.join(stateDir, "profiles");
      const state = readJsonSafe(path.join(stateDir, "state.json"), {}) || {};
      const excludedSet = new Set(Array.isArray(state.excluded) ? state.excluded : []);
      const cooldowns = state.cooldowns && typeof state.cooldowns === "object" ? state.cooldowns : {};

      const orderedNames = [];
      const seen = new Set();
      const pushName = (n) => {
        if (typeof n !== "string" || !PROFILE_NAME_RE.test(n) || excludedSet.has(n) || seen.has(n)) return;
        seen.add(n);
        orderedNames.push(n);
      };
      if (typeof state.active === "string") pushName(state.active);
      if (Array.isArray(state.order)) {
        for (const n of state.order) pushName(n);
      }
      try {
        if (fs.existsSync(profilesDir)) {
          const dirs = fs
            .readdirSync(profilesDir, { withFileTypes: true })
            .filter((ent) => ent.isDirectory() && PROFILE_NAME_RE.test(ent.name))
            .map((ent) => ent.name)
            .sort((a, b) => a.localeCompare(b));
          for (const d of dirs) pushName(d);
        }
      } catch {}

      const readyNames = [];
      const cooledNames = [];
      for (const n of orderedNames) {
        const until = Number(cooldowns[n] || 0);
        if (until > now) cooledNames.push(n);
        else readyNames.push(n);
      }

      for (const n of readyNames) {
        const sess = readJsonSafe(path.join(profilesDir, n, "session.json"));
        const tok = extractTokenFromClaudeSession(sess);
        if (tok) {
          oauthToken = tok;
          isOAuth = !tok.startsWith("sk-ant-api");
          profileName = n;
          break;
        }
      }
      if (oauthToken) break;

      if (!fallbackToken) {
        for (const n of cooledNames) {
          const sess = readJsonSafe(path.join(profilesDir, n, "session.json"));
          const tok = extractTokenFromClaudeSession(sess);
          if (tok) {
            fallbackToken = tok;
            fallbackIsOAuth = !tok.startsWith("sk-ant-api");
            fallbackProfile = n;
            break;
          }
        }
      }
    }

    if (!oauthToken && fallbackToken) {
      oauthToken = fallbackToken;
      isOAuth = fallbackIsOAuth;
      profileName = fallbackProfile;
    }
  }

  if (!oauthToken) {
    try {
      const credsPath = path.join(getHome(), ".claude", ".credentials.json");
      if (fs.existsSync(credsPath)) {
        const parsed = JSON.parse(fs.readFileSync(credsPath, "utf8"));
        const tok =
          parsed?.claudeAiOauth?.accessToken ||
          parsed?.oauth?.accessToken ||
          parsed?.oauthToken ||
          parsed?.accessToken ||
          "";
        if (typeof tok === "string" && tok.trim()) {
          oauthToken = tok.trim();
          isOAuth = !oauthToken.startsWith("sk-ant-api");
          profileName = "claude-credentials";
        }
      }
    } catch {}
  }

  if (!oauthToken) {
    try {
      try {
    discoverChatOnSteroidsSession();
  } catch {}

  const snapRoot = getProfilesSnapshotDir();
      if (fs.existsSync(snapRoot)) {
        for (const ent of fs.readdirSync(snapRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const clPath = path.join(snapRoot, ent.name, "claude_credentials.json");
          if (!fs.existsSync(clPath)) continue;
          const parsed = readJsonSafe(clPath);
          const tok = extractTokenFromClaudeSession(parsed);
          if (tok) {
            oauthToken = tok;
            isOAuth = !oauthToken.startsWith("sk-ant-api");
            profileName = ent.name;
            break;
          }
        }
      }
    } catch {}
  }

  if (!oauthToken) {
    const desktopCfgOAuth = readClaudeDesktopConfigOAuth();
    if (desktopCfgOAuth && desktopCfgOAuth.accessToken) {
      oauthToken = desktopCfgOAuth.accessToken;
      isOAuth = !oauthToken.startsWith("sk-ant-api");
      profileName = "claude-desktop-config";
    }
  }

  return {
    enabled,
    hasToken: Boolean(oauthToken),
    oauthToken,
    isOAuth,
    profileName,
  };
}

function getClaudeAccountStateDir() {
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

function getClaudeDesktopConfigDir(homeOverride = null) {
  if (!homeOverride && process.env.CLAUDE_DESKTOP_CONFIG_DIR) {
    return path.resolve(process.env.CLAUDE_DESKTOP_CONFIG_DIR);
  }
  const home = homeOverride ? path.resolve(homeOverride) : getHome();
  if (process.platform === "win32") {
    return path.join(
      (!homeOverride && process.env.APPDATA) || path.join(home, "AppData", "Roaming"),
      "Claude"
    );
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Claude");
  }
  const xdgConfig =
    !homeOverride && process.env.XDG_CONFIG_HOME && path.resolve(process.env.XDG_CONFIG_HOME);
  const configBase =
    xdgConfig && (xdgConfig === home || xdgConfig.startsWith(home + path.sep))
      ? xdgConfig
      : path.join(home, ".config");
  return path.join(configBase, "Claude");
}

function getClaudeDesktopPlanUsagePath(homeOverride = null) {
  return path.join(getClaudeDesktopConfigDir(homeOverride), "plan-usage-history.json");
}

function readClaudeDesktopConfigOAuth(configDir = getClaudeDesktopConfigDir()) {
  try {
    const cfgPath = path.join(configDir, "config.json");
    if (!fs.existsSync(cfgPath)) return null;
    const st = fs.statSync(cfgPath);
    if (!st.isFile()) return null;
    const cfg = readJsonSafe(cfgPath, null);
    if (!cfg || typeof cfg !== "object") return null;

    const candidates = [cfg["oauth:tokenCacheV2"], cfg["oauth:tokenCache"]];
    for (const raw of candidates) {
      let obj = null;
      if (raw && typeof raw === "object") {
        obj = raw;
      } else if (typeof raw === "string") {
        const trimmed = raw.trim();
        if (trimmed.startsWith("{")) {
          try {
            obj = JSON.parse(trimmed);
          } catch {}
        }
      }
      if (!obj || typeof obj !== "object") continue;

      const entries = typeof obj.accessToken === "string" ? [obj] : Object.values(obj);
      for (const entry of entries) {
        if (!entry || typeof entry !== "object") continue;
        const tok =
          (typeof entry.accessToken === "string" && entry.accessToken.trim()) ||
          (typeof entry.oauthToken === "string" && entry.oauthToken.trim()) ||
          "";
        if (!tok) continue;
        return {
          accessToken: tok,
          refreshToken: typeof entry.refreshToken === "string" ? entry.refreshToken.trim() : "",
          expiresAt: typeof entry.expiresAt === "number" ? entry.expiresAt : null,
          email: (typeof entry.email === "string" && entry.email.trim()) || "",
          label: (typeof entry.label === "string" && entry.label.trim()) || "",
          accountUuid:
            (typeof entry.accountUuid === "string" && entry.accountUuid.trim()) ||
            (typeof cfg.lastKnownAccountUuid === "string" && cfg.lastKnownAccountUuid.trim()) ||
            "",
          orgUuid: typeof entry.orgUuid === "string" ? entry.orgUuid.trim() : "",
          mtimeMs: st.mtimeMs || 0,
        };
      }
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeUtilizationFraction(val) {
  if (typeof val !== "number" || !Number.isFinite(val)) return null;
  const frac = val > 1 ? val / 100 : val;
  return Math.max(0, Math.min(1, frac));
}

function readClaudePlanUsageHistoryFallback(filePath = getClaudeDesktopPlanUsagePath()) {
  try {
    if (!filePath || !fs.existsSync(filePath)) return null;
    const raw = readJsonSafe(filePath, null);
    if (!raw) return null;
    const samples = Array.isArray(raw) ? raw : Array.isArray(raw.samples) ? raw.samples : [];
    if (samples.length === 0) return null;

    let latest = null;
    let latestTs = -Infinity;
    for (const s of samples) {
      if (!s || typeof s !== "object") continue;
      const ts = typeof s.t === "number" && Number.isFinite(s.t) ? s.t : null;
      if (ts !== null) {
        if (ts >= latestTs) {
          latestTs = ts;
          latest = s;
        }
      } else {
        latest = s;
      }
    }
    if (!latest) return null;

    const u = latest.u && typeof latest.u === "object" ? latest.u : latest;
    const fh = normalizeUtilizationFraction(u.fh);
    const sd = normalizeUtilizationFraction(u.sd);
    const xu = normalizeUtilizationFraction(u.xu);
    const directUtil = normalizeUtilizationFraction(u.utilization);
    const directRem =
      typeof u.remainingFraction === "number" && Number.isFinite(u.remainingFraction)
        ? Math.max(0, Math.min(1, u.remainingFraction))
        : null;

    let utilization = null;
    if (fh !== null || sd !== null) {
      utilization = Math.max(fh !== null ? fh : 0, sd !== null ? sd : 0);
    } else if (directUtil !== null) {
      utilization = directUtil;
    } else if (directRem !== null) {
      utilization = Math.max(0, Math.min(1, 1 - directRem));
    } else if (xu !== null) {
      utilization = xu;
    }

    if (utilization === null) return null;
    const remainingFraction = Math.max(0, Math.min(1, 1 - utilization));
    const resetRaw =
      latest.resetAt ||
      latest.resetsAt ||
      latest.resetTime ||
      u.resetAt ||
      u.resetsAt ||
      u.resetTime ||
      null;

    return {
      remainingFraction,
      utilization,
      resetAt: resetRaw ? String(resetRaw) : null,
      org: typeof latest.org === "string" ? latest.org : null,
      updatedAt: Number.isFinite(latestTs) && latestTs > 0 ? latestTs : null,
    };
  } catch {
    return null;
  }
}

function getClaudeDesktopQuotaSnapshot() {
  try {
    const now = Date.now();
    const seen = new Set();
    const profiles = [];
    const cooldowns = {};
    const usageMap = {};
    const historyFallback = readClaudePlanUsageHistoryFallback();

    for (const stateDir of getClaudeAccountStateDirs()) {
      const state = readJsonSafe(path.join(stateDir, "state.json"), null);
      const excludedSet = new Set(Array.isArray(state?.excluded) ? state.excluded : []);
      if (state?.cooldowns && typeof state.cooldowns === "object") {
        for (const [k, v] of Object.entries(state.cooldowns)) {
          const num = Number(v || 0);
          if (num > (cooldowns[k] || 0)) cooldowns[k] = num;
        }
      }
      if (state?.usage && typeof state.usage === "object") {
        for (const [k, v] of Object.entries(state.usage)) {
          if (v && typeof v === "object" && !usageMap[k]) usageMap[k] = v;
        }
      }

      const dirNames = [];
      const profilesDir = path.join(stateDir, "profiles");
      try {
        if (fs.existsSync(profilesDir)) {
          for (const ent of fs.readdirSync(profilesDir, { withFileTypes: true })) {
            if (!ent.isDirectory() || !PROFILE_NAME_RE.test(ent.name) || excludedSet.has(ent.name)) continue;
            const sess = readJsonSafe(path.join(profilesDir, ent.name, "session.json"));
            if (hasValidClaudeDesktopSession(sess)) {
              dirNames.push(ent.name);
            }
          }
        }
      } catch {}

      const ordered = [];
      if (Array.isArray(state?.order)) {
        for (const n of state.order) {
          if (typeof n === "string" && PROFILE_NAME_RE.test(n) && !excludedSet.has(n)) {
            if (dirNames.length === 0 || dirNames.includes(n)) {
              ordered.push(n);
            }
          }
        }
      }
      for (const n of dirNames.sort((a, b) => a.localeCompare(b))) {
        if (!ordered.includes(n)) ordered.push(n);
      }

      for (const n of ordered) {
        if (!seen.has(n)) {
          seen.add(n);
          profiles.push(n);
        }
      }
    }

    if (profiles.length === 0) {
      const backend = getClaudeDesktopBackendConfig();
      if (backend.hasToken) {
        const fallbackFrac =
          historyFallback && typeof historyFallback.remainingFraction === "number"
            ? historyFallback.remainingFraction
            : 1;
        let fallbackReset = null;
        if (historyFallback?.resetAt) {
          const parsedReset = Date.parse(historyFallback.resetAt);
          if (Number.isFinite(parsedReset) && parsedReset > now) {
            fallbackReset = new Date(parsedReset).toISOString();
          }
        }
        return {
          frac: fallbackFrac,
          resetTime: fallbackReset,
          readyCount: 1,
          totalCount: 1,
          hasAccounts: true,
          description: "Claude Desktop pool: 1/1 ready",
        };
      }
      return {
        frac: 0,
        resetTime: null,
        readyCount: 0,
        totalCount: 0,
        hasAccounts: false,
        description: "Claude Desktop pool (connect/sync Claude Desktop)",
      };
    }

    let readyCount = 0;
    let totalRemaining = 0;
    let soonestReset = null;

    for (const p of profiles) {
      const until = Number(cooldowns[p] || 0);
      const isCooledDown = until > now;
      if (!isCooledDown) {
        readyCount += 1;
      } else if (!soonestReset || until < soonestReset) {
        soonestReset = until;
      }

      const u = usageMap[p] && typeof usageMap[p] === "object" ? usageMap[p] : null;
      let rem = 1;
      if (isCooledDown) {
        rem = 0;
      } else if (u && typeof u.remainingFraction === "number" && Number.isFinite(u.remainingFraction)) {
        rem = Math.max(0, Math.min(1, u.remainingFraction));
      } else if (u && typeof u.utilization === "number" && Number.isFinite(u.utilization)) {
        const utilFrac = u.utilization > 1 ? u.utilization / 100 : u.utilization;
        rem = Math.max(0, Math.min(1, 1 - utilFrac));
      } else if (historyFallback && typeof historyFallback.remainingFraction === "number") {
        rem = historyFallback.remainingFraction;
      }
      totalRemaining += rem;

      const resetCandidate = u?.resetAt || (!u ? historyFallback?.resetAt : null);
      if (resetCandidate) {
        const parsedReset = Date.parse(String(resetCandidate));
        if (Number.isFinite(parsedReset) && parsedReset > now && (!soonestReset || parsedReset < soonestReset)) {
          soonestReset = parsedReset;
        }
      }
    }

    const frac = Math.max(0, Math.min(1, totalRemaining / profiles.length));
    return {
      frac,
      resetTime: soonestReset ? new Date(soonestReset).toISOString() : null,
      readyCount,
      totalCount: profiles.length,
      hasAccounts: true,
      description: `Claude Desktop pool: ${readyCount}/${profiles.length} ready`,
    };
  } catch {
    return {
      frac: 0,
      resetTime: null,
      readyCount: 0,
      totalCount: 0,
      hasAccounts: false,
      description: "Claude Desktop pool (connect/sync Claude Desktop)",
    };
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

function detectProjectDirFromGeminiRequest(parsed) {
  try {
    const inner = parsed?.request && typeof parsed.request === "object" ? parsed.request : parsed || {};
    const chunks = [];
    for (const p of Array.isArray(inner.systemInstruction?.parts) ? inner.systemInstruction.parts : []) {
      if (typeof p?.text === "string") chunks.push(p.text);
    }
    for (const p of Array.isArray(inner.system_instruction?.parts) ? inner.system_instruction.parts : []) {
      if (typeof p?.text === "string") chunks.push(p.text);
    }
    const blob = chunks.join("\n");
    const patterns = [
      /Command Working Directory:\s*(\/[^\s\n"'<>]+)/i,
      /Active Workspaces:\s*\n\s*-\s*(\/[^\s\n"'<>]+)/i,
      /(\/home\/[^/\s]+\/src\/[A-Za-z0-9._-]+)/,
    ];
    for (const re of patterns) {
      const m = re.exec(blob);
      if (m && m[1] && fs.existsSync(m[1]) && fs.statSync(m[1]).isDirectory()) {
        return m[1];
      }
    }
  } catch {}
  return null;
}

let cachedStickyThreadsMod = undefined;
async function loadStickyThreadsModule() {
  if (cachedStickyThreadsMod !== undefined) return cachedStickyThreadsMod;
  const { pathToFileURL } = require("url");
  const candidates = [
    path.join(__dirname, "stickyThreads.mjs"),
    path.join(__dirname, "..", "bridge", "stickyThreads.mjs"),
  ];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    try {
      cachedStickyThreadsMod = await import(pathToFileURL(p).href);
      return cachedStickyThreadsMod;
    } catch {}
  }
  cachedStickyThreadsMod = null;
  return null;
}

function detectConversationKeyFromGeminiRequest(parsed) {
  try {
    const direct =
      parsed?.conversationId ||
      parsed?.request?.conversationId ||
      parsed?.sessionId ||
      parsed?.request?.sessionId ||
      "";
    if (typeof direct === "string" && direct.trim()) return direct.trim();
    const raw = JSON.stringify(parsed || {}).slice(0, 64_000);
    const brainMatch = /\/\.gemini\/antigravity\/brain\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(raw);
    if (brainMatch) return brainMatch[1].toLowerCase();
    const convMatch = /Conversation ID:\s*([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i.exec(raw);
    if (convMatch) return convMatch[1].toLowerCase();
  } catch {}
  return "";
}

function formatGeminiTurnText(turn) {
  const textParts = [];
  for (const part of Array.isArray(turn?.parts) ? turn.parts : []) {
    if (typeof part?.text === "string" && part.text.length > 0 && !part.thought) {
      textParts.push(part.text);
    } else if (part?.functionCall && typeof part.functionCall === "object") {
      textParts.push(
        `<agy_tool_call>${JSON.stringify({ name: part.functionCall.name || "tool", args: part.functionCall.args || {} })}</agy_tool_call>`
      );
    } else if (part?.functionResponse && typeof part.functionResponse === "object") {
      const name = part.functionResponse.name || "tool";
      const resp = part.functionResponse.response;
      const body = typeof resp === "string" ? resp : JSON.stringify(resp ?? {});
      textParts.push(`<agy_tool_result name="${name}">${body.slice(0, 24_000)}</agy_tool_result>`);
    }
  }
  return textParts.join("\n").trim();
}

function translateGeminiToChatGptRequest(parsed, modelOverride = null, stickyCtx = null) {
  const inner = parsed?.request && typeof parsed.request === "object" ? parsed.request : parsed || {};
  let model = String(modelOverride || parsed?.model || inner.model || "gpt-6")
    .trim()
    .replace(/^models\//i, "");
  if (!model || /^chatgpt$/i.test(model)) model = "gpt-6";

  const isContinuing = Boolean(stickyCtx?.conversationId && stickyCtx?.parentMessageId);
  const sysParts = inner.systemInstruction?.parts || inner.system_instruction?.parts || [];
  const sysTextList = [];
  if (!isContinuing) {
    if (Array.isArray(sysParts) && sysParts.length > 0) {
      const sysText = sysParts.map((p) => p?.text || "").filter(Boolean).join("\n");
      if (sysText) sysTextList.push(sysText);
    }
    const toolDecls = [];
    for (const t of Array.isArray(inner.tools) ? inner.tools : []) {
      for (const decl of Array.isArray(t?.functionDeclarations) ? t.functionDeclarations : []) {
        if (decl && decl.name) toolDecls.push(decl);
      }
    }
    if (toolDecls.length > 0) {
      const toolSummary = toolDecls
        .map((d) => {
          const params = d.parameters ? JSON.stringify(d.parameters).slice(0, 600) : "{}";
          return `- ${d.name}: ${String(d.description || "").slice(0, 200)} params=${params}`;
        })
        .join("\n");
      sysTextList.push(
        "STRUCTURED TOOL REQUEST FORMAT: You do not execute tools yourself; you emit structured tool-request tags as plain text so the caller's IDE harness can run them for you and send back <agy_tool_result>. " +
          "Whenever a task needs one of the caller's tools below, output ONLY the exact XML tag(s) in plain text (never inside markdown code fences):\n" +
          "<agy_tool_call>{\"name\":\"TOOL_NAME\",\"args\":{...}}</agy_tool_call>\n" +
          "Caller tools you may request:\n" +
          toolSummary
      );
    }
  }

  const allContents = Array.isArray(inner.contents) ? inner.contents : [];
  const messages = [];

  if (isContinuing && allContents.length > 0) {
    // Continuing an existing ChatGPT thread: send only the newest user/tool-result turn.
    const latest = allContents[allContents.length - 1];
    const latestText = formatGeminiTurnText(latest) || "Continue.";
    messages.push({
      id: crypto.randomUUID(),
      author: { role: "user" },
      content: { content_type: "text", parts: [latestText] },
    });
  } else {
    // New ChatGPT thread: ChatGPT web /backend-api/conversation expects author.role="user"
    // (role="system" is ignored or rejected), so fold system instructions + prior transcript into one clean user turn.
    const blocks = [];
    if (sysTextList.length > 0) {
      blocks.push(`[System Instructions]\n${sysTextList.join("\n\n")}`);
    }
    if (allContents.length === 1) {
      const single = formatGeminiTurnText(allContents[0]);
      if (single) blocks.push(single);
    } else if (allContents.length > 1) {
      const historyLines = [];
      for (const turn of allContents.slice(0, -1)) {
        const who = turn?.role === "model" ? "Assistant" : "User";
        const body = formatGeminiTurnText(turn);
        if (body) historyLines.push(`${who}:\n${body}`);
      }
      if (historyLines.length > 0) {
        blocks.push(`[Conversation History]\n${historyLines.join("\n\n")}`);
      }
      const latest = formatGeminiTurnText(allContents[allContents.length - 1]);
      if (latest) blocks.push(`[Current Turn]\n${latest}`);
    }
    messages.push({
      id: crypto.randomUUID(),
      author: { role: "user" },
      content: { content_type: "text", parts: [blocks.join("\n\n") || ""] },
    });
  }

  const effortRaw =
    stickyCtx?.thinkingEffort ||
    parsed?.thinking_effort ||
    inner.thinking_effort ||
    "";
  const mappedEffort =
    effortRaw === "high" || effortRaw === "xhigh" || effortRaw === "max" || effortRaw === "extended"
      ? "extended"
      : effortRaw === "low" || effortRaw === "standard" || effortRaw === "medium"
        ? "standard"
        : "";
  const out = {
    action: "next",
    messages,
    model,
    ...(mappedEffort ? { thinking_effort: mappedEffort } : {}),
    parent_message_id: stickyCtx?.parentMessageId || crypto.randomUUID(),
    timezone_offset_min: new Date().getTimezoneOffset(),
    history_and_training_disabled: false,
    conversation_mode: { kind: "primary_assistant" },
    force_paragen: false,
    force_rate_limit: false,
  };
  if (isContinuing) {
    out.conversation_id = stickyCtx.conversationId;
  }
  return out;
}

function extractChatGptThreadMeta(ev, currentConvId, currentAssistantMsgId) {
  let conversationId = currentConvId || null;
  let assistantMsgId = currentAssistantMsgId || null;
  if (!ev || typeof ev !== "object") return { conversationId, assistantMsgId };

  const pickConv = (v) => {
    if (typeof v === "string" && v.trim()) conversationId = v.trim();
  };
  const pickMsg = (msg) => {
    if (!msg || typeof msg !== "object") return;
    if (msg.author?.role === "assistant" && typeof msg.id === "string" && msg.id.trim()) {
      assistantMsgId = msg.id.trim();
    }
  };

  pickConv(ev.conversation_id);
  pickMsg(ev.message);
  if (ev.v && typeof ev.v === "object" && !Array.isArray(ev.v)) {
    pickConv(ev.v.conversation_id);
    pickMsg(ev.v.message);
  }
  if (Array.isArray(ev.v)) {
    for (const patch of ev.v) {
      if (!patch || typeof patch !== "object") continue;
      if (patch.p === "/conversation_id") pickConv(patch.v);
      if (patch.p === "/message") pickMsg(patch.v);
    }
  }
  return { conversationId, assistantMsgId };
}

function extractChatGptSseDelta(ev, lastText) {
  if (!ev || typeof ev !== "object") return { delta: "", nextText: lastText };

  if (ev.message && typeof ev.message === "object") {
    const role = ev.message.author?.role;
    if (role && role !== "assistant") return { delta: "", nextText: lastText };
    const parts = ev.message.content?.parts;
    if (Array.isArray(parts)) {
      const fullText = parts.filter((x) => typeof x === "string").join("");
      if (fullText.length > lastText.length && fullText.startsWith(lastText)) {
        return { delta: fullText.slice(lastText.length), nextText: fullText };
      }
      if (fullText && fullText !== lastText && !lastText) {
        return { delta: fullText, nextText: fullText };
      }
    }
    return { delta: "", nextText: lastText };
  }

  if (typeof ev.v === "string" && (ev.o === "append" || !ev.p || String(ev.p).includes("/content/parts"))) {
    return { delta: ev.v, nextText: lastText + ev.v };
  }

  if (ev.v && typeof ev.v === "object" && !Array.isArray(ev.v) && ev.v.message) {
    return extractChatGptSseDelta({ message: ev.v.message }, lastText);
  }

  if (Array.isArray(ev.v)) {
    let delta = "";
    let nextText = lastText;
    for (const op of ev.v) {
      if (!op || typeof op !== "object") continue;
      if (typeof op.v === "string" && (op.o === "append" || String(op.p || "").includes("/content/parts"))) {
        delta += op.v;
        nextText += op.v;
      }
    }
    return { delta, nextText };
  }

  return { delta: "", nextText: lastText };
}

// Pure-JS FIPS-202 SHA3-512 fallback for Electron (BoringSSL omits sha3-512).
const KECCAK_RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
  0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
  0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
  0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
  0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];
const KECCAK_ROTC = [1, 3, 6, 10, 15, 21, 28, 36, 45, 55, 2, 14, 27, 41, 56, 8, 25, 43, 62, 18, 39, 61, 20, 44];
const KECCAK_PILN = [10, 7, 11, 17, 18, 3, 5, 16, 8, 21, 24, 4, 15, 23, 19, 13, 12, 2, 20, 14, 22, 9, 6, 1];
const MASK64 = 0xffffffffffffffffn;

function rotl64(x, s) {
  const n = BigInt(s);
  return ((x << n) | (x >> (64n - n))) & MASK64;
}

function keccakF1600(st) {
  const bc = new BigUint64Array(5);
  for (let round = 0; round < 24; round += 1) {
    for (let i = 0; i < 5; i += 1) {
      bc[i] = st[i] ^ st[i + 5] ^ st[i + 10] ^ st[i + 15] ^ st[i + 20];
    }
    for (let i = 0; i < 5; i += 1) {
      const t = bc[(i + 4) % 5] ^ rotl64(bc[(i + 1) % 5], 1);
      for (let j = 0; j < 25; j += 5) st[j + i] ^= t;
    }
    let t = st[1];
    for (let i = 0; i < 24; i += 1) {
      const j = KECCAK_PILN[i];
      bc[0] = st[j];
      st[j] = rotl64(t, KECCAK_ROTC[i]);
      t = bc[0];
    }
    for (let j = 0; j < 25; j += 5) {
      for (let i = 0; i < 5; i += 1) bc[i] = st[j + i];
      for (let i = 0; i < 5; i += 1) {
        st[j + i] ^= (~bc[(i + 1) % 5] & MASK64) & bc[(i + 2) % 5];
      }
    }
    st[0] ^= KECCAK_RC[round];
  }
}

function sha3_512PureHex(inputStr) {
  const rate = 72; // SHA3-512 rate = 576 bits = 72 bytes
  const msg = Buffer.from(inputStr, "utf8");
  const st = new BigUint64Array(25);
  const block = Buffer.alloc(rate);
  let off = 0;
  while (off + rate <= msg.length) {
    for (let i = 0; i < 9; i += 1) {
      st[i] ^= msg.readBigUInt64LE(off + i * 8);
    }
    keccakF1600(st);
    off += rate;
  }
  block.fill(0);
  const rem = msg.length - off;
  if (rem > 0) msg.copy(block, 0, off);
  block[rem] ^= 0x06; // FIPS-202 SHA-3 domain separator
  block[rate - 1] ^= 0x80;
  for (let i = 0; i < 9; i += 1) {
    st[i] ^= block.readBigUInt64LE(i * 8);
  }
  keccakF1600(st);
  const out = Buffer.alloc(64);
  for (let i = 0; i < 8; i += 1) {
    out.writeBigUInt64LE(st[i], i * 8);
  }
  return out.toString("hex");
}

let nativeSha3Supported = null;
function sha3_512Hex(inputStr) {
  if (nativeSha3Supported !== false) {
    try {
      const h = crypto.createHash("sha3-512").update(inputStr).digest("hex");
      nativeSha3Supported = true;
      return h;
    } catch {
      nativeSha3Supported = false;
    }
  }
  return sha3_512PureHex(inputStr);
}

function solveChatGptSentinelPow(seed, difficulty) {
  const s = String(seed || "");
  const diff = String(difficulty || "0");
  const diffLen = diff.length;
  const config = [
    3000,
    new Date().toString(),
    4294705152,
    0,
    CHROME_USER_AGENT,
    "",
    "",
    "en-US",
    "en-US",
    0,
    "webkitGetUserMedia",
    "location",
    "ontouchstart",
    28,
    Math.random(),
    0,
  ];

  const t0 = Date.now();
  for (let i = 0; i < 400000; i++) {
    config[3] = i;
    config[9] = Date.now() - t0;
    const b64 = Buffer.from(JSON.stringify(config)).toString("base64");
    const h = sha3_512Hex(s + b64);
    if (h.slice(0, diffLen) <= diff) return `gAAAAAB${b64}`;
  }
  return `gAAAAABwQ8Lk5FbGpA2NcR9dShT6gYjU7VxZ4D${Buffer.from(JSON.stringify(config)).toString("base64")}`;
}

async function fetchChatGptSentinelHeaders(accessToken, cookieHeader, oaiDid) {
  let initPow = "";
  try {
    initPow = solveChatGptSentinelPow(`0.${Math.random()}`, "0");
  } catch {
    initPow = "";
  }
  const bodyBuf = Buffer.from(JSON.stringify({ p: initPow }), "utf8");
  const sentinelJson = await new Promise((resolve) => {
    const req = https.request(
      {
        hostname: "chatgpt.com",
        port: 443,
        path: "/backend-api/sentinel/chat-requirements",
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(bodyBuf.length),
          Authorization: `Bearer ${accessToken}`,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          "oai-device-id": oaiDid,
          "oai-language": "en-US",
          "User-Agent": CHROME_USER_AGENT,
          Origin: "https://chatgpt.com",
          Referer: "https://chatgpt.com/",
        },
        timeout: 15_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
          } catch {
            resolve(null);
          }
        });
      }
    );
    req.on("error", () => resolve(null));
    req.on("timeout", () => {
      req.destroy();
      resolve(null);
    });
    req.write(bodyBuf);
    req.end();
  });
  const out = {
    "oai-device-id": oaiDid,
    "oai-language": "en-US",
  };
  if (sentinelJson?.token) {
    out["OpenAI-Sentinel-Chat-Requirements-Token"] = String(sentinelJson.token);
  }
  if (sentinelJson?.proofofwork?.required && sentinelJson.proofofwork.seed) {
    out["OpenAI-Sentinel-Proof-Token"] = solveChatGptSentinelPow(
      sentinelJson.proofofwork.seed,
      sentinelJson.proofofwork.difficulty || "0"
    );
  }
  return out;
}

function extractAgyToolCallsFromText(text) {
  const toolCalls = [];
  const cleanText = String(text || "").replace(
    /<agy_tool_call>\s*([\s\S]*?)\s*<\/agy_tool_call>/gi,
    (_m, inner) => {
      try {
        const obj = JSON.parse(inner);
        if (obj && typeof obj.name === "string" && obj.name.trim()) {
          toolCalls.push({
            functionCall: {
              id: `call_${crypto.randomBytes(6).toString("hex")}`,
              name: obj.name.trim(),
              args: obj.args && typeof obj.args === "object" ? obj.args : {},
            },
          });
        }
      } catch {}
      return "";
    }
  );
  return { cleanText: cleanText.trim(), toolCalls };
}

async function forwardToChatGptWeb(reqUrl, reqBody, session, clientRes, agenticCfg = null) {
  let pathname = "";
  try {
    pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
  } catch {
    return false;
  }
  const isStream = pathname.endsWith(":streamGenerateContent");
  const isGenerate = pathname.endsWith(":generateContent");
  if (!isStream && !isGenerate) return false;

  let parsed = {};
  try {
    parsed = reqBody && reqBody.length ? JSON.parse(reqBody.toString("utf8")) : {};
  } catch {
    return false;
  }

  const cookieHeader =
    (typeof session?.cookieHeader === "string" && session.cookieHeader.trim()) ||
    buildCookieHeaderFromList(session?.cookies);
  const oaiDidCookie = Array.isArray(session?.cookies)
    ? session.cookies.find((c) => c?.name === "oai-did")?.value
    : null;
  const oaiDid = String(oaiDidCookie || crypto.randomUUID());
  let accessToken = typeof session?.accessToken === "string" ? session.accessToken.trim() : "";

  const refreshAccessToken = async () => {
    if (!cookieHeader) return "";
    try {
      const auth = await fetchChatGptAuthSession(cookieHeader);
      if (auth?.accessToken && typeof auth.accessToken === "string" && auth.accessToken.trim()) {
        const tok = auth.accessToken.trim();
        if (session && typeof session === "object") session.accessToken = tok;
        return tok;
      }
    } catch {}
    return "";
  };

  if (!accessToken && cookieHeader) {
    accessToken = await refreshAccessToken();
  }
  if (!accessToken) return false;

  const projectDir = detectProjectDirFromGeminiRequest(parsed) || getHome();
  const convKey = detectConversationKeyFromGeminiRequest(parsed);
  const stickyMod = await loadStickyThreadsModule();
  const stickyStore = stickyMod?.StickyThreadStore ? new stickyMod.StickyThreadStore({ homeDir: getHome() }) : null;
  const accountBase = String(session?.email || session?.profileName || "default").trim() || "default";
  const stickyAccountKey = convKey ? `${accountBase}::${convKey}` : accountBase;
  const configuredEffort = String(
    agenticCfg?.activeProviderModel?.thinkingEffort || agenticCfg?.chatgpt?.thinkingEffort || ""
  ).trim();
  let stickyCtx = {
    persist: true,
    conversationId: null,
    parentMessageId: null,
    thinkingEffort: configuredEffort,
  };
  if (stickyStore && projectDir) {
    try {
      const existing = stickyStore.read(projectDir, "chatgpt", stickyAccountKey);
      if (existing?.thread?.conversationId) {
        stickyCtx.conversationId = existing.thread.conversationId;
        stickyCtx.parentMessageId = existing.thread.parentMessageId || null;
      }
    } catch {}
  }

  const attemptRequest = async (token, allowRetryOn401, activeStickyCtx) => {
    const reqPayloadObj = translateGeminiToChatGptRequest(parsed, null, activeStickyCtx);
    const convBuf = Buffer.from(JSON.stringify(reqPayloadObj), "utf8");
    const sentinelHeaders = await fetchChatGptSentinelHeaders(token, cookieHeader, oaiDid);
    return new Promise((resolve) => {
      const headers = {
        "Content-Type": "application/json",
        "Content-Length": String(convBuf.length),
        Accept: "text/event-stream",
        "Accept-Encoding": "identity",
        Authorization: `Bearer ${token}`,
        "User-Agent": CHROME_USER_AGENT,
        Origin: "https://chatgpt.com",
        Referer: "https://chatgpt.com/",
        ...sentinelHeaders,
      };
      if (cookieHeader) headers.Cookie = cookieHeader;

      const upReq = https.request(
        {
          hostname: "chatgpt.com",
          port: 443,
          path: "/backend-api/conversation",
          method: "POST",
          headers,
          timeout: 120_000,
        },
        (upRes) => {
          const status = upRes.statusCode || 502;
          if (status === 401 && allowRetryOn401 && cookieHeader) {
            upRes.resume();
            resolve({ retry401: true });
            return;
          }
          if ((status === 404 || status === 400 || status === 422) && activeStickyCtx?.conversationId) {
            upRes.resume();
            resolve({ retryFreshThread: true, status });
            return;
          }
          if (status < 200 || status >= 300) {
            upRes.resume();
            resolve({ ok: false, status });
            return;
          }

          let sseBuf = "";
          let lastText = "";
          let visibleStreamBuf = "";
          let insideToolTag = false;
          let seenConversationId = activeStickyCtx?.conversationId || null;
          let seenAssistantMsgId = activeStickyCtx?.parentMessageId || null;
          let headersWritten = false;
          let finished = false;

          const ensureStreamHeaders = () => {
            if (isStream && !headersWritten && !clientRes.headersSent) {
              headersWritten = true;
              clientRes.writeHead(200, {
                "Content-Type": "text/event-stream; charset=utf-8",
                "Cache-Control": "no-cache",
              });
            }
          };

          const emitGeminiParts = (parts, finishReason = null) => {
            const candidate = {
              content: { role: "model", parts },
              index: 0,
            };
            if (finishReason) candidate.finishReason = finishReason;
            const wrapped = { response: { candidates: [candidate] } };
            ensureStreamHeaders();
            clientRes.write(`data: ${JSON.stringify(wrapped)}\n\n`);
          };

          const OPEN_TAG = "<agy_tool_call>";
          const CLOSE_TAG = "</agy_tool_call>";

          const pushVisibleDelta = (chunkText) => {
            if (!chunkText || !isStream || finished) return;
            visibleStreamBuf += chunkText;
            while (visibleStreamBuf.length > 0) {
              if (insideToolTag) {
                const closeIdx = visibleStreamBuf.indexOf(CLOSE_TAG);
                if (closeIdx === -1) {
                  // Keep tail in case closing tag is split across chunks.
                  if (visibleStreamBuf.length > CLOSE_TAG.length) {
                    visibleStreamBuf = visibleStreamBuf.slice(-CLOSE_TAG.length);
                  }
                  break;
                }
                visibleStreamBuf = visibleStreamBuf.slice(closeIdx + CLOSE_TAG.length);
                insideToolTag = false;
                continue;
              }
              const openIdx = visibleStreamBuf.indexOf(OPEN_TAG);
              if (openIdx !== -1) {
                const before = visibleStreamBuf.slice(0, openIdx);
                if (before) emitGeminiParts([{ text: before }], null);
                visibleStreamBuf = visibleStreamBuf.slice(openIdx + OPEN_TAG.length);
                insideToolTag = true;
                continue;
              }
              // Hold back any suffix that could be the start of <agy_tool_call>.
              let hold = 0;
              const maxCheck = Math.min(OPEN_TAG.length - 1, visibleStreamBuf.length);
              for (let k = maxCheck; k >= 1; k -= 1) {
                if (OPEN_TAG.startsWith(visibleStreamBuf.slice(-k))) {
                  hold = k;
                  break;
                }
              }
              const flushable = hold > 0 ? visibleStreamBuf.slice(0, -hold) : visibleStreamBuf;
              if (flushable) emitGeminiParts([{ text: flushable }], null);
              visibleStreamBuf = hold > 0 ? visibleStreamBuf.slice(-hold) : "";
              break;
            }
          };

          const finishStream = () => {
            if (!isStream || finished) return;
            finished = true;
            if (!insideToolTag && visibleStreamBuf) {
              emitGeminiParts([{ text: visibleStreamBuf }], null);
              visibleStreamBuf = "";
            }
            const { toolCalls } = extractAgyToolCallsFromText(lastText);
            if (toolCalls.length > 0) {
              emitGeminiParts(toolCalls, "STOP");
            } else {
              emitGeminiParts([], "STOP");
            }
            clientRes.end();
          };

          const processLine = (line) => {
            const trimmed = line.trim();
            if (!trimmed.startsWith("data:")) return;
            const dataStr = trimmed.slice(5).trim();
            if (!dataStr) return;
            if (dataStr === "[DONE]") {
              finishStream();
              return;
            }
            try {
              const ev = JSON.parse(dataStr);
              const meta = extractChatGptThreadMeta(ev, seenConversationId, seenAssistantMsgId);
              seenConversationId = meta.conversationId;
              seenAssistantMsgId = meta.assistantMsgId;
              if (typeof ev.error === "string" && ev.error.trim() && !lastText) {
                lastText = `ChatGPT error (${ev.error_code || "limit"}): ${ev.error.trim()}`;
                if (isStream && !finished) emitGeminiParts([{ text: lastText }], null);
              }
              const { delta, nextText } = extractChatGptSseDelta(ev, lastText);
              lastText = nextText;
              if (delta) pushVisibleDelta(delta);
            } catch {}
          };

          upRes.on("data", (chunk) => {
            sseBuf += chunk.toString("utf8");
            const lines = sseBuf.split(/\r?\n/);
            sseBuf = lines.pop() || "";
            for (const line of lines) processLine(line);
          });

          upRes.on("end", () => {
            if (sseBuf.trim()) processLine(sseBuf);
            if (stickyStore && projectDir && seenConversationId) {
              try {
                stickyStore.save(projectDir, "chatgpt", stickyAccountKey, {
                  conversationId: seenConversationId,
                  parentMessageId: seenAssistantMsgId || undefined,
                  model: reqPayloadObj.model,
                });
              } catch {}
            }
            if (isStream) {
              finishStream();
            } else {
              const { cleanText, toolCalls } = extractAgyToolCallsFromText(lastText);
              const parts = [];
              if (cleanText) parts.push({ text: cleanText });
              for (const tc of toolCalls) parts.push(tc);
              if (parts.length === 0) parts.push({ text: "" });
              const wrapped = {
                response: {
                  candidates: [
                    {
                      content: { role: "model", parts },
                      finishReason: "STOP",
                      index: 0,
                    },
                  ],
                },
              };
              const outBuf = Buffer.from(JSON.stringify(wrapped), "utf8");
              clientRes.writeHead(200, {
                "Content-Type": "application/json; charset=utf-8",
                "Content-Length": String(outBuf.length),
              });
              clientRes.end(outBuf);
            }
            resolve({ ok: true });
          });

          upRes.on("error", () => {
            if (isStream && headersWritten && !clientRes.writableEnded) {
              clientRes.end();
            }
            resolve({ ok: headersWritten });
          });
        }
      );

      upReq.on("error", () => resolve({ ok: false }));
      upReq.on("timeout", () => {
        upReq.destroy();
        resolve({ ok: false });
      });
      upReq.write(convBuf);
      upReq.end();
    });
  };

  let activeCtx = stickyCtx;
  let result = await attemptRequest(accessToken, true, activeCtx);
  if (result.retry401) {
    const freshToken = await refreshAccessToken();
    if (!freshToken) return false;
    accessToken = freshToken;
    result = await attemptRequest(accessToken, false, activeCtx);
  }
  if (result.retryFreshThread) {
    activeCtx = { persist: true, conversationId: null, parentMessageId: null, thinkingEffort: configuredEffort };
    result = await attemptRequest(accessToken, false, activeCtx);
  }
  return Boolean(result.ok);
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

function buildMakerSuiteRpcPayload(parsedReq, fallbackModel = "gemini-2.5-pro") {
  const innerRaw =
    parsedReq?.request && typeof parsedReq.request === "object" ? parsedReq.request : parsedReq || {};
  const sanitized = sanitizeAiStudioRequest(innerRaw);
  const mappedModel = mapModelToAiStudio(parsedReq?.model || innerRaw?.model, fallbackModel);
  const modelResource = mappedModel.startsWith("models/") ? mappedModel : `models/${mappedModel}`;
  const out = {
    model: modelResource,
    contents: Array.isArray(sanitized.contents) ? sanitized.contents : [],
  };
  const sysInstr = sanitized.systemInstruction || sanitized.system_instruction;
  if (sysInstr && typeof sysInstr === "object") {
    out.systemInstruction = sysInstr;
  }
  if (Array.isArray(sanitized.tools) && sanitized.tools.length > 0) {
    out.tools = sanitized.tools;
  }
  if (sanitized.toolConfig && typeof sanitized.toolConfig === "object") {
    out.toolConfig = sanitized.toolConfig;
  }
  if (sanitized.generationConfig && typeof sanitized.generationConfig === "object") {
    out.generationConfig = sanitized.generationConfig;
  }
  return out;
}

function parseMakerSuiteRpcResponse(rawData) {
  if (!rawData) {
    return { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] };
  }
  if (typeof rawData === "string") {
    try {
      rawData = JSON.parse(rawData);
    } catch {
      return {
        candidates: [{ content: { role: "model", parts: [{ text: rawData }] }, finishReason: "STOP" }],
      };
    }
  }
  const obj = rawData?.response && typeof rawData.response === "object" ? rawData.response : rawData;
  if (obj && typeof obj === "object" && !Array.isArray(obj) && Array.isArray(obj.candidates)) {
    return {
      candidates: obj.candidates.map((cand) => {
        const rawParts = Array.isArray(cand?.content?.parts) ? cand.content.parts : [];
        const parts = [];
        for (const p of rawParts) {
          if (!p || typeof p !== "object") continue;
          const partOut = {};
          if (typeof p.text === "string") partOut.text = p.text;
          if (p.thought === true) partOut.thought = true;
          if (typeof p.thoughtSignature === "string") partOut.thoughtSignature = p.thoughtSignature;
          if (p.functionCall && typeof p.functionCall === "object") {
            partOut.functionCall = {
              ...(p.functionCall.id ? { id: p.functionCall.id } : {}),
              name: String(p.functionCall.name || ""),
              args: p.functionCall.args && typeof p.functionCall.args === "object" ? p.functionCall.args : {},
            };
          }
          if (Object.keys(partOut).length > 0) parts.push(partOut);
        }
        return {
          content: { role: cand?.content?.role || "model", parts },
          finishReason: cand?.finishReason || "STOP",
        };
      }),
      ...(obj.usageMetadata ? { usageMetadata: obj.usageMetadata } : {}),
    };
  }

  // Handle Alkali protobuf-array encoded responses by walking nested arrays for text, thoughts, and function calls.
  if (Array.isArray(rawData)) {
    const parts = [];
    const walk = (node) => {
      if (!node) return;
      if (Array.isArray(node)) {
        if (typeof node[0] === "string" && node[0].length > 0 && node.length <= 4 && typeof node[1] !== "string") {
          const isThought = node.includes(true) || node[2] === 1;
          parts.push(isThought ? { text: node[0], thought: true } : { text: node[0] });
          return;
        }
        for (const item of node) walk(item);
      } else if (typeof node === "object") {
        if (node.functionCall && typeof node.functionCall === "object") {
          parts.push({
            functionCall: {
              ...(node.functionCall.id ? { id: node.functionCall.id } : {}),
              name: String(node.functionCall.name || ""),
              args: node.functionCall.args && typeof node.functionCall.args === "object" ? node.functionCall.args : {},
            },
          });
        } else if (typeof node.text === "string") {
          parts.push(node.thought ? { text: node.text, thought: true } : { text: node.text });
        }
      }
    };
    walk(rawData);
    return {
      candidates: [{ content: { role: "model", parts }, finishReason: "STOP" }],
    };
  }

  return { candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }] };
}

function callAiStudioWebRpc(session, parsedReq, opts = {}) {
  return new Promise((resolve, reject) => {
    const payload = buildMakerSuiteRpcPayload(parsedReq, session?.model || "gemini-2.5-pro");
    let headers;
    try {
      headers = buildAiStudioWebHeaders(session, opts);
    } catch (err) {
      reject(err);
      return;
    }
    const outBody = Buffer.from(JSON.stringify(payload), "utf8");
    const u = new URL(opts.rpcUrl || AI_STUDIO_WEB_RPC_URL);
    const req = https.request(
      {
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method: "POST",
        headers: {
          ...headers,
          "Content-Length": String(outBody.length),
        },
        timeout: opts.timeoutMs || 60_000,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const status = res.statusCode || 502;
          const rawText = Buffer.concat(chunks).toString("utf8");
          if (status === 401 || status === 403) {
            const err = new Error("AI Studio web session expired: click Sign in to Google AI Studio to refresh");
            err.statusCode = status;
            reject(err);
            return;
          }
          if (status < 200 || status >= 300) {
            const err = new Error(`Google AI Studio web RPC HTTP ${status}: ${rawText.slice(0, 400)}`);
            err.statusCode = status;
            reject(err);
            return;
          }
          try {
            const cleaned = rawText.replace(/^\)\]\}'\s*/, "");
            const parsed = JSON.parse(cleaned);
            resolve(parseMakerSuiteRpcResponse(parsed));
          } catch {
            resolve(parseMakerSuiteRpcResponse(rawText));
          }
        });
      }
    );
    req.on("timeout", () => req.destroy(new Error("Google AI Studio web RPC timed out")));
    req.on("error", reject);
    req.write(outBody);
    req.end();
  });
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
          currentTier: { id: "google-ai-studio-web", name: "Google AI Studio (Web Session)" },
          cloudaicompanionProject: "ai-studio-web",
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

    const session = aiStudio?.session || aiStudio;
    if (!session || !extractAiStudioSapisid(session)) {
      const errBuf = Buffer.from(
        JSON.stringify({
          error: {
            code: 401,
            message: "AI Studio web session expired: click Sign in to Google AI Studio to refresh",
            status: "UNAUTHENTICATED",
          },
        }),
        "utf8"
      );
      clientRes.writeHead(401, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(errBuf.length),
        "X-Agy-AiStudio-Fallback": "1",
      });
      clientRes.end(errBuf);
      resolve(true);
      return;
    }

    let parsed = {};
    try {
      parsed = reqBody && reqBody.length ? JSON.parse(reqBody.toString("utf8")) : {};
    } catch {
      resolve(false);
      return;
    }

    callAiStudioWebRpc(session, parsed)
      .then((geminiResp) => {
        if (isStream) {
          clientRes.writeHead(200, {
            "Content-Type": "text/event-stream; charset=utf-8",
            "Cache-Control": "no-cache",
            "X-Agy-AiStudio-Fallback": "1",
          });
          clientRes.write(`data: ${JSON.stringify({ response: geminiResp })}\n\n`);
          clientRes.end();
          resolve(true);
          return;
        }
        const finalBuf = Buffer.from(JSON.stringify({ response: geminiResp }), "utf8");
        clientRes.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(finalBuf.length),
          "X-Agy-AiStudio-Fallback": "1",
        });
        clientRes.end(finalBuf);
        resolve(true);
      })
      .catch((err) => {
        const status = Number(err?.statusCode) || 502;
        const errBuf = Buffer.from(
          JSON.stringify({
            error: {
              code: status,
              message: err?.message || "Google AI Studio web session request failed",
              status: status === 401 || status === 403 ? "UNAUTHENTICATED" : "INTERNAL",
            },
          }),
          "utf8"
        );
        clientRes.writeHead(status, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(errBuf.length),
          "X-Agy-AiStudio-Fallback": "1",
        });
        clientRes.end(errBuf);
        resolve(true);
      });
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
  const claudeDesktopEnabled = getClaudeDesktopBackendConfig().enabled;
  const claudeQuota = claudeDesktopEnabled ? getClaudeDesktopQuotaSnapshot() : null;
  if (endpointKind === "summary") {
    let groups = Array.isArray(summary.mergedGroups) ? summary.mergedGroups : [];
    let strippedClaudeGroup = false;
    if (claudeDesktopEnabled) {
      const nextGroups = [];
      for (const g of groups) {
        const dn = String(g.displayName || "");
        if (dn === "Claude Desktop") {
          nextGroups.push(g);
          continue;
        }
        if (/claude|anthropic/i.test(dn)) {
          strippedClaudeGroup = true;
          continue;
        }
        const origBuckets = Array.isArray(g.buckets) ? g.buckets : [];
        const filteredBuckets = origBuckets.filter(
          (b) =>
            !/claude|anthropic/i.test(String(b.bucketId || "")) &&
            !/claude|anthropic/i.test(String(b.displayName || ""))
        );
        if (filteredBuckets.length < origBuckets.length) {
          strippedClaudeGroup = true;
        }
        if (filteredBuckets.length > 0) {
          nextGroups.push({ ...g, buckets: filteredBuckets });
        }
      }
      groups = nextGroups;
      if (strippedClaudeGroup && !groups.some((g) => String(g.displayName || "") === "Claude Desktop")) {
        const frac = typeof claudeQuota?.frac === "number" ? Math.max(0, Math.min(1, claudeQuota.frac)) : 0;
        const desc = claudeQuota?.description || "Claude Desktop pool (connect/sync Claude Desktop)";
        groups.push({
          displayName: "Claude Desktop",
          description: desc,
          buckets: [
            {
              bucketId: "claude-desktop",
              displayName: "Claude",
              window: "session",
              resetTime: claudeQuota?.resetTime || null,
              description: desc,
              disabled: false,
              combinedRemainingFraction: frac,
            },
          ],
        });
      }
    }
    const chatgptCfg = getChatGptBackendConfig();
    const hasChatGptAccount =
      chatgptCfg.enabled &&
      (Boolean(summary.chatgptUsage?.hasAccounts) ||
        chatgptCfg.hasSession ||
        summary.accounts.some((a) => a && a.authMethod === "chatgpt"));
    const chatgptQuota = hasChatGptAccount
      ? summary.chatgptUsage?.hasAccounts
        ? summary.chatgptUsage
        : getChatGptWebQuotaSnapshot(chatgptCfg.session)
      : null;
    if (chatgptQuota?.hasAccounts && !groups.some((g) => String(g.displayName || "") === "ChatGPT (Web)")) {
      groups = [
        ...groups,
        {
          displayName: "ChatGPT (Web)",
          description: chatgptQuota.description,
          buckets: [
            {
              bucketId: "chatgpt",
              displayName: chatgptQuota.planTier ? `ChatGPT ${chatgptQuota.planTier}` : "ChatGPT",
              window: "web",
              resetTime: chatgptQuota.resetTime || null,
              description: chatgptQuota.description,
              disabled: false,
              combinedRemainingFraction: chatgptQuota.frac,
            },
          ],
        },
      ];
    }
    if (groups.length === 0) return null;
    const out = {
      groups: groups.map((g) => ({
        displayName: g.displayName,
        description:
          String(g.displayName || "") === "Claude Desktop" && claudeQuota?.description
            ? claudeQuota.description
            : g.description || "",
        buckets: (g.buckets || []).map((b) => {
          const isClaudeGroup = String(g.displayName || "") === "Claude Desktop";
          const desc = isClaudeGroup && claudeQuota?.description
            ? claudeQuota.description
            : typeof b.description === "string" && b.description.trim()
              ? b.description.trim()
              : buildMergedBucketDescription(b, nowMs);
          const item = {
            bucketId: b.bucketId,
            displayName: b.displayName,
            window: b.window,
            resetTime: (isClaudeGroup ? claudeQuota?.resetTime || b.resetTime : b.resetTime) || undefined,
            description: desc || undefined,
            remainingFraction:
              isClaudeGroup && typeof claudeQuota?.frac === "number"
                ? Math.max(0, Math.min(1, claudeQuota.frac))
                : b.combinedRemainingFraction,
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
    const chatgptCfg = getChatGptBackendConfig();
    const hasChatGptAccount =
      chatgptCfg.enabled &&
      (Boolean(summary.chatgptUsage?.hasAccounts) ||
        chatgptCfg.hasSession ||
        summary.accounts.some((a) => a && a.authMethod === "chatgpt"));
    const chatgptQuota = hasChatGptAccount
      ? summary.chatgptUsage?.hasAccounts
        ? summary.chatgptUsage
        : getChatGptWebQuotaSnapshot(chatgptCfg.session)
      : null;

    const buckets = [];
    const seenIds = new Set();
    for (const m of models) {
      if (!m || !m.modelId) continue;
      seenIds.add(String(m.modelId).toLowerCase());
      const isClaude = /claude|anthropic/i.test(String(m.modelId || ""));
      if (claudeDesktopEnabled && isClaude) {
        const frac = typeof claudeQuota?.frac === "number" ? claudeQuota.frac : 0;
        buckets.push({
          modelId: m.modelId,
          tokenType: "REQUESTS",
          remainingFraction: Math.max(0, Math.min(1, frac)),
          resetTime: claudeQuota?.resetTime || undefined,
        });
        continue;
      }
      buckets.push({
        modelId: m.modelId,
        tokenType: "REQUESTS",
        remainingFraction:
          typeof m.bestRemainingFraction === "number"
            ? m.bestRemainingFraction
            : m.combinedRemainingFraction,
        resetTime: m.resetTime || undefined,
      });
    }

    if (chatgptQuota?.hasAccounts) {
      const cgFrac = typeof chatgptQuota.frac === "number" ? Math.max(0, Math.min(1, chatgptQuota.frac)) : 1;
      const cgModels = normalizeModelList(
        Array.isArray(chatgptQuota.models) && chatgptQuota.models.length > 0
          ? chatgptQuota.models
          : FALLBACK_CHATGPT_MODELS
      );
      for (const cgModel of cgModels) {
        const lower = cgModel.id.toLowerCase();
        if (seenIds.has(lower)) continue;
        seenIds.add(lower);
        buckets.push({
          modelId: cgModel.id,
          tokenType: "REQUESTS",
          remainingFraction: cgFrac,
          ...(chatgptQuota.resetTime ? { resetTime: chatgptQuota.resetTime } : {}),
        });
      }
    }

    if (buckets.length === 0) return null;
    return { buckets };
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
  const claudeDesktopEnabled = getClaudeDesktopBackendConfig().enabled;
  const claudeQuota = claudeDesktopEnabled ? getClaudeDesktopQuotaSnapshot() : null;
  const chatgptCfg = getChatGptBackendConfig();
  const chatgptEnabled = chatgptCfg.enabled && chatgptCfg.hasSession;
  const chatgptQuota = chatgptEnabled
    ? summary?.chatgptUsage?.hasAccounts
      ? summary.chatgptUsage
      : getChatGptWebQuotaSnapshot(chatgptCfg.session)
    : null;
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
    if (!modelObj || typeof modelObj !== "object") continue;
    if (typeof modelObj.displayName === "string" && modelObj.displayName.trim()) {
      modelObj.displayName = cleanModelDisplayLabel(modelObj.displayName, modelId);
    }
    if (!modelObj.quotaInfo) continue;
    const lower = modelId.toLowerCase();

    // When Claude Desktop backend owns Claude models, never inherit Google Antigravity's built-in Claude quota.
    if (claudeDesktopEnabled && (lower.includes("claude") || lower.includes("anthropic"))) {
      const frac = typeof claudeQuota?.frac === "number" ? claudeQuota.frac : 0;
      const nextQuota = {
        ...modelObj.quotaInfo,
        remainingFraction: Math.max(0, Math.min(1, frac)),
      };
      if (claudeQuota?.resetTime) {
        nextQuota.resetTime = claudeQuota.resetTime;
      } else {
        delete nextQuota.resetTime;
      }
      modelObj.quotaInfo = nextQuota;
      continue;
    }

    if (chatgptEnabled && /^gpt-|^o[134](-|$)|^chatgpt/i.test(modelId)) {
      const cgFrac = typeof chatgptQuota?.frac === "number" ? Math.max(0, Math.min(1, chatgptQuota.frac)) : 1;
      const nextQuota = {
        ...modelObj.quotaInfo,
        remainingFraction: cgFrac,
      };
      if (chatgptQuota?.resetTime) {
        nextQuota.resetTime = chatgptQuota.resetTime;
      } else {
        delete nextQuota.resetTime;
      }
      modelObj.quotaInfo = nextQuota;
      continue;
    }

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

    const grp = lower.includes("gemini")
      ? bestGemini
      : lower.includes("claude") || lower.includes("gpt")
        ? bestThirdParty
        : null;
    if (grp && typeof grp.frac === "number" && grp.frac > bestFrac) {
      bestFrac = grp.frac;
      if (grp.resetTime) bestReset = grp.resetTime;
    }

    modelObj.quotaInfo = {
      ...modelObj.quotaInfo,
      remainingFraction: Math.max(0, Math.min(1, bestFrac)),
      ...(bestReset ? { resetTime: bestReset } : {}),
    };
  }

  if (chatgptEnabled && chatgptQuota?.hasAccounts) {
    const cgFrac = typeof chatgptQuota.frac === "number" ? Math.max(0, Math.min(1, chatgptQuota.frac)) : 1;
    const cgReset = chatgptQuota.resetTime || null;
    const cgModels = normalizeModelList(
      Array.isArray(chatgptQuota.models) && chatgptQuota.models.length > 0
        ? chatgptQuota.models
        : Array.isArray(chatgptCfg.session?.availableModels) && chatgptCfg.session.availableModels.length > 0
          ? chatgptCfg.session.availableModels
          : FALLBACK_CHATGPT_MODELS
    );
    for (const cgModel of cgModels) {
      const existing = payload.models[cgModel.id] && typeof payload.models[cgModel.id] === "object"
        ? payload.models[cgModel.id]
        : {};
      const nextQuota = {
        ...(existing.quotaInfo && typeof existing.quotaInfo === "object" ? existing.quotaInfo : {}),
        remainingFraction: cgFrac,
      };
      if (cgReset) {
        nextQuota.resetTime = cgReset;
      } else {
        delete nextQuota.resetTime;
      }
      payload.models[cgModel.id] = {
        ...existing,
        displayName: cleanModelDisplayLabel(cgModel.label, cgModel.id),
        quotaInfo: nextQuota,
      };
    }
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

  try {
    discoverChatOnSteroidsSession();
  } catch {}
  try {
    discoverClaudeDesktopCookiesSession();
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
  const claudeCredsPath = path.join(home, ".claude", ".credentials.json");
  const claudeCredentials = readB64(claudeCredsPath);
  const claudeCredentialsJson = readJsonSafe(claudeCredsPath, null);
  const planUsagePath = getClaudeDesktopPlanUsagePath();
  const claudePlanUsageHistory = readB64(planUsagePath);
  const planUsageHistoryJson = readJsonSafe(planUsagePath, null);

  let claudeState = null;
  let claudeStateJson = null;
  const claudeProfiles = {};
  const claudePoolProfiles = {};
  for (const stateDir of getClaudeAccountStateDirs()) {
    const stPath = path.join(stateDir, "state.json");
    if (!claudeState) {
      const b64 = readB64(stPath);
      if (b64) {
        claudeState = b64;
        claudeStateJson = readJsonSafe(stPath, null);
      }
    }
    try {
      const cProfDir = path.join(stateDir, "profiles");
      if (fs.existsSync(cProfDir)) {
        for (const ent of fs.readdirSync(cProfDir, { withFileTypes: true })) {
          if (!ent.isDirectory() || !PROFILE_NAME_RE.test(ent.name) || ent.name === "." || ent.name === "..") continue;
          if (claudeProfiles[ent.name]) continue;
          const sessPath = path.join(cProfDir, ent.name, "session.json");
          const b64 = readB64(sessPath);
          if (b64) {
            claudeProfiles[ent.name] = b64;
            const parsed = readJsonSafe(sessPath, null);
            if (parsed && typeof parsed === "object") {
              claudePoolProfiles[ent.name] = parsed;
            }
          }
        }
      }
    } catch {}
  }

  return {
    profiles,
    claudeMd,
    claudeCredentials,
    claudeState,
    claudeProfiles,
    claudePlanUsageHistory,
    claudePool: {
      stateJson: claudeStateJson,
      profiles: claudePoolProfiles,
      claudeCredentialsJson,
      planUsageHistory: planUsageHistoryJson,
    },
  };
}

function extractRemoteCredentialBundle(bundle, profilesRoot = getProfilesSnapshotDir(), opts = {}) {
  if (!bundle || typeof bundle !== "object" || (!bundle.profiles && !bundle.claudePool)) {
    throw new Error("Invalid remote credential bundle");
  }
  const allowedSet = new Set(ALLOWED_CRED_RELPATHS);
  const syncedProfiles = [];
  const syncedClaudeProfiles = [];
  let filesWritten = 0;
  let hasClaudeProfile = false;

  const profilesMap = bundle.profiles && typeof bundle.profiles === "object" ? bundle.profiles : {};
  for (const [rawName, filesMap] of Object.entries(profilesMap)) {
    if (!PROFILE_NAME_RE.test(rawName) || rawName === "." || rawName === "..") continue;
    if (!filesMap || typeof filesMap !== "object") continue;

    let profileHadFile = false;
    for (const [relPath, b64] of Object.entries(filesMap)) {
      if (!allowedSet.has(relPath) || typeof b64 !== "string" || !b64.trim()) continue;
      const rawBuf = Buffer.from(b64, "base64");
      if (rawBuf.length === 0) continue;
      const dest = path.join(profilesRoot, rawName, ...relPath.split("/"));
      if (relPath === "claude_credentials.json") {
        try {
          const incomingParsed = JSON.parse(rawBuf.toString("utf8"));
          const existingParsed = readJsonSafe(dest, null);
          if (!hasValidClaudeDesktopSession(incomingParsed) && hasValidClaudeDesktopSession(existingParsed)) {
            continue;
          }
        } catch {
          if (fs.existsSync(dest)) continue;
        }
      }
      writeFileAtomic(dest, rawBuf, 0o600);
      filesWritten += 1;
      profileHadFile = true;
      if (relPath === "claude_credentials.json") hasClaudeProfile = true;
    }
    if (profileHadFile) syncedProfiles.push(rawName);
  }

  const syncClaude = opts.syncClaude !== false;
  const targetHome = opts.homeDir ? path.resolve(opts.homeDir) : null;
  const targetClaudeStateDir = opts.claudeStateDir
    ? path.resolve(opts.claudeStateDir)
    : targetHome && targetHome !== path.resolve(getHome())
      ? path.join(targetHome, ".local", "state", "claude-account")
      : getClaudeAccountStateDir();

  const encodeJsonPayload = (val) => {
    if (val === null || val === undefined) return null;
    if (typeof val === "object") {
      return Buffer.from(JSON.stringify(val, null, 2) + "\n", "utf8");
    }
    if (typeof val === "string" && val.trim()) {
      const trimmed = val.trim();
      if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
        JSON.parse(trimmed);
        return Buffer.from(trimmed.endsWith("\n") ? trimmed : trimmed + "\n", "utf8");
      }
      const decoded = Buffer.from(trimmed, "base64");
      JSON.parse(decoded.toString("utf8"));
      return decoded;
    }
    return null;
  };

  if (syncClaude) {
    const claudePool = bundle.claudePool && typeof bundle.claudePool === "object" ? bundle.claudePool : null;

    // 1. Write ~/.claude/.credentials.json from claudePool.claudeCredentialsJson or legacy bundle.claudeCredentials
    const credsBuf =
      (() => {
        try {
          if (claudePool?.claudeCredentialsJson) return encodeJsonPayload(claudePool.claudeCredentialsJson);
        } catch {}
        if (typeof bundle.claudeCredentials === "string" && bundle.claudeCredentials.length > 0) {
          try {
            return Buffer.from(bundle.claudeCredentials, "base64");
          } catch {}
        }
        return null;
      })();

    if (credsBuf) {
      try {
        const parsed = JSON.parse(credsBuf.toString("utf8"));
        const incomingValid = hasValidClaudeDesktopSession(parsed);
        if (targetHome) {
          const credsDest = path.join(targetHome, ".claude", ".credentials.json");
          const existingCreds = readJsonSafe(credsDest, null);
          if (incomingValid || !hasValidClaudeDesktopSession(existingCreds)) {
            writeFileAtomic(credsDest, credsBuf, 0o600);
            filesWritten += 1;
          }
        }
        if (!hasClaudeProfile && incomingValid) {
          const tok =
            parsed?.claudeAiOauth?.accessToken ||
            parsed?.oauth?.accessToken ||
            parsed?.oauthToken ||
            parsed?.accessToken ||
            "";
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

    // 2. Write claude-account/profiles/<name>/session.json and merge claude-account/state.json
    const shouldWriteClaudePool = Boolean(targetHome || opts.claudeStateDir || claudePool);
    if (shouldWriteClaudePool) {
      const claudeProfilesRoot = path.resolve(targetClaudeStateDir, "profiles");
      const writeClaudeProfile = (pName, rawVal) => {
        if (typeof pName !== "string" || !PROFILE_NAME_RE.test(pName) || pName === "." || pName === "..") return;
        const dest = path.resolve(claudeProfilesRoot, pName, "session.json");
        if (!dest.startsWith(claudeProfilesRoot + path.sep)) return;
        try {
          const buf = encodeJsonPayload(rawVal);
          if (!buf) return;
          const incomingObj = JSON.parse(buf.toString("utf8"));
          if (!incomingObj || typeof incomingObj !== "object" || Array.isArray(incomingObj)) return;
          const existingObj = readJsonSafe(dest, null);
          const incomingValid = hasValidClaudeDesktopSession(incomingObj);
          const existingValid = hasValidClaudeDesktopSession(existingObj);

          // Never overwrite a valid Claude profile with an empty or missing one.
          if (!incomingValid) {
            return;
          }

          let finalObj = incomingObj;
          if (existingValid && existingObj && typeof existingObj === "object") {
            finalObj = { ...existingObj, ...incomingObj };
            if ((!incomingObj.email || !String(incomingObj.email).trim()) && existingObj.email) {
              finalObj.email = existingObj.email;
            }
            if ((!incomingObj.label || !String(incomingObj.label).trim()) && existingObj.label) {
              finalObj.label = existingObj.label;
            }
            if (!incomingObj.oauth && existingObj.oauth) {
              finalObj.oauth = existingObj.oauth;
            }
            if (!incomingObj.claudeAiOauth && existingObj.claudeAiOauth) {
              finalObj.claudeAiOauth = existingObj.claudeAiOauth;
            }
            if (!incomingObj.sessionKey && existingObj.sessionKey) {
              finalObj.sessionKey = existingObj.sessionKey;
            }
            if (!incomingObj.lastActiveOrg && existingObj.lastActiveOrg) {
              finalObj.lastActiveOrg = existingObj.lastActiveOrg;
            }
            if (!incomingObj.routingHint && existingObj.routingHint) {
              finalObj.routingHint = existingObj.routingHint;
            }
            if ((!Array.isArray(incomingObj.cookies) || incomingObj.cookies.length === 0) && Array.isArray(existingObj.cookies) && existingObj.cookies.length > 0) {
              finalObj.cookies = existingObj.cookies;
            }
            if (!incomingObj.cookieHeader && existingObj.cookieHeader) {
              finalObj.cookieHeader = existingObj.cookieHeader;
            }
          }

          const outBuf = Buffer.from(JSON.stringify(finalObj, null, 2) + "\n", "utf8");
          writeFileAtomic(dest, outBuf, 0o600);
          filesWritten += 1;
          if (!syncedClaudeProfiles.includes(pName)) {
            syncedClaudeProfiles.push(pName);
          }
        } catch {}
      };

      if (claudePool?.profiles && typeof claudePool.profiles === "object") {
        for (const [pName, val] of Object.entries(claudePool.profiles)) {
          writeClaudeProfile(pName, val);
        }
      }
      if (bundle.claudeProfiles && typeof bundle.claudeProfiles === "object") {
        for (const [pName, b64] of Object.entries(bundle.claudeProfiles)) {
          if (syncedClaudeProfiles.includes(pName)) continue;
          if (typeof b64 !== "string" || !b64) continue;
          writeClaudeProfile(pName, b64);
        }
      }

      const incomingStateObj = (() => {
        try {
          if (claudePool?.stateJson && typeof claudePool.stateJson === "object") {
            return claudePool.stateJson;
          }
        } catch {}
        if (typeof bundle.claudeState === "string" && bundle.claudeState.length > 0) {
          try {
            const parsed = JSON.parse(Buffer.from(bundle.claudeState, "base64").toString("utf8"));
            if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
          } catch {}
        }
        return null;
      })();

      if (incomingStateObj || syncedClaudeProfiles.length > 0) {
        try {
          const statePath = path.join(targetClaudeStateDir, "state.json");
          const existingState = readJsonSafe(statePath, null);
          const safeIncoming = incomingStateObj && typeof incomingStateObj === "object" ? incomingStateObj : {};
          const merged =
            existingState && typeof existingState === "object" && !Array.isArray(existingState)
              ? { ...existingState, ...safeIncoming }
              : { ...safeIncoming };

          // Never let an empty incoming state clobber an active profile or existing order on the target host.
          const existingOrder = Array.isArray(existingState?.order) ? existingState.order : [];
          const incomingOrder = Array.isArray(safeIncoming.order) ? safeIncoming.order : [];
          const combinedOrder = [];
          for (const n of [...incomingOrder, ...syncedClaudeProfiles, ...existingOrder]) {
            if (typeof n === "string" && PROFILE_NAME_RE.test(n) && !combinedOrder.includes(n)) {
              combinedOrder.push(n);
            }
          }
          if (combinedOrder.length > 0) {
            merged.order = combinedOrder;
          }
          const incomingActive =
            typeof safeIncoming.active === "string" && safeIncoming.active.trim()
              ? safeIncoming.active.trim()
              : null;
          const existingActive =
            typeof existingState?.active === "string" && existingState.active.trim()
              ? existingState.active.trim()
              : null;
          merged.active = incomingActive || existingActive || syncedClaudeProfiles[0] || combinedOrder[0] || null;

          if (existingState?.cooldowns && typeof existingState.cooldowns === "object") {
            merged.cooldowns = { ...existingState.cooldowns, ...(safeIncoming.cooldowns || {}) };
          }
          if (existingState?.usage && typeof existingState.usage === "object") {
            merged.usage = { ...existingState.usage, ...(safeIncoming.usage || {}) };
          }
          writeFileAtomic(statePath, Buffer.from(JSON.stringify(merged, null, 2) + "\n", "utf8"), 0o600);
          filesWritten += 1;
        } catch {}
      }

      // 3. Write ~/.config/Claude/plan-usage-history.json so quota/usage stays synced without launching Claude Desktop locally
      const planUsageBuf = (() => {
        try {
          if (claudePool?.planUsageHistory) return encodeJsonPayload(claudePool.planUsageHistory);
        } catch {}
        if (typeof bundle.claudePlanUsageHistory === "string" && bundle.claudePlanUsageHistory.length > 0) {
          try {
            return Buffer.from(bundle.claudePlanUsageHistory, "base64");
          } catch {}
        }
        return null;
      })();

      if (planUsageBuf) {
        try {
          const targetClaudeConfigDir = opts.claudeConfigDir
            ? path.resolve(opts.claudeConfigDir)
            : targetHome && targetHome !== path.resolve(getHome())
              ? getClaudeDesktopConfigDir(targetHome)
              : getClaudeDesktopConfigDir();
          const usageDest = path.join(targetClaudeConfigDir, "plan-usage-history.json");
          const incomingUsage = JSON.parse(planUsageBuf.toString("utf8"));
          const existingUsage = readJsonSafe(usageDest, null);
          const incomingEmpty = Array.isArray(incomingUsage) && incomingUsage.length === 0;
          const existingHasData = Array.isArray(existingUsage) && existingUsage.length > 0;
          if (!incomingEmpty || !existingHasData) {
            writeFileAtomic(usageDest, planUsageBuf, 0o600);
            filesWritten += 1;
          }
        } catch {}
      }
    }
  }

  return { syncedProfiles, syncedClaudeProfiles, filesWritten };
}

const REMOTE_SYNC_PY_SCRIPT = [
  "import base64, json, os, glob",
  "home = os.path.expanduser('~')",
  "allowed = ['jetski-standalone-oauth-token', 'oauth_creds.json', 'google_accounts.json', 'antigravity/oauth_creds.json', 'aistudio_session.json', 'chatgpt_session.json', 'claude_credentials.json']",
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
  "ccfg_dir = os.environ.get('CLAUDE_DESKTOP_CONFIG_DIR') or os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.join(home, '.config'), 'Claude')",
  "claude_usage_b64 = read_b64(os.path.join(ccfg_dir, 'plan-usage-history.json'))",
  "print(json.dumps({'profiles': profiles, 'claudeMd': claude_b64, 'claudeCredentials': claude_creds_b64, 'claudeState': claude_state_b64, 'claudeProfiles': claude_profiles, 'claudePlanUsageHistory': claude_usage_b64}))",
].join("\n");

module.exports = {
  AccountProxyManager,
  getManager,
  discoverProfiles,
  discoverClaudeDesktopProfiles,
  deduplicateProfiles,
  normalizeProviderKey,
  normalizeProfileName,
  normalizeModelList,
  parseChatGptModelsResponse,
  parseAiStudioModelsResponse,
  parseAnthropicModelsResponse,
  parseAntigravityModelsResponse,
  fetchChatGptModels,
  fetchAiStudioModels,
  fetchAnthropicModels,
  findFirstAiStudioWebSession,
  findFirstChatGptWebSession,
  AI_STUDIO_LIST_MODELS_RPC_URL,
  CHATGPT_MODELS_URL,
  CHATGPT_AUTH_SESSION_URL,
  CHATGPT_ACCOUNTS_CHECK_URL,
  ANTHROPIC_MODELS_URL,
  FALLBACK_CLAUDE_MODELS,
  FALLBACK_CHATGPT_MODELS,
  FALLBACK_OPENCODE_MODELS,
  getChatOnSteroidsDirs,
  decryptChromiumLinuxCookieValue,
  readChatOnSteroidsCookies,
  discoverChatOnSteroidsSession,
  fetchChatGptAuthSession,
  fetchChatGptSentinelHeaders,
  parseChatGptAccountCheckResponse,
  fetchChatGptWebUsage,
  getChatGptWebQuotaSnapshot,
  isRateLimitResponse,
  parseCooldownMs,
  buildCombinedQuotaResponse,
  buildMergedBucketDescription,
  formatDurationUntil,
  AI_STUDIO_WEB_ORIGIN,
  AI_STUDIO_WEB_RPC_URL,
  computeSapisidHash,
  extractCookieValue,
  extractAiStudioSapisid,
  buildCookieHeaderFromList,
  buildAiStudioWebAuthHeader,
  buildAiStudioWebHeaders,
  buildMakerSuiteRpcPayload,
  parseMakerSuiteRpcResponse,
  callAiStudioWebRpc,
  getAiStudioFallbackConfig,
  getClaudeDesktopBackendConfig,
  getClaudeDesktopQuotaSnapshot,
  getClaudeDesktopConfigDir,
  getClaudeAccountStateDir,
  readClaudeDesktopConfigOAuth,
  readClaudeDesktopCookies,
  discoverClaudeDesktopCookiesSession,
  readClaudePlanUsageHistoryFallback,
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
