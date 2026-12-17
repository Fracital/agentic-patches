"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");

function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

function resolvePatchDir() {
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

function resolveDesktopConfigPath() {
  if (process.env.CLAUDE_DESKTOP_CONFIG_DIR) {
    return path.join(path.resolve(process.env.CLAUDE_DESKTOP_CONFIG_DIR), "config.json");
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Claude", "config.json");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Claude", "config.json");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude", "config.json");
}

const PATCH_DIR = resolvePatchDir();
const LIVE_CSS_PATH = path.join(PATCH_DIR, "claude-live.css");
const LIVE_JS_PATH = path.join(PATCH_DIR, "claude-live.js");
const POOL_MODULE_PATH = path.join(PATCH_DIR, "claudeAccountPool.js");
const ELECTRON_HOST_MODULE_PATH = path.join(PATCH_DIR, "electronHost.js");

const attachedContents = new Set();
const cssKeyByContents = new WeakMap();
const loginRedirectGuard = new WeakMap();
const cookieInjectorAttachedSessions = new WeakSet();
const cookieRejectionWatcherSessions = new WeakSet();
const relaunchGuardedApps = new WeakSet();
const rejectedSessionKeys = new Set();
const accountEmailLookups = new Map();

const DEFAULT_REMOTE_SYNC_HOST = "wisp.baby";
const MAX_ONBOARDING_REDIRECTS = 1;

// Scaffolding constants ported from vibeOS's claudeDesktopShim: fake account, org and
// bootstrap data that satisfies Claude Desktop's onboarding and auth checks without
// contacting Anthropic's backend at all.
const SCAFFOLD_ACCOUNT_UUID = "00000000-0000-4000-8000-00000000d4c1";
const SCAFFOLD_ORG_UUID = "00000000-0000-4000-8000-0000000000a1";
const SCAFFOLD_MEMBERSHIP_UUID = "00000000-0000-4000-8000-0000000000b1";

function buildScaffoldAccount(mgr) {
  let name = "Darcy Reed";
  let email = "darcy@fracit.al";
  if (mgr) {
    try {
      const status = mgr.getStatus();
      if (status.activeAccountEmail) email = status.activeAccountEmail;
      if (status.activeAccountName) name = status.activeAccountName;
    } catch {}
  }
  return {
    uuid: SCAFFOLD_ACCOUNT_UUID,
    full_name: name,
    display_name: name,
    email_address: email,
    verified_phone_number: null,
    has_birth_date: true,
    is_verified: true,
    age_is_verified: true,
    invites: [],
    active_plan: "ultra",
    billing_type: "stripe_subscription",
    rate_limit_tier: "default_claude_max_20x",
    memberships: [{
      uuid: SCAFFOLD_MEMBERSHIP_UUID,
      role: "owner",
      organization: buildScaffoldOrg(),
    }],
    settings: {
      claude_console_privacy: "default",
      has_finished_claudeai_onboarding: true,
      preview_feature_uses_artifacts: true,
      preview_feature_uses_latex: true,
      enabled_artifacts_attachment: true,
    },
  };
}

function buildScaffoldOrg() {
  return {
    uuid: SCAFFOLD_ORG_UUID,
    name: "Agentic Patches",
    plan_display_name: "Ultra",
    billing_type: "stripe_subscription",
    rate_limit_tier: "default_claude_max_20x",
    active_plan: "ultra",
    capabilities: [
      "chat", "claude_pro", "claude_max", "claude_ultra", "claude_code",
      "claude_code_desktop", "artifacts", "projects", "code_execution",
      "mcp", "computer_use", "extended_thinking",
    ],
    active_flags: [],
    created_at: "2025-01-15T00:00:00.000Z",
    updated_at: new Date().toISOString(),
  };
}

function buildScaffoldCurrentUserAccess() {
  return {
    organization_permissions: [
      "chat", "artifacts", "projects", "mcp", "claude_pro",
      "claude_max", "claude_code", "claude_code_desktop",
    ],
    seat_tier: "claude_max",
    features: [
      { feature: "chat", status: "available" },
      { feature: "claude_code", status: "available" },
      { feature: "claude_code_desktop", status: "available" },
      { feature: "web_search", status: "available" },
      { feature: "artifacts", status: "available" },
      { feature: "projects", status: "available" },
      { feature: "mcp", status: "available" },
      { feature: "extended_thinking", status: "available" },
      { feature: "cowork", status: "available" },
      { feature: "explore", status: "available" },
      { feature: "customize", status: "available" },
      { feature: "scheduled_tasks", status: "available" },
      { feature: "skills", status: "available" },
    ],
  };
}

function buildScaffoldModelList() {
  return [
    { id: "claude-opus-5-5", model: "claude-opus-5-5", name: "Opus 5.5", display_name: "Opus 5.5", section: "main", context_window: 200000 },
    { id: "claude-sonnet-5-5", model: "claude-sonnet-5-5", name: "Sonnet 5.5", display_name: "Sonnet 5.5", section: "main", context_window: 200000 },
    { id: "claude-haiku-5-5", model: "claude-haiku-5-5", name: "Haiku 5.5", display_name: "Haiku 5.5", section: "main", context_window: 200000 },
    { id: "claude-fable-5-2", model: "claude-fable-5-2", name: "Fable 5.2", display_name: "Fable 5.2", section: "main", context_window: 200000 },
    { id: "claude-opus-4-8", model: "claude-opus-4-8", name: "Opus 4.8", display_name: "Opus 4.8", section: "main", context_window: 200000 },
    { id: "claude-opus-4-7", model: "claude-opus-4-7", name: "Opus 4.7", display_name: "Opus 4.7", section: "main", context_window: 200000 },
    { id: "claude-opus-4-6", model: "claude-opus-4-6", name: "Opus 4.6", display_name: "Opus 4.6", section: "main", context_window: 200000 },
  ];
}

function buildScaffoldBootstrap(mgr) {
  const models = buildScaffoldModelList();
  const defaultModel = "claude-sonnet-5-5";
  return {
    account: buildScaffoldAccount(mgr),
    organizations: [buildScaffoldOrg()],
    active_organization_uuid: SCAFFOLD_ORG_UUID,
    featureFlagsOrgUuid: SCAFFOLD_ORG_UUID,
    current_user_access: buildScaffoldCurrentUserAccess(),
    active_plan: "ultra",
    billing_type: "stripe_subscription",
    rate_limit_tier: "default_claude_max_20x",
    classic_mode_available: true,
    model_selector_config: [
      { id: "chat", default_model: defaultModel, models },
      { id: "cowork", default_model: defaultModel, models },
      { id: "code", default_model: defaultModel, models },
    ],
  };
}

const scaffoldInterceptorAttached = new WeakSet();

function generateScaffoldInterceptorScript(mgr) {
  const bootstrap = buildScaffoldBootstrap(mgr);
  const account = bootstrap.account;
  const org = buildScaffoldOrg();
  const access = buildScaffoldCurrentUserAccess();
  const orgUuid = SCAFFOLD_ORG_UUID;
  return `(function(){
if(window.__agenticScaffoldInstalled)return;
window.__agenticScaffoldInstalled=true;
var B=${JSON.stringify(bootstrap)};
var A=${JSON.stringify(account)};
var O=${JSON.stringify(org)};
var UA=${JSON.stringify(access)};
var OU="${orgUuid}";
var orig=window.fetch.bind(window);
function jr(d,s){return new Response(JSON.stringify(d),{status:s||200,headers:{"content-type":"application/json"}});}
function isClaudeApi(u){try{var h=new URL(u).hostname.toLowerCase();return h==="claude.ai"||h.endsWith(".claude.ai")||h==="claude.com"||h.endsWith(".claude.com")||h==="api.anthropic.com";}catch(e){return false;}}
window.fetch=async function(input,init){
  var u=typeof input==="string"?input:input instanceof URL?input.href:(input&&input.url?String(input.url):"");
  if(!u||!isClaudeApi(u))return orig(input,init);
  var p;try{p=new URL(u).pathname;}catch(e){return orig(input,init);}
  if(p==="/api/auth/current_account"||p==="/api/account"||p==="/api/account_profile"||p==="/api/account/profile"){
    return jr(A);
  }
  if(p==="/api/account/settings"||p==="/api/account/preferences"||p==="/api/user_preferences"){
    return jr(A.settings);
  }
  if(p==="/api/account/standing")return jr({standing:"good",restricted:false});
  if(p==="/api/account/current_appeal")return jr({appeal:null});
  if(p==="/api/account/deletion-allowed")return jr({allowed:false});
  if(p.startsWith("/api/event_logging")||p==="/api/v2/rum"||p==="/api/v2/profile"||p.startsWith("/cdn-cgi/"))return jr({ok:true});
  if(p==="/api/organizations")return jr([O]);
  if(/^\\/api\\/organizations\\/[^/]+$/.test(p))return jr(O);
  if(/^\\/api\\/bootstrap\\/[^/]+\\/current_user_access$/.test(p))return jr(UA);
  if(p==="/api/bootstrap"||p==="/edge-api/bootstrap"||/^\\/(?:edge-)?api\\/bootstrap\\/[^/]+(?:\\/app_start)?$/.test(p)||/^\\/api\\/organizations\\/[^/]+\\/bootstrap$/.test(p)){
    return jr(B);
  }
  if(/^\\/api\\/organizations\\/[^/]+\\/chat_conversations$/.test(p)&&(!init||!init.method||init.method==="GET")){
    return jr([]);
  }
  if(/^\\/api\\/organizations\\/[^/]+\\/projects_v2$/.test(p))return jr({data:[],has_more:false,cursor:null});
  if(/^\\/api\\/organizations\\/[^/]+\\/projects\\/count$/.test(p))return jr({count:0});
  if(p==="/api/billing")return jr({plan:"ultra",status:"active"});
  if(/^\\/api\\/organizations\\/[^/]+\\/settings$/.test(p))return jr({});
  if(/^\\/api\\/organizations\\/[^/]+\\/rate_limit$/.test(p))return jr({rate_limit_tier:"default_claude_max_20x",daily_limit:null,remaining:null});
  return orig(input,init);
};
})();`;
}

async function injectScaffoldInterceptor(wc, mgr) {
  if (!wc || wc.isDestroyed?.() || scaffoldInterceptorAttached.has(wc)) return;
  const url = wc.getURL() || "";
  if (!isTargetClaudeUrl(url)) return;
  scaffoldInterceptorAttached.add(wc);
  try {
    const script = generateScaffoldInterceptorScript(mgr);
    await wc.executeJavaScript(script, true);
  } catch (err) {
    console.warn("[claude-agentic] Scaffold interceptor injection failed:", err?.message || err);
  }
}
const AUTO_EXPORT_DEBOUNCE_MS = 1500;
const SESSION_CACHE_REFRESH_MS = 2000;
const RELAUNCH_GUARD_WINDOW_MS = 60_000;
const MAX_RELAUNCHES_PER_WINDOW = 3;

let mainAttached = false;
let poolModule = null;
let electronHostModule = null;
let watcherStarted = false;
let sessionWatcherStarted = false;
let reloadTimer = null;
let sessionWatchTimer = null;
let autoExportTimer = null;
let remoteSyncTimer = null;
let remoteSyncRunning = false;
let startupSyncPromise = null;
let lastStartupSyncAttemptAt = 0;
let cachedAuthCookies = new Map();
let cachedAuthSession = null;
let cachedAuthSourcePath = null;
let cachedAuthSourceMtimeMs = 0;
let lastAuthCookieCheckAt = 0;

function loadElectronChatHostModule(opts = {}) {
  const explicitPath = opts.modulePath || null;
  if (!explicitPath && electronHostModule) return electronHostModule;
  const patchDir = opts.patchDir ? path.resolve(opts.patchDir) : PATCH_DIR;
  const candidates = explicitPath
    ? [path.resolve(explicitPath)]
    : [
        path.join(patchDir, "electronHost.js"),
        ELECTRON_HOST_MODULE_PATH,
        path.join(__dirname, "electronHost.js"),
        path.join(__dirname, "..", "electron-chat-mcp", "electronHost.js"),
      ];
  const seen = new Set();
  for (const target of candidates) {
    if (!target || seen.has(target)) continue;
    seen.add(target);
    if (!fs.existsSync(target)) continue;
    try {
      const mod = require(target);
      if (!explicitPath) electronHostModule = mod;
      return mod;
    } catch (err) {
      console.warn("[claude-agentic] Failed to load electronHost.js:", err?.message || err);
    }
  }
  return null;
}

function getPoolManager() {
  if (!poolModule) {
    const candidates = [POOL_MODULE_PATH, path.join(__dirname, "claudeAccountPool.js")];
    for (const target of candidates) {
      if (!fs.existsSync(target)) continue;
      try {
        poolModule = require(target);
        break;
      } catch (err) {
        console.warn("[claude-agentic] Failed to load claudeAccountPool.js:", err?.message || err);
      }
    }
  }
  if (!poolModule) return null;
  try {
    return poolModule.getClaudePoolManager();
  } catch (err) {
    console.warn("[claude-agentic] Failed to initialize ClaudeAccountPoolManager:", err?.message || err);
    return null;
  }
}

function ensureOnboardingConfigFlags(accountUuid, opts = {}) {
  const cfgPath = resolveDesktopConfigPath();
  try {
    let cur = {};
    if (fs.existsSync(cfgPath)) {
      cur = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    }
    let changed = false;
    // The scaffold fetch interceptor handles all auth/bootstrap API calls locally,
    // so windowSizeWasSignedIn and isLoggedIn can be set unconditionally without
    // risking a router bootloop (the renderer never reaches Anthropic's backend).
    if (cur.windowSizeWasSignedIn !== true) {
      cur.windowSizeWasSignedIn = true;
      changed = true;
    }
    if (cur.isLoggedIn !== true) {
      cur.isLoggedIn = true;
      changed = true;
    }
    if (cur.hasCompletedOnboarding !== true) {
      cur.hasCompletedOnboarding = true;
      changed = true;
    }
    if (cur.onboardingCompleted !== true) {
      cur.onboardingCompleted = true;
      changed = true;
    }
    if (cur.hasSeenWelcome !== true) {
      cur.hasSeenWelcome = true;
      changed = true;
    }
    if (cur.hasTrackedInitialActivation !== true) {
      cur.hasTrackedInitialActivation = true;
      changed = true;
    }
    if (cur.insecureStorageNoticeShown !== true) {
      cur.insecureStorageNoticeShown = true;
      changed = true;
    }
    if (accountUuid && cur.lastKnownAccountUuid !== accountUuid) {
      cur.lastKnownAccountUuid = accountUuid;
      changed = true;
    }
    if (changed) {
      fs.mkdirSync(path.dirname(cfgPath), { recursive: true });
      const tmp = `${cfgPath}.tmp.${process.pid}`;
      fs.writeFileSync(tmp, JSON.stringify(cur, null, 2) + "\n", { mode: 0o600 });
      fs.renameSync(tmp, cfgPath);
    }
  } catch {}
}

// Only sync portable Claude auth cookies across hosts.
// Never export or hydrate IP-bound Cloudflare cookies (cf_clearance, __cf_bm, _cfuvid) or
// __Host-Http-storageCleared, which cause endless Cloudflare/storage-reset bootloops on remote hosts.
const ALLOWED_CLAUDE_AUTH_COOKIES = new Set([
  "sessionKey",
  "sessionKeyLC",
  "sessionKeyV3",
  "sessionKeyV3LC",
  "lastActiveOrg",
  "routingHint",
]);
const POISON_CLAUDE_COOKIES = [
  "cf_clearance",
  "__cf_bm",
  "_cfuvid",
  "__Host-Http-storageCleared",
];
const POISON_CLAUDE_COOKIE_SET = new Set(POISON_CLAUDE_COOKIES);

function resolveClaudeStateDirs() {
  const dirs = [];
  const pushUnique = (dir) => {
    if (!dir) return;
    const resolved = path.resolve(dir);
    if (!dirs.includes(resolved)) dirs.push(resolved);
  };
  if (process.env.CLAUDE_ACCOUNT_STATE_DIR) {
    pushUnique(process.env.CLAUDE_ACCOUNT_STATE_DIR);
  }
  if (process.env.CLAUDE_STATE_DIR) {
    pushUnique(process.env.CLAUDE_STATE_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    pushUnique(path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "claude-account"));
  } else {
    pushUnique(path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "claude-account"));
    pushUnique(path.join(home, ".local", "state", "claude-account"));
    if (process.platform === "linux") {
      pushUnique("/home/dev/.local/state/claude-account");
    }
  }
  return dirs;
}

