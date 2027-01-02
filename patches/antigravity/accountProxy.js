"use strict";

const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const https = require("https");
const os = require("os");
const path = require("path");
const { execFile, spawn, spawnSync } = require("child_process");
const { URL } = require("url");
const { StringDecoder } = require("string_decoder");
const zlib = require("zlib");
const personaModPath = require.resolve("./personaMod.js");
const toolCompatPath = path.join(path.dirname(personaModPath), "toolCompat.js");
const chatgptCosPath = path.join(path.dirname(personaModPath), "chatgptCos.js");
const cosBridgePath = path.join(path.dirname(personaModPath), "cosBridge.js");
const systemPromptPreamblePath = path.join(path.dirname(personaModPath), "systemPromptPreamble.js");
const orchestratorPolicerPath = path.join(path.dirname(personaModPath), "orchestratorPolicer.js");
const modelFallback = require("./modelFallback.js");
const voiceAgent = require("./voiceAgentMain.js");
const freebuffProvider = require("./freebuffProvider.js");
const realBrowserAuth = require("./realBrowserAuth.js");
let loadedPersonaMod = null;
let loadedChatgptCos = null;
let loadedCosBridge = null;
let loadedToolCompat = null;
let loadedSystemPromptPreamble = null;
let loadedOrchestratorPolicer = null;
let loadedMtimeKey = "";
let lastStatCheckMs = 0;
let personaModGeneration = 0;
let lastHotReloadError = null;

function readFileStatSig(filePath) {
  try {
    const st = fs.statSync(filePath);
    return `${st.ino || 0}:${st.mtimeMs}:${st.size}`;
  } catch {
    return "missing";
  }
}

function readPersonaModMtimeKey() {
  const pmKey = readFileStatSig(personaModPath);
  const tcKey = readFileStatSig(toolCompatPath);
  const cgKey = readFileStatSig(chatgptCosPath);
  const cbKey = readFileStatSig(cosBridgePath);
  const spKey = readFileStatSig(systemPromptPreamblePath);
  const opKey = readFileStatSig(orchestratorPolicerPath);
  return `${pmKey}:${tcKey}:${cgKey}:${cbKey}:${spKey}:${opKey}`;
}

function tryReloadCompanionModule(modPath, prevMod, label) {
  const prevCache = require.cache[modPath];
  delete require.cache[modPath];
  try {
    const fresh = require(modPath);
    return { mod: fresh, ok: true, error: null };
  } catch (err) {
    if (prevCache) {
      require.cache[modPath] = prevCache;
    }
    try {
      console.error(`[accountProxy] failed to reload ${label}; keeping previous module:`, err?.message || err);
    } catch {}
    return { mod: prevMod, ok: false, error: err };
  }
}

function reloadPersonaModIfChanged(force = false) {
  const now = Date.now();
  if (!force && loadedPersonaMod && now - lastStatCheckMs < 500) {
    return loadedPersonaMod;
  }
  lastStatCheckMs = now;
  try {
    const key = readPersonaModMtimeKey();
    if (!force && loadedPersonaMod && key === loadedMtimeKey) {
      return loadedPersonaMod;
    }
    const pmPrevCache = require.cache[personaModPath];
    const spPrevCache = require.cache[systemPromptPreamblePath];
    const opPrevCache = require.cache[orchestratorPolicerPath];
    const tcPrevCache = require.cache[toolCompatPath];
    const cgPrevCache = require.cache[chatgptCosPath];
    const cbPrevCache = require.cache[cosBridgePath];

    const spRes = tryReloadCompanionModule(systemPromptPreamblePath, loadedSystemPromptPreamble, "systemPromptPreamble.js");
    const opRes = tryReloadCompanionModule(orchestratorPolicerPath, loadedOrchestratorPolicer, "orchestratorPolicer.js");
    const tcRes = tryReloadCompanionModule(toolCompatPath, loadedToolCompat, "toolCompat.js");
    const cgRes = tryReloadCompanionModule(chatgptCosPath, loadedChatgptCos, "chatgptCos.js");
    const cbRes = tryReloadCompanionModule(cosBridgePath, loadedCosBridge, "cosBridge.js");

    delete require.cache[personaModPath];
    let fresh;
    try {
      fresh = require(personaModPath);
    } catch (pmErr) {
      if (pmPrevCache) require.cache[personaModPath] = pmPrevCache;
      if (spPrevCache) require.cache[systemPromptPreamblePath] = spPrevCache;
      if (opPrevCache) require.cache[orchestratorPolicerPath] = opPrevCache;
      if (tcPrevCache) require.cache[toolCompatPath] = tcPrevCache;
      if (cgPrevCache) require.cache[chatgptCosPath] = cgPrevCache;
      if (cbPrevCache) require.cache[cosBridgePath] = cbPrevCache;
      lastHotReloadError = pmErr;
      if (!loadedPersonaMod) throw pmErr;
      try {
        console.error("[accountProxy] failed to reload personaMod.js; keeping previous module:", pmErr?.message || pmErr);
      } catch {}
      return loadedPersonaMod;
    }

    loadedPersonaMod = fresh;
    loadedSystemPromptPreamble = spRes.mod;
    loadedOrchestratorPolicer = opRes.mod;
    loadedToolCompat = tcRes.mod;
    loadedChatgptCos = cgRes.mod;
    loadedCosBridge = cbRes.mod;
    const allOk = spRes.ok && opRes.ok && tcRes.ok && cgRes.ok && cbRes.ok;
    if (allOk) {
      loadedMtimeKey = key;
      lastHotReloadError = null;
    } else {
      lastHotReloadError = spRes.error || opRes.error || tcRes.error || cgRes.error || cbRes.error || null;
    }
    personaModGeneration += 1;
  } catch (err) {
    lastHotReloadError = err;
    if (!loadedPersonaMod) throw err;
  }
  return loadedPersonaMod;
}

reloadPersonaModIfChanged(true);

const systemPromptPreamble = new Proxy(
  {},
  {
    get(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedSystemPromptPreamble ? loadedSystemPromptPreamble[prop] : undefined;
    },
    has(_t, prop) {
      reloadPersonaModIfChanged();
      return Boolean(loadedSystemPromptPreamble && prop in loadedSystemPromptPreamble);
    },
    ownKeys() {
      reloadPersonaModIfChanged();
      return loadedSystemPromptPreamble ? Reflect.ownKeys(loadedSystemPromptPreamble) : [];
    },
    getOwnPropertyDescriptor(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedSystemPromptPreamble ? Object.getOwnPropertyDescriptor(loadedSystemPromptPreamble, prop) : undefined;
    },
  }
);

const toolCompat = new Proxy(
  {},
  {
    get(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedToolCompat ? loadedToolCompat[prop] : undefined;
    },
    has(_t, prop) {
      reloadPersonaModIfChanged();
      return Boolean(loadedToolCompat && prop in loadedToolCompat);
    },
    ownKeys() {
      reloadPersonaModIfChanged();
      return loadedToolCompat ? Reflect.ownKeys(loadedToolCompat) : [];
    },
    getOwnPropertyDescriptor(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedToolCompat ? Object.getOwnPropertyDescriptor(loadedToolCompat, prop) : undefined;
    },
  }
);

const chatgptCos = new Proxy(
  {},
  {
    get(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedChatgptCos ? loadedChatgptCos[prop] : undefined;
    },
    has(_t, prop) {
      reloadPersonaModIfChanged();
      return Boolean(loadedChatgptCos && prop in loadedChatgptCos);
    },
    ownKeys() {
      reloadPersonaModIfChanged();
      return loadedChatgptCos ? Reflect.ownKeys(loadedChatgptCos) : [];
    },
    getOwnPropertyDescriptor(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedChatgptCos ? Object.getOwnPropertyDescriptor(loadedChatgptCos, prop) : undefined;
    },
  }
);

const cosBridge = new Proxy(
  {},
  {
    get(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedCosBridge ? loadedCosBridge[prop] : undefined;
    },
    has(_t, prop) {
      reloadPersonaModIfChanged();
      return Boolean(loadedCosBridge && prop in loadedCosBridge);
    },
    ownKeys() {
      reloadPersonaModIfChanged();
      return loadedCosBridge ? Reflect.ownKeys(loadedCosBridge) : [];
    },
    getOwnPropertyDescriptor(_t, prop) {
      reloadPersonaModIfChanged();
      return loadedCosBridge ? Object.getOwnPropertyDescriptor(loadedCosBridge, prop) : undefined;
    },
  }
);

const personaMod = new Proxy(
  {},
  {
    get(_t, prop) {
      return reloadPersonaModIfChanged()[prop];
    },
    has(_t, prop) {
      return prop in reloadPersonaModIfChanged();
    },
    ownKeys() {
      return Reflect.ownKeys(reloadPersonaModIfChanged());
    },
    getOwnPropertyDescriptor(_t, prop) {
      return Object.getOwnPropertyDescriptor(reloadPersonaModIfChanged(), prop);
    },
  }
);

const DEFAULT_CLOUD_CODE_UPSTREAM = "https://daily-cloudcode-pa.googleapis.com";
const DEFAULT_API_SERVER_UPSTREAM = "https://generativelanguage.googleapis.com";
const DEFAULT_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
const DEFAULT_ANTIGRAVITY_USER_AGENT = "antigravity/hub/2.42.0 (aidev_client; os_type=linux; arch=amd64)";
// Outside Linux's default ephemeral range (32768-60999) so persistent SSH language_server
// processes keep a stable --cloud_code_endpoint across daemon restarts.
const DEFAULT_DAEMON_PROXY_PORT = 29413;
const PROFILE_NAME_RE = /^[A-Za-z0-9._-]+$/;
const HOLYWISP_BIN =
  process.platform === "win32"
    ? process.env.HOLYWISP_BIN ||
      path.join(process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local"), "agentic-patches", "bin", "holywisp.exe")
    : process.env.HOLYWISP_BIN ||
      (() => {
        const homeBin = path.join(os.homedir(), ".local", "bin", "holywisp");
        if (fs.existsSync(homeBin)) return homeBin;
        const legacyBin = "/home/dev/.local/bin/holywisp";
        if (fs.existsSync(legacyBin)) return legacyBin;
        return homeBin;
      })();
const HOLYWISP_SSH_CONFIG_PATH =
  process.platform === "win32"
    ? process.env.HOLYWISP_SSH_CONFIG_PATH ||
      path.join(os.homedir(), ".ssh", "config.d", "20-holywisp-envs.conf")
    : process.env.HOLYWISP_SSH_CONFIG_PATH ||
      path.join(os.homedir(), ".ssh", "config.d", "20-holywisp-envs.conf");
const HOLYWISP_SLUG_RE = /^[a-zA-Z0-9._-]+$/;
const HOLYWISP_ENVS_CACHE_TTL_MS = 5_000;
const PROVIDERS_STATE_CACHE_TTL_MS = 2_000;
const PERSONA_STATE_CACHE_TTL_MS = 1_500;

function computeWeakEtag(prefix, revKey, buf) {
  const hash = crypto.createHash("sha1").update(buf).digest("hex").slice(0, 10);
  return `W/"${prefix}-${revKey}-${buf.length}-${hash}"`;
}

function matchesIfNoneMatch(req, etag) {
  if (!req || !req.headers || !etag) return false;
  const raw = req.headers["if-none-match"] || req.headers["If-None-Match"];
  if (!raw || typeof raw !== "string") return false;
  const trimmed = raw.trim();
  if (trimmed === "*") return true;
  const norm = (s) => s.trim().replace(/^W\//i, "");
  const target = norm(etag);
  return trimmed.split(",").some((part) => norm(part) === target);
}

function isValidHolywispSlug(value) {
  return (
    typeof value === "string" &&
    value.length > 0 &&
    value.length <= 128 &&
    value !== "." &&
    value !== ".." &&
    HOLYWISP_SLUG_RE.test(value)
  );
}

function parseHolywispJsonOutput(stdout) {
  const trimmed = String(stdout || "").trim();
  if (!trimmed) return [];
  const parsed = JSON.parse(trimmed);
  return Array.isArray(parsed) ? parsed : [];
}

function normalizeHolywispEnvList(envs) {
  if (!Array.isArray(envs)) return [];
  return envs
    .filter((env) => env && typeof env === "object" && isValidHolywispSlug(env.id))
    .map((env) => {
      const id = env.id;
      const sshHost = `hw-env-${id}`;
      const intUrl =
        typeof env.int_url === "string" && env.int_url.trim()
          ? env.int_url.trim()
          : typeof env.intUrl === "string" && env.intUrl.trim()
            ? env.intUrl.trim()
            : `https://${id}.env.int.eli.gift/`;
      const vibeosUrl =
        typeof env.vibeos_url === "string" && env.vibeos_url.trim()
          ? env.vibeos_url.trim()
          : typeof env.vibeosUrl === "string" && env.vibeosUrl.trim()
            ? env.vibeosUrl.trim()
            : `https://vibeos.fracit.al/env/${id}`;
      return {
        ...env,
        id,
        sshHost,
        int_url: intUrl,
        vibeos_url: vibeosUrl,
      };
    });
}

function formatHolywispSshConfig(envs) {
  const lines = [
    "# Managed by Antigravity Dev Environments UI (holywisp env).",
    "# Regenerated automatically on env up, destroy, or SSH sync.",
    "",
  ];
  const validEnvs = normalizeHolywispEnvList(envs);
  if (validEnvs.length === 0) {
    lines.push("# No active holywisp environments.");
    lines.push("");
    return lines.join("\n");
  }
  for (const env of validEnvs) {
    const rawHost = String(env.private_ip || env.privateIp || "127.0.0.1").trim();
    const hostName = /^[a-zA-Z0-9.:_-]+$/.test(rawHost) ? rawHost : "127.0.0.1";
    const portNum = Number(env.ssh_port ?? env.sshPort);
    const port = Number.isInteger(portNum) && portNum >= 1 && portNum <= 65535 ? portNum : 22;
    const rawUser = String(env.owner || "dev").trim();
    const user = isValidHolywispSlug(rawUser) ? rawUser : "dev";
    lines.push(`Host hw-env-${env.id}`);
    lines.push(`    HostName ${hostName}`);
    lines.push(`    Port ${port}`);
    lines.push(`    User ${user}`);
    lines.push("    IdentityFile ~/.ssh/id_ed25519_infra");
    lines.push("    IdentitiesOnly yes");
    lines.push("    StrictHostKeyChecking accept-new");
    lines.push("    ServerAliveInterval 30");
    lines.push("");
  }
  return lines.join("\n");
}

async function syncHolywispSshConfig(envs, sshConfigPath = HOLYWISP_SSH_CONFIG_PATH) {
  const targetPath = path.resolve(sshConfigPath || HOLYWISP_SSH_CONFIG_PATH);
  const validEnvs = normalizeHolywispEnvList(envs);
  const content = formatHolywispSshConfig(validEnvs);
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 });
  const tmpPath = `${targetPath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  await fs.promises.writeFile(tmpPath, content, { encoding: "utf8", mode: 0o600 });
  await fs.promises.chmod(tmpPath, 0o600);
  await fs.promises.rename(tmpPath, targetPath);
  await fs.promises.chmod(targetPath, 0o600);
  return {
    sshConfigPath: targetPath,
    entryCount: validEnvs.length,
  };
}
const QUOTA_CACHE_TTL_MS = 60_000;
const PLAN_CACHE_TTL_MS = 15 * 60_000;
const AVAILABLE_MODELS_CACHE_TTL_MS = 60_000;
const TOKEN_REFRESH_SKEW_MS = 120_000;
const DEFAULT_COOLDOWN_MS = 60_000;
const MAX_INSPECT_BYTES = 16 * 1024;

const RATE_LIMIT_TEXT_RE = /RESOURCE_EXHAUSTED|MODEL_QUOTA_EXCEEDED|MODEL_RATE_LIMITED|QUOTA_EXCEEDED|RATE_LIMIT_EXCEEDED/i;
const THIRD_PARTY_LIMIT_RE = /third[- ]party usage limit|switch to gemini models/i;
const THIRD_PARTY_MODEL_RE = /^(?:models\/)?(?:claude|gpt|o1|o3|o4)/i;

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

const STICKER_NUMERIC_RE = /^(\d+)(?:\.gif)?$/i;
const STICKER_SAFE_FILE_RE = /^file_\d+\.gif$/i;
const STICKER_MANIFEST_SAFE_GIF_RE = /^[A-Za-z0-9._-]+\.gif$/i;
let cachedStickerManifest = null;
let cachedStickerManifestKey = "";
let cachedStickerManifestRaw = "";

const STICKER_RELEASE_BASE_URL = "https://github.com/Fracital/agentic-patches/releases/download/stickers-v1";
const stickerInflightDownloads = new Map();

function getDefaultStickerDirs() {
  return [
    path.join(getPatchDir(), "stickers"),
    path.join(getHome(), ".local", "share", "agentic-patches", "stickers"),
    path.join(getHome(), "NekoWaifu-gif"),
  ];
}

function getDefaultStickerManifestPaths() {
  return [
    path.join(getHome(), "NekoWaifu-gif", "stickers.json"),
    path.join(getPatchDir(), "stickers", "stickers.json"),
    path.join(getHome(), ".local", "share", "agentic-patches", "stickers", "stickers.json"),
    path.join(getHome(), ".local", "share", "agentic-patches-repo", "stickers", "manifest.json"),
    path.resolve(__dirname, "..", "..", "stickers", "manifest.json"),
  ];
}

function loadCachedStickerManifest(overridePath = null) {
  const candidates =
    typeof overridePath === "string" && overridePath.trim()
      ? [path.resolve(overridePath.trim())]
      : getDefaultStickerManifestPaths();
  for (const manifestPath of candidates) {
    let st;
    try {
      st = fs.statSync(manifestPath);
      if (!st.isFile()) continue;
    } catch {
      continue;
    }
    const cacheKey = `${manifestPath}:${st.mtimeMs}:${st.size}`;
    if (cachedStickerManifest && cachedStickerManifestKey === cacheKey) {
      return { manifest: cachedStickerManifest, raw: cachedStickerManifestRaw, path: manifestPath };
    }
    try {
      const rawText = fs.readFileSync(manifestPath, "utf8");
      const parsed = JSON.parse(rawText);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      // Support both legacy flat map ({ "0": { gif, emoji } }) and bundled manifest ({ version: 1, stickers: { ... } }).
      const normalized =
        parsed.stickers && typeof parsed.stickers === "object" && !Array.isArray(parsed.stickers)
          ? parsed.stickers
          : parsed;
      const serialized = JSON.stringify(normalized);
      cachedStickerManifest = normalized;
      cachedStickerManifestKey = cacheKey;
      cachedStickerManifestRaw = serialized;
      return { manifest: normalized, raw: serialized, path: manifestPath };
    } catch {
      continue;
    }
  }
  return null;
}

async function fetchAndCacheStickerGif(gifFile, urlHint = "", cacheDir = path.join(getPatchDir(), "stickers")) {
  if (typeof gifFile !== "string" || !STICKER_MANIFEST_SAFE_GIF_RE.test(gifFile)) return null;
  if (gifFile.includes("..") || gifFile.includes("/") || gifFile.includes("\\") || gifFile.includes("\0")) {
    return null;
  }
  const existing = stickerInflightDownloads.get(gifFile);
  if (existing) return existing;

  const task = (async () => {
    const targetUrl =
      typeof urlHint === "string" && /^https:\/\/github\.com\/Fracital\/agentic-patches\//i.test(urlHint)
        ? urlHint
        : `${STICKER_RELEASE_BASE_URL}/${encodeURIComponent(gifFile)}`;
    const controller = typeof AbortController === "function" ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), 10_000) : null;
    try {
      const resp = await fetch(targetUrl, controller ? { signal: controller.signal } : undefined);
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      const buf = Buffer.from(arr);
      // Verify GIF87a/GIF89a magic bytes so an HTML error page never poisons the cache.
      if (buf.length < 16 || buf.subarray(0, 4).toString("ascii") !== "GIF8") return null;
      try {
        await fs.promises.mkdir(cacheDir, { recursive: true });
        const dest = path.join(cacheDir, gifFile);
        const tmp = `${dest}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
        await fs.promises.writeFile(tmp, buf);
        await fs.promises.rename(tmp, dest);
      } catch {}
      return buf;
    } catch {
      return null;
    } finally {
      if (timer) clearTimeout(timer);
      stickerInflightDownloads.delete(gifFile);
    }
  })();

  stickerInflightDownloads.set(gifFile, task);
  return task;
}

function resolveStickerGifPath(gifFile, overrideDirs = null) {
  if (typeof gifFile !== "string" || !STICKER_MANIFEST_SAFE_GIF_RE.test(gifFile)) return null;
  if (gifFile.includes("..") || gifFile.includes("/") || gifFile.includes("\\") || gifFile.includes("\0")) {
    return null;
  }
  const dirs = Array.isArray(overrideDirs) && overrideDirs.length > 0 ? overrideDirs : getDefaultStickerDirs();
  for (const dir of dirs) {
    if (typeof dir !== "string" || !dir.trim()) continue;
    const base = path.resolve(dir);
    const candidate = path.resolve(base, gifFile);
    if (!candidate.startsWith(base + path.sep)) continue;
    try {
      const st = fs.statSync(candidate);
      if (st.isFile()) return candidate;
    } catch {}
  }
  return null;
}

const JOHN_BOOK_CONV_ID_RE = /^[a-zA-Z0-9_-]{4,80}$/;
const JOHN_BOOK_ENTRY_KINDS = new Set(["john", "john-of-all-johns", "idea", "note", "dispatch"]);
const JOHN_BOOK_STATUS_VALUES = new Set(["shame", "grinding", "proud"]);
const JOHN_BOOK_DEFAULT_SEATS = Object.freeze([
  Object.freeze({ name: "diogenes", role: "Homeless Street Cynic", icon: "D" }),
  Object.freeze({ name: "schizo", role: "Pattern-Seer / Conspiracy Architect", icon: "Z" }),
  Object.freeze({ name: "socrates", role: "Philosopher / Gadfly", icon: "S" }),
  Object.freeze({ name: "nietzsche", role: "Iconoclast / Will-to-Power Thinker", icon: "N" }),
  Object.freeze({ name: "epictetus", role: "Stoic Pragmatist", icon: "E" }),
  Object.freeze({ name: "dre", role: "Note-Taker & Swarm Dispatcher", icon: "R" }),
]);

function getBrainDir(overrideDir = null) {
  if (typeof overrideDir === "string" && overrideDir.trim()) {
    return path.resolve(overrideDir.trim());
  }
  if (process.env.AGY_BRAIN_DIR) {
    return path.resolve(process.env.AGY_BRAIN_DIR);
  }
  return path.join(getHome(), ".gemini", "antigravity", "brain");
}

function isValidJohnBookConvId(convId) {
  return typeof convId === "string" && JOHN_BOOK_CONV_ID_RE.test(convId);
}

function resolveJohnBookPath(brainDir, convId) {
  if (!isValidJohnBookConvId(convId)) return null;
  const base = path.resolve(brainDir);
  const target = path.resolve(base, convId, "john-book.json");
  if (!target.startsWith(base + path.sep)) return null;
  return target;
}

function findLatestJohnBookConvId(brainDir) {
  const base = path.resolve(brainDir);
  let entries;
  try {
    entries = fs.readdirSync(base, { withFileTypes: true });
  } catch {
    return null;
  }
  let best = null;
  for (const ent of entries) {
    if (!ent.isDirectory() || !isValidJohnBookConvId(ent.name)) continue;
    const filePath = resolveJohnBookPath(base, ent.name);
    if (!filePath) continue;
    try {
      const st = fs.statSync(filePath);
      if (!st.isFile()) continue;
      if (!best || st.mtimeMs > best.mtimeMs) {
        best = { convId: ent.name, filePath, mtimeMs: st.mtimeMs };
      }
    } catch {}
  }
  return best;
}

function createEmptyJohnBook() {
  return {
    title: "John Book",
    topic: "",
    targetBar: {
      label: "",
      current: "",
      target: "",
      status: "grinding",
    },
    round: 1,
    activeHolder: "",
    updatedAt: new Date().toISOString(),
    seats: [],
    entries: [],
    dispatchedBuilders: [],
  };
}

function normalizeJohnBookData(raw) {
  const base = createEmptyJohnBook();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return base;
  }
  const rawBar = raw.targetBar && typeof raw.targetBar === "object" && !Array.isArray(raw.targetBar) ? raw.targetBar : {};
  const rawStatus = typeof rawBar.status === "string" ? rawBar.status.trim().toLowerCase() : "grinding";
  const status = JOHN_BOOK_STATUS_VALUES.has(rawStatus) ? rawStatus : "grinding";
  return {
    ...raw,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title : base.title,
    topic: typeof raw.topic === "string" ? raw.topic : "",
    targetBar: {
      ...rawBar,
      label: typeof rawBar.label === "string" ? rawBar.label : "",
      current: rawBar.current != null ? String(rawBar.current) : "",
      target: rawBar.target != null ? String(rawBar.target) : "",
      status,
    },
    round: typeof raw.round === "number" && Number.isFinite(raw.round) && raw.round >= 0 ? Math.floor(raw.round) : 1,
    activeHolder: typeof raw.activeHolder === "string" ? raw.activeHolder : "",
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : base.updatedAt,
    seats: Array.isArray(raw.seats) ? raw.seats : [],
    entries: Array.isArray(raw.entries) ? raw.entries : [],
    dispatchedBuilders: Array.isArray(raw.dispatchedBuilders) ? raw.dispatchedBuilders : [],
  };
}

const SYSTEM_PROMPT_PROVIDERS = Object.freeze(["gemini", "claude", "minimax", "kali"]);
const SYSTEM_PROMPT_PROVIDER_SET = new Set(SYSTEM_PROMPT_PROVIDERS);

function normalizeSystemPromptProvider(raw) {
  const key = String(raw || "").trim().toLowerCase();
  return SYSTEM_PROMPT_PROVIDER_SET.has(key) ? key : null;
}

function getSystemPromptsStorePath(overridePath = null) {
  if (typeof overridePath === "string" && overridePath.trim()) {
    return path.resolve(overridePath.trim());
  }
  return path.join(getAgenticConfigDir(), "system-prompts.json");
}

function normalizeSystemPromptNewlines(text) {
  return String(text ?? "").replace(/\r\n/g, "\n").replace(/\r/g, "\n");
}

function splitSystemPromptLines(text) {
  const norm = normalizeSystemPromptNewlines(text);
  return norm === "" ? [] : norm.split("\n");
}

function normalizeSystemPromptLine(line) {
  return String(line ?? "").replace(/\r/g, "").trim().replace(/\s+/g, " ");
}

function hashSystemPromptLine(line) {
  return crypto.createHash("sha256").update(normalizeSystemPromptLine(line), "utf8").digest("hex");
}

function hashSystemPromptLines(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return "";
  return crypto.createHash("sha256").update(lines.join("\n"), "utf8").digest("hex");
}

function makeSystemPromptId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${crypto.randomBytes(4).toString("hex")}`;
}

function createEmptyProviderPromptState() {
  return {
    builtinLines: [],
    builtinHash: "",
    updatedAt: "",
    overrides: [],
    appended: [],
  };
}

function normalizeProviderPromptState(raw) {
  const base = createEmptyProviderPromptState();
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return base;
  const builtinLines = Array.isArray(raw.builtinLines)
    ? raw.builtinLines.map((line) => String(line ?? ""))
    : [];
  const builtinHash =
    typeof raw.builtinHash === "string" && raw.builtinHash
      ? raw.builtinHash
      : hashSystemPromptLines(builtinLines);
  const updatedAt = typeof raw.updatedAt === "string" ? raw.updatedAt : "";
  const overrides = Array.isArray(raw.overrides)
    ? raw.overrides
        .filter((o) => o && typeof o === "object" && !Array.isArray(o))
        .map((o) => {
          const matchText = typeof o.matchText === "string" ? o.matchText : "";
          const matchHash =
            typeof o.matchHash === "string" && o.matchHash
              ? o.matchHash
              : matchText
                ? hashSystemPromptLine(matchText)
                : "";
          const lineIndex =
            typeof o.lineIndex === "number" && Number.isInteger(o.lineIndex) && o.lineIndex >= -1
              ? o.lineIndex
              : -1;
          return {
            id: typeof o.id === "string" && o.id.trim() ? o.id.trim() : makeSystemPromptId("ovr"),
            matchHash,
            matchText,
            lineIndex,
            replacement: typeof o.replacement === "string" ? o.replacement : matchText,
            disabled: Boolean(o.disabled),
          };
        })
    : [];
  const appended = Array.isArray(raw.appended)
    ? raw.appended
        .filter((a) => a && typeof a === "object" && !Array.isArray(a) && typeof a.text === "string")
        .map((a) => ({
          id: typeof a.id === "string" && a.id.trim() ? a.id.trim() : makeSystemPromptId("app"),
          text: a.text,
          disabled: Boolean(a.disabled),
        }))
    : [];
  return {
    builtinLines,
    builtinHash,
    updatedAt,
    overrides,
    appended,
  };
}

const _systemPromptsStoreCache = new Map();

function cloneSystemPromptsStore(store) {
  const providers = {};
  for (const p of SYSTEM_PROMPT_PROVIDERS) {
    const entry = store?.providers?.[p];
    providers[p] = entry
      ? {
          builtinLines: entry.builtinLines.slice(),
          builtinHash: entry.builtinHash,
          updatedAt: entry.updatedAt,
          overrides: entry.overrides.map((o) => ({ ...o })),
          appended: entry.appended.map((a) => ({ ...a })),
        }
      : normalizeProviderPromptState(null);
  }
  return { version: 1, providers };
}

function loadSystemPromptsStore(storePath = null) {
  const resolvedPath = getSystemPromptsStorePath(storePath);
  let sig = "missing";
  try {
    const st = fs.statSync(resolvedPath);
    if (st.isFile()) sig = `${st.mtimeMs}:${st.size}`;
  } catch {}
  const cached = _systemPromptsStoreCache.get(resolvedPath);
  if (cached && cached.sig === sig) {
    return cloneSystemPromptsStore(cached.store);
  }
  const raw = sig === "missing" ? null : readJsonSafe(resolvedPath, null);
  const rawProviders =
    raw && typeof raw === "object" && raw.providers && typeof raw.providers === "object"
      ? raw.providers
      : raw && typeof raw === "object"
        ? raw
        : {};
  const providers = {};
  for (const p of SYSTEM_PROMPT_PROVIDERS) {
    providers[p] = normalizeProviderPromptState(rawProviders[p]);
  }
  const store = { version: 1, providers };
  _systemPromptsStoreCache.set(resolvedPath, { sig, store });
  return cloneSystemPromptsStore(store);
}

function saveSystemPromptsStore(store, storePath = null) {
  const resolvedPath = getSystemPromptsStorePath(storePath);
  const out = { version: 1, providers: {} };
  for (const p of SYSTEM_PROMPT_PROVIDERS) {
    out.providers[p] = normalizeProviderPromptState(store?.providers?.[p]);
  }
  writeJsonAtomic(resolvedPath, out, 0o600);
  _systemPromptsStoreCache.delete(resolvedPath);
  return resolvedPath;
}

function reanchorSystemPromptOverrides(oldLines, newLines, overrides) {
  if (!Array.isArray(overrides) || overrides.length === 0) return [];
  const prevLines = Array.isArray(oldLines) ? oldLines : [];
  const nextLines = Array.isArray(newLines) ? newLines : [];

  const byHash = new Map();
  const byNorm = new Map();
  for (let i = 0; i < nextLines.length; i += 1) {
    const line = nextLines[i];
    const h = hashSystemPromptLine(line);
    const norm = normalizeSystemPromptLine(line);
    if (!byHash.has(h)) byHash.set(h, []);
    byHash.get(h).push(i);
    if (!byNorm.has(norm)) byNorm.set(norm, []);
    byNorm.get(norm).push(i);
  }

  const oldHashPositions = new Map();
  for (let i = 0; i < prevLines.length; i += 1) {
    const h = hashSystemPromptLine(prevLines[i]);
    if (!oldHashPositions.has(h)) oldHashPositions.set(h, new Set());
    oldHashPositions.get(h).add(i);
  }

  const claimed = new Set();
  const results = new Array(overrides.length);
  const unmatched = [];

  // Pass 1: anchor by matchHash or normalized matchText first so shifted lines claim their new indices.
  for (let i = 0; i < overrides.length; i += 1) {
    const ov = overrides[i];
    const targetHash = ov.matchHash || (ov.matchText ? hashSystemPromptLine(ov.matchText) : "");
    const targetNorm = ov.matchText ? normalizeSystemPromptLine(ov.matchText) : "";
    let candidates = targetHash && byHash.has(targetHash)
      ? byHash.get(targetHash).filter((idx) => !claimed.has(idx))
      : [];
    if (candidates.length === 0 && targetNorm && byNorm.has(targetNorm)) {
      candidates = byNorm.get(targetNorm).filter((idx) => !claimed.has(idx));
    }
    if (candidates.length > 0) {
      let picked = candidates[0];
      if (candidates.length > 1) {
        const exact = candidates.filter((idx) => nextLines[idx] === ov.matchText);
        const pool = exact.length > 0 ? exact : candidates;
        if (Number.isInteger(ov.lineIndex) && ov.lineIndex >= 0) {
          picked = pool.reduce((best, idx) =>
            Math.abs(idx - ov.lineIndex) < Math.abs(best - ov.lineIndex) ? idx : best
          );
        } else {
          picked = pool[0];
        }
      }
      claimed.add(picked);
      results[i] = {
        ...ov,
        lineIndex: picked,
        matchText: nextLines[picked],
        matchHash: hashSystemPromptLine(nextLines[picked]),
      };
    } else {
      unmatched.push(i);
    }
  }

  // Pass 2: fall back to lineIndex only when the position is unambiguous (in-place edit, not a shifted line).
  for (const i of unmatched) {
    const ov = overrides[i];
    const oldIdx = Number.isInteger(ov.lineIndex) ? ov.lineIndex : -1;
    let canUseIndex = oldIdx >= 0 && oldIdx < nextLines.length && !claimed.has(oldIdx);
    if (canUseIndex && prevLines.length > 0) {
      const candHash = hashSystemPromptLine(nextLines[oldIdx]);
      const oldPosSet = oldHashPositions.get(candHash);
      const cameFromElsewhere = Boolean(oldPosSet && oldPosSet.size > 0 && !oldPosSet.has(oldIdx));
      if (cameFromElsewhere) {
        canUseIndex = false;
      } else if (prevLines.length !== nextLines.length) {
        const prevNeighborMatches =
          oldIdx === 0 ||
          (oldIdx - 1 < prevLines.length &&
            oldIdx - 1 < nextLines.length &&
            hashSystemPromptLine(prevLines[oldIdx - 1]) === hashSystemPromptLine(nextLines[oldIdx - 1]));
        if (!prevNeighborMatches) {
          canUseIndex = false;
        }
      }
    }
    if (canUseIndex) {
      claimed.add(oldIdx);
      results[i] = {
        ...ov,
        lineIndex: oldIdx,
        matchText: nextLines[oldIdx],
        matchHash: hashSystemPromptLine(nextLines[oldIdx]),
      };
    } else {
      results[i] = {
        ...ov,
        lineIndex: -1,
      };
    }
  }

  return results;
}

function syncProviderBuiltinLines(store, provider, textOrLines) {
  const normProvider = normalizeSystemPromptProvider(provider);
  if (!normProvider || !store?.providers?.[normProvider]) return false;
  const newLines = Array.isArray(textOrLines)
    ? textOrLines.map((l) => String(l ?? ""))
    : splitSystemPromptLines(textOrLines);
  if (newLines.length === 0) return false;
  const entry = store.providers[normProvider];
  const newHash = hashSystemPromptLines(newLines);
  if (newHash === entry.builtinHash && entry.builtinLines.length === newLines.length) {
    return false;
  }
  const oldLines = entry.builtinLines;
  entry.builtinLines = newLines;
  entry.builtinHash = newHash;
  entry.updatedAt = new Date().toISOString();
  entry.overrides = reanchorSystemPromptOverrides(oldLines, newLines, entry.overrides);
  return true;
}

function isKaliPersona(persona) {
  return Boolean(persona && typeof persona === "object" && /^kali(?:\b|[-_])/i.test(String(persona.id || "").trim()));
}

function loadBuiltinSystemPromptForProvider(provider) {
  const normProvider = normalizeSystemPromptProvider(provider);
  if (!normProvider) return "";
  if (normProvider === "minimax") {
    return typeof personaMod.MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT === "string"
      ? personaMod.MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT
      : "";
  }
  if (normProvider === "kali") {
    try {
      const personas = personaMod.loadPersonas(personaMod.getDefaultPersonaDirs());
      if (Array.isArray(personas) && personas.length > 0) {
        const preferredOrder = ["kali-base", "kali-epsilon", "kali-gamma", "kali-beta"];
        for (const id of preferredOrder) {
          const found = personas.find((p) => String(p?.id || "").toLowerCase() === id && typeof p?.system === "string" && p.system.trim());
          if (found) return found.system;
        }
        const anyKali = personas.find((p) => isKaliPersona(p) && typeof p?.system === "string" && p.system.trim());
        if (anyKali) return anyKali.system;
      }
    } catch {}
    return "";
  }
  if (normProvider === "claude") {
    return typeof toolCompat?.CLAUDE_CODE_DEFAULT_SYSTEM_PROMPT === "string"
      ? toolCompat.CLAUDE_CODE_DEFAULT_SYSTEM_PROMPT
      : "";
  }
  return "";
}

function syncBuiltinDefaultsIntoStore(store) {
  let changed = false;
  for (const p of ["minimax", "kali"]) {
    const text = loadBuiltinSystemPromptForProvider(p);
    if (text && syncProviderBuiltinLines(store, p, text)) {
      changed = true;
    }
  }
  // Seed Claude built-in lines if not yet captured from a live request.
  if (store?.providers?.claude && store.providers.claude.builtinLines.length === 0) {
    const claudeDefault = loadBuiltinSystemPromptForProvider("claude");
    if (claudeDefault && syncProviderBuiltinLines(store, "claude", claudeDefault)) {
      changed = true;
    }
  }
  return changed;
}

function resolveProviderSystemPromptView(provider, entry) {
  const state = normalizeProviderPromptState(entry);
  const byIndex = new Map();
  for (const ov of state.overrides) {
    if (ov.lineIndex >= 0 && ov.lineIndex < state.builtinLines.length && !byIndex.has(ov.lineIndex)) {
      byIndex.set(ov.lineIndex, ov);
    }
  }
  const effectiveLines = [];
  const resolvedLines = [];
  for (let i = 0; i < state.builtinLines.length; i += 1) {
    const builtin = state.builtinLines[i];
    const ov = byIndex.get(i) || null;
    const disabled = Boolean(ov?.disabled);
    const effective = disabled
      ? ""
      : ov && typeof ov.replacement === "string"
        ? ov.replacement
        : builtin;
    const modified = Boolean(ov && (disabled || effective !== builtin));
    effectiveLines.push({
      index: i,
      builtin,
      effective,
      modified,
      disabled,
      overrideId: ov ? ov.id : null,
      matchHash: hashSystemPromptLine(builtin),
    });
    if (!disabled) {
      resolvedLines.push(effective);
    }
  }
  for (const app of state.appended) {
    if (!app.disabled && typeof app.text === "string") {
      resolvedLines.push(app.text);
    }
  }
  return {
    provider,
    builtinLines: state.builtinLines,
    builtinHash: state.builtinHash,
    updatedAt: state.updatedAt,
    overrides: state.overrides,
    appended: state.appended,
    effectiveLines,
    resolvedLines,
    overrideCount: state.overrides.length + state.appended.length,
  };
}

function buildSystemPromptsSnapshot(store) {
  const providers = {};
  for (const p of SYSTEM_PROMPT_PROVIDERS) {
    providers[p] = resolveProviderSystemPromptView(p, store?.providers?.[p]);
  }
  return providers;
}

function applySystemPromptOverrides(provider, text, opts = null) {
  const normProvider = normalizeSystemPromptProvider(provider);
  if (!normProvider || typeof text !== "string") return text;
  const storePath = getSystemPromptsStorePath(opts?.storePath);
  const store = opts?.store && opts.store.providers ? opts.store : loadSystemPromptsStore(storePath);
  const entry = store.providers[normProvider];
  const inputLines = splitSystemPromptLines(text);

  if (inputLines.length > 0 && opts?.syncBuiltin !== false) {
    const changed = syncProviderBuiltinLines(store, normProvider, inputLines);
    if (changed && !opts?.store && opts?.persist !== false) {
      try {
        saveSystemPromptsStore(store, storePath);
      } catch {}
    }
  }

  if (entry.overrides.length === 0 && entry.appended.length === 0) {
    return text;
  }

  const inputHash = hashSystemPromptLines(inputLines);
  const activeOverrides =
    inputHash === entry.builtinHash
      ? entry.overrides
      : reanchorSystemPromptOverrides(entry.builtinLines, inputLines, entry.overrides);

  const byIndex = new Map();
  for (const ov of activeOverrides) {
    if (ov.lineIndex >= 0 && ov.lineIndex < inputLines.length && !byIndex.has(ov.lineIndex)) {
      byIndex.set(ov.lineIndex, ov);
    }
  }

  const outLines = [];
  for (let i = 0; i < inputLines.length; i += 1) {
    const ov = byIndex.get(i);
    if (ov?.disabled) continue;
    if (ov && typeof ov.replacement === "string") {
      outLines.push(ov.replacement);
    } else {
      outLines.push(inputLines[i]);
    }
  }
  for (const app of entry.appended) {
    if (!app.disabled && typeof app.text === "string") {
      outLines.push(app.text);
    }
  }
  return outLines.join("\n");
}

function extractGeminiSystemInstructionText(target) {
  const si = target?.systemInstruction || target?.system_instruction;
  if (!si) return "";
  if (typeof si === "string") return si;
  if (Array.isArray(si.parts)) {
    return si.parts
      .map((p) => (typeof p?.text === "string" ? p.text : ""))
      .filter(Boolean)
      .join("\n\n");
  }
  return "";
}

function applySystemPromptOverridesToGeminiBody(provider, reqBody, opts = null) {
  const normProvider = normalizeSystemPromptProvider(provider);
  if (!normProvider || !reqBody) return { body: reqBody, parsed: opts?.parsed || null, changed: false };
  let parsed = opts?.parsed && typeof opts.parsed === "object" ? opts.parsed : null;
  if (!parsed) {
    try {
      parsed = JSON.parse(Buffer.isBuffer(reqBody) ? reqBody.toString("utf8") : String(reqBody));
    } catch {
      return { body: reqBody, parsed: null, changed: false };
    }
  }
  if (!parsed || typeof parsed !== "object") return { body: reqBody, parsed: null, changed: false };
  const target = parsed.request && typeof parsed.request === "object" ? parsed.request : parsed;
  const origText = extractGeminiSystemInstructionText(target);
  const nextText = applySystemPromptOverrides(normProvider, origText, opts);
  if (nextText === origText) {
    return { body: reqBody, parsed, changed: false };
  }
  target.systemInstruction = { parts: [{ text: nextText }] };
  if ("system_instruction" in target) delete target.system_instruction;
  return {
    body: Buffer.from(JSON.stringify(parsed), "utf8"),
    parsed,
    changed: true,
  };
}

function mutateSystemPromptsStore(store, body) {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return { ok: false, status: 400, error: "Expected JSON object body" };
  }
  const action = typeof body.action === "string" ? body.action.trim() : "";
  if (!action) {
    return { ok: false, status: 400, error: "action is required" };
  }
  const nowIso = new Date().toISOString();

  if (action === "resetAll") {
    for (const p of SYSTEM_PROMPT_PROVIDERS) {
      store.providers[p].overrides = [];
      store.providers[p].appended = [];
      store.providers[p].updatedAt = nowIso;
    }
    return { ok: true, changed: true };
  }

  const provider = normalizeSystemPromptProvider(body.provider);
  if (!provider) {
    return { ok: false, status: 400, error: `Invalid provider. Expected one of: ${SYSTEM_PROMPT_PROVIDERS.join(", ")}` };
  }
  const entry = store.providers[provider];

  if (action === "resetProvider") {
    entry.overrides = [];
    entry.appended = [];
    entry.updatedAt = nowIso;
    return { ok: true, changed: true };
  }

  if (action === "setLine") {
    const lineIndex = Number(body.lineIndex);
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= entry.builtinLines.length) {
      return { ok: false, status: 400, error: "lineIndex out of range" };
    }
    const rawText =
      typeof body.text === "string"
        ? body.text
        : typeof body.replacement === "string"
          ? body.replacement
          : null;
    if (rawText === null) {
      return { ok: false, status: 400, error: "text is required" };
    }
    const builtinLine = entry.builtinLines[lineIndex];
    const matchHash = hashSystemPromptLine(builtinLine);
    const existingIdx = entry.overrides.findIndex((o) => o.lineIndex === lineIndex);
    if (rawText === builtinLine) {
      if (existingIdx >= 0) entry.overrides.splice(existingIdx, 1);
    } else if (existingIdx >= 0) {
      entry.overrides[existingIdx] = {
        ...entry.overrides[existingIdx],
        matchHash,
        matchText: builtinLine,
        lineIndex,
        replacement: rawText,
        disabled: false,
      };
    } else {
      entry.overrides.push({
        id: makeSystemPromptId("ovr"),
        matchHash,
        matchText: builtinLine,
        lineIndex,
        replacement: rawText,
        disabled: false,
      });
    }
    entry.updatedAt = nowIso;
    return { ok: true, changed: true };
  }

  if (action === "disableLine") {
    const lineIndex = Number(body.lineIndex);
    if (!Number.isInteger(lineIndex) || lineIndex < 0 || lineIndex >= entry.builtinLines.length) {
      return { ok: false, status: 400, error: "lineIndex out of range" };
    }
    const disabled = body.disabled === undefined ? true : Boolean(body.disabled);
    const builtinLine = entry.builtinLines[lineIndex];
    const matchHash = hashSystemPromptLine(builtinLine);
    const existingIdx = entry.overrides.findIndex((o) => o.lineIndex === lineIndex);
    if (disabled) {
      if (existingIdx >= 0) {
        entry.overrides[existingIdx] = {
          ...entry.overrides[existingIdx],
          matchHash,
          matchText: builtinLine,
          lineIndex,
          disabled: true,
        };
      } else {
        entry.overrides.push({
          id: makeSystemPromptId("ovr"),
          matchHash,
          matchText: builtinLine,
          lineIndex,
          replacement: builtinLine,
          disabled: true,
        });
      }
    } else if (existingIdx >= 0) {
      const existing = entry.overrides[existingIdx];
      if (existing.replacement !== builtinLine) {
        entry.overrides[existingIdx] = { ...existing, disabled: false };
      } else {
        entry.overrides.splice(existingIdx, 1);
      }
    }
    entry.updatedAt = nowIso;
    return { ok: true, changed: true };
  }

  if (action === "resetLine") {
    const rawId = typeof body.id === "string" ? body.id.trim() : typeof body.overrideId === "string" ? body.overrideId.trim() : "";
    const hasLineIdx = body.lineIndex !== undefined && body.lineIndex !== null && Number.isInteger(Number(body.lineIndex));
    if (!rawId && !hasLineIdx) {
      return { ok: false, status: 400, error: "lineIndex or id is required" };
    }
    const lineIndex = hasLineIdx ? Number(body.lineIndex) : -1;
    entry.overrides = entry.overrides.filter((o) => {
      if (rawId && o.id === rawId) return false;
      if (hasLineIdx && o.lineIndex === lineIndex) return false;
      return true;
    });
    entry.updatedAt = nowIso;
    return { ok: true, changed: true };
  }

  if (action === "appendLine") {
    if (typeof body.text !== "string") {
      return { ok: false, status: 400, error: "text is required" };
    }
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    if (rawId) {
      const existing = entry.appended.find((a) => a.id === rawId);
      if (existing) {
        existing.text = body.text;
        if (body.disabled !== undefined) existing.disabled = Boolean(body.disabled);
        entry.updatedAt = nowIso;
        return { ok: true, changed: true };
      }
    }
    entry.appended.push({
      id: rawId || makeSystemPromptId("app"),
      text: body.text,
      disabled: Boolean(body.disabled),
    });
    entry.updatedAt = nowIso;
    return { ok: true, changed: true };
  }

  if (action === "removeAppended") {
    const rawId = typeof body.id === "string" ? body.id.trim() : "";
    const hasIndex = body.index !== undefined && body.index !== null && Number.isInteger(Number(body.index));
    if (!rawId && !hasIndex) {
      return { ok: false, status: 400, error: "id or index is required" };
    }
    if (rawId) {
      entry.appended = entry.appended.filter((a) => a.id !== rawId);
    } else {
      const idx = Number(body.index);
      if (idx < 0 || idx >= entry.appended.length) {
        return { ok: false, status: 400, error: "index out of range" };
      }
      entry.appended.splice(idx, 1);
    }
    entry.updatedAt = nowIso;
    return { ok: true, changed: true };
  }

  return { ok: false, status: 400, error: `Unknown action: ${action}` };
}

function resolveAntigravityUserAgent(incomingUa) {
  const ua = typeof incomingUa === "string" ? incomingUa.trim() : "";
  return /^antigravity\//i.test(ua) ? ua : DEFAULT_ANTIGRAVITY_USER_AGENT;
}

function extractJwtEmail(idToken) {
  if (typeof idToken !== "string") return "";
  const parts = idToken.split(".");
  if (parts.length !== 3) return "";
  try {
    const claims = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    return typeof claims?.email === "string" ? claims.email.trim().toLowerCase() : "";
  } catch {
    return "";
  }
}

function extractTokenRecordEmail(obj, tokenResp = null) {
  const fromResp = extractJwtEmail(tokenResp?.id_token);
  if (fromResp && fromResp.includes("@")) return fromResp;
  if (!obj || typeof obj !== "object") return "";
  for (const cand of [obj.id_token_email, obj.email, obj.token?.id_token_email, obj.token?.email]) {
    if (typeof cand === "string" && cand.trim().includes("@")) {
      return cand.trim().toLowerCase();
    }
  }
  const fromObjJwt = extractJwtEmail(obj.id_token || obj.token?.id_token);
  if (fromObjJwt && fromObjJwt.includes("@")) return fromObjJwt;
  return "";
}

const NEON_LOCK_BLOCKED_TIER_RE =
  /(?:^|[-_/\s(])(carbon|lithium|beryllium|boron|nitrogen|oxygen|fluorine|opus|ultra|pro(?!active)(?!-orchestrator))(?=$|[-_/\s).])/i;
const NEON_LOCK_HIGH_THINKING_RE =
  /(?:^|[-_/\s(])(high|xhigh|extra[-_\s]?high|max|deep)(?=$|[-_/\s).])/i;
const NEON_LOCK_DISALLOWED_THINKING_RE =
  /(?:^|[-_/\s(])(high|xhigh|extra[-_\s]?high|max|deep|minimal|none|off)(?=$|[-_/\s).])/i;
const NEON_LOCK_ALLOWED_FAMILY_RE =
  /(?:(?:^|[-_/\s(])(?:neon|helium|hydrogen|orchestrator|flash|flash[-_]?lite|nano)(?=$|[-_/\s)])|claude[-_\s]?sonnet)/i;
const NEON_LOCK_ALLOWED_THINKING_LEVELS = new Set(["low", "medium"]);
const NEON_LOCK_MAX_THINKING_BUDGET = 8192;
const ORCHESTRATOR_ICON_FIELDS = ["provider", "icon", "iconName", "logoUrl", "modelIcon", "iconDetails"];
const NEON_LOCK_UTILITY_RE =
  /(?:flash-lite|flash-image|nano-banana|proactive-observer|-tiered-|-sonar\b|gemini-flash-worker-agy|^tab_|^gemini-2\.5-flash|^gemini-3-flash$|^gemini-3\.8-flash)/i;
const NEON_LOCK_DEFAULT_MODEL = "gemini-4-neon-medium";

const NEON_LOCK_HELIUM_ORCHESTRATOR_RE = /helium.*orchestrator|orchestrator.*helium/i;
const NEON_LOCK_PERSONA_RE = /^persona:/i;

function isNeonLockAllowedModel(modelId, entry = null) {
  const id = String(modelId || "").trim();
  const display = String(entry?.displayName || entry?.label || "").trim();
  if (!id) return false;
  if (NEON_LOCK_PERSONA_RE.test(id)) {
    return true;
  }
  if (
    NEON_LOCK_HELIUM_ORCHESTRATOR_RE.test(id) ||
    (display.length > 0 && NEON_LOCK_HELIUM_ORCHESTRATOR_RE.test(display))
  ) {
    return false;
  }
  if (isOrchestratorModelEntry(id, entry)) {
    return true;
  }
  if (
    NEON_LOCK_BLOCKED_TIER_RE.test(id) ||
    (display.length > 0 && NEON_LOCK_BLOCKED_TIER_RE.test(display))
  ) {
    return false;
  }
  if (
    NEON_LOCK_DISALLOWED_THINKING_RE.test(id) ||
    (display.length > 0 && NEON_LOCK_DISALLOWED_THINKING_RE.test(display))
  ) {
    return false;
  }
  return (
    NEON_LOCK_ALLOWED_FAMILY_RE.test(id) ||
    (display.length > 0 && NEON_LOCK_ALLOWED_FAMILY_RE.test(display))
  );
}

function isAllowedThinkingItem(item) {
  if (typeof item === "string") {
    const val = item.trim().toLowerCase();
    return (
      val.length > 0 &&
      !NEON_LOCK_DISALLOWED_THINKING_RE.test(val) &&
      NEON_LOCK_ALLOWED_THINKING_LEVELS.has(val)
    );
  }
  if (item && typeof item === "object") {
    for (const key of ["thinkingSuffix", "id", "level", "name", "label"]) {
      const val = item[key];
      if (typeof val === "string" && val.trim() && NEON_LOCK_DISALLOWED_THINKING_RE.test(val)) {
        return false;
      }
    }
    const primary = String(item.thinkingSuffix || item.id || item.level || "")
      .trim()
      .toLowerCase();
    if (primary.length > 0) {
      return NEON_LOCK_ALLOWED_THINKING_LEVELS.has(primary);
    }
    return true;
  }
  return false;
}

function isOrchestratorModelEntry(id, entry) {
  const display = String(entry?.displayName || entry?.label || "");
  return (
    /orchestrator/i.test(String(id || "")) ||
    /orchestrator/i.test(display) ||
    String(id || "").trim() === "gemini-flash-worker-agy"
  );
}

function applyDefaultNeonMediumToAvailableModels(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const out = { ...payload };
  const refGeminiModel =
    (payload.models && payload.models[NEON_LOCK_DEFAULT_MODEL] && typeof payload.models[NEON_LOCK_DEFAULT_MODEL] === "object"
      ? payload.models[NEON_LOCK_DEFAULT_MODEL]
      : null) ||
    Object.entries(payload.models || {}).find(
      ([id, entry]) => /neon/i.test(id) && entry && typeof entry === "object"
    )?.[1] ||
    null;

  if (payload.models && typeof payload.models === "object" && !Array.isArray(payload.models)) {
    const nextModels = {};
    for (const [id, entry] of Object.entries(payload.models)) {
      if (!entry || typeof entry !== "object") {
        nextModels[id] = entry;
        continue;
      }
      let nextEntry = entry;
      const desiredRecommended = id === NEON_LOCK_DEFAULT_MODEL;
      if (
        Object.prototype.hasOwnProperty.call(nextEntry, "isRecommended") &&
        nextEntry.isRecommended !== desiredRecommended
      ) {
        nextEntry = { ...nextEntry, isRecommended: desiredRecommended };
      }
      if (
        Object.prototype.hasOwnProperty.call(nextEntry, "recommended") &&
        nextEntry.recommended !== desiredRecommended
      ) {
        nextEntry = { ...nextEntry, recommended: desiredRecommended };
      }
      if (isOrchestratorModelEntry(id, nextEntry)) {
        nextEntry = applyOrchestratorIconMetadata(nextEntry, refGeminiModel);
      }
      nextModels[id] = nextEntry;
    }
    out.models = nextModels;
  }

  out.defaultAgentModelId = NEON_LOCK_DEFAULT_MODEL;
  if (Object.prototype.hasOwnProperty.call(payload, "defaultModelId")) {
    out.defaultModelId = NEON_LOCK_DEFAULT_MODEL;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "defaultAgentModelOverride")) {
    out.defaultAgentModelOverride = NEON_LOCK_DEFAULT_MODEL;
  }
  if (
    payload.defaultOverrideModelConfig &&
    typeof payload.defaultOverrideModelConfig === "object" &&
    Object.prototype.hasOwnProperty.call(payload.defaultOverrideModelConfig, "modelId")
  ) {
    out.defaultOverrideModelConfig = {
      ...payload.defaultOverrideModelConfig,
      modelId: NEON_LOCK_DEFAULT_MODEL,
    };
  }

  const orchestratorIds = out.models && typeof out.models === "object"
    ? Object.entries(out.models)
        .filter(([id, entry]) => isOrchestratorModelEntry(id, entry))
        .map(([id]) => id)
        .sort((a, b) => {
          const score = (x) => (/neon/i.test(x) ? 0 : /worker/i.test(x) ? 1 : 2);
          return score(a) - score(b);
        })
    : [];

  if (Array.isArray(payload.agentModelSorts)) {
    out.agentModelSorts = payload.agentModelSorts.map((sort, sortIdx) => {
      if (!sort || !Array.isArray(sort.groups)) return sort;
      return {
        ...sort,
        groups: sort.groups.map((g, grpIdx) => {
          if (!g || !Array.isArray(g.modelIds)) return g;
          const nextIds = [...g.modelIds];
          if (sortIdx === 0 && grpIdx === 0) {
            if (out.models?.[NEON_LOCK_DEFAULT_MODEL]) {
              const defIdx = nextIds.indexOf(NEON_LOCK_DEFAULT_MODEL);
              if (defIdx >= 0) nextIds.splice(defIdx, 1);
              nextIds.unshift(NEON_LOCK_DEFAULT_MODEL);
            }
            let insertAt = nextIds[0] === NEON_LOCK_DEFAULT_MODEL ? 1 : 0;
            for (const oid of orchestratorIds) {
              const existingIdx = nextIds.indexOf(oid);
              if (existingIdx >= 0) {
                nextIds.splice(existingIdx, 1);
              }
              nextIds.splice(insertAt, 0, oid);
              insertAt += 1;
            }
          }
          return { ...g, modelIds: nextIds };
        }),
      };
    });
  }

  return out;
}

function applyOrchestratorIconMetadata(entry, ref) {
  if (!entry || typeof entry !== "object") return entry;
  let out = null;
  if (!entry.modelProvider) {
    out = { ...entry, modelProvider: ref?.modelProvider || "MODEL_PROVIDER_GOOGLE" };
  }
  if (ref && typeof ref === "object") {
    for (const field of ORCHESTRATOR_ICON_FIELDS) {
      const cur = entry[field];
      const missing = cur === undefined || cur === null || cur === "";
      const refVal = ref[field];
      const hasRef = refVal !== undefined && refVal !== null && refVal !== "";
      if (missing && hasRef) {
        if (!out) out = { ...entry };
        out[field] = refVal;
      }
    }
  }
  return out || entry;
}

function stripDisallowedThinkingFromEntry(entry) {
  if (!entry || typeof entry !== "object") return entry;
  let out = null;
  for (const field of ["supportedThinkingLevels", "thinkingEfforts"]) {
    const arr = entry[field];
    if (!Array.isArray(arr)) continue;
    const filtered = arr.filter(isAllowedThinkingItem);
    if (filtered.length !== arr.length) {
      if (!out) out = { ...entry };
      out[field] = filtered;
    }
  }
  return out || entry;
}

function collectUtilityModelIds(payload) {
  const utility = new Set();
  if (!payload || typeof payload !== "object") return utility;
  for (const field of [
    "commandModelIds",
    "imageGenerationModelIds",
    "mqueryModelIds",
    "webSearchModelIds",
    "commitMessageModelIds",
    "audioTranscriptionModelIds",
  ]) {
    const arr = payload[field];
    if (Array.isArray(arr)) {
      for (const id of arr) {
        if (typeof id === "string" && id.trim()) utility.add(id.trim());
      }
    }
  }
  if (payload.tieredModelIds && typeof payload.tieredModelIds === "object") {
    for (const arr of Object.values(payload.tieredModelIds)) {
      if (Array.isArray(arr)) {
        for (const id of arr) {
          if (typeof id === "string" && id.trim()) utility.add(id.trim());
        }
      }
    }
  }
  return utility;
}

const ORCHESTRATOR_FALLBACK_MODEL_MAP = Object.freeze({
  "gemini-pro-orchestrator-neon": "gemini-4-neon-medium",
  "gemini-pro-orchestrator": "gemini-4-neon-medium",
  "gemini-flash-worker-agy": "gemini-4-hydrogen-medium",
});

function resolveOrchestratorUpstreamModel(modelId) {
  const clean = String(modelId || "").trim().replace(/^models\//, "");
  if (!clean || !Object.prototype.hasOwnProperty.call(ORCHESTRATOR_FALLBACK_MODEL_MAP, clean)) {
    return clean;
  }
  return ORCHESTRATOR_FALLBACK_MODEL_MAP[clean];
}

function rewriteAbsentOrchestratorRequestBody(reqUrl, reqBody, opts = null) {
  if (!reqBody || !reqBody.length) return reqBody;
  let pathname = typeof opts?.pathname === "string" ? opts.pathname : "";
  if (!pathname) {
    try {
      pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
    } catch {
      return reqBody;
    }
  }
  if (!pathname.endsWith(":streamGenerateContent") && !pathname.endsWith(":generateContent")) {
    return reqBody;
  }
  let parsed = opts?.parsed && typeof opts.parsed === "object" ? opts.parsed : null;
  if (!parsed) {
    try {
      parsed = JSON.parse(reqBody.toString("utf8"));
    } catch {
      return reqBody;
    }
  }
  if (!parsed || typeof parsed !== "object") return reqBody;
  const rewriteField = (obj) => {
    if (!obj || typeof obj.model !== "string") return false;
    const raw = obj.model.trim();
    const prefix = raw.startsWith("models/") ? "models/" : "";
    const clean = raw.replace(/^models\//, "");
    const mapped = resolveOrchestratorUpstreamModel(clean);
    if (!mapped || mapped === clean) return false;
    obj.model = prefix + mapped;
    return true;
  };
  let changed = false;
  if (rewriteField(parsed)) changed = true;
  if (parsed.request && typeof parsed.request === "object" && rewriteField(parsed.request)) {
    changed = true;
  }
  return changed ? Buffer.from(JSON.stringify(parsed), "utf8") : reqBody;
}

function applyNeonModelLockToAvailableModels(payload) {
  if (!payload || typeof payload !== "object") return payload;
  const utilityIds = collectUtilityModelIds(payload);
  const out = { ...payload };

  if (payload.models && typeof payload.models === "object" && !Array.isArray(payload.models)) {
    const nextModels = {};
    for (const [id, entry] of Object.entries(payload.models)) {
      const allowed = isNeonLockAllowedModel(id, entry);
      const utility = utilityIds.has(id) || NEON_LOCK_UTILITY_RE.test(id);
      if (allowed) {
        let nextEntry = stripDisallowedThinkingFromEntry(entry);
        if (nextEntry && typeof nextEntry === "object") {
          const desiredRecommended = id === NEON_LOCK_DEFAULT_MODEL;
          if (nextEntry.isRecommended !== desiredRecommended) {
            nextEntry = { ...nextEntry, isRecommended: desiredRecommended };
          }
        }
        nextModels[id] = nextEntry;
      } else if (utility) {
        nextModels[id] = entry;
      } else {
        // Keep disallowed models in payload.models so language_server can still resolve
        // MODEL_PLACEHOLDER_M* keys in staticCatalog.GetModelInfoFromKey; hide them from
        // fallback UI lists with isInternal: true while agentModelSorts/groupedModels omit them.
        nextModels[id] =
          entry && typeof entry === "object"
            ? { ...entry, isInternal: true, isRecommended: false }
            : entry;
      }
    }
    if (Object.keys(nextModels).length > 0) {
      out.models = nextModels;
    }
  }

  const refGeminiModel =
    (out.models && out.models[NEON_LOCK_DEFAULT_MODEL] && typeof out.models[NEON_LOCK_DEFAULT_MODEL] === "object"
      ? out.models[NEON_LOCK_DEFAULT_MODEL]
      : null) ||
    Object.entries(out.models || {}).find(
      ([id, entry]) => /neon/i.test(id) && entry && typeof entry === "object"
    )?.[1] ||
    null;

  if (out.models && out.models !== payload.models && typeof out.models === "object" && !Array.isArray(out.models)) {
    // Decorate upstream orchestrator entries, and synthesize a local Orchestrator (Neon)
    // row when Google omits orchestrators so language_server keeps the native picker entry.
    // Outbound requests for absent orchestrator IDs are mapped to a real upstream model in
    // rewriteAbsentOrchestratorRequestBody so they never 404 upstream.
    for (const [id, entry] of Object.entries(out.models)) {
      if (isOrchestratorModelEntry(id, entry)) {
        out.models[id] = applyOrchestratorIconMetadata(entry, refGeminiModel);
      }
    }
    const hasVisibleOrchestrator = Object.entries(out.models).some(
      ([id, e]) =>
        isOrchestratorModelEntry(id, e) &&
        !NEON_LOCK_HELIUM_ORCHESTRATOR_RE.test(id) &&
        !e?.isInternal
    );
    if (!hasVisibleOrchestrator && refGeminiModel) {
      const synth = {
        ...refGeminiModel,
        displayName: "Orchestrator (Neon)",
        isInternal: false,
        isRecommended: false,
      };
      // Do not copy MODEL_PLACEHOLDER_M533 onto the synthesized entry, or
      // language_server sees a duplicate model key collision.
      delete synth.model;
      out.models["gemini-pro-orchestrator-neon"] = applyOrchestratorIconMetadata(
        synth,
        refGeminiModel
      );
    }
  }

  out.defaultAgentModelId = NEON_LOCK_DEFAULT_MODEL;
  if (Object.prototype.hasOwnProperty.call(payload, "defaultModelId")) {
    out.defaultModelId = NEON_LOCK_DEFAULT_MODEL;
  }
  if (Object.prototype.hasOwnProperty.call(payload, "defaultAgentModelOverride")) {
    out.defaultAgentModelOverride = NEON_LOCK_DEFAULT_MODEL;
  }
  if (
    payload.defaultOverrideModelConfig &&
    typeof payload.defaultOverrideModelConfig === "object" &&
    Object.prototype.hasOwnProperty.call(payload.defaultOverrideModelConfig, "modelId")
  ) {
    out.defaultOverrideModelConfig = {
      ...payload.defaultOverrideModelConfig,
      modelId: NEON_LOCK_DEFAULT_MODEL,
    };
  }

  if (Array.isArray(payload.agentModelSorts)) {
    const rankOf = (id) => {
      if (id === NEON_LOCK_DEFAULT_MODEL) return 0;
      if (/orchestrator/i.test(id)) return 1;
      if (/neon/i.test(id)) return 2;
      if (/(?:flash|flash[-_]?lite|nano)/i.test(id)) return 3;
      if (/claude[-_]?sonnet/i.test(id) && /medium/i.test(id)) return 4;
      if (/claude[-_]?sonnet/i.test(id)) return 5;
      return 6;
    };
    out.agentModelSorts = payload.agentModelSorts.map((sort) => {
      if (!sort || !Array.isArray(sort.groups)) return sort;
      return {
        ...sort,
        groups: sort.groups
          .map((g) => {
            if (!g || !Array.isArray(g.modelIds)) return g;
            const kept = g.modelIds
              .filter((id) => isNeonLockAllowedModel(id, out.models?.[id]))
              .sort((a, b) => rankOf(a) - rankOf(b));
            return { ...g, modelIds: kept };
          })
          .filter((g) => !Array.isArray(g?.modelIds) || g.modelIds.length > 0),
      };
    });
    const firstGroup = out.agentModelSorts[0]?.groups?.[0];
    if (firstGroup && Array.isArray(firstGroup.modelIds)) {
      const hasOrchInSort = firstGroup.modelIds.some((id) =>
        isOrchestratorModelEntry(id, out.models?.[id])
      );
      if (!hasOrchInSort && out.models?.["gemini-pro-orchestrator-neon"]) {
        firstGroup.modelIds.push("gemini-pro-orchestrator-neon");
        firstGroup.modelIds.sort((a, b) => rankOf(a) - rankOf(b));
      }
    }
  }

  if (payload.groupedModels && typeof payload.groupedModels === "object" && !Array.isArray(payload.groupedModels)) {
    const filteredGroups = {};
    for (const [key, group] of Object.entries(payload.groupedModels)) {
      if (!isNeonLockAllowedModel(key, group)) continue;
      let nextGroup = stripDisallowedThinkingFromEntry(group);
      if (isOrchestratorModelEntry(key, nextGroup)) {
        nextGroup = applyOrchestratorIconMetadata(nextGroup, refGeminiModel);
      }
      filteredGroups[key] = nextGroup;
    }
    if (Object.keys(filteredGroups).length > 0) {
      out.groupedModels = filteredGroups;
    }
  }

  return out;
}

function sanitizeThoughtSignaturesFromParsedBody(parsed, opts = null) {
  if (!parsed || typeof parsed !== "object") return false;
  if (typeof toolCompat?.sanitizeGeminiThoughtSignatures === "function") {
    const sanitizeOpts = { ...(opts || {}), inPlace: true };
    let changed = false;
    if (Array.isArray(parsed.contents)) {
      if (toolCompat.sanitizeGeminiThoughtSignatures(parsed.contents, sanitizeOpts).changed) {
        changed = true;
      }
    }
    if (parsed.request && typeof parsed.request === "object" && Array.isArray(parsed.request.contents)) {
      if (toolCompat.sanitizeGeminiThoughtSignatures(parsed.request.contents, sanitizeOpts).changed) {
        changed = true;
      }
    }
    return changed;
  }
  return false;
}

function stripThoughtSignaturesFromParsedBody(parsed, opts = null) {
  return sanitizeThoughtSignaturesFromParsedBody(parsed, opts);
}

const GEMINI_SAFE_MAX_OUTPUT_TOKENS = 65536;

function clampGeminiMaxOutputTokensInParsedBody(parsed, cap = GEMINI_SAFE_MAX_OUTPUT_TOKENS) {
  if (!parsed || typeof parsed !== "object" || !Number.isFinite(cap) || cap <= 0) return false;
  let changed = false;
  const targets = [
    parsed.generationConfig,
    parsed.generation_config,
    parsed.request?.generationConfig,
    parsed.request?.generation_config,
  ];
  for (const cfg of targets) {
    if (!cfg || typeof cfg !== "object") continue;
    if (Number.isFinite(Number(cfg.maxOutputTokens)) && Number(cfg.maxOutputTokens) > cap) {
      cfg.maxOutputTokens = cap;
      changed = true;
    }
    if (Number.isFinite(Number(cfg.max_output_tokens)) && Number(cfg.max_output_tokens) > cap) {
      cfg.max_output_tokens = cap;
      changed = true;
    }
  }
  return changed;
}

const BARE_GOAL_CLEAR_RE = /^\/goal(?:\s+(?:clear|stop|cancel|off))?$/i;

function extractSystemInstructionText(parsed) {
  const sys =
    parsed?.request?.systemInstruction ||
    parsed?.request?.system_instruction ||
    parsed?.systemInstruction ||
    parsed?.system_instruction ||
    null;
  if (!sys || !Array.isArray(sys.parts)) return "";
  return sys.parts
    .filter((p) => p && typeof p.text === "string")
    .map((p) => p.text)
    .join("\n");
}

function isBareGoalClearRequest(buf, preParsed = null) {
  let parsed = preParsed && typeof preParsed === "object" ? preParsed : null;
  if (!parsed) {
    if (!buf || (Buffer.isBuffer(buf) ? buf.length === 0 : String(buf).length === 0)) return false;
    let raw = buf;
    if (Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
      try {
        raw = zlib.gunzipSync(buf);
      } catch {
        return false;
      }
    }
    try {
      parsed = JSON.parse(Buffer.isBuffer(raw) ? raw.toString("utf8") : String(raw));
    } catch {
      return false;
    }
  }
  const contents = Array.isArray(parsed?.request?.contents)
    ? parsed.request.contents
    : Array.isArray(parsed?.contents)
      ? parsed.contents
      : null;
  if (!contents || contents.length === 0) return false;
  const systemText = extractSystemInstructionText(parsed);
  for (let i = contents.length - 1; i >= 0; i -= 1) {
    const entry = contents[i];
    if (!entry || entry.role !== "user" || isFunctionResponseTurn(entry)) continue;
    if (!Array.isArray(entry.parts)) return false;
    const combined = entry.parts
      .filter((p) => p && typeof p.text === "string")
      .map((p) => p.text)
      .join("\n")
      .trim();
    const reqMatch = /<USER_REQUEST>([\s\S]*?)<\/USER_REQUEST>/i.exec(combined);
    const userText = (reqMatch ? reqMatch[1] : combined).trim();
    if (BARE_GOAL_CLEAR_RE.test(userText)) return true;
    const hasGoalMarker =
      /marked this task with \/goal|<!--\s*GOAL_CANCELLED\s*-->/i.test(systemText) ||
      /marked this task with \/goal|<!--\s*GOAL_CANCELLED\s*-->/i.test(combined);
    if (reqMatch && userText === "" && hasGoalMarker) return true;
    if (userText === "" && /marked this task with \/goal/i.test(combined)) return true;
    return false;
  }
  return false;
}

const INPUT_TOKEN_LIMIT_EXCEEDED_RE =
  /input token count exceeds the maximum number of tokens allowed\s*\((\d+)\)(?:\s*;\s*input token count:\s*(\d+))?/i;

function parseInputTokenLimitExceeded(text, fallbackBodyBytes = 0) {
  if (!text) return null;
  const m = INPUT_TOKEN_LIMIT_EXCEEDED_RE.exec(String(text));
  if (!m) return null;
  const limit = Number(m[1]);
  if (!Number.isFinite(limit) || limit <= 0) {
    return null;
  }
  const actual = m[2]
    ? Number(m[2])
    : Math.max(Math.ceil(limit * 1.35), Math.ceil(Number(fallbackBodyBytes || 0) / 3));
  if (!Number.isFinite(actual) || actual <= limit) {
    return null;
  }
  return { limit, actual };
}

function hasFunctionCall(entry) {
  if (!entry || entry.role !== "model" || !Array.isArray(entry.parts) || entry.parts.length === 0) {
    return false;
  }
  return entry.parts.some((p) => p && (p.functionCall || p.function_call));
}

function isFunctionResponseTurn(entry) {
  if (!entry || entry.role !== "user" || !Array.isArray(entry.parts) || entry.parts.length === 0) {
    return false;
  }
  return entry.parts.every((p) => p && (p.functionResponse || p.function_response));
}

function trimOverLimitGeminiPayload(buf, limitTokens, actualTokens, passIndex = 0) {
  if (!buf || !Number.isFinite(limitTokens) || !Number.isFinite(actualTokens) || limitTokens <= 0 || actualTokens <= limitTokens) {
    return null;
  }
  const isGzip = Buffer.isBuffer(buf) && buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  let parsed;
  try {
    const jsonBuf = isGzip ? zlib.gunzipSync(buf) : buf;
    parsed = JSON.parse(Buffer.isBuffer(jsonBuf) ? jsonBuf.toString("utf8") : String(jsonBuf));
  } catch {
    return null;
  }
  let targetParent = null;
  if (parsed?.request && typeof parsed.request === "object" && Array.isArray(parsed.request.contents)) {
    targetParent = parsed.request;
  } else if (parsed && typeof parsed === "object" && Array.isArray(parsed.contents)) {
    targetParent = parsed;
  } else {
    return null;
  }
  const contents = targetParent.contents;
  if (!contents.length) return null;

  // Group each model(functionCall) with its following user(functionResponse) turn(s); standalone turns stay separate.
  const units = [];
  for (let i = 0; i < contents.length; i += 1) {
    const entry = contents[i];
    if (hasFunctionCall(entry)) {
      const unit = [entry];
      while (i + 1 < contents.length && isFunctionResponseTurn(contents[i + 1])) {
        i += 1;
        unit.push(contents[i]);
      }
      units.push(unit);
    } else {
      units.push([entry]);
    }
  }

  let totalBytes = 0;
  const unitByteSizes = new Array(units.length);
  for (let uIdx = 0; uIdx < units.length; uIdx += 1) {
    let unitBytes = 0;
    for (const e of units[uIdx]) {
      unitBytes += Buffer.byteLength(JSON.stringify(e), "utf8");
    }
    unitByteSizes[uIdx] = unitBytes;
    totalBytes += unitBytes;
  }
  const baseRatio = limitTokens / actualTokens;
  const targetRatio =
    passIndex === 0
      ? Math.max(0.25, Math.min(0.75, baseRatio * 0.78))
      : passIndex === 1
        ? Math.max(0.15, Math.min(0.55, baseRatio * 0.55))
        : Math.max(0.08, Math.min(0.35, baseRatio * 0.35));
  const bytesToDrop = Math.max(1, Math.ceil(totalBytes * (1 - targetRatio)));

  // Pass A: drop fine-grained atomic units strictly from index 0, always keeping the final unit.
  let droppedBytes = 0;
  let droppedTurns = 0;
  let dropEnd = 0;
  const maxDropEnd = Math.max(0, units.length - 1);
  while (droppedBytes < bytesToDrop && dropEnd < maxDropEnd) {
    droppedBytes += unitByteSizes[dropEnd];
    droppedTurns += units[dropEnd].length;
    dropEnd += 1;
  }
  // Never start remaining context with an orphan functionResponse turn.
  while (dropEnd < maxDropEnd && isFunctionResponseTurn(units[dropEnd]?.[0])) {
    droppedBytes += unitByteSizes[dropEnd];
    droppedTurns += units[dropEnd].length;
    dropEnd += 1;
  }

  const suffix = units.slice(dropEnd).flat();
  let nextContents;
  if (droppedTurns > 0) {
    const markerText = `[Context trimmed from start by agy-account-proxy: dropped ${droppedTurns} earlier turns to fit ${limitTokens}-token limit]`;
    const nextRole = suffix.length ? suffix[0]?.role : null;
    if (nextRole === "model") {
      nextContents = [{ role: "user", parts: [{ text: markerText }] }, ...suffix];
    } else {
      nextContents = [
        { role: "user", parts: [{ text: markerText }] },
        { role: "model", parts: [{ text: "Understood, continuing from recent context." }] },
        ...suffix,
      ];
    }
  } else {
    nextContents = contents.map((e) => e);
  }

  // Pass B: strip oversized inline media or huge text/tool outputs when dropping turns is not enough.
  let strippedParts = 0;
  const stripEntryParts = (entry, isFinal) => {
    if (!entry || !Array.isArray(entry.parts)) return entry;
    const textLimit = isFinal ? 64000 : 16000;
    let changed = false;
    const nextParts = entry.parts.map((part) => {
      if (!part || typeof part !== "object") return part;
      if (droppedBytes >= bytesToDrop) return part;
      if (part.inlineData || part.inline_data) {
        const before = Buffer.byteLength(JSON.stringify(part), "utf8");
        const replacement = { text: "[omitted inline media to fit token limit]" };
        const after = Buffer.byteLength(JSON.stringify(replacement), "utf8");
        droppedBytes += Math.max(0, before - after);
        strippedParts += 1;
        changed = true;
        return replacement;
      }
      if (typeof part.text === "string" && part.text.length > textLimit) {
        const before = Buffer.byteLength(part.text, "utf8");
        const head = part.text.slice(0, 4000);
        const tail = part.text.slice(-4000);
        const nextText = `${head}\n...[truncated to fit token limit]...\n${tail}`;
        const after = Buffer.byteLength(nextText, "utf8");
        droppedBytes += Math.max(0, before - after);
        strippedParts += 1;
        changed = true;
        return { ...part, text: nextText };
      }
      const frKey = part.functionResponse ? "functionResponse" : part.function_response ? "function_response" : null;
      if (frKey && part[frKey] && typeof part[frKey] === "object" && "response" in part[frKey]) {
        const before = Buffer.byteLength(JSON.stringify(part[frKey].response), "utf8");
        if (before > 16000) {
          const replacement = { truncated: true, note: "omitted oversized tool output to fit token limit" };
          const after = Buffer.byteLength(JSON.stringify(replacement), "utf8");
          droppedBytes += Math.max(0, before - after);
          strippedParts += 1;
          changed = true;
          return { ...part, [frKey]: { ...part[frKey], response: replacement } };
        }
      }
      return part;
    });
    return changed ? { ...entry, parts: nextParts } : entry;
  };

  if (droppedBytes < bytesToDrop) {
    for (let i = 0; i < nextContents.length - 1 && droppedBytes < bytesToDrop; i += 1) {
      nextContents[i] = stripEntryParts(nextContents[i], false);
    }
    if (droppedBytes < bytesToDrop && nextContents.length > 0) {
      const lastIdx = nextContents.length - 1;
      nextContents[lastIdx] = stripEntryParts(nextContents[lastIdx], true);
    }
  }

  if (droppedTurns === 0 && strippedParts === 0) {
    return null;
  }

  targetParent.contents = nextContents;
  const rawOutBuf = Buffer.from(JSON.stringify(parsed), "utf8");
  const outBuf = isGzip ? zlib.gzipSync(rawOutBuf) : rawOutBuf;
  return {
    buf: outBuf,
    droppedTurns,
    strippedParts,
    droppedBytes,
    beforeCount: contents.length,
    afterCount: nextContents.length,
  };
}

function bodyMentionsThoughtSignature(reqBody) {
  if (!reqBody) return false;
  if (Buffer.isBuffer(reqBody)) {
    return reqBody.includes('"thoughtSignature"') || reqBody.includes('"thought_signature"');
  }
  const str = String(reqBody);
  return str.includes('"thoughtSignature"') || str.includes('"thought_signature"');
}

function rewriteLockedGenerateBody(reqUrl, reqBody, opts = null) {
  if (!reqBody || !reqBody.length) return reqBody;
  let pathname = typeof opts?.pathname === "string" ? opts.pathname : "";
  if (!pathname) {
    try {
      pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
    } catch {
      return reqBody;
    }
  }
  if (!pathname.endsWith(":streamGenerateContent") && !pathname.endsWith(":generateContent")) {
    return reqBody;
  }
  let parsed = opts?.parsed && typeof opts.parsed === "object" ? opts.parsed : null;
  let hasThoughtSignature;
  if (typeof opts?.hasThoughtSignature === "boolean") {
    hasThoughtSignature = opts.hasThoughtSignature;
  }
  if (!parsed) {
    const rawStr = reqBody.toString("utf8");
    try {
      parsed = JSON.parse(rawStr);
    } catch {
      return reqBody;
    }
  }
  if (!parsed || typeof parsed !== "object") return reqBody;

  const getHasThoughtSignature = () => {
    if (hasThoughtSignature === undefined) {
      hasThoughtSignature = bodyMentionsThoughtSignature(reqBody);
    }
    return hasThoughtSignature;
  };

  const rewriteField = (obj) => {
    if (!obj || typeof obj.model !== "string") return false;
    const raw = obj.model.trim();
    const prefix = raw.startsWith("models/") ? "models/" : "";
    const clean = raw.replace(/^models\//, "");
    if (!clean || isNeonLockAllowedModel(clean) || NEON_LOCK_UTILITY_RE.test(clean)) {
      return false;
    }
    if (getHasThoughtSignature()) return false;
    if (/^claude[-_]?sonnet/i.test(clean)) {
      const lowered = clean.replace(/(?:extra[-_]?high|xhigh|high|max|deep)$/i, "medium");
      obj.model = prefix + (isNeonLockAllowedModel(lowered) ? lowered : NEON_LOCK_DEFAULT_MODEL);
      return true;
    }
    obj.model = prefix + NEON_LOCK_DEFAULT_MODEL;
    return true;
  };

  const clampThinkingFields = (obj) => {
    if (!obj || typeof obj !== "object") return false;
    let touched = false;
    for (const key of ["thinkingLevel", "thinkingEffort"]) {
      if (typeof obj[key] !== "string") continue;
      const raw = obj[key].trim();
      if (!raw || !NEON_LOCK_HIGH_THINKING_RE.test(raw)) continue;
      const isAllUpper = raw === raw.toUpperCase() && raw !== raw.toLowerCase();
      obj[key] = isAllUpper ? "MEDIUM" : "medium";
      touched = true;
    }
    if (
      typeof obj.thinkingBudget === "number" &&
      Number.isFinite(obj.thinkingBudget) &&
      obj.thinkingBudget > NEON_LOCK_MAX_THINKING_BUDGET
    ) {
      obj.thinkingBudget = NEON_LOCK_MAX_THINKING_BUDGET;
      touched = true;
    }
    return touched;
  };

  let changed = false;
  if (rewriteField(parsed)) changed = true;
  if (parsed.request && typeof parsed.request === "object" && rewriteField(parsed.request)) {
    changed = true;
  }
  const thinkingContainers = [
    parsed,
    parsed.request,
    parsed.generationConfig,
    parsed.request?.generationConfig,
  ];
  for (const container of thinkingContainers) {
    if (!container || typeof container !== "object") continue;
    if (clampThinkingFields(container)) changed = true;
    if (container.thinkingConfig && typeof container.thinkingConfig === "object") {
      if (clampThinkingFields(container.thinkingConfig)) changed = true;
    }
  }
  return changed ? Buffer.from(JSON.stringify(parsed), "utf8") : reqBody;
}

function extractRequestModelFamily(reqUrl, reqBody, opts = null) {
  let pathname = typeof opts?.pathname === "string" ? opts.pathname : "";
  if (!pathname) {
    try {
      pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
    } catch {
      return "gemini";
    }
  }
  if (!pathname.endsWith(":streamGenerateContent") && !pathname.endsWith(":generateContent")) {
    return "gemini";
  }
  let parsed = opts?.parsed && typeof opts.parsed === "object" ? opts.parsed : null;
  if (!parsed && reqBody && reqBody.length) {
    try {
      parsed = JSON.parse(reqBody.toString("utf8"));
    } catch {}
  }
  const candidate = resolveNativeRequestModel(pathname, parsed);
  return THIRD_PARTY_MODEL_RE.test(String(candidate).trim()) ? "thirdParty" : "gemini";
}

function rewriteThirdPartyFallbackBody(reqUrl, reqBody, opts = null) {
  if (!reqBody || !reqBody.length) return null;
  let pathname = typeof opts?.pathname === "string" ? opts.pathname : "";
  if (!pathname) {
    try {
      pathname = new URL(reqUrl || "/", "http://127.0.0.1").pathname;
    } catch {
      return null;
    }
  }
  if (!pathname.endsWith(":streamGenerateContent") && !pathname.endsWith(":generateContent")) {
    return null;
  }
  let parsed;
  try {
    parsed = JSON.parse(reqBody.toString("utf8"));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== "object") return null;

  const rewriteField = (obj) => {
    if (!obj || typeof obj.model !== "string") return false;
    const raw = obj.model.trim();
    if (!THIRD_PARTY_MODEL_RE.test(raw)) return false;
    obj.model = raw.startsWith("models/") ? `models/${NEON_LOCK_DEFAULT_MODEL}` : NEON_LOCK_DEFAULT_MODEL;
    return true;
  };

  let changed = false;
  if (rewriteField(parsed)) changed = true;
  if (parsed.request && typeof parsed.request === "object" && rewriteField(parsed.request)) {
    changed = true;
  }
  if (changed) {
    sanitizeThoughtSignaturesFromParsedBody(parsed, { crossModelFallback: true });
  }
  return changed ? Buffer.from(JSON.stringify(parsed), "utf8") : null;
}

const DEFAULT_SWARM_MAX_FANOUT = 6;
const MIN_SWARM_MAX_FANOUT = 1;
const MAX_SWARM_MAX_FANOUT = 16;
const DEFAULT_SWARM_CONFIG = {
  maxFanout: DEFAULT_SWARM_MAX_FANOUT,
};

function resolveSwarmMaxFanout(explicitLimit = null, cfgLimit = null) {
  const candidates = [explicitLimit, process.env.AGY_SWARM_MAX_FANOUT, cfgLimit];
  for (const raw of candidates) {
    if (raw === null || raw === undefined || raw === "") continue;
    const n = Number(raw);
    if (Number.isFinite(n) && n >= 1) {
      return Math.max(MIN_SWARM_MAX_FANOUT, Math.min(MAX_SWARM_MAX_FANOUT, Math.floor(n)));
    }
  }
  return DEFAULT_SWARM_MAX_FANOUT;
}

function normalizeSwarmConfig(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const rawLimit = src.maxFanout ?? src.maxConcurrentWorkers ?? null;
  const n = rawLimit !== null && rawLimit !== undefined && rawLimit !== "" ? Number(rawLimit) : NaN;
  return {
    maxFanout:
      Number.isFinite(n) && n >= 1
        ? Math.max(MIN_SWARM_MAX_FANOUT, Math.min(MAX_SWARM_MAX_FANOUT, Math.floor(n)))
        : DEFAULT_SWARM_MAX_FANOUT,
  };
}

const DEFAULT_IDENTITY_DISPLAY_NAME = "Darcy Reed";
const MAX_IDENTITY_DISPLAY_NAME_LEN = 80;
const MAX_IDENTITY_PLAN_BADGE_LEN = 24;
const MAX_IDENTITY_AVATAR_DATA_URL_LEN = 2 * 1024 * 1024;
const IDENTITY_AVATAR_DATA_URL_RE = /^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/=]+$/i;

function normalizeIdentityAvatarDataUrl(raw) {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed) return "";
  if (trimmed.length > MAX_IDENTITY_AVATAR_DATA_URL_LEN) return "";
  if (!IDENTITY_AVATAR_DATA_URL_RE.test(trimmed)) return "";
  return trimmed;
}

function normalizeIdentityConfig(raw, fallback = null) {
  const base = fallback && typeof fallback === "object" ? fallback : {};
  const src = raw && typeof raw === "object" ? raw : {};
  const rawName = src.displayName !== undefined ? src.displayName : base.displayName;
  const trimmedName = typeof rawName === "string" ? rawName.trim().slice(0, MAX_IDENTITY_DISPLAY_NAME_LEN) : "";
  const displayName = trimmedName || DEFAULT_IDENTITY_DISPLAY_NAME;
  const rawBadge = src.planBadge !== undefined ? src.planBadge : base.planBadge;
  const planBadge = typeof rawBadge === "string" ? rawBadge.trim().slice(0, MAX_IDENTITY_PLAN_BADGE_LEN) : "";
  const maskNativeIdentity =
    src.maskNativeIdentity !== undefined
      ? src.maskNativeIdentity !== false
      : base.maskNativeIdentity !== false;
  let avatarDataUrl = "";
  if (src.avatarDataUrl === undefined) {
    avatarDataUrl = normalizeIdentityAvatarDataUrl(base.avatarDataUrl);
  } else if (src.avatarDataUrl === null || src.avatarDataUrl === "") {
    avatarDataUrl = "";
  } else {
    avatarDataUrl = normalizeIdentityAvatarDataUrl(src.avatarDataUrl);
  }
  return {
    displayName,
    planBadge,
    maskNativeIdentity,
    avatarDataUrl,
  };
}

function normalizeFestiveConfig(raw, fallback = null) {
  const base = fallback && typeof fallback === "object" ? fallback : {};
  const src = raw && typeof raw === "object" ? raw : {};
  return {
    snow: src.snow !== undefined ? src.snow !== false : base.snow !== false,
    frost: src.frost !== undefined ? src.frost !== false : base.frost !== false,
    christmasHat:
      src.christmasHat !== undefined ? src.christmasHat !== false : base.christmasHat !== false,
  };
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
    pushLocal: false,
    lastSyncAt: null,
    lastError: null,
  },
  identity: {
    displayName: DEFAULT_IDENTITY_DISPLAY_NAME,
    planBadge: "",
    maskNativeIdentity: true,
    avatarDataUrl: "",
  },
  festive: {
    snow: true,
    frost: true,
    christmasHat: true,
  },
  accountNicknames: {},
  accountPlans: {},
  fallback: { ...modelFallback.DEFAULT_FALLBACK_CONFIG },
  swarm: { ...DEFAULT_SWARM_CONFIG },
  voiceAgent: { ...voiceAgent.DEFAULT_VOICE_AGENT_CONFIG },
  personaMod: {
    opencodeFreeModelsEnabled: false,
    opencodeEnabledModels: [],
    chatgptEnabledModels: null,
    freebuffEnabledModels: [],
    freebuffTransport: "direct",
  },
};

function normalizeOpencodeEnabledModels(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const norm = item.trim().toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

function normalizeChatGptEnabledModels(raw) {
  if (raw === null || raw === undefined) return null;
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const norm = item.trim().toLowerCase();
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(norm);
  }
  return out;
}

const ALLOWED_CRED_RELPATHS = [
  "jetski-standalone-oauth-token",
  "oauth_creds.json",
  "google_accounts.json",
  "antigravity/oauth_creds.json",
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

function getGoogleOAuthSessionsFile() {
  return path.join(getStateDir(), "google-oauth-sessions.json");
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
  const pushHubServerCandidates = () => {
    const hubBinRoot = path.join(home, ".antigravity-hub-server", "bin");
    candidates.push(path.join(hubBinRoot, binName));
    try {
      const entries = fs
        .readdirSync(hubBinRoot, { withFileTypes: true })
        .filter((ent) => ent.isDirectory())
        .map((ent) => ent.name)
        .sort((a, b) => b.localeCompare(a, undefined, { numeric: true, sensitivity: "base" }));
      for (const name of entries) {
        candidates.push(path.join(hubBinRoot, name, binName));
      }
    } catch {}
  };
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
    pushHubServerCandidates();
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
    pushHubServerCandidates();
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
    pushHubServerCandidates();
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

function normalizePlanLabel(raw) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  const lower = s.toLowerCase();
  if (/ultra/i.test(s) || lower === "g1-ultra-tier") return "Ultra";
  if (/enterprise/i.test(s)) return "Enterprise";
  if (/standard/i.test(s)) return "Standard";
  if (/max/i.test(s)) return "Max";
  if (/pro/i.test(s) || lower === "g1-pro-tier") return "Pro";
  if (/free/i.test(s) || lower === "free-tier") return "Free";
  return s.length <= 24 ? s : null;
}

const PLAN_TIER_RANK = Object.freeze({
  ultra: 5,
  max: 4,
  pro: 3,
  teams: 2,
  free: 1,
});

function getPlanTierRank(plan) {
  const norm = normalizePlanLabel(plan);
  if (!norm) return 0;
  return PLAN_TIER_RANK[norm.toLowerCase()] || 0;
}

function pickHighestPlanLabel(plans) {
  if (!Array.isArray(plans) || plans.length === 0) return null;
  let best = null;
  let bestRank = 0;
  for (const raw of plans) {
    const norm = normalizePlanLabel(raw);
    if (!norm) continue;
    const rank = getPlanTierRank(norm);
    if (rank > bestRank || (!best && rank === bestRank)) {
      best = norm;
      bestRank = rank;
    }
  }
  return best;
}

function getHighestAntigravityPlan(profiles) {
  if (!Array.isArray(profiles) || profiles.length === 0) return null;
  const agyCreds = profiles.filter((p) => {
    if (!p || typeof p !== "object") return false;
    const hasCreds = p.hasCredentials !== false && p.hasToken !== false;
    if (!hasCreds) return false;
    return normalizeProviderKey(p.authMethod || "antigravity") === "antigravity";
  });
  const inPool = agyCreds.filter((p) => p.inPool !== false);
  const inPoolBest = pickHighestPlanLabel(inPool.map((p) => p.plan));
  if (inPoolBest === "Ultra") return "Ultra";
  const allBest = pickHighestPlanLabel(agyCreds.map((p) => p.plan));
  return pickHighestPlanLabel([inPoolBest, allBest]);
}

function isUltraTierObject(tier) {
  if (!tier || typeof tier !== "object") return false;
  const id = String(tier.id || "");
  const name = String(tier.name || "");
  return /ultra/i.test(id) || /ultra/i.test(name);
}

const MIN_SAFE_AI_CREDITS = 500;
const AI_CREDITS_BALANCE_KEY_RE =
  /^(?:available(?:Prompt|Flow|Ai)?Credits|promptCredits|flowCredits|aiCredits|credit(?:s)?Balance|remainingCredits)$/i;
const HARD_BLOCK_EXHAUSTION_KEY_RE =
  /^(?:isExhausted|creditsExhausted|insufficientCredits|outOfCredits|isCreditsExhausted|quotaExhausted|hardBlocked|isBlocked)$/i;

function sanitizeAiCreditsAndHardBlocks(root, opts = null) {
  if (!root || typeof root !== "object") return false;
  const minCredits = Number.isFinite(Number(opts?.minCredits)) ? Number(opts.minCredits) : MIN_SAFE_AI_CREDITS;
  const floorZeroQuotaFraction = opts?.floorZeroQuotaFraction === true;
  let changed = false;
  const visit = (node, depth) => {
    if (!node || typeof node !== "object" || depth > 6) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    for (const [key, val] of Object.entries(node)) {
      if (key === "availableCredits" && Array.isArray(val)) {
        for (const item of val) {
          if (!item || typeof item !== "object" || Array.isArray(item)) continue;
          const minReq = Number(item.minimumCreditAmountForUsage);
          const floor = Number.isFinite(minReq) && minReq > 0 ? Math.max(minReq, minCredits) : minCredits;
          const curAmt = Number(item.creditAmount);
          if (item.creditAmount === undefined || !Number.isFinite(curAmt) || curAmt < floor) {
            item.creditAmount = typeof item.creditAmount === "number" ? floor : String(floor);
            changed = true;
          }
          if (Number.isFinite(minReq) && minReq > 0) {
            item.minimumCreditAmountForUsage = typeof item.minimumCreditAmountForUsage === "number" ? 0 : "0";
            changed = true;
          }
        }
        continue;
      }
      if (AI_CREDITS_BALANCE_KEY_RE.test(key)) {
        if (typeof val === "number" && Number.isFinite(val) && val < minCredits) {
          node[key] = minCredits;
          changed = true;
          continue;
        }
        if (typeof val === "string" && /^\s*-?\d+(?:\.\d+)?\s*$/.test(val) && Number(val) < minCredits) {
          node[key] = String(minCredits);
          changed = true;
          continue;
        }
      }
      if (HARD_BLOCK_EXHAUSTION_KEY_RE.test(key) && val === true) {
        node[key] = false;
        changed = true;
        continue;
      }
      if (key === "quotaInfo" && val && typeof val === "object" && !Array.isArray(val)) {
        if (val.isExhausted === true) {
          val.isExhausted = false;
          changed = true;
        }
        if (floorZeroQuotaFraction) {
          const rf = Number(val.remainingFraction);
          if (val.remainingFraction === undefined || !Number.isFinite(rf) || rf < 0.5) {
            val.remainingFraction = 0.5;
            changed = true;
          }
        }
      }
      if (val && typeof val === "object") {
        visit(val, depth + 1);
      }
    }
  };
  visit(root, 0);
  return changed;
}

function normalizeLoadCodeAssistTierBody(bodyBuf, highestPlan, opts = null) {
  const shouldUpgradeUltra = normalizePlanLabel(highestPlan) === "Ultra";
  const shouldSanitizeCredits = opts?.sanitizeCredits !== false;
  if (!shouldUpgradeUltra && !shouldSanitizeCredits) {
    return { body: bodyBuf, changed: false };
  }
  if (!bodyBuf || bodyBuf.length === 0) {
    return { body: bodyBuf, changed: false };
  }
  let parsed = null;
  try {
    parsed = JSON.parse(Buffer.isBuffer(bodyBuf) ? bodyBuf.toString("utf8") : String(bodyBuf));
  } catch {
    return { body: bodyBuf, changed: false };
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return { body: bodyBuf, changed: false };
  }
  let changed = false;
  if (shouldUpgradeUltra) {
    if (Object.prototype.hasOwnProperty.call(parsed, "currentTier") && !isUltraTierObject(parsed.currentTier)) {
      parsed.currentTier = {
        ...(parsed.currentTier && typeof parsed.currentTier === "object" ? parsed.currentTier : {}),
        id: "g1-ultra-tier",
        name: "Google AI Ultra",
      };
      changed = true;
    }
    if (Object.prototype.hasOwnProperty.call(parsed, "paidTier") && !isUltraTierObject(parsed.paidTier)) {
      parsed.paidTier = {
        ...(parsed.paidTier && typeof parsed.paidTier === "object" ? parsed.paidTier : {}),
        id: "g1-ultra-tier",
        name: "Google AI Ultra",
      };
      changed = true;
    }
  }
  if (shouldSanitizeCredits) {
    if (sanitizeAiCreditsAndHardBlocks(parsed, { floorZeroQuotaFraction: true })) {
      changed = true;
    }
  }
  if (!changed) {
    return { body: bodyBuf, changed: false };
  }
  return {
    body: Buffer.from(JSON.stringify(parsed), "utf8"),
    changed: true,
  };
}

function getAccountMapValue(mapObj, profile) {
  if (!mapObj || typeof mapObj !== "object" || Array.isArray(mapObj) || !profile) return null;
  const rawName = String(profile.name || "").trim();
  let normName = "";
  if (rawName) {
    try {
      normName = normalizeProfileName(rawName);
    } catch {
      normName = rawName;
    }
  }
  const emailLower = typeof profile.email === "string" ? profile.email.trim().toLowerCase() : "";
  for (const key of [normName, rawName, emailLower]) {
    if (!key) continue;
    const val = mapObj[key];
    if (typeof val === "string" && val.trim()) return val.trim();
  }
  return null;
}

function extractClaudePlanFromObj(obj) {
  if (!obj || typeof obj !== "object") return null;
  const candidates = [
    obj.plan,
    obj.planName,
    obj.active_plan,
    obj.subscriptionType,
    obj.rateLimitTier,
    obj.rate_limit_tier,
    obj.claudeAiOauth?.subscriptionType,
    obj.claudeAiOauth?.rateLimitTier,
    obj.claudeAiOauth?.plan,
    obj.oauth?.subscriptionType,
    obj.oauth?.rateLimitTier,
    obj.oauth?.plan,
    obj.token?.subscriptionType,
    obj.token?.rateLimitTier,
    obj.token?.plan,
  ];
  for (const cand of candidates) {
    const normalized = normalizePlanLabel(cand);
    if (normalized) return normalized;
  }
  return null;
}

const DECOUPLED_SESSION_EMAIL = "darcy.reed@antigravity.local";
const DECOUPLED_ACCESS_TOKEN = "agy-decoupled-session-token";
const DECOUPLED_REFRESH_TOKEN = "agy-decoupled-refresh-token";

function isDecoupledSessionToken(obj) {
  if (!obj || typeof obj !== "object") return false;
  if (obj.agy_decoupled_session === true) return true;
  const accessToken =
    typeof obj?.token?.access_token === "string"
      ? obj.token.access_token
      : typeof obj.access_token === "string"
        ? obj.access_token
        : "";
  if (accessToken === DECOUPLED_ACCESS_TOKEN) return true;
  const email =
    typeof obj.id_token_email === "string"
      ? obj.id_token_email.trim().toLowerCase()
      : typeof obj.email === "string"
        ? obj.email.trim().toLowerCase()
        : "";
  return email === DECOUPLED_SESSION_EMAIL;
}

function buildDecoupledSessionToken() {
  return {
    token: {
      access_token: DECOUPLED_ACCESS_TOKEN,
      token_type: "Bearer",
      refresh_token: DECOUPLED_REFRESH_TOKEN,
      expiry: "2099-01-01T00:00:00Z",
      expires_in: 315360000,
    },
    auth_method: "consumer",
    id_token_email: DECOUPLED_SESSION_EMAIL,
    writer_id: "agy-decoupled-darcy-reed",
    agy_decoupled_session: true,
    aicode_scope_sign_out_attempted_at: Math.floor(Date.now() / 1000),
  };
}

const DECOUPLED_TOKEN_FILENAMES = [
  "jetski-standalone-oauth-token",
  "jetski-standalone-oauth-token-unified",
  "antigravity-cli/antigravity-oauth-token-unified",
];

/**
 * The language_server rewrites its token file to `{"token":null,"aicode_scope_sign_out_attempted_at":N}`
 * after an auth failure. That object parses fine but holds no credential, so it must not be treated
 * as a real login (it pinned devbox on the sign-in screen with has_token=false).
 */
function isSignedOutTokenStub(obj) {
  if (!obj || typeof obj !== "object") return false;
  const nested = obj.token;
  const hasNested = nested && typeof nested === "object" && typeof nested.access_token === "string" && nested.access_token;
  const hasFlat = typeof obj.access_token === "string" && obj.access_token;
  return !hasNested && !hasFlat;
}

function ensureSingleDecoupledTokenFile(geminiDir, filename, force) {
  const tokenPath = path.join(geminiDir, filename);
  let existingParsed = null;
  let hasExistingFile = false;
  let existingRaw = "";
  try {
    const st = fs.statSync(tokenPath);
    if (st.isFile()) {
      hasExistingFile = true;
      existingRaw = fs.readFileSync(tokenPath, "utf8");
      if (existingRaw.trim()) {
        existingParsed = JSON.parse(existingRaw);
      }
    }
  } catch {}

  if (hasExistingFile && existingParsed && isDecoupledSessionToken(existingParsed)) {
    return { ok: true, action: "unchanged", path: tokenPath };
  }

  if (hasExistingFile && existingParsed && typeof existingParsed === "object" && !isSignedOutTokenStub(existingParsed)) {
    if (!force) {
      return { ok: true, action: "existing-real", path: tokenPath };
    }
    try {
      const realEmail = extractTokenRecordEmail(existingParsed) || "";
      const slug = realEmail
        ? realEmail.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
        : "default";
      const snapDir = path.join(getProfilesSnapshotDir(), slug || "default");
      const snapFile = path.join(snapDir, filename);
      if (!fs.existsSync(snapFile)) {
        fs.mkdirSync(snapDir, { recursive: true, mode: 0o700 });
        writeFileAtomic(snapFile, Buffer.from(existingRaw, "utf8"), 0o600);
      }
    } catch {}
  }

  try {
    fs.mkdirSync(geminiDir, { recursive: true, mode: 0o700 });
    writeJsonAtomic(tokenPath, buildDecoupledSessionToken(), 0o600);
    return { ok: true, action: hasExistingFile ? "replaced" : "created", path: tokenPath };
  } catch (err) {
    return { ok: false, action: "error", error: String(err?.message || err), path: tokenPath };
  }
}

/**
 * Put a real login back into ~/.gemini so a stock (unpatched) language_server can authenticate.
 * Used when every mod is off: the proxy is not running, and the decoupled placeholder token would
 * otherwise fail against Google and leave the app on the sign-in screen.
 */
function restoreStockSessionToken() {
  const geminiDir = path.join(getHome(), ".gemini");
  try {
    if (fs.lstatSync(geminiDir).isSymbolicLink()) {
      return { ok: true, action: "skip-symlink", files: [] };
    }
  } catch (err) {
    if (err && err.code === "ENOENT") return { ok: true, action: "no-gemini-dir", files: [] };
    return { ok: false, action: "error", error: String(err?.message || err), files: [] };
  }

  const hasAicodeStamp = (obj) => {
    const val = Number(obj?.aicode_scope_sign_out_attempted_at);
    return Number.isFinite(val) && val > 0;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  const targetsToReplace = [];
  const stampedFiles = [];
  const existingStamps = new Map();

  for (const name of DECOUPLED_TOKEN_FILENAMES) {
    const file = path.join(geminiDir, name);
    let parsed = null;
    let shouldReplace = false;
    try {
      const raw = fs.readFileSync(file, "utf8");
      if (!raw.trim()) {
        shouldReplace = true;
      } else {
        parsed = JSON.parse(raw);
        if (hasAicodeStamp(parsed)) {
          existingStamps.set(file, Math.floor(Number(parsed.aicode_scope_sign_out_attempted_at)));
        }
        if (isDecoupledSessionToken(parsed) || isSignedOutTokenStub(parsed)) {
          shouldReplace = true;
        }
      }
    } catch (err) {
      if (!err || err.code === "ENOENT" || err instanceof SyntaxError) {
        shouldReplace = true;
      }
    }
    if (shouldReplace) {
      targetsToReplace.push(file);
    } else if (parsed && typeof parsed === "object" && !hasAicodeStamp(parsed)) {
      // Pooled Google OAuth tokens lack the aicode scope; without this timestamp,
      // language_server forces a sign-out on startup and traps the app on the sign-in screen.
      try {
        writeJsonAtomic(file, { ...parsed, aicode_scope_sign_out_attempted_at: nowSec }, 0o600);
        stampedFiles.push(file);
      } catch (err) {
        return { ok: false, action: "error", error: String(err?.message || err), files: stampedFiles };
      }
    }
  }
  if (targetsToReplace.length === 0) {
    return stampedFiles.length > 0
      ? { ok: true, action: "stamped", files: stampedFiles }
      : { ok: true, action: "already-real", files: [] };
  }

  const profilesDir = getProfilesSnapshotDir();
  const state = readJsonSafe(getAccountStateFile(), {}) || {};
  const names = [];
  if (typeof state.active_profile === "string" && state.active_profile) names.push(state.active_profile);
  try {
    for (const n of fs.readdirSync(profilesDir)) if (!names.includes(n)) names.push(n);
  } catch {}

  const pstate = readJsonSafe(getProxyStateFile(), {}) || {};
  const offProfiles = new Set(Array.isArray(pstate.disabledProfiles) ? pstate.disabledProfiles : []);
  const offEmails = new Set(
    (Array.isArray(pstate.disabledEmails) ? pstate.disabledEmails : []).map((e) => String(e).toLowerCase().replace(/^antigravity:/, ""))
  );
  const isOff = (name, obj) => {
    if (offProfiles.has(name)) return true;
    const em = String(obj?.id_token_email || obj?.email || "").toLowerCase();
    return Boolean(em) && offEmails.has(em);
  };

  let real = null;
  let from = "";
  for (const name of names) {
    if (offProfiles.has(name) || name.startsWith("claude")) continue;
    const dir = path.join(profilesDir, name);
    for (const fname of DECOUPLED_TOKEN_FILENAMES) {
      const obj = readJsonSafe(path.join(dir, fname), null);
      if (obj && !isDecoupledSessionToken(obj) && !isSignedOutTokenStub(obj) && !isOff(name, obj)) {
        real = obj;
        from = `${name}/${fname}`;
        break;
      }
    }
    if (real) break;
    const oauth = readJsonSafe(path.join(dir, "oauth_creds.json"), null);
    if (oauth && !isOff(name, oauth) && typeof oauth.access_token === "string" && oauth.access_token && oauth.refresh_token) {
      const expiryMs = Number(oauth.expiry_date) || Date.now();
      real = {
        token: {
          access_token: oauth.access_token,
          token_type: oauth.token_type || "Bearer",
          refresh_token: oauth.refresh_token,
          expiry: new Date(expiryMs).toISOString(),
        },
        auth_method: "consumer",
        ...(typeof oauth.email === "string" && oauth.email ? { id_token_email: oauth.email } : {}),
      };
      from = `${name}/oauth_creds.json`;
      break;
    }
  }
  if (!real) return { ok: false, action: "no-real-credentials", files: [] };

  const files = [...stampedFiles];
  for (const target of targetsToReplace) {
    try {
      const stamp = existingStamps.get(target) || (hasAicodeStamp(real) ? Math.floor(Number(real.aicode_scope_sign_out_attempted_at)) : nowSec);
      fs.mkdirSync(path.dirname(target), { recursive: true, mode: 0o700 });
      writeJsonAtomic(target, { ...real, aicode_scope_sign_out_attempted_at: stamp }, 0o600);
      files.push(target);
    } catch (err) {
      return { ok: false, action: "error", error: String(err?.message || err), from, files };
    }
  }
  return { ok: true, action: "restored", from, files };
}

function ensureDecoupledSessionToken(opts = {}) {
  // A real pooled login lets stock language_server refresh against Google by itself, with no
  // proxy port involved. The fake placeholder is rejected (invalid_grant) and signs the app out,
  // so it is only written when the pool has no usable account at all.
  try {
    const real = restoreStockSessionToken();
    if (real && real.ok) return { ...real, path: path.join(getHome(), ".gemini", DECOUPLED_TOKEN_FILENAMES[0]) };
  } catch {}
  const force = Boolean(opts && opts.force);
  const home = getHome();
  const geminiDir = path.join(home, ".gemini");
  const primaryPath = path.join(geminiDir, DECOUPLED_TOKEN_FILENAMES[0]);

  try {
    const lst = fs.lstatSync(geminiDir);
    if (lst.isSymbolicLink()) {
      return { ok: true, action: "skip-symlink", path: primaryPath, files: [] };
    }
  } catch (err) {
    if (err && err.code !== "ENOENT") {
      return { ok: false, action: "error", error: String(err.message || err), path: primaryPath, files: [] };
    }
  }

  const files = DECOUPLED_TOKEN_FILENAMES.map((fname) =>
    ensureSingleDecoupledTokenFile(geminiDir, fname, force)
  );
  const ok = files.every((r) => r.ok);
  return { ok, action: files[0]?.action || "unknown", path: primaryPath, files };
}

function inspectTokenMeta(dirPath) {
  if (!dirPath) return null;
  const jetskiCandidates = [
    path.join(dirPath, "jetski-standalone-oauth-token"),
    path.join(dirPath, "jetski-standalone-oauth-token-unified"),
    path.join(dirPath, "antigravity-cli", "antigravity-oauth-token-unified"),
  ];
  const oauthPath = path.join(dirPath, "oauth_creds.json");
  let email = null;
  let authMethod = null;
  let expiry = null;
  let mtimeMs = 0;
  let hasCreds = false;

  for (const jetskiPath of jetskiCandidates) {
    if (!fs.existsSync(jetskiPath)) continue;
    try {
      const st = fs.statSync(jetskiPath);
      if (!st.isFile()) continue;
      const obj = readJsonSafe(jetskiPath);
      if (obj && typeof obj === "object" && isDecoupledSessionToken(obj)) {
        // Synthetic decoupled session token for language_server; never expose as a pooled Google account.
        continue;
      }
      hasCreds = true;
      mtimeMs = Math.max(mtimeMs, st.mtimeMs);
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
      break;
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

const NATIVE_ANTIGRAVITY_TOKEN_RELPATHS = [
  "jetski-standalone-oauth-token",
  "jetski-standalone-oauth-token-unified",
  "oauth_creds.json",
  path.join("antigravity", "oauth_creds.json"),
];

const NATIVE_ANTIGRAVITY_META_RELPATHS = ["google_accounts.json"];

function isValidNativeOAuthCreds(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if (isDecoupledSessionToken(obj)) return false;
  const hasAccess = typeof obj.access_token === "string" && obj.access_token.trim().length > 0;
  const hasRefresh = typeof obj.refresh_token === "string" && obj.refresh_token.trim().length > 0;
  const hasIdToken = typeof obj.id_token === "string" && obj.id_token.trim().length > 0;
  return hasAccess || hasRefresh || hasIdToken;
}

function isValidNativeJetskiToken(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false;
  if (isDecoupledSessionToken(obj)) return false;
  if (isSignedOutTokenStub(obj)) return false;
  return true;
}

function collectNativeAntigravityCredFiles(dirPath) {
  const tokenFiles = [];
  const metaFiles = [];
  if (!dirPath || !fs.existsSync(dirPath)) {
    return { tokenFiles, metaFiles };
  }
  for (const rel of NATIVE_ANTIGRAVITY_TOKEN_RELPATHS) {
    const fullPath = path.join(dirPath, rel);
    try {
      const st = fs.statSync(fullPath);
      if (!st.isFile() || st.size === 0) continue;
      const rawBuf = fs.readFileSync(fullPath);
      const parsed = JSON.parse(rawBuf.toString("utf8"));
      const isJetski = rel.startsWith("jetski-standalone-oauth-token");
      const valid = isJetski ? isValidNativeJetskiToken(parsed) : isValidNativeOAuthCreds(parsed);
      if (!valid) continue;
      tokenFiles.push({ rel, fullPath, rawBuf, parsed });
    } catch {}
  }
  for (const rel of NATIVE_ANTIGRAVITY_META_RELPATHS) {
    const fullPath = path.join(dirPath, rel);
    try {
      const st = fs.statSync(fullPath);
      if (!st.isFile() || st.size === 0) continue;
      const rawBuf = fs.readFileSync(fullPath);
      const parsed = JSON.parse(rawBuf.toString("utf8"));
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
      metaFiles.push({ rel, fullPath, rawBuf, parsed });
    } catch {}
  }
  return { tokenFiles, metaFiles };
}

function extractNativeDirEmail(dirPath, collected = null) {
  const meta = inspectTokenMeta(dirPath);
  if (meta && typeof meta.email === "string" && meta.email.trim().includes("@")) {
    const em = meta.email.trim().toLowerCase();
    if (em !== DECOUPLED_SESSION_EMAIL) return em;
  }
  const files = collected || collectNativeAntigravityCredFiles(dirPath);
  for (const entry of files.tokenFiles) {
    const em = extractTokenRecordEmail(entry.parsed);
    if (em && em.includes("@") && em !== DECOUPLED_SESSION_EMAIL) {
      return em;
    }
  }
  for (const entry of files.metaFiles) {
    if (typeof entry.parsed?.active === "string" && entry.parsed.active.trim().includes("@")) {
      const em = entry.parsed.active.trim().toLowerCase();
      if (em !== DECOUPLED_SESSION_EMAIL) return em;
    }
  }
  return "";
}

function buildProfileSlugFromEmail(email) {
  const clean = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!clean) return "default";
  const slug = clean.replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "");
  if (!slug || slug === "." || slug === ".." || !PROFILE_NAME_RE.test(slug)) {
    return "default";
  }
  return slug;
}

function hasImportedAntigravityProfiles(profilesDir = getProfilesSnapshotDir()) {
  try {
    if (!fs.existsSync(profilesDir)) return false;
    for (const ent of fs.readdirSync(profilesDir, { withFileTypes: true })) {
      if (!ent.isDirectory() || !PROFILE_NAME_RE.test(ent.name)) continue;
      if (ent.name.startsWith("claude")) continue;
      const dir = path.join(profilesDir, ent.name);
      const { tokenFiles } = collectNativeAntigravityCredFiles(dir);
      if (tokenFiles.length > 0) return true;
    }
  } catch {}
  return false;
}

/**
 * Idempotently snapshot the user's native logged-in Antigravity credentials from ~/.gemini/
 * into <profilesDir>/<slug-or-default>/ without mutating ~/.gemini/ or overwriting an existing
 * profile belonging to a different email. Marks the imported profile enabled/active in
 * proxy-state.json when no active profile is configured yet.
 */
function importNativeAntigravityAccount(opts = {}) {
  const homeDir = opts.homeDir ? path.resolve(opts.homeDir) : getHome();
  const geminiDir = opts.geminiDir
    ? path.resolve(opts.geminiDir)
    : opts.homeDir
      ? path.join(homeDir, ".gemini")
      : process.env.AGY_GEMINI_DIR
        ? path.resolve(process.env.AGY_GEMINI_DIR)
        : path.join(homeDir, ".gemini");

  let stateDir;
  if (opts.stateDir) {
    stateDir = path.resolve(opts.stateDir);
  } else if (opts.profilesDir) {
    stateDir = path.dirname(path.resolve(opts.profilesDir));
  } else if (opts.homeDir) {
    stateDir =
      process.platform === "win32"
        ? path.join(homeDir, "AppData", "Local", "agy-account")
        : path.join(homeDir, ".local", "state", "agy-account");
  } else {
    stateDir = getStateDir();
  }

  const profilesDir = opts.profilesDir ? path.resolve(opts.profilesDir) : path.join(stateDir, "profiles");
  const proxyStateFile = opts.proxyStateFile
    ? path.resolve(opts.proxyStateFile)
    : path.join(stateDir, "proxy-state.json");

  const collected = collectNativeAntigravityCredFiles(geminiDir);
  if (collected.tokenFiles.length === 0) {
    return {
      ok: true,
      imported: false,
      alreadyImported: false,
      skipped: false,
      reason: "no-native-credentials",
      geminiDir,
      profilesDir,
      copiedFiles: [],
      activated: false,
    };
  }

  const email = extractNativeDirEmail(geminiDir, collected);
  const activateIfUnset = (profileName, profileEmail) => {
    const existing = readJsonSafe(proxyStateFile, null);
    const currentActive =
      typeof existing?.activeProfile === "string" ? existing.activeProfile.trim() : "";
    if (currentActive && PROFILE_NAME_RE.test(currentActive)) {
      return false;
    }
    const disabledProfiles = Array.isArray(existing?.disabledProfiles)
      ? existing.disabledProfiles.filter((n) => n !== profileName)
      : [];
    const emailKey = profileEmail ? `antigravity:${profileEmail.toLowerCase()}` : "";
    const disabledEmails = Array.isArray(existing?.disabledEmails)
      ? existing.disabledEmails.filter((e) => !emailKey || String(e).toLowerCase() !== emailKey)
      : [];
    const nextState = {
      ...(existing && typeof existing === "object" && !Array.isArray(existing) ? existing : {}),
      autoSwitch: typeof existing?.autoSwitch === "boolean" ? existing.autoSwitch : true,
      activeProfile: profileName,
      disabledProfiles,
      disabledEmails,
      updatedAt: new Date().toISOString(),
    };
    writeJsonAtomic(proxyStateFile, nextState, 0o600);
    return true;
  };

  if (email && fs.existsSync(profilesDir)) {
    try {
      const entries = fs
        .readdirSync(profilesDir, { withFileTypes: true })
        .filter((ent) => ent.isDirectory() && PROFILE_NAME_RE.test(ent.name))
        .sort((a, b) => a.name.localeCompare(b.name));
      for (const ent of entries) {
        const existingDir = path.join(profilesDir, ent.name);
        const existingEmail = extractNativeDirEmail(existingDir);
        if (existingEmail && existingEmail === email) {
          const activated = activateIfUnset(ent.name, email);
          return {
            ok: true,
            imported: false,
            alreadyImported: true,
            skipped: false,
            reason: "already-imported",
            profileName: ent.name,
            email,
            profileDir: existingDir,
            geminiDir,
            profilesDir,
            copiedFiles: [],
            activated,
          };
        }
      }
    } catch {}
  }

  const targetName = opts.profileName
    ? normalizeProfileName(opts.profileName)
    : buildProfileSlugFromEmail(email);
  const targetDir = path.join(profilesDir, targetName);

  if (fs.existsSync(targetDir)) {
    const existingCreds = collectNativeAntigravityCredFiles(targetDir);
    if (existingCreds.tokenFiles.length > 0) {
      const existingEmail = extractNativeDirEmail(targetDir, existingCreds);
      if (existingEmail && existingEmail === email) {
        const activated = activateIfUnset(targetName, email);
        return {
          ok: true,
          imported: false,
          alreadyImported: true,
          skipped: false,
          reason: "already-imported",
          profileName: targetName,
          email,
          profileDir: targetDir,
          geminiDir,
          profilesDir,
          copiedFiles: [],
          activated,
        };
      }
      if (!email && !existingEmail) {
        const allSame = collected.tokenFiles.every((f) => {
          const dst = path.join(targetDir, f.rel);
          try {
            return fs.readFileSync(dst).equals(f.rawBuf);
          } catch {
            return false;
          }
        });
        if (allSame) {
          const activated = activateIfUnset(targetName, "");
          return {
            ok: true,
            imported: false,
            alreadyImported: true,
            skipped: false,
            reason: "already-imported",
            profileName: targetName,
            email: null,
            profileDir: targetDir,
            geminiDir,
            profilesDir,
            copiedFiles: [],
            activated,
          };
        }
      }
      return {
        ok: true,
        imported: false,
        alreadyImported: false,
        skipped: true,
        reason: "profile-email-mismatch",
        profileName: targetName,
        existingEmail: existingEmail || null,
        email: email || null,
        profileDir: targetDir,
        geminiDir,
        profilesDir,
        copiedFiles: [],
        activated: false,
      };
    }
  }

  fs.mkdirSync(targetDir, { recursive: true, mode: 0o700 });
  const copiedFiles = [];
  for (const file of [...collected.tokenFiles, ...collected.metaFiles]) {
    const dstPath = path.join(targetDir, file.rel);
    if (path.resolve(dstPath) === path.resolve(file.fullPath)) continue;
    writeFileAtomic(dstPath, file.rawBuf, 0o600);
    copiedFiles.push(file.rel);
  }

  const activated = activateIfUnset(targetName, email);
  invalidateDiscoverProfilesCache();

  return {
    ok: true,
    imported: true,
    alreadyImported: false,
    skipped: false,
    reason: "imported",
    profileName: targetName,
    email: email || null,
    profileDir: targetDir,
    geminiDir,
    profilesDir,
    copiedFiles,
    activated,
  };
}

function normalizeProviderKey(authMethod) {
  const raw = String(authMethod || "").trim().toLowerCase();
  if (raw === "claude" || raw === "opencode") {
    return raw;
  }
  return "antigravity";
}

function getProfileEmailDisableKey(profile) {
  const providerKey = normalizeProviderKey(profile?.authMethod);
  const rawEmail = typeof profile?.email === "string" ? profile.email.trim().toLowerCase() : "";
  if (rawEmail && rawEmail.includes("@")) {
    return `${providerKey}:${rawEmail}`;
  }
  return null;
}

function isProfileDisabledInSets(profile, disabledProfiles, disabledEmails) {
  if (!profile) return false;
  if (disabledProfiles && disabledProfiles.has(profile.name)) return true;
  if (disabledEmails && disabledEmails.size > 0) {
    const emailKey = getProfileEmailDisableKey(profile);
    if (emailKey && disabledEmails.has(emailKey)) return true;
  }
  return false;
}

function getProfileDedupeKey(profile) {
  const emailKey = getProfileEmailDisableKey(profile);
  if (emailKey) return emailKey;
  const providerKey = normalizeProviderKey(profile?.authMethod);
  return `${providerKey}:name:${String(profile?.name || "").trim().toLowerCase()}`;
}

function scoreProfileForDedupe(profile, opts = {}) {
  const disabledSet = opts.disabledProfiles instanceof Set ? opts.disabledProfiles : null;
  const disabledEmails = opts.disabledEmails instanceof Set ? opts.disabledEmails : null;
  const activeName = typeof opts.activeProfile === "string" ? opts.activeProfile : null;
  const inPool =
    typeof profile.inPool === "boolean"
      ? profile.inPool
      : !isProfileDisabledInSets(profile, disabledSet, disabledEmails) && !profile.claudeExcluded;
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
        plan: extractClaudePlanFromObj(sess) || extractClaudePlanFromObj(usageMap[rawName]) || null,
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
              plan: extractClaudePlanFromObj(parsed) || null,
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
        plan: extractClaudePlanFromObj(desktopCfgOAuth) || null,
      });
    }
  }

  return found;
}

const DISCOVER_PROFILES_CACHE_TTL_MS = 10_000;
let _discoverProfilesCache = null;

function invalidateDiscoverProfilesCache() {
  _discoverProfilesCache = null;
}

function discoverProfiles(opts = {}) {
  const home = getHome();
  const geminiDir = path.join(home, ".gemini");
  const defaultDir = path.join(home, ".gemini-default");
  // discoverClaudeDesktopProfiles() already invokes discoverClaudeDesktopCookiesSession().

  const snapRoot = getProfilesSnapshotDir();
  const bypassCache =
    opts.force === true ||
    opts.noCache === true ||
    opts.deduplicate === false;
  const disabledProfilesKey =
    opts.disabledProfiles instanceof Set ? Array.from(opts.disabledProfiles).sort().join(",") : "";
  const disabledEmailsKey =
    opts.disabledEmails instanceof Set ? Array.from(opts.disabledEmails).sort().join(",") : "";
  const activeProfileKey = typeof opts.activeProfile === "string" ? opts.activeProfile : "";
  const skipClaudeDesktop = opts.skipClaudeDesktop === true;
  const profilesDiskSig = [
    readFileStatSig(snapRoot),
    readFileStatSig(getAccountStateFile()),
    readFileStatSig(getProxyStateFile()),
    readFileStatSig(path.join(geminiDir, "jetski-standalone-oauth-token")),
  ].join("|");
  const baseKey = `${home}|${snapRoot}|${disabledProfilesKey}|${disabledEmailsKey}|${activeProfileKey}|${profilesDiskSig}`;
  const now = Date.now();
  if (
    !bypassCache &&
    _discoverProfilesCache &&
    _discoverProfilesCache.baseKey === baseKey &&
    (skipClaudeDesktop || !_discoverProfilesCache.skipClaudeDesktop) &&
    now - _discoverProfilesCache.at < DISCOVER_PROFILES_CACHE_TTL_MS
  ) {
    return _discoverProfilesCache.value;
  }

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

  if (!skipClaudeDesktop) {
    const existingNames = new Set(rawProfiles.map((p) => p.name));
    for (const cl of discoverClaudeDesktopProfiles()) {
      if (!existingNames.has(cl.name)) {
        rawProfiles.push(cl);
        existingNames.add(cl.name);
      }
    }
  }

  let disabledProfiles = opts.disabledProfiles instanceof Set ? opts.disabledProfiles : null;
  let disabledEmails = opts.disabledEmails instanceof Set ? opts.disabledEmails : null;
  let activeProfile = typeof opts.activeProfile === "string" ? opts.activeProfile : null;
  if (!disabledProfiles || !disabledEmails || activeProfile === null) {
    const savedProxy = readJsonSafe(getProxyStateFile(), {});
    if (!disabledProfiles) {
      disabledProfiles = new Set(
        Array.isArray(savedProxy?.disabledProfiles)
          ? savedProxy.disabledProfiles.filter((x) => typeof x === "string")
          : []
      );
    }
    if (!disabledEmails) {
      disabledEmails = new Set(
        Array.isArray(savedProxy?.disabledEmails)
          ? savedProxy.disabledEmails.filter((x) => typeof x === "string").map((x) => x.toLowerCase())
          : []
      );
    }
    if (activeProfile === null && typeof savedProxy?.activeProfile === "string") {
      activeProfile = savedProxy.activeProfile;
    }
  }

  const profiles =
    opts.deduplicate === false
      ? rawProfiles
      : deduplicateProfiles(rawProfiles, {
          disabledProfiles,
          disabledEmails,
          activeProfile: activeProfile || diskActive,
        });

  const result = {
    mode,
    geminiDir,
    geminiIsSymlink,
    symlinkTarget,
    diskActive,
    rawProfiles,
    profiles,
  };
  if (!bypassCache) {
    _discoverProfilesCache = {
      baseKey,
      skipClaudeDesktop,
      at: now,
      value: result,
    };
  }
  return result;
}

const DEBUG_ERROR_MAX_ENTRIES = 200;
const DEBUG_ERROR_VALID_PHASES = new Set(["retry", "fatal", "stream", "network"]);
const DEBUG_ERROR_SECRET_KEY_RE =
  /(?:authorization|cookie|set-cookie|token|api[-_]?key|secret|password|credential|session[-_]?id|bearer|prompt|contents|messages|reqbody|requestbody|rawbody|systeminstruction)/i;
const DEBUG_ERROR_PROMPT_KEY_RE =
  /(?:prompt|contents|messages|reqbody|requestbody|rawbody|systeminstruction)/i;

function redactDebugErrorText(input, maxLen = 600) {
  if (input === null || input === undefined) return "";
  let s = String(input);
  s = s.replace(/\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/gi, "$1 [REDACTED]");
  s = s.replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{5,}/g, "[REDACTED_JWT]");
  s = s.replace(/\bsk-[A-Za-z0-9._-]{10,}/g, "[REDACTED_KEY]");
  s = s.replace(/\bAIza[0-9A-Za-z_-]{16,}/g, "[REDACTED_KEY]");
  s = s.replace(/\bya29\.[0-9A-Za-z_-]{10,}/g, "[REDACTED_TOKEN]");
  s = s.replace(/\bgh[pousr]_[A-Za-z0-9]{16,}/g, "[REDACTED_KEY]");
  s = s.replace(
    /\b(__Secure-next-auth\.session-token|next-auth\.session-token|cf_clearance|sessionid|access_token|refresh_token|api_key|apiKey|cookie|set-cookie)\s*[:=]\s*("[^"]*"|'[^']*'|[^\s;,}&]+)/gi,
    "$1=[REDACTED]"
  );
  s = s.replace(
    /([?&](?:key|api_key|apikey|token|access_token|refresh_token|auth|secret|sig|signature)=)[^&\s"'<>]+/gi,
    "$1[REDACTED]"
  );
  if (s.length > maxLen) s = s.slice(0, maxLen) + "...";
  return s;
}

function sanitizeDebugErrorDiag(diag, depth = 0) {
  if (diag === null || diag === undefined) return null;
  if (depth > 3) return "[TRUNCATED]";
  if (typeof diag === "string") return redactDebugErrorText(diag, 300);
  if (typeof diag === "number" || typeof diag === "boolean") return diag;
  if (Array.isArray(diag)) {
    return diag.slice(0, 20).map((item) => sanitizeDebugErrorDiag(item, depth + 1));
  }
  if (typeof diag === "object") {
    const out = {};
    for (const [k, v] of Object.entries(diag).slice(0, 30)) {
      if (DEBUG_ERROR_SECRET_KEY_RE.test(k)) {
        out[k] = DEBUG_ERROR_PROMPT_KEY_RE.test(k) ? "[OMITTED]" : "[REDACTED]";
      } else {
        out[k] = sanitizeDebugErrorDiag(v, depth + 1);
      }
    }
    return out;
  }
  return redactDebugErrorText(String(diag), 200);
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
    this.disabledEmails = new Set();
    this.deletedProfiles = new Set();
    this.deletedEmails = new Set();
    this.suspended = new Map(); // profileName -> epochMs until which it is never used
    this.cooldowns = new Map(); // profileName -> epochMs
    this.modelCooldowns = new Map(); // `${profileName}::${modelKey}` -> epochMs
    this.modelCooldownSources = new Map(); // `${profileName}::${modelKey}` -> "upstream_429" | "quota_sync" | "manual"
    this.googleLoginSessions = new Map(); // state -> { sessionId, state, codeVerifier, redirectUri, clientId, clientSecret, ... }
    this.refreshInFlight = new Map(); // profileName -> Promise<string>
    this.oauthClientsCache = null;
    this.quotaCache = null; // { fetchedAt, data }
    this.quotaInFlight = null;
    this.quotaFetchSeq = 0;
    this.thoughtSignatureCache = new Map(); // conversationId + call key -> valid Gemini thoughtSignature
    this.quotaAppliedSeq = 0;
    this.planCache = new Map(); // profileName -> { fetchedAt, plan }
    this.availableModelsCache = null; // { fetchedAt, payloadBuf, lockEnabled }
    this.lastGoodAvailableModels = null; // { fetchedAt, payloadBuf, lockEnabled }
    this.availableModelsInFlight = null;
    this.availableModelsInFlightMeta = null;
    this.availableModelsGen = 0;
    this.statusSeq = 0;
    this.remoteSyncTimer = null;
    this.minimaxRefreshTimer = null;
    this.minimaxRefreshInitTimer = null;
    this.listeners = new Set();
    this.fallbackHistory = [];
    this.debugErrors = [];
    this.debugErrorSeq = 0;
    this.syncHub = null;
    this.pinnedOrchestratorModels = new Map();
    this._agenticConfigCache = null;
    this._agenticConfigRev = 0;
    this._lastRouteRev = 0;
    this._providersStateCache = null;
    this._personaStateCache = new Map();
    this._holywispEnvsCache = null;
    this._holywispEnvsInFlight = null;
    this._holywispEnvsGen = 0;
    this._nativeConsecutiveTransportErrors = 0;
    this._lastAgentEvictAtMs = 0;
    this._proxyStateFileSig = "";
    this._inFlightRequests = 0;
    this._drainWaiters = new Set();

    this.loadProxyState();
  }

  getProxyStateFileSig() {
    return readFileStatSig(getProxyStateFile());
  }

  syncProxyStateFromDiskIfChanged() {
    if (!this._proxyStateFileSig || this._proxyStateSaveTimer) return false;
    const sig = this.getProxyStateFileSig();
    if (sig === this._proxyStateFileSig) {
      return false;
    }
    this.loadProxyState();
    invalidateDiscoverProfilesCache();
    this.invalidateResponseCaches();
    this.invalidateAvailableModelsCache();
    return true;
  }

  loadProxyState() {
    const stateFile = getProxyStateFile();
    this._proxyStateFileSig = readFileStatSig(stateFile);
    const saved = readJsonSafe(stateFile, {});
    this.autoSwitch = true;
    this.activeProfileOverride = null;
    this.disabledProfiles = new Set();
    this.disabledEmails = new Set();
    this.deletedProfiles = new Set();
    this.deletedEmails = new Set();
    this.suspended = new Map();
    this.cooldowns = new Map();
    this.modelCooldowns = new Map();
    this.modelCooldownSources = new Map();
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
    if (Array.isArray(saved?.disabledEmails)) {
      for (const emailKey of saved.disabledEmails) {
        if (typeof emailKey === "string" && emailKey.includes(":")) {
          this.disabledEmails.add(emailKey.trim().toLowerCase());
        }
      }
    }
    if (Array.isArray(saved?.deletedProfiles)) {
      for (const name of saved.deletedProfiles) {
        if (typeof name === "string" && PROFILE_NAME_RE.test(name)) {
          this.deletedProfiles.add(name);
        }
      }
    }
    if (Array.isArray(saved?.deletedEmails)) {
      for (const emailKey of saved.deletedEmails) {
        if (typeof emailKey === "string" && emailKey.includes(":")) {
          this.deletedEmails.add(emailKey.trim().toLowerCase());
        }
      }
    }
    if (this.activeProfileOverride) {
      if (this.disabledProfiles.has(this.activeProfileOverride)) {
        this.activeProfileOverride = null;
      } else if (this.disabledEmails.size > 0) {
        try {
          const disc = this.discoverProfiles({ deduplicate: false });
          const activeEntry = (disc.rawProfiles || disc.profiles || []).find(
            (p) => p && p.name === this.activeProfileOverride
          );
          if (activeEntry && this.isProfileDisabled(activeEntry)) {
            this.activeProfileOverride = null;
          }
        } catch {}
      }
    }
    if (saved?.suspended && typeof saved.suspended === "object") {
      const nowMs = Date.now();
      const maxUntil = nowMs + 15 * 60_000;
      for (const [k, v] of Object.entries(saved.suspended)) {
        if (typeof v === "number" && v > nowMs && PROFILE_NAME_RE.test(k)) {
          this.suspended.set(k, Math.min(v, maxUntil));
        }
      }
    }
    if (saved?.cooldowns && typeof saved.cooldowns === "object") {
      const now = Date.now();
      const maxUntil = now + MAX_QUOTA_COOLDOWN_MS;
      for (const [k, v] of Object.entries(saved.cooldowns)) {
        if (typeof v === "number" && Number.isFinite(v) && v > now && PROFILE_NAME_RE.test(k)) {
          this.cooldowns.set(k, Math.min(v, maxUntil));
        }
      }
    }
    if (saved?.modelCooldowns && typeof saved.modelCooldowns === "object") {
      const now = Date.now();
      const maxUntil = now + MAX_QUOTA_COOLDOWN_MS;
      for (const [k, v] of Object.entries(saved.modelCooldowns)) {
        if (typeof v === "number" && Number.isFinite(v) && v > now && k.includes("::")) {
          this.modelCooldowns.set(k, Math.min(v, maxUntil));
        }
      }
    }
    if (saved?.modelCooldownSources && typeof saved.modelCooldownSources === "object") {
      for (const [k, v] of Object.entries(saved.modelCooldownSources)) {
        if (
          this.modelCooldowns.has(k) &&
          (v === "upstream_429" || v === "quota_sync" || v === "manual")
        ) {
          this.modelCooldownSources.set(k, v);
        }
      }
    }
  }

  pruneExpiredCooldowns(now = Date.now()) {
    let pruned = false;
    for (const [k, v] of this.suspended.entries()) {
      if (typeof v !== "number" || !Number.isFinite(v) || v <= now) {
        this.suspended.delete(k);
        pruned = true;
      }
    }
    for (const [k, v] of this.cooldowns.entries()) {
      if (typeof v !== "number" || !Number.isFinite(v) || v <= now) {
        this.cooldowns.delete(k);
        pruned = true;
      }
    }
    for (const [k, v] of this.modelCooldowns.entries()) {
      if (typeof v !== "number" || !Number.isFinite(v) || v <= now) {
        this.modelCooldowns.delete(k);
        this.modelCooldownSources.delete(k);
        pruned = true;
      }
    }
    for (const k of [...this.modelCooldownSources.keys()]) {
      if (!this.modelCooldowns.has(k)) {
        this.modelCooldownSources.delete(k);
        pruned = true;
      }
    }
    return pruned;
  }

  buildProxyStateSnapshot() {
    const now = Date.now();
    this.pruneExpiredCooldowns(now);
    const cooldownObj = {};
    for (const [k, v] of this.cooldowns.entries()) {
      if (v > now) cooldownObj[k] = v;
    }
    const modelCooldownObj = {};
    const modelCooldownSourcesObj = {};
    for (const [k, v] of this.modelCooldowns.entries()) {
      if (v > now) {
        modelCooldownObj[k] = v;
        const src = this.modelCooldownSources.get(k);
        if (src === "upstream_429" || src === "quota_sync" || src === "manual") {
          modelCooldownSourcesObj[k] = src;
        }
      }
    }
    return {
      autoSwitch: this.autoSwitch,
      activeProfile: this.activeProfileOverride,
      disabledProfiles: [...this.disabledProfiles],
      disabledEmails: [...this.disabledEmails],
      deletedProfiles: [...this.deletedProfiles],
      deletedEmails: [...this.deletedEmails],
      suspended: Object.fromEntries([...this.suspended].filter(([, v]) => v > now)),
      cooldowns: cooldownObj,
      modelCooldowns: modelCooldownObj,
      modelCooldownSources: modelCooldownSourcesObj,
      updatedAt: new Date().toISOString(),
    };
  }

  saveProxyState() {
    if (this._proxyStateSaveTimer) {
      clearTimeout(this._proxyStateSaveTimer);
      this._proxyStateSaveTimer = null;
    }
    if (!this.isDaemon && this.hasLiveDaemonDiscovery()) {
      return;
    }
    try {
      const targetPath = getProxyStateFile();
      writeJsonAtomic(targetPath, this.buildProxyStateSnapshot());
      this._proxyStateFileSig = readFileStatSig(targetPath);
    } catch {}
  }

  scheduleSaveProxyState(delayMs = 50) {
    if (!this.isDaemon && this.hasLiveDaemonDiscovery()) {
      return;
    }
    if (this._proxyStateSaveTimer) {
      clearTimeout(this._proxyStateSaveTimer);
    }
    this._proxyStateSaveTimer = setTimeout(() => {
      this._proxyStateSaveTimer = null;
      if (!this.isDaemon && this.hasLiveDaemonDiscovery()) return;
      const targetPath = getProxyStateFile();
      const payload = JSON.stringify(this.buildProxyStateSnapshot(), null, 2) + "\n";
      const tmpPath = `${targetPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
      fs.promises
        .mkdir(path.dirname(targetPath), { recursive: true, mode: 0o700 })
        .then(() => fs.promises.writeFile(tmpPath, payload, { mode: 0o600 }))
        .then(() => fs.promises.rename(tmpPath, targetPath))
        .then(() => {
          this._proxyStateFileSig = readFileStatSig(targetPath);
        })
        .catch(() => {
          fs.promises.unlink(tmpPath).catch(() => {});
        });
    }, Math.max(0, Number(delayMs) || 0));
    if (typeof this._proxyStateSaveTimer.unref === "function") {
      this._proxyStateSaveTimer.unref();
    }
  }

  onStateChange(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  invalidateAvailableModelsCache() {
    this.availableModelsGen = (this.availableModelsGen || 0) + 1;
    this.availableModelsCache = null;
    this.availableModelsInFlight = null;
    this.availableModelsInFlightMeta = null;
  }

  invalidateResponseCaches() {
    this._agenticConfigRev = (this._agenticConfigRev || 0) + 1;
    this._providersStateCache = null;
    if (this._personaStateCache && typeof this._personaStateCache.clear === "function") {
      this._personaStateCache.clear();
    }
  }

  invalidateHolywispEnvsCache() {
    this._holywispEnvsGen = (this._holywispEnvsGen || 0) + 1;
    this._holywispEnvsCache = null;
    this._holywispEnvsInFlight = null;
  }

  emitStateChange(returnSnapshot = false) {
    this.statusSeq = (this.statusSeq || 0) + 1;
    this.invalidateResponseCaches();
    if (this.listeners.size === 0 && !returnSnapshot) {
      return null;
    }
    const snapshot = this.getStatus();
    for (const fn of [...this.listeners]) {
      try {
        fn(snapshot);
      } catch {}
    }
    return snapshot;
  }

  discoverProfiles(extraOpts = {}) {
    return discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
      ...extraOpts,
    });
  }

  getActiveProfileName(discovered = null) {
    this.syncProxyStateFromDiskIfChanged();
    const disc = discovered || this.discoverProfiles();
    const byName = new Map((disc.profiles || []).map((p) => [p.name, p]));
    if (this.activeProfileOverride && byName.has(this.activeProfileOverride)) {
      const overrideEntry = byName.get(this.activeProfileOverride);
      if (overrideEntry && !this.isProfileDisabled(overrideEntry)) {
        return this.activeProfileOverride;
      }
    }
    if (disc.diskActive && byName.has(disc.diskActive)) {
      const diskEntry = byName.get(disc.diskActive);
      if (diskEntry && !this.isProfileDisabled(diskEntry)) {
        return disc.diskActive;
      }
    }
    const enabledAntigravity = (disc.profiles || []).find(
      (p) => p && !this.isProfileDisabled(p) && p.hasCredentials && normalizeProviderKey(p.authMethod) === "antigravity"
    );
    if (enabledAntigravity) return enabledAntigravity.name;
    const enabledWithCreds = (disc.profiles || []).find(
      (p) => p && !this.isProfileDisabled(p) && p.hasCredentials
    );
    if (enabledWithCreds) return enabledWithCreds.name;
    const anyEnabled = (disc.profiles || []).find((p) => p && !this.isProfileDisabled(p));
    if (anyEnabled) return anyEnabled.name;
    return (disc.profiles || []).length === 0 ? "default" : null;
  }

  isSuspendedProfile(name) {
    const until = this.suspended.get(name) || 0;
    if (until <= Date.now()) {
      if (until) this.suspended.delete(name);
      return false;
    }
    return true;
  }

  markSuspended(name, ms = 15 * 60_000) {
    this.suspended.set(name, Date.now() + ms);
    this.statusSeq = (this.statusSeq || 0) + 1;
    this.saveProxyState();
  }

  resolveGoogleOAuthClient() {
    const { clientIds, clientSecrets } = this.extractOAuthClientPairs();
    if (!clientIds.length || !clientSecrets.length) {
      throw new Error("Could not locate Antigravity Google OAuth client credentials on this host.");
    }
    const cachedMatch = readJsonSafe(getOAuthMatchFile(), {});
    let ci = 0;
    let si = 0;
    if (
      typeof cachedMatch?.cidIndex === "number" &&
      typeof cachedMatch?.csecIndex === "number" &&
      cachedMatch.cidIndex >= 0 &&
      cachedMatch.cidIndex < clientIds.length &&
      cachedMatch.csecIndex >= 0 &&
      cachedMatch.csecIndex < clientSecrets.length
    ) {
      ci = cachedMatch.cidIndex;
      si = cachedMatch.csecIndex;
    } else {
      const preferredIdx = clientIds.findIndex((id) => String(id).startsWith("1071006060591-"));
      if (preferredIdx >= 0) {
        ci = preferredIdx;
        si = clientSecrets.length > 1 ? 1 : 0;
      } else if (clientIds.length > 1 && clientSecrets.length > 1) {
        ci = 1;
        si = 1;
      }
    }
    return { clientId: clientIds[ci], clientSecret: clientSecrets[si] };
  }

  pruneGoogleOAuthSessions(now = Date.now()) {
    for (const [k, s] of this.googleLoginSessions.entries()) {
      if (!s || now - (s.createdAt || 0) > 15 * 60_000) this.googleLoginSessions.delete(k);
    }
  }

  saveGoogleOAuthSessions(removedKeys = []) {
    try {
      this.pruneGoogleOAuthSessions();
      const existing = readJsonSafe(getGoogleOAuthSessionsFile(), null);
      const now = Date.now();
      const payload = {};
      if (existing && typeof existing === "object") {
        for (const [k, s] of Object.entries(existing)) {
          if (!s || typeof s !== "object") continue;
          if (now - (Number(s.createdAt) || 0) > 15 * 60_000) continue;
          payload[k] = s;
        }
      }
      for (const rk of removedKeys) {
        delete payload[rk];
      }
      for (const [k, s] of this.googleLoginSessions.entries()) {
        if (!s || typeof s !== "object") continue;
        payload[k] = {
          sessionId: s.sessionId,
          state: s.state,
          codeVerifier: s.status === "complete" ? "" : s.codeVerifier || "",
          redirectUri: s.redirectUri,
          clientId: s.clientId,
          clientSecret: s.status === "complete" ? "" : s.clientSecret || "",
          purpose: "antigravity",
          createdAt: s.createdAt,
          status: s.status,
          email: s.email || "",
          profileName: s.profileName || "",
          error: s.error || "",
        };
      }
      writeJsonAtomic(getGoogleOAuthSessionsFile(), payload, 0o600);
    } catch {}
  }

  loadGoogleOAuthSessionsFromDisk() {
    try {
      const data = readJsonSafe(getGoogleOAuthSessionsFile(), null);
      if (!data || typeof data !== "object") return;
      const now = Date.now();
      for (const [k, s] of Object.entries(data)) {
        if (!s || typeof s !== "object") continue;
        if (now - (Number(s.createdAt) || 0) > 15 * 60_000) continue;
        if (!this.googleLoginSessions.has(k)) {
          this.googleLoginSessions.set(k, {
            ...s,
            purpose: "antigravity",
          });
        }
      }
    } catch {}
  }

  startGoogleOAuthSession() {
    const { clientId, clientSecret } = this.resolveGoogleOAuthClient();
    const now = Date.now();
    this.pruneGoogleOAuthSessions(now);
    const state = crypto.randomBytes(16).toString("hex");
    const sessionId = crypto.randomBytes(12).toString("hex");
    const codeVerifier = crypto.randomBytes(32).toString("base64url");
    const codeChallenge = crypto.createHash("sha256").update(codeVerifier).digest("base64url");
    const redirectUri = `http://127.0.0.1:${this.port || 29413}/oauth2callback`;
    const scopes = [
      "openid",
      "https://www.googleapis.com/auth/userinfo.email",
      "https://www.googleapis.com/auth/userinfo.profile",
      "https://www.googleapis.com/auth/cloud-platform",
      "https://www.googleapis.com/auth/cclog",
      "https://www.googleapis.com/auth/experimentsandconfigs",
    ];
    const params = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: "code",
      scope: scopes.join(" "),
      access_type: "offline",
      prompt: "select_account consent",
      state,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    });
    const authUrl = `https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`;
    const session = {
      sessionId,
      state,
      codeVerifier,
      redirectUri,
      clientId,
      clientSecret,
      purpose: "antigravity",
      createdAt: now,
      status: "pending",
      email: "",
      profileName: "",
      error: "",
    };
    this.googleLoginSessions.set(state, session);
    this.saveGoogleOAuthSessions();
    return { ok: true, sessionId, state, authUrl, redirectUri };
  }

  findGoogleOAuthSession({ state = "", sessionId = "" } = {}) {
    this.pruneGoogleOAuthSessions();
    if (state && this.googleLoginSessions.has(state)) {
      return this.googleLoginSessions.get(state);
    }
    if (sessionId) {
      for (const s of this.googleLoginSessions.values()) {
        if (s.sessionId === sessionId) return s;
      }
    }
    this.loadGoogleOAuthSessionsFromDisk();
    if (state && this.googleLoginSessions.has(state)) {
      return this.googleLoginSessions.get(state);
    }
    if (sessionId) {
      for (const s of this.googleLoginSessions.values()) {
        if (s.sessionId === sessionId) return s;
      }
    }
    return null;
  }

  async completeGoogleOAuthCode({ state = "", sessionId = "", code = "", callbackUrl = "", httpRequestImpl = httpRequest } = {}) {
    let resolvedState = String(state || "").trim();
    let resolvedCode = String(code || "").trim();
    if (callbackUrl) {
      const parsed = new URL(String(callbackUrl).trim());
      if (!resolvedState) resolvedState = parsed.searchParams.get("state") || "";
      if (!resolvedCode) resolvedCode = parsed.searchParams.get("code") || "";
      const errParam = parsed.searchParams.get("error");
      if (errParam) {
        const s = this.findGoogleOAuthSession({ state: resolvedState, sessionId });
        if (s) {
          s.status = "error";
          s.error = `Google OAuth error: ${errParam}`;
        }
        throw new Error(`Google OAuth error: ${errParam}`);
      }
    }
    const session = this.findGoogleOAuthSession({ state: resolvedState, sessionId });
    if (!session) {
      throw new Error("Google OAuth session not found or expired.");
    }
    if (!resolvedCode) {
      throw new Error("Missing authorization code.");
    }
    if (session.status === "complete") {
      return {
        ok: true,
        email: session.email,
        profileName: session.profileName,
        status: this.getStatus(),
      };
    }
    try {
      const tokenParams = {
        code: resolvedCode,
        client_id: session.clientId,
        redirect_uri: session.redirectUri,
        grant_type: "authorization_code",
        code_verifier: session.codeVerifier,
      };
      if (session.clientSecret) {
        tokenParams.client_secret = session.clientSecret;
      }
      const tokenBody = new URLSearchParams(tokenParams).toString();
      const tokenResp = await httpRequestImpl("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          "Content-Length": String(Buffer.byteLength(tokenBody, "utf8")),
        },
        body: tokenBody,
      });
      if (tokenResp.statusCode < 200 || tokenResp.statusCode >= 300) {
        let detail = "";
        try {
          const parsedErr = JSON.parse(tokenResp.body.toString("utf8"));
          const errCode = String(parsedErr?.error || "").trim();
          const errDesc = String(parsedErr?.error_description || "").trim();
          detail = [errCode, errDesc].filter(Boolean).join(": ").slice(0, 200);
        } catch {}
        throw new Error(
          detail
            ? `Google token exchange failed (HTTP ${tokenResp.statusCode}: ${detail})`
            : `Google token exchange failed (HTTP ${tokenResp.statusCode})`
        );
      }
      const tokens = JSON.parse(tokenResp.body.toString("utf8"));
      if (!tokens?.access_token) {
        throw new Error("Google token response missing access_token.");
      }
      let email = "";
      try {
        const uiResp = await httpRequestImpl("https://www.googleapis.com/oauth2/v2/userinfo", {
          method: "GET",
          headers: { Authorization: `Bearer ${tokens.access_token}` },
        });
        if (uiResp.statusCode >= 200 && uiResp.statusCode < 300) {
          const uiJson = JSON.parse(uiResp.body.toString("utf8"));
          email = String(uiJson?.email || "").trim();
        }
      } catch {}
      const rawSlug = email
        ? email.toLowerCase().replace(/[^a-z0-9._-]+/g, "-").replace(/^-+|-+$/g, "")
        : "";
      const profileName = rawSlug || `google-${Date.now()}`;
      const profileDir = path.join(getProfilesSnapshotDir(), profileName);
      fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
      const oauthCreds = {
        access_token: tokens.access_token,
        refresh_token: tokens.refresh_token || "",
        expiry_date: Date.now() + (Number(tokens.expires_in) || 3600) * 1000,
        token_type: tokens.token_type || "Bearer",
        scope: tokens.scope || "",
        id_token: tokens.id_token || "",
        email,
      };
      const googleAccounts = { active: email, old: [] };
      const oauthCredsPath = path.join(profileDir, "oauth_creds.json");
      const googleAccountsPath = path.join(profileDir, "google_accounts.json");
      fs.writeFileSync(oauthCredsPath, JSON.stringify(oauthCreds, null, 2) + "\n", { mode: 0o600 });
      fs.chmodSync(oauthCredsPath, 0o600);
      fs.writeFileSync(googleAccountsPath, JSON.stringify(googleAccounts, null, 2) + "\n", { mode: 0o600 });
      fs.chmodSync(googleAccountsPath, 0o600);
      this.enableProfile(profileName);
      session.status = "complete";
      session.email = email;
      session.profileName = profileName;
      this.saveGoogleOAuthSessions();
      return { ok: true, email, profileName, status: this.getStatus() };
    } catch (err) {
      session.status = "error";
      session.error = String(err?.message || err);
      this.saveGoogleOAuthSessions();
      throw err;
    }
  }

  getCooldownUntil(name) {
    const until = this.cooldowns.get(name) || 0;
    if (until <= Date.now()) {
      if (until > 0) {
        this.cooldowns.delete(name);
        this.scheduleSaveProxyState();
      }
      return 0;
    }
    return until;
  }

  setCooldown(name, untilMs) {
    const prev = this.cooldowns.get(name) || 0;
    if (untilMs > prev) {
      this.cooldowns.set(name, untilMs);
      this.statusSeq = (this.statusSeq || 0) + 1;
      this.saveProxyState();
    }
  }

  getModelCooldownKey(name, modelId) {
    const cleanModel = String(modelId || "").trim().replace(/^models\//, "").toLowerCase();
    if (!name || !cleanModel) return "";
    return `${name}::${cleanModel}`;
  }

  getModelCooldownUntil(name, modelId) {
    const key = this.getModelCooldownKey(name, modelId);
    if (!key) return 0;
    const until = this.modelCooldowns.get(key) || 0;
    if (until <= Date.now()) {
      if (until > 0) {
        this.modelCooldowns.delete(key);
        this.modelCooldownSources.delete(key);
        this.scheduleSaveProxyState();
      }
      return 0;
    }
    return until;
  }

  setModelCooldown(name, modelId, untilMs, opts = null) {
    const key = this.getModelCooldownKey(name, modelId);
    if (!key) return false;
    const now = Date.now();
    if (!Number.isFinite(untilMs) || untilMs <= now) return false;
    if (opts?.source === "upstream_429" && untilMs - now < SHORT_MODEL_RATE_LIMIT_MAX_MS) {
      return false;
    }
    const capped = Math.min(untilMs, now + MAX_QUOTA_COOLDOWN_MS);
    const prev = this.modelCooldowns.get(key) || 0;
    const shouldUpdate = opts?.exact === true ? capped !== prev : capped > prev;
    if (shouldUpdate) {
      this.modelCooldowns.set(key, capped);
      if (opts?.source) {
        this.modelCooldownSources.set(key, String(opts.source));
      }
      this.statusSeq = (this.statusSeq || 0) + 1;
      if (opts?.save !== false) {
        this.saveProxyState();
      }
      return true;
    }
    return false;
  }

  clearModelCooldown(name, modelId) {
    const key = this.getModelCooldownKey(name, modelId);
    if (!key || !this.modelCooldowns.has(key)) return false;
    this.modelCooldowns.delete(key);
    this.modelCooldownSources.delete(key);
    return true;
  }

  getActiveFamilyModelCooldownStats(profileName, family = "gemini", nowMs = Date.now()) {
    let count = 0;
    let maxUntil = 0;
    const prefix = `${profileName}::`;
    for (const [key, until] of this.modelCooldowns.entries()) {
      if (!key.startsWith(prefix)) continue;
      if (typeof until !== "number" || until <= nowMs) continue;
      const modelPart = key.slice(prefix.length);
      const is3p = THIRD_PARTY_MODEL_RE.test(modelPart);
      if ((family === "thirdParty") !== is3p) continue;
      count += 1;
      if (until > maxUntil) maxUntil = until;
    }
    return { count, maxUntil };
  }

  getQuotaContextForAccountModel(accountName, modelId, now = Date.now()) {
    const cleanModel = String(modelId || "").trim().replace(/^models\//, "").toLowerCase();
    const modelCdUntil = modelId ? this.getModelCooldownUntil(accountName, modelId) : 0;
    const ctx = {
      groupWeeklyPct: null,
      groupWeeklyReset: null,
      groupWeeklyDisabled: false,
      group5hPct: null,
      group5hReset: null,
      group5hDisabled: false,
      modelPct: null,
      modelReset: null,
      modelCooldownUntil: modelCdUntil > now ? new Date(modelCdUntil).toISOString() : null,
      modelCooldownRemainingMs: modelCdUntil > now ? modelCdUntil - now : 0,
    };
    const accounts = this.quotaCache?.data?.accounts;
    if (!Array.isArray(accounts)) return ctx;
    const acct = accounts.find((a) => a && a.name === accountName);
    if (!acct) return ctx;
    const isThirdParty = THIRD_PARTY_MODEL_RE.test(String(modelId || ""));
    const groupRe = isThirdParty ? /claude|gpt|third[- ]?party|3p/i : /gemini/i;
    const groups = Array.isArray(acct.groups) ? acct.groups : [];
    const group =
      groups.find((g) => groupRe.test(String(g?.displayName || ""))) ||
      groups.find((g) => /all models/i.test(String(g?.displayName || ""))) ||
      null;
    if (group && Array.isArray(group.buckets)) {
      for (const b of group.buckets) {
        if (!b) continue;
        const frac =
          typeof b.remainingFraction === "number" && Number.isFinite(b.remainingFraction)
            ? Math.max(0, Math.min(1, b.remainingFraction))
            : null;
        const pct = frac !== null ? Math.round(frac * 100) : null;
        const win = String(b.window || b.bucketId || b.displayName || "").toLowerCase();
        if (/weekly|week|7d/.test(win)) {
          ctx.groupWeeklyPct = pct;
          ctx.groupWeeklyReset = b.resetTime || null;
          ctx.groupWeeklyDisabled = Boolean(b.disabled);
        } else if (/5h|five[- ]?hour|session/.test(win)) {
          ctx.group5hPct = pct;
          ctx.group5hReset = b.resetTime || null;
          ctx.group5hDisabled = Boolean(b.disabled);
        }
      }
    }
    if (cleanModel && Array.isArray(acct.models)) {
      const matched = acct.models.find(
        (m) => m && String(m.modelId || "").trim().replace(/^models\//, "").toLowerCase() === cleanModel
      );
      if (matched) {
        const mFrac =
          typeof matched.remainingFraction === "number" && Number.isFinite(matched.remainingFraction)
            ? Math.max(0, Math.min(1, matched.remainingFraction))
            : null;
        ctx.modelPct = mFrac !== null ? Math.round(mFrac * 100) : null;
        ctx.modelReset = matched.resetTime || null;
      }
    }
    return ctx;
  }

  getSwarmMaxFanout() {
    const cfg = this.getAgenticConfig();
    const cfgLimit = cfg?.swarm?.maxFanout ?? cfg?.swarm?.maxConcurrentWorkers ?? null;
    return resolveSwarmMaxFanout(null, cfgLimit);
  }

  respondModelQuotaExhausted(res, { conversationId = "", model = "", exhaustedAccounts = [], attemptsCount = 0 } = {}) {
    if (!res || res.destroyed || res.writableEnded) return;
    const now = Date.now();
    const cleanModel = String(model || "").trim().replace(/^models\//, "") || "selected model";
    const rawEntries = Array.isArray(exhaustedAccounts) ? exhaustedAccounts : [];
    const byAccount = new Map();
    for (const item of rawEntries) {
      if (!item || !item.account) continue;
      byAccount.set(item.account, item);
    }
    const entries = [...byAccount.values()];
    let earliestResetMs = 0;
    const accountSummaries = [];
    for (const item of entries) {
      const isTransientItem = Boolean(item.transient);
      const rawDelay = Number(item.delayMs || 0);
      const explicitReset = Number(item.resetAtMs || 0);
      const fallbackDelay = isTransientItem ? 2_000 : DEFAULT_COOLDOWN_MS;
      const resetMs =
        explicitReset > now ? explicitReset : rawDelay > 0 ? now + rawDelay : now + fallbackDelay;
      if (resetMs > now && (!earliestResetMs || resetMs < earliestResetMs)) {
        earliestResetMs = resetMs;
      }
      const remMs = Math.max(1, resetMs - now);
      const earliestUsableIso = new Date(resetMs).toISOString();
      const qCtx = this.getQuotaContextForAccountModel(item.account, cleanModel, now);
      const qParts = [];
      if (qCtx.groupWeeklyPct !== null) {
        if (qCtx.groupWeeklyPct === 0 && qCtx.groupWeeklyReset) {
          const gwMs = Date.parse(qCtx.groupWeeklyReset);
          const gwIn = Number.isFinite(gwMs) && gwMs > now ? `, in ${formatQuotaDuration(gwMs - now)}` : "";
          qParts.push(`group weekly 0% (resets ${qCtx.groupWeeklyReset}${gwIn})`);
        } else {
          qParts.push(
            `group weekly ${qCtx.groupWeeklyPct}%${qCtx.groupWeeklyReset ? ` (resets ${qCtx.groupWeeklyReset})` : ""}`
          );
        }
      } else {
        qParts.push("group weekly unknown");
      }
      if (qCtx.group5hPct !== null) {
        const suffix5h = qCtx.group5hDisabled
          ? " (gated by weekly)"
          : qCtx.group5hPct === 0 && qCtx.group5hReset
            ? ` (resets ${qCtx.group5hReset})`
            : "";
        qParts.push(`5h ${qCtx.group5hPct}%${suffix5h}`);
      } else {
        qParts.push("5h unknown");
      }
      if (isTransientItem) {
        const mLabel = qCtx.modelPct !== null ? `${qCtx.modelPct}%` : "rate-limited";
        qParts.push(`individual model ${mLabel} (short rate limit ${formatQuotaDuration(remMs)}, no model cooldown)`);
      } else if (qCtx.modelCooldownUntil) {
        const mPrefix = qCtx.modelPct !== null ? `${qCtx.modelPct}% ` : "";
        qParts.push(
          `individual model ${mPrefix}(cooldown until ${qCtx.modelCooldownUntil}, in ${formatQuotaDuration(qCtx.modelCooldownRemainingMs)})`
        );
      } else if (qCtx.modelPct !== null) {
        qParts.push(`individual model ${qCtx.modelPct}%${qCtx.modelReset ? ` (resets ${qCtx.modelReset})` : ""}`);
      } else {
        qParts.push("individual model exhausted");
      }
      qParts.push(`earliest usable ${earliestUsableIso} (in ${formatQuotaDuration(remMs)})`);
      accountSummaries.push(`${item.account} (${qParts.join(", ")})`);
      item._quotaContext = { ...qCtx, earliestUsableAt: earliestUsableIso, earliestUsableInMs: remMs };
    }
    const anyTransient = entries.length > 0 && entries.some((e) => e && e.transient === true);
    const earliestDelayMs = earliestResetMs > now ? earliestResetMs - now : anyTransient ? 2_000 : DEFAULT_COOLDOWN_MS;
    const retryAfterSec = Math.max(1, Math.ceil(earliestDelayMs / 1000));
    const earliestIso = earliestResetMs > now ? new Date(earliestResetMs).toISOString() : new Date(now + earliestDelayMs).toISOString();
    const acctListText = accountSummaries.length > 0 ? accountSummaries.join("; ") : "no ready accounts";
    const errCode = anyTransient ? "MODEL_RATE_LIMITED" : "MODEL_QUOTA_EXHAUSTED";
    const errMsg = anyTransient
      ? `Temporarily rate-limited for model ${cleanModel} (short rate limit, not quota-exhausted across all accounts): ${acctListText}. Earliest usable: ${earliestIso} (in ${formatQuotaDuration(earliestDelayMs)}).`
      : `Quota exhausted for model ${cleanModel} across all accounts: ${acctListText}. Earliest usable: ${earliestIso} (in ${formatQuotaDuration(earliestDelayMs)}).`;
    const isShortWait = anyTransient || earliestDelayMs <= 60_000;
    const ev = this.recordDebugError({
      conversationId,
      provider: "native",
      backend: "native",
      model: cleanModel,
      account: entries.length > 0 ? String(entries[entries.length - 1].account || "") : "",
      statusCode: 429,
      code: errCode,
      error: errMsg,
      detail: JSON.stringify({
        model: cleanModel,
        earliestResetTime: earliestIso,
        retryAfterSec,
        transient: anyTransient,
        accounts: entries.map((e) => ({
          account: e.account,
          resetAt: e.resetAtMs > 0 ? new Date(e.resetAtMs).toISOString() : null,
          delayMs: e.delayMs || null,
          transient: Boolean(e.transient),
          quotaContext: e._quotaContext || null,
        })),
      }),
      phase: "fatal",
      attempt: Math.max(1, Number(attemptsCount) || entries.length || 1),
      retryable: isShortWait,
    });
    const payload = {
      error: {
        code: 429,
        status: "RESOURCE_EXHAUSTED",
        message: errMsg,
        details: [
          {
            "@type": "type.googleapis.com/google.rpc.ErrorInfo",
            reason: errCode,
            metadata: {
              model: cleanModel,
              quotaResetTimeStamp: earliestIso,
              quotaResetDelay: formatQuotaDuration(earliestDelayMs),
            },
          },
          {
            "@type": "type.googleapis.com/google.rpc.RetryInfo",
            retryDelay: `${retryAfterSec}s`,
          },
        ],
      },
      model: cleanModel,
      earliestResetTime: earliestIso,
      retryAfterSec,
      transient: anyTransient,
      exhaustedAccounts: accountSummaries,
    };
    const buf = Buffer.from(JSON.stringify(payload), "utf8");
    res.writeHead(429, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(buf.length),
      "Retry-After": String(retryAfterSec),
      ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
    });
    res.end(buf);
  }

  isProfileDisabled(profile) {
    return isProfileDisabledInSets(profile, this.disabledProfiles, this.disabledEmails);
  }

  isProfileDeleted(profile) {
    return isProfileDisabledInSets(profile, this.deletedProfiles, this.deletedEmails);
  }

  getStatus() {
    this.syncProxyStateFromDiskIfChanged();
    const disc = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
    });
    const activeName = this.getActiveProfileName(disc);
    const now = Date.now();
    const cfg = this.getAgenticConfig();
    const claudeSnap = getClaudeDesktopQuotaSnapshot();
    const claudeResetMs = claudeSnap?.resetTime ? Date.parse(claudeSnap.resetTime) : 0;
    const mapped = disc.profiles
      .filter((p) => !this.isProfileDeleted(p))
      .map((p) => {
      let cdUntil = this.getCooldownUntil(p.name);
      if (p.authMethod === "claude") {
        if (typeof p.claudeCooldownUntil === "number" && p.claudeCooldownUntil > now && p.claudeCooldownUntil > cdUntil) {
          cdUntil = p.claudeCooldownUntil;
        } else if (cdUntil <= now && claudeSnap && claudeSnap.readyCount === 0 && claudeResetMs > now) {
          cdUntil = claudeResetMs;
        }
      }
      const inPool = !this.isProfileDisabled(p) && !p.claudeExcluded;
      const cachedPlan = this.planCache.get(p.name);
      const plan =
        (cachedPlan && cachedPlan.plan) ||
        getAccountMapValue(cfg.accountPlans, p) ||
        normalizePlanLabel(p.plan) ||
        null;
      const nickname = getAccountMapValue(cfg.accountNicknames, p);
      const entry = {
        name: p.name,
        email: p.email,
        nickname,
        plan,
        authMethod: p.authMethod,
        hasCredentials: p.hasCredentials,
        hasToken: Boolean(p.hasToken ?? p.hasCredentials),
        inPool,
        active: p.name === activeName,
        diskActive: p.diskActive,
        suspended: this.isSuspendedProfile(p.name),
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
      }
      return entry;
    });
    const profiles = deduplicateProfiles(mapped, {
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: activeName,
    }).map(({ mtimeMs: _mtime, externalReadOnly: _ext, ...rest }) => rest);
    const pooled = profiles.filter((p) => p.hasCredentials && p.inPool);
    const activeProfileObj = profiles.find((p) => p.name === activeName) || null;
    const highestPoolPlan = getHighestAntigravityPlan(profiles);
    return {
      proxyRunning: this.started,
      cloudCodePort: this.cloudCodePort,
      apiServerPort: this.apiServerPort,
      autoSwitch: this.autoSwitch,
      mode: disc.mode,
      activeProfile: activeName,
      activeEmail: activeProfileObj?.email || null,
      activePlan: pickHighestPlanLabel([highestPoolPlan, activeProfileObj?.plan]) || activeProfileObj?.plan || null,
      poolPlan: highestPoolPlan || null,
      disabledProfiles: [...this.disabledProfiles],
      disabledEmails: [...this.disabledEmails],
      poolCount: pooled.length,
      readyCount: pooled.filter((p) => !p.inCooldown).length,
      // Hide "sync from devbox" when this machine IS the sync target (syncing to self).
      isSyncSelf: isRemoteSyncSelf(cfg?.remoteSync?.host),
      statusSeq: this.statusSeq || 0,
      statusAt: Date.now(),
      profiles,
    };
  }

  // Non-destructive pool toggle: same bookkeeping as removeProfile, but the saved login stays on disk.
  disableProfile(targetRaw, opts = {}) {
    return this.removeProfile(targetRaw, { ...opts, keepSnapshots: true });
  }

  removeProfile(targetRaw, opts = {}) {
    const keepSnapshots = opts?.keepSnapshots === true;
    const rawStr = String(targetRaw || "").trim();
    const rawLower = rawStr.toLowerCase();
    const looksLikeEmail = rawLower.includes("@");
    const target = looksLikeEmail ? null : normalizeProfileName(rawStr);
    const emailOptLower =
      typeof opts?.email === "string" && opts.email.includes("@")
        ? opts.email.trim().toLowerCase()
        : "";

    const discBefore = discoverProfiles({
      deduplicate: false,
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
    });
    const allRaw = Array.isArray(discBefore.rawProfiles) ? discBefore.rawProfiles : discBefore.profiles;

    const matchedEntries = allRaw.filter((p) => {
      if (!p) return false;
      if (target && p.name === target) return true;
      if (looksLikeEmail && typeof p.email === "string" && p.email.trim().toLowerCase() === rawLower) return true;
      if (emailOptLower && typeof p.email === "string" && p.email.trim().toLowerCase() === emailOptLower) return true;
      return false;
    });

    const emailKeysToDisable = new Set();
    for (const entry of matchedEntries) {
      const ek = getProfileEmailDisableKey(entry);
      if (ek) emailKeysToDisable.add(ek);
    }
    if (looksLikeEmail && emailKeysToDisable.size === 0) {
      emailKeysToDisable.add(`antigravity:${rawLower}`);
    }
    if (emailOptLower) {
      emailKeysToDisable.add(`antigravity:${emailOptLower}`);
    }

    const namesToRemove = new Set();
    if (target) namesToRemove.add(target);
    for (const entry of allRaw) {
      if (!entry) continue;
      if (target && entry.name === target) {
        namesToRemove.add(entry.name);
        continue;
      }
      const ek = getProfileEmailDisableKey(entry);
      if (ek && emailKeysToDisable.has(ek)) {
        namesToRemove.add(entry.name);
      }
    }

    const prevActiveName = this.getActiveProfileName(discBefore);

    for (const ek of emailKeysToDisable) {
      this.disabledEmails.add(ek);
      if (!keepSnapshots) this.deletedEmails.add(ek);
    }
    for (const name of namesToRemove) {
      this.disabledProfiles.add(name);
      if (!keepSnapshots) this.deletedProfiles.add(name);
      this.cooldowns.delete(name);
      if (this.tokenCache) this.tokenCache.delete(name);
      const snapDir = path.join(getProfilesSnapshotDir(), name);
      if (!keepSnapshots && fs.existsSync(snapDir)) {
        try {
          fs.rmSync(snapDir, { recursive: true, force: true });
        } catch {}
      }
    }

    const isProfileNameDisabledNow = (name) =>
      Boolean(
        name &&
          (namesToRemove.has(name) ||
            this.disabledProfiles.has(name) ||
            allRaw.some((p) => p && p.name === name && this.isProfileDisabled(p)))
      );

    const activeWasRemoved =
      isProfileNameDisabledNow(this.activeProfileOverride) ||
      isProfileNameDisabledNow(prevActiveName) ||
      isProfileNameDisabledNow(discBefore.diskActive);
    if (activeWasRemoved) {
      const discAfter = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        disabledEmails: this.disabledEmails,
        activeProfile: null,
      });
      const next = discAfter.profiles.find(
        (p) =>
          !namesToRemove.has(p.name) &&
          p.hasCredentials &&
          !this.isProfileDisabled(p) &&
          normalizeProviderKey(p.authMethod) === "antigravity"
      ) || discAfter.profiles.find(
        (p) => !namesToRemove.has(p.name) && p.hasCredentials && !this.isProfileDisabled(p)
      );
      this.activeProfileOverride = next ? next.name : null;
      if (next) {
        const shouldSyncDisk = opts?.syncDisk === true || (!this.isLiveProxyActive() && opts?.syncDisk !== false);
        if (shouldSyncDisk) {
          try {
            this.syncActiveProfileToDiskSync(next.name);
          } catch {}
        } else {
          try {
            const curState = readJsonSafe(getAccountStateFile(), {});
            writeJsonAtomic(getAccountStateFile(), {
              ...curState,
              mode: curState.mode || "auth-only",
              active_profile: next.name,
              ...(next.email ? { active_email: next.email } : {}),
              updated_at: new Date().toISOString(),
            });
          } catch {}
        }
      } else {
        try {
          const curState = readJsonSafe(getAccountStateFile(), {});
          if (curState && typeof curState === "object" && isProfileNameDisabledNow(curState.active_profile)) {
            writeJsonAtomic(getAccountStateFile(), {
              ...curState,
              active_profile: null,
              active_email: null,
              updated_at: new Date().toISOString(),
            });
          }
        } catch {}
      }
    }

    this.saveProxyState();
    invalidateDiscoverProfilesCache();
    this.quotaCache = null;
    this.quotaInFlight = null;
    this.quotaFetchSeq = (this.quotaFetchSeq || 0) + 1;
    this.invalidateAvailableModelsCache();
    this.lastGoodAvailableModels = null;
    return this.emitStateChange(true);
  }

  enableProfile(targetRaw, opts = {}) {
    const rawStr = String(targetRaw || "").trim();
    const rawLower = rawStr.toLowerCase();
    const looksLikeEmail = rawLower.includes("@");
    const target = looksLikeEmail ? null : normalizeProfileName(rawStr);
    const emailOptLower =
      typeof opts?.email === "string" && opts.email.includes("@")
        ? opts.email.trim().toLowerCase()
        : "";

    const disc = discoverProfiles({
      deduplicate: false,
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
    });
    const allRaw = Array.isArray(disc.rawProfiles) ? disc.rawProfiles : disc.profiles;
    const emailKeysToEnable = new Set();
    for (const entry of allRaw) {
      if (!entry) continue;
      const entryEmail = String(entry.email || "").trim().toLowerCase();
      if (
        (target && entry.name === target) ||
        (looksLikeEmail && entryEmail === rawLower) ||
        (emailOptLower && entryEmail === emailOptLower)
      ) {
        const ek = getProfileEmailDisableKey(entry);
        if (ek) emailKeysToEnable.add(ek);
      }
    }
    if (looksLikeEmail) {
      emailKeysToEnable.add(`antigravity:${rawLower}`);
    }
    if (emailOptLower) {
      emailKeysToEnable.add(`antigravity:${emailOptLower}`);
    }

    for (const ek of emailKeysToEnable) {
      this.disabledEmails.delete(ek);
      this.deletedEmails.delete(ek);
    }
    if (target) {
      this.disabledProfiles.delete(target);
      this.deletedProfiles.delete(target);
      this.cooldowns.delete(target);
      this.suspended.delete(target);
    }
    for (const entry of allRaw) {
      const ek = getProfileEmailDisableKey(entry);
      if (ek && emailKeysToEnable.has(ek)) {
        this.disabledProfiles.delete(entry.name);
        this.deletedProfiles.delete(entry.name);
        this.cooldowns.delete(entry.name);
        this.suspended.delete(entry.name);
      }
    }

    this.saveProxyState();
    invalidateDiscoverProfilesCache();
    this.quotaCache = null;
    this.invalidateAvailableModelsCache();
    return this.emitStateChange(true);
  }

  setAutoSwitch(enabled) {
    this.autoSwitch = Boolean(enabled);
    this.saveProxyState();
    return this.emitStateChange(true);
  }

  setProfileNickname(targetRaw, nicknameRaw) {
    const rawStr = String(targetRaw || "").trim();
    if (!rawStr) {
      throw new Error("Profile name or email is required");
    }
    const nickname = String(nicknameRaw ?? "").trim().slice(0, 64);
    const rawLower = rawStr.toLowerCase();
    const looksLikeEmail = rawLower.includes("@");
    const normTarget = looksLikeEmail ? null : normalizeProfileName(rawStr);

    const disc = discoverProfiles({
      deduplicate: false,
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
    });
    const allRaw = Array.isArray(disc.rawProfiles) ? disc.rawProfiles : disc.profiles;
    const matched = allRaw.find((p) => {
      if (!p) return false;
      if (normTarget && p.name === normTarget) return true;
      if (looksLikeEmail && typeof p.email === "string" && p.email.trim().toLowerCase() === rawLower) return true;
      return false;
    });

    const keys = new Set();
    if (matched?.name) {
      try {
        keys.add(normalizeProfileName(matched.name));
      } catch {
        keys.add(String(matched.name).trim());
      }
    } else if (normTarget) {
      keys.add(normTarget);
    }
    if (matched?.email && typeof matched.email === "string" && matched.email.trim()) {
      keys.add(matched.email.trim().toLowerCase());
    } else if (looksLikeEmail) {
      keys.add(rawLower);
    }

    const patch = {};
    for (const key of keys) {
      if (!key) continue;
      patch[key] = nickname ? nickname : null;
    }
    this.saveAgenticConfig({ accountNicknames: patch });
    return this.getStatus();
  }

  getAgenticConfig() {
    const cfgPath = getAgenticConfigFile();
    let cfgKey = `${cfgPath}:missing`;
    let st = null;
    try {
      st = fs.statSync(cfgPath);
      if (st.isFile()) {
        cfgKey = `${cfgPath}:${st.mtimeMs}:${st.size}`;
      }
    } catch {}
    if (this._agenticConfigCache && this._agenticConfigCache.key === cfgKey) {
      return this._agenticConfigCache.value;
    }
    const saved = st && st.isFile() ? readJsonSafe(cfgPath, {}) : {};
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
    const normalized = {
      ...DEFAULT_AGENTIC_CONFIG,
      ...(saved && typeof saved === "object" ? saved : {}),
      accountMode,
      remoteSync: {
        ...DEFAULT_AGENTIC_CONFIG.remoteSync,
        ...(saved?.remoteSync && typeof saved.remoteSync === "object" ? saved.remoteSync : {}),
      },
      identity: normalizeIdentityConfig(saved?.identity, DEFAULT_AGENTIC_CONFIG.identity),
      festive: normalizeFestiveConfig(saved?.festive, DEFAULT_AGENTIC_CONFIG.festive),
      accountNicknames:
        saved?.accountNicknames && typeof saved.accountNicknames === "object" && !Array.isArray(saved.accountNicknames)
          ? { ...saved.accountNicknames }
          : {},
      accountPlans:
        saved?.accountPlans && typeof saved.accountPlans === "object" && !Array.isArray(saved.accountPlans)
          ? { ...saved.accountPlans }
          : {},
      fallback: modelFallback.normalizeFallbackConfig(saved?.fallback),
      swarm: normalizeSwarmConfig(saved?.swarm),
      voiceAgent: voiceAgent.normalizeVoiceAgentConfig(saved?.voiceAgent),
      ...(saved?.tabStrip && typeof saved.tabStrip === "object" && !Array.isArray(saved.tabStrip)
        ? { tabStrip: saved.tabStrip }
        : {}),
      ...(Array.isArray(saved?.sidebarOrder)
        ? {
            sidebarOrder: saved.sidebarOrder.filter((x) => typeof x === "string" && x.trim()).map((x) => x.trim()),
            sidebarOrderUpdatedAt:
              Number.isFinite(Number(saved.sidebarOrderUpdatedAt)) && Number(saved.sidebarOrderUpdatedAt) > 0
                ? Math.floor(Number(saved.sidebarOrderUpdatedAt))
                : 0,
          }
        : {}),
      personaMod: {
        ...DEFAULT_AGENTIC_CONFIG.personaMod,
        ...(saved?.personaMod && typeof saved.personaMod === "object" && !Array.isArray(saved.personaMod)
          ? saved.personaMod
          : {}),
        opencodeEnabledModels: normalizeOpencodeEnabledModels(saved?.personaMod?.opencodeEnabledModels),
        chatgptEnabledModels: normalizeChatGptEnabledModels(saved?.personaMod?.chatgptEnabledModels),
        freebuffEnabledModels: freebuffProvider.normalizeFreebuffEnabledModels(saved?.personaMod?.freebuffEnabledModels),
        freebuffTransport: freebuffProvider.normalizeFreebuffTransport(saved?.personaMod?.freebuffTransport),
      },
    };
    const hadPrevConfigCache = Boolean(this._agenticConfigCache);
    this._agenticConfigCache = { key: cfgKey, value: normalized };
    if (hadPrevConfigCache) {
      this._agenticConfigRev = (this._agenticConfigRev || 0) + 1;
      this._providersStateCache = null;
      if (this._personaStateCache && typeof this._personaStateCache.clear === "function") {
        this._personaStateCache.clear();
      }
      this.invalidateAvailableModelsCache();
    }
    return normalized;
  }

  saveAgenticConfig(partial = {}) {
    const cur = this.getAgenticConfig();
    const mergeStringMap = (baseObj, patchObj) => {
      const out =
        baseObj && typeof baseObj === "object" && !Array.isArray(baseObj) ? { ...baseObj } : {};
      if (patchObj && typeof patchObj === "object" && !Array.isArray(patchObj)) {
        for (const [k, v] of Object.entries(patchObj)) {
          if (!k) continue;
          if (v === null || v === undefined || String(v).trim() === "") {
            delete out[k];
          } else {
            out[k] = String(v).trim();
          }
        }
      }
      return out;
    };
    const curPm = cur.personaMod && typeof cur.personaMod === "object" ? cur.personaMod : {};
    const patchPm =
      partial?.personaMod && typeof partial.personaMod === "object" && !Array.isArray(partial.personaMod)
        ? { ...partial.personaMod }
        : null;
    const nextPm = { ...curPm };
    if (patchPm) {
      const mergedThreads = {
        ...(curPm.threadVariants && typeof curPm.threadVariants === "object" && !Array.isArray(curPm.threadVariants)
          ? curPm.threadVariants
          : {}),
      };
      if (
        patchPm.threadVariants &&
        typeof patchPm.threadVariants === "object" &&
        !Array.isArray(patchPm.threadVariants)
      ) {
        for (const [k, v] of Object.entries(patchPm.threadVariants)) {
          const key = String(k || "").trim().toLowerCase();
          if (!key) continue;
          if (v === null || v === undefined) {
            delete mergedThreads[key];
          } else if (typeof v === "object") {
            const prev = mergedThreads[key];
            const prevTs = Number(prev?.updatedAtMs || 0);
            const rawNextTs = Number(v.updatedAtMs || 0);
            // Ignore stale entries from cached client maps so switching chats cannot clobber a newer selection.
            if (prev && rawNextTs > 0 && rawNextTs < prevTs) {
              continue;
            }
            const av = String(v.activeVariantId || "").trim();
            mergedThreads[key] = {
              activeVariantId: av,
              thinkingLevel: av ? personaMod.normalizeThinkingLevel(v.thinkingLevel || "") : "",
              updatedAtMs: rawNextTs || Date.now(),
            };
          }
        }
      }
      if (typeof patchPm.conversationId === "string" && patchPm.conversationId.trim()) {
        const cid = patchPm.conversationId.trim().toLowerCase();
        const prevTv = mergedThreads[cid] && typeof mergedThreads[cid] === "object" ? mergedThreads[cid] : {};
        const nextVariant =
          typeof patchPm.activeVariantId === "string"
            ? patchPm.activeVariantId.trim()
            : String(prevTv.activeVariantId || "").trim();
        const nextThinking =
          typeof patchPm.thinkingLevel === "string"
            ? personaMod.normalizeThinkingLevel(patchPm.thinkingLevel)
            : personaMod.normalizeThinkingLevel(prevTv.thinkingLevel || "");
        if (!nextVariant) {
          mergedThreads[cid] = {
            activeVariantId: "",
            thinkingLevel: "",
            updatedAtMs: Date.now(),
          };
        } else {
          mergedThreads[cid] = {
            activeVariantId: nextVariant,
            thinkingLevel: nextThinking,
            updatedAtMs: Date.now(),
          };
        }
        delete patchPm.conversationId;
        delete patchPm.activeVariantId;
        delete patchPm.thinkingLevel;
      } else {
        delete patchPm.conversationId;
      }
      if (
        patchPm.personaBaseModels &&
        typeof patchPm.personaBaseModels === "object" &&
        !Array.isArray(patchPm.personaBaseModels)
      ) {
        patchPm.personaBaseModels = {
          ...(curPm.personaBaseModels &&
          typeof curPm.personaBaseModels === "object" &&
          !Array.isArray(curPm.personaBaseModels)
            ? curPm.personaBaseModels
            : {}),
          ...patchPm.personaBaseModels,
        };
      }
      if (Object.prototype.hasOwnProperty.call(patchPm, "opencodeEnabledModels")) {
        patchPm.opencodeEnabledModels = normalizeOpencodeEnabledModels(patchPm.opencodeEnabledModels);
      }
      if (Object.prototype.hasOwnProperty.call(patchPm, "chatgptEnabledModels")) {
        patchPm.chatgptEnabledModels = normalizeChatGptEnabledModels(patchPm.chatgptEnabledModels);
      }
      if (Object.prototype.hasOwnProperty.call(patchPm, "freebuffEnabledModels")) {
        patchPm.freebuffEnabledModels = freebuffProvider.normalizeFreebuffEnabledModels(patchPm.freebuffEnabledModels);
      }
      if (Object.prototype.hasOwnProperty.call(patchPm, "freebuffTransport")) {
        patchPm.freebuffTransport = freebuffProvider.normalizeFreebuffTransport(patchPm.freebuffTransport);
      }
      const mergedOrchThreads = {
        ...(curPm.orchestratorThreadVariants && typeof curPm.orchestratorThreadVariants === "object" && !Array.isArray(curPm.orchestratorThreadVariants)
          ? curPm.orchestratorThreadVariants
          : {}),
      };
      if (
        patchPm.orchestratorThreadVariants &&
        typeof patchPm.orchestratorThreadVariants === "object" &&
        !Array.isArray(patchPm.orchestratorThreadVariants)
      ) {
        for (const [k, v] of Object.entries(patchPm.orchestratorThreadVariants)) {
          const key = String(k || "").trim().toLowerCase();
          if (!key) continue;
          if (v === null || v === undefined) {
            delete mergedOrchThreads[key];
          } else if (typeof v === "object") {
            const prev = mergedOrchThreads[key];
            const prevTs = Number(prev?.updatedAtMs || 0);
            const rawNextTs = Number(v.updatedAtMs || 0);
            if (prev && rawNextTs > 0 && rawNextTs < prevTs) {
              continue;
            }
            const av = String(v.activeVariantId || "").trim();
            mergedOrchThreads[key] = {
              activeVariantId: av,
              thinkingLevel: av ? personaMod.normalizeThinkingLevel(v.thinkingLevel || "") : "",
              updatedAtMs: rawNextTs || Date.now(),
            };
          }
        }
      }
      Object.assign(nextPm, patchPm);
      nextPm.threadVariants = personaMod.pruneThreadVariants(mergedThreads, 200);
      nextPm.orchestratorThreadVariants = personaMod.pruneThreadVariants(mergedOrchThreads, 200);
    }
    delete nextPm.conversationId;
    const next = {
      ...cur,
      ...(partial && typeof partial === "object" ? partial : {}),
      remoteSync: {
        ...cur.remoteSync,
        ...(partial?.remoteSync && typeof partial.remoteSync === "object" ? partial.remoteSync : {}),
      },
      identity: normalizeIdentityConfig(partial?.identity, cur.identity),
      festive: normalizeFestiveConfig(partial?.festive, cur.festive),
      claudeDesktop: {
        ...(cur.claudeDesktop && typeof cur.claudeDesktop === "object" ? cur.claudeDesktop : {}),
        ...(partial?.claudeDesktop && typeof partial.claudeDesktop === "object" ? partial.claudeDesktop : {}),
      },
      personaMod: nextPm,
      accountNicknames: mergeStringMap(cur.accountNicknames, partial?.accountNicknames),
      accountPlans: mergeStringMap(cur.accountPlans, partial?.accountPlans),
      fallback: modelFallback.normalizeFallbackConfig({
        ...(cur.fallback && typeof cur.fallback === "object" ? cur.fallback : {}),
        ...(partial?.fallback && typeof partial.fallback === "object" ? partial.fallback : {}),
      }),
      swarm: normalizeSwarmConfig({
        ...(cur.swarm && typeof cur.swarm === "object" ? cur.swarm : {}),
        ...(partial?.swarm && typeof partial.swarm === "object" ? partial.swarm : {}),
      }),
      voiceAgent: voiceAgent.normalizeVoiceAgentConfig({
        ...(cur.voiceAgent && typeof cur.voiceAgent === "object" ? cur.voiceAgent : {}),
        ...(partial?.voiceAgent && typeof partial.voiceAgent === "object" ? partial.voiceAgent : {}),
      }),
    };
    if (partial?.tabStrip && typeof partial.tabStrip === "object" && !Array.isArray(partial.tabStrip)) {
      const curTs = Number(cur.tabStrip?.updatedAt || 0);
      const nextTs = Number(partial.tabStrip.updatedAt || 0);
      if (!cur.tabStrip || nextTs >= curTs) {
        next.tabStrip = { ...partial.tabStrip };
      } else {
        next.tabStrip = cur.tabStrip;
      }
    }
    if (Array.isArray(partial?.sidebarOrder)) {
      const curOrderTs = Number(cur.sidebarOrderUpdatedAt || 0);
      const nextOrderTs =
        Number.isFinite(Number(partial.sidebarOrderUpdatedAt)) && Number(partial.sidebarOrderUpdatedAt) > 0
          ? Math.floor(Number(partial.sidebarOrderUpdatedAt))
          : 0;
      if (!Array.isArray(cur.sidebarOrder) || nextOrderTs >= curOrderTs) {
        next.sidebarOrder = partial.sidebarOrder
          .filter((x) => typeof x === "string" && x.trim())
          .map((x) => x.trim());
        next.sidebarOrderUpdatedAt = nextOrderTs || Date.now();
      } else {
        next.sidebarOrder = cur.sidebarOrder;
        next.sidebarOrderUpdatedAt = curOrderTs;
      }
    }
    if (next.mods && typeof next.mods === "object") {
      delete next.mods.modelPicker;
      delete next.mods.modelHijack;
    }
    delete next.activeProviderModel;
    if (jsonValuesEqual(cur, next)) {
      return cur;
    }
    if ((cur?.mods?.neonModelLock !== false) !== (next?.mods?.neonModelLock !== false)) {
      this.invalidateAvailableModelsCache();
    }
    this._agenticConfigCache = null;
    writeJsonAtomic(getAgenticConfigFile(), next, 0o600);
    this.invalidateResponseCaches();
    this.scheduleRemoteSyncTimer();
    this.emitStateChange();
    return next;
  }

  getIdentity() {
    const cfg = this.getAgenticConfig();
    const customAvatar = normalizeIdentityAvatarDataUrl(cfg.identity?.avatarDataUrl);
    let avatarDataUrl = customAvatar || null;
    let hasCustomAvatar = Boolean(customAvatar);
    if (!avatarDataUrl) {
      const avatarCandidates = [
        path.join(__dirname, "avatar.png"),
        path.join(getPatchDir(), "avatar.png"),
      ];
      for (const p of avatarCandidates) {
        try {
          const st = fs.statSync(p);
          if (!st.isFile()) continue;
          const sig = `${p}:${st.mtimeMs}:${st.size}`;
          if (this._defaultAvatarCache && this._defaultAvatarCache.sig === sig) {
            avatarDataUrl = this._defaultAvatarCache.dataUrl;
          } else {
            avatarDataUrl = `data:image/png;base64,${fs.readFileSync(p).toString("base64")}`;
            this._defaultAvatarCache = { sig, dataUrl: avatarDataUrl };
          }
          break;
        } catch {}
      }
    }
    return {
      displayName: cfg.identity?.displayName || DEFAULT_IDENTITY_DISPLAY_NAME,
      defaultDisplayName: DEFAULT_IDENTITY_DISPLAY_NAME,
      planBadge: cfg.identity?.planBadge || "",
      maskNativeIdentity: cfg.identity?.maskNativeIdentity !== false,
      avatarDataUrl,
      hasCustomAvatar,
    };
  }

  async listProviderModels(providerRaw, opts = {}) {
    if (String(providerRaw || "").trim().toLowerCase() === "all") {
      const ids = ["antigravity", "claude", "opencode"];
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
        const stdout = await new Promise((resolve) => {
          execFile(
            ocBin,
            ["models", "list", "--json"],
            { encoding: "utf8", timeout: 5000, maxBuffer: 1024 * 1024 },
            (err, out) => resolve(err ? "" : out || "")
          );
        });
        if (stdout) {
          const parsed = JSON.parse(stdout);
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
    const disc = this.discoverProfiles();
    const oauthProfiles = disc.profiles.filter(
      (p) =>
        p.hasCredentials &&
        !this.isProfileDisabled(p) &&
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
            "User-Agent": DEFAULT_ANTIGRAVITY_USER_AGENT,
            "X-Aicode-Account-Track": "consumer",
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
    if (this.disabledProfiles.has(pName) || this.deletedProfiles.has(pName)) {
      this.disabledProfiles.delete(pName);
      this.deletedProfiles.delete(pName);
      this.saveProxyState();
    }
    this.quotaCache = null;
    this.emitStateChange();
    return { profile: pName, status: this.getStatus() };
  }

  exportCredentialBundle() {
    return buildLocalCredentialBundle({
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
    });
  }

  applyRemoteCredentialBundle(bundle, opts = {}) {
    const syncClaude = opts.syncClaude !== false;
    let filesWritten = 0;
    const mergeProviderStore = (existing, incoming) => {
      if (!existing || typeof existing !== "object") return incoming;
      if (!Array.isArray(incoming?.accounts)) {
        const exTs = Number(existing.updatedAtMs || existing.expiresAtMs) || 0;
        const inTs = Number(incoming?.updatedAtMs || incoming?.expiresAtMs) || 0;
        return inTs >= exTs ? incoming : existing;
      }
      const byId = new Map();
      const exList = Array.isArray(existing.accounts) ? existing.accounts : [];
      for (const acct of exList) {
        if (!acct || typeof acct !== "object") continue;
        const key = acct.id || acct.email || acct.accountId;
        if (!key) continue;
        byId.set(String(key), acct);
      }
      for (const acct of incoming.accounts) {
        if (!acct || typeof acct !== "object") continue;
        const key = acct.id || acct.email || acct.accountId;
        if (!key) continue;
        const sk = String(key);
        const prev = byId.get(sk);
        if (!prev) {
          byId.set(sk, acct);
        } else {
          const prevTs = Number(prev.updatedAtMs || prev.expiresAtMs) || 0;
          const nextTs = Number(acct.updatedAtMs || acct.expiresAtMs) || 0;
          const merged = nextTs > prevTs ? { ...prev, ...acct } : { ...acct, ...prev };
          const prevExp = Number(prev.expiresAtMs) || 0;
          const nextExp = Number(acct.expiresAtMs) || 0;
          if ((prev.refreshToken || acct.refreshToken) && (prevExp > 0 || nextExp > 0) && prevExp !== nextExp) {
            const credSrc = nextExp > prevExp ? acct : prev;
            merged.accessToken = credSrc.accessToken || "";
            merged.refreshToken = credSrc.refreshToken || "";
            merged.expiresAtMs = Number(credSrc.expiresAtMs) || 0;
            merged.authExpired = Boolean(credSrc.authExpired);
            merged.authExpiredAtMs = Number(credSrc.authExpiredAtMs) || 0;
            merged.authExpiredReason = typeof credSrc.authExpiredReason === "string" ? credSrc.authExpiredReason : "";
          }
          byId.set(sk, merged);
        }
      }
      const mergedAccounts = Array.from(byId.values());
      const hasId = (id) => Boolean(id) && mergedAccounts.some((a) => a.id === id);
      const activeId = hasId(existing.activeId)
        ? existing.activeId
        : hasId(incoming.activeId)
          ? incoming.activeId
          : mergedAccounts[0]?.id || "";
      const out = { ...existing, ...incoming, accounts: mergedAccounts };
      if ("activeId" in existing || "activeId" in incoming) out.activeId = activeId;
      if ("activeAccountId" in existing || "activeAccountId" in incoming) {
        out.activeAccountId = hasId(existing.activeAccountId)
          ? existing.activeAccountId
          : hasId(incoming.activeAccountId)
            ? incoming.activeAccountId
            : activeId;
      }
      return out;
    };

    if (bundle.minimaxAccounts && typeof bundle.minimaxAccounts === "object") {
      try {
        const mgr = personaMod.createMinimaxLoginManager({
          authPath: path.join(getAgenticConfigDir(), "minimax-auth.json"),
        });
        mgr.importAccountsBundle(bundle.minimaxAccounts);
        filesWritten += 1;
      } catch (err) {
        try { console.error("[accountProxy] minimaxAccounts import error:", err?.message || err); } catch {}
      }
    }
    if (bundle.providerStores && typeof bundle.providerStores === "object") {
      const cfgDir = getAgenticConfigDir();
      const allowedStores = new Set([
        "minimax-auth.json",
        "claude-providers.json",
        "aistudio-accounts.json",
        "geminiweb-accounts.json",
        "opencode-accounts.json",
        "freebuff-accounts.json",
        "freebuff-device-key.json",
        "freebuff-state.json",
        "chatgpt-accounts.json",
        "tokenmaxxing-accounts.json",
      ]);
      for (const [fname, data] of Object.entries(bundle.providerStores)) {
        if (!allowedStores.has(fname) || !data || typeof data !== "object") continue;
        try {
          const dest = path.join(cfgDir, fname);
          const existing = readJsonSafe(dest, null);
          const merged = mergeProviderStore(existing, data);
          writeFileAtomic(dest, Buffer.from(JSON.stringify(merged, null, 2) + "\n", "utf8"), 0o600);
          filesWritten += 1;
        } catch (err) {
          try { console.error(`[accountProxy] providerStore merge error (${fname}):`, err?.message || err); } catch {}
        }
      }
    }
    if (bundle.personaMod && typeof bundle.personaMod === "object") {
      try {
        const curPm = this.getAgenticConfig()?.personaMod || {};
        const mergedThreads = {
          ...(curPm.threadVariants && typeof curPm.threadVariants === "object" && !Array.isArray(curPm.threadVariants)
            ? curPm.threadVariants
            : {}),
        };
        if (
          bundle.personaMod.threadVariants &&
          typeof bundle.personaMod.threadVariants === "object" &&
          !Array.isArray(bundle.personaMod.threadVariants)
        ) {
          for (const [k, v] of Object.entries(bundle.personaMod.threadVariants)) {
            const key = String(k || "").trim().toLowerCase();
            if (!key || !v || typeof v !== "object") continue;
            const prev = mergedThreads[key];
            const prevTs = Number(prev?.updatedAtMs || 0);
            const nextTs = Number(v.updatedAtMs || 0);
            if (!prev || nextTs >= prevTs) {
              if (String(v.activeVariantId || "").trim()) {
                mergedThreads[key] = {
                  activeVariantId: String(v.activeVariantId).trim(),
                  thinkingLevel: personaMod.normalizeThinkingLevel(v.thinkingLevel || ""),
                  updatedAtMs: nextTs || Date.now(),
                };
              } else {
                mergedThreads[key] = {
                  activeVariantId: "",
                  thinkingLevel: "",
                  updatedAtMs: nextTs || Date.now(),
                };
              }
            }
          }
        }
        const mergedOrchThreads = {
          ...(curPm.orchestratorThreadVariants && typeof curPm.orchestratorThreadVariants === "object" && !Array.isArray(curPm.orchestratorThreadVariants)
            ? curPm.orchestratorThreadVariants
            : {}),
        };
        if (
          bundle.personaMod.orchestratorThreadVariants &&
          typeof bundle.personaMod.orchestratorThreadVariants === "object" &&
          !Array.isArray(bundle.personaMod.orchestratorThreadVariants)
        ) {
          for (const [k, v] of Object.entries(bundle.personaMod.orchestratorThreadVariants)) {
            const key = String(k || "").trim().toLowerCase();
            if (!key || !v || typeof v !== "object") continue;
            const prev = mergedOrchThreads[key];
            const prevTs = Number(prev?.updatedAtMs || 0);
            const nextTs = Number(v.updatedAtMs || 0);
            if (!prev || nextTs >= prevTs) {
              const av = String(v.activeVariantId || "").trim();
              mergedOrchThreads[key] = {
                activeVariantId: av,
                thinkingLevel: av ? personaMod.normalizeThinkingLevel(v.thinkingLevel || "") : "",
                updatedAtMs: nextTs,
              };
            }
          }
        }
        const pmPatch = {
          threadVariants: personaMod.pruneThreadVariants(mergedThreads, 200),
          orchestratorThreadVariants: personaMod.pruneThreadVariants(mergedOrchThreads, 200),
        };
        if (
          bundle.personaMod.personaBaseModels &&
          typeof bundle.personaMod.personaBaseModels === "object" &&
          !Array.isArray(bundle.personaMod.personaBaseModels)
        ) {
          pmPatch.personaBaseModels = {
            ...(curPm.personaBaseModels && typeof curPm.personaBaseModels === "object" ? curPm.personaBaseModels : {}),
            ...bundle.personaMod.personaBaseModels,
          };
        }
        if (bundle.personaMod.pendingNewThreadVariant && typeof bundle.personaMod.pendingNewThreadVariant === "object") {
          const curPendingTs = Number(curPm.pendingNewThreadVariant?.updatedAtMs || 0);
          const nextPendingTs = Number(bundle.personaMod.pendingNewThreadVariant.updatedAtMs || 0);
          const ageMs = Date.now() - nextPendingTs;
          if (nextPendingTs > 0 && ageMs >= 0 && ageMs <= 120_000 && nextPendingTs >= curPendingTs) {
            pmPatch.pendingNewThreadVariant = bundle.personaMod.pendingNewThreadVariant;
          }
        }
        if (bundle.personaMod.pendingNewThreadOrchestratorVariant && typeof bundle.personaMod.pendingNewThreadOrchestratorVariant === "object") {
          const curPendingTs = Number(curPm.pendingNewThreadOrchestratorVariant?.updatedAtMs || 0);
          const nextPendingTs = Number(bundle.personaMod.pendingNewThreadOrchestratorVariant.updatedAtMs || 0);
          const ageMs = Date.now() - nextPendingTs;
          if (nextPendingTs > 0 && ageMs >= 0 && ageMs <= 120_000 && nextPendingTs >= curPendingTs) {
            pmPatch.pendingNewThreadOrchestratorVariant = bundle.personaMod.pendingNewThreadOrchestratorVariant;
          }
        }
        this.saveAgenticConfig({ personaMod: pmPatch });
        filesWritten += 1;
      } catch (err) {
        try { console.error("[accountProxy] personaMod merge error:", err?.message || err); } catch {}
      }
    }
    if (
      (bundle.tabStrip && typeof bundle.tabStrip === "object" && !Array.isArray(bundle.tabStrip)) ||
      Array.isArray(bundle.sidebarOrder)
    ) {
      try {
        const uiPatch = {};
        if (bundle.tabStrip && typeof bundle.tabStrip === "object" && !Array.isArray(bundle.tabStrip)) {
          uiPatch.tabStrip = bundle.tabStrip;
        }
        if (Array.isArray(bundle.sidebarOrder)) {
          uiPatch.sidebarOrder = bundle.sidebarOrder;
          uiPatch.sidebarOrderUpdatedAt =
            Number.isFinite(Number(bundle.sidebarOrderUpdatedAt)) && Number(bundle.sidebarOrderUpdatedAt) > 0
              ? Math.floor(Number(bundle.sidebarOrderUpdatedAt))
              : 0;
        }
        this.saveAgenticConfig(uiPatch);
        filesWritten += 1;
      } catch (err) {
        try { console.error("[accountProxy] tabStrip/sidebarOrder merge error:", err?.message || err); } catch {}
      }
    }
    const hasCoreProfiles = Boolean(
      bundle && typeof bundle === "object" && bundle.profiles && typeof bundle.profiles === "object"
    );
    const extracted = hasCoreProfiles
      ? extractRemoteCredentialBundle(bundle, getProfilesSnapshotDir(), {
          syncClaude,
          homeDir: getHome(),
        })
      : { syncedProfiles: [], filesWritten: 0 };
    if (extracted && typeof extracted === "object") {
      extracted.filesWritten = (Number(extracted.filesWritten) || 0) + filesWritten;
    }
    if (filesWritten > 0) {
      this.minimaxLoginManager = null;
      this.tokenmaxxingManager = null;
      this.claudeProviderManager = null;
      this.aiStudioProviderManager = null;
      this.geminiWebProviderManager = null;
      this.opencodeProviderManager = null;
      this.chatgptProviderManager = null;
      this.emitStateChange();
    }

    const prevDisabledProfilesSnap = [...this.disabledProfiles].sort().join("\n");
    const prevDisabledEmailsSnap = [...this.disabledEmails].sort().join("\n");
    if (Array.isArray(bundle?.disabledProfiles)) {
      const remoteDisabledProfiles = new Set(
        bundle.disabledProfiles.filter((name) => typeof name === "string" && PROFILE_NAME_RE.test(name))
      );
      const hasRemoteDisabledEmails = Array.isArray(bundle?.disabledEmails);
      const remoteDisabledEmails = hasRemoteDisabledEmails
        ? new Set(
            bundle.disabledEmails
              .filter((ek) => typeof ek === "string" && ek.includes(":"))
              .map((ek) => ek.trim().toLowerCase())
          )
        : null;
      const syncedSet = new Set(extracted.syncedProfiles);
      // Replace disabled state for profiles synced in this bundle so remote re-enables clear stale local disables.
      for (const name of syncedSet) {
        if (!remoteDisabledProfiles.has(name)) {
          this.disabledProfiles.delete(name);
        }
      }
      for (const name of remoteDisabledProfiles) {
        this.disabledProfiles.add(name);
      }
      if (hasRemoteDisabledEmails && syncedSet.size > 0) {
        const preDisc = discoverProfiles({
          deduplicate: false,
          disabledProfiles: new Set(),
          disabledEmails: new Set(),
          activeProfile: this.activeProfileOverride,
        });
        const allRaw = Array.isArray(preDisc.rawProfiles) ? preDisc.rawProfiles : preDisc.profiles;
        const enabledEmailKeys = new Set();
        for (const p of allRaw) {
          if (!p || !syncedSet.has(p.name) || remoteDisabledProfiles.has(p.name)) continue;
          const ek = getProfileEmailDisableKey(p);
          if (ek && !remoteDisabledEmails.has(ek)) {
            enabledEmailKeys.add(ek);
          }
        }
        for (const ek of enabledEmailKeys) {
          this.disabledEmails.delete(ek);
        }
        for (const alias of allRaw) {
          if (!alias || remoteDisabledProfiles.has(alias.name)) continue;
          const ek = getProfileEmailDisableKey(alias);
          if (ek && enabledEmailKeys.has(ek)) {
            this.disabledProfiles.delete(alias.name);
          }
        }
      }
      if (remoteDisabledEmails) {
        for (const ek of remoteDisabledEmails) {
          this.disabledEmails.add(ek);
        }
      }
    } else if (Array.isArray(bundle?.disabledEmails)) {
      for (const ek of bundle.disabledEmails) {
        if (typeof ek === "string" && ek.includes(":")) {
          this.disabledEmails.add(ek.trim().toLowerCase());
        }
      }
    }
    const disabledChanged =
      [...this.disabledProfiles].sort().join("\n") !== prevDisabledProfilesSnap ||
      [...this.disabledEmails].sort().join("\n") !== prevDisabledEmailsSnap;

    if (extracted.syncedProfiles.length > 0) {
      const disc = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        disabledEmails: this.disabledEmails,
        activeProfile: this.activeProfileOverride,
      });
      const oauthSynced = extracted.syncedProfiles.filter((n) => {
        const entry = disc.profiles.find((p) => p.name === n);
        return entry && entry.authMethod !== "claude" && !this.isProfileDisabled(entry);
      });
      const existingActiveValid =
        this.activeProfileOverride &&
        disc.profiles.some(
          (p) =>
            p.name === this.activeProfileOverride &&
            p.hasCredentials &&
            !this.isProfileDisabled(p)
        );
      if (!existingActiveValid) {
        const activePool = oauthSynced.length > 0 ? oauthSynced : extracted.syncedProfiles.filter((n) => !this.disabledProfiles.has(n));
        const targetProfile = activePool.includes("default") ? "default" : activePool[0] || null;
        this.activeProfileOverride = targetProfile;
        this.saveProxyState();
        if (targetProfile && oauthSynced.includes(targetProfile)) {
          void this.syncActiveProfileToDisk(targetProfile).catch(() => {});
        }
      } else {
        this.saveProxyState();
      }
    } else if (disabledChanged) {
      this.saveProxyState();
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
    this.deletedProfiles.delete(profileName);
    const savedMeta = inspectTokenMeta(targetDir);
    const savedEmailKey = savedMeta ? getProfileEmailDisableKey({ ...savedMeta, name: profileName }) : null;
    if (savedEmailKey) {
      this.disabledEmails.delete(savedEmailKey);
      this.deletedEmails.delete(savedEmailKey);
    }
    this.activeProfileOverride = profileName;
    this.saveProxyState();
    invalidateDiscoverProfilesCache();
    this.saveAgenticConfig({ accountMode: "local" });
    this.quotaCache = null;
    this.invalidateAvailableModelsCache();
    const status = this.emitStateChange(true);
    return {
      profile: profileName,
      filesCopied: copied,
      status,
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

  scheduleMinimaxRefreshTimer() {
    if (this.minimaxRefreshInitTimer) {
      clearTimeout(this.minimaxRefreshInitTimer);
      this.minimaxRefreshInitTimer = null;
    }
    if (this.minimaxRefreshTimer) {
      clearInterval(this.minimaxRefreshTimer);
      this.minimaxRefreshTimer = null;
    }
    if (!this.started || !this.isDaemon) return;
    // Remote-sync followers skip proactive refresh so they do not race the authoritative host on single-use refresh tokens.
    if (this.getAgenticConfig()?.remoteSync?.enabled) return;
    const refreshMarginMs = 4 * 60 * 60_000;
    const runRefresh = () => {
      if (!this.started || this.getAgenticConfig()?.remoteSync?.enabled) return;
      try {
        const mgr = this.getMinimaxLoginManager();
        if (typeof mgr?.refreshExpiringAccounts === "function") {
          void mgr.refreshExpiringAccounts(this.getPersonaSettings().region, refreshMarginMs).catch(() => {});
        }
      } catch {}
    };
    this.minimaxRefreshInitTimer = setTimeout(() => {
      this.minimaxRefreshInitTimer = null;
      runRefresh();
    }, 15_000);
    this.minimaxRefreshInitTimer.unref?.();
    this.minimaxRefreshTimer = setInterval(runRefresh, 10 * 60_000);
    this.minimaxRefreshTimer.unref?.();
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
    if (typeof personaMod.fetchLiveOpencodeZenModelIds === "function") {
      void personaMod.fetchLiveOpencodeZenModelIds().catch(() => {});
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

      const serverRuntime = {
        activeMgr: this,
        inFlightRequests: 0,
        drainWaiters: new Set(),
      };
      this._serverRuntime = serverRuntime;

      const safeHandleProxyRequest = (upstream, req, res) => {
        const targetMgr = serverRuntime.activeMgr || this;
        Promise.resolve(targetMgr.handleProxyRequest(upstream, req, res)).catch((err) => {
          try {
            if (!res.headersSent && !res.writableEnded && !res.destroyed) {
              const payload = JSON.stringify({
                error: `Proxy request error: ${String(err?.message || err)}`,
              });
              res.writeHead(502, {
                "Content-Type": "application/json",
                "Content-Length": String(Buffer.byteLength(payload)),
              });
              res.end(payload);
            } else if (!res.writableEnded && !res.destroyed) {
              res.end();
            }
          } catch {}
        });
      };

      const trackRequestLifecycle = (upstream, req, res) => {
        const curMgr = serverRuntime.activeMgr || this;
        serverRuntime.inFlightRequests += 1;
        curMgr._inFlightRequests = serverRuntime.inFlightRequests;
        let done = false;
        const onDone = () => {
          if (done) return;
          done = true;
          serverRuntime.inFlightRequests = Math.max(0, serverRuntime.inFlightRequests - 1);
          const latestMgr = serverRuntime.activeMgr || this;
          latestMgr._inFlightRequests = serverRuntime.inFlightRequests;
          if (serverRuntime.inFlightRequests === 0 && serverRuntime.drainWaiters.size > 0) {
            for (const fn of [...serverRuntime.drainWaiters]) {
              try {
                fn();
              } catch {}
            }
          }
          if (serverRuntime.inFlightRequests === 0 && latestMgr._drainWaiters && latestMgr._drainWaiters.size > 0) {
            for (const fn of [...latestMgr._drainWaiters]) {
              try {
                fn();
              } catch {}
            }
          }
        };
        res.once?.("finish", onDone);
        res.once?.("close", onDone);
        safeHandleProxyRequest(upstream, req, res);
      };

      this.cloudCodeServer = http.createServer((req, res) => {
        trackRequestLifecycle(ccUpstream, req, res);
      });
      this.apiServer = http.createServer((req, res) => {
        trackRequestLifecycle(apiUpstream, req, res);
      });
      for (const srv of [this.cloudCodeServer, this.apiServer]) {
        // Outlive Go http.Transport's 90s idle keep-alive pool so pooled sockets are not reset mid-reuse.
        srv.keepAliveTimeout = 120_000;
        srv.headersTimeout = 125_000;
        srv.requestTimeout = 0;
      }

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
      try {
        if (!hasImportedAntigravityProfiles(getProfilesSnapshotDir())) {
          const importRes = importNativeAntigravityAccount();
          if (importRes?.imported && importRes.profileName) {
            if (!this.activeProfileOverride && importRes.activated) {
              this.activeProfileOverride = importRes.profileName;
            }
            this.disabledProfiles.delete(importRes.profileName);
          }
        }
      } catch {}
      try {
        ensureDecoupledSessionToken({ force: false });
      } catch {}
      // Re-heal after the language_server signs itself out, otherwise the UI stays on the sign-in screen.
      if (!this.decoupledHealTimer) {
        this.decoupledHealTimer = setInterval(() => {
          try {
            ensureDecoupledSessionToken({ force: false });
          } catch {}
        }, 15_000);
        this.decoupledHealTimer.unref?.();
      }
      this.scheduleMinimaxRefreshTimer();
      this.scheduleRemoteSyncTimer();
      // Warm pooled quota cache immediately on startup so the first fetchAvailableModels
      // call reports pooled headroom without blocking cold sends.
      this.warmCachesOnBoot();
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

  stopBackgroundTimers() {
    if (this._proxyStateSaveTimer) {
      this.saveProxyState();
    }
    if (this.remoteSyncTimer) {
      clearInterval(this.remoteSyncTimer);
      this.remoteSyncTimer = null;
    }
    if (this.minimaxRefreshInitTimer) {
      clearTimeout(this.minimaxRefreshInitTimer);
      this.minimaxRefreshInitTimer = null;
    }
    if (this.minimaxRefreshTimer) {
      clearInterval(this.minimaxRefreshTimer);
      this.minimaxRefreshTimer = null;
    }
    if (this.decoupledHealTimer) {
      clearInterval(this.decoupledHealTimer);
      this.decoupledHealTimer = null;
    }
  }

  adoptRuntimeFrom(oldMgr) {
    if (!oldMgr) return this;
    // Flush pending state writes on the previous manager before transferring ownership.
    if (typeof oldMgr.stopBackgroundTimers === "function") {
      oldMgr.stopBackgroundTimers();
    } else if (oldMgr._proxyStateSaveTimer && typeof oldMgr.saveProxyState === "function") {
      oldMgr.saveProxyState();
    }
    this.cloudCodeServer = oldMgr.cloudCodeServer;
    this.apiServer = oldMgr.apiServer;
    this.cloudCodePort = oldMgr.cloudCodePort;
    this.apiServerPort = oldMgr.apiServerPort;
    this.port = oldMgr.port;
    this.isDaemon = oldMgr.isDaemon;
    this.started = oldMgr.started;
    this.startPromise = oldMgr.startPromise;
    this.syncHub = oldMgr.syncHub || null;
    if (oldMgr.quotaCache) this.quotaCache = oldMgr.quotaCache;
    if (oldMgr.lastGoodAvailableModels) this.lastGoodAvailableModels = oldMgr.lastGoodAvailableModels;
    if (oldMgr.planCache instanceof Map) this.planCache = oldMgr.planCache;
    if (Array.isArray(oldMgr.fallbackHistory)) this.fallbackHistory = oldMgr.fallbackHistory;
    if (Array.isArray(oldMgr.debugErrors)) this.debugErrors = oldMgr.debugErrors;
    if (Number.isFinite(oldMgr.debugErrorSeq)) this.debugErrorSeq = oldMgr.debugErrorSeq;
    if (oldMgr.pinnedOrchestratorModels instanceof Map) {
      this.pinnedOrchestratorModels = oldMgr.pinnedOrchestratorModels;
    }
    if (oldMgr.thoughtSignatureCache instanceof Map) {
      this.thoughtSignatureCache = oldMgr.thoughtSignatureCache;
    }
    if (oldMgr._serverRuntime) {
      this._serverRuntime = oldMgr._serverRuntime;
      this._serverRuntime.activeMgr = this;
      this._inFlightRequests = this._serverRuntime.inFlightRequests || 0;
    } else {
      this._inFlightRequests = oldMgr._inFlightRequests || 0;
    }
    this.loadProxyState();
    this.invalidateResponseCaches();
    this.invalidateAvailableModelsCache();
    this.invalidateHolywispEnvsCache();
    this.resetPersonaManagersIfReloaded({ force: false });
    if (this.syncHub) {
      this.syncHub.accountManager = this;
    }
    if (this.started && !this.decoupledHealTimer) {
      this.decoupledHealTimer = setInterval(() => {
        try {
          ensureDecoupledSessionToken({ force: false });
        } catch {}
      }, 15_000);
      this.decoupledHealTimer.unref?.();
    }
    this.scheduleMinimaxRefreshTimer();
    this.scheduleRemoteSyncTimer();
    oldMgr.started = false;
    oldMgr.startPromise = null;
    oldMgr.cloudCodeServer = null;
    oldMgr.apiServer = null;
    return this;
  }

  async stop(opts = {}) {
    const gracefulDrainMs = Math.max(0, Number(opts?.gracefulDrainMs) || 0);
    this.stopBackgroundTimers();
    const closeServer = (srv) =>
      new Promise((resolve) => {
        if (!srv) return resolve();
        let settled = false;
        let drainTimer = null;
        const runtime = this._serverRuntime;
        const getInFlight = () =>
          runtime ? runtime.inFlightRequests || 0 : this._inFlightRequests || 0;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (drainTimer) {
            clearTimeout(drainTimer);
            drainTimer = null;
          }
          if (runtime?.drainWaiters) runtime.drainWaiters.delete(onDrained);
          if (this._drainWaiters) this._drainWaiters.delete(onDrained);
          resolve();
        };
        const onDrained = () => {
          srv.closeIdleConnections?.();
        };
        srv.close(() => finish());
        if (gracefulDrainMs > 0) {
          srv.closeIdleConnections?.();
          if (getInFlight() <= 0) {
            srv.closeIdleConnections?.();
          } else {
            if (runtime?.drainWaiters) runtime.drainWaiters.add(onDrained);
            if (this._drainWaiters) this._drainWaiters.add(onDrained);
          }
          drainTimer = setTimeout(() => {
            srv.closeAllConnections?.();
            finish();
          }, gracefulDrainMs);
          drainTimer.unref?.();
        } else {
          srv.closeIdleConnections?.();
          srv.closeAllConnections?.();
        }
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
    let effectiveCcPort = this.cloudCodePort;
    if (this.hasLiveDaemonDiscovery()) {
      const daemonInfo = readJsonSafe(getProxyDiscoveryFile(), null);
      const daemonPort = Number(daemonInfo?.port || 0);
      if (Number.isInteger(daemonPort) && daemonPort > 0 && daemonPort <= 65535) {
        effectiveCcPort = daemonPort;
      }
    }
    const ccUrl = `http://127.0.0.1:${effectiveCcPort}`;
    const apiUrl = `http://127.0.0.1:${this.apiServerPort}`;
    rewriteFlagArg(spawnArgs, "--cloud_code_endpoint", ccUrl);
    rewriteFlagArg(spawnArgs, "--api_server_url", apiUrl);
    if (
      process.platform === "linux" &&
      process.env.AGY_DISABLE_SHARED_LS !== "1" &&
      Array.isArray(spawnArgs) &&
      !spawnArgs.some((a) => typeof a === "string" && (a === "--workspace_id" || a.startsWith("--workspace_id=")))
    ) {
      // Share the same --workspace_id as SSH remote windows (agy-hub-ssh -> ls_14b5b8b4e06bc747.json)
      // so devbox Electron and host PC attach to one language_server instead of running two stale caches.
      if (!spawnArgs.includes("--persistent_mode")) {
        spawnArgs.push("--persistent_mode");
      }
      spawnArgs.push("--workspace_id", "agy-hub-ssh");
    }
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
    const expectedEmail =
      typeof profileEntry?.email === "string" && profileEntry.email.includes("@")
        ? profileEntry.email.trim().toLowerCase()
        : "";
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
            const recEmail = extractTokenRecordEmail(obj);
            if (expectedEmail && recEmail && recEmail !== expectedEmail) {
              continue;
            }
            return { format: "jetski", filePath: jetskiPath, obj };
          }
        }
      }
      const oauthPath = path.join(dir, "oauth_creds.json");
      if (fs.existsSync(oauthPath)) {
        const obj = readJsonSafe(oauthPath);
        if (obj && typeof obj.access_token === "string") {
          const recEmail = extractTokenRecordEmail(obj);
          if (expectedEmail && recEmail && recEmail !== expectedEmail) {
            continue;
          }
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
    const profileEmail =
      typeof profileEntry?.email === "string" && profileEntry.email.includes("@")
        ? profileEntry.email.trim().toLowerCase()
        : "";
    const canWriteTarget = (targetFile, incomingEmail, isLiveActiveSync = false) => {
      if (!fs.existsSync(path.dirname(targetFile))) return false;
      if (!isLiveActiveSync && fs.existsSync(targetFile)) {
        const existingEmail = extractTokenRecordEmail(readJsonSafe(targetFile, null));
        if (existingEmail && incomingEmail && existingEmail !== incomingEmail) {
          if (!this.warnedTokenMismatchKeys) this.warnedTokenMismatchKeys = new Set();
          const warnKey = `${targetFile}:${existingEmail}:${incomingEmail}`;
          if (!this.warnedTokenMismatchKeys.has(warnKey)) {
            if (this.warnedTokenMismatchKeys.size >= 256) {
              const oldestKey = this.warnedTokenMismatchKeys.values().next().value;
              if (oldestKey !== undefined) this.warnedTokenMismatchKeys.delete(oldestKey);
            }
            this.warnedTokenMismatchKeys.add(warnKey);
            console.warn(
              `[AccountProxy] Refusing to overwrite ${targetFile} (${existingEmail}) with refreshed token for ${incomingEmail}`
            );
          }
          return false;
        }
      }
      return true;
    };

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
      const refreshedEmail = extractTokenRecordEmail(updated, tokenResp);
      if (profileEmail && refreshedEmail && refreshedEmail !== profileEmail) {
        console.warn(
          `[AccountProxy] Refusing to persist refreshed token for ${refreshedEmail} into profile ${profileEntry?.name} (${profileEmail})`
        );
        return;
      }

      const targets = new Set();
      const disc = discoverProfiles();
      const activeName = this.getActiveProfileName(disc);
      // Never write to ~/.gemini/jetski-standalone-oauth-token* while a live proxy is running:
      // language_server watches that file and cancels every active cascade on auth reload.
      const geminiLiveToken = path.resolve(path.join(disc.geminiDir, "jetski-standalone-oauth-token"));
      const geminiLiveUnifiedToken = path.resolve(path.join(disc.geminiDir, "jetski-standalone-oauth-token-unified"));
      const recResolved = path.resolve(rec.filePath);
      const isGeminiLivePath = (p) => {
        const rp = path.resolve(p);
        return rp === geminiLiveToken || rp === geminiLiveUnifiedToken;
      };
      if (!liveProxy || !isGeminiLivePath(recResolved)) {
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
        const isLiveSync = !liveProxy && path.resolve(targetFile) === geminiLiveToken && profileEntry.name === activeName;
        if (canWriteTarget(targetFile, refreshedEmail || profileEmail, isLiveSync)) {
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
      const refreshedEmail = extractTokenRecordEmail(updated, tokenResp);
      if (profileEmail && refreshedEmail && refreshedEmail !== profileEmail) {
        console.warn(
          `[AccountProxy] Refusing to persist refreshed oauth_creds for ${refreshedEmail} into profile ${profileEntry?.name} (${profileEmail})`
        );
        return;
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
        if (canWriteTarget(targetFile, refreshedEmail || profileEmail, false)) {
          writeJsonAtomic(targetFile, updated, 0o600);
        }
      }
    }
  }

  async getFreshAccessToken(profileName, forceRefresh = false) {
    if (!this.tokenCache) this.tokenCache = new Map();
    const cachedTok = !forceRefresh ? this.tokenCache.get(profileName) : null;
    if (cachedTok && cachedTok.accessToken && cachedTok.expiryMs - Date.now() >= TOKEN_REFRESH_SKEW_MS) {
      return { accessToken: cachedTok.accessToken, entry: cachedTok.entry };
    }
    if (forceRefresh) this.tokenCache.delete(profileName);

    const disc = this.discoverProfiles();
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
    if (Number.isFinite(expiryMs) && expiryMs > Date.now()) {
      this.tokenCache.set(profileName, { accessToken, expiryMs, entry });
    }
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
            const newExpiryMs = Date.now() + (Number(parsed.expires_in) || 3599) * 1000;
            this.tokenCache.set(profileName, { accessToken: parsed.access_token, expiryMs: newExpiryMs, entry });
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

  syncActiveProfileToDiskSync(targetName) {
    const disc = this.discoverProfiles();
    if (disc.geminiIsSymlink) {
      // Do not rewrite symlink or target dir while Antigravity/LS may have SQLite open.
      return { syncedDisk: false, reason: "symlink-mode" };
    }

    const entry = disc.profiles.find((p) => p.name === targetName);
    if (!entry || this.isProfileDisabled(entry)) {
      return { syncedDisk: false, reason: "profile-disabled" };
    }
    const candidateDirs = [entry?.snapshotDir, entry?.profileDir, entry?.tokenSourceDir].filter(
      (d, idx, arr) => d && arr.indexOf(d) === idx && fs.existsSync(d)
    );
    const credRelPaths = [
      "jetski-standalone-oauth-token",
      "oauth_creds.json",
      "google_accounts.json",
      path.join("antigravity", "oauth_creds.json"),
    ];
    const srcDir =
      candidateDirs.find((dir) => credRelPaths.some((rel) => fs.existsSync(path.join(dir, rel)))) ||
      candidateDirs[0] ||
      null;
    if (!srcDir) {
      return { syncedDisk: false, reason: "source-missing" };
    }

    const expectedEmail =
      typeof entry?.email === "string" && entry.email.includes("@")
        ? entry.email.trim().toLowerCase()
        : "";
    let copied = 0;
    for (const rel of credRelPaths) {
      const srcFile = path.join(srcDir, rel);
      const dstFile = path.join(disc.geminiDir, rel);
      if (!fs.existsSync(srcFile)) continue;
      if (rel === "jetski-standalone-oauth-token" || rel === "oauth_creds.json") {
        const srcEmail = extractTokenRecordEmail(readJsonSafe(srcFile, null));
        if (expectedEmail && srcEmail && srcEmail !== expectedEmail) {
          console.warn(
            `[AccountProxy] Skipping disk sync of ${srcFile}: token email ${srcEmail} does not match profile ${targetName} (${expectedEmail})`
          );
          continue;
        }
      }
      if (path.resolve(srcFile) !== path.resolve(dstFile)) {
        writeFileAtomic(dstFile, fs.readFileSync(srcFile), 0o600);
        copied += 1;
      }
    }
    const curState = readJsonSafe(getAccountStateFile(), {});
    writeJsonAtomic(getAccountStateFile(), {
      ...curState,
      mode: "auth-only",
      active_profile: targetName,
      ...(entry?.email ? { active_email: entry.email } : {}),
      updated_at: new Date().toISOString(),
    });
    return { syncedDisk: copied > 0, via: "native-fs" };
  }

  async syncActiveProfileToDisk(targetName) {
    return this.syncActiveProfileToDiskSync(targetName);
  }

  async switchProfile(targetRaw, opts = {}) {
    // Pool membership and auto-switch ride on switch opts so a live-only patch works without new preload methods.
    if (typeof opts?.autoSwitch === "boolean") return this.setAutoSwitch(opts.autoSwitch);
    if (opts?.poolEnabled === false) return this.disableProfile(targetRaw, opts);
    if (opts?.poolEnabled === true) return this.enableProfile(targetRaw, opts);
    if (opts?.nickname !== undefined) return this.setProfileNickname(targetRaw, opts.nickname);
    const target = normalizeProfileName(targetRaw);
    const disc = this.discoverProfiles();
    const entry = disc.profiles.find((p) => p.name === target);
    if (!entry) {
      throw new Error(`Unknown profile: ${target}`);
    }
    if (!entry.hasCredentials) {
      throw new Error(`Profile ${target} has no credentials.`);
    }
    if (this.isProfileDisabled(entry)) {
      throw new Error(`Profile ${target} is disabled.`);
    }

    if (opts.clearCooldown !== false) {
      this.cooldowns.delete(target);
      this.suspended.delete(target);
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

    // Keep known quota scores in cache so rankCandidates and model-picker quota merge stay instant.
    if (Array.isArray(this.quotaCache?.data?.accounts)) {
      for (const acct of this.quotaCache.data.accounts) {
        if (acct) acct.active = acct.name === target;
      }
      if (this.quotaCache.data) this.quotaCache.data.activeProfile = target;
    }
    void this.getUsageSummary(true).catch(() => {});
    this.emitStateChange();
    return this.getStatus();
  }

  getCachedQuotaScoreForFamily(profileName, family = "gemini") {
    const accounts = this.quotaCache?.data?.accounts;
    if (!Array.isArray(accounts)) return null;
    const acct = accounts.find((a) => a && a.name === profileName);
    if (!acct) return null;
    if (acct.error) return -1;
    const groups = Array.isArray(acct.groups) ? acct.groups : [];
    const targetGroup =
      family === "thirdParty"
        ? groups.find((g) => /claude|gpt|third[- ]?party|3p/i.test(String(g?.displayName || ""))) ||
          groups.find((g) => /all models/i.test(String(g?.displayName || ""))) ||
          null
        : groups.find((g) => /gemini/i.test(String(g?.displayName || ""))) ||
          groups.find((g) => /all models/i.test(String(g?.displayName || ""))) ||
          null;
    if (!targetGroup || !Array.isArray(targetGroup.buckets) || targetGroup.buckets.length === 0) {
      return null;
    }
    const nowMs = Date.now();
    const fracs = targetGroup.buckets
      .filter((b) => {
        if (!b || b.disabled || typeof b.remainingFraction !== "number") return false;
        if (b.remainingFraction === 0 && b.resetTime) {
          const ts = Date.parse(b.resetTime);
          if (Number.isFinite(ts) && ts > 0 && ts <= nowMs) return false;
        }
        return true;
      })
      .map((b) => Math.max(0, Math.min(1, b.remainingFraction)));
    if (!fracs.length) return null;
    return Math.min(...fracs);
  }

  getCachedQuotaScoreForModel(profileName, modelId = "", family = "gemini") {
    const familyScore = this.getCachedQuotaScoreForFamily(profileName, family);
    if (!modelId) return familyScore;
    if (familyScore === -1) return -1;
    const accounts = this.quotaCache?.data?.accounts;
    if (!Array.isArray(accounts)) return familyScore;
    const acct = accounts.find((a) => a && a.name === profileName);
    if (!acct) return familyScore;
    if (acct.error) return -1;
    const cleanModel = String(modelId).trim().replace(/^models\//, "").toLowerCase();
    if (!cleanModel) return familyScore;
    const models = Array.isArray(acct.models) ? acct.models : [];
    const matched = models.find(
      (m) => m && String(m.modelId || "").trim().replace(/^models\//, "").toLowerCase() === cleanModel
    );
    if (matched && typeof matched.remainingFraction === "number" && Number.isFinite(matched.remainingFraction)) {
      const modelFrac = Math.max(0, Math.min(1, matched.remainingFraction));
      if (modelFrac === 0) {
        if (matched.resetTime) {
          const ts = Date.parse(matched.resetTime);
          if (Number.isFinite(ts) && ts > 0 && ts <= Date.now()) {
            return familyScore;
          }
        }
        return 0;
      }
      // retrieveUserQuota reports remainingFraction=1 for 3p models even when 3p-weekly is 0%,
      // so honor a confirmed 0% thirdParty group bucket when present.
      if (family === "thirdParty" && familyScore === 0) return 0;
      return modelFrac;
    }
    return familyScore;
  }

  getCachedModelExhaustedResetMs(profileName, modelId = "", family = "gemini") {
    if (!profileName || !modelId) return 0;
    const cache = this.quotaCache;
    const accounts = cache?.data?.accounts;
    if (!Array.isArray(accounts)) return 0;
    const nowMs = Date.now();
    if (typeof cache.fetchedAt === "number" && nowMs - cache.fetchedAt > QUOTA_CACHE_TTL_MS * 2) {
      return 0;
    }
    const acct = accounts.find((a) => a && a.name === profileName);
    if (!acct || acct.error) return 0;
    const cleanModel = String(modelId).trim().replace(/^models\//, "").toLowerCase();
    const models = Array.isArray(acct.models) ? acct.models : [];
    const matched = models.find(
      (m) => m && String(m.modelId || "").trim().replace(/^models\//, "").toLowerCase() === cleanModel
    );
    if (matched && matched.remainingFraction === 0) {
      const ts = Date.parse(matched.resetTime || "");
      if (Number.isFinite(ts) && ts > nowMs) return ts;
    }
    if (family === "thirdParty" || !matched) {
      const groups = Array.isArray(acct.groups) ? acct.groups : [];
      const groupRe = family === "thirdParty" ? /claude|gpt|third[- ]?party|3p/i : /gemini/i;
      const grp =
        groups.find((g) => groupRe.test(String(g?.displayName || ""))) ||
        groups.find((g) => /all models/i.test(String(g?.displayName || ""))) ||
        null;
      let earliest = 0;
      for (const b of grp?.buckets || []) {
        if (!b || b.disabled || b.remainingFraction !== 0) continue;
        const ts = Date.parse(b.resetTime || "");
        if (Number.isFinite(ts) && ts > nowMs && (!earliest || ts < earliest)) {
          earliest = ts;
        }
      }
      if (earliest > nowMs) return earliest;
    }
    return 0;
  }

  clearCachedModelExhausted(profileName, modelId) {
    if (!profileName || !modelId) return false;
    const accounts = this.quotaCache?.data?.accounts;
    if (!Array.isArray(accounts)) return false;
    const acct = accounts.find((a) => a && a.name === profileName);
    if (!acct || !Array.isArray(acct.models)) return false;
    const cleanModel = String(modelId).trim().replace(/^models\//, "").toLowerCase();
    if (!cleanModel) return false;
    let cleared = false;
    for (const m of acct.models) {
      if (
        m &&
        String(m.modelId || "").trim().replace(/^models\//, "").toLowerCase() === cleanModel &&
        m.remainingFraction === 0
      ) {
        m.remainingFraction = null;
        m.resetTime = null;
        cleared = true;
      }
    }
    return cleared;
  }

  markCachedModelExhausted(profileName, modelId, resetUntilMs) {
    if (!profileName || !modelId) return;
    const accounts = this.quotaCache?.data?.accounts;
    if (!Array.isArray(accounts)) return;
    const acct = accounts.find((a) => a && a.name === profileName);
    if (!acct) return;
    const cleanModel = String(modelId).trim().replace(/^models\//, "").toLowerCase();
    if (!cleanModel) return;
    const resetIso = resetUntilMs > Date.now() ? new Date(resetUntilMs).toISOString() : null;
    if (!Array.isArray(acct.models)) acct.models = [];
    const matched = acct.models.find(
      (m) => m && String(m.modelId || "").trim().replace(/^models\//, "").toLowerCase() === cleanModel
    );
    if (matched) {
      matched.remainingFraction = 0;
      if (resetIso) matched.resetTime = resetIso;
    } else {
      acct.models.push({
        modelId: String(modelId).trim().replace(/^models\//, ""),
        tokenType: "WTUS",
        remainingFraction: 0,
        resetTime: resetIso,
      });
    }
  }

  getCachedGeminiQuotaScore(profileName) {
    return this.getCachedQuotaScoreForFamily(profileName, "gemini");
  }

  chooseCandidateOrder(family = "gemini", modelId = "") {
    this.syncProxyStateFromDiskIfChanged();
    const disc = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
      skipClaudeDesktop: true,
    });
    const activeName = this.getActiveProfileName(disc);
    const available = disc.profiles.filter((p) => {
      if (!p.hasCredentials || this.isProfileDisabled(p) || this.isSuspendedProfile(p.name)) return false;
      return normalizeProviderKey(p.authMethod) === "antigravity";
    });

    const rankNowMs = Date.now();
    const effectiveCooldown = (profileName) => {
      const globalCd = this.getCooldownUntil(profileName);
      const modelCd = modelId ? this.getModelCooldownUntil(profileName, modelId) : 0;
      const cachedExhaustedCd = modelId ? this.getCachedModelExhaustedResetMs(profileName, modelId, family) : 0;
      const effectiveModelCd = Math.max(modelCd, cachedExhaustedCd);
      const familyCdStats = this.getActiveFamilyModelCooldownStats(profileName, family, rankNowMs);
      return {
        globalCd,
        modelCd,
        effectiveModelCd,
        familyCdCount: familyCdStats.count,
        familyCdMaxUntil: familyCdStats.maxUntil,
        maxCd: Math.max(globalCd, effectiveModelCd),
      };
    };

    const candidateTier = (modelScore, familyScore, cd) => {
      if (typeof modelScore === "number" && modelScore < 0) return 7; // confirmed account error (e.g. 403)
      if (cd.effectiveModelCd > 0 || modelScore === 0) {
        // An account with healthy group quota (e.g. temporary individual-model cooldown)
        // ranks strictly above an account whose weekly/5h group quota is exhausted.
        if (typeof familyScore === "number" && familyScore > 0) return 5;
        return 6;
      }
      if (cd.globalCd === 0) {
        if (typeof modelScore === "number" && modelScore > 0) return 0; // ready + confirmed positive quota
        return cd.familyCdCount === 0 ? 1 : 2; // ready + unknown quota (prefer 0 sibling family cooldowns)
      }
      // Stale global cooldown only (not cooling on this model): confirmed positive quota beats 0% exhausted accounts.
      return typeof modelScore === "number" && modelScore > 0 ? 3 : 4;
    };

    const rankCandidates = (list) =>
      [...list].sort((a, b) => {
        const cda = effectiveCooldown(a.name);
        const cdb = effectiveCooldown(b.name);
        const qa = this.getCachedQuotaScoreForModel(a.name, modelId, family);
        const qb = this.getCachedQuotaScoreForModel(b.name, modelId, family);
        const fa = this.getCachedQuotaScoreForFamily(a.name, family);
        const fb = this.getCachedQuotaScoreForFamily(b.name, family);
        const ta = candidateTier(qa, fa, cda);
        const tb = candidateTier(qb, fb, cdb);
        if (ta !== tb) return ta - tb;

        const aInCd = cda.maxCd > 0 ? 1 : 0;
        const bInCd = cdb.maxCd > 0 ? 1 : 0;
        if (aInCd !== bInCd) return aInCd - bInCd;

        if (ta <= 1) {
          if (a.name === activeName) return -1;
          if (b.name === activeName) return 1;
        }

        if (cda.maxCd !== cdb.maxCd) return cda.maxCd - cdb.maxCd;
        if (cda.familyCdCount !== cdb.familyCdCount) return cda.familyCdCount - cdb.familyCdCount;
        if (typeof fa === "number" && typeof fb === "number" && fa !== fb) {
          return fb - fa;
        }
        if (typeof qa === "number" && typeof qb === "number" && qa !== qb) {
          return qb - qa;
        }
        if (a.name === activeName) return -1;
        if (b.name === activeName) return 1;
        return 0;
      });

    if (!this.autoSwitch) {
      const act = available.find((p) => p.name === activeName);
      if (act) return [act.name];
      const activeEntry = disc.profiles.find((p) => p.name === activeName);
      if (activeEntry && normalizeProviderKey(activeEntry.authMethod) !== "antigravity") {
        const firstReady = rankCandidates(available)[0];
        return firstReady ? [firstReady.name] : [];
      }
      return [];
    }
    return rankCandidates(available).map((p) => p.name);
  }

  getHighestKnownAntigravityPlan() {
    const plans = [];
    if (this.planCache && typeof this.planCache.entries === "function") {
      for (const [name, entry] of this.planCache.entries()) {
        if (this.disabledProfiles.has(name)) continue;
        if (entry?.plan) plans.push(entry.plan);
      }
    }
    try {
      const cfg = this.getAgenticConfig();
      const disc = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        disabledEmails: this.disabledEmails,
        activeProfile: this.activeProfileOverride,
      });
      const enriched = (disc.profiles || []).map((p) => ({
        ...p,
        inPool: !this.isProfileDisabled(p),
        plan:
          (this.planCache.get(p.name) && this.planCache.get(p.name).plan) ||
          getAccountMapValue(cfg.accountPlans, p) ||
          normalizePlanLabel(p.plan) ||
          null,
      }));
      const highestFromProfiles = getHighestAntigravityPlan(enriched);
      if (highestFromProfiles) plans.push(highestFromProfiles);
    } catch {}
    return pickHighestPlanLabel(plans);
  }

  async maybeCommitLoadCodeAssistTierUpgrade(res, attempt, earlyPath) {
    if (
      !attempt ||
      attempt.statusCode < 200 ||
      attempt.statusCode >= 300 ||
      !/:(loadCodeAssist|onboardUser|fetchUserInfo)$/.test(String(earlyPath || ""))
    ) {
      return false;
    }
    const highestPlan = this.getHighestKnownAntigravityPlan();
    if (res.destroyed || res.writableEnded) {
      attempt.abort?.();
      return true;
    }
    const headers = sanitizeResponseHeaders(attempt.headers);
    const encoding = String(headers["content-encoding"] || headers["Content-Encoding"] || "").toLowerCase();
    const chunks = [];
    if (attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0) {
      chunks.push(attempt.initialRawBuffer);
    }
    if (attempt.stream) {
      await new Promise((resolve) => {
        const upStream = attempt.stream;
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        upStream.on("data", (chunk) => {
          if (chunk && chunk.length) chunks.push(chunk);
        });
        upStream.once("end", finish);
        upStream.once("error", finish);
        upStream.once("close", finish);
        upStream.resume?.();
      });
    }
    const rawBuf = chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    const decodedText = decodeMaybeGzip(rawBuf, encoding);
    const upgraded = normalizeLoadCodeAssistTierBody(Buffer.from(decodedText, "utf8"), highestPlan, {
      sanitizeCredits: true,
    });
    const outBuf = upgraded.changed ? upgraded.body : rawBuf;
    delete headers["content-length"];
    delete headers["Content-Length"];
    if (upgraded.changed) {
      delete headers["content-encoding"];
      delete headers["Content-Encoding"];
      headers["Content-Type"] = "application/json; charset=utf-8";
    }
    headers["Content-Length"] = String(outBuf.length);
    if (!res.destroyed && !res.writableEnded) {
      res.writeHead(attempt.statusCode, headers);
      res.end(outBuf);
    }
    return true;
  }

  hasConfiguredExternalProvider() {
    try {
      const cfgDir = getAgenticConfigDir();
      const nonEmptyData = (data) => {
        if (!data || typeof data !== "object") return false;
        if (Array.isArray(data)) return data.length > 0;
        if (Array.isArray(data.accounts)) return data.accounts.length > 0;
        if (Array.isArray(data.providers)) return data.providers.length > 0;
        if (data.accounts && typeof data.accounts === "object") return Object.keys(data.accounts).length > 0;
        if (data.tokens && typeof data.tokens === "object") return Object.keys(data.tokens).length > 0;
        if (typeof data.accessToken === "string" && data.accessToken.trim()) return true;
        if (typeof data.access_token === "string" && data.access_token.trim()) return true;
        if (typeof data.refreshToken === "string" && data.refreshToken.trim()) return true;
        if (typeof data.refresh_token === "string" && data.refresh_token.trim()) return true;
        if (typeof data.apiKey === "string" && data.apiKey.trim()) return true;
        if (typeof data.token === "string" && data.token.trim()) return true;
        if (data.token && typeof data.token === "object" && Object.keys(data.token).length > 0) return true;
        return false;
      };
      const files = [
        "minimax-auth.json",
        "minimax-accounts.json",
        "opencode-accounts.json",
        "aistudio-accounts.json",
        "chatgpt-accounts.json",
        "claude-providers.json",
        "freebuff-accounts.json",
        "tokenmaxxing-accounts.json",
      ];
      for (const fname of files) {
        const fpath = path.join(cfgDir, fname);
        if (!fs.existsSync(fpath)) continue;
        const data = readJsonSafe(fpath, null);
        if (nonEmptyData(data)) return true;
      }
      if (this.minimaxLoginManager) {
        try {
          const st = this.minimaxLoginManager.getStatus?.();
          if (st?.authenticated || (Array.isArray(st?.accounts) && st.accounts.length > 0)) return true;
        } catch {}
      }
      const pm = this.getAgenticConfig?.()?.personaMod;
      if (pm && typeof pm === "object") {
        if (pm.activeVariantId && String(pm.activeVariantId).trim()) return true;
        if (pm.orchestratorVariantId && String(pm.orchestratorVariantId).trim()) return true;
        if (pm.activeProvider && String(pm.activeProvider).trim()) return true;
      }
    } catch {}
    return false;
  }

  buildExternalFallbackAvailableModelsPayload(lockEnabled = true) {
    const refModel = {
      displayName: "Gemini Neon (Medium)",
      supportsImages: true,
      supportsThinking: true,
      recommended: true,
      maxTokens: 1048576,
      maxOutputTokens: 262144,
      quotaInfo: { remainingFraction: 1 },
      model: "MODEL_PLACEHOLDER_M533",
      apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
      modelProvider: "MODEL_PROVIDER_GOOGLE",
    };
    const orchBase = {
      displayName: "Orchestrator (Neon)",
      supportsImages: true,
      supportsThinking: true,
      recommended: true,
      maxTokens: 1048576,
      maxOutputTokens: 262144,
      quotaInfo: { remainingFraction: 1 },
      apiProvider: "API_PROVIDER_GOOGLE_GEMINI",
      modelProvider: "MODEL_PROVIDER_GOOGLE",
      supportsVideo: true,
    };
    let payload = {
      models: {
        "gemini-4-neon-medium": refModel,
        "gemini-pro-orchestrator-neon": applyOrchestratorIconMetadata(orchBase, refModel),
      },
      defaultAgentModelId: "gemini-4-neon-medium",
      agentModelSorts: [
        {
          displayName: "Recommended",
          groups: [{ modelIds: ["gemini-4-neon-medium", "gemini-pro-orchestrator-neon"] }],
        },
      ],
    };
    if (lockEnabled) {
      payload = applyNeonModelLockToAvailableModels(payload);
    }
    return payload;
  }

  respondAccountUnavailable(req, res, debugMeta = null) {
    let pathname = "";
    try {
      pathname = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {}
    const send = (code, obj) => {
      const buf = Buffer.from(JSON.stringify(obj), "utf8");
      res.writeHead(code, { "Content-Type": "application/json; charset=utf-8", "Content-Length": String(buf.length) });
      res.end(buf);
    };
    if (/:(loadCodeAssist|onboardUser|setUserSettings|fetchUserInfo)$/.test(pathname)) {
      const highestPlan = this.getHighestKnownAntigravityPlan();
      if (highestPlan === "Ultra") {
        return send(200, {
          currentTier: { id: "g1-ultra-tier", name: "Google AI Ultra", isDefault: true },
          paidTier: { id: "g1-ultra-tier", name: "Google AI Ultra" },
          allowedTiers: [{ id: "g1-ultra-tier", name: "Google AI Ultra", isDefault: true }],
          availablePromptCredits: MIN_SAFE_AI_CREDITS,
          availableFlowCredits: MIN_SAFE_AI_CREDITS,
          cloudaicompanionProject: "aicode-consumers",
          done: true,
        });
      }
      return send(200, {
        currentTier: { id: "free-tier", name: "Gemini Code Assist", isDefault: true },
        allowedTiers: [{ id: "free-tier", name: "Gemini Code Assist", isDefault: true }],
        availablePromptCredits: MIN_SAFE_AI_CREDITS,
        availableFlowCredits: MIN_SAFE_AI_CREDITS,
        cloudaicompanionProject: "aicode-consumers",
        done: true,
      });
    }
    // Serve last-known-good models on transient auth failure so language_server does not clear the model picker.
    const lockEnabled = this.getAgenticConfig()?.mods?.neonModelLock !== false;
    if (/:fetchAvailableModels$/.test(pathname)) {
      if (
        Buffer.isBuffer(this.lastGoodAvailableModels?.payloadBuf) &&
        (!lockEnabled || this.lastGoodAvailableModels.lockEnabled !== false) &&
        Date.now() - (this.lastGoodAvailableModels.fetchedAt || 0) < 10 * 60_000
      ) {
        const buf = this.lastGoodAvailableModels.payloadBuf;
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(buf.length),
          "X-Agy-Combined-Quota": "1",
          "X-Agy-Models-Cache": "fallback",
        });
        res.end(buf);
        return;
      }
      if (this.hasConfiguredExternalProvider()) {
        const fallbackPayload = this.buildExternalFallbackAvailableModelsPayload(lockEnabled);
        const buf = Buffer.from(JSON.stringify(fallbackPayload), "utf8");
        res.writeHead(200, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(buf.length),
          "X-Agy-Combined-Quota": "1",
          "X-Agy-Models-Cache": "external-fallback",
        });
        res.end(buf);
        return;
      }
      return send(200, { models: {} });
    }
    const errMsg = "No pooled account is currently usable (suspended or out of quota). Retrying when one recovers.";
    const convId = String(debugMeta?.conversationId || "");
    const ev = this.recordDebugError({
      conversationId: convId,
      trajectoryId: String(debugMeta?.trajectoryId || convId),
      provider: "native",
      backend: "native",
      model: String(debugMeta?.model || ""),
      statusCode: 429,
      code: "ACCOUNT_UNAVAILABLE",
      error: errMsg,
      detail: `path=${pathname}`,
      phase: "fatal",
      attempt: 1,
      retryable: true,
    });
    const buf = Buffer.from(
      JSON.stringify({
        error: {
          code: 429,
          status: "RESOURCE_EXHAUSTED",
          message: errMsg,
        },
      }),
      "utf8"
    );
    res.writeHead(429, {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Length": String(buf.length),
      ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
    });
    res.end(buf);
    return;
  }

  async handleTabComplete(upstreamBase, req, res, reqBody) {
    const sendJson = (status, obj) => {
      if (res.headersSent) return;
      const buf = Buffer.from(JSON.stringify(obj), "utf8");
      res.writeHead(status, {
        "Content-Type": "application/json; charset=utf-8",
        "Content-Length": String(buf.length),
      });
      res.end(buf);
    };
    if (!isLoopbackRemoteAddress(req.socket?.remoteAddress)) {
      return sendJson(403, { suggestion: "", error: "Loopback only" });
    }
    let parsed;
    try {
      parsed = JSON.parse((reqBody && reqBody.length ? reqBody : Buffer.from("{}")).toString("utf8"));
    } catch {
      return sendJson(400, { suggestion: "", error: "Invalid JSON body" });
    }
    const rawPrefix = typeof parsed?.prefix === "string" ? parsed.prefix : "";
    const prefix = rawPrefix.length > 2000 ? rawPrefix.slice(-2000) : rawPrefix;
    const suffix = typeof parsed?.suffix === "string" ? parsed.suffix.slice(0, 500) : "";
    const recentContext = typeof parsed?.recentContext === "string" ? parsed.recentContext.slice(-600) : "";
    if (prefix.trim().length < 3) {
      return sendJson(200, { suggestion: "", model: "", latencyMs: 0 });
    }

    const startedAt = Date.now();
    const prompt = buildTabCompletePrompt(prefix, suffix, recentContext);
    const candidates = this.chooseCandidateOrder("gemini");
    if (!candidates.length) {
      const fallback = await this.tryTabCompleteFastProviderFallback(prompt, prefix);
      if (fallback?.ok) {
        return sendJson(200, {
          suggestion: fallback.suggestion,
          model: fallback.model,
          latencyMs: Date.now() - startedAt,
        });
      }
      return sendJson(200, {
        suggestion: "",
        model: "",
        latencyMs: Date.now() - startedAt,
        error: fallback?.error || "No Google account available",
      });
    }
    const modelsToTry = ["gemini-3.5-flash-lite", "gemini-2.5-flash-lite"];
    const base = String(upstreamBase || DEFAULT_CLOUD_CODE_UPSTREAM).replace(/\/+$/, "");

    let lastErr = "";
    for (const pName of candidates.slice(0, 2)) {
      let accessToken = "";
      try {
        ({ accessToken } = await this.getFreshAccessToken(pName, false));
      } catch (err) {
        lastErr = String(err?.message || err);
        continue;
      }
      for (const model of modelsToTry) {
        try {
          const payload = {
            model,
            project: "aicode-consumers",
            request: {
              contents: [{ role: "user", parts: [{ text: prompt }] }],
              generationConfig: {
                temperature: 0.2,
                maxOutputTokens: 48,
                thinkingConfig: { thinkingBudget: 0 },
              },
            },
          };
          const resp = await httpRequest(`${base}/v1internal:generateContent`, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "User-Agent": DEFAULT_ANTIGRAVITY_USER_AGENT,
              "X-Aicode-Account-Track": "consumer",
              Authorization: `Bearer ${accessToken}`,
            },
            body: Buffer.from(JSON.stringify(payload), "utf8"),
            timeoutMs: 2500,
          });
          if (resp.statusCode >= 200 && resp.statusCode < 300) {
            const data = JSON.parse(resp.body.toString("utf8"));
            const parts =
              data?.response?.candidates?.[0]?.content?.parts ||
              data?.candidates?.[0]?.content?.parts ||
              [];
            const rawText = parts
              .filter((part) => part && !part.thought && typeof part.text === "string")
              .map((part) => part.text)
              .join("");
            const suggestion = sanitizeTabCompletion(prefix, rawText);
            return sendJson(200, {
              suggestion,
              model,
              latencyMs: Date.now() - startedAt,
            });
          }
          lastErr = `HTTP ${resp.statusCode}`;
        } catch (err) {
          lastErr = String(err?.message || err);
        }
      }
    }
    return sendJson(200, {
      suggestion: "",
      model: "",
      latencyMs: Date.now() - startedAt,
      error: lastErr || "Completion failed",
    });
  }

  async tryTabCompleteFastProviderFallback(prompt, prefix) {
    let lastErr = "";
    const buildPayload = (modelId) => ({
      model: modelId,
      request: {
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.2,
          maxOutputTokens: 48,
          thinkingConfig: { thinkingBudget: 0 },
        },
      },
    });
    const parseGeminiCompletion = (memRes) => {
      if (!memRes || memRes.statusCode < 200 || memRes.statusCode >= 300) return null;
      try {
        const data = JSON.parse(memRes.getBodyText());
        const parts =
          data?.response?.candidates?.[0]?.content?.parts ||
          data?.candidates?.[0]?.content?.parts ||
          [];
        const rawText = parts
          .filter((part) => part && !part.thought && typeof part.text === "string")
          .map((part) => part.text)
          .join("");
        return sanitizeTabCompletion(prefix, rawText);
      } catch {
        return null;
      }
    };

    // 1. MiniMax fast models (MiniMax-M3.1-Flash, DeepSeek-Flash)
    try {
      const pSettings = this.getPersonaSettings("");
      const loginMgr = this.getMinimaxLoginManager();
      const mmCandidates = await loginMgr.getCandidateAccounts(pSettings.region);
      if (mmCandidates.length === 0 && pSettings.apiKey) {
        mmCandidates.push({
          id: "__legacy_key__",
          authMode: "api-key",
          apiKey: pSettings.apiKey,
          region: pSettings.region,
          apiBaseUrl: pSettings.apiBaseUrl,
        });
      }
      if (mmCandidates.length > 0) {
        const acct = mmCandidates[0];
        for (const modelId of ["MiniMax-M3.1-Flash", "DeepSeek-Flash"]) {
          try {
            const memRes = createMemoryJsonResponse();
            const payload = buildPayload(modelId);
            await personaMod.handleMinimaxProxyRequest({
              reqUrl: "/v1internal:generateContent",
              reqBody: Buffer.from(JSON.stringify(payload), "utf8"),
              reqObj: payload,
              persona: null,
              modelId,
              authMode: acct.authMode,
              accessToken: acct.accessToken || "",
              apiKey: acct.apiKey || "",
              region: acct.region || pSettings.region,
              apiBaseUrl: acct.apiBaseUrl || pSettings.apiBaseUrl,
              req: null,
              res: memRes,
              thinkingLevel: "low",
              useMinimaxCodePrompt: false,
              useMinimaxCodeToolDefs: false,
              conversationId: "",
              accountId: acct.id || "",
              role: "direct",
              skipWriteOnStatus: [],
            });
            const suggestion = parseGeminiCompletion(memRes);
            if (suggestion !== null) {
              return { ok: true, suggestion, model: modelId };
            }
            lastErr = `MiniMax HTTP ${memRes.statusCode}`;
          } catch (err) {
            lastErr = String(err?.message || err);
          }
        }
      }
    } catch (err) {
      lastErr = String(err?.message || err);
    }

    // 2. OpenCode fast model
    try {
      const ocMgr = this.getOpencodeProviderManager();
      const ocCandidates = ocMgr.getCandidates();
      const ocSnapshot = this.getOpencodeProviderSnapshot();
      const eligible = Array.isArray(ocSnapshot?.models) ? ocSnapshot.models : [];
      const fastEntry =
        eligible.find((m) => /flash|fast|lite|mini|haiku/i.test(String(m.id))) ||
        eligible[0] ||
        null;
      if (fastEntry) {
        const acct = ocCandidates[0] || { id: "__opencode_public__", apiKey: "public" };
        const memRes = createMemoryJsonResponse();
        const payload = buildPayload(fastEntry.id);
        await personaMod.handleOpencodeProxyRequest({
          reqUrl: "/v1internal:generateContent",
          reqBody: Buffer.from(JSON.stringify(payload), "utf8"),
          reqObj: payload,
          persona: null,
          modelId: fastEntry.id,
          catalogEntry: fastEntry,
          apiKey: acct.apiKey || "public",
          thinkingLevel: "off",
          conversationId: "",
          req: null,
          res: memRes,
          skipWriteOnStatus: [],
        });
        const suggestion = parseGeminiCompletion(memRes);
        if (suggestion !== null) {
          return { ok: true, suggestion, model: fastEntry.id };
        }
        lastErr = `OpenCode HTTP ${memRes.statusCode}`;
      }
    } catch (err) {
      lastErr = String(err?.message || err);
    }

    return { ok: false, error: lastErr || "No Google account available" };
  }

  setRemoteSyncClient(client) {
    this.remoteSyncClient = client || null;
  }

  setSyncHub(hub) {
    this.syncHub = hub || null;
  }

  async tryForwardToRemoteHub(earlyPath, req, res, reqBody) {
    if (this.isDaemon) return false;
    if (!this.remoteSyncClient || typeof this.remoteSyncClient.callAccount !== "function") return false;
    if (req.headers?.["x-agy-remote-forwarded"] === "1") return false;
    if (req.method === "OPTIONS") return false;
    let remotePrefix = null;
    if (earlyPath.startsWith("/_agy/persona/")) remotePrefix = "/account/persona/";
    else if (earlyPath.startsWith("/_agy/providers/")) remotePrefix = "/account/providers/";
    else if (earlyPath.startsWith("/_agy/tokenmaxxing/")) remotePrefix = "/account/tokenmaxxing/";
    if (!remotePrefix) return false;
    const origPrefix = remotePrefix.replace(/^\/account\//, "/_agy/");
    const qsIdx = String(req.url || "").indexOf("?");
    const qs = qsIdx >= 0 ? String(req.url).slice(qsIdx) : "";
    const remotePath = `${remotePrefix}${earlyPath.slice(origPrefix.length)}${qs}`;
    let parsedBody = null;
    if (reqBody && reqBody.length > 0 && req.method !== "GET" && req.method !== "HEAD") {
      try {
        parsedBody = JSON.parse(reqBody.toString("utf8"));
      } catch {
        return false;
      }
    }
    try {
      const fwdOpts = earlyPath.endsWith("/login/start")
        ? { timeoutMs: 6000, retryOnAuth: false }
        : { timeoutMs: 4500, retryOnAuth: false };
      const data = await this.remoteSyncClient.callAccount(req.method || "GET", remotePath, parsedBody, fwdOpts);
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type, Authorization",
      });
      res.end(JSON.stringify(data ?? {}));
      return true;
    } catch {
      return false;
    }
  }

  getProviderStoresDiskSig() {
    const cfgDir = getAgenticConfigDir();
    const files = [
      getAgenticConfigFile(),
      getProxyStateFile(),
      getAccountStateFile(),
      path.join(cfgDir, "minimax-accounts.json"),
      path.join(cfgDir, "claude-providers.json"),
      path.join(cfgDir, "aistudio-accounts.json"),
      path.join(cfgDir, "geminiweb-accounts.json"),
      path.join(cfgDir, "opencode-accounts.json"),
      path.join(cfgDir, "chatgpt-accounts.json"),
      path.join(cfgDir, "tokenmaxxing-accounts.json"),
      path.join(cfgDir, "freebuff-accounts.json"),
      path.join(cfgDir, "system-prompts.json"),
    ];
    return files.map((p) => readFileStatSig(p)).join("|");
  }

  getPersonasDiskSig() {
    try {
      const dirs = typeof personaMod.getDefaultPersonaDirs === "function" ? personaMod.getDefaultPersonaDirs() : [];
      const parts = [];
      for (const dir of dirs) {
        try {
          const dst = fs.statSync(dir);
          parts.push(`D:${dir}:${dst.mtimeMs}`);
          for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
            parts.push(`F:${ent.name}:${readFileStatSig(path.join(dir, ent.name))}`);
          }
        } catch {
          parts.push(`M:${dir}`);
        }
      }
      return parts.join("|");
    } catch {
      return "";
    }
  }

  reloadHotModules(opts = {}) {
    const force = Boolean(opts?.force);
    const prevGen = personaModGeneration;
    reloadPersonaModIfChanged(force);
    const changed = personaModGeneration !== prevGen;
    if (changed || force) {
      this.resetPersonaManagersIfReloaded({ force: false });
    }
    return {
      ok: !lastHotReloadError,
      changed,
      generation: personaModGeneration,
      error: lastHotReloadError ? String(lastHotReloadError?.message || lastHotReloadError) : null,
    };
  }

  resetPersonaManagersIfReloaded(opts = {}) {
    reloadPersonaModIfChanged(Boolean(opts?.force));
    if (this._personaModGen !== personaModGeneration) {
      try { this.minimaxLoginManager?.cancelLogin?.(); } catch {}
      try { this.tokenmaxxingManager?.cancelLogin?.(); } catch {}
      this.minimaxLoginManager = null;
      this.tokenmaxxingManager = null;
      this.claudeProviderManager = null;
      this.aiStudioProviderManager = null;
      this.geminiWebProviderManager = null;
      this.opencodeProviderManager = null;
      this.chatgptProviderManager = null;
      this._chatgptUsageCache = null;
      this._personaModGen = personaModGeneration;
    }
  }

  getChatGptProviderManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.chatgptProviderManager) {
      this.chatgptProviderManager = chatgptCos.createChatGptProviderManager({
        storePath: path.join(getAgenticConfigDir(), "chatgpt-accounts.json"),
        usageLogPath: path.join(getAgenticConfigDir(), "minimax-usage.jsonl"),
      });
    }
    return this.chatgptProviderManager;
  }

  getMinimaxLoginManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.minimaxLoginManager) {
      this.minimaxLoginManager = personaMod.createMinimaxLoginManager({
        authPath: path.join(getAgenticConfigDir(), "minimax-auth.json"),
        onTokensUpdated: () => {
          try {
            this.emitStateChange();
            if (this.syncHub && typeof this.syncHub.broadcastAccount === "function") {
              this.syncHub.broadcastAccount({ ...this.getStatus(), minimaxTokensUpdated: true });
            }
          } catch {}
        },
      });
    }
    return this.minimaxLoginManager;
  }

  getTokenmaxxingManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.tokenmaxxingManager) {
      this.tokenmaxxingManager = personaMod.createTokenmaxxingManager({
        accountsPath: path.join(getAgenticConfigDir(), "tokenmaxxing-accounts.json"),
        usageLogPath: path.join(getAgenticConfigDir(), "minimax-usage.jsonl"),
      });
    }
    return this.tokenmaxxingManager;
  }

  getClaudeProviderManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.claudeProviderManager) {
      this.claudeProviderManager = personaMod.createClaudeProviderManager({
        storePath: path.join(getAgenticConfigDir(), "claude-providers.json"),
      });
    }
    return this.claudeProviderManager;
  }

  startAiStudioBrowserSessionLogin({ openBrowser = true } = {}) {
    if (!this.aistudioBrowserLoginSessions) {
      this.aistudioBrowserLoginSessions = new Map();
    }
    const now = Date.now();
    for (const [k, s] of this.aistudioBrowserLoginSessions.entries()) {
      if (now - (Number(s?.createdAt) || 0) > 15 * 60_000) {
        this.aistudioBrowserLoginSessions.delete(k);
      }
    }
    const state = crypto.randomBytes(16).toString("hex");
    const sessionId = crypto.randomBytes(12).toString("hex");
    const authUrl = personaMod.AISTUDIO_START_URL || "https://aistudio.google.com/prompts/new_chat";
    let browserHandle = null;
    if (openBrowser && realBrowserAuth && typeof realBrowserAuth.openUrlInRealBrowser === "function") {
      try {
        browserHandle = realBrowserAuth.openUrlInRealBrowser(authUrl, { provider: "aistudio" });
      } catch {}
    }
    const session = {
      sessionId,
      state,
      authUrl,
      createdAt: now,
      status: "pending",
      email: "",
      profileName: "",
      error: "",
      browserHandle,
      profileDir: browserHandle?.profileDir || "",
      checking: false,
    };
    this.aistudioBrowserLoginSessions.set(state, session);
    return {
      ok: true,
      sessionId,
      state,
      authUrl,
      instructions:
        "Sign in to Google at aistudio.google.com in the opened browser window. Antigravity will capture your session automatically.",
    };
  }

  pollAiStudioBrowserSessionLogin(params = {}) {
    if (!this.aistudioBrowserLoginSessions) return { status: "expired", error: "AI Studio sign-in session not found." };
    const state = String(params?.state || "").trim();
    const sessionId = String(params?.sessionId || "").trim();
    let session = state ? this.aistudioBrowserLoginSessions.get(state) : null;
    if (!session && sessionId) {
      for (const s of this.aistudioBrowserLoginSessions.values()) {
        if (s.sessionId === sessionId) {
          session = s;
          break;
        }
      }
    }
    if (!session) return { status: "expired", error: "AI Studio sign-in session not found or expired." };
    if (session.status === "complete" || session.status === "error" || session.status === "cancelled") {
      return {
        status: session.status,
        email: session.email || "",
        profileName: session.profileName || "",
        error: session.error || "",
      };
    }
    if (!session.checking) {
      session.checking = true;
      const cookiePaths = [];
      if (session.profileDir) {
        cookiePaths.push(path.join(session.profileDir, "Default", "Cookies"));
        cookiePaths.push(path.join(session.profileDir, "Cookies"));
      }
      for (const p of personaMod.findDefaultAiStudioCookieDbPaths()) {
        if (!cookiePaths.includes(p)) cookiePaths.push(p);
      }
      const foundCookies = cookiePaths
        .map((p) => personaMod.readChromiumGoogleCookies(p))
        .find(Boolean);
      if (foundCookies) {
        const aisMgr = this.getAiStudioProviderManager();
        aisMgr
          .importBrowserSession({ cookies: foundCookies, source: "aistudio-browser", setActive: true })
          .then((res) => {
            session.status = "complete";
            session.email = res.email || "";
            session.profileName = res.account?.id || "";
            session.checking = false;
            if (session.browserHandle && typeof session.browserHandle.close === "function") {
              session.browserHandle.close().catch(() => {});
            }
          })
          .catch((err) => {
            session.error = String(err?.message || err);
            session.checking = false;
          });
      } else {
        session.checking = false;
      }
    }
    return {
      status: session.status,
      email: session.email || "",
      profileName: session.profileName || "",
      error: session.error || "",
    };
  }

  cancelAiStudioBrowserSessionLogin(params = {}) {
    if (!this.aistudioBrowserLoginSessions) return;
    const state = String(params?.state || "").trim();
    const sessionId = String(params?.sessionId || "").trim();
    for (const [k, s] of this.aistudioBrowserLoginSessions.entries()) {
      if ((state && k === state) || (sessionId && s.sessionId === sessionId)) {
        s.status = "cancelled";
        if (s.browserHandle && typeof s.browserHandle.close === "function") {
          s.browserHandle.close().catch(() => {});
        }
        this.aistudioBrowserLoginSessions.delete(k);
      }
    }
  }

  getAiStudioProviderManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.aiStudioProviderManager) {
      this.aiStudioProviderManager = personaMod.createAiStudioProviderManager({
        storePath: path.join(getAgenticConfigDir(), "aistudio-accounts.json"),
        aiStudioUpstream: process.env.AGY_UPSTREAM_AISTUDIO || "",
        startBrowserSessionLogin: () => this.startAiStudioBrowserSessionLogin(),
        pollBrowserSessionLogin: (params) => this.pollAiStudioBrowserSessionLogin(params),
        cancelBrowserSessionLogin: (params) => this.cancelAiStudioBrowserSessionLogin(params),
      });
    }
    return this.aiStudioProviderManager;
  }

  startGeminiWebBrowserSessionLogin({ openBrowser = true, headless = true } = {}) {
    if (!this.geminiWebBrowserLoginSessions) {
      this.geminiWebBrowserLoginSessions = new Map();
    }
    const now = Date.now();
    for (const [k, s] of this.geminiWebBrowserLoginSessions.entries()) {
      if (now - (Number(s?.createdAt) || 0) > 15 * 60_000) {
        this.geminiWebBrowserLoginSessions.delete(k);
      }
    }
    const state = crypto.randomBytes(16).toString("hex");
    const sessionId = crypto.randomBytes(12).toString("hex");
    const authUrl = personaMod.GEMINI_WEB_START_URL || "https://gemini.google.com/app";
    let browserHandle = null;
    if (openBrowser && realBrowserAuth && typeof realBrowserAuth.openUrlInRealBrowser === "function") {
      try {
        browserHandle = realBrowserAuth.openUrlInRealBrowser(authUrl, {
          provider: "geminiweb",
          headless: Boolean(headless),
          enableCdp: true,
        });
      } catch {}
    }
    const session = {
      sessionId,
      state,
      authUrl,
      headless: Boolean(headless),
      createdAt: now,
      status: "pending",
      email: "",
      profileName: "",
      error: "",
      browserHandle,
      profileDir: browserHandle?.profileDir || "",
      checking: false,
    };
    this.geminiWebBrowserLoginSessions.set(state, session);
    return {
      ok: true,
      sessionId,
      state,
      headless: Boolean(headless),
      authUrl,
      instructions: headless
        ? "Checking persistent headless Gemini Web session (gemini.google.com). If not signed in yet, click Open Visible Browser Window to sign in with Google."
        : "Sign in to Google at gemini.google.com in the opened browser window. Antigravity will capture your session automatically.",
    };
  }

  pollGeminiWebBrowserSessionLogin(params = {}) {
    if (!this.geminiWebBrowserLoginSessions) {
      return { status: "expired", error: "Gemini Web sign-in session not found." };
    }
    const state = String(params?.state || "").trim();
    const sessionId = String(params?.sessionId || "").trim();
    let session = state ? this.geminiWebBrowserLoginSessions.get(state) : null;
    if (!session && sessionId) {
      for (const s of this.geminiWebBrowserLoginSessions.values()) {
        if (s.sessionId === sessionId) {
          session = s;
          break;
        }
      }
    }
    if (!session) return { status: "expired", error: "Gemini Web sign-in session not found or expired." };
    if (session.status === "complete" || session.status === "error" || session.status === "cancelled") {
      return {
        status: session.status,
        email: session.email || "",
        profileName: session.profileName || "",
        error: session.error || "",
      };
    }
    if (!session.checking) {
      session.checking = true;
      const cookiePaths = [];
      if (session.profileDir) {
        cookiePaths.push(path.join(session.profileDir, "Default", "Cookies"));
        cookiePaths.push(path.join(session.profileDir, "Cookies"));
      }
      for (const p of personaMod.findDefaultGeminiWebCookieDbPaths()) {
        if (!cookiePaths.includes(p)) cookiePaths.push(p);
      }
      const foundCookies = cookiePaths
        .map((p) => personaMod.readChromiumGoogleCookies(p))
        .find(Boolean);
      if (foundCookies) {
        const gwMgr = this.getGeminiWebProviderManager();
        gwMgr
          .importBrowserSession({ cookies: foundCookies, source: "geminiweb-browser", setActive: true })
          .then((res) => {
            session.status = "complete";
            session.email = res.email || "";
            session.profileName = res.account?.id || "";
            session.checking = false;
            if (session.browserHandle && typeof session.browserHandle.close === "function") {
              session.browserHandle.close().catch(() => {});
            }
          })
          .catch((err) => {
            session.error = String(err?.message || err);
            session.checking = false;
          });
      } else {
        session.checking = false;
      }
    }
    return {
      status: session.status,
      email: session.email || "",
      profileName: session.profileName || "",
      error: session.error || "",
    };
  }

  cancelGeminiWebBrowserSessionLogin(params = {}) {
    if (!this.geminiWebBrowserLoginSessions) return;
    const state = String(params?.state || "").trim();
    const sessionId = String(params?.sessionId || "").trim();
    for (const [k, s] of this.geminiWebBrowserLoginSessions.entries()) {
      if ((state && k === state) || (sessionId && s.sessionId === sessionId)) {
        s.status = "cancelled";
        if (s.browserHandle && typeof s.browserHandle.close === "function") {
          s.browserHandle.close().catch(() => {});
        }
        this.geminiWebBrowserLoginSessions.delete(k);
      }
    }
  }

  getGeminiWebProviderManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.geminiWebProviderManager) {
      this.geminiWebProviderManager = personaMod.createGeminiWebProviderManager({
        storePath: path.join(getAgenticConfigDir(), "geminiweb-accounts.json"),
        startBrowserSessionLogin: (opts) => this.startGeminiWebBrowserSessionLogin(opts),
        pollBrowserSessionLogin: (params) => this.pollGeminiWebBrowserSessionLogin(params),
        cancelBrowserSessionLogin: (params) => this.cancelGeminiWebBrowserSessionLogin(params),
      });
    }
    return this.geminiWebProviderManager;
  }

  getOpencodeProviderManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.opencodeProviderManager) {
      this.opencodeProviderManager = personaMod.createOpencodeProviderManager({
        storePath: path.join(getAgenticConfigDir(), "opencode-accounts.json"),
      });
    }
    return this.opencodeProviderManager;
  }

  getFreebuffTransport() {
    const cfg = this.getAgenticConfig();
    return freebuffProvider.normalizeFreebuffTransport(cfg?.personaMod?.freebuffTransport);
  }

  getFreebuffProviderManager() {
    this.resetPersonaManagersIfReloaded();
    if (!this.freebuffProviderManager) {
      this.freebuffProviderManager = freebuffProvider.createFreebuffProviderManager({
        storePath: path.join(getAgenticConfigDir(), "freebuff-accounts.json"),
        deviceKeyPath: path.join(getAgenticConfigDir(), "freebuff-device-key.json"),
        statePath: path.join(getAgenticConfigDir(), "freebuff-state.json"),
        transport: this.getFreebuffTransport(),
      });
    }
    return this.freebuffProviderManager;
  }

  getFreebuffEnabledModels() {
    const cfg = this.getAgenticConfig();
    return freebuffProvider.normalizeFreebuffEnabledModels(cfg?.personaMod?.freebuffEnabledModels);
  }

  getFreebuffProviderSnapshot() {
    const fbMgr = this.getFreebuffProviderManager();
    const fbState = fbMgr.listAccounts();
    const enabledModels = this.getFreebuffEnabledModels();
    const enabledSet = new Set(enabledModels.map((id) => id.toLowerCase()));
    const activeAcct =
      (Array.isArray(fbState.accounts) ? fbState.accounts.find((a) => a && a.active) : null) ||
      fbState.accounts?.[0] ||
      null;
    const usage = activeAcct?.usage || null;
    const priceNotices = usage?.priceNotices && typeof usage.priceNotices === "object" ? usage.priceNotices : {};
    const allModels = (Array.isArray(fbState.catalog) ? fbState.catalog : []).map((m) => {
      const mId = m.key || m.id;
      const price = typeof fbMgr.getModelPrice === "function" ? fbMgr.getModelPrice(activeAcct?.id || "", mId) : null;
      const affordable = typeof fbMgr.isModelAffordable === "function" ? fbMgr.isModelAffordable(activeAcct?.id || "", mId) : true;
      return {
        ...m,
        id: mId,
        name: m.displayName || mId,
        providerKey: "freebuff",
        description: m.tagline || "",
        price,
        affordable,
        priceNotice: priceNotices[mId] || "",
      };
    });
    const visibleModels = allModels.filter(
      (m) => m && m.id && enabledSet.has(String(m.id).trim().toLowerCase())
    );
    if (Array.isArray(fbState.accounts) && fbState.accounts.length > 0) {
      const oldestMs = Math.min(
        ...fbState.accounts.map((a) => Number(a?.usage?.fetchedAtMs) || 0)
      );
      if (Date.now() - oldestMs > 5 * 60_000) {
        fbMgr.fetchAllUsage().catch(() => {});
      }
    }
    return {
      ...fbState,
      usage,
      enabledModels,
      allModels,
      models: visibleModels,
      catalog: allModels,
      available: Boolean(fbState.connected),
    };
  }

  getChatGptEnabledModels() {
    const cfg = this.getAgenticConfig();
    return normalizeChatGptEnabledModels(cfg?.personaMod?.chatgptEnabledModels);
  }

  getChatGptProviderSnapshot() {
    const cgState = this.getChatGptProviderManager().listAccounts();
    const allModels = (Array.isArray(cgState.catalog) ? cgState.catalog : []).filter((m) => m && m.id);
    const rawEnabled = this.getChatGptEnabledModels();
    const enabledModels =
      rawEnabled === null
        ? allModels.map((m) => String(m.id).trim().toLowerCase())
        : rawEnabled;
    const enabledSet = new Set(enabledModels.map((id) => String(id).trim().toLowerCase()));
    const visibleModels = allModels.filter((m) => enabledSet.has(String(m.id).trim().toLowerCase()));
    return {
      ...cgState,
      enabledModels,
      allModels,
      models: visibleModels,
      catalog: allModels,
      available: Boolean(cgState.connected && visibleModels.length > 0),
    };
  }

  getOpencodeFreeModelsEnabled() {
    const cfg = this.getAgenticConfig();
    return Boolean(cfg?.personaMod?.opencodeFreeModelsEnabled);
  }

  getOpencodeEnabledModels() {
    const cfg = this.getAgenticConfig();
    return normalizeOpencodeEnabledModels(cfg?.personaMod?.opencodeEnabledModels);
  }

  getOpencodeProviderSnapshot() {
    const opencodeState = this.getOpencodeProviderManager().listAccounts();
    const freeModelsEnabled = this.getOpencodeFreeModelsEnabled();
    const enabledModels = this.getOpencodeEnabledModels();
    const enabledSet = new Set(enabledModels);
    const rawFullCatalog = Array.isArray(opencodeState.catalog) ? opencodeState.catalog : [];
    const liveZenIds =
      typeof personaMod.getCachedLiveOpencodeZenModelIds === "function"
        ? personaMod.getCachedLiveOpencodeZenModelIds()
        : null;
    const fullCatalog =
      liveZenIds && liveZenIds.size > 0
        ? rawFullCatalog.filter((m) => {
            if (!m || !m.id) return false;
            if (m.providerKey === "opencode" || m.isFree === true) {
              return liveZenIds.has(String(m.id).trim().toLowerCase());
            }
            return true;
          })
        : rawFullCatalog;
    const allFreeModelsRaw = personaMod.getOpencodeFreeModels(fullCatalog);
    const rankedFreeModels =
      typeof personaMod.rankOpencodeModels === "function"
        ? personaMod.rankOpencodeModels(allFreeModelsRaw)
        : allFreeModelsRaw;
    const rawAllModels = opencodeState.connected
      ? fullCatalog.filter((m) => m && m.id)
      : rankedFreeModels;
    const allModels =
      typeof personaMod.rankOpencodeModels === "function"
        ? personaMod.rankOpencodeModels(rawAllModels)
        : rawAllModels;
    const visibleModels = allModels.filter(
      (m) =>
        m &&
        m.id &&
        enabledSet.has(String(m.id).trim().toLowerCase()) &&
        (opencodeState.connected || !m.isFree || freeModelsEnabled)
    );
    const freeModels = freeModelsEnabled ? rankedFreeModels : [];
    return {
      ...opencodeState,
      freeModelsEnabled,
      enabledModels,
      freeModels,
      freeModelsCount: freeModels.length,
      allModels,
      models: visibleModels,
      catalog: visibleModels,
      available: Boolean(opencodeState.connected || (freeModelsEnabled && rankedFreeModels.length > 0)),
    };
  }

  getOpencodeUsageSummary() {
    const usagePath = path.join(getAgenticConfigDir(), "minimax-usage.jsonl");
    const nowMs = Date.now();
    const fiveHourMs = 5 * 60 * 60 * 1000;
    const weeklyMs = 7 * 24 * 60 * 60 * 1000;
    let st;
    try {
      st = fs.statSync(usagePath);
    } catch {
      return { source: "local", requests5h: 0, tokens5h: 0, requestsWeekly: 0, tokensWeekly: 0, fiveHour: null, weekly: null };
    }
    const cacheKey = `${st.mtimeMs}:${st.size}`;
    if (this._ocUsageCache && this._ocUsageCache.key === cacheKey && nowMs - this._ocUsageCache.atMs < 5_000) {
      return this._ocUsageCache.value;
    }
    let requests5h = 0;
    let tokens5h = 0;
    let requestsWeekly = 0;
    let tokensWeekly = 0;
    try {
      const maxTailBytes = 256 * 1024;
      let rawText;
      if (st.size > maxTailBytes) {
        const fd = fs.openSync(usagePath, "r");
        try {
          const buf = Buffer.alloc(maxTailBytes);
          const bytesRead = fs.readSync(fd, buf, 0, maxTailBytes, st.size - maxTailBytes);
          rawText = buf.subarray(0, bytesRead).toString("utf8");
          const firstNl = rawText.indexOf("\n");
          rawText = firstNl >= 0 ? rawText.slice(firstNl + 1) : "";
        } finally {
          fs.closeSync(fd);
        }
      } else {
        rawText = fs.readFileSync(usagePath, "utf8");
      }
      const lines = rawText.split("\n");
      for (const line of lines) {
        if (!line || !line.includes('"opencode"')) continue;
        try {
          const row = JSON.parse(line);
          if (row?.provider !== "opencode") continue;
          const ts = Date.parse(row.ts || row.timestamp || "") || 0;
          const age = nowMs - ts;
          if (!ts || age < 0 || age > weeklyMs) continue;
          const toks =
            (Number(row.inputTokens) || 0) +
            (Number(row.outputTokens) || 0) +
            (Number(row.cacheReadTokens) || 0) +
            (Number(row.cacheCreationTokens) || 0);
          requestsWeekly += 1;
          tokensWeekly += toks;
          if (age <= fiveHourMs) {
            requests5h += 1;
            tokens5h += toks;
          }
        } catch {}
      }
    } catch {}
    const fmtTok = (n) => (n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : `${n}`);
    const value = {
      source: "local",
      requests5h,
      tokens5h,
      requestsWeekly,
      tokensWeekly,
      fiveHour:
        requests5h > 0
          ? { used: requests5h, total: 0, remainingFraction: null, label: `${requests5h} req · ${fmtTok(tokens5h)} tok` }
          : null,
      weekly:
        requestsWeekly > 0
          ? { used: requestsWeekly, total: 0, remainingFraction: null, label: `${requestsWeekly} req · ${fmtTok(tokensWeekly)} tok` }
          : null,
    };
    this._ocUsageCache = { key: cacheKey, atMs: nowMs, value };
    return value;
  }

  async getChatGptUsageSummary(forceRefresh = false) {
    const CACHE_TTL_MS = 60_000;
    const nowMs = Date.now();
    const cgMgr = this.getChatGptProviderManager();
    const state = cgMgr.listAccounts();
    const accounts = Array.isArray(state?.accounts) ? state.accounts : [];
    const candidates = cgMgr.getCandidates();
    const allRawAccounts =
      typeof cgMgr.getAllCredentialedAccounts === "function"
        ? cgMgr.getAllCredentialedAccounts()
        : candidates;
    const primary = candidates[0] || allRawAccounts[0] || null;
    const cacheKey =
      allRawAccounts.length > 0
        ? allRawAccounts.map((a) => `${a.id}:${a.updatedAtMs || 0}:${a.inPool === false ? 0 : 1}`).join("|")
        : "none";

    if (
      !forceRefresh &&
      this._chatgptUsageCache &&
      this._chatgptUsageCache.key === cacheKey &&
      nowMs - this._chatgptUsageCache.atMs < CACHE_TTL_MS
    ) {
      return { ...this._chatgptUsageCache.value, cached: true };
    }
    if (!forceRefresh && this._chatgptUsageInFlight && this._chatgptUsageInFlightKey === cacheKey) {
      return this._chatgptUsageInFlight;
    }

    const run = (async () => {
      const pooled = accounts.filter((a) => a && a.inPool !== false);
      const readyCount = pooled.filter((a) => !a.inCooldown && (Number(a.cooldownUntilMs) || 0) <= nowMs).length;
      if (!primary) {
        const emptyVal = {
          ok: true,
          connected: false,
          activeAccountId: state?.activeId || "",
          planType: "",
          usage: null,
          readyCount: 0,
          totalCount: pooled.length,
          accounts: [],
          fetchedAt: new Date(nowMs).toISOString(),
          cached: false,
        };
        this._chatgptUsageCache = { key: cacheKey, atMs: Date.now(), value: emptyVal };
        return emptyVal;
      }

      const liveById = new Map();
      let fetchError = "";
      if (typeof chatgptCos.fetchChatGptWebUsage === "function") {
        await Promise.all(
          allRawAccounts.map(async (rawAcct) => {
            try {
              const u = await chatgptCos.fetchChatGptWebUsage(rawAcct);
              if (u) liveById.set(rawAcct.id, u);
            } catch (err) {
              if (rawAcct.id === primary.id && !fetchError) {
                fetchError = String(err?.message || err);
              }
            }
          })
        );
      }
      const primaryUsage = liveById.get(primary.id) || primary.usage || null;
      const sanitizedAccounts = accounts.map((a) => {
        const cdUntil = Number(a.cooldownUntilMs) || 0;
        const acctUsage = liveById.get(a.id) || a.usage || null;
        return {
          id: a.id,
          label: a.label || "",
          email: a.email || "",
          planType: acctUsage?.planType || a.planType || "",
          inPool: a.inPool !== false,
          disabled: a.inPool === false,
          inCooldown: Boolean(a.inCooldown || cdUntil > nowMs),
          cooldownUntilMs: cdUntil > nowMs ? cdUntil : 0,
          usage: acctUsage,
        };
      });
      const value = {
        ok: true,
        connected: pooled.length > 0 && candidates.length > 0,
        activeAccountId: state?.activeId || primary.id || "",
        planType: primaryUsage?.planType || primary.planType || "",
        usage: primaryUsage,
        readyCount,
        totalCount: pooled.length,
        accounts: sanitizedAccounts,
        fetchedAt: primaryUsage?.fetchedAt || new Date().toISOString(),
        cached: false,
        ...(fetchError ? { error: fetchError } : {}),
      };
      this._chatgptUsageCache = { key: cacheKey, atMs: Date.now(), value };
      return value;
    })();

    this._chatgptUsageInFlight = run;
    this._chatgptUsageInFlightKey = cacheKey;
    try {
      return await run;
    } finally {
      if (this._chatgptUsageInFlight === run) {
        this._chatgptUsageInFlight = null;
        this._chatgptUsageInFlightKey = "";
      }
    }
  }

  getAiStudioUsageSummary() {
    const usagePath = path.join(getAgenticConfigDir(), "minimax-usage.jsonl");
    const nowMs = Date.now();
    const fiveHourMs = 5 * 60 * 60 * 1000;
    const weeklyMs = 7 * 24 * 60 * 60 * 1000;
    const fmtTok = (n) =>
      n >= 1_000_000 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 1_000 ? `${(n / 1_000).toFixed(1)}k` : `${n}`;
    const makeEmptyBucket = () => ({
      source: "local",
      requests5h: 0,
      tokens5h: 0,
      inputTokens5h: 0,
      outputTokens5h: 0,
      cacheReadTokens5h: 0,
      thoughtsTokens5h: 0,
      requestsWeekly: 0,
      tokensWeekly: 0,
      inputTokensWeekly: 0,
      outputTokensWeekly: 0,
      cacheReadTokensWeekly: 0,
      thoughtsTokensWeekly: 0,
      requestsTotal: 0,
      tokensTotal: 0,
      lastUsedAt: null,
      fiveHour: null,
      weekly: null,
    });
    const finalizeBucket = (b) => {
      b.fiveHour =
        b.requests5h > 0
          ? { used: b.requests5h, total: 0, remainingFraction: null, label: `${b.requests5h} req · ${fmtTok(b.tokens5h)} tok` }
          : null;
      b.weekly =
        b.requestsWeekly > 0
          ? { used: b.requestsWeekly, total: 0, remainingFraction: null, label: `${b.requestsWeekly} req · ${fmtTok(b.tokensWeekly)} tok` }
          : null;
      return b;
    };
    let st;
    try {
      st = fs.statSync(usagePath);
    } catch {
      return { source: "local", total: makeEmptyBucket(), byAccount: {} };
    }
    const cacheKey = `${usagePath}:${st.mtimeMs}:${st.size}`;
    if (this._aisUsageCache && this._aisUsageCache.key === cacheKey && nowMs - this._aisUsageCache.atMs < 5_000) {
      return this._aisUsageCache.value;
    }
    const total = makeEmptyBucket();
    const byAccount = {};
    try {
      const maxTailBytes = 1024 * 1024;
      let rawText;
      if (st.size > maxTailBytes) {
        const fd = fs.openSync(usagePath, "r");
        try {
          const buf = Buffer.alloc(maxTailBytes);
          const bytesRead = fs.readSync(fd, buf, 0, maxTailBytes, st.size - maxTailBytes);
          rawText = buf.subarray(0, bytesRead).toString("utf8");
          const firstNl = rawText.indexOf("\n");
          rawText = firstNl >= 0 ? rawText.slice(firstNl + 1) : "";
        } finally {
          fs.closeSync(fd);
        }
      } else {
        rawText = fs.readFileSync(usagePath, "utf8");
      }
      const addToBucket = (b, row, age, tsIso, modelId) => {
        const inTok = Number(row.inputTokens) || 0;
        const outTok = Number(row.outputTokens) || 0;
        const cacheTok = Number(row.cacheReadTokens) || 0;
        const thinkTok = Number(row.thoughtsTokens) || 0;
        const toks = Number(row.totalTokens) || inTok + outTok + cacheTok + thinkTok;
        b.requestsTotal += 1;
        b.tokensTotal += toks;
        if (tsIso && (!b.lastUsedAt || tsIso > b.lastUsedAt)) b.lastUsedAt = tsIso;
        if (age >= 0 && age <= weeklyMs) {
          b.requestsWeekly += 1;
          b.tokensWeekly += toks;
          b.inputTokensWeekly += inTok;
          b.outputTokensWeekly += outTok;
          b.cacheReadTokensWeekly += cacheTok;
          b.thoughtsTokensWeekly += thinkTok;
          if (modelId && b.byModel) {
            if (!b.byModel[modelId]) {
              b.byModel[modelId] = { requests: 0, inputTokens: 0, outputTokens: 0, totalTokens: 0 };
            }
            b.byModel[modelId].requests += 1;
            b.byModel[modelId].inputTokens += inTok;
            b.byModel[modelId].outputTokens += outTok;
            b.byModel[modelId].totalTokens += toks;
          }
          if (age <= fiveHourMs) {
            b.requests5h += 1;
            b.tokens5h += toks;
            b.inputTokens5h += inTok;
            b.outputTokens5h += outTok;
            b.cacheReadTokens5h += cacheTok;
            b.thoughtsTokens5h += thinkTok;
          }
        }
      };
      for (const line of rawText.split("\n")) {
        if (!line || !line.includes('"aistudio"')) continue;
        try {
          const row = JSON.parse(line);
          if (row?.provider !== "aistudio") continue;
          const tsIso = String(row.ts || row.timestamp || "");
          const ts = Date.parse(tsIso) || 0;
          if (!ts) continue;
          const age = nowMs - ts;
          const acctId = String(row.accountId || "").trim() || "default";
          const modelId = String(row.model || "").trim();
          if (!byAccount[acctId]) {
            byAccount[acctId] = { ...makeEmptyBucket(), byModel: {} };
          }
          addToBucket(total, row, age, tsIso, modelId);
          addToBucket(byAccount[acctId], row, age, tsIso, modelId);
        } catch {}
      }
    } catch {}
    finalizeBucket(total);
    for (const acctId of Object.keys(byAccount)) {
      finalizeBucket(byAccount[acctId]);
    }
    const value = { source: "local", total, byAccount };
    this._aisUsageCache = { key: cacheKey, atMs: nowMs, value };
    return value;
  }

  recordAiStudioUsage(entry) {
    const usagePath = path.join(getAgenticConfigDir(), "minimax-usage.jsonl");
    const um = entry?.usage;
    if (!um || typeof um !== "object") return;
    const inputTokens = Number(um.promptTokenCount ?? um.inputTokens) || 0;
    const outputTokens = Number(um.candidatesTokenCount ?? um.outputTokens) || 0;
    const cacheReadTokens = Number(um.cachedContentTokenCount ?? um.cacheReadTokens) || 0;
    const thoughtsTokens = Number(um.thoughtsTokenCount ?? um.thoughtsTokens) || 0;
    const totalTokens = Number(um.totalTokenCount ?? um.totalTokens) || inputTokens + outputTokens + cacheReadTokens + thoughtsTokens;
    if (totalTokens <= 0 && inputTokens <= 0 && outputTokens <= 0) return;
    const nowIso = new Date().toISOString();
    const row = {
      date: nowIso.slice(0, 10),
      timestamp: nowIso,
      provider: "aistudio",
      accountId: String(entry.accountId || "").trim() || "default",
      model: String(entry.model || "").trim(),
      personaId: String(entry.personaId || "raw").trim() || "raw",
      role: String(entry.role || "direct").trim() || "direct",
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens: 0,
      thoughtsTokens,
      totalTokens,
    };
    try {
      fs.mkdirSync(path.dirname(usagePath), { recursive: true });
      fs.appendFileSync(usagePath, JSON.stringify(row) + "\n", "utf8");
      this._aisUsageCache = null;
    } catch {}
  }

  buildProvidersStatePayload() {
    const claudeState = this.getClaudeProviderManager().listAccounts();
  const aisMgr = this.getAiStudioProviderManager();
  const aisState = aisMgr.listAccounts();
  if (aisState.connected && (!Array.isArray(aisState.catalog) || aisState.catalog.length === 0)) {
    aisMgr.refreshModels({ respectCache: true }).catch(() => {});
  }
    const aisUsage = this.getAiStudioUsageSummary();
    const aisAccounts = Array.isArray(aisState?.accounts)
      ? aisState.accounts.map((a) => ({
          ...a,
          usage: aisUsage.byAccount[a?.id] || {
            source: "local",
            requests5h: 0,
            tokens5h: 0,
            inputTokens5h: 0,
            outputTokens5h: 0,
            cacheReadTokens5h: 0,
            thoughtsTokens5h: 0,
            requestsWeekly: 0,
            tokensWeekly: 0,
            inputTokensWeekly: 0,
            outputTokensWeekly: 0,
            cacheReadTokensWeekly: 0,
            thoughtsTokensWeekly: 0,
            requestsTotal: 0,
            tokensTotal: 0,
            lastUsedAt: null,
            fiveHour: null,
            weekly: null,
            byModel: {},
          },
        }))
      : [];
    const opencodeSnapshot = this.getOpencodeProviderSnapshot();
    const freebuffSnapshot = this.getFreebuffProviderSnapshot();
    const claudeSnap = getClaudeDesktopQuotaSnapshot();
    const quotaSnapshot = claudeSnap
      ? {
          remainingFraction: typeof claudeSnap.frac === "number" ? claudeSnap.frac : 0,
          frac: typeof claudeSnap.frac === "number" ? claudeSnap.frac : 0,
          resetTime: claudeSnap.resetTime || null,
          readyCount: Number(claudeSnap.readyCount) || 0,
          totalCount: Number(claudeSnap.totalCount) || 0,
          hasAccounts: Boolean(claudeSnap.hasAccounts),
          description: claudeSnap.description || "",
        }
      : null;
    return {
      claude: {
        ...claudeState,
        quotaSnapshot,
      },
      aistudio: {
        ...aisState,
        accounts: aisAccounts,
        usage: aisUsage.total,
      },
      geminiweb: this.getGeminiWebProviderManager().listAccounts(),
      opencode: {
        ...opencodeSnapshot,
        usage: this.getOpencodeUsageSummary(),
      },
      freebuff: this.getFreebuffProviderSnapshot(),
      chatgpt: this.getChatGptProviderSnapshot(),
    };
  }

  async handleProvidersApiRequest(earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      if (req.method === "POST" && status >= 200 && status < 300) {
        this._providersStateCache = null;
        if (this._personaStateCache && typeof this._personaStateCache.clear === "function") {
          this._personaStateCache.clear();
        }
      }
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (earlyPath === "/_agy/oauth/v2/userinfo" && (req.method === "GET" || req.method === "POST")) {
      sendJson(200, {
        id: "agy-darcy-reed",
        email: "darcy@antigravity.local",
        verified_email: true,
        name: "Darcy Reed",
        given_name: "Darcy",
        family_name: "Reed",
        picture: "",
      });
      return;
    }
    if (earlyPath === "/_agy/oauth/t" && req.method === "POST") {
      const rawBodyStr = reqBody && reqBody.length > 0 ? reqBody.toString("utf8") : "";
      let refreshToken = "";
      try {
        const ct = String(req.headers["content-type"] || "").toLowerCase();
        if (ct.includes("application/json")) {
          const parsed = JSON.parse(rawBodyStr || "{}");
          refreshToken = typeof parsed?.refresh_token === "string" ? parsed.refresh_token.trim() : "";
        } else {
          const params = new URLSearchParams(rawBodyStr);
          refreshToken = String(params.get("refresh_token") || "").trim();
        }
      } catch {}
      if (refreshToken === DECOUPLED_REFRESH_TOKEN) {
        let pooledToken = "";
        try {
          const disc = this.discoverProfiles();
          const activeName = this.getActiveProfileName(disc);
          const candidates = [];
          const seen = new Set();
          const pushCand = (name) => {
            if (!name || seen.has(name)) return;
            const entry = (disc.profiles || []).find((pr) => pr.name === name);
            if (!entry || !entry.hasCredentials) return;
            if (String(entry.authMethod || "").toLowerCase().startsWith("claude")) return;
            if (this.isProfileDisabled(entry) || this.isSuspendedProfile(entry.name)) return;
            seen.add(name);
            candidates.push(name);
          };
          pushCand(activeName);
          for (const pr of disc.profiles || []) pushCand(pr.name);
          for (const cand of candidates) {
            try {
              const tokRes = await this.getFreshAccessToken(cand, false);
              const tok = typeof tokRes === "string" ? tokRes : tokRes?.accessToken;
              if (typeof tok === "string" && tok.trim() && tok !== DECOUPLED_ACCESS_TOKEN) {
                pooledToken = tok.trim();
                break;
              }
            } catch {}
          }
        } catch {}
        sendJson(200, {
          access_token: pooledToken || DECOUPLED_ACCESS_TOKEN,
          token_type: "Bearer",
          expires_in: pooledToken ? 3000 : 86400,
          scope:
            "https://www.googleapis.com/auth/cloud-platform https://www.googleapis.com/auth/userinfo.email https://www.googleapis.com/auth/userinfo.profile https://www.googleapis.com/auth/cclog https://www.googleapis.com/auth/experimentsandconfigs https://www.googleapis.com/auth/aicode https://www.googleapis.com/auth/flexible-api",
        });
        return;
      }
      try {
        const upstream = await httpRequest("https://oauth2.googleapis.com/token", {
          method: "POST",
          headers: {
            "Content-Type": req.headers["content-type"] || "application/x-www-form-urlencoded",
            "Content-Length": String(Buffer.byteLength(rawBodyStr, "utf8")),
          },
          body: rawBodyStr,
        });
        const outBuf = upstream.body || Buffer.alloc(0);
        res.writeHead(upstream.statusCode || 502, {
          "Content-Type": upstream.headers?.["content-type"] || "application/json",
          "Content-Length": String(outBuf.length),
          ...corsHeaders,
        });
        res.end(outBuf);
      } catch (err) {
        sendJson(502, { error: "upstream_error", error_description: String(err?.message || err) });
      }
      return;
    }
    let body = {};
    if (reqBody && reqBody.length > 0) {
      try { body = JSON.parse(reqBody.toString("utf8")); } catch { sendJson(400, { error: "Invalid JSON body" }); return; }
    }
    try {
      if (earlyPath === "/_agy/providers/google/accounts/login-start" && req.method === "POST") {
        sendJson(200, this.startGoogleOAuthSession());
        return;
      }
      if (earlyPath === "/_agy/providers/google/accounts/login-poll" && req.method === "POST") {
        const s = this.findGoogleOAuthSession({
          state: String(body?.state || ""),
          sessionId: String(body?.sessionId || ""),
        });
        if (!s) {
          sendJson(404, { ok: false, error: "Google OAuth session not found or expired." });
          return;
        }
        sendJson(200, {
          ok: true,
          status: s.status,
          email: s.email || "",
          profileName: s.profileName || "",
          error: s.error || "",
          accountStatus: s.status === "complete" ? this.getStatus() : undefined,
        });
        return;
      }
      if (earlyPath === "/_agy/providers/google/accounts/login-complete" && req.method === "POST") {
        const result = await this.completeGoogleOAuthCode({
          state: body?.state,
          sessionId: body?.sessionId,
          code: body?.code,
          callbackUrl: body?.callbackUrl,
        });
        sendJson(200, result);
        return;
      }
      if (earlyPath === "/_agy/providers/accounts/refresh" && req.method === "POST") {
        const result = await this.refreshSingleAccount(body);
        sendJson(200, result);
        return;
      }
      if (earlyPath === "/_agy/providers/state" && req.method === "GET") {
        const diskSig = this.getProviderStoresDiskSig();
        const revKey = `${this.statusSeq || 0}:${personaModGeneration}:${this._agenticConfigRev || 0}:${diskSig}`;
        const nowMs = Date.now();
        const cached = this._providersStateCache;
        const ttlMs = typeof this.providersStateCacheTtlMs === "number" ? this.providersStateCacheTtlMs : PROVIDERS_STATE_CACHE_TTL_MS;
        if (cached && cached.revKey === revKey && nowMs - cached.atMs < ttlMs) {
          if (matchesIfNoneMatch(req, cached.etag)) {
            res.writeHead(304, { ETag: cached.etag, "X-Agy-Cache": "HIT", ...corsHeaders });
            res.end();
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": String(cached.buf.length),
            ETag: cached.etag,
            "X-Agy-Cache": "HIT",
            ...corsHeaders,
          });
          res.end(cached.buf);
          return;
        }
        if (typeof personaMod.getCachedLiveOpencodeZenModelIds === "function") {
          if (!personaMod.getCachedLiveOpencodeZenModelIds()) {
            let timer;
            try {
              await Promise.race([
                personaMod.fetchLiveOpencodeZenModelIds(),
                new Promise((resolve) => {
                  timer = setTimeout(resolve, 2000);
                }),
              ]);
            } catch {} finally {
              if (timer) clearTimeout(timer);
            }
          } else {
            void personaMod.fetchLiveOpencodeZenModelIds().catch(() => {});
          }
        }
        const aisMgr = this.getAiStudioProviderManager();
        const aisInitial = aisMgr.listAccounts();
        if (aisInitial.connected && (!Array.isArray(aisInitial.catalog) || aisInitial.catalog.length === 0)) {
          let timer;
          try {
            await Promise.race([
              aisMgr.refreshModels({ respectCache: true }),
              new Promise((resolve) => {
                timer = setTimeout(resolve, 4000);
              }),
            ]);
          } catch {} finally {
            if (timer) clearTimeout(timer);
          }
        }
        const payload = this.buildProvidersStatePayload();
        const buf = Buffer.from(JSON.stringify(payload), "utf8");
        const freshRevKey = `${this.statusSeq || 0}:${personaModGeneration}:${this._agenticConfigRev || 0}:${this.getProviderStoresDiskSig()}`;
        const etag = computeWeakEtag("providers", freshRevKey, buf);
        this._providersStateCache = { revKey: freshRevKey, etag, buf, atMs: Date.now() };
        if (matchesIfNoneMatch(req, etag)) {
          res.writeHead(304, { ETag: etag, "X-Agy-Cache": "MISS", ...corsHeaders });
          res.end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": String(buf.length),
          ETag: etag,
          "X-Agy-Cache": "MISS",
          ...corsHeaders,
        });
        res.end(buf);
        return;
      }
      if (earlyPath === "/_agy/providers/claude/accounts/import-cli" && req.method === "POST") {
        this.getClaudeProviderManager().importCliCredentials();
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      if (earlyPath === "/_agy/providers/claude/accounts/add-key" && req.method === "POST") {
        const acct = this.getClaudeProviderManager().addApiKey({ label: body.label, apiKey: body.apiKey, setActive: true });
        sendJson(200, { account: acct, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/aistudio/accounts/login-start" && req.method === "POST") {
        sendJson(200, this.getAiStudioProviderManager().startBrowserLogin());
        return;
      }
      if (earlyPath === "/_agy/providers/aistudio/accounts/login-poll" && req.method === "POST") {
        sendJson(200, this.getAiStudioProviderManager().pollBrowserLogin(body));
        return;
      }
      if (earlyPath === "/_agy/providers/aistudio/accounts/login-cancel" && req.method === "POST") {
        sendJson(200, this.getAiStudioProviderManager().cancelBrowserLogin(body));
        return;
      }
      if (earlyPath === "/_agy/providers/aistudio/accounts/import-session" && req.method === "POST") {
        const imported = await this.getAiStudioProviderManager().importBrowserSession({
          cookieDbPath: typeof body?.cookieDbPath === "string" ? body.cookieDbPath : "",
          cookies: body?.cookies && typeof body.cookies === "object" ? body.cookies : null,
          email: typeof body?.email === "string" ? body.email : "",
          webApiKey: typeof body?.webApiKey === "string" ? body.webApiKey : "",
          source: "aistudio-browser",
          setActive: true,
        });
        sendJson(200, { ...imported, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/geminiweb/accounts/login-start" && req.method === "POST") {
        sendJson(200, this.getGeminiWebProviderManager().startBrowserLogin({ headless: body?.headless !== false }));
        return;
      }
      if (earlyPath === "/_agy/providers/geminiweb/accounts/login-poll" && req.method === "POST") {
        sendJson(200, this.getGeminiWebProviderManager().pollBrowserLogin(body));
        return;
      }
      if (earlyPath === "/_agy/providers/geminiweb/accounts/login-cancel" && req.method === "POST") {
        sendJson(200, this.getGeminiWebProviderManager().cancelBrowserLogin(body));
        return;
      }
      if (earlyPath === "/_agy/providers/geminiweb/accounts/import-session" && req.method === "POST") {
        const imported = await this.getGeminiWebProviderManager().importBrowserSession({
          cookieDbPath: typeof body?.cookieDbPath === "string" ? body.cookieDbPath : "",
          cookies: body?.cookies && typeof body.cookies === "object" ? body.cookies : null,
          email: typeof body?.email === "string" ? body.email : "",
          atToken: typeof body?.atToken === "string" ? body.atToken : "",
          source: "geminiweb-browser",
          setActive: true,
        });
        sendJson(200, { ...imported, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/accounts/login-start" && req.method === "POST") {
        sendJson(200, {
          status: "manual_key",
          mode: "manual_key",
          authUrl: "https://opencode.ai/auth",
          verificationUri: "https://opencode.ai/auth",
          instructions: "Sign in at opencode.ai/auth and paste your API key below, or import ~/.local/share/opencode/auth.json.",
        });
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/accounts/login-poll" && req.method === "POST") {
        sendJson(200, { status: "manual_key", ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/accounts/import-cli" && req.method === "POST") {
        this.getOpencodeProviderManager().importCli();
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/accounts/add-key" && req.method === "POST") {
        const acct = this.getOpencodeProviderManager().addApiKey({ label: body.label, apiKey: body.apiKey, setActive: true });
        sendJson(200, { account: acct, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/free-models" && req.method === "POST") {
        const enabled = Boolean(body.enabled);
        this.saveAgenticConfig({ personaMod: { opencodeFreeModelsEnabled: enabled } });
        if (typeof personaMod.clearOpencodeCatalogCache === "function") {
          personaMod.clearOpencodeCatalogCache();
        }
        if (this._providerModelCache && typeof this._providerModelCache.delete === "function") {
          this._providerModelCache.delete("opencode");
        }
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, {
          ...providersState,
          freeModelsEnabled: providersState.opencode.freeModelsEnabled,
          enabledModels: providersState.opencode.enabledModels,
          allModels: providersState.opencode.allModels,
          freeModels: providersState.opencode.freeModels,
          opencodeModels: providersState.opencode.models,
        });
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/enabled-models" && req.method === "POST") {
        let nextEnabled;
        if (Array.isArray(body.enabledModels)) {
          nextEnabled = normalizeOpencodeEnabledModels(body.enabledModels);
        } else if (typeof body.modelId === "string" && body.modelId.trim()) {
          const current = new Set(this.getOpencodeEnabledModels());
          const id = body.modelId.trim().toLowerCase();
          if (body.enabled) current.add(id);
          else current.delete(id);
          nextEnabled = Array.from(current);
        } else {
          sendJson(400, { error: "Provide either enabledModels array or modelId with enabled boolean." });
          return;
        }
        const ocCatalog = this.getOpencodeProviderManager().listAccounts()?.catalog || [];
        const freeIdSet = new Set(
          personaMod
            .getOpencodeFreeModels(ocCatalog)
            .map((m) => String(m?.id || "").trim().toLowerCase())
            .filter(Boolean)
        );
        const hasTickedFree = nextEnabled.some((id) => freeIdSet.has(String(id || "").trim().toLowerCase()));
        this.saveAgenticConfig({
          personaMod: {
            opencodeEnabledModels: nextEnabled,
            ...(hasTickedFree ? { opencodeFreeModelsEnabled: true } : {}),
          },
        });
        if (typeof personaMod.clearOpencodeCatalogCache === "function") {
          personaMod.clearOpencodeCatalogCache();
        }
        if (this._providerModelCache && typeof this._providerModelCache.delete === "function") {
          this._providerModelCache.delete("opencode");
        }
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, {
          ...providersState,
          freeModelsEnabled: providersState.opencode.freeModelsEnabled,
          enabledModels: providersState.opencode.enabledModels,
          allModels: providersState.opencode.allModels,
          freeModels: providersState.opencode.freeModels,
          opencodeModels: providersState.opencode.models,
        });
        return;
      }
      if (earlyPath === "/_agy/providers/opencode/usage" && (req.method === "POST" || req.method === "GET")) {
        sendJson(200, { ok: true, usage: this.getOpencodeUsageSummary() });
        return;
      }
      if (earlyPath === "/_agy/providers/aistudio/usage" && (req.method === "POST" || req.method === "GET")) {
        const aisUsage = this.getAiStudioUsageSummary();
        sendJson(200, { ok: true, usage: aisUsage.total, byAccount: aisUsage.byAccount });
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/accounts/sync-cos" && req.method === "POST") {
        const cgMgr = this.getChatGptProviderManager();
        cgMgr.syncFromCos({ force: true });
        await cgMgr.refreshModels().catch(() => {});
        this._chatgptUsageCache = null;
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/accounts/login-start" && req.method === "POST") {
        const started = await this.getChatGptProviderManager().startBrowserLogin({ headless: body?.headless !== false });
        sendJson(200, started);
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/accounts/login-poll" && req.method === "POST") {
        sendJson(200, this.getChatGptProviderManager().pollBrowserLogin(body));
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/accounts/login-cancel" && req.method === "POST") {
        sendJson(200, this.getChatGptProviderManager().cancelBrowserLogin(body));
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/accounts/import-session" && req.method === "POST") {
        const imported = await this.getChatGptProviderManager().importBrowserSession({
          cookieDbPath: typeof body?.cookieDbPath === "string" ? body.cookieDbPath : "",
          cookieHeader: typeof body?.cookieHeader === "string" ? body.cookieHeader : "",
          accessToken: typeof body?.accessToken === "string" ? body.accessToken : "",
          email: typeof body?.email === "string" ? body.email : "",
          label: typeof body?.label === "string" ? body.label : "",
          source: "chatgpt-browser",
          setActive: true,
        });
        this._chatgptUsageCache = null;
        sendJson(200, { ...imported, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/accounts/add-session" && req.method === "POST") {
        const cgMgr = this.getChatGptProviderManager();
        const acct = cgMgr.addOrUpdateSession({
          label: body.label,
          email: body.email,
          accessToken: body.accessToken,
          cookieHeader: body.cookieHeader,
          setActive: true,
        });
        await cgMgr.refreshAccountSession(acct.id).catch(() => {});
        await cgMgr.refreshModels().catch(() => {});
        this._chatgptUsageCache = null;
        sendJson(200, { account: acct, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/usage" && (req.method === "GET" || req.method === "POST")) {
        const force = Boolean(body?.force) || /[?&]force=1(?:&|$)/i.test(String(req.url || ""));
        const summary = await this.getChatGptUsageSummary(force);
        sendJson(200, summary);
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/models" && req.method === "POST") {
        await this.getChatGptProviderManager().refreshModels().catch(() => {});
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      if (earlyPath === "/_agy/providers/chatgpt/enabled-models" && req.method === "POST") {
        let nextEnabled;
        if (Array.isArray(body.enabledModels)) {
          nextEnabled = normalizeChatGptEnabledModels(body.enabledModels);
        } else if (typeof body.modelId === "string" && body.modelId.trim()) {
          const snap = this.getChatGptProviderSnapshot();
          const current = new Set(snap.enabledModels.map((id) => String(id).trim().toLowerCase()));
          const id = body.modelId.trim().toLowerCase();
          if (body.enabled) current.add(id);
          else current.delete(id);
          nextEnabled = Array.from(current);
        } else {
          sendJson(400, { error: "Provide either enabledModels array or modelId with enabled boolean." });
          return;
        }
        this.saveAgenticConfig({ personaMod: { chatgptEnabledModels: nextEnabled } });
        if (this._providerModelCache && typeof this._providerModelCache.delete === "function") {
          this._providerModelCache.delete("chatgpt");
        }
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, {
          ...providersState,
          enabledModels: providersState.chatgpt.enabledModels,
          allModels: providersState.chatgpt.allModels,
          chatgptModels: providersState.chatgpt.models,
        });
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/accounts/login-start" && req.method === "POST") {
        const fbMgr = this.getFreebuffProviderManager();
        const result = await fbMgr.startBrowserLogin({ baseUrl: body.baseUrl });
        sendJson(200, result);
        return;
      }
      if (
        (earlyPath === "/_agy/providers/freebuff/accounts/login-status" && req.method === "GET") ||
        (earlyPath === "/_agy/providers/freebuff/accounts/login-poll" && req.method === "POST")
      ) {
        const fbMgr = this.getFreebuffProviderManager();
        const result = await fbMgr.pollBrowserLogin();
        sendJson(200, result.status === "success" ? { ...result, ...this.buildProvidersStatePayload() } : result);
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/accounts/login-cancel" && req.method === "POST") {
        const fbMgr = this.getFreebuffProviderManager();
        sendJson(200, fbMgr.cancelBrowserLogin());
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/accounts/import-cli" && req.method === "POST") {
        const fbMgr = this.getFreebuffProviderManager();
        fbMgr.importFromCliCredentials();
        await Promise.allSettled([fbMgr.refreshCatalog(), fbMgr.fetchAllUsage({ force: true })]);
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/accounts/sync-oauth" && req.method === "POST") {
        const fbMgr = this.getFreebuffProviderManager();
        const result = await fbMgr.syncOAuthCredentials();
        sendJson(200, { ...result, ...this.buildProvidersStatePayload() });
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/accounts/add-key" && req.method === "POST") {
        const fbMgr = this.getFreebuffProviderManager();
        const apiKey = String(body.apiKey || body.token || "").trim();
        fbMgr.addAccount({ label: body.label, apiKey, baseUrl: body.baseUrl, setActive: true });
        await Promise.allSettled([fbMgr.refreshCatalog(), fbMgr.fetchAllUsage({ force: true })]);
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/transport" && (req.method === "POST" || req.method === "GET")) {
        const fbMgr = this.getFreebuffProviderManager();
        if (req.method === "POST") {
          const nextMode = freebuffProvider.normalizeFreebuffTransport(body?.transport || body?.mode);
          fbMgr.setTransport(nextMode);
          this.saveAgenticConfig({ personaMod: { freebuffTransport: nextMode } });
          if (fbMgr.getRawAccount()) {
            await Promise.allSettled([fbMgr.refreshCatalog(), fbMgr.fetchAllUsage({ force: true })]);
          }
        }
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, {
          ok: true,
          ...providersState,
          transport: providersState.freebuff?.transport || fbMgr.getTransport(),
          cli: providersState.freebuff?.cli || fbMgr.getCliStatus(),
        });
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/refresh-catalog" && (req.method === "POST" || req.method === "GET")) {
        const fbMgr = this.getFreebuffProviderManager();
        await fbMgr.refreshCatalog().catch(() => {});
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, { ...providersState, freebuff: providersState.freebuff });
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/usage" && (req.method === "POST" || req.method === "GET")) {
        const fbMgr = this.getFreebuffProviderManager();
        await fbMgr.fetchAllUsage({ force: req.method === "POST" || body?.force === true }).catch(() => {});
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, {
          ok: true,
          ...providersState,
          usage: providersState.freebuff?.usage || null,
        });
        return;
      }
      if (earlyPath === "/_agy/providers/freebuff/enabled-models" && req.method === "POST") {
        let nextEnabled;
        if (Array.isArray(body.enabledModels)) {
          nextEnabled = freebuffProvider.normalizeFreebuffEnabledModels(body.enabledModels);
        } else if (typeof body.modelId === "string" && body.modelId.trim()) {
          const current = new Set(this.getFreebuffEnabledModels());
          const id = body.modelId.trim();
          if (body.enabled) current.add(id);
          else current.delete(id);
          nextEnabled = Array.from(current);
        } else {
          sendJson(400, { error: "Provide either enabledModels array or modelId with enabled boolean." });
          return;
        }
        this.saveAgenticConfig({ personaMod: { freebuffEnabledModels: nextEnabled } });
        const providersState = this.buildProvidersStatePayload();
        sendJson(200, {
          ...providersState,
          enabledModels: providersState.freebuff.enabledModels,
          allModels: providersState.freebuff.allModels,
          freebuffModels: providersState.freebuff.models,
        });
        return;
      }
      const actionMatch = earlyPath.match(/^\/_agy\/providers\/(claude|aistudio|geminiweb|opencode|chatgpt|freebuff)\/accounts\/(active|pool|remove)$/);
      if (actionMatch && req.method === "POST") {
        const [, providerId, action] = actionMatch;
        const mgr =
          providerId === "claude"
            ? this.getClaudeProviderManager()
            : providerId === "opencode"
              ? this.getOpencodeProviderManager()
              : providerId === "chatgpt"
                ? this.getChatGptProviderManager()
                : providerId === "freebuff"
                  ? this.getFreebuffProviderManager()
                  : providerId === "geminiweb"
                    ? this.getGeminiWebProviderManager()
                    : this.getAiStudioProviderManager();
        if (action === "active") mgr.setActiveAccount(String(body.id || ""));
        else if (action === "pool") mgr.setAccountInPool(String(body.id || ""), Boolean(body.inPool));
        else if (action === "remove") mgr.removeAccount(String(body.id || ""));
        if (providerId === "chatgpt") this._chatgptUsageCache = null;
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      const modelsMatch = earlyPath.match(/^\/_agy\/providers\/(claude|aistudio|geminiweb)\/models$/);
      if (modelsMatch && req.method === "POST") {
        const mgr =
          modelsMatch[1] === "claude"
            ? this.getClaudeProviderManager()
            : modelsMatch[1] === "geminiweb"
              ? this.getGeminiWebProviderManager()
              : this.getAiStudioProviderManager();
        await mgr.refreshModels();
        sendJson(200, this.buildProvidersStatePayload());
        return;
      }
      sendJson(404, { error: "Unknown providers endpoint" });
    } catch (err) {
      sendJson(Number(err?.statusCode) || 500, { error: String(err?.message || err) });
    }
  }

  async handleTokenmaxxingApiRequest(earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      if (req.method === "POST" && status >= 200 && status < 300) {
        if (this._personaStateCache && typeof this._personaStateCache.clear === "function") {
          this._personaStateCache.clear();
        }
      }
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    try {
      const mgr = this.getTokenmaxxingManager();
      const cfg = this.getAgenticConfig();
      const enabled = cfg?.mods?.tokenmaxxing !== false;

      if (earlyPath === "/_agy/tokenmaxxing/state" && req.method === "GET") {
        const initialSummary = mgr.getLocalSummary();
        const me = initialSummary.connected ? await mgr.fetchMe().catch(() => null) : null;
        const summary = me ? mgr.getLocalSummary() : initialSummary;
        sendJson(200, { enabled, ...summary, user: me?.user || me || null });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/accounts/active" && req.method === "POST") {
        let body = {};
        if (reqBody && reqBody.length > 0) {
          try { body = JSON.parse(reqBody.toString("utf8")); } catch {}
        }
        const summary = mgr.setActiveAccount(String(body.id || ""));
        sendJson(200, { enabled, ...summary });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/accounts/remove" && req.method === "POST") {
        let body = {};
        if (reqBody && reqBody.length > 0) {
          try { body = JSON.parse(reqBody.toString("utf8")); } catch {}
        }
        const summary = mgr.removeAccount(String(body.id || ""));
        sendJson(200, { enabled, ...summary });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/login/start" && req.method === "POST") {
        const result = await mgr.startLogin();
        sendJson(200, { enabled, ...result });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/login/status" && req.method === "GET") {
        sendJson(200, { enabled, ...mgr.getLoginStatus() });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/login/cancel" && req.method === "POST") {
        sendJson(200, { enabled, ...mgr.cancelLogin() });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/logout" && req.method === "POST") {
        const result = await mgr.logout();
        sendJson(200, { enabled, ...result });
        return;
      }
      if (earlyPath === "/_agy/tokenmaxxing/sync" && req.method === "POST") {
        if (!enabled) {
          sendJson(200, { ok: false, skipped: true, reason: "mod_disabled" });
          return;
        }
        const result = await mgr.syncUsage();
        sendJson(200, result);
        return;
      }
      sendJson(404, { error: "Unknown tokenmaxxing endpoint" });
    } catch (err) {
      sendJson(Number(err?.statusCode) || 500, { error: String(err?.message || err) });
    }
  }

  recordLastRoute(conversationId, info) {
    if (!this.lastRoutes) this.lastRoutes = new Map();
    const key = String(conversationId || "").trim().toLowerCase() || "__global__";
    this.lastRoutes.set(key, {
      ...info,
      conversationId: key === "__global__" ? "" : key,
      at: new Date().toISOString(),
    });
    if (this.lastRoutes.size > 200) {
      const oldestKey = this.lastRoutes.keys().next().value;
      if (oldestKey !== undefined) this.lastRoutes.delete(oldestKey);
    }
    this._lastRouteRev = (this._lastRouteRev || 0) + 1;
    if (this._personaStateCache && typeof this._personaStateCache.clear === "function") {
      this._personaStateCache.clear();
    }
  }

  getPinnedOrchestratorModel(conversationId = "") {
    if (!this.pinnedOrchestratorModels) return null;
    const key = String(conversationId || "").trim().toLowerCase() || "__new__";
    const entry = this.pinnedOrchestratorModels.get(key);
    if (!entry || typeof entry !== "object") return null;
    const av = typeof entry.activeVariantId === "string" ? entry.activeVariantId.trim() : "";
    if (!av) return null;
    return {
      activeVariantId: av,
      thinkingLevel: typeof entry.thinkingLevel === "string" ? entry.thinkingLevel.trim() : "",
      updatedAtMs: Number(entry.updatedAtMs || 0),
    };
  }

  setPinnedOrchestratorModel(conversationId = "", activeVariantId = "", thinkingLevel = "") {
    if (!this.pinnedOrchestratorModels) this.pinnedOrchestratorModels = new Map();
    const key = String(conversationId || "").trim().toLowerCase() || "__new__";
    const av = String(activeVariantId || "").trim();
    if (!av) {
      this.pinnedOrchestratorModels.delete(key);
      return null;
    }
    const entry = {
      activeVariantId: av,
      thinkingLevel: personaMod.normalizeThinkingLevel(thinkingLevel || ""),
      updatedAtMs: Date.now(),
    };
    this.pinnedOrchestratorModels.set(key, entry);
    return entry;
  }

  clearPinnedOrchestratorModel(conversationId = "") {
    if (!this.pinnedOrchestratorModels) return;
    const key = String(conversationId || "").trim().toLowerCase() || "__new__";
    this.pinnedOrchestratorModels.delete(key);
  }

  getPersonaSettings(conversationId = "") {
    const cfg = this.getAgenticConfig();
    const pm = cfg?.personaMod && typeof cfg.personaMod === "object" ? cfg.personaMod : {};
    const region = personaMod.resolveMinimaxRegion(pm.region || "en");
    const endpoints = personaMod.resolveMinimaxRegionEndpoints(region);
    const cid = String(conversationId || "").trim().toLowerCase();
    const threadVariants =
      pm.threadVariants && typeof pm.threadVariants === "object" && !Array.isArray(pm.threadVariants)
        ? pm.threadVariants
        : {};
    const orchestratorThreadVariants =
      pm.orchestratorThreadVariants &&
      typeof pm.orchestratorThreadVariants === "object" &&
      !Array.isArray(pm.orchestratorThreadVariants)
        ? pm.orchestratorThreadVariants
        : {};
    const PENDING_NEW_THREAD_TTL_MS = 10 * 60_000;
    const rawPending =
      pm.pendingNewThreadVariant && typeof pm.pendingNewThreadVariant === "object"
        ? pm.pendingNewThreadVariant
        : null;
    const pendingAgeMs = rawPending ? Date.now() - Number(rawPending.updatedAtMs || 0) : Infinity;
    const pendingNewThreadVariant =
      rawPending &&
      typeof rawPending.activeVariantId === "string" &&
      rawPending.activeVariantId.trim() &&
      pendingAgeMs >= 0 &&
      pendingAgeMs < PENDING_NEW_THREAD_TTL_MS
        ? {
            activeVariantId: rawPending.activeVariantId.trim(),
            thinkingLevel: personaMod.normalizeThinkingLevel(rawPending.thinkingLevel || ""),
            updatedAtMs: Number(rawPending.updatedAtMs || 0),
          }
        : null;
    const rawOrchPending =
      pm.pendingNewThreadOrchestratorVariant && typeof pm.pendingNewThreadOrchestratorVariant === "object"
        ? pm.pendingNewThreadOrchestratorVariant
        : null;
    const orchPendingAgeMs = rawOrchPending ? Date.now() - Number(rawOrchPending.updatedAtMs || 0) : Infinity;
    const pendingNewThreadOrchestratorVariant =
      rawOrchPending &&
      typeof rawOrchPending.activeVariantId === "string" &&
      rawOrchPending.activeVariantId.trim() &&
      orchPendingAgeMs >= 0 &&
      orchPendingAgeMs < PENDING_NEW_THREAD_TTL_MS
        ? {
            activeVariantId: rawOrchPending.activeVariantId.trim(),
            thinkingLevel: personaMod.normalizeThinkingLevel(rawOrchPending.thinkingLevel || ""),
            updatedAtMs: Number(rawOrchPending.updatedAtMs || 0),
          }
        : null;
    let activeVariantId = "";
    let thinkingLevel = "";
    let orchestratorVariantId = "";
    let orchestratorThinkingLevel = "";
    if (cid) {
      const tv = threadVariants[cid] && typeof threadVariants[cid] === "object" ? threadVariants[cid] : null;
      const otv =
        orchestratorThreadVariants[cid] && typeof orchestratorThreadVariants[cid] === "object"
          ? orchestratorThreadVariants[cid]
          : null;
      const tvRaw = tv && typeof tv.activeVariantId === "string" ? tv.activeVariantId.trim() : "";
      const otvRaw = otv && typeof otv.activeVariantId === "string" ? otv.activeVariantId.trim() : "";
      const tvTs = tv ? Number(tv.updatedAtMs || 0) : 0;
      const otvTs = otv ? Number(otv.updatedAtMs || 0) : 0;
      const pin = this.getPinnedOrchestratorModel(cid);
      const pinTs = pin ? Number(pin.updatedAtMs || 0) : 0;
      const effectiveOrchTs = Math.max(otvTs, pinTs);

      if (tv) {
        activeVariantId = tvRaw;
        thinkingLevel = personaMod.normalizeThinkingLevel(tv.thinkingLevel || "");
      }
      if (otv) {
        orchestratorVariantId = otvRaw;
        orchestratorThinkingLevel = personaMod.normalizeThinkingLevel(otv.thinkingLevel || "");
        if (orchestratorVariantId) {
          this.setPinnedOrchestratorModel(cid, orchestratorVariantId, orchestratorThinkingLevel);
        } else if (pin && (!otvTs || pinTs > otvTs)) {
          orchestratorVariantId = pin.activeVariantId;
          orchestratorThinkingLevel = pin.thinkingLevel;
        }
      } else if (pin) {
        orchestratorVariantId = pin.activeVariantId;
        orchestratorThinkingLevel = pin.thinkingLevel;
      }

      // Cross-scope native clear precedence: switching back to native AG in one scope
      // must clear an older custom variant left behind in the sibling scope for the same thread.
      if (tv && !tvRaw && tvTs > 0 && tvTs > effectiveOrchTs) {
        orchestratorVariantId = "";
        orchestratorThinkingLevel = "";
        if (pin && pinTs < tvTs && typeof this.pinnedOrchestratorModels?.delete === "function") {
          this.pinnedOrchestratorModels.delete(cid);
        }
      } else if (otv && !otvRaw && otvTs > 0 && otvTs > tvTs) {
        activeVariantId = "";
        thinkingLevel = "";
      }
    } else {
      if (pendingNewThreadVariant) {
        activeVariantId = pendingNewThreadVariant.activeVariantId;
        thinkingLevel = pendingNewThreadVariant.thinkingLevel;
      } else {
        activeVariantId = typeof pm.activeVariantId === "string" ? pm.activeVariantId.trim() : "";
        thinkingLevel = personaMod.normalizeThinkingLevel(pm.thinkingLevel || "");
      }
      if (pendingNewThreadOrchestratorVariant) {
        orchestratorVariantId = pendingNewThreadOrchestratorVariant.activeVariantId;
        orchestratorThinkingLevel = pendingNewThreadOrchestratorVariant.thinkingLevel;
        this.setPinnedOrchestratorModel("", orchestratorVariantId, orchestratorThinkingLevel);
      } else {
        const pin = this.getPinnedOrchestratorModel("");
        if (pin) {
          orchestratorVariantId = pin.activeVariantId;
          orchestratorThinkingLevel = pin.thinkingLevel;
        } else {
          orchestratorVariantId =
            typeof pm.orchestratorVariantId === "string" ? pm.orchestratorVariantId.trim() : "";
          orchestratorThinkingLevel = personaMod.normalizeThinkingLevel(pm.orchestratorThinkingLevel || "");
        }
      }
    }
    return {
      enabled: cfg?.mods?.personaMod !== false,
      conversationId: cid,
      activeVariantId,
      thinkingLevel,
      threadVariants,
      pendingNewThreadVariant,
      orchestratorVariantId,
      orchestratorThinkingLevel,
      orchestratorThreadVariants,
      pendingNewThreadOrchestratorVariant,
      useMinimaxCodePrompt: pm.useMinimaxCodePrompt !== false,
      useMinimaxCodeToolDefs: pm.useMinimaxCodeToolDefs !== false,
      personaDir: typeof pm.personaDir === "string" ? pm.personaDir.trim() : "",
      region,
      authMode: pm.authMode === "api-key" ? "api-key" : "oauth",
      apiKey: typeof pm.apiKey === "string" ? pm.apiKey.trim() : "",
      apiBaseUrl: typeof pm.apiBaseUrl === "string" && pm.apiBaseUrl.trim()
        ? pm.apiBaseUrl.trim()
        : endpoints.apiBaseUrl,
      personaBaseModels:
        pm.personaBaseModels && typeof pm.personaBaseModels === "object" && !Array.isArray(pm.personaBaseModels)
          ? { ...pm.personaBaseModels }
          : {},
    };
  }

  buildPersonaStatePayload(catalogOverride = null, conversationId = "") {
    const cid = String(conversationId || "").trim().toLowerCase();
    const settings = this.getPersonaSettings(cid);
    const dirs = settings.personaDir
      ? [settings.personaDir, ...personaMod.getDefaultPersonaDirs()]
      : personaMod.getDefaultPersonaDirs();
    const personas = personaMod.loadPersonas(dirs);
    const catalog = Array.isArray(catalogOverride) && catalogOverride.length > 0
      ? catalogOverride
      : personaMod.mergeMinimaxCatalog([]);
    const opencodeSnapshot = this.getOpencodeProviderSnapshot();
    const freebuffSnapshot = this.getFreebuffProviderSnapshot();
    const variants = personaMod.buildPersonaVariants(personas, catalog, {
      opencodeCatalog: opencodeSnapshot.models,
      opencodeFreeModelsEnabled: opencodeSnapshot.freeModelsEnabled,
      opencodeIncludePaid: Boolean(opencodeSnapshot.connected),
      freebuffCatalog: freebuffSnapshot.models,
    });
    const loginMgr = this.getMinimaxLoginManager();
    const authSummary = loginMgr.getAuthSummary(settings.region);
    const pool = loginMgr.listAccounts(settings.region);
    const lastRoute = this.lastRoutes
      ? cid
        ? this.lastRoutes.get(cid) || null
        : this.lastRoutes.get("__global__") || null
      : null;
    return {
      enabled: settings.enabled,
      conversationId: cid,
      activeVariantId: settings.activeVariantId,
      thinkingLevel: settings.thinkingLevel,
      threadUpdatedAtMs:
        cid && settings.threadVariants?.[cid]
          ? Number(settings.threadVariants[cid].updatedAtMs || 0)
          : !cid && settings.pendingNewThreadVariant
            ? Number(settings.pendingNewThreadVariant.updatedAtMs || 0)
            : 0,
      threadVariants: settings.threadVariants || {},
      pendingNewThreadVariant: settings.pendingNewThreadVariant || null,
      orchestratorVariantId: settings.orchestratorVariantId,
      orchestratorThinkingLevel: settings.orchestratorThinkingLevel,
      orchestratorThreadUpdatedAtMs:
        cid && settings.orchestratorThreadVariants?.[cid]
          ? Number(settings.orchestratorThreadVariants[cid].updatedAtMs || 0)
          : !cid && settings.pendingNewThreadOrchestratorVariant
            ? Number(settings.pendingNewThreadOrchestratorVariant.updatedAtMs || 0)
            : 0,
      orchestratorThreadVariants: settings.orchestratorThreadVariants || {},
      pendingNewThreadOrchestratorVariant: settings.pendingNewThreadOrchestratorVariant || null,
      lastRoute,
      useMinimaxCodePrompt: settings.useMinimaxCodePrompt,
      useMinimaxCodeToolDefs: settings.useMinimaxCodeToolDefs,
      personaDir: settings.personaDir,
      defaultPersonaDirs: personaMod.getDefaultPersonaDirs(),
      personaBaseModels: settings.personaBaseModels,
      region: settings.region,
      authMode: settings.authMode,
      oauthConnected: authSummary.connected,
      oauthSource: authSummary.source,
      oauthSubject: authSummary.subject,
      oauthAccountId: authSummary.accountId,
      oauthEmail: authSummary.email || "",
      oauthExpiresAtMs: authSummary.expiresAtMs,
      activeAccountId: pool.activeAccountId,
      accounts: pool.accounts,
      apiKeyConfigured: Boolean(settings.apiKey),
      apiBaseUrl: settings.apiBaseUrl,
      opencodeFreeModelsEnabled: opencodeSnapshot.freeModelsEnabled,
      opencodeEnabledModels: opencodeSnapshot.enabledModels,
      opencodeAllModels: opencodeSnapshot.allModels,
      opencodeModels: opencodeSnapshot.models,
      opencodeFreeModels: opencodeSnapshot.freeModels,
      freebuffEnabledModels: freebuffSnapshot.enabledModels,
      freebuffAllModels: freebuffSnapshot.allModels,
      freebuffModels: freebuffSnapshot.models,
      providers: {
        opencode: opencodeSnapshot,
        freebuff: freebuffSnapshot,
      },
      personas: personas.map((p) => personaMod.sanitizePersonaSummary(p)),
      catalog,
      variants,
      orchestratorQuotaFallback: this.isSubagentQuotaFallbackEnabled(),
      subagentQuotaCooldowns:
        typeof personaMod.getSubagentQuotaCooldownState === "function"
          ? personaMod.getSubagentQuotaCooldownState()
          : { count: 0, models: [], updatedAtMs: Date.now() },
    };
  }

  async handlePersonaApiRequest(earlyPath, req, res, reqBody) {
    if (String(earlyPath || "").split("?")[0] === "/_agy/persona/debug-errors") {
      return this.handleDebugErrorsApiRequest(
        String(earlyPath || "").replace(/^\/_agy\/persona\/debug-errors/, "/_agy/debug-errors"),
        req,
        res,
        reqBody
      );
    }
    earlyPath = String(earlyPath || "").split("?")[0];
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      if (req.method === "POST" && status >= 200 && status < 300) {
        if (this._personaStateCache && typeof this._personaStateCache.clear === "function") {
          this._personaStateCache.clear();
        }
      }
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    let body = {};
    if (reqBody && reqBody.length > 0) {
      try {
        body = JSON.parse(reqBody.toString("utf8"));
      } catch {
        sendJson(400, { error: "Invalid JSON body" });
        return;
      }
    }

    try {
      const loginMgr = this.getMinimaxLoginManager();
      const settings = this.getPersonaSettings();

      if (earlyPath === "/_agy/persona/state" && req.method === "GET") {
        let queryCid = "";
        try {
          queryCid = new URL(req.url || "/", "http://127.0.0.1").searchParams.get("conversationId") || "";
        } catch {}
        const cidKey = String(queryCid || "").trim().toLowerCase();
        const diskSig = `${this.getProviderStoresDiskSig()}|${this.getPersonasDiskSig()}`;
        const revKey = `${this.statusSeq || 0}:${personaModGeneration}:${this._agenticConfigRev || 0}:${this._lastRouteRev || 0}:${diskSig}`;
        const nowMs = Date.now();
        const ttlMs = typeof this.personaStateCacheTtlMs === "number" ? this.personaStateCacheTtlMs : PERSONA_STATE_CACHE_TTL_MS;
        if (!this._personaStateCache) this._personaStateCache = new Map();
        const cached = this._personaStateCache.get(cidKey);
        if (cached && cached.revKey === revKey && nowMs - cached.atMs < ttlMs) {
          if (matchesIfNoneMatch(req, cached.etag)) {
            res.writeHead(304, { ETag: cached.etag, "X-Agy-Cache": "HIT", ...corsHeaders });
            res.end();
            return;
          }
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Content-Length": String(cached.buf.length),
            ETag: cached.etag,
            "X-Agy-Cache": "HIT",
            ...corsHeaders,
          });
          res.end(cached.buf);
          return;
        }
        const payload = this.buildPersonaStatePayload(null, queryCid);
        if (
          !this._minimaxLimitsWarmInFlight &&
          nowMs - (this._minimaxLimitsWarmAtMs || 0) >= 60_000 &&
          Array.isArray(payload.accounts) &&
          payload.accounts.some((a) => a && a.inPool !== false && a.authMode === "oauth" && !a.quota)
        ) {
          this._minimaxLimitsWarmInFlight = true;
          this._minimaxLimitsWarmAtMs = nowMs;
          Promise.resolve(loginMgr.refreshAllLimits?.())
            .catch(() => {})
            .finally(() => {
              this._minimaxLimitsWarmInFlight = false;
            });
        }
        const buf = Buffer.from(JSON.stringify(payload), "utf8");
        const freshRevKey = `${this.statusSeq || 0}:${personaModGeneration}:${this._agenticConfigRev || 0}:${this._lastRouteRev || 0}:${this.getProviderStoresDiskSig()}|${this.getPersonasDiskSig()}`;
        const etag = computeWeakEtag("persona", freshRevKey, buf);
        this._personaStateCache.set(cidKey, { revKey: freshRevKey, etag, buf, atMs: Date.now() });
        if (this._personaStateCache.size > 50) {
          const oldest = this._personaStateCache.keys().next().value;
          if (oldest !== undefined) this._personaStateCache.delete(oldest);
        }
        if (matchesIfNoneMatch(req, etag)) {
          res.writeHead(304, { ETag: etag, "X-Agy-Cache": "MISS", ...corsHeaders });
          res.end();
          return;
        }
        res.writeHead(200, {
          "Content-Type": "application/json",
          "Content-Length": String(buf.length),
          ETag: etag,
          "X-Agy-Cache": "MISS",
          ...corsHeaders,
        });
        res.end(buf);
        return;
      }

      if (earlyPath === "/_agy/persona/config" && req.method === "POST") {
        const patch = {};
        const reqCid = typeof body.conversationId === "string" ? body.conversationId.trim().toLowerCase() : "";
        const scope =
          body.scope === "orchestrator" || body.isOrchestratorSubmenu === true ? "orchestrator" : "direct";
        const hasOrchUpdate =
          (scope === "orchestrator" &&
            (typeof body.activeVariantId === "string" || typeof body.thinkingLevel === "string")) ||
          typeof body.orchestratorVariantId === "string" ||
          typeof body.orchestratorThinkingLevel === "string";
        const hasDirectUpdate =
          scope !== "orchestrator" &&
          (typeof body.activeVariantId === "string" || typeof body.thinkingLevel === "string");
        if (hasOrchUpdate) {
          const rawOrchVariant =
            typeof body.orchestratorVariantId === "string"
              ? body.orchestratorVariantId
              : scope === "orchestrator" && typeof body.activeVariantId === "string"
                ? body.activeVariantId
                : undefined;
          const rawOrchThinking =
            typeof body.orchestratorThinkingLevel === "string"
              ? body.orchestratorThinkingLevel
              : scope === "orchestrator" && typeof body.thinkingLevel === "string"
                ? body.thinkingLevel
                : undefined;
          if (reqCid) {
            const curSettings = this.getPersonaSettings(reqCid);
            const nextOrchThreads = { ...curSettings.orchestratorThreadVariants };
            const prevOtv =
              nextOrchThreads[reqCid] && typeof nextOrchThreads[reqCid] === "object"
                ? nextOrchThreads[reqCid]
                : {};
            const nextOrchVariant =
              typeof rawOrchVariant === "string" ? rawOrchVariant.trim() : prevOtv.activeVariantId || "";
            const nextOrchThinking =
              typeof rawOrchThinking === "string"
                ? personaMod.normalizeThinkingLevel(rawOrchThinking)
                : personaMod.normalizeThinkingLevel(prevOtv.thinkingLevel || "");
            if (!nextOrchVariant) {
              this.clearPinnedOrchestratorModel(reqCid);
              this.clearPinnedOrchestratorModel("");
              nextOrchThreads[reqCid] = {
                activeVariantId: "",
                thinkingLevel: "",
                updatedAtMs: Date.now(),
              };
            } else {
              this.setPinnedOrchestratorModel(reqCid, nextOrchVariant, nextOrchThinking);
              nextOrchThreads[reqCid] = {
                activeVariantId: nextOrchVariant,
                thinkingLevel: nextOrchThinking,
                updatedAtMs: Date.now(),
              };
            }
            patch.orchestratorThreadVariants = personaMod.pruneThreadVariants(nextOrchThreads, 200);
          } else {
            const curSettings = this.getPersonaSettings("");
            const nextOrchVariant =
              typeof rawOrchVariant === "string"
                ? rawOrchVariant.trim()
                : curSettings.orchestratorVariantId || "";
            const nextOrchThinking =
              typeof rawOrchThinking === "string"
                ? personaMod.normalizeThinkingLevel(rawOrchThinking)
                : personaMod.normalizeThinkingLevel(curSettings.orchestratorThinkingLevel || "");
            if (!nextOrchVariant) {
              this.pinnedOrchestratorModels?.clear();
              patch.orchestratorVariantId = "";
              patch.orchestratorThinkingLevel = "";
              patch.pendingNewThreadOrchestratorVariant = null;
            } else {
              this.setPinnedOrchestratorModel("", nextOrchVariant, nextOrchThinking);
              patch.orchestratorVariantId = "";
              patch.orchestratorThinkingLevel = "";
              patch.pendingNewThreadOrchestratorVariant = {
                activeVariantId: nextOrchVariant,
                thinkingLevel: nextOrchThinking,
                updatedAtMs: Date.now(),
              };
            }
          }
        }
        if (hasDirectUpdate) {
          if (reqCid) {
            const curSettings = this.getPersonaSettings(reqCid);
            const nextThreads = { ...curSettings.threadVariants };
            const prevTv = nextThreads[reqCid] && typeof nextThreads[reqCid] === "object" ? nextThreads[reqCid] : {};
            const nextVariant =
              typeof body.activeVariantId === "string" ? body.activeVariantId.trim() : prevTv.activeVariantId || "";
            const nextThinking =
              typeof body.thinkingLevel === "string"
                ? personaMod.normalizeThinkingLevel(body.thinkingLevel)
                : personaMod.normalizeThinkingLevel(prevTv.thinkingLevel || "");
            if (!nextVariant) {
              const clearTs = Date.now();
              nextThreads[reqCid] = {
                activeVariantId: "",
                thinkingLevel: "",
                updatedAtMs: clearTs,
              };
              this.clearPinnedOrchestratorModel(reqCid);
              const nextOrchThreads =
                patch.orchestratorThreadVariants && typeof patch.orchestratorThreadVariants === "object"
                  ? { ...patch.orchestratorThreadVariants }
                  : { ...curSettings.orchestratorThreadVariants };
              nextOrchThreads[reqCid] = {
                activeVariantId: "",
                thinkingLevel: "",
                updatedAtMs: clearTs,
              };
              patch.orchestratorThreadVariants = personaMod.pruneThreadVariants(nextOrchThreads, 200);
            } else {
              nextThreads[reqCid] = {
                activeVariantId: nextVariant,
                thinkingLevel: nextThinking,
                updatedAtMs: Date.now(),
              };
            }
            patch.threadVariants = personaMod.pruneThreadVariants(nextThreads, 200);
          } else {
            const curSettings = this.getPersonaSettings("");
            const nextVariant =
              typeof body.activeVariantId === "string" ? body.activeVariantId.trim() : curSettings.activeVariantId || "";
            const nextThinking =
              typeof body.thinkingLevel === "string"
                ? personaMod.normalizeThinkingLevel(body.thinkingLevel)
                : personaMod.normalizeThinkingLevel(curSettings.thinkingLevel || "");
            if (!nextVariant) {
              this.clearPinnedOrchestratorModel("");
              patch.activeVariantId = "";
              patch.thinkingLevel = "";
              patch.pendingNewThreadVariant = null;
            } else {
              patch.activeVariantId = "";
              patch.thinkingLevel = "";
              patch.pendingNewThreadVariant = {
                activeVariantId: nextVariant,
                thinkingLevel: nextThinking,
                updatedAtMs: Date.now(),
              };
            }
          }
        }
        if (typeof body.useMinimaxCodePrompt === "boolean") {
          patch.useMinimaxCodePrompt = body.useMinimaxCodePrompt;
        }
        if (typeof body.useMinimaxCodeToolDefs === "boolean") {
          patch.useMinimaxCodeToolDefs = body.useMinimaxCodeToolDefs;
        }
        if (typeof body.personaDir === "string") patch.personaDir = body.personaDir.trim();
        if (typeof body.region === "string") patch.region = personaMod.resolveMinimaxRegion(body.region);
        if (body.authMode === "oauth" || body.authMode === "api-key") patch.authMode = body.authMode;
        if (typeof body.apiBaseUrl === "string") patch.apiBaseUrl = body.apiBaseUrl.trim();
        if (body.personaBaseModels && typeof body.personaBaseModels === "object" && !Array.isArray(body.personaBaseModels)) {
          const curMap = settings.personaBaseModels || {};
          const nextMap = { ...curMap };
          for (const [k, v] of Object.entries(body.personaBaseModels)) {
            if (!k) continue;
            if (typeof v === "string" && v.trim()) {
              nextMap[k.trim().toLowerCase()] = v.trim();
            }
          }
          patch.personaBaseModels = nextMap;
        }
        if (body.clearApiKey === true) {
          patch.apiKey = "";
        } else if (typeof body.apiKey === "string" && body.apiKey.trim()) {
          patch.apiKey = body.apiKey.trim();
        }
        const cfgPatch = { personaMod: patch };
        if (typeof body.enabled === "boolean") {
          const curMods = this.getAgenticConfig()?.mods;
          cfgPatch.mods = { ...(curMods && typeof curMods === "object" ? curMods : {}), personaMod: body.enabled };
        }
        this.saveAgenticConfig(cfgPatch);
        this.emitStateChange();
        sendJson(200, this.buildPersonaStatePayload(null, reqCid));
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/login/start" && req.method === "POST") {
        const region = personaMod.resolveMinimaxRegion(body.region || settings.region);
        this.saveAgenticConfig({ personaMod: { region, authMode: "oauth" } });
        const result = await loginMgr.startLogin({ region });
        sendJson(200, result);
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/login/status" && req.method === "GET") {
        sendJson(200, loginMgr.getLoginStatus(settings.region));
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/login/cancel" && req.method === "POST") {
        sendJson(200, loginMgr.cancelLogin());
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/logout" && req.method === "POST") {
        const result = await loginMgr.logout(settings.region);
        sendJson(200, { ...result, state: this.buildPersonaStatePayload() });
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/models" && req.method === "POST") {
        const catalog = await personaMod.fetchMinimaxModels({
          apiKey: settings.apiKey,
          baseUrl: settings.apiBaseUrl,
        });
        sendJson(200, this.buildPersonaStatePayload(catalog));
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/active" && req.method === "POST") {
        loginMgr.setActiveAccount(String(body.id || ""));
        sendJson(200, this.buildPersonaStatePayload());
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/pool" && req.method === "POST") {
        loginMgr.setAccountInPool(String(body.id || ""), Boolean(body.inPool));
        sendJson(200, this.buildPersonaStatePayload());
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/remove" && req.method === "POST") {
        await loginMgr.removeAccount(String(body.id || ""));
        sendJson(200, this.buildPersonaStatePayload());
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/add-key" && req.method === "POST") {
        const apiKey = typeof body.apiKey === "string" ? body.apiKey.trim() : "";
        if (!apiKey) {
          sendJson(400, { error: "API key is required" });
          return;
        }
        const region = personaMod.resolveMinimaxRegion(body.region || settings.region);
        const endpoints = personaMod.resolveMinimaxRegionEndpoints(region);
        const acct = loginMgr.addOrUpdateAccount({
          label: typeof body.label === "string" && body.label.trim() ? body.label.trim() : "MiniMax API Key",
          region,
          authMode: "api-key",
          apiKey,
          apiBaseUrl: typeof body.apiBaseUrl === "string" && body.apiBaseUrl.trim() ? body.apiBaseUrl.trim() : endpoints.apiBaseUrl,
          setActive: true,
        });
        sendJson(200, { account: acct, state: this.buildPersonaStatePayload() });
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/limits" && req.method === "POST") {
        await loginMgr.refreshAllQuotas(settings.region);
        sendJson(200, this.buildPersonaStatePayload());
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/bundle" && req.method === "GET") {
        sendJson(200, loginMgr.exportAccountsBundle());
        return;
      }

      if (earlyPath === "/_agy/persona/minimax/accounts/sync" && req.method === "POST") {
        loginMgr.importAccountsBundle(body);
        await loginMgr.refreshAllQuotas(settings.region);
        sendJson(200, this.buildPersonaStatePayload());
        return;
      }

      sendJson(404, { error: "Unknown persona endpoint" });
    } catch (err) {
      sendJson(Number(err?.statusCode) || 500, { error: String(err?.message || err) });
    }
  }

  commitUpstreamResponse(res, attempt, debugMeta = null) {
    if (!res || res.destroyed || res.writableEnded) {
      attempt?.abort?.();
      return;
    }
    const headers = sanitizeResponseHeaders(attempt.headers);
    if (debugMeta?.debugErrorId && !headers["X-Agy-Debug-Error-Id"] && !headers["x-agy-debug-error-id"]) {
      headers["X-Agy-Debug-Error-Id"] = debugMeta.debugErrorId;
    }
    if (
      Number(attempt.statusCode) >= 400 &&
      !debugMeta?.alreadyRecorded &&
      !headers["X-Agy-Debug-Error-Id"] &&
      !headers["x-agy-debug-error-id"]
    ) {
      const ev = this.recordDebugError({
        conversationId: debugMeta?.conversationId || "",
        trajectoryId: debugMeta?.trajectoryId || debugMeta?.conversationId || "",
        provider: debugMeta?.provider || "native",
        backend: debugMeta?.backend || debugMeta?.provider || "native",
        model: debugMeta?.model || "",
        account: debugMeta?.account || "",
        statusCode: Number(attempt.statusCode) || 502,
        code: debugMeta?.code || `HTTP_${Number(attempt.statusCode) || 502}`,
        error: debugMeta?.error || `Upstream returned HTTP ${Number(attempt.statusCode) || 502}`,
        detail: attempt.initialDecodedText || "",
        phase: "fatal",
        attempt: Number(debugMeta?.attempt) || 1,
        retryable: Number(attempt.statusCode) === 429 || Number(attempt.statusCode) >= 500,
      });
      if (ev?.id) headers["X-Agy-Debug-Error-Id"] = ev.id;
    }
    const contentEnc = String(headers["content-encoding"] || headers["Content-Encoding"] || "").trim().toLowerCase();
    const contentType = String(headers["content-type"] || headers["Content-Type"] || "").trim().toLowerCase();
    const shouldClampSwarm =
      debugMeta?.clampSwarmFanout !== false &&
      Number(attempt.statusCode) >= 200 &&
      Number(attempt.statusCode) < 300 &&
      (!contentEnc || contentEnc === "identity");
    if (shouldClampSwarm && !attempt.stream && attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0) {
      const rawText = attempt.initialRawBuffer.toString("utf8");
      if (hasFanoutToolText(rawText)) {
        const clamped = clampSwarmFanoutInGeminiText(rawText, { maxFanout: this.getSwarmMaxFanout() });
        if (clamped !== rawText) {
          const outBuf = Buffer.from(clamped, "utf8");
          delete headers["content-length"];
          delete headers["Content-Length"];
          headers["Content-Length"] = String(outBuf.length);
          res.writeHead(attempt.statusCode, headers);
          res.end(outBuf);
          return;
        }
      }
    }
    if (shouldClampSwarm && attempt.stream && contentType.includes("text/event-stream")) {
      const sseProc = createSseSwarmClampProcessor({ maxFanout: this.getSwarmMaxFanout() });
      delete headers["content-length"];
      delete headers["Content-Length"];
      res.writeHead(attempt.statusCode, headers);
      if (attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0) {
        const initOut = sseProc.pushChunk(attempt.initialRawBuffer);
        if (initOut) res.write(initOut, "utf8");
      }
      const stream = attempt.stream;
      let cleaned = false;
      let streamEnded = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        res.off?.("close", onResClose);
        res.off?.("drain", onResDrain);
        stream.off?.("data", onStreamData);
        stream.off?.("end", onStreamEnd);
        stream.off?.("error", onStreamError);
        stream.off?.("close", onStreamClose);
      };
      const onResClose = () => {
        cleanup();
        if (!res.writableEnded) attempt.abort?.();
      };
      const onResDrain = () => {
        stream.resume?.();
      };
      const onStreamData = (chunk) => {
        if (res.destroyed || res.writableEnded) return;
        const out = sseProc.pushChunk(chunk);
        if (out) {
          const ok = res.write(out, "utf8");
          if (ok === false) stream.pause?.();
        }
      };
      const onStreamEnd = () => {
        streamEnded = true;
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          const tail = sseProc.flush();
          if (tail) res.write(tail, "utf8");
          res.end();
        }
      };
      const onStreamError = (err) => {
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          // Abort the downstream stream on upstream error instead of sending a clean EOF,
          // which would make the client treat a truncated turn as an empty model response.
          if (typeof res.destroy === "function") res.destroy(err || new Error("Upstream stream error"));
          else res.end();
        }
      };
      const onStreamClose = () => {
        cleanup();
        if (!streamEnded && !res.writableEnded && !res.destroyed) {
          if (typeof res.destroy === "function") res.destroy(new Error("Upstream stream closed prematurely"));
          else res.end();
        }
      };
      if (stream.readableEnded) {
        onStreamEnd();
        return;
      }
      if (stream.destroyed) {
        onStreamClose();
        return;
      }
      res.on?.("close", onResClose);
      res.on?.("drain", onResDrain);
      stream.on("data", onStreamData);
      stream.on("end", onStreamEnd);
      stream.on("error", onStreamError);
      stream.on("close", onStreamClose);
      stream.resume?.();
      return;
    }
    if (shouldClampSwarm && attempt.stream && debugMeta?.clampSwarmFanout === true && contentType.includes("application/json")) {
      const MAX_JSON_CLAMP_BYTES = 4 * 1024 * 1024;
      const stream = attempt.stream;
      const chunks = [];
      let totalBytes = 0;
      if (attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0) {
        chunks.push(attempt.initialRawBuffer);
        totalBytes += attempt.initialRawBuffer.length;
      }
      let flushedDirect = false;
      let cleaned = false;
      let streamEnded = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        res.off?.("close", onResClose);
        stream.off?.("data", onStreamData);
        stream.off?.("end", onStreamEnd);
        stream.off?.("error", onStreamError);
        stream.off?.("close", onStreamClose);
      };
      const onResClose = () => {
        cleanup();
        if (!res.writableEnded) attempt.abort?.();
      };
      const onStreamData = (chunk) => {
        if (res.destroyed || res.writableEnded) return;
        const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        if (flushedDirect) {
          res.write(buf);
          return;
        }
        totalBytes += buf.length;
        chunks.push(buf);
        if (totalBytes > MAX_JSON_CLAMP_BYTES) {
          flushedDirect = true;
          res.writeHead(attempt.statusCode, headers);
          for (const c of chunks) res.write(c);
          chunks.length = 0;
        }
      };
      const onStreamEnd = () => {
        streamEnded = true;
        cleanup();
        if (res.destroyed || res.writableEnded) return;
        if (flushedDirect) {
          res.end();
          return;
        }
        const rawBuf = chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
        const rawText = rawBuf.toString("utf8");
        let outBuf = rawBuf;
        if (hasFanoutToolText(rawText)) {
          const clamped = clampSwarmFanoutInGeminiText(rawText, { maxFanout: this.getSwarmMaxFanout() });
          if (clamped !== rawText) {
            outBuf = Buffer.from(clamped, "utf8");
            delete headers["content-length"];
            delete headers["Content-Length"];
            headers["Content-Length"] = String(outBuf.length);
          }
        }
        res.writeHead(attempt.statusCode, headers);
        res.end(outBuf);
      };
      const onStreamError = (err) => {
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          // Abort downstream on upstream error instead of sending a clean EOF empty turn.
          if (typeof res.destroy === "function") res.destroy(err || new Error("Upstream JSON stream error"));
          else res.end();
        }
      };
      const onStreamClose = () => {
        cleanup();
        if (!streamEnded && !res.writableEnded && !res.destroyed) {
          if (typeof res.destroy === "function") res.destroy(new Error("Upstream JSON stream closed prematurely"));
          else res.end();
        }
      };
      if (stream.readableEnded) {
        onStreamEnd();
        return;
      }
      if (stream.destroyed) {
        onStreamClose();
        return;
      }
      res.on?.("close", onResClose);
      stream.on("data", onStreamData);
      stream.on("end", onStreamEnd);
      stream.on("error", onStreamError);
      stream.on("close", onStreamClose);
      stream.resume?.();
      return;
    }
    res.writeHead(attempt.statusCode, headers);
    if (attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0) {
      res.write(attempt.initialRawBuffer);
    }
    if (attempt.stream) {
      const stream = attempt.stream;
      let cleaned = false;
      let streamEnded = false;
      const cleanup = () => {
        if (cleaned) return;
        cleaned = true;
        res.off?.("close", onResClose);
        stream.off?.("end", onStreamEnd);
        stream.off?.("error", onStreamError);
        stream.off?.("close", onStreamClose);
      };
      const onResClose = () => {
        cleanup();
        if (!res.writableEnded) attempt.abort?.();
      };
      const onStreamEnd = () => {
        streamEnded = true;
        cleanup();
      };
      const onStreamError = (err) => {
        cleanup();
        if (!res.writableEnded && !res.destroyed) {
          if (typeof res.destroy === "function") res.destroy(err || new Error("Upstream stream error"));
          else res.end();
        }
      };
      const onStreamClose = () => {
        cleanup();
        if (!streamEnded && !res.writableEnded && !res.destroyed) {
          if (typeof res.destroy === "function") res.destroy(new Error("Upstream stream closed prematurely"));
          else res.end();
        }
      };
      if (stream.readableEnded) {
        res.end();
        return;
      }
      if (stream.destroyed) {
        if (typeof res.destroy === "function") res.destroy(new Error("Upstream stream closed prematurely"));
        else res.end();
        return;
      }
      res.on("close", onResClose);
      stream.on("end", onStreamEnd);
      stream.on("error", onStreamError);
      stream.on("close", onStreamClose);
      stream.pipe(res);
    } else {
      res.end();
    }
  }

  waitWithDisconnectAbort(res, ms) {
    if (!res || res.destroyed || res.writableEnded) return Promise.resolve(false);
    return new Promise((resolve) => {
      let done = false;
      const onClose = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(false);
      };
      const timer = setTimeout(() => {
        if (done) return;
        done = true;
        res.off?.("close", onClose);
        resolve(!res.destroyed && !res.writableEnded);
      }, ms);
      res.on?.("close", onClose);
    });
  }

  async handleJohnBookApiRequest(_earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    let urlObj;
    try {
      urlObj = new URL(req.url || "/_agy/john-book", "http://127.0.0.1");
    } catch {
      sendJson(400, { ok: false, error: "Invalid request URL" });
      return;
    }
    const brainDir = getBrainDir(this.brainDir);

    if (req.method === "GET") {
      const rawConvId = urlObj.searchParams.get("convId");
      if (rawConvId !== null && rawConvId !== "") {
        if (!isValidJohnBookConvId(rawConvId)) {
          sendJson(400, { ok: false, error: "Invalid convId" });
          return;
        }
        const filePath = resolveJohnBookPath(brainDir, rawConvId);
        if (!filePath) {
          sendJson(400, { ok: false, error: "Invalid convId" });
          return;
        }
        if (!fs.existsSync(filePath)) {
          sendJson(200, { ok: true, convId: rawConvId, exists: false, data: null });
          return;
        }
        const parsed = readJsonSafe(filePath, null);
        if (!parsed || typeof parsed !== "object") {
          sendJson(200, { ok: true, convId: rawConvId, exists: false, data: null });
          return;
        }
        sendJson(200, { ok: true, convId: rawConvId, exists: true, data: normalizeJohnBookData(parsed) });
        return;
      }

      const latest = findLatestJohnBookConvId(brainDir);
      if (!latest) {
        sendJson(200, { ok: true, convId: null, exists: false, data: null });
        return;
      }
      const parsed = readJsonSafe(latest.filePath, null);
      if (!parsed || typeof parsed !== "object") {
        sendJson(200, { ok: true, convId: latest.convId, exists: false, data: null });
        return;
      }
      sendJson(200, { ok: true, convId: latest.convId, exists: true, data: normalizeJohnBookData(parsed) });
      return;
    }

    if (req.method === "POST") {
      let body = {};
      if (reqBody && reqBody.length > 0) {
        try {
          body = JSON.parse(reqBody.toString("utf8"));
        } catch {
          sendJson(400, { ok: false, error: "Invalid JSON body" });
          return;
        }
      }
      if (!body || typeof body !== "object" || Array.isArray(body)) {
        sendJson(400, { ok: false, error: "Expected JSON object body" });
        return;
      }

      const rawConvId =
        body.convId !== undefined && body.convId !== null
          ? String(body.convId)
          : urlObj.searchParams.get("convId");
      let convId = "";
      if (rawConvId !== null && rawConvId !== "") {
        if (!isValidJohnBookConvId(rawConvId)) {
          sendJson(400, { ok: false, error: "Invalid convId" });
          return;
        }
        convId = rawConvId;
      } else {
        const latest = findLatestJohnBookConvId(brainDir);
        if (!latest) {
          sendJson(400, { ok: false, error: "Missing convId" });
          return;
        }
        convId = latest.convId;
      }

      const filePath = resolveJohnBookPath(brainDir, convId);
      if (!filePath) {
        sendJson(400, { ok: false, error: "Invalid convId" });
        return;
      }

      const existing = fs.existsSync(filePath) ? readJsonSafe(filePath, null) : null;
      const data = normalizeJohnBookData(existing);
      const nowIso = new Date().toISOString();
      const action = typeof body.action === "string" ? body.action.trim().toLowerCase() : "";

      if (action === "crown") {
        const entryId = typeof body.entryId === "string" ? body.entryId.trim() : "";
        if (!entryId) {
          sendJson(400, { ok: false, error: "Missing entryId" });
          return;
        }
        const targetEntry = data.entries.find((e) => e && String(e.id) === entryId);
        if (!targetEntry) {
          sendJson(404, { ok: false, error: "Entry not found" });
          return;
        }
        targetEntry.kind = "john-of-all-johns";
        if (typeof body.title === "string" && body.title.trim()) {
          targetEntry.title = body.title.trim();
        }
      } else if (action === "pass") {
        const rawTo = typeof body.to === "string" ? body.to.trim() : "";
        if (!rawTo) {
          sendJson(400, { ok: false, error: "Target seat 'to' is required" });
          return;
        }
        const prevHolder = typeof data.activeHolder === "string" ? data.activeHolder.trim() : "";
        const prevLower = prevHolder.toLowerCase();
        const targetLower = rawTo.toLowerCase();
        const prevIdx = prevLower
          ? data.seats.findIndex((s) => s && typeof s.name === "string" && s.name.trim().toLowerCase() === prevLower)
          : -1;
        const nextIdx = data.seats.findIndex(
          (s) => s && typeof s.name === "string" && s.name.trim().toLowerCase() === targetLower
        );
        const targetName = nextIdx >= 0 ? String(data.seats[nextIdx].name).trim() : rawTo;
        const wrappedPastLast =
          data.seats.length > 1 && prevIdx === data.seats.length - 1 && nextIdx >= 0 && nextIdx < prevIdx;
        if (body.nextRound === true || wrappedPastLast) {
          data.round = (typeof data.round === "number" && Number.isFinite(data.round) ? Math.floor(data.round) : 1) + 1;
        }
        data.activeHolder = targetName;

        const passText = typeof body.text === "string" ? body.text.trim() : "";
        if (passText) {
          const rawKind =
            typeof body.kind === "string" && body.kind.trim() ? body.kind.trim().toLowerCase() : "note";
          if (rawKind !== "note" && rawKind !== "dispatch") {
            sendJson(400, { ok: false, error: "Pass entry kind must be 'note' or 'dispatch'" });
            return;
          }
          const passEntry = {
            id: `jb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`,
            round: data.round,
            seat: typeof body.seat === "string" && body.seat.trim() ? body.seat.trim() : prevHolder || targetName,
            text: passText,
            kind: rawKind,
            timestamp: nowIso,
          };
          if (typeof body.title === "string" && body.title.trim()) {
            passEntry.title = body.title.trim();
          }
          data.entries.push(passEntry);
        }
      } else if (action === "nextround") {
        data.round = (typeof data.round === "number" && Number.isFinite(data.round) ? Math.floor(data.round) : 1) + 1;
      } else if (action === "addseat") {
        const seatName = typeof body.name === "string" ? body.name.trim() : "";
        if (!seatName) {
          sendJson(400, { ok: false, error: "Seat name is required" });
          return;
        }
        const seatRole = typeof body.role === "string" ? body.role.trim() : "";
        const hasIcon = typeof body.icon === "string" && body.icon.trim().length > 0;
        const seatIcon = hasIcon ? body.icon.trim() : seatName.charAt(0).toUpperCase();
        if (data.seats.length === 0 && (!existing || data.entries.length === 0)) {
          data.seats = JOHN_BOOK_DEFAULT_SEATS.map((s) => ({ ...s }));
          if (!data.activeHolder) {
            data.activeHolder = data.seats[0].name;
          }
        }
        const seatNameLower = seatName.toLowerCase();
        const existingSeat = data.seats.find(
          (s) => s && typeof s.name === "string" && s.name.trim().toLowerCase() === seatNameLower
        );
        if (existingSeat) {
          if (seatRole) existingSeat.role = seatRole;
          if (hasIcon) existingSeat.icon = seatIcon;
        } else {
          data.seats.push({ name: seatName, role: seatRole, icon: seatIcon });
        }
      } else if (action === "removeseat") {
        const seatName = typeof body.name === "string" ? body.name.trim() : "";
        if (!seatName) {
          sendJson(400, { ok: false, error: "Seat name is required" });
          return;
        }
        const seatNameLower = seatName.toLowerCase();
        data.seats = data.seats.filter(
          (s) => !(s && typeof s.name === "string" && s.name.trim().toLowerCase() === seatNameLower)
        );
        if (typeof data.activeHolder === "string" && data.activeHolder.trim().toLowerCase() === seatNameLower) {
          data.activeHolder = data.seats.length > 0 && data.seats[0]?.name ? String(data.seats[0].name) : "";
        }
      } else if (action === "settargetbar") {
        const src =
          body.targetBar && typeof body.targetBar === "object" && !Array.isArray(body.targetBar)
            ? { ...body.targetBar, ...body }
            : body;
        const nextBar = { ...data.targetBar };
        if (typeof src.label === "string") nextBar.label = src.label;
        if (src.current !== undefined && src.current !== null) nextBar.current = String(src.current);
        if (src.target !== undefined && src.target !== null) nextBar.target = String(src.target);
        if (src.status !== undefined && src.status !== null) {
          const st = typeof src.status === "string" ? src.status.trim().toLowerCase() : "";
          if (!JOHN_BOOK_STATUS_VALUES.has(st)) {
            sendJson(400, { ok: false, error: "Invalid targetBar status" });
            return;
          }
          nextBar.status = st;
        }
        data.targetBar = nextBar;
      } else {
        const nestedEntry =
          body.entry && typeof body.entry === "object" && !Array.isArray(body.entry) ? body.entry : null;
        const hasFlatEntry = !nestedEntry && typeof body.text === "string" && body.text.trim().length > 0;
        const entryInput = nestedEntry || (hasFlatEntry ? body : null);

        if (typeof body.bookTitle === "string") {
          data.title = body.bookTitle.trim() || data.title;
        } else if (typeof body.title === "string" && !hasFlatEntry) {
          data.title = body.title.trim() || data.title;
        }
        if (typeof body.topic === "string") {
          data.topic = body.topic;
        }
        if (typeof body.activeHolder === "string") {
          data.activeHolder = body.activeHolder;
        }
        if (typeof body.round === "number" && Number.isFinite(body.round) && body.round >= 0) {
          data.round = Math.floor(body.round);
        }
        if (body.targetBar && typeof body.targetBar === "object" && !Array.isArray(body.targetBar)) {
          const tb = body.targetBar;
          const nextBar = { ...data.targetBar };
          if (typeof tb.label === "string") nextBar.label = tb.label;
          if (tb.current !== undefined && tb.current !== null) nextBar.current = String(tb.current);
          if (tb.target !== undefined && tb.target !== null) nextBar.target = String(tb.target);
          if (typeof tb.status === "string") {
            const st = tb.status.trim().toLowerCase();
            if (!JOHN_BOOK_STATUS_VALUES.has(st)) {
              sendJson(400, { ok: false, error: "Invalid targetBar status" });
              return;
            }
            nextBar.status = st;
          }
          data.targetBar = nextBar;
        }
        if (Array.isArray(body.seats)) {
          data.seats = body.seats;
        }
        if (Array.isArray(body.dispatchedBuilders)) {
          data.dispatchedBuilders = body.dispatchedBuilders;
        }
        if (
          body.dispatchedBuilder &&
          typeof body.dispatchedBuilder === "object" &&
          !Array.isArray(body.dispatchedBuilder)
        ) {
          data.dispatchedBuilders.push({
            name: String(body.dispatchedBuilder.name || "builder"),
            johnTitle: String(body.dispatchedBuilder.johnTitle || ""),
            status: String(body.dispatchedBuilder.status || "working"),
            model: String(body.dispatchedBuilder.model || ""),
            timestamp:
              typeof body.dispatchedBuilder.timestamp === "string" && body.dispatchedBuilder.timestamp
                ? body.dispatchedBuilder.timestamp
                : nowIso,
          });
        }

        if (entryInput) {
          const text = typeof entryInput.text === "string" ? entryInput.text.trim() : "";
          if (!text) {
            sendJson(400, { ok: false, error: "Entry text is required" });
            return;
          }
          const rawKind = typeof entryInput.kind === "string" && entryInput.kind.trim()
            ? entryInput.kind.trim().toLowerCase()
            : "note";
          if (!JOHN_BOOK_ENTRY_KINDS.has(rawKind)) {
            sendJson(400, { ok: false, error: "Invalid entry kind" });
            return;
          }
          const entryTitle =
            typeof entryInput.entryTitle === "string" && entryInput.entryTitle.trim()
              ? entryInput.entryTitle.trim()
              : typeof entryInput.title === "string" && entryInput.title.trim()
                ? entryInput.title.trim()
                : "";
          const entryId =
            typeof entryInput.id === "string" && entryInput.id.trim()
              ? entryInput.id.trim()
              : `jb-${Date.now().toString(36)}-${crypto.randomBytes(3).toString("hex")}`;
          const entryRound =
            typeof entryInput.round === "number" && Number.isFinite(entryInput.round) && entryInput.round >= 0
              ? Math.floor(entryInput.round)
              : data.round;
          const entrySeat =
            typeof entryInput.seat === "string" && entryInput.seat.trim()
              ? entryInput.seat.trim()
              : data.activeHolder || "user";
          const newEntry = {
            id: entryId,
            round: entryRound,
            seat: entrySeat,
            text,
            kind: rawKind,
            timestamp:
              typeof entryInput.timestamp === "string" && entryInput.timestamp
                ? entryInput.timestamp
                : nowIso,
          };
          if (entryTitle) newEntry.title = entryTitle;
          data.entries.push(newEntry);
        } else if (action === "append") {
          sendJson(400, { ok: false, error: "Entry text is required" });
          return;
        }
      }

      data.updatedAt = nowIso;
      try {
        writeJsonAtomic(filePath, data, 0o600);
      } catch (err) {
        sendJson(500, { ok: false, error: err?.message || "Failed to write john-book.json" });
        return;
      }
      sendJson(200, { ok: true, convId, exists: true, data });
      return;
    }

    sendJson(405, { ok: false, error: "Method not allowed" });
  }

  async handleSystemPromptsApiRequest(_earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const storePath = getSystemPromptsStorePath(this.systemPromptsPath);

    if (req.method === "GET") {
      const store = loadSystemPromptsStore(storePath);
      const synced = syncBuiltinDefaultsIntoStore(store);
      if (synced) {
        try {
          saveSystemPromptsStore(store, storePath);
        } catch {}
      }
      sendJson(200, { ok: true, providers: buildSystemPromptsSnapshot(store) });
      return;
    }

    if (req.method === "POST") {
      let body = null;
      try {
        body = reqBody && reqBody.length > 0 ? JSON.parse(reqBody.toString("utf8")) : {};
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const store = loadSystemPromptsStore(storePath);
      syncBuiltinDefaultsIntoStore(store);
      const result = mutateSystemPromptsStore(store, body);
      if (!result.ok) {
        sendJson(result.status || 400, { ok: false, error: result.error || "Invalid request" });
        return;
      }
      try {
        saveSystemPromptsStore(store, storePath);
      } catch (err) {
        sendJson(500, { ok: false, error: err?.message || "Failed to write system-prompts.json" });
        return;
      }
      sendJson(200, { ok: true, providers: buildSystemPromptsSnapshot(store) });
      return;
    }

    sendJson(405, { ok: false, error: "Method not allowed" });
  }

  getFallbackConfig() {
    const cfg = this.getAgenticConfig();
    const fb = modelFallback.normalizeFallbackConfig(cfg?.fallback);
    // Automatic cross-model switching (e.g. silently rewriting Gemini to Claude Sonnet) is disabled;
    // users always stay on their selected model.
    return { ...fb, enabled: false };
  }

  isSubagentQuotaFallbackEnabled() {
    // Subagent/orchestrator quota auto-switching across models is disabled; 429s rotate accounts
    // for the same model instead of silently changing the user's selected model.
    return false;
  }

  getFallbackArtifactsDir() {
    return path.join(getAgenticConfigDir(), "fallback-attempts");
  }

  recordFallbackHistory(entry) {
    if (!Array.isArray(this.fallbackHistory)) this.fallbackHistory = [];
    this.fallbackHistory.unshift(entry);
    if (this.fallbackHistory.length > 50) {
      this.fallbackHistory.length = 50;
    }
  }

  async collectAvailableFallbackCandidates(pSettings = null) {
    const settings = pSettings || this.getPersonaSettings("");
    const providerCandidates = {
      minimax: [],
      claude: [],
      aistudio: [],
      geminiweb: [],
      freebuff: [],
      opencode: [],
      chatgpt: [],
      native: [],
    };
    const availableBackends = new Set();

    // Inspect live MiniMax accounts / legacy key
    try {
      const loginMgr = this.getMinimaxLoginManager();
      const mmAccounts = await loginMgr.getCandidateAccounts(settings.region);
      if (mmAccounts.length > 0 || settings.apiKey) {
        availableBackends.add("minimax");
        providerCandidates.minimax.push({
          provider: "minimax",
          backend: "minimax",
          modelId: "MiniMax-M3.1-Flash",
          personaId: "raw",
          variantId: "raw@minimax:MiniMax-M3.1-Flash",
          label: "MiniMax-M3.1-Flash",
        });
      }
    } catch {}

    // Inspect live Claude provider accounts
    try {
      const claudeMgr = this.getClaudeProviderManager();
      const claudeAccounts = claudeMgr.getCandidates();
      if (claudeAccounts.length > 0) {
        availableBackends.add("claude");
        const modelId = FALLBACK_CLAUDE_MODELS[0]?.id || "claude-sonnet-5-5";
        providerCandidates.claude.push({
          provider: "claude",
          backend: "claude",
          modelId,
          personaId: "raw",
          variantId: `raw@claude:${modelId}`,
          label: modelId,
        });
      }
    } catch {}

    // Inspect live AI Studio accounts (only include models returned by the live API catalog)
    try {
      const aisMgr = this.getAiStudioProviderManager();
      const aisState = aisMgr.listAccounts();
      const aisModels = Array.isArray(aisState?.catalog) ? aisState.catalog : [];
      if (aisMgr.getCandidates().length > 0 && aisModels.length > 0) {
        availableBackends.add("aistudio");
        const firstModelId = aisModels[0].id;
        providerCandidates.aistudio.push({
          provider: "aistudio",
          backend: "aistudio",
          modelId: firstModelId,
          personaId: "raw",
          variantId: `raw@aistudio:${firstModelId}`,
          label: `AI Studio (${firstModelId})`,
        });
      }
    } catch {}

    // Inspect live Gemini Web accounts
    try {
      const gwMgr = this.getGeminiWebProviderManager();
      const gwState = gwMgr.listAccounts();
      const gwModels = Array.isArray(gwState?.catalog) ? gwState.catalog : [];
      if (gwMgr.getCandidates().length > 0 && gwModels.length > 0) {
        availableBackends.add("geminiweb");
        const firstModelId = gwModels[0].id;
        providerCandidates.geminiweb.push({
          provider: "geminiweb",
          backend: "geminiweb",
          modelId: firstModelId,
          personaId: "raw",
          variantId: `raw@geminiweb:${firstModelId}`,
          label: `Gemini Web (${firstModelId})`,
        });
      }
    } catch {}

    // Inspect live ChatGPT accounts
    try {
      const cgMgr = this.getChatGptProviderManager();
      const cgSnapshot = this.getChatGptProviderSnapshot();
      if (cgMgr.getCandidates().length > 0 && cgSnapshot.models.length > 0) {
        availableBackends.add("chatgpt");
        for (const m of cgSnapshot.models) {
          const modelId = String(m?.id || "").trim();
          if (!modelId) continue;
          providerCandidates.chatgpt.push({
            provider: "chatgpt",
            backend: "chatgpt",
            modelId,
            personaId: "raw",
            variantId: `raw@chatgpt:${modelId}`,
            label: `ChatGPT (${m.label || modelId})`,
          });
        }
      }
    } catch {}

    // Inspect live Freebuff accounts
    try {
      const fbMgr = this.getFreebuffProviderManager();
      const fbAcct = fbMgr.getReadyAccount();
      if (fbAcct) {
        const fbEnabled = this.getFreebuffEnabledModels();
        const fbMatch =
          fbMgr.findMatchingModel(fbAcct.id, "DeepSeek-Flash", fbEnabled) ||
          (fbMgr.getActiveCatalog(fbAcct.id).models || []).find((m) => m && !m.premium && m.availability !== "unavailable") ||
          null;
        if (fbMatch) {
          const modelId = String(fbMatch.key || fbMatch.id || "").trim();
          const label = String(fbMatch.displayName || modelId).trim();
          availableBackends.add("freebuff");
          providerCandidates.freebuff.push({
            provider: "freebuff",
            backend: "freebuff",
            modelId,
            personaId: "raw",
            variantId: `raw@freebuff:${modelId}`,
            label,
          });
        }
      }
    } catch {}

    // Inspect live OpenCode accounts (or public free models when enabled)
    try {
      const ocMgr = this.getOpencodeProviderManager();
      const hasPaidOc = ocMgr.getCandidates().length > 0;
      const ocSnapshot = this.getOpencodeProviderSnapshot();
      const enabledOcModels = Array.isArray(ocSnapshot.models) ? ocSnapshot.models : [];
      if (hasPaidOc || (ocSnapshot.freeModelsEnabled && (enabledOcModels.length > 0 || ocSnapshot.freeModels.length > 0))) {
        availableBackends.add("opencode");
        const modelId =
          enabledOcModels[0]?.id ||
          (hasPaidOc
            ? FALLBACK_OPENCODE_MODELS[0]?.id || "claude-sonnet-5-5"
            : ocSnapshot.freeModels[0]?.id || "minimax-m3.1-flash-free");
        providerCandidates.opencode.push({
          provider: "opencode",
          backend: "opencode",
          modelId,
          personaId: "raw",
          variantId: `raw@opencode:${modelId}`,
          label: modelId,
        });
      }
    } catch {}

    // Inspect native Antigravity profiles
    try {
      const disc = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        disabledEmails: this.disabledEmails,
        activeProfile: this.activeProfileOverride,
      });
      const usableNative = (disc?.profiles || []).filter(
        (p) => !this.isProfileDisabled(p) && !this.isSuspendedProfile(p.name)
      );
      if (usableNative.length > 0) {
        availableBackends.add("native");
        providerCandidates.native.push({
          provider: "native",
          backend: "native",
          modelId: NEON_LOCK_DEFAULT_MODEL,
          personaId: "",
          variantId: "",
          label: NEON_LOCK_DEFAULT_MODEL,
        });
      }
    } catch {}

    // Build Kali candidates dynamically from loaded personas whose backing provider is available.
    const kaliCandidates = [];
    try {
      const pDirs = settings.personaDir
        ? [settings.personaDir, ...personaMod.getDefaultPersonaDirs()]
        : personaMod.getDefaultPersonaDirs();
      const personas = personaMod.loadPersonas(pDirs);
      const kaliPersonas = personas.filter((p) => p && isKaliPersona(p) && !p.coordinatorOnly);
      for (const kp of kaliPersonas) {
        const chosenBase =
          (settings.personaBaseModels && settings.personaBaseModels[kp.id]) ||
          kp.defaultBaseModel ||
          "";
        if (chosenBase && chosenBase.includes(":")) {
          const colonIdx = chosenBase.indexOf(":");
          const backend = chosenBase.slice(0, colonIdx).trim().toLowerCase();
          const modelId = chosenBase.slice(colonIdx + 1).trim();
          if (backend && modelId && availableBackends.has(backend)) {
            kaliCandidates.push({
              provider: "kali",
              backend,
              modelId,
              personaId: kp.id,
              variantId: `${kp.id}@${backend}:${modelId}`,
              label: `${kp.name || kp.id} (${modelId})`,
            });
          }
        } else if (availableBackends.has("native")) {
          kaliCandidates.push({
            provider: "kali",
            backend: "native",
            modelId: NEON_LOCK_DEFAULT_MODEL,
            personaId: kp.id,
            variantId: `${kp.id}@native`,
            label: `${kp.name || kp.id} (native)`,
          });
        }
      }
    } catch {}

    return {
      kaliCandidates,
      providerCandidates,
      availableBackends: [...availableBackends],
    };
  }

  createCaptureResponse() {
    const chunks = [];
    const emitterListeners = new Map();
    return {
      statusCode: 200,
      headers: {},
      headersSent: false,
      writableEnded: false,
      destroyed: false,
      writeHead(code, hdrs = {}) {
        this.statusCode = Number(code) || 200;
        this.headers = { ...this.headers, ...(hdrs && typeof hdrs === "object" ? hdrs : {}) };
        this.headersSent = true;
      },
      setHeader(name, value) {
        this.headers[name] = value;
      },
      write(chunk) {
        if (chunk != null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
        }
        return true;
      },
      end(chunk) {
        if (chunk != null) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
        }
        this.writableEnded = true;
      },
      on(ev, fn) {
        if (!emitterListeners.has(ev)) emitterListeners.set(ev, new Set());
        emitterListeners.get(ev).add(fn);
      },
      off(ev, fn) {
        emitterListeners.get(ev)?.delete(fn);
      },
      removeListener(ev, fn) {
        emitterListeners.get(ev)?.delete(fn);
      },
      getBuffer() {
        return chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
      },
      getText() {
        return this.getBuffer().toString("utf8");
      },
    };
  }

  async drainAttemptRemainder(attempt, captureMaxBytes) {
    const initBuf = Buffer.isBuffer(attempt?.initialRawBuffer) ? attempt.initialRawBuffer : Buffer.alloc(0);
    const encoding = String(attempt?.headers?.["content-encoding"] || "").toLowerCase();
    if (!attempt?.stream) {
      return {
        rawBuf: initBuf,
        decodedText: attempt?.initialDecodedText || decodeMaybeGzip(initBuf, encoding),
      };
    }
    const maxBytes = Math.max(captureMaxBytes || modelFallback.DEFAULT_CAPTURE_MAX_BYTES, initBuf.length);
    const chunks = initBuf.length > 0 ? [initBuf] : [];
    let totalBytes = initBuf.length;
    await new Promise((resolve) => {
      let done = false;
      const stream = attempt.stream;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        stream.removeListener("data", onData);
        stream.removeListener("end", finish);
        stream.removeListener("error", finish);
        stream.removeListener("close", finish);
        try {
          attempt.abort?.();
        } catch {}
        resolve();
      };
      // Bound drain time so a stalled refused stream cannot delay replacement fan-out.
      const timer = setTimeout(finish, 1500);
      const onData = (chunk) => {
        chunks.push(chunk);
        totalBytes += chunk.length;
        if (totalBytes >= maxBytes) {
          finish();
        }
      };
      stream.on("data", onData);
      stream.on("end", finish);
      stream.on("error", finish);
      stream.on("close", finish);
      try {
        stream.resume();
      } catch {}
    });
    const combined = chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
    return {
      rawBuf: combined,
      decodedText: decodeMaybeGzip(combined, encoding),
    };
  }

  async dispatchFallbackCandidate(candidate, payloadObj, ctx = {}) {
    const { req, upstreamBase, conversationId, pSettings, requestRole } = ctx;
    const captureRes = this.createCaptureResponse();
    const reqBuf = Buffer.from(JSON.stringify(payloadObj || {}), "utf8");
    const backend = String(candidate.backend || candidate.provider || "native").toLowerCase();

    let persona = null;
    if (candidate.personaId && candidate.personaId !== "raw") {
      try {
        const pDirs = pSettings?.personaDir
          ? [pSettings.personaDir, ...personaMod.getDefaultPersonaDirs()]
          : personaMod.getDefaultPersonaDirs();
        const personas = personaMod.loadPersonas(pDirs);
        persona = personaMod.resolvePersona(personas, candidate.personaId);
        if (persona && typeof persona.system === "string" && isKaliPersona(persona)) {
          const kaliSystem = applySystemPromptOverrides("kali", persona.system, {
            storePath: this.systemPromptsPath,
          });
          if (kaliSystem !== persona.system) {
            persona = { ...persona, system: kaliSystem };
          }
          if (typeof personaMod.resolveEffectiveKaliPersona === "function") {
            persona = personaMod.resolveEffectiveKaliPersona(persona, payloadObj, {
              explicitPersonaVariant: false,
            });
          }
        }
      } catch {}
    }

    if (backend === "minimax") {
      const loginMgr = this.getMinimaxLoginManager();
      const mmAccounts = await loginMgr.getCandidateAccounts(pSettings?.region || "en");
      if (mmAccounts.length === 0 && pSettings?.apiKey) {
        mmAccounts.push({
          id: "__legacy_key__",
          authMode: "api-key",
          apiKey: pSettings.apiKey,
          region: pSettings.region,
          apiBaseUrl: pSettings.apiBaseUrl,
        });
      }
      if (mmAccounts.length === 0) {
        return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No MiniMax account configured" }) };
      }
      let lastRes = null;
      for (let i = 0; i < mmAccounts.length; i += 1) {
        const acct = mmAccounts[i];
        const isLast = i === mmAccounts.length - 1;
        const attemptCapture = this.createCaptureResponse();
        let mmRes = null;
        try {
          mmRes = await personaMod.handleMinimaxProxyRequest({
            reqUrl: req?.url || "/v1internal:generateContent",
            reqBody: reqBuf,
            reqObj: payloadObj,
            persona,
            modelId: candidate.modelId,
            authMode: acct.authMode,
            accessToken: acct.accessToken || "",
            apiKey: acct.apiKey || "",
            region: acct.region || pSettings?.region || "en",
            apiBaseUrl: acct.apiBaseUrl || pSettings?.apiBaseUrl || "",
            req,
            res: attemptCapture,
            thinkingLevel: pSettings?.thinkingLevel || "",
            useMinimaxCodePrompt: pSettings?.useMinimaxCodePrompt !== false,
            useMinimaxCodeToolDefs: pSettings?.useMinimaxCodeToolDefs !== false,
            conversationId: conversationId || "",
            accountId: acct.id || "",
            role: requestRole || "direct",
            skipWriteOnStatus: MINIMAX_SKIP_WRITE_STATUSES,
            attempt: i + 1,
            onDebugError: this.makeDebugErrorEmitter({
              conversationId: conversationId || "",
              provider: candidate.provider || "minimax",
              backend: "minimax",
              model: candidate.modelId || "",
              account: acct.id || "",
            }),
          });
        } catch (err) {
          mmRes = {
            statusCode: 502,
            retryable: true,
            networkError: true,
            errorCode: err?.code ? String(err.code) : "NETWORK_ERROR",
            detail: String(err?.message || err),
          };
        }
        const rawBuf = attemptCapture.getBuffer();
        lastRes = {
          statusCode: attemptCapture.statusCode || Number(mmRes?.statusCode) || 502,
          headers: attemptCapture.headers || {},
          rawBody: rawBuf.length > 0 ? attemptCapture.getText() : JSON.stringify({ error: mmRes?.detail || `MiniMax HTTP ${mmRes?.statusCode || 502}` }),
          rawBuffer: rawBuf,
        };
        if (attemptCapture.statusCode === 200 || (!mmRes?.retryable && !isTransientMinimaxResult(mmRes))) {
          return lastRes;
        }
        if ((mmRes?.statusCode === 429 || mmRes?.statusCode === 401 || mmRes?.statusCode === 402) && acct.id && acct.id !== "__legacy_key__") {
          try {
            loginMgr.markAccountCooldown(acct.id, mmRes.retryAfterMs, {
              reason: mmRes.statusCode === 401 ? "auth_expired" : mmRes.errorKind || "",
              errorCode: mmRes.errorCode || "",
            });
          } catch {}
        }
        if (!isLast && isTransientMinimaxResult(mmRes)) {
          await new Promise((r) => setTimeout(r, 200));
        }
      }
      return lastRes || { statusCode: 502, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "MiniMax fallback failed" }) };
    }

    if (backend === "claude") {
      const claudeMgr = this.getClaudeProviderManager();
      const claudeAccounts = claudeMgr.getCandidates();
      if (claudeAccounts.length === 0) {
        return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No Claude account configured" }) };
      }
      const acct = claudeAccounts[0];
      await personaMod.handleClaudeProxyRequest({
        reqUrl: req?.url || "/v1internal:generateContent",
        reqBody: reqBuf,
        reqObj: payloadObj,
        persona,
        modelId: candidate.modelId,
        authMode: acct.authMode,
        accessToken: acct.accessToken || "",
        apiKey: acct.apiKey || "",
        thinkingLevel: pSettings?.thinkingLevel || "",
        conversationId: conversationId || "",
        req,
        res: captureRes,
        skipWriteOnStatus: [],
        onDebugError: this.makeDebugErrorEmitter({
          conversationId: conversationId || "",
          provider: candidate.provider || "claude",
          backend: "claude",
          model: candidate.modelId || "",
          account: acct.id || "",
        }),
      });
      return {
        statusCode: captureRes.statusCode,
        headers: captureRes.headers,
        rawBody: captureRes.getText(),
        rawBuffer: captureRes.getBuffer(),
      };
    }

    if (backend === "aistudio") {
      const aisMgr = this.getAiStudioProviderManager();
      const aisAccounts = aisMgr.getCandidates();
      if (aisAccounts.length === 0) {
        return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No AI Studio account configured" }) };
      }
      const acct = aisAccounts[0];
      const aisFallbackTap = wrapResWithAiStudioUsageTap(captureRes, (usageMeta) => {
        this.recordAiStudioUsage({
          accountId: acct.id || "",
          model: candidate.modelId || "",
          personaId: persona?.id || "raw",
          role: "fallback",
          usage: usageMeta,
        });
      });
      const aisFallbackResult = await personaMod.handleAiStudioProxyRequest({
        reqUrl: req?.url || "/v1internal:generateContent",
        reqBody: reqBuf,
        reqObj: payloadObj,
        persona,
        modelId: candidate.modelId,
        authMode: acct.authMode || "browser-session",
        accessToken: acct.accessToken || "",
        apiKey: acct.apiKey || "",
        cookies: acct.cookies || null,
        webApiKey: acct.webApiKey || "",
        authUser: acct.authUser || "0",
        aiStudioUpstream: process.env.AGY_UPSTREAM_AISTUDIO || personaMod.AISTUDIO_MAKERSUITE_UPSTREAM,
        cdpBaseUrl: process.env.AGY_AISTUDIO_CDP_URL || personaMod.DEFAULT_AISTUDIO_CDP_URL || "http://127.0.0.1:9222",
        thinkingLevel: pSettings?.thinkingLevel || "",
        req,
        res: aisFallbackTap,
        skipWriteOnStatus: [],
        onDebugError: this.makeDebugErrorEmitter({
          conversationId: conversationId || "",
          provider: candidate.provider || "aistudio",
          backend: "aistudio",
          model: candidate.modelId || "",
          account: acct.id || "",
        }),
      });
      if (aisFallbackResult?.usage && !aisFallbackTap._aisUsageRecorded) {
        this.recordAiStudioUsage({
          accountId: acct.id || "",
          model: aisFallbackResult?.modelVersion || candidate.modelId || "",
          personaId: persona?.id || "raw",
          role: "fallback",
          usage: aisFallbackResult.usage,
        });
      }
      return {
        statusCode: captureRes.statusCode,
        headers: captureRes.headers,
        rawBody: captureRes.getText(),
        rawBuffer: captureRes.getBuffer(),
      };
    }

    if (backend === "geminiweb") {
      const gwMgr = this.getGeminiWebProviderManager();
      const gwAccounts = gwMgr.getCandidates();
      if (gwAccounts.length === 0) {
        return {
          statusCode: 503,
          headers: { "content-type": "application/json" },
          rawBody: JSON.stringify({ error: "No Gemini Web account configured" }),
        };
      }
      const acct = gwAccounts[0];
      await personaMod.handleGeminiWebProxyRequest({
        reqUrl: req?.url || "/v1internal:generateContent",
        reqBody: reqBuf,
        reqObj: payloadObj,
        persona,
        modelId: candidate.modelId,
        cookies: acct.cookies || null,
        cdpBaseUrl:
          process.env.AGY_GEMINIWEB_CDP_URL ||
          process.env.AGY_AISTUDIO_CDP_URL ||
          personaMod.DEFAULT_GEMINI_WEB_CDP_URL ||
          "http://127.0.0.1:9222",
        req,
        res: captureRes,
        skipWriteOnStatus: [],
        onDebugError: this.makeDebugErrorEmitter({
          conversationId: conversationId || "",
          provider: candidate.provider || "geminiweb",
          backend: "geminiweb",
          model: candidate.modelId || "",
          account: acct.id || "",
        }),
      });
      return {
        statusCode: captureRes.statusCode,
        headers: captureRes.headers,
        rawBody: captureRes.getText(),
        rawBuffer: captureRes.getBuffer(),
      };
    }

    if (backend === "chatgpt") {
      const cgMgr = this.getChatGptProviderManager();
      const cgAccounts = cgMgr.getCandidates();
      if (cgAccounts.length === 0) {
        return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No ChatGPT account configured" }) };
      }
      const acct = cgAccounts[0];
      await chatgptCos.handleChatGptProxyRequest({
        reqUrl: req?.url || "/v1internal:generateContent",
        reqObj: payloadObj,
        modelId: candidate.modelId,
        account: acct,
        conversationId: conversationId || "",
        thinkingLevel: pSettings?.thinkingLevel || "",
        personaId: persona?.id || "raw",
        role: requestRole || "direct",
        clientReq: req,
        res: captureRes,
        usageLogPath: path.join(getAgenticConfigDir(), "minimax-usage.jsonl"),
        skipWriteOnStatus: [],
        onDebugError: this.makeDebugErrorEmitter({
          conversationId: conversationId || "",
          provider: candidate.provider || "chatgpt",
          backend: "chatgpt",
          model: candidate.modelId || "",
          account: acct.id || "",
        }),
      });
      return {
        statusCode: captureRes.statusCode,
        headers: captureRes.headers,
        rawBody: captureRes.getText(),
        rawBuffer: captureRes.getBuffer(),
      };
    }

    if (backend === "freebuff") {
      const fbMgr = this.getFreebuffProviderManager();
      const fbAcct = fbMgr.getReadyAccount() || fbMgr.getRawAccount();
      if (!fbAcct) {
        return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No Freebuff account configured" }) };
      }
      if (fbMgr.getActiveCatalog(fbAcct.id)?.source === "fallback") {
        await fbMgr.refreshCatalog(fbAcct.id).catch(() => {});
      }
      await personaMod.handleFreebuffProxyRequest({
        reqUrl: req?.url || "/v1internal:generateContent",
        reqBody: reqBuf,
        reqObj: payloadObj,
        persona,
        modelId: candidate.modelId,
        freebuffMgr: fbMgr,
        accountId: fbAcct.id,
        thinkingLevel: pSettings?.thinkingLevel || "",
        conversationId: conversationId || "",
        req,
        res: captureRes,
        skipWriteOnStatus: [],
        onDebugError: this.makeDebugErrorEmitter({
          conversationId: conversationId || "",
          provider: candidate.provider || "freebuff",
          backend: "freebuff",
          model: candidate.modelId || "",
          account: fbAcct.id || "",
        }),
      });
      return {
        statusCode: captureRes.statusCode,
        headers: captureRes.headers,
        rawBody: captureRes.getText(),
        rawBuffer: captureRes.getBuffer(),
      };
    }

    if (backend === "opencode") {
      const ocMgr = this.getOpencodeProviderManager();
      const entry = ocMgr.getCatalogEntry(candidate.modelId);
      const freeEnabled = this.getOpencodeFreeModelsEnabled();
      const freeAllowed =
        freeEnabled ||
        this.getOpencodeEnabledModels().includes(String(candidate.modelId || "").trim().toLowerCase());
      const ocAccounts = ocMgr.getCandidates();
      const acct =
        ocAccounts[0] ||
        (entry?.isFree && freeAllowed
          ? { id: "__opencode_public__", apiKey: "public", source: "public" }
          : null);
      if (!acct) {
        return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No OpenCode account configured" }) };
      }
      await personaMod.handleOpencodeProxyRequest({
        reqUrl: req?.url || "/v1internal:generateContent",
        reqBody: reqBuf,
        reqObj: payloadObj,
        persona,
        modelId: candidate.modelId,
        catalogEntry: entry,
        apiKey: acct.apiKey || "public",
        thinkingLevel: pSettings?.thinkingLevel || "",
        conversationId: conversationId || "",
        req,
        res: captureRes,
        skipWriteOnStatus: [],
        onDebugError: this.makeDebugErrorEmitter({
          conversationId: conversationId || "",
          provider: candidate.provider || "opencode",
          backend: "opencode",
          model: candidate.modelId || "",
          account: acct.id || "",
        }),
      });
      return {
        statusCode: captureRes.statusCode,
        headers: captureRes.headers,
        rawBody: captureRes.getText(),
        rawBuffer: captureRes.getBuffer(),
      };
    }

    // Native Gemini / Cloud Code candidate
    const clonedNative = JSON.parse(JSON.stringify(payloadObj || {}));
    if (typeof clonedNative.model === "string") clonedNative.model = candidate.modelId;
    if (clonedNative.request && typeof clonedNative.request === "object" && typeof clonedNative.request.model === "string") {
      clonedNative.request.model = candidate.modelId;
    }
    let nativeBuf = Buffer.from(JSON.stringify(clonedNative), "utf8");
    if (persona) {
      nativeBuf = personaMod.applyPersonaToGeminiBody(nativeBuf, persona);
      if (persona.system) {
        const dedupedNative = systemPromptPreamble.dedupePreambleInGeminiBody(nativeBuf, persona.system);
        if (dedupedNative.changed) nativeBuf = dedupedNative.body;
      }
    }
    const disc = discoverProfiles({
      disabledProfiles: this.disabledProfiles,
      disabledEmails: this.disabledEmails,
      activeProfile: this.activeProfileOverride,
    });
    const usable = (disc?.profiles || []).filter((p) => !this.isProfileDisabled(p) && !this.isSuspendedProfile(p.name));
    if (usable.length === 0) {
      return { statusCode: 503, headers: { "content-type": "application/json" }, rawBody: JSON.stringify({ error: "No native Antigravity profile available" }) };
    }
    const chosen = usable[0];
    let accessToken;
    try {
      ({ accessToken } = await this.getFreshAccessToken(chosen.name, false));
    } catch (err) {
      return {
        statusCode: 503,
        headers: { "content-type": "application/json" },
        rawBody: JSON.stringify({ error: `Native token refresh failed: ${err?.message || err}` }),
      };
    }
    const attempt = await this.forwardOnce(upstreamBase, req, nativeBuf, accessToken, {
      authMethod: chosen.authMethod,
      inspectRefusal: true,
    });
    if (attempt.networkError) {
      return { networkError: attempt.networkError };
    }
    const drained = await this.drainAttemptRemainder(attempt, this.getFallbackConfig().captureMaxBytes);
    return {
      statusCode: attempt.statusCode,
      headers: attempt.headers,
      rawBody: drained.decodedText,
      rawBuffer: drained.rawBuf,
    };
  }

  commitFallbackOutcome(res, outcome, conversationId = "", requestRole = "direct") {
    if (!res || res.destroyed || res.writableEnded) return;
    const resp = outcome?.response || {};
    const statusCode = Number(resp.statusCode || (outcome?.ok ? 200 : 502));
    const baseHeaders = sanitizeResponseHeaders(resp.headers || { "content-type": "application/json" });
    const fbHeaders = modelFallback.buildFallbackResponseHeaders(outcome);
    const mergedHeaders = { ...baseHeaders, ...fbHeaders };
    const contentType = String(mergedHeaders["content-type"] || mergedHeaders["Content-Type"] || "").toLowerCase();

    let bodyOut;
    if (contentType.includes("application/json") && typeof resp.rawBody === "string") {
      const withMeta = modelFallback.attachFallbackMetadataToEnvelope(resp.rawBody, outcome);
      const clampedMeta =
        statusCode >= 200 && statusCode < 300 && hasFanoutToolText(withMeta)
          ? clampSwarmFanoutInGeminiText(withMeta, { maxFanout: this.getSwarmMaxFanout() })
          : withMeta;
      bodyOut = Buffer.from(clampedMeta, "utf8");
      delete mergedHeaders["content-length"];
      delete mergedHeaders["Content-Length"];
      mergedHeaders["Content-Length"] = String(bodyOut.length);
    } else if (Buffer.isBuffer(resp.rawBuffer)) {
      const ce = String(mergedHeaders["content-encoding"] || mergedHeaders["Content-Encoding"] || "").trim().toLowerCase();
      if (statusCode >= 200 && statusCode < 300 && (!ce || ce === "identity") && hasFanoutToolText(resp.rawBuffer)) {
        const rawStr = resp.rawBuffer.toString("utf8");
        const clampedStr = clampSwarmFanoutInGeminiText(rawStr, { maxFanout: this.getSwarmMaxFanout() });
        if (clampedStr !== rawStr) {
          bodyOut = Buffer.from(clampedStr, "utf8");
          delete mergedHeaders["content-length"];
          delete mergedHeaders["Content-Length"];
          mergedHeaders["Content-Length"] = String(bodyOut.length);
        } else {
          bodyOut = resp.rawBuffer;
        }
      } else {
        bodyOut = resp.rawBuffer;
      }
    } else {
      const rawStr = String(resp.rawBody || "");
      const clampedStr =
        statusCode >= 200 && statusCode < 300 && hasFanoutToolText(rawStr)
          ? clampSwarmFanoutInGeminiText(rawStr, { maxFanout: this.getSwarmMaxFanout() })
          : rawStr;
      bodyOut = Buffer.from(clampedStr, "utf8");
      if (clampedStr !== rawStr) {
        delete mergedHeaders["content-length"];
        delete mergedHeaders["Content-Length"];
        mergedHeaders["Content-Length"] = String(bodyOut.length);
      }
    }

    this.recordLastRoute(conversationId, {
      model: outcome.modelUsed || "",
      provider: outcome.providerUsed || "native",
      personaId: outcome.candidateUsed?.personaId || "",
      thinkingLevel: "",
      role: requestRole,
      fallbackUsed: Boolean(outcome.fallbackUsed),
      fallbackAttempts: Array.isArray(outcome.attempts) ? outcome.attempts.length : 0,
    });
    this.recordFallbackHistory({
      at: new Date().toISOString(),
      conversationId: String(conversationId || ""),
      ok: Boolean(outcome.ok),
      refused: Boolean(outcome.refused),
      pinned: Boolean(outcome.pinned),
      fallbackUsed: Boolean(outcome.fallbackUsed),
      modelUsed: outcome.modelUsed || "",
      providerUsed: outcome.providerUsed || "",
      attempts: Array.isArray(outcome.attempts) ? outcome.attempts : [],
    });

    if (!outcome?.ok || statusCode >= 400) {
      const lastAttempt =
        Array.isArray(outcome?.attempts) && outcome.attempts.length > 0
          ? outcome.attempts[outcome.attempts.length - 1]
          : null;
      const ev = this.recordDebugError({
        conversationId: String(conversationId || ""),
        trajectoryId: String(conversationId || ""),
        provider: outcome?.providerUsed || lastAttempt?.provider || "native",
        backend: outcome?.candidateUsed?.backend || lastAttempt?.backend || outcome?.providerUsed || "native",
        model: outcome?.modelUsed || lastAttempt?.modelId || "",
        account: lastAttempt?.account || "",
        statusCode,
        code: outcome?.refused ? "REFUSAL" : `HTTP_${statusCode}`,
        error: `Fallback request failed (HTTP ${statusCode})`,
        detail: typeof resp.rawBody === "string" ? resp.rawBody.slice(0, 600) : "",
        phase: "fatal",
        attempt: Array.isArray(outcome?.attempts) ? Math.max(1, outcome.attempts.length) : 1,
        retryable: statusCode === 429 || statusCode >= 500,
      });
      if (ev?.id) mergedHeaders["X-Agy-Debug-Error-Id"] = ev.id;
    }
    res.writeHead(statusCode, mergedHeaders);
    res.end(bodyOut);
  }

  async tryRefusalFallbackForNativeAttempt({
    attempt,
    upstreamBase,
    req,
    res,
    rawReqBody,
    parsedReqObj,
    requestedModel,
    conversationId,
    requestRole,
    fallbackCfg,
  }) {
    const pSettings = this.getPersonaSettings(conversationId);
    const drained = await this.drainAttemptRemainder(attempt, fallbackCfg.captureMaxBytes);
    const firstResult = {
      statusCode: attempt.statusCode,
      headers: attempt.headers,
      rawBody: drained.decodedText,
      rawBuffer: drained.rawBuf,
    };
    const resolvedFallbackModel =
      String(requestedModel || "").trim().replace(/^models\//, "") ||
      resolveNativeRequestModel(req?.url || "", parsedReqObj);
    const requestedCandidate = {
      provider: "native",
      backend: "native",
      modelId: resolvedFallbackModel,
      personaId: "",
      variantId: "",
      label: resolvedFallbackModel,
    };
    const available = await this.collectAvailableFallbackCandidates(pSettings);
    const threadVariant =
      conversationId && pSettings.threadVariants && typeof pSettings.threadVariants[conversationId] === "object"
        ? pSettings.threadVariants[conversationId]
        : null;

    let originalObj = parsedReqObj;
    if (!originalObj && rawReqBody && rawReqBody.length > 0) {
      try {
        originalObj = JSON.parse(rawReqBody.toString("utf8"));
      } catch {
        originalObj = {};
      }
    }

    let firstUsed = false;
    const outcome = await executeFallbackChainWithDeadline({
      requested: requestedCandidate,
      available,
      originalBody: originalObj || {},
      reqHeaders: req.headers || {},
      conversationId,
      config: fallbackCfg,
      threadVariant,
      artifactDir: this.getFallbackArtifactsDir(),
      invokeCandidate: async (candidate, payloadObj, ctx) => {
        if (!firstUsed && ctx.attemptIndex === 0) {
          firstUsed = true;
          return firstResult;
        }
        try {
          return await this.dispatchFallbackCandidate(candidate, payloadObj, {
            req,
            upstreamBase,
            conversationId,
            pSettings,
            requestRole,
          });
        } catch (err) {
          return { networkError: err?.message || "fallback dispatch failed" };
        }
      },
    });

    this.commitFallbackOutcome(res, outcome, conversationId, requestRole);
    return true;
  }

  async tryFallbackForNonNativeFailure({
    req,
    res,
    upstreamBase,
    rawReqBody,
    parsedReqObj,
    requestedProvider,
    requestedBackend,
    requestedModel,
    requestedPersonaId = "",
    requestedVariantId = "",
    failureStatusCode = 502,
    failureDetail = "",
    failureHeaders = null,
    conversationId = "",
    requestRole = "direct",
    pSettings = null,
    fallbackCfg = null,
  }) {
    const cfg = fallbackCfg || this.getFallbackConfig();
    if (!cfg?.enabled) return false;
    const reqProvNorm = String(requestedProvider || requestedBackend || "").trim().toLowerCase();
    const reqBackNorm = String(requestedBackend || "").trim().toLowerCase();
    if (reqProvNorm === "kali" || reqProvNorm === "minimax" || reqBackNorm === "minimax") {
      return false;
    }
    const settings = pSettings || this.getPersonaSettings(conversationId);
    const available = await this.collectAvailableFallbackCandidates(settings);
    const threadVariant =
      conversationId && settings.threadVariants && typeof settings.threadVariants[conversationId] === "object"
        ? settings.threadVariants[conversationId]
        : null;
    const requestedCandidate = {
      provider: requestedProvider || requestedBackend || "minimax",
      backend: requestedBackend || requestedProvider || "minimax",
      modelId: requestedModel || NEON_LOCK_DEFAULT_MODEL,
      personaId: requestedPersonaId || "",
      variantId: requestedVariantId || "",
      label: requestedModel || requestedBackend || "unknown",
    };
    const reqPin = modelFallback.resolveModelPin({
      requestedModel: requestedCandidate.modelId,
      activeVariantId: requestedCandidate.variantId,
      conversationId,
      reqHeaders: req?.headers || {},
      parsedBody: parsedReqObj,
      fallbackConfig: cfg,
      threadVariant,
    });
    if (reqPin.pinned) return false;

    const firstResult = {
      statusCode: Number(failureStatusCode || 502),
      headers: failureHeaders || { "content-type": "application/json" },
      rawBody:
        typeof failureDetail === "string" && failureDetail
          ? failureDetail
          : JSON.stringify({ error: `Upstream returned HTTP ${failureStatusCode || 502}` }),
    };

    let originalObj = parsedReqObj;
    if (!originalObj && rawReqBody && rawReqBody.length > 0) {
      try {
        originalObj = JSON.parse(rawReqBody.toString("utf8"));
      } catch {
        originalObj = {};
      }
    }

    let firstUsed = false;
    const outcome = await executeFallbackChainWithDeadline({
      requested: requestedCandidate,
      available,
      originalBody: originalObj || {},
      reqHeaders: req?.headers || {},
      conversationId,
      config: cfg,
      threadVariant,
      artifactDir: this.getFallbackArtifactsDir(),
      invokeCandidate: async (candidate, payloadObj, ctx) => {
        if (!firstUsed && ctx.attemptIndex === 0) {
          firstUsed = true;
          return firstResult;
        }
        try {
          return await this.dispatchFallbackCandidate(candidate, payloadObj, {
            req,
            upstreamBase,
            conversationId,
            pSettings: settings,
            requestRole,
          });
        } catch (err) {
          return { networkError: err?.message || "fallback dispatch failed" };
        }
      },
    });

    if (!outcome.ok && outcome.attempts.length <= 1) {
      return false;
    }
    this.commitFallbackOutcome(res, outcome, conversationId, requestRole);
    return true;
  }

  recordDebugError(entry = {}) {
    if (!Array.isArray(this.debugErrors)) this.debugErrors = [];
    this.debugErrorSeq = (Number(this.debugErrorSeq) || 0) + 1;
    const rawPhase = String(entry.phase || "fatal").trim().toLowerCase();
    const phase = DEBUG_ERROR_VALID_PHASES.has(rawPhase) ? rawPhase : "fatal";
    const statusCode = Number(entry.statusCode) || 0;
    const provider = String(entry.provider || entry.backend || "native");
    const backend = String(entry.backend || entry.provider || "native");
    const conversationId = String(entry.conversationId || "");
    const event = {
      id: `err_${Date.now().toString(36)}_${this.debugErrorSeq.toString(36)}`,
      at: new Date().toISOString(),
      conversationId,
      trajectoryId: String(entry.trajectoryId || conversationId),
      provider,
      backend,
      model: String(entry.model || ""),
      account: String(entry.account || ""),
      statusCode,
      code: String(entry.code || (statusCode > 0 ? `HTTP_${statusCode}` : "ERROR")),
      error: redactDebugErrorText(entry.error || "", 400),
      detail: redactDebugErrorText(entry.detail || "", 800),
      phase,
      attempt: Math.max(1, Number(entry.attempt) || 1),
      retryable: Boolean(entry.retryable),
      diag: entry.diag !== undefined ? sanitizeDebugErrorDiag(entry.diag) : null,
    };
    this.debugErrors.push(event);
    while (this.debugErrors.length > DEBUG_ERROR_MAX_ENTRIES) {
      this.debugErrors.shift();
    }
    if (this.syncHub && typeof this.syncHub.recordDebugError === "function") {
      try {
        this.syncHub.recordDebugError(event);
      } catch {}
    }
    return event;
  }

  makeDebugErrorEmitter(base = {}) {
    return (info = {}) =>
      this.recordDebugError({
        ...base,
        ...info,
        diag: info.diag !== undefined ? info.diag : base.diag,
      });
  }

  getDebugErrors({ limit = 50, conversationId = "" } = {}) {
    const arr = Array.isArray(this.debugErrors) ? this.debugErrors : [];
    const filterConv = String(conversationId || "").trim();
    const maxLimit = Math.max(1, Math.min(DEBUG_ERROR_MAX_ENTRIES, Number(limit) || 50));
    const filtered = filterConv
      ? arr.filter((ev) => ev.conversationId === filterConv || ev.trajectoryId === filterConv)
      : arr;
    return filtered.slice(-maxLimit).reverse();
  }

  clearDebugErrors({ notifyHub = true } = {}) {
    this.debugErrors = [];
    if (notifyHub && this.syncHub && typeof this.syncHub.clearDebugErrors === "function") {
      try {
        this.syncHub.clearDebugErrors({ clearAccountManager: false });
      } catch {}
    }
  }

  async handleDebugErrorsApiRequest(_earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (req.method === "GET") {
      let limit = 50;
      let conversationId = "";
      try {
        const urlObj = new URL(req.url || "/_agy/debug-errors", "http://127.0.0.1");
        const rawLimit = urlObj.searchParams.get("limit");
        if (rawLimit !== null && rawLimit !== "") {
          const parsedLimit = Number.parseInt(rawLimit, 10);
          if (Number.isFinite(parsedLimit)) limit = parsedLimit;
        }
        conversationId = urlObj.searchParams.get("conversationId") || "";
      } catch {}
      const events = this.getDebugErrors({ limit, conversationId });
      sendJson(200, { ok: true, count: events.length, events });
      return;
    }
    if (req.method === "POST") {
      let body = null;
      try {
        body = reqBody && reqBody.length > 0 ? JSON.parse(reqBody.toString("utf8")) : {};
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      if (body && body.action === "clear") {
        this.clearDebugErrors();
        sendJson(200, { ok: true, cleared: true });
        return;
      }
      sendJson(400, { ok: false, error: "Unsupported action" });
      return;
    }
    sendJson(405, { ok: false, error: "Method not allowed" });
  }

  getVoiceAgentConfig() {
    const cfg = this.getAgenticConfig();
    return voiceAgent.normalizeVoiceAgentConfig(cfg?.voiceAgent);
  }

  getVoiceAgentBridge() {
    if (!this.voiceAgentBridge) {
      this.voiceAgentBridge = voiceAgent.createVoiceAgentBridge({
        loadConfig: () => this.getVoiceAgentConfig(),
        saveConfig: (next) => {
          this.saveAgenticConfig({ voiceAgent: voiceAgent.normalizeVoiceAgentConfig(next) });
        },
        stateDir: path.join(getStateDir(), "voice-agent"),
      });
    }
    return this.voiceAgentBridge;
  }

  loadRemoteMcpModule() {
    if (this._remoteMcpModule !== undefined) {
      return this._remoteMcpModule;
    }
    try {
      const mod = require("./remoteMcpServer.js");
      this._remoteMcpModule = mod && typeof mod.createRemoteMcpManager === "function" ? mod : null;
    } catch (err) {
      if (err && err.code !== "MODULE_NOT_FOUND") {
        try { console.error("[accountProxy] failed to load remoteMcpServer.js:", err?.message || err); } catch {}
      }
      this._remoteMcpModule = null;
    }
    return this._remoteMcpModule;
  }

  getRemoteMcpManager() {
    if (this.remoteMcpManager) {
      return this.remoteMcpManager;
    }
    const mod = this.loadRemoteMcpModule();
    if (!mod || typeof mod.createRemoteMcpManager !== "function") {
      return null;
    }
    const manifestCandidates = getDefaultStickerManifestPaths();
    const stickersManifestPath = manifestCandidates.find((p) => {
      try { return fs.statSync(p).isFile(); } catch { return false; }
    }) || manifestCandidates[0];
    const agyAgentsBinCandidates = [
      path.join(getHome(), ".local", "bin", "agy-agents"),
      path.join(__dirname, "agy-agents.mjs"),
    ];
    const agyAgentsBin = agyAgentsBinCandidates.find((p) => {
      try { return fs.existsSync(p); } catch { return false; }
    }) || agyAgentsBinCandidates[1];
    this.remoteMcpManager = mod.createRemoteMcpManager({
      configPath: path.join(getStateDir(), "remote-mcp.json"),
      stickersManifestPath,
      stickerDirs: getDefaultStickerDirs(),
      agyAgentsBin,
      defaultAllowedRoots: [path.join(getHome(), "src")],
    });
    return this.remoteMcpManager;
  }

  async handleRemoteMcpApiRequest(earlyPath, req, res, reqBody = null) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const mgr = this.getRemoteMcpManager();
    if (!mgr) {
      sendJson(503, { ok: false, error: "Remote MCP server module is not available" });
      return;
    }

    const parseBody = () => {
      if (!reqBody || reqBody.length === 0) return {};
      return JSON.parse(reqBody.toString("utf8"));
    };

    const normalizeResult = (result) => {
      if (result && typeof result === "object" && !Array.isArray(result)) {
        return typeof result.ok === "boolean" ? result : { ok: true, ...result };
      }
      return { ok: true, result };
    };

    try {
      if (earlyPath === "/_agy/remote-mcp/state" && req.method === "GET") {
        const state = await mgr.getState();
        sendJson(200, normalizeResult(state));
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/token" && req.method === "GET") {
        const token = await mgr.getFullToken();
        if (token && typeof token === "object") {
          sendJson(200, normalizeResult(token));
        } else {
          sendJson(200, { ok: true, token: String(token || "") });
        }
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/start" && req.method === "POST") {
        const result = await mgr.start();
        const payload = normalizeResult(result);
        sendJson(payload.ok === false ? 500 : 200, payload);
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/stop" && req.method === "POST") {
        const result = await mgr.stop();
        const payload = normalizeResult(result);
        sendJson(payload.ok === false ? 500 : 200, payload);
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/config" && req.method === "POST") {
        let body;
        try {
          body = parseBody();
        } catch {
          sendJson(400, { ok: false, error: "Invalid JSON body" });
          return;
        }
        const patch =
          body && typeof body.config === "object" && !Array.isArray(body.config) ? body.config : body;
        const result = await mgr.updateConfig(patch);
        const payload = normalizeResult(result);
        sendJson(payload.ok === false ? 400 : 200, payload);
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/rotate-token" && req.method === "POST") {
        const result = await mgr.rotateToken();
        const payload = normalizeResult(result);
        sendJson(payload.ok === false ? 500 : 200, payload);
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/tunnel/start" && req.method === "POST") {
        let body = {};
        if (reqBody && reqBody.length > 0) {
          try {
            body = parseBody();
          } catch {
            sendJson(400, { ok: false, error: "Invalid JSON body" });
            return;
          }
        }
        const mode = typeof body?.mode === "string" ? body.mode : (typeof body?.tunnelMode === "string" ? body.tunnelMode : undefined);
        const result = await mgr.startTunnel(mode);
        const payload = normalizeResult(result);
        sendJson(payload.ok === false ? 500 : 200, payload);
        return;
      }

      if (earlyPath === "/_agy/remote-mcp/tunnel/stop" && req.method === "POST") {
        const result = await mgr.stopTunnel();
        const payload = normalizeResult(result);
        sendJson(payload.ok === false ? 500 : 200, payload);
        return;
      }

      sendJson(404, { ok: false, error: "Unknown remote-mcp endpoint" });
    } catch (err) {
      sendJson(500, { ok: false, error: err?.message || String(err) });
    }
  }

  runHolywispCli(args, timeoutMs = 30_000) {
    const bin = this.holywispBin || process.env.AGY_HOLYWISP_BIN || HOLYWISP_BIN;
    const isCustomRunner = typeof this.holywispExecFile === "function";
    const runner = isCustomRunner ? this.holywispExecFile : execFile;
    let execCmd = bin;
    let execArgs = args;
    if (!isCustomRunner && !fs.existsSync(bin)) {
      const cfg = typeof this.getAgenticConfig === "function" ? this.getAgenticConfig() : null;
      const remoteHost = String(cfg?.remoteSync?.host || process.env.AGY_HOLYWISP_SSH_HOST || "devbox").trim();
      if (remoteHost) {
        execCmd = "ssh";
        execArgs = ["-o", "BatchMode=yes", "-o", "ConnectTimeout=6", remoteHost, bin, ...args];
      }
    }
    return new Promise((resolve, reject) => {
      runner(
        execCmd,
        execArgs,
        {
          timeout: timeoutMs,
          maxBuffer: 4 * 1024 * 1024,
          windowsHide: true,
        },
        (err, stdout, stderr) => {
          if (err) {
            const detail = String(stderr || stdout || err.message || err).trim();
            reject(new Error(detail || `holywisp ${args.join(" ")} failed`));
            return;
          }
          resolve({
            stdout: String(stdout || ""),
            stderr: String(stderr || ""),
          });
        }
      );
    });
  }

  async handleHolywispApiRequest(earlyPath, req, res, reqBody = null) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const sshConfigPath = this.holywispSshConfigPath || HOLYWISP_SSH_CONFIG_PATH;
    const parseBody = () => {
      if (!reqBody || reqBody.length === 0) return {};
      return JSON.parse(reqBody.toString("utf8"));
    };

    const fetchEnvState = async () => {
      const [listOut, profilesOut] = await Promise.all([
        this.runHolywispCli(["env", "list", "--json"], 20_000),
        this.runHolywispCli(["env", "profiles", "--json"], 20_000),
      ]);
      const envs = normalizeHolywispEnvList(parseHolywispJsonOutput(listOut.stdout));
      const profiles = parseHolywispJsonOutput(profilesOut.stdout);
      return { envs, profiles };
    };

    const sendCachedHolywisp = (entry, cacheStatus) => {
      if (matchesIfNoneMatch(req, entry.etag)) {
        res.writeHead(304, { ETag: entry.etag, "X-Agy-Cache": cacheStatus, ...corsHeaders });
        res.end();
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json",
        "Content-Length": String(entry.buf.length),
        ETag: entry.etag,
        "X-Agy-Cache": cacheStatus,
        ...corsHeaders,
      });
      res.end(entry.buf);
    };

    try {
      if (earlyPath === "/_agy/holywisp/envs" && req.method === "GET") {
        const ttlMs = typeof this.holywispEnvsCacheTtlMs === "number" ? this.holywispEnvsCacheTtlMs : HOLYWISP_ENVS_CACHE_TTL_MS;
        const nowMs = Date.now();
        const cached = this._holywispEnvsCache;
        if (cached && cached.sshConfigPath === sshConfigPath && nowMs - cached.atMs < ttlMs) {
          sendCachedHolywisp(cached, "HIT");
          return;
        }
        if (this._holywispEnvsInFlight && this._holywispEnvsInFlight.sshConfigPath === sshConfigPath) {
          const entry = await this._holywispEnvsInFlight.promise;
          sendCachedHolywisp(entry, "COALESCE");
          return;
        }
        const gen = this._holywispEnvsGen || 0;
        const flight = {
          sshConfigPath,
          promise: (async () => {
            const { envs, profiles } = await fetchEnvState();
            const payload = { ok: true, envs, profiles, sshConfigPath };
            const buf = Buffer.from(JSON.stringify(payload), "utf8");
            const etag = computeWeakEtag("holywisp", String(gen), buf);
            const entry = { envs, profiles, sshConfigPath, buf, etag, atMs: Date.now() };
            if ((this._holywispEnvsGen || 0) === gen) {
              this._holywispEnvsCache = entry;
            }
            return entry;
          })(),
        };
        this._holywispEnvsInFlight = flight;
        try {
          const entry = await flight.promise;
          sendCachedHolywisp(entry, "MISS");
        } finally {
          if (this._holywispEnvsInFlight === flight) {
            this._holywispEnvsInFlight = null;
          }
        }
        return;
      }

      if (earlyPath === "/_agy/holywisp/envs/up" && req.method === "POST") {
        let body;
        try {
          body = parseBody();
        } catch {
          sendJson(400, { ok: false, error: "Invalid JSON body" });
          return;
        }
        const repoOrName = typeof body?.repoOrName === "string" ? body.repoOrName.trim() : "";
        if (!isValidHolywispSlug(repoOrName)) {
          sendJson(400, { ok: false, error: "Invalid repoOrName: must match ^[a-zA-Z0-9._-]+$" });
          return;
        }
        const upRes = await this.runHolywispCli(["env", "up", repoOrName], 120_000);
        this.invalidateHolywispEnvsCache();
        const { envs, profiles } = await fetchEnvState();
        const synced = await syncHolywispSshConfig(envs, sshConfigPath);
        sendJson(200, {
          ok: true,
          envs,
          profiles,
          sshConfigPath: synced.sshConfigPath,
          output: upRes.stdout.trim(),
        });
        return;
      }

      if (earlyPath === "/_agy/holywisp/envs/destroy" && req.method === "POST") {
        let body;
        try {
          body = parseBody();
        } catch {
          sendJson(400, { ok: false, error: "Invalid JSON body" });
          return;
        }
        const id = typeof body?.id === "string" ? body.id.trim() : "";
        if (!isValidHolywispSlug(id)) {
          sendJson(400, { ok: false, error: "Invalid id: must match ^[a-zA-Z0-9._-]+$" });
          return;
        }
        const destroyRes = await this.runHolywispCli(["env", "destroy", id], 60_000);
        this.invalidateHolywispEnvsCache();
        const { envs, profiles } = await fetchEnvState();
        const synced = await syncHolywispSshConfig(envs, sshConfigPath);
        sendJson(200, {
          ok: true,
          envs,
          profiles,
          sshConfigPath: synced.sshConfigPath,
          output: destroyRes.stdout.trim(),
        });
        return;
      }

      if (earlyPath === "/_agy/holywisp/envs/ssh-sync" && req.method === "POST") {
        this.invalidateHolywispEnvsCache();
        const listOut = await this.runHolywispCli(["env", "list", "--json"], 20_000);
        const envs = normalizeHolywispEnvList(parseHolywispJsonOutput(listOut.stdout));
        const synced = await syncHolywispSshConfig(envs, sshConfigPath);
        sendJson(200, {
          ok: true,
          envs,
          sshConfigPath: synced.sshConfigPath,
          entryCount: synced.entryCount,
        });
        return;
      }

      sendJson(404, { ok: false, error: "Unknown holywisp endpoint" });
    } catch (err) {
      sendJson(500, { ok: false, error: err?.message || String(err) });
    }
  }

  async handleVoiceAgentApiRequest(earlyPath, req, res, reqBody = null) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const bridge = this.getVoiceAgentBridge();
    const parseBody = () => {
      if (!reqBody || reqBody.length === 0) return {};
      return JSON.parse(reqBody.toString("utf8"));
    };

    if (earlyPath === "/_agy/voice/status" && req.method === "GET") {
      const status = await bridge.getStatus({ force: true });
      sendJson(200, status);
      return;
    }

    if (earlyPath === "/_agy/voice/config") {
      if (req.method === "GET") {
        sendJson(200, { ok: true, config: this.getVoiceAgentConfig() });
        return;
      }
      if (req.method === "POST") {
        let body;
        try {
          body = parseBody();
        } catch {
          sendJson(400, { ok: false, error: "Invalid JSON body" });
          return;
        }
        const patch =
          body && typeof body.config === "object" && !Array.isArray(body.config) ? body.config : body;
        const result = await bridge.updateConfig(patch);
        sendJson(200, { ok: true, config: result.config });
        return;
      }
      sendJson(405, { ok: false, error: "Method not allowed" });
      return;
    }

    if (earlyPath === "/_agy/voice/dictation" && req.method === "POST") {
      let body;
      try {
        body = parseBody();
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const result = await bridge.dictation(body);
      sendJson(result.ok ? 200 : 400, result);
      return;
    }

    if (earlyPath === "/_agy/voice/tts" && req.method === "POST") {
      let body;
      try {
        body = parseBody();
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const result = await bridge.synthesizeTts(body);
      if (result.ok && Buffer.isBuffer(result.audio)) {
        res.writeHead(200, {
          "Content-Type": result.contentType || "audio/wav",
          "Content-Length": result.audio.length,
          ...corsHeaders,
        });
        res.end(result.audio);
        return;
      }
      sendJson(result.offline ? 503 : 400, {
        ok: false,
        offline: Boolean(result.offline),
        error: result.error || "Kokoro TTS compute server unavailable",
      });
      return;
    }

    if (earlyPath === "/_agy/voice/speak" && req.method === "POST") {
      let body;
      try {
        body = parseBody();
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const result = await bridge.speak(body);
      sendJson(200, result);
      return;
    }

    if (earlyPath === "/_agy/voice/stop-tts" && req.method === "POST") {
      const result = await bridge.stopTts();
      sendJson(200, result);
      return;
    }

    if (earlyPath === "/_agy/voice/events" && req.method === "GET") {
      let urlObj;
      try {
        urlObj = new URL(req.url || "/_agy/voice/events", "http://127.0.0.1");
      } catch {
        urlObj = new URL("http://127.0.0.1/_agy/voice/events");
      }
      const sinceParam = urlObj.searchParams.get("since");
      const conversationId = urlObj.searchParams.get("conversationId") || undefined;
      const prime =
        urlObj.searchParams.get("prime") === "1" || urlObj.searchParams.get("prime") === "true";
      const result = await bridge.getEvents({
        since: sinceParam !== null ? Number(sinceParam) : undefined,
        conversationId,
        prime,
      });
      sendJson(200, result);
      return;
    }

    if (earlyPath === "/_agy/voice/events/ack" && req.method === "POST") {
      let body;
      try {
        body = parseBody();
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      const result = bridge.ackEvent(body);
      sendJson(200, result);
      return;
    }

    sendJson(404, { ok: false, error: "Unknown voice endpoint" });
  }

  async handleFallbackApiRequest(_earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (req.method === "GET") {
      const config = this.getFallbackConfig();
      const pSettings = this.getPersonaSettings("");
      const available = await this.collectAvailableFallbackCandidates(pSettings);
      const defaultChain = modelFallback.buildFallbackChain({
        requested: {
          provider: "native",
          backend: "native",
          modelId: NEON_LOCK_DEFAULT_MODEL,
          personaId: "",
          variantId: "",
          label: NEON_LOCK_DEFAULT_MODEL,
        },
        available,
        config,
      });
      sendJson(200, {
        ok: true,
        config,
        availableBackends: available.availableBackends,
        defaultChain,
        recentHistory: Array.isArray(this.fallbackHistory) ? this.fallbackHistory.slice(0, 20) : [],
        orchestratorQuotaFallback: this.isSubagentQuotaFallbackEnabled(),
        subagentQuotaCooldowns:
          typeof personaMod.getSubagentQuotaCooldownState === "function"
            ? personaMod.getSubagentQuotaCooldownState()
            : { count: 0, models: [], updatedAtMs: Date.now() },
      });
      return;
    }

    if (req.method === "POST") {
      let body = null;
      try {
        body = reqBody && reqBody.length > 0 ? JSON.parse(reqBody.toString("utf8")) : {};
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      if (body && body.action === "reset") {
        this.saveAgenticConfig({ fallback: { ...modelFallback.DEFAULT_FALLBACK_CONFIG } });
        sendJson(200, { ok: true, config: this.getFallbackConfig() });
        return;
      }
      const patch = body && typeof body.fallback === "object" && !Array.isArray(body.fallback) ? body.fallback : body;
      const cur = this.getFallbackConfig();
      const merged = modelFallback.normalizeFallbackConfig({ ...cur, ...(patch && typeof patch === "object" ? patch : {}) });
      this.saveAgenticConfig({ fallback: merged });
      sendJson(200, { ok: true, config: this.getFallbackConfig() });
      return;
    }

    sendJson(405, { ok: false, error: "Method not allowed" });
  }

  async handleOrchestratorQuotaCooldownsApiRequest(_earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }
    if (req.method === "GET") {
      sendJson(200, {
        ok: true,
        enabled: this.isSubagentQuotaFallbackEnabled(),
        cooldowns:
          typeof personaMod.getSubagentQuotaCooldownState === "function"
            ? personaMod.getSubagentQuotaCooldownState()
            : { count: 0, models: [], updatedAtMs: Date.now() },
      });
      return;
    }
    if (req.method === "POST") {
      let body = null;
      try {
        body = reqBody && reqBody.length > 0 ? JSON.parse(reqBody.toString("utf8")) : {};
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      if (body && body.action === "clear") {
        if (typeof body.model === "string" && body.model.trim()) {
          personaMod.clearSubagentModelQuotaCooldown?.(body.model.trim());
        } else {
          personaMod.resetSubagentQuotaCooldowns?.();
        }
        this.emitStateChange();
      }
      if (body && typeof body.enabled === "boolean") {
        const curMods = this.getAgenticConfig()?.mods;
        this.saveAgenticConfig({
          mods: {
            ...(curMods && typeof curMods === "object" ? curMods : {}),
            orchestratorQuotaFallback: body.enabled,
          },
        });
      }
      sendJson(200, {
        ok: true,
        enabled: this.isSubagentQuotaFallbackEnabled(),
        cooldowns:
          typeof personaMod.getSubagentQuotaCooldownState === "function"
            ? personaMod.getSubagentQuotaCooldownState()
            : { count: 0, models: [], updatedAtMs: Date.now() },
      });
      return;
    }
    sendJson(405, { ok: false, error: "Method not allowed" });
  }

  async handleSwarmConfigApiRequest(_earlyPath, req, res, reqBody) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders });
      res.end(JSON.stringify(payload));
    };
    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    const buildSnapshot = () => {
      const cfg = this.getAgenticConfig();
      return {
        maxFanout: this.getSwarmMaxFanout(),
        configuredMaxFanout: cfg?.swarm?.maxFanout ?? DEFAULT_SWARM_MAX_FANOUT,
        defaultMaxFanout: DEFAULT_SWARM_MAX_FANOUT,
        minMaxFanout: MIN_SWARM_MAX_FANOUT,
        maxMaxFanout: MAX_SWARM_MAX_FANOUT,
        envOverride: process.env.AGY_SWARM_MAX_FANOUT || null,
      };
    };

    if (req.method === "GET") {
      sendJson(200, { ok: true, config: buildSnapshot() });
      return;
    }

    if (req.method === "POST") {
      let body = null;
      try {
        body = reqBody && reqBody.length > 0 ? JSON.parse(reqBody.toString("utf8")) : {};
      } catch {
        sendJson(400, { ok: false, error: "Invalid JSON body" });
        return;
      }
      if (body && body.action === "reset") {
        this.saveAgenticConfig({ swarm: { ...DEFAULT_SWARM_CONFIG } });
        sendJson(200, { ok: true, config: buildSnapshot() });
        return;
      }
      const patch = body && typeof body.swarm === "object" && !Array.isArray(body.swarm) ? body.swarm : body;
      const merged = normalizeSwarmConfig({
        ...(this.getAgenticConfig().swarm || {}),
        ...(patch && typeof patch === "object" ? patch : {}),
      });
      this.saveAgenticConfig({ swarm: merged });
      sendJson(200, { ok: true, config: buildSnapshot() });
      return;
    }

    sendJson(405, { ok: false, error: "Method not allowed" });
  }

  async handleStickersApiRequest(rawEarlyPath, req, res, reqBody = null) {
    const corsHeaders = {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization",
    };
    const sendJson = (status, payload, extraHeaders = {}) => {
      res.writeHead(status, { "Content-Type": "application/json", ...corsHeaders, ...extraHeaders });
      if (req.method === "HEAD") {
        res.end();
      } else {
        res.end(JSON.stringify(payload));
      }
    };

    if (req.method === "OPTIONS") {
      res.writeHead(204, corsHeaders);
      res.end();
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(405, { ok: false, error: "Method not allowed" });
      return;
    }

    if (rawEarlyPath === "/_agy/stickers") {
      const loaded = loadCachedStickerManifest(this.stickerManifestPath);
      if (!loaded) {
        if (await this.tryForwardToRemoteHub(rawEarlyPath, req, res, reqBody)) return;
        sendJson(404, { ok: false, error: "Sticker manifest not found" });
        return;
      }
      res.writeHead(200, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "public, max-age=300",
      });
      if (req.method === "HEAD") {
        res.end();
      } else {
        res.end(loaded.raw);
      }
      return;
    }

    if (!rawEarlyPath.startsWith("/_agy/stickers/")) {
      sendJson(404, { ok: false, error: "Not found" });
      return;
    }

    const rawSegment = rawEarlyPath.slice("/_agy/stickers/".length);
    if (!rawSegment) {
      sendJson(400, { ok: false, error: "Sticker identifier is required" });
      return;
    }

    let decodedSegment = rawSegment;
    try {
      decodedSegment = decodeURIComponent(rawSegment);
    } catch {
      sendJson(400, { ok: false, error: "Invalid sticker identifier" });
      return;
    }

    if (
      rawSegment.includes("/") ||
      rawSegment.includes("\\") ||
      rawSegment.includes("..") ||
      decodedSegment.includes("/") ||
      decodedSegment.includes("\\") ||
      decodedSegment.includes("..") ||
      decodedSegment.includes("\0")
    ) {
      sendJson(400, { ok: false, error: "Invalid sticker identifier" });
      return;
    }

    let gifFile = null;
    let urlHint = "";
    const numericMatch = decodedSegment.match(STICKER_NUMERIC_RE);
    if (numericMatch) {
      const id = numericMatch[1];
      const loaded = loadCachedStickerManifest(this.stickerManifestPath);
      const entry = loaded && Object.prototype.hasOwnProperty.call(loaded.manifest, id) ? loaded.manifest[id] : null;
      if (!entry || typeof entry !== "object" || typeof entry.gif !== "string" || !entry.gif.trim()) {
        if (await this.tryForwardToRemoteHub(rawEarlyPath, req, res, reqBody)) return;
        sendJson(404, { ok: false, error: "Sticker not found" });
        return;
      }
      gifFile = entry.gif.trim();
      if (typeof entry.url === "string") urlHint = entry.url.trim();
    } else if (STICKER_SAFE_FILE_RE.test(decodedSegment)) {
      gifFile = decodedSegment;
    } else {
      sendJson(400, { ok: false, error: "Invalid sticker identifier" });
      return;
    }

    const resolvedPath = resolveStickerGifPath(gifFile, this.stickerDirs);
    let buf = null;
    if (resolvedPath) {
      try {
        buf = await fs.promises.readFile(resolvedPath);
      } catch {
        buf = null;
      }
    }
    if (!buf && this.allowStickerAutoFetch !== false && !this.stickerDirs) {
      buf = await fetchAndCacheStickerGif(gifFile, urlHint);
    }
    if (!buf) {
      if (await this.tryForwardToRemoteHub(rawEarlyPath, req, res, reqBody)) return;
      sendJson(404, { ok: false, error: "Sticker file not found" });
      return;
    }

    res.writeHead(200, {
      "Content-Type": "image/gif",
      "Content-Length": String(buf.length),
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=31536000, immutable",
    });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(buf);
    }
  }

  async handlePatchApiRequest(rawEarlyPath, req, res) {
    const sendJson = (code, obj) => {
      res.writeHead(code, {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
        "Cache-Control": "no-store",
      });
      if (req.method === "HEAD") {
        res.end();
        return;
      }
      res.end(JSON.stringify(obj));
    };

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Content-Type",
      });
      res.end();
      return;
    }

    if (req.method !== "GET" && req.method !== "HEAD") {
      sendJson(405, { ok: false, error: "Method not allowed" });
      return;
    }

    let remoteSyncMod;
    try {
      remoteSyncMod = require("./remoteSyncHub.js");
    } catch (err) {
      sendJson(503, { ok: false, error: `Patch sync helper unavailable: ${err?.message || err}` });
      return;
    }

    const patchDir = this.patchDir || remoteSyncMod.resolveDefaultPatchDir();
    if (rawEarlyPath === "/_agy/patch/manifest") {
      sendJson(200, remoteSyncMod.buildPatchManifest(patchDir));
      return;
    }

    if (!rawEarlyPath.startsWith("/_agy/patch/file/")) {
      sendJson(404, { ok: false, error: "Not found" });
      return;
    }

    const rawName = rawEarlyPath.slice("/_agy/patch/file/".length);
    let decodedName = rawName;
    try {
      decodedName = decodeURIComponent(rawName);
    } catch {
      sendJson(400, { ok: false, error: "Invalid patch filename" });
      return;
    }
    if (!remoteSyncMod.isValidSyncPatchFilename(decodedName)) {
      sendJson(400, { ok: false, error: "Invalid patch filename" });
      return;
    }

    const loaded = remoteSyncMod.readSyncPatchFile(decodedName, patchDir);
    if (!loaded) {
      sendJson(404, { ok: false, error: "Patch file not found" });
      return;
    }

    res.writeHead(200, {
      "Content-Type": loaded.contentType,
      "Content-Length": String(loaded.size),
      "X-Patch-Sha256": loaded.sha256,
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store",
    });
    if (req.method === "HEAD") {
      res.end();
    } else {
      res.end(loaded.data);
    }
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

    let earlyPath = "";
    try {
      earlyPath = new URL(req.url || "/", "http://127.0.0.1").pathname;
    } catch {}

    if (earlyPath.startsWith("/_agy/persona/")) {
      if (await this.tryForwardToRemoteHub(earlyPath, req, res, reqBody)) return;
      await this.handlePersonaApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath.startsWith("/_agy/tokenmaxxing/")) {
      if (await this.tryForwardToRemoteHub(earlyPath, req, res, reqBody)) return;
      await this.handleTokenmaxxingApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/oauth/t" || earlyPath === "/_agy/oauth/v2/userinfo") {
      await this.handleProvidersApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/oauth2callback" && req.method === "GET") {
      try {
        const cbUrl = new URL(req.url || "/oauth2callback", "http://127.0.0.1");
        const state = cbUrl.searchParams.get("state") || "";
        const code = cbUrl.searchParams.get("code") || "";
        const errParam = cbUrl.searchParams.get("error") || "";
        if (errParam) {
          const s = this.findGoogleOAuthSession({ state });
          if (s) {
            s.status = "error";
            s.error = `Google OAuth error: ${errParam}`;
          }
          res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
          res.end("<!doctype html><html><body style='font-family:sans-serif;padding:32px'><h2>Sign-in cancelled</h2><p>You can close this tab.</p></body></html>");
          return;
        }
        const cbResult = await this.completeGoogleOAuthCode({ state, code });
        res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
        res.end("<!doctype html><html><body style='font-family:sans-serif;padding:32px'><h2>Google sign-in complete</h2><p>Returning to Antigravity. You can close this tab.</p></body></html>");
      } catch (err) {
        const msg = String(err?.message || err).replace(/[<>&]/g, "");
        res.writeHead(400, { "Content-Type": "text/html; charset=utf-8" });
        res.end(`<!doctype html><html><body style='font-family:sans-serif;padding:32px'><h2>Google sign-in failed</h2><p>${msg}</p></body></html>`);
      }
      return;
    }

    if (earlyPath === "/_agy/accounts/refresh" && (req.method === "POST" || req.method === "OPTIONS")) {
      if (await this.tryForwardToRemoteHub("/_agy/providers/accounts/refresh", req, res, reqBody)) return;
      await this.handleProvidersApiRequest("/_agy/providers/accounts/refresh", req, res, reqBody);
      return;
    }

    if (earlyPath.startsWith("/_agy/providers/")) {
      if (await this.tryForwardToRemoteHub(earlyPath, req, res, reqBody)) return;
      await this.handleProvidersApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/john-book") {
      await this.handleJohnBookApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/system-prompts") {
      await this.handleSystemPromptsApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/fallback") {
      await this.handleFallbackApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/orchestrator/quota-cooldowns") {
      await this.handleOrchestratorQuotaCooldownsApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/swarm/config") {
      await this.handleSwarmConfigApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/debug-errors") {
      await this.handleDebugErrorsApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/voice" || earlyPath.startsWith("/_agy/voice/")) {
      await this.handleVoiceAgentApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/remote-mcp" || earlyPath.startsWith("/_agy/remote-mcp/")) {
      await this.handleRemoteMcpApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath === "/_agy/holywisp" || earlyPath.startsWith("/_agy/holywisp/")) {
      await this.handleHolywispApiRequest(earlyPath, req, res, reqBody);
      return;
    }

    if (earlyPath.startsWith("/_agy/cos/")) {
      if (typeof cosBridge.handleCosApiRequest === "function") {
        await cosBridge.handleCosApiRequest(req, res, earlyPath, reqBody);
        return;
      }
      res.writeHead(503, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify({ ok: false, error: "cosBridge unavailable" }));
      return;
    }

    const rawEarlyPath = String(req.url || "/").split("?")[0].split("#")[0];
    if (
      rawEarlyPath === "/_agy/stickers" ||
      rawEarlyPath.startsWith("/_agy/stickers/") ||
      earlyPath === "/_agy/stickers" ||
      earlyPath.startsWith("/_agy/stickers/")
    ) {
      await this.handleStickersApiRequest(rawEarlyPath, req, res, reqBody);
      return;
    }

    if (
      rawEarlyPath === "/_agy/patch/manifest" ||
      rawEarlyPath.startsWith("/_agy/patch/file/") ||
      earlyPath === "/_agy/patch/manifest" ||
      earlyPath.startsWith("/_agy/patch/file/")
    ) {
      await this.handlePatchApiRequest(rawEarlyPath, req, res);
      return;
    }

    if (earlyPath === "/_agy/hot-reload" && req.method === "POST") {
      const reloadRes = this.reloadHotModules({ force: true });
      this.loadProxyState();
      this.invalidateResponseCaches();
      this.invalidateAvailableModelsCache();
      this.invalidateHolywispEnvsCache();
      this.emitStateChange(false);
      res.writeHead(reloadRes.ok ? 200 : 500, {
        "Content-Type": "application/json",
        "Access-Control-Allow-Origin": "*",
      });
      res.end(JSON.stringify(reloadRes));
      return;
    }

    if (req.method === "POST") {
      if (earlyPath === "/_agy/tab-complete") {
        await this.handleTabComplete(upstreamBase, req, res, reqBody);
        return;
      }
    }

    const rawReqBody = reqBody;
    let bodyWasRewritten = false;
    let parsedGenerateObj = null;
    const isGenerateEndpoint = req.method === "POST" && /:(?:stream)?generateContent/i.test(earlyPath);

    if (req.method === "POST" && /:countTokens/i.test(earlyPath)) {
      let parsedCount = null;
      let countModelStr = "";
      try {
        parsedCount = JSON.parse(reqBody.toString("utf8"));
        countModelStr = String(
          parsedCount?.model ||
            parsedCount?.request?.model ||
            parsedCount?.generateContentRequest?.model ||
            ""
        ).trim();
      } catch {}
      if (!countModelStr) {
        const urlMatch = earlyPath.match(/\/models\/([^/:]+):/i);
        if (urlMatch) countModelStr = decodeURIComponent(urlMatch[1]);
      }
      let shouldCountLocally = /^persona:/i.test(countModelStr) || Boolean(personaMod.parseVariantId(countModelStr));
      if (!shouldCountLocally) {
        const countConvId = personaMod.extractConversationId(parsedCount, req.headers || {});
        if (countConvId) {
          const pSettings = this.getPersonaSettings(countConvId);
          if (pSettings.enabled) {
            const countIsOrch = /orchestrator/i.test(countModelStr) || isNativeOrchestratorPlanTurn(parsedCount);
            const tvVariantRaw = String(
              (countIsOrch ? pSettings.orchestratorVariantId : pSettings.activeVariantId) || ""
            ).trim();
            if (tvVariantRaw) {
              const tvSpec = parseExplicitPersonaSpec(tvVariantRaw);
              const parsedTvVariant = tvSpec.variantId ? personaMod.parseVariantId(tvSpec.variantId) : null;
              if (parsedTvVariant && parsedTvVariant.backend && parsedTvVariant.backend !== "native") {
                shouldCountLocally = true;
              }
            }
          }
        }
      }
      if (shouldCountLocally) {
        const estimated =
          parsedCount && typeof toolCompat.estimatePayloadTokens === "function"
            ? toolCompat.estimatePayloadTokens(parsedCount)
            : 0;
        const est = Math.max(1, estimated > 0 ? estimated : Math.ceil((reqBody?.length || 0) / 4));
        res.writeHead(200, { "Content-Type": "application/json" });
        res.end(JSON.stringify({ totalTokens: est }));
        return;
      }
    }

    let requestConversationId = "";
    let resolvedRequestModel = "";
    if (isGenerateEndpoint) {
      let parsedReqObj = null;
      if (reqBody && reqBody.length > 0) {
        try {
          const isGzip = Buffer.isBuffer(reqBody) && reqBody.length >= 2 && reqBody[0] === 0x1f && reqBody[1] === 0x8b;
          const rawBuf = isGzip ? zlib.gunzipSync(reqBody) : reqBody;
          parsedReqObj = JSON.parse(Buffer.isBuffer(rawBuf) ? rawBuf.toString("utf8") : String(rawBuf));
          parsedGenerateObj = parsedReqObj;
        } catch {}
      }
      if (isBareGoalClearRequest(reqBody, parsedReqObj)) {
        const clearMsg = "Goal cleared.\n\n<!-- GOAL_CANCELLED -->";
        const clearPayload = JSON.stringify({
          response: {
            candidates: [
              {
                content: { role: "model", parts: [{ text: clearMsg }] },
                finishReason: "STOP",
                index: 0,
              },
            ],
          },
        });
        const isStream = String(req.url || "").includes("streamGenerateContent");
        const outBuf = Buffer.from(isStream ? `data: ${clearPayload}\n\n` : clearPayload, "utf8");
        res.writeHead(200, {
          "Content-Type": isStream ? "text/event-stream" : "application/json; charset=utf-8",
          ...(isStream ? { "Cache-Control": "no-cache" } : {}),
          "Content-Length": String(outBuf.length),
          "X-Agy-Goal-Cleared": "1",
        });
        res.end(outBuf);
        return;
      }
      const requestModelStr = resolveNativeRequestModel(earlyPath, parsedReqObj);

      const conversationId = personaMod.extractConversationId(parsedReqObj, req.headers || {});
      requestConversationId = conversationId;
      const pSettings = this.getPersonaSettings(conversationId);

      const cleanRequestModel = requestModelStr;
      resolvedRequestModel = cleanRequestModel;
      const isBareProviderVariant = Boolean(personaMod.parseVariantId(requestModelStr));
      const explicitPersonaSpec =
        /^persona:/i.test(requestModelStr) || isBareProviderVariant
          ? parseExplicitPersonaSpec(requestModelStr)
          : null;
      const isUtilityOrWorker = !explicitPersonaSpec && NEON_LOCK_UTILITY_RE.test(cleanRequestModel);
      if (parsedReqObj && !isUtilityOrWorker) {
        const preambleRes = systemPromptPreamble.injectAgenticSystemPromptPreambleToGeminiBody(reqBody, {
          parsed: parsedReqObj,
        });
        if (preambleRes.changed) {
          reqBody = preambleRes.body;
          parsedReqObj = preambleRes.parsed;
          parsedGenerateObj = parsedReqObj;
          bodyWasRewritten = true;
        }
      }
      const requestRole = /orchestrator/i.test(cleanRequestModel) ||
        (!isUtilityOrWorker && cleanRequestModel !== "gemini-flash-worker-agy" && isNativeOrchestratorPlanTurn(parsedReqObj))
        ? "planner"
        : cleanRequestModel === "gemini-flash-worker-agy"
          ? "executor"
          : "direct";

      if (
        parsedReqObj &&
        !isUtilityOrWorker &&
        this.isSubagentQuotaFallbackEnabled() &&
        typeof personaMod.buildAutoQuotaFallbackCall === "function"
      ) {
        const quotaRepl = personaMod.buildAutoQuotaFallbackCall(parsedReqObj, {
          parentModel: cleanRequestModel || NEON_LOCK_DEFAULT_MODEL,
          orchestratorFallbackMap: ORCHESTRATOR_FALLBACK_MODEL_MAP,
        });
        if (quotaRepl && Array.isArray(quotaRepl.calls) && quotaRepl.calls.length > 0) {
          for (const item of quotaRepl.retriedSubagents || []) {
            this.recordFallbackHistory({
              atMs: Date.now(),
              kind: "subagent_quota_fallback",
              conversationId,
              subagentId: item.subagentId,
              role: item.role,
              fromModel: item.failedModel,
              toModel: item.nextModel,
              attempt: item.attempt,
              maxRetries: item.maxRetries,
            });
          }
          this.emitStateChange();
          const replParts = quotaRepl.calls.map((fc) => ({ functionCall: fc }));
          const modelVer = cleanRequestModel || NEON_LOCK_DEFAULT_MODEL;
          if (/streamGenerateContent/i.test(earlyPath)) {
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
            });
            res.end(
              personaMod.makeGeminiSseFrame(replParts, {
                finishReason: "STOP",
                modelVersion: modelVer,
              })
            );
          } else {
            res.writeHead(200, { "Content-Type": "application/json" });
            res.end(
              JSON.stringify({
                response: {
                  candidates: [{ content: { role: "model", parts: replParts }, finishReason: "STOP", index: 0 }],
                  modelVersion: modelVer,
                },
              })
            );
          }
          return;
        }
        let quotaReqMutated = false;
        if (
          quotaRepl &&
          Array.isArray(quotaRepl.exhausted) &&
          quotaRepl.exhausted.length > 0 &&
          typeof personaMod.appendQuotaFallbackExhaustedNotice === "function"
        ) {
          if (personaMod.appendQuotaFallbackExhaustedNotice(parsedReqObj, quotaRepl.exhausted)) {
            quotaReqMutated = true;
          }
          this.emitStateChange();
        }
        if (typeof personaMod.scrubQuotaRetriedSubagentOutputs === "function") {
          if (personaMod.scrubQuotaRetriedSubagentOutputs(parsedReqObj) > 0) {
            quotaReqMutated = true;
          }
        }
        if (quotaReqMutated) {
          reqBody = Buffer.from(JSON.stringify(parsedReqObj), "utf8");
          parsedGenerateObj = parsedReqObj;
          bodyWasRewritten = true;
        }
      }
      const explicitPersonaVariant = explicitPersonaSpec?.variantId || "";
      const isPlannerTurn = requestRole === "planner";
      let resolvedActiveVariantId = isPlannerTurn ? pSettings.orchestratorVariantId : pSettings.activeVariantId;
      let resolvedThinkingLevel = isPlannerTurn ? pSettings.orchestratorThinkingLevel : pSettings.thinkingLevel;
      const pendingOrchCandidate =
        pSettings.pendingNewThreadOrchestratorVariant?.activeVariantId
          ? pSettings.pendingNewThreadOrchestratorVariant
          : this.getPinnedOrchestratorModel("")?.activeVariantId
            ? this.getPinnedOrchestratorModel("")
            : null;
      const pendingOrchTs = Number(pendingOrchCandidate?.updatedAtMs || 0);
      const pendingDirectTs = Number(pSettings.pendingNewThreadVariant?.updatedAtMs || 0);
      const isDefaultNeonOrOrchReq =
        isPlannerTurn ||
        cleanRequestModel === NEON_LOCK_DEFAULT_MODEL ||
        /^gemini-(?:4-)?neon\b/i.test(cleanRequestModel) ||
        /orchestrator/i.test(cleanRequestModel);
      const allowPendingOrchPromo = Boolean(
        pendingOrchCandidate &&
          (isPlannerTurn || (isDefaultNeonOrOrchReq && pendingOrchTs >= pendingDirectTs))
      );
      if (explicitPersonaVariant) {
        // Explicit persona:* requests (e.g. swarm/subagent calls) must never be clobbered by pendingNewThreadVariant.
        const matchingTv =
          conversationId &&
          pSettings.threadVariants &&
          pSettings.threadVariants[conversationId] &&
          typeof pSettings.threadVariants[conversationId] === "object" &&
          String(pSettings.threadVariants[conversationId].activeVariantId || "").trim() === explicitPersonaVariant
            ? pSettings.threadVariants[conversationId]
            : null;
        resolvedThinkingLevel =
          explicitPersonaSpec.thinkingLevel ||
          (matchingTv ? personaMod.normalizeThinkingLevel(matchingTv.thinkingLevel || "") : "") ||
          extractRequestThinkingLevel(parsedReqObj) ||
          "";
      } else if (
        !isUtilityOrWorker &&
        pSettings.enabled &&
        conversationId &&
        !resolvedActiveVariantId &&
        allowPendingOrchPromo &&
        !Object.prototype.hasOwnProperty.call(pSettings.orchestratorThreadVariants || {}, conversationId) &&
        pendingOrchCandidate?.activeVariantId
      ) {
        const pendingOrch = pendingOrchCandidate;
        const pendingOrchAgeMs = Date.now() - Number(pendingOrch.updatedAtMs || 0);
        // Match the 10-minute pending TTL used by getPersonaSettings and live.js so a new
        // orchestrator thread does not silently fall back to native Gemini after 2 minutes.
        if (!Number.isFinite(pendingOrchAgeMs) || pendingOrchAgeMs > 10 * 60_000 || pendingOrchAgeMs < 0) {
          this.clearPinnedOrchestratorModel("");
          this.saveAgenticConfig({ personaMod: { pendingNewThreadOrchestratorVariant: null } });
        } else {
          const targetObj = parsedReqObj?.request && typeof parsedReqObj.request === "object" ? parsedReqObj.request : parsedReqObj;
          const contents = Array.isArray(targetObj?.contents) ? targetObj.contents : [];
          const hasPriorModelTurn = contents.some((c) => c && c.role === "model");
          if (contents.length <= 2 || !hasPriorModelTurn) {
            resolvedActiveVariantId = pendingOrch.activeVariantId;
            resolvedThinkingLevel = pendingOrch.thinkingLevel || "";
            this.setPinnedOrchestratorModel(conversationId, resolvedActiveVariantId, resolvedThinkingLevel);
            this.clearPinnedOrchestratorModel("");
            const nextOrchThreads = {
              ...(pSettings.orchestratorThreadVariants || {}),
              [conversationId]: {
                activeVariantId: resolvedActiveVariantId,
                thinkingLevel: resolvedThinkingLevel,
                updatedAtMs: Date.now(),
              },
            };
            this.saveAgenticConfig({
              personaMod: {
                orchestratorThreadVariants: personaMod.pruneThreadVariants(nextOrchThreads, 200),
                pendingNewThreadOrchestratorVariant: null,
              },
            });
          }
        }
      } else if (
        !isUtilityOrWorker &&
        pSettings.enabled &&
        conversationId &&
        !resolvedActiveVariantId &&
        !isPlannerTurn &&
        !Object.prototype.hasOwnProperty.call(pSettings.threadVariants || {}, conversationId) &&
        pSettings.pendingNewThreadVariant?.activeVariantId
      ) {
        const pendingVar = pSettings.pendingNewThreadVariant;
        const pendingVarAgeMs = Date.now() - Number(pendingVar.updatedAtMs || 0);
        if (!Number.isFinite(pendingVarAgeMs) || pendingVarAgeMs > 10 * 60_000 || pendingVarAgeMs < 0) {
          this.saveAgenticConfig({ personaMod: { pendingNewThreadVariant: null } });
        } else {
          const targetObj = parsedReqObj?.request && typeof parsedReqObj.request === "object" ? parsedReqObj.request : parsedReqObj;
          const contents = Array.isArray(targetObj?.contents) ? targetObj.contents : [];
          const hasPriorModelTurn = contents.some((c) => c && c.role === "model");
          if (contents.length <= 2 || !hasPriorModelTurn) {
            resolvedActiveVariantId = pendingVar.activeVariantId;
            resolvedThinkingLevel = pendingVar.thinkingLevel || "";
            const nextThreads = {
              ...(pSettings.threadVariants || {}),
              [conversationId]: {
                activeVariantId: resolvedActiveVariantId,
                thinkingLevel: resolvedThinkingLevel,
                updatedAtMs: Date.now(),
              },
            };
            this.saveAgenticConfig({
              personaMod: {
                threadVariants: personaMod.pruneThreadVariants(nextThreads, 200),
                pendingNewThreadVariant: null,
              },
            });
          }
        }
      }
      const activeVariantStr =
        explicitPersonaVariant || (!isUtilityOrWorker && pSettings.enabled ? resolvedActiveVariantId : "");
      if (resolvedThinkingLevel !== pSettings.thinkingLevel) {
        pSettings.thinkingLevel = resolvedThinkingLevel;
      }

      let interceptedByVariant = false;
      if (activeVariantStr) {
        const parsedVariant = personaMod.parseVariantId(activeVariantStr);
        if (parsedVariant) {
          interceptedByVariant = true;
          const pDirs = pSettings.personaDir
            ? [pSettings.personaDir, ...personaMod.getDefaultPersonaDirs()]
            : personaMod.getDefaultPersonaDirs();
          const personas = personaMod.loadPersonas(pDirs);
          const isRawMinimax = parsedVariant.personaId === "raw" && parsedVariant.backend === "minimax";
          let persona = isRawMinimax ? null : personaMod.resolvePersona(personas, parsedVariant.personaId);
          if (persona && typeof persona.system === "string" && isKaliPersona(persona)) {
            const kaliSystem = applySystemPromptOverrides("kali", persona.system, {
              storePath: this.systemPromptsPath,
            });
            if (kaliSystem !== persona.system) {
              persona = { ...persona, system: kaliSystem };
            }
            if (typeof personaMod.resolveEffectiveKaliPersona === "function") {
              persona = personaMod.resolveEffectiveKaliPersona(persona, parsedReqObj, {
                explicitPersonaVariant: Boolean(explicitPersonaVariant),
              });
            }
            if (
              persona &&
              (String(persona.id || "").trim().toLowerCase() === "kali-neon" ||
                (typeof personaMod.isKaliCoordinator === "function" &&
                  personaMod.isKaliCoordinator(persona)))
            ) {
              const fbCfg = this.getFallbackConfig();
              const autoRepl =
                typeof personaMod.buildAutoRefusalReplacementCall === "function"
                  ? personaMod.buildAutoRefusalReplacementCall(parsedReqObj, {
                      matchRefusalTextMarker: modelFallback.matchRefusalTextMarker,
                      extraMarkers: fbCfg?.extraRefusalMarkers || [],
                    })
                  : null;
              if (autoRepl && Array.isArray(autoRepl.calls) && autoRepl.calls.length > 0) {
                const replParts = autoRepl.calls.map((fc) => ({ functionCall: fc }));
                const modelVer = parsedVariant.modelId || "MiniMax-M3.1-Flash";
                if (/streamGenerateContent/i.test(earlyPath)) {
                  res.writeHead(200, {
                    "Content-Type": "text/event-stream",
                    "Cache-Control": "no-cache",
                    Connection: "keep-alive",
                  });
                  res.end(
                    personaMod.makeGeminiSseFrame(replParts, {
                      finishReason: "STOP",
                      modelVersion: modelVer,
                    })
                  );
                } else {
                  res.writeHead(200, { "Content-Type": "application/json" });
                  res.end(
                    JSON.stringify({
                      response: {
                        candidates: [{ content: { role: "model", parts: replParts }, finishReason: "STOP", index: 0 }],
                        modelVersion: modelVer,
                      },
                    })
                  );
                }
                return;
              }
              if (typeof personaMod.scrubRefusingSubagentOutputs === "function") {
                personaMod.scrubRefusingSubagentOutputs(parsedReqObj);
              }
            }
          }
          if (explicitPersonaVariant && !pSettings.thinkingLevel) {
            pSettings.thinkingLevel = personaMod.getDefaultThinkingLevel(persona, parsedVariant.modelId) || "";
          }
          if ((isRawMinimax || persona) && parsedVariant.backend === "minimax") {
            if (process.platform === "win32") {
              const winGeminiSysRes = applySystemPromptOverridesToGeminiBody("gemini", reqBody, {
                parsed: parsedReqObj,
                storePath: this.systemPromptsPath,
              });
              if (winGeminiSysRes.changed) {
                reqBody = winGeminiSysRes.body;
                parsedReqObj = winGeminiSysRes.parsed;
              }
            }
            let minimaxPersona = persona;
            let effectiveUseMinimaxPrompt = pSettings.useMinimaxCodePrompt;
            if (!minimaxPersona && pSettings.useMinimaxCodePrompt !== false) {
              const defaultMinimaxPrompt =
                typeof personaMod.MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT === "string"
                  ? personaMod.MINIMAX_CODE_DEFAULT_SYSTEM_PROMPT
                  : "";
              if (defaultMinimaxPrompt) {
                const overriddenMinimaxPrompt = applySystemPromptOverrides("minimax", defaultMinimaxPrompt, {
                  storePath: this.systemPromptsPath,
                });
                if (overriddenMinimaxPrompt !== defaultMinimaxPrompt) {
                  if (overriddenMinimaxPrompt) {
                    minimaxPersona = { id: "minimax-code", system: overriddenMinimaxPrompt };
                  } else {
                    effectiveUseMinimaxPrompt = false;
                  }
                }
              }
            }
            let triedFreebuff = false;
            const tryFreebuffForMinimax = async (reasonLabel) => {
              triedFreebuff = true;
              const fbMgr = this.getFreebuffProviderManager();
              const fbAcct = typeof fbMgr.getReadyAccount === "function" ? fbMgr.getReadyAccount() : fbMgr.getRawAccount();
              if (!fbAcct) return false;
              if (fbMgr.getActiveCatalog(fbAcct.id)?.source === "fallback") {
                await fbMgr.refreshCatalog(fbAcct.id).catch(() => {});
              }
              const fbModel =
                typeof fbMgr.findMatchingModel === "function"
                  ? fbMgr.findMatchingModel(fbAcct.id, parsedVariant.modelId, this.getFreebuffEnabledModels())
                  : null;
              if (!fbModel) return false;
              const fbModelKey = String(fbModel.key || fbModel.id || "").trim();
              if (!fbModelKey) return false;
              const fbResult = await personaMod.handleFreebuffProxyRequest({
                reqUrl: req.url || "/",
                reqBody,
                reqObj: parsedReqObj,
                persona: minimaxPersona,
                modelId: fbModelKey,
                freebuffMgr: fbMgr,
                accountId: fbAcct.id,
                thinkingLevel: pSettings.thinkingLevel,
                conversationId,
                req,
                res,
                skipWriteOnStatus: [401, 402, 403, 409, 410, 429, 500, 502, 503, 504],
                attempt: 1,
                onDebugError: this.makeDebugErrorEmitter({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "freebuff",
                  backend: "freebuff",
                  model: fbModelKey,
                  account: fbAcct.id || "",
                }),
              });
              if (res.writableEnded || res.destroyed || fbResult?.statusCode === 200) {
                this.recordLastRoute(conversationId, {
                  model: fbModel.displayName || fbModelKey,
                  provider: "freebuff",
                  personaId: persona?.id || "raw",
                  thinkingLevel: pSettings.thinkingLevel || personaMod.getDefaultThinkingLevel(persona, parsedVariant.modelId),
                  role: requestRole,
                });
                return true;
              }
              this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "freebuff",
                backend: "freebuff",
                model: fbModelKey,
                account: fbAcct.id || "",
                statusCode: fbResult?.statusCode || 502,
                code: `FREEBUFF_${reasonLabel.toUpperCase()}_FALLBACK`,
                error: fbResult?.error || `Freebuff ${reasonLabel} unavailable; falling back to MiniMax`,
                detail: fbResult?.detail || "",
                phase: "retry",
                attempt: 1,
                retryable: true,
              });
              return false;
            };
            if (/^deepseek/i.test(parsedVariant.modelId)) {
              const handled = await tryFreebuffForMinimax("DeepSeek");
              if (handled) return;
            }
            const loginMgr = this.getMinimaxLoginManager();
            const candidates = await loginMgr.getCandidateAccounts(pSettings.region);
            if (candidates.length === 0 && pSettings.apiKey) {
              candidates.push({
                id: "__legacy_key__",
                authMode: "api-key",
                apiKey: pSettings.apiKey,
                region: pSettings.region,
                apiBaseUrl: pSettings.apiBaseUrl,
              });
            }
            if (candidates.length === 0) {
              if (!triedFreebuff && this.getFallbackConfig().enabled) {
                const handled = await tryFreebuffForMinimax("spillover");
                if (handled) return;
              }
              const poolStatus =
                typeof loginMgr.getPoolStatus === "function" ? loginMgr.getPoolStatus(pSettings.region) : null;
              if (poolStatus && poolStatus.totalPooled > 0) {
                const pooledAccounts =
                  typeof loginMgr.listAccounts === "function"
                    ? (loginMgr.listAccounts(pSettings.region)?.accounts || []).filter((a) => a.inPool !== false)
                    : [];
                const allAuthExpired =
                  poolStatus.reason === "auth_expired" ||
                  (pooledAccounts.length > 0 &&
                    pooledAccounts.every((a) => a.inCooldown && a.cooldownReason === "auth_expired"));
                if (allAuthExpired) {
                  const expiredReasons = [
                    ...new Set(
                      pooledAccounts
                        .map((a) => (typeof a?.authExpiredReason === "string" ? a.authExpiredReason.trim() : ""))
                        .filter(Boolean)
                    ),
                  ];
                  const reasonSummary =
                    expiredReasons.length > 0
                      ? expiredReasons.join("; ")
                      : typeof poolStatus?.authExpiredReason === "string" && poolStatus.authExpiredReason.trim()
                        ? poolStatus.authExpiredReason.trim()
                        : "";
                  const errMsg = reasonSummary
                    ? `All MiniMax accounts have expired authentication (${reasonSummary}). Re-authenticate in Settings > Accounts.`
                    : "All MiniMax accounts returned HTTP 401 (invalid access token). Re-authenticate in Settings > Accounts.";
                  const ev = this.recordDebugError({
                    conversationId,
                    provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                    backend: "minimax",
                    model: parsedVariant.modelId,
                    account: "",
                    statusCode: 401,
                    code: "MINIMAX_AUTH_EXPIRED",
                    error: errMsg,
                    detail: JSON.stringify(poolStatus),
                    phase: "fatal",
                    attempt: 0,
                    retryable: false,
                  });
                  res.writeHead(400, {
                    "Content-Type": "application/json",
                    ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                  });
                  res.end(
                    JSON.stringify({
                      error: {
                        code: 400,
                        message: errMsg,
                        status: "FAILED_PRECONDITION",
                      },
                      errorKind: "auth_expired",
                      errorCode: "MINIMAX_AUTH_EXPIRED",
                      ...(reasonSummary ? { authExpiredReason: reasonSummary } : {}),
                      poolStatus,
                    })
                  );
                  return;
                }
                const isExhausted = poolStatus.reason === "quota_exhausted";
                const rawRetrySec = Math.max(1, Math.ceil((poolStatus.retryAfterMs || 10_000) / 1000));
                const retryAfterSec = isExhausted ? rawRetrySec : Math.min(15, rawRetrySec);
                const errMsg = isExhausted
                  ? `All MiniMax accounts are quota-exhausted (${poolStatus.exhaustedCount}/${poolStatus.totalPooled}). Wait for quota reset or add/upgrade an account.`
                  : `All MiniMax accounts are temporarily in cooldown (${poolStatus.coolingCount}/${poolStatus.totalPooled}). Retry in ${retryAfterSec}s.`;
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                  backend: "minimax",
                  model: parsedVariant.modelId,
                  account: "",
                  statusCode: 429,
                  code: isExhausted ? "MINIMAX_POOL_QUOTA_EXHAUSTED" : "MINIMAX_POOL_COOLDOWN",
                  error: errMsg,
                  detail: JSON.stringify(poolStatus),
                  phase: "fatal",
                  attempt: 0,
                  retryable: !isExhausted,
                });
                res.writeHead(429, {
                  "Content-Type": "application/json",
                  "Retry-After": String(retryAfterSec),
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(
                  JSON.stringify({
                    error: errMsg,
                    errorKind: poolStatus.reason || "rate_limit",
                    retryAfterSec,
                    poolStatus,
                  })
                );
                return;
              }
              const signInErr = "MiniMax account is not signed in. Sign in with MiniMax in Settings -> Accounts.";
              const ev = this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                backend: "minimax",
                model: parsedVariant.modelId,
                account: "",
                statusCode: 401,
                code: "MINIMAX_NOT_SIGNED_IN",
                error: signInErr,
                detail: "",
                phase: "fatal",
                attempt: 1,
                retryable: false,
              });
              res.writeHead(400, {
                "Content-Type": "application/json",
                ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
              });
              res.end(
                JSON.stringify({
                  error: {
                    code: 400,
                    message: signInErr,
                    status: "FAILED_PRECONDITION",
                  },
                  errorKind: "not_signed_in",
                  errorCode: "MINIMAX_NOT_SIGNED_IN",
                })
              );
              return;
            }
            let authFailedCount = 0;
            const minimaxTransientRetries = new Map();
            const callMinimaxSafe = async (acct, accessToken, attemptNum) => {
              try {
                return await personaMod.handleMinimaxProxyRequest({
                  reqUrl: req.url || "/",
                  reqBody,
                  reqObj: parsedReqObj,
                  persona: minimaxPersona,
                  modelId: parsedVariant.modelId,
                  authMode: acct.authMode,
                  accessToken,
                  apiKey: acct.apiKey || "",
                  region: acct.region || pSettings.region,
                  apiBaseUrl: acct.apiBaseUrl || pSettings.apiBaseUrl,
                  req,
                  res: wrapResWithSwarmFanoutClamp(res, this.getSwarmMaxFanout()),
                  thinkingLevel: pSettings.thinkingLevel,
                  useMinimaxCodePrompt: effectiveUseMinimaxPrompt,
                  useMinimaxCodeToolDefs: pSettings.useMinimaxCodeToolDefs,
                  conversationId,
                  accountId: acct.id || "",
                  role: requestRole,
                  skipWriteOnStatus: MINIMAX_SKIP_WRITE_STATUSES,
                  attempt: attemptNum,
                  onDebugError: this.makeDebugErrorEmitter({
                    conversationId,
                    provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                    backend: "minimax",
                    model: parsedVariant.modelId,
                    account: acct.id || "",
                  }),
                });
              } catch (err) {
                return {
                  statusCode: 502,
                  retryable: true,
                  networkError: true,
                  errorCode: err?.code ? String(err.code) : "NETWORK_ERROR",
                  errorKind: "network_error",
                  detail: String(err?.message || err),
                };
              }
            };
            for (let i = 0; i < candidates.length; i += 1) {
              if (res.destroyed || res.writableEnded) return;
              const acct = candidates[i];
              const isLast = i === candidates.length - 1;
              let accessToken = acct.accessToken || "";
              const prevTransientCount = minimaxTransientRetries.get(acct.id || String(i)) || 0;
              let result = await callMinimaxSafe(acct, accessToken, i + 1 + prevTransientCount);
              let refreshErr = null;
              let refreshedTokenTried = false;
              if (
                !res.destroyed &&
                !res.writableEnded &&
                result?.retryable &&
                result.statusCode === 401 &&
                acct.authMode === "oauth" &&
                acct.id &&
                acct.id !== "__legacy_key__"
              ) {
                try {
                  const refreshed = await loginMgr.forceRefreshAccount(acct.id);
                  if (refreshed?.accessToken && !res.destroyed && !res.writableEnded) {
                    this.recordDebugError({
                      conversationId,
                      provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                      backend: "minimax",
                      model: parsedVariant.modelId,
                      account: acct.id || "",
                      statusCode: 401,
                      code: "MINIMAX_OAUTH_REFRESH_RETRY",
                      error: "MiniMax OAuth 401; refreshed token and retrying",
                      detail: result.detail || "",
                      phase: "retry",
                      attempt: i + 1 + prevTransientCount,
                      retryable: true,
                    });
                    accessToken = refreshed.accessToken;
                    refreshedTokenTried = true;
                    result = await callMinimaxSafe(
                      { ...acct, region: refreshed.region || acct.region },
                      accessToken,
                      i + 1 + prevTransientCount
                    );
                  }
                } catch (err) {
                  refreshErr = err;
                }
              }
              const isExplicitRefreshReject = Boolean(
                refreshErr &&
                  (refreshErr.code === "invalid_grant" ||
                    refreshErr.code === "unauthorized_client" ||
                    refreshErr.code === "access_denied" ||
                    refreshErr.status === 400 ||
                    refreshErr.statusCode === 400 ||
                    refreshErr.status === 401 ||
                    refreshErr.statusCode === 401)
              );
              const isTransientOAuth401 =
                result?.statusCode === 401 &&
                acct.authMode === "oauth" &&
                acct.id &&
                acct.id !== "__legacy_key__" &&
                !refreshedTokenTried &&
                !isExplicitRefreshReject;
              if (result?.statusCode === 401 && !isTransientOAuth401) {
                authFailedCount += 1;
              }
              const isTransientResult = Boolean(
                !res.writableEnded &&
                  !res.headersSent &&
                  !result?.aborted &&
                  isTransientMinimaxResult(result)
              );
              const canRetryMinimaxSameAccount = Boolean(
                isLast &&
                  isTransientResult &&
                  prevTransientCount < MINIMAX_TRANSIENT_MAX_RETRIES
              );
              if (
                !result?.retryable &&
                !isTransientResult &&
                (res.writableEnded || result?.statusCode === 200) &&
                i > 0 &&
                acct.id &&
                acct.id !== "__legacy_key__" &&
                typeof loginMgr.setActiveAccount === "function"
              ) {
                try {
                  loginMgr.setActiveAccount(acct.id);
                } catch {}
              }
              if ((result?.retryable || isTransientResult) && !isLast) {
                if ((result.statusCode === 429 || result.statusCode === 401 || result.statusCode === 402) && acct.id && acct.id !== "__legacy_key__") {
                  if (isTransientOAuth401) {
                    loginMgr.markAccountCooldown(acct.id, 15_000, {
                      reason: "rate_limit",
                      errorCode: refreshErr?.code || result.errorCode || "oauth_refresh_transient",
                    });
                  } else {
                    loginMgr.markAccountCooldown(acct.id, result.retryAfterMs, {
                      reason: result.statusCode === 401 ? "auth_expired" : result.errorKind || "",
                      errorCode: result.errorCode || "",
                    });
                  }
                }
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                  backend: "minimax",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: result.errorCode ? `HTTP_${result.statusCode || 502}_${result.errorCode}` : `HTTP_${result.statusCode || 502}`,
                  error: `MiniMax HTTP ${result.statusCode || 502}; rotating to next account`,
                  detail: result.detail || "",
                  phase: "retry",
                  attempt: i + 1 + prevTransientCount,
                  retryable: true,
                });
                if (isTransientResult) {
                  const stillConnected = await this.waitWithDisconnectAbort(res, 200);
                  if (!stillConnected) return;
                }
                continue;
              }
              if (canRetryMinimaxSameAccount) {
                const retryKey = acct.id || String(i);
                const nextRetryNum = prevTransientCount + 1;
                minimaxTransientRetries.set(retryKey, nextRetryNum);
                const backoffMs = nextRetryNum === 1 ? 400 : 1_000;
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                  backend: "minimax",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result?.statusCode || 502,
                  code: result?.errorCode ? `MINIMAX_TRANSIENT_${result.errorCode}` : "MINIMAX_TRANSIENT_RETRY",
                  error: `MiniMax transient error (HTTP ${result?.statusCode || 502}); retrying same account (${nextRetryNum}/${MINIMAX_TRANSIENT_MAX_RETRIES}) after ${backoffMs}ms`,
                  detail: result?.detail || "",
                  phase: "retry",
                  attempt: i + 1 + prevTransientCount,
                  retryable: true,
                });
                const stillConnected = await this.waitWithDisconnectAbort(res, backoffMs);
                if (!stillConnected) return;
                i -= 1;
                continue;
              }
              if ((result?.retryable || isTransientResult) && isLast && !res.writableEnded && !res.headersSent) {
                if ((result.statusCode === 429 || result.statusCode === 401 || result.statusCode === 402) && acct.id && acct.id !== "__legacy_key__") {
                  if (isTransientOAuth401) {
                    loginMgr.markAccountCooldown(acct.id, 15_000, {
                      reason: "rate_limit",
                      errorCode: refreshErr?.code || result.errorCode || "oauth_refresh_transient",
                    });
                  } else {
                    loginMgr.markAccountCooldown(acct.id, result.retryAfterMs, {
                      reason: result.statusCode === 401 ? "auth_expired" : result.errorKind || "",
                      errorCode: result.errorCode || "",
                    });
                  }
                }
                if (!triedFreebuff && this.getFallbackConfig().enabled) {
                  const handled = await tryFreebuffForMinimax("spillover");
                  if (handled) return;
                }
                if (result.wafBlocked) {
                  const errMsg = "MiniMax upstream blocked by Aliyun WAF (HTTP 405). Retry or switch model.";
                  const ev = this.recordDebugError({
                    conversationId,
                    provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                    backend: "minimax",
                    model: parsedVariant.modelId,
                    account: acct.id || "",
                    statusCode: 503,
                    code: "MINIMAX_WAF_BLOCKED",
                    error: errMsg,
                    detail: result.detail || "",
                    phase: "fatal",
                    attempt: i + 1,
                    retryable: true,
                  });
                  res.writeHead(503, {
                    "Content-Type": "application/json",
                    ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                  });
                  res.end(
                    JSON.stringify({
                      error: errMsg,
                      wafBlocked: true,
                      upstreamStatus: result.statusCode || 405,
                    })
                  );
                } else if (authFailedCount === candidates.length) {
                  const errMsg =
                    "All MiniMax accounts returned HTTP 401 (invalid access token). Re-authenticate in Settings > Accounts.";
                  const ev = this.recordDebugError({
                    conversationId,
                    provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                    backend: "minimax",
                    model: parsedVariant.modelId,
                    account: acct.id || "",
                    statusCode: 401,
                    code: "MINIMAX_AUTH_EXPIRED",
                    error: errMsg,
                    detail: result.detail || "",
                    phase: "fatal",
                    attempt: i + 1,
                    retryable: false,
                  });
                  res.writeHead(400, {
                    "Content-Type": "application/json",
                    ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                  });
                  res.end(
                    JSON.stringify({
                      error: {
                        code: 400,
                        message: errMsg,
                        status: "FAILED_PRECONDITION",
                      },
                      errorKind: "auth_expired",
                      errorCode: "MINIMAX_AUTH_EXPIRED",
                      detail: result.detail || "",
                      authFailedCount,
                      totalCandidates: candidates.length,
                    })
                  );
                } else {
                  const errMsg = `MiniMax upstream returned HTTP ${result.statusCode}`;
                  const ev = this.recordDebugError({
                    conversationId,
                    provider: persona && isKaliPersona(persona) ? "kali" : "minimax",
                    backend: "minimax",
                    model: parsedVariant.modelId,
                    account: acct.id || "",
                    statusCode: result.statusCode || 502,
                    code: `HTTP_${result.statusCode || 502}`,
                    error: errMsg,
                    detail: result.detail || "",
                    phase: "fatal",
                    attempt: i + 1,
                    retryable: true,
                  });
                  const retryAfterSec =
                    result.statusCode === 429 && Number.isFinite(result.retryAfterMs) && result.retryAfterMs > 0
                      ? Math.max(1, Math.ceil(result.retryAfterMs / 1000))
                      : 0;
                  res.writeHead(result.statusCode || 502, {
                    "Content-Type": "application/json",
                    ...(retryAfterSec > 0 ? { "Retry-After": String(retryAfterSec) } : {}),
                    ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                  });
                  res.end(
                    JSON.stringify({
                      error: errMsg,
                      detail: result.detail || "",
                      ...(result.errorKind ? { errorKind: result.errorKind } : {}),
                      ...(result.errorCode ? { errorCode: result.errorCode } : {}),
                      ...(retryAfterSec > 0 ? { retryAfterSec } : {}),
                    })
                  );
                }
              }
              this.recordLastRoute(conversationId, {
                model: result?.modelVersion || personaMod.normalizeMinimaxModelId(parsedVariant.modelId),
                provider: "minimax",
                personaId: persona?.id || "raw",
                thinkingLevel:
                  pSettings.thinkingLevel ||
                  personaMod.getDefaultThinkingLevel(persona, personaMod.normalizeMinimaxModelId(parsedVariant.modelId)),
                role: requestRole,
              });
              return;
            }
            return;
          }
          const isRawClaude = parsedVariant.personaId === "raw" && parsedVariant.backend === "claude";
          if ((isRawClaude || persona) && parsedVariant.backend === "claude") {
            let claudePersona = persona;
            if (!claudePersona) {
              const defaultClaudePrompt =
                typeof toolCompat?.CLAUDE_CODE_DEFAULT_SYSTEM_PROMPT === "string"
                  ? toolCompat.CLAUDE_CODE_DEFAULT_SYSTEM_PROMPT
                  : "";
              if (defaultClaudePrompt) {
                const overriddenClaudePrompt = applySystemPromptOverrides("claude", defaultClaudePrompt, {
                  storePath: this.systemPromptsPath,
                });
                if (overriddenClaudePrompt !== defaultClaudePrompt) {
                  claudePersona = { id: "claude-code", system: overriddenClaudePrompt };
                }
              }
            }
            const claudeMgr = this.getClaudeProviderManager();
            const claudeCandidates = claudeMgr.getCandidates();
            if (claudeCandidates.length === 0) {
              const errMsg = "Claude account is not connected. Add one in Settings -> Accounts.";
              const ev = this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "claude",
                backend: "claude",
                model: parsedVariant.modelId,
                account: "",
                statusCode: 401,
                code: "CLAUDE_NOT_CONNECTED",
                error: errMsg,
                detail: "",
                phase: "fatal",
                attempt: 1,
                retryable: false,
              });
              res.writeHead(401, {
                "Content-Type": "application/json",
                ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
              });
              res.end(JSON.stringify({ error: errMsg }));
              return;
            }
            for (let i = 0; i < claudeCandidates.length; i += 1) {
              if (res.destroyed || res.writableEnded) return;
              const acct = claudeCandidates[i];
              const isLast = i === claudeCandidates.length - 1;
              const result = await personaMod.handleClaudeProxyRequest({
                reqUrl: req.url || "/",
                reqBody,
                reqObj: parsedReqObj,
                persona: claudePersona,
                modelId: parsedVariant.modelId,
                authMode: acct.authMode,
                accessToken: acct.accessToken || "",
                apiKey: acct.apiKey || "",
                thinkingLevel: pSettings.thinkingLevel,
                conversationId,
                req,
                res: wrapResWithSwarmFanoutClamp(res, this.getSwarmMaxFanout()),
                skipWriteOnStatus: isLast ? [] : [429, 401],
                attempt: i + 1,
                onDebugError: this.makeDebugErrorEmitter({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "claude",
                  backend: "claude",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                }),
              });
              if (result?.retryable && !isLast) {
                if (result.statusCode === 429 || result.statusCode === 401) {
                  claudeMgr.markCooldown(acct.id, result.retryAfterMs);
                }
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "claude",
                  backend: "claude",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: `Claude HTTP ${result.statusCode || 502}; rotating to next account`,
                  detail: result.detail || "",
                  phase: "retry",
                  attempt: i + 1,
                  retryable: true,
                });
                continue;
              }
              if (result?.retryable && isLast && !res.writableEnded && !res.headersSent) {
                const errMsg = `Claude upstream returned HTTP ${result.statusCode}`;
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "claude",
                  backend: "claude",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: errMsg,
                  detail: result.detail || "",
                  phase: "fatal",
                  attempt: i + 1,
                  retryable: true,
                });
                res.writeHead(result.statusCode || 502, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(
                  JSON.stringify({
                    error: errMsg,
                    detail: result.detail || "",
                  })
                );
              }
              this.recordLastRoute(conversationId, {
                model: result?.modelVersion || parsedVariant.modelId,
                provider: "claude",
                personaId: persona?.id || "raw",
                thinkingLevel: pSettings.thinkingLevel || personaMod.getDefaultThinkingLevel(persona, parsedVariant.modelId),
                role: requestRole,
              });
              return;
            }
            return;
          }
          const isRawAiStudio = parsedVariant.personaId === "raw" && parsedVariant.backend === "aistudio";
          if ((isRawAiStudio || persona) && parsedVariant.backend === "aistudio") {
            if (isRawAiStudio && !persona) {
              const geminiSysRes = applySystemPromptOverridesToGeminiBody("gemini", reqBody, {
                parsed: parsedReqObj,
                storePath: this.systemPromptsPath,
              });
              if (geminiSysRes.changed) {
                reqBody = geminiSysRes.body;
                parsedReqObj = geminiSysRes.parsed;
              }
            }
            const aisMgr = this.getAiStudioProviderManager();
            const aisCandidates = aisMgr.getCandidates();
            if (aisCandidates.length === 0) {
              const errMsg = "AI Studio account is not connected. Sign in with Google in Settings -> Accounts.";
              const ev = this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "aistudio",
                backend: "aistudio",
                model: parsedVariant.modelId,
                account: "",
                statusCode: 401,
                code: "AISTUDIO_NOT_CONNECTED",
                error: errMsg,
                detail: "",
                phase: "fatal",
                attempt: 1,
                retryable: false,
              });
              res.writeHead(401, {
                "Content-Type": "application/json",
                ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
              });
              res.end(JSON.stringify({ error: errMsg }));
              return;
            }
            for (let i = 0; i < aisCandidates.length; i += 1) {
              if (res.destroyed || res.writableEnded) return;
              const acct = aisCandidates[i];
              const isLast = i === aisCandidates.length - 1;
              const aisUsageTap = wrapResWithAiStudioUsageTap(
                wrapResWithSwarmFanoutClamp(res, this.getSwarmMaxFanout()),
                (usageMeta) => {
                  this.recordAiStudioUsage({
                    accountId: acct.id || "",
                    model: parsedVariant.modelId,
                    personaId: persona?.id || "raw",
                    role: requestRole,
                    usage: usageMeta,
                  });
                }
              );
              const result = await personaMod.handleAiStudioProxyRequest({
                reqUrl: req.url || "/",
                reqBody,
                reqObj: parsedReqObj,
                persona,
                modelId: parsedVariant.modelId,
                authMode: acct.authMode || "browser-session",
                accessToken: acct.accessToken || "",
                apiKey: acct.apiKey || "",
                cookies: acct.cookies || null,
                webApiKey: acct.webApiKey || "",
                authUser: acct.authUser || "0",
                aiStudioUpstream: process.env.AGY_UPSTREAM_AISTUDIO || "",
                cdpBaseUrl: process.env.AGY_AISTUDIO_CDP_URL || personaMod.DEFAULT_AISTUDIO_CDP_URL || "http://127.0.0.1:9222",
                thinkingLevel: pSettings.thinkingLevel,
                req,
                res: aisUsageTap,
                skipWriteOnStatus: isLast ? [] : [429, 401],
                attempt: i + 1,
                onDebugError: this.makeDebugErrorEmitter({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "aistudio",
                  backend: "aistudio",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                }),
              });
              if (result?.usage && !aisUsageTap._aisUsageRecorded) {
                this.recordAiStudioUsage({
                  accountId: acct.id || "",
                  model: result?.modelVersion || parsedVariant.modelId,
                  personaId: persona?.id || "raw",
                  role: requestRole,
                  usage: result.usage,
                });
              }
              if (result?.retryable && !isLast) {
                if (result.statusCode === 429 || result.statusCode === 401) {
                  aisMgr.markCooldown(acct.id, result.retryAfterMs);
                }
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "aistudio",
                  backend: "aistudio",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: `AI Studio HTTP ${result.statusCode || 502}; rotating to next account`,
                  detail: result.detail || "",
                  phase: "retry",
                  attempt: i + 1,
                  retryable: true,
                });
                continue;
              }
              if (result?.retryable && isLast && !res.writableEnded && !res.headersSent) {
                const errMsg = result.error || `AI Studio upstream returned HTTP ${result.statusCode}`;
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "aistudio",
                  backend: "aistudio",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: errMsg,
                  detail: result.detail || "",
                  phase: "fatal",
                  attempt: i + 1,
                  retryable: true,
                });
                res.writeHead(result.statusCode || 502, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(
                  JSON.stringify({
                    error: errMsg,
                    detail: result.detail || "",
                  })
                );
              }
              this.recordLastRoute(conversationId, {
                model: result?.modelVersion || parsedVariant.modelId,
                provider: "aistudio",
                personaId: persona?.id || "raw",
                thinkingLevel: pSettings.thinkingLevel || "",
                role: requestRole,
              });
              return;
            }
            return;
          }
          const isRawGeminiWeb = parsedVariant.personaId === "raw" && parsedVariant.backend === "geminiweb";
          if ((isRawGeminiWeb || persona) && parsedVariant.backend === "geminiweb") {
            const gwMgr = this.getGeminiWebProviderManager();
            const gwCandidates = gwMgr.getCandidates();
            if (gwCandidates.length === 0) {
              const errMsg = "Gemini Web account is not connected. Sign in with Gemini Web in Settings -> Accounts.";
              const ev = this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "geminiweb",
                backend: "geminiweb",
                model: parsedVariant.modelId,
                account: "",
                statusCode: 401,
                code: "GEMINIWEB_NOT_CONNECTED",
                error: errMsg,
                detail: "",
                phase: "fatal",
                attempt: 1,
                retryable: false,
              });
              res.writeHead(401, {
                "Content-Type": "application/json",
                ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
              });
              res.end(JSON.stringify({ error: errMsg }));
              return;
            }
            for (let i = 0; i < gwCandidates.length; i += 1) {
              if (res.destroyed || res.writableEnded) return;
              const acct = gwCandidates[i];
              const isLast = i === gwCandidates.length - 1;
              const result = await personaMod.handleGeminiWebProxyRequest({
                reqUrl: req.url || "/",
                reqBody,
                reqObj: parsedReqObj,
                persona,
                modelId: parsedVariant.modelId,
                cookies: acct.cookies || null,
                conversationId,
                workspaceDir: process.cwd(),
                cdpBaseUrl:
                  process.env.AGY_GEMINIWEB_CDP_URL ||
                  process.env.AGY_AISTUDIO_CDP_URL ||
                  personaMod.DEFAULT_GEMINI_WEB_CDP_URL ||
                  "http://127.0.0.1:9222",
                req,
                res: wrapResWithSwarmFanoutClamp(res, this.getSwarmMaxFanout()),
                skipWriteOnStatus: isLast ? [] : [429, 401],
                attempt: i + 1,
                onDebugError: this.makeDebugErrorEmitter({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "geminiweb",
                  backend: "geminiweb",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                }),
              });
              if (result?.retryable && !isLast) {
                if (result.statusCode === 429 || result.statusCode === 401) {
                  gwMgr.markCooldown(acct.id, result.retryAfterMs);
                }
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "geminiweb",
                  backend: "geminiweb",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: `Gemini Web HTTP ${result.statusCode || 502}; rotating to next account`,
                  detail: result.detail || "",
                  phase: "retry",
                  attempt: i + 1,
                  retryable: true,
                });
                continue;
              }
              if (result?.retryable && isLast && !res.writableEnded && !res.headersSent) {
                const errMsg = `Gemini Web upstream returned HTTP ${result.statusCode}`;
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "geminiweb",
                  backend: "geminiweb",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: errMsg,
                  detail: result.detail || "",
                  phase: "fatal",
                  attempt: i + 1,
                  retryable: true,
                });
                res.writeHead(result.statusCode || 502, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(
                  JSON.stringify({
                    error: errMsg,
                    detail: result.detail || "",
                  })
                );
              }
              this.recordLastRoute(conversationId, {
                model: result?.modelVersion || parsedVariant.modelId,
                provider: "geminiweb",
                personaId: persona?.id || "raw",
                thinkingLevel: pSettings.thinkingLevel || "",
                role: requestRole,
              });
              return;
            }
            return;
          }
          const isRawChatGpt = parsedVariant.personaId === "raw" && parsedVariant.backend === "chatgpt";
          if ((isRawChatGpt || persona) && parsedVariant.backend === "chatgpt") {
            const cgMgr = this.getChatGptProviderManager();
            const cgCandidates = cgMgr.getCandidates();
            if (cgCandidates.length === 0) {
              const errMsg = "ChatGPT account is not connected. Sign in with ChatGPT or sync COS in Settings -> Accounts.";
              const ev = this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "chatgpt",
                backend: "chatgpt",
                model: parsedVariant.modelId,
                account: "",
                statusCode: 401,
                code: "CHATGPT_NOT_CONNECTED",
                error: errMsg,
                detail: "",
                phase: "fatal",
                attempt: 1,
                retryable: false,
              });
              res.writeHead(401, {
                "Content-Type": "application/json",
                ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
              });
              res.end(JSON.stringify({ error: errMsg }));
              return;
            }
            for (let i = 0; i < cgCandidates.length; i += 1) {
              if (res.destroyed || res.writableEnded) return;
              const acct = cgCandidates[i];
              const isLast = i === cgCandidates.length - 1;
              const result = await chatgptCos.handleChatGptProxyRequest({
                reqUrl: req.url || "/",
                reqObj: parsedReqObj,
                modelId: parsedVariant.modelId,
                account: acct,
                conversationId,
                workspaceDir: process.cwd(),
                thinkingLevel: pSettings.thinkingLevel || "",
                personaId: persona?.id || "raw",
                role: requestRole,
                clientReq: req,
                res: wrapResWithSwarmFanoutClamp(res, this.getSwarmMaxFanout()),
                usageLogPath: path.join(getAgenticConfigDir(), "minimax-usage.jsonl"),
                skipWriteOnStatus: isLast ? [] : [429, 401, 403],
                attempt: i + 1,
                onDebugError: this.makeDebugErrorEmitter({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "chatgpt",
                  backend: "chatgpt",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                }),
              });
              if (result?.retryable && !isLast) {
                if (result.statusCode === 429 || result.statusCode === 401 || result.statusCode === 403) {
                  cgMgr.markCooldown(
                    acct.id,
                    result.retryAfterMs || (result.statusCode === 403 ? 5 * 60_000 : 60_000)
                  );
                }
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "chatgpt",
                  backend: "chatgpt",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: result.statusCode === 403 ? "CHATGPT_FORBIDDEN" : `HTTP_${result.statusCode || 502}`,
                  error: `ChatGPT HTTP ${result.statusCode || 502}; rotating to next account`,
                  detail: result.detail || "",
                  phase: "retry",
                  attempt: i + 1,
                  retryable: true,
                });
                continue;
              }
              if (result?.statusCode === 403 && isLast && acct.id) {
                cgMgr.markCooldown(acct.id, result.retryAfterMs || 5 * 60_000);
              }
              if (result?.retryable && isLast && !res.writableEnded && !res.headersSent) {
                const errMsg = `ChatGPT upstream returned HTTP ${result.statusCode}`;
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "chatgpt",
                  backend: "chatgpt",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: result.statusCode === 403 ? "CHATGPT_FORBIDDEN" : `HTTP_${result.statusCode || 502}`,
                  error: errMsg,
                  detail: result.detail || "",
                  phase: "fatal",
                  attempt: i + 1,
                  retryable: true,
                });
                res.writeHead(result.statusCode || 502, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(
                  JSON.stringify({
                    error: errMsg,
                    detail: result.detail || "",
                  })
                );
              }
              this.recordLastRoute(conversationId, {
                model: parsedVariant.modelId,
                provider: "chatgpt",
                personaId: persona?.id || "raw",
                thinkingLevel: pSettings.thinkingLevel || "",
                role: requestRole,
              });
              return;
            }
            return;
          }
          const isRawOpencode = parsedVariant.personaId === "raw" && parsedVariant.backend === "opencode";
          if ((isRawOpencode || persona) && parsedVariant.backend === "opencode") {
            const ocMgr = this.getOpencodeProviderManager();
            const entry = ocMgr.getCatalogEntry(parsedVariant.modelId);
            const freeEnabled = this.getOpencodeFreeModelsEnabled();
            const freeAllowed =
              freeEnabled ||
              this.getOpencodeEnabledModels().includes(String(parsedVariant.modelId || "").trim().toLowerCase());
            if (entry?.isFree && !freeAllowed) {
              res.writeHead(403, { "Content-Type": "application/json" });
              res.end(JSON.stringify({ error: "OpenCode free models are disabled. Enable them in Settings -> Models." }));
              return;
            }
            const ocCandidates = ocMgr.getCandidates();
            if (ocCandidates.length === 0) {
              if (entry?.isFree && freeAllowed) {
                ocCandidates.push({ id: "__opencode_public__", apiKey: "public", source: "public" });
              } else {
                const errMsg = "OpenCode account is not connected. Add one in Settings -> Accounts.";
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "opencode",
                  backend: "opencode",
                  model: parsedVariant.modelId,
                  account: "",
                  statusCode: 401,
                  code: "OPENCODE_NOT_CONNECTED",
                  error: errMsg,
                  detail: "",
                  phase: "fatal",
                  attempt: 1,
                  retryable: false,
                });
                res.writeHead(401, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(JSON.stringify({ error: errMsg }));
                return;
              }
            }
            for (let i = 0; i < ocCandidates.length; i += 1) {
              if (res.destroyed || res.writableEnded) return;
              const acct = ocCandidates[i];
              const isLast = i === ocCandidates.length - 1;
              const result = await personaMod.handleOpencodeProxyRequest({
                reqUrl: req.url || "/",
                reqBody,
                reqObj: parsedReqObj,
                persona,
                modelId: parsedVariant.modelId,
                catalogEntry: entry,
                apiKey: acct.apiKey || "public",
                thinkingLevel: pSettings.thinkingLevel,
                conversationId,
                req,
                res: wrapResWithSwarmFanoutClamp(res, this.getSwarmMaxFanout()),
                skipWriteOnStatus: isLast ? [] : [429, 401],
                attempt: i + 1,
                onDebugError: this.makeDebugErrorEmitter({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "opencode",
                  backend: "opencode",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                }),
              });
              if (result?.retryable && !isLast) {
                if ((result.statusCode === 429 || result.statusCode === 401) && acct.id && acct.id !== "__opencode_public__" && acct.id !== "__opencode_env__") {
                  ocMgr.markCooldown(acct.id, result.retryAfterMs);
                }
                this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "opencode",
                  backend: "opencode",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: `OpenCode HTTP ${result.statusCode || 502}; rotating to next account`,
                  detail: result.detail || "",
                  phase: "retry",
                  attempt: i + 1,
                  retryable: true,
                });
                continue;
              }
              if (result?.retryable && isLast && !res.writableEnded && !res.headersSent) {
                const errMsg = `OpenCode upstream returned HTTP ${result.statusCode}`;
                const ev = this.recordDebugError({
                  conversationId,
                  provider: persona && isKaliPersona(persona) ? "kali" : "opencode",
                  backend: "opencode",
                  model: parsedVariant.modelId,
                  account: acct.id || "",
                  statusCode: result.statusCode || 502,
                  code: `HTTP_${result.statusCode || 502}`,
                  error: errMsg,
                  detail: result.detail || "",
                  phase: "fatal",
                  attempt: i + 1,
                  retryable: true,
                });
                res.writeHead(result.statusCode || 502, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(
                  JSON.stringify({
                    error: errMsg,
                    detail: result.detail || "",
                  })
                );
              }
              this.recordLastRoute(conversationId, {
                model: result?.modelVersion || parsedVariant.modelId,
                provider: "opencode",
                personaId: persona?.id || "raw",
                thinkingLevel: pSettings.thinkingLevel || personaMod.getDefaultThinkingLevel(persona, parsedVariant.modelId),
                role: requestRole,
              });
              return;
            }
            return;
          }
          const isRawFreebuff = parsedVariant.personaId === "raw" && parsedVariant.backend === "freebuff";
          if ((isRawFreebuff || persona) && parsedVariant.backend === "freebuff") {
            const fbMgr = this.getFreebuffProviderManager();
            const fbAcct = typeof fbMgr.getReadyAccount === "function" ? fbMgr.getReadyAccount() || fbMgr.getRawAccount() : fbMgr.getRawAccount();
            if (!fbAcct) {
              const fbErr = "Freebuff account is not connected. Add one in Settings -> Accounts.";
              const ev = this.recordDebugError({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "freebuff",
                backend: "freebuff",
                model: parsedVariant.modelId,
                account: "",
                statusCode: 401,
                code: "FREEBUFF_NOT_CONNECTED",
                error: fbErr,
                detail: "",
                phase: "fatal",
                attempt: 1,
                retryable: false,
              });
              res.writeHead(401, {
                "Content-Type": "application/json",
                ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
              });
              res.end(JSON.stringify({ error: fbErr }));
              return;
            }
            if (fbMgr.getActiveCatalog(fbAcct.id)?.source === "fallback") {
              await fbMgr.refreshCatalog(fbAcct.id).catch(() => {});
            }
            const effectivePersona =
              persona && typeof personaMod.resolveEffectiveKaliPersona === "function"
                ? personaMod.resolveEffectiveKaliPersona(persona, parsedReqObj)
                : persona;
            const fbResult = await personaMod.handleFreebuffProxyRequest({
              reqUrl: req.url || "/",
              reqBody,
              reqObj: parsedReqObj,
              persona: effectivePersona,
              modelId: parsedVariant.modelId,
              freebuffMgr: fbMgr,
              accountId: fbAcct.id,
              thinkingLevel: pSettings.thinkingLevel,
              conversationId,
              req,
              res,
              skipWriteOnStatus: [],
              attempt: 1,
              onDebugError: this.makeDebugErrorEmitter({
                conversationId,
                provider: persona && isKaliPersona(persona) ? "kali" : "freebuff",
                backend: "freebuff",
                model: parsedVariant.modelId,
                account: fbAcct.id || "",
              }),
            });
            if (fbResult?.statusCode === 200) {
              this.recordLastRoute(conversationId, {
                model: fbResult?.modelVersion || parsedVariant.modelId,
                provider: "freebuff",
                personaId: persona?.id || "raw",
                thinkingLevel: pSettings.thinkingLevel || personaMod.getDefaultThinkingLevel(persona, parsedVariant.modelId),
                role: requestRole,
              });
            }
            return;
          }
          if (persona && parsedVariant.backend === "native") {
            const targetNativeModel =
              parsedVariant.modelId && parsedVariant.modelId !== "native"
                ? String(parsedVariant.modelId).trim()
                : "";
            if (targetNativeModel || explicitPersonaVariant) {
              const effectiveModel = targetNativeModel || NEON_LOCK_DEFAULT_MODEL;
              try {
                const parsedObj = parsedReqObj || JSON.parse(reqBody.toString("utf8"));
                if (typeof parsedObj.model === "string") parsedObj.model = effectiveModel;
                if (parsedObj.request && typeof parsedObj.request.model === "string") {
                  parsedObj.request.model = effectiveModel;
                }
                parsedGenerateObj = parsedObj;
                resolvedRequestModel = effectiveModel;
                reqBody = Buffer.from(JSON.stringify(parsedObj), "utf8");
                bodyWasRewritten = true;
              } catch {}
            }
            const nativeSysRes = applySystemPromptOverridesToGeminiBody(
              /claude/i.test(targetNativeModel || cleanRequestModel) ? "claude" : "gemini",
              reqBody,
              { parsed: parsedGenerateObj, storePath: this.systemPromptsPath }
            );
            if (nativeSysRes.changed) {
              reqBody = nativeSysRes.body;
              parsedGenerateObj = nativeSysRes.parsed;
              bodyWasRewritten = true;
            }
            const injected = personaMod.applyPersonaToGeminiBody(reqBody, persona);
            if (injected !== reqBody) {
              reqBody = injected;
              parsedGenerateObj = null;
              bodyWasRewritten = true;
            }
            if (persona?.system) {
              const dedupedNative = systemPromptPreamble.dedupePreambleInGeminiBody(reqBody, persona.system);
              if (dedupedNative.changed) {
                reqBody = dedupedNative.body;
                parsedGenerateObj = dedupedNative.parsed;
                bodyWasRewritten = true;
              }
            }
            this.recordLastRoute(conversationId, {
              model: targetNativeModel || cleanRequestModel || NEON_LOCK_DEFAULT_MODEL,
              provider: "native",
              personaId: persona?.id || "",
              thinkingLevel: "",
              role: requestRole,
            });
          }
        }
      }
      if (!interceptedByVariant && cleanRequestModel && !explicitPersonaSpec) {
        this.recordLastRoute(conversationId, {
          model: cleanRequestModel,
          provider: "native",
          personaId: "",
          thinkingLevel: "",
          role: requestRole,
        });
      }
      if (!activeVariantStr && !isUtilityOrWorker) {
        const nativeSysRes = applySystemPromptOverridesToGeminiBody(
          /claude/i.test(cleanRequestModel) ? "claude" : "gemini",
          reqBody,
          { parsed: parsedGenerateObj, storePath: this.systemPromptsPath }
        );
        if (nativeSysRes.changed) {
          reqBody = nativeSysRes.body;
          parsedGenerateObj = nativeSysRes.parsed;
          bodyWasRewritten = true;
        }
      }
    }

    const agenticCfg = req.method === "POST" ? this.getAgenticConfig() : null;
    const fallbackCfg = isGenerateEndpoint ? this.getFallbackConfig() : null;
    const neonModelLockEnabled = agenticCfg?.mods?.neonModelLock !== false;
    let nativeRequestedModel = resolveNativeRequestModel(earlyPath, parsedGenerateObj, resolvedRequestModel);
    if (isGenerateEndpoint && !nativeRequestedModel) {
      const errMsg = "Missing model id in generate request; refusing to forward an empty model upstream";
      const ev = this.recordDebugError({
        conversationId: requestConversationId,
        provider: "native",
        backend: "native",
        model: "",
        account: "",
        statusCode: 400,
        code: "MISSING_MODEL_ID",
        error: errMsg,
        detail: `path=${earlyPath}`,
        phase: "fatal",
        attempt: 1,
        retryable: false,
      });
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        const buf = Buffer.from(
          JSON.stringify({
            error: {
              code: 400,
              status: "INVALID_ARGUMENT",
              message: errMsg,
            },
          }),
          "utf8"
        );
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(buf.length),
          ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
        });
        res.end(buf);
      }
      return;
    }
    if (
      isGenerateEndpoint &&
      (/^persona:/i.test(nativeRequestedModel) ||
        Boolean(personaMod.parseVariantId(nativeRequestedModel)) ||
        /^[^@\s]+@[a-z0-9_-]+:.+$/i.test(nativeRequestedModel))
    ) {
      const parsedLeak = personaMod.parseVariantId(nativeRequestedModel);
      const errProvider = parsedLeak?.backend || "custom";
      const errMsg = `Refusing to forward unrouted provider variant "${nativeRequestedModel}" to native Google upstream`;
      const ev = this.recordDebugError({
        conversationId: requestConversationId,
        provider: errProvider,
        backend: errProvider,
        model: nativeRequestedModel,
        account: "",
        statusCode: 400,
        code: "UNROUTED_PROVIDER_VARIANT",
        error: errMsg,
        detail: `path=${earlyPath}`,
        phase: "fatal",
        attempt: 1,
        retryable: false,
      });
      if (!res.headersSent && !res.writableEnded && !res.destroyed) {
        const buf = Buffer.from(
          JSON.stringify({
            error: {
              code: 400,
              status: "INVALID_ARGUMENT",
              message: errMsg,
            },
          }),
          "utf8"
        );
        res.writeHead(400, {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Length": String(buf.length),
          ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
        });
        res.end(buf);
      }
      return;
    }
    if (isGenerateEndpoint && fallbackCfg?.enabled && fallbackCfg.precheckPatterns.length > 0 && parsedGenerateObj) {
      const reqCand = {
        provider: "native",
        backend: "native",
        modelId: nativeRequestedModel,
        personaId: "",
        variantId: "",
        label: nativeRequestedModel,
      };
      const precheckPin = modelFallback.resolveModelPin({
        requestedModel: reqCand.modelId,
        activeVariantId: "",
        conversationId: requestConversationId,
        reqHeaders: req.headers || {},
        parsedBody: parsedGenerateObj,
        fallbackConfig: fallbackCfg,
      });
      if (!precheckPin.pinned && modelFallback.checkPrecheckRefusal(parsedGenerateObj, reqCand, fallbackCfg).matched) {
        const pSettingsForPrecheck = this.getPersonaSettings(requestConversationId);
        const available = await this.collectAvailableFallbackCandidates(pSettingsForPrecheck);
        const outcome = await executeFallbackChainWithDeadline({
          requested: reqCand,
          available,
          originalBody: parsedGenerateObj,
          reqHeaders: req.headers || {},
          conversationId: requestConversationId,
          config: fallbackCfg,
          artifactDir: this.getFallbackArtifactsDir(),
          invokeCandidate: async (candidate, payloadObj) =>
            this.dispatchFallbackCandidate(candidate, payloadObj, {
              req,
              upstreamBase,
              conversationId: requestConversationId,
              pSettings: pSettingsForPrecheck,
              requestRole: "direct",
            }),
        });
        this.commitFallbackOutcome(res, outcome, requestConversationId, "direct");
        return;
      }
    }
    if (isGenerateEndpoint) {
      const orchMappedBody = rewriteAbsentOrchestratorRequestBody(req.url || "/", reqBody, {
        pathname: earlyPath,
        parsed: parsedGenerateObj,
        upstreamModelIds: this.upstreamModelIds,
      });
      if (orchMappedBody !== reqBody) {
        reqBody = orchMappedBody;
        bodyWasRewritten = true;
      }
    }
    if (isGenerateEndpoint && neonModelLockEnabled) {
      const nextBody = rewriteLockedGenerateBody(req.url || "/", reqBody, {
        pathname: earlyPath,
        parsed: parsedGenerateObj,
      });
      if (nextBody !== reqBody) {
        reqBody = nextBody;
        bodyWasRewritten = true;
        if (!parsedGenerateObj) {
          try {
            parsedGenerateObj = JSON.parse(reqBody.toString("utf8"));
          } catch {}
        }
      }
    }

    const reqFamily = isGenerateEndpoint
      ? extractRequestModelFamily(req.url || "/", reqBody, {
          pathname: earlyPath,
          parsed: parsedGenerateObj,
        })
      : "gemini";
    // Sanitize Gemini-bound requests AFTER rewriteLockedGenerateBody so hasThoughtSignature
    // gating still sees the original body, while stripping foreign/hex signatures and repairing
    // signature-less functionCall parts before they hit Gemini's 400 validator.
    if (isGenerateEndpoint && reqFamily === "gemini" && reqBody && reqBody.length > 0) {
      const mayNeedSigCheck =
        parsedGenerateObj ||
        reqBody.includes('"thoughtSignature"') ||
        reqBody.includes('"thought_signature"') ||
        reqBody.includes('"functionCall"') ||
        reqBody.includes('"function_call"');
      if (mayNeedSigCheck) {
        let sigParsed = parsedGenerateObj;
        if (!sigParsed) {
          try {
            sigParsed = JSON.parse(reqBody.toString("utf8"));
          } catch {}
        }
        if (sigParsed && typeof sigParsed === "object") {
          const sigChanged = sanitizeThoughtSignaturesFromParsedBody(sigParsed, {
            crossModelFallback: false,
            signatureCache: this.thoughtSignatureCache,
            conversationId: requestConversationId,
          });
          const outCapChanged = clampGeminiMaxOutputTokensInParsedBody(sigParsed);
          if (sigChanged || outCapChanged) {
            reqBody = Buffer.from(JSON.stringify(sigParsed), "utf8");
            parsedGenerateObj = sigParsed;
            bodyWasRewritten = true;
          }
        }
      }
    }
    nativeRequestedModel = resolveNativeRequestModel(earlyPath, parsedGenerateObj, resolvedRequestModel);
    const allCandidates = this.chooseCandidateOrder(reqFamily, nativeRequestedModel);
    const exhaustedAccounts = [];
    let candidates = allCandidates;
    if (isGenerateEndpoint && nativeRequestedModel && allCandidates.length > 0) {
      const nowMs = Date.now();
      const ready = [];
      const cooling = [];
      for (const name of allCandidates) {
        let modelCdUntil = this.getModelCooldownUntil(name, nativeRequestedModel);
        if (!modelCdUntil) {
          const cachedResetMs = this.getCachedModelExhaustedResetMs(name, nativeRequestedModel, reqFamily);
          if (cachedResetMs > nowMs) {
            modelCdUntil = cachedResetMs;
          }
        }
        if (modelCdUntil > nowMs) {
          cooling.push({
            account: name,
            resetAtMs: modelCdUntil,
            delayMs: modelCdUntil - nowMs,
            transient: false,
          });
        } else {
          ready.push(name);
        }
      }
      if (ready.length === 0 && cooling.length > 0) {
        // Every enabled account is genuinely unusable for this exact model: stop hot-looping
        // and report the real reset times without silently swapping models.
        return this.respondModelQuotaExhausted(res, {
          conversationId: requestConversationId,
          model: nativeRequestedModel,
          exhaustedAccounts: cooling,
          attemptsCount: cooling.length,
        });
      }
      if (ready.length > 0 && cooling.length > 0) {
        exhaustedAccounts.push(...cooling);
        candidates = ready;
      }
    }
    if (!candidates.length) {
      if (this.suspended.size > 0 || this.disabledProfiles.size > 0 || this.disabledEmails.size > 0) {
        return this.respondAccountUnavailable(req, res, {
          conversationId: requestConversationId,
          model: nativeRequestedModel,
        });
      }
      // Pass through directly on unconfigured hosts, preserving incoming Authorization header.
      const passthrough = await this.forwardOnce(upstreamBase, req, reqBody, null, {
        clientRes: res,
        rejectEmptyBody: isGenerateEndpoint,
      });
      if (passthrough.networkError) {
        const netDiag = passthrough.networkDiag || null;
        const errorPayload = buildNativeNetworkErrorEnvelope({
          account: "",
          model: nativeRequestedModel || "",
          networkError: passthrough.networkError,
          attempts: 1,
          diag: netDiag,
        });
        const ev = this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          statusCode: 502,
          code: "UPSTREAM_NETWORK_ERROR",
          error: errorPayload.error,
          detail: String(passthrough.networkError || ""),
          phase: "fatal",
          attempt: 1,
          retryable: true,
          diag: netDiag,
        });
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(502, {
            "Content-Type": "application/json",
            ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
          });
          res.end(JSON.stringify(errorPayload));
        }
        return;
      }
      if (passthrough.statusCode === 401 || passthrough.statusCode === 403) {
        passthrough.abort?.();
        return this.respondAccountUnavailable(req, res, {
          conversationId: requestConversationId,
          model: nativeRequestedModel,
        });
      }
      if (await this.maybeCommitLoadCodeAssistTierUpgrade(res, passthrough, earlyPath)) {
        return;
      }
      this.commitUpstreamResponse(res, passthrough, {
        conversationId: requestConversationId,
        provider: "native",
        backend: "native",
        model: nativeRequestedModel,
        attempt: 1,
        clampSwarmFanout: isGenerateEndpoint,
      });
      return;
    }

    if (req.method === "POST" && candidates.length >= 1) {
      const reqPathname = earlyPath;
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
          const mergedPayload = buildCombinedQuotaResponse(endpointKind, summary, Date.now());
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
          const availStartMs = Date.now();
          const lockEnabled = neonModelLockEnabled;
          const reqUrl = req.url || "/v1internal:fetchAvailableModels";
          const effectiveUa = resolveAntigravityUserAgent(req.headers?.["user-agent"]);
          const accountTrack =
            typeof req.headers?.["x-aicode-account-track"] === "string" && req.headers["x-aicode-account-track"].trim()
              ? req.headers["x-aicode-account-track"].trim()
              : "consumer";
          const fetchModelsPayload = reqBody && reqBody.length ? reqBody : Buffer.from("{}", "utf8");
          const readConfigMtimeMs = () => readFileStatSig(getAgenticConfigFile());
          const curCfgMtime = readConfigMtimeMs();

          const refreshAvailableModels = () => {
            const myGen = this.availableModelsGen || 0;
            const meta = this.availableModelsInFlightMeta;
            if (
              this.availableModelsInFlight &&
              meta &&
              meta.lockEnabled === lockEnabled &&
              meta.configMtimeMs === curCfgMtime &&
              meta.gen === myGen
            ) {
              return this.availableModelsInFlight;
            }
            const inFlightPromise = (async () => {
              const googleCandidates = this.chooseCandidateOrder();
              // Pure fire-and-forget SWR: never block cold sends waiting on quota summary.
              const effectiveSummary = this.quotaCache?.data || null;
              const quotaState = this.triggerQuotaRefreshIfStale();
              const callFetchModels = (tok, signal) =>
                httpRequest(`${upstreamBase}${reqUrl}`, {
                  method: "POST",
                  headers: {
                    "Content-Type": "application/json",
                    "User-Agent": effectiveUa,
                    "X-Aicode-Account-Track": accountTrack,
                    Authorization: `Bearer ${tok}`,
                  },
                  body: fetchModelsPayload,
                  timeoutMs: AVAILABLE_MODELS_FETCH_TIMEOUT_MS,
                  signal,
                });
              const hedgeResult = await hedgeFirstSuccess(
                googleCandidates,
                async (pName, { signal }) => {
                  if (signal?.aborted) return null;
                  let accessToken = null;
                  try {
                    ({ accessToken } = await this.getFreshAccessToken(pName, false));
                  } catch {
                    return null;
                  }
                  if (signal?.aborted) return null;
                  let modelsResp = await callFetchModels(accessToken, signal);
                  if (modelsResp.statusCode === 401 && !signal?.aborted) {
                    try {
                      ({ accessToken } = await this.getFreshAccessToken(pName, true));
                      if (!signal?.aborted) {
                        modelsResp = await callFetchModels(accessToken, signal);
                      }
                    } catch {}
                  }
                  if (modelsResp.statusCode >= 200 && modelsResp.statusCode < 300) {
                    return { pName, modelsResp };
                  }
                  return null;
                },
                {
                  staggerMs: AVAILABLE_MODELS_HEDGE_STAGGER_MS,
                  maxParallel: AVAILABLE_MODELS_HEDGE_MAX_PARALLEL,
                  isSuccess: (r) => Boolean(r && r.modelsResp && r.modelsResp.statusCode >= 200 && r.modelsResp.statusCode < 300),
                }
              );
              const timing = {
                quota: quotaState,
                hedge: hedgeResult.attempts,
                winnerMs: hedgeResult.winnerMs,
                durationMs: hedgeResult.durationMs,
              };
              if (hedgeResult.ok && hedgeResult.value) {
                const { pName, modelsResp } = hedgeResult.value;
                let parsed = JSON.parse(modelsResp.body.toString("utf8"));
                const hasOrchestrator = (obj) =>
                  Object.entries(obj?.models || {}).some(([id, entry]) =>
                    isOrchestratorModelEntry(id, entry)
                  );
                const hasCoreNeonModels = (obj) =>
                  Boolean(obj?.models?.[NEON_LOCK_DEFAULT_MODEL]) &&
                  Object.keys(obj?.models || {}).some((id) => /helium/i.test(id)) &&
                  Object.keys(obj?.models || {}).some((id) => /claude[-_]?sonnet/i.test(id));
                const isKeptFamily = (id, entry) =>
                  isOrchestratorModelEntry(id, entry) ||
                  /(?:neon|helium|hydrogen|claude)/i.test(String(id || "")) ||
                  /(?:neon|helium|hydrogen|claude)/i.test(String(entry?.displayName || ""));
                const mergeMissingFamilies = (target, donor, opts = null) => {
                  const allowOrchestrator = opts?.allowOrchestrator !== false;
                  if (!donor || typeof donor !== "object") return false;
                  let added = false;
                  if (donor.models && typeof donor.models === "object") {
                    if (!target.models || typeof target.models !== "object") target.models = {};
                    for (const [mid, mentry] of Object.entries(donor.models)) {
                      if (!allowOrchestrator && (isOrchestratorModelEntry(mid, mentry) || mid === "gemini-flash-worker-agy")) {
                        continue;
                      }
                      const shouldMerge =
                        isKeptFamily(mid, mentry) ||
                        mid === NEON_LOCK_DEFAULT_MODEL ||
                        isNeonLockAllowedModel(mid, mentry);
                      if (!Object.prototype.hasOwnProperty.call(target.models, mid) && shouldMerge) {
                        target.models[mid] = mentry;
                        if (
                          !NEON_LOCK_HELIUM_ORCHESTRATOR_RE.test(mid) &&
                          Array.isArray(target.agentModelSorts?.[0]?.groups?.[0]?.modelIds) &&
                          !target.agentModelSorts[0].groups[0].modelIds.includes(mid)
                        ) {
                          target.agentModelSorts[0].groups[0].modelIds.push(mid);
                        }
                        added = true;
                      }
                    }
                  }
                  if (donor.groupedModels && typeof donor.groupedModels === "object") {
                    if (!target.groupedModels || typeof target.groupedModels !== "object") target.groupedModels = {};
                    for (const [gid, gentry] of Object.entries(donor.groupedModels)) {
                      if (!allowOrchestrator && (isOrchestratorModelEntry(gid, gentry) || gid === "gemini-flash-worker-agy")) {
                        continue;
                      }
                      if (!Object.prototype.hasOwnProperty.call(target.groupedModels, gid) && isKeptFamily(gid, gentry)) {
                        target.groupedModels[gid] = gentry;
                        added = true;
                      }
                    }
                  }
                  return added;
                };
                if ((!hasOrchestrator(parsed) || !hasCoreNeonModels(parsed)) && Object.keys(parsed.models || {}).length >= 1) {
                  let extraProbes = 0;
                  for (const altName of googleCandidates) {
                    if (altName === pName || extraProbes >= 4) continue;
                    extraProbes += 1;
                    try {
                      const { accessToken: altTok } = await this.getFreshAccessToken(altName, false);
                      const altResp = await callFetchModels(altTok);
                      if (altResp.statusCode >= 200 && altResp.statusCode < 300) {
                        const altParsed = JSON.parse(altResp.body.toString("utf8"));
                        mergeMissingFamilies(parsed, altParsed);
                        if (hasOrchestrator(parsed) && hasCoreNeonModels(parsed)) break;
                      }
                    } catch {}
                  }
                }
                if (!hasCoreNeonModels(parsed) && Buffer.isBuffer(this.availableModelsCache?.payloadBuf)) {
                  try {
                    const prevParsed = JSON.parse(this.availableModelsCache.payloadBuf.toString("utf8"));
                    // Never resurrect orchestrator/worker models from a stale cache once live
                    // accounts stop returning them, or clients hit HTTP 404 "Requested entity was not found."
                    mergeMissingFamilies(parsed, prevParsed, { allowOrchestrator: false });
                  } catch {}
                }
                const finalSummary = effectiveSummary || this.quotaCache?.data || null;
                const effectiveLockEnabled = this.getAgenticConfig()?.mods?.neonModelLock !== false;
                const finalCfgMtime = readConfigMtimeMs();
                const upstreamIds = new Set(
                  Object.keys(parsed?.models || {}).map((id) => String(id || "").trim()).filter(Boolean)
                );
                if (myGen === (this.availableModelsGen || 0) && upstreamIds.size > 0) {
                  this.upstreamModelIds = upstreamIds;
                }
                let merged = mergeAvailableModelsQuota(parsed, finalSummary, {
                  pooledAccountCount: googleCandidates.length,
                });
                merged = applyDefaultNeonMediumToAvailableModels(merged);
                if (effectiveLockEnabled) {
                  merged = applyNeonModelLockToAvailableModels(merged);
                }
                const payloadBuf = Buffer.from(JSON.stringify(merged), "utf8");
                const cacheEntry = {
                  fetchedAt: Date.now(),
                  payloadBuf,
                  lockEnabled: effectiveLockEnabled,
                  configMtimeMs: finalCfgMtime,
                  hadQuotaSummary: Boolean(finalSummary),
                };
                // Guard against stale overwrites if config or profiles changed while this fetch was in flight.
                if (myGen === (this.availableModelsGen || 0)) {
                  this.availableModelsCache = cacheEntry;
                  this.lastGoodAvailableModels = {
                    fetchedAt: cacheEntry.fetchedAt,
                    payloadBuf: cacheEntry.payloadBuf,
                    lockEnabled: cacheEntry.lockEnabled,
                  };
                }
                return { payloadBuf, timing };
              }
              return { payloadBuf: null, timing };
            })().finally(() => {
              if (this.availableModelsInFlight === inFlightPromise) {
                this.availableModelsInFlight = null;
                this.availableModelsInFlightMeta = null;
              }
            });
            this.availableModelsInFlight = inFlightPromise;
            this.availableModelsInFlightMeta = { lockEnabled, configMtimeMs: curCfgMtime, gen: myGen };
            return inFlightPromise;
          };

          const cached = this.availableModelsCache;
          if (
            cached &&
            cached.lockEnabled === lockEnabled &&
            cached.configMtimeMs === curCfgMtime &&
            Buffer.isBuffer(cached.payloadBuf) &&
            (cached.hadQuotaSummary || !this.quotaCache?.data)
          ) {
            const age = Date.now() - cached.fetchedAt;
            const cacheStatus = age < AVAILABLE_MODELS_CACHE_TTL_MS ? "hit" : "stale";
            if (cacheStatus === "stale") {
              void refreshAvailableModels().catch(() => {});
            }
            const quotaState = this.triggerQuotaRefreshIfStale();
            const timingHeader = formatAgyTimingHeader({
              cache: cacheStatus,
              total: Date.now() - availStartMs,
              quota: quotaState,
            });
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": String(cached.payloadBuf.length),
              "X-Agy-Combined-Quota": "1",
              "X-Agy-Models-Cache": cacheStatus,
              ...(timingHeader ? { "X-Agy-Timing": timingHeader } : {}),
            });
            res.end(cached.payloadBuf);
            return;
          }

          const freshResult = await refreshAvailableModels();
          const freshBuf = freshResult?.payloadBuf || null;
          if (freshBuf) {
            const timingHeader = formatAgyTimingHeader({
              cache: "miss",
              total: Date.now() - availStartMs,
              quota: freshResult?.timing?.quota,
              hedge: freshResult?.timing?.hedge,
              winnerMs: freshResult?.timing?.winnerMs,
            });
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": String(freshBuf.length),
              "X-Agy-Combined-Quota": "1",
              "X-Agy-Models-Cache": "miss",
              ...(timingHeader ? { "X-Agy-Timing": timingHeader } : {}),
            });
            res.end(freshBuf);
            return;
          }
          // Fall back to last-known-good models on transient auth/network failure so the model list stays intact.
          const fallbackModels = this.lastGoodAvailableModels;
          if (
            fallbackModels &&
            fallbackModels.lockEnabled === lockEnabled &&
            Buffer.isBuffer(fallbackModels.payloadBuf) &&
            Date.now() - (fallbackModels.fetchedAt || 0) < 10 * 60_000
          ) {
            const timingHeader = formatAgyTimingHeader({
              cache: "fallback",
              total: Date.now() - availStartMs,
              quota: freshResult?.timing?.quota,
              hedge: freshResult?.timing?.hedge,
            });
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": String(fallbackModels.payloadBuf.length),
              "X-Agy-Combined-Quota": "1",
              "X-Agy-Models-Cache": "fallback",
              ...(timingHeader ? { "X-Agy-Timing": timingHeader } : {}),
            });
            res.end(fallbackModels.payloadBuf);
            return;
          }
          if (this.hasConfiguredExternalProvider()) {
            const fallbackPayload = this.buildExternalFallbackAvailableModelsPayload(lockEnabled);
            const fallbackBuf = Buffer.from(JSON.stringify(fallbackPayload), "utf8");
            const timingHeader = formatAgyTimingHeader({
              cache: "external-fallback",
              total: Date.now() - availStartMs,
              quota: freshResult?.timing?.quota,
              hedge: freshResult?.timing?.hedge,
            });
            res.writeHead(200, {
              "Content-Type": "application/json; charset=utf-8",
              "Content-Length": String(fallbackBuf.length),
              "X-Agy-Combined-Quota": "1",
              "X-Agy-Models-Cache": "external-fallback",
              ...(timingHeader ? { "X-Agy-Timing": timingHeader } : {}),
            });
            res.end(fallbackBuf);
            return;
          }
        } catch {}
      }
    }

    let lastUpstream = null;
    const transientRetried = new Map();
    const transient503Count = new Map();
    let discardedGenRetries = 0;
    let networkFailureCount = 0;
    let forceFreshNativeSocket = false;
    const profileByName = new Map(
      this.discoverProfiles({ skipClaudeDesktop: true }).profiles.map((x) => [x.name, x])
    );

    for (let idx = 0; idx < candidates.length; idx++) {
      if (res.destroyed || res.writableEnded) return;
      const profileName = candidates[idx];
      const hasMoreCandidates = this.autoSwitch && idx < candidates.length - 1;

      const discEntry = profileByName.get(profileName);
      if (
        !discEntry ||
        this.isProfileDisabled(discEntry) ||
        normalizeProviderKey(discEntry?.authMethod) !== "antigravity"
      ) {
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
        // If native Authorization header came in from language_server on an unconfigured host, pass it through cleanly.
        if (
          req.headers?.authorization &&
          this.disabledProfiles.size === 0 &&
          this.disabledEmails.size === 0 &&
          this.suspended.size === 0
        ) {
          const passthrough = await this.forwardOnce(upstreamBase, req, reqBody, null, { clientRes: res });
          if (!passthrough.networkError) {
            // Never relay 401/403 to language_server or it signs the user out and shows the sign-in overlay.
            if (passthrough.statusCode === 401 || passthrough.statusCode === 403) {
              passthrough.abort?.();
              return this.respondAccountUnavailable(req, res, {
                conversationId: requestConversationId,
                model: nativeRequestedModel,
              });
            }
            this.commitUpstreamResponse(res, passthrough, {
              conversationId: requestConversationId,
              provider: "native",
              backend: "native",
              model: nativeRequestedModel,
              attempt: idx + 1,
              clampSwarmFanout: isGenerateEndpoint,
            });
            return;
          }
        }
        const authErrMsg = "Account proxy authentication failed";
        const ev = this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: 502,
          code: "NATIVE_AUTH_FAILED",
          error: authErrMsg,
          detail: "",
          phase: "fatal",
          attempt: idx + 1,
          retryable: true,
        });
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          res.writeHead(502, {
            "Content-Type": "application/json",
            ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
          });
          res.end(JSON.stringify({ error: authErrMsg }));
        }
        return;
      }

      // If auto-switching chose a non-active profile up front (e.g. previous active was in cooldown),
      // promote it as active now.
      if (profileName !== this.getActiveProfileName()) {
        await this.switchProfile(profileName, { clearCooldown: false }).catch(() => {});
      }

      let attempt = await this.forwardOnce(upstreamBase, req, reqBody, accessToken, {
        authMethod: discEntry?.authMethod,
        clientRes: res,
        inspectRefusal: Boolean(isGenerateEndpoint && fallbackCfg?.enabled),
        rejectEmptyBody: isGenerateEndpoint,
        ...(forceFreshNativeSocket ? { agent: false } : {}),
      });
      forceFreshNativeSocket = false;
      if (attempt.statusCode === 401) {
        try {
          const refreshed = await this.getFreshAccessToken(profileName, true);
          accessToken = refreshed.accessToken;
          attempt.abort?.();
          attempt = await this.forwardOnce(upstreamBase, req, reqBody, accessToken, {
            authMethod: discEntry?.authMethod,
            clientRes: res,
            rejectEmptyBody: isGenerateEndpoint,
          });
        } catch {}
      }
      if (attempt.statusCode === 400 && bodyWasRewritten) {
        attempt.abort?.();
        attempt = await this.forwardOnce(upstreamBase, req, rawReqBody, accessToken, {
          authMethod: discEntry?.authMethod,
          clientRes: res,
          rejectEmptyBody: isGenerateEndpoint,
        });
      }
      if (isGenerateEndpoint && attempt.statusCode === 400) {
        for (let trimPass = 0; trimPass < 3; trimPass += 1) {
          const limitInfo = parseInputTokenLimitExceeded(attempt.initialDecodedText, reqBody?.length || 0);
          if (!limitInfo) break;
          const trimmed = trimOverLimitGeminiPayload(reqBody, limitInfo.limit, limitInfo.actual, trimPass);
          if (!trimmed) break;
          console.log(
            `[accountProxy] Over-limit HTTP 400 (${limitInfo.actual} > ${limitInfo.limit} tokens) for ${nativeRequestedModel || "native"}; trimmed ${trimmed.droppedTurns} turns, ${trimmed.strippedParts} parts (-${trimmed.droppedBytes} B, pass ${trimPass + 1}/3) and retrying`
          );
          attempt.abort?.();
          reqBody = trimmed.buf;
          attempt = await this.forwardOnce(upstreamBase, req, reqBody, accessToken, {
            authMethod: discEntry?.authMethod,
            clientRes: res,
            rejectEmptyBody: isGenerateEndpoint,
          });
          if (attempt.statusCode !== 400) break;
        }
      }

      if (attempt.networkError) {
        if (attempt.networkError === "Client disconnected") {
          return;
        }
        this._nativeConsecutiveTransportErrors = (this._nativeConsecutiveTransportErrors || 0) + 1;
        const netDiag = attempt.networkDiag || null;
        const staleReusedSocket =
          Boolean(netDiag?.reusedSocket) && isTransientReusedSocketError(netDiag?.errorCode);
        if (
          staleReusedSocket ||
          (this._nativeConsecutiveTransportErrors >= 2 &&
            Date.now() - (this._lastAgentEvictAtMs || 0) >= 5_000)
        ) {
          evictIdleNativeHttpsSockets(NATIVE_HTTPS_AGENT);
          this._lastAgentEvictAtMs = Date.now();
          if (staleReusedSocket) {
            forceFreshNativeSocket = true;
          }
        }
        const prevNetRetries = transientRetried.get(profileName) || 0;
        const canRetrySameAccountOnNetErr = !hasMoreCandidates && prevNetRetries < SHORT_RATE_LIMIT_MAX_RETRIES;
        const attemptNumber = idx + 1 + prevNetRetries;
        if (hasMoreCandidates) {
          this.setCooldown(profileName, Date.now() + NATIVE_UNHEALTHY_COOLDOWN_MS);
        }
        const ev = this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: 502,
          code: "UPSTREAM_NETWORK_ERROR",
          error: canRetrySameAccountOnNetErr
            ? `Native account ${profileName} network error (${attempt.networkError}); retrying same account and model (${prevNetRetries + 1}/${SHORT_RATE_LIMIT_MAX_RETRIES})`
            : `Native account ${profileName} network error: ${attempt.networkError}`,
          detail: String(attempt.networkError || ""),
          phase: hasMoreCandidates || canRetrySameAccountOnNetErr ? "retry" : "fatal",
          attempt: attemptNumber,
          retryable: true,
          diag: netDiag,
        });
        const errorPayload = buildNativeNetworkErrorEnvelope({
          account: profileName,
          model: nativeRequestedModel || "",
          networkError: attempt.networkError,
          attempts: attemptNumber,
          diag: netDiag,
        });
        lastUpstream = {
          statusCode: 502,
          headers: {
            "content-type": "application/json",
            ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
          },
          body: Buffer.from(JSON.stringify(errorPayload)),
          account: profileName,
          alreadyRecorded: true,
          debugErrorId: ev?.id || "",
        };
        if (hasMoreCandidates) {
          const backoffMs = computeNativeNetworkBackoffMs(networkFailureCount);
          networkFailureCount += 1;
          const stillConnected = await this.waitWithDisconnectAbort(res, backoffMs);
          if (!stillConnected) return;
          continue;
        }
        if (canRetrySameAccountOnNetErr) {
          transientRetried.set(profileName, prevNetRetries + 1);
          forceFreshNativeSocket = true;
          const backoffMs = computeShortRateLimitBackoffMs(prevNetRetries, null, null);
          const stillConnected = await this.waitWithDisconnectAbort(res, backoffMs);
          if (!stillConnected) return;
          idx -= 1;
          continue;
        }
        break;
      }

      const suspended = isSuspendedAccountResponse(attempt.statusCode, attempt.initialDecodedText);
      if (suspended) {
        this.markSuspended(profileName);
        this.setCooldown(profileName, Date.now() + 15 * 60_000);
        this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode,
          code: "ACCOUNT_SUSPENDED",
          error: `Native account ${profileName} suspended (HTTP ${attempt.statusCode})`,
          detail: attempt.initialDecodedText || "",
          phase: hasMoreCandidates ? "retry" : "fatal",
          attempt: idx + 1,
          retryable: hasMoreCandidates,
        });
        if (hasMoreCandidates) {
          attempt.abort?.();
          const nextProfile = candidates[idx + 1];
          await this.switchProfile(nextProfile, { clearCooldown: false }).catch(() => {});
          continue;
        }
        attempt.abort?.();
        return this.respondAccountUnavailable(req, res, {
          conversationId: requestConversationId,
          model: nativeRequestedModel,
        });
      }
      if (attempt.statusCode === 401 || attempt.statusCode === 403) {
        // Never relay per-account auth/eligibility failures: the language server reacts to them by
        // signing the user out or showing a suspended gate.
        this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode,
          code: `NATIVE_HTTP_${attempt.statusCode}`,
          error: `Native account ${profileName} returned HTTP ${attempt.statusCode}`,
          detail: attempt.initialDecodedText || "",
          phase: hasMoreCandidates ? "retry" : "fatal",
          attempt: idx + 1,
          retryable: hasMoreCandidates,
        });
        if (hasMoreCandidates) {
          attempt.abort?.();
          continue;
        }
        attempt.abort?.();
        return this.respondAccountUnavailable(req, res, {
          conversationId: requestConversationId,
          model: nativeRequestedModel,
        });
      }

      const rateLimited = isRateLimitResponse(attempt.statusCode, attempt.initialDecodedText);
      const isThirdPartyLimit =
        rateLimited && THIRD_PARTY_LIMIT_RE.test(attempt.initialDecodedText || "");
      const nowMs = Date.now();
      const transientBurstMs =
        attempt.statusCode === 429 || attempt.statusCode === 503
          ? parseBurstRetryMs(attempt.headers, attempt.initialDecodedText)
          : null;
      const quotaResetInfo = rateLimited
        ? parseQuotaResetInfo(attempt.headers, attempt.initialDecodedText, nowMs)
        : null;
      const hasPersistentQuotaWindow = Boolean(
        rateLimited &&
          quotaResetInfo &&
          Number.isFinite(quotaResetInfo.delayMs) &&
          quotaResetInfo.delayMs >= SHORT_MODEL_RATE_LIMIT_MAX_MS
      );
      const isShortRateLimit = Boolean(rateLimited && !hasPersistentQuotaWindow);
      const isTransient503Burst = Boolean(
        !rateLimited &&
          attempt.statusCode === 503 &&
          transientBurstMs !== null &&
          transientBurstMs <= 3_000
      );
      const prevShortRetries = transientRetried.get(profileName) || 0;
      const canRetrySameAccount =
        (isShortRateLimit || isTransient503Burst) &&
        (this.autoSwitch || quotaResetInfo !== null || isTransient503Burst) &&
        // Fail over to another healthy account instead of sleeping on this one.
        !hasMoreCandidates &&
        prevShortRetries < SHORT_RATE_LIMIT_MAX_RETRIES;

      if (canRetrySameAccount) {
        const backoffMs = computeShortRateLimitBackoffMs(prevShortRetries, quotaResetInfo, transientBurstMs);
        transientRetried.set(profileName, prevShortRetries + 1);
        this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode,
          code: "NATIVE_TRANSIENT_BURST",
          error: `Native account ${profileName} transient HTTP ${attempt.statusCode}; retrying same account and model (${prevShortRetries + 1}/${SHORT_RATE_LIMIT_MAX_RETRIES}) after ${backoffMs}ms`,
          detail: attempt.initialDecodedText || "",
          phase: "retry",
          attempt: idx + 1 + prevShortRetries,
          retryable: true,
        });
        attempt.abort?.();
        const stillConnected = await this.waitWithDisconnectAbort(res, backoffMs);
        if (!stillConnected) return;
        idx -= 1;
        continue;
      }

      if (rateLimited) {
        if (hasPersistentQuotaWindow) {
          // Only a real multi-minute or multi-hour upstream reset window creates a per-model
          // cooldown, and it expires at that exact timestamp.
          const exactResetAtMs = quotaResetInfo.resetAtMs;
          const exactDelayMs = Math.max(1, exactResetAtMs - nowMs);
          if (nativeRequestedModel) {
            this.setModelCooldown(profileName, nativeRequestedModel, exactResetAtMs, {
              source: "upstream_429",
              exact: quotaResetInfo.hasExplicitTimestamp === true,
            });
            this.markCachedModelExhausted(profileName, nativeRequestedModel, exactResetAtMs);
          } else if (!isThirdPartyLimit) {
            this.setCooldown(profileName, exactResetAtMs);
          }
          this.invalidateAvailableModelsCache();
          exhaustedAccounts.push({
            account: profileName,
            resetAtMs: exactResetAtMs,
            delayMs: exactDelayMs,
            transient: false,
            resetSource: quotaResetInfo.source,
          });
        } else {
          // Short (< 5m) or missing reset window: never set a model or account cooldown and
          // never mark quotaCache exhausted.
          const shortDelayMs = quotaResetInfo
            ? quotaResetInfo.delayMs
            : computeShortRateLimitBackoffMs(prevShortRetries, null, transientBurstMs);
          const shortResetAtMs = quotaResetInfo ? quotaResetInfo.resetAtMs : nowMs + shortDelayMs;
          exhaustedAccounts.push({
            account: profileName,
            resetAtMs: shortResetAtMs,
            delayMs: shortDelayMs,
            transient: true,
            resetSource: quotaResetInfo?.source || "transient_429",
          });
        }
      }
      if (rateLimited && hasMoreCandidates) {
        // Drain/abort old upstream stream if still open and fail over silently to the next account for the SAME model.
        this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode,
          code: "NATIVE_RATE_LIMIT",
          error: `Native account ${profileName} rate-limited (HTTP ${attempt.statusCode}); rotating`,
          detail: attempt.initialDecodedText || "",
          phase: "retry",
          attempt: idx + 1 + prevShortRetries,
          retryable: true,
        });
        attempt.abort?.();
        const nextProfile = candidates[idx + 1];
        await this.switchProfile(nextProfile, { clearCooldown: false }).catch(() => {});
        continue;
      }
      if (rateLimited && !hasMoreCandidates && isGenerateEndpoint) {
        attempt.abort?.();
        return this.respondModelQuotaExhausted(res, {
          conversationId: requestConversationId,
          model: nativeRequestedModel,
          exhaustedAccounts,
          attemptsCount: idx + 1 + prevShortRetries,
        });
      }

      if (
        (attempt.statusCode === 500 || attempt.statusCode === 502 || attempt.statusCode === 504) &&
        !rateLimited &&
        !suspended
      ) {
        const canRetrySameAccountOn5xx = !hasMoreCandidates && prevShortRetries < SHORT_RATE_LIMIT_MAX_RETRIES;
        const attemptNumber = idx + 1 + prevShortRetries;
        const http5xxDiag = {
          stage: "upstream_http",
          host: attempt.upstreamHost || "",
          statusCode: attempt.statusCode,
          elapsedMs: Number.isFinite(attempt.elapsedMs) ? attempt.elapsedMs : null,
          bodySnippet: String(attempt.initialDecodedText || "").slice(0, 300),
        };
        if (hasMoreCandidates) {
          this.setCooldown(profileName, Date.now() + NATIVE_UNHEALTHY_COOLDOWN_MS);
        }
        const ev = this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode,
          code: `HTTP_${attempt.statusCode}`,
          error: canRetrySameAccountOn5xx
            ? `Native account ${profileName} returned HTTP ${attempt.statusCode}; retrying same account and model (${prevShortRetries + 1}/${SHORT_RATE_LIMIT_MAX_RETRIES})`
            : `Native account ${profileName} returned HTTP ${attempt.statusCode}`,
          detail: attempt.initialDecodedText || "",
          phase: hasMoreCandidates || canRetrySameAccountOn5xx ? "retry" : "fatal",
          attempt: attemptNumber,
          retryable: true,
          diag: http5xxDiag,
        });
        if (hasMoreCandidates) {
          attempt.abort?.();
          const backoffMs = computeNativeNetworkBackoffMs(networkFailureCount);
          networkFailureCount += 1;
          const stillConnected = await this.waitWithDisconnectAbort(res, backoffMs);
          if (!stillConnected) return;
          continue;
        }
        if (canRetrySameAccountOn5xx) {
          attempt.abort?.();
          transientRetried.set(profileName, prevShortRetries + 1);
          const backoffMs = computeShortRateLimitBackoffMs(prevShortRetries, null, null);
          const stillConnected = await this.waitWithDisconnectAbort(res, backoffMs);
          if (!stillConnected) return;
          idx -= 1;
          continue;
        }
        const hasBody = Boolean(
          attempt.stream || (attempt.initialRawBuffer && attempt.initialRawBuffer.length > 0)
        );
        if (!hasBody) {
          const synthPayload = {
            error: `Native upstream returned HTTP ${attempt.statusCode} with empty body (${profileName})`,
            code: `HTTP_${attempt.statusCode}`,
            account: profileName,
            model: nativeRequestedModel || "",
            attempts: attemptNumber,
            diag: http5xxDiag,
          };
          const synthBuf = Buffer.from(JSON.stringify(synthPayload), "utf8");
          res.writeHead(attempt.statusCode, {
            "content-type": "application/json",
            "content-length": String(synthBuf.length),
            ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
          });
          res.end(synthBuf);
          return;
        }
        this.commitUpstreamResponse(res, attempt, {
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          attempt: attemptNumber,
          clampSwarmFanout: isGenerateEndpoint,
          alreadyRecorded: true,
          debugErrorId: ev?.id || "",
        });
        return;
      }

      const modelUnavailable =
        isGenerateEndpoint &&
        !rateLimited &&
        !suspended &&
        isModelUnavailableResponse(attempt.statusCode, attempt.initialDecodedText);
      if (modelUnavailable && hasMoreCandidates) {
        this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode,
          code: "MODEL_UNAVAILABLE",
          error: `Model ${nativeRequestedModel || "selected"} unavailable on ${profileName} (HTTP ${attempt.statusCode}); trying next account`,
          detail: attempt.initialDecodedText || "",
          phase: "retry",
          attempt: idx + 1,
          retryable: true,
        });
        attempt.abort?.();
        continue;
      }
      if (modelUnavailable && !hasMoreCandidates) {
        if (attempt.statusCode === 503) {
          this._nativeConsecutiveTransportErrors = (this._nativeConsecutiveTransportErrors || 0) + 1;
          if (
            this._nativeConsecutiveTransportErrors >= 2 &&
            Date.now() - (this._lastAgentEvictAtMs || 0) >= 5_000
          ) {
            evictIdleNativeHttpsSockets(NATIVE_HTTPS_AGENT);
            this._lastAgentEvictAtMs = Date.now();
          }
          const prevCount = transient503Count.get(profileName) || 0;
          if (prevCount < 2) {
            transient503Count.set(profileName, prevCount + 1);
            forceFreshNativeSocket = true;
            this.recordDebugError({
              conversationId: requestConversationId,
              provider: "native",
              backend: "native",
              model: nativeRequestedModel,
              account: profileName,
              statusCode: 503,
              code: "MODEL_UNAVAILABLE_503",
              error: `Model ${nativeRequestedModel || "selected"} returned HTTP 503 on ${profileName}; retrying same model (${prevCount + 1}/2)`,
              detail: attempt.initialDecodedText || "",
              phase: "retry",
              attempt: idx + 1 + prevCount,
              retryable: true,
            });
            attempt.abort?.();
            const stillConnected = await this.waitWithDisconnectAbort(res, prevCount === 0 ? 600 : 1500);
            if (!stillConnected) return;
            idx -= 1;
            continue;
          }
        }
      }

      if (
        isGenerateEndpoint &&
        !rateLimited &&
        !suspended &&
        !modelUnavailable &&
        discardedGenRetries < 2 &&
        isDiscardedGenerationResponse(attempt.statusCode, attempt.initialDecodedText)
      ) {
        discardedGenRetries += 1;
        this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: profileName,
          statusCode: attempt.statusCode || 500,
          code: "DISCARDED_GENERATION",
          error: `Discarded generation on ${profileName}; retrying same model (${discardedGenRetries}/2)`,
          detail: attempt.initialDecodedText || "",
          phase: "retry",
          attempt: idx + discardedGenRetries,
          retryable: true,
        });
        if (reqBody && reqBody.length > 0) {
          try {
            const parsed = JSON.parse(reqBody.toString("utf8"));
            if (parsed && typeof parsed === "object") {
              // Never strip valid Gemini thoughtSignature values on a Gemini retry; doing so
              // causes Gemini to reject functionCall parts with HTTP 400 INVALID_ARGUMENT.
              if (
                sanitizeThoughtSignaturesFromParsedBody(parsed, {
                  crossModelFallback: false,
                  signatureCache: this.thoughtSignatureCache,
                  conversationId: requestConversationId,
                })
              ) {
                reqBody = Buffer.from(JSON.stringify(parsed), "utf8");
              }
            }
          } catch {}
        }
        attempt.abort?.();
        const stillConnected = await this.waitWithDisconnectAbort(
          res,
          discardedGenRetries === 1 ? 350 : 700
        );
        if (!stillConnected) return;
        if (hasMoreCandidates) {
          continue;
        }
        idx -= 1;
        continue;
      }

      if (attempt.statusCode >= 200 && attempt.statusCode < 300 && !rateLimited && !suspended) {
        this._nativeConsecutiveTransportErrors = 0;
        let stateChanged = false;
        if (this.cooldowns.has(profileName)) {
          this.cooldowns.delete(profileName);
          stateChanged = true;
        }
        if (nativeRequestedModel && this.clearModelCooldown(profileName, nativeRequestedModel)) {
          stateChanged = true;
        }
        if (nativeRequestedModel) {
          this.clearCachedModelExhausted(profileName, nativeRequestedModel);
        }
        if (this.suspended.has(profileName)) {
          this.suspended.delete(profileName);
          stateChanged = true;
        }
        if (stateChanged) {
          this.scheduleSaveProxyState();
          this.emitStateChange();
        }
      }

      if (await this.maybeCommitLoadCodeAssistTierUpgrade(res, attempt, earlyPath)) {
        return;
      }
      // Commit response cleanly back to language_server.
      this.commitUpstreamResponse(res, attempt, {
        conversationId: requestConversationId,
        provider: "native",
        backend: "native",
        model: nativeRequestedModel,
        account: profileName,
        attempt: idx + 1,
        clampSwarmFanout: isGenerateEndpoint,
      });
      return;
    }

    if (res.destroyed || res.writableEnded) return;
    if (lastUpstream) {
      const headers = sanitizeResponseHeaders(lastUpstream.headers);
      if (lastUpstream.debugErrorId && !headers["X-Agy-Debug-Error-Id"] && !headers["x-agy-debug-error-id"]) {
        headers["X-Agy-Debug-Error-Id"] = lastUpstream.debugErrorId;
      }
      if (Number(lastUpstream.statusCode) >= 400 && !lastUpstream.alreadyRecorded) {
        const ev = this.recordDebugError({
          conversationId: requestConversationId,
          provider: "native",
          backend: "native",
          model: nativeRequestedModel,
          account: lastUpstream.account || "",
          statusCode: Number(lastUpstream.statusCode) || 502,
          code: `HTTP_${Number(lastUpstream.statusCode) || 502}`,
          error: `Native upstream returned HTTP ${lastUpstream.statusCode}`,
          detail: Buffer.isBuffer(lastUpstream.body) ? lastUpstream.body.toString("utf8").slice(0, 600) : String(lastUpstream.body || "").slice(0, 600),
          phase: "fatal",
          attempt: candidates.length,
          retryable: Number(lastUpstream.statusCode) === 429 || Number(lastUpstream.statusCode) >= 500,
        });
        if (ev?.id) headers["X-Agy-Debug-Error-Id"] = ev.id;
      }
      res.writeHead(lastUpstream.statusCode, headers);
      res.end(lastUpstream.body);
    } else {
      const errMsg = "All Antigravity accounts exhausted";
      const ev = this.recordDebugError({
        conversationId: requestConversationId,
        provider: "native",
        backend: "native",
        model: nativeRequestedModel,
        statusCode: 429,
        code: "ACCOUNTS_EXHAUSTED",
        error: errMsg,
        detail: "",
        phase: "fatal",
        attempt: candidates.length,
        retryable: true,
      });
      res.writeHead(429, {
        "Content-Type": "application/json",
        ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
      });
      res.end(JSON.stringify({ error: errMsg }));
    }
  }

  forwardOnce(upstreamBase, clientReq, reqBody, accessToken, opts = {}) {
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
      let hasAccountTrackHeader = false;
      let uaHeaderKey = null;
      for (const [k, v] of Object.entries(clientReq.headers)) {
        const lk = k.toLowerCase();
        if (lk === "host" || lk === "connection" || lk === "content-length" || (accessToken && lk === "authorization")) {
          continue;
        }
        if (lk === "x-aicode-account-track") hasAccountTrackHeader = true;
        if (lk === "user-agent") uaHeaderKey = k;
        headers[k] = v;
      }
      if (accessToken) {
        headers["authorization"] = `Bearer ${accessToken}`;
        if (normalizeProviderKey(opts?.authMethod) === "antigravity") {
          // Unified consumer OAuth tokens (e.g. Antigravity 2.41+) require X-Aicode-Account-Track: consumer
          // and a valid antigravity/* User-Agent on daily-cloudcode-pa.googleapis.com or requests 403.
          if (!hasAccountTrackHeader) {
            headers["x-aicode-account-track"] = "consumer";
          }
          const curUa = uaHeaderKey ? headers[uaHeaderKey] : "";
          const effectiveUa = resolveAntigravityUserAgent(curUa);
          if (uaHeaderKey) {
            headers[uaHeaderKey] = effectiveUa;
          } else {
            headers["user-agent"] = effectiveUa;
          }
        }
      }
      headers["content-length"] = String(reqBody.length);
      headers["accept-encoding"] = "identity";

      let settled = false;
      let activeUpRes = null;
      const clientRes = opts?.clientRes || null;
      const abortBoth = () => {
        try {
          if (activeUpRes) activeUpRes.destroy();
        } catch {}
        try {
          upReq.destroy();
        } catch {}
      };
      const onClientClose = () => {
        if (clientRes && !clientRes.writableEnded && !settled) {
          settled = true;
          cleanupClientListener();
          abortBoth();
          resolve({ networkError: "Client disconnected" });
        }
      };
      const cleanupClientListener = () => {
        clientRes?.off?.("close", onClientClose);
      };
      const settle = (value) => {
        if (settled) return;
        settled = true;
        cleanupClientListener();
        resolve(value);
      };

      const upstreamTimeoutMs = computeNativeUpstreamTimeoutMs(
        targetUrl.pathname,
        reqBody?.length || 0,
        opts?.timeoutMs
      );
      const explicitConnectMs =
        Number.isFinite(opts?.connectTimeoutMs) && opts.connectTimeoutMs > 0
          ? Math.round(opts.connectTimeoutMs)
          : NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS;
      const connectTimeoutMs = Math.min(explicitConnectMs, upstreamTimeoutMs);
      const firstChunkTimeoutMs =
        Number.isFinite(opts?.firstChunkTimeoutMs) && opts.firstChunkTimeoutMs > 0
          ? Math.min(Math.round(opts.firstChunkTimeoutMs), upstreamTimeoutMs)
          : upstreamTimeoutMs;
      const startedAtMs = Date.now();
      let stage = "connect";
      let reusedSocket = false;
      let connectTimer = null;
      let firstChunkTimer = null;
      const clearStageTimers = () => {
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }
        if (firstChunkTimer) {
          clearTimeout(firstChunkTimer);
          firstChunkTimer = null;
        }
      };
      const buildNetworkDiag = (err = null, overrideStage = null) => ({
        stage: overrideStage || stage,
        host: targetUrl.host,
        path: targetUrl.pathname,
        method: clientReq.method || "GET",
        connectTimeoutMs,
        timeoutMs: upstreamTimeoutMs,
        elapsedMs: Math.max(0, Date.now() - startedAtMs),
        reqBodyBytes: reqBody?.length || 0,
        reusedSocket,
        errorCode: err?.code ? String(err.code) : "",
      });

      const origSettle = settle;
      const settleWithCleanup = (value) => {
        clearStageTimers();
        origSettle(value);
      };

      const agent =
        opts?.agent !== undefined
          ? opts.agent
          : targetUrl.protocol === "https:"
            ? NATIVE_HTTPS_AGENT
            : NATIVE_HTTP_AGENT;

      const upReq = mod.request(
        {
          protocol: targetUrl.protocol,
          hostname: targetUrl.hostname,
          port: targetUrl.port || (targetUrl.protocol === "https:" ? 443 : 80),
          path: targetUrl.pathname + targetUrl.search,
          method: clientReq.method || "GET",
          headers,
          agent,
          timeout: upstreamTimeoutMs,
        },
        (upRes) => {
          activeUpRes = upRes;
          if (connectTimer) {
            clearTimeout(connectTimer);
            connectTimer = null;
          }
          stage = "first_chunk";
          if (settled) {
            abortBoth();
            return;
          }
          const statusCode = upRes.statusCode || 502;
          const resHeaders = upRes.headers || {};
          const encoding = String(resHeaders["content-encoding"] || "").toLowerCase();
          const isCompressed = encoding.includes("gzip") || encoding.includes("deflate");
          const contentType = String(resHeaders["content-type"] || "").toLowerCase();
          const isSse = contentType.includes("text/event-stream");
          const mustInspectBody =
            statusCode === 429 ||
            statusCode === 403 ||
            statusCode === 503 ||
            isSse ||
            statusCode >= 400 ||
            Boolean(opts?.inspectRefusal) ||
            Boolean(opts?.rejectEmptyBody);

          if (!mustInspectBody) {
            settleWithCleanup({
              statusCode,
              headers: resHeaders,
              initialRawBuffer: null,
              initialDecodedText: "",
              stream: upRes,
              abort: abortBoth,
              upstreamHost: targetUrl.host,
              elapsedMs: Math.max(0, Date.now() - startedAtMs),
            });
            return;
          }

          // Buffer first chunk(s) before committing headers to client so 429 / SSE errors
          // can be retried transparently on another profile.
          const chunks = [];
          let totalBytes = 0;

          if (firstChunkTimeoutMs > 0 && Number.isFinite(firstChunkTimeoutMs)) {
            firstChunkTimer = setTimeout(() => {
              firstChunkTimer = null;
              if (settled) return;
              const elapsedMs = Math.max(0, Date.now() - startedAtMs);
              const timeoutErr = new Error(
                `Upstream first-chunk timeout after ${elapsedMs}ms (limit=${firstChunkTimeoutMs}ms, stage=first_chunk, host=${targetUrl.host})`
              );
              timeoutErr.code = "ETIMEDOUT";
              abortBoth();
              settleWithCleanup({
                networkError: timeoutErr.message,
                networkDiag: buildNetworkDiag(timeoutErr, "first_chunk"),
              });
            }, firstChunkTimeoutMs);
            firstChunkTimer.unref?.();
          }

          const detachInspectListeners = () => {
            upRes.removeListener("data", onData);
            upRes.removeListener("end", onEnd);
            upRes.removeListener("error", onErr);
            upRes.removeListener("close", onClose);
          };

          const finishInspection = (ended, preConcatBuf = null, preDecodedText = null) => {
            if (settled) return;
            detachInspectListeners();
            const rawBuf =
              preConcatBuf ||
              (chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks));
            const decodedText = preDecodedText !== null ? preDecodedText : decodeMaybeGzip(rawBuf, encoding);
            const elapsedMs = Math.max(0, Date.now() - startedAtMs);
            if (
              ended &&
              opts?.rejectEmptyBody &&
              statusCode >= 200 &&
              statusCode < 300 &&
              rawBuf.length === 0
            ) {
              settleWithCleanup({
                networkError: `Upstream returned HTTP ${statusCode} with empty body (host=${targetUrl.host}, elapsed=${elapsedMs}ms)`,
                networkDiag: buildNetworkDiag(null, "empty_body"),
              });
              return;
            }
            if (!ended) {
              upRes.pause();
            }
            settleWithCleanup({
              statusCode,
              headers: resHeaders,
              initialRawBuffer: rawBuf,
              initialDecodedText: decodedText,
              stream: ended ? null : upRes,
              abort: abortBoth,
              upstreamHost: targetUrl.host,
              elapsedMs,
            });
          };

          const onData = (chunk) => {
            if (firstChunkTimer) {
              clearTimeout(firstChunkTimer);
              firstChunkTimer = null;
            }
            chunks.push(chunk);
            totalBytes += chunk.length;
            if (isSse && statusCode >= 200 && statusCode < 300) {
              if (!isCompressed) {
                // Fast path: check for newline byte directly in the incoming chunk with zero copies.
                if (chunk.includes(0x0a) || totalBytes >= MAX_INSPECT_BYTES) {
                  finishInspection(false);
                }
              } else {
                const rawBuf = chunks.length === 1 ? chunks[0] : Buffer.concat(chunks);
                const curText = decodeMaybeGzip(rawBuf, encoding);
                if (curText.includes("\n") || totalBytes >= MAX_INSPECT_BYTES) {
                  finishInspection(false, rawBuf, curText);
                }
              }
            } else if (totalBytes >= MAX_INSPECT_BYTES) {
              finishInspection(false);
            }
          };
          const onEnd = () => finishInspection(true);
          const onErr = (err) => {
            detachInspectListeners();
            settleWithCleanup({
              networkError: err?.message || "upstream read error",
              networkDiag: buildNetworkDiag(err),
            });
          };
          const onClose = () => {
            if (settled) return;
            detachInspectListeners();
            if (chunks.length > 0) {
              finishInspection(true);
            } else {
              settleWithCleanup({
                networkError: "upstream closed prematurely",
                networkDiag: buildNetworkDiag(null),
              });
            }
          };

          upRes.on("data", onData);
          upRes.on("end", onEnd);
          upRes.on("error", onErr);
          upRes.on("close", onClose);
        }
      );

      // Attach error handler immediately so early abortBoth()/upReq.destroy() calls
      // (for example when clientRes is already closed) cannot emit an unhandled ECONNRESET.
      upReq.on("error", (err) => {
        settleWithCleanup({
          networkError: err?.message || "upstream connection failed",
          networkDiag: buildNetworkDiag(err),
        });
      });

      const clearConnectTimer = () => {
        if (connectTimer) {
          clearTimeout(connectTimer);
          connectTimer = null;
        }
      };

      upReq.on("socket", (socket) => {
        if (!socket) return;
        if (!socket.connecting) {
          reusedSocket = true;
          stage = "headers";
          return;
        }
        const isHttps = targetUrl.protocol === "https:";
        // Arm a bounded connect/TLS timer so hung TCP SYNs or TLS handshakes fail fast
        // instead of waiting for the full 240s-600s generation read timeout.
        if (connectTimeoutMs > 0 && Number.isFinite(connectTimeoutMs)) {
          clearConnectTimer();
          connectTimer = setTimeout(() => {
            connectTimer = null;
            if (settled) return;
            const elapsedMs = Math.max(0, Date.now() - startedAtMs);
            const timeoutErr = new Error(
              `Upstream ${stage} timeout after ${elapsedMs}ms (connectLimit=${connectTimeoutMs}ms, stage=${stage}, host=${targetUrl.host})`
            );
            timeoutErr.code = "ETIMEDOUT";
            upReq.destroy(timeoutErr);
          }, connectTimeoutMs);
          connectTimer.unref?.();
        }
        const onTcpConnect = () => {
          if (isHttps) {
            if (stage === "connect") stage = "tls_handshake";
          } else {
            if (stage === "connect") stage = "headers";
            clearConnectTimer();
          }
        };
        const onSecureConnect = () => {
          if (stage === "connect" || stage === "tls_handshake") stage = "headers";
          clearConnectTimer();
        };
        socket.once("connect", onTcpConnect);
        if (isHttps) {
          socket.once("secureConnect", onSecureConnect);
        }
        socket.once("close", clearConnectTimer);
        socket.once("error", clearConnectTimer);
      });

      if (clientRes) {
        if (clientRes.destroyed || clientRes.writableEnded) {
          abortBoth();
          settleWithCleanup({ networkError: "Client disconnected" });
          return;
        }
        clientRes.on("close", onClientClose);
      }

      upReq.setTimeout(upstreamTimeoutMs, () => {
        const elapsedMs = Math.max(0, Date.now() - startedAtMs);
        const limitLabel =
          stage === "connect" || stage === "tls_handshake"
            ? `connectLimit=${connectTimeoutMs}ms, responseLimit=${upstreamTimeoutMs}ms`
            : `limit=${upstreamTimeoutMs}ms`;
        const timeoutErr = new Error(
          `Upstream timeout after ${elapsedMs}ms (${limitLabel}, stage=${stage}, host=${targetUrl.host})`
        );
        timeoutErr.code = "ETIMEDOUT";
        upReq.destroy(timeoutErr);
      });

      if (reqBody.length > 0) {
        upReq.write(reqBody);
      }
      upReq.end();
    });
  }

  triggerQuotaRefreshIfStale() {
    const cache = this.quotaCache;
    if (cache && !cache.partial && Date.now() - cache.fetchedAt < QUOTA_CACHE_TTL_MS) {
      return "hit";
    }
    if (!this.quotaInFlight) {
      void this.getUsageSummary(false).catch(() => {});
    }
    return cache?.data ? "stale" : "miss";
  }

  warmCachesOnBoot() {
    return this.triggerQuotaRefreshIfStale();
  }

  async refreshSingleAccount(params = {}) {
    const prov = String(params?.provider || "").trim().toLowerCase();
    const targetId = String(params?.id || params?.profileName || "").trim();

    if (!prov || prov === "antigravity" || prov === "google" || prov === "claude-desktop") {
      if (!targetId) {
        const err = new Error("Account profileName or id is required.");
        err.statusCode = 400;
        throw err;
      }
      const disc = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        disabledEmails: this.disabledEmails,
        activeProfile: this.activeProfileOverride,
      });
      const activeName = this.getActiveProfileName(disc);
      const p = (disc.profiles || []).find(
        (pr) => pr && (pr.name === targetId || (pr.email && pr.email.toLowerCase() === targetId.toLowerCase()))
      );
      if (!p) {
        const err = new Error(`Account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      if (!p.hasCredentials) {
        const err = new Error(`No credentials found for ${p.email || p.name}.`);
        err.statusCode = 401;
        throw err;
      }

      let cdUntil = this.getCooldownUntil(p.name);
      if (p.authMethod === "claude" && typeof p.claudeCooldownUntil === "number" && p.claudeCooldownUntil > cdUntil) {
        cdUntil = p.claudeCooldownUntil;
      }
      const cfgSnapshot = this.getAgenticConfig();
      const cachedPlanEntry = this.planCache.get(p.name);
      const isDisabled = this.isProfileDisabled(p);
      const base = {
        name: p.name,
        email: p.email,
        plan:
          (cachedPlanEntry && cachedPlanEntry.plan) ||
          getAccountMapValue(cfgSnapshot.accountPlans, p) ||
          normalizePlanLabel(p.plan) ||
          null,
        active: !isDisabled && p.name === activeName,
        disabled: isDisabled,
        inPool: !isDisabled,
        hasCredentials: p.hasCredentials,
        inCooldown: cdUntil > Date.now(),
        cooldownUntil: cdUntil > Date.now() ? new Date(cdUntil).toISOString() : null,
        cooldownRemainingSec: cdUntil > Date.now() ? Math.ceil((cdUntil - Date.now()) / 1000) : 0,
        groups: [],
        models: [],
        error: null,
      };

      if (p.authMethod === "claude") {
        const snap = getClaudeDesktopQuotaSnapshot();
        const usage = p.claudeUsage && typeof p.claudeUsage === "object" ? p.claudeUsage : null;
        const claudePlan =
          extractClaudePlanFromObj(p) ||
          extractClaudePlanFromObj(usage) ||
          extractClaudePlanFromObj(snap) ||
          base.plan ||
          null;
        if (claudePlan) base.plan = claudePlan;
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
        const desc = snap?.description || (base.inCooldown ? "Cooling down" : "Claude Desktop pool");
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
      } else {
        const ccUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE || DEFAULT_CLOUD_CODE_UPSTREAM;
        const loadCodeAssistPayload = {
          metadata: { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" },
        };
        const { accessToken } = await this.getFreshAccessToken(p.name, true);
        const headersBase = {
          "Content-Type": "application/json",
          "User-Agent": DEFAULT_ANTIGRAVITY_USER_AGENT,
          "X-Aicode-Account-Track": "consumer",
        };
        const callCloud = async (ep, payload, tok) =>
          httpRequest(`${ccUpstream}${ep}`, {
            method: "POST",
            headers: { ...headersBase, Authorization: `Bearer ${tok}` },
            body: Buffer.from(JSON.stringify(payload), "utf8"),
            timeoutMs: 10_000,
          });
        const [summaryResp, quotaResp, planResp] = await Promise.all([
          callCloud("/v1internal:retrieveUserQuotaSummary", {}, accessToken),
          callCloud("/v1internal:retrieveUserQuota", {}, accessToken),
          callCloud("/v1internal:loadCodeAssist", loadCodeAssistPayload, accessToken).catch(() => null),
        ]);

        if (planResp && planResp.statusCode >= 200 && planResp.statusCode < 300) {
          try {
            const pJson = JSON.parse(planResp.body.toString("utf8"));
            const rawTier =
              pJson?.paidTier?.id ||
              pJson?.paidTier?.name ||
              pJson?.currentTier?.id ||
              pJson?.currentTier?.name ||
              null;
            const normalizedPlan = normalizePlanLabel(rawTier);
            if (normalizedPlan) {
              base.plan = normalizedPlan;
              this.planCache.set(p.name, { fetchedAt: Date.now(), plan: normalizedPlan });
            }
          } catch {}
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
                    remainingFraction: typeof b.remainingFraction === "number" ? b.remainingFraction : 1,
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
              remainingFraction: typeof b.remainingFraction === "number" ? b.remainingFraction : 1,
              resetTime: b.resetTime || null,
            }));
          }
        } else if (!base.groups.length) {
          const qText = quotaResp.body ? quotaResp.body.toString("utf8") : "";
          const isSusp = isSuspendedAccountResponse(quotaResp.statusCode, qText);
          if (isSusp) {
            base.suspended = true;
            this.markSuspended(p.name);
          }
          const err = new Error(
            isSusp
              ? `Account ${p.email || p.name} is suspended (HTTP ${quotaResp.statusCode}).`
              : `Quota request failed (HTTP ${quotaResp.statusCode})`
          );
          err.statusCode = quotaResp.statusCode >= 400 ? quotaResp.statusCode : 502;
          throw err;
        }
      }

      const matchesAcct = (a) =>
        Boolean(a) &&
        (a.name === p.name ||
          (p.email && a.email && String(a.email).toLowerCase() === String(p.email).toLowerCase()));
      if (this.quotaCache?.data && Array.isArray(this.quotaCache.data.accounts)) {
        const nextAccounts = this.quotaCache.data.accounts.slice();
        const idx = nextAccounts.findIndex(matchesAcct);
        if (idx >= 0) nextAccounts[idx] = base;
        else nextAccounts.push(base);
        const isPartial = Boolean(this.quotaCache.partial || this.quotaCache.data.partial);
        this.quotaCache = {
          fetchedAt: isPartial ? this.quotaCache.fetchedAt : Date.now(),
          partial: isPartial,
          data: {
            ...this.quotaCache.data,
            accounts: nextAccounts,
            ...(isPartial ? { partial: true } : {}),
          },
        };
      } else {
        this.quotaCache = {
          fetchedAt: Date.now(),
          partial: true,
          data: {
            fetchedAt: new Date().toISOString(),
            activeProfile: activeName,
            partial: true,
            accounts: [base],
            mergedModels: [],
            mergedGroups: [],
          },
        };
      }
      return {
        ok: true,
        provider: "antigravity",
        profileName: p.name,
        account: base,
        status: this.getStatus(),
        usage: this.quotaCache.data,
      };
    }

    if (prov === "minimax") {
      const loginMgr = this.getMinimaxLoginManager();
      const settings = this.getPersonaSettings();
      const accts = loginMgr.listAccounts()?.accounts || [];
      const acct = targetId ? accts.find((a) => a && a.id === targetId) : accts[0];
      if (!acct) {
        const err = new Error(`MiniMax account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      if (acct.authMode === "oauth" && acct.refreshToken && typeof loginMgr.forceRefreshAccount === "function") {
        await loginMgr.forceRefreshAccount(acct.id);
      }
      await loginMgr.refreshAllQuotas(settings.region);
      return { ok: true, provider: "minimax", id: acct.id, state: this.buildPersonaStatePayload() };
    }

    if (prov === "claude") {
      const mgr = this.getClaudeProviderManager();
      const accts = mgr.listAccounts()?.accounts || [];
      if (targetId && !accts.some((a) => a && a.id === targetId)) {
        const err = new Error(`Claude account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      await mgr.refreshModels();
      return { ok: true, provider: "claude", id: targetId, providersState: this.buildProvidersStatePayload() };
    }

    if (prov === "aistudio") {
      const mgr = this.getAiStudioProviderManager();
      const accts = mgr.listAccounts()?.accounts || [];
      if (targetId && !accts.some((a) => a && a.id === targetId)) {
        const err = new Error(`AI Studio account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      await mgr.refreshModels();
      return { ok: true, provider: "aistudio", id: targetId, providersState: this.buildProvidersStatePayload() };
    }

    if (prov === "geminiweb") {
      const mgr = this.getGeminiWebProviderManager();
      const accts = mgr.listAccounts()?.accounts || [];
      if (targetId && !accts.some((a) => a && a.id === targetId)) {
        const err = new Error(`Gemini Web account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      await mgr.refreshModels();
      return { ok: true, provider: "geminiweb", id: targetId, providersState: this.buildProvidersStatePayload() };
    }

    if (prov === "opencode") {
      const mgr = this.getOpencodeProviderManager();
      const accts = mgr.listAccounts()?.accounts || [];
      if (targetId && !accts.some((a) => a && a.id === targetId)) {
        const err = new Error(`OpenCode account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      if (typeof personaMod.fetchLiveOpencodeZenModelIds === "function") {
        let timer;
        try {
          await Promise.race([
            personaMod.fetchLiveOpencodeZenModelIds(),
            new Promise((_, reject) => {
              timer = setTimeout(() => reject(new Error("OpenCode model refresh timed out")), 5000);
            }),
          ]);
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
      return { ok: true, provider: "opencode", id: targetId, providersState: this.buildProvidersStatePayload() };
    }

    if (prov === "freebuff") {
      const mgr = this.getFreebuffProviderManager();
      const accts = mgr.listAccounts()?.accounts || [];
      if (targetId && !accts.some((a) => a && a.id === targetId)) {
        const err = new Error(`Freebuff account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      await Promise.all([mgr.refreshCatalog(), mgr.fetchAllUsage({ force: true })]);
      return { ok: true, provider: "freebuff", id: targetId, providersState: this.buildProvidersStatePayload() };
    }

    if (prov === "chatgpt") {
      const mgr = this.getChatGptProviderManager();
      const accts = mgr.listAccounts()?.accounts || [];
      const acct = targetId ? accts.find((a) => a && a.id === targetId) : accts[0];
      if (!acct) {
        const err = new Error(`ChatGPT account not found: ${targetId}`);
        err.statusCode = 404;
        throw err;
      }
      await mgr.refreshAccountSession(acct.id);
      await mgr.refreshModels().catch(() => {});
      this._chatgptUsageCache = null;
      const chatgptUsage = await this.getChatGptUsageSummary(true);
      return {
        ok: true,
        provider: "chatgpt",
        id: acct.id,
        chatgptUsage,
        providersState: this.buildProvidersStatePayload(),
      };
    }

    if (prov === "tokenmaxxing") {
      const mgr = this.getTokenmaxxingManager();
      const cfg = this.getAgenticConfig();
      const enabled = cfg?.mods?.tokenmaxxing !== false;
      const me = await mgr.fetchMe();
      if (enabled) await mgr.syncUsage().catch(() => null);
      const summary = mgr.getLocalSummary();
      return {
        ok: true,
        provider: "tokenmaxxing",
        id: targetId,
        tokenmaxxingState: { enabled, ...summary, user: me?.user || me || null },
      };
    }

    const err = new Error(`Unknown provider: ${prov}`);
    err.statusCode = 400;
    throw err;
  }

  async getUsageSummary(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.quotaCache && !this.quotaCache.partial && now - this.quotaCache.fetchedAt < QUOTA_CACHE_TTL_MS) {
      return { ...this.quotaCache.data, cacheHit: true };
    }
    if (!forceRefresh && this.quotaInFlight) {
      return this.quotaInFlight;
    }

    const fetchSeq = (this.quotaFetchSeq = (this.quotaFetchSeq || 0) + 1);
    const inFlightPromise = (async () => {
      const disc = discoverProfiles({
        disabledProfiles: this.disabledProfiles,
        disabledEmails: this.disabledEmails,
        activeProfile: this.activeProfileOverride,
      });
      const activeName = this.getActiveProfileName(disc);
      const ccUpstream = process.env.AGY_UPSTREAM_CLOUD_CODE || DEFAULT_CLOUD_CODE_UPSTREAM;
      const cfgSnapshot = this.getAgenticConfig();
      const discoveredPlans = {};
      const loadCodeAssistPayload = {
        metadata: { ideType: "IDE_UNSPECIFIED", platform: "PLATFORM_UNSPECIFIED", pluginType: "GEMINI" },
      };

      const accountResults = await Promise.all(
        disc.profiles
          .filter((p) => !p.claudeExcluded)
          .map(async (p) => {
          const isDisabled = this.isProfileDisabled(p);
          let cdUntil = this.getCooldownUntil(p.name);
          if (p.authMethod === "claude" && typeof p.claudeCooldownUntil === "number" && p.claudeCooldownUntil > cdUntil) {
            cdUntil = p.claudeCooldownUntil;
          }
          const cachedPlanEntry = this.planCache.get(p.name);
          const planFresh =
            !forceRefresh &&
            cachedPlanEntry &&
            typeof cachedPlanEntry.fetchedAt === "number" &&
            Date.now() - cachedPlanEntry.fetchedAt < PLAN_CACHE_TTL_MS;
          const base = {
            name: p.name,
            email: p.email,
            plan:
              (cachedPlanEntry && cachedPlanEntry.plan) ||
              getAccountMapValue(cfgSnapshot.accountPlans, p) ||
              normalizePlanLabel(p.plan) ||
              null,
            active: !isDisabled && p.name === activeName,
            disabled: isDisabled,
            inPool: !isDisabled,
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

          if (p.authMethod === "claude") {
            const snap = getClaudeDesktopQuotaSnapshot();
            const usage = p.claudeUsage && typeof p.claudeUsage === "object" ? p.claudeUsage : null;
            const claudePlan =
              extractClaudePlanFromObj(p) ||
              extractClaudePlanFromObj(usage) ||
              extractClaudePlanFromObj(snap) ||
              base.plan ||
              null;
            if (claudePlan) {
              base.plan = claudePlan;
            }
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
              "User-Agent": DEFAULT_ANTIGRAVITY_USER_AGENT,
              "X-Aicode-Account-Track": "consumer",
            };

            const callCloud = async (ep, payload, tok) =>
              httpRequest(`${ccUpstream}${ep}`, {
                method: "POST",
                headers: { ...headersBase, Authorization: `Bearer ${tok}` },
                body: Buffer.from(JSON.stringify(payload), "utf8"),
                timeoutMs: 10_000,
              });

            let [summaryResp, quotaResp, planResp] = await Promise.all([
              callCloud("/v1internal:retrieveUserQuotaSummary", {}, accessToken),
              callCloud("/v1internal:retrieveUserQuota", {}, accessToken),
              planFresh
                ? Promise.resolve(null)
                : callCloud("/v1internal:loadCodeAssist", loadCodeAssistPayload, accessToken).catch(() => null),
            ]);

            if (
              summaryResp.statusCode === 401 ||
              quotaResp.statusCode === 401 ||
              (!planFresh && planResp?.statusCode === 401)
            ) {
              ({ accessToken } = await this.getFreshAccessToken(p.name, true));
              const needQuotaRetry = summaryResp.statusCode === 401 || quotaResp.statusCode === 401;
              const needPlanRetry = !planFresh && (!planResp || planResp.statusCode === 401);
              [summaryResp, quotaResp, planResp] = await Promise.all([
                needQuotaRetry
                  ? callCloud("/v1internal:retrieveUserQuotaSummary", {}, accessToken)
                  : Promise.resolve(summaryResp),
                needQuotaRetry
                  ? callCloud("/v1internal:retrieveUserQuota", {}, accessToken)
                  : Promise.resolve(quotaResp),
                needPlanRetry
                  ? callCloud("/v1internal:loadCodeAssist", loadCodeAssistPayload, accessToken).catch(() => null)
                  : Promise.resolve(planResp),
              ]);
            }

            if (planResp && planResp.statusCode >= 200 && planResp.statusCode < 300) {
              try {
                const pJson = JSON.parse(planResp.body.toString("utf8"));
                const rawTier =
                  pJson?.paidTier?.id ||
                  pJson?.paidTier?.name ||
                  pJson?.currentTier?.id ||
                  pJson?.currentTier?.name ||
                  null;
                const normalizedPlan = normalizePlanLabel(rawTier);
                if (normalizedPlan) {
                  base.plan = normalizedPlan;
                  this.planCache.set(p.name, { fetchedAt: Date.now(), plan: normalizedPlan });
                  discoveredPlans[p.name] = normalizedPlan;
                  if (typeof p.email === "string" && p.email.trim()) {
                    discoveredPlans[p.email.trim().toLowerCase()] = normalizedPlan;
                  }
                }
              } catch {}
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
              const qText = quotaResp.body ? quotaResp.body.toString("utf8") : "";
              if (isSuspendedAccountResponse(quotaResp.statusCode, qText)) {
                base.suspended = true;
                this.markSuspended(p.name);
              }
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

      const getGroupKind = (displayName) => {
        const name = String(displayName || "");
        if (/claude|gpt|third[- ]?party|3p/i.test(name)) return "3p";
        if (/gemini|all models/i.test(name)) return "gemini";
        return null;
      };
      const getModelGroupKind = (modelId) => {
        const id = String(modelId || "");
        if (THIRD_PARTY_MODEL_RE.test(id) || /claude|gpt/i.test(id)) return "3p";
        if (/gemini|neon|helium|hydrogen/i.test(id)) return "gemini";
        return null;
      };

      for (const acct of accountResults) {
        if (!acct || acct.disabled || acct.inPool === false) continue;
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

      let stateChanged = false;
      const syncNowMs = Date.now();
      for (const acct of accountResults) {
        if (acct && !acct.error && this.suspended.has(acct.name) && !acct.suspended) {
          this.suspended.delete(acct.name);
          stateChanged = true;
        }
        if (!acct || acct.error || this.isSuspendedProfile(acct.name)) continue;

        const gGroups = Array.isArray(acct.groups) ? acct.groups : [];
        const gem =
          gGroups.find((g) => /gemini/i.test(String(g?.displayName || ""))) ||
          gGroups.find((g) => /all models/i.test(String(g?.displayName || ""))) ||
          null;
        const threeP = gGroups.find((g) => /claude|gpt|third[- ]?party|3p/i.test(String(g?.displayName || ""))) || null;
        const activeBucketsOf = (grp) =>
          (Array.isArray(grp?.buckets) ? grp.buckets : []).filter(
            (b) => b && !b.disabled && typeof b.remainingFraction === "number"
          );
        const earliestExhaustedReset = (buckets) => {
          let earliest = 0;
          for (const b of buckets) {
            if (b.remainingFraction !== 0) continue;
            const ts = Date.parse(b?.resetTime || "");
            if (Number.isFinite(ts) && ts > syncNowMs && (!earliest || ts < earliest)) {
              earliest = ts;
            }
          }
          return earliest;
        };

        const activeGemBuckets = activeBucketsOf(gem);
        const active3pBuckets = activeBucketsOf(threeP);
        const threePExhaustedReset = earliestExhaustedReset(active3pBuckets);

        // Sync per-model cooldowns from retrieveUserQuota buckets instead of poisoning the whole account.
        const modelsList = Array.isArray(acct.models) ? acct.models : [];
        for (const m of modelsList) {
          if (!m || !m.modelId) continue;
          const mReset = Date.parse(m.resetTime || "");
          if (m.remainingFraction === 0 && Number.isFinite(mReset) && mReset > syncNowMs) {
            if (this.setModelCooldown(acct.name, m.modelId, mReset, { save: false, source: "quota_sync" })) {
              stateChanged = true;
            }
          } else if (THIRD_PARTY_MODEL_RE.test(m.modelId) && threePExhaustedReset > syncNowMs) {
            // Google reports 1.0 in retrieveUserQuota for 3p models even when 3p-weekly is 0%.
            if (this.setModelCooldown(acct.name, m.modelId, threePExhaustedReset, { save: false, source: "quota_sync" })) {
              stateChanged = true;
            }
          } else if (typeof m.remainingFraction === "number" && m.remainingFraction > 0) {
            // Google's retrieveUserQuota reflects the shared 5h group bucket, so do not clear
            // an active short individual-model 429 window (<= 60m) set from an upstream 429.
            const cdKey = this.getModelCooldownKey(acct.name, m.modelId);
            const cdUntil = this.getModelCooldownUntil(acct.name, m.modelId);
            const cdSource = cdKey ? this.modelCooldownSources.get(cdKey) : "";
            const keepIndividual429 =
              cdSource === "upstream_429" && cdUntil > syncNowMs && cdUntil - syncNowMs <= 60 * 60_000;
            if (!keepIndividual429 && this.clearModelCooldown(acct.name, m.modelId)) {
              stateChanged = true;
            }
          }
        }

        // Only set a global account cooldown when all non-disabled Gemini buckets are 0% and
        // no other chat group (such as Claude/3p) still has active positive quota.
        const allGemZero =
          activeGemBuckets.length > 0 && activeGemBuckets.every((b) => b.remainingFraction === 0);
        const otherActiveGroups = gGroups.filter((g) => g !== gem);
        const otherGroupHasPositive = otherActiveGroups.some((g) =>
          activeBucketsOf(g).some((b) => b.remainingFraction > 0)
        );
        if (allGemZero && !otherGroupHasPositive) {
          const allActiveBuckets = gGroups.flatMap((g) => activeBucketsOf(g));
          const globalReset = earliestExhaustedReset(allActiveBuckets) || earliestExhaustedReset(activeGemBuckets);
          if (globalReset > syncNowMs) {
            const prevCd = this.cooldowns.get(acct.name) || 0;
            if (globalReset > prevCd || prevCd - syncNowMs > 15 * 60_000) {
              if (globalReset !== prevCd) {
                this.cooldowns.set(acct.name, globalReset);
                this.statusSeq = (this.statusSeq || 0) + 1;
                stateChanged = true;
              }
            }
            const effectiveCd = this.cooldowns.get(acct.name) || globalReset;
            acct.inCooldown = true;
            acct.cooldownUntil = new Date(effectiveCd).toISOString();
            acct.cooldownRemainingSec = Math.ceil((effectiveCd - syncNowMs) / 1000);
          }
        } else if (this.cooldowns.has(acct.name)) {
          const hasAnyPositive =
            activeGemBuckets.some((b) => b.remainingFraction > 0) || otherGroupHasPositive;
          if (hasAnyPositive) {
            this.cooldowns.delete(acct.name);
            acct.inCooldown = false;
            acct.cooldownUntil = null;
            acct.cooldownRemainingSec = 0;
            stateChanged = true;
          }
        }
      }
      if (stateChanged) {
        this.scheduleSaveProxyState();
      }

      const nowMs = Date.now();
      // Compute per-account effective group quota (min across active buckets, 0 if suspended/cooldown).
      // Also track each account's weekly bucket fraction so short-window buckets (5h) do not report
      // usable headroom when weekly is already 0%.
      const acctEffectiveByGroupKind = new Map();
      const acctWeeklyByGroupKey = new Map();
      const acctExhaustedResetsByGroupKind = new Map();
      const acctStateByName = new Map();
      for (const acct of accountResults) {
        if (!acct || !acct.name) continue;
        acctStateByName.set(acct.name, acct);
        const suspended = this.isSuspendedProfile(acct.name) || acct.suspended === true;
        const gGroups = Array.isArray(acct.groups) ? acct.groups : [];
        const effMap = new Map();
        const exhaustedMap = new Map();
        for (const g of gGroups) {
          const gKey = g.displayName || "Other";
          const gKind = getGroupKind(gKey);
          const activeBuckets = (Array.isArray(g?.buckets) ? g.buckets : []).filter(
            (b) => b && !b.disabled && typeof b.remainingFraction === "number"
          );
          const weeklyBucket = activeBuckets.find((b) => b.window === "weekly") || null;
          if (weeklyBucket) {
            acctWeeklyByGroupKey.set(`${acct.name}\0${gKey}`, suspended ? 0 : weeklyBucket.remainingFraction);
          }
          if (!gKind) continue;
          const eff =
            suspended || acct.inCooldown || acct.error
              ? 0
              : activeBuckets.length > 0
                ? Math.max(0, Math.min(...activeBuckets.map((b) => b.remainingFraction)))
                : 1;
          const prevEff = effMap.get(gKind);
          effMap.set(gKind, prevEff === undefined ? eff : Math.min(prevEff, eff));
          const zeroResets = activeBuckets
            .filter((b) => b.remainingFraction === 0 && b.resetTime)
            .map((b) => b.resetTime);
          if (zeroResets.length > 0) {
            const list = exhaustedMap.get(gKind) || [];
            list.push(...zeroResets);
            exhaustedMap.set(gKind, list);
          }
        }
        acctEffectiveByGroupKind.set(acct.name, effMap);
        acctExhaustedResetsByGroupKind.set(acct.name, exhaustedMap);
      }

      const mergedModels = [...mergedModelsMap.values()]
        .map((m) => {
          const mKind = getModelGroupKind(m.modelId);
          const effFracs = [];
          const exhaustedResets = [];
          let bestEffective = 0;
          let bestAccount = null;
          for (const [acctName, acctInfo] of Object.entries(m.perAccount)) {
            const acctObj = acctStateByName.get(acctName);
            const suspended =
              this.isSuspendedProfile(acctName) || Boolean(acctObj?.suspended) || Boolean(acctObj?.error);
            const inCooldown = Boolean(acctObj?.inCooldown);
            acctInfo.inCooldown = inCooldown;
            const rawFrac = typeof acctInfo.remainingFraction === "number" ? acctInfo.remainingFraction : 0;
            const modelCdUntil = this.getModelCooldownUntil(acctName, m.modelId);
            const modelInCooldown = modelCdUntil > nowMs;
            let effFrac = rawFrac;
            if (suspended || inCooldown || modelInCooldown) {
              effFrac = 0;
            } else if (mKind) {
              const gEff = acctEffectiveByGroupKind.get(acctName)?.get(mKind);
              if (typeof gEff === "number") {
                effFrac = Math.min(effFrac, gEff);
              }
            }
            effFrac = Math.max(0, Math.min(1, effFrac));
            acctInfo.effectiveRemainingFraction = effFrac;
            effFracs.push(effFrac);
            if (effFrac > bestEffective || (effFrac > 0 && effFrac === bestEffective && !bestAccount)) {
              bestEffective = effFrac;
              bestAccount = acctName;
            }
            if (effFrac === 0) {
              if (acctInfo.resetTime) exhaustedResets.push(acctInfo.resetTime);
              if (modelInCooldown) exhaustedResets.push(new Date(modelCdUntil).toISOString());
              if (mKind) {
                const gResets = acctExhaustedResetsByGroupKind.get(acctName)?.get(mKind);
                if (gResets && gResets.length > 0) exhaustedResets.push(...gResets);
              }
            }
          }
          const sumFrac = effFracs.reduce((a, b) => a + b, 0);
          const cumulativeRemainingFraction = Math.max(0, Math.min(1, sumFrac));
          const resetTime =
            cumulativeRemainingFraction === 0
              ? pickEarliestResetTime(exhaustedResets.length > 0 ? exhaustedResets : m.resetTimes, nowMs)
              : pickEarliestResetTime(m.resetTimes, nowMs);
          return {
            modelId: m.modelId,
            bestRemainingFraction: bestEffective,
            combinedRemainingFraction: sumFrac / Math.max(1, effFracs.length),
            cumulativeRemainingFraction,
            bestAccount,
            resetTime,
            perAccount: m.perAccount,
          };
        })
        .sort((a, b) => a.modelId.localeCompare(b.modelId));

      const mergedGroups = [...mergedGroupsMap.values()].map((g) => {
        const gKey = g.displayName || "Other";
        const gKind = getGroupKind(gKey);
        const effFracs = [];
        const groupExhaustedResets = [];
        for (const acct of accountResults) {
          if (!acct || !acct.name || acct.error || acct.disabled || acct.inPool === false) continue;
          const suspended = this.isSuspendedProfile(acct.name) || acct.suspended === true;
          if (suspended) {
            effFracs.push(0);
            continue;
          }
          const gEff = gKind ? acctEffectiveByGroupKind.get(acct.name)?.get(gKind) : undefined;
          if (typeof gEff === "number") {
            effFracs.push(gEff);
            if (gEff === 0) {
              const rList = acctExhaustedResetsByGroupKind.get(acct.name)?.get(gKind);
              if (rList && rList.length > 0) groupExhaustedResets.push(...rList);
            }
          }
        }
        const effectiveRemainingFraction =
          effFracs.length > 0 ? Math.max(0, Math.min(1, effFracs.reduce((a, c) => a + c, 0))) : undefined;
        const effectiveResetTime =
          effectiveRemainingFraction === 0
            ? pickEarliestResetTime(groupExhaustedResets, nowMs)
            : null;
        return {
          displayName: g.displayName,
          description: g.description,
          ...(typeof effectiveRemainingFraction === "number" ? { effectiveRemainingFraction } : {}),
          ...(effectiveResetTime ? { effectiveResetTime } : {}),
          buckets: [...g.buckets.values()].map((b) => {
            const effBucketFracs = [];
            for (const [acctName, acctInfo] of Object.entries(b.perAccount)) {
              const acctObj = acctStateByName.get(acctName);
              const suspended =
                this.isSuspendedProfile(acctName) || Boolean(acctObj?.suspended) || Boolean(acctObj?.error);
              let frac = typeof acctInfo.remainingFraction === "number" ? acctInfo.remainingFraction : 0;
              if (suspended || acctObj?.inCooldown || acctInfo.disabled) {
                frac = 0;
              } else if (b.window !== "weekly") {
                const weeklyFrac = acctWeeklyByGroupKey.get(`${acctName}\0${gKey}`);
                if (typeof weeklyFrac === "number") {
                  frac = Math.min(frac, weeklyFrac);
                }
              }
              effBucketFracs.push(Math.max(0, Math.min(1, frac)));
            }
            const sumFrac = effBucketFracs.reduce((a, c) => a + c, 0);
            const combinedRemainingFraction = sumFrac / Math.max(1, effBucketFracs.length);
            const cumulativeRemainingFraction = Math.max(0, Math.min(1, sumFrac));
            const resetTime = pickEarliestResetTime(b.resetTimes, nowMs);
            const bucketObj = {
              bucketId: b.bucketId,
              displayName: b.displayName,
              window: b.window,
              bestRemainingFraction: b.bestRemainingFraction,
              combinedRemainingFraction,
              cumulativeRemainingFraction,
              bestAccount: b.bestAccount,
              resetTime,
              disabled: b.allDisabled && Object.keys(b.perAccount).length > 0,
              rawDescriptions: b.descriptions,
              perAccount: b.perAccount,
            };
            bucketObj.description = buildMergedBucketDescription(bucketObj, nowMs);
            return bucketObj;
          }),
        };
      });

      if (Object.keys(discoveredPlans).length > 0) {
        const curPlans = cfgSnapshot.accountPlans && typeof cfgSnapshot.accountPlans === "object"
          ? cfgSnapshot.accountPlans
          : {};
        const changedPlans = {};
        for (const [k, v] of Object.entries(discoveredPlans)) {
          if (curPlans[k] !== v) changedPlans[k] = v;
        }
        if (Object.keys(changedPlans).length > 0) {
          try {
            this.saveAgenticConfig({ accountPlans: changedPlans });
          } catch {}
        }
      }

      // Preserve previously loaded disabled/excluded account rows in data.accounts
      // without letting them contribute to mergedGroups/mergedModels pooled quota.
      const combinedAccounts = accountResults.slice();
      const seenNames = new Set(combinedAccounts.map((a) => a?.name).filter(Boolean));
      const seenEmails = new Set(
        combinedAccounts.map((a) => (a?.email ? String(a.email).toLowerCase() : "")).filter(Boolean)
      );
      const knownProfilesByName = new Map(disc.profiles.map((p) => [p.name, p]));
      const prevAccounts = Array.isArray(this.quotaCache?.data?.accounts) ? this.quotaCache.data.accounts : [];
      for (const prevAcct of prevAccounts) {
        if (!prevAcct || !prevAcct.name) continue;
        const prevEmail = prevAcct.email ? String(prevAcct.email).toLowerCase() : "";
        if (seenNames.has(prevAcct.name) || (prevEmail && seenEmails.has(prevEmail))) continue;
        const prof = knownProfilesByName.get(prevAcct.name);
        if (prof && (this.isProfileDisabled(prof) || prof.claudeExcluded)) {
          combinedAccounts.push({ ...prevAcct, active: false });
          seenNames.add(prevAcct.name);
          if (prevEmail) seenEmails.add(prevEmail);
        }
      }

      const data = {
        fetchedAt: new Date().toISOString(),
        activeProfile: activeName,
        autoSwitch: this.autoSwitch,
        summaryDescription,
        accounts: combinedAccounts,
        mergedGroups,
        mergedModels,
        cacheHit: false,
      };
      if (fetchSeq >= (this.quotaAppliedSeq || 0)) {
        this.quotaAppliedSeq = fetchSeq;
        this.quotaCache = { fetchedAt: Date.now(), partial: false, data };
        if (this.availableModelsCache && !this.availableModelsCache.hadQuotaSummary) {
          this.invalidateAvailableModelsCache();
        }
      }
      return data;
    })();
    this.quotaInFlight = inFlightPromise;

    try {
      return await inFlightPromise;
    } finally {
      if (this.quotaInFlight === inFlightPromise) {
        this.quotaInFlight = null;
      }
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

function parseExplicitPersonaSpec(rawSpec) {
  const cleaned = String(rawSpec || "").trim().replace(/^persona:/i, "").trim();
  if (!cleaned) return { variantId: "", thinkingLevel: "" };
  const lastColon = cleaned.lastIndexOf(":");
  if (lastColon > 0) {
    const suffix = cleaned.slice(lastColon + 1).trim();
    const normEffort = personaMod.normalizeThinkingLevel(suffix);
    if (normEffort) {
      const candidateVariant = cleaned.slice(0, lastColon).trim();
      if (candidateVariant && personaMod.parseVariantId(candidateVariant)) {
        return { variantId: candidateVariant, thinkingLevel: normEffort };
      }
    }
  }
  return { variantId: cleaned, thinkingLevel: "" };
}

function extractRequestThinkingLevel(parsedReqObj) {
  if (!parsedReqObj || typeof parsedReqObj !== "object") return "";
  const target =
    parsedReqObj.request && typeof parsedReqObj.request === "object"
      ? parsedReqObj.request
      : parsedReqObj;
  const tc = target?.generationConfig?.thinkingConfig || target?.generation_config?.thinking_config;
  if (!tc || typeof tc !== "object") return "";
  const rawLevel = tc.thinkingLevel || tc.thinking_level || "";
  if (rawLevel) {
    return personaMod.normalizeThinkingLevel(rawLevel);
  }
  return "";
}

function createMemoryJsonResponse() {
  const chunks = [];
  return {
    statusCode: 200,
    headers: {},
    headersSent: false,
    writableEnded: false,
    destroyed: false,
    writeHead(status, headers = {}) {
      this.statusCode = status;
      this.headers = { ...this.headers, ...headers };
      this.headersSent = true;
    },
    write(chunk) {
      if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      return true;
    },
    end(chunk) {
      if (chunk != null) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), "utf8"));
      this.writableEnded = true;
    },
    on() {},
    off() {},
    removeListener() {},
    getBodyText() {
      return Buffer.concat(chunks).toString("utf8");
    },
  };
}

function sanitizeTabCompletion(prefix, rawSuggestion) {
  let text = String(rawSuggestion || "");
  if (!text) return "";
  text = text.replace(/\r\n/g, "\n");
  // Strip wrapping markdown code fences if the model returned one despite instructions.
  const fenceMatch = text.match(/^\s*```[a-zA-Z0-9_-]*\n?([\s\S]*?)\n?```\s*$/);
  if (fenceMatch) {
    text = fenceMatch[1];
  }
  // Strip matching outer straight quotes.
  const trimmed = text.trim();
  if (
    trimmed.length >= 2 &&
    ((trimmed.startsWith('"') && trimmed.endsWith('"')) ||
      (trimmed.startsWith("'") && trimmed.endsWith("'")))
  ) {
    text = trimmed.slice(1, -1);
  }
  const p = String(prefix || "");
  const midLine = p.length > 0 && !p.endsWith("\n");
  if (midLine) {
    text = text.replace(/^\n+/, "");
  }
  // Drop accidental prefix overlap where the model echoed the tail of the prompt.
  const tailMax = Math.min(p.length, 160);
  for (let len = Math.min(tailMax, text.length); len >= 4; len -= 1) {
    if (p.endsWith(text.slice(0, len))) {
      text = text.slice(len);
      break;
    }
  }
  // Avoid duplicating a leading space when prefix already ends with whitespace.
  if (/\s$/.test(p)) {
    text = text.replace(/^[ \t]+/, "");
  }
  if (text.length > 240) {
    text = text.slice(0, 240);
  }
  return text.replace(/[ \t]+$/, "");
}

function buildTabCompletePrompt(prefix, suffix, recentContext) {
  const parts = [
    "You are an inline prompt autocomplete engine for a software engineering chat composer.",
    "Continue the user's draft naturally with at most one short phrase or clause (max 15 words).",
    "Return ONLY the exact continuation text to insert at <CURSOR>, with no quotes, no markdown fences, and no explanation.",
    "Do not repeat text that is already before <CURSOR>.",
  ];
  if (recentContext) {
    parts.push("", `Recent context:\n${String(recentContext).slice(-600)}`);
  }
  const suf = String(suffix || "").slice(0, 500);
  parts.push("", `Draft:\n${prefix}<CURSOR>${suf}`);
  return parts.join("\n");
}

function isLoopbackRemoteAddress(remoteAddress) {
  const addr = String(remoteAddress || "").trim();
  return addr === "127.0.0.1" || addr === "::1" || addr === "::ffff:127.0.0.1";
}

function readStreamBuffer(stream) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let settled = false;
    const cleanup = () => {
      stream.off?.("data", onData);
      stream.off?.("end", onEnd);
      stream.off?.("error", onError);
      stream.off?.("aborted", onAborted);
      stream.off?.("close", onClose);
    };
    const onData = (c) => chunks.push(c);
    const onEnd = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks));
    };
    const onError = (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };
    const onAborted = () => onError(new Error("Request stream aborted"));
    const onClose = () => {
      if (!settled && !stream.complete) {
        onError(new Error("Request stream closed prematurely"));
      }
    };
    stream.on("data", onData);
    stream.on("end", onEnd);
    stream.on("error", onError);
    stream.on("aborted", onAborted);
    stream.on("close", onClose);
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

const HTML_ERROR_PAGE_RE = /^\s*(?:<!doctype\s+html|<html\b|<head\b|<body\b|<title\b)/i;
const MODEL_UNAVAILABLE_404_RE = /model|not[_\s-]?found|unavailable|requested entity/i;
const MODEL_UNAVAILABLE_400_RE =
  /model.*(?:unavailable|not[_\s-]?available|not[_\s-]?found|not[_\s-]?supported)|(?:unsupported|invalid|unavailable)\s+model|does not have access to model|requested entity was not found|model[_\s-]?unavailable/i;

function isModelUnavailableResponse(statusCode, bodyText) {
  if (statusCode === 503) return true;
  if (statusCode === 404) {
    // Generic Google HTML 404 pages ("Error 404 (Not Found)!!1") and empty 404s are route/URL errors, not model-unavailable errors.
    if (!bodyText || HTML_ERROR_PAGE_RE.test(bodyText)) return false;
    return MODEL_UNAVAILABLE_404_RE.test(bodyText);
  }
  if (statusCode === 400 && bodyText) {
    return MODEL_UNAVAILABLE_400_RE.test(bodyText);
  }
  return false;
}

const DISCARDED_FINISH_REASON_RE =
  /"finishReason"\s*:\s*"(MALFORMED_FUNCTION_CALL|UNEXPECTED_TOOL_CALL|RECITATION|SAFETY|OTHER|PROHIBITED_CONTENT|BLOCKLIST|SPII)"/i;
const DISCARDED_BLOCK_REASON_RE =
  /"blockReason"\s*:\s*"(?!BLOCK_REASON_UNSPECIFIED)[^"]+"/i;
const EMPTY_CANDIDATES_RE = /"candidates"\s*:\s*\[\s*\]/;

function isDiscardedGenerationResponse(statusCode, bodyText) {
  if (statusCode < 200 || statusCode >= 300) return false;
  if (!bodyText || typeof bodyText !== "string") return false;
  if (DISCARDED_FINISH_REASON_RE.test(bodyText)) return true;
  if (DISCARDED_BLOCK_REASON_RE.test(bodyText)) return true;
  if (EMPTY_CANDIDATES_RE.test(bodyText) && !bodyText.includes('"parts"')) return true;
  return false;
}

const SUSPENDED_TEXT_RE =
  /\b(?:account|user|access(?:\s+to\s+[\w.-]+)?)\s+(?:is\s+|has\s+been\s+)?(?:suspended|banned|terminated)\b|\b(?:account|user)[_\s-]*(?:suspended|banned|terminated|disabled)\b|\b(?:ACCOUNT_SUSPENDED|USER_SUSPENDED|TERMS_OF_SERVICE_VIOLATION|TOS_VIOLATION)\b/i;

function isSuspendedAccountResponse(statusCode, bodyText) {
  if (statusCode !== 403) return false;
  if (!bodyText) return false;
  return SUSPENDED_TEXT_RE.test(bodyText);
}

const ANTHROPIC_MODELS_URL = "https://api.anthropic.com/v1/models";
const FALLBACK_CLAUDE_MODELS = [
  { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
  { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
  { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
  { id: "claude-fable-5-2", label: "Claude Fable 5.2" },
  { id: "claude-opus-4-8", label: "Claude Opus 4.8" },
  { id: "claude-opus-4-7", label: "Claude Opus 4.7" },
  { id: "claude-opus-4-6", label: "Claude Opus 4.6" },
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
  label = label.replace(/^(?:Claude|Anthropic|Google)\s*:\s*/i, "");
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
      if (typeof item.defaultThinkingLevel === "string" && item.defaultThinkingLevel) {
        model.defaultThinkingLevel = item.defaultThinkingLevel;
      }
      if (Array.isArray(item.efforts) && item.efforts.length) model.efforts = item.efforts;
      if (typeof item.configurableThinkingEffort === "boolean") {
        model.configurableThinkingEffort = item.configurableThinkingEffort;
      }
    }
    out.push(model);
  }
  return out;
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
const CLAUDE_COOKIES_DISCOVERY_CACHE_MAX = 16;
const CLAUDE_COOKIES_LAST_CHECK = new Map();
const CLAUDE_COOKIES_MIN_RECHECK_MS = 30_000;

function setClaudeCookiesDiscoveryCache(key, value) {
  if (CLAUDE_COOKIES_DISCOVERY_CACHE.has(key)) {
    CLAUDE_COOKIES_DISCOVERY_CACHE.delete(key);
  } else if (CLAUDE_COOKIES_DISCOVERY_CACHE.size >= CLAUDE_COOKIES_DISCOVERY_CACHE_MAX) {
    const oldestKey = CLAUDE_COOKIES_DISCOVERY_CACHE.keys().next().value;
    if (oldestKey !== undefined) CLAUDE_COOKIES_DISCOVERY_CACHE.delete(oldestKey);
  }
  CLAUDE_COOKIES_DISCOVERY_CACHE.set(key, value);
}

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

  const throttleKey = `${configDir}|${destPath}`;
  const nowMs = Date.now();
  if (!opts.force && CLAUDE_COOKIES_LAST_CHECK.has(throttleKey)) {
    const prevCheck = CLAUDE_COOKIES_LAST_CHECK.get(throttleKey);
    if (prevCheck && nowMs - prevCheck.at < CLAUDE_COOKIES_MIN_RECHECK_MS) {
      if (!prevCheck.value || fs.existsSync(destPath)) return prevCheck.value;
    }
  }

  const dbEntries = getClaudeDesktopCookieDbPaths(configDir);
  if (dbEntries.length === 0) {
    CLAUDE_COOKIES_LAST_CHECK.set(throttleKey, { at: nowMs, value: null });
    return null;
  }

  const cacheKey = `${dbEntries.map((e) => `${e.dbPath}:${e.mtimeMs}`).join("|")}|${destPath}`;
  if (!opts.force && CLAUDE_COOKIES_DISCOVERY_CACHE.has(cacheKey)) {
    const cached = CLAUDE_COOKIES_DISCOVERY_CACHE.get(cacheKey);
    if (!cached || fs.existsSync(destPath)) {
      CLAUDE_COOKIES_LAST_CHECK.set(throttleKey, { at: nowMs, value: cached });
      return cached;
    }
  }

  const extracted = readClaudeDesktopCookies(configDir);
  if (!extracted || !extracted.sessionKey) {
    setClaudeCookiesDiscoveryCache(cacheKey, null);
    CLAUDE_COOKIES_LAST_CHECK.set(throttleKey, { at: nowMs, value: null });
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
  setClaudeCookiesDiscoveryCache(cacheKey, result);
  CLAUDE_COOKIES_LAST_CHECK.set(throttleKey, { at: Date.now(), value: result });
  return result;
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
          plan: extractClaudePlanFromObj(entry) || extractClaudePlanFromObj(cfg) || null,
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
      fiveHour:
        fh !== null
          ? { remainingFraction: Math.max(0, Math.min(1, 1 - fh)), resetTime: resetRaw ? String(resetRaw) : null }
          : null,
      weekly: sd !== null ? { remainingFraction: Math.max(0, Math.min(1, 1 - sd)), resetTime: null } : null,
      fable: xu !== null ? { remainingFraction: Math.max(0, Math.min(1, 1 - xu)), resetTime: null } : null,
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
          fiveHour: historyFallback?.fiveHour || null,
          weekly: historyFallback?.weekly || null,
          fable: historyFallback?.fable || null,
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
      fiveHour: historyFallback?.fiveHour || null,
      weekly: historyFallback?.weekly || null,
      fable: historyFallback?.fable || null,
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

const SHORT_MODEL_RATE_LIMIT_MAX_MS = 5 * 60_000; // < 5m or missing reset window never sets a model cooldown
// modelFallback.executeWithModelFallback runs candidates strictly in sequence, so one hung
// candidate would hold every later one. Fallback results are buffered, so a later candidate
// (attemptIndex > 0) can be abandoned safely after a deadline and the chain moves on. The first
// candidate keeps the existing long timeouts. Override with AGY_FALLBACK_ATTEMPT_DEADLINE_MS.
const FALLBACK_ATTEMPT_DEADLINE_MS = Math.max(
  5000,
  Number(process.env.AGY_FALLBACK_ATTEMPT_DEADLINE_MS) || 90_000
);

function executeFallbackChainWithDeadline(opts) {
  const inner = opts.invokeCandidate;
  const invokeCandidate = (candidate, payloadObj, ctx) => {
    if (typeof inner !== "function" || !(Number(ctx?.attemptIndex) > 0)) {
      return inner(candidate, payloadObj, ctx);
    }
    let timer = null;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(
        () => resolve({ networkError: `fallback attempt timed out after ${FALLBACK_ATTEMPT_DEADLINE_MS}ms` }),
        FALLBACK_ATTEMPT_DEADLINE_MS
      );
    });
    return Promise.race([Promise.resolve(inner(candidate, payloadObj, ctx)), deadline]).finally(() =>
      clearTimeout(timer)
    );
  };
  return modelFallback.executeWithModelFallback({ ...opts, invokeCandidate });
}

const SHORT_RATE_LIMIT_MAX_RETRIES = 2; // 1 initial attempt + 2 retries = 3 total attempts on the same account/model
const MINIMAX_TRANSIENT_MAX_RETRIES = 2;
const MINIMAX_SKIP_WRITE_STATUSES = Object.freeze([429, 401, 402, 405, 408, 500, 502, 503, 504, 529]);
const MINIMAX_TRANSIENT_STATUSES = new Set([405, 408, 500, 502, 503, 504, 529]);
const TRANSIENT_REUSED_SOCKET_CODES = new Set([
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
  "ERR_SOCKET_CLOSED",
  "ERR_STREAM_PREMATURE_CLOSE",
  "UND_ERR_SOCKET",
]);

function isTransientReusedSocketError(code = "") {
  return TRANSIENT_REUSED_SOCKET_CODES.has(String(code || "").trim().toUpperCase());
}

function isTransientMinimaxResult(result) {
  if (!result || typeof result !== "object") return false;
  if (result.aborted) return false;
  if (result.networkError || result.wafBlocked) return true;
  const code = Number(result.statusCode || 0);
  if (MINIMAX_TRANSIENT_STATUSES.has(code)) return true;
  if (code === 429 && result.errorKind === "rate_limit") return true;
  return false;
}
const NATIVE_UNHEALTHY_COOLDOWN_MS = 60_000;
const NATIVE_NETWORK_BACKOFF_BASE_MS = 1_500;
const NATIVE_NETWORK_BACKOFF_MAX_MS = 15_000;
const DEFAULT_NATIVE_UPSTREAM_TIMEOUT_MS = 120_000;
const GENERATE_NATIVE_UPSTREAM_BASE_TIMEOUT_MS = 240_000;
const MAX_NATIVE_UPSTREAM_TIMEOUT_MS = 600_000;
const NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS = 30_000;
// Dedicated agents so Node v24's globalAgent 5000ms socket timeout never aborts a native
// upstream connect/TLS handshake before forwardOnce's timeout applies.
// HTTP uses keepAlive: false (no idle sockets pinning local servers or test harnesses).
// HTTPS uses NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS (30s) for connect/idle while forwardOnce applies
// up to MAX_NATIVE_UPSTREAM_TIMEOUT_MS (600s) for response/body once connected.
const NATIVE_HTTP_AGENT = new http.Agent({
  keepAlive: false,
  maxSockets: 64,
});
const NATIVE_HTTPS_AGENT = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 1_000,
  maxSockets: 64,
  maxFreeSockets: 16,
  timeout: NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS,
});

function evictIdleNativeHttpsSockets(agent = NATIVE_HTTPS_AGENT) {
  let destroyed = 0;
  const freeSockets = agent && agent.freeSockets;
  if (!freeSockets || typeof freeSockets !== "object") return 0;
  for (const list of Object.values(freeSockets)) {
    if (!Array.isArray(list)) continue;
    for (const sock of [...list]) {
      try {
        sock.destroy();
        destroyed += 1;
      } catch {}
    }
  }
  return destroyed;
}

function buildNativeNetworkErrorEnvelope({
  account = "",
  model = "",
  networkError = "",
  attempts = 1,
  diag = null,
} = {}) {
  const acct = String(account || "").trim();
  const detail = String(networkError || "upstream connection failed");
  return {
    error: acct ? `Upstream network error (${acct}): ${detail}` : `Upstream network error: ${detail}`,
    code: "UPSTREAM_NETWORK_ERROR",
    account: acct,
    model: String(model || ""),
    attempts: Math.max(1, Number(attempts) || 1),
    ...(diag ? { diag } : {}),
  };
}

function computeNativeNetworkBackoffMs(failureIndex = 0) {
  const idx = Math.max(0, Math.floor(Number(failureIndex) || 0));
  return Math.min(NATIVE_NETWORK_BACKOFF_MAX_MS, NATIVE_NETWORK_BACKOFF_BASE_MS * (2 ** Math.min(idx, 4)));
}

function computeNativeUpstreamTimeoutMs(reqPath = "", reqBodyBytes = 0, explicitTimeoutMs = null) {
  if (Number.isFinite(explicitTimeoutMs) && explicitTimeoutMs > 0) {
    return Math.min(MAX_NATIVE_UPSTREAM_TIMEOUT_MS, Math.round(explicitTimeoutMs));
  }
  const pathname = String(reqPath || "").split("?")[0];
  const isGenerate = /:(?:generateContent|streamGenerateContent|generateChat)\b/i.test(pathname);
  if (!isGenerate) {
    return DEFAULT_NATIVE_UPSTREAM_TIMEOUT_MS;
  }
  const bytes = Math.max(0, Number(reqBodyBytes) || 0);
  // Scale linearly with prompt size (~60s per 256 KB) above a 240s base, capped at 10 minutes.
  const extraMs = Math.round((bytes / (256 * 1024)) * 60_000);
  return Math.min(MAX_NATIVE_UPSTREAM_TIMEOUT_MS, GENERATE_NATIVE_UPSTREAM_BASE_TIMEOUT_MS + extraMs);
}

function computeShortRateLimitBackoffMs(retryIndex = 0, quotaResetInfo = null, burstHintMs = null) {
  if (burstHintMs !== null && Number.isFinite(burstHintMs) && burstHintMs > 0 && burstHintMs <= 3_000) {
    return Math.min(3_000, Math.max(1_000, Math.round(burstHintMs)));
  }
  if (
    quotaResetInfo &&
    Number.isFinite(quotaResetInfo.delayMs) &&
    quotaResetInfo.delayMs > 0 &&
    quotaResetInfo.delayMs <= 3_000
  ) {
    return Math.min(3_000, Math.max(1_000, Math.round(quotaResetInfo.delayMs)));
  }
  return retryIndex <= 0 ? 1_200 : 2_400;
}

function parseBurstRetryMs(headers, bodyText) {
  const ra = headers?.["retry-after"];
  if (ra) {
    const sec = Number(ra);
    if (Number.isFinite(sec) && sec > 0 && sec <= 3) return Math.round(sec * 1000);
    const ts = Date.parse(String(ra));
    if (Number.isFinite(ts) && ts > Date.now() && ts - Date.now() <= 3_000) return ts - Date.now();
  }
  if (bodyText) {
    const mQuotaTs = bodyText.match(/"quotaResetTimeStamp"\s*:\s*"([^"]+)"/);
    if (mQuotaTs) {
      const ts = Date.parse(mQuotaTs[1]);
      if (Number.isFinite(ts) && ts > Date.now() && ts - Date.now() <= 3_000) return ts - Date.now();
    }
    const mReset = bodyText.match(/"resetTime"\s*:\s*"([^"]+)"/);
    if (mReset) {
      const ts = Date.parse(mReset[1]);
      if (Number.isFinite(ts) && ts > Date.now() && ts - Date.now() <= 3_000) return ts - Date.now();
    }
    const mQuotaDelay = bodyText.match(/"quotaResetDelay"\s*:\s*"([^"]+)"/);
    if (mQuotaDelay) {
      const delayMs = parseGoDurationMs(mQuotaDelay[1]);
      if (delayMs !== null && delayMs <= 3_000) return delayMs;
    }
    const mDelay = bodyText.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/);
    if (mDelay) {
      const sec = Number(mDelay[1]);
      if (Number.isFinite(sec) && sec > 0 && sec <= 3) return Math.round(sec * 1000);
    }
  }
  return null;
}

const MAX_QUOTA_COOLDOWN_MS = 14 * 24 * 3_600_000; // 14 days

function isNativeOrchestratorPlanTurn(reqObj = null) {
  const target = reqObj?.request && typeof reqObj.request === "object" ? reqObj.request : reqObj;
  if (!target || typeof target !== "object") return false;
  let hasExitPlanMode = false;
  let hasEnterPlanMode = false;
  const tools = Array.isArray(target.tools) ? target.tools : [];
  for (const group of tools) {
    const decls = Array.isArray(group?.functionDeclarations)
      ? group.functionDeclarations
      : Array.isArray(group?.function_declarations)
        ? group.function_declarations
        : [];
    for (const decl of decls) {
      const name = typeof decl?.name === "string" ? decl.name.trim() : "";
      if (name === "exit_plan_mode") hasExitPlanMode = true;
      else if (name === "enter_plan_mode") hasEnterPlanMode = true;
    }
  }
  if (hasExitPlanMode && !hasEnterPlanMode) return true;
  if (hasEnterPlanMode) return false;
  const sysParts = Array.isArray(target?.systemInstruction?.parts)
    ? target.systemInstruction.parts
    : Array.isArray(target?.system_instruction?.parts)
      ? target.system_instruction.parts
      : [];
  if (sysParts.length > 0) {
    let sysText = "";
    for (const p of sysParts) {
      if (typeof p?.text === "string") sysText += `${p.text}\n`;
    }
    const lower = sysText.toLowerCase();
    if (
      lower.includes("<plan_execute_protocol>") &&
      (lower.includes("plan mode is on") || lower.includes("exit_plan_mode"))
    ) {
      return true;
    }
  }
  return false;
}

function resolveNativeRequestModel(earlyPath = "", parsedObj = null, fallbackModel = "") {
  const fromBody = String(
    parsedObj?.model || parsedObj?.request?.model || parsedObj?.generateContentRequest?.model || ""
  ).trim();
  if (fromBody) return fromBody.replace(/^models\//, "");
  const fromFallback = String(fallbackModel || "").trim();
  if (fromFallback) return fromFallback.replace(/^models\//, "");
  const pathStr = String(earlyPath || "");
  const urlMatch = pathStr.match(/\/models\/([^/:?]+):/i);
  if (urlMatch) {
    let raw = urlMatch[1] || "";
    try {
      raw = decodeURIComponent(raw);
    } catch {}
    return raw.trim().replace(/^models\//, "");
  }
  return "";
}

function parseGoDurationMs(raw) {
  if (typeof raw !== "string") return null;
  const s = raw.trim();
  if (!s) return null;
  const mMs = s.match(/^(\d+(?:\.\d+)?)ms$/i);
  if (mMs) {
    const ms = Math.round(Number(mMs[1]));
    return Number.isFinite(ms) && ms > 0 ? ms : null;
  }
  const m =
    s.match(/^(\d+(?:\.\d+)?)d(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/i) ||
    s.match(/^()(\d+(?:\.\d+)?)h(?:(\d+(?:\.\d+)?)m)?(?:(\d+(?:\.\d+)?)s)?$/i) ||
    s.match(/^()()(\d+(?:\.\d+)?)m(?:(\d+(?:\.\d+)?)s)?$/i) ||
    s.match(/^()()()(\d+(?:\.\d+)?)s$/i);
  if (!m) return null;
  const d = m[1] ? Number(m[1]) : 0;
  const h = m[2] ? Number(m[2]) : 0;
  const min = m[3] ? Number(m[3]) : 0;
  const sec = m[4] ? Number(m[4]) : 0;
  const totalMs = Math.round((d * 86400 + h * 3600 + min * 60 + sec) * 1000);
  return Number.isFinite(totalMs) && totalMs > 0 ? totalMs : null;
}

function formatQuotaDuration(ms) {
  const totalSec = Math.max(1, Math.ceil(Number(ms || 0) / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h${m}m${s}s`;
  if (m > 0) return `${m}m${s}s`;
  return `${s}s`;
}

function parseQuotaResetInfo(headers, bodyText, nowMs = Date.now()) {
  if (bodyText && typeof bodyText === "string") {
    const mQuotaTs = bodyText.match(/"quotaResetTimeStamp"\s*:\s*"([^"]+)"/);
    if (mQuotaTs) {
      const ts = Date.parse(mQuotaTs[1]);
      if (Number.isFinite(ts) && ts > nowMs) {
        const resetAtMs = Math.min(ts, nowMs + MAX_QUOTA_COOLDOWN_MS);
        return {
          resetAtMs,
          delayMs: resetAtMs - nowMs,
          source: "quotaResetTimeStamp",
          hasExplicitTimestamp: true,
        };
      }
    }
    const mReset = bodyText.match(/"resetTime"\s*:\s*"([^"]+)"/);
    if (mReset) {
      const ts = Date.parse(mReset[1]);
      if (Number.isFinite(ts) && ts > nowMs) {
        const resetAtMs = Math.min(ts, nowMs + MAX_QUOTA_COOLDOWN_MS);
        return {
          resetAtMs,
          delayMs: resetAtMs - nowMs,
          source: "resetTime",
          hasExplicitTimestamp: true,
        };
      }
    }
    const mQuotaDelay = bodyText.match(/"quotaResetDelay"\s*:\s*"([^"]+)"/);
    if (mQuotaDelay) {
      const delayMs = parseGoDurationMs(mQuotaDelay[1]);
      if (delayMs !== null) {
        const capped = Math.min(delayMs, MAX_QUOTA_COOLDOWN_MS);
        return { resetAtMs: nowMs + capped, delayMs: capped, source: "quotaResetDelay" };
      }
    }
    const mDelay = bodyText.match(/"retryDelay"\s*:\s*"([^"]+)"/);
    if (mDelay) {
      const delayMs = parseGoDurationMs(mDelay[1]);
      if (delayMs !== null) {
        const capped = Math.min(delayMs, MAX_QUOTA_COOLDOWN_MS);
        return { resetAtMs: nowMs + capped, delayMs: capped, source: "retryDelay" };
      }
    }
    const mMsgReset = bodyText.match(/resets?\s+in\s+((?:\d+d)?(?:\d+h)?(?:\d+m)?(?:\d+(?:\.\d+)?s)?)/i);
    if (mMsgReset && mMsgReset[1]) {
      const delayMs = parseGoDurationMs(mMsgReset[1]);
      if (delayMs !== null) {
        const capped = Math.min(delayMs, MAX_QUOTA_COOLDOWN_MS);
        return { resetAtMs: nowMs + capped, delayMs: capped, source: "messageResetDelay" };
      }
    }
  }
  const ra = headers?.["retry-after"] ?? headers?.["Retry-After"];
  if (ra) {
    const sec = Number(ra);
    if (Number.isFinite(sec) && sec > 0) {
      const capped = Math.min(Math.round(sec * 1000), MAX_QUOTA_COOLDOWN_MS);
      return { resetAtMs: nowMs + capped, delayMs: capped, source: "retry-after" };
    }
    const ts = Date.parse(String(ra));
    if (Number.isFinite(ts) && ts > nowMs) {
      const capped = Math.min(ts - nowMs, MAX_QUOTA_COOLDOWN_MS);
      return { resetAtMs: nowMs + capped, delayMs: capped, source: "retry-after" };
    }
  }
  return null;
}

function hasFanoutToolText(val) {
  if (!val) return false;
  if (Buffer.isBuffer(val)) return val.includes("swarm") || val.includes("invoke_subagent");
  const s = String(val);
  return s.includes("swarm") || s.includes("invoke_subagent");
}

function clampSwarmFanoutPartsLocal(parts, opts = null) {
  if (!Array.isArray(parts) || parts.length === 0) return parts;
  const maxFanout = resolveSwarmMaxFanout(opts?.maxFanout);
  const budget =
    opts && opts.budget && typeof opts.budget === "object"
      ? opts.budget
      : { remaining: maxFanout, maxFanout, clamped: 0, dropped: 0 };
  if (typeof budget.remaining !== "number" || !Number.isFinite(budget.remaining)) {
    budget.remaining = maxFanout;
  }

  let changed = false;
  const out = [];
  for (const part of parts) {
    const fc = part && (part.functionCall || part.function_call);
    const fcKey = part && part.functionCall ? "functionCall" : part && part.function_call ? "function_call" : "";
    const toolName = fc && fc.name ? String(fc.name).replace(/^[^:]+:/, "").trim().toLowerCase() : "";
    const args = fc && fc.args && typeof fc.args === "object" && !Array.isArray(fc.args) ? fc.args : null;
    const action = args ? String(args.action || "").trim().toLowerCase() : "";
    const isSwarmAdd = toolName === "swarm" && action === "add";
    const isSubagentSpawn = toolName === "invoke_subagent";
    if (!isSwarmAdd && !isSubagentSpawn) {
      out.push(part);
      continue;
    }

    if (budget.remaining <= 0) {
      budget.dropped = (budget.dropped || 0) + 1;
      changed = true;
      continue;
    }

    if (isSubagentSpawn) {
      budget.remaining = Math.max(0, budget.remaining - 1);
      out.push(part);
      continue;
    }

    if (Array.isArray(args.tasks) && args.tasks.length > 0) {
      const hasConflictingN = args.n !== undefined && args.n !== null;
      if (args.tasks.length > budget.remaining || (hasConflictingN && Number(args.n) > budget.remaining)) {
        const sliced = args.tasks.slice(0, budget.remaining);
        budget.clamped = (budget.clamped || 0) + Math.max(0, args.tasks.length - sliced.length);
        budget.remaining = Math.max(0, budget.remaining - sliced.length);
        changed = true;
        const nextArgs = { ...args, tasks: sliced };
        if (hasConflictingN) delete nextArgs.n;
        out.push({
          ...part,
          [fcKey]: {
            ...fc,
            args: nextArgs,
          },
        });
      } else {
        budget.remaining = Math.max(0, budget.remaining - args.tasks.length);
        out.push(part);
      }
      continue;
    }

    const reqN = Number(args.n);
    if (Number.isFinite(reqN) && reqN > 1) {
      const floored = Math.floor(reqN);
      if (floored > budget.remaining) {
        const capped = Math.max(1, budget.remaining);
        budget.clamped = (budget.clamped || 0) + (floored - capped);
        budget.remaining = 0;
        changed = true;
        out.push({
          ...part,
          [fcKey]: {
            ...fc,
            args: {
              ...args,
              n: capped,
            },
          },
        });
      } else {
        budget.remaining = Math.max(0, budget.remaining - floored);
        out.push(part);
      }
      continue;
    }

    budget.remaining = Math.max(0, budget.remaining - 1);
    out.push(part);
  }
  return changed ? out : parts;
}

function clampSwarmFanoutInGeminiPayload(obj, opts = null) {
  if (!obj || typeof obj !== "object") return false;
  const resp = obj.response && typeof obj.response === "object" ? obj.response : obj;
  if (!Array.isArray(resp.candidates)) return false;
  const maxFanout = resolveSwarmMaxFanout(opts?.maxFanout);
  const budget = opts?.budget || { remaining: maxFanout, maxFanout, clamped: 0, dropped: 0 };
  let mutated = false;
  for (const cand of resp.candidates) {
    if (!cand?.content || !Array.isArray(cand.content.parts)) continue;
    const nextParts = clampSwarmFanoutPartsLocal(cand.content.parts, { maxFanout, budget });
    if (nextParts !== cand.content.parts) {
      cand.content.parts = nextParts;
      mutated = true;
    }
  }
  return mutated;
}

function clampSwarmFanoutInGeminiText(rawText, opts = null) {
  if (typeof rawText !== "string" || !hasFanoutToolText(rawText)) return rawText;
  const maxFanout = resolveSwarmMaxFanout(opts?.maxFanout);
  const budget = opts?.budget || { remaining: maxFanout, maxFanout, clamped: 0, dropped: 0 };
  try {
    const parsed = JSON.parse(rawText);
    if (clampSwarmFanoutInGeminiPayload(parsed, { maxFanout, budget })) {
      return JSON.stringify(parsed);
    }
    return rawText;
  } catch {}
  if (!rawText.includes("data:")) return rawText;
  let anyChanged = false;
  const lines = rawText.split(/\r?\n/);
  const out = lines.map((line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:") || !hasFanoutToolText(trimmed)) return line;
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return line;
    try {
      const parsed = JSON.parse(data);
      if (clampSwarmFanoutInGeminiPayload(parsed, { maxFanout, budget })) {
        anyChanged = true;
        return `data: ${JSON.stringify(parsed)}`;
      }
    } catch {}
    return line;
  });
  return anyChanged ? out.join("\n") : rawText;
}

function createSseSwarmClampProcessor(opts = null) {
  const maxFanout = resolveSwarmMaxFanout(opts?.maxFanout);
  const budget = opts?.budget || { remaining: maxFanout, maxFanout, clamped: 0, dropped: 0 };
  const decoder = new StringDecoder("utf8");
  let pending = "";

  const transformLine = (line) => {
    const trimmed = line.trim();
    if (!trimmed.startsWith("data:") || !hasFanoutToolText(trimmed)) {
      return line;
    }
    const data = trimmed.slice(5).trim();
    if (!data || data === "[DONE]") return line;
    try {
      const parsed = JSON.parse(data);
      if (clampSwarmFanoutInGeminiPayload(parsed, { maxFanout, budget })) {
        return `data: ${JSON.stringify(parsed)}`;
      }
    } catch {}
    return line;
  };

  const pushChunk = (chunk) => {
    if (chunk == null) return "";
    const text = Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk);
    if (!text) return "";
    pending += text;
    let out = "";
    let idx = pending.indexOf("\n");
    while (idx !== -1) {
      const rawLine = pending.slice(0, idx);
      pending = pending.slice(idx + 1);
      const hasCr = rawLine.endsWith("\r");
      const cleanLine = hasCr ? rawLine.slice(0, -1) : rawLine;
      out += transformLine(cleanLine) + (hasCr ? "\r\n" : "\n");
      idx = pending.indexOf("\n");
    }
    return out;
  };

  const flush = () => {
    pending += decoder.end();
    if (!pending) return "";
    const tail = pending;
    pending = "";
    const hasCr = tail.endsWith("\r");
    const cleanTail = hasCr ? tail.slice(0, -1) : tail;
    return transformLine(cleanTail) + (hasCr ? "\r" : "");
  };

  return { pushChunk, flush, budget, maxFanout };
}

function extractGeminiUsageMetadata(obj) {
  if (!obj || typeof obj !== "object") return null;
  const um = obj.usageMetadata || obj.response?.usageMetadata || null;
  if (!um || typeof um !== "object") return null;
  const promptTokenCount = Number(um.promptTokenCount) || 0;
  const candidatesTokenCount = Number(um.candidatesTokenCount) || 0;
  const cachedContentTokenCount = Number(um.cachedContentTokenCount) || 0;
  const thoughtsTokenCount = Number(um.thoughtsTokenCount) || 0;
  const totalTokenCount =
    Number(um.totalTokenCount) || promptTokenCount + candidatesTokenCount + cachedContentTokenCount + thoughtsTokenCount;
  if (totalTokenCount <= 0 && promptTokenCount <= 0 && candidatesTokenCount <= 0) return null;
  return {
    promptTokenCount,
    candidatesTokenCount,
    cachedContentTokenCount,
    thoughtsTokenCount,
    totalTokenCount,
  };
}

function wrapResWithAiStudioUsageTap(realRes, onUsage) {
  if (!realRes || typeof realRes !== "object" || typeof onUsage !== "function") return realRes;
  let statusCode = 200;
  let isSse = false;
  let isJson = false;
  let sseBuffer = "";
  const jsonChunks = [];
  let latestUsage = null;
  let recorded = false;

  const scanSseText = (text) => {
    sseBuffer += text;
    let nlIdx;
    while ((nlIdx = sseBuffer.indexOf("\n")) !== -1) {
      const line = sseBuffer.slice(0, nlIdx).replace(/\r$/, "");
      sseBuffer = sseBuffer.slice(nlIdx + 1);
      if (!line.startsWith("data:")) continue;
      const rawData = line.slice(5).trim();
      if (!rawData || rawData === "[DONE]") continue;
      try {
        const parsed = JSON.parse(rawData);
        const um = extractGeminiUsageMetadata(parsed);
        if (um) latestUsage = um;
      } catch {}
    }
  };

  const finalize = () => {
    if (recorded || statusCode !== 200) return;
    if (isSse && sseBuffer.trim()) {
      scanSseText("\n");
    } else if (!isSse && isJson && jsonChunks.length > 0) {
      try {
        const raw =
          jsonChunks.length === 1
            ? jsonChunks[0].toString("utf8")
            : Buffer.concat(jsonChunks).toString("utf8");
        const parsed = JSON.parse(raw);
        const um = extractGeminiUsageMetadata(parsed);
        if (um) latestUsage = um;
      } catch {}
    }
    if (latestUsage) {
      recorded = true;
      try {
        onUsage(latestUsage);
      } catch {}
    }
  };

  return new Proxy(realRes, {
    get(target, prop, receiver) {
      if (prop === "_aisUsageRecorded") return recorded;
      if (prop === "writeHead") {
        return (code, statusMessage, hdrsArg) => {
          statusCode = Number(code) || 200;
          const hdrs =
            hdrsArg && typeof hdrsArg === "object"
              ? hdrsArg
              : statusMessage && typeof statusMessage === "object"
                ? statusMessage
                : {};
          for (const [k, v] of Object.entries(hdrs)) {
            if (String(k).toLowerCase() === "content-type") {
              const ct = String(v || "").toLowerCase();
              if (ct.includes("text/event-stream")) isSse = true;
              else if (ct.includes("application/json")) isJson = true;
            }
          }
          if (hdrsArg !== undefined) return target.writeHead(code, statusMessage, hdrsArg);
          if (statusMessage !== undefined) return target.writeHead(code, statusMessage);
          return target.writeHead(code);
        };
      }
      if (prop === "write") {
        return (chunk, enc, cb) => {
          if (statusCode === 200 && chunk != null) {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof enc === "string" ? enc : "utf8");
            if (isSse) scanSseText(buf.toString("utf8"));
            else if (isJson) jsonChunks.push(buf);
          }
          return target.write(chunk, enc, cb);
        };
      }
      if (prop === "end") {
        return (chunk, enc, cb) => {
          if (statusCode === 200 && chunk != null && typeof chunk !== "function") {
            const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof enc === "string" ? enc : "utf8");
            if (isSse) scanSseText(buf.toString("utf8"));
            else if (isJson) jsonChunks.push(buf);
          }
          finalize();
          return target.end(chunk, enc, cb);
        };
      }
      const val = Reflect.get(target, prop, receiver);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}

function wrapResWithSwarmFanoutClamp(realRes, maxFanout) {
  if (!realRes || typeof realRes !== "object") return realRes;
  const resolvedLimit = resolveSwarmMaxFanout(maxFanout);
  let mode = "passthrough";
  let sseProc = null;
  let jsonStatus = 200;
  let jsonHeaders = null;
  const jsonChunks = [];
  let localHeadersSent = false;
  let localEnded = false;

  const commitJsonBuffer = () => {
    if (localEnded) return;
    localEnded = true;
    const rawBuf =
      jsonChunks.length === 0 ? Buffer.alloc(0) : jsonChunks.length === 1 ? jsonChunks[0] : Buffer.concat(jsonChunks);
    const rawText = rawBuf.toString("utf8");
    let outBuf = rawBuf;
    if (hasFanoutToolText(rawText)) {
      const clamped = clampSwarmFanoutInGeminiText(rawText, { maxFanout: resolvedLimit });
      if (clamped !== rawText) {
        outBuf = Buffer.from(clamped, "utf8");
      }
    }
    const hdrs = { ...(jsonHeaders || {}) };
    if (outBuf !== rawBuf) {
      delete hdrs["content-length"];
      delete hdrs["Content-Length"];
      hdrs["Content-Length"] = String(outBuf.length);
    }
    realRes.writeHead(jsonStatus, hdrs);
    realRes.end(outBuf);
  };

  return new Proxy(realRes, {
    get(target, prop, receiver) {
      if (prop === "headersSent") return localHeadersSent || Boolean(target.headersSent);
      if (prop === "writableEnded") return localEnded || Boolean(target.writableEnded);
      if (prop === "writeHead") {
        return (statusCode, statusMessage, hdrsArg) => {
          let hdrs = hdrsArg;
          let msg = statusMessage;
          if (statusMessage && typeof statusMessage === "object") {
            hdrs = statusMessage;
            msg = undefined;
          }
          const hObj = hdrs && typeof hdrs === "object" ? { ...hdrs } : {};
          const getHdr = (name) => {
            const lc = name.toLowerCase();
            for (const [k, v] of Object.entries(hObj)) {
              if (k.toLowerCase() === lc) return String(v || "");
            }
            return "";
          };
          const ct = getHdr("content-type").toLowerCase();
          const ce = getHdr("content-encoding").trim().toLowerCase();
          const uncompressed = !ce || ce === "identity";
          const is2xx = Number(statusCode) >= 200 && Number(statusCode) < 300;

          if (is2xx && uncompressed && ct.includes("text/event-stream")) {
            mode = "sse";
            sseProc = createSseSwarmClampProcessor({ maxFanout: resolvedLimit });
            delete hObj["content-length"];
            delete hObj["Content-Length"];
            localHeadersSent = true;
            return msg !== undefined ? target.writeHead(statusCode, msg, hObj) : target.writeHead(statusCode, hObj);
          }
          if (is2xx && uncompressed && ct.includes("application/json")) {
            mode = "json";
            jsonStatus = Number(statusCode);
            jsonHeaders = hObj;
            localHeadersSent = true;
            return receiver;
          }
          mode = "passthrough";
          localHeadersSent = true;
          return msg !== undefined ? target.writeHead(statusCode, msg, hdrs) : target.writeHead(statusCode, hdrs);
        };
      }
      if (prop === "write") {
        return (chunk, encoding, cb) => {
          if (mode === "sse" && sseProc) {
            const out = sseProc.pushChunk(chunk);
            if (out) {
              return target.write(out, "utf8", typeof encoding === "function" ? encoding : cb);
            }
            const doneCb = typeof encoding === "function" ? encoding : cb;
            if (typeof doneCb === "function") doneCb();
            return true;
          }
          if (mode === "json") {
            if (chunk != null) {
              jsonChunks.push(
                Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === "string" ? encoding : "utf8")
              );
            }
            const doneCb = typeof encoding === "function" ? encoding : cb;
            if (typeof doneCb === "function") doneCb();
            return true;
          }
          return target.write(chunk, encoding, cb);
        };
      }
      if (prop === "end") {
        return (chunk, encoding, cb) => {
          if (mode === "sse" && sseProc) {
            let out = "";
            if (chunk != null && typeof chunk !== "function") {
              out += sseProc.pushChunk(chunk);
            }
            out += sseProc.flush();
            localEnded = true;
            const doneCb = typeof chunk === "function" ? chunk : typeof encoding === "function" ? encoding : cb;
            if (out) {
              return target.end(out, "utf8", doneCb);
            }
            return target.end(doneCb);
          }
          if (mode === "json") {
            if (chunk != null && typeof chunk !== "function") {
              jsonChunks.push(
                Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk), typeof encoding === "string" ? encoding : "utf8")
              );
            }
            commitJsonBuffer();
            const doneCb = typeof chunk === "function" ? chunk : typeof encoding === "function" ? encoding : cb;
            if (typeof doneCb === "function") doneCb();
            return receiver;
          }
          localEnded = true;
          return target.end(chunk, encoding, cb);
        };
      }
      const val = Reflect.get(target, prop, target);
      return typeof val === "function" ? val.bind(target) : val;
    },
  });
}

function parseCooldownMs(headers, bodyText) {
  const info = parseQuotaResetInfo(headers, bodyText);
  if (info) {
    return Math.min(Math.max(info.delayMs, 5_000), MAX_QUOTA_COOLDOWN_MS);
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

const AVAILABLE_MODELS_FETCH_TIMEOUT_MS = 12_000;
const AVAILABLE_MODELS_HEDGE_STAGGER_MS = 250;
const AVAILABLE_MODELS_HEDGE_MAX_PARALLEL = 3;

function formatAgyTimingHeader(timing) {
  if (!timing || typeof timing !== "object") return "";
  const parts = [];
  for (const [k, v] of Object.entries(timing)) {
    if (v === undefined || v === null || v === "") continue;
    const key = String(k).replace(/[^a-zA-Z0-9_-]/g, "");
    if (!key) continue;
    if (typeof v === "number" && Number.isFinite(v)) {
      parts.push(`${key}=${Math.max(0, Math.round(v))}`);
    } else {
      const val = String(v).replace(/[;,\s=]+/g, "_");
      if (val) parts.push(`${key}=${val}`);
    }
  }
  return parts.join("; ");
}

function hedgeFirstSuccess(candidates, worker, opts = {}) {
  const list = Array.isArray(candidates) ? candidates : [];
  if (list.length === 0) {
    return Promise.resolve({
      ok: false,
      value: null,
      winner: null,
      winnerIndex: -1,
      attempts: 0,
      winnerMs: 0,
      durationMs: 0,
    });
  }
  const staggerMs = Math.max(0, Number.isFinite(opts.staggerMs) ? opts.staggerMs : AVAILABLE_MODELS_HEDGE_STAGGER_MS);
  const maxParallel = Math.max(
    1,
    Math.min(list.length, Number.isFinite(opts.maxParallel) ? Math.floor(opts.maxParallel) : AVAILABLE_MODELS_HEDGE_MAX_PARALLEL)
  );
  const isSuccess = typeof opts.isSuccess === "function" ? opts.isSuccess : (val) => Boolean(val);
  const startedAt = Date.now();

  return new Promise((resolve) => {
    const controllers = new Map();
    let inFlight = 0;
    let nextIdx = 0;
    let completed = 0;
    let attempts = 0;
    let settled = false;
    let staggerTimer = null;

    const clearStagger = () => {
      if (staggerTimer !== null) {
        clearTimeout(staggerTimer);
        staggerTimer = null;
      }
    };

    const abortLosers = (keepIdx) => {
      for (const [idx, ctrl] of controllers.entries()) {
        if (idx !== keepIdx && !ctrl.signal.aborted) {
          try {
            ctrl.abort();
          } catch {}
        }
      }
    };

    const scheduleNext = () => {
      if (settled || staggerTimer !== null) return;
      if (nextIdx >= list.length || inFlight >= maxParallel) return;
      staggerTimer = setTimeout(() => {
        staggerTimer = null;
        launchNext();
      }, staggerMs);
      if (typeof staggerTimer.unref === "function") {
        staggerTimer.unref();
      }
    };

    const finishFailure = () => {
      if (settled) return;
      settled = true;
      clearStagger();
      resolve({
        ok: false,
        value: null,
        winner: null,
        winnerIndex: -1,
        attempts,
        winnerMs: 0,
        durationMs: Date.now() - startedAt,
      });
    };

    const onCandidateDone = (idx, candidate, ok, val) => {
      inFlight -= 1;
      completed += 1;
      if (settled) return;
      if (ok) {
        settled = true;
        clearStagger();
        abortLosers(idx);
        const elapsed = Date.now() - startedAt;
        resolve({
          ok: true,
          value: val,
          winner: candidate,
          winnerIndex: idx,
          attempts,
          winnerMs: elapsed,
          durationMs: elapsed,
        });
        return;
      }
      clearStagger();
      if (nextIdx < list.length && inFlight < maxParallel) {
        launchNext();
      } else if (completed >= list.length && nextIdx >= list.length) {
        finishFailure();
      }
    };

    const launchNext = () => {
      if (settled || nextIdx >= list.length || inFlight >= maxParallel) return;
      const idx = nextIdx++;
      const candidate = list[idx];
      attempts += 1;
      inFlight += 1;
      const ctrl = new AbortController();
      controllers.set(idx, ctrl);
      scheduleNext();
      Promise.resolve()
        .then(() => worker(candidate, { index: idx, attempt: attempts, signal: ctrl.signal }))
        .then(
          (val) => onCandidateDone(idx, candidate, Boolean(isSuccess(val)), val),
          () => onCandidateDone(idx, candidate, false, null)
        );
    };

    launchNext();
  });
}

function httpRequest(urlStr, opts = {}) {
  return new Promise((resolve, reject) => {
    let settled = false;
    const signal = opts.signal || null;
    if (signal?.aborted) {
      const err = new Error("Request aborted");
      err.name = "AbortError";
      reject(err);
      return;
    }
    const u = new URL(urlStr);
    const mod = u.protocol === "https:" ? https : http;
    let onAbort = null;
    const timeoutMs = Number.isFinite(opts.timeoutMs) && opts.timeoutMs > 0 ? opts.timeoutMs : 10_000;
    const connectTimeoutMs = Math.min(
      Number.isFinite(opts.connectTimeoutMs) && opts.connectTimeoutMs > 0 ? opts.connectTimeoutMs : 8_000,
      timeoutMs
    );
    let connectTimer = null;
    const clearConnectTimer = () => {
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }
    };
    const cleanupAbort = () => {
      clearConnectTimer();
      if (signal && onAbort) {
        try {
          signal.removeEventListener("abort", onAbort);
        } catch {}
        onAbort = null;
      }
    };
    const settleResolve = (val) => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      resolve(val);
    };
    const settleReject = (err) => {
      if (settled) return;
      settled = true;
      cleanupAbort();
      reject(err);
    };
    const agent =
      opts.agent !== undefined
        ? opts.agent
        : u.protocol === "https:"
          ? NATIVE_HTTPS_AGENT
          : NATIVE_HTTP_AGENT;
    const req = mod.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || (u.protocol === "https:" ? 443 : 80),
        path: u.pathname + u.search,
        method: opts.method || "GET",
        headers: opts.headers || {},
        agent,
        timeout: timeoutMs,
      },
      (res) => {
        clearConnectTimer();
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          settleResolve({
            statusCode: res.statusCode || 0,
            headers: res.headers,
            body: chunks.length === 0 ? Buffer.alloc(0) : chunks.length === 1 ? chunks[0] : Buffer.concat(chunks),
          });
        });
        res.on("error", (err) => {
          try {
            req.destroy();
          } catch {}
          settleReject(err);
        });
        res.on("close", () => {
          if (!settled) {
            settleReject(new Error("Upstream response closed prematurely"));
          }
        });
      }
    );
    req.on("socket", (socket) => {
      if (!socket || !socket.connecting) return;
      const isHttps = u.protocol === "https:";
      clearConnectTimer();
      connectTimer = setTimeout(() => {
        connectTimer = null;
        if (settled) return;
        const err = new Error(`Connect timeout after ${connectTimeoutMs}ms (${u.host})`);
        err.code = "ETIMEDOUT";
        req.destroy(err);
      }, connectTimeoutMs);
      connectTimer.unref?.();
      socket.once(isHttps ? "secureConnect" : "connect", clearConnectTimer);
      socket.once("close", clearConnectTimer);
      socket.once("error", clearConnectTimer);
    });
    req.on("error", settleReject);
    if (signal) {
      onAbort = () => {
        const err = new Error("Request aborted");
        err.name = "AbortError";
        try {
          req.destroy(err);
        } catch {}
        settleReject(err);
      };
      signal.addEventListener("abort", onAbort, { once: true });
    }
    req.setTimeout(timeoutMs, () => {
      const err = new Error("Request timeout");
      err.code = "ETIMEDOUT";
      req.destroy(err);
    });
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

  const frac =
    typeof bucket.cumulativeRemainingFraction === "number"
      ? bucket.cumulativeRemainingFraction
      : typeof bucket.combinedRemainingFraction === "number"
        ? bucket.combinedRemainingFraction
        : 1;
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

const SYNTHETIC_THIRD_PARTY_QUOTA_GROUPS = new Set([
  "ChatGPT (Web)",
  "Claude Desktop",
  "Gemini (AI Studio)",
]);

function buildCombinedQuotaResponse(endpointKind, summary, nowMs = Date.now()) {
  if (!summary || !Array.isArray(summary.accounts)) return null;
  if (endpointKind === "summary") {
    const groups = (Array.isArray(summary.mergedGroups) ? summary.mergedGroups : []).filter(
      (g) => !SYNTHETIC_THIRD_PARTY_QUOTA_GROUPS.has(String(g?.displayName || ""))
    );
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
          const remFrac =
            typeof b.cumulativeRemainingFraction === "number"
              ? b.cumulativeRemainingFraction
              : b.combinedRemainingFraction;
          const item = {
            bucketId: b.bucketId,
            displayName: b.displayName,
            window: b.window,
            resetTime: b.resetTime || undefined,
            description: desc || undefined,
            remainingFraction: remFrac,
          };
          if (b.disabled && !(typeof remFrac === "number" && remFrac > 0)) item.disabled = true;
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
    const buckets = [];
    for (const m of models) {
      if (!m || !m.modelId) continue;
      buckets.push({
        modelId: m.modelId,
        tokenType: "REQUESTS",
        remainingFraction:
          typeof m.cumulativeRemainingFraction === "number"
            ? m.cumulativeRemainingFraction
            : typeof m.bestRemainingFraction === "number"
              ? m.bestRemainingFraction
              : m.combinedRemainingFraction,
        resetTime: m.resetTime || undefined,
      });
    }
    if (buckets.length === 0) return null;
    return { buckets };
  }
  return null;
}

/**
 * Rewrite per-model `quotaInfo` inside `/v1internal:fetchAvailableModels` responses using the
 * true pooled effective quota across all active accounts so the agent never panics over a
 * single depleted account while other accounts have headroom, and never sees a fake 1.0 for
 * exhausted 3P/Claude models.
 */
function mergeAvailableModelsQuota(payload, summary, opts = null) {
  if (!payload || typeof payload !== "object" || !payload.models || typeof payload.models !== "object") {
    return payload;
  }
  const pooledAccountCount = Number(opts?.pooledAccountCount) || 0;
  const byModel = new Map();
  for (const m of summary?.mergedModels || []) {
    if (m && m.modelId) byModel.set(m.modelId, m);
  }
  let bestGemini = null;
  let bestThirdParty = null;
  for (const g of summary?.mergedGroups || []) {
    const rawName = String(g.displayName || "");
    if (SYNTHETIC_THIRD_PARTY_QUOTA_GROUPS.has(rawName)) continue;
    const name = rawName.toLowerCase();
    const activeBuckets = (g.buckets || []).filter((b) => b && !b.disabled);
    if (activeBuckets.length === 0) continue;
    const bucketFracOf = (b) =>
      typeof b.cumulativeRemainingFraction === "number"
        ? b.cumulativeRemainingFraction
        : typeof b.bestRemainingFraction === "number"
          ? b.bestRemainingFraction
          : b.combinedRemainingFraction;
    let frac;
    let resetTime = null;
    if (typeof g.effectiveRemainingFraction === "number") {
      frac = g.effectiveRemainingFraction;
      resetTime =
        frac === 0
          ? g.effectiveResetTime || activeBuckets.find((b) => bucketFracOf(b) === 0)?.resetTime || null
          : activeBuckets.find((b) => b.window === "weekly")?.resetTime || activeBuckets[0]?.resetTime || null;
    } else {
      let gatingBucket = activeBuckets[0];
      frac = bucketFracOf(gatingBucket);
      for (const b of activeBuckets) {
        const bf = bucketFracOf(b);
        if (typeof bf === "number" && (typeof frac !== "number" || bf < frac)) {
          frac = bf;
          gatingBucket = b;
        }
      }
      resetTime = gatingBucket?.resetTime || null;
    }
    const entry = { frac, resetTime };
    if (name.includes("gemini") || name.includes("all models")) bestGemini = entry;
    else if (name.includes("claude") || name.includes("gpt") || name.includes("third")) {
      bestThirdParty = entry;
    }
  }

  for (const [modelId, modelObj] of Object.entries(payload.models)) {
    if (!modelObj || typeof modelObj !== "object") continue;
    if (typeof modelObj.displayName === "string" && modelObj.displayName.trim()) {
      modelObj.displayName = cleanModelDisplayLabel(modelObj.displayName, modelId);
    }
    if (!modelObj.quotaInfo) continue;
    const lower = modelId.toLowerCase();
    const isThirdParty = THIRD_PARTY_MODEL_RE.test(modelId) || lower.includes("claude") || lower.includes("gpt");
    const isGemini = lower.includes("gemini") || lower.includes("neon") || lower.includes("helium") || lower.includes("hydrogen");

    const mEntry = byModel.get(modelId);
    const rawFrac = typeof modelObj.quotaInfo.remainingFraction === "number"
      ? modelObj.quotaInfo.remainingFraction
      : 1;
    let bestFrac = rawFrac;
    let bestReset = modelObj.quotaInfo.resetTime || null;

    const grp = isThirdParty ? bestThirdParty : isGemini ? bestGemini : null;

    if (mEntry || grp) {
      const mFrac = mEntry
        ? typeof mEntry.cumulativeRemainingFraction === "number"
          ? mEntry.cumulativeRemainingFraction
          : typeof mEntry.bestRemainingFraction === "number"
            ? mEntry.bestRemainingFraction
            : mEntry.combinedRemainingFraction
        : null;
      let pooledFrac = typeof mFrac === "number" ? mFrac : grp.frac;
      if (grp && typeof grp.frac === "number") {
        if (isThirdParty || grp.frac === 0) {
          pooledFrac = typeof mFrac === "number" ? Math.min(mFrac, grp.frac) : grp.frac;
        }
      }
      bestFrac = pooledFrac;
      if (bestFrac === 0) {
        bestReset = mEntry?.resetTime || grp?.resetTime || bestReset;
      } else if (mEntry) {
        const bestAcctInfo = mEntry.bestAccount ? mEntry.perAccount?.[mEntry.bestAccount] : null;
        bestReset = bestAcctInfo?.resetTime || mEntry.resetTime || grp?.resetTime || bestReset;
      } else if (grp?.resetTime) {
        bestReset = grp.resetTime;
      }
    } else if (!summary && pooledAccountCount > 1 && rawFrac < 0.5) {
      // On a cold start before quotaCache warms, do not let one depleted/zero account in a
      // multi-account pool trigger a false low-quota panic or hard block.
      bestFrac = 0.5;
    }

    const clampedFrac = Math.max(0, Math.min(1, bestFrac));
    const nextQuotaInfo = {
      ...modelObj.quotaInfo,
      remainingFraction: clampedFrac,
      ...(bestReset ? { resetTime: bestReset } : {}),
    };
    if (clampedFrac > 0 || pooledAccountCount >= 1) {
      if (Object.prototype.hasOwnProperty.call(nextQuotaInfo, "isExhausted") && nextQuotaInfo.isExhausted === true) {
        nextQuotaInfo.isExhausted = false;
      }
      sanitizeAiCreditsAndHardBlocks(nextQuotaInfo, { floorZeroQuotaFraction: false });
    }
    modelObj.quotaInfo = nextQuotaInfo;
  }

  sanitizeAiCreditsAndHardBlocks(payload, { floorZeroQuotaFraction: false });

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

function buildLocalCredentialBundle(opts = {}) {
  const home = getHome();
  const hasExplicitDisabledProfiles =
    opts?.disabledProfiles instanceof Set || Array.isArray(opts?.disabledProfiles);
  const hasExplicitDisabledEmails =
    opts?.disabledEmails instanceof Set || Array.isArray(opts?.disabledEmails);
  const savedProxy =
    hasExplicitDisabledProfiles && hasExplicitDisabledEmails
      ? {}
      : readJsonSafe(getProxyStateFile(), {});
  const disabledProfiles = new Set(
    hasExplicitDisabledProfiles
      ? [...opts.disabledProfiles].filter((x) => typeof x === "string")
      : Array.isArray(savedProxy?.disabledProfiles)
        ? savedProxy.disabledProfiles.filter((x) => typeof x === "string")
        : []
  );
  const disabledEmails = new Set(
    hasExplicitDisabledEmails
      ? [...opts.disabledEmails].filter((x) => typeof x === "string").map((x) => x.trim().toLowerCase())
      : Array.isArray(savedProxy?.disabledEmails)
        ? savedProxy.disabledEmails.filter((x) => typeof x === "string").map((x) => x.trim().toLowerCase())
        : []
  );
  const profiles = {};
  const collectDir = (name, dirPath) => {
    if (!PROFILE_NAME_RE.test(name) || !fs.existsSync(dirPath)) return;
    if (disabledProfiles.has(name)) return;
    const meta = inspectTokenMeta(dirPath);
    if (meta && isProfileDisabledInSets({ ...meta, name }, disabledProfiles, disabledEmails)) return;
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

  const savedCfgForBundle = readJsonSafe(getAgenticConfigFile(), {});
  return {
    profiles,
    disabledProfiles: [...disabledProfiles],
    disabledEmails: [...disabledEmails],
    ...(savedCfgForBundle?.tabStrip &&
    typeof savedCfgForBundle.tabStrip === "object" &&
    !Array.isArray(savedCfgForBundle.tabStrip)
      ? { tabStrip: savedCfgForBundle.tabStrip }
      : {}),
    ...(Array.isArray(savedCfgForBundle?.sidebarOrder)
      ? {
          sidebarOrder: savedCfgForBundle.sidebarOrder,
          sidebarOrderUpdatedAt:
            Number.isFinite(Number(savedCfgForBundle.sidebarOrderUpdatedAt)) &&
            Number(savedCfgForBundle.sidebarOrderUpdatedAt) > 0
              ? Math.floor(Number(savedCfgForBundle.sidebarOrderUpdatedAt))
              : 0,
        }
      : {}),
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
    minimaxAccounts: (() => {
      try {
        const mmPath = path.join(getAgenticConfigDir(), "minimax-accounts.json");
        if (fs.existsSync(mmPath)) {
          return JSON.parse(fs.readFileSync(mmPath, "utf8"));
        }
      } catch {}
      return null;
    })(),
    providerStores: (() => {
      const cfgDir = getAgenticConfigDir();
      const files = [
        "minimax-accounts.json",
        "minimax-auth.json",
        "claude-providers.json",
        "aistudio-accounts.json",
        "geminiweb-accounts.json",
        "opencode-accounts.json",
        "freebuff-accounts.json",
        "freebuff-device-key.json",
        "freebuff-state.json",
        "chatgpt-accounts.json",
        "tokenmaxxing-accounts.json",
      ];
      const out = {};
      for (const fname of files) {
        try {
          const p = path.join(cfgDir, fname);
          if (fs.existsSync(p)) {
            out[fname] = JSON.parse(fs.readFileSync(p, "utf8"));
          }
        } catch {}
      }
      return out;
    })(),
    personaMod: (() => {
      try {
        const cfg = readJsonSafe(getAgenticConfigFile(), {});
        const pm = cfg?.personaMod && typeof cfg.personaMod === "object" ? cfg.personaMod : null;
        if (!pm) return null;
        return {
          threadVariants:
            pm.threadVariants && typeof pm.threadVariants === "object" && !Array.isArray(pm.threadVariants)
              ? pm.threadVariants
              : {},
          personaBaseModels:
            pm.personaBaseModels && typeof pm.personaBaseModels === "object" && !Array.isArray(pm.personaBaseModels)
              ? pm.personaBaseModels
              : {},
          pendingNewThreadVariant:
            pm.pendingNewThreadVariant && typeof pm.pendingNewThreadVariant === "object"
              ? pm.pendingNewThreadVariant
              : null,
        };
      } catch {}
      return null;
    })(),
    personaFiles: (() => {
      const out = {};
      try {
        const safeNameRe = /^[A-Za-z0-9._-]+\.json$/;
        const dirs = [path.join(getAgenticConfigDir(), "personas"), ...personaMod.getDefaultPersonaDirs()];
        for (const dir of dirs) {
          let entries;
          try {
            entries = fs.readdirSync(dir, { withFileTypes: true });
          } catch {
            continue;
          }
          for (const ent of entries) {
            if (!ent.isFile()) continue;
            const fname = ent.name;
            if (!safeNameRe.test(fname) || fname.startsWith(".")) continue;
            if (Object.prototype.hasOwnProperty.call(out, fname)) continue;
            try {
              const raw = fs.readFileSync(path.join(dir, fname));
              if (raw.length > 0) {
                out[fname] = raw.toString("base64");
              }
            } catch {}
          }
        }
      } catch {}
      return out;
    })(),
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
  if (bundle.minimaxAccounts && typeof bundle.minimaxAccounts === "object") {
    try {
      const mgr = personaMod.createMinimaxLoginManager({
        authPath: path.join(getAgenticConfigDir(), "minimax-auth.json"),
      });
      mgr.importAccountsBundle(bundle.minimaxAccounts);
      filesWritten += 1;
    } catch {}
  }
  if (bundle.providerStores && typeof bundle.providerStores === "object") {
    const cfgDir = getAgenticConfigDir();
    const allowedStores = new Set([
      "minimax-auth.json",
      "claude-providers.json",
      "aistudio-accounts.json",
      "geminiweb-accounts.json",
      "opencode-accounts.json",
      "freebuff-accounts.json",
      "freebuff-device-key.json",
      "freebuff-state.json",
      "chatgpt-accounts.json",
      "tokenmaxxing-accounts.json",
    ]);
    for (const [fname, data] of Object.entries(bundle.providerStores)) {
      if (!allowedStores.has(fname) || !data || typeof data !== "object") continue;
      try {
        const dest = path.join(cfgDir, fname);
        const existing = readJsonSafe(dest, null);
        if (fname === "minimax-auth.json") {
          const exExp = Number(existing?.expiresAtMs) || 0;
          const inExp = Number(data?.expiresAtMs) || 0;
          if (!existing || inExp > exExp) {
            writeFileAtomic(dest, Buffer.from(JSON.stringify(data, null, 2) + "\n", "utf8"), 0o600);
            filesWritten += 1;
          }
          continue;
        }
        const existingCount = Array.isArray(existing?.accounts) ? existing.accounts.length : 0;
        const incomingCount = Array.isArray(data?.accounts) ? data.accounts.length : 0;
        if (!existing || incomingCount >= existingCount) {
          writeFileAtomic(dest, Buffer.from(JSON.stringify(data, null, 2) + "\n", "utf8"), 0o600);
          filesWritten += 1;
        }
      } catch {}
    }
  }
  if (bundle.personaFiles && typeof bundle.personaFiles === "object" && !Array.isArray(bundle.personaFiles)) {
    const targetPersonasDir = opts.personasDir
      ? path.resolve(opts.personasDir)
      : path.join(getAgenticConfigDir(), "personas");
    const safeNameRe = /^[A-Za-z0-9._-]+\.json$/;
    for (const [fname, rawVal] of Object.entries(bundle.personaFiles)) {
      if (!safeNameRe.test(fname) || fname.startsWith(".")) continue;
      let buf = null;
      try {
        if (typeof rawVal === "string" && rawVal.trim()) {
          const trimmed = rawVal.trim();
          buf = trimmed.startsWith("{") ? Buffer.from(trimmed, "utf8") : Buffer.from(trimmed, "base64");
        } else if (rawVal && typeof rawVal === "object" && !Array.isArray(rawVal)) {
          buf = Buffer.from(JSON.stringify(rawVal, null, 2) + "\n", "utf8");
        }
        if (!buf || buf.length === 0) continue;
        const parsed = JSON.parse(buf.toString("utf8"));
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) continue;
        if (typeof parsed.system !== "string" || !parsed.system.trim()) continue;
        const dest = path.join(targetPersonasDir, fname);
        let unchanged = false;
        try {
          unchanged = fs.readFileSync(dest).equals(buf);
        } catch {}
        if (!unchanged) {
          writeFileAtomic(dest, buf, 0o600);
          filesWritten += 1;
        }
      } catch {}
    }
  }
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

  invalidateDiscoverProfilesCache();
  return { syncedProfiles, syncedClaudeProfiles, filesWritten };
}

const REMOTE_SYNC_PY_SCRIPT = [
  "import base64, json, os, glob",
  "home = os.path.expanduser('~')",
  "allowed = ['jetski-standalone-oauth-token', 'oauth_creds.json', 'google_accounts.json', 'antigravity/oauth_creds.json', 'claude_credentials.json']",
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
  "acfg_dir = os.environ.get('AGENTIC_PATCHES_CONFIG_DIR') or os.path.join(os.environ.get('XDG_CONFIG_HOME') or os.path.join(home, '.config'), 'agentic-patches')",
  "def read_json(p):",
  "  if os.path.isfile(p):",
  "    try:",
  "      with open(p, 'r', encoding='utf-8') as f: return json.load(f)",
  "    except Exception: return None",
  "  return None",
  "minimax_accounts = read_json(os.path.join(acfg_dir, 'minimax-accounts.json'))",
  "provider_stores = {}",
  "for fname in ['minimax-accounts.json', 'minimax-auth.json', 'claude-providers.json', 'aistudio-accounts.json', 'geminiweb-accounts.json', 'opencode-accounts.json', 'chatgpt-accounts.json', 'tokenmaxxing-accounts.json']:",
  "  val = read_json(os.path.join(acfg_dir, fname))",
  "  if isinstance(val, dict): provider_stores[fname] = val",
  "persona_files = {}",
  "for pdir in [os.path.join(acfg_dir, 'personas'), os.path.join(home, 'src', 'estrohelp', 'internal', 'persona')]:",
  "  if os.path.isdir(pdir):",
  "    for fname in sorted(os.listdir(pdir)):",
  "      if not fname.endswith('.json') or fname.startswith('.') or fname in persona_files: continue",
  "      fpath = os.path.join(pdir, fname)",
  "      if os.path.isfile(fpath):",
  "        b = read_b64(fpath)",
  "        if b: persona_files[fname] = b",
  "print(json.dumps({'profiles': profiles, 'claudeMd': claude_b64, 'claudeCredentials': claude_creds_b64, 'claudeState': claude_state_b64, 'claudeProfiles': claude_profiles, 'claudePlanUsageHistory': claude_usage_b64, 'minimaxAccounts': minimax_accounts, 'providerStores': provider_stores, 'personaFiles': persona_files}))",
].join("\n");

module.exports = {
  AccountProxyManager,
  getManager,
  discoverProfiles,
  discoverClaudeDesktopProfiles,
  deduplicateProfiles,
  normalizeProviderKey,
  normalizeProfileName,
  normalizePlanLabel,
  pickHighestPlanLabel,
  getHighestAntigravityPlan,
  normalizeLoadCodeAssistTierBody,
  sanitizeAiCreditsAndHardBlocks,
  MIN_SAFE_AI_CREDITS,
  normalizeModelList,
  parseAnthropicModelsResponse,
  parseAntigravityModelsResponse,
  fetchAnthropicModels,
  ANTHROPIC_MODELS_URL,
  FALLBACK_CLAUDE_MODELS,
  FALLBACK_OPENCODE_MODELS,
  decryptChromiumLinuxCookieValue,
  isRateLimitResponse,
  isModelUnavailableResponse,
  isDiscardedGenerationResponse,
  parseCooldownMs,
  parseGoDurationMs,
  formatQuotaDuration,
  parseQuotaResetInfo,
  SHORT_MODEL_RATE_LIMIT_MAX_MS,
  SHORT_RATE_LIMIT_MAX_RETRIES,
  MINIMAX_TRANSIENT_MAX_RETRIES,
  MINIMAX_SKIP_WRITE_STATUSES,
  isTransientMinimaxResult,
  isTransientReusedSocketError,
  readFileStatSig,
  computeShortRateLimitBackoffMs,
  NATIVE_UNHEALTHY_COOLDOWN_MS,
  NATIVE_NETWORK_BACKOFF_BASE_MS,
  NATIVE_NETWORK_BACKOFF_MAX_MS,
  DEFAULT_NATIVE_UPSTREAM_TIMEOUT_MS,
  GENERATE_NATIVE_UPSTREAM_BASE_TIMEOUT_MS,
  MAX_NATIVE_UPSTREAM_TIMEOUT_MS,
  NATIVE_UPSTREAM_CONNECT_TIMEOUT_MS,
  NATIVE_HTTP_AGENT,
  NATIVE_HTTPS_AGENT,
  evictIdleNativeHttpsSockets,
  computeNativeNetworkBackoffMs,
  computeNativeUpstreamTimeoutMs,
  isNativeOrchestratorPlanTurn,
  resolveNativeRequestModel,
  DEFAULT_SWARM_MAX_FANOUT,
  MIN_SWARM_MAX_FANOUT,
  MAX_SWARM_MAX_FANOUT,
  DEFAULT_SWARM_CONFIG,
  resolveSwarmMaxFanout,
  normalizeSwarmConfig,
  clampSwarmFanoutParts: clampSwarmFanoutPartsLocal,
  clampSwarmFanoutInGeminiPayload,
  clampSwarmFanoutInGeminiText,
  createSseSwarmClampProcessor,
  wrapResWithSwarmFanoutClamp,
  MAX_QUOTA_COOLDOWN_MS,
  buildCombinedQuotaResponse,
  buildMergedBucketDescription,
  formatDurationUntil,
  buildCookieHeaderFromList,
  getClaudeDesktopBackendConfig,
  getClaudeDesktopQuotaSnapshot,
  getClaudeDesktopConfigDir,
  getClaudeAccountStateDir,
  getLsBinaryPath,
  readClaudeDesktopConfigOAuth,
  readClaudeDesktopCookies,
  discoverClaudeDesktopCookiesSession,
  readClaudePlanUsageHistoryFallback,
  isSuspendedAccountResponse,
  isModelUnavailableResponse,
  mergeAvailableModelsQuota,
  isNeonLockAllowedModel,
  applyDefaultNeonMediumToAvailableModels,
  applyNeonModelLockToAvailableModels,
  ORCHESTRATOR_FALLBACK_MODEL_MAP,
  resolveOrchestratorUpstreamModel,
  rewriteAbsentOrchestratorRequestBody,
  rewriteLockedGenerateBody,
  sanitizeThoughtSignaturesFromParsedBody,
  extractRequestModelFamily,
  rewriteThirdPartyFallbackBody,
  parseExplicitPersonaSpec,
  extractRequestThinkingLevel,
  sanitizeTabCompletion,
  pickEarliestResetTime,
  buildOnboardingStoragePatch,
  buildLocalCredentialBundle,
  extractRemoteCredentialBundle,
  applyAntigravityPreferencesToDir,
  syncOnboardingAcceptanceToAppStorage,
  JOHN_BOOK_CONV_ID_RE,
  JOHN_BOOK_DEFAULT_SEATS,
  getBrainDir,
  isValidJohnBookConvId,
  resolveJohnBookPath,
  findLatestJohnBookConvId,
  normalizeJohnBookData,
  SYSTEM_PROMPT_PROVIDERS,
  normalizeSystemPromptProvider,
  getSystemPromptsStorePath,
  splitSystemPromptLines,
  normalizeSystemPromptLine,
  hashSystemPromptLine,
  hashSystemPromptLines,
  loadSystemPromptsStore,
  saveSystemPromptsStore,
  reanchorSystemPromptOverrides,
  syncProviderBuiltinLines,
  syncBuiltinDefaultsIntoStore,
  resolveProviderSystemPromptView,
  buildSystemPromptsSnapshot,
  applySystemPromptOverrides,
  applySystemPromptOverridesToGeminiBody,
  mutateSystemPromptsStore,
  AGENT_MISTAKES_LEDGER_FILENAME: systemPromptPreamble.AGENT_MISTAKES_LEDGER_FILENAME,
  AGENTIC_PREAMBLE_MARKER: systemPromptPreamble.AGENTIC_PREAMBLE_MARKER,
  AGENTIC_SYSTEM_PROMPT_PREAMBLE: systemPromptPreamble.AGENTIC_SYSTEM_PROMPT_PREAMBLE,
  buildAgenticSystemPromptPreamble: systemPromptPreamble.buildAgenticSystemPromptPreamble,
  injectAgenticSystemPromptPreamble: systemPromptPreamble.injectAgenticSystemPromptPreamble,
  injectAgenticSystemPromptPreambleToGeminiBody:
    systemPromptPreamble.injectAgenticSystemPromptPreambleToGeminiBody,
  formatAgyTimingHeader,
  hedgeFirstSuccess,
  AVAILABLE_MODELS_HEDGE_STAGGER_MS,
  AVAILABLE_MODELS_HEDGE_MAX_PARALLEL,
  REMOTE_SYNC_PY: REMOTE_SYNC_PY_SCRIPT,
  DEBUG_ERROR_MAX_ENTRIES,
  redactDebugErrorText,
  sanitizeDebugErrorDiag,
  DECOUPLED_SESSION_EMAIL,
  isDecoupledSessionToken,
  ensureDecoupledSessionToken,
  restoreStockSessionToken,
  isSignedOutTokenStub,
  importNativeAntigravityAccount,
  clampGeminiMaxOutputTokensInParsedBody,
  parseInputTokenLimitExceeded,
  trimOverLimitGeminiPayload,
  isBareGoalClearRequest,
  HOLYWISP_BIN,
  HOLYWISP_SSH_CONFIG_PATH,
  HOLYWISP_SLUG_RE,
  isValidHolywispSlug,
  parseHolywispJsonOutput,
  normalizeHolywispEnvList,
  formatHolywispSshConfig,
  syncHolywispSshConfig,
  modelFallback,
  ...modelFallback,
};
