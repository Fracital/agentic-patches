"use strict";

const { execFileSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const FREEBUFF_DEFAULT_BASE_URL = "https://www.codebuff.com";
const FREEBUFF_MODEL_CATALOG_PATH = "/api/v1/freebuff/models";
const FREEBUFF_DEVICE_KEYS_PATH = "/api/v1/freebuff/device-keys";
const FREEBUFF_SESSION_ADMISSION_PATH = "/api/v1/freebuff/session/admission";
const FREEBUFF_SESSION_PATH = "/api/v1/freebuff/session";
const FREEBUFF_AGENT_RUNS_PATH = "/api/v1/agent-runs";
const FREEBUFF_CHAT_COMPLETIONS_PATH = "/api/v1/chat/completions";
const FREEBUFF_LOGIN_CODE_PATH = "/api/auth/cli/code";
const FREEBUFF_LOGIN_STATUS_PATH = "/api/auth/cli/status";

const FREEBUFF_CLIENT_HEADER = "x-freebuff-client";
const FREEBUFF_CLIENT_VERSION_HEADER = "x-freebuff-client-version";
const FREEBUFF_CLIENT_ENV_HEADER = "x-freebuff-env";
const FREEBUFF_TIMEZONE_HEADER = "x-fb-timezone";
const FREEBUFF_CATALOG_PROTOCOL_HEADER = "x-freebuff-catalog-protocol";
const FREEBUFF_CATALOG_PROTOCOL_VERSION = "1";
const FREEBUFF_CATALOG_FETCH_HEADER = "x-freebuff-catalog-fetch";
const FREEBUFF_DEVICE_KEY_HEADER = "x-freebuff-device-key";
const FREEBUFF_DEVICE_TIMESTAMP_HEADER = "x-freebuff-device-ts";
const FREEBUFF_DEVICE_SIGNATURE_HEADER = "x-freebuff-device-sig";
const FREEBUFF_INSTANCE_HEADER = "x-freebuff-instance-id";
const FREEBUFF_TAKEOVER_INSTANCE_HEADER = "x-freebuff-takeover-instance-id";
const FREEBUFF_HEARTBEAT_HEADER = "x-freebuff-heartbeat";
const FREEBUFF_INCLUDE_UNUSED_RATE_LIMITS_HEADER = "x-freebuff-include-unused-rate-limits";
const FREEBUFF_MODEL_HEADER = "x-freebuff-model";
const FREEBUFF_MULTI_SESSION_HEADER = "x-freebuff-multi-session";
const FREEBUFF_PURCHASE_CONTINUITY_HEADER = "x-freebuff-purchase-continuity";
const FREEBUFF_WALLET_SPEND_LIMIT_HEADER = "x-freebuff-wallet-spend-limit";
const FREEBUFF_DESKTOP_ATTEMPT_HEADER = "x-freebuff-desktop-attempt-id";
const FREEBUFF_CLI_CLAIM_PREFIX = "cli:";
const FREEBUFF_CATALOG_CLIENT_CLI = "cli";
const FREEBUFF_CLI_VERSION = "0.2.39";
const FREEBUFF_CATALOG_STALE_ERROR = "freebuff_catalog_stale";
const FREEBUFF_TRANSPORT_MODES = ["direct", "cli"];
const FREEBUFF_CLI_HEADLESS_REASON =
  "Official freebuff CLI (0.2.39) only supports interactive TUI, login, doctor, and /import; no headless prompt flag exists.";

// Compiled fallback rows mirror common/src/constants/freebuff-models.ts so the
// catalog view stays useful before sign-in or when the server is unreachable.
const FREEBUFF_FALLBACK_CATALOG = [
  {
    key: "google/gemini-3.8-flash",
    id: "google/gemini-3.8-flash",
    handle: "google/gemini-3.8-flash",
    displayName: "Gemini 3.8 Flash",
    tagline: "Fast multimodal coding model",
    availability: "always",
    premium: false,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "google/gemini-4-argon",
    id: "google/gemini-4-argon",
    handle: "google/gemini-4-argon",
    displayName: "Gemini 4 Argon",
    tagline: "Frontier reasoning and coding",
    availability: "always",
    premium: true,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "openai/gpt-6.1-sol",
    id: "openai/gpt-6.1-sol",
    handle: "openai/gpt-6.1-sol",
    displayName: "GPT-6.1 Sol",
    tagline: "High-capability coding model",
    availability: "always",
    premium: true,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "openai/gpt-6.1-terra",
    id: "openai/gpt-6.1-terra",
    handle: "openai/gpt-6.1-terra",
    displayName: "GPT-6.1 Terra",
    tagline: "Deep planning and editing",
    availability: "always",
    premium: true,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "openai/gpt-6-luna",
    id: "openai/gpt-6-luna",
    handle: "openai/gpt-6-luna",
    displayName: "GPT-6 Luna",
    tagline: "Balanced everyday coding model",
    availability: "always",
    premium: false,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "anthropic/claude-opus-5.5",
    id: "anthropic/claude-opus-5.5",
    handle: "anthropic/claude-opus-5.5",
    displayName: "Claude Opus 5.5",
    tagline: "Flagship Anthropic reasoning model",
    availability: "always",
    premium: true,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "anthropic/claude-sonnet-5",
    id: "anthropic/claude-sonnet-5",
    handle: "anthropic/claude-sonnet-5",
    displayName: "Claude Sonnet 5",
    tagline: "Fast Anthropic coding model",
    availability: "always",
    premium: true,
    multimodal: true,
    reasoningEffort: "medium",
    efforts: ["low", "medium", "high"],
    defaultEffort: "medium",
  },
  {
    key: "z-ai/glm-5.3-flash",
    id: "z-ai/glm-5.3-flash",
    handle: "z-ai/glm-5.3-flash",
    displayName: "GLM 5.3 Flash",
    tagline: "Low-latency coding model",
    availability: "always",
    premium: false,
    multimodal: false,
    reasoningEffort: "high",
    efforts: ["low", "medium", "high", "max"],
    defaultEffort: "high",
  },
  {
    key: "z-ai/glm-5.3",
    id: "z-ai/glm-5.3",
    handle: "z-ai/glm-5.3",
    displayName: "GLM 5.3",
    tagline: "General coding and analysis",
    availability: "always",
    premium: false,
    multimodal: false,
  },
  {
    key: "qwen/qwen3.8-max-prime",
    id: "qwen/qwen3.8-max-prime",
    handle: "qwen/qwen3.8-max-prime",
    displayName: "Qwen3.8 Max Prime",
    tagline: "High-accuracy Qwen model",
    availability: "always",
    premium: true,
    multimodal: false,
  },
  {
    key: "qwen/qwen3.8-flash",
    id: "qwen/qwen3.8-flash",
    handle: "qwen/qwen3.8-flash",
    displayName: "Qwen3.8 Flash",
    tagline: "Fast Qwen coding model",
    availability: "always",
    premium: false,
    multimodal: false,
  },
  {
    key: "minimax/minimax-m3",
    id: "minimax/minimax-m3",
    handle: "minimax/minimax-m3",
    displayName: "MiniMax M3",
    tagline: "Fast agentic coding",
    availability: "always",
    premium: false,
    multimodal: false,
  },
  {
    key: "crof/kimi-k3-eco",
    id: "crof/kimi-k3-eco",
    handle: "crof/kimi-k3-eco",
    displayName: "Kimi K3",
    tagline: "Long-context reasoning model",
    availability: "always",
    premium: false,
    multimodal: false,
  },
];

function base64UrlEncode(buf) {
  return Buffer.from(buf)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlDecode(str) {
  const b64 = String(str || "").replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(b64 + "=".repeat((4 - (b64.length % 4)) % 4), "base64");
}

function bodySha256Hex(body) {
  if (body === null || body === undefined) {
    return crypto.createHash("sha256").update("").digest("hex");
  }
  const buf = typeof body === "string" ? Buffer.from(body, "utf8") : Buffer.from(body);
  return crypto.createHash("sha256").update(buf).digest("hex");
}

function freebuffDeviceSignaturePayload({ method, pathname, timestampMs, bodySha256, fetchId }) {
  return [
    "freebuff-device-v1",
    String(method || "GET").toUpperCase(),
    String(pathname || "/"),
    String(timestampMs),
    String(bodySha256 || ""),
    fetchId ? String(fetchId) : "",
  ].join("\n");
}

function writeJsonAtomic0600(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), { mode: 0o600 });
  try {
    if (process.platform !== "win32") fs.chmodSync(tmp, 0o600);
  } catch {}
  fs.renameSync(tmp, filePath);
}

function readJsonOrNull(filePath) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function buildFreebuffEnvHeader() {
  const ci = process.env.CI ? "1" : "0";
  const ssh = process.env.SSH_CONNECTION || process.env.SSH_CLIENT ? "1" : "0";
  const tls = process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0" ? "0" : "1";
  const px = process.env.HTTPS_PROXY || process.env.HTTP_PROXY ? "env" : "none";
  return `v1;in=1;out=1;tp=none;term=1;ct=1;sz=120x40;ci=${ci};ssh=${ssh};l=1;p=shell;g=terminal;osc=0;tzo=0;px=${px};tls=${tls};ca=0`;
}

