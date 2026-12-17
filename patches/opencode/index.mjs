import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { addPluginToJsonc, removePluginFromJsonc, scanJsonc } from "./configJsonc.mjs";
import { getDataDir, getHome } from "../../core/platform.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const PLUGIN_SOURCE = path.join(here, "plugin");
const PLUGIN_FILES = ["package.json", "gui-experimental.cjs"];
const STATE_FILE = "opencode-desktop.state.json";
const DEFAULT_ASAR = "/opt/OpenCode/resources/app.asar";

function digest(content) {
  return crypto.createHash("sha256").update(content).digest("hex");
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, "utf8")); } catch { return null; }
}

function atomicWrite(file, data, mode = 0o600) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = `${file}.tmp.${process.pid}.${crypto.randomBytes(6).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, data, { mode });
    fs.renameSync(tmp, file);
  } finally {
    try { fs.unlinkSync(tmp); } catch {}
  }
}

function pathsFor(opts = {}) {
  const home = opts.home ? path.resolve(opts.home) : getHome();
  const platform = opts.platform || process.platform;
  const configRoot = opts.configDir ? path.resolve(opts.configDir)
    : opts.home ? path.join(home, ".config", "opencode")
      : process.env.OPENCODE_CONFIG_DIR ? path.resolve(process.env.OPENCODE_CONFIG_DIR)
        : platform === "win32" ? path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "opencode")
          : path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "opencode");
  const configPath = opts.configPath ? path.resolve(opts.configPath)
    : ["opencode.jsonc", "opencode.json"].map((name) => path.join(configRoot, name))
      .find((file) => fs.existsSync(file)) || path.join(configRoot, "opencode.jsonc");
  const dataRoot = opts.dataDir ? path.resolve(opts.dataDir)
    : opts.home ? path.join(home, ".local", "share", "agentic-patches")
      : getDataDir();
  const pluginDir = opts.pluginDir ? path.resolve(opts.pluginDir) : path.join(dataRoot, "opencode-desktop-plugin");
  const statePath = opts.statePath ? path.resolve(opts.statePath) : path.join(dataRoot, STATE_FILE);
  const backupPath = `${configPath}.agentic-patches-opencode.bak`;
  return { home, configPath, pluginDir, statePath, backupPath };
}

/** Read just the ASAR header and selected small files, not the 255 MB archive. */
export function inspectOpenCodeDesktopAsar(asarPath) {
  const result = { asarPath: path.resolve(asarPath), exists: false, guiSupported: false, version: null, reason: null };
  let fd;
  try {
    fd = fs.openSync(result.asarPath, "r");
    const size = fs.fstatSync(fd).size;
    const prefix = Buffer.alloc(16);
    if (fs.readSync(fd, prefix, 0, 16, 0) !== 16 || prefix.readUInt32LE(0) !== 4) {
      throw new Error("Unrecognized Electron ASAR header");
    }
    const headerSize = prefix.readUInt32LE(4);
    const jsonSize = prefix.readUInt32LE(12);
    if (jsonSize > 8 * 1024 * 1024 || jsonSize < 2 || headerSize > size || jsonSize > headerSize) {
      throw new Error("Invalid or oversized ASAR header");
    }
    result.exists = true;
    const bytes = Buffer.alloc(jsonSize);
    if (fs.readSync(fd, bytes, 0, jsonSize, 16) !== jsonSize) throw new Error("Truncated ASAR header");
    const header = JSON.parse(bytes.toString("utf8"));
    const at = (rel) => {
      let cur = header;
      for (const segment of rel.split("/")) {
        cur = cur?.files?.[segment];
        if (!cur) return null;
      }
      return cur;
    };
    const readEntry = (rel) => {
      const entry = at(rel);
      if (!entry || entry.unpacked || !Number.isSafeInteger(entry.size) || entry.size > 1024 * 1024) return null;
      const offset = 8 + headerSize + Number(entry.offset);
      if (!Number.isSafeInteger(offset) || offset < 0 || offset + entry.size > size) return null;
      const content = Buffer.alloc(entry.size);
      if (fs.readSync(fd, content, 0, content.length, offset) !== content.length) return null;
      return content.toString("utf8");
    };
    const pkgRaw = readEntry("package.json");
    if (!pkgRaw) throw new Error("OpenCode desktop package.json is unavailable");
    const pkg = JSON.parse(pkgRaw);
    result.version = String(pkg.version || "");
    if (pkg.name !== "@opencode/desktop" || !at("out/main/index.js")) {
      throw new Error("Archive is not a recognized OpenCode Desktop build");
    }
    const mainFiles = at("out/main")?.files || {};
    const hostChunks = Object.keys(mainFiles).filter((name) => /^host-[\w-]+\.js$/.test(name));
    // Explicit anchor in OpenCode Desktop v2: main GUI loader validates the
    // default-exported Plugin.define entry for ./gui-experimental.
    for (const name of hostChunks) {
      const source = readEntry(`out/main/${name}`);
      if (source?.includes("gui-experimental") && source.includes("@opencode/plugin/gui")) {
        result.guiSupported = true;
        result.anchor = `out/main/${name}`;
        break;
      }
    }
    if (!result.guiSupported) result.reason = "No recognized OpenCode GUI plugin loader anchor; desktop patch is unsupported";
    return result;
  } catch (err) {
    result.reason = String(err?.message || err);
    return result;
  } finally {
    if (fd !== undefined) fs.closeSync(fd);
  }
}

/** Locate desktop builds without executing OpenCode or changing the ASAR. */
export function discoverOpenCodeDesktopInstallations(opts = {}) {
  const home = opts.home ? path.resolve(opts.home) : getHome();
  const platform = opts.platform || process.platform;
  const candidates = [];
  if (opts.asarPath) {
    candidates.push(path.resolve(opts.asarPath));
  } else {
    if (opts.resourcesDir) candidates.push(path.join(path.resolve(opts.resourcesDir), "app.asar"));
    if (process.env.OPENCODE_DESKTOP_ASAR_PATH) candidates.push(path.resolve(process.env.OPENCODE_DESKTOP_ASAR_PATH));
    if (platform === "linux") candidates.push(
      DEFAULT_ASAR, "/opt/opencode/resources/app.asar", "/usr/lib/opencode/resources/app.asar",
      path.join(home, ".local", "share", "OpenCode", "resources", "app.asar")
    );
    if (platform === "darwin") candidates.push(
      "/Applications/OpenCode.app/Contents/Resources/app.asar",
      path.join(home, "Applications", "OpenCode.app", "Contents", "Resources", "app.asar")
    );
    if (platform === "win32") candidates.push(
      path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs", "OpenCode", "resources", "app.asar"),
      path.join(process.env.PROGRAMFILES || "C:\\Program Files", "OpenCode", "resources", "app.asar")
    );
  }
  const seen = new Set();
  return candidates.filter((candidate) => {
    if (seen.has(candidate)) return false;
    seen.add(candidate);
    return fs.existsSync(candidate);
  }).map((asarPath) => ({ ...inspectOpenCodeDesktopAsar(asarPath), resourcesDir: path.dirname(asarPath) }));
}

function sourceFiles() {
  const result = {};
  for (const name of PLUGIN_FILES) result[name] = fs.readFileSync(path.join(PLUGIN_SOURCE, name));
  return result;
}

function registrationState(configPath, pluginDir) {
  if (!fs.existsSync(configPath)) return { hasPlugin: false, configExists: false, parseError: null };
  try {
    const obj = scanJsonc(fs.readFileSync(configPath, "utf8")).value;
    return { hasPlugin: Array.isArray(obj.plugins) && obj.plugins.includes(pluginDir), configExists: true, parseError: null };
  } catch (err) {
    return { hasPlugin: false, configExists: true, parseError: err.message };
  }
}

/** Read-only status, including installed plugin integrity and ASAR compatibility. */
export function getOpenCodeStatus(opts = {}) {
  const p = pathsFor(opts);
  const desktopInstallations = discoverOpenCodeDesktopInstallations(opts);
  const state = readJson(p.statePath);
  const registration = registrationState(p.configPath, p.pluginDir);
  let filesMatch = true;
  for (const [name, bytes] of Object.entries(sourceFiles())) {
    const dest = path.join(p.pluginDir, name);
    try {
      if (digest(fs.readFileSync(dest)) !== digest(bytes)) filesMatch = false;
    } catch { filesMatch = false; }
  }
  return {
    patchMethod: "native-gui-plugin",
    asarModified: false,
    desktopInstallations,
    supported: desktopInstallations.some((inst) => inst.guiSupported),
    installed: Boolean(state && state.pluginDir === p.pluginDir && registration.hasPlugin && filesMatch),
    pluginFilesMatch: filesMatch,
    configRegistered: registration.hasPlugin,
    configError: registration.parseError,
    pluginDir: p.pluginDir,
    configPath: p.configPath,
    statePath: p.statePath,
    hasBackup: fs.existsSync(p.backupPath),
  };
}

/** Install a first-party OpenCode GUI plugin and register its local directory. */
export function applyOpenCodePatches(opts = {}) {
  const p = pathsFor(opts);
  const before = getOpenCodeStatus(opts);
  if (!before.supported) {
    throw new Error("OpenCode Desktop is unpatchable: no supported GUI plugin loader anchor was found");
  }
  if (before.installed) return { ...before, applied: true, updated: false };

  const prevState = readJson(p.statePath);
  if (prevState && (prevState.configPath !== p.configPath || prevState.pluginDir !== p.pluginDir)) {
    throw new Error("An existing OpenCode plugin installation belongs to another config or directory");
  }
  const src = sourceFiles();
  for (const [name, bytes] of Object.entries(src)) {
    const dest = path.join(p.pluginDir, name);
    if (fs.existsSync(dest) && (!prevState || digest(fs.readFileSync(dest)) !== prevState.files?.[name])) {
      throw new Error(`Refusing to overwrite non-managed OpenCode plugin file: ${name}`);
    }
  }

  const configExisted = fs.existsSync(p.configPath);
  const oldConfig = configExisted ? fs.readFileSync(p.configPath, "utf8") : "{}\n";
  const newConfig = addPluginToJsonc(oldConfig, p.pluginDir);
  if (!prevState && !newConfig.changed) {
    throw new Error("OpenCode plugin path is already configured but has no managed installation record");
  }
  if (!prevState && fs.existsSync(p.backupPath)) {
    throw new Error("Untracked OpenCode config backup already exists; refusing to replace it");
  }
  if (prevState && !fs.existsSync(p.backupPath) && prevState.configExisted) {
    throw new Error("OpenCode config backup is missing; refusing to reapply an incomplete installation");
  }

  const created = [];
  let wroteConfig = false;
  try {
    if (!prevState && configExisted) atomicWrite(p.backupPath, oldConfig, 0o600);
    for (const [name, bytes] of Object.entries(src)) {
      const dest = path.join(p.pluginDir, name);
      if (!fs.existsSync(dest)) created.push(dest);
      atomicWrite(dest, bytes, 0o644);
    }
    if (newConfig.changed) {
      const mode = configExisted ? fs.statSync(p.configPath).mode & 0o777 : 0o600;
      atomicWrite(p.configPath, newConfig.text, mode);
      wroteConfig = true;
    }
    const finalConfig = newConfig.text;
    const nextState = {
      version: 1,
      patchMethod: "native-gui-plugin",
      configPath: p.configPath,
      pluginDir: p.pluginDir,
      configExisted: prevState ? prevState.configExisted : configExisted,
      originalConfigHash: prevState ? prevState.originalConfigHash : digest(oldConfig),
      // If this run only updated a managed plugin file, keep the hash from
      // the first registration. User edits must not become "our" config.
      registeredConfigHash: prevState && !newConfig.changed ? prevState.registeredConfigHash : digest(finalConfig),
      files: Object.fromEntries(Object.entries(src).map(([name, bytes]) => [name, digest(bytes)])),
    };
    atomicWrite(p.statePath, JSON.stringify(nextState, null, 2) + "\n");
    return { ...getOpenCodeStatus(opts), applied: true, updated: true };
  } catch (err) {
    // A failed install must not leave an active plugin registered in config.
    if (wroteConfig && digest(fs.readFileSync(p.configPath)) === digest(newConfig.text)) {
      try {
        if (configExisted) atomicWrite(p.configPath, oldConfig, fs.statSync(p.configPath).mode & 0o777);
        else fs.unlinkSync(p.configPath);
      } catch {}
    }
    for (const dest of created) {
      try { fs.unlinkSync(dest); } catch {}
    }
    throw err;
  }
}

/** Remove only our plugin registration and owned files. Preserve other settings. */
export function restoreOpenCodePatches(opts = {}) {
  const p = pathsFor(opts);
  const state = readJson(p.statePath);
  if (!state || state.configPath !== p.configPath || state.pluginDir !== p.pluginDir) {
    return { restored: false, reason: "No managed OpenCode Desktop plugin installation found" };
  }
  for (const [name, expected] of Object.entries(state.files || {})) {
    const dest = path.join(p.pluginDir, name);
    if (fs.existsSync(dest) && digest(fs.readFileSync(dest)) !== expected) {
      throw new Error(`Refusing to remove modified OpenCode plugin file: ${name}`);
    }
  }
  if (state.configExisted) {
    if (!fs.existsSync(p.backupPath) || digest(fs.readFileSync(p.backupPath)) !== state.originalConfigHash) {
      throw new Error("OpenCode config backup is missing or modified; refusing to restore");
    }
  }
  const currentExists = fs.existsSync(p.configPath);
  if (currentExists) {
    const current = fs.readFileSync(p.configPath, "utf8");
    if (digest(current) === state.registeredConfigHash) {
      if (state.configExisted) {
        if (!fs.existsSync(p.backupPath)) throw new Error("OpenCode config backup missing; refusing to restore");
        const original = fs.readFileSync(p.backupPath);
        if (digest(original) !== state.originalConfigHash) throw new Error("OpenCode config backup integrity check failed");
        atomicWrite(p.configPath, original, fs.statSync(p.configPath).mode & 0o777);
      } else {
        fs.unlinkSync(p.configPath);
      }
    } else {
      const updated = removePluginFromJsonc(current, p.pluginDir);
      if (updated.changed) atomicWrite(p.configPath, updated.text, fs.statSync(p.configPath).mode & 0o777);
    }
  }
  for (const name of Object.keys(state.files || {})) {
    try { fs.unlinkSync(path.join(p.pluginDir, name)); } catch (err) { if (err.code !== "ENOENT") throw err; }
  }
  try { fs.rmdirSync(p.pluginDir); } catch (err) { if (err.code !== "ENOTEMPTY" && err.code !== "ENOENT") throw err; }
  fs.unlinkSync(p.statePath);
  if (state.configExisted) fs.unlinkSync(p.backupPath);
  return { restored: true, configPath: p.configPath, pluginDir: p.pluginDir, asarModified: false };
}

export const applyOpenCodeDesktopPatches = applyOpenCodePatches;
export const getOpenCodeDesktopStatus = getOpenCodeStatus;
export const restoreOpenCodeDesktopPatches = restoreOpenCodePatches;