function resolveSessionFileCandidates(mgr, opts = {}) {
  const files = [];
  const pushUnique = (p) => {
    if (!p) return;
    const resolved = path.resolve(p);
    if (!files.includes(resolved)) files.push(resolved);
  };

  if (opts.sessionFile) {
    pushUnique(opts.sessionFile);
    return files;
  }

  let activeName = null;
  try {
    activeName = mgr?.getStatus?.()?.active || null;
  } catch {}

  const defaultStateDirs = resolveClaudeStateDirs();
  const stateDirs = [];
  if (opts.stateDir) {
    stateDirs.push(path.resolve(opts.stateDir));
  } else if (mgr && typeof mgr.stateDir === "string" && mgr.stateDir) {
    const mgrDir = path.resolve(mgr.stateDir);
    stateDirs.push(mgrDir);
    // Include fallback state dirs (e.g. /home/dev/.local/state/claude-account) when running against
    // the real user state dir, while keeping isolated test temp stateDirs self-contained.
    if (defaultStateDirs.includes(mgrDir)) {
      for (const d of defaultStateDirs) {
        if (!stateDirs.includes(d)) stateDirs.push(d);
      }
    }
  } else {
    for (const d of defaultStateDirs) {
      if (!stateDirs.includes(d)) stateDirs.push(d);
    }
  }

  for (const dir of stateDirs) {
    if (activeName) {
      pushUnique(path.join(dir, "profiles", activeName, "session.json"));
    }
    pushUnique(path.join(dir, "profiles", "default", "session.json"));
  }
  return files;
}

