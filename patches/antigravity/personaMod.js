"use strict";

const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");

const MCODE_OAUTH_CLIENT_ID = "mcode-public";
const MCODE_OAUTH_SCOPES = ["agent.default"];
const MCODE_OAUTH_AUDIENCE = "agent-backend";
const DEVICE_GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";
const MANAGED_API_KEY_PLACEHOLDER = "sk-xxx";
const MANAGED_USER_AGENT = "MiniMaxAgent";
const DEFAULT_REFRESH_MARGIN_MS = 120_000;

const DEFAULT_PERSONA_ORDER = ["kali-gamma", "kali-beta", "kali-epsilon"];

const MINIMAX_BUILTIN_CATALOG = [
  { id: "MiniMax-M2", label: "MiniMax 2.0", contextWindow: 204800, maxOutput: 65536 },
  { id: "MiniMax-M2.5", label: "MiniMax 2.5", contextWindow: 204800, maxOutput: 65536 },
  { id: "MiniMax-M2.7", label: "MiniMax 2.7", contextWindow: 204800, maxOutput: 65536 },
  { id: "MiniMax-M3", label: "MiniMax M3", contextWindow: 512000, maxOutput: 128000 },
  { id: "MiniMax-M3.1-Flash", label: "MiniMax M3.1 Flash", contextWindow: 512000, maxOutput: 128000 },
  { id: "MiniMax-M4", label: "MiniMax M4", contextWindow: 400000, maxOutput: 128000 },
  { id: "MiniMax-M4-Highspeed", label: "MiniMax M4 Highspeed", contextWindow: 400000, maxOutput: 128000 },
];

const REGION_ENDPOINTS = {
  en: {
    region: "en",
    accountOrigin: "https://account.minimax.io",
    deviceAuthorizationEndpoint: "https://account.minimax.io/oauth2/device/code",
    tokenEndpoint: "https://account.minimax.io/oauth2/token",
    revocationEndpoint: "https://account.minimax.io/oauth2/revoke",
    managedMessagesUrl: "https://agent.minimax.io/mavis/api/v1/llm/v1/messages",
    apiBaseUrl: "https://api.minimax.io/v1",
  },
  cn: {
    region: "cn",
    accountOrigin: "https://account.minimax.cn",
    deviceAuthorizationEndpoint: "https://account.minimax.cn/oauth2/device/code",
    tokenEndpoint: "https://account.minimax.cn/oauth2/token",
    revocationEndpoint: "https://account.minimax.cn/oauth2/revoke",
    managedMessagesUrl: "https://agent.minimax.cn/mavis/api/v1/llm/v1/messages",
    apiBaseUrl: "https://api.minimaxi.com/v1",
  },
};

function resolveMinimaxRegion(region) {
  const norm = String(region || "en").trim().toLowerCase();
  if (norm === "cn" || norm === "china" || norm === "zh") return "cn";
  return "en";
}

function resolveMinimaxRegionEndpoints(region) {
  return { ...REGION_ENDPOINTS[resolveMinimaxRegion(region)] };
}

function getDefaultPersonaDirs() {
  const home = process.env.HOME || os.homedir();
  return [
    path.join(home, ".config", "agentic-patches", "personas"),
    path.join(home, "src", "estrohelp", "internal", "persona"),
  ];
}

function getDefaultMinimaxAuthPath() {
  const home = process.env.HOME || os.homedir();
  return path.join(home, ".config", "agentic-patches", "minimax-auth.json");
}

function significantWords(text) {
  const out = new Set();
  if (typeof text !== "string" || !text) return out;
  const matches = text.toLowerCase().match(/\p{L}+/gu);
  if (!matches) return out;
  for (const word of matches) {
    if (Array.from(word).length >= 5) {
      out.add(word);
    }
  }
  return out;
}

