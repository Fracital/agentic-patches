import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const VALID_PROVIDERS = ["claude", "chatgpt", "aistudio"];
export const DEFAULT_PROVIDER = "claude";
export const MAX_MESSAGES = 100;
export const MAX_SUMMARY_CHARS = 500;

const HANDLE_SLUG_RE = /^[a-z0-9][a-z0-9._-]{0,63}$/;

/** Resolve the electron-mcp state directory (default ~/.local/state/agentic-patches/electron-mcp). */
export function resolveElectronMcpStateDir(opts = {}) {
  if (opts.stateDir) {
    return path.resolve(opts.stateDir);
  }
  if (!opts.homeDir && process.env.ELECTRON_CHAT_MCP_STATE_DIR) {
    return path.resolve(process.env.ELECTRON_CHAT_MCP_STATE_DIR);
  }
  const homeDir = opts.homeDir ? path.resolve(opts.homeDir) : process.env.HOME || os.homedir();
  if (process.platform === "win32") {
    const base = opts.homeDir
      ? path.join(homeDir, "AppData", "Local")
      : process.env.LOCALAPPDATA || path.join(homeDir, "AppData", "Local");
    return path.join(base, "agentic-patches", "electron-mcp");
  }
  const stateBase = opts.homeDir
    ? path.join(homeDir, ".local", "state")
    : process.env.XDG_STATE_HOME || path.join(homeDir, ".local", "state");
  return path.join(stateBase, "agentic-patches", "electron-mcp");
}

/** Normalize a raw handle ("fracital", "@Fracital", " @holy-wisp ") to { handle, slug }. */
export function normalizeHandle(raw) {
  if (typeof raw !== "string") {
    throw new Error("handle must be a non-empty string");
  }
  let cleaned = raw.trim().toLowerCase();
  if (cleaned.startsWith("@")) {
    cleaned = cleaned.slice(1).trim();
  }
  if (!cleaned) {
    throw new Error("handle cannot be empty");
  }
  if (cleaned.includes("/") || cleaned.includes("\\") || cleaned.includes("..")) {
    throw new Error(`Invalid handle "${raw}": path separators and traversal are not allowed`);
  }
  const slug = cleaned
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-_.]+$/, "")
    .slice(0, 64);
  if (!slug || !HANDLE_SLUG_RE.test(slug)) {
    throw new Error(`Invalid handle "${raw}": must contain letters or digits`);
  }
  return { handle: `@${slug}`, slug };
}

/** Validate and normalize provider name. */
export function normalizeProvider(raw, fallback = DEFAULT_PROVIDER) {
  if (raw === undefined || raw === null || raw === "") {
    return fallback;
  }
  const val = String(raw).trim().toLowerCase();
  if (!VALID_PROVIDERS.includes(val)) {
    throw new Error(`Unsupported provider "${raw}". Expected one of: ${VALID_PROVIDERS.join(", ")}`);
  }
  return val;
}

/** Canonicalize a project directory path without requiring it to already exist. */
export function canonicalizeProjectDir(raw) {
  if (raw === undefined || raw === null || raw === "") return null;
  if (typeof raw !== "string") {
    throw new Error("project_dir must be a string");
  }
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const resolved = path.resolve(trimmed);
  try {
    return fs.realpathSync(resolved);
  } catch {
    return resolved;
  }
}

/** Derive a normalized handle from a project directory basename (e.g. /home/dev/src/Fracital -> @fracital). */
export function deriveHandleFromProjectDir(projectDir) {
  const canonical = canonicalizeProjectDir(projectDir);
  if (!canonical) {
    throw new Error("project_dir is required to derive a handle");
  }
  const base = path.basename(canonical);
  return normalizeHandle(base);
}