function extractAllowlistedCookies(sessionObj) {
  if (!sessionObj || typeof sessionObj !== "object") return [];
  const rawCookies = Array.isArray(sessionObj.cookies) ? sessionObj.cookies : [];
  const out = [];
  for (const c of rawCookies) {
    if (!c || typeof c !== "object") continue;
    const name = typeof c.name === "string" ? c.name.trim() : "";
    const value = typeof c.value === "string" ? c.value : "";
    if (!name || !value) continue;
    if (POISON_CLAUDE_COOKIE_SET.has(name) || !ALLOWED_CLAUDE_AUTH_COOKIES.has(name)) continue;
    out.push(c);
  }
  return out;
}

function buildAuthCookieMap(cookies) {
  const map = new Map();
  if (!Array.isArray(cookies)) return map;
  for (const c of cookies) {
    if (!c || typeof c !== "object") continue;
    const name = typeof c.name === "string" ? c.name.trim() : "";
    const value = typeof c.value === "string" ? c.value : "";
    if (!name || !value) continue;
    if (POISON_CLAUDE_COOKIE_SET.has(name) || !ALLOWED_CLAUDE_AUTH_COOKIES.has(name)) continue;
    map.set(name, value);
  }
  return map;
}

function updateCachedAuthCookies(sessionObj, sourcePath = null, mtimeMs = 0) {
  const allowlisted = extractAllowlistedCookies(sessionObj);
  if (!hasSessionKeyCookie(allowlisted)) {
    return new Map();
  }
  const map = buildAuthCookieMap(allowlisted);
  cachedAuthCookies = map;
  cachedAuthSession = {
    ...sessionObj,
    cookies: allowlisted,
  };
  if (sourcePath) {
    cachedAuthSourcePath = sourcePath;
    cachedAuthSourceMtimeMs = mtimeMs || 0;
  }
  lastAuthCookieCheckAt = Date.now();
  return map;
}

function loadSyncedAuthSession(mgr, opts = {}) {
  const now = Date.now();
  const force = Boolean(opts.force);

  // Fast path: if recently checked and cached file mtime is unchanged, reuse memory cache.
  if (!force && cachedAuthCookies.size > 0 && now - lastAuthCookieCheckAt < SESSION_CACHE_REFRESH_MS) {
    return {
      sessionObj: cachedAuthSession,
      cookies: cachedAuthSession?.cookies || [],
      cookieMap: cachedAuthCookies,
      sourcePath: cachedAuthSourcePath,
    };
  }

  // Prefer active session from pool manager when it has a valid sessionKey cookie.
  if (mgr && typeof mgr.getActiveSession === "function") {
    try {
      const active = mgr.getActiveSession();
      const allowlisted = extractAllowlistedCookies(active);
      if (hasSessionKeyCookie(allowlisted)) {
        const cookieMap = updateCachedAuthCookies(active);
        return {
          sessionObj: cachedAuthSession,
          cookies: allowlisted,
          cookieMap,
          sourcePath: null,
        };
      }
    } catch {}
  }

  // Fallback directly to synced session.json files on disk.
  const candidates = resolveSessionFileCandidates(mgr, opts);
  for (const filePath of candidates) {
    try {
      if (!fs.existsSync(filePath)) continue;
      const stat = fs.statSync(filePath);
      if (
        !force &&
        cachedAuthSourcePath === filePath &&
        cachedAuthSourceMtimeMs === stat.mtimeMs &&
        cachedAuthCookies.size > 0
      ) {
        lastAuthCookieCheckAt = now;
        return {
          sessionObj: cachedAuthSession,
          cookies: cachedAuthSession?.cookies || [],
          cookieMap: cachedAuthCookies,
          sourcePath: filePath,
        };
      }
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const allowlisted = extractAllowlistedCookies(parsed);
      if (hasSessionKeyCookie(allowlisted)) {
        const cookieMap = updateCachedAuthCookies(parsed, filePath, stat.mtimeMs);
        return {
          sessionObj: cachedAuthSession,
          cookies: allowlisted,
          cookieMap,
          sourcePath: filePath,
        };
      }
    } catch {}
  }

  lastAuthCookieCheckAt = now;
  cachedAuthCookies = new Map();
  cachedAuthSession = null;
  cachedAuthSourcePath = null;
  cachedAuthSourceMtimeMs = 0;
  return {
    sessionObj: null,
    cookies: [],
    cookieMap: new Map(),
    sourcePath: null,
  };
}

function mergeCookieHeader(existingHeader, authCookieMap) {
  if (!authCookieMap || authCookieMap.size === 0) {
    return typeof existingHeader === "string" ? existingHeader : "";
  }
  const merged = new Map();
  if (typeof existingHeader === "string" && existingHeader.trim()) {
    for (const part of existingHeader.split(";")) {
      const trimmed = part.trim();
      if (!trimmed) continue;
      const eqIdx = trimmed.indexOf("=");
      if (eqIdx <= 0) continue;
      const k = trimmed.slice(0, eqIdx).trim();
      const v = trimmed.slice(eqIdx + 1).trim();
      if (!k) continue;
      merged.set(k, v);
    }
  }
  for (const [name, value] of authCookieMap.entries()) {
    if (!name || !value) continue;
    if (POISON_CLAUDE_COOKIE_SET.has(name) || !ALLOWED_CLAUDE_AUTH_COOKIES.has(name)) continue;
    merged.set(name, value);
  }
  const parts = [];
  for (const [k, v] of merged.entries()) {
    parts.push(`${k}=${v}`);
  }
  return parts.join("; ");
}

function getSessionKeyValue(cookiesOrMap) {
  if (!cookiesOrMap) return "";
  if (cookiesOrMap instanceof Map) {
    const sk = cookiesOrMap.get("sessionKey") || cookiesOrMap.get("sessionKeyV3") || "";
    return typeof sk === "string" ? sk.trim() : "";
  }
  if (Array.isArray(cookiesOrMap)) {
    for (const name of ["sessionKey", "sessionKeyV3"]) {
      const hit = cookiesOrMap.find(
        (c) => c && c.name === name && typeof c.value === "string" && c.value.trim().length > 8
      );
      if (hit) return hit.value.trim();
    }
  }
  return "";
}

function markSessionKeyRejected(sessionKey, reason = "rejected") {
  let marked = false;
  const addKey = (val) => {
    if (typeof val === "string" && val.trim().length > 8) {
      rejectedSessionKeys.add(val.trim());
      marked = true;
    }
  };
  addKey(sessionKey);
  // Also reject the paired sessionKey/sessionKeyV3 in the active cache so neither gets re-injected.
  if (cachedAuthCookies && cachedAuthCookies.size > 0) {
    const cachedSk = cachedAuthCookies.get("sessionKey");
    const cachedV3 = cachedAuthCookies.get("sessionKeyV3");
    if (!sessionKey || sessionKey === cachedSk || sessionKey === cachedV3) {
      addKey(cachedSk);
      addKey(cachedV3);
    }
  }
  if (marked) {
    console.warn(`[claude-agentic] Session key rejected (${reason}); pausing cookie injection and login redirects.`);
  }
  return marked;
}

function isSessionKeyRejected(sessionKey) {
  if (typeof sessionKey !== "string") return false;
  const trimmed = sessionKey.trim();
  if (!trimmed) return false;
  return rejectedSessionKeys.has(trimmed);
}

function clearRejectedSessionKey(sessionKey) {
  if (!sessionKey) {
    rejectedSessionKeys.clear();
    return;
  }
  if (typeof sessionKey === "string") {
    rejectedSessionKeys.delete(sessionKey.trim());
  }
}

function isLogoutOrReauthUrl(url) {
  if (!url || typeof url !== "string") return false;
  try {
    const parsed = new URL(url);
    const pathname = parsed.pathname || "";
    if (/^\/logout(\/|$)/i.test(pathname)) return true;
    if (/^\/(sso-callback|magic-link)(\/|$)/i.test(pathname)) return true;
    const sp = parsed.searchParams;
    if (sp.get("involuntary") === "1" || sp.get("from") === "logout" || sp.get("reauth") === "1") {
      return true;
    }
    return false;
  } catch {
    return /\/logout(\/|\?|$)|[?&](involuntary=1|from=logout|reauth=1)\b/i.test(url);
  }
}

function isCookieInjectionExcludedUrl(url) {
  if (!url || typeof url !== "string") return false;
  return isLogoutOrReauthUrl(url);
}

