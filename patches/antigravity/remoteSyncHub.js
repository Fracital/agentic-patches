"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { URL } = require("url");
let DarkmatterIpcBridge = null;
try {
  ({ DarkmatterIpcBridge } = require("./darkmatterIpcBridge.js"));
} catch {
  DarkmatterIpcBridge = null;
}

const SYNC_STORAGE_PREFIXES = [
  "antigravity-multi-conversation-layout-v3-",
  "aux-pane-",
  "sidebar_",
  "jetski.browser.history.persist:",
];

const SYNC_STORAGE_EXACT_KEYS = [
  "projectsOrder",
  "projectsGroupBy",
  "lastCreatedProjectId",
  "new-convo-last-selected-project",
  "new-convo-magic-workspace-selected",
  "pinned_conversations_order",
  "agy.tabStrip.v1",
  "agy.sidebarOrder.v1",
  "sidebarWidth",
  "auxPaneWidth",
  "zoomLevel",
  "agy.onboarding.welcomeModalSeen",
  "jetski.onboarding.cloudResourceDisclosureSeen",
  "agy.workflows.deprecation_banner_dismissed",
  "ide-install-wizard-shown",
];

const SYNC_STORAGE_EXACT_KEY_SET = new Set(SYNC_STORAGE_EXACT_KEYS);

const DRAFT_TYPING_IDLE_MS = 15_000;
const DRAFT_EXPIRE_MS = 10 * 60_000;
const PENDING_VARIANT_MAX_AGE_MS = 120_000;
const SSE_PING_INTERVAL_MS = 20_000;
const WATCH_DEBOUNCE_MS = 120;
const CLAUDE_WATCH_DEBOUNCE_MS = 250;
const MAX_BODY_BYTES = 4 * 1024 * 1024;
const QR_REDEEM_MAX_BODY_BYTES = 4096;
const DAEMON_META_MAX_LEN = 128;
const MAX_SSE_BACKPRESSURE_BYTES = 512 * 1024;
const DELTA_RING_BUFFER_SIZE = 64;
const DEBUG_ERROR_MAX_ENTRIES = 200;
const MAX_RECONNECT_BACKOFF_MS = 30_000;
const DEFAULT_DAEMON_HUB_PORT = 29414;
const DEFAULT_DARKMATTER_DAEMON_PORT = 29415;
const DARKMATTER_DAEMON_PROBE_TIMEOUT_MS = 250;
const DARKMATTER_SESSION_VERSION = "1.0.0";
const DARKMATTER_SYNC_CAPABILITIES = Object.freeze([
  "chat",
  "sync",
  "qr",
  "mcp",
  "terminal",
  "voice",
  "accounts",
]);
const QR_CODE_TTL_MS = 300_000;
const QR_CODE_TTL_SECONDS = 300;
const QR_MAX_PENDING = 64;
const QR_REDEEM_MAX_FAILURES = 5;
const QR_REDEEM_LOCKOUT_MS = 60_000;
const QR_REDEEM_MAX_BUCKETS = 1024;
const SYNC_CHAIN_STATE_FILE = "darkmatter-sync-chain.json";
const DEFAULT_ALLOWED_LOOPBACK_HOSTS = Object.freeze(["127.0.0.1", "localhost", "::1"]);
const SYNC_WORD_COUNT = 25;
const DARKMATTER_ROUTES = new Set([
  "/v1/sync/health",
  "/v1/sync/sessions",
  "/api/sync/sessions",
  "/api/sync/qr-code",
  "/v1/sync/qr-code",
  "/api/sync/qr-redeem",
  "/v1/trust/qr-redeem",
]);
const SYNC_WORDLIST = Object.freeze([
  "able", "acid", "acre", "aged", "aide", "airy", "also", "alto", "arch", "area", "army", "atom",
  "aunt", "auto", "avid", "away", "axis", "baby", "back", "bail", "bake", "bald", "ball", "band",
  "bank", "bare", "bark", "barn", "base", "bath", "bead", "beam", "bean", "bear", "beat", "bell",
  "belt", "bend", "best", "bike", "bind", "bird", "bite", "blog", "blot", "blue", "blur", "boat",
  "body", "boil", "bold", "bolt", "bond", "bone", "book", "boom", "boot", "born", "both", "bowl",
  "bulk", "bull", "bump", "burn", "busy", "byte", "cafe", "cage", "cake", "calm", "came", "camp",
  "cane", "cape", "card", "care", "cart", "case", "cash", "cast", "cave", "cell", "cent", "chat",
  "chef", "chin", "chip", "chop", "city", "clad", "clam", "clan", "clap", "clay", "clip", "club",
  "clue", "coal", "coat", "code", "coil", "coin", "cold", "comb", "come", "cone", "cook", "cool",
  "copy", "cord", "core", "cork", "corn", "cost", "cozy", "crab", "crew", "crop", "crow", "cube",
  "cure", "curl", "cute", "cyan", "dark", "dart", "dash", "data", "date", "dawn", "deal", "dear",
  "deck", "deep", "deer", "demo", "desk", "dial", "dice", "diet", "dime", "dine", "dirt", "disc",
  "dish", "disk", "dive", "dock", "does", "doll", "dome", "done", "door", "dose", "dove", "down",
  "draw", "drop", "drum", "dual", "duck", "duct", "duet", "dull", "dune", "dusk", "dust", "duty",
  "each", "earn", "ease", "east", "easy", "echo", "edge", "edit", "else", "emit", "epic", "even",
  "ever", "exam", "exit", "face", "fact", "fade", "fail", "fair", "fake", "fall", "fame", "farm",
  "fast", "fate", "fear", "feed", "feel", "felt", "fern", "fest", "file", "fill", "film", "find",
  "fine", "fire", "firm", "fish", "fist", "five", "flag", "flat", "flaw", "flea", "flew", "flex",
  "flip", "flow", "foam", "fold", "folk", "fond", "font", "food", "foot", "ford", "fork", "form",
  "fort", "foul", "four", "free", "frog", "from", "fuel", "full", "fund", "fury", "fuse", "gain",
  "gale", "game", "gang", "gate", "gave", "gaze", "gear", "gene", "gift", "girl", "give", "glad",
  "glow", "glue", "goal", "goat",
]);
const SAFE_DESTINATION_RE = /^[A-Za-z0-9._@:\[\]-]+$/;
const PAGES_DEV_SUBDOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.darkmatter-8v9\.pages\.dev$/;
const HOST_PORT_RE = /^\d{1,5}$/;
const ASCII_WORD_RE = /^[a-z]+$/;
const SHA256_BYTES_LEN = 32;

const SYNCABLE_PATCH_FILES = Object.freeze([
  "live.js",
  "live.css",
  "domBus.js",
  "conversationStore.js",
  "themePresets.js",
  "backgrounds.js",
  "tabStrip.js",
  "tabAutocomplete.js",
  "multiMonitor.js",
  "multiMonitorUi.js",
  "cosUi.js",
  "voiceAgentMain.js",
  "voiceAgentUi.js",
  "mainLive.js",
  "accountProxy.js",
  "systemPromptPreamble.js",
  "toolCompat.js",
  "chatgptCos.js",
  "personaMod.js",
  "orchestratorPolicer.js",
  "modelFallback.js",
  "freebuffProvider.js",
  "realBrowserAuth.js",
  "remoteSyncHub.js",
  "customPatches.js",
  "package.json",
  "icon-2.0.png",
  "avatar.png",
]);
const SYNCABLE_PATCH_FILE_SET = new Set(SYNCABLE_PATCH_FILES);
const SHA256_HEX_RE = /^[0-9a-f]{64}$/i;

function resolveDefaultPatchDir() {
  if (process.env.AGY_PATCH_DIR) return path.resolve(process.env.AGY_PATCH_DIR);
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "antigravity-patch");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "antigravity-patch");
}

function isValidSyncPatchFilename(name) {
  if (typeof name !== "string" || !name) return false;
  if (name.includes("/") || name.includes("\\") || name.includes("..") || name.includes("\0")) return false;
  return SYNCABLE_PATCH_FILE_SET.has(name);
}

function patchContentType(name) {
  const lower = String(name || "").toLowerCase();
  if (lower.endsWith(".js") || lower.endsWith(".mjs")) return "application/javascript; charset=utf-8";
  if (lower.endsWith(".css")) return "text/css; charset=utf-8";
  if (lower.endsWith(".json")) return "application/json; charset=utf-8";
  if (lower.endsWith(".png")) return "image/png";
  return "application/octet-stream";
}