function summarizeText(text, maxChars = MAX_SUMMARY_CHARS) {
  if (typeof text !== "string") return "";
  const compact = text.replace(/\s+/g, " ").trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, Math.max(0, maxChars - 3))}...`;
}

function emptyThreadForProvider(provider) {
  if (provider === "aistudio") {
    return {
      url: null,
      promptId: null,
      title: null,
      model: null,
      updatedAt: null,
      messageCount: 0,
    };
  }
  return {
    url: null,
    conversationId: null,
    title: null,
    model: null,
    updatedAt: null,
    messageCount: 0,
  };
}

function normalizeThreadRecord(provider, raw) {
  const base = emptyThreadForProvider(provider);
  if (!raw || typeof raw !== "object") return base;
  const out = {
    ...base,
    url: typeof raw.url === "string" && raw.url.trim() ? raw.url.trim() : null,
    title: typeof raw.title === "string" && raw.title.trim() ? raw.title.trim() : null,
    model: typeof raw.model === "string" && raw.model.trim() ? raw.model.trim() : null,
    updatedAt: typeof raw.updatedAt === "string" && raw.updatedAt.trim() ? raw.updatedAt.trim() : null,
    messageCount: Number.isFinite(Number(raw.messageCount)) && Number(raw.messageCount) >= 0
      ? Math.floor(Number(raw.messageCount))
      : 0,
  };
  if (provider === "aistudio") {
    out.promptId = typeof raw.promptId === "string" && raw.promptId.trim() ? raw.promptId.trim() : null;
  } else {
    out.conversationId =
      typeof raw.conversationId === "string" && raw.conversationId.trim() ? raw.conversationId.trim() : null;
  }
  return out;
}

function normalizeHandleRecord(raw, fallbackSlug) {
  const { handle, slug } = normalizeHandle(raw?.handle || raw?.slug || fallbackSlug);
  const now = new Date().toISOString();
  const threads = {};
  for (const p of VALID_PROVIDERS) {
    threads[p] = normalizeThreadRecord(p, raw?.threads?.[p]);
  }
  const rawMessages = Array.isArray(raw?.messages) ? raw.messages : [];
  const messages = rawMessages
    .filter((m) => m && typeof m === "object")
    .slice(-MAX_MESSAGES)
    .map((m) => ({
      id: typeof m.id === "string" && m.id ? m.id : crypto.randomUUID(),
      timestamp: typeof m.timestamp === "string" && m.timestamp ? m.timestamp : now,
      provider: VALID_PROVIDERS.includes(m.provider) ? m.provider : DEFAULT_PROVIDER,
      sender: typeof m.sender === "string" && m.sender.trim() ? m.sender.trim() : "agent",
      promptSummary: summarizeText(m.promptSummary || ""),
      replySummary: summarizeText(m.replySummary || ""),
      status: typeof m.status === "string" && m.status ? m.status : "ok",
      url: typeof m.url === "string" && m.url ? m.url : null,
    }));

  return {
    version: 1,
    handle,
    slug,
    projectDir: typeof raw?.projectDir === "string" && raw.projectDir.trim() ? raw.projectDir.trim() : null,
    ownerConversationId:
      typeof raw?.ownerConversationId === "string" && raw.ownerConversationId.trim()
        ? raw.ownerConversationId.trim()
        : null,
    defaultProvider: VALID_PROVIDERS.includes(raw?.defaultProvider) ? raw.defaultProvider : DEFAULT_PROVIDER,
    createdAt: typeof raw?.createdAt === "string" && raw.createdAt ? raw.createdAt : now,
    updatedAt: typeof raw?.updatedAt === "string" && raw.updatedAt ? raw.updatedAt : now,
    threads,
    messages,
  };
}

function writeJsonAtomic0600(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    fs.chmodSync(dir, 0o700);
  } catch {}
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
    try {
      fs.chmodSync(tmp, 0o600);
    } catch {}
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

function isPathInsideOrEqual(candidate, parent) {
  if (!candidate || !parent) return false;
  if (candidate === parent) return true;
  const rel = path.relative(parent, candidate);
  return Boolean(rel && !rel.startsWith("..") && !path.isAbsolute(rel));
}

export class HandleStore {
  constructor(opts = {}) {
    this.stateDir = resolveElectronMcpStateDir(opts);
    this.handlesDir = path.join(this.stateDir, "handles");
    this._locks = new Map();
  }

  filePathForSlug(slug) {
    const normalized = normalizeHandle(slug);
    return path.join(this.handlesDir, `${normalized.slug}.json`);
  }

  _readRaw(slug) {
    const filePath = this.filePathForSlug(slug);
    if (!fs.existsSync(filePath)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      return normalizeHandleRecord(parsed, slug);
    } catch {
      return null;
    }
  }

  _writeRecord(record) {
    const normalized = normalizeHandleRecord(record, record.slug);
    const filePath = this.filePathForSlug(normalized.slug);
    writeJsonAtomic0600(filePath, normalized);
    return normalized;
  }

  /** Serialize async operations for a single handle while different handles run in parallel. */
  withHandleLock(rawHandle, fn) {
    const { slug } = normalizeHandle(rawHandle);
    const prev = this._locks.get(slug) || Promise.resolve();
    let releaseCurrent;
    const current = new Promise((resolve) => {
      releaseCurrent = resolve;
    });
    const tail = prev.then(() => current);
    this._locks.set(slug, tail);

    const run = prev.then(async () => {
      try {
        return await fn(slug);
      } finally {
        releaseCurrent();
        if (this._locks.get(slug) === tail) {
          this._locks.delete(slug);
        }
      }
    });
    return run;
  }

  get(rawHandle) {
    const { slug } = normalizeHandle(rawHandle);
    return this._readRaw(slug);
  }

  /** Resolve a handle either directly from rawHandle or by matching/deriving from projectDir. */
  resolveHandle({ handle, projectDir } = {}) {
    if (handle && String(handle).trim()) {
      return normalizeHandle(String(handle));
    }
    const canonicalDir = canonicalizeProjectDir(projectDir);
    if (!canonicalDir) {
      throw new Error("Either handle or project_dir is required");
    }
    const all = this.list();
    let best = null;
    for (const rec of all) {
      if (!rec.projectDir) continue;
      if (isPathInsideOrEqual(canonicalDir, rec.projectDir)) {
        if (!best || rec.projectDir.length > best.projectDir.length) {
          best = rec;
        }
      }
    }
    if (best) {
      return { handle: best.handle, slug: best.slug };
    }
    return deriveHandleFromProjectDir(canonicalDir);
  }

  bind({ handle, projectDir, ownerConversationId, defaultProvider } = {}) {
    const resolvedHandle = handle
      ? normalizeHandle(handle)
      : deriveHandleFromProjectDir(projectDir);
    const existing = this._readRaw(resolvedHandle.slug);
    const now = new Date().toISOString();
    const canonicalDir =
      projectDir !== undefined ? canonicalizeProjectDir(projectDir) : existing?.projectDir ?? null;
    const nextProvider =
      defaultProvider !== undefined
        ? normalizeProvider(defaultProvider)
        : existing?.defaultProvider || DEFAULT_PROVIDER;
    const nextOwner =
      ownerConversationId !== undefined
        ? ownerConversationId
          ? String(ownerConversationId).trim()
          : null
        : existing?.ownerConversationId ?? null;

    const record = normalizeHandleRecord(
      {
        ...(existing || {}),
        handle: resolvedHandle.handle,
        slug: resolvedHandle.slug,
        projectDir: canonicalDir,
        ownerConversationId: nextOwner,
        defaultProvider: nextProvider,
        createdAt: existing?.createdAt || now,
        updatedAt: now,
      },
      resolvedHandle.slug
    );
    return this._writeRecord(record);
  }

  ensure(rawHandle, defaults = {}) {
    const { handle, slug } = normalizeHandle(rawHandle);
    const existing = this._readRaw(slug);
    if (existing) {
      let dirty = false;
      const next = { ...existing };
      if (!next.projectDir && defaults.projectDir) {
        next.projectDir = canonicalizeProjectDir(defaults.projectDir);
        dirty = true;
      }
      if (!next.ownerConversationId && defaults.ownerConversationId) {
        next.ownerConversationId = String(defaults.ownerConversationId).trim();
        dirty = true;
      }
      if (dirty) {
        next.updatedAt = new Date().toISOString();
        return this._writeRecord(next);
      }
      return existing;
    }
    return this.bind({
      handle,
      projectDir: defaults.projectDir,
      ownerConversationId: defaults.ownerConversationId,
      defaultProvider: defaults.defaultProvider || DEFAULT_PROVIDER,
    });
  }

  list({ projectDir } = {}) {
    if (!fs.existsSync(this.handlesDir)) return [];
    const canonicalFilter = projectDir ? canonicalizeProjectDir(projectDir) : null;
    const records = [];
    for (const ent of fs.readdirSync(this.handlesDir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
      const slug = ent.name.slice(0, -5);
      const rec = this._readRaw(slug);
      if (!rec) continue;
      if (canonicalFilter) {
        const matches =
          rec.projectDir &&
          (isPathInsideOrEqual(canonicalFilter, rec.projectDir) ||
            isPathInsideOrEqual(rec.projectDir, canonicalFilter));
        if (!matches) continue;
      }
      records.push(rec);
    }
    records.sort((a, b) => a.slug.localeCompare(b.slug));
    return records;
  }

  updateThread(rawHandle, provider, patch = {}) {
    const prov = normalizeProvider(provider);
    const rec = this.ensure(rawHandle);
    const prev = rec.threads[prov] || emptyThreadForProvider(prov);
    const now = new Date().toISOString();
    const increment = patch.incrementMessageCount === true ? 1 : 0;
    const nextThread = {
      ...prev,
      ...(patch.url !== undefined ? { url: patch.url || null } : {}),
      ...(patch.title !== undefined ? { title: patch.title || null } : {}),
      ...(patch.model !== undefined ? { model: patch.model || null } : {}),
      ...(prov === "aistudio"
        ? patch.promptId !== undefined
          ? { promptId: patch.promptId || null }
          : {}
        : patch.conversationId !== undefined
        ? { conversationId: patch.conversationId || null }
        : {}),
      updatedAt: patch.updatedAt || now,
      messageCount:
        patch.messageCount !== undefined
          ? Math.max(0, Math.floor(Number(patch.messageCount) || 0))
          : (prev.messageCount || 0) + increment,
    };

    const next = {
      ...rec,
      updatedAt: now,
      threads: {
        ...rec.threads,
        [prov]: nextThread,
      },
    };
    return this._writeRecord(next);
  }

  appendMessage(rawHandle, entry = {}) {
    const prov = normalizeProvider(entry.provider, DEFAULT_PROVIDER);
    const rec = this.ensure(rawHandle);
    const now = new Date().toISOString();
    const msg = {
      id: entry.id || crypto.randomUUID(),
      timestamp: entry.timestamp || now,
      provider: prov,
      sender: typeof entry.sender === "string" && entry.sender.trim() ? entry.sender.trim() : "agent",
      promptSummary: summarizeText(entry.promptSummary ?? entry.prompt ?? ""),
      replySummary: summarizeText(entry.replySummary ?? entry.reply ?? ""),
      status: typeof entry.status === "string" && entry.status ? entry.status : "ok",
      url: typeof entry.url === "string" && entry.url ? entry.url : null,
    };
    const messages = [...(rec.messages || []), msg].slice(-MAX_MESSAGES);
    const next = {
      ...rec,
      updatedAt: now,
      messages,
    };
    return this._writeRecord(next);
  }

  readMessages(rawHandle, { provider, limit = 20 } = {}) {
    const rec = this.get(rawHandle);
    if (!rec) return null;
    const provFilter = provider ? normalizeProvider(provider) : null;
    const boundedLimit = Math.max(1, Math.min(MAX_MESSAGES, Math.floor(Number(limit) || 20)));
    const filtered = provFilter
      ? rec.messages.filter((m) => m.provider === provFilter)
      : rec.messages;
    return {
      handle: rec.handle,
      slug: rec.slug,
      projectDir: rec.projectDir,
      defaultProvider: rec.defaultProvider,
      threads: provFilter ? { [provFilter]: rec.threads[provFilter] } : rec.threads,
      messages: filtered.slice(-boundedLimit),
      totalMessages: filtered.length,
    };
  }

  reset(rawHandle, provider = "all") {
    const rec = this.get(rawHandle);
    if (!rec) {
      const { handle } = normalizeHandle(rawHandle);
      throw new Error(`Handle ${handle} is not registered`);
    }
    const target = String(provider || "all").trim().toLowerCase();
    const now = new Date().toISOString();
    const nextThreads = { ...rec.threads };
    let nextMessages = rec.messages;
    if (target === "all") {
      for (const p of VALID_PROVIDERS) {
        nextThreads[p] = emptyThreadForProvider(p);
      }
      nextMessages = [];
    } else {
      const prov = normalizeProvider(target);
      nextThreads[prov] = emptyThreadForProvider(prov);
      nextMessages = rec.messages.filter((m) => m.provider !== prov);
    }
    const next = {
      ...rec,
      updatedAt: now,
      threads: nextThreads,
      messages: nextMessages,
    };
    return this._writeRecord(next);
  }

  release(rawHandle) {
    const { handle, slug } = normalizeHandle(rawHandle);
    const filePath = this.filePathForSlug(slug);
    const existed = fs.existsSync(filePath);
    if (existed) {
      fs.unlinkSync(filePath);
    }
    return { released: existed, handle, slug };
  }
}

export function createHandleStore(opts = {}) {
  return new HandleStore(opts);
}