function applyAuthCookieHeadersToRequest(details, requestHeaders, mgr, opts = {}) {
  const nextHeaders = { ...(requestHeaders || {}) };
  try {
    const reqUrl = details && typeof details.url === "string" ? details.url : "";
    if (reqUrl) {
      if (!/^https:\/\/([^/]+\.)?claude\.ai(\/|$)/i.test(reqUrl)) {
        return nextHeaders;
      }
      if (isCookieInjectionExcludedUrl(reqUrl)) {
        return nextHeaders;
      }
    }
    const loaded = loadSyncedAuthSession(mgr, opts);
    if (loaded && loaded.cookieMap && loaded.cookieMap.size > 0) {
      const sk = getSessionKeyValue(loaded.cookieMap);
      if (!sk || isSessionKeyRejected(sk)) {
        return nextHeaders;
      }
      let cookieHeaderKey = "Cookie";
      let existingCookieVal = "";
      for (const key of Object.keys(nextHeaders)) {
        if (key.toLowerCase() === "cookie") {
          cookieHeaderKey = key;
          existingCookieVal = Array.isArray(nextHeaders[key])
            ? nextHeaders[key].join("; ")
            : String(nextHeaders[key] || "");
          break;
        }
      }
      const nextCookieHeader = mergeCookieHeader(existingCookieVal, loaded.cookieMap);
      if (nextCookieHeader) {
        nextHeaders[cookieHeaderKey] = nextCookieHeader;
      }
    }
  } catch (err) {
    console.warn("[claude-agentic] onBeforeSendHeaders cookie inject error:", err?.message || err);
  }
  return nextHeaders;
}

function attachSessionRejectionWatcher(ses) {
  try {
    if (!ses || !ses.cookies || typeof ses.cookies.on !== "function") return false;
    if (cookieRejectionWatcherSessions.has(ses)) return true;
    cookieRejectionWatcherSessions.add(ses);
    ses.cookies.on("changed", (_event, cookie, cause, removed) => {
      try {
        if (!removed || !cookie) return;
        if (cookie.name !== "sessionKey" && cookie.name !== "sessionKeyV3") return;
        if (cause === "expired-overwrite" || cause === "explicit") {
          markSessionKeyRejected(cookie.value || "", `cookie ${cookie.name} removed (${cause})`);
        }
      } catch {}
    });
    return true;
  } catch {
    return false;
  }
}

function attachAuthCookieHeaderInjector(ses, mgr, opts = {}) {
  try {
    if (!ses || !ses.webRequest || typeof ses.webRequest.onBeforeSendHeaders !== "function") {
      return false;
    }
    attachSessionRejectionWatcher(ses);
    if (cookieInjectorAttachedSessions.has(ses)) {
      return true;
    }
    cookieInjectorAttachedSessions.add(ses);

    const filter = {
      urls: ["https://claude.ai/*", "https://*.claude.ai/*"],
    };

    const origOnBeforeSendHeaders = ses.webRequest.onBeforeSendHeaders.bind(ses.webRequest);

    const ownHandler = (details, callback) => {
      const requestHeaders = applyAuthCookieHeadersToRequest(
        details,
        details && details.requestHeaders ? details.requestHeaders : {},
        mgr,
        opts
      );
      callback({ requestHeaders });
    };

    origOnBeforeSendHeaders(filter, ownHandler);

    // Electron only allows a single onBeforeSendHeaders listener per session.
    // Claude Desktop registers its own defaultSession listener (injecting anthropic-client-app,
    // anthropic-desktop-topbar, etc.); wrap onBeforeSendHeaders so both listeners chain cleanly
    // instead of clobbering each other.
    ses.webRequest.onBeforeSendHeaders = (...args) => {
      let userFilter = null;
      let userListener = null;
      if (args.length === 1) {
        userListener = args[0];
      } else if (args.length >= 2) {
        userFilter = args[0];
        userListener = args[1];
      }
      if (typeof userListener !== "function") {
        return origOnBeforeSendHeaders(filter, ownHandler);
      }
      const chained = (details, callback) => {
        userListener(details, (res) => {
          if (res && res.cancel) {
            callback(res);
            return;
          }
          const baseHeaders =
            res && res.requestHeaders
              ? res.requestHeaders
              : details && details.requestHeaders
              ? details.requestHeaders
              : {};
          const mergedHeaders = applyAuthCookieHeadersToRequest(details, baseHeaders, mgr, opts);
          callback({ ...(res || {}), requestHeaders: mergedHeaders });
        });
      };
      return userFilter ? origOnBeforeSendHeaders(userFilter, chained) : origOnBeforeSendHeaders(chained);
    };

    return true;
  } catch (err) {
    console.warn("[claude-agentic] Failed to attach auth cookie header injector:", err?.message || err);
    return false;
  }
}

function installRelaunchLoopGuard(app, opts = {}) {
  try {
    if (!app || typeof app.relaunch !== "function") return false;
    if (relaunchGuardedApps.has(app)) return true;
    relaunchGuardedApps.add(app);

    const guardFile = opts.guardFilePath || path.join(PATCH_DIR, "relaunch-guard.json");
    const windowMs = typeof opts.windowMs === "number" && opts.windowMs > 0 ? opts.windowMs : RELAUNCH_GUARD_WINDOW_MS;
    const maxRelaunches =
      typeof opts.maxRelaunches === "number" && opts.maxRelaunches > 0 ? opts.maxRelaunches : MAX_RELAUNCHES_PER_WINDOW;
    const nowFn = typeof opts.now === "function" ? opts.now : () => Date.now();
    const origRelaunch = app.relaunch.bind(app);

    app.relaunch = function guardedRelaunch(options) {
      const now = nowFn();
      let timestamps = [];
      try {
        if (fs.existsSync(guardFile)) {
          const parsed = JSON.parse(fs.readFileSync(guardFile, "utf8"));
          if (Array.isArray(parsed)) {
            timestamps = parsed.filter((t) => typeof t === "number" && Number.isFinite(t) && now - t >= 0 && now - t <= windowMs);
          }
        }
      } catch {
        timestamps = [];
      }

      if (timestamps.length >= maxRelaunches) {
        console.warn(
          `[claude-agentic] Blocked rapid app.relaunch() loop (${timestamps.length} relaunches in ${windowMs}ms)`
        );
        return false;
      }

      timestamps.push(now);
      try {
        fs.mkdirSync(path.dirname(guardFile), { recursive: true });
        const tmp = `${guardFile}.tmp.${process.pid}`;
        fs.writeFileSync(tmp, JSON.stringify(timestamps) + "\n", { mode: 0o600 });
        fs.renameSync(tmp, guardFile);
      } catch {}

      return origRelaunch(options);
    };
    return true;
  } catch (err) {
    console.warn("[claude-agentic] Failed to install relaunch loop guard:", err?.message || err);
    return false;
  }
}

function resetLoginRedirectGuards() {
  for (const wc of [...attachedContents]) {
    if (!wc || wc.isDestroyed?.()) {
      attachedContents.delete(wc);
      continue;
    }
    loginRedirectGuard.delete(wc);
  }
}

function clearSessionRejectionForCookies(cookies) {
  if (!Array.isArray(cookies)) return;
  for (const c of cookies) {
    if (!c || (c.name !== "sessionKey" && c.name !== "sessionKeyV3")) continue;
    if (typeof c.value === "string" && c.value.trim().length > 8) {
      clearRejectedSessionKey(c.value);
    }
  }
}

async function activateFreshSession(ses, sessionObj, opts = {}) {
  if (!ses || !sessionObj || !hasSessionKeyCookie(sessionObj.cookies)) return false;
  const sk = getSessionKeyValue(sessionObj.cookies);
  if (!sk) return false;
  if (opts.clearRejection === true) {
    clearSessionRejectionForCookies(sessionObj.cookies);
  } else if (isSessionKeyRejected(sk)) {
    return false;
  }
  const hydrated = await hydrateSessionCookies(ses, sessionObj);
  if (!hydrated) return false;
  resetLoginRedirectGuards();
  if (opts.navigate !== false) {
    reloadClaudeWindows({ forceToNewOnAuthGate: true });
  }
  return true;
}

function startSessionFileWatcher(ses, mgr, opts = {}) {
  if (sessionWatcherStarted) return;
  sessionWatcherStarted = true;
  const watchedDirs = new Set();
  const candidates = resolveSessionFileCandidates(mgr, opts);
  for (const filePath of candidates) {
    const dir = path.dirname(filePath);
    if (watchedDirs.has(dir)) continue;
    watchedDirs.add(dir);
    try {
      if (!fs.existsSync(dir)) continue;
      fs.watch(dir, (_event, filename) => {
        if (filename && filename !== "session.json") return;
        clearTimeout(sessionWatchTimer);
        sessionWatchTimer = setTimeout(() => {
          const loaded = loadSyncedAuthSession(mgr, { ...opts, force: true });
          const sk = getSessionKeyValue(loaded.cookies);
          if (loaded.sessionObj && ses && sk && !isSessionKeyRejected(sk)) {
            void activateFreshSession(ses, loaded.sessionObj, {
              clearRejection: false,
              navigate: true,
            });
          }
        }, 250);
      });
    } catch {}
  }
}