function getLocalTimeZone() {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function normalizeBaseUrl(raw) {
  const trimmed = String(raw || "").trim().replace(/\/+$/g, "");
  if (!trimmed) return FREEBUFF_DEFAULT_BASE_URL;
  // Bare codebuff.com 301-redirects to www.codebuff.com, turning POST into GET (405).
  return trimmed.replace(/^https:\/\/codebuff\.com(?=\/|$)/i, "https://www.codebuff.com");
}

function normalizeFreebuffEnabledModels(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    const id = String(item || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

function normalizeFreebuffTransport(raw) {
  const clean = String(raw || "").trim().toLowerCase();
  if (clean === "cli" || clean === "cli-session") return "cli";
  return "direct";
}

function normalizeCatalogRow(row) {
  if (!row || typeof row !== "object") return null;
  const key = String(row.key || row.id || "").trim();
  const handle = String(row.handle || row.id || key).trim();
  if (!key || !handle) return null;
  return {
    key,
    id: key,
    handle,
    displayName: String(row.displayName || row.label || key).trim(),
    tagline: String(row.tagline || row.description || "").trim(),
    availability: String(row.availability || (row.access === "locked" ? "locked" : "always")),
    access: row.access ? String(row.access) : "open",
    premium: Boolean(row.premium),
    multimodal: Boolean(row.multimodal),
    contextWindow: Number(row.contextWindow) > 0 ? Number(row.contextWindow) : 0,
    reasoningEffort: row.reasoningEffort ? String(row.reasoningEffort) : "",
    efforts: Array.isArray(row.efforts) ? row.efforts.map((e) => String(e)) : [],
    defaultEffort: row.defaultEffort ? String(row.defaultEffort) : "",
    badges: Array.isArray(row.badges) ? row.badges : [],
    placement: row.placement && typeof row.placement === "object" ? row.placement : null,
  };
}

function getDefaultFreebuffCliCredentialsPath() {
  if (process.env.FREEBUFF_CONFIG_DIR) {
    return path.join(process.env.FREEBUFF_CONFIG_DIR, "credentials.json");
  }
  return path.join(os.homedir(), ".config", "manicode", "credentials.json");
}

function writeFreebuffCliCredentials(
  { apiKey, email = "", name = "", userId = "", fingerprintId = "", fingerprintHash = "" } = {},
  credPath = null
) {
  const token = String(apiKey || "").trim();
  if (!token) return null;
  const targetPath = credPath || getDefaultFreebuffCliCredentialsPath();
  const existing = readJsonOrNull(targetPath) || {};
  const nextDefault = {
    ...(userId ? { id: String(userId).trim() } : {}),
    name: String(name || "").trim(),
    email: String(email || "").trim(),
    authToken: token,
    ...(fingerprintId ? { fingerprintId: String(fingerprintId).trim() } : {}),
    ...(fingerprintHash ? { fingerprintHash: String(fingerprintHash).trim() } : {}),
  };
  writeJsonAtomic0600(targetPath, {
    ...existing,
    default: nextDefault,
  });
  return targetPath;
}

function readFreebuffKeychainToken(credentialsPath, execFileSyncImpl = execFileSync) {
  if (!credentialsPath || typeof execFileSyncImpl !== "function") return "";
  try {
    const out = execFileSyncImpl(
      "secret-tool",
      ["lookup", "service", "freebuff-cli", "name", credentialsPath],
      { encoding: "utf8", timeout: 1500, stdio: ["ignore", "pipe", "ignore"] }
    );
    return String(out || "").trim();
  } catch {
    return "";
  }
}

function getFreebuffCliCredentialsCandidates(credPath = null) {
  if (credPath) return [credPath];
  const home = os.homedir();
  return [
    process.env.FREEBUFF_CONFIG_DIR
      ? path.join(process.env.FREEBUFF_CONFIG_DIR, "credentials.json")
      : null,
    path.join(home, ".config", "manicode", "credentials.json"),
    path.join(home, ".config", "freebuff", "credentials.json"),
    path.join(home, ".config", "codebuff", "credentials.json"),
  ].filter(Boolean);
}

function clearFreebuffCliCredentials(
  { id = "", apiKey = "", userId = "", email = "", makeId = null } = {},
  credPath = null
) {
  const targetId = String(id || "").trim();
  const targetKey = String(apiKey || "").trim();
  const targetUserId = String(userId || "").trim().toLowerCase();
  const targetEmail = String(email || "").trim().toLowerCase();
  if (!targetId && !targetKey && !targetUserId && !targetEmail) {
    return { removed: false, modifiedFiles: [] };
  }
  const matchesEntry = (entry) => {
    if (!entry || typeof entry !== "object") return false;
    const entryKey = typeof entry.authToken === "string" ? entry.authToken.trim() : "";
    const entryId = String(entry.id || "").trim();
    const entryEmail = String(entry.email || "").trim();
    if (!entryKey && entry.tokenStore !== "keychain") return false;
    if (targetKey && entryKey && entryKey === targetKey) return true;
    if (targetId && typeof makeId === "function" && makeId(entryKey, entryEmail, entryId) === targetId) {
      return true;
    }
    if (targetUserId && entryId && entryId.toLowerCase() === targetUserId) return true;
    if (targetEmail && entryEmail && entryEmail.toLowerCase() === targetEmail) return true;
    return false;
  };
  const modifiedFiles = [];
  for (const file of getFreebuffCliCredentialsCandidates(credPath)) {
    const parsed = readJsonOrNull(file);
    if (!parsed) continue;
    let changed = false;
    const next = { ...parsed };
    if (typeof parsed.authToken === "string" && parsed.authToken.trim() && matchesEntry(parsed)) {
      delete next.authToken;
      delete next.id;
      delete next.name;
      delete next.email;
      delete next.fingerprintId;
      delete next.fingerprintHash;
      delete next.tokenStore;
      changed = true;
    }
    for (const [key, val] of Object.entries(parsed)) {
      if (val && typeof val === "object" && matchesEntry(val)) {
        delete next[key];
        changed = true;
      }
    }
    if (changed) {
      writeJsonAtomic0600(file, next);
      modifiedFiles.push(file);
    }
  }
  return { removed: modifiedFiles.length > 0, modifiedFiles };
}

function readFreebuffCliCredentials(
  credPath = null,
  { resolveKeychain = true, execFileSyncImpl = execFileSync } = {}
) {
  const candidates = getFreebuffCliCredentialsCandidates(credPath);

  for (const file of candidates) {
    const parsed = readJsonOrNull(file);
    if (!parsed) continue;
    const directToken = typeof parsed.authToken === "string" ? parsed.authToken.trim() : "";
    if (directToken) {
      return {
        apiKey: directToken,
        email: String(parsed.email || ""),
        name: String(parsed.name || ""),
        userId: String(parsed.id || ""),
        fingerprintId: String(parsed.fingerprintId || ""),
        tokenStore: String(parsed.tokenStore || "file"),
        credentialsPath: file,
        source: file,
      };
    }
    const preferred =
      parsed.default ||
      Object.values(parsed).find(
        (v) => v && typeof v === "object" && (v.authToken || v.tokenStore === "keychain")
      );
    if (preferred && typeof preferred === "object") {
      let token = String(preferred.authToken || "").trim();
      const tokenStore = String(preferred.tokenStore || (token ? "file" : "none"));
      if (!token && tokenStore === "keychain" && resolveKeychain) {
        token = readFreebuffKeychainToken(file, execFileSyncImpl);
      }
      if (token) {
        return {
          apiKey: token,
          email: String(preferred.email || ""),
          name: String(preferred.name || ""),
          userId: String(preferred.id || ""),
          fingerprintId: String(preferred.fingerprintId || ""),
          tokenStore,
          credentialsPath: file,
          source: tokenStore === "keychain" ? `keychain:${file}` : file,
        };
      }
    }
  }
  const envKey = String(process.env.CODEBUFF_API_KEY || "").trim();
  if (envKey) {
    return {
      apiKey: envKey,
      email: "",
      name: "",
      userId: "",
      fingerprintId: "",
      tokenStore: "env",
      credentialsPath: getDefaultFreebuffCliCredentialsPath(),
      source: "CODEBUFF_API_KEY",
    };
  }
  return null;
}

const FREEBUFF_VERSION_CACHE_TTL_MS = 60_000;
const freebuffVersionCache = new Map();

function detectFreebuffCli({
  execFileSyncImpl = execFileSync,
  cliCredentialsPath = null,
  binaryPathOverride = "",
} = {}) {
  const defaultCredsPath = cliCredentialsPath || getDefaultFreebuffCliCredentialsPath();
  let binaryPath = String(binaryPathOverride || process.env.FREEBUFF_BIN || "").trim();
  const isWin = process.platform === "win32";
  if (!binaryPath && typeof execFileSyncImpl === "function") {
    const winAppData = process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming");
    const winLocalApp = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
    const knownCandidates = isWin
      ? [
          path.join(winAppData, "npm", "freebuff.cmd"),
          path.join(winLocalApp, "Programs", "freebuff", "freebuff.exe"),
          path.join(winLocalApp, "agentic-patches", "bin", "freebuff.cmd"),
        ]
      : [
          path.join(os.homedir(), ".local", "opt", "node", "bin", "freebuff"),
          path.join(os.homedir(), ".local", "bin", "freebuff"),
          "/usr/local/bin/freebuff",
        ];
    for (const candidate of knownCandidates) {
      try {
        if (fs.existsSync(candidate)) {
          binaryPath = candidate;
          break;
        }
      } catch {}
    }
    if (!binaryPath) {
      try {
        const whichRaw = String(
          execFileSyncImpl(isWin ? "where.exe" : "which", ["freebuff"], {
            encoding: "utf8",
            timeout: 1500,
            stdio: ["ignore", "pipe", "ignore"],
          }) || ""
        ).trim();
        binaryPath = whichRaw.split(/\r?\n/).map((l) => l.trim()).find(Boolean) || "";
      } catch {
        binaryPath = "";
      }
    }
  }
  let version = "";
  if (binaryPath && typeof execFileSyncImpl === "function") {
    const useCache = execFileSyncImpl === execFileSync;
    const cached = useCache ? freebuffVersionCache.get(binaryPath) : null;
    if (cached && Date.now() - cached.atMs < FREEBUFF_VERSION_CACHE_TTL_MS) {
      version = cached.version;
    } else {
      try {
        const isWinCmd = isWin && /\.(?:cmd|bat)$/i.test(binaryPath);
        const rawVer = String(
          execFileSyncImpl(binaryPath, ["--version"], {
            encoding: "utf8",
            timeout: 4000,
            stdio: ["ignore", "pipe", "ignore"],
            ...(isWinCmd ? { shell: true } : {}),
          }) || ""
        ).trim();
        const lines = rawVer.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
        const semverLine = [...lines].reverse().find((l) => /^\d+\.\d+\.\d+/.test(l));
        version = semverLine || lines[lines.length - 1] || "";
      } catch {
        version = "";
      }
      if (useCache) {
        freebuffVersionCache.set(binaryPath, { version, atMs: Date.now() });
      }
    }
  }
  const creds = readFreebuffCliCredentials(cliCredentialsPath, { execFileSyncImpl });
  return {
    installed: Boolean(binaryPath),
    binaryPath: binaryPath || "",
    version,
    credentialsPath: creds?.credentialsPath || defaultCredsPath,
    signedIn: Boolean(creds?.apiKey),
    email: creds?.email || "",
    name: creds?.name || "",
    userId: creds?.userId || "",
    tokenStore: creds?.tokenStore || (creds?.apiKey ? "file" : "none"),
    headlessSupported: false,
    headlessReason: FREEBUFF_CLI_HEADLESS_REASON,
  };
}

class FreebuffDeviceSigner {
  constructor({ deviceKeyPath, fetchImpl = fetch, now = () => Date.now() }) {
    this.deviceKeyPath = deviceKeyPath;
    this.fetchImpl = fetchImpl;
    this.now = now;
    this.record = null;
    this.registerCooldowns = new Map();
  }

  loadOrCreateRecord() {
    if (this.record) return this.record;
    const parsed = readJsonOrNull(this.deviceKeyPath);
    if (parsed && parsed.version === 1 && parsed.publicKey && parsed.privateKey) {
      this.record = {
        version: 1,
        publicKey: String(parsed.publicKey),
        privateKey: String(parsed.privateKey),
        registrations: parsed.registrations && typeof parsed.registrations === "object" ? { ...parsed.registrations } : {},
      };
      return this.record;
    }
    const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519");
    const spki = publicKey.export({ format: "der", type: "spki" });
    const rawPub = spki.subarray(spki.length - 32);
    const pkcs8 = privateKey.export({ format: "der", type: "pkcs8" });
    this.record = {
      version: 1,
      publicKey: base64UrlEncode(rawPub),
      privateKey: base64UrlEncode(pkcs8),
      registrations: {},
    };
    writeJsonAtomic0600(this.deviceKeyPath, this.record);
    return this.record;
  }

  scopeKey(token, accountId, apiHost) {
    const acct = accountId
      ? `uid:${accountId}`
      : `tok:${crypto.createHash("sha256").update(String(token || "")).digest("hex").slice(0, 16)}`;
    return `${normalizeBaseUrl(apiHost)}|${acct}`;
  }

  forgetRegistration({ token, accountId, apiHost }) {
    const rec = this.loadOrCreateRecord();
    const key = this.scopeKey(token, accountId, apiHost);
    if (rec.registrations[key]) {
      delete rec.registrations[key];
      writeJsonAtomic0600(this.deviceKeyPath, rec);
    }
  }

  async ensureRegistered({ token, accountId, apiHost }) {
    const rec = this.loadOrCreateRecord();
    const scope = this.scopeKey(token, accountId, apiHost);
    if (rec.registrations[scope]) return rec.registrations[scope];
    const cooldownUntil = this.registerCooldowns.get(scope) || 0;
    if (this.now() < cooldownUntil) return "";

    const url = `${normalizeBaseUrl(apiHost)}${FREEBUFF_DEVICE_KEYS_PATH}`;
    try {
      const resp = await this.fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
          [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
          [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
        },
        body: JSON.stringify({ publicKey: rec.publicKey, client: FREEBUFF_CATALOG_CLIENT_CLI }),
      });
      if (!resp.ok) {
        this.registerCooldowns.set(scope, this.now() + (resp.status === 404 || resp.status === 405 ? 3600_000 : 300_000));
        return "";
      }
      const data = await resp.json().catch(() => null);
      const keyId = String(data?.keyId || data?.id || "").trim();
      if (!keyId) {
        this.registerCooldowns.set(scope, this.now() + 300_000);
        return "";
      }
      rec.registrations[scope] = keyId;
      writeJsonAtomic0600(this.deviceKeyPath, rec);
      return keyId;
    } catch {
      this.registerCooldowns.set(scope, this.now() + 300_000);
      return "";
    }
  }

  async headers({ token, accountId, apiHost }, { method, url, body = null, fetchId = null }, { register = true } = {}) {
    try {
      const rec = this.loadOrCreateRecord();
      const scope = this.scopeKey(token, accountId, apiHost);
      let keyId = rec.registrations[scope] || "";
      if (!keyId && register) {
        keyId = await this.ensureRegistered({ token, accountId, apiHost });
      }
      if (!keyId) return {};
      const parsed = new URL(url);
      const timestampMs = this.now();
      const digest = bodySha256Hex(body);
      const payload = freebuffDeviceSignaturePayload({
        method,
        pathname: parsed.pathname,
        timestampMs,
        bodySha256: digest,
        fetchId,
      });
      const privKey = crypto.createPrivateKey({
        key: base64UrlDecode(rec.privateKey),
        format: "der",
        type: "pkcs8",
      });
      const sig = crypto.sign(null, Buffer.from(payload, "utf8"), privKey);
      return {
        [FREEBUFF_DEVICE_KEY_HEADER]: keyId,
        [FREEBUFF_DEVICE_TIMESTAMP_HEADER]: String(timestampMs),
        [FREEBUFF_DEVICE_SIGNATURE_HEADER]: base64UrlEncode(sig),
      };
    } catch {
      return {};
    }
  }
}

function createFreebuffProviderManager({
  storePath,
  deviceKeyPath,
  statePath = "",
  cliCredentialsPath = null,
  cliBinaryPath = "",
  transport = "direct",
  fetchImpl = fetch,
  execFileSyncImpl = execFileSync,
  now = () => Date.now(),
} = {}) {
  const cfgDir = path.join(os.homedir(), ".config", "agentic-patches");
  const defaultStorePath = path.join(cfgDir, "freebuff-accounts.json");
  const resolvedStorePath = storePath || defaultStorePath;
  const resolvedDeviceKeyPath = deviceKeyPath || path.join(cfgDir, "freebuff-device-key.json");
  const resolvedStatePath =
    statePath || path.join(path.dirname(resolvedStorePath), "freebuff-state.json");
  // Isolate custom/test stores from the user's real ~/.config/manicode/credentials.json
  // unless cliCredentialsPath was explicitly supplied.
  const isDefaultStore = path.resolve(resolvedStorePath) === path.resolve(defaultStorePath);
  const effectiveCliCredentialsPath =
    cliCredentialsPath || (isDefaultStore ? null : path.join(path.dirname(resolvedStorePath), "cli-credentials.json"));
  const canWriteDefaultCliStore = Boolean(cliCredentialsPath) || isDefaultStore;
  const signer = new FreebuffDeviceSigner({ deviceKeyPath: resolvedDeviceKeyPath, fetchImpl, now });
  const catalogCacheByAccount = new Map();
  const usageCacheByAccount = new Map();
  const lastGoodUsageByAccount = new Map();
  const activeSessions = new Map();
  const inFlightSessions = new Map();
  const activeRuns = new Map();
  const inFlightRuns = new Map();
  let activeLogin = null;
  let activeTransport = normalizeFreebuffTransport(transport);
  let cachedCliProbe = null;
  let cachedCliProbeAtMs = 0;

  function loadPersistedState() {
    const parsed = readJsonOrNull(resolvedStatePath);
    if (!parsed || typeof parsed !== "object") return;
    if (parsed.sessions && typeof parsed.sessions === "object") {
      const curNow = now();
      for (const [k, sess] of Object.entries(parsed.sessions)) {
        if (!sess || typeof sess !== "object" || !sess.instanceId) continue;
        if (Number(sess.expiresAtMs) > curNow) {
          activeSessions.set(k, {
            instanceId: String(sess.instanceId),
            fetchId: String(sess.fetchId || ""),
            handle: String(sess.handle || ""),
            expiresAtMs: Number(sess.expiresAtMs) || 0,
            modelKey: String(sess.modelKey || ""),
          });
        }
      }
    }
    if (parsed.catalogs && typeof parsed.catalogs === "object") {
      for (const [acctId, cat] of Object.entries(parsed.catalogs)) {
        if (!cat || typeof cat !== "object" || !Array.isArray(cat.models) || cat.models.length === 0) continue;
        const models = cat.models.map(normalizeCatalogRow).filter(Boolean);
        if (models.length === 0) continue;
        catalogCacheByAccount.set(acctId, {
          models,
          fetchId: String(cat.fetchId || ""),
          refreshAtMs: Number(cat.refreshAtMs) || 0,
          source: String(cat.source || "server"),
          updatedAtMs: Number(cat.updatedAtMs) || 0,
        });
      }
    }
    if (parsed.lastGoodUsage && typeof parsed.lastGoodUsage === "object") {
      for (const [acctId, u] of Object.entries(parsed.lastGoodUsage)) {
        if (!u || typeof u !== "object") continue;
        lastGoodUsageByAccount.set(acctId, u);
        if (!usageCacheByAccount.has(acctId)) {
          usageCacheByAccount.set(acctId, u);
        }
      }
    }
    if (typeof parsed.transport === "string" && parsed.transport.trim()) {
      activeTransport = normalizeFreebuffTransport(parsed.transport);
    }
  }

  function savePersistedState() {
    try {
      const curNow = now();
      const sessions = {};
      for (const [k, sess] of activeSessions.entries()) {
        if (sess && sess.instanceId && Number(sess.expiresAtMs) > curNow) {
          sessions[k] = {
            instanceId: sess.instanceId,
            fetchId: sess.fetchId || "",
            handle: sess.handle || "",
            expiresAtMs: Number(sess.expiresAtMs) || 0,
            modelKey: sess.modelKey || "",
          };
        }
      }
      const catalogs = {};
      for (const [acctId, cat] of catalogCacheByAccount.entries()) {
        if (cat && Array.isArray(cat.models) && cat.models.length > 0 && cat.source === "server") {
          catalogs[acctId] = {
            models: cat.models,
            fetchId: cat.fetchId || "",
            refreshAtMs: Number(cat.refreshAtMs) || 0,
            source: cat.source,
            updatedAtMs: Number(cat.updatedAtMs) || 0,
          };
        }
      }
      const lastGoodUsage = {};
      for (const [acctId, u] of lastGoodUsageByAccount.entries()) {
        if (u && typeof u === "object") lastGoodUsage[acctId] = u;
      }
      writeJsonAtomic0600(resolvedStatePath, {
        version: 1,
        updatedAtMs: curNow,
        transport: activeTransport,
        sessions,
        catalogs,
        lastGoodUsage,
      });
    } catch {}
  }

  loadPersistedState();

  function readStore() {
    const parsed = readJsonOrNull(resolvedStorePath);
    if (parsed && Array.isArray(parsed.accounts)) {
      return {
        version: 1,
        activeId: typeof parsed.activeId === "string" ? parsed.activeId : "",
        accounts: parsed.accounts.filter((a) => a && typeof a === "object" && a.id && a.apiKey),
      };
    }
    return { version: 1, activeId: "", accounts: [] };
  }

  function writeStore(store) {
    writeJsonAtomic0600(resolvedStorePath, {
      version: 1,
      activeId: store.activeId || "",
      accounts: Array.isArray(store.accounts) ? store.accounts : [],
    });
  }

  function makeAccountId(apiKey, email, userId) {
    const seed = userId
      ? `uid:${String(userId).trim().toLowerCase()}`
      : email
        ? `email:${String(email).trim().toLowerCase()}`
        : `key:${crypto.createHash("sha256").update(String(apiKey || "")).digest("hex").slice(0, 16)}`;
    return `fb_${crypto.createHash("md5").update(seed).digest("hex").slice(0, 12)}`;
  }

  function getCliStatus({ force = false } = {}) {
    const curNow = now();
    if (force || !cachedCliProbe || curNow - cachedCliProbeAtMs > 60_000) {
      cachedCliProbe = detectFreebuffCli({
        execFileSyncImpl,
        cliCredentialsPath: effectiveCliCredentialsPath,
        binaryPathOverride: cliBinaryPath,
      });
      cachedCliProbeAtMs = curNow;
    } else {
      // Re-check credentials file cheaply without spawning the CLI binary.
      const creds = readFreebuffCliCredentials(effectiveCliCredentialsPath, { execFileSyncImpl });
      cachedCliProbe = {
        ...cachedCliProbe,
        credentialsPath: creds?.credentialsPath || cachedCliProbe.credentialsPath,
        signedIn: Boolean(creds?.apiKey),
        email: creds?.email || "",
        name: creds?.name || "",
        userId: creds?.userId || "",
        tokenStore: creds?.tokenStore || (creds?.apiKey ? "file" : "none"),
      };
    }
    return cachedCliProbe;
  }

  function getTransport() {
    return activeTransport;
  }

  function setTransport(mode) {
    activeTransport = normalizeFreebuffTransport(mode);
    savePersistedState();
    return activeTransport;
  }

  function getLiveCliAccount() {
    const creds = readFreebuffCliCredentials(effectiveCliCredentialsPath, { execFileSyncImpl });
    if (!creds || !creds.apiKey) return null;
    const id = makeAccountId(creds.apiKey, creds.email, creds.userId);
    return {
      id,
      apiKey: creds.apiKey,
      email: creds.email || "",
      name: creds.name || "",
      userId: creds.userId || "",
      label: creds.name || creds.email || "Freebuff CLI",
      baseUrl: FREEBUFF_DEFAULT_BASE_URL,
      authMode: "cli-session",
      inPool: true,
      cooldownUntilMs: 0,
      updatedAtMs: now(),
      cliManaged: true,
      credentialsSource: creds.source || "",
    };
  }

  function syncAccountToCliCredentials(acct, { fingerprintId = "", fingerprintHash = "" } = {}) {
    if (!acct || !acct.apiKey || !canWriteDefaultCliStore) return null;
    try {
      const targetPath = writeFreebuffCliCredentials(
        {
          apiKey: acct.apiKey,
          email: acct.email || "",
          name: acct.name || "",
          userId: acct.userId || "",
          fingerprintId,
          fingerprintHash,
        },
        cliCredentialsPath
      );
      cachedCliProbeAtMs = 0;
      return targetPath;
    } catch {
      return null;
    }
  }

  async function syncOAuthCredentials() {
    const cliCreds = readFreebuffCliCredentials(effectiveCliCredentialsPath, { execFileSyncImpl });
    if (cliCreds && cliCreds.apiKey) {
      await Promise.allSettled([refreshCatalog(), fetchAllUsage({ force: true })]);
      return { ok: true, direction: "cli->harness", state: listAccounts() };
    }
    const acct = getRawAccount("");
    if (!acct || !acct.apiKey) {
      return { ok: false, direction: "none", error: "No signed-in Freebuff account or CLI credentials found.", state: listAccounts() };
    }
    try {
      const usage = await fetchUsage(acct.id, { force: true, allowCliFallback: false });
      if (usage && !usage.authExpired && !usage.accountSuspended) {
        syncAccountToCliCredentials(acct);
        return { ok: true, direction: "harness->cli", state: listAccounts() };
      }
      if (usage?.accountSuspended) {
        return {
          ok: false,
          direction: "none",
          error: usage.error || "Freebuff account is suspended.",
          statusCode: usage.statusCode || 403,
          accountSuspended: true,
          state: listAccounts(),
        };
      }
    } catch (err) {
      return {
        ok: false,
        direction: "none",
        error: err?.message || "Stored Freebuff token is invalid.",
        statusCode: err?.statusCode || 401,
        state: listAccounts(),
      };
    }
    return { ok: false, direction: "none", error: "Stored Freebuff token is invalid.", state: listAccounts() };
  }

  function sanitizeAccount(acct, activeId) {
    const usage = usageCacheByAccount.get(acct.id) || null;
    return {
      id: acct.id,
      label: acct.label || acct.name || acct.email || "Freebuff",
      name: acct.name || "",
      email: acct.email || "",
      userId: acct.userId || "",
      baseUrl: normalizeBaseUrl(acct.baseUrl),
      authMode: acct.authMode || "api-key",
      cliManaged: Boolean(acct.cliManaged),
      credentialsSource: acct.credentialsSource || "",
      inPool: acct.inPool !== false,
      active: acct.id === activeId,
      cooldownUntilMs: Number(acct.cooldownUntilMs) || 0,
      hasKey: Boolean(acct.apiKey),
      updatedAtMs: Number(acct.updatedAtMs) || 0,
      plan: usage?.plan || "",
      usage,
    };
  }

  function normalizeSessionUsage(raw, fetchedAtMs = now()) {
    const src = raw && typeof raw === "object" ? raw : {};
    const fb = src.freebucks && typeof src.freebucks === "object" ? src.freebucks : {};
    const dailySrc = fb.daily && typeof fb.daily === "object" ? fb.daily : null;
    const walletSrc = fb.wallet && typeof fb.wallet === "object" ? fb.wallet : null;
    const limit = dailySrc ? Math.max(0, Number(dailySrc.limit) || 0) : 0;
    const spent = dailySrc ? Math.max(0, Number(dailySrc.spent) || 0) : 0;
    const remaining = dailySrc
      ? Number.isFinite(Number(dailySrc.remaining))
        ? Math.max(0, Number(dailySrc.remaining))
        : Math.max(0, limit - spent)
      : 0;
    const remainingFraction = limit > 0 ? Math.max(0, Math.min(1, remaining / limit)) : null;
    const resetTime = dailySrc?.resetAt ? String(dailySrc.resetAt) : null;
    const openHoursCount = Array.isArray(dailySrc?.openHours) ? dailySrc.openHours.length : 0;
    const streakBonus = dailySrc ? Math.max(0, Number(dailySrc.streakBonus) || 0) : 0;
    const dailyNote = dailySrc?.note ? String(dailySrc.note).trim() : "";
    const walletBal = walletSrc ? Math.max(0, Number(walletSrc.balance) || 0) : 0;
    const monthlyBonus = walletSrc ? Math.max(0, Number(walletSrc.monthlyBonus) || 0) : 0;
    const nextBonusAt = walletSrc?.nextBonusAt ? String(walletSrc.nextBonusAt) : null;
    const balance = Number.isFinite(Number(fb.balance)) ? Math.max(0, Number(fb.balance)) : remaining + walletBal;
    const accessTier = String(src.accessTier || "").trim();
    const planId = fb.planId ? String(fb.planId).trim() : "";
    const plan = planId || (accessTier === "limited" ? "Free" : accessTier || "Free");
    const prices = {};
    if (fb.prices && typeof fb.prices === "object") {
      for (const [k, v] of Object.entries(fb.prices)) {
        const num = Number(v);
        if (k && Number.isFinite(num) && num >= 0) prices[String(k)] = num;
      }
    }
    const listPrices = {};
    if (fb.listPrices && typeof fb.listPrices === "object") {
      for (const [k, v] of Object.entries(fb.listPrices)) {
        const num = Number(v);
        if (k && Number.isFinite(num) && num >= 0) listPrices[String(k)] = num;
      }
    }
    const priceNotices = {};
    if (fb.priceNotices && typeof fb.priceNotices === "object") {
      for (const [k, v] of Object.entries(fb.priceNotices)) {
        if (k && typeof v === "string" && v.trim()) priceNotices[String(k)] = v.trim();
      }
    }
    const planRequiredModelIds = Array.isArray(fb.planRequiredModelIds)
      ? fb.planRequiredModelIds.map((id) => String(id || "").trim()).filter(Boolean)
      : [];
    const daily = limit > 0
      ? {
          limit,
          spent,
          remaining,
          remainingFraction,
          resetTime,
          openHoursCount,
          streakBonus,
          note: dailyNote,
        }
      : null;
    const hasWalletInfo = Boolean(walletSrc || daily);
    return {
      fetchedAtMs,
      status: String(src.status || "none"),
      accessTier,
      plan,
      balance,
      daily,
      wallet: {
        balance: walletBal,
        monthlyBonus,
        nextBonusAt,
      },
      prices,
      listPrices,
      priceNotices,
      planRequiredModelIds,
      fiveHour: daily
        ? {
            remainingFraction: daily.remainingFraction,
            resetTime: daily.resetTime,
            label: `${daily.remaining}/${daily.limit} FB`,
          }
        : null,
      weekly: hasWalletInfo
        ? walletBal > 0
          ? {
              remainingFraction: 1,
              resetTime: nextBonusAt,
              label: `${walletBal} FB`,
            }
          : {
              remainingFraction: null,
              resetTime: nextBonusAt,
              label: "0 FB",
            }
        : null,
    };
  }

  function getCachedUsage(accountId = "") {
    if (accountId) return usageCacheByAccount.get(accountId) || null;
    const acct = getRawAccount("");
    return acct ? usageCacheByAccount.get(acct.id) || null : null;
  }

  function parseFreebuffSuspendedError(statusCode, rawText) {
    if (statusCode !== 403) return null;
    let parsed = null;
    try {
      parsed = rawText ? JSON.parse(rawText) : null;
    } catch {}
    const statusStr = String(parsed?.status || "").trim().toLowerCase();
    const errStr = String(parsed?.error || "").trim().toLowerCase();
    const msgStr = String(parsed?.message || "").trim();
    const isSuspended =
      statusStr === "banned" ||
      statusStr === "suspended" ||
      errStr === "account_suspended" ||
      errStr === "banned" ||
      /\b(account\s+has\s+been\s+suspended|account_suspended|banned)\b/i.test(msgStr);
    if (!isSuspended) return null;
    return {
      status: statusStr || errStr || "suspended",
      message:
        msgStr ||
        (statusStr === "banned"
          ? "Freebuff account is banned (HTTP 403). Re-signing in with the same account will not clear it."
          : "Freebuff account is suspended (HTTP 403)."),
    };
  }

  async function fetchUsage(accountId = "", { force = false, allowCliFallback = true, accountOverride = null } = {}) {
    const acct = accountOverride || getRawAccount(accountId);
    if (!acct) return null;
    const cached = usageCacheByAccount.get(acct.id);
    if (!force && !accountOverride && cached && now() - (cached.fetchedAtMs || 0) < 60_000) {
      return cached;
    }
    const baseUrl = normalizeBaseUrl(acct.baseUrl);
    const url = `${baseUrl}${FREEBUFF_SESSION_PATH}`;
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${acct.apiKey}`,
        [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
        [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
        [FREEBUFF_CATALOG_PROTOCOL_HEADER]: FREEBUFF_CATALOG_PROTOCOL_VERSION,
        [FREEBUFF_MULTI_SESSION_HEADER]: "1",
      },
    });
    if (!resp.ok) {
      const text = await resp.text().catch(() => "");
      const suspendedInfo = parseFreebuffSuspendedError(resp.status, text);
      const accountSuspended = Boolean(suspendedInfo);
      const authExpired = !accountSuspended && (resp.status === 401 || resp.status === 403);
      if ((authExpired || accountSuspended) && allowCliFallback) {
        const cliAcct = getLiveCliAccount();
        if (cliAcct && cliAcct.apiKey && cliAcct.apiKey !== acct.apiKey) {
          const fallbackUsage = await fetchUsage(cliAcct.id, {
            force: true,
            allowCliFallback: false,
            accountOverride: cliAcct,
          }).catch(() => null);
          if (fallbackUsage && !fallbackUsage.authExpired && !fallbackUsage.accountSuspended) {
            usageCacheByAccount.set(acct.id, { ...fallbackUsage, viaCliFallback: true });
            lastGoodUsageByAccount.set(acct.id, { ...fallbackUsage, viaCliFallback: true });
            savePersistedState();
            return usageCacheByAccount.get(acct.id);
          }
        }
      }
      const errMsg = accountSuspended ? suspendedInfo.message : `Freebuff usage fetch failed (HTTP ${resp.status})`;
      const lastKnown = lastGoodUsageByAccount.get(acct.id) || null;
      const attemptMs = now();
      if (accountSuspended || authExpired) {
        const statusLabel = accountSuspended ? "Suspended" : "Re-sign in";
        usageCacheByAccount.set(acct.id, {
          fetchedAtMs: attemptMs,
          status: "error",
          accessTier: lastKnown?.accessTier || "",
          plan: statusLabel,
          balance: lastKnown?.balance ?? null,
          daily: null,
          wallet: lastKnown?.wallet || null,
          prices: lastKnown?.prices || {},
          listPrices: lastKnown?.listPrices || {},
          priceNotices: lastKnown?.priceNotices || {},
          planRequiredModelIds: lastKnown?.planRequiredModelIds || [],
          fiveHour: {
            remainingFraction: null,
            resetTime: null,
            label: statusLabel,
          },
          weekly: lastKnown?.daily
            ? {
                remainingFraction: null,
                resetTime: lastKnown.daily.resetTime || null,
                label: `${lastKnown.daily.remaining}/${lastKnown.daily.limit} FB`,
              }
            : {
                remainingFraction: null,
                resetTime: null,
                label: `HTTP ${resp.status}`,
              },
          lastKnownUsage: lastKnown,
          error: errMsg,
          statusCode: resp.status,
          authExpired,
          accountSuspended,
          ...(accountSuspended ? { suspendedReason: suspendedInfo.status } : {}),
          usageError: errMsg,
        });
      } else if (lastKnown) {
        usageCacheByAccount.set(acct.id, {
          ...lastKnown,
          stale: true,
          staleError: errMsg,
          lastAttemptAtMs: attemptMs,
          statusCode: resp.status,
          authExpired: false,
          usageError: errMsg,
        });
      } else {
        usageCacheByAccount.set(acct.id, {
          fetchedAtMs: attemptMs,
          status: "error",
          accessTier: "",
          plan: "",
          balance: null,
          daily: null,
          wallet: null,
          prices: {},
          listPrices: {},
          priceNotices: {},
          planRequiredModelIds: [],
          fiveHour: {
            remainingFraction: null,
            resetTime: null,
            label: `HTTP ${resp.status}`,
          },
          weekly: null,
          error: errMsg,
          statusCode: resp.status,
          authExpired: false,
          usageError: errMsg,
        });
      }
      const err = new Error(errMsg);
      err.statusCode = resp.status;
      err.detail = text.slice(0, 400);
      throw err;
    }
    const raw = await resp.json().catch(() => null);
    if (!raw || typeof raw !== "object") return cached || null;
    const normalized = normalizeSessionUsage(raw, now());
    usageCacheByAccount.set(acct.id, normalized);
    lastGoodUsageByAccount.set(acct.id, normalized);
    if (!acct.cliManaged && acct.apiKey && acct.email) {
      const existingCli = readFreebuffCliCredentials(effectiveCliCredentialsPath, { execFileSyncImpl });
      if (!existingCli || !existingCli.apiKey) {
        syncAccountToCliCredentials(acct);
      }
    }
    savePersistedState();
    return normalized;
  }

  async function fetchAllUsage({ force = false } = {}) {
    const store = readStore();
    const out = {};
    const targets = store.accounts.slice();
    const cliAcct = getLiveCliAccount();
    if (cliAcct && !targets.some((a) => a.id === cliAcct.id)) {
      targets.push(cliAcct);
    }
    await Promise.allSettled(
      targets.map(async (acct) => {
        const useOverride = Boolean(acct.cliManaged);
        const u = await fetchUsage(acct.id, {
          force,
          accountOverride: useOverride ? acct : null,
        });
        if (u) out[acct.id] = u;
      })
    );
    return out;
  }

  function getActiveCatalog(accountId = "") {
    if (accountId && catalogCacheByAccount.has(accountId)) {
      return catalogCacheByAccount.get(accountId);
    }
    for (const entry of catalogCacheByAccount.values()) {
      if (entry && Array.isArray(entry.models) && entry.models.length > 0) return entry;
    }
    return {
      models: FREEBUFF_FALLBACK_CATALOG.slice(),
      fetchId: "",
      refreshAtMs: 0,
      source: "fallback",
      updatedAtMs: 0,
    };
  }

  function listAccounts() {
    const store = readStore();
    const cliAcct = getLiveCliAccount();
    const combinedRaw = store.accounts.slice();
    if (cliAcct) {
      const existingIdx = combinedRaw.findIndex((a) => a.id === cliAcct.id);
      if (existingIdx >= 0) {
        if (activeTransport === "cli") {
          combinedRaw[existingIdx] = {
            ...combinedRaw[existingIdx],
            authMode: "cli-session",
            cliManaged: true,
            credentialsSource: cliAcct.credentialsSource,
          };
        }
      } else {
        combinedRaw.unshift(cliAcct);
      }
    }
    let activeId = "";
    if (activeTransport === "cli" && cliAcct) {
      activeId = cliAcct.id;
    } else if (store.activeId && combinedRaw.some((a) => a.id === store.activeId)) {
      activeId = store.activeId;
    } else {
      activeId = combinedRaw[0]?.id || "";
    }
    const accounts = combinedRaw.map((a) => sanitizeAccount(a, activeId));
    const cat = getActiveCatalog(activeId);
    return {
      connected: accounts.some((a) => a.inPool !== false),
      activeAccountId: activeId,
      accounts,
      catalog: cat.models,
      fetchId: cat.fetchId || "",
      catalogSource: cat.source || "fallback",
      refreshAtMs: Number(cat.refreshAtMs) || 0,
      transport: activeTransport,
      cli: getCliStatus(),
    };
  }

  function getRawAccount(accountId = "") {
    const store = readStore();
    const cliAcct = getLiveCliAccount();
    if (accountId) {
      if (activeTransport === "cli" && cliAcct && cliAcct.id === accountId) {
        return cliAcct;
      }
      const stored = store.accounts.find((a) => a.id === accountId) || null;
      if (stored) return stored;
      if (cliAcct && cliAcct.id === accountId) return cliAcct;
      return null;
    }
    if (activeTransport === "cli" && cliAcct) {
      return cliAcct;
    }
    const active = store.accounts.find((a) => a.id === store.activeId && a.inPool !== false);
    if (active) return active;
    return store.accounts.find((a) => a.inPool !== false) || store.accounts[0] || cliAcct || null;
  }

  function getReadyAccount(accountId = "") {
    const store = readStore();
    const cliAcct = getLiveCliAccount();
    const curNow = now();
    const isReady = (a) => a && a.inPool !== false && (Number(a.cooldownUntilMs) || 0) <= curNow;
    if (accountId) {
      if (activeTransport === "cli" && cliAcct && cliAcct.id === accountId) {
        return cliAcct;
      }
      const target = store.accounts.find((a) => a.id === accountId);
      if (isReady(target)) return target;
      if (cliAcct && cliAcct.id === accountId) return cliAcct;
      return null;
    }
    if (activeTransport === "cli" && cliAcct) {
      return cliAcct;
    }
    const active = store.accounts.find((a) => a.id === store.activeId && isReady(a));
    if (active) return active;
    return store.accounts.find((a) => isReady(a)) || cliAcct || null;
  }

  function getModelPrice(accountId, modelKey) {
    const clean = String(modelKey || "").replace(/^freebuff:/i, "").trim();
    if (!clean) return null;
    const usage = getCachedUsage(accountId) || lastGoodUsageByAccount.get(accountId) || null;
    const prices = usage?.prices;
    if (!prices || typeof prices !== "object") return null;
    if (Object.prototype.hasOwnProperty.call(prices, clean)) {
      return Number(prices[clean]);
    }
    const cat = getActiveCatalog(accountId);
    const row = Array.isArray(cat?.models)
      ? cat.models.find((m) => m && (m.key === clean || m.id === clean || m.handle === clean))
      : null;
    if (row) {
      for (const candidate of [row.key, row.id, row.handle]) {
        if (candidate && Object.prototype.hasOwnProperty.call(prices, candidate)) {
          return Number(prices[candidate]);
        }
      }
    }
    return null;
  }

  function isModelAffordable(accountId, modelKey) {
    const clean = String(modelKey || "").replace(/^freebuff:/i, "").trim();
    const usage = getCachedUsage(accountId) || lastGoodUsageByAccount.get(accountId) || null;
    if (!usage) return true;
    if (Array.isArray(usage.planRequiredModelIds) && usage.planRequiredModelIds.includes(clean)) {
      return false;
    }
    const price = getModelPrice(accountId, clean);
    if (price === null || price <= 0) return true;
    const dailyRem = Number(usage?.daily?.remaining);
    const walletBal = Number(usage?.wallet?.balance);
    if (!Number.isFinite(dailyRem) && !Number.isFinite(walletBal)) return true;
    const available = (Number.isFinite(dailyRem) ? Math.max(0, dailyRem) : 0) +
      (Number.isFinite(walletBal) ? Math.max(0, walletBal) : 0);
    return available >= price;
  }

  function findMatchingModel(accountId, targetModelId, enabledModels = []) {
    const rawTarget = String(targetModelId || "").trim().replace(/^minimax:/i, "");
    if (!rawTarget) return null;
    const cat = getActiveCatalog(accountId);
    const models = Array.isArray(cat?.models) ? cat.models : [];
    const eligible = models.filter(
      (m) =>
        m &&
        !m.premium &&
        m.availability !== "unavailable" &&
        m.access !== "locked" &&
        isModelAffordable(accountId, m.key || m.id)
    );
    if (eligible.length === 0) return null;
    const enabledSet = new Set(
      (Array.isArray(enabledModels) ? enabledModels : [])
        .map((id) => String(id || "").trim().toLowerCase())
        .filter(Boolean)
    );
    const isEnabled = (m) =>
      enabledSet.has(String(m?.key || "").trim().toLowerCase()) ||
      enabledSet.has(String(m?.id || "").trim().toLowerCase());
    const priceOf = (m) => {
      const p = getModelPrice(accountId, m?.key || m?.id || "");
      return p === null ? 0 : p;
    };

    if (/^deepseek/i.test(rawTarget)) {
      const deepseekModels = eligible.filter((m) =>
        /deepseek/i.test(`${m?.displayName || ""} ${m?.key || ""} ${m?.id || ""}`)
      );
      if (deepseekModels.length === 0) return null;
      const rankOf = (m) => {
        const name = String(m?.displayName || m?.id || m?.key || "").toLowerCase();
        if (/deepseek\s*v4\.1\s*flash\s*fast/.test(name)) return 0;
        if (/deepseek\s*v4\.1\s*flash$/.test(name)) return 1;
        if (/deepseek\s*v4\.1\s*flash\s*efficient/.test(name)) return 2;
        if (/flash/.test(name)) return 3;
        return 4;
      };
      deepseekModels.sort((a, b) => {
        const pa = priceOf(a);
        const pb = priceOf(b);
        if (pa !== pb) return pa - pb;
        const ra = rankOf(a);
        const rb = rankOf(b);
        if (ra !== rb) return ra - rb;
        const ea = isEnabled(a) ? 0 : 1;
        const eb = isEnabled(b) ? 0 : 1;
        return ea - eb;
      });
      return deepseekModels[0] || null;
    }

    if (/^minimax-m4$/i.test(rawTarget)) {
      const matches = eligible.filter((m) =>
        /^minimax\s*m4$/i.test(String(m?.displayName || "").trim())
      );
      if (matches.length === 0) return null;
      matches.sort((a, b) => {
        const pa = priceOf(a);
        const pb = priceOf(b);
        if (pa !== pb) return pa - pb;
        return (isEnabled(a) ? 0 : 1) - (isEnabled(b) ? 0 : 1);
      });
      return matches[0] || null;
    }

    return null;
  }

  function addAccount({ apiKey, email = "", name = "", userId = "", label = "", baseUrl = "", authMode = "api-key", setActive = true } = {}) {
    const cleanKey = String(apiKey || "").trim();
    if (!cleanKey) throw new Error("Freebuff / Codebuff API token is required.");
    const store = readStore();
    const id = makeAccountId(cleanKey, email, userId);
    const entry = {
      id,
      apiKey: cleanKey,
      email: String(email || "").trim(),
      name: String(name || "").trim(),
      userId: String(userId || "").trim(),
      label: String(label || name || email || "Freebuff").trim(),
      baseUrl: normalizeBaseUrl(baseUrl),
      authMode: String(authMode || "api-key"),
      inPool: true,
      cooldownUntilMs: 0,
      updatedAtMs: now(),
    };
    const idx = store.accounts.findIndex((a) => a.id === id || a.apiKey === cleanKey);
    const targetId = idx >= 0 ? store.accounts[idx].id : entry.id;
    if (idx >= 0) {
      store.accounts[idx] = { ...store.accounts[idx], ...entry, id: targetId };
      if (setActive || !store.activeId) store.activeId = targetId;
    } else {
      store.accounts.push(entry);
      if (setActive || !store.activeId) store.activeId = targetId;
    }
    usageCacheByAccount.delete(targetId);
    activeRuns.delete(targetId);
    for (const k of Array.from(activeSessions.keys())) {
      if (k.startsWith(`${targetId}|`)) activeSessions.delete(k);
    }
    writeStore(store);
    savePersistedState();
    return listAccounts();
  }

  function importFromCliCredentials() {
    const creds = readFreebuffCliCredentials(cliCredentialsPath);
    if (!creds || !creds.apiKey) {
      throw new Error("No Freebuff/Codebuff credentials found in ~/.config/manicode/credentials.json or CODEBUFF_API_KEY.");
    }
    return addAccount({
      apiKey: creds.apiKey,
      email: creds.email,
      name: creds.name,
      userId: creds.userId,
      label: creds.name || creds.email || "Freebuff CLI",
      authMode: "oauth",
      setActive: true,
    });
  }

  function setActiveAccount(id) {
    const store = readStore();
    if (!store.accounts.some((a) => a.id === id)) {
      throw new Error("Freebuff account not found.");
    }
    store.activeId = id;
    writeStore(store);
    return listAccounts();
  }

  function setAccountInPool(id, inPool) {
    const store = readStore();
    const acct = store.accounts.find((a) => a.id === id);
    if (!acct) throw new Error("Freebuff account not found.");
    acct.inPool = Boolean(inPool);
    if (acct.inPool) acct.cooldownUntilMs = 0;
    acct.updatedAtMs = now();
    writeStore(store);
    return listAccounts();
  }

  function removeAccount(id) {
    const targetId = String(id || "");
    const store = readStore();
    const removedAcct = store.accounts.find((a) => a.id === targetId) || null;
    store.accounts = store.accounts.filter((a) => a.id !== targetId);
    if (store.activeId === targetId) {
      store.activeId = store.accounts[0]?.id || "";
    }
    catalogCacheByAccount.delete(targetId);
    usageCacheByAccount.delete(targetId);
    lastGoodUsageByAccount.delete(targetId);
    activeRuns.delete(targetId);
    for (const k of Array.from(activeSessions.keys())) {
      if (k.startsWith(`${targetId}|`)) activeSessions.delete(k);
    }
    if (targetId && canWriteDefaultCliStore) {
      const cliCleared = clearFreebuffCliCredentials(
        {
          id: targetId,
          apiKey: removedAcct?.apiKey || "",
          userId: removedAcct?.userId || "",
          email: removedAcct?.email || "",
          makeId: makeAccountId,
        },
        effectiveCliCredentialsPath
      );
      if (cliCleared.removed) {
        cachedCliProbeAtMs = 0;
      }
    }
    writeStore(store);
    savePersistedState();
    return listAccounts();
  }

  function setCooldown(id, untilMs) {
    const store = readStore();
    const acct = store.accounts.find((a) => a.id === id);
    if (!acct) return;
    acct.cooldownUntilMs = Math.max(0, Number(untilMs) || 0);
    acct.updatedAtMs = now();
    writeStore(store);
  }

  function getHandleForModel(accountId, modelKey) {
    const cat = getActiveCatalog(accountId);
    const clean = String(modelKey || "").replace(/^freebuff:/i, "").trim();
    const row = cat.models.find((m) => m.key === clean || m.id === clean || m.handle === clean);
    return {
      row: row || null,
      handle: row ? row.handle : clean,
      fetchId: cat.fetchId || "",
    };
  }

  function invalidateStaleSessions(accountId, nextFetchId = "", staleFetchId = "") {
    if (!accountId) return 0;
    const prefix = `${accountId}|`;
    let removed = 0;
    for (const [k, sess] of Array.from(activeSessions.entries())) {
      if (!k.startsWith(prefix) || !sess) continue;
      const curFetchId = String(sess.fetchId || "");
      const isStale =
        (staleFetchId && curFetchId === staleFetchId) ||
        (nextFetchId && curFetchId !== nextFetchId);
      if (isStale) {
        activeSessions.delete(k);
        removed += 1;
      }
    }
    return removed;
  }

  async function refreshCatalog(
    accountId = "",
    { allowCliFallback = true, accountOverride = null, forceRegister = false } = {}
  ) {
    const acct = accountOverride || getRawAccount(accountId);
    if (!acct) {
      return getActiveCatalog("");
    }
    const baseUrl = normalizeBaseUrl(acct.baseUrl);
    const url = `${baseUrl}${FREEBUFF_MODEL_CATALOG_PATH}`;
    const sigHeaders = await signer.headers(
      { token: acct.apiKey, accountId: acct.userId, apiHost: baseUrl },
      { method: "GET", url },
      { register: forceRegister || catalogCacheByAccount.has(acct.id) }
    );
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${acct.apiKey}`,
        [FREEBUFF_CATALOG_PROTOCOL_HEADER]: FREEBUFF_CATALOG_PROTOCOL_VERSION,
        [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
        [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
        [FREEBUFF_CLIENT_ENV_HEADER]: buildFreebuffEnvHeader(),
        ...sigHeaders,
      },
    });
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => null);
      if (errBody?.error) {
        signer.forgetRegistration({ token: acct.apiKey, accountId: acct.userId, apiHost: baseUrl });
      }
      if ((resp.status === 401 || resp.status === 403) && allowCliFallback) {
        const cliAcct = getLiveCliAccount();
        if (cliAcct && cliAcct.apiKey && cliAcct.apiKey !== acct.apiKey) {
          const fallbackCat = await refreshCatalog(cliAcct.id, {
            allowCliFallback: false,
            accountOverride: cliAcct,
          });
          if (fallbackCat?.source === "server") {
            catalogCacheByAccount.set(acct.id, fallbackCat);
            invalidateStaleSessions(acct.id, fallbackCat.fetchId);
            savePersistedState();
            return fallbackCat;
          }
        }
      }
      return getActiveCatalog(acct.id);
    }
    const data = await resp.json().catch(() => null);
    const rawRows = Array.isArray(data?.rows) ? data.rows : Array.isArray(data?.models) ? data.models : [];
    const models = rawRows.map(normalizeCatalogRow).filter(Boolean);
    if (models.length === 0) {
      return getActiveCatalog(acct.id);
    }
    const entry = {
      models,
      fetchId: String(data?.fetchId || ""),
      refreshAtMs: data?.refreshAt ? Date.parse(data.refreshAt) || 0 : 0,
      source: "server",
      updatedAtMs: now(),
    };
    catalogCacheByAccount.set(acct.id, entry);
    invalidateStaleSessions(acct.id, entry.fetchId);
    savePersistedState();
    return entry;
  }

  async function ensureSession(
    acct,
    modelKey,
    { forceRefresh = false, takeoverInstanceId = "", retryInstanceId = "" } = {}
  ) {
    const sessKey = `${acct.id}|${modelKey}`;
    const existing = activeSessions.get(sessKey);
    if (existing && !forceRefresh && !takeoverInstanceId && existing.expiresAtMs > now() + 60_000) {
      return existing;
    }
    if (!forceRefresh && !takeoverInstanceId && inFlightSessions.has(sessKey)) {
      return inFlightSessions.get(sessKey);
    }
    const work = (async () => {
      const baseUrl = normalizeBaseUrl(acct.baseUrl);
      const url = `${baseUrl}${FREEBUFF_SESSION_ADMISSION_PATH}`;
      const { handle, fetchId } = getHandleForModel(acct.id, modelKey);
      // Reuse the persisted instanceId when available so restarts do not burn a new Freebuck purchase.
      const reusedInstanceId = !takeoverInstanceId
        ? retryInstanceId || (existing?.instanceId ? existing.instanceId : "")
        : "";
      const instanceId = reusedInstanceId || `${FREEBUFF_CLI_CLAIM_PREFIX}${crypto.randomUUID()}`;
      const attemptId = crypto.randomUUID();
      const headers = {
        Authorization: `Bearer ${acct.apiKey}`,
        [FREEBUFF_TIMEZONE_HEADER]: getLocalTimeZone(),
        [FREEBUFF_CLIENT_ENV_HEADER]: buildFreebuffEnvHeader(),
        [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
        [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
        [FREEBUFF_MULTI_SESSION_HEADER]: "1",
        [FREEBUFF_PURCHASE_CONTINUITY_HEADER]: "1",
        [FREEBUFF_DESKTOP_ATTEMPT_HEADER]: attemptId,
        [FREEBUFF_INSTANCE_HEADER]: instanceId,
        [FREEBUFF_MODEL_HEADER]: handle,
        [FREEBUFF_WALLET_SPEND_LIMIT_HEADER]: "session",
        [FREEBUFF_CATALOG_PROTOCOL_HEADER]: FREEBUFF_CATALOG_PROTOCOL_VERSION,
      };
      if (takeoverInstanceId) {
        headers[FREEBUFF_TAKEOVER_INSTANCE_HEADER] = takeoverInstanceId;
      }
      if (fetchId) headers[FREEBUFF_CATALOG_FETCH_HEADER] = fetchId;
      Object.assign(
        headers,
        await signer.headers(
          { token: acct.apiKey, accountId: acct.userId, apiHost: baseUrl },
          { method: "POST", url, fetchId },
          { register: Boolean(fetchId) }
        )
      );
      const resp = await fetchImpl(url, { method: "POST", headers });
      const text = await resp.text().catch(() => "");
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}

      const isCatalogStale =
        resp.status === 409 &&
        (json?.error === FREEBUFF_CATALOG_STALE_ERROR ||
          json?.code === FREEBUFF_CATALOG_STALE_ERROR ||
          text.includes(FREEBUFF_CATALOG_STALE_ERROR));
      if (isCatalogStale && !forceRefresh) {
        const refreshed = await refreshCatalog(acct.id, { accountOverride: acct, forceRegister: true });
        invalidateStaleSessions(acct.id, refreshed?.fetchId || "", fetchId);
        return ensureSession(acct, modelKey, {
          forceRefresh: true,
          takeoverInstanceId,
          retryInstanceId: instanceId,
        });
      }
      if (
        resp.status === 409 &&
        json?.status === "purchase_in_use" &&
        json?.currentInstanceId &&
        !takeoverInstanceId
      ) {
        return ensureSession(acct, modelKey, {
          forceRefresh: true,
          takeoverInstanceId: String(json.currentInstanceId),
        });
      }
      if (!resp.ok) {
        const err = new Error(json?.message || json?.error || `Freebuff session admission failed (HTTP ${resp.status})`);
        err.statusCode = resp.status;
        err.code = json?.error || json?.status || "";
        err.detail = text;
        throw err;
      }
      const expiresAtMs = json?.expiresAt
        ? Date.parse(json.expiresAt) || now() + 50 * 60_000
        : now() + (Number(json?.remainingMs) || 50 * 60_000);
      const session = {
        instanceId: String(json?.instanceId || instanceId),
        fetchId,
        handle,
        expiresAtMs,
        modelKey: String(modelKey || ""),
      };
      activeSessions.set(sessKey, session);
      if (json?.freebucks && typeof json.freebucks === "object") {
        const normalized = normalizeSessionUsage(json, now());
        usageCacheByAccount.set(acct.id, normalized);
        lastGoodUsageByAccount.set(acct.id, normalized);
      }
      savePersistedState();
      return session;
    })();
    if (!forceRefresh && !takeoverInstanceId) {
      inFlightSessions.set(sessKey, work);
    }
    try {
      return await work;
    } finally {
      if (inFlightSessions.get(sessKey) === work) {
        inFlightSessions.delete(sessKey);
      }
    }
  }

  async function ensureAgentRun(acct, { forceRefresh = false } = {}) {
    const runKey = acct.id;
    const existing = activeRuns.get(runKey);
    if (existing && !forceRefresh && existing.expiresAtMs > now() + 60_000) {
      return existing;
    }
    if (!forceRefresh && inFlightRuns.has(runKey)) {
      return inFlightRuns.get(runKey);
    }
    const work = (async () => {
      const baseUrl = normalizeBaseUrl(acct.baseUrl);
      const url = `${baseUrl}${FREEBUFF_AGENT_RUNS_PATH}`;
      const resp = await fetchImpl(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${acct.apiKey}`,
          "Content-Type": "application/json",
          [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
          [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
          [FREEBUFF_CLIENT_ENV_HEADER]: buildFreebuffEnvHeader(),
        },
        body: JSON.stringify({
          action: "START",
          agentId: "base2-free",
          ancestorRunIds: [],
        }),
      });
      const text = await resp.text().catch(() => "");
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {}
      if (!resp.ok || !json?.runId) {
        const err = new Error(
          json?.message || json?.error || `Freebuff startAgentRun failed (HTTP ${resp.status})`
        );
        err.statusCode = resp.status || 502;
        err.code = json?.error || "FREEBUFF_AGENT_RUN_FAILED";
        err.detail = text;
        throw err;
      }
      const run = {
        runId: String(json.runId),
        expiresAtMs: now() + 45 * 60_000,
      };
      activeRuns.set(runKey, run);
      return run;
    })();
    if (!forceRefresh) {
      inFlightRuns.set(runKey, work);
    }
    try {
      return await work;
    } finally {
      if (inFlightRuns.get(runKey) === work) {
        inFlightRuns.delete(runKey);
      }
    }
  }

  async function fetchChatCompletion(
    openAiBody,
    { accountId = "", modelKey = "", retryOnStale = true, allowCliFallback = true, accountOverride = null, signal = null } = {}
  ) {
    const acct = accountOverride || getRawAccount(accountId);
    if (!acct) {
      const err = new Error("No Freebuff account configured.");
      err.statusCode = 401;
      throw err;
    }
    const baseUrl = normalizeBaseUrl(acct.baseUrl);
    const targetKey = String(modelKey || openAiBody?.model || "").replace(/^freebuff:/i, "").trim();
    const tryCliFallback = async () => {
      if (!allowCliFallback) return null;
      const cliAcct = getLiveCliAccount();
      if (!cliAcct || !cliAcct.apiKey || cliAcct.apiKey === acct.apiKey) return null;
      await refreshCatalog(cliAcct.id, { allowCliFallback: false, accountOverride: cliAcct }).catch(() => {});
      return fetchChatCompletion(openAiBody, {
        accountId: cliAcct.id,
        modelKey: targetKey,
        retryOnStale,
        allowCliFallback: false,
        accountOverride: cliAcct,
        signal,
      });
    };
    let session;
    try {
      session = await ensureSession(acct, targetKey);
    } catch (err) {
      if (err?.statusCode === 401 || err?.statusCode === 403) {
        const fb = await tryCliFallback();
        if (fb) return fb;
      }
      throw err;
    }
    const cleanBody = { ...(openAiBody && typeof openAiBody === "object" ? openAiBody : {}) };
    delete cleanBody.__toolNameMap;
    delete cleanBody.__toolSchemas;
    const suppliedRunId = cleanBody?.codebuff_metadata?.run_id
      ? String(cleanBody.codebuff_metadata.run_id).trim()
      : "";
    let resolvedRunId = suppliedRunId;
    if (!resolvedRunId) {
      try {
        resolvedRunId = (await ensureAgentRun(acct)).runId;
      } catch (err) {
        if (err?.statusCode === 401 || err?.statusCode === 403) {
          const fb = await tryCliFallback();
          if (fb) return fb;
        }
        throw err;
      }
    }
    const payloadObj = {
      ...cleanBody,
      model: session.handle,
      codebuff_metadata: {
        ...(cleanBody?.codebuff_metadata && typeof cleanBody.codebuff_metadata === "object"
          ? cleanBody.codebuff_metadata
          : {}),
        run_id: resolvedRunId,
        client_id: session.instanceId,
        cost_mode: "free",
        freebuff_client_env: buildFreebuffEnvHeader(),
        freebuff_input_profile: "v1;tc=0;ke=0;mc=0;pc=0;pe=0;cps=0",
      },
    };
    const serializedBody = JSON.stringify(payloadObj);
    const url = `${baseUrl}${FREEBUFF_CHAT_COMPLETIONS_PATH}`;
    const headers = {
      Authorization: `Bearer ${acct.apiKey}`,
      "Content-Type": "application/json",
      [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
      [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
      [FREEBUFF_CLIENT_ENV_HEADER]: buildFreebuffEnvHeader(),
      [FREEBUFF_TIMEZONE_HEADER]: getLocalTimeZone(),
      [FREEBUFF_CATALOG_PROTOCOL_HEADER]: FREEBUFF_CATALOG_PROTOCOL_VERSION,
      [FREEBUFF_INSTANCE_HEADER]: session.instanceId,
    };
    if (session.fetchId) headers[FREEBUFF_CATALOG_FETCH_HEADER] = session.fetchId;
    Object.assign(
      headers,
      await signer.headers(
        { token: acct.apiKey, accountId: acct.userId, apiHost: baseUrl },
        { method: "POST", url, body: serializedBody, fetchId: session.fetchId },
        { register: Boolean(session.fetchId) }
      )
    );
    const fetchOpts = {
      method: "POST",
      headers,
      body: serializedBody,
    };
    if (signal) fetchOpts.signal = signal;
    const resp = await fetchImpl(url, fetchOpts);
    if (resp.status === 409 && retryOnStale) {
      const text = await resp.clone().text().catch(() => "");
      if (text.includes(FREEBUFF_CATALOG_STALE_ERROR)) {
        const refreshed = await refreshCatalog(acct.id, {
          accountOverride: acct,
          allowCliFallback,
          forceRegister: true,
        });
        activeSessions.delete(`${acct.id}|${targetKey}`);
        invalidateStaleSessions(acct.id, refreshed?.fetchId || "", session.fetchId);
        return fetchChatCompletion(openAiBody, {
          accountId: acct.id,
          modelKey: targetKey,
          retryOnStale: false,
          allowCliFallback,
          accountOverride,
          signal,
        });
      }
    }
    if (resp.status === 400 && retryOnStale && !suppliedRunId) {
      const text = await resp.clone().text().catch(() => "");
      if (/runId\s+Not\s+Found/i.test(text)) {
        activeRuns.delete(acct.id);
        await ensureAgentRun(acct, { forceRefresh: true });
        return fetchChatCompletion(openAiBody, {
          accountId: acct.id,
          modelKey: targetKey,
          retryOnStale: false,
          signal,
        });
      }
    }
    if ((resp.status === 401 || resp.status === 403) && allowCliFallback) {
      const fb = await tryCliFallback();
      if (fb) return fb;
    }
    return { response: resp, account: acct, session, transport: acct.cliManaged ? "cli" : activeTransport };
  }

  async function startBrowserLogin({ baseUrl = "" } = {}) {
    const origin = normalizeBaseUrl(baseUrl);
    const fingerprintId = `enhanced-${crypto.randomBytes(32).toString("hex")}`;
    const url = `${origin}${FREEBUFF_LOGIN_CODE_PATH}`;
    const resp = await fetchImpl(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
        [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
        [FREEBUFF_CLIENT_ENV_HEADER]: buildFreebuffEnvHeader(),
      },
      body: JSON.stringify({ fingerprintId }),
    });
    const data = await resp.json().catch(() => null);
    if (!resp.ok || !data?.loginUrl || !data?.fingerprintHash || !data?.expiresAt) {
      const err = new Error(
        data?.message || data?.error || `Freebuff login failed (HTTP ${resp.status}).`
      );
      err.statusCode = resp.status || 502;
      throw err;
    }
    activeLogin = {
      baseUrl: origin,
      fingerprintId,
      fingerprintHash: String(data.fingerprintHash),
      expiresAt: String(data.expiresAt),
      loginUrl: String(data.loginUrl),
      status: "pending",
      error: "",
    };
    return {
      status: "pending",
      verificationUriComplete: activeLogin.loginUrl,
      verificationUri: activeLogin.loginUrl,
      authUrl: activeLogin.loginUrl,
      expiresAt: activeLogin.expiresAt,
    };
  }

  async function pollBrowserLogin() {
    if (!activeLogin) return { status: "idle" };
    if (activeLogin.status === "success") {
      return { status: "success", state: listAccounts() };
    }
    const rawExp = activeLogin.expiresAt;
    const expNum = Number(rawExp);
    const expMs = Number.isFinite(expNum) && expNum > 0 ? expNum : Date.parse(rawExp);
    if (Number.isFinite(expMs) && expMs > 0 && now() > expMs) {
      activeLogin.status = "expired";
      activeLogin.error = "Freebuff sign-in timed out.";
      return { status: "expired", error: activeLogin.error };
    }
    const qs = new URLSearchParams({
      fingerprintId: activeLogin.fingerprintId,
      fingerprintHash: activeLogin.fingerprintHash,
      expiresAt: activeLogin.expiresAt,
    });
    const url = `${activeLogin.baseUrl}${FREEBUFF_LOGIN_STATUS_PATH}?${qs.toString()}`;
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        [FREEBUFF_CLIENT_HEADER]: FREEBUFF_CATALOG_CLIENT_CLI,
        [FREEBUFF_CLIENT_VERSION_HEADER]: FREEBUFF_CLI_VERSION,
        [FREEBUFF_CLIENT_ENV_HEADER]: buildFreebuffEnvHeader(),
      },
    });
    // Codebuff's /api/auth/cli/status returns HTTP 401 while waiting for the user to approve.
    if (resp.status === 401) {
      return {
        status: "pending",
        verificationUriComplete: activeLogin.loginUrl,
        expiresAt: activeLogin.expiresAt,
      };
    }
    if (resp.status === 410) {
      activeLogin.status = "expired";
      activeLogin.error = `Freebuff sign-in expired (HTTP ${resp.status}).`;
      return { status: "expired", error: activeLogin.error };
    }
    const data = await resp.json().catch(() => null);
    const user = data?.user && typeof data.user === "object" ? data.user : null;
    if (user?.authToken) {
      const syncedAccount = {
        apiKey: String(user.authToken),
        email: String(user.email || ""),
        name: String(user.name || ""),
        userId: String(user.id || ""),
        label: String(user.name || user.email || "Freebuff"),
        baseUrl: activeLogin.baseUrl,
        authMode: "oauth",
        setActive: true,
      };
      addAccount(syncedAccount);
      // Mirror the fresh OAuth session into the official CLI credentials store so
      // Antigravity and `freebuff` share one login instead of requiring two sign-ins.
      syncAccountToCliCredentials(syncedAccount, {
        fingerprintId: activeLogin.fingerprintId,
        fingerprintHash: activeLogin.fingerprintHash,
      });
      await Promise.allSettled([refreshCatalog(), fetchAllUsage({ force: true })]);
      activeLogin.status = "success";
      return {
        status: "success",
        user: {
          id: String(user.id || ""),
          email: String(user.email || ""),
          name: String(user.name || ""),
        },
        state: listAccounts(),
      };
    }
    return {
      status: "pending",
      verificationUriComplete: activeLogin.loginUrl,
      expiresAt: activeLogin.expiresAt,
    };
  }

  function cancelBrowserLogin() {
    activeLogin = null;
    return { status: "cancelled" };
  }

  return {
    listAccounts,
    getRawAccount,
    getReadyAccount,
    getLiveCliAccount,
    getCliStatus,
    getTransport,
    setTransport,
    findMatchingModel,
    addAccount,
    importFromCliCredentials,
    syncAccountToCliCredentials,
    syncOAuthCredentials,
    setActiveAccount,
    setAccountInPool,
    removeAccount,
    setCooldown,
    getActiveCatalog,
    getHandleForModel,
    getModelPrice,
    isModelAffordable,
    refreshCatalog,
    getCachedUsage,
    fetchUsage,
    fetchAllUsage,
    ensureSession,
    ensureAgentRun,
    fetchChatCompletion,
    startBrowserLogin,
    pollBrowserLogin,
    cancelBrowserLogin,
    signer,
    storePath: resolvedStorePath,
    deviceKeyPath: resolvedDeviceKeyPath,
    statePath: resolvedStatePath,
  };
}

module.exports = {
  FREEBUFF_DEFAULT_BASE_URL,
  FREEBUFF_MODEL_CATALOG_PATH,
  FREEBUFF_DEVICE_KEYS_PATH,
  FREEBUFF_SESSION_ADMISSION_PATH,
  FREEBUFF_SESSION_PATH,
  FREEBUFF_AGENT_RUNS_PATH,
  FREEBUFF_CHAT_COMPLETIONS_PATH,
  FREEBUFF_LOGIN_CODE_PATH,
  FREEBUFF_LOGIN_STATUS_PATH,
  FREEBUFF_FALLBACK_CATALOG,
  FREEBUFF_CLIENT_HEADER,
  FREEBUFF_CLIENT_VERSION_HEADER,
  FREEBUFF_CLIENT_ENV_HEADER,
  FREEBUFF_TIMEZONE_HEADER,
  FREEBUFF_CATALOG_PROTOCOL_HEADER,
  FREEBUFF_CATALOG_PROTOCOL_VERSION,
  FREEBUFF_CATALOG_FETCH_HEADER,
  FREEBUFF_DEVICE_KEY_HEADER,
  FREEBUFF_DEVICE_TIMESTAMP_HEADER,
  FREEBUFF_DEVICE_SIGNATURE_HEADER,
  FREEBUFF_INSTANCE_HEADER,
  FREEBUFF_TAKEOVER_INSTANCE_HEADER,
  FREEBUFF_HEARTBEAT_HEADER,
  FREEBUFF_INCLUDE_UNUSED_RATE_LIMITS_HEADER,
  FREEBUFF_MODEL_HEADER,
  FREEBUFF_MULTI_SESSION_HEADER,
  FREEBUFF_PURCHASE_CONTINUITY_HEADER,
  FREEBUFF_WALLET_SPEND_LIMIT_HEADER,
  FREEBUFF_DESKTOP_ATTEMPT_HEADER,
  FREEBUFF_CLI_CLAIM_PREFIX,
  FREEBUFF_CATALOG_CLIENT_CLI,
  FREEBUFF_CLI_VERSION,
  FREEBUFF_CATALOG_STALE_ERROR,
  FREEBUFF_TRANSPORT_MODES,
  FREEBUFF_CLI_HEADLESS_REASON,
  freebuffDeviceSignaturePayload,
  bodySha256Hex,
  normalizeFreebuffEnabledModels,
  normalizeFreebuffTransport,
  getDefaultFreebuffCliCredentialsPath,
  readFreebuffCliCredentials,
  writeFreebuffCliCredentials,
  clearFreebuffCliCredentials,
  detectFreebuffCli,
  FreebuffDeviceSigner,
  createFreebuffProviderManager,
};
