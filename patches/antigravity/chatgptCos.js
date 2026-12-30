"use strict";

const { spawnSync } = require("child_process");
const crypto = require("crypto");
const fs = require("fs");
const https = require("https");
const os = require("os");
const path = require("path");
const { StringDecoder } = require("string_decoder");
const toolCompat = require("./toolCompat.js");

const CHATGPT_HTTPS_AGENT = new https.Agent({
  keepAlive: true,
  keepAliveMsecs: 1_000,
  maxSockets: 32,
  maxFreeSockets: 8,
  timeout: 30_000,
});

const CHROME_USER_AGENT =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/159.0.0.0 Safari/537.36";

const BRAVE_CLIENT_HINT_HEADERS = Object.freeze({
  "sec-ch-ua": '"Brave";v="159", "Not/A)Brand";v="8", "Chromium";v="159"',
  "sec-ch-ua-full-version-list": '"Brave";v="159.0.0.0", "Not/A)Brand";v="8.0.0.0", "Chromium";v="159.0.0.0"',
  "sec-ch-ua-mobile": "?0",
  "sec-ch-ua-platform": '"Linux"',
  "sec-ch-ua-platform-version": '""',
  "sec-ch-ua-arch": '"x86"',
  "sec-ch-ua-bitness": '"64"',
  "sec-ch-ua-model": '""',
  "sec-fetch-site": "same-origin",
  "sec-fetch-mode": "cors",
  "sec-fetch-dest": "empty",
  "Accept-Language": "en-US,en;q=0.9",
});

const CHATGPT_MODELS_URL = "https://chatgpt.com/backend-api/models";
const CHATGPT_AUTH_SESSION_URL = "https://chatgpt.com/api/auth/session";
const CHATGPT_ACCOUNTS_CHECK_URL = "https://chatgpt.com/backend-api/accounts/check/v4-2023-04-27";
const CHATGPT_CONVERSATION_URL = "https://chatgpt.com/backend-api/conversation";

const DEFAULT_COOLDOWN_MS = 60_000;
const COS_SYNC_THROTTLE_MS = 10_000;
const MAX_STICKY_THREADS = 500;

const FALLBACK_CHATGPT_MODELS = [
  {
    id: "gpt-6.3-astra",
    label: "GPT-6.3 Astra",
    contextWindow: 900000,
    maxOutput: 65536,
    configurableThinkingEffort: true,
    thinkingEfforts: ["standard", "extended"],
    defaultThinkingLevel: "standard",
    supportsToolCalls: false,
    supportsImages: false,
    builtin: true,
  },
  {
    id: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    contextWindow: 900000,
    maxOutput: 65536,
    configurableThinkingEffort: true,
    thinkingEfforts: ["standard", "extended"],
    defaultThinkingLevel: "standard",
    supportsToolCalls: false,
    supportsImages: false,
    builtin: true,
  },
  {
    id: "gpt-6.1-terra",
    label: "GPT-6.1 Terra",
    contextWindow: 900000,
    maxOutput: 65536,
    configurableThinkingEffort: true,
    thinkingEfforts: ["standard", "extended"],
    defaultThinkingLevel: "standard",
    supportsToolCalls: false,
    supportsImages: false,
    builtin: true,
  },
  {
    id: "gpt-6-luna",
    label: "GPT-6 Luna",
    contextWindow: 400000,
    maxOutput: 64000,
    configurableThinkingEffort: false,
    thinkingEfforts: [],
    defaultThinkingLevel: "",
    supportsToolCalls: false,
    supportsImages: false,
    builtin: true,
  },
];

function cloneFallbackChatGptModels() {
  return FALLBACK_CHATGPT_MODELS.map((m) => ({
    ...m,
    thinkingEfforts: Array.isArray(m.thinkingEfforts) ? [...m.thinkingEfforts] : [],
  }));
}

function getChatGptModelLimits(modelId) {
  const raw = String(modelId || "")
    .trim()
    .replace(/^persona:[^@]+@chatgpt:/i, "")
    .replace(/^chatgpt:/i, "")
    .toLowerCase();
  const found = FALLBACK_CHATGPT_MODELS.find((m) => m.id.toLowerCase() === raw);
  if (found) {
    return { contextWindow: found.contextWindow, maxOutput: found.maxOutput };
  }
  if (/^gpt-6(?:\.[1-9]|-[a-z]*pro)/i.test(raw)) {
    return { contextWindow: 900000, maxOutput: 65536 };
  }
  if (/^gpt-6(?:-|$)/i.test(raw) || /^gpt-5(?:\.|(?:-|$))/i.test(raw)) {
    return { contextWindow: 400000, maxOutput: 65536 };
  }
  if (/^o[134](?:-|$)/i.test(raw)) {
    return { contextWindow: 200000, maxOutput: 65536 };
  }
  if (/^gpt-4\.1/i.test(raw)) {
    return { contextWindow: 900000, maxOutput: 32768 };
  }
  if (/^gpt-4o/i.test(raw)) {
    return { contextWindow: 128000, maxOutput: 16384 };
  }
  return { contextWindow: 200000, maxOutput: 64000 };
}

const stickyThreads =
  globalThis.__agyChatGptStickyThreads instanceof Map
    ? globalThis.__agyChatGptStickyThreads
    : (globalThis.__agyChatGptStickyThreads = new Map());

function getAgenticConfigDir() {
  const xdg = typeof process.env.XDG_CONFIG_HOME === "string" ? process.env.XDG_CONFIG_HOME.trim() : "";
  return path.join(xdg || path.join(os.homedir(), ".config"), "agentic-patches");
}

function getDefaultChatGptAccountsPath() {
  return path.join(getAgenticConfigDir(), "chatgpt-accounts.json");
}

function getDefaultUsageLogPath() {
  return path.join(getAgenticConfigDir(), "minimax-usage.jsonl");
}

function getCosConfigDirs(homeDir = os.homedir()) {
  const envDir =
    (typeof process.env.CHAT_ON_STEROIDS_CONFIG_DIR === "string" && process.env.CHAT_ON_STEROIDS_CONFIG_DIR.trim()) ||
    (typeof process.env.COS_CONFIG_DIR === "string" && process.env.COS_CONFIG_DIR.trim()) ||
    "";
  const xdg = typeof process.env.XDG_CONFIG_HOME === "string" ? process.env.XDG_CONFIG_HOME.trim() : "";
  const dirs = [];
  if (envDir) dirs.push(path.resolve(envDir));
  if (xdg) dirs.push(path.join(xdg, "chat-on-steroids"));
  dirs.push(path.join(homeDir, ".config", "chat-on-steroids"));
  return [...new Set(dirs)];
}