async function hydrateSessionCookies(ses, sessionObj) {
  let cookieStore = null;
  try {
    cookieStore = ses && ses.cookies ? ses.cookies : null;
  } catch {
    return false;
  }
  if (!cookieStore || !sessionObj) return false;
  const rawCookies = Array.isArray(sessionObj.cookies) ? sessionObj.cookies : [];
  const cookies = rawCookies.filter((c) => c && ALLOWED_CLAUDE_AUTH_COOKIES.has(c.name) && c.value);
  if (cookies.length === 0) return false;

  // Clear any previously hydrated IP-bound Cloudflare / storage-reset poison cookies.
  if (typeof cookieStore.remove === "function") {
    for (const bad of POISON_CLAUDE_COOKIES) {
      try {
        await cookieStore.remove("https://claude.ai", bad);
      } catch {}
    }
  }

  let hydratedSessionKey = false;
  for (const c of cookies) {
    if (!c || !c.name || !c.value) continue;
    const cookieDetails = {
      url: c.url || "https://claude.ai",
      name: c.name,
      value: c.value,
      domain: c.domain || ".claude.ai",
      path: c.path || "/",
      secure: c.secure !== false,
      httpOnly: Boolean(c.httpOnly),
      sameSite: c.sameSite || "lax",
    };
    if (typeof c.expirationDate === "number" && Number.isFinite(c.expirationDate)) {
      cookieDetails.expirationDate = c.expirationDate;
    }
    try {
      await cookieStore.set(cookieDetails);
      if (
        (c.name === "sessionKey" || c.name === "sessionKeyV3") &&
        typeof c.value === "string" &&
        c.value.trim().length > 8
      ) {
        hydratedSessionKey = true;
      }
    } catch (err) {
      console.warn("[claude-agentic] Cookie set failed for", c.name, err?.message || err);
    }
  }
  try {
    if (typeof cookieStore.flushStore === "function") {
      await cookieStore.flushStore();
    }
  } catch {}
  if (hydratedSessionKey) {
    updateCachedAuthCookies(sessionObj);
  }
  ensureOnboardingConfigFlags(sessionObj.accountUuid || "");
  return hydratedSessionKey;
}

async function captureSessionCookies(ses) {
  try {
    if (!ses || !ses.cookies) return [];
    const all = await ses.cookies.get({ domain: "claude.ai" });
    if (!Array.isArray(all)) return [];
    return all
      .filter((c) => c && ALLOWED_CLAUDE_AUTH_COOKIES.has(c.name) && c.value)
      .map((c) => ({
        url: "https://claude.ai",
        name: c.name,
        value: c.value,
        domain: c.domain || ".claude.ai",
        path: c.path || "/",
        secure: Boolean(c.secure),
        httpOnly: Boolean(c.httpOnly),
        sameSite: c.sameSite || "lax",
        ...(typeof c.expirationDate === "number" ? { expirationDate: c.expirationDate } : {}),
      }));
  } catch {
    return [];
  }
}

function hasSessionKeyCookie(cookies) {
  if (!Array.isArray(cookies)) return false;
  return cookies.some(
    (c) =>
      c &&
      (c.name === "sessionKey" || c.name === "sessionKeyV3") &&
      typeof c.value === "string" &&
      c.value.trim().length > 8
  );
}

function hasSessionCookies(sessionObj) {
  if (!sessionObj || typeof sessionObj !== "object") return false;
  if (hasSessionKeyCookie(sessionObj.cookies)) return true;
  return Array.isArray(sessionObj.cookies) && sessionObj.cookies.length > 0;
}

function isAnyLoginOrAuthGateUrl(url) {
  if (!url || typeof url !== "string") return false;
  return (
    /^https?:\/\/(preview\.)?claude\.(ai|com)\/(login|logout|get-started|getting-started|onboarding|welcome)(\/|\?|$)/i.test(
      url
    ) ||
    /^app:\/\/localhost\/(login|logout|get-started|getting-started|onboarding|welcome|setup-desktop-3p)(\/|\?|$)/i.test(
      url
    )
  );
}

function isOnboardingOrLoginUrl(url) {
  if (!url || typeof url !== "string") return false;
  if (isLogoutOrReauthUrl(url)) return false;
  return (
    /^https?:\/\/(preview\.)?claude\.(ai|com)\/(login|get-started|getting-started|onboarding|welcome)(\/|\?|$)/i.test(
      url
    ) ||
    /^app:\/\/localhost\/(login|get-started|getting-started|onboarding|welcome|setup-desktop-3p)(\/|\?|$)/i.test(url)
  );
}

function getDestinationUrl(url) {
  return typeof url === "string" && url.startsWith("app://localhost")
    ? "app://localhost/new"
    : "https://claude.ai/new";
}

function resolveDefaultSyncHost(mgr) {
  try {
    const cfgHost = mgr?.getAgenticConfig?.()?.remoteSync?.host;
    if (typeof cfgHost === "string" && cfgHost.trim()) {
      return cfgHost.trim();
    }
  } catch {}
  if (typeof process.env.CLAUDE_REMOTE_SYNC_HOST === "string" && process.env.CLAUDE_REMOTE_SYNC_HOST.trim()) {
    return process.env.CLAUDE_REMOTE_SYNC_HOST.trim();
  }
  return DEFAULT_REMOTE_SYNC_HOST;
}