function sha256Hex(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** Build a sha256 manifest for allowlisted regular files inside patchDir. */
function buildPatchManifest(patchDir = resolveDefaultPatchDir()) {
  const resolvedDir = path.resolve(patchDir);
  const files = [];
  const revHasher = crypto.createHash("sha256");
  for (const name of SYNCABLE_PATCH_FILES) {
    const full = path.join(resolvedDir, name);
    let st;
    try {
      st = fs.lstatSync(full);
    } catch {
      continue;
    }
    if (!st.isFile() || st.isSymbolicLink()) continue;
    let buf;
    try {
      buf = fs.readFileSync(full);
    } catch {
      continue;
    }
    const sha256 = sha256Hex(buf);
    files.push({
      name,
      size: buf.length,
      mtimeMs: Math.round(st.mtimeMs),
      sha256,
    });
    revHasher.update(`${name}:${sha256}\n`);
  }
  return {
    ok: true,
    rev: revHasher.digest("hex"),
    generatedAt: Date.now(),
    files,
  };
}

/** Read a single allowlisted regular file from patchDir, rejecting traversal and symlinks. */
function readSyncPatchFile(name, patchDir = resolveDefaultPatchDir()) {
  if (!isValidSyncPatchFilename(name)) return null;
  const resolvedDir = path.resolve(patchDir);
  const full = path.resolve(resolvedDir, name);
  if (path.dirname(full) !== resolvedDir) return null;
  let st;
  try {
    st = fs.lstatSync(full);
  } catch {
    return null;
  }
  if (!st.isFile() || st.isSymbolicLink()) return null;
  let data;
  try {
    data = fs.readFileSync(full);
  } catch {
    return null;
  }
  return {
    name,
    data,
    size: data.length,
    sha256: sha256Hex(data),
    contentType: patchContentType(name),
  };
}

/** Pull changed allowlisted runtime patch files from a RemoteSyncClient into patchDir atomically. */
async function syncPatchDirFromRemote(client, opts = {}) {
  if (!client || typeof client.fetchPatchManifest !== "function" || typeof client.fetchPatchFile !== "function") {
    return { ok: false, skipped: true, reason: "client_unavailable", updated: [], unchanged: [], failed: [] };
  }
  if (!opts.force && process.env.AGY_DISABLE_PATCH_SYNC === "1") {
    return { ok: false, skipped: true, reason: "disabled", updated: [], unchanged: [], failed: [] };
  }
  const patchDir = path.resolve(opts.patchDir || resolveDefaultPatchDir());
  let manifest;
  try {
    manifest = await client.fetchPatchManifest({ timeoutMs: opts.timeoutMs || 15_000 });
  } catch (err) {
    return {
      ok: false,
      skipped: true,
      reason: err?.statusCode === 404 ? "manifest_unavailable" : String(err?.message || err),
      updated: [],
      unchanged: [],
      failed: [],
    };
  }
  if (!manifest || !Array.isArray(manifest.files)) {
    return { ok: false, skipped: true, reason: "invalid_manifest", updated: [], unchanged: [], failed: [] };
  }

  const updated = [];
  const unchanged = [];
  const failed = [];
  for (const entry of manifest.files) {
    const name = entry?.name;
    const expectedSha = typeof entry?.sha256 === "string" ? entry.sha256.toLowerCase() : "";
    if (!isValidSyncPatchFilename(name) || !SHA256_HEX_RE.test(expectedSha)) {
      continue;
    }
    const dst = path.resolve(patchDir, name);
    if (path.dirname(dst) !== patchDir) continue;
    try {
      const st = fs.lstatSync(dst);
      if (st.isFile() && !st.isSymbolicLink()) {
        const localSha = sha256Hex(fs.readFileSync(dst));
        if (localSha === expectedSha) {
          unchanged.push(name);
          continue;
        }
      }
    } catch {}

    let buf;
    try {
      buf = await client.fetchPatchFile(name, { timeoutMs: opts.timeoutMs || 30_000 });
    } catch (err) {
      failed.push({ name, error: String(err?.message || err) });
      continue;
    }
    if (!Buffer.isBuffer(buf) || sha256Hex(buf) !== expectedSha) {
      failed.push({ name, error: "sha256_mismatch" });
      continue;
    }
    const tmp = `${dst}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
    try {
      fs.mkdirSync(patchDir, { recursive: true });
      fs.writeFileSync(tmp, buf, { mode: 0o644 });
      fs.renameSync(tmp, dst);
      updated.push(name);
    } catch (err) {
      failed.push({ name, error: String(err?.message || err) });
    } finally {
      try {
        if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
      } catch {}
    }
  }
  return {
    ok: failed.length === 0,
    skipped: false,
    patchDir,
    rev: manifest.rev || null,
    updated,
    unchanged,
    failed,
  };
}

/** Return true if a storage key belongs to the synced UI layout/project set. */
function isSyncedStorageKey(key) {
  if (typeof key !== "string" || !key) return false;
  if (SYNC_STORAGE_EXACT_KEY_SET.has(key)) return true;
  for (let i = 0; i < SYNC_STORAGE_PREFIXES.length; i += 1) {
    if (key.startsWith(SYNC_STORAGE_PREFIXES[i])) return true;
  }
  if (/(?:model|thinking)/i.test(key) && !/(?:token|secret|auth|cookie|key|password)/i.test(key)) {
    return true;
  }
  return false;
}

function resolveAgenticConfigPath() {
  const cfgDir = process.env.AGENTIC_PATCHES_CONFIG_DIR
    ? path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR)
    : process.platform === "win32"
      ? path.join(process.env.APPDATA || path.join(getHome(), "AppData", "Roaming"), "agentic-patches")
      : process.platform === "darwin"
        ? path.join(getHome(), "Library", "Application Support", "agentic-patches")
        : path.join(process.env.XDG_CONFIG_HOME || path.join(getHome(), ".config"), "agentic-patches");
  return path.join(cfgDir, "config.json");
}

function mergeSyncedModsIntoAgenticConfig(rawModsJson) {
  try {
    const parsedMods = typeof rawModsJson === "string" ? JSON.parse(rawModsJson) : rawModsJson;
    if (!parsedMods || typeof parsedMods !== "object" || Array.isArray(parsedMods)) return false;
    const cfgPath = resolveAgenticConfigPath();
    const cur = readJsonObjectSafe(cfgPath) || {};
    const curMods = cur.mods && typeof cur.mods === "object" && !Array.isArray(cur.mods) ? cur.mods : {};
    const cleanMods = { ...curMods };
    let changed = false;
    for (const [k, v] of Object.entries(parsedMods)) {
      if (typeof v === "boolean" && cleanMods[k] !== v) {
        cleanMods[k] = v;
        changed = true;
      }
    }
    if (!changed) return false;
    writeJsonAtomic(cfgPath, { ...cur, mods: cleanMods }, 0o600);
    return true;
  } catch {
    return false;
  }
}

function toFiniteTimestampMs(value) {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function normalizeThreadVariantEntry(entry) {
  if (!entry || typeof entry !== "object" || Array.isArray(entry)) return null;
  const activeVariantId = typeof entry.activeVariantId === "string" ? entry.activeVariantId.trim() : "";
  return {
    activeVariantId,
    thinkingLevel: activeVariantId && typeof entry.thinkingLevel === "string" ? entry.thinkingLevel.trim() : "",
    updatedAtMs: toFiniteTimestampMs(entry.updatedAtMs),
  };
}

/** Merge threadVariants/orchestratorThreadVariants maps using LWW, preserving empty tombstones on ties or newer local timestamps. */
function mergeThreadVariantMaps(localMap, incomingMap) {
  const merged = {};
  if (localMap && typeof localMap === "object" && !Array.isArray(localMap)) {
    for (const [k, v] of Object.entries(localMap)) {
      const key = String(k || "").trim().toLowerCase();
      const norm = key ? normalizeThreadVariantEntry(v) : null;
      if (norm) merged[key] = norm;
    }
  }
  if (incomingMap && typeof incomingMap === "object" && !Array.isArray(incomingMap)) {
    for (const [k, v] of Object.entries(incomingMap)) {
      const key = String(k || "").trim().toLowerCase();
      const next = key ? normalizeThreadVariantEntry(v) : null;
      if (!next) continue;
      const prev = merged[key];
      if (!prev) {
        merged[key] = next;
        continue;
      }
      if (next.updatedAtMs > prev.updatedAtMs) {
        merged[key] = next;
      } else if (next.updatedAtMs === prev.updatedAtMs) {
        // Never let a same-timestamp remote pin resurrect a cleared tombstone.
        if (!prev.activeVariantId) continue;
        if (!next.activeVariantId) merged[key] = next;
      }
    }
  }
  return merged;
}

/** Validate an incoming pendingNewThread* entry and drop stale (> maxAgeMs) or invalid entries to null. */
function filterIncomingPendingVariant(
  incomingPending,
  localPending = null,
  { nowMs = Date.now(), maxAgeMs = PENDING_VARIANT_MAX_AGE_MS } = {}
) {
  const next = normalizeThreadVariantEntry(incomingPending);
  if (!next || next.updatedAtMs <= 0) return null;
  if (nowMs - next.updatedAtMs > maxAgeMs) return null;
  const prev = normalizeThreadVariantEntry(localPending);
  if (prev && prev.updatedAtMs > next.updatedAtMs) return null;
  if (prev && prev.updatedAtMs === next.updatedAtMs && !prev.activeVariantId) return null;
  return next;
}

/** Sanitize a remote peer's personaMod payload before merging into local config. */
function sanitizeIncomingPersonaMod(
  incomingPersonaMod,
  localPersonaMod = null,
  { nowMs = Date.now(), maxAgeMs = PENDING_VARIANT_MAX_AGE_MS } = {}
) {
  if (!incomingPersonaMod || typeof incomingPersonaMod !== "object" || Array.isArray(incomingPersonaMod)) {
    return null;
  }
  const localPm =
    localPersonaMod && typeof localPersonaMod === "object" && !Array.isArray(localPersonaMod)
      ? localPersonaMod
      : {};
  const out = { ...incomingPersonaMod };

  if (incomingPersonaMod.threadVariants !== undefined) {
    out.threadVariants = mergeThreadVariantMaps(localPm.threadVariants, incomingPersonaMod.threadVariants);
  }
  if (incomingPersonaMod.orchestratorThreadVariants !== undefined) {
    out.orchestratorThreadVariants = mergeThreadVariantMaps(
      localPm.orchestratorThreadVariants,
      incomingPersonaMod.orchestratorThreadVariants
    );
  }
  if (Object.prototype.hasOwnProperty.call(incomingPersonaMod, "pendingNewThreadVariant")) {
    out.pendingNewThreadVariant = filterIncomingPendingVariant(
      incomingPersonaMod.pendingNewThreadVariant,
      localPm.pendingNewThreadVariant,
      { nowMs, maxAgeMs }
    );
  }
  if (Object.prototype.hasOwnProperty.call(incomingPersonaMod, "pendingNewThreadOrchestratorVariant")) {
    out.pendingNewThreadOrchestratorVariant = filterIncomingPendingVariant(
      incomingPersonaMod.pendingNewThreadOrchestratorVariant,
      localPm.pendingNewThreadOrchestratorVariant,
      { nowMs, maxAgeMs }
    );
  }
  return out;
}

async function mergeSyncedModsIntoAgenticConfigAsync(rawModsJson) {
  try {
    const parsedMods = typeof rawModsJson === "string" ? JSON.parse(rawModsJson) : rawModsJson;
    if (!parsedMods || typeof parsedMods !== "object" || Array.isArray(parsedMods)) return false;
    const cfgPath = resolveAgenticConfigPath();
    const cur = (await readJsonObjectSafeAsync(cfgPath)) || {};
    const curMods = cur.mods && typeof cur.mods === "object" && !Array.isArray(cur.mods) ? cur.mods : {};
    const cleanMods = { ...curMods };
    let changed = false;
    for (const [k, v] of Object.entries(parsedMods)) {
      if (typeof v === "boolean" && cleanMods[k] !== v) {
        cleanMods[k] = v;
        changed = true;
      }
    }
    if (!changed) return false;
    await writeJsonAtomicAsync(cfgPath, { ...cur, mods: cleanMods }, 0o600);
    return true;
  } catch {
    return false;
  }
}

function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

/** Resolve the platform-specific Antigravity app_storage.json path. */
function resolveAppStoragePath() {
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

/** Resolve the agy-account state directory. */
function resolveStateDir() {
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

/** Resolve the claude-account state directory. */
function resolveClaudeStateDir() {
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

/** Resolve the Claude Desktop config directory. */
function resolveClaudeDesktopConfigDir() {
  if (process.env.CLAUDE_DESKTOP_CONFIG_DIR) {
    return path.resolve(process.env.CLAUDE_DESKTOP_CONFIG_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "Claude");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "Claude");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "Claude");
}

function statSigSync(filePath) {
  try {
    const st = fs.statSync(filePath);
    return `${st.mtimeMs}:${st.size}:${st.ino}`;
  } catch {
    return null;
  }
}

async function statSigAsync(filePath) {
  try {
    const st = await fs.promises.stat(filePath);
    return `${st.mtimeMs}:${st.size}:${st.ino}`;
  } catch {
    return null;
  }
}

function readJsonObjectSafe(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

async function readJsonObjectSafeAsync(filePath) {
  try {
    const raw = await fs.promises.readFile(filePath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function writeJsonAtomic(filePath, obj, mode = 0o600) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + "\n", { mode });
    fs.chmodSync(tmpPath, mode);
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

async function writeJsonAtomicAsync(filePath, obj, mode = 0o600) {
  const dir = path.dirname(filePath);
  await fs.promises.mkdir(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  let renamed = false;
  try {
    await fs.promises.writeFile(tmpPath, JSON.stringify(obj, null, 2) + "\n", { mode });
    await fs.promises.chmod(tmpPath, mode);
    await fs.promises.rename(tmpPath, filePath);
    renamed = true;
  } finally {
    if (!renamed) {
      await fs.promises.unlink(tmpPath).catch(() => {});
    }
  }
}

/** Deep-compare JSON-compatible values to skip duplicate writes and echoes. */
function deepEqual(a, b) {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (Array.isArray(a)) {
    if (!Array.isArray(b) || a.length !== b.length) return false;
    for (let i = 0; i < a.length; i += 1) {
      if (!deepEqual(a[i], b[i])) return false;
    }
    return true;
  }
  if (typeof a === "object") {
    if (Array.isArray(b)) return false;
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    if (keysA.length !== keysB.length) return false;
    for (const k of keysA) {
      if (!Object.prototype.hasOwnProperty.call(b, k)) return false;
      if (!deepEqual(a[k], b[k])) return false;
    }
    return true;
  }
  return false;
}

function extractSyncedStorage(fullObj) {
  const out = {};
  if (!fullObj || typeof fullObj !== "object") return out;
  for (const [k, v] of Object.entries(fullObj)) {
    if (isSyncedStorageKey(k)) {
      out[k] = v;
    }
  }
  return out;
}

function sha256Digest(value) {
  return crypto.createHash("sha256").update(String(value), "utf8").digest();
}

function timingSafeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || !a || !b) {
    return false;
  }
  const bufA = sha256Digest(a);
  const bufB = sha256Digest(b);
  return crypto.timingSafeEqual(bufA, bufB);
}

function extractBearerToken(headerValue) {
  if (typeof headerValue !== "string") return null;
  const m = /^Bearer\s+(\S+)$/i.exec(headerValue.trim());
  return m ? m[1] : null;
}

function constantTimeTokenMatch(headerValue, expectedToken) {
  const provided = extractBearerToken(headerValue);
  if (!provided || typeof expectedToken !== "string" || !expectedToken) {
    return false;
  }
  return timingSafeEqualString(provided, expectedToken);
}

function parseHostHeader(rawHost) {
  if (typeof rawHost !== "string") return null;
  const trimmed = rawHost.trim();
  if (!trimmed || trimmed.length > 255) return null;
  if (/[\s\/\\@,?#'"%\x00-\x1f\x7f]/.test(trimmed)) return null;

  let hostPart = "";
  let portPart = "";
  if (trimmed.startsWith("[")) {
    const closeIdx = trimmed.indexOf("]");
    if (closeIdx <= 1) return null;
    hostPart = trimmed.slice(1, closeIdx);
    const rest = trimmed.slice(closeIdx + 1);
    if (rest) {
      if (!rest.startsWith(":")) return null;
      portPart = rest.slice(1);
    }
    if (net.isIP(hostPart) !== 6) return null;
  } else {
    const colonIdx = trimmed.indexOf(":");
    if (colonIdx !== -1) {
      if (trimmed.indexOf(":", colonIdx + 1) !== -1) return null;
      hostPart = trimmed.slice(0, colonIdx);
      portPart = trimmed.slice(colonIdx + 1);
    } else {
      hostPart = trimmed;
    }
  }

  if (portPart) {
    if (!HOST_PORT_RE.test(portPart)) return null;
    const portNum = Number(portPart);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
  }

  const normalized = hostPart.toLowerCase();
  if (!normalized) return null;
  return normalized;
}

function buildAllowedHostSet(extraHosts = []) {
  const set = new Set(DEFAULT_ALLOWED_LOOPBACK_HOSTS);
  const envRaw = process.env.AGY_SYNC_ALLOWED_HOSTS;
  if (typeof envRaw === "string" && envRaw.trim()) {
    for (const part of envRaw.split(",")) {
      const parsed = parseHostHeader(part);
      if (parsed) set.add(parsed);
    }
  }
  if (Array.isArray(extraHosts)) {
    for (const entry of extraHosts) {
      const parsed = parseHostHeader(String(entry || ""));
      if (parsed) set.add(parsed);
    }
  }
  return set;
}

function isAllowedHostHeader(rawHost, allowedHostSet) {
  const host = parseHostHeader(rawHost);
  if (!host) return false;
  return allowedHostSet.has(host);
}

function isLoopbackRemoteAddress(addr) {
  if (typeof addr !== "string") return false;
  const clean = addr.trim().toLowerCase();
  if (clean === "::1" || clean === "127.0.0.1" || clean === "::ffff:127.0.0.1") {
    return true;
  }
  const v4 = clean.startsWith("::ffff:") ? clean.slice(7) : clean;
  if (net.isIP(v4) === 4 && v4.startsWith("127.")) {
    return true;
  }
  return false;
}

function hasValidCsrfHeader(req) {
  const raw = req?.headers?.["x-csg-csrf"];
  if (typeof raw !== "string") return false;
  return timingSafeEqualString(raw.trim(), "1");
}

function parseExactOrigin(rawOrigin) {
  if (typeof rawOrigin !== "string") return null;
  const trimmed = rawOrigin.trim();
  if (!trimmed || trimmed === "null" || /[\s\x00-\x1f\x7f]/.test(trimmed)) return null;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  if (parsed.username || parsed.password || parsed.pathname !== "/" || parsed.search || parsed.hash) {
    return null;
  }
  if (trimmed !== parsed.origin) return null;
  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null;
  }
  return parsed;
}

function buildAllowedUiOriginSet(extraOrigins = []) {
  const set = new Set();
  const envRaw = process.env.AGY_SYNC_ALLOWED_UI_ORIGINS;
  if (typeof envRaw === "string" && envRaw.trim()) {
    for (const part of envRaw.split(",")) {
      const parsed = parseExactOrigin(part);
      if (parsed) set.add(parsed.origin);
    }
  }
  if (Array.isArray(extraOrigins)) {
    for (const entry of extraOrigins) {
      const parsed = parseExactOrigin(String(entry || ""));
      if (parsed) set.add(parsed.origin);
    }
  }
  return set;
}

function isLoopbackHostname(hostname) {
  const lower = String(hostname || "").toLowerCase();
  return lower === "localhost" || lower === "127.0.0.1" || lower === "[::1]";
}

function normalizeOriginHeader(rawOrigin, allowedUiOriginSet = null) {
  const parsed = parseExactOrigin(rawOrigin);
  if (!parsed) return null;
  if (allowedUiOriginSet && allowedUiOriginSet.has(parsed.origin)) {
    return parsed.origin;
  }

  const proto = parsed.protocol;
  const hostname = parsed.hostname.toLowerCase();
  const port = parsed.port;

  if (proto === "https:" && !port) {
    if (hostname === "kali.best" || PAGES_DEV_SUBDOMAIN_RE.test(hostname)) {
      return parsed.origin;
    }
    return null;
  }
  if (proto === "http:" && isLoopbackHostname(hostname)) {
    return parsed.origin;
  }
  return null;
}

function isSameOriginLoopbackRequest(req, parsedOrigin, configuredPort = 0) {
  if (!parsedOrigin || parsedOrigin.protocol !== "http:") return false;
  if (!isLoopbackHostname(parsedOrigin.hostname)) return false;
  if (!parsedOrigin.port) return false;
  const localPort = configuredPort > 0 ? configuredPort : Number(req?.socket?.localPort || 0);
  if (!Number.isInteger(localPort) || localPort < 1 || localPort > 65535) return false;
  if (Number(parsedOrigin.port) !== localPort) return false;
  const hostHeader = typeof req?.headers?.host === "string" ? req.headers.host.trim().toLowerCase() : "";
  if (!hostHeader) return false;
  return hostHeader === parsedOrigin.host.toLowerCase();
}

function isDarkmatterRoute(pathname) {
  return DARKMATTER_ROUTES.has(pathname);
}

function buildCorsHeaders(allowedOrigin, isPreflight = false) {
  const headers = {};
  if (!allowedOrigin) return headers;
  headers["Access-Control-Allow-Origin"] = allowedOrigin;
  headers["Access-Control-Allow-Credentials"] = "true";
  headers["Vary"] = isPreflight
    ? "Origin, Access-Control-Request-Method, Access-Control-Request-Headers"
    : "Origin, Authorization";
  if (isPreflight) {
    headers["Access-Control-Allow-Methods"] = "GET, POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-CSG-CSRF";
    headers["Access-Control-Max-Age"] = "600";
  }
  return headers;
}

function buildMintCorsHeaders(allowedOrigin, isPreflight = false) {
  const headers = {};
  if (!allowedOrigin) return headers;
  headers["Access-Control-Allow-Origin"] = allowedOrigin;
  headers["Vary"] = isPreflight
    ? "Origin, Access-Control-Request-Method, Access-Control-Request-Headers"
    : "Origin, Authorization";
  if (isPreflight) {
    headers["Access-Control-Allow-Methods"] = "POST, OPTIONS";
    headers["Access-Control-Allow-Headers"] = "Content-Type, Authorization, X-CSG-CSRF";
    headers["Access-Control-Max-Age"] = "600";
  }
  return headers;
}

function generateSyncWords() {
  const bytes = crypto.randomBytes(SYNC_WORD_COUNT);
  const words = [];
  for (let i = 0; i < SYNC_WORD_COUNT; i += 1) {
    words.push(SYNC_WORDLIST[bytes[i]]);
  }
  return words;
}

function normalizeSyncPhrase(input) {
  let parts;
  if (Array.isArray(input)) {
    parts = input.map((w) => (typeof w === "string" ? w.trim().toLowerCase() : ""));
  } else if (typeof input === "string") {
    const trimmed = input.trim().toLowerCase();
    if (!trimmed) return null;
    parts = trimmed.split(/\s+/);
  } else {
    return null;
  }
  if (parts.length !== SYNC_WORD_COUNT) return null;
  for (let i = 0; i < parts.length; i += 1) {
    if (!ASCII_WORD_RE.test(parts[i])) return null;
  }
  return parts.join(" ");
}

function resolveHubVersion(patchDir) {
  if (!patchDir) return DARKMATTER_SESSION_VERSION;
  const pkg = readJsonObjectSafe(path.join(patchDir, "package.json"));
  if (pkg && typeof pkg.version === "string" && pkg.version.trim()) {
    return pkg.version.trim();
  }
  return DARKMATTER_SESSION_VERSION;
}

function capMetaString(value, fallback, maxLen = DAEMON_META_MAX_LEN) {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  return trimmed.slice(0, maxLen);
}

function sanitizeDaemonSession(ds, fallbackPort = 0) {
  if (!ds || typeof ds !== "object") return null;
  const p = Number.isInteger(ds.port) && ds.port > 0 && ds.port <= 65535 ? ds.port : fallbackPort;
  const caps = Array.isArray(ds.capabilities)
    ? ds.capabilities.filter((c) => typeof c === "string" && c.length <= 32).slice(0, 16)
    : ["sync", "qr"];
  return {
    id: capMetaString(ds.id, `darkmatter-daemon:${p}`),
    kind: capMetaString(ds.kind, "darkmatter-daemon"),
    name: capMetaString(ds.name, "darkmatter-daemon"),
    host: capMetaString(ds.host, "127.0.0.1"),
    port: p,
    pid: Number.isInteger(ds.pid) ? ds.pid : null,
    version: typeof ds.version === "string" && ds.version.trim()
      ? ds.version.trim().slice(0, DAEMON_META_MAX_LEN)
      : null,
    capabilities: caps,
    qrReady: ds.qrReady !== false,
    ts: Number.isFinite(Number(ds.ts)) ? Number(ds.ts) : Date.now(),
  };
}

function probeLocalDarkmatterDaemon(port, timeoutMs = DARKMATTER_DAEMON_PROBE_TIMEOUT_MS) {
  const p = Number(port);
  if (!Number.isInteger(p) || p <= 0 || p > 65535) {
    return Promise.resolve([]);
  }
  return new Promise((resolve) => {
    let settled = false;
    const finish = (sessions) => {
      if (settled) return;
      settled = true;
      resolve(sessions);
    };
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: p,
        path: "/v1/sync/health",
        method: "GET",
        headers: { Accept: "application/json" },
        agent: false,
      },
      (res) => {
        if ((res.statusCode || 0) !== 200) {
          res.resume();
          finish([]);
          return;
        }
        const chunks = [];
        let total = 0;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > 64 * 1024) {
            req.destroy();
            finish([]);
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          try {
            const parsed = JSON.parse(Buffer.concat(chunks).toString("utf8"));
            if (!parsed || parsed.ok !== true) {
              finish([]);
              return;
            }
            const sanitized = sanitizeDaemonSession(
              {
                id: parsed.id,
                kind: "darkmatter-daemon",
                name: parsed.service,
                host: parsed.host,
                port: p,
                pid: parsed.pid,
                version: parsed.version,
                capabilities: parsed.capabilities,
                qrReady: parsed.qrReady,
                ts: Date.now(),
              },
              p
            );
            finish(sanitized ? [sanitized] : []);
          } catch {
            finish([]);
          }
        });
        res.on("error", () => finish([]));
      }
    );
    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish([]);
    });
    req.on("error", () => finish([]));
    req.end();
  });
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  const cap = Number.isInteger(maxBytes) && maxBytes > 0 ? maxBytes : MAX_BODY_BYTES;
  return new Promise((resolve, reject) => {
    const rawContentLength = req?.headers?.["content-length"];
    if (typeof rawContentLength === "string" && /^\d+$/.test(rawContentLength.trim())) {
      if (Number(rawContentLength.trim()) > cap) {
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        return;
      }
    }
    const chunks = [];
    let total = 0;
    let settled = false;
    req.on("data", (chunk) => {
      if (settled) return;
      total += chunk.length;
      if (total > cap) {
        settled = true;
        req.destroy();
        reject(Object.assign(new Error("Request body too large"), { statusCode: 413 }));
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString("utf8").trim();
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(Object.assign(new Error("Invalid JSON body"), { statusCode: 400 }));
      }
    });
    req.on("error", (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

function sendJson(res, statusCode, payload, extraHeaders = {}) {
  if (!res || res.headersSent || res.destroyed || res.writableEnded) return;
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(body.length),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  });
  res.end(body);
}

function parseSinceRev(raw) {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s || !/^\d+$/.test(s)) return null;
  const n = Number(s);
  return Number.isSafeInteger(n) ? n : null;
}

function debugErrorTimestamp(ev) {
  if (!ev || typeof ev !== "object") return 0;
  const parsed = Date.parse(ev.at || "");
  return Number.isFinite(parsed) ? parsed : 0;
}

/** Merge debug-error event arrays, dedupe by id, filter by conversationId, and sort newest first. */
function mergeDebugErrors(sources = [], { limit = 50, conversationId = "" } = {}) {
  const filterConv = String(conversationId || "").trim();
  const maxLimit = Math.max(1, Math.min(DEBUG_ERROR_MAX_ENTRIES, Number(limit) || 50));
  const byId = new Map();
  const anonymous = [];
  let order = 0;

  for (const list of sources) {
    if (!Array.isArray(list)) continue;
    for (const ev of list) {
      if (!ev || typeof ev !== "object") continue;
      if (filterConv && ev.conversationId !== filterConv && ev.trajectoryId !== filterConv) {
        continue;
      }
      const ts = debugErrorTimestamp(ev);
      const id = typeof ev.id === "string" && ev.id.trim() ? ev.id.trim() : "";
      if (id) {
        if (!byId.has(id)) {
          byId.set(id, { ev, ts, order: order++ });
        }
      } else {
        anonymous.push({ ev, ts, order: order++ });
      }
    }
  }

  const combined = [...byId.values(), ...anonymous];
  combined.sort((a, b) => {
    if (b.ts !== a.ts) return b.ts - a.ts;
    return a.order - b.order;
  });
  return combined.slice(0, maxLimit).map((item) => item.ev);
}

function formatSseFrame(eventName, data, id = null) {
  const rev =
    id !== null && id !== undefined && Number.isInteger(id) && id >= 0
      ? id
      : data && typeof data === "object" && Number.isInteger(data.rev) && data.rev >= 0
        ? data.rev
        : null;
  const idLine = rev !== null ? `id: ${rev}\n` : "";
  return `${idLine}event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

/** Local HTTP + SSE hub exposing storage, draft, and account RPCs on 127.0.0.1. */
class RemoteSyncHubServer {
  constructor({
    accountManager = null,
    storagePath = resolveAppStoragePath(),
    stateDir = resolveStateDir(),
    claudeStateDir = resolveClaudeStateDir(),
    claudeDesktopConfigDir = resolveClaudeDesktopConfigDir(),
    patchDir = resolveDefaultPatchDir(),
    hostName = os.hostname(),
    onLocalStorageUpdate = null,
    daemon = false,
    allowedHosts = [],
    allowedUiOrigins = [],
    darkmatterDaemonPort = DEFAULT_DARKMATTER_DAEMON_PORT,
    enableDarkmatterDaemonProbe = process.env.AGY_DISABLE_DARKMATTER_PROBE !== "1",
    darkmatterDaemonProbeFn = null,
    hubPublicUrl = null,
    disableDarkmatterIpc = process.env.AGY_DISABLE_DARKMATTER_IPC === "1",
    darkmatterIpcSocketPath = process.env.DARKMATTER_IPC_SOCK || "",
    darkmatterIpcKeyPath = process.env.DARKMATTER_IPC_KEY || "",
  } = {}) {
    this.accountManager = accountManager;
    this.storagePath = path.resolve(storagePath);
    this.stateDir = path.resolve(stateDir);
    this.claudeStateDir = claudeStateDir ? path.resolve(claudeStateDir) : resolveClaudeStateDir();
    this.claudeDesktopConfigDir = claudeDesktopConfigDir
      ? path.resolve(claudeDesktopConfigDir)
      : resolveClaudeDesktopConfigDir();
    this.patchDir = patchDir ? path.resolve(patchDir) : resolveDefaultPatchDir();
    this.hostName = hostName || os.hostname();
    this.onLocalStorageUpdate = typeof onLocalStorageUpdate === "function" ? onLocalStorageUpdate : null;
    this.isDaemon = Boolean(daemon) || process.env.AGY_PROXY_DAEMON === "1";
    this.allowedHostSet = buildAllowedHostSet(allowedHosts);
    this.allowedUiOriginSet = buildAllowedUiOriginSet(allowedUiOrigins);
    this.darkmatterDaemonPort = Number(darkmatterDaemonPort) > 0 ? Number(darkmatterDaemonPort) : 0;
    this.enableDarkmatterDaemonProbe = Boolean(enableDarkmatterDaemonProbe);
    this.darkmatterDaemonProbeFn =
      typeof darkmatterDaemonProbeFn === "function" ? darkmatterDaemonProbeFn : null;
    this.hubPublicUrl =
      typeof hubPublicUrl === "string" && hubPublicUrl.trim() ? hubPublicUrl.trim() : null;
    this.pendingQrCodes = new Map();
    this.qrRateLimits = new Map();
    this.syncChainId = null;
    this.enrolledDevices = new Map();
    this.syncChainLoaded = false;

    this.server = null;
    this.port = 0;
    this.token = null;
    this.proxyPort = accountManager?.port || accountManager?.cloudCodePort || null;
    this.rev = 0;
    this.deltaRing = [];
    this.deltaRingMax = DELTA_RING_BUFFER_SIZE;
    this.lastSyncedSnapshot = {};
    this.lastStorageStatSig = null;
    this.snapshotLoaded = false;
    this.diskRefreshPromise = null;
    this.diskChangeInFlight = false;
    this.diskChangeQueued = false;
    this.storageWriteChain = Promise.resolve();
    this.storageWritePending = 0;
    this.drafts = new Map();
    this.draftTypingTimers = new Map();
    this.debugErrors = [];
    this.debugErrorsMax = DEBUG_ERROR_MAX_ENTRIES;
    this.sseClients = new Set();
    this.fsWatcher = null;
    this.claudeWatchers = [];
    this.claudeWatchDebounceTimer = null;
    this.watchDebounceTimer = null;
    this.pingTimer = null;
    this.started = false;
    this.disableDarkmatterIpc = Boolean(disableDarkmatterIpc);
    this.darkmatterIpcSocketPath = String(darkmatterIpcSocketPath || "").trim();
    this.darkmatterIpcKeyPath = String(darkmatterIpcKeyPath || "").trim();
    this.darkmatterIpc = null;

    if (this.accountManager && typeof this.accountManager.setSyncHub === "function") {
      this.accountManager.setSyncHub(this);
    }
  }

  getHubDiscoveryPath() {
    return path.join(this.stateDir, "sync-hub.json");
  }

  hasLiveDaemonDiscovery() {
    const existing = readJsonObjectSafe(this.getHubDiscoveryPath());
    if (!existing || existing.daemon !== true) return false;
    const pid = Number(existing.pid);
    const port = Number(existing.port);
    if (!Number.isInteger(pid) || pid <= 1 || pid === process.pid) return false;
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;
    try {
      process.kill(pid, 0);
      return true;
    } catch (err) {
      return err?.code === "EPERM";
    }
  }

  writeDiscoveryFile() {
    if (!this.started || !this.port || !this.token) return;
    if (!this.isDaemon && this.hasLiveDaemonDiscovery()) return;
    writeJsonAtomic(
      this.getHubDiscoveryPath(),
      {
        pid: process.pid,
        port: this.port,
        token: this.token,
        proxyPort: this.proxyPort || null,
        hostName: this.hostName,
        daemon: this.isDaemon,
        updatedAt: Date.now(),
      },
      0o600
    );
  }

  updateProxyPort(port) {
    const nextPort = typeof port === "number" && port > 0 ? port : null;
    if (this.proxyPort === nextPort) return;
    this.proxyPort = nextPort;
    if (this.started) {
      try {
        this.writeDiscoveryFile();
      } catch {}
    }
  }

  refreshSnapshotFromDisk() {
    const sig = statSigSync(this.storagePath);
    if (this.snapshotLoaded && sig !== null && sig === this.lastStorageStatSig) {
      return this.lastSyncedSnapshot;
    }
    const full = readJsonObjectSafe(this.storagePath);
    if (full) {
      this.lastSyncedSnapshot = extractSyncedStorage(full);
      this.lastStorageStatSig = sig;
      this.snapshotLoaded = true;
    }
    return this.lastSyncedSnapshot;
  }

  async refreshSnapshotFromDiskAsync() {
    if (this.storageWritePending > 0) {
      await this.storageWriteChain;
    }
    if (this.diskRefreshPromise) {
      return this.diskRefreshPromise;
    }
    const task = (async () => {
      const sig = await statSigAsync(this.storagePath);
      if (this.snapshotLoaded && sig !== null && sig === this.lastStorageStatSig) {
        return this.lastSyncedSnapshot;
      }
      const full = await readJsonObjectSafeAsync(this.storagePath);
      if (full) {
        this.lastSyncedSnapshot = extractSyncedStorage(full);
        this.lastStorageStatSig = sig;
        this.snapshotLoaded = true;
      }
      return this.lastSyncedSnapshot;
    })();
    this.diskRefreshPromise = task;
    try {
      return await task;
    } finally {
      if (this.diskRefreshPromise === task) {
        this.diskRefreshPromise = null;
      }
    }
  }

  pruneExpiredDrafts(now = Date.now()) {
    if (this.drafts.size === 0) return;
    for (const [convId, entry] of this.drafts.entries()) {
      const age = now - entry.updatedAt;
      if (age > DRAFT_EXPIRE_MS || (!entry.text && !entry.typing && age > DRAFT_TYPING_IDLE_MS)) {
        this.drafts.delete(convId);
        const t = this.draftTypingTimers.get(convId);
        if (t) {
          clearTimeout(t);
          this.draftTypingTimers.delete(convId);
        }
      }
    }
  }

  getActiveDrafts(now = Date.now()) {
    const out = {};
    for (const [convId, entry] of this.drafts.entries()) {
      const age = now - entry.updatedAt;
      if (age > DRAFT_EXPIRE_MS || (!entry.text && !entry.typing && age > DRAFT_TYPING_IDLE_MS)) {
        this.drafts.delete(convId);
        const t = this.draftTypingTimers.get(convId);
        if (t) {
          clearTimeout(t);
          this.draftTypingTimers.delete(convId);
        }
        continue;
      }
      out[convId] = {
        ...entry,
        typing: entry.typing && age < DRAFT_TYPING_IDLE_MS,
      };
    }
    return out;
  }

  getSnapshot() {
    this.refreshSnapshotFromDisk();
    return {
      hostName: this.hostName,
      rev: this.rev,
      storage: { ...this.lastSyncedSnapshot },
      drafts: this.getActiveDrafts(),
      accountStatus: this.accountManager ? this.accountManager.getStatus() : null,
      proxyPort: this.proxyPort || null,
    };
  }

  async getSnapshotAsync() {
    await this.refreshSnapshotFromDiskAsync();
    return {
      hostName: this.hostName,
      rev: this.rev,
      storage: { ...this.lastSyncedSnapshot },
      drafts: this.getActiveDrafts(),
      accountStatus: this.accountManager ? this.accountManager.getStatus() : null,
      proxyPort: this.proxyPort || null,
    };
  }

  ensurePingTimer() {
    if (this.pingTimer || !this.started || this.sseClients.size === 0) return;
    this.pingTimer = setInterval(() => {
      this.pruneExpiredDrafts();
      if (this.sseClients.size === 0) {
        this.stopPingTimerIfIdle();
        return;
      }
      for (const res of this.sseClients) {
        if (res.destroyed || res.writableEnded || (res.writableLength || 0) > MAX_SSE_BACKPRESSURE_BYTES) {
          this.sseClients.delete(res);
          try { res.destroy(); } catch {}
          continue;
        }
        try {
          res.write(": ping\n\n");
        } catch {
          this.sseClients.delete(res);
          try { res.destroy(); } catch {}
        }
      }
      if (this.sseClients.size === 0) {
        this.stopPingTimerIfIdle();
      }
    }, SSE_PING_INTERVAL_MS);
    this.pingTimer.unref?.();
  }

  stopPingTimerIfIdle() {
    if (this.sseClients.size > 0) return;
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
  }

  recordDeltaFrame(rev, frame) {
    if (!Number.isInteger(rev) || rev <= 0) return;
    this.deltaRing.push({ rev, frame });
    if (this.deltaRing.length > this.deltaRingMax) {
      this.deltaRing.splice(0, this.deltaRing.length - this.deltaRingMax);
    }
  }

  getReplayPlan(sinceRev) {
    if (sinceRev === null || sinceRev >= this.rev) {
      return { resync: false, frames: [] };
    }
    if (this.deltaRing.length === 0) {
      return { resync: true, rev: this.rev, oldestRev: null, frames: [] };
    }
    const oldestRev = this.deltaRing[0].rev;
    if (sinceRev + 1 < oldestRev) {
      return { resync: true, rev: this.rev, oldestRev, frames: [] };
    }
    const frames = [];
    for (let i = 0; i < this.deltaRing.length; i += 1) {
      if (this.deltaRing[i].rev > sinceRev) {
        frames.push(this.deltaRing[i].frame);
      }
    }
    return { resync: false, frames };
  }

  broadcastSse(eventName, data) {
    const rev =
      data && typeof data === "object" && Number.isInteger(data.rev) && data.rev >= 0
        ? data.rev
        : null;
    const frame = formatSseFrame(eventName, data, rev);
    if (rev !== null && rev > 0) {
      this.recordDeltaFrame(rev, frame);
    }
    if (this.darkmatterIpc && this.darkmatterIpc.isConnected()) {
      try {
        this.darkmatterIpc.pushDelta(eventName, data);
      } catch {}
    }
    if (this.sseClients.size === 0) return;
    for (const res of this.sseClients) {
      if (res.destroyed || res.writableEnded || (res.writableLength || 0) > MAX_SSE_BACKPRESSURE_BYTES) {
        this.sseClients.delete(res);
        try { res.destroy(); } catch {}
        continue;
      }
      try {
        res.write(frame);
      } catch {
        this.sseClients.delete(res);
        try { res.destroy(); } catch {}
      }
    }
    if (this.sseClients.size === 0) {
      this.stopPingTimerIfIdle();
    }
  }

  broadcastAccount(status) {
    this.broadcastSse("account", status);
  }

  recordDebugError(event) {
    if (!event || typeof event !== "object") return null;
    const id = typeof event.id === "string" && event.id.trim() ? event.id.trim() : "";
    if (id) {
      const existingIdx = this.debugErrors.findIndex((e) => e && e.id === id);
      if (existingIdx !== -1) {
        this.debugErrors.splice(existingIdx, 1);
      }
    }
    this.debugErrors.push(event);
    while (this.debugErrors.length > this.debugErrorsMax) {
      this.debugErrors.shift();
    }
    this.broadcastSse("debug-error", event);
    return event;
  }

  getDebugErrors({ limit = 50, conversationId = "" } = {}) {
    const localNewestFirst = this.debugErrors.slice().reverse();
    const sources = [localNewestFirst];
    if (this.accountManager && typeof this.accountManager.getDebugErrors === "function") {
      try {
        sources.push(this.accountManager.getDebugErrors({ limit: this.debugErrorsMax }));
      } catch {}
    }
    return mergeDebugErrors(sources, { limit, conversationId });
  }

  clearDebugErrors({ clearAccountManager = true } = {}) {
    this.debugErrors = [];
    if (
      clearAccountManager &&
      this.accountManager &&
      typeof this.accountManager.clearDebugErrors === "function"
    ) {
      try {
        this.accountManager.clearDebugErrors({ notifyHub: false });
      } catch {}
    }
    return { ok: true, cleared: true };
  }

  publishConversationDelta(payload) {
    if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
      throw Object.assign(new Error("Invalid conversation delta payload"), { statusCode: 400 });
    }
    const conversationId =
      typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";
    if (!conversationId) {
      throw Object.assign(new Error("conversationId is required"), { statusCode: 400 });
    }

    this.rev += 1;
    const event = {
      rev: this.rev,
      conversationId,
      clientId: typeof payload.clientId === "string" ? payload.clientId : null,
      kind: typeof payload.kind === "string" && payload.kind.trim() ? payload.kind.trim() : "update",
      delta: payload.delta !== undefined ? payload.delta : null,
      ts: typeof payload.ts === "number" && Number.isFinite(payload.ts) ? payload.ts : Date.now(),
    };

    this.broadcastSse("conversation-delta", event);
    return { ok: true, rev: this.rev, event };
  }

  computeEffectiveStorageChanges(changes) {
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
      throw Object.assign(new Error("Invalid changes object"), { statusCode: 400 });
    }
    const filteredChanges = {};
    for (const [k, v] of Object.entries(changes)) {
      if (!isSyncedStorageKey(k)) continue;
      if (this.snapshotLoaded) {
        const hadKey = Object.prototype.hasOwnProperty.call(this.lastSyncedSnapshot, k);
        if (v === null || v === undefined) {
          if (!hadKey) continue;
        } else if (hadKey && deepEqual(this.lastSyncedSnapshot[k], v)) {
          continue;
        }
      }
      filteredChanges[k] = v;
    }
    return filteredChanges;
  }

  applyIncomingStorage(changes, clientId = null) {
    const filteredChanges = this.computeEffectiveStorageChanges(changes);
    if (Object.keys(filteredChanges).length === 0) {
      return { ok: true, rev: this.rev, changes: {} };
    }

    const fullObj = readJsonObjectSafe(this.storagePath) || {};
    for (const [k, v] of Object.entries(filteredChanges)) {
      if (v === null || v === undefined) {
        delete fullObj[k];
      } else {
        fullObj[k] = v;
      }
    }

    // Update snapshot before disk write so our own fs.watch callback sees zero diff.
    this.lastSyncedSnapshot = extractSyncedStorage(fullObj);
    this.snapshotLoaded = true;
    writeJsonAtomic(this.storagePath, fullObj, 0o600);
    this.lastStorageStatSig = statSigSync(this.storagePath);
    if (Object.prototype.hasOwnProperty.call(filteredChanges, "agy.mods.v1")) {
      mergeSyncedModsIntoAgenticConfig(filteredChanges["agy.mods.v1"]);
    }

    if (this.onLocalStorageUpdate) {
      try {
        this.onLocalStorageUpdate(filteredChanges);
      } catch {}
    }

    this.rev += 1;
    this.broadcastSse("storage", {
      rev: this.rev,
      changes: filteredChanges,
      clientId: clientId || null,
    });
    return { ok: true, rev: this.rev, changes: filteredChanges };
  }

  applyIncomingStorageAsync(changes, clientId = null) {
    // Validate synchronously so malformed payloads fail fast with 400.
    if (!changes || typeof changes !== "object" || Array.isArray(changes)) {
      throw Object.assign(new Error("Invalid changes object"), { statusCode: 400 });
    }
    // Only short-circuit against the cached snapshot when no prior write is queued or in flight;
    // otherwise a quick revert back to the pre-write value would be dropped.
    if (this.storageWritePending === 0) {
      const prechecked = this.computeEffectiveStorageChanges(changes);
      if (Object.keys(prechecked).length === 0) {
        return Promise.resolve({ ok: true, rev: this.rev, changes: {} });
      }
    }

    this.storageWritePending += 1;
    const run = async () => {
      try {
        const filteredChanges = this.computeEffectiveStorageChanges(changes);
        if (Object.keys(filteredChanges).length === 0) {
          return { ok: true, rev: this.rev, changes: {} };
        }

        const fullObj = (await readJsonObjectSafeAsync(this.storagePath)) || {};
        for (const [k, v] of Object.entries(filteredChanges)) {
          if (v === null || v === undefined) {
            delete fullObj[k];
          } else {
            fullObj[k] = v;
          }
        }

        // Update snapshot before disk write so fs.watch callbacks see zero diff (rollback on write error).
        const prevSnapshot = this.lastSyncedSnapshot;
        const prevLoaded = this.snapshotLoaded;
        this.lastSyncedSnapshot = extractSyncedStorage(fullObj);
        this.snapshotLoaded = true;
        try {
          await writeJsonAtomicAsync(this.storagePath, fullObj, 0o600);
        } catch (err) {
          this.lastSyncedSnapshot = prevSnapshot;
          this.snapshotLoaded = prevLoaded;
          throw err;
        }
        this.lastStorageStatSig = await statSigAsync(this.storagePath);
        if (Object.prototype.hasOwnProperty.call(filteredChanges, "agy.mods.v1")) {
          await mergeSyncedModsIntoAgenticConfigAsync(filteredChanges["agy.mods.v1"]);
        }

        if (this.onLocalStorageUpdate) {
          try {
            this.onLocalStorageUpdate(filteredChanges);
          } catch {}
        }

        this.rev += 1;
        this.broadcastSse("storage", {
          rev: this.rev,
          changes: filteredChanges,
          clientId: clientId || null,
        });
        return { ok: true, rev: this.rev, changes: filteredChanges };
      } finally {
        this.storageWritePending = Math.max(0, this.storageWritePending - 1);
      }
    };

    const next = this.storageWriteChain.then(run, run);
    this.storageWriteChain = next.catch(() => {});
    return next;
  }

  receiveDraft(payload) {
    if (!payload || typeof payload !== "object") {
      throw Object.assign(new Error("Invalid draft payload"), { statusCode: 400 });
    }
    const conversationId = typeof payload.conversationId === "string" ? payload.conversationId.trim() : "";
    if (!conversationId) {
      throw Object.assign(new Error("conversationId is required"), { statusCode: 400 });
    }

    const now = Date.now();
    if (this.drafts.size > 32) {
      this.pruneExpiredDrafts(now);
    }

    const clientId = typeof payload.clientId === "string" ? payload.clientId : null;
    const seq = typeof payload.seq === "number" && Number.isFinite(payload.seq) ? payload.seq : 0;
    const existing = this.drafts.get(conversationId);
    if (existing && existing.clientId === clientId && typeof existing.seq === "number" && seq < existing.seq) {
      return { ok: true, draft: existing, stale: true };
    }

    const entry = {
      conversationId,
      clientId,
      clientLabel: typeof payload.clientLabel === "string" ? payload.clientLabel : null,
      text: typeof payload.text === "string" ? payload.text : "",
      selectionStart: typeof payload.selectionStart === "number" ? payload.selectionStart : null,
      selectionEnd: typeof payload.selectionEnd === "number" ? payload.selectionEnd : null,
      typing: Boolean(payload.typing),
      seq,
      updatedAt: now,
    };

    const isUnchanged =
      Boolean(existing) &&
      existing.clientId === entry.clientId &&
      existing.clientLabel === entry.clientLabel &&
      existing.text === entry.text &&
      existing.selectionStart === entry.selectionStart &&
      existing.selectionEnd === entry.selectionEnd &&
      existing.typing === entry.typing;

    this.drafts.set(conversationId, entry);

    const prevTimer = this.draftTypingTimers.get(conversationId);
    if (prevTimer) {
      clearTimeout(prevTimer);
      this.draftTypingTimers.delete(conversationId);
    }
    if (entry.typing) {
      const timer = setTimeout(() => {
        this.draftTypingTimers.delete(conversationId);
        const cur = this.drafts.get(conversationId);
        if (cur && cur.updatedAt === entry.updatedAt && cur.typing) {
          cur.typing = false;
          this.broadcastSse("draft", { ...cur });
        }
      }, DRAFT_TYPING_IDLE_MS);
      timer.unref?.();
      this.draftTypingTimers.set(conversationId, timer);
    }

    if (!isUnchanged) {
      this.broadcastSse("draft", { ...entry });
    }
    return { ok: true, draft: entry };
  }

  async handleDiskStorageChange() {
    if (this.diskChangeInFlight) {
      this.diskChangeQueued = true;
      return;
    }
    this.diskChangeInFlight = true;
    try {
      do {
        this.diskChangeQueued = false;
        if (this.storageWritePending > 0) {
          await this.storageWriteChain;
        }
        const sig = await statSigAsync(this.storagePath);
        if (this.snapshotLoaded && sig !== null && sig === this.lastStorageStatSig) {
          continue;
        }
        const fullObj = await readJsonObjectSafeAsync(this.storagePath);
        if (!fullObj) continue;
        this.lastStorageStatSig = sig;
        this.snapshotLoaded = true;
        const nextSynced = extractSyncedStorage(fullObj);
        const diff = {};

        for (const [k, v] of Object.entries(nextSynced)) {
          if (
            !Object.prototype.hasOwnProperty.call(this.lastSyncedSnapshot, k) ||
            !deepEqual(this.lastSyncedSnapshot[k], v)
          ) {
            diff[k] = v;
          }
        }
        for (const k of Object.keys(this.lastSyncedSnapshot)) {
          if (!Object.prototype.hasOwnProperty.call(nextSynced, k)) {
            diff[k] = null;
          }
        }

        if (Object.keys(diff).length === 0) continue;
        this.lastSyncedSnapshot = nextSynced;
        this.rev += 1;
        this.broadcastSse("storage", {
          rev: this.rev,
          changes: diff,
          clientId: "local-fs",
        });
      } while (this.diskChangeQueued && this.started);
    } finally {
      this.diskChangeInFlight = false;
    }
  }

  startStorageWatcher() {
    const dir = path.dirname(this.storagePath);
    const baseName = path.basename(this.storagePath);
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.refreshSnapshotFromDisk();

    try {
      this.fsWatcher = fs.watch(dir, (_eventType, filename) => {
        if (filename && filename !== baseName) return;
        if (this.watchDebounceTimer) clearTimeout(this.watchDebounceTimer);
        this.watchDebounceTimer = setTimeout(() => {
          this.watchDebounceTimer = null;
          void this.handleDiskStorageChange();
        }, WATCH_DEBOUNCE_MS);
        this.watchDebounceTimer.unref?.();
      });
      this.fsWatcher.on("error", () => {});
    } catch {}
  }

  notifyClaudePoolChanged() {
    if (!this.accountManager) return;
    try {
      if (this.accountManager.quotaCache) {
        this.accountManager.quotaCache = null;
      }
      if (this.sseClients.size === 0) return;
      const status = this.accountManager.getStatus();
      this.broadcastAccount({ ...status, claudePoolUpdated: true });
    } catch {}
  }

  startClaudePoolWatcher() {
    if (!this.accountManager) return;
    const scheduleNotify = () => {
      if (this.claudeWatchDebounceTimer) clearTimeout(this.claudeWatchDebounceTimer);
      this.claudeWatchDebounceTimer = setTimeout(() => {
        this.claudeWatchDebounceTimer = null;
        this.notifyClaudePoolChanged();
      }, CLAUDE_WATCH_DEBOUNCE_MS);
      this.claudeWatchDebounceTimer.unref?.();
    };

    const watchIfExists = (dirPath, fileFilter = null) => {
      try {
        if (!dirPath || !fs.existsSync(dirPath)) return;
        const w = fs.watch(dirPath, (_eventType, filename) => {
          if (fileFilter && filename && !fileFilter(String(filename))) return;
          scheduleNotify();
        });
        w.on("error", () => {});
        this.claudeWatchers.push(w);
      } catch {}
    };

    watchIfExists(this.claudeStateDir, (name) => name === "state.json" || name === "profiles");
    watchIfExists(path.join(this.claudeStateDir, "profiles"));
    watchIfExists(path.join(getHome(), ".claude"), (name) => name === ".credentials.json");
    watchIfExists(
      this.claudeDesktopConfigDir,
      (name) => name === "plan-usage-history.json" || name === "config.json"
    );
    const cosBase =
      process.env.CHAT_ON_STEROIDS_CONFIG_DIR ||
      path.join(process.env.XDG_CONFIG_HOME || path.join(getHome(), ".config"), "chat-on-steroids");
    watchIfExists(path.join(cosBase, "Partitions", "cos-browser"), (name) => name === "Cookies");
  }

  getSyncChainStatePath() {
    return path.join(this.stateDir, SYNC_CHAIN_STATE_FILE);
  }

  ensureSyncChainLoaded() {
    if (this.syncChainLoaded) return;
    this.syncChainLoaded = true;
    const saved = readJsonObjectSafe(this.getSyncChainStatePath());
    if (saved && typeof saved.syncChainId === "string" && /^[0-9a-f]{32}$/i.test(saved.syncChainId)) {
      this.syncChainId = saved.syncChainId.toLowerCase();
    } else {
      this.syncChainId = crypto.randomBytes(16).toString("hex");
    }
    this.enrolledDevices.clear();
    if (saved && Array.isArray(saved.devices)) {
      for (const dev of saved.devices) {
        if (
          dev &&
          typeof dev.deviceId === "string" &&
          dev.deviceId &&
          typeof dev.tokenHashHex === "string" &&
          SHA256_HEX_RE.test(dev.tokenHashHex)
        ) {
          this.enrolledDevices.set(dev.deviceId, {
            deviceId: dev.deviceId,
            tokenHashHex: dev.tokenHashHex.toLowerCase(),
            label: typeof dev.label === "string" ? dev.label.slice(0, 80) : "darkmatter-device",
            createdAt: Number.isFinite(Number(dev.createdAt)) ? Number(dev.createdAt) : Date.now(),
            lastSeenAt: Number.isFinite(Number(dev.lastSeenAt)) ? Number(dev.lastSeenAt) : Date.now(),
          });
        }
      }
    }
  }

  persistSyncChainState() {
    this.ensureSyncChainLoaded();
    try {
      writeJsonAtomic(
        this.getSyncChainStatePath(),
        {
          syncChainId: this.syncChainId,
          devices: [...this.enrolledDevices.values()],
        },
        0o600
      );
    } catch {}
  }

  isHubTokenAuthorized(req) {
    return constantTimeTokenMatch(req?.headers?.authorization, this.token);
  }

  verifyEnrolledToken(req) {
    const rawToken = extractBearerToken(req?.headers?.authorization);
    if (!rawToken) return null;
    this.ensureSyncChainLoaded();
    if (this.enrolledDevices.size === 0) return null;
    const providedHash = sha256Digest(rawToken);
    let matched = null;
    for (const entry of this.enrolledDevices.values()) {
      const expectedHash = Buffer.from(entry.tokenHashHex, "hex");
      if (
        expectedHash.length === SHA256_BYTES_LEN &&
        crypto.timingSafeEqual(providedHash, expectedHash)
      ) {
        matched = entry;
      }
    }
    if (matched) {
      matched.lastSeenAt = Date.now();
    }
    return matched;
  }

  pruneExpiredQrCodes(now = Date.now()) {
    for (const [id, entry] of this.pendingQrCodes.entries()) {
      if (!entry || entry.expiresAt <= now) {
        this.pendingQrCodes.delete(id);
      }
    }
    while (this.pendingQrCodes.size >= QR_MAX_PENDING) {
      const oldestKey = this.pendingQrCodes.keys().next().value;
      if (oldestKey === undefined) break;
      this.pendingQrCodes.delete(oldestKey);
    }
  }

  resolveHubEndpointUrl(req) {
    if (this.hubPublicUrl) return this.hubPublicUrl;
    if (this.port > 0) return `http://127.0.0.1:${this.port}`;
    const hostHeader = req?.headers?.host;
    if (typeof hostHeader === "string" && isAllowedHostHeader(hostHeader, this.allowedHostSet)) {
      return `http://${hostHeader.trim()}`;
    }
    return "http://127.0.0.1";
  }

  mintQrEnrollment(req) {
    this.ensureSyncChainLoaded();
    const now = Date.now();
    this.pruneExpiredQrCodes(now);
    const id = crypto.randomBytes(12).toString("hex");
    const code = crypto.randomBytes(16).toString("hex");
    const words = generateSyncWords();
    const phrase = words.join(" ");
    const expiresAt = now + QR_CODE_TTL_MS;
    const exp = Math.floor(expiresAt / 1000);
    const hub = this.resolveHubEndpointUrl(req);
    const uri = `darkmatter://sync?code=${encodeURIComponent(code)}&hub=${encodeURIComponent(hub)}`;

    this.pendingQrCodes.set(id, {
      id,
      codeHash: sha256Digest(code),
      phraseHash: sha256Digest(phrase),
      createdAt: now,
      expiresAt,
    });

    return {
      ok: true,
      v: 2,
      code,
      phrase,
      words,
      uri,
      syncChainId: this.syncChainId,
      hub,
      expiresAt,
      exp,
      ttlSeconds: QR_CODE_TTL_SECONDS,
    };
  }

  getClientIpKey(req) {
    const addr = req?.socket?.remoteAddress;
    return typeof addr === "string" && addr.trim() ? addr.trim().toLowerCase() : "unknown";
  }

  getQrRateLimitStatus(ipKey, now = Date.now()) {
    const bucket = this.qrRateLimits.get(ipKey);
    if (!bucket) return { locked: false, retryAfterSeconds: 0 };
    if (bucket.lockedUntil > now) {
      return {
        locked: true,
        retryAfterSeconds: Math.max(1, Math.ceil((bucket.lockedUntil - now) / 1000)),
      };
    }
    if (bucket.lockedUntil > 0 && bucket.lockedUntil <= now) {
      this.qrRateLimits.delete(ipKey);
    }
    return { locked: false, retryAfterSeconds: 0 };
  }

  recordQrFailure(ipKey, now = Date.now()) {
    if (this.qrRateLimits.size >= QR_REDEEM_MAX_BUCKETS && !this.qrRateLimits.has(ipKey)) {
      for (const [k, v] of this.qrRateLimits.entries()) {
        if (v.lockedUntil <= now && now - v.lastSeenAt > QR_REDEEM_LOCKOUT_MS) {
          this.qrRateLimits.delete(k);
        }
      }
      if (this.qrRateLimits.size >= QR_REDEEM_MAX_BUCKETS) {
        const oldestKey = this.qrRateLimits.keys().next().value;
        if (oldestKey !== undefined) this.qrRateLimits.delete(oldestKey);
      }
    }
    const existing = this.qrRateLimits.get(ipKey);
    const baseFailures =
      existing && (existing.lockedUntil === 0 || existing.lockedUntil > now) ? existing.failures : 0;
    const failures = baseFailures + 1;
    const lockedUntil = failures >= QR_REDEEM_MAX_FAILURES ? now + QR_REDEEM_LOCKOUT_MS : 0;
    this.qrRateLimits.set(ipKey, { failures, lockedUntil, lastSeenAt: now });
  }

  consumeMatchingQrCode(rawCode, rawPhraseInput, now = Date.now()) {
    this.pruneExpiredQrCodes(now);
    const cleanCode = typeof rawCode === "string" ? rawCode.trim().toLowerCase() : "";
    const normalizedPhrase = normalizeSyncPhrase(rawPhraseInput);
    if (!cleanCode && !normalizedPhrase) return null;

    const providedCodeHash = cleanCode ? sha256Digest(cleanCode) : null;
    const providedPhraseHash = normalizedPhrase ? sha256Digest(normalizedPhrase) : null;
    let matchedId = null;

    for (const [id, entry] of this.pendingQrCodes.entries()) {
      if (!entry || entry.expiresAt <= now) continue;
      let codeMatch = false;
      let phraseMatch = false;
      if (providedCodeHash && entry.codeHash.length === SHA256_BYTES_LEN) {
        codeMatch = crypto.timingSafeEqual(providedCodeHash, entry.codeHash);
      }
      if (providedPhraseHash && entry.phraseHash.length === SHA256_BYTES_LEN) {
        phraseMatch = crypto.timingSafeEqual(providedPhraseHash, entry.phraseHash);
      }
      if ((codeMatch || phraseMatch) && matchedId === null) {
        matchedId = id;
      }
    }

    if (matchedId === null) return null;
    this.pendingQrCodes.delete(matchedId);
    return matchedId;
  }

  enrollSyncChainDevice(label = "darkmatter-device") {
    this.ensureSyncChainLoaded();
    const now = Date.now();
    const token = crypto.randomBytes(32).toString("hex");
    const deviceId = crypto.randomBytes(8).toString("hex");
    const cleanLabel =
      typeof label === "string" && label.trim() ? label.trim().slice(0, 80) : "darkmatter-device";
    this.enrolledDevices.set(deviceId, {
      deviceId,
      tokenHashHex: sha256Digest(token).toString("hex"),
      label: cleanLabel,
      createdAt: now,
      lastSeenAt: now,
    });
    this.persistSyncChainState();
    return { token, deviceId, syncChainId: this.syncChainId };
  }

  async buildSyncSessionsResponse() {
    this.ensureSyncChainLoaded();
    const now = Date.now();
    const agySession = {
      id: `antigravity:${this.hostName}:${process.pid}`,
      kind: "antigravity",
      name: this.hostName,
      host: this.hostName,
      pid: process.pid,
      version: resolveHubVersion(this.patchDir),
      capabilities: [...DARKMATTER_SYNC_CAPABILITIES],
      syncChainId: this.syncChainId,
      qrReady: true,
      ts: now,
    };
    const sessions = [agySession];
    if (this.enableDarkmatterDaemonProbe && (this.darkmatterDaemonProbeFn || this.darkmatterDaemonPort > 0)) {
      try {
        const daemonSessions = this.darkmatterDaemonProbeFn
          ? await this.darkmatterDaemonProbeFn(this.darkmatterDaemonPort)
          : await probeLocalDarkmatterDaemon(this.darkmatterDaemonPort);
        if (Array.isArray(daemonSessions)) {
          for (const ds of daemonSessions) {
            const sanitized = sanitizeDaemonSession(ds, this.darkmatterDaemonPort);
            if (sanitized) {
              sessions.push(sanitized);
            }
          }
        }
      } catch {}
    }
    return {
      ok: true,
      syncChainId: this.syncChainId,
      sessions,
      ts: now,
    };
  }

  isTrustedQrMintOrigin(req, parsedOrigin) {
    if (!parsedOrigin) return false;
    if (this.allowedUiOriginSet.has(parsedOrigin.origin)) return true;
    return isSameOriginLoopbackRequest(req, parsedOrigin, this.port);
  }

  async handleDarkmatterRequest(req, res, method, pathname) {
    const isQrMintRoute = pathname === "/api/sync/qr-code" || pathname === "/v1/sync/qr-code";

    if (isQrMintRoute) {
      if (method !== "POST" && method !== "OPTIONS") {
        sendJson(res, 405, { error: "Method not allowed" }, { Allow: "POST" });
        return;
      }

      const hasOwnerBearer = this.isHubTokenAuthorized(req);
      let mintAllowedOrigin = null;
      let isPinnedOrSameOrigin = false;

      if (req.headers.origin !== undefined) {
        const parsedOrigin = parseExactOrigin(req.headers.origin);
        if (!parsedOrigin) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        isPinnedOrSameOrigin = this.isTrustedQrMintOrigin(req, parsedOrigin);
        const allowKaliForBearer =
          parsedOrigin.origin === "https://kali.best" && (method === "OPTIONS" || hasOwnerBearer);
        if (!isPinnedOrSameOrigin && !allowKaliForBearer) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
        mintAllowedOrigin = parsedOrigin.origin;
      } else if (req.headers.referer !== undefined && method === "POST") {
        let parsedRefererOrigin = null;
        try {
          parsedRefererOrigin = parseExactOrigin(new URL(String(req.headers.referer)).origin);
        } catch {
          parsedRefererOrigin = null;
        }
        const refTrusted = this.isTrustedQrMintOrigin(req, parsedRefererOrigin);
        const refKaliBearer = parsedRefererOrigin?.origin === "https://kali.best" && hasOwnerBearer;
        if (!refTrusted && !refKaliBearer) {
          sendJson(res, 403, { error: "Forbidden origin" });
          return;
        }
      }

      const mintCorsHeaders = buildMintCorsHeaders(mintAllowedOrigin, method === "OPTIONS");
      if (method === "OPTIONS") {
        if (res.headersSent || res.destroyed || res.writableEnded) return;
        res.writeHead(204, {
          "Content-Length": "0",
          "X-Content-Type-Options": "nosniff",
          ...mintCorsHeaders,
        });
        res.end();
        return;
      }

      const rawFetchSite = req.headers["sec-fetch-site"];
      if (!hasOwnerBearer && !isPinnedOrSameOrigin && typeof rawFetchSite === "string") {
        const sfs = rawFetchSite.trim().toLowerCase();
        if (sfs !== "same-origin" && sfs !== "none") {
          sendJson(res, 403, { error: "Forbidden cross-site request" });
          return;
        }
      }

      const authorized =
        hasOwnerBearer ||
        (isLoopbackRemoteAddress(req.socket?.remoteAddress) && hasValidCsrfHeader(req));
      if (!authorized) {
        sendJson(res, 401, { error: "Unauthorized" }, mintCorsHeaders);
        return;
      }
      sendJson(res, 200, this.mintQrEnrollment(req), mintCorsHeaders);
      return;
    }

    let allowedOrigin = null;
    if (req.headers.origin !== undefined) {
      allowedOrigin = normalizeOriginHeader(req.headers.origin, this.allowedUiOriginSet);
      if (!allowedOrigin) {
        sendJson(res, 403, { error: "Forbidden origin" });
        return;
      }
    }

    const corsHeaders = buildCorsHeaders(allowedOrigin, method === "OPTIONS");
    if (method === "OPTIONS") {
      if (res.headersSent || res.destroyed || res.writableEnded) return;
      res.writeHead(204, {
        "Content-Length": "0",
        "X-Content-Type-Options": "nosniff",
        ...corsHeaders,
      });
      res.end();
      return;
    }

    if (method === "GET" && pathname === "/v1/sync/health") {
      sendJson(res, 200, { ok: true, service: "antigravity-sync-hub" }, corsHeaders);
      return;
    }

    if (method === "GET" && (pathname === "/v1/sync/sessions" || pathname === "/api/sync/sessions")) {
      if (!this.isHubTokenAuthorized(req) && !this.verifyEnrolledToken(req)) {
        sendJson(res, 401, { error: "Unauthorized" }, corsHeaders);
        return;
      }
      sendJson(res, 200, await this.buildSyncSessionsResponse(), corsHeaders);
      return;
    }

    if (method === "POST" && (pathname === "/api/sync/qr-redeem" || pathname === "/v1/trust/qr-redeem")) {
      const ipKey = this.getClientIpKey(req);
      const now = Date.now();
      const limit = this.getQrRateLimitStatus(ipKey, now);
      if (limit.locked) {
        sendJson(
          res,
          429,
          { error: "Too many failed attempts", retryAfterSeconds: limit.retryAfterSeconds },
          { ...corsHeaders, "Retry-After": String(limit.retryAfterSeconds) }
        );
        return;
      }

      let body;
      try {
        body = await readJsonBody(req, QR_REDEEM_MAX_BODY_BYTES);
      } catch (err) {
        this.recordQrFailure(ipKey, now);
        const code = Number(err?.statusCode) || 400;
        const extra = code === 413 ? { ...corsHeaders, Connection: "close" } : corsHeaders;
        sendJson(res, code, { error: err?.message || "Invalid JSON body" }, extra);
        return;
      }

      const rawCode = body && typeof body === "object" ? body.code ?? body.enroll_code ?? "" : "";
      const rawPhrase =
        body && typeof body === "object" ? body.words ?? body.phrase ?? body.syncWords ?? "" : "";
      const matchedId = this.consumeMatchingQrCode(rawCode, rawPhrase, now);
      if (!matchedId) {
        this.recordQrFailure(ipKey, now);
        sendJson(res, 401, { error: "Invalid or expired enrollment code" }, corsHeaders);
        return;
      }

      this.qrRateLimits.delete(ipKey);
      const enrolled = this.enrollSyncChainDevice(body?.label || body?.deviceLabel);
      sendJson(
        res,
        200,
        {
          ok: true,
          token: enrolled.token,
          tokenType: "Bearer",
          deviceId: enrolled.deviceId,
          syncChainId: enrolled.syncChainId,
          persistent: true,
          hub: this.resolveHubEndpointUrl(req),
        },
        corsHeaders
      );
      return;
    }

    sendJson(res, 405, { error: "Method not allowed" }, corsHeaders);
  }

  async handleRequest(req, res) {
    if (!isAllowedHostHeader(req.headers.host, this.allowedHostSet)) {
      sendJson(res, 403, { error: "Forbidden host" });
      return;
    }

    let url;
    try {
      url = new URL(req.url || "/", "http://127.0.0.1");
    } catch {
      sendJson(res, 400, { error: "Invalid URL" });
      return;
    }

    const method = req.method || "GET";
    const pathname = url.pathname;

    if (isDarkmatterRoute(pathname)) {
      await this.handleDarkmatterRequest(req, res, method, pathname);
      return;
    }

    if (!this.isHubTokenAuthorized(req)) {
      sendJson(res, 401, { error: "Unauthorized" });
      return;
    }

    try {
      if (method === "GET" && pathname === "/sync/state") {
        sendJson(res, 200, await this.getSnapshotAsync());
        return;
      }

      if (method === "POST" && pathname === "/sync/storage") {
        const body = await readJsonBody(req);
        const result = await this.applyIncomingStorageAsync(body?.changes, body?.clientId || null);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/sync/draft") {
        const body = await readJsonBody(req);
        const result = this.receiveDraft(body);
        sendJson(res, 200, result);
        return;
      }

      if (method === "POST" && pathname === "/sync/conversation-delta") {
        const body = await readJsonBody(req);
        const result = this.publishConversationDelta(body);
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/sync/debug-errors") {
        let limit = 50;
        const rawLimit = url.searchParams.get("limit");
        if (rawLimit !== null && rawLimit !== "") {
          const parsedLimit = Number.parseInt(rawLimit, 10);
          if (Number.isFinite(parsedLimit)) limit = parsedLimit;
        }
        const conversationId = url.searchParams.get("conversationId") || "";
        const events = this.getDebugErrors({ limit, conversationId });
        sendJson(res, 200, { ok: true, count: events.length, events });
        return;
      }

      if (method === "POST" && pathname === "/sync/debug-errors/clear") {
        const result = this.clearDebugErrors();
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/sync/patch/manifest") {
        sendJson(res, 200, buildPatchManifest(this.patchDir));
        return;
      }

      if (method === "GET" && pathname.startsWith("/sync/patch/file/")) {
        const rawName = pathname.slice("/sync/patch/file/".length);
        let decodedName = rawName;
        try {
          decodedName = decodeURIComponent(rawName);
        } catch {
          sendJson(res, 400, { error: "Invalid patch filename" });
          return;
        }
        if (!isValidSyncPatchFilename(decodedName)) {
          sendJson(res, 400, { error: "Invalid patch filename" });
          return;
        }
        const loaded = readSyncPatchFile(decodedName, this.patchDir);
        if (!loaded) {
          sendJson(res, 404, { error: "Patch file not found" });
          return;
        }
        res.writeHead(200, {
          "Content-Type": loaded.contentType,
          "Content-Length": String(loaded.size),
          "X-Patch-Sha256": loaded.sha256,
          "Cache-Control": "no-store",
        });
        res.end(loaded.data);
        return;
      }

      if (method === "GET" && pathname === "/sync/events") {
        const rawSinceRev = url.searchParams.has("sinceRev")
          ? url.searchParams.get("sinceRev")
          : req.headers["last-event-id"];
        const sinceRev = parseSinceRev(rawSinceRev);
        res.writeHead(200, {
          "Content-Type": "text/event-stream; charset=utf-8",
          "Cache-Control": "no-cache, no-transform",
          Connection: "keep-alive",
          "X-Accel-Buffering": "no",
        });
        this.sseClients.add(res);
        this.ensurePingTimer();
        res.write(
          formatSseFrame(
            "hello",
            {
              hostName: this.hostName,
              rev: this.rev,
              proxyPort: this.proxyPort || null,
            },
            this.rev
          )
        );
        const replay = this.getReplayPlan(sinceRev);
        if (replay.resync) {
          res.write(
            formatSseFrame(
              "resync",
              { rev: replay.rev, oldestRev: replay.oldestRev },
              replay.rev
            )
          );
        } else if (replay.frames.length > 0) {
          for (let i = 0; i < replay.frames.length; i += 1) {
            res.write(replay.frames[i]);
          }
        }
        const cleanup = () => {
          this.sseClients.delete(res);
          this.stopPingTimerIfIdle();
        };
        req.on("close", cleanup);
        res.on("close", cleanup);
        res.on("error", cleanup);
        return;
      }

      if (pathname.startsWith("/account/")) {
        if (!this.accountManager) {
          sendJson(res, 503, { error: "Account manager unavailable" });
          return;
        }
        if (method === "GET" && pathname === "/account/status") {
          sendJson(res, 200, this.accountManager.getStatus());
          return;
        }
        if (method === "GET" && pathname === "/account/usage") {
          const force = url.searchParams.get("force") === "1";
          sendJson(res, 200, await this.accountManager.getUsageSummary(force));
          return;
        }
        if (method === "GET" && pathname === "/account/config") {
          sendJson(res, 200, this.accountManager.getAgenticConfig());
          return;
        }
        if (method === "GET" && pathname === "/account/identity") {
          sendJson(res, 200, this.accountManager.getIdentity());
          return;
        }
        if (method === "GET" && pathname === "/account/bundle") {
          sendJson(res, 200, this.accountManager.exportCredentialBundle());
          return;
        }
        const broadcastCurrentAccount = () => {
          try {
            if (typeof this.accountManager.getStatus === "function") {
              this.broadcastAccount(this.accountManager.getStatus());
            }
          } catch {}
        };
        if (method === "POST" && pathname === "/account/bundle") {
          const body = await readJsonBody(req);
          const payload = body && typeof body === "object" && !Array.isArray(body) ? { ...body } : {};
          if (payload.personaMod && typeof payload.personaMod === "object" && !Array.isArray(payload.personaMod)) {
            const localPm =
              typeof this.accountManager.getAgenticConfig === "function"
                ? this.accountManager.getAgenticConfig()?.personaMod
                : null;
            payload.personaMod = sanitizeIncomingPersonaMod(payload.personaMod, localPm);
          }
          const extracted = this.accountManager.applyRemoteCredentialBundle(payload, { syncClaude: true });
          broadcastCurrentAccount();
          sendJson(res, 200, { ok: true, ...extracted });
          return;
        }
        if (method === "GET" && pathname === "/account/models") {
          const provider = url.searchParams.get("provider") || "antigravity";
          const force = url.searchParams.get("force") === "1";
          sendJson(res, 200, await this.accountManager.listProviderModels(provider, { forceRefresh: force }));
          return;
        }
        if (method === "POST" && pathname === "/account/remove") {
          const body = await readJsonBody(req);
          sendJson(res, 200, await this.accountManager.removeProfile(body?.name));
          return;
        }
        if (method === "POST" && pathname === "/account/disable") {
          const body = await readJsonBody(req);
          sendJson(res, 200, await this.accountManager.disableProfile(body?.name, { email: body?.email }));
          return;
        }
        if (method === "POST" && pathname === "/account/enable") {
          const body = await readJsonBody(req);
          sendJson(res, 200, await this.accountManager.enableProfile(body?.name, { email: body?.email }));
          return;
        }
        if (method === "POST" && pathname === "/account/nickname") {
          const body = await readJsonBody(req);
          sendJson(res, 200, await this.accountManager.setProfileNickname(body?.name, body?.nickname));
          return;
        }
        if (method === "POST" && pathname === "/account/save-local") {
          const body = await readJsonBody(req);
          const saved = await this.accountManager.saveLocalProfile(body?.name);
          broadcastCurrentAccount();
          sendJson(res, 200, saved);
          return;
        }
        if (method === "POST" && pathname === "/account/save-aistudio-web") {
          const body = await readJsonBody(req);
          const saved = await this.accountManager.saveAiStudioWebProfile(body?.name, body?.session || body);
          broadcastCurrentAccount();
          sendJson(res, 200, saved);
          return;
        }
        if (method === "POST" && pathname === "/account/save-chatgpt-web") {
          const body = await readJsonBody(req);
          const saved = await this.accountManager.saveChatGptWebProfile(body?.name, body?.session || body);
          broadcastCurrentAccount();
          sendJson(res, 200, saved);
          return;
        }
        if (method === "POST" && pathname === "/account/save-claude") {
          const body = await readJsonBody(req);
          const saved = await this.accountManager.saveClaudeDesktopProfile(body?.name, body || {});
          broadcastCurrentAccount();
          sendJson(res, 200, saved);
          return;
        }
        if (method === "POST" && pathname === "/account/sync-remote") {
          const body = await readJsonBody(req);
          const synced = await this.accountManager.syncRemoteProfiles(body || {});
          broadcastCurrentAccount();
          sendJson(res, 200, synced);
          return;
        }
        if (method === "POST" && pathname === "/account/config") {
          const body = await readJsonBody(req);
          const savedCfg = await this.accountManager.saveAgenticConfig(body || {});
          broadcastCurrentAccount();
          sendJson(res, 200, savedCfg);
          return;
        }
        if (method === "POST" && pathname === "/account/switch") {
          const body = await readJsonBody(req);
          sendJson(res, 200, await this.accountManager.switchProfile(body?.name, body?.opts || {}));
          return;
        }
        if (method === "POST" && pathname === "/account/auto-switch") {
          const body = await readJsonBody(req);
          sendJson(res, 200, await this.accountManager.setAutoSwitch(Boolean(body?.enabled)));
          return;
        }
        if (
          pathname.startsWith("/account/persona/") ||
          pathname.startsWith("/account/providers/") ||
          pathname.startsWith("/account/tokenmaxxing/")
        ) {
          let targetFn = null;
          let subPath = "";
          if (pathname.startsWith("/account/persona/")) {
            targetFn = this.accountManager.handlePersonaApiRequest;
            subPath = "/_agy/persona/" + pathname.slice("/account/persona/".length) + (url.search || "");
          } else if (pathname.startsWith("/account/providers/")) {
            targetFn = this.accountManager.handleProvidersApiRequest;
            subPath = "/_agy/providers/" + pathname.slice("/account/providers/".length);
          } else if (pathname.startsWith("/account/tokenmaxxing/")) {
            targetFn = this.accountManager.handleTokenmaxxingApiRequest;
            subPath = "/_agy/tokenmaxxing/" + pathname.slice("/account/tokenmaxxing/".length);
          }
          if (typeof targetFn === "function") {
            const body = method === "POST" ? await readJsonBody(req) : null;
            const bodyBuf = body ? Buffer.from(JSON.stringify(body), "utf8") : Buffer.alloc(0);
            await targetFn.call(this.accountManager, subPath, req, res, bodyBuf);
            if (method === "POST") {
              broadcastCurrentAccount();
            }
            return;
          }
        }
      }

      sendJson(res, 404, { error: "Not found" });
    } catch (err) {
      const code = Number(err?.statusCode) || 500;
      sendJson(res, code, { error: err?.message || "Internal error" });
    }
  }

  async start() {
    if (this.started) {
      return { port: this.port, token: this.token, hostName: this.hostName };
    }

    this.token = crypto.randomBytes(32).toString("hex");
    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });

    const rawEnvPort = process.env.AGY_SYNC_HUB_PORT;
    const hasExplicitPort =
      rawEnvPort !== undefined && rawEnvPort !== "" && Number.isInteger(Number(rawEnvPort)) && Number(rawEnvPort) >= 0;
    const preferredPort = hasExplicitPort
      ? Number(rawEnvPort)
      : this.isDaemon
        ? DEFAULT_DAEMON_HUB_PORT
        : 0;

    const listenOnce = (port) =>
      new Promise((resolve, reject) => {
        this.server.once("error", reject);
        this.server.listen(port, "127.0.0.1", () => {
          this.server.off("error", reject);
          resolve();
        });
      });

    try {
      await listenOnce(preferredPort);
    } catch (err) {
      if (!hasExplicitPort && preferredPort > 0 && (err?.code === "EADDRINUSE" || err?.code === "EACCES")) {
        try {
          await listenOnce(0);
        } catch (fallbackErr) {
          this.server = null;
          throw fallbackErr;
        }
      } else {
        this.server = null;
        throw err;
      }
    }

    this.port = this.server.address().port;
    this.started = true;
    this.startStorageWatcher();
    this.startClaudePoolWatcher();
    this.writeDiscoveryFile();
    this.startDarkmatterIpcBridge();

    return { port: this.port, token: this.token, hostName: this.hostName };
  }

  startDarkmatterIpcBridge() {
    if (this.disableDarkmatterIpc || !DarkmatterIpcBridge || this.darkmatterIpc) return;
    const opts = {
      onConnect: () => {
        Promise.resolve(this.getSnapshotAsync())
          .then((snap) => {
            if (this.darkmatterIpc && this.darkmatterIpc.isConnected()) {
              this.darkmatterIpc.pushSnapshot(snap);
            }
          })
          .catch(() => {});
      },
      onCommand: (cmd) => this.handleDarkmatterIpcCommand(cmd),
    };
    if (this.darkmatterIpcSocketPath) opts.socketPath = this.darkmatterIpcSocketPath;
    if (this.darkmatterIpcKeyPath) opts.keyPath = this.darkmatterIpcKeyPath;
    this.darkmatterIpc = new DarkmatterIpcBridge(opts);
    this.darkmatterIpc.start();
  }

  async handleDarkmatterIpcCommand(cmd) {
    if (!cmd || typeof cmd !== "object") {
      return { status: 400, body: { ok: false, error: "invalid_command" } };
    }
    const action = String(cmd.action || "").trim().toLowerCase();
    if (action === "ping") {
      return { status: 200, body: { ok: true, pong: true, rev: this.rev, hostName: this.hostName } };
    }
    if (action === "state" || action === "snapshot") {
      return { status: 200, body: { ok: true, snapshot: await this.getSnapshotAsync() } };
    }
    if (action === "storage") {
      const result = await this.applyIncomingStorageAsync(cmd.changes, cmd.clientId || "darkmatter-web");
      return { status: 200, body: result };
    }
    if (action === "draft") {
      const result = this.receiveDraft({ ...(cmd.draft || cmd), clientId: cmd.clientId || "darkmatter-web" });
      return { status: 200, body: result };
    }
    if (action === "conversation_delta") {
      const result = this.publishConversationDelta({
        ...(cmd.payload || cmd),
        clientId: cmd.clientId || "darkmatter-web",
      });
      return { status: 200, body: result };
    }
    return { status: 400, body: { ok: false, error: `unknown_action:${action}` } };
  }

  async stop() {
    this.started = false;
    if (this.darkmatterIpc) {
      try {
        this.darkmatterIpc.stop();
      } catch {}
      this.darkmatterIpc = null;
    }
    if (this.pingTimer) {
      clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.watchDebounceTimer) {
      clearTimeout(this.watchDebounceTimer);
      this.watchDebounceTimer = null;
    }
    if (this.claudeWatchDebounceTimer) {
      clearTimeout(this.claudeWatchDebounceTimer);
      this.claudeWatchDebounceTimer = null;
    }
    for (const timer of this.draftTypingTimers.values()) {
      clearTimeout(timer);
    }
    this.draftTypingTimers.clear();

    if (this.fsWatcher) {
      try {
        this.fsWatcher.close();
      } catch {}
      this.fsWatcher = null;
    }
    for (const w of this.claudeWatchers) {
      try {
        w.close();
      } catch {}
    }
    this.claudeWatchers = [];

    for (const res of [...this.sseClients]) {
      try {
        res.end();
      } catch {}
      try {
        res.destroy();
      } catch {}
    }
    this.sseClients.clear();

    if (this.server) {
      const srv = this.server;
      this.server = null;
      await new Promise((resolve) => {
        srv.close(() => resolve());
        srv.closeAllConnections?.();
      });
    }

    try {
      const hubPath = this.getHubDiscoveryPath();
      const existing = readJsonObjectSafe(hubPath);
      if (existing && existing.pid === process.pid) {
        fs.unlinkSync(hubPath);
      }
    } catch {}

    if (
      this.accountManager &&
      this.accountManager.syncHub === this &&
      typeof this.accountManager.setSyncHub === "function"
    ) {
      this.accountManager.setSyncHub(null);
    }

    this.port = 0;
  }
}