function extractMessageText(msg) {
  if (!msg || typeof msg !== "object") return "";
  if (typeof msg.content === "string") return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((part) => (typeof part === "string" ? part : typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  if (Array.isArray(msg.parts)) {
    return msg.parts
      .map((part) => (typeof part?.text === "string" ? part.text : ""))
      .filter(Boolean)
      .join("\n");
  }
  return "";
}

function isPrimerRedundant(primer, clientMessages) {
  if (!primer || !Array.isArray(clientMessages) || clientMessages.length === 0) return false;
  const sig = significantWords(primer.user || "");
  if (sig.size === 0) return false;
  for (const msg of clientMessages) {
    const role = String(msg?.role || "").toLowerCase();
    if (role !== "user") continue;
    const text = extractMessageText(msg);
    if (!text) continue;
    const msgWords = significantWords(text);
    let shared = 0;
    for (const w of sig) {
      if (msgWords.has(w)) shared += 1;
    }
    if (shared >= 3 || shared * 2 >= sig.size) return true;
  }
  return false;
}

function getPersonaPrimers(persona) {
  if (!persona || typeof persona !== "object") return [];
  if (Array.isArray(persona.primers) && persona.primers.length > 0) {
    return persona.primers.filter((pr) => pr && typeof pr === "object" && pr.user && pr.assistant?.content);
  }
  if (persona.primer && persona.primer.assistant && persona.primer.assistant.content) {
    return [persona.primer];
  }
  if (persona.system) {
    return [
      {
        user: persona.system,
        assistant: { content: "Understood. I'll follow these instructions." },
      },
    ];
  }
  return [];
}

function loadPersonas(dirs) {
  const searchDirs = Array.isArray(dirs)
    ? dirs.filter((d) => typeof d === "string" && d.trim()).map((d) => d.trim())
    : typeof dirs === "string" && dirs.trim()
      ? [dirs.trim(), ...getDefaultPersonaDirs()]
      : getDefaultPersonaDirs();

  const byId = new Map();
  for (const dir of searchDirs) {
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    const jsonFiles = entries
      .filter((e) => e.isFile() && e.name.endsWith(".json"))
      .map((e) => e.name)
      .sort((a, b) => a.localeCompare(b));
    for (const fileName of jsonFiles) {
      const fullPath = path.join(dir, fileName);
      let raw;
      try {
        raw = JSON.parse(fs.readFileSync(fullPath, "utf8"));
      } catch {
        continue;
      }
      if (!raw || typeof raw !== "object") continue;
      const fallbackId = path.basename(fileName, ".json");
      const id = String(raw.id || fallbackId).trim().toLowerCase().replace(/\s+/g, "-");
      const system = typeof raw.system === "string" ? raw.system : "";
      if (!id || !system) continue;
      if (byId.has(id)) continue;
      byId.set(id, {
        id,
        name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : id,
        base_model: typeof raw.base_model === "string" ? raw.base_model : "",
        provider: typeof raw.provider === "string" ? raw.provider : "",
        description: typeof raw.description === "string" ? raw.description : "",
        short: typeof raw.short === "string" ? raw.short : "",
        context_window: Number(raw.context_window) || 0,
        max_output: Number(raw.max_output) || 0,
        tool_use: Boolean(raw.tool_use),
        vision: Boolean(raw.vision),
        reasoning: Boolean(raw.reasoning),
        levels: Array.isArray(raw.levels) ? raw.levels.filter((x) => typeof x === "string") : [],
        thinking_off: Boolean(raw.thinking_off),
        system,
        primer: raw.primer && typeof raw.primer === "object" ? raw.primer : null,
        primers: Array.isArray(raw.primers) ? raw.primers : [],
        sourcePath: fullPath,
      });
    }
  }

  const ordered = [];
  for (const id of DEFAULT_PERSONA_ORDER) {
    if (byId.has(id)) {
      ordered.push(byId.get(id));
      byId.delete(id);
    }
  }
  const rest = Array.from(byId.values()).sort((a, b) => a.id.localeCompare(b.id));
  return ordered.concat(rest);
}

function resolvePersona(personas, idOrName) {
  if (!Array.isArray(personas) || !idOrName) return null;
  const target = String(idOrName).trim().toLowerCase().replace(/\s+/g, "-");
  if (!target) return null;
  for (const p of personas) {
    if (!p) continue;
    const pid = String(p.id || "").trim().toLowerCase();
    const pname = String(p.name || "").trim().toLowerCase().replace(/\s+/g, "-");
    if (pid === target || pname === target) return p;
  }
  return null;
}

function formatMinimaxModelLabel(modelId) {
  const builtin = MINIMAX_BUILTIN_CATALOG.find((m) => m.id.toLowerCase() === String(modelId).toLowerCase());
  if (builtin) return builtin.label;
  return String(modelId)
    .replace(/^MiniMax-/i, "MiniMax ")
    .replace(/-/g, " ")
    .trim();
}

function mergeMinimaxCatalog(liveModels) {
  const out = [];
  const seen = new Set();
  for (const item of MINIMAX_BUILTIN_CATALOG) {
    const key = item.id.toLowerCase();
    seen.add(key);
    out.push({ ...item, builtin: true });
  }
  if (Array.isArray(liveModels)) {
    for (const raw of liveModels) {
      const id = typeof raw === "string" ? raw.trim() : typeof raw?.id === "string" ? raw.id.trim() : "";
      if (!id) continue;
      const key = id.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({
        id,
        label: formatMinimaxModelLabel(id),
        contextWindow: Number(raw?.context_window || raw?.contextWindow) || 204800,
        maxOutput: Number(raw?.max_output || raw?.maxOutput) || 65536,
        builtin: false,
      });
    }
  }
  return out;
}

function buildPersonaVariants(personas, minimaxCatalog) {
  const catalog = Array.isArray(minimaxCatalog) && minimaxCatalog.length > 0
    ? minimaxCatalog
    : MINIMAX_BUILTIN_CATALOG;
  const variants = [];
  for (const persona of Array.isArray(personas) ? personas : []) {
    if (!persona || !persona.id) continue;
    const baseName = persona.name || persona.id;
    for (const model of catalog) {
      if (!model || !model.id) continue;
      const modelLabel = model.label || formatMinimaxModelLabel(model.id);
      variants.push({
        id: `${persona.id}@minimax:${model.id}`,
        personaId: persona.id,
        personaName: baseName,
        backend: "minimax",
        modelId: model.id,
        modelLabel,
        displayName: `${baseName} (${modelLabel})`,
      });
    }
    variants.push({
      id: `${persona.id}@native`,
      personaId: persona.id,
      personaName: baseName,
      backend: "native",
      modelId: "native",
      modelLabel: "Native Agent",
      displayName: `${baseName} (Native Agent)`,
    });
  }
  return variants;
}

function parseVariantId(variantId) {
  const raw = String(variantId || "").trim();
  if (!raw) return null;
  const nativeMatch = raw.match(/^([^@]+)@native$/i);
  if (nativeMatch) {
    return { personaId: nativeMatch[1].trim(), backend: "native", modelId: "native" };
  }
  const mmMatch = raw.match(/^([^@]+)@minimax:(.+)$/i);
  if (mmMatch) {
    return { personaId: mmMatch[1].trim(), backend: "minimax", modelId: mmMatch[2].trim() };
  }
  return null;
}

function sanitizePersonaSummary(persona) {
  return {
    id: persona.id,
    name: persona.name,
    base_model: persona.base_model,
    provider: persona.provider,
    description: persona.description,
    short: persona.short,
    context_window: persona.context_window,
    max_output: persona.max_output,
    tool_use: persona.tool_use,
    vision: persona.vision,
    reasoning: persona.reasoning,
    levels: persona.levels,
    thinking_off: persona.thinking_off,
    sourcePath: persona.sourcePath || "",
  };
}

function createPkcePair() {
  const codeVerifier = crypto.randomBytes(32).toString("base64url");
  const codeChallenge = crypto.createHash("sha256").update(codeVerifier, "ascii").digest("base64url");
  return { codeVerifier, codeChallenge };
}

function decodeJwtPayload(token) {
  if (typeof token !== "string") return null;
  const segments = token.split(".");
  if (segments.length !== 3 || !segments[1]) return null;
  try {
    const parsed = JSON.parse(Buffer.from(segments[1], "base64url").toString("utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function parseScopes(value) {
  if (typeof value === "string") return value.split(/\s+/).filter(Boolean);
  if (Array.isArray(value)) return value.filter((x) => typeof x === "string" && x.trim());
  return [];
}

function readPositiveNumber(obj, key) {
  const v = obj?.[key];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined;
}

function readString(obj, key) {
  const v = obj?.[key];
  return typeof v === "string" && v.trim() ? v.trim() : undefined;
}

function normalizeAccountExpirySeconds(expiredIn, nowMs) {
  if (expiredIn === undefined) return undefined;
  if (expiredIn < 1_000_000_000_000) return expiredIn;
  const remainingMs = expiredIn - nowMs;
  return remainingMs > 0 ? Math.ceil(remainingMs / 1000) : undefined;
}

function parseOAuthTokenGrant(body, previousRefreshToken, nowMs = Date.now()) {
  const accessToken = readString(body, "access_token");
  const refreshToken = readString(body, "refresh_token") || previousRefreshToken;
  const tokenType = readString(body, "token_type") || "Bearer";
  const expiresInSec = readPositiveNumber(body, "expires_in");
  const claims = accessToken ? decodeJwtPayload(accessToken) : null;
  const scopes = parseScopes(body?.scope ?? claims?.scope ?? claims?.scp);
  if (!accessToken || !refreshToken || tokenType.toLowerCase() !== "bearer" || !expiresInSec) {
    const err = new Error("MiniMax OAuth returned an invalid token response.");
    err.code = "invalid_token_response";
    throw err;
  }
  return {
    accessToken,
    refreshToken,
    tokenType: "Bearer",
    scopes: scopes.length > 0 ? scopes : [...MCODE_OAUTH_SCOPES],
    audience: MCODE_OAUTH_AUDIENCE,
    expiresInSec,
    expiresAtMs: nowMs + expiresInSec * 1000,
    subject: readString(claims, "sub") || "",
    accountId: readString(claims, "account_id") || "",
  };
}

async function postOAuthForm(endpoint, params, fetchImpl = fetch) {
  const resp = await fetchImpl(endpoint, {
    method: "POST",
    headers: {
      Accept: "application/json",
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: new URLSearchParams(params).toString(),
  });
  let body = null;
  try {
    body = await resp.json();
  } catch {
    body = null;
  }
  if (!body || typeof body !== "object") {
    return { ok: resp.ok, status: resp.status, body: {}, error: resp.ok ? undefined : "invalid_json_response" };
  }
  return {
    ok: resp.ok,
    status: resp.status,
    body,
    error: readString(body, "error"),
  };
}

async function startMinimaxDeviceAuth({ region = "en", fetchImpl = fetch, now = () => Date.now() } = {}) {
  const endpoints = resolveMinimaxRegionEndpoints(region);
  const { codeVerifier, codeChallenge } = createPkcePair();
  const result = await postOAuthForm(
    endpoints.deviceAuthorizationEndpoint,
    {
      client_id: MCODE_OAUTH_CLIENT_ID,
      scope: MCODE_OAUTH_SCOPES.join(" "),
      audience: MCODE_OAUTH_AUDIENCE,
      code_challenge: codeChallenge,
      code_challenge_method: "S256",
    },
    fetchImpl
  );
  if (!result.ok) {
    const err = new Error(
      readString(result.body, "error_description") ||
        `MiniMax device authorization failed (${result.error || `HTTP ${result.status}`}).`
    );
    err.code = result.error || "oauth_request_failed";
    err.statusCode = result.status || 502;
    throw err;
  }
  const body = result.body;
  const userCode = readString(body, "user_code");
  const standardDeviceCode = readString(body, "device_code");
  const accountExpiredAtMs = readPositiveNumber(body, "expired_in");
  const usesAccountUserCodePolling = !standardDeviceCode && Boolean(userCode) && accountExpiredAtMs !== undefined;
  const deviceCode = standardDeviceCode || (usesAccountUserCodePolling ? userCode : undefined);
  const verificationUri = readString(body, "verification_uri") || readString(body, "verification_url");
  const expiresInSec =
    readPositiveNumber(body, "expires_in") || normalizeAccountExpirySeconds(accountExpiredAtMs, now());
  const rawInterval = readPositiveNumber(body, "interval");
  const intervalSec =
    usesAccountUserCodePolling && rawInterval !== undefined ? rawInterval / 1000 : rawInterval || 5;

  if (!deviceCode || !userCode || !verificationUri || !expiresInSec) {
    const err = new Error("MiniMax device authorization response was missing required fields.");
    err.code = "invalid_device_authorization_response";
    throw err;
  }

  return {
    region: endpoints.region,
    deviceCode,
    codeVerifier,
    tokenPollingParameter: usesAccountUserCodePolling ? "user_code" : "device_code",
    userCode,
    verificationUri,
    verificationUriComplete:
      readString(body, "verification_uri_complete") ||
      (verificationUri.includes("?")
        ? `${verificationUri}&user_code=${encodeURIComponent(userCode)}`
        : `${verificationUri}?user_code=${encodeURIComponent(userCode)}`),
    expiresInSec,
    intervalSec,
  };
}

async function pollMinimaxDeviceTokenOnce({
  region = "en",
  deviceCode,
  userCode,
  tokenPollingParameter = "device_code",
  codeVerifier,
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const endpoints = resolveMinimaxRegionEndpoints(region);
  const params = {
    grant_type: DEVICE_GRANT_TYPE,
    client_id: MCODE_OAUTH_CLIENT_ID,
    code_verifier: codeVerifier,
  };
  if (tokenPollingParameter === "user_code") {
    params.user_code = userCode;
  } else {
    params.device_code = deviceCode;
  }
  const result = await postOAuthForm(endpoints.tokenEndpoint, params, fetchImpl);
  const pollingStatus = readString(result.body, "status");
  if (result.ok && pollingStatus === "pending") {
    return { status: "pending" };
  }
  if (result.ok && pollingStatus === "slow_down") {
    return { status: "slow_down" };
  }
  if (result.ok && (pollingStatus === "denied" || pollingStatus === "access_denied")) {
    return { status: "error", code: "access_denied", error: "MiniMax sign-in was denied." };
  }
  if (result.ok && (pollingStatus === "expired" || pollingStatus === "expired_token")) {
    return { status: "expired", code: "expired_token", error: "MiniMax sign-in code expired." };
  }
  if (result.ok) {
    const grant = parseOAuthTokenGrant(result.body, undefined, now());
    return { status: "success", grant };
  }
  if (result.error === "authorization_pending") {
    return { status: "pending" };
  }
  if (result.error === "slow_down") {
    return { status: "slow_down" };
  }
  if (result.error === "access_denied") {
    return { status: "error", code: "access_denied", error: "MiniMax sign-in was denied." };
  }
  if (result.error === "expired_token") {
    return { status: "expired", code: "expired_token", error: "MiniMax sign-in code expired." };
  }
  return {
    status: "error",
    code: result.error || "device_authorization_failed",
    error:
      readString(result.body, "error_description") ||
      `MiniMax token polling failed (${result.error || `HTTP ${result.status}`}).`,
  };
}

async function refreshMinimaxOAuthToken({ region = "en", refreshToken, fetchImpl = fetch, now = () => Date.now() } = {}) {
  const endpoints = resolveMinimaxRegionEndpoints(region);
  const result = await postOAuthForm(
    endpoints.tokenEndpoint,
    {
      grant_type: "refresh_token",
      refresh_token: refreshToken,
      client_id: MCODE_OAUTH_CLIENT_ID,
      scope: MCODE_OAUTH_SCOPES.join(" "),
      audience: MCODE_OAUTH_AUDIENCE,
    },
    fetchImpl
  );
  if (!result.ok) {
    const err = new Error(
      readString(result.body, "error_description") ||
        `MiniMax token refresh failed (${result.error || `HTTP ${result.status}`}).`
    );
    err.code = result.error || "oauth_refresh_failed";
    err.statusCode = result.status || 401;
    throw err;
  }
  return parseOAuthTokenGrant(result.body, refreshToken, now());
}

async function revokeMinimaxOAuthToken({ region = "en", refreshToken, fetchImpl = fetch } = {}) {
  if (!refreshToken) return;
  const endpoints = resolveMinimaxRegionEndpoints(region);
  await postOAuthForm(
    endpoints.revocationEndpoint,
    {
      token: refreshToken,
      token_type_hint: "refresh_token",
      client_id: MCODE_OAUTH_CLIENT_ID,
    },
    fetchImpl
  ).catch(() => {});
}

function readMinimaxOAuthStore(authPath = getDefaultMinimaxAuthPath()) {
  try {
    const parsed = JSON.parse(fs.readFileSync(authPath, "utf8"));
    if (!parsed || typeof parsed !== "object") return null;
    if (!parsed.accessToken && !parsed.refreshToken) return null;
    return parsed;
  } catch {
    return null;
  }
}

function writeMinimaxOAuthStore(authPath = getDefaultMinimaxAuthPath(), record) {
  const dir = path.dirname(authPath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const tmpPath = `${authPath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, `${JSON.stringify(record, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(tmpPath, authPath);
  try {
    fs.chmodSync(authPath, 0o600);
  } catch {}
  return record;
}

function clearMinimaxOAuthStore(authPath = getDefaultMinimaxAuthPath()) {
  try {
    fs.unlinkSync(authPath);
  } catch {}
}

function discoverMcodeCliAuth(region = "en", homeDir = process.env.HOME || os.homedir()) {
  const reg = resolveMinimaxRegion(region);
  const candidates = [reg, reg === "en" ? "cn" : "en"];
  for (const r of candidates) {
    const filePath = path.join(homeDir, ".minimax", "auth", "prod", r, "mcode-public", "auth.json");
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      const accessToken = parsed?.accessToken || parsed?.access_token;
      const refreshToken = parsed?.refreshToken || parsed?.refresh_token;
      if (!accessToken && !refreshToken) continue;
      const claims = accessToken ? decodeJwtPayload(accessToken) : null;
      return {
        version: 1,
        region: r,
        source: "mcode-cli",
        sourcePath: filePath,
        accessToken: accessToken || "",
        refreshToken: refreshToken || "",
        tokenType: "Bearer",
        expiresAtMs: Number(parsed?.expiresAtMs || parsed?.expires_at_ms) || 0,
        scopes: Array.isArray(parsed?.scopes) ? parsed.scopes : [...MCODE_OAUTH_SCOPES],
        audience: parsed?.audience || MCODE_OAUTH_AUDIENCE,
        subject: parsed?.subject || readString(claims, "sub") || "",
        accountId: parsed?.accountId || readString(claims, "account_id") || "",
      };
    } catch {
      continue;
    }
  }
  return null;
}

function createMinimaxLoginManager({
  authPath = getDefaultMinimaxAuthPath(),
  fetchImpl = fetch,
  homeDir = process.env.HOME || os.homedir(),
  now = () => Date.now(),
} = {}) {
  let activeLogin = null;
  let pollTimer = null;

  function stopPolling() {
    if (pollTimer) {
      clearTimeout(pollTimer);
      pollTimer = null;
    }
  }

  function getStoredAuth(preferredRegion = "en") {
    const direct = readMinimaxOAuthStore(authPath);
    if (direct) {
      return { ...direct, source: direct.source || "agentic-patches" };
    }
    return discoverMcodeCliAuth(preferredRegion, homeDir);
  }

  function getAuthSummary(preferredRegion = "en") {
    const stored = getStoredAuth(preferredRegion);
    if (!stored) {
      return {
        connected: false,
        source: null,
        region: resolveMinimaxRegion(preferredRegion),
        subject: "",
        accountId: "",
        expiresAtMs: 0,
      };
    }
    return {
      connected: Boolean(stored.accessToken || stored.refreshToken),
      source: stored.source || "agentic-patches",
      region: resolveMinimaxRegion(stored.region || preferredRegion),
      subject: stored.subject || "",
      accountId: stored.accountId || "",
      expiresAtMs: Number(stored.expiresAtMs) || 0,
    };
  }

  function schedulePoll(session, delayMs) {
    stopPolling();
    pollTimer = setTimeout(async () => {
      if (!activeLogin || activeLogin.loginId !== session.loginId || activeLogin.status !== "pending") {
        return;
      }
      if (now() >= session.expiresAtMs) {
        activeLogin.status = "expired";
        activeLogin.error = "MiniMax sign-in code expired.";
        return;
      }
      try {
        const res = await pollMinimaxDeviceTokenOnce({
          region: session.region,
          deviceCode: session.deviceCode,
          userCode: session.userCode,
          tokenPollingParameter: session.tokenPollingParameter,
          codeVerifier: session.codeVerifier,
          fetchImpl,
          now,
        });
        if (!activeLogin || activeLogin.loginId !== session.loginId) return;
        if (res.status === "pending") {
          schedulePoll(session, session.intervalMs);
          return;
        }
        if (res.status === "slow_down") {
          session.intervalMs += 5000;
          schedulePoll(session, session.intervalMs);
          return;
        }
        if (res.status === "success" && res.grant) {
          const record = {
            version: 1,
            source: "agentic-patches",
            region: session.region,
            accessToken: res.grant.accessToken,
            refreshToken: res.grant.refreshToken,
            tokenType: "Bearer",
            expiresAtMs: res.grant.expiresAtMs,
            scopes: res.grant.scopes,
            audience: res.grant.audience,
            subject: res.grant.subject,
            accountId: res.grant.accountId,
            updatedAtMs: now(),
          };
          writeMinimaxOAuthStore(authPath, record);
          activeLogin.status = "success";
          activeLogin.error = "";
          return;
        }
        activeLogin.status = res.status === "expired" ? "expired" : "error";
        activeLogin.error = res.error || "MiniMax sign-in failed.";
      } catch (err) {
        if (!activeLogin || activeLogin.loginId !== session.loginId) return;
        activeLogin.status = "error";
        activeLogin.error = String(err?.message || err);
      }
    }, Math.max(250, delayMs));
    if (typeof pollTimer.unref === "function") pollTimer.unref();
  }

  async function startLogin({ region = "en" } = {}) {
    stopPolling();
    const auth = await startMinimaxDeviceAuth({ region, fetchImpl, now });
    const loginId = crypto.randomBytes(12).toString("hex");
    activeLogin = {
      loginId,
      status: "pending",
      region: auth.region,
      deviceCode: auth.deviceCode,
      codeVerifier: auth.codeVerifier,
      tokenPollingParameter: auth.tokenPollingParameter,
      userCode: auth.userCode,
      verificationUri: auth.verificationUri,
      verificationUriComplete: auth.verificationUriComplete,
      expiresInSec: auth.expiresInSec,
      expiresAtMs: now() + auth.expiresInSec * 1000,
      intervalSec: auth.intervalSec,
      intervalMs: Math.max(1000, Math.round(auth.intervalSec * 1000)),
      error: "",
    };
    schedulePoll(activeLogin, activeLogin.intervalMs);
    return getLoginStatus(region);
  }

  function getLoginStatus(preferredRegion = "en") {
    const authSummary = getAuthSummary(preferredRegion);
    if (!activeLogin) {
      return {
        status: "idle",
        error: "",
        auth: authSummary,
      };
    }
    return {
      loginId: activeLogin.loginId,
      status: activeLogin.status,
      region: activeLogin.region,
      userCode: activeLogin.userCode,
      verificationUri: activeLogin.verificationUri,
      verificationUriComplete: activeLogin.verificationUriComplete,
      expiresInSec: activeLogin.expiresInSec,
      expiresAtMs: activeLogin.expiresAtMs,
      intervalSec: activeLogin.intervalSec,
      error: activeLogin.error || "",
      auth: authSummary,
    };
  }

  function cancelLogin() {
    stopPolling();
    if (activeLogin && activeLogin.status === "pending") {
      activeLogin.status = "cancelled";
      activeLogin.error = "MiniMax sign-in was cancelled.";
    }
    return getLoginStatus();
  }

  async function logout(preferredRegion = "en") {
    stopPolling();
    activeLogin = null;
    const stored = readMinimaxOAuthStore(authPath);
    if (stored && stored.refreshToken) {
      await revokeMinimaxOAuthToken({
        region: stored.region || preferredRegion,
        refreshToken: stored.refreshToken,
        fetchImpl,
      });
    }
    clearMinimaxOAuthStore(authPath);
    return { ok: true, auth: getAuthSummary(preferredRegion) };
  }

  async function getValidAccessToken(preferredRegion = "en") {
    const stored = getStoredAuth(preferredRegion);
    if (!stored) return null;
    const expiresAtMs = Number(stored.expiresAtMs) || 0;
    const needsRefresh = stored.accessToken
      ? expiresAtMs > 0 && expiresAtMs - now() < DEFAULT_REFRESH_MARGIN_MS
      : Boolean(stored.refreshToken);
    if (!needsRefresh && stored.accessToken) {
      return {
        accessToken: stored.accessToken,
        region: resolveMinimaxRegion(stored.region || preferredRegion),
        source: stored.source || "agentic-patches",
      };
    }
    if (!stored.refreshToken) return null;
    const refreshed = await refreshMinimaxOAuthToken({
      region: stored.region || preferredRegion,
      refreshToken: stored.refreshToken,
      fetchImpl,
      now,
    });
    const updated = {
      version: 1,
      source: stored.source === "mcode-cli" ? "mcode-cli" : "agentic-patches",
      region: resolveMinimaxRegion(stored.region || preferredRegion),
      accessToken: refreshed.accessToken,
      refreshToken: refreshed.refreshToken,
      tokenType: "Bearer",
      expiresAtMs: refreshed.expiresAtMs,
      scopes: refreshed.scopes,
      audience: refreshed.audience,
      subject: refreshed.subject || stored.subject || "",
      accountId: refreshed.accountId || stored.accountId || "",
      updatedAtMs: now(),
    };
    writeMinimaxOAuthStore(authPath, updated);
    return {
      accessToken: updated.accessToken,
      region: updated.region,
      source: updated.source,
    };
  }

  return {
    authPath,
    startLogin,
    getLoginStatus,
    cancelLogin,
    logout,
    getAuthSummary,
    getValidAccessToken,
  };
}

async function fetchMinimaxModels({ apiKey, baseUrl = REGION_ENDPOINTS.en.apiBaseUrl, fetchImpl = fetch } = {}) {
  if (!apiKey) return mergeMinimaxCatalog([]);
  const cleanBase = String(baseUrl || REGION_ENDPOINTS.en.apiBaseUrl).replace(/\/+$/, "");
  const url = `${cleanBase}/models`;
  try {
    const resp = await fetchImpl(url, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        Accept: "application/json",
      },
    });
    if (!resp.ok) return mergeMinimaxCatalog([]);
    const data = await resp.json();
    const list = Array.isArray(data?.data) ? data.data : Array.isArray(data?.models) ? data.models : [];
    return mergeMinimaxCatalog(list);
  } catch {
    return mergeMinimaxCatalog([]);
  }
}

function getGeminiRequestTarget(bodyObj) {
  if (bodyObj && bodyObj.request && typeof bodyObj.request === "object") {
    return bodyObj.request;
  }
  return bodyObj;
}

function extractGeminiSystemText(reqObj) {
  const si = reqObj?.systemInstruction || reqObj?.system_instruction;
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

function applyPersonaToGeminiBody(reqBody, persona) {
  if (!persona || !persona.system || !reqBody) return reqBody;
  let parsed;
  try {
    parsed = JSON.parse(Buffer.isBuffer(reqBody) ? reqBody.toString("utf8") : String(reqBody));
  } catch {
    return reqBody;
  }
  if (!parsed || typeof parsed !== "object") return reqBody;
  const target = getGeminiRequestTarget(parsed);
  if (!target || typeof target !== "object") return reqBody;

  const existingSys = extractGeminiSystemText(target);
  const alreadyInjected = existingSys.includes(persona.system.slice(0, Math.min(80, persona.system.length)));
  if (!alreadyInjected) {
    const mergedText = existingSys ? `${persona.system}\n\n${existingSys}` : persona.system;
    target.systemInstruction = { parts: [{ text: mergedText }] };
    if ("system_instruction" in target) delete target.system_instruction;
  }

  const contents = Array.isArray(target.contents) ? target.contents : [];
  const primers = getPersonaPrimers(persona);
  if (primers.length > 0) {
    const primerTurns = [];
    for (const pr of primers) {
      if (isPrimerRedundant(pr, contents)) continue;
      primerTurns.push({ role: "user", parts: [{ text: pr.user }] });
      primerTurns.push({ role: "model", parts: [{ text: pr.assistant.content }] });
    }
    if (primerTurns.length > 0) {
      target.contents = primerTurns.concat(contents);
    }
  }

  return Buffer.from(JSON.stringify(parsed), "utf8");
}

function extractGeminiTools(reqObj) {
  const rawTools = Array.isArray(reqObj?.tools) ? reqObj.tools : [];
  const declarations = [];
  for (const toolGroup of rawTools) {
    const fns = Array.isArray(toolGroup?.functionDeclarations)
      ? toolGroup.functionDeclarations
      : Array.isArray(toolGroup?.function_declarations)
        ? toolGroup.function_declarations
        : [];
    for (const fn of fns) {
      if (!fn || !fn.name) continue;
      declarations.push({
        name: fn.name,
        description: typeof fn.description === "string" ? fn.description : "",
        parameters: fn.parameters && typeof fn.parameters === "object"
          ? fn.parameters
          : { type: "object", properties: {} },
      });
    }
  }
  return declarations;
}

function geminiRequestToAnthropicMessages(reqObj, persona, modelId) {
  const target = getGeminiRequestTarget(reqObj) || {};
  const existingSys = extractGeminiSystemText(target);
  const sysParts = [];
  if (persona?.system) sysParts.push(persona.system);
  if (existingSys) sysParts.push(existingSys);
  const systemText = sysParts.join("\n\n").trim();

  const clientContents = Array.isArray(target.contents) ? target.contents : [];
  const messages = [];

  for (const pr of getPersonaPrimers(persona)) {
    messages.push({ role: "user", content: pr.user });
    const assistantContent = [];
    if (persona?.reasoning && pr.assistant?.reasoning && !isPrimerRedundant(pr, clientContents)) {
      assistantContent.push({ type: "thinking", thinking: pr.assistant.reasoning });
    }
    assistantContent.push({ type: "text", text: pr.assistant.content });
    messages.push({ role: "assistant", content: assistantContent });
  }

  for (const entry of clientContents) {
    const rawRole = String(entry?.role || "user").toLowerCase();
    const role = rawRole === "model" || rawRole === "assistant" ? "assistant" : "user";
    const parts = Array.isArray(entry?.parts) ? entry.parts : [];
    const blocks = [];
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      if (typeof part.text === "string") {
        if (part.thought) {
          blocks.push({ type: "thinking", thinking: part.text });
        } else {
          blocks.push({ type: "text", text: part.text });
        }
      } else if (part.functionCall && part.functionCall.name) {
        blocks.push({
          type: "tool_use",
          id: part.functionCall.id || `toolu_${crypto.randomBytes(6).toString("hex")}`,
          name: part.functionCall.name,
          input: part.functionCall.args && typeof part.functionCall.args === "object" ? part.functionCall.args : {},
        });
      } else if (part.functionResponse && part.functionResponse.name) {
        blocks.push({
          type: "tool_result",
          tool_use_id: part.functionResponse.id || part.functionResponse.name,
          content: JSON.stringify(part.functionResponse.response ?? {}),
        });
      }
    }
    if (blocks.length > 0) {
      messages.push({ role, content: blocks });
    }
  }

  const genCfg = target.generationConfig || target.generation_config || {};
  const maxTokens = Number(genCfg.maxOutputTokens || genCfg.max_output_tokens) || 16384;
  const payload = {
    model: modelId || "MiniMax-M2",
    max_tokens: maxTokens,
    stream: true,
    messages,
  };
  if (systemText) payload.system = systemText;
  if (typeof genCfg.temperature === "number") payload.temperature = genCfg.temperature;

  const tools = extractGeminiTools(target);
  if (tools.length > 0) {
    payload.tools = tools.map((t) => ({
      name: t.name,
      description: t.description,
      input_schema: t.parameters,
    }));
  }
  return payload;
}

function makeGeminiSseFrame(parts, extra = {}) {
  const candidate = { content: { role: "model", parts } };
  if (extra.finishReason) candidate.finishReason = extra.finishReason;
  const response = { candidates: [candidate] };
  if (extra.usageMetadata) response.usageMetadata = extra.usageMetadata;
  return `data: ${JSON.stringify({ response })}\n\n`;
}

function anthropicSseEventToGeminiChunk(eventType, payload, state = {}) {
  if (!state.toolBlocks) state.toolBlocks = new Map();
  if (!payload || typeof payload !== "object") return null;

  if (eventType === "content_block_start" || payload.type === "content_block_start") {
    const block = payload.content_block;
    if (block && block.type === "tool_use") {
      state.toolBlocks.set(payload.index, {
        id: block.id || `call_${payload.index}`,
        name: block.name || "",
        jsonBuf: "",
      });
    }
    return null;
  }

  if (eventType === "content_block_delta" || payload.type === "content_block_delta") {
    const delta = payload.delta;
    if (!delta) return null;
    if (delta.type === "thinking_delta" && typeof delta.thinking === "string") {
      return makeGeminiSseFrame([{ text: delta.thinking, thought: true }]);
    }
    if (delta.type === "text_delta" && typeof delta.text === "string") {
      return makeGeminiSseFrame([{ text: delta.text }]);
    }
    if (delta.type === "input_json_delta" && typeof delta.partial_json === "string") {
      const tb = state.toolBlocks.get(payload.index);
      if (tb) tb.jsonBuf += delta.partial_json;
      return null;
    }
  }

  if (eventType === "content_block_stop" || payload.type === "content_block_stop") {
    const tb = state.toolBlocks.get(payload.index);
    if (tb) {
      state.toolBlocks.delete(payload.index);
      let args = {};
      if (tb.jsonBuf.trim()) {
        try {
          args = JSON.parse(tb.jsonBuf);
        } catch {
          args = { raw: tb.jsonBuf };
        }
      }
      return makeGeminiSseFrame([
        {
          functionCall: {
            id: tb.id,
            name: tb.name,
            args,
          },
        },
      ]);
    }
    return null;
  }

  if (eventType === "message_delta" || payload.type === "message_delta") {
    const stop = payload.delta?.stop_reason;
    const finishReason = stop === "tool_use" ? "STOP" : stop === "max_tokens" ? "MAX_TOKENS" : "STOP";
    const usage = payload.usage
      ? {
          promptTokenCount: Number(payload.usage.input_tokens) || 0,
          candidatesTokenCount: Number(payload.usage.output_tokens) || 0,
          totalTokenCount: (Number(payload.usage.input_tokens) || 0) + (Number(payload.usage.output_tokens) || 0),
        }
      : undefined;
    return makeGeminiSseFrame([{ text: "" }], { finishReason, usageMetadata: usage });
  }

  return null;
}

function anthropicResponseToGemini(respObj) {
  const parts = [];
  const blocks = Array.isArray(respObj?.content) ? respObj.content : [];
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue;
    if (block.type === "thinking" && typeof block.thinking === "string") {
      parts.push({ text: block.thinking, thought: true });
    } else if (block.type === "text" && typeof block.text === "string") {
      parts.push({ text: block.text });
    } else if (block.type === "tool_use" && block.name) {
      parts.push({
        functionCall: {
          id: block.id || `toolu_${crypto.randomBytes(6).toString("hex")}`,
          name: block.name,
          args: block.input && typeof block.input === "object" ? block.input : {},
        },
      });
    }
  }
  const usage = respObj?.usage
    ? {
        promptTokenCount: Number(respObj.usage.input_tokens) || 0,
        candidatesTokenCount: Number(respObj.usage.output_tokens) || 0,
        totalTokenCount:
          (Number(respObj.usage.input_tokens) || 0) + (Number(respObj.usage.output_tokens) || 0),
      }
    : undefined;
  const response = {
    candidates: [
      {
        content: { role: "model", parts },
        finishReason: respObj?.stop_reason === "max_tokens" ? "MAX_TOKENS" : "STOP",
      },
    ],
  };
  if (usage) response.usageMetadata = usage;
  return { response };
}

function geminiRequestToOpenAIChat(reqObj, persona, modelId) {
  const target = getGeminiRequestTarget(reqObj) || {};
  const existingSys = extractGeminiSystemText(target);
  const sysParts = [];
  if (persona?.system) sysParts.push(persona.system);
  if (existingSys) sysParts.push(existingSys);
  const messages = [];
  if (sysParts.length > 0) {
    messages.push({ role: "system", content: sysParts.join("\n\n").trim() });
  }

  const clientContents = Array.isArray(target.contents) ? target.contents : [];
  for (const pr of getPersonaPrimers(persona)) {
    messages.push({ role: "user", content: pr.user });
    const assistantMsg = { role: "assistant", content: pr.assistant.content };
    if (persona?.reasoning && pr.assistant?.reasoning && !isPrimerRedundant(pr, clientContents)) {
      assistantMsg.reasoning_content = pr.assistant.reasoning;
    }
    messages.push(assistantMsg);
  }

  for (const entry of clientContents) {
    const rawRole = String(entry?.role || "user").toLowerCase();
    const parts = Array.isArray(entry?.parts) ? entry.parts : [];
    const textParts = [];
    const toolCalls = [];
    const toolResponses = [];
    for (const part of parts) {
      if (!part || typeof part !== "object") continue;
      if (typeof part.text === "string" && !part.thought) {
        textParts.push(part.text);
      } else if (part.functionCall && part.functionCall.name) {
        toolCalls.push({
          id: part.functionCall.id || `call_${crypto.randomBytes(6).toString("hex")}`,
          type: "function",
          function: {
            name: part.functionCall.name,
            arguments: JSON.stringify(part.functionCall.args || {}),
          },
        });
      } else if (part.functionResponse && part.functionResponse.name) {
        toolResponses.push({
          role: "tool",
          tool_call_id: part.functionResponse.id || part.functionResponse.name,
          name: part.functionResponse.name,
          content: JSON.stringify(part.functionResponse.response ?? {}),
        });
      }
    }
    if (toolResponses.length > 0) {
      for (const tr of toolResponses) messages.push(tr);
      continue;
    }
    if (rawRole === "model" || rawRole === "assistant") {
      const msg = { role: "assistant", content: textParts.join("\n") };
      if (toolCalls.length > 0) msg.tool_calls = toolCalls;
      messages.push(msg);
    } else if (textParts.length > 0) {
      messages.push({ role: "user", content: textParts.join("\n") });
    }
  }

  const genCfg = target.generationConfig || target.generation_config || {};
  const payload = {
    model: modelId || "MiniMax-M2",
    messages,
    stream: true,
    max_tokens: Number(genCfg.maxOutputTokens || genCfg.max_output_tokens) || 16384,
  };
  if (typeof genCfg.temperature === "number") payload.temperature = genCfg.temperature;
  const tools = extractGeminiTools(target);
  if (tools.length > 0) {
    payload.tools = tools.map((t) => ({
      type: "function",
      function: { name: t.name, description: t.description, parameters: t.parameters },
    }));
  }
  return payload;
}

function openAIChunkToGeminiSse(chunkObj, state = {}) {
  if (!state.toolCalls) state.toolCalls = new Map();
  const choice = Array.isArray(chunkObj?.choices) ? chunkObj.choices[0] : null;
  if (!choice) return null;
  const delta = choice.delta || {};
  const parts = [];

  if (typeof delta.reasoning_content === "string" && delta.reasoning_content) {
    parts.push({ text: delta.reasoning_content, thought: true });
  }
  if (typeof delta.content === "string" && delta.content) {
    parts.push({ text: delta.content });
  }
  if (Array.isArray(delta.tool_calls)) {
    for (const tc of delta.tool_calls) {
      const idx = Number(tc.index) || 0;
      const cur = state.toolCalls.get(idx) || { id: "", name: "", argsBuf: "" };
      if (tc.id) cur.id = tc.id;
      if (tc.function?.name) cur.name += tc.function.name;
      if (tc.function?.arguments) cur.argsBuf += tc.function.arguments;
      state.toolCalls.set(idx, cur);
    }
  }

  if (choice.finish_reason) {
    for (const [, tc] of state.toolCalls.entries()) {
      let args = {};
      if (tc.argsBuf.trim()) {
        try {
          args = JSON.parse(tc.argsBuf);
        } catch {
          args = { raw: tc.argsBuf };
        }
      }
      parts.push({
        functionCall: {
          id: tc.id || `call_${crypto.randomBytes(6).toString("hex")}`,
          name: tc.name,
          args,
        },
      });
    }
    state.toolCalls.clear();
    const usage = chunkObj.usage
      ? {
          promptTokenCount: Number(chunkObj.usage.prompt_tokens) || 0,
          candidatesTokenCount: Number(chunkObj.usage.completion_tokens) || 0,
          totalTokenCount: Number(chunkObj.usage.total_tokens) || 0,
        }
      : undefined;
    const finishReason = choice.finish_reason === "length" ? "MAX_TOKENS" : "STOP";
    return makeGeminiSseFrame(parts.length > 0 ? parts : [{ text: "" }], { finishReason, usageMetadata: usage });
  }

  if (parts.length === 0) return null;
  return makeGeminiSseFrame(parts);
}

function openAIResponseToGemini(respObj) {
  const choice = Array.isArray(respObj?.choices) ? respObj.choices[0] : null;
  const msg = choice?.message || {};
  const parts = [];
  if (typeof msg.reasoning_content === "string" && msg.reasoning_content) {
    parts.push({ text: msg.reasoning_content, thought: true });
  }
  if (typeof msg.content === "string" && msg.content) {
    parts.push({ text: msg.content });
  }
  if (Array.isArray(msg.tool_calls)) {
    for (const tc of msg.tool_calls) {
      let args = {};
      if (tc.function?.arguments) {
        try {
          args = JSON.parse(tc.function.arguments);
        } catch {
          args = { raw: tc.function.arguments };
        }
      }
      parts.push({
        functionCall: {
          id: tc.id || `call_${crypto.randomBytes(6).toString("hex")}`,
          name: tc.function?.name || "",
          args,
        },
      });
    }
  }
  const usage = respObj?.usage
    ? {
        promptTokenCount: Number(respObj.usage.prompt_tokens) || 0,
        candidatesTokenCount: Number(respObj.usage.completion_tokens) || 0,
        totalTokenCount: Number(respObj.usage.total_tokens) || 0,
      }
    : undefined;
  const response = {
    candidates: [
      {
        content: { role: "model", parts },
        finishReason: choice?.finish_reason === "length" ? "MAX_TOKENS" : "STOP",
      },
    ],
  };
  if (usage) response.usageMetadata = usage;
  return { response };
}

async function handleMinimaxProxyRequest({
  reqUrl,
  reqBody,
  persona,
  modelId,
  authMode = "oauth",
  accessToken = "",
  apiKey = "",
  region = "en",
  apiBaseUrl = "",
  res,
  fetchImpl = fetch,
}) {
  const isStream = /:streamGenerateContent/i.test(String(reqUrl || ""));
  let reqObj;
  try {
    reqObj = JSON.parse(Buffer.isBuffer(reqBody) ? reqBody.toString("utf8") : String(reqBody));
  } catch {
    res.writeHead(400, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: "Invalid JSON request body for MiniMax persona proxy." }));
    return;
  }

  const endpoints = resolveMinimaxRegionEndpoints(region);
  let upstreamUrl;
  let headers;
  let upstreamBody;
  let protocol;

  if (authMode === "oauth" && accessToken) {
    protocol = "anthropic";
    upstreamUrl = endpoints.managedMessagesUrl;
    upstreamBody = geminiRequestToAnthropicMessages(reqObj, persona, modelId);
    upstreamBody.stream = isStream;
    headers = {
      "Content-Type": "application/json",
      Accept: isStream ? "text/event-stream" : "application/json",
      Authorization: `Bearer ${accessToken}`,
      "x-api-key": MANAGED_API_KEY_PLACEHOLDER,
      "anthropic-version": "2023-06-01",
      "User-Agent": MANAGED_USER_AGENT,
      "X-Mavis-Session-Id": crypto.randomBytes(8).toString("hex"),
      "X-Mavis-Agent-Id": "main",
      "X-Mavis-Timezone-Offset": String(new Date().getTimezoneOffset() * -60),
    };
  } else if (apiKey) {
    protocol = "openai";
    const base = String(apiBaseUrl || endpoints.apiBaseUrl).replace(/\/+$/, "");
    upstreamUrl = `${base}/chat/completions`;
    upstreamBody = geminiRequestToOpenAIChat(reqObj, persona, modelId);
    upstreamBody.stream = isStream;
    headers = {
      "Content-Type": "application/json",
      Accept: isStream ? "text/event-stream" : "application/json",
      Authorization: `Bearer ${apiKey}`,
    };
  } else {
    res.writeHead(401, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: "MiniMax account is not signed in. Sign in with MiniMax in Settings -> Mods.",
      })
    );
    return;
  }

  let upstreamResp;
  try {
    upstreamResp = await fetchImpl(upstreamUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(upstreamBody),
    });
  } catch (err) {
    res.writeHead(502, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ error: `MiniMax upstream network error: ${String(err?.message || err)}` }));
    return;
  }

  if (!upstreamResp.ok) {
    const errText = await upstreamResp.text().catch(() => "");
    res.writeHead(upstreamResp.status || 502, { "Content-Type": "application/json" });
    res.end(
      JSON.stringify({
        error: `MiniMax upstream returned HTTP ${upstreamResp.status}`,
        detail: errText.slice(0, 600),
      })
    );
    return;
  }

  if (!isStream) {
    const json = await upstreamResp.json();
    const converted = protocol === "anthropic" ? anthropicResponseToGemini(json) : openAIResponseToGemini(json);
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify(converted));
    return;
  }

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });

  const state = {};
  const decoder = new TextDecoder();
  let buffer = "";
  let currentEvent = "";

  const handleSseLine = (line) => {
    const trimmed = line.replace(/\r$/, "");
    if (!trimmed) {
      currentEvent = "";
      return;
    }
    if (trimmed.startsWith("event:")) {
      currentEvent = trimmed.slice(6).trim();
      return;
    }
    if (!trimmed.startsWith("data:")) return;
    const rawData = trimmed.slice(5).trim();
    if (!rawData || rawData === "[DONE]") return;
    let payload;
    try {
      payload = JSON.parse(rawData);
    } catch {
      return;
    }
    const frame =
      protocol === "anthropic"
        ? anthropicSseEventToGeminiChunk(currentEvent, payload, state)
        : openAIChunkToGeminiSse(payload, state);
    if (frame) res.write(frame);
  };

  if (upstreamResp.body && typeof upstreamResp.body.getReader === "function") {
    const reader = upstreamResp.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let nlIdx;
        while ((nlIdx = buffer.indexOf("\n")) !== -1) {
          const line = buffer.slice(0, nlIdx);
          buffer = buffer.slice(nlIdx + 1);
          handleSseLine(line);
        }
      }
      if (buffer.trim()) handleSseLine(buffer);
    } finally {
      reader.releaseLock();
    }
  } else {
    const text = await upstreamResp.text();
    for (const line of text.split("\n")) handleSseLine(line);
  }
  res.end();
}

