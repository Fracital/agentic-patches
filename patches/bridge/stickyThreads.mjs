import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PROVIDER_IDS = new Set(["claude", "chatgpt", "aistudio", "opencode", "goal", "antigravity"]);
const MAX_HISTORY_CHARS = 48_000;
const MAX_TURN_CHARS = 16_000;
const LOCK_STALE_MS = 8 * 60 * 1000;

function sha(value) {
  return crypto.createHash("sha256").update(String(value)).digest("hex");
}

function homeConfig(homeDir) {
  const prefix = homeDir === os.homedir() && process.env.XDG_CONFIG_HOME
    ? process.env.XDG_CONFIG_HOME
    : path.join(homeDir, ".config");
  return path.join(prefix, "chat-on-steroids", "config.json");
}

function getRoots(filePath) {
  try {
    const cfg = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return Array.isArray(cfg.roots)
      ? cfg.roots.filter((r) => r && typeof r.path === "string" && typeof r.name === "string")
      : [];
  } catch {
    return [];
  }
}

function inside(candidate, root) {
  const rel = path.relative(root, candidate);
  return rel === "" || (rel !== ".." && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
}

function atomicJson(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true, mode: 0o700 });
  const tmp = `${filePath}.${process.pid}.${crypto.randomBytes(5).toString("hex")}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    fs.renameSync(tmp, filePath);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function readState(filePath) {
  try {
    const obj = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (obj && obj.version === 1 && obj.entry && typeof obj.entry === "object") return obj;
  } catch {}
  return null;
}

function shortText(value) {
  return String(value || "").slice(0, MAX_TURN_CHARS);
}

export function projectAccountKey(value) {
  const identity = String(value || "default").trim().toLowerCase();
  return sha(identity || "default").slice(0, 24);
}

export function appendVisibleHistory(history, prompt, response) {
  const entries = Array.isArray(history)
    ? history.filter((entry) => entry && ["user", "model"].includes(entry.role) &&
        typeof entry.text === "string")
      .map((entry) => ({ role: entry.role, text: shortText(entry.text) }))
    : [];
  if (typeof prompt === "string" && prompt.trim()) entries.push({ role: "user", text: shortText(prompt) });
  if (typeof response === "string" && response.trim()) entries.push({ role: "model", text: shortText(response) });
  let size = entries.reduce((n, entry) => n + entry.text.length, 0);
  while (size > MAX_HISTORY_CHARS && entries.length > 2) {
    size -= entries.shift().text.length;
  }
  return entries.slice(-30);
}

export function aiStudioContents(history, prompt) {
  return appendVisibleHistory(history, prompt, "")
    .filter((entry) => entry && ["user", "model"].includes(entry.role) && typeof entry.text === "string")
    .map((entry) => ({ role: entry.role, parts: [{ text: shortText(entry.text) }] }));
}

export class StickyThreadStore {
  constructor(opts = {}) {
    this.homeDir = opts.homeDir || os.homedir();
    this.configFile = opts.cosConfigFile || homeConfig(this.homeDir);
    this.stateDir = opts.stateDir || path.join(this.homeDir, ".local", "state", "agentic-patches", "sticky-threads");
  }

  resolveProject(folder = process.cwd()) {
    if (typeof folder !== "string" || !folder.trim()) throw new Error("Project folder is required");
    const target = fs.realpathSync(path.resolve(folder));
    if (!fs.statSync(target).isDirectory()) throw new Error("Project folder must be a directory");
    const matching = getRoots(this.configFile)
      .map((r) => {
        try { return { name: r.name, path: fs.realpathSync(path.resolve(r.path)) }; }
        catch { return null; }
      })
      .filter((r) => r && inside(target, r.path))
      .sort((a, b) => b.path.length - a.path.length)[0];
    return {
      path: matching?.path || target,
      name: matching?.name || path.basename(target),
      cosBound: Boolean(matching),
      directory: target,
    };
  }

  fileFor(project, provider, accountKey = "default") {
    if (!PROVIDER_IDS.has(provider)) throw new Error("Unknown sticky thread provider");
    return path.join(this.stateDir, sha(project.path), provider, `${projectAccountKey(accountKey)}.json`);
  }

  read(projectFolder, provider, accountKey = "default") {
    if (!PROVIDER_IDS.has(provider)) throw new Error("Unknown sticky thread provider");
    const project = this.resolveProject(projectFolder);
    const saved = readState(this.fileFor(project, provider, accountKey));
    const account = projectAccountKey(accountKey);
    return {
      project,
      thread: saved?.entry || null,
      account,
    };
  }

  status(projectFolder) {
    const project = this.resolveProject(projectFolder);
    const providers = {};
    for (const provider of PROVIDER_IDS) {
      const providerDir = path.join(this.stateDir, sha(project.path), provider);
      let entries = [];
      try {
        entries = fs.readdirSync(providerDir).filter((f) => /^[a-f0-9]{24}\.json$/.test(f))
          .map((f) => readState(path.join(providerDir, f))?.entry)
          .filter(Boolean);
      } catch {}
      providers[provider] = entries.map((entry) => ({
        sessionId: entry.sessionId || null,
        conversationId: entry.conversationId || null,
        lastModel: entry.model || null,
        historyTurns: Array.isArray(entry.history) ? entry.history.length : 0,
        updatedAt: entry.updatedAt || null,
      }));
    }
    return { project, providers };
  }

  async withLock(projectFolder, provider, fn) {
    if (!PROVIDER_IDS.has(provider)) throw new Error("Unknown sticky thread provider");
    const project = this.resolveProject(projectFolder);
    fs.mkdirSync(this.stateDir, { recursive: true, mode: 0o700 });
    const lock = path.join(this.stateDir, `${sha(project.path)}.${provider}.lock`);
    let fd;
    try {
      try {
        fd = fs.openSync(lock, "wx", 0o600);
      } catch (error) {
        if (error.code !== "EEXIST") throw error;
        try {
          const stat = fs.statSync(lock);
          if (Date.now() - stat.mtimeMs > LOCK_STALE_MS) {
            fs.unlinkSync(lock);
            fd = fs.openSync(lock, "wx", 0o600);
          }
        } catch (recoveryError) {
          if (recoveryError.code !== "ENOENT") throw recoveryError;
        }
        if (fd === undefined) throw new Error(`The ${provider} project thread is already in use. Try again after it finishes.`);
      }
      fs.writeSync(fd, String(process.pid));
      return await fn(project);
    } finally {
      if (fd !== undefined) {
        try { fs.closeSync(fd); } catch {}
        try { fs.unlinkSync(lock); } catch {}
      }
    }
  }

  save(projectFolder, provider, accountKey, partial = {}) {
    if (!PROVIDER_IDS.has(provider)) throw new Error("Unknown sticky thread provider");
    const project = this.resolveProject(projectFolder);
    const filePath = this.fileFor(project, provider, accountKey);
    const current = readState(filePath)?.entry || {};
    const entry = {
      ...current,
      updatedAt: new Date().toISOString(),
    };
    for (const k of ["sessionId", "conversationId", "parentMessageId", "model"]) {
      if (Object.prototype.hasOwnProperty.call(partial, k)) entry[k] = partial[k];
    }
    if (Object.prototype.hasOwnProperty.call(partial, "history")) {
      entry.history = appendVisibleHistory(partial.history, "", "");
    }
    for (const k of ["sessionId", "conversationId", "parentMessageId"]) {
      if (entry[k] !== undefined && entry[k] !== null &&
          (typeof entry[k] !== "string" || entry[k].length > 200)) {
        throw new Error(`Invalid project thread ${k}`);
      }
    }
    atomicJson(filePath, { version: 1, project: project.path, provider, entry });
    return { project, entry };
  }

  clear(projectFolder, provider, accountKey = "default") {
    const project = this.resolveProject(projectFolder);
    if (!PROVIDER_IDS.has(provider)) throw new Error("Unknown sticky thread provider");
    const filePath = this.fileFor(project, provider, accountKey);
    try {
      fs.unlinkSync(filePath);
      return true;
    } catch (error) {
      if (error.code === "ENOENT") return false;
      throw error;
    }
  }

  bind(projectFolder, { registerCosRoot = false, name } = {}) {
    const project = this.resolveProject(projectFolder);
    if (project.cosBound || !registerCosRoot) return project;
    const cfg = (() => {
      try { return JSON.parse(fs.readFileSync(this.configFile, "utf8")); }
      catch { throw new Error("Chat On Steroids configuration could not be read"); }
    })();
    if (!cfg || !Array.isArray(cfg.roots)) throw new Error("Chat On Steroids roots configuration is missing");
    if (cfg.roots.length >= COS_ROOTS_MAX) {
      throw new Error(`Chat On Steroids already has the maximum ${COS_ROOTS_MAX} roots`);
    }
    const existingNames = new Set(cfg.roots.map((root) => root?.name));
    const label = normalizeCosRootName(name || path.basename(project.path), existingNames);
    cfg.roots = [...cfg.roots, { name: label, path: project.path }];
    atomicJson(this.configFile, cfg);
    return this.resolveProject(project.path);
  }
}

const COS_RESERVED_ROOT_NAMES = new Set(["skills"]);
const COS_ROOT_NAME_MAX = 32;
const COS_ROOTS_MAX = 32;

export function normalizeCosRootName(raw, existingNames = new Set()) {
  const used = new Set(
    [...existingNames]
      .filter((v) => typeof v === "string" && v.length > 0)
      .map((v) => v.toLowerCase())
  );
  // COS rootSchema requires /^[a-z0-9][a-z0-9._-]*$/ with max length 32;
  // uppercase or spaces cause loadConfig() to reject config.json and reset all settings.
  let slug = String(raw || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, "-")
    .replace(/^[^a-z0-9]+/, "")
    .replace(/[-._]+$/, "");
  if (!slug) slug = "project";
  if (COS_RESERVED_ROOT_NAMES.has(slug)) slug = `${slug}-folder`;
  const base = slug.slice(0, COS_ROOT_NAME_MAX);
  let candidate = base;
  for (let n = 2; COS_RESERVED_ROOT_NAMES.has(candidate) || used.has(candidate); n += 1) {
    const tail = `-${n}`;
    candidate = `${base.slice(0, Math.max(1, COS_ROOT_NAME_MAX - tail.length))}${tail}`;
  }
  return candidate;
}

export function createStickyThreadStore(opts = {}) {
  return new StickyThreadStore(opts);
}