/** Connect to targetHost:targetPort through an RFC 1928 no-auth SOCKS5 proxy. */
function socks5Connect({
  socksHost = "127.0.0.1",
  socksPort,
  targetHost = "127.0.0.1",
  targetPort,
  timeoutMs = 5000,
} = {}) {
  return new Promise((resolve, reject) => {
    const sPort = Number(socksPort);
    const tPort = Number(targetPort);
    if (!Number.isInteger(sPort) || sPort <= 0 || sPort > 65535) {
      reject(new Error(`Invalid socksPort: ${socksPort}`));
      return;
    }
    if (!Number.isInteger(tPort) || tPort <= 0 || tPort > 65535) {
      reject(new Error(`Invalid targetPort: ${targetPort}`));
      return;
    }
    if (typeof targetHost !== "string" || !targetHost) {
      reject(new Error("targetHost is required"));
      return;
    }

    const socket = net.createConnection({ host: socksHost, port: sPort });
    let phase = "greeting";
    let rxBuf = Buffer.alloc(0);
    let settled = false;

    const cleanupListeners = () => {
      socket.removeListener("data", onData);
      socket.removeListener("error", onError);
      socket.removeListener("close", onClose);
      socket.removeListener("timeout", onTimeout);
      socket.setTimeout(0);
    };

    const fail = (err) => {
      if (settled) return;
      settled = true;
      cleanupListeners();
      try {
        socket.destroy();
      } catch {}
      reject(err);
    };

    const onTimeout = () => fail(new Error(`SOCKS5 connect timed out after ${timeoutMs}ms`));
    const onError = (err) => fail(err instanceof Error ? err : new Error(String(err)));
    const onClose = () => fail(new Error("SOCKS5 socket closed before handshake completed"));

    const sendConnectRequest = () => {
      let addrBuf;
      let atyp;
      const ipv = net.isIP(targetHost);
      if (ipv === 4) {
        atyp = 0x01;
        addrBuf = Buffer.from(targetHost.split(".").map((octet) => Number(octet)));
      } else if (ipv === 6) {
        atyp = 0x04;
        // Expand IPv6 into 16 bytes for RFC 1928 ATYP 0x04.
        addrBuf = encodeIpv6(targetHost);
      } else {
        const hostBytes = Buffer.from(targetHost, "utf8");
        if (hostBytes.length === 0 || hostBytes.length > 255) {
          fail(new Error("SOCKS5 domain name out of range"));
          return;
        }
        atyp = 0x03;
        addrBuf = Buffer.concat([Buffer.from([hostBytes.length]), hostBytes]);
      }

      const reqBuf = Buffer.alloc(4 + addrBuf.length + 2);
      reqBuf[0] = 0x05;
      reqBuf[1] = 0x01;
      reqBuf[2] = 0x00;
      reqBuf[3] = atyp;
      addrBuf.copy(reqBuf, 4);
      reqBuf.writeUInt16BE(tPort, 4 + addrBuf.length);
      socket.write(reqBuf);
    };

    const onData = (chunk) => {
      rxBuf = Buffer.concat([rxBuf, chunk]);

      if (phase === "greeting") {
        if (rxBuf.length < 2) return;
        const ver = rxBuf[0];
        const method = rxBuf[1];
        rxBuf = rxBuf.subarray(2);
        if (ver !== 0x05 || method !== 0x00) {
          fail(new Error(`SOCKS5 auth rejected (ver=${ver}, method=${method})`));
          return;
        }
        phase = "connect";
        sendConnectRequest();
      }

      if (phase === "connect") {
        if (rxBuf.length < 4) return;
        const ver = rxBuf[0];
        const rep = rxBuf[1];
        const atyp = rxBuf[3];
        if (ver !== 0x05) {
          fail(new Error(`Invalid SOCKS5 reply version: ${ver}`));
          return;
        }

        let totalLen;
        if (atyp === 0x01) {
          totalLen = 4 + 4 + 2;
        } else if (atyp === 0x04) {
          totalLen = 4 + 16 + 2;
        } else if (atyp === 0x03) {
          if (rxBuf.length < 5) return;
          totalLen = 4 + 1 + rxBuf[4] + 2;
        } else {
          fail(new Error(`Unsupported SOCKS5 ATYP: ${atyp}`));
          return;
        }

        if (rxBuf.length < totalLen) return;
        if (rep !== 0x00) {
          const err = new Error(`SOCKS5 CONNECT failed with reply code ${rep}`);
          err.code = rep === 0x05 ? "ECONNREFUSED" : "ESOCKS5";
          fail(err);
          return;
        }

        const leftover = rxBuf.subarray(totalLen);
        settled = true;
        cleanupListeners();
        socket.pause();
        if (leftover.length > 0) {
          socket.unshift(leftover);
        }
        resolve(socket);
      }
    };

    socket.setTimeout(timeoutMs);
    socket.on("timeout", onTimeout);
    socket.on("error", onError);
    socket.on("close", onClose);
    socket.on("data", onData);
    socket.once("connect", () => {
      socket.write(Buffer.from([0x05, 0x01, 0x00]));
    });
  });
}