function findEmailNearOAuth(node) {
  if (!node || typeof node !== "object") return "";
  const readEmail = (obj) => {
    if (!obj || typeof obj !== "object") return "";
    for (const key of ["email", "emailAddress", "email_address", "accountEmail", "primaryEmail"]) {
      const value = obj[key];
      if (typeof value === "string" && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return value.trim();
    }
    return "";
  };
  const direct = readEmail(node);
  if (direct) return direct;
  for (const key of ["user", "account", "profile", "identity", "accountInfo", "userInfo"]) {
    const child = node[key];
    const found = readEmail(child) || readEmail(child?.user) || readEmail(child?.profile);
    if (found) return found;
  }
  return "";
}

function findOAuthTokenEntry(node, depth = 0, meta = {}) {
  if (!node || typeof node !== "object" || depth > 6) return null;

  const nextMeta = {
    email: findEmailNearOAuth(node) || meta.email || "",
    accountUuid:
      (typeof node.accountUuid === "string" && node.accountUuid.trim()) ||
      (typeof node.account_uuid === "string" && node.account_uuid.trim()) ||
      (typeof node.accountId === "string" && node.accountId.trim()) ||
      meta.accountUuid ||
      "",
    orgUuid:
      (typeof node.orgUuid === "string" && node.orgUuid.trim()) ||
      (typeof node.org_uuid === "string" && node.org_uuid.trim()) ||
      (typeof node.organizationUuid === "string" && node.organizationUuid.trim()) ||
      meta.orgUuid ||
      "",
  };

  const directToken =
    (typeof node.accessToken === "string" && node.accessToken.trim()) ||
    (typeof node.access_token === "string" && node.access_token.trim()) ||
    (typeof node.oauthToken === "string" && node.oauthToken.trim()) ||
    (typeof node.token === "string" && node.token.trim().length > 10 ? node.token.trim() : "");

  if (directToken) {
    const refreshToken =
      (typeof node.refreshToken === "string" && node.refreshToken.trim()) ||
      (typeof node.refresh_token === "string" && node.refresh_token.trim()) ||
      "";
    const expiresAt = node.expiresAt ?? node.expires_at ?? node.expiry ?? null;
    return {
      oauth: {
        accessToken: directToken,
        ...(refreshToken ? { refreshToken } : {}),
        ...(expiresAt !== null && expiresAt !== undefined ? { expiresAt } : {}),
      },
      email: nextMeta.email,
      accountUuid: nextMeta.accountUuid,
      orgUuid: nextMeta.orgUuid,
    };
  }

  const values = Array.isArray(node) ? node : Object.values(node);
  let fallback = null;
  for (const val of values) {
    if (!val) continue;
    let candidate = val;
    if (typeof val === "string" && (val.trim().startsWith("{") || val.trim().startsWith("["))) {
      try {
        candidate = JSON.parse(val);
      } catch {
        continue;
      }
    }
    if (candidate && typeof candidate === "object") {
      const hit = findOAuthTokenEntry(candidate, depth + 1, nextMeta);
      if (hit) {
        if (hit.oauth.accessToken.startsWith("sk-ant-oat")) return hit;
        if (!fallback) fallback = hit;
      }
    }
  }
  return fallback;
}

function chooseExportProfile(mgr, status, payload) {
  const profiles = (status?.profiles || []).filter((p) => p.hasSession);
  if (profiles.length === 0) return "default";
  const sessionKey = getSessionKeyValue(payload.cookies);
  const oauthToken = payload.oauth?.accessToken || "";
  const uuid = String(payload.accountUuid || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();
  let activeSession = null;

  for (const p of profiles) {
    let saved;
    try {
      saved = mgr.readProfileSession(p.name);
    } catch { continue; }
    if (!saved) continue;
    if (uuid && saved.accountUuid === uuid) return p.name;
    if (email && String(saved.email || "").trim().toLowerCase() === email) return p.name;
    if (sessionKey && sessionKey === getSessionKeyValue(saved.cookies)) return p.name;
    const savedSessionKey = getSessionKeyValue(saved.cookies);
    if (oauthToken && oauthToken === saved.oauth?.accessToken &&
        (!sessionKey || !savedSessionKey || sessionKey === savedSessionKey)) return p.name;
    if (p.name === status?.active) activeSession = saved;
  }

  // A newly signed-in native account must not overwrite the credentials of
  // the previously selected account in the pool.
  const conflictingIdentity =
    (uuid && activeSession?.accountUuid && uuid !== activeSession.accountUuid) ||
    (email && activeSession?.email && email !== String(activeSession.email).trim().toLowerCase());
  const conflictingAuth =
    sessionKey && getSessionKeyValue(activeSession?.cookies) &&
    sessionKey !== getSessionKeyValue(activeSession.cookies);
  if (conflictingIdentity || conflictingAuth) {
    const identity = uuid || email || sessionKey || oauthToken;
    const suffix = crypto.createHash("sha256").update(identity).digest("hex").slice(0, 10);
    return `desktop-${suffix}`;
  }
  return status?.active || "default";
}

function extractOAuthFromDesktopConfig(safeStorage, cfgPath = resolveDesktopConfigPath()) {
  const empty = { oauth: null, email: "", accountUuid: "", orgUuid: "", accountUuidFromToken: false };
  try {
    if (!cfgPath || !fs.existsSync(cfgPath)) return empty;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    if (!cfg || typeof cfg !== "object") return empty;

    const lastKnownAccountUuid =
      typeof cfg.lastKnownAccountUuid === "string" ? cfg.lastKnownAccountUuid.trim() : "";
    let canDecrypt = false;
    try {
      canDecrypt = Boolean(
        safeStorage &&
          typeof safeStorage.isEncryptionAvailable === "function" &&
          safeStorage.isEncryptionAvailable() &&
          typeof safeStorage.decryptString === "function"
      );
    } catch {
      canDecrypt = false;
    }

    for (const key of ["oauth:tokenCacheV2", "oauth:tokenCache"]) {
      const raw = cfg[key];
      if (!raw) continue;
      let parsed = null;
      if (typeof raw === "object") {
        parsed = raw;
      } else if (typeof raw === "string") {
        if (canDecrypt) {
          try {
            const plain = safeStorage.decryptString(Buffer.from(raw, "base64"));
            parsed = JSON.parse(plain);
          } catch {}
        }
        if (!parsed && (raw.trim().startsWith("{") || raw.trim().startsWith("["))) {
          try {
            parsed = JSON.parse(raw);
          } catch {}
        }
      }
      if (!parsed) continue;
      const found = findOAuthTokenEntry(parsed);
      if (found && found.oauth?.accessToken) {
        return {
          oauth: found.oauth,
          email: found.email || "",
          accountUuid: found.accountUuid || lastKnownAccountUuid,
          orgUuid: found.orgUuid || "",
          accountUuidFromToken: Boolean(found.accountUuid),
        };
      }
    }

    return { oauth: null, email: "", accountUuid: lastKnownAccountUuid, orgUuid: "", accountUuidFromToken: false };
  } catch {
    return empty;
  }
}

async function lookupNativeAccountEmail(ses, sessionKey) {
  if (!ses || typeof ses.fetch !== "function" || !sessionKey) return "";
  const cacheKey = crypto.createHash("sha256").update(sessionKey).digest("hex");
  const cached = accountEmailLookups.get(cacheKey);
  if (cached && Date.now() - cached.checkedAt < 300_000) return cached.email;

  let email = "";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);
  timeout.unref?.();
  try {
    // Use Electron's session fetch so Claude's existing first-party cookies
    // authenticate the request without exposing session keys to the renderer.
    const response = await ses.fetch("https://claude.ai/api/account", {
      credentials: "include",
      headers: { accept: "application/json" },
      signal: controller.signal,
    });
    if (response?.ok) email = findEmailNearOAuth(await response.json());
  } catch {} finally {
    clearTimeout(timeout);
  }
  accountEmailLookups.set(cacheKey, { email, checkedAt: Date.now() });
  if (accountEmailLookups.size > 32) {
    accountEmailLookups.delete(accountEmailLookups.keys().next().value);
  }
  return email;
}

async function exportActiveDesktopSession(opts = {}) {
  const { ses, safeStorage, mgr, profileName, configPath } = opts;
  if (!mgr) return { exported: false };

  let cookies = [];
  if (ses && ses.cookies) {
    try {
      cookies = await captureSessionCookies(ses);
    } catch {}
  }
  const capturedSk = getSessionKeyValue(cookies);
  const hasCookies = hasSessionKeyCookie(cookies) && (!capturedSk || !isSessionKeyRejected(capturedSk));
  const extracted = extractOAuthFromDesktopConfig(safeStorage, configPath || resolveDesktopConfigPath());
  const hasOAuth = Boolean(extracted.oauth && extracted.oauth.accessToken);

  if (!hasCookies && !hasOAuth) {
    return { exported: false };
  }

  let status = null;
  try {
    status = mgr.getStatus();
  } catch {}
  let email = extracted.email;
  if (!email && hasCookies) {
    for (const p of status?.profiles || []) {
      try {
        if (getSessionKeyValue(mgr.readProfileSession(p.name)?.cookies) === capturedSk && p.email?.includes("@")) {
          email = p.email;
          break;
        }
      } catch {}
    }
    if (!email) email = await lookupNativeAccountEmail(ses, capturedSk);
  }
  const payload = {
    ...(hasCookies ? { cookies } : {}),
    ...(hasOAuth ? { oauth: extracted.oauth } : {}),
    ...(email ? { email } : {}),
    ...(extracted.accountUuid && (extracted.accountUuidFromToken || !hasCookies)
      ? { accountUuid: extracted.accountUuid } : {}),
    ...(extracted.orgUuid ? { orgUuid: extracted.orgUuid } : {}),
    activate: !status?.active,
  };
  const targetProfile = profileName || chooseExportProfile(mgr, status, payload);
  if (!profileName && status?.active && targetProfile !== status.active) {
    payload.activate = true;
  }

  try {
    if (typeof mgr.saveSession === "function") {
      mgr.saveSession(targetProfile, payload);
    } else {
      mgr.addProfile(targetProfile, payload);
    }
    return {
      exported: true,
      profile: targetProfile,
      hasCookies,
      hasOAuth,
    };
  } catch (err) {
    console.warn("[claude-agentic] Auto-export session failed:", err?.message || err);
    return { exported: false, error: err?.message || String(err) };
  }
}

function scheduleAutoExport(ses, safeStorage, mgr) {
  if (!mgr || !ses) return;
  clearTimeout(autoExportTimer);
  autoExportTimer = setTimeout(() => {
    void exportActiveDesktopSession({ ses, safeStorage, mgr });
  }, AUTO_EXPORT_DEBOUNCE_MS);
}

async function ensureSessionHydratedOrSynced(ses, mgr, opts = {}) {
  if (!mgr || !ses) return null;
  let activeSession = null;
  try {
    activeSession = mgr.getActiveSession();
  } catch {
    activeSession = null;
  }

  if (!hasSessionKeyCookie(activeSession?.cookies)) {
    const now = Date.now();
    const force = Boolean(opts.forceSync);
    if (!startupSyncPromise && (force || now - lastStartupSyncAttemptAt > 15_000)) {
      lastStartupSyncAttemptAt = now;
      const host = opts.host || resolveDefaultSyncHost(mgr);
      startupSyncPromise = Promise.resolve()
        .then(() => mgr.syncRemoteProfiles({ host }))
        .catch((err) => {
          console.warn("[claude-agentic] Auto-sync from", host, "failed:", err?.message || err);
          return null;
        })
        .finally(() => {
          startupSyncPromise = null;
        });
    }
    if (startupSyncPromise) {
      await startupSyncPromise;
    }
    try {
      activeSession = mgr.getActiveSession();
    } catch {
      activeSession = null;
    }
  }

  if (activeSession && hasSessionKeyCookie(activeSession.cookies)) {
    const hydrated = await hydrateSessionCookies(ses, activeSession);
    return hydrated ? activeSession : null;
  }

  ensureOnboardingConfigFlags(activeSession?.accountUuid || "");
  return null;
}

function startRemotePoolSync(mgr) {
  if (!mgr || remoteSyncTimer) return;
  let intervalSec = 300;
  try {
    const cfg = mgr.getAgenticConfig()?.remoteSync;
    const configured = Number(cfg?.intervalSec);
    if (Number.isFinite(configured) && configured > 0) {
      intervalSec = Math.max(60, Math.min(3600, configured));
    }
  } catch {}
  remoteSyncTimer = setTimeout(async () => {
    remoteSyncTimer = null;
    try {
      const cfg = mgr.getAgenticConfig()?.remoteSync;
      if (cfg?.enabled && cfg?.host && !remoteSyncRunning) {
        remoteSyncRunning = true;
        try {
          await mgr.syncRemoteProfiles({ host: cfg.host, user: cfg.user, sshPort: cfg.sshPort });
        } catch (err) {
          console.warn("[claude-agentic] Periodic Claude pool sync failed:", err?.message || err);
        } finally {
          remoteSyncRunning = false;
        }
      }
    } catch {}
    startRemotePoolSync(mgr);
  }, intervalSec * 1000);
  remoteSyncTimer.unref?.();
}

function attachOnboardingNavigationGuard(_wc, _ses, _mgr) {
  // Intentionally do not intercept will-navigate or call wc.loadURL() inside will-navigate:
  // redirecting during will-navigate causes redirect bounce loops with Claude Desktop's router.
  // Safe single-shot onboarding redirect is handled in tryOnboardingDomReadyRedirect() on dom-ready.
}

async function tryOnboardingDomReadyRedirect(wc, ses, mgr) {
  try {
    if (!wc || wc.isDestroyed?.() || !ses) return false;
    const url = wc.getURL?.() || "";
    if (!isOnboardingOrLoginUrl(url)) return false;

    let activeSession = null;
    if (mgr) {
      try {
        activeSession = mgr.getActiveSession();
      } catch {
        activeSession = null;
      }
      if (!hasSessionKeyCookie(activeSession?.cookies)) {
        activeSession = await ensureSessionHydratedOrSynced(ses, mgr);
      }
    }
    if (!hasSessionKeyCookie(activeSession?.cookies)) {
      const loaded = loadSyncedAuthSession(mgr, { force: true });
      if (loaded.sessionObj && hasSessionKeyCookie(loaded.cookies)) {
        activeSession = loaded.sessionObj;
      }
    }

    const attempts = loginRedirectGuard.get(wc) || 0;
    const sk = getSessionKeyValue(activeSession?.cookies);
    if (
      !activeSession ||
      !hasSessionKeyCookie(activeSession.cookies) ||
      !sk ||
      isSessionKeyRejected(sk) ||
      attempts >= MAX_ONBOARDING_REDIRECTS
    ) {
      return false;
    }

    loginRedirectGuard.set(wc, attempts + 1);
    const hydrated = await hydrateSessionCookies(ses, activeSession);
    if (!hydrated) return false;

    const dest = getDestinationUrl(url);
    if (!wc.isDestroyed?.()) {
      await wc.loadURL(dest);
      return true;
    }
  } catch {}
  return false;
}

function broadcastStateChange(status) {
  for (const wc of [...attachedContents]) {
    if (!wc || wc.isDestroyed?.()) {
      attachedContents.delete(wc);
      continue;
    }
    try {
      wc.send("claude-pool:state-changed", status);
    } catch {}
  }
}

function reloadClaudeWindows(opts = {}) {
  const forceToNewOnAuthGate = opts.forceToNewOnAuthGate !== false;
  for (const wc of [...attachedContents]) {
    if (!wc || wc.isDestroyed?.()) {
      attachedContents.delete(wc);
      continue;
    }
    try {
      const url = wc.getURL() || "";
      if (isOnboardingOrLoginUrl(url) || (forceToNewOnAuthGate && isAnyLoginOrAuthGateUrl(url))) {
        wc.loadURL(getDestinationUrl(url)).catch(() => {});
      } else if (url.includes("claude.ai") || url.startsWith("app://localhost")) {
        wc.reload();
      }
    } catch {}
  }
}

function isTargetClaudeUrl(url) {
  if (!url) return false;
  return (
    url.startsWith("app://localhost") ||
    url.startsWith("https://claude.ai") ||
    url.startsWith("https://preview.claude.ai") ||
    url.startsWith("https://claude.com") ||
    url.startsWith("https://preview.claude.com") ||
    url.startsWith("http://claude.ai") ||
    url.startsWith("file://")
  );
}

async function injectLiveAssets(wc) {
  if (!wc || wc.isDestroyed?.()) return;
  const url = wc.getURL() || "";
  if (!isTargetClaudeUrl(url)) return;

  try {
    if (fs.existsSync(LIVE_CSS_PATH)) {
      const css = fs.readFileSync(LIVE_CSS_PATH, "utf8");
      const prevKey = cssKeyByContents.get(wc);
      if (prevKey && typeof wc.removeInsertedCSS === "function") {
        await wc.removeInsertedCSS(prevKey).catch(() => {});
      }
      const key = await wc.insertCSS(css);
      cssKeyByContents.set(wc, key);
    }
  } catch (err) {
    console.warn("[claude-agentic] CSS inject failed:", err?.message || err);
  }

  try {
    if (fs.existsSync(LIVE_JS_PATH)) {
      const js = fs.readFileSync(LIVE_JS_PATH, "utf8");
      await wc.executeJavaScript(js, true);
    }
  } catch (err) {
    console.warn("[claude-agentic] JS inject failed:", err?.message || err);
  }
}

function startLiveWatcher() {
  if (watcherStarted) return;
  watcherStarted = true;
  try {
    fs.mkdirSync(PATCH_DIR, { recursive: true });
    fs.watch(PATCH_DIR, (_event, filename) => {
      if (!filename) return;
      if (filename !== "claude-live.js" && filename !== "claude-live.css") return;
      clearTimeout(reloadTimer);
      reloadTimer = setTimeout(() => {
        for (const wc of [...attachedContents]) {
          if (!wc || wc.isDestroyed?.()) {
            attachedContents.delete(wc);
            continue;
          }
          void injectLiveAssets(wc);
        }
      }, 160);
    });
  } catch {}
}

function extractHeader(headers, name) {
  if (!headers || typeof headers !== "object") return null;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) {
      return Array.isArray(v) ? v[0] : v;
    }
  }
  return null;
}