function writeJsonFileAtomic0600(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  const body = JSON.stringify(data, null, 2) + "\n";
  try {
    fs.writeFileSync(tmp, body, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
    try {
      fs.chmodSync(filePath, 0o600);
    } catch {}
    return true;
  } catch (err) {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
    throw err;
  }
}

function md5Hex(input) {
  return crypto.createHash("md5").update(String(input || "")).digest("hex");
}

function appendUsageRow(usageLogPath, row) {
  if (!usageLogPath) return;
  try {
    const nowDate = row?.timestamp ? new Date(row.timestamp) : new Date();
    const dateStr = nowDate.toISOString().slice(0, 10);
    const inputTokens = Number(row?.inputTokens) || 0;
    const outputTokens = Number(row?.outputTokens) || 0;
    const cacheReadTokens = Number(row?.cacheReadTokens) || 0;
    const cacheCreationTokens = Number(row?.cacheCreationTokens) || 0;
    const totalTokens = Number(row?.totalTokens) || inputTokens + outputTokens + cacheReadTokens + cacheCreationTokens;
    fs.mkdirSync(path.dirname(usageLogPath), { recursive: true, mode: 0o700 });
    const line = JSON.stringify({
      timestamp: nowDate.toISOString(),
      ts: nowDate.toISOString(),
      date: dateStr,
      provider: row?.provider || "chatgpt",
      model: String(row?.model || ""),
      personaId: typeof row?.personaId === "string" ? row.personaId : "",
      accountId: typeof row?.accountId === "string" ? row.accountId : "",
      role: typeof row?.role === "string" && row.role ? row.role : "direct",
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheCreationTokens,
      totalTokens,
    });
    fs.appendFileSync(usageLogPath, line + "\n", { mode: 0o600 });
  } catch {}
}

function decryptChromiumLinuxCookieValue(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return "";
  const prefix = buf.subarray(0, 3).toString("latin1");
  if (prefix !== "v10" && prefix !== "v11") return "";
  const ciphertext = buf.subarray(3);
  if (ciphertext.length === 0 || ciphertext.length % 16 !== 0) return "";
  try {
    const key = crypto.pbkdf2Sync("peanuts", "saltysalt", 1, 16, "sha1");
    const iv = Buffer.alloc(16, 0x20);
    const decipher = crypto.createDecipheriv("aes-128-cbc", key, iv);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
    const text = decrypted.toString("utf8");
    // Chromium 130+ prepends a 32-byte SHA-256 host hash inside the encrypted payload.
    const clean = text.replace(/[^\x20-\x7e]/g, "");
    return clean.length > 0 ? clean : "";
  } catch {
    return "";
  }
}

function buildCookieHeaderFromList(cookies) {
  if (!Array.isArray(cookies)) return "";
  const seen = new Map();
  for (const c of cookies) {
    if (!c || !c.name || !c.value) continue;
    seen.set(c.name, `${c.name}=${c.value}`);
  }
  return [...seen.values()].join("; ");
}

function findCosCookieDbPaths(dirs = getCosConfigDirs()) {
  const paths = [];
  for (const dir of dirs) {
    if (!dir || !fs.existsSync(dir)) continue;
    const rootCookies = path.join(dir, "Cookies");
    if (fs.existsSync(rootCookies)) paths.push(rootCookies);
    const partRoot = path.join(dir, "Partitions");
    try {
      if (fs.existsSync(partRoot)) {
        for (const ent of fs.readdirSync(partRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const pCookies = path.join(partRoot, ent.name, "Cookies");
          if (fs.existsSync(pCookies)) paths.push(pCookies);
        }
      }
    } catch {}
  }
  return paths;
}

function getEffectiveDbMtimeMs(dbPath) {
  let mtimeMs = 0;
  try {
    const st = fs.statSync(dbPath);
    if (!st.isFile()) return 0;
    mtimeMs = st.mtimeMs || 0;
  } catch {
    return 0;
  }
  try {
    const walSt = fs.statSync(dbPath + "-wal");
    if (walSt.isFile() && walSt.mtimeMs > mtimeMs) {
      mtimeMs = walSt.mtimeMs;
    }
  } catch {}
  return mtimeMs;
}

function getCosCookiesLatestMtimeMs(dirs = getCosConfigDirs()) {
  const dbPaths = findCosCookieDbPaths(dirs);
  let maxMtime = 0;
  for (const dbPath of dbPaths) {
    const mtimeMs = getEffectiveDbMtimeMs(dbPath);
    if (mtimeMs > maxMtime) maxMtime = mtimeMs;
  }
  return maxMtime;
}

/**
 * Copy COS SQLite Cookies DB (and WAL/SHM) into a private temp directory before
 * reading so we never lock or conflict with a live COS Chromium instance.
 */
function readCosCookiesSafe(dirsOrDbPath = getCosConfigDirs()) {
  let dbPaths = [];
  if (typeof dirsOrDbPath === "string") {
    const trimmed = dirsOrDbPath.trim();
    if (trimmed) {
      try {
        const st = fs.statSync(trimmed);
        if (st.isFile()) {
          dbPaths = [trimmed];
        } else if (st.isDirectory()) {
          dbPaths = findCosCookieDbPaths([trimmed]);
        }
      } catch {}
    }
  } else if (Array.isArray(dirsOrDbPath)) {
    for (const item of dirsOrDbPath) {
      if (typeof item !== "string" || !item.trim()) continue;
      try {
        const st = fs.statSync(item);
        if (st.isFile()) {
          dbPaths.push(item);
        } else if (st.isDirectory()) {
          dbPaths.push(...findCosCookieDbPaths([item]));
        }
      } catch {}
    }
  }
  let best = null;
  for (const dbPath of dbPaths) {
    const mtimeMs = getEffectiveDbMtimeMs(dbPath);
    if (mtimeMs <= 0) continue;
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cos-ck-"));
    try {
      const tmpDb = path.join(tmpDir, "Cookies");
      fs.copyFileSync(dbPath, tmpDb);
      for (const suffix of ["-wal", "-shm"]) {
        if (fs.existsSync(dbPath + suffix)) {
          try {
            fs.copyFileSync(dbPath + suffix, tmpDb + suffix);
          } catch {}
        }
      }
      const pyScript = [
        "import json, sqlite3, sys",
        "p = sys.argv[1]",
        "con = sqlite3.connect(f'file:{p}?mode=ro', uri=True)",
        "rows = con.execute(\"SELECT host_key, name, path, is_secure, is_httponly, value, hex(encrypted_value) FROM cookies WHERE host_key LIKE '%chatgpt.com%' OR host_key LIKE '%openai.com%'\").fetchall()",
        "con.close()",
        "print(json.dumps(rows))",
      ].join("\n");
      const res = spawnSync("python3", ["-c", pyScript, tmpDb], {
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
      if (!best || mtimeMs >= best.mtimeMs) {
        best = {
          cookies,
          cookieHeader: buildCookieHeaderFromList(cookies),
          sourcePath: dbPath,
          mtimeMs,
        };
      }
    } catch {
    } finally {
      try {
        fs.rmSync(tmpDir, { recursive: true, force: true });
      } catch {}
    }
  }
  return best;
}

/**
 * Non-destructive sidecar mirror for Chat-on-Steroids storage.
 * Never mutates COS config.json or live SQLite Cookies DB.
 */
function syncAccountsToCosStorage(accounts, dirs = getCosConfigDirs()) {
  const cosDir = dirs.find((d) => {
    try {
      return d && fs.existsSync(d) && fs.statSync(d).isDirectory();
    } catch {
      return false;
    }
  });
  if (!cosDir) return false;
  const sidecarPath = path.join(cosDir, "agy-synced-accounts.json");
  const sanitized = (Array.isArray(accounts) ? accounts : []).map((a) => ({
    id: a.id,
    label: a.label || a.email || a.id,
    email: a.email || "",
    planType: a.planType || "",
    source: a.source || "agentic-patches",
    inPool: a.inPool !== false,
    updatedAtMs: Number(a.updatedAtMs) || Date.now(),
  }));
  try {
    writeJsonFileAtomic0600(sidecarPath, {
      version: 1,
      updatedAt: new Date().toISOString(),
      accounts: sanitized,
    });
    return true;
  } catch {
    return false;
  }
}

async function readLiveCosControlApi(dirs = getCosConfigDirs(), fetchImpl = fetch) {
  const envEndpointRaw = String(
    process.env.COS_CONTROL_API_ENDPOINT || process.env.COS_CONTROL_API_URL || ""
  ).trim();
  if (envEndpointRaw) {
    try {
      const normalized = /^https?:\/\//i.test(envEndpointRaw) ? envEndpointRaw : `http://${envEndpointRaw}`;
      const parsed = new URL(normalized);
      const port = parsed.port ? Number(parsed.port) : parsed.protocol === "https:" ? 443 : 80;
      let token = String(process.env.COS_CONTROL_API_TOKEN || "").trim();
      if (!token && process.env.COS_CONTROL_API_TOKEN_FILE) {
        try {
          token = fs.readFileSync(process.env.COS_CONTROL_API_TOKEN_FILE.trim(), "utf8").trim();
        } catch {}
      }
      if (!token) {
        for (const dir of dirs) {
          const tokPath = path.join(dir, "control-api", "token");
          if (fs.existsSync(tokPath)) {
            token = fs.readFileSync(tokPath, "utf8").trim();
            if (token) break;
          }
        }
      }
      if (parsed.hostname && port && token) {
        const baseUrl = `${parsed.protocol}//${parsed.hostname}:${port}`;
        const ctrl = typeof AbortController === "function" ? new AbortController() : null;
        const timer = ctrl ? setTimeout(() => ctrl.abort(), 1500) : null;
        try {
          const resp = await fetchImpl(`${baseUrl}/v1/health`, {
            method: "GET",
            headers: { Authorization: `Bearer ${token}` },
            signal: ctrl ? ctrl.signal : undefined,
          });
          if (resp && resp.ok) {
            return { running: true, baseUrl, token, port };
          }
        } finally {
          if (timer) clearTimeout(timer);
        }
      }
    } catch {}
  }
  for (const dir of dirs) {
    const base = path.join(dir, "control-api");
    const epPath = path.join(base, "endpoint.json");
    const tokPath = path.join(base, "token");
    if (!fs.existsSync(epPath) || !fs.existsSync(tokPath)) continue;
    try {
      const ep = JSON.parse(fs.readFileSync(epPath, "utf8"));
      const token = fs.readFileSync(tokPath, "utf8").trim();
      const port = Number(ep?.port);
      if (!port || !token) continue;
      const host = typeof ep?.host === "string" && ep.host.trim() ? ep.host.trim() : "127.0.0.1";
      const baseUrl = `http://${host}:${port}`;
      const ctrl = typeof AbortController === "function" ? new AbortController() : null;
      const timer = ctrl ? setTimeout(() => ctrl.abort(), 1500) : null;
      try {
        const resp = await fetchImpl(`${baseUrl}/v1/health`, {
          method: "GET",
          headers: { Authorization: `Bearer ${token}` },
          signal: ctrl ? ctrl.signal : undefined,
        });
        if (resp && resp.ok) {
          return { running: true, baseUrl, token, port };
        }
      } finally {
        if (timer) clearTimeout(timer);
      }
    } catch {}
  }
  return { running: false, baseUrl: "", token: "", port: 0 };
}

function parseChatGptModelsResponse(rawData) {
  let obj = rawData;
  if (typeof rawData === "string") {
    try {
      obj = JSON.parse(rawData);
    } catch {
      return [];
    }
  }
  const list = Array.isArray(obj?.models)
    ? obj.models
    : Array.isArray(obj?.data)
      ? obj.data
      : Array.isArray(obj)
        ? obj
        : [];
  const out = [];
  const seen = new Set();
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const id = String(item.slug || item.id || item.name || "").trim();
    if (!id || seen.has(id.toLowerCase())) continue;
    seen.add(id.toLowerCase());
    const fallback = FALLBACK_CHATGPT_MODELS.find((m) => m.id.toLowerCase() === id.toLowerCase()) || null;
    const label = String(item.title || item.displayName || item.display_name || item.name || fallback?.label || id).trim();
    const rawEffortsInput = Array.isArray(item.thinkingEfforts)
      ? item.thinkingEfforts
      : Array.isArray(item.thinking_efforts)
        ? item.thinking_efforts
        : null;
    const mappedEfforts = [];
    if (rawEffortsInput) {
      for (const ef of rawEffortsInput) {
        const eId = String(typeof ef === "string" ? ef : ef?.thinking_effort || ef?.id || "").trim().toLowerCase();
        if (!eId) continue;
        const norm = eId === "none" ? "off" : eId === "xhigh" ? "max" : eId;
        if (
          ["light", "standard", "extended", "heavy", "off", "low", "medium", "high", "max"].includes(norm) &&
          !mappedEfforts.includes(norm)
        ) {
          mappedEfforts.push(norm);
        }
      }
    } else if (fallback && item.configurableThinkingEffort !== false) {
      mappedEfforts.push(...fallback.thinkingEfforts);
    }
    const configurableThinkingEffort =
      item.configurableThinkingEffort !== undefined
        ? Boolean(item.configurableThinkingEffort)
        : rawEffortsInput !== null
          ? mappedEfforts.length > 0
          : Boolean(fallback?.configurableThinkingEffort);
    const effectiveEfforts = configurableThinkingEffort ? mappedEfforts : [];
    const rawDefault = String(item.default_thinking_effort || item.defaultThinkingEffort || "").trim().toLowerCase();
    const normDefault = rawDefault === "none" ? "off" : rawDefault === "xhigh" ? "max" : rawDefault;
    const defaultThinkingLevel = !configurableThinkingEffort
      ? ""
      : normDefault && effectiveEfforts.includes(normDefault)
        ? normDefault
        : fallback?.defaultThinkingLevel && effectiveEfforts.includes(fallback.defaultThinkingLevel)
          ? fallback.defaultThinkingLevel
          : effectiveEfforts.includes("standard")
            ? "standard"
            : effectiveEfforts.includes("medium")
              ? "medium"
              : effectiveEfforts.includes("high")
                ? "high"
                : effectiveEfforts[0] || "";
    const parsedContextWindow = Number(
      item.context_window || item.contextWindow || item.max_tokens || item.maxTokens || 0
    );
    const parsedMaxOutput = Number(
      item.max_output_tokens || item.maxOutputTokens || item.maxOutput || 0
    );
    const fallbackLimits = getChatGptModelLimits(id);
    out.push({
      id,
      label: label || id,
      contextWindow: parsedContextWindow > 0 ? parsedContextWindow : fallbackLimits.contextWindow,
      maxOutput: parsedMaxOutput > 0 ? parsedMaxOutput : fallbackLimits.maxOutput,
      description: typeof item.description === "string" ? item.description : "",
      configurableThinkingEffort,
      thinkingEfforts: effectiveEfforts,
      defaultThinkingLevel,
      supportsToolCalls: false,
      supportsImages: false,
      builtin: false,
    });
  }
  return out;
}

async function fetchChatGptAuthSession(cookieHeader, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  if (!cookieHeader) return null;
  try {
    const fetchOpts = {
      method: "GET",
      headers: {
        Cookie: cookieHeader,
        "User-Agent": CHROME_USER_AGENT,
        ...BRAVE_CLIENT_HINT_HEADERS,
        Accept: "application/json",
        Origin: "https://chatgpt.com",
        Referer: "https://chatgpt.com/",
      },
    };
    if (typeof AbortSignal?.timeout === "function") {
      fetchOpts.signal = AbortSignal.timeout(8_000);
    }
    const resp = await fetchImpl(opts.authSessionUrl || CHATGPT_AUTH_SESSION_URL, fetchOpts);
    if (!resp || !resp.ok) return null;
    const json = await resp.json();
    if (!json || typeof json !== "object") return null;
    return {
      accessToken: typeof json.accessToken === "string" ? json.accessToken.trim() : "",
      email: typeof json.user?.email === "string" ? json.user.email.trim() : "",
      name: typeof json.user?.name === "string" ? json.user.name.trim() : "",
      expires: typeof json.expires === "string" ? json.expires : "",
      error: typeof json.error === "string" ? json.error.trim() : "",
    };
  } catch {
    return null;
  }
}

async function fetchChatGptModels(session, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  // Prefer live COS Control API if running.
  if (!opts.skipCosApi) {
    const cos = await readLiveCosControlApi(opts.cosDirs, fetchImpl);
    if (cos.running) {
      try {
        const cosOpts = {
          method: "GET",
          headers: { Authorization: `Bearer ${cos.token}` },
        };
        if (typeof AbortSignal?.timeout === "function") {
          cosOpts.signal = AbortSignal.timeout(4_000);
        }
        const resp = await fetchImpl(`${cos.baseUrl}/v1/models`, cosOpts);
        if (resp && resp.ok) {
          const parsed = parseChatGptModelsResponse(await resp.json());
          if (parsed.length > 0) return parsed;
        }
      } catch {}
    }
  }
  if (!session?.accessToken && !session?.cookieHeader) return cloneFallbackChatGptModels();
  try {
    const headers = {
      Accept: "application/json",
      "User-Agent": CHROME_USER_AGENT,
      ...BRAVE_CLIENT_HINT_HEADERS,
      Origin: "https://chatgpt.com",
      Referer: "https://chatgpt.com/",
      "oai-device-id": session.oaiDeviceId || crypto.randomUUID(),
      "oai-language": "en-US",
    };
    if (session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
    if (session.cookieHeader) headers.Cookie = session.cookieHeader;
    const fetchOpts = { method: "GET", headers };
    if (typeof AbortSignal?.timeout === "function") {
      fetchOpts.signal = AbortSignal.timeout(8_000);
    }
    const resp = await fetchImpl(opts.modelsUrl || CHATGPT_MODELS_URL, fetchOpts);
    if (resp && resp.ok) {
      const parsed = parseChatGptModelsResponse(await resp.json());
      if (parsed.length > 0) return parsed;
    }
  } catch {}
  return cloneFallbackChatGptModels();
}

function parseResetDurationMs(rawValue, nowMs = Date.now()) {
  if (rawValue === null || rawValue === undefined) return 0;
  if (typeof rawValue === "number" && Number.isFinite(rawValue)) {
    if (rawValue <= 0) return 0;
    // Treat epoch ms (> 1e12) or epoch seconds (> 1e9) as timestamps; smaller numbers as seconds.
    if (rawValue > 1e12) return Math.max(0, Math.round(rawValue - nowMs));
    if (rawValue > 1e9) return Math.max(0, Math.round(rawValue * 1000 - nowMs));
    return Math.round(rawValue * 1000);
  }
  const s = String(rawValue).trim();
  if (!s) return 0;
  if (/^\d+(?:\.\d+)?$/.test(s)) {
    return parseResetDurationMs(Number(s), nowMs);
  }
  const durRe = /(\d+(?:\.\d+)?)(ms|s|m|h|d)/gi;
  let totalMs = 0;
  let matched = false;
  let m;
  while ((m = durRe.exec(s)) !== null) {
    matched = true;
    const val = Number(m[1]);
    const unit = m[2].toLowerCase();
    if (unit === "ms") totalMs += val;
    else if (unit === "s") totalMs += val * 1000;
    else if (unit === "m") totalMs += val * 60_000;
    else if (unit === "h") totalMs += val * 3_600_000;
    else if (unit === "d") totalMs += val * 86_400_000;
  }
  if (matched) return Math.max(0, Math.round(totalMs));
  const parsedDate = Date.parse(s);
  if (Number.isFinite(parsedDate)) {
    return Math.max(0, Math.round(parsedDate - nowMs));
  }
  return 0;
}

function readHeaderValue(headers, name) {
  if (!headers) return "";
  if (typeof headers.get === "function") {
    return String(headers.get(name) || "").trim();
  }
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower && v !== undefined && v !== null) {
      return String(v).trim();
    }
  }
  return "";
}

function normalizeRateLimitEntry(name, raw, nowMs) {
  if (!raw || typeof raw !== "object") return null;
  const limitNum = Number(raw.limit ?? raw.max_requests ?? raw.message_cap ?? raw.total ?? NaN);
  const remNum = Number(raw.remaining ?? raw.remaining_requests ?? raw.remaining_count ?? NaN);
  const usedNum = Number(raw.used ?? raw.usage ?? raw.current_count ?? NaN);
  const rawPct = raw.remaining_percent ?? raw.remainingPercent;
  let limit = Number.isFinite(limitNum) && limitNum > 0 ? limitNum : null;
  let remaining = Number.isFinite(remNum) && remNum >= 0 ? remNum : null;
  let used = Number.isFinite(usedNum) && usedNum >= 0 ? usedNum : null;
  if (limit !== null && remaining === null && used !== null) {
    remaining = Math.max(0, limit - used);
  } else if (limit !== null && used === null && remaining !== null) {
    used = Math.max(0, limit - remaining);
  }
  let remainingFraction = null;
  if (rawPct !== undefined && rawPct !== null && Number.isFinite(Number(rawPct))) {
    remainingFraction = Math.max(0, Math.min(1, Number(rawPct) / 100));
  } else if (limit !== null && limit > 0 && remaining !== null) {
    remainingFraction = Math.max(0, Math.min(1, remaining / limit));
  }
  const resetSource =
    raw.reset_at ?? raw.resets_at ?? raw.resetAt ?? raw.reset_after_seconds ?? raw.resetAfterSeconds ?? raw.window_seconds ?? null;
  const resetInMs = parseResetDurationMs(resetSource, nowMs);
  const resetAt =
    resetInMs > 0
      ? new Date(nowMs + resetInMs).toISOString()
      : typeof raw.reset_at === "string" && raw.reset_at
        ? raw.reset_at
        : typeof raw.resets_at === "string" && raw.resets_at
          ? raw.resets_at
          : null;
  if (limit === null && remaining === null && remainingFraction === null && !resetAt) return null;
  return {
    name: String(name || raw.name || raw.model || raw.window || "default"),
    limit,
    remaining,
    used,
    remainingFraction,
    remainingPercent: remainingFraction !== null ? Math.round(remainingFraction * 100) : null,
    resetAt,
    resetInMs,
  };
}

function extractChatGptRateLimits(json, defaultAcct, respHeaders, nowMs) {
  const limits = [];
  const seen = new Set();
  const pushEntry = (entry) => {
    if (!entry) return;
    const key = entry.name.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    limits.push(entry);
  };

  const sources = [
    defaultAcct?.rate_limits,
    defaultAcct?.limits,
    defaultAcct?.entitlement?.rate_limits,
    json?.rate_limits,
    json?.limits,
  ];
  for (const src of sources) {
    if (!src || typeof src !== "object") continue;
    if (Array.isArray(src)) {
      for (const item of src) {
        pushEntry(normalizeRateLimitEntry(item?.name || item?.model || item?.window || "quota", item, nowMs));
      }
    } else {
      for (const [k, v] of Object.entries(src)) {
        if (v && typeof v === "object") {
          pushEntry(normalizeRateLimitEntry(k, v, nowMs));
        }
      }
    }
  }

  const reqLimit = Number(readHeaderValue(respHeaders, "x-ratelimit-limit-requests") || NaN);
  const reqRem = Number(readHeaderValue(respHeaders, "x-ratelimit-remaining-requests") || NaN);
  const reqReset = readHeaderValue(respHeaders, "x-ratelimit-reset-requests");
  if (Number.isFinite(reqLimit) || Number.isFinite(reqRem) || reqReset) {
    pushEntry(
      normalizeRateLimitEntry(
        "requests",
        {
          limit: Number.isFinite(reqLimit) ? reqLimit : undefined,
          remaining: Number.isFinite(reqRem) ? reqRem : undefined,
          reset_at: reqReset || undefined,
        },
        nowMs
      )
    );
  }

  const tokLimit = Number(readHeaderValue(respHeaders, "x-ratelimit-limit-tokens") || NaN);
  const tokRem = Number(readHeaderValue(respHeaders, "x-ratelimit-remaining-tokens") || NaN);
  const tokReset = readHeaderValue(respHeaders, "x-ratelimit-reset-tokens");
  if (Number.isFinite(tokLimit) || Number.isFinite(tokRem) || tokReset) {
    pushEntry(
      normalizeRateLimitEntry(
        "tokens",
        {
          limit: Number.isFinite(tokLimit) ? tokLimit : undefined,
          remaining: Number.isFinite(tokRem) ? tokRem : undefined,
          reset_at: tokReset || undefined,
        },
        nowMs
      )
    );
  }

  return limits;
}

function buildCooldownInfo(sessionCooldownUntilMs, headerRetryAfterMs, nowMs, reason = "") {
  const sessionUntil = Number(sessionCooldownUntilMs) || 0;
  const headerUntil = headerRetryAfterMs > 0 ? nowMs + headerRetryAfterMs : 0;
  const untilMs = Math.max(sessionUntil, headerUntil);
  const active = untilMs > nowMs;
  return {
    cooldownUntilMs: active ? untilMs : 0,
    cooldown: {
      active,
      untilMs: active ? untilMs : 0,
      remainingMs: active ? Math.max(0, untilMs - nowMs) : 0,
      reason: active ? reason || (headerUntil >= sessionUntil ? "rate_limited" : "cooldown") : "",
    },
  };
}

async function fetchChatGptWebUsage(session, opts = {}) {
  const fetchImpl = opts.fetchImpl || fetch;
  const nowMs = typeof opts.now === "function" ? opts.now() : Date.now();
  if (!session?.accessToken && !session?.cookieHeader) return null;
  const fallbackPlanType = String(session?.planType || "").trim();
  const baseCooldown = buildCooldownInfo(session?.cooldownUntilMs, 0, nowMs);
  try {
    const headers = {
      Accept: "application/json",
      "User-Agent": CHROME_USER_AGENT,
      ...BRAVE_CLIENT_HINT_HEADERS,
      Origin: "https://chatgpt.com",
      Referer: "https://chatgpt.com/",
      "oai-device-id": session.oaiDeviceId || crypto.randomUUID(),
      "oai-language": "en-US",
    };
    if (session.accessToken) headers.Authorization = `Bearer ${session.accessToken}`;
    if (session.cookieHeader) headers.Cookie = session.cookieHeader;
    const fetchOpts = { method: "GET", headers };
    if (typeof AbortSignal?.timeout === "function") {
      fetchOpts.signal = AbortSignal.timeout(8_000);
    }
    const resp = await fetchImpl(opts.accountsCheckUrl || CHATGPT_ACCOUNTS_CHECK_URL, fetchOpts);
    if (!resp) {
      return {
        ok: false,
        status: "error",
        httpStatus: 0,
        planType: fallbackPlanType,
        isActive: true,
        expiresAt: null,
        rateLimited: baseCooldown.cooldown.active,
        rateLimits: [],
        remainingFraction: null,
        remainingPercent: null,
        resetAt: null,
        cooldownUntilMs: baseCooldown.cooldownUntilMs,
        cooldown: baseCooldown.cooldown,
        error: "No response from ChatGPT usage endpoint.",
        fetchedAt: new Date(nowMs).toISOString(),
      };
    }

    const httpStatus = Number(resp.status) || 0;
    const retryAfterMs = parseResetDurationMs(readHeaderValue(resp.headers, "retry-after"), nowMs);

    if (httpStatus === 429) {
      const effectiveRetryMs = retryAfterMs > 0 ? retryAfterMs : DEFAULT_COOLDOWN_MS;
      const cd = buildCooldownInfo(session?.cooldownUntilMs, effectiveRetryMs, nowMs, "rate_limited");
      const rateLimits = extractChatGptRateLimits(null, null, resp.headers, nowMs);
      return {
        ok: false,
        status: "rate_limited",
        httpStatus: 429,
        planType: fallbackPlanType,
        isActive: true,
        expiresAt: null,
        rateLimited: true,
        rateLimits,
        remainingFraction: 0,
        remainingPercent: 0,
        resetAt: cd.cooldownUntilMs > 0 ? new Date(cd.cooldownUntilMs).toISOString() : null,
        cooldownUntilMs: cd.cooldownUntilMs,
        cooldown: cd.cooldown,
        error: "ChatGPT rate limit reached (HTTP 429).",
        fetchedAt: new Date(nowMs).toISOString(),
      };
    }

    if (httpStatus === 401 || httpStatus === 403) {
      return {
        ok: false,
        status: "unauthorized",
        httpStatus,
        planType: fallbackPlanType,
        isActive: false,
        expiresAt: null,
        rateLimited: baseCooldown.cooldown.active,
        rateLimits: [],
        remainingFraction: null,
        remainingPercent: null,
        resetAt: null,
        cooldownUntilMs: baseCooldown.cooldownUntilMs,
        cooldown: baseCooldown.cooldown,
        error: `ChatGPT session unauthorized (HTTP ${httpStatus}).`,
        fetchedAt: new Date(nowMs).toISOString(),
      };
    }

    if (!resp.ok) {
      return {
        ok: false,
        status: "error",
        httpStatus,
        planType: fallbackPlanType,
        isActive: true,
        expiresAt: null,
        rateLimited: baseCooldown.cooldown.active,
        rateLimits: [],
        remainingFraction: null,
        remainingPercent: null,
        resetAt: null,
        cooldownUntilMs: baseCooldown.cooldownUntilMs,
        cooldown: baseCooldown.cooldown,
        error: `ChatGPT usage check failed (HTTP ${httpStatus}).`,
        fetchedAt: new Date(nowMs).toISOString(),
      };
    }

    const json = await resp.json();
    const defaultAcct = json?.accounts?.default || Object.values(json?.accounts || {})[0] || {};
    const ent = defaultAcct?.entitlement || {};
    const planType = String(ent.subscription_plan || defaultAcct?.account?.plan_type || fallbackPlanType || "").trim();
    const isActive = ent.has_active_subscription !== false && !defaultAcct?.account?.is_deactivated;
    const expiresAt = typeof ent.expires_at === "string" && ent.expires_at.trim() ? ent.expires_at.trim() : null;
    const rateLimits = extractChatGptRateLimits(json, defaultAcct, resp.headers, nowMs);
    const exhaustedLimit = rateLimits.find(
      (r) => (r.remaining !== null && r.remaining <= 0) || (r.remainingFraction !== null && r.remainingFraction <= 0)
    );
    const limitCooldownMs = exhaustedLimit?.resetInMs > 0 ? exhaustedLimit.resetInMs : retryAfterMs;
    const cd = buildCooldownInfo(
      session?.cooldownUntilMs,
      limitCooldownMs,
      nowMs,
      exhaustedLimit ? "rate_limited" : ""
    );
    const primaryLimit = rateLimits.find((r) => r.remainingFraction !== null) || rateLimits[0] || null;
    const rateLimited = Boolean(exhaustedLimit || cd.cooldown.active);

    return {
      ok: true,
      status: rateLimited ? "rate_limited" : "ok",
      httpStatus: httpStatus || 200,
      planType,
      isActive,
      expiresAt,
      rateLimited,
      rateLimits,
      remainingFraction: primaryLimit?.remainingFraction ?? null,
      remainingPercent: primaryLimit?.remainingPercent ?? null,
      resetAt: primaryLimit?.resetAt || (cd.cooldownUntilMs > 0 ? new Date(cd.cooldownUntilMs).toISOString() : null),
      cooldownUntilMs: cd.cooldownUntilMs,
      cooldown: cd.cooldown,
      error: null,
      fetchedAt: new Date(nowMs).toISOString(),
    };
  } catch (err) {
    return {
      ok: false,
      status: "error",
      httpStatus: 0,
      planType: fallbackPlanType,
      isActive: true,
      expiresAt: null,
      rateLimited: baseCooldown.cooldown.active,
      rateLimits: [],
      remainingFraction: null,
      remainingPercent: null,
      resetAt: null,
      cooldownUntilMs: baseCooldown.cooldownUntilMs,
      cooldown: baseCooldown.cooldown,
      error: String(err?.message || "ChatGPT usage request failed."),
      fetchedAt: new Date(nowMs).toISOString(),
    };
  }
}

function solveChatGptSentinelPow(seed, difficulty) {
  const s = String(seed || "");
  const diff = String(difficulty || "0");
  const diffLen = diff.length;
  const dateStr = new Date().toString();
  const randVal = Math.random();
  // Pre-serialize static JSON segments around index 3 (counter) and index 9 (elapsed ms)
  // to avoid rebuilding and JSON.stringify-ing the 16-element array on every iteration.
  const prefix = `[3000,${JSON.stringify(dateStr)},4294705152,`;
  const middle = `,${JSON.stringify(CHROME_USER_AGENT)},"","","en-US","en-US",`;
  const suffix = `,"webkitGetUserMedia","location","ontouchstart",28,${JSON.stringify(randVal)},0]`;
  const t0 = Date.now();
  let elapsed = 0;
  let lastJson = "";
  for (let i = 0; i < 400000; i += 1) {
    if ((i & 63) === 0) elapsed = Date.now() - t0;
    lastJson = `${prefix}${i}${middle}${elapsed}${suffix}`;
    const b64 = Buffer.from(lastJson).toString("base64");
    const h = crypto.createHash("sha3-512").update(s + b64).digest("hex");
    if (h.slice(0, diffLen) <= diff) return `gAAAAAB${b64}`;
  }
  return `gAAAAABwQ8Lk5FbGpA2NcR9dShT6gYjU7VxZ4D${Buffer.from(lastJson).toString("base64")}`;
}

async function fetchChatGptSentinelHeaders(accessToken, cookieHeader, oaiDid) {
  const initPow = solveChatGptSentinelPow(`0.${Math.random()}`, "0");
  const bodyBuf = Buffer.from(JSON.stringify({ p: initPow }), "utf8");
  const sentinelJson = await new Promise((resolve) => {
    const req = https.request(
      {
        hostname: "chatgpt.com",
        port: 443,
        path: "/backend-api/sentinel/chat-requirements",
        method: "POST",
        agent: CHATGPT_HTTPS_AGENT,
        headers: {
          "Content-Type": "application/json",
          "Content-Length": String(bodyBuf.length),
          Authorization: `Bearer ${accessToken}`,
          ...(cookieHeader ? { Cookie: cookieHeader } : {}),
          "oai-device-id": oaiDid,
          "oai-language": "en-US",
          "User-Agent": CHROME_USER_AGENT,
          ...BRAVE_CLIENT_HINT_HEADERS,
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

function normalizeChatGptThinkingEffort(thinkingLevel) {
  const norm = String(thinkingLevel || "").trim().toLowerCase();
  if (!norm) return "";
  if (norm === "light" || norm === "standard" || norm === "extended" || norm === "heavy") return norm;
  if (norm === "off" || norm === "none" || norm === "disabled") return "none";
  if (norm === "max" || norm === "xhigh" || norm === "deep") return "xhigh";
  if (norm === "low" || norm === "medium" || norm === "high") return norm;
  return "";
}

function safeJsonStringify(value, fallback = "{}") {
  try {
    return JSON.stringify(value ?? {});
  } catch {
    return fallback;
  }
}

function normalizeChatGptModelSlug(rawModel) {
  let clean = String(rawModel || "").trim();
  clean = clean.replace(/^models\//i, "");
  clean = clean.replace(/^(?:persona:)?[^@]+@chatgpt:/i, "");
  clean = clean.replace(/^chatgpt:/i, "");
  clean = clean.replace(/@(?:off|none|low|light|medium|standard|high|extended|heavy|max|xhigh|deep)$/i, "");
  clean = clean.trim();
  return clean || "gpt-6.3-astra";
}

function extractChatGptSystemText(target) {
  const sys = target?.systemInstruction ?? target?.system_instruction;
  if (!sys) return "";
  if (typeof sys === "string") return sys.trim();
  if (typeof sys.text === "string") return sys.text.trim();
  if (Array.isArray(sys.parts)) {
    return sys.parts
      .filter((p) => p && typeof p.text === "string" && p.text.trim())
      .map((p) => p.text)
      .join("\n\n");
  }
  return "";
}

function extractChatGptPartsText(parts) {
  if (!Array.isArray(parts)) return [];
  const chunks = [];
  for (const p of parts) {
    if (!p || typeof p !== "object") continue;
    if (typeof p.text === "string" && !p.thought && p.text.trim()) {
      chunks.push(p.text);
    }
    const fc = p.functionCall || p.function_call;
    if (fc && fc.name) {
      chunks.push(`[Tool call (${fc.name})]: ${safeJsonStringify(fc.args)}`);
    }
    const fr = p.functionResponse || p.function_response;
    if (fr && fr.name) {
      chunks.push(`[Tool result (${fr.name})]: ${safeJsonStringify(fr.response)}`);
    }
    const inline = p.inlineData || p.inline_data;
    if (inline && (inline.mimeType || inline.mime_type)) {
      chunks.push(`[Attachment: ${String(inline.mimeType || inline.mime_type)}]`);
    }
    const fileData = p.fileData || p.file_data;
    if (fileData && (fileData.mimeType || fileData.mime_type || fileData.fileUri || fileData.file_uri)) {
      chunks.push(`[File: ${String(fileData.mimeType || fileData.mime_type || fileData.fileUri || fileData.file_uri)}]`);
    }
  }
  return chunks;
}

function sanitizeChatGptPromptText(text) {
  const clean = String(text || "").replace(/\u0000/g, "");
  return clean.trim().length > 0 ? clean : " ";
}

function translateGeminiToChatGptRequest(parsed, modelOverride = null, stickyCtx = null, thinkingLevel = "", opts = {}) {
  const target = parsed?.request || parsed || {};
  const contents = Array.isArray(target.contents)
    ? toolCompat.stripCrossProviderSignatures(target.contents)
    : [];
  const sysText = extractChatGptSystemText(target);
  const stickyConvId = typeof stickyCtx?.conversationId === "string" ? stickyCtx.conversationId.trim() : "";
  const stickyParentId = typeof stickyCtx?.parentMessageId === "string" ? stickyCtx.parentMessageId.trim() : "";
  const hasValidSticky = Boolean(stickyConvId && stickyParentId);

  let userPrompt = "";
  if (hasValidSticky && contents.length > 0) {
    for (let i = contents.length - 1; i >= 0; i -= 1) {
      const chunks = extractChatGptPartsText(contents[i]?.parts);
      if (chunks.length > 0) {
        userPrompt = chunks.join("\n");
        break;
      }
    }
    userPrompt = sanitizeChatGptPromptText(userPrompt);
  } else {
    const transcript = [];
    if (sysText) transcript.push(`System:\n${sysText}`);
    for (const entry of contents) {
      const role = String(entry?.role || "user").toLowerCase() === "model" ? "Assistant" : "User";
      const chunks = extractChatGptPartsText(entry?.parts);
      if (chunks.length > 0) transcript.push(`${role}:\n${chunks.join("\n")}`);
    }
    userPrompt = sanitizeChatGptPromptText(transcript.join("\n\n"));
  }

  const model = normalizeChatGptModelSlug(modelOverride || parsed?.model || "gpt-6.3-astra");
  const tzOffset = new Date().getTimezoneOffset();
  const payload = {
    action: "next",
    messages: [
      {
        id: crypto.randomUUID(),
        author: { role: "user" },
        content: { content_type: "text", parts: [userPrompt] },
        metadata: {},
      },
    ],
    parent_message_id: hasValidSticky ? stickyParentId : crypto.randomUUID(),
    model,
    timezone_offset_min: Number.isFinite(tzOffset) ? Math.trunc(tzOffset) : 0,
    history_and_training_disabled: false,
  };
  if (hasValidSticky) payload.conversation_id = stickyConvId;
  const catalogEntry = FALLBACK_CHATGPT_MODELS.find(
    (m) => m.id.toLowerCase() === model.toLowerCase()
  );
  if (
    opts?.omitThinkingEffort ||
    (catalogEntry &&
      (!catalogEntry.configurableThinkingEffort ||
        !Array.isArray(catalogEntry.thinkingEfforts) ||
        catalogEntry.thinkingEfforts.length === 0))
  ) {
    // Model does not accept configurable thinking_effort (e.g. gpt-6-luna) or retry stripped it.
  } else {
    let candidate = String(thinkingLevel || "").trim().toLowerCase();
    if (catalogEntry && Array.isArray(catalogEntry.thinkingEfforts) && catalogEntry.thinkingEfforts.length > 0) {
      const allowed = catalogEntry.thinkingEfforts.map((e) => String(e).toLowerCase());
      if (!candidate || !allowed.includes(candidate)) {
        if (candidate === "low" && allowed.includes("light")) {
          candidate = "light";
        } else if (candidate === "low" && allowed.includes("standard")) {
          candidate = "standard";
        } else if (candidate === "medium" && allowed.includes("standard")) {
          candidate = "standard";
        } else if ((candidate === "max" || candidate === "xhigh") && allowed.includes("heavy")) {
          candidate = "heavy";
        } else if ((candidate === "high" || candidate === "max" || candidate === "xhigh") && allowed.includes("extended")) {
          candidate = "extended";
        } else if (candidate === "off" && allowed.includes("none")) {
          candidate = "none";
        } else if (candidate === "max" && allowed.includes("xhigh")) {
          candidate = "xhigh";
        } else if (candidate === "max" && allowed.includes("high")) {
          candidate = "high";
        } else if (catalogEntry.defaultThinkingLevel && allowed.includes(catalogEntry.defaultThinkingLevel.toLowerCase())) {
          candidate = catalogEntry.defaultThinkingLevel.toLowerCase();
        } else {
          candidate = allowed[0];
        }
      }
    } else if (!candidate) {
      candidate = String(catalogEntry?.defaultThinkingLevel || "").trim().toLowerCase();
    }
    const rawEffort = normalizeChatGptThinkingEffort(candidate);
    if (rawEffort) {
      payload.thinking_effort = rawEffort;
    }
  }
  return payload;
}

function createChatGptProviderManager({
  storePath = getDefaultChatGptAccountsPath(),
  cosDirs = getCosConfigDirs(),
  usageLogPath = getDefaultUsageLogPath(),
  fetchImpl = fetch,
  now = () => Date.now(),
  autoSyncCos = true,
} = {}) {
  let cachedCatalog = cloneFallbackChatGptModels();
  let lastCosSyncAtMs = 0;
  let lastCosMtimeMs = 0;
  let loginState = { status: "idle", message: "", browserProfileDir: "" };
  let refreshModelsInFlight = null;
  const refreshSessionInFlightById = new Map();

  let _storeCache = null;

  function readStore() {
    let sig = "missing";
    try {
      const st = fs.statSync(storePath);
      if (st.isFile()) sig = `${st.mtimeMs}:${st.size}`;
    } catch {}
    if (_storeCache && _storeCache.sig === sig) {
      return {
        version: 1,
        activeId: _storeCache.store.activeId,
        accounts: _storeCache.store.accounts.map((a) => ({ ...a })),
      };
    }
    let store = { version: 1, activeId: "", accounts: [] };
    if (sig !== "missing") {
      try {
        const parsed = JSON.parse(fs.readFileSync(storePath, "utf8"));
        if (parsed && typeof parsed === "object" && Array.isArray(parsed.accounts)) {
          store = {
            version: 1,
            activeId: typeof parsed.activeId === "string" ? parsed.activeId : "",
            accounts: parsed.accounts.filter((a) => a && typeof a === "object" && a.id),
          };
        }
      } catch {}
    }
    _storeCache = { sig, store };
    return {
      version: 1,
      activeId: store.activeId,
      accounts: store.accounts.map((a) => ({ ...a })),
    };
  }

  function writeStore(store) {
    const clean = {
      version: 1,
      activeId: store.activeId || "",
      accounts: Array.isArray(store.accounts) ? store.accounts : [],
    };
    _storeCache = null;
    writeJsonFileAtomic0600(storePath, clean);
    syncAccountsToCosStorage(clean.accounts, cosDirs);
    return clean;
  }

  function makeId(seed) {
    return `cg_${md5Hex(`chatgpt:${seed}`).slice(0, 12)}`;
  }

  function syncActive(store) {
    if (store.activeId && !store.accounts.some((a) => a.id === store.activeId && a.inPool !== false)) {
      store.activeId = store.accounts.find((a) => a.inPool !== false)?.id || "";
    }
    if (!store.activeId && store.accounts.length > 0) {
      store.activeId = store.accounts.find((a) => a.inPool !== false)?.id || "";
    }
  }

  function sanitizeAccount(a, activeId) {
    return {
      id: a.id,
      label: a.label || a.email || a.id,
      email: a.email || "",
      planType: a.planType || "",
      source: a.source || "agentic-patches",
      authMode: a.accessToken ? "oauth" : "cookie",
      inPool: a.inPool !== false,
      active: a.inPool !== false && a.id === activeId,
      cooldownUntilMs: Number(a.cooldownUntilMs) || 0,
      hasToken: Boolean(a.accessToken || a.cookieHeader),
      usage: a.usage || null,
      updatedAtMs: Number(a.updatedAtMs) || 0,
    };
  }

  function addOrUpdateSession({
    label = "",
    email = "",
    accessToken = "",
    cookieHeader = "",
    planType = "",
    source = "agentic-patches",
    oaiDeviceId = "",
    setActive = true,
    usage = null,
  } = {}) {
    const cleanTok = String(accessToken || "").trim();
    const cleanCookie = String(cookieHeader || "").trim();
    if (!cleanTok && !cleanCookie) {
      const err = new Error("ChatGPT access token or cookie header is required.");
      err.statusCode = 400;
      throw err;
    }
    const store = readStore();
    const seed = email || (source === "chat-on-steroids" ? "cos-primary" : cleanTok || cleanCookie);
    const id = makeId(seed);
    const idx = store.accounts.findIndex(
      (a) => a.id === id || (source === "chat-on-steroids" && a.source === "chat-on-steroids") || (email && a.email && a.email.toLowerCase() === email.toLowerCase())
    );
    const prev = idx >= 0 ? store.accounts[idx] : null;
    const record = {
      id: prev ? prev.id : id,
      label: String(label || "").trim() || email || prev?.label || (source === "chat-on-steroids" ? "ChatGPT (COS)" : "ChatGPT Account"),
      email: String(email || prev?.email || "").trim(),
      planType: String(planType || prev?.planType || "").trim(),
      source,
      accessToken: cleanTok || prev?.accessToken || "",
      cookieHeader: cleanCookie || prev?.cookieHeader || "",
      oaiDeviceId: oaiDeviceId || prev?.oaiDeviceId || crypto.randomUUID(),
      inPool: prev ? prev.inPool !== false : true,
      cooldownUntilMs: prev ? Number(prev.cooldownUntilMs) || 0 : 0,
      usage: usage || prev?.usage || null,
      updatedAtMs: now(),
    };
    if (idx >= 0) store.accounts[idx] = record;
    else store.accounts.push(record);
    if (setActive || !store.activeId) store.activeId = record.id;
    syncActive(store);
    writeStore(store);
    return sanitizeAccount(record, store.activeId);
  }

  function syncFromCos({ force = false } = {}) {
    const nowMs = now();
    if (!force && nowMs - lastCosSyncAtMs < COS_SYNC_THROTTLE_MS) return null;
    lastCosSyncAtMs = nowMs;
    const latestMtimeMs = getCosCookiesLatestMtimeMs(cosDirs);
    if (latestMtimeMs <= 0) return null;
    if (!force && latestMtimeMs <= lastCosMtimeMs) return null;
    const extracted = readCosCookiesSafe(cosDirs);
    if (!extracted || !extracted.cookieHeader) return null;
    if (!force && extracted.mtimeMs <= lastCosMtimeMs) return null;
    lastCosMtimeMs = Math.max(latestMtimeMs, extracted.mtimeMs);
    return addOrUpdateSession({
      label: "ChatGPT (COS)",
      cookieHeader: extracted.cookieHeader,
      source: "chat-on-steroids",
      setActive: false,
    });
  }

  if (autoSyncCos) {
    try {
      syncFromCos({ force: false });
    } catch {}
  }

  function listAccounts() {
    if (autoSyncCos) {
      try {
        syncFromCos({ force: false });
      } catch {}
    }
    const store = readStore();
    syncActive(store);
    const accounts = store.accounts.map((a) => sanitizeAccount(a, store.activeId));
    return {
      connected: accounts.some((a) => a.inPool !== false && a.hasToken),
      activeAccountId: store.activeId || "",
      accounts,
      catalog: cachedCatalog,
    };
  }

  function setActiveAccount(id) {
    const store = readStore();
    const target = store.accounts.find((a) => a.id === id);
    if (!target) {
      const err = new Error("ChatGPT account not found.");
      err.statusCode = 404;
      throw err;
    }
    target.inPool = true;
    store.activeId = target.id;
    writeStore(store);
    return listAccounts();
  }

  function setAccountInPool(id, inPool) {
    const store = readStore();
    const target = store.accounts.find((a) => a.id === id);
    if (!target) {
      const err = new Error("ChatGPT account not found.");
      err.statusCode = 404;
      throw err;
    }
    target.inPool = Boolean(inPool);
    syncActive(store);
    writeStore(store);
    return listAccounts();
  }

  function removeAccount(id) {
    const store = readStore();
    const idx = store.accounts.findIndex((a) => a.id === id);
    if (idx < 0) return listAccounts();
    store.accounts.splice(idx, 1);
    syncActive(store);
    writeStore(store);
    return listAccounts();
  }

  function markCooldown(id, durationMs = DEFAULT_COOLDOWN_MS) {
    const store = readStore();
    const target = store.accounts.find((a) => a.id === id);
    if (!target) return;
    target.cooldownUntilMs = now() + Math.max(5_000, durationMs);
    writeStore(store);
  }

  function getCandidates() {
    const store = readStore();
    const nowMs = now();
    const pooled = store.accounts.filter((a) => a.inPool !== false && (a.accessToken || a.cookieHeader));
    const ordered = [];
    const active = pooled.find((a) => a.id === store.activeId);
    if (active) ordered.push(active);
    for (const a of pooled) {
      if (a.id !== store.activeId) ordered.push(a);
    }
    const ready = ordered.filter((a) => (Number(a.cooldownUntilMs) || 0) <= nowMs);
    return (ready.length > 0 ? ready : ordered).map((a) => ({ ...a }));
  }

  function getAllCredentialedAccounts() {
    const store = readStore();
    return store.accounts
      .filter((a) => a && (a.accessToken || a.cookieHeader))
      .map((a) => ({ ...a }));
  }

  async function refreshAccountSession(id) {
    const existing = refreshSessionInFlightById.get(id);
    if (existing) return existing;
    const task = (async () => {
      try {
        const snapshot = readStore();
        const acct = snapshot.accounts.find((a) => a.id === id);
        if (!acct || !acct.cookieHeader) return null;
        const sess = await fetchChatGptAuthSession(acct.cookieHeader, { fetchImpl });
        if (!sess?.accessToken) return acct;
        const usage = await fetchChatGptWebUsage(
          { ...acct, accessToken: sess.accessToken },
          { fetchImpl }
        );
        const freshStore = readStore();
        const target = freshStore.accounts.find((a) => a.id === id);
        if (!target) return null;
        target.accessToken = sess.accessToken;
        if (sess.email) target.email = sess.email;
        if (sess.name && (!target.label || target.label.startsWith("ChatGPT"))) target.label = sess.name;
        if (usage && (usage.ok !== false || usage.rateLimited)) {
          target.usage = usage;
          if (usage.planType) target.planType = usage.planType;
          if (usage.rateLimited && usage.cooldownUntilMs > (Number(target.cooldownUntilMs) || 0)) {
            target.cooldownUntilMs = usage.cooldownUntilMs;
          }
        }
        target.updatedAtMs = now();
        writeStore(freshStore);
        return { ...target };
      } finally {
        if (refreshSessionInFlightById.get(id) === task) {
          refreshSessionInFlightById.delete(id);
        }
      }
    })();
    refreshSessionInFlightById.set(id, task);
    return task;
  }

  async function refreshModels() {
    if (refreshModelsInFlight) return refreshModelsInFlight;
    const task = (async () => {
      try {
        const candidates = getCandidates();
        const acct = candidates[0] || null;
        const models = await fetchChatGptModels(acct, { cosDirs, fetchImpl });
        if (models.length > 0) cachedCatalog = models;
        return cachedCatalog;
      } finally {
        if (refreshModelsInFlight === task) {
          refreshModelsInFlight = null;
        }
      }
    })();
    refreshModelsInFlight = task;
    return task;
  }

  let activeBrowserLogin = null;

  function findBrowserProfileCookiePaths(profileDir = "") {
    const paths = [];
    if (profileDir) {
      paths.push(path.join(profileDir, "Default", "Cookies"));
      paths.push(path.join(profileDir, "Cookies"));
    }
    try {
      const rba = require("./realBrowserAuth.js");
      const defaultDir = rba.resolveBrowserAuthProfileDir("chatgpt");
      paths.push(path.join(defaultDir, "Default", "Cookies"));
      paths.push(path.join(defaultDir, "Cookies"));
    } catch {}
    const legacyDir = path.join(getAgenticConfigDir(), "chatgpt-browser-profile");
    paths.push(path.join(legacyDir, "Default", "Cookies"));
    paths.push(path.join(legacyDir, "Cookies"));
    for (const cosDb of findCosCookieDbPaths(cosDirs)) {
      if (!paths.includes(cosDb)) paths.push(cosDb);
    }
    return [...new Set(paths)].filter((p) => {
      try {
        return fs.existsSync(p) && fs.statSync(p).isFile();
      } catch {
        return false;
      }
    });
  }

  async function importBrowserSession({
    cookieDbPath = "",
    cookieHeader = "",
    accessToken = "",
    email = "",
    label = "",
    source = "chatgpt-browser",
    setActive = true,
  } = {}) {
    let resolvedCookieHeader = String(cookieHeader || "").trim();
    let resolvedToken = String(accessToken || "").trim();
    let resolvedEmail = String(email || "").trim();
    let oaiDeviceId = "";

    if (!resolvedCookieHeader && !resolvedToken) {
      const candidates = cookieDbPath
        ? [cookieDbPath]
        : findBrowserProfileCookiePaths(activeBrowserLogin?.profileDir || "");
      for (const dbPath of candidates) {
        const read = readCosCookiesSafe(dbPath);
        if (read && (read.cookieHeader || read.oaiDeviceId)) {
          resolvedCookieHeader = read.cookieHeader || "";
          oaiDeviceId = read.oaiDeviceId || "";
          if (resolvedCookieHeader) break;
        }
      }
    }

    if (!resolvedCookieHeader && !resolvedToken) {
      const err = new Error(
        "No signed-in ChatGPT session cookies found. Sign in to https://chatgpt.com/ in the browser session first."
      );
      err.statusCode = 404;
      throw err;
    }

    if (resolvedCookieHeader && (!resolvedToken || !resolvedEmail)) {
      const sessionInfo = await fetchChatGptAuthSession(resolvedCookieHeader, { fetchImpl }).catch(() => null);
      if (sessionInfo) {
        if (!resolvedToken && sessionInfo.accessToken) resolvedToken = sessionInfo.accessToken;
        if (!resolvedEmail && sessionInfo.email) resolvedEmail = sessionInfo.email;
      }
    }

    if (!resolvedToken && !resolvedCookieHeader) {
      const err = new Error("ChatGPT browser session is not authenticated. Sign in to https://chatgpt.com/ first.");
      err.statusCode = 401;
      throw err;
    }

    const account = addOrUpdateSession({
      label: label || resolvedEmail || "ChatGPT Web",
      email: resolvedEmail,
      accessToken: resolvedToken,
      cookieHeader: resolvedCookieHeader,
      oaiDeviceId,
      source,
      setActive,
    });
    const catalog = await refreshModels().catch(() => cachedCatalog);
    return { ok: true, account, email: account.email, backend: "chatgpt", catalog };
  }

  async function startBrowserLogin({ headless = true, openBrowser = true } = {}) {
    const rba = require("./realBrowserAuth.js");
    const profileDir = rba.resolveBrowserAuthProfileDir("chatgpt");
    fs.mkdirSync(profileDir, { recursive: true, mode: 0o700 });
    const state = crypto.randomBytes(16).toString("hex");
    const sessionId = crypto.randomBytes(12).toString("hex");
    let browserHandle = null;
    let cdpBaseUrl = "";
    let launchError = "";
    if (openBrowser && typeof rba.ensureProviderBrowserSession === "function") {
      try {
        browserHandle = await rba.ensureProviderBrowserSession({
          provider: "chatgpt",
          startUrl: "https://chatgpt.com/",
          headless: Boolean(headless),
          profileDir,
        });
        cdpBaseUrl = browserHandle?.cdpBaseUrl || "";
      } catch (err) {
        launchError = String(err?.message || err);
      }
    }
    const instructions = headless
      ? "Checking persistent headless ChatGPT Web session (chatgpt.com). If not signed in yet, click Open Visible Browser Window to complete sign-in."
      : "Sign in to ChatGPT at chatgpt.com in the opened browser window. Antigravity will capture your session automatically.";
    activeBrowserLogin = {
      state,
      sessionId,
      headless: Boolean(headless),
      profileDir,
      cdpBaseUrl,
      browserHandle,
      status: launchError ? "error" : "pending",
      email: "",
      account: null,
      error: launchError,
      checking: false,
      createdAt: now(),
    };
    loginState = {
      ok: !launchError,
      status: launchError ? "browser_unavailable" : "browser_login",
      mode: "browser_session",
      backend: "chatgpt",
      headless: Boolean(headless),
      state,
      sessionId,
      cdpBaseUrl,
      browserProfileDir: profileDir,
      authUrl: "https://chatgpt.com/",
      instructions: launchError || instructions,
      message: launchError || instructions,
    };
    return loginState;
  }

  function pollBrowserLogin(params = {}) {
    const state = String(params?.state || "").trim();
    const sessionId = String(params?.sessionId || "").trim();
    const session =
      activeBrowserLogin &&
      ((!state && !sessionId) ||
        (state && activeBrowserLogin.state === state) ||
        (sessionId && activeBrowserLogin.sessionId === sessionId))
        ? activeBrowserLogin
        : null;

    if (!session) {
      try {
        const synced = syncFromCos({ force: true });
        if (synced) {
          loginState = { status: "complete", email: synced.email || "", account: synced, message: "Synced ChatGPT session." };
          return loginState;
        }
      } catch {}
      return { ...loginState, ...listAccounts() };
    }

    if (session.status === "complete" || session.status === "error" || session.status === "cancelled") {
      return {
        status: session.status,
        mode: "browser_session",
        backend: "chatgpt",
        headless: session.headless,
        email: session.email || "",
        account: session.account || null,
        error: session.error || "",
        ...listAccounts(),
      };
    }

    if (!session.checking) {
      session.checking = true;
      const cookiePaths = findBrowserProfileCookiePaths(session.profileDir);
      let foundRead = null;
      for (const dbPath of cookiePaths) {
        const read = readCosCookiesSafe(dbPath);
        if (read && read.cookieHeader && /__Secure-next-auth\.session-token=/i.test(read.cookieHeader)) {
          foundRead = read;
          break;
        }
      }
      if (foundRead) {
        importBrowserSession({
          cookieHeader: foundRead.cookieHeader,
          source: "chatgpt-browser",
          setActive: true,
        })
          .then((res) => {
            session.status = "complete";
            session.email = res.email || "";
            session.account = res.account || null;
            session.checking = false;
            if (!session.headless && session.browserHandle && typeof session.browserHandle.close === "function") {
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
      mode: "browser_session",
      backend: "chatgpt",
      headless: session.headless,
      email: session.email || "",
      error: session.error || "",
      ...listAccounts(),
    };
  }

  function cancelBrowserLogin(params = {}) {
    if (activeBrowserLogin) {
      const state = String(params?.state || "").trim();
      const sessionId = String(params?.sessionId || "").trim();
      if (
        (!state && !sessionId) ||
        (state && activeBrowserLogin.state === state) ||
        (sessionId && activeBrowserLogin.sessionId === sessionId)
      ) {
        activeBrowserLogin.status = "cancelled";
        if (activeBrowserLogin.browserHandle && typeof activeBrowserLogin.browserHandle.close === "function") {
          activeBrowserLogin.browserHandle.close().catch(() => {});
        }
        activeBrowserLogin = null;
      }
    }
    loginState = { status: "cancelled", message: "Cancelled." };
    return { status: "cancelled" };
  }

  return {
    storePath,
    usageLogPath,
    syncFromCos,
    addOrUpdateSession,
    importBrowserSession,
    listAccounts,
    setActiveAccount,
    setAccountInPool,
    removeAccount,
    markCooldown,
    getCandidates,
    getAllCredentialedAccounts,
    refreshAccountSession,
    refreshModels,
    startBrowserLogin,
    pollBrowserLogin,
    cancelBrowserLogin,
  };
}

let chatGptBrowserQueue = Promise.resolve();
let chatGptCachedTargetId = "";

function cdpCallSimple(ws, method, params = {}, timeoutMs = 15_000) {
  const id = Math.floor(Math.random() * 1_000_000_000);
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      ws.removeEventListener("message", onMsg);
      reject(new Error(`CDP ${method} timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    const onMsg = (ev) => {
      let msg;
      try {
        msg = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (msg.id !== id || settled) return;
      settled = true;
      clearTimeout(timer);
      ws.removeEventListener("message", onMsg);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    };
    ws.addEventListener("message", onMsg);
    try {
      ws.send(JSON.stringify({ id, method, params }));
    } catch (err) {
      settled = true;
      clearTimeout(timer);
      ws.removeEventListener("message", onMsg);
      reject(err);
    }
  });
}

async function runChatGptBrowserConversationOnce({
  modelId = "gpt-6.3-astra",
  promptText = "",
  cdpBaseUrl = "",
  headless = true,
  timeoutMs = 90_000,
  abortSignal = null,
} = {}) {
  if (!String(promptText || "").trim()) {
    throw new Error("Cannot send empty prompt to ChatGPT Web browser session.");
  }
  const rba = require("./realBrowserAuth.js");
  const browserSess = await rba.ensureProviderBrowserSession({
    provider: "chatgpt",
    startUrl: "https://chatgpt.com/",
    headless: Boolean(headless),
    cdpBaseUrl,
  });
  const baseUrl = String(browserSess.cdpBaseUrl || "").replace(/\/+$/, "");
  const listResp = await fetch(`${baseUrl}/json/list`, {
    signal: typeof AbortSignal?.timeout === "function" ? AbortSignal.timeout(5000) : undefined,
  });
  if (!listResp.ok) throw new Error(`CDP /json/list returned HTTP ${listResp.status} at ${baseUrl}`);
  const targets = await listResp.json();
  let target =
    (chatGptCachedTargetId &&
      targets.find((t) => t.id === chatGptCachedTargetId && t.type === "page" && t.webSocketDebuggerUrl)) ||
    targets.find(
      (t) =>
        t.type === "page" &&
        typeof t.url === "string" &&
        t.url.startsWith("https://chatgpt.com") &&
        t.webSocketDebuggerUrl
    ) ||
    null;
  if (!target) {
    const createResp = await fetch(`${baseUrl}/json/new?about:blank`, { method: "PUT" });
    if (!createResp.ok) throw new Error(`CDP /json/new returned HTTP ${createResp.status}`);
    target = await createResp.json();
  }
  chatGptCachedTargetId = target.id || "";
  if (typeof WebSocket !== "function") {
    throw new Error("Node WebSocket client is unavailable for ChatGPT Web CDP session.");
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("ChatGPT Web CDP WebSocket connect timed out")), 10_000);
    ws.onopen = () => {
      clearTimeout(timer);
      resolve();
    };
    ws.onerror = (err) => {
      clearTimeout(timer);
      reject(new Error(`ChatGPT Web CDP WebSocket error: ${String(err?.message || "connection failed")}`));
    };
  });
  let onMsg = null;
  try {
    await cdpCallSimple(ws, "Network.enable");
    let genReqId = null;
    let genStatus = 0;
    let genDone = false;
    let genError = "";
    onMsg = (ev) => {
      let m;
      try {
        m = JSON.parse(typeof ev.data === "string" ? ev.data : String(ev.data));
      } catch {
        return;
      }
      if (
        m.method === "Network.requestWillBeSent" &&
        typeof m.params?.request?.url === "string" &&
        m.params.request.url.includes("/backend-api/conversation")
      ) {
        genReqId = m.params.requestId;
      } else if (m.method === "Network.responseReceived" && m.params?.requestId === genReqId) {
        genStatus = Number(m.params?.response?.status) || 0;
      } else if (m.method === "Network.loadingFinished" && m.params?.requestId === genReqId) {
        genDone = true;
      } else if (m.method === "Network.loadingFailed" && m.params?.requestId === genReqId) {
        genError = String(m.params?.errorText || "Network request failed");
        genDone = true;
      }
    };
    ws.addEventListener("message", onMsg);

    const navUrl = modelId ? `https://chatgpt.com/?model=${encodeURIComponent(modelId)}` : "https://chatgpt.com/";
    await cdpCallSimple(ws, "Page.navigate", { url: navUrl });
    const deadline = Date.now() + Math.max(10_000, timeoutMs);
    let ready = false;
    while (Date.now() < deadline) {
      if (abortSignal?.aborted) throw new Error("Request aborted");
      const check = await cdpCallSimple(ws, "Runtime.evaluate", {
        expression: `({ url: location.href, hasInput: !!document.querySelector('#prompt-textarea, textarea[data-id="root"], div[contenteditable="true"]#prompt-textarea') })`,
        returnByValue: true,
      });
      const v = check?.result?.value || {};
      if (/auth\.openai\.com|\/auth\/login/i.test(String(v.url || ""))) {
        throw new Error("ChatGPT Web browser session is not signed in. Sign in at chatgpt.com.");
      }
      if (v.hasInput) {
        ready = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!ready) throw new Error("Timed out waiting for chatgpt.com prompt input.");
    await new Promise((r) => setTimeout(r, 300));

    await cdpCallSimple(ws, "Runtime.evaluate", {
      expression: `(() => {
        const el = document.querySelector('#prompt-textarea, textarea[data-id="root"]');
        if (!el) return "none";
        el.focus();
        if (el.tagName === "TEXTAREA") {
          const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set;
          setter.call(el, ${JSON.stringify(promptText)});
          el.dispatchEvent(new Event("input", { bubbles: true }));
          return "textarea";
        }
        el.textContent = ${JSON.stringify(promptText)};
        el.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: ${JSON.stringify(promptText)} }));
        return "contenteditable";
      })()`,
      returnByValue: true,
    });
    await new Promise((r) => setTimeout(r, 250));
    await cdpCallSimple(ws, "Runtime.evaluate", {
      expression: `(() => {
        const btn = document.querySelector('button[data-testid="send-button"]:not([disabled]), button[aria-label*="Send" i]:not([disabled])');
        if (btn) { btn.click(); return "button"; }
        const el = document.querySelector('#prompt-textarea, textarea[data-id="root"]');
        if (el) { el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", code: "Enter", bubbles: true })); return "enter"; }
        return "none";
      })()`,
      returnByValue: true,
    });
    while (Date.now() < deadline && !genDone) {
      if (abortSignal?.aborted) throw new Error("Request aborted");
      await new Promise((r) => setTimeout(r, 200));
    }
    if (!genDone) throw new Error(`Timed out waiting for ChatGPT Web response (${modelId}).`);
    if (genError) throw new Error(`ChatGPT Web conversation failed: ${genError}`);
    const domRes = await cdpCallSimple(ws, "Runtime.evaluate", {
      expression: `(() => {
        const nodes = document.querySelectorAll('[data-message-author-role="assistant"] .markdown, [data-message-author-role="assistant"]');
        const last = nodes[nodes.length - 1];
        return last ? (last.innerText || last.textContent || "").trim() : "";
      })()`,
      returnByValue: true,
    });
    return {
      status: genStatus || 200,
      text: String(domRes?.result?.value || ""),
      modelVersion: modelId,
    };
  } finally {
    if (onMsg) {
      try { ws.removeEventListener("message", onMsg); } catch {}
    }
    try { ws.close(); } catch {}
  }
}

function executeChatGptBrowserConversation(opts) {
  const next = chatGptBrowserQueue.then(
    () => runChatGptBrowserConversationOnce(opts),
    () => runChatGptBrowserConversationOnce(opts)
  );
  chatGptBrowserQueue = next.catch(() => {});
  return next;
}

async function handleChatGptProxyRequest({
  reqUrl,
  reqObj,
  modelId,
  account,
  conversationId = "",
  workspaceDir = "",
  thinkingLevel = "",
  personaId = "",
  role = "direct",
  clientReq = null,
  res,
  usageLogPath = getDefaultUsageLogPath(),
  skipWriteOnStatus = [],
  onDebugError = null,
  httpsRequestImpl = https.request,
  sentinelHeadersImpl = fetchChatGptSentinelHeaders,
  browserGenerateImpl = null,
  attempt = 1,
} = {}) {
  const isStream = String(reqUrl || "").includes("streamGenerateContent");
  const token = String(account?.accessToken || "").trim();
  const cookieHeader = String(account?.cookieHeader || "").trim();
  const oaiDid = account?.oaiDeviceId || crypto.randomUUID();
  const resolvedModel = normalizeChatGptModelSlug(modelId || "gpt-6.3-astra");

  const emitDebugError = (info) => {
    if (typeof onDebugError !== "function") return null;
    try {
      return onDebugError(info) || null;
    } catch {
      return null;
    }
  };

  if (!token && !cookieHeader) {
    const errMsg = "ChatGPT account is not signed in.";
    if (!skipWriteOnStatus.includes(401)) {
      const ev = emitDebugError({
        statusCode: 401,
        code: "CHATGPT_UNAUTHORIZED",
        error: errMsg,
        detail: "",
        phase: "fatal",
        attempt,
        retryable: false,
      });
      res.writeHead(401, {
        "Content-Type": "application/json",
        ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
      });
      res.end(JSON.stringify({ error: errMsg }));
    }
    return { statusCode: 401, retryable: false, error: errMsg, detail: "" };
  }

  const stickyKey = conversationId ? `${account?.id || "default"}:${conversationId}` : "";
  const initialStickyCtx = stickyKey ? stickyThreads.get(stickyKey) || null : null;

  const runSingleRequest = async (payload, effectiveStickyCtx, is422Retry) => {
    const bodyBuf = Buffer.from(JSON.stringify(payload), "utf8");
    const sentinelHeaders = token && typeof sentinelHeadersImpl === "function"
      ? await sentinelHeadersImpl(token, cookieHeader, oaiDid)
      : {};

    return new Promise((resolve) => {
      let settled = false;
      const finish = (result) => {
        if (settled) return;
        settled = true;
        cleanupClose();
        resolve(result);
      };
      const req = httpsRequestImpl(
        CHATGPT_CONVERSATION_URL,
        {
          method: "POST",
          ...(httpsRequestImpl === https.request ? { agent: CHATGPT_HTTPS_AGENT } : {}),
          headers: {
            "Content-Type": "application/json",
            "Content-Length": String(bodyBuf.length),
            Accept: "text/event-stream",
            ...(token ? { Authorization: `Bearer ${token}` } : {}),
            ...(cookieHeader ? { Cookie: cookieHeader } : {}),
            "User-Agent": CHROME_USER_AGENT,
            ...BRAVE_CLIENT_HINT_HEADERS,
            Origin: "https://chatgpt.com",
            Referer: "https://chatgpt.com/",
            ...sentinelHeaders,
          },
          timeout: 120_000,
        },
        (upRes) => {
          const status = Number(upRes.statusCode) || 502;
          upRes.on("error", (err) => {
            const errStatus = status >= 400 ? status : 502;
            const errMsg = `ChatGPT upstream stream error: ${String(err?.message || err)}`;
            if (!res.headersSent && !res.writableEnded && !res.destroyed) {
              if (!skipWriteOnStatus.includes(errStatus)) {
                const ev = emitDebugError({
                  statusCode: errStatus,
                  code: "CHATGPT_STREAM_ERROR",
                  error: errMsg,
                  detail: String(err?.message || err),
                  phase: "stream",
                  attempt,
                  retryable: true,
                });
                res.writeHead(errStatus, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(JSON.stringify({ error: errMsg }));
              }
            } else {
              emitDebugError({
                statusCode: errStatus,
                code: "CHATGPT_STREAM_ERROR",
                error: errMsg,
                detail: String(err?.message || err),
                phase: "stream",
                attempt,
                retryable: false,
              });
              if (!res.writableEnded && !res.destroyed) {
                res.end();
              }
            }
            finish({
              statusCode: errStatus,
              retryable: !res.headersSent,
              streamError: true,
              error: errMsg,
              detail: String(err?.message || err),
            });
          });
          if (status < 200 || status >= 300) {
            const errChunks = [];
            upRes.on("data", (c) => errChunks.push(c));
            upRes.on("end", () => {
              const detail = Buffer.concat(errChunks).toString("utf8");
              const retryAfterMs = parseResetDurationMs(readHeaderValue(upRes.headers, "retry-after"));
              const canRetry422 =
                status === 422 &&
                !is422Retry &&
                Boolean(effectiveStickyCtx?.conversationId || payload.thinking_effort);
              if (canRetry422) {
                finish({
                  statusCode: 422,
                  retry422: true,
                  retryable: false,
                  detail: detail.slice(0, 1000),
                  error: `ChatGPT upstream returned HTTP 422`,
                });
                return;
              }
              const is403 = status === 403;
              const effectiveRetryAfterMs =
                retryAfterMs > 0 ? retryAfterMs : is403 ? 5 * 60_000 : DEFAULT_COOLDOWN_MS;
              const retryable = status === 429 || status === 401 || is403 || status >= 500;
              const errMsg = `ChatGPT upstream returned HTTP ${status}`;
              if (!skipWriteOnStatus.includes(status) && !res.headersSent && !res.writableEnded && !res.destroyed) {
                const ev = emitDebugError({
                  statusCode: status,
                  code: is403 ? "CHATGPT_FORBIDDEN" : status === 422 ? "CHATGPT_INVALID_BODY" : `HTTP_${status}`,
                  error: errMsg,
                  detail: detail.slice(0, 600),
                  phase: "fatal",
                  attempt,
                  retryable,
                  diag: {
                    model: payload.model,
                    hasSticky: Boolean(effectiveStickyCtx?.conversationId),
                    hasThinkingEffort: Boolean(payload.thinking_effort),
                    retried422: is422Retry,
                  },
                });
                res.writeHead(status, {
                  "Content-Type": "application/json",
                  ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
                });
                res.end(JSON.stringify({ error: errMsg, detail }));
              }
              finish({
                statusCode: status,
                retryable,
                retryAfterMs: effectiveRetryAfterMs,
                error: errMsg,
                detail: detail.slice(0, 1000),
              });
            });
            return;
          }

          if (isStream && !res.headersSent && !res.writableEnded && !res.destroyed) {
            res.writeHead(200, {
              "Content-Type": "text/event-stream",
              "Cache-Control": "no-cache",
              Connection: "keep-alive",
            });
          }

          const decoder = new StringDecoder("utf8");
          let buf = "";
          let lastText = "";
          let nextConvId = effectiveStickyCtx?.conversationId || null;
          let nextAssistantId = effectiveStickyCtx?.parentMessageId || null;

          const processSseLine = (rawLine) => {
            const line = rawLine.trim();
            if (!line.startsWith("data:")) return;
            const data = line.slice(5).trim();
            if (!data || data === "[DONE]") return;
            let ev;
            try {
              ev = JSON.parse(data);
            } catch {
              return;
            }
            const meta = extractChatGptThreadMeta(ev, nextConvId, nextAssistantId);
            nextConvId = meta.conversationId;
            nextAssistantId = meta.assistantMsgId;
            const { delta, nextText } = extractChatGptSseDelta(ev, lastText);
            lastText = nextText;
            if (isStream && delta && !res.writableEnded && !res.destroyed) {
              const frame = {
                response: {
                  candidates: [{ content: { role: "model", parts: [{ text: delta }] } }],
                  modelVersion: resolvedModel,
                },
              };
              res.write(`data: ${JSON.stringify(frame)}\n\n`);
            }
          };

          upRes.on("data", (chunk) => {
            buf += Buffer.isBuffer(chunk) ? decoder.write(chunk) : String(chunk);
            const lines = buf.split("\n");
            buf = lines.pop() || "";
            for (const rawLine of lines) {
              processSseLine(rawLine);
            }
          });

          upRes.on("end", () => {
            buf += decoder.end();
            if (buf) {
              for (const rawLine of buf.split("\n")) {
                processSseLine(rawLine);
              }
              buf = "";
            }
            if (stickyKey && nextConvId && nextAssistantId) {
              stickyThreads.delete(stickyKey);
              stickyThreads.set(stickyKey, { conversationId: nextConvId, parentMessageId: nextAssistantId });
              while (stickyThreads.size > MAX_STICKY_THREADS) {
                const oldestKey = stickyThreads.keys().next().value;
                if (oldestKey === undefined) break;
                stickyThreads.delete(oldestKey);
              }
            }
            const promptEst = Math.max(1, Math.ceil(bodyBuf.length / 4));
            const outEst = Math.max(1, Math.ceil(lastText.length / 4));
            appendUsageRow(usageLogPath, {
              provider: "chatgpt",
              model: resolvedModel,
              personaId,
              accountId: account?.id || "",
              role,
              inputTokens: promptEst,
              outputTokens: outEst,
              cacheReadTokens: 0,
              cacheCreationTokens: 0,
              totalTokens: promptEst + outEst,
            });
            const usageMetadata = {
              promptTokenCount: promptEst,
              candidatesTokenCount: outEst,
              totalTokenCount: promptEst + outEst,
            };
            if (!res.writableEnded && !res.destroyed) {
              if (isStream) {
                res.write(
                  `data: ${JSON.stringify({
                    response: {
                      candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
                      usageMetadata,
                      modelVersion: resolvedModel,
                    },
                  })}\n\n`
                );
                res.end();
              } else if (!res.headersSent) {
                res.writeHead(200, { "Content-Type": "application/json" });
                res.end(
                  JSON.stringify({
                    response: {
                      candidates: [{ content: { role: "model", parts: [{ text: lastText }] }, finishReason: "STOP" }],
                      usageMetadata,
                      modelVersion: resolvedModel,
                    },
                  })
                );
              }
            }
            finish({ statusCode: 200, retryable: false, usage: { inputTokens: promptEst, outputTokens: outEst } });
          });
        }
      );
      const onClientClose = () => {
        if (res && !res.writableEnded) {
          try { req.destroy(); } catch {}
        }
      };
      if (clientReq && typeof clientReq.on === "function") clientReq.on("close", onClientClose);
      if (res && typeof res.on === "function") res.on("close", onClientClose);
      const cleanupClose = () => {
        if (clientReq && typeof clientReq.off === "function") clientReq.off("close", onClientClose);
        else if (clientReq && typeof clientReq.removeListener === "function") clientReq.removeListener("close", onClientClose);
        if (res && typeof res.off === "function") res.off("close", onClientClose);
        else if (res && typeof res.removeListener === "function") res.removeListener("close", onClientClose);
      };
      req.on("timeout", () => {
        req.destroy(new Error("ChatGPT upstream timeout"));
      });
      req.on("close", cleanupClose);
      req.on("error", (err) => {
        const errMsg = `ChatGPT request failed: ${String(err?.message || err)}`;
        if (!res.headersSent && !res.writableEnded && !res.destroyed) {
          if (!skipWriteOnStatus.includes(502)) {
            const ev = emitDebugError({
              statusCode: 502,
              code: err?.code || "CHATGPT_NETWORK_ERROR",
              error: errMsg,
              detail: String(err?.message || err),
              phase: "network",
              attempt,
              retryable: true,
            });
            res.writeHead(502, {
              "Content-Type": "application/json",
              ...(ev?.id ? { "X-Agy-Debug-Error-Id": ev.id } : {}),
            });
            res.end(JSON.stringify({ error: errMsg }));
          }
        } else {
          emitDebugError({
            statusCode: 502,
            code: err?.code || "CHATGPT_NETWORK_ERROR",
            error: errMsg,
            detail: String(err?.message || err),
            phase: "stream",
            attempt,
            retryable: false,
          });
          if (!res.writableEnded && !res.destroyed) {
            res.end();
          }
        }
        finish({
          statusCode: 502,
          retryable: true,
          networkError: true,
          error: errMsg,
          detail: String(err?.message || err),
        });
      });
      req.write(bodyBuf);
      req.end();
    });
  };

  let effectiveReqObj = reqObj;
  if (workspaceDir && reqObj && typeof reqObj === "object") {
    try {
      const rba = require("./realBrowserAuth.js");
      const projInj = rba.buildOncePerProjectInstructionsInjection({ conversationId, workspaceDir });
      if (projInj?.injected && projInj.text) {
        if (reqObj.request && typeof reqObj.request === "object") {
          effectiveReqObj = { ...reqObj, request: { ...reqObj.request } };
        } else {
          effectiveReqObj = { ...reqObj };
        }
        const target = effectiveReqObj.request && typeof effectiveReqObj.request === "object"
          ? effectiveReqObj.request
          : effectiveReqObj;
        const existingSys = (target.systemInstruction?.parts || [])
          .map((p) => (typeof p?.text === "string" ? p.text : ""))
          .filter(Boolean)
          .join("\n\n");
        target.systemInstruction = {
          role: "user",
          parts: [{ text: existingSys ? `${projInj.text}\n\n${existingSys}` : projInj.text }],
        };
      }
    } catch {}
  }

  const firstPayload = translateGeminiToChatGptRequest(effectiveReqObj, resolvedModel, initialStickyCtx, thinkingLevel);
  if (typeof browserGenerateImpl === "function") {
    const promptParts = Array.isArray(firstPayload?.messages?.[0]?.content?.parts)
      ? firstPayload.messages[0].content.parts.filter((p) => typeof p === "string").join("\n\n")
      : "";
    const browserResp = await browserGenerateImpl({
      modelId: resolvedModel,
      promptText: promptParts,
      account,
      conversationId,
    });
    const text = String(browserResp?.text || "");
    const status = Number(browserResp?.status) || 200;
    const wrapped = {
      response: {
        candidates: [{ content: { role: "model", parts: [{ text }] }, finishReason: "STOP", index: 0 }],
        modelVersion: browserResp?.modelVersion || resolvedModel,
      },
    };
    if (!isStream) {
      res.writeHead(status, { "Content-Type": "application/json" });
      res.end(JSON.stringify(wrapped));
    } else {
      res.writeHead(status, {
        "Content-Type": "text/event-stream",
        "Cache-Control": "no-cache",
        Connection: "keep-alive",
      });
      res.write(`data: ${JSON.stringify(wrapped)}\n\n`);
      res.end();
    }
    return { statusCode: status, modelVersion: browserResp?.modelVersion || resolvedModel };
  }
  const firstResult = await runSingleRequest(firstPayload, initialStickyCtx, false);
  if (firstResult?.retry422 && !res.headersSent && !res.writableEnded && !res.destroyed) {
    if (stickyKey) stickyThreads.delete(stickyKey);
    emitDebugError({
      statusCode: 422,
      code: "CHATGPT_422_RETRY",
      error: "ChatGPT upstream returned HTTP 422; retrying once with fresh conversation and without thinking_effort",
      detail: firstResult.detail || "",
      phase: "retry",
      attempt,
      retryable: true,
      diag: {
        model: firstPayload.model,
        hadSticky: Boolean(initialStickyCtx?.conversationId),
        hadThinkingEffort: Boolean(firstPayload.thinking_effort),
      },
    });
    const retryPayload = translateGeminiToChatGptRequest(reqObj, resolvedModel, null, "", {
      omitThinkingEffort: true,
    });
    return runSingleRequest(retryPayload, null, true);
  }
  return firstResult;
}

module.exports = {
  CHROME_USER_AGENT,
  CHATGPT_HTTPS_AGENT,
  CHATGPT_MODELS_URL,
  CHATGPT_AUTH_SESSION_URL,
  CHATGPT_ACCOUNTS_CHECK_URL,
  FALLBACK_CHATGPT_MODELS,
  getChatGptModelLimits,
  getCosConfigDirs,
  findCosCookieDbPaths,
  readCosCookiesSafe,
  syncAccountsToCosStorage,
  readLiveCosControlApi,
  parseChatGptModelsResponse,
  fetchChatGptAuthSession,
  fetchChatGptModels,
  fetchChatGptWebUsage,
  solveChatGptSentinelPow,
  fetchChatGptSentinelHeaders,
  extractChatGptThreadMeta,
  extractChatGptSseDelta,
  translateGeminiToChatGptRequest,
  normalizeChatGptModelSlug,
  normalizeChatGptThinkingEffort,
  appendUsageRow,
  createChatGptProviderManager,
  executeChatGptBrowserConversation,
  handleChatGptProxyRequest,
};