function encodeIpv6(addr) {
  const clean = addr.replace(/^\[|\]$/g, "").split("%")[0];
  const parts = clean.split("::");
  const head = parts[0] ? parts[0].split(":") : [];
  const tail = parts.length > 1 && parts[1] ? parts[1].split(":") : [];
  const missing = 8 - (head.length + tail.length);
  const groups = [...head, ...Array(Math.max(0, missing)).fill("0"), ...tail];
  const out = Buffer.alloc(16);
  for (let i = 0; i < 8; i += 1) {
    out.writeUInt16BE(parseInt(groups[i] || "0", 16) || 0, i * 2);
  }
  return out;
}

function validateSshDestination(destination) {
  const trimmed = typeof destination === "string" ? destination.trim() : "";
  if (!trimmed || trimmed.length > 255 || trimmed.startsWith("-") || !SAFE_DESTINATION_RE.test(trimmed)) {
    throw new Error(`Invalid SSH destination: ${String(destination)}`);
  }
  return trimmed;
}

function resolveSshControlPath(destination, baseDir = os.tmpdir()) {
  const safeDest = validateSshDestination(destination);
  const hash = crypto.createHash("sha256").update(safeDest).digest("hex").slice(0, 16);
  const uid = typeof process.getuid === "function" ? String(process.getuid()) : "u";
  const dir = path.join(baseDir, `agy-ssh-${uid}`);
  return path.join(dir, hash);
}

