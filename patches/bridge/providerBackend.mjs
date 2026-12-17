import fs from "node:fs";
import crypto from "node:crypto";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createOpenCodeBackend } from "./openCodeBackend.mjs";

const require = createRequire(import.meta.url);
const { getManager } = require("../antigravity/accountProxy.js");

const PROVIDERS = ["antigravity", "claude", "aistudio", "chatgpt", "opencode", "goal"];
const GOAL_MODELS_MAX = 5000;
const GOAL_MODELS_MAX_BYTES = 8 * 1024 * 1024;
const GOAL_CACHE_MS = 5 * 60 * 1000;
const GOAL_DEFAULT_URL = "https://openrouter.ai/api/v1";
const goalModelCache = new Map();

function readJson(filePath) {
  try {
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return {};
  }
}

function resolveConfigDir(homeDir, appName, platform = process.platform) {
  if (platform === "win32") {
    return path.join(process.env.APPDATA || path.join(homeDir, "AppData", "Roaming"), appName);
  }
  if (platform === "darwin") {
    return path.join(homeDir, "Library", "Application Support", appName);
  }
  const configHome = homeDir === os.homedir() ? process.env.XDG_CONFIG_HOME : "";
  return path.join(configHome || path.join(homeDir, ".config"), appName);
}

function safeModelRef(value) {
  return typeof value === "string" && /^[a-z][a-z0-9._/-]{1,100}$/i.test(value.trim())
    ? value.trim()
    : "";
}

function cleanGoalEndpoint(provider) {
  const kind = provider?.kind === "custom" ? "custom" : "openrouter";
  const configured = typeof provider?.baseUrl === "string" ? provider.baseUrl.trim() : "";
  const candidate = configured || (kind === "openrouter" ? GOAL_DEFAULT_URL : "");
  if (!candidate) return { kind, baseUrl: "" };
  try {
    const url = new URL(candidate);
    const isLocal = ["localhost", "127.0.0.1", "::1"].includes(url.hostname);
    if (url.protocol !== "https:" && !(url.protocol === "http:" && isLocal)) {
      return { kind, baseUrl: "" };
    }
    if (url.username || url.password) return { kind, baseUrl: "" };
    return { kind, baseUrl: url.toString().replace(/\/$/, "") };
  } catch {
    return { kind, baseUrl: "" };
  }
}

export function resolveGoalApiKey(goalProvider, opts = {}) {
  if (typeof opts.apiKey === "string" && opts.apiKey.trim()) return opts.apiKey.trim();
  const env = opts.env || process.env;
  return goalProvider?.kind === "custom"
    ? String(env.CUSTOM_PROVIDER_API_KEY || "").trim()
    : String(env.OPENROUTER_API_KEY || "").trim();
}

export async function fetchGoalModels(goalProvider, opts = {}) {
  const endpoint = cleanGoalEndpoint(goalProvider);
  if (!endpoint.baseUrl) {
    throw new Error("Configure an HTTPS goal model endpoint (or a local HTTP endpoint)");
  }
  const apiKey = resolveGoalApiKey(endpoint, opts);
  const cacheKey = `${endpoint.baseUrl}:${crypto.createHash("sha256").update(apiKey).digest("hex")}`;
  const cached = goalModelCache.get(cacheKey);
  if (!opts.forceRefresh && cached && Date.now() - cached.fetchedAt < GOAL_CACHE_MS) {
    return { ...cached.value, source: "cache" };
  }
  const fetchFn = opts.fetchFn || fetch;
  const signal = AbortSignal.timeout(opts.timeoutMs || 30_000);
  const resp = await fetchFn(`${endpoint.baseUrl}/models`, {
    headers: {
      Accept: "application/json",
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    signal,
  });
  if (!resp.ok) throw new Error(`Goal model catalog failed (HTTP ${resp.status})`);
  const length = Number(resp.headers?.get("content-length") || 0);
  if (length > GOAL_MODELS_MAX_BYTES) throw new Error("Goal model catalog exceeds 8 MiB limit");
  const parts = [];
  let received = 0;
  for await (const chunk of resp.body) {
    received += chunk.length;
    if (received > GOAL_MODELS_MAX_BYTES) throw new Error("Goal model catalog exceeds 8 MiB limit");
    parts.push(chunk);
  }
  const json = JSON.parse(Buffer.concat(parts).toString("utf8"));
  const raw = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : [];
  const models = [];
  const seen = new Set();
  for (const item of raw.slice(0, GOAL_MODELS_MAX)) {
    if (!item || typeof item !== "object") continue;
    const id = safeModelRef(item.id || item.slug);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      label: String(item.name || item.title || id).slice(0, 200),
      provider: "goal",
      ...(Number.isFinite(item.created) ? { created: item.created } : {}),
    });
  }
  const value = {
    provider: "goal",
    models,
    source: "live",
    fetchedAt: new Date().toISOString(),
    kind: endpoint.kind,
    endpoint: endpoint.baseUrl,
    error: null,
  };
  goalModelCache.set(cacheKey, { fetchedAt: Date.now(), value });
  return value;
}