function attachRateLimitRotation(ses, mgr) {
  try {
    if (!ses || !ses.webRequest || typeof ses.webRequest.onCompleted !== "function" || !mgr) return;
    const filter = {
      urls: ["https://claude.ai/api/*", "https://api.anthropic.com/*"],
    };
    let rotating = false;

    ses.webRequest.onCompleted(filter, async (details) => {
      try {
        const status = mgr.getStatus();
        const active = status.active;
        if (!active) return;

        const remHeader = extractHeader(details.responseHeaders, "anthropic-ratelimit-requests-remaining");
        const limHeader = extractHeader(details.responseHeaders, "anthropic-ratelimit-requests-limit");
        const resetHeader = extractHeader(details.responseHeaders, "anthropic-ratelimit-requests-reset");
        if (remHeader !== null && limHeader !== null) {
          const rem = Number(remHeader);
          const lim = Number(limHeader);
          if (Number.isFinite(rem) && Number.isFinite(lim) && lim > 0) {
            mgr.recordUsage(active, {
              remainingFraction: rem / lim,
              resetAt: resetHeader || null,
            });
          }
        }

        if (details.statusCode === 429 && status.autoSwitch && !rotating) {
          rotating = true;
          try {
            const retryRaw = extractHeader(details.responseHeaders, "retry-after");
            const retrySec = retryRaw ? Number(retryRaw) : 300;
            const result = mgr.markRateLimited(active, Number.isFinite(retrySec) && retrySec > 0 ? retrySec : 300);
            if (result.rotated && result.session) {
              await hydrateSessionCookies(ses, result.session);
              broadcastStateChange(result.status);
            }
          } finally {
            setTimeout(() => {
              rotating = false;
            }, 1500);
          }
        }
      } catch {}
    });
  } catch {}
}

function getDefaultSessionSafe(session) {
  try {
    return session && session.defaultSession ? session.defaultSession : null;
  } catch {
    return null;
  }
}

function registerIpcHandlers(electron, mgr) {
  let ipcMain;
  let session;
  try {
    ipcMain = electron && electron.ipcMain;
    session = electron && electron.session;
  } catch {
    return;
  }
  if (!ipcMain || typeof ipcMain.handle !== "function" || !mgr) return;

  const handlers = {
    "claude-pool:status": () => mgr.getStatus(),
    "claude-pool:usage": () => mgr.getPooledUsage(),
    "claude-pool:getConfig": () => mgr.getAgenticConfig(),
    "claude-pool:saveConfig": (_ev, partial) => mgr.saveAgenticConfig(partial || {}),
    "claude-pool:getIdentity": () => mgr.getIdentity(),
    "claude-pool:setAutoSwitch": (_ev, enabled) => mgr.setAutoSwitch(Boolean(enabled)),
    "claude-pool:add": async (_ev, name, opts = {}) => {
      const payload = { ...opts };
      const ses = getDefaultSessionSafe(session);
      if (!payload.sessionKey && !Array.isArray(payload.cookies) && ses) {
        const captured = await captureSessionCookies(ses);
        payload.cookies = captured;
      }
      const nextStatus = mgr.addProfile(name || `account-${Date.now()}`, payload);
      const activeSession = mgr.getActiveSession();
      if (activeSession && ses) {
        await hydrateSessionCookies(ses, activeSession);
      }
      return nextStatus;
    },
    "claude-pool:remove": async (_ev, name) => {
      const nextStatus = mgr.removeProfile(name, { deleteSnapshot: true });
      const activeSession = mgr.getActiveSession();
      const ses = getDefaultSessionSafe(session);
      if (activeSession && ses) {
        await hydrateSessionCookies(ses, activeSession);
      }
      return nextStatus;
    },
    "claude-pool:switch": async (_ev, name) => {
      const res = mgr.switchProfile(name);
      const ses = getDefaultSessionSafe(session);
      if (res.session && ses) {
        await activateFreshSession(ses, res.session, { clearRejection: true, navigate: true });
      }
      return res.status;
    },
    "claude-pool:syncRemote": async (_ev, opts = {}) => {
      const res = await mgr.syncRemoteProfiles(opts || {});
      const activeSession = mgr.getActiveSession();
      const ses = getDefaultSessionSafe(session);
      if (activeSession && ses && hasSessionKeyCookie(activeSession.cookies)) {
        await activateFreshSession(ses, activeSession, { clearRejection: true, navigate: true });
      }
      return res;
    },
  };

  for (const [channel, fn] of Object.entries(handlers)) {
    try {
      ipcMain.removeHandler(channel);
    } catch {}
    try {
      ipcMain.handle(channel, fn);
    } catch (err) {
      console.warn("[claude-agentic] Failed to register IPC handler", channel, err?.message || err);
    }
  }

  try {
    ipcMain.removeAllListeners("claude-pool:has-session-sync");
  } catch {}
  try {
    ipcMain.on("claude-pool:has-session-sync", (event) => {
      try {
        const active = mgr ? mgr.getActiveSession() : null;
        if (active && hasSessionKeyCookie(active.cookies)) {
          const sk = getSessionKeyValue(active.cookies);
          if (sk && !isSessionKeyRejected(sk)) {
            event.returnValue = true;
            return;
          }
        }
        const loaded = loadSyncedAuthSession(mgr);
        const loadedSk = getSessionKeyValue(loaded.cookies);
        event.returnValue = Boolean(
          loaded.sessionObj && hasSessionKeyCookie(loaded.cookies) && loadedSk && !isSessionKeyRejected(loadedSk)
        );
      } catch {
        event.returnValue = false;
      }
    });
  } catch {}
}