function buildSshDiscoveryArgs({ destination, controlPath = null, platform = process.platform } = {}) {
  const safeDest = validateSshDestination(destination);
  const args = [
    "-o", "BatchMode=yes",
    "-o", "ConnectTimeout=6",
  ];
  if (platform !== "win32") {
    const sockPath = controlPath || resolveSshControlPath(safeDest);
    args.push(
      "-o", "ControlMaster=auto",
      "-o", "ControlPersist=120",
      "-o", `ControlPath=${sockPath}`
    );
  }
  args.push(
    "-o", "ServerAliveInterval=15",
    "-o", "ServerAliveCountMax=4",
    "--",
    safeDest,
    "cat ~/.local/state/agy-account/sync-hub.json"
  );
  return args;
}

function resolveRemoteHubCachePath(destination, stateDir = resolveStateDir()) {
  const safeDest = typeof destination === "string" ? destination.trim() : "";
  if (!safeDest) return null;
  const hash = crypto.createHash("sha256").update(safeDest).digest("hex").slice(0, 16);
  return path.join(stateDir, "remote-hub-cache", `${hash}.json`);
}

function isValidHubInfo(info) {
  return Boolean(
    info &&
    typeof info === "object" &&
    Number(info.port) > 0 &&
    typeof info.token === "string" &&
    info.token.length > 0
  );
}