function listRegisteredMcpServers(filePath) {
  const data = readJson(filePath);
  const servers = data?.mcpServers;
  return servers && typeof servers === "object" && !Array.isArray(servers)
    ? Object.keys(servers).filter((name) => /^[a-z0-9._-]+$/i.test(name))
    : [];
}

/**
 * Read the actual shared settings that COS and the desktop integrations use.
 * Provider credentials remain in their native stores. No sensitive values
 * from either config file are returned to the renderer or MCP clients.
 */
export function loadSharedProviderSettings(opts = {}) {
  const homeDir = opts.homeDir || os.homedir();
  const cosDir = opts.cosConfigDir || process.env.CHAT_ON_STEROIDS_CONFIG_DIR ||
    resolveConfigDir(homeDir, "chat-on-steroids");
  const agenticDir = opts.agenticConfigDir || process.env.AGENTIC_PATCHES_CONFIG_DIR ||
    resolveConfigDir(homeDir, "agentic-patches");
  const cos = readJson(path.join(cosDir, "config.json"));
  const agentic = readJson(path.join(agenticDir, "config.json"));
  const goal = cleanGoalEndpoint(cos?.goal?.provider);
  const roots = Array.isArray(cos.roots)
    ? cos.roots
      .filter((root) => root && typeof root.name === "string" && typeof root.path === "string")
      .map((root) => ({ name: root.name, path: root.path }))
    : [];
  const cosPreferredModel = safeModelRef(cos?.multiAgent?.defaultModel) ||
    safeModelRef(cos?.goal?.helperModel) ||
    "";
  return {
    roots,
    preferredModels: {
      antigravity: safeModelRef(agentic?.antigravity?.model),
      chatgpt: safeModelRef(agentic?.chatgpt?.model) || cosPreferredModel,
      claude: safeModelRef(agentic?.claudeDesktop?.model),
      aistudio: safeModelRef(agentic?.aiStudio?.model),
      opencode: safeModelRef(agentic?.opencode?.model) || "deepseek-v4.1-flash-free",
      goal: safeModelRef(cos?.goal?.model),
    },
    thinkingEffort: typeof agentic?.chatgpt?.thinkingEffort === "string"
      ? agentic.chatgpt.thinkingEffort
      : "",
    opencodeThinkingEffort: typeof agentic?.opencode?.thinkingEffort === "string"
      ? agentic.opencode.thinkingEffort
      : "",
    goal,
    browser: {
      chatBrowser: typeof cos?.ui?.chatBrowser === "string" ? cos.ui.chatBrowser : "",
      browserBridgePort: ["number", "string"].includes(typeof cos?.ui?.browserBridgePort)
        ? cos.ui.browserBridgePort
        : null,
      mcpBrowserToolsEnabled: cos?.mcp?.browserToolsEnabled === true,
    },
    mcp: {
      antigravity: listRegisteredMcpServers(
        path.join(homeDir, ".gemini", "config", "mcp_config.json")
      ),
      claude: listRegisteredMcpServers(
        path.join(resolveConfigDir(homeDir, "Claude"), "claude_desktop_config.json")
      ),
    },
  };
}

/**
 * One catalog and account API for UI, MCP, and local/remote account proxies.
 * The manager owns authenticated requests, rate limits and cookie discovery;
 * this adapter does not call Chat On Steroids for models.
 */