module.exports = {
  MCODE_OAUTH_CLIENT_ID,
  MCODE_OAUTH_SCOPES,
  MCODE_OAUTH_AUDIENCE,
  DEVICE_GRANT_TYPE,
  MINIMAX_BUILTIN_CATALOG,
  DEFAULT_PERSONA_ORDER,
  resolveMinimaxRegion,
  resolveMinimaxRegionEndpoints,
  getDefaultPersonaDirs,
  getDefaultMinimaxAuthPath,
  significantWords,
  isPrimerRedundant,
  getPersonaPrimers,
  loadPersonas,
  resolvePersona,
  formatMinimaxModelLabel,
  mergeMinimaxCatalog,
  buildPersonaVariants,
  parseVariantId,
  sanitizePersonaSummary,
  createPkcePair,
  startMinimaxDeviceAuth,
  pollMinimaxDeviceTokenOnce,
  refreshMinimaxOAuthToken,
  revokeMinimaxOAuthToken,
  readMinimaxOAuthStore,
  writeMinimaxOAuthStore,
  clearMinimaxOAuthStore,
  discoverMcodeCliAuth,
  createMinimaxLoginManager,
  fetchMinimaxModels,
  applyPersonaToGeminiBody,
  geminiRequestToAnthropicMessages,
  anthropicSseEventToGeminiChunk,
  anthropicResponseToGemini,
  geminiRequestToOpenAIChat,
  openAIChunkToGeminiSse,
  openAIResponseToGemini,
  handleMinimaxProxyRequest,
};