/** Read ~/.local/state/agy-account/sync-hub.json on a remote host via SSH. */
function discoverRemoteHub({ destination, socksPort: _socksPort, controlPath = null } = {}) {
  const safeDest = validateSshDestination(destination);
  let resolvedControlPath = controlPath;
  if (process.platform !== "win32") {
    resolvedControlPath = controlPath || resolveSshControlPath(safeDest);
    try {
      fs.mkdirSync(path.dirname(resolvedControlPath), { recursive: true, mode: 0o700 });
    } catch {}
  }
  const args = buildSshDiscoveryArgs({ destination: safeDest, controlPath: resolvedControlPath });
  return new Promise((resolve, reject) => {
    execFile(
      "ssh",
      args,
      { timeout: 10_000, maxBuffer: 1024 * 1024 },
      (err, stdout, stderr) => {
        if (err) {
          reject(new Error((stderr || err.message || "Failed to discover remote sync hub").trim()));
          return;
        }
        try {
          const parsed = JSON.parse(String(stdout || "").trim());
          if (!isValidHubInfo(parsed)) {
            reject(new Error("Invalid remote sync-hub.json payload"));
            return;
          }
          resolve({
            port: Number(parsed.port),
            token: parsed.token,
            hostName: parsed.hostName || safeDest,
            proxyPort: parsed.proxyPort || null,
          });
        } catch (parseErr) {
          reject(new Error(`Failed to parse remote sync-hub.json: ${parseErr.message}`));
        }
      }
    );
  });
}

