"use strict";

const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const Module = require("node:module");
const os = require("node:os");
const path = require("node:path");

const IS_WIN = process.platform === "win32";
const HOME_DIR = process.env.HOME || process.env.USERPROFILE || os.homedir();
const LOCAL_APP_DATA = process.env.LOCALAPPDATA || path.join(HOME_DIR, "AppData", "Local");
const ROAMING_APP_DATA = process.env.APPDATA || path.join(HOME_DIR, "AppData", "Roaming");
const DEFAULT_APPIMAGE_PATH = IS_WIN
  ? path.join(LOCAL_APP_DATA, "Programs", "Chat On Steroids", "resources", "app.asar")
  : "/home/dev/Applications/Chat-On-Steroids-Linux-x64.original.AppImage";
const DEFAULT_TARGET_DIR = IS_WIN
  ? path.join(LOCAL_APP_DATA, "antigravity-patch", "cos-runtime")
  : "/home/dev/.local/share/antigravity-patch/cos-runtime";
const DEFAULT_USER_DATA_DIR = IS_WIN
  ? path.join(ROAMING_APP_DATA, "chat-on-steroids")
  : "/home/dev/.config/chat-on-steroids";
const DEFAULT_EXTRACTED_GLOB_PREFIX = "appimage_extracted_";

const noop = () => {};

const embeddedState = {
  started: false,
  entryPath: null,
  targetDir: null,
  userDataDir: null,
  sourceAsar: null,
  startedAt: null,
  exports: null,
  error: null,
  origModuleLoad: null,
  activeTargetPrefix: null,
  activeShim: null,
};