export class UnifiedProviderBackend {
  constructor(opts = {}) {
    this.manager = opts.manager || getManager();
    this.homeDir = opts.homeDir || os.homedir();
    this.settingsLoader = opts.settingsLoader || loadSharedProviderSettings;
    this.goalModelsFn = opts.goalModelsFn || fetchGoalModels;
    this.goalApiKey = opts.goalApiKey;
    this.openCode = opts.openCode || createOpenCodeBackend(opts.openCodeOptions || {});
  }

  async listModels(provider = "all", opts = {}) {
    const key = String(provider || "all").toLowerCase();
    if (key !== "all" && !PROVIDERS.includes(key)) {
      throw new Error(`Unknown provider: ${key}`);
    }
    const settings = this.settingsLoader({ homeDir: this.homeDir });
    const fetchGoal = () => this.goalModelsFn(settings.goal, {
      ...opts,
      apiKey: this.goalApiKey,
    });
    let catalog;
    if (key === "goal") {
      catalog = await fetchGoal();
    } else if (key === "opencode") {
      const live = await this.openCode.freeModels({ includeAllFree: opts.includeAllFree === true });
      const selected = opts.includeAllFree ? live.allFree : live.curated;
      catalog = {
        provider: "opencode",
        models: (selected || []).map((model) => ({
          id: model.id,
          label: model.name,
          canonicalId: model.canonical_id,
          identity: model.identity,
          context: model.context,
          capabilities: model.capabilities,
          free: true,
          thinkingEfforts: model.reasoningEfforts || [],
          provider: "opencode",
        })),
        source: "opencode-public-live",
        fetchedAt: live.fetchedAt,
        totalFree: live.totalFree,
        curated: !opts.includeAllFree,
        restrictedToOpenCode: true,
      };
    } else if (key === "all") {
      const [nativeResult, goalResult, opencodeResult] = await Promise.allSettled([
        this.manager.listProviderModels("all", opts),
        fetchGoal(),
        this.listModels("opencode", opts),
      ]);
      const native = nativeResult.status === "fulfilled" ? nativeResult.value : {
        provider: "all",
        providers: {},
        models: [],
        error: String(nativeResult.reason?.message || nativeResult.reason),
      };
      const goal = goalResult.status === "fulfilled" ? goalResult.value : {
        provider: "goal",
        models: [],
        source: "unavailable",
        error: String(goalResult.reason?.message || goalResult.reason),
      };
      const opencode = opencodeResult.status === "fulfilled" ? opencodeResult.value : {
        provider: "opencode",
        models: [],
        source: "unavailable",
        error: String(opencodeResult.reason?.message || opencodeResult.reason),
      };
      catalog = {
        provider: "all",
        providers: { ...native.providers, goal, opencode },
        models: [...(native.models || []), ...goal.models, ...opencode.models],
        source: "unified",
        fetchedAt: new Date().toISOString(),
        ...(native.error ? { error: native.error } : {}),
      };
    } else {
      catalog = await this.manager.listProviderModels(key, opts);
    }
    const models = (catalog.models || []).map((model) => ({
      ...model,
      provider: model.provider || key,
      selected: model.id === settings.preferredModels[model.provider || key],
    }));
    return {
      ...catalog,
      models,
      preferredModels: settings.preferredModels,
    };
  }

  async getStatus() {
    const settings = this.settingsLoader({ homeDir: this.homeDir });
    const status = await this.manager.getStatus();
    return {
      providers: PROVIDERS.map((provider) => ({
        id: provider,
        accounts: provider === "goal"
          ? [{ name: settings.goal.kind, connected: Boolean(resolveGoalApiKey(settings.goal,
            { apiKey: this.goalApiKey })), enabled: Boolean(settings.goal.baseUrl) }]
          : provider === "opencode"
            ? [{ name: "OpenCode service", connected: true, enabled: true }]
          : (status?.profiles || [])
          .filter((p) => (p.authMethod === provider ||
            (provider === "antigravity" && !PROVIDERS.includes(p.authMethod))))
          .map((p) => ({
            name: p.name,
            email: p.email || "",
            connected: Boolean(p.hasCredentials),
            enabled: p.inPool !== false,
            inCooldown: Boolean(p.inCooldown),
          })),
        preferredModel: settings.preferredModels[provider],
      })),
      roots: settings.roots,
      browser: settings.browser,
      mcp: settings.mcp,
      goal: settings.goal,
    };
  }
}

export const PROVIDER_IDS = Object.freeze([...PROVIDERS]);