/** Client for a remote host's RemoteSyncHubServer (over SOCKS5 or direct TCP). */
class RemoteSyncClient {
  constructor({
    destination = null,
    hostId = null,
    socksPort = null,
    hubInfo = null,
    discoverFn = null,
    probeFn = null,
    cachePath = undefined,
    probeTimeoutMs = 1500,
  } = {}) {
    this.destination = destination ? String(destination).trim() : null;
    this.hostId = hostId || this.destination || "remote";
    this.socksPort = socksPort ? Number(socksPort) : null;
    this.hubInfo = hubInfo ? { ...hubInfo } : null;
    this.discoverFn = typeof discoverFn === "function" ? discoverFn : discoverRemoteHub;
    this.probeFn = typeof probeFn === "function" ? probeFn : null;
    this.probeTimeoutMs = Number(probeTimeoutMs) > 0 ? Number(probeTimeoutMs) : 1500;
    this.cachePath =
      cachePath === undefined
        ? this.destination
          ? resolveRemoteHubCachePath(this.destination)
          : null
        : cachePath || null;

    this.listeners = new Set();
    this.stopped = false;
    this.started = false;
    this.sseReq = null;
    this.sseRes = null;
    this.lastRev = null;
    this.reconnectTimer = null;
    this.backoffMs = 500;
    this.rpcAgent = null;
    this.rpcAgentPort = null;
    this.rpcAgentSocksPort = null;
    this.sseAgent = null;
    this.rejectAgent = null;
    this.discoverPromise = null;
  }

  loadCachedHubInfo() {
    if (!this.cachePath) return null;
    const parsed = readJsonObjectSafe(this.cachePath);
    if (!isValidHubInfo(parsed)) return null;
    return {
      port: Number(parsed.port),
      token: parsed.token,
      hostName: parsed.hostName || this.destination || "remote",
      proxyPort: parsed.proxyPort || null,
    };
  }

  saveCachedHubInfo(info) {
    if (!this.cachePath || !isValidHubInfo(info)) return;
    try {
      writeJsonAtomic(
        this.cachePath,
        {
          port: Number(info.port),
          token: info.token,
          hostName: info.hostName || this.destination || "remote",
          proxyPort: info.proxyPort || null,
          updatedAt: Date.now(),
        },
        0o600
      );
    } catch {}
  }

  async probeHubInfo(candidate) {
    if (!isValidHubInfo(candidate)) return false;
    if (this.probeFn) {
      return Boolean(await this.probeFn(candidate, this.probeTimeoutMs));
    }
    if (this.destination && !this.socksPort) {
      return false;
    }
    await this.performHttpJson(candidate, "GET", "/sync/state", null, this.probeTimeoutMs);
    return true;
  }

  async ensureHubInfo(forceRediscover = false) {
    if (!forceRediscover && isValidHubInfo(this.hubInfo)) {
      return this.hubInfo;
    }
    if (!this.destination) {
      if (isValidHubInfo(this.hubInfo)) {
        return this.hubInfo;
      }
      throw new Error("Remote destination or hubInfo is required");
    }
    // Single-flight deduplication prevents concurrent RPCs/reconnects from spawning duplicate probes or SSH processes.
    if (this.discoverPromise) {
      return this.discoverPromise;
    }
    const task = (async () => {
      const candidate = isValidHubInfo(this.hubInfo) ? this.hubInfo : this.loadCachedHubInfo();
      if (isValidHubInfo(candidate) && (this.probeFn || this.socksPort)) {
        try {
          const ok = await this.probeHubInfo(candidate);
          if (ok) {
            this.hubInfo = candidate;
            this.saveCachedHubInfo(candidate);
            return candidate;
          }
        } catch {
          // Probe failed (401, timeout, or connection error); fall back to SSH discovery.
        }
      }
      const info = await this.discoverFn({ destination: this.destination, socksPort: this.socksPort });
      this.hubInfo = info;
      this.saveCachedHubInfo(info);
      return info;
    })();
    this.discoverPromise = task;
    try {
      return await task;
    } finally {
      if (this.discoverPromise === task) {
        this.discoverPromise = null;
      }
    }
  }