function findExtractedAppAsar(tmpDir = IS_WIN ? os.tmpdir() : "/tmp") {
  if (process.platform === "win32") {
    const winAsar = path.join(LOCAL_APP_DATA, "Programs", "Chat On Steroids", "resources", "app.asar");
    if (fs.existsSync(winAsar)) return winAsar;
  }
  try {
    const entries = fs.readdirSync(tmpDir, { withFileTypes: true });
    for (const ent of entries) {
      if (!ent.isDirectory() || !ent.name.startsWith(DEFAULT_EXTRACTED_GLOB_PREFIX)) continue;
      const candidate = path.join(tmpDir, ent.name, "resources", "app.asar");
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
  } catch {}
  return null;
}

function readAsarHeader(fd) {
  const preamble = Buffer.alloc(16);
  const bytesRead = fs.readSync(fd, preamble, 0, 16, 0);
  if (bytesRead < 16) {
    throw new Error("Invalid ASAR archive: header preamble too short");
  }
  const headerSize = preamble.readUInt32LE(4);
  const jsonLen = preamble.readUInt32LE(12);
  if (jsonLen === 0 || jsonLen > 64 * 1024 * 1024) {
    throw new Error(`Invalid ASAR header JSON length: ${jsonLen}`);
  }
  const jsonBuf = Buffer.alloc(jsonLen);
  fs.readSync(fd, jsonBuf, 0, jsonLen, 16);
  const header = JSON.parse(jsonBuf.toString("utf8"));
  const dataOffset = 8 + headerSize;
  return { header, dataOffset };
}

function resolveAsarNode(header, parts) {
  let node = header;
  for (const part of parts) {
    if (!node || !node.files || typeof node.files !== "object") return null;
    node = node.files[part];
  }
  return node || null;
}

function extractAsarFile(fd, dataOffset, node, destPath) {
  const size = Number(node.size || 0);
  const offset = Number(node.offset || 0);
  if (!Number.isFinite(size) || size < 0 || !Number.isFinite(offset) || offset < 0) {
    throw new Error(`Invalid ASAR file entry for ${destPath}`);
  }
  fs.mkdirSync(path.dirname(destPath), { recursive: true });
  const buf = Buffer.alloc(size);
  if (size > 0) {
    fs.readSync(fd, buf, 0, size, dataOffset + offset);
  }
  fs.writeFileSync(destPath, buf);
}

function extractMainFromAsar(asarPath, targetDir) {
  const fd = fs.openSync(asarPath, "r");
  try {
    const { header, dataOffset } = readAsarHeader(fd);
    const indexNode = resolveAsarNode(header, ["out", "main", "index.js"]);
    if (!indexNode || indexNode.files) {
      throw new Error(`ASAR missing out/main/index.js: ${asarPath}`);
    }
    const entryPath = path.join(targetDir, "out", "main", "index.js");
    extractAsarFile(fd, dataOffset, indexNode, entryPath);

    const chunksDir = path.join(targetDir, "out", "main", "chunks");
    const chunksNode = resolveAsarNode(header, ["out", "main", "chunks"]);
    const extractedChunks = [];
    if (chunksNode && chunksNode.files && typeof chunksNode.files === "object") {
      fs.mkdirSync(chunksDir, { recursive: true });
      for (const [name, child] of Object.entries(chunksNode.files)) {
        if (!child || child.files) continue;
        const dest = path.join(chunksDir, name);
        extractAsarFile(fd, dataOffset, child, dest);
        extractedChunks.push(dest);
      }
    }
    return { entryPath, chunksDir, extractedChunks };
  } finally {
    fs.closeSync(fd);
  }
}

function extractCosMainRuntime(opts = {}) {
  const appImagePath = opts.appImagePath || DEFAULT_APPIMAGE_PATH;
  const targetDir = path.resolve(opts.targetDir || DEFAULT_TARGET_DIR);
  const force = opts.force === true;
  const entryPath = path.join(targetDir, "out", "main", "index.js");
  const chunksDir = path.join(targetDir, "out", "main", "chunks");

  if (!force && fs.existsSync(entryPath)) {
    return {
      ok: true,
      targetDir,
      entryPath,
      chunksDir,
      sourceAsar: opts.asarPath || findExtractedAppAsar() || appImagePath,
      extracted: false,
    };
  }

  const directAsar =
    (opts.asarPath && fs.existsSync(opts.asarPath) ? opts.asarPath : null) ||
    findExtractedAppAsar();

  if (directAsar) {
    const result = extractMainFromAsar(directAsar, targetDir);
    return {
      ok: true,
      targetDir,
      entryPath: result.entryPath,
      chunksDir: result.chunksDir,
      extractedChunks: result.extractedChunks,
      sourceAsar: directAsar,
      extracted: true,
    };
  }

  if (!fs.existsSync(appImagePath)) {
    return {
      ok: false,
      targetDir,
      entryPath,
      chunksDir,
      sourceAsar: null,
      extracted: false,
      error: `COS AppImage not found at ${appImagePath} and no extracted app.asar found in ${IS_WIN ? os.tmpdir() : "/tmp"}`,
    };
  }

  const tmpExtractRoot = fs.mkdtempSync(path.join(os.tmpdir(), "cos-runtime-extract-"));
  try {
    execFileSync(appImagePath, ["--appimage-extract", "resources/app.asar"], {
      cwd: tmpExtractRoot,
      stdio: "ignore",
      timeout: 60000,
    });
    const unpackedAsar = path.join(tmpExtractRoot, "squashfs-root", "resources", "app.asar");
    if (!fs.existsSync(unpackedAsar)) {
      throw new Error(`AppImage extraction did not produce ${unpackedAsar}`);
    }
    const result = extractMainFromAsar(unpackedAsar, targetDir);
    return {
      ok: true,
      targetDir,
      entryPath: result.entryPath,
      chunksDir: result.chunksDir,
      extractedChunks: result.extractedChunks,
      sourceAsar: appImagePath,
      extracted: true,
    };
  } finally {
    try {
      fs.rmSync(tmpExtractRoot, { recursive: true, force: true });
    } catch {}
  }
}

class CosNoopTray {
  constructor() {}
  destroy() {}
  setImage() {}
  setPressedImage() {}
  setToolTip() {}
  setTitle() {}
  setContextMenu() {}
  popUpContextMenu() {}
  closeContextMenu() {}
  displayBalloon() {}
  removeBalloon() {}
  focus() {}
  getBounds() {
    return { x: 0, y: 0, width: 0, height: 0 };
  }
  isDestroyed() {
    return false;
  }
  on() {
    return this;
  }
  once() {
    return this;
  }
  off() {
    return this;
  }
  addListener() {
    return this;
  }
  removeListener() {
    return this;
  }
  removeAllListeners() {
    return this;
  }
  emit() {
    return false;
  }
}

function wrapBrowserWindow(RealBrowserWindow) {
  if (typeof RealBrowserWindow !== "function") {
    return RealBrowserWindow;
  }

  class HeadlessCosBrowserWindow extends RealBrowserWindow {
    constructor(options) {
      const forcedOptions = {
        ...(options && typeof options === "object" ? options : {}),
        show: false,
        skipTaskbar: true,
      };
      super(forcedOptions);
      this.show = noop;
      this.showInactive = noop;
      this.focus = noop;
    }

    show() {}
    showInactive() {}
    focus() {}
  }

  for (const key of Reflect.ownKeys(RealBrowserWindow)) {
    if (key === "prototype" || key === "length" || key === "name") continue;
    const desc = Object.getOwnPropertyDescriptor(RealBrowserWindow, key);
    if (desc) {
      try {
        Object.defineProperty(HeadlessCosBrowserWindow, key, desc);
      } catch {}
    }
  }

  return HeadlessCosBrowserWindow;
}

function wrapApp(realApp, userDataDir) {
  const target = realApp && typeof realApp === "object" ? realApp : {};
  const overrides = {
    requestSingleInstanceLock: () => true,
    quit: noop,
    exit: noop,
    getName: () => "chat-on-steroids",
    getPath: (name) => {
      if (name === "userData") return userDataDir;
      if (typeof target.getPath === "function") {
        return target.getPath(name);
      }
      return userDataDir;
    },
  };

  return new Proxy(target, {
    get(obj, prop, receiver) {
      if (Object.prototype.hasOwnProperty.call(overrides, prop)) {
        return overrides[prop];
      }
      const val = Reflect.get(obj, prop, receiver);
      if (typeof val === "function") {
        return val.bind(obj);
      }
      return val;
    },
  });
}

function createCosElectronShim(realElectron, opts = {}) {
  const base = realElectron && typeof realElectron === "object" ? realElectron : {};
  const userDataDir = opts.userDataDir || DEFAULT_USER_DATA_DIR;
  const wrappedBrowserWindow = wrapBrowserWindow(base.BrowserWindow);
  const wrappedApp = wrapApp(base.app, userDataDir);

  return new Proxy(base, {
    get(target, prop, receiver) {
      if (prop === "BrowserWindow") return wrappedBrowserWindow;
      if (prop === "app") return wrappedApp;
      if (prop === "Tray") return CosNoopTray;
      return Reflect.get(target, prop, receiver);
    },
  });
}

function installCosModuleLoadHook(targetDir, shim) {
  const resolvedDir = path.resolve(targetDir);
  const prefix = resolvedDir.endsWith(path.sep) ? resolvedDir : `${resolvedDir}${path.sep}`;
  embeddedState.activeTargetPrefix = prefix;
  embeddedState.activeShim = shim;

  if (!embeddedState.origModuleLoad) {
    const origLoad = Module._load;
    embeddedState.origModuleLoad = origLoad;
    Module._load = function cosEmbeddedModuleLoad(request, parent, isMain) {
      if (
        request === "electron" &&
        embeddedState.activeShim &&
        embeddedState.activeTargetPrefix &&
        parent &&
        typeof parent.filename === "string" &&
        parent.filename.startsWith(embeddedState.activeTargetPrefix)
      ) {
        return embeddedState.activeShim;
      }
      return origLoad.call(this, request, parent, isMain);
    };
  }
}

function restoreCosModuleLoadHook() {
  if (embeddedState.origModuleLoad) {
    Module._load = embeddedState.origModuleLoad;
    embeddedState.origModuleLoad = null;
  }
  embeddedState.activeTargetPrefix = null;
  embeddedState.activeShim = null;
}

function getEmbeddedCosStatus() {
  return {
    started: embeddedState.started,
    entryPath: embeddedState.entryPath,
    targetDir: embeddedState.targetDir,
    userDataDir: embeddedState.userDataDir,
    sourceAsar: embeddedState.sourceAsar,
    startedAt: embeddedState.startedAt,
    hasExports: embeddedState.exports !== null && embeddedState.exports !== undefined,
    error: embeddedState.error,
  };
}

function startEmbeddedCos(opts = {}) {
  if (embeddedState.started && opts.force !== true) {
    return {
      ok: true,
      alreadyStarted: true,
      status: getEmbeddedCosStatus(),
      exports: embeddedState.exports,
    };
  }

  const userDataDir = opts.userDataDir || DEFAULT_USER_DATA_DIR;
  const extracted = extractCosMainRuntime({
    appImagePath: opts.appImagePath,
    targetDir: opts.targetDir,
    asarPath: opts.asarPath,
    force: opts.forceExtract === true,
  });

  if (!extracted.ok) {
    embeddedState.error = extracted.error || "Failed to extract COS main runtime";
    return {
      ok: false,
      error: embeddedState.error,
      status: getEmbeddedCosStatus(),
      exports: null,
    };
  }

  let realElectron;
  try {
    realElectron = opts.electron || require("electron");
  } catch (err) {
    embeddedState.error = `Electron unavailable: ${err?.message || err}`;
    return {
      ok: false,
      error: embeddedState.error,
      status: getEmbeddedCosStatus(),
      exports: null,
    };
  }

  const shim = createCosElectronShim(realElectron, { userDataDir });
  installCosModuleLoadHook(extracted.targetDir, shim);

  try {
    const resolvedEntry = require.resolve(extracted.entryPath);
    if (opts.force === true && require.cache[resolvedEntry]) {
      delete require.cache[resolvedEntry];
    }
    const cosExports = require(resolvedEntry);
    embeddedState.started = true;
    embeddedState.entryPath = extracted.entryPath;
    embeddedState.targetDir = extracted.targetDir;
    embeddedState.userDataDir = userDataDir;
    embeddedState.sourceAsar = extracted.sourceAsar;
    embeddedState.startedAt = new Date().toISOString();
    embeddedState.exports = cosExports;
    embeddedState.error = null;
    return {
      ok: true,
      alreadyStarted: false,
      status: getEmbeddedCosStatus(),
      exports: cosExports,
    };
  } catch (err) {
    restoreCosModuleLoadHook();
    embeddedState.started = false;
    embeddedState.exports = null;
    embeddedState.error = String(err?.message || err);
    return {
      ok: false,
      error: embeddedState.error,
      status: getEmbeddedCosStatus(),
      exports: null,
    };
  }
}

function stopEmbeddedCos() {
  const wasStarted = embeddedState.started;
  restoreCosModuleLoadHook();
  embeddedState.started = false;
  embeddedState.exports = null;
  embeddedState.startedAt = null;
  embeddedState.error = null;
  return {
    ok: true,
    stopped: wasStarted,
    status: getEmbeddedCosStatus(),
  };
}

module.exports = {
  DEFAULT_APPIMAGE_PATH,
  DEFAULT_TARGET_DIR,
  DEFAULT_USER_DATA_DIR,
  extractCosMainRuntime,
  createCosElectronShim,
  startEmbeddedCos,
  stopEmbeddedCos,
  getEmbeddedCosStatus,
};