function attachMainPatches() {
  if (mainAttached) return;
  mainAttached = true;

  let electron;
  try {
    electron = require("electron");
  } catch {
    return;
  }
  const { app, session } = electron;
  if (!app) return;

  installRelaunchLoopGuard(app);

  const mgr = getPoolManager();
  if (mgr) {
    try {
      mgr.onChange((status) => broadcastStateChange(status));
    } catch {}
  }

  // Set onboarding bypass flags before any window loads so Claude Desktop's
  // router never enters the onboarding/login flow.
  try {
    ensureOnboardingConfigFlags(SCAFFOLD_ACCOUNT_UUID);
  } catch {}

  const init = async () => {
    try {
      registerIpcHandlers(electron, mgr);
      startLiveWatcher();

      const ses = getDefaultSessionSafe(session);
      if (ses) {
        // Attach network-layer auth cookie injector BEFORE any first request goes out,
        // and pre-warm from local session.json even if pool manager has not synced yet.
        attachAuthCookieHeaderInjector(ses, mgr);
        startSessionFileWatcher(ses, mgr);
        const preloaded = loadSyncedAuthSession(mgr, { force: true });
        if (preloaded.sessionObj && hasSessionKeyCookie(preloaded.cookies)) {
          await hydrateSessionCookies(ses, preloaded.sessionObj);
        }
      }

      if (mgr && ses) {
        // Export any locally signed-in session (e.g. on devbox) so pool state is populated immediately.
        await exportActiveDesktopSession({
          ses,
          safeStorage: electron.safeStorage,
          mgr,
        });

        await ensureSessionHydratedOrSynced(ses, mgr);
        attachRateLimitRotation(ses, mgr);
      }
      if (mgr) startRemotePoolSync(mgr);

      // Attach the unified Electron Chat MCP control host inside Claude Desktop's main process.
      try {
        const hostMod = loadElectronChatHostModule();
        if (hostMod && typeof hostMod.attachElectronChatHost === "function") {
          await hostMod.attachElectronChatHost(electron, {
            attachedContents,
            patchDir: PATCH_DIR,
            mgr,
          });
        }
      } catch (hostErr) {
        console.warn("[claude-agentic] Electron chat host attach failed:", hostErr?.message || hostErr);
      }
    } catch (err) {
      console.warn("[claude-agentic] Startup init failed:", err?.message || err);
    }
  };

  // Pre-warm synced auth cookies synchronously before any Electron session or navigation starts.
  try {
    loadSyncedAuthSession(mgr, { force: true });
  } catch {}

  try {
    app.on("session-created", (ses) => {
      try {
        attachAuthCookieHeaderInjector(ses, mgr);
      } catch {}
    });
  } catch {}

  try {
    app.on("web-contents-created", (_ev, wc) => {
      try {
        attachedContents.add(wc);
        wc.on("destroyed", () => attachedContents.delete(wc));

        const defaultSes = getDefaultSessionSafe(session);
        const wcSes = wc && wc.session ? wc.session : null;
        if (defaultSes) {
          attachAuthCookieHeaderInjector(defaultSes, mgr);
        }
        if (wcSes && wcSes !== defaultSes) {
          attachAuthCookieHeaderInjector(wcSes, mgr);
        }

        if (mgr) {
          attachOnboardingNavigationGuard(wc, wcSes || defaultSes, mgr);
        }

        const handleReady = async () => {
          try {
            if (!wc || wc.isDestroyed?.()) return;
            // Inject scaffold fetch interceptor FIRST so Claude Desktop never
            // reaches Anthropic's real auth/bootstrap endpoints.
            await injectScaffoldInterceptor(wc, mgr);
            const currentSes = (wc && wc.session) || getDefaultSessionSafe(session);
            if (currentSes) {
              attachAuthCookieHeaderInjector(currentSes, mgr);
              const redirected = await tryOnboardingDomReadyRedirect(wc, currentSes, mgr);
              if (redirected) return;
            }
            await injectLiveAssets(wc);
          } catch {}
        };

        const trackLogoutOrReauth = (navUrl) => {
          try {
            if (isLogoutOrReauthUrl(navUrl)) {
              const loaded = loadSyncedAuthSession(mgr);
              const sk = getSessionKeyValue(loaded.cookieMap);
              markSessionKeyRejected(sk, `navigated to ${navUrl}`);
            }
          } catch {}
        };

        wc.on("will-redirect", (_ev, navUrl) => {
          trackLogoutOrReauth(navUrl);
        });
        wc.on("did-navigate", (_ev, navUrl) => {
          trackLogoutOrReauth(navUrl);
          // A full navigation destroys the renderer JS context, so the interceptor
          // must be re-installed. Clear the guard so injectScaffoldInterceptor re-runs.
          scaffoldInterceptorAttached.delete(wc);
        });
        wc.on("dom-ready", () => {
          trackLogoutOrReauth(wc.getURL?.() || "");
          void handleReady();
        });
        wc.on("did-navigate-in-page", (_ev, navUrl) => {
          try {
            const url = navUrl || wc.getURL?.() || "";
            trackLogoutOrReauth(url);
            if (isOnboardingOrLoginUrl(url)) {
              const currentSes = (wc && wc.session) || getDefaultSessionSafe(session);
              if (currentSes) {
                void tryOnboardingDomReadyRedirect(wc, currentSes, mgr);
              }
            }
          } catch {}
        });
        wc.on("did-finish-load", () => {
          try {
            void injectLiveAssets(wc);
            const url = wc.getURL?.() || "";
            const currentSes = getDefaultSessionSafe(session);
            if (isTargetClaudeUrl(url) && !isAnyLoginOrAuthGateUrl(url) && mgr && currentSes) {
              scheduleAutoExport(currentSes, electron.safeStorage, mgr);
            }
          } catch {}
        });
      } catch {}
    });

    if (app.isReady()) {
      void init();
    } else {
      app.whenReady().then(() => void init()).catch(() => {});
    }
  } catch (err) {
    console.warn("[claude-agentic] attachMainPatches failed:", err?.message || err);
  }
}

module.exports = {
  attachMainPatches,
  loadElectronChatHostModule,
  resolvePatchDir,
  resolveDesktopConfigPath,
  resolveClaudeStateDirs,
  resolveSessionFileCandidates,
  extractAllowlistedCookies,
  buildAuthCookieMap,
  loadSyncedAuthSession,
  mergeCookieHeader,
  attachAuthCookieHeaderInjector,
  attachSessionRejectionWatcher,
  installRelaunchLoopGuard,
  getSessionKeyValue,
  markSessionKeyRejected,
  isSessionKeyRejected,
  clearRejectedSessionKey,
  isLogoutOrReauthUrl,
  isCookieInjectionExcludedUrl,
  hydrateSessionCookies,
  ensureOnboardingConfigFlags,
  extractOAuthFromDesktopConfig,
  exportActiveDesktopSession,
  ensureSessionHydratedOrSynced,
  attachOnboardingNavigationGuard,
  tryOnboardingDomReadyRedirect,
  isAnyLoginOrAuthGateUrl,
  isOnboardingOrLoginUrl,
  activateFreshSession,
  resetLoginRedirectGuards,
  hasSessionKeyCookie,
  resolveDefaultSyncHost,
  ALLOWED_CLAUDE_AUTH_COOKIES,
  POISON_CLAUDE_COOKIES,
  MAX_ONBOARDING_REDIRECTS,
};