  buildConnectionOption(port, timeoutMs = 5000, { keepAlive = false } = {}) {
    if (!this.socksPort) {
      if (this.destination) {
        if (!this.rejectAgent) {
          const dest = this.destination;
          const rejectAgent = new http.Agent({ keepAlive: false });
          rejectAgent.createConnection = (_opts, cb) => {
            cb(new Error(`Remote SSH SOCKS5 tunnel not ready for ${dest}`));
          };
          this.rejectAgent = rejectAgent;
        }
        return { agent: this.rejectAgent };
      }
      return { agent: false };
    }
    const socksPort = this.socksPort;
    if (keepAlive) {
      if (this.rpcAgent && this.rpcAgentPort === port && this.rpcAgentSocksPort === socksPort) {
        return { agent: this.rpcAgent };
      }
      if (this.rpcAgent) {
        try {
          this.rpcAgent.destroy();
        } catch {}
      }
      const poolAgent = new http.Agent({ keepAlive: true, keepAliveMsecs: 10_000, maxSockets: 4 });
      poolAgent.createConnection = (_opts, cb) => {
        socks5Connect({
          socksHost: "127.0.0.1",
          socksPort,
          targetHost: "127.0.0.1",
          targetPort: port,
          timeoutMs,
        }).then(
          (sock) => {
            sock.setKeepAlive?.(true, 15_000);
            sock.setNoDelay?.(true);
            cb(null, sock);
            sock.resume();
          },
          (err) => cb(err)
        );
      };
      this.rpcAgent = poolAgent;
      this.rpcAgentPort = port;
      this.rpcAgentSocksPort = socksPort;
      return { agent: poolAgent };
    }
    const socksAgent = new http.Agent({ keepAlive: false });
    socksAgent.createConnection = (_opts, cb) => {
      socks5Connect({
        socksHost: "127.0.0.1",
        socksPort,
        targetHost: "127.0.0.1",
        targetPort: port,
        timeoutMs,
      }).then(
        (sock) => {
          sock.setKeepAlive?.(true, 15_000);
          sock.setNoDelay?.(true);
          cb(null, sock);
          sock.resume();
        },
        (err) => cb(err)
      );
    };
    return { agent: socksAgent };
  }

  async requestJson(method, reqPath, body = null, { retryOnAuth = true, timeoutMs = 15_000 } = {}) {
    const hub = await this.ensureHubInfo(false);
    try {
      return await this.performHttpJson(hub, method, reqPath, body, timeoutMs);
    } catch (err) {
      const msg = String(err?.message || err || "");
      const shouldRetry =
        retryOnAuth &&
        this.destination &&
        (err?.statusCode === 401 ||
          err?.code === "ECONNREFUSED" ||
          err?.code === "ECONNRESET" ||
          err?.code === "ETIMEDOUT" ||
          err?.code === "ESOCKS5" ||
          /SOCKS5|ECONNREFUSED|ECONNRESET|ETIMEDOUT|socket/i.test(msg));
      if (!shouldRetry) throw err;
      const freshHub = await this.ensureHubInfo(true);
      return this.performHttpJson(freshHub, method, reqPath, body, timeoutMs);
    }
  }

  performHttpJson(hub, method, reqPath, body, timeoutMs) {
    return new Promise((resolve, reject) => {
      const hasBody = body !== null && body !== undefined && method !== "GET" && method !== "HEAD";
      const payloadBuf = hasBody ? Buffer.from(JSON.stringify(body), "utf8") : null;
      const headers = {
        Authorization: `Bearer ${hub.token}`,
        Accept: "application/json",
      };
      if (payloadBuf) {
        headers["Content-Type"] = "application/json; charset=utf-8";
        headers["Content-Length"] = String(payloadBuf.length);
      }

      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: hub.port,
          path: reqPath,
          method,
          headers,
          ...this.buildConnectionOption(hub.port, Math.min(timeoutMs, 5000), { keepAlive: true }),
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const raw = Buffer.concat(chunks).toString("utf8");
            let parsed = null;
            try {
              parsed = raw ? JSON.parse(raw) : {};
            } catch {
              parsed = { raw };
            }
            if ((res.statusCode || 0) >= 400) {
              const err = new Error(parsed?.error || `HTTP ${res.statusCode}`);
              err.statusCode = res.statusCode;
              reject(err);
              return;
            }
            resolve(parsed);
          });
          res.on("error", reject);
        }
      );

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Sync request timed out (${method} ${reqPath})`));
      });
      req.on("error", reject);
      if (payloadBuf) req.write(payloadBuf);
      req.end();
    });
  }

  performHttpBuffer(hub, method, reqPath, timeoutMs) {
    return new Promise((resolve, reject) => {
      const req = http.request(
        {
          hostname: "127.0.0.1",
          port: hub.port,
          path: reqPath,
          method,
          headers: {
            Authorization: `Bearer ${hub.token}`,
            Accept: "*/*",
          },
          ...this.buildConnectionOption(hub.port, Math.min(timeoutMs, 5000), { keepAlive: true }),
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () => {
            const buf = Buffer.concat(chunks);
            if ((res.statusCode || 0) >= 400) {
              let message = `HTTP ${res.statusCode}`;
              try {
                const parsed = JSON.parse(buf.toString("utf8"));
                if (parsed?.error) message = parsed.error;
              } catch {}
              const err = new Error(message);
              err.statusCode = res.statusCode;
              reject(err);
              return;
            }
            resolve(buf);
          });
          res.on("error", reject);
        }
      );

      req.setTimeout(timeoutMs, () => {
        req.destroy(new Error(`Sync buffer request timed out (${method} ${reqPath})`));
      });
      req.on("error", reject);
      req.end();
    });
  }

  async fetchPatchManifest({ timeoutMs = 15_000 } = {}) {
    return this.requestJson("GET", "/sync/patch/manifest", null, { retryOnAuth: true, timeoutMs });
  }

  async fetchPatchFile(name, { timeoutMs = 30_000 } = {}) {
    if (!isValidSyncPatchFilename(name)) {
      throw new Error(`Invalid patch filename: ${name}`);
    }
    const reqPath = `/sync/patch/file/${encodeURIComponent(name)}`;
    const hub = await this.ensureHubInfo(false);
    try {
      return await this.performHttpBuffer(hub, "GET", reqPath, timeoutMs);
    } catch (err) {
      const msg = String(err?.message || err || "");
      const shouldRetry =
        this.destination &&
        (err?.statusCode === 401 ||
          err?.code === "ECONNREFUSED" ||
          err?.code === "ECONNRESET" ||
          err?.code === "ETIMEDOUT" ||
          err?.code === "ESOCKS5" ||
          /SOCKS5|ECONNREFUSED|ECONNRESET|ETIMEDOUT|socket/i.test(msg));
      if (!shouldRetry) throw err;
      const freshHub = await this.ensureHubInfo(true);
      return this.performHttpBuffer(freshHub, "GET", reqPath, timeoutMs);
    }
  }

  emitEvent(eventName, data) {
    const evt = { type: eventName, event: eventName, data };
    for (const cb of [...this.listeners]) {
      try {
        cb(evt);
      } catch {}
    }
  }

  scheduleReconnect(forceRediscover = true) {
    if (this.stopped) return;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    const baseDelay = this.backoffMs;
    const jitter = Math.round(baseDelay * (0.85 + Math.random() * 0.3));
    this.backoffMs = Math.min(MAX_RECONNECT_BACKOFF_MS, this.backoffMs * 2);
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectSse(forceRediscover);
    }, jitter);
    this.reconnectTimer.unref?.();
  }

  async connectSse(forceRediscover = false) {
    if (this.stopped) return;
    const gen = (this.sseGen = (this.sseGen || 0) + 1);
    if (this.sseRes) {
      try { this.sseRes.destroy(); } catch {}
      this.sseRes = null;
    }
    if (this.sseReq) {
      try { this.sseReq.destroy(); } catch {}
      this.sseReq = null;
    }
    if (this.sseAgent) {
      try { this.sseAgent.destroy(); } catch {}
      this.sseAgent = null;
    }
    let hub;
    try {
      hub = await this.ensureHubInfo(forceRediscover);
    } catch {
      if (this.sseGen === gen) this.scheduleReconnect(true);
      return;
    }
    if (this.stopped || this.sseGen !== gen) return;

    const connOpts = this.buildConnectionOption(hub.port, 5000);
    if (connOpts.agent) this.sseAgent = connOpts.agent;
    let settled = false;
    const failOnce = () => {
      if (settled || this.sseGen !== gen) return;
      settled = true;
      if (this.sseRes) {
        try { this.sseRes.destroy(); } catch {}
        this.sseRes = null;
      }
      if (this.sseReq) {
        try { this.sseReq.destroy(); } catch {}
        this.sseReq = null;
      }
      if (connOpts.agent) {
        try { connOpts.agent.destroy(); } catch {}
        if (this.sseAgent === connOpts.agent) this.sseAgent = null;
      }
      if (!this.stopped) {
        this.scheduleReconnect(true);
      }
    };

    const headers = {
      Authorization: `Bearer ${hub.token}`,
      Accept: "text/event-stream",
    };
    let reqPath = "/sync/events";
    if (Number.isInteger(this.lastRev) && this.lastRev >= 0) {
      headers["Last-Event-ID"] = String(this.lastRev);
      reqPath = `/sync/events?sinceRev=${encodeURIComponent(String(this.lastRev))}`;
    }

    const req = http.request(
      {
        hostname: "127.0.0.1",
        port: hub.port,
        path: reqPath,
        method: "GET",
        headers,
        ...connOpts,
      },
      (res) => {
        if ((res.statusCode || 0) >= 400) {
          res.resume();
          failOnce();
          return;
        }

        if (this.stopped || this.sseGen !== gen) {
          res.destroy();
          return;
        }
        this.sseRes = res;

        let buffer = "";
        let eventName = "message";
        let eventId = null;
        let dataLines = [];

        const flushFrame = () => {
          if (dataLines.length === 0) {
            eventName = "message";
            eventId = null;
            return;
          }
          // Reset backoff only after a valid SSE frame arrives so immediate post-header drops still back off.
          this.backoffMs = 500;
          const rawData = dataLines.join("\n");
          let parsed = rawData;
          try {
            parsed = JSON.parse(rawData);
          } catch {}
          const parsedId = parseSinceRev(eventId);
          const payloadRev =
            parsed && typeof parsed === "object" && Number.isInteger(parsed.rev) && parsed.rev >= 0
              ? parsed.rev
              : null;
          const frameRev = parsedId !== null ? parsedId : payloadRev;
          if (frameRev !== null) {
            if (eventName === "hello") {
              if (this.lastRev === null) this.lastRev = frameRev;
            } else if (this.lastRev === null || frameRev > this.lastRev) {
              this.lastRev = frameRev;
            }
          }
          this.emitEvent(eventName, parsed);
          eventName = "message";
          eventId = null;
          dataLines = [];
        };

        res.setEncoding("utf8");
        res.on("data", (chunk) => {
          buffer += chunk;
          if (buffer.length > MAX_BODY_BYTES) {
            failOnce();
            return;
          }
          let start = 0;
          let idx;
          while ((idx = buffer.indexOf("\n", start)) !== -1) {
            let end = idx;
            if (end > start && buffer.charCodeAt(end - 1) === 13) {
              end -= 1;
            }
            const line = buffer.slice(start, end);
            start = idx + 1;

            if (line === "") {
              flushFrame();
              continue;
            }
            if (line.charCodeAt(0) === 58) {
              this.backoffMs = 500;
              continue;
            }
            const colonIdx = line.indexOf(":");
            const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
            let value = colonIdx === -1 ? "" : line.slice(colonIdx + 1);
            if (value.startsWith(" ")) value = value.slice(1);

            if (field === "event") {
              eventName = value || "message";
            } else if (field === "id") {
              eventId = value;
            } else if (field === "data") {
              dataLines.push(value);
            }
          }
          if (start > 0) {
            buffer = start >= buffer.length ? "" : buffer.slice(start);
          }
        });

        res.on("end", failOnce);
        res.on("close", failOnce);
        res.on("error", failOnce);
      }
    );

    this.sseReq = req;
    req.setTimeout(90_000, () => {
      req.destroy(new Error("SSE idle timeout"));
    });
    req.on("error", failOnce);
    req.on("close", () => {
      if (!this.sseRes) failOnce();
    });
    req.end();
  }

  async start() {
    this.stopped = false;
    this.started = true;
    this.backoffMs = 500;
    await this.ensureHubInfo(false);
    if (!this.stopped) {
      void this.connectSse(false);
    }
    return this;
  }

  stop() {
    this.stopped = true;
    this.started = false;
    this.sseGen = (this.sseGen || 0) + 1;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.sseRes) {
      try {
        this.sseRes.destroy();
      } catch {}
      this.sseRes = null;
    }
    if (this.sseReq) {
      try {
        this.sseReq.destroy();
      } catch {}
      this.sseReq = null;
    }
    if (this.sseAgent) {
      try {
        this.sseAgent.destroy();
      } catch {}
      this.sseAgent = null;
    }
    if (this.rpcAgent) {
      try {
        this.rpcAgent.destroy();
      } catch {}
      this.rpcAgent = null;
      this.rpcAgentPort = null;
      this.rpcAgentSocksPort = null;
    }
    if (this.rejectAgent) {
      try {
        this.rejectAgent.destroy();
      } catch {}
      this.rejectAgent = null;
    }
  }

  getState() {
    return this.requestJson("GET", "/sync/state");
  }

  pushStorage(changes, clientId = null) {
    return this.requestJson("POST", "/sync/storage", { changes, clientId });
  }

  updateDraft(draft) {
    return this.requestJson("POST", "/sync/draft", draft);
  }

  publishConversationDelta(payload) {
    return this.requestJson("POST", "/sync/conversation-delta", payload);
  }

  getDebugErrors({ limit = 50, conversationId = "" } = {}) {
    const params = new URLSearchParams();
    if (Number.isFinite(Number(limit)) && Number(limit) > 0) {
      params.set("limit", String(Math.floor(Number(limit))));
    }
    if (conversationId) {
      params.set("conversationId", String(conversationId));
    }
    const qs = params.toString();
    return this.requestJson("GET", qs ? `/sync/debug-errors?${qs}` : "/sync/debug-errors", null, {
      timeoutMs: 4500,
      retryOnAuth: false,
    });
  }

  clearDebugErrors() {
    return this.requestJson("POST", "/sync/debug-errors/clear", {}, {
      timeoutMs: 4500,
      retryOnAuth: false,
    });
  }

  getAccountBundle() {
    return this.requestJson("GET", "/account/bundle");
  }

  pushAccountBundle(bundle) {
    return this.requestJson("POST", "/account/bundle", bundle);
  }

  callAccount(method, reqPath, body = null, opts = undefined) {
    return this.requestJson(method, reqPath, body, opts);
  }

  onEvent(cb) {
    if (typeof cb !== "function") return () => {};
    this.listeners.add(cb);
    return () => {
      this.listeners.delete(cb);
    };
  }
}

module.exports = {
  SYNC_STORAGE_PREFIXES,
  SYNC_STORAGE_EXACT_KEYS,
  SYNCABLE_PATCH_FILES,
  DEBUG_ERROR_MAX_ENTRIES,
  PENDING_VARIANT_MAX_AGE_MS,
  isSyncedStorageKey,
  mergeThreadVariantMaps,
  filterIncomingPendingVariant,
  sanitizeIncomingPersonaMod,
  isValidSyncPatchFilename,
  resolveDefaultPatchDir,
  buildPatchManifest,
  readSyncPatchFile,
  syncPatchDirFromRemote,
  mergeDebugErrors,
  resolveAppStoragePath,
  resolveStateDir,
  RemoteSyncHubServer,
  socks5Connect,
  discoverRemoteHub,
  buildSshDiscoveryArgs,
  resolveSshControlPath,
  resolveRemoteHubCachePath,
  DEFAULT_DARKMATTER_DAEMON_PORT,
  DARKMATTER_SYNC_CAPABILITIES,
  QR_CODE_TTL_MS,
  QR_REDEEM_MAX_BODY_BYTES,
  QR_REDEEM_MAX_FAILURES,
  QR_REDEEM_LOCKOUT_MS,
  DAEMON_META_MAX_LEN,
  SYNC_WORDLIST,
  isAllowedHostHeader,
  normalizeOriginHeader,
  normalizeSyncPhrase,
  isDarkmatterRoute,
  probeLocalDarkmatterDaemon,
  RemoteSyncClient,
  deepEqual,
};
