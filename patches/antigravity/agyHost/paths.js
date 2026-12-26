"use strict";

/**
 * Paths, config and small helpers shared by the Antigravity host server.
 *
 * Everything here resolves against the same environment variables the rest of
 * the mod suite uses, so the host server sees exactly what the IDE sees:
 *   AGY_PATCH_DIR   runtime patch dir (live.js, live.css, ...)
 *   AGY_GEMINI_DIR  daemon dir that holds the language server handshake files
 *   AGY_HOST_STATE  per host state dir (config, secrets, env registry)
 */

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const crypto = require("node:crypto");

function homeDir() {
  return process.env.HOME || os.homedir();
}

function patchDir() {
  if (process.env.AGY_PATCH_DIR) return path.resolve(process.env.AGY_PATCH_DIR);
  if (process.platform === "win32") {
    return path.join(
      process.env.LOCALAPPDATA || path.join(homeDir(), "AppData", "Local"),
      "antigravity-patch"
    );
  }
  return path.join(
    process.env.XDG_DATA_HOME || path.join(homeDir(), ".local", "share"),
    "antigravity-patch"
  );
}

function daemonDir() {
  const geminiDir = process.env.AGY_GEMINI_DIR
    ? path.resolve(process.env.AGY_GEMINI_DIR)
    : path.join(homeDir(), ".gemini");
  return path.join(geminiDir, "antigravity", "daemon");
}

function hostStateDir() {
  if (process.env.AGY_HOST_STATE) return path.resolve(process.env.AGY_HOST_STATE);
  if (process.platform === "win32") {
    return path.join(
      process.env.LOCALAPPDATA || path.join(homeDir(), "AppData", "Local"),
      "agy-host"
    );
  }
  return path.join(
    process.env.XDG_STATE_HOME || path.join(homeDir(), ".local", "state"),
    "agy-host"
  );
}

function ensureDir(dir, mode) {
  fs.mkdirSync(dir, { recursive: true, mode: mode || 0o700 });
  try {
    fs.chmodSync(dir, mode || 0o700);
  } catch {
    // A pre-existing directory with a different mode is not fatal.
  }
  return dir;
}

/** Write JSON atomically. Secrets always land at 0600. */
function writeJsonAtomic(filePath, obj, mode) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, {
      mode: mode === undefined ? 0o600 : mode,
    });
    fs.renameSync(tmp, filePath);
  } finally {
    if (fs.existsSync(tmp)) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // Best effort.
      }
    }
  }
}

function readJson(filePath, fallback) {
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    return parsed && typeof parsed === "object" ? parsed : fallback;
  } catch {
    return fallback;
  }
}

/** Write a text file atomically at the given mode. */
function writeTextAtomic(filePath, text, mode) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${crypto.randomBytes(4).toString("hex")}`;
  try {
    fs.writeFileSync(tmp, text, { mode: mode === undefined ? 0o600 : mode });
    fs.renameSync(tmp, filePath);
  } finally {
    if (fs.existsSync(tmp)) {
      try {
        fs.unlinkSync(tmp);
      } catch {
        // Best effort.
      }
    }
  }
}

/**
 * Token handling. Tokens are never logged, never returned whole by the status
 * endpoint, and live in 0600 files only.
 */
function randomToken(bytes) {
  return crypto.randomBytes(bytes || 32).toString("hex");
}

function sha256Hex(text) {
  return crypto.createHash("sha256").update(String(text)).digest("hex");
}

function tokenFingerprint(token) {
  if (!token) return "";
  return sha256Hex(token).slice(0, 16);
}

function maskToken(token) {
  if (!token) return "";
  if (token.length <= 8) return "*".repeat(token.length);
  return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

/** Constant-time compare so a token check does not leak length-prefix timing. */
function tokenEquals(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

/**
 * The token the host server hands to a browser. It lives in a 0600 file and is
 * read by the reverse proxy, never by a log line.
 */
function hostTokenPath() {
  return path.join(hostStateDir(), "host-token");
}

function readHostToken() {
  const file = hostTokenPath();
  try {
    const text = fs.readFileSync(file, "utf8").trim();
    return text || "";
  } catch {
    return "";
  }
}

function ensureHostToken() {
  const existing = readHostToken();
  if (existing) return existing;
  const token = randomToken(32);
  writeTextAtomic(hostTokenPath(), `${token}\n`, 0o600);
  return token;
}

/**
 * Locate the live language server handshake file. The language server writes
 * one JSON file per daemon into the daemon dir, holding the http port and the
 * CSRF token. hub_*.json and ls_*.json are both accepted.
 *
 * The daemon dir can hold several stale handshake files, so a candidate is
 * only accepted when its pid is still alive. Among the live ones the highest
 * lsVersion wins, and the daemon's own port wins over everything else.
 */
function findDaemonHandshake(preferredPort) {
  const dir = daemonDir();
  let entries = [];
  try {
    entries = fs.readdirSync(dir);
  } catch {
    return null;
  }
  const candidates = entries
    .filter((name) => (name.startsWith("hub_") || name.startsWith("ls_")) && name.endsWith(".json"))
    .sort();
  let fallback = null;
  for (const name of candidates) {
    const info = readJson(path.join(dir, name), null);
    if (!info) continue;
    const port = Number(info.httpPort || info.port || 0);
    if (!port) continue;
    const pid = Number(info.pid || 0);
    if (pid && !isProcessAlive(pid)) continue;
    const entry = {
      file: path.join(dir, name),
      name,
      port,
      csrfToken: String(info.csrfToken || ""),
      pid,
      lsVersion: String(info.lsVersion || ""),
    };
    if (port === Number(preferredPort)) return entry;
    if (!fallback) {
      fallback = entry;
      continue;
    }
    // Keep the newest language server when several are live.
    if (compareVersions(entry.lsVersion, fallback.lsVersion) > 0) fallback = entry;
  }
  return fallback;
}

/** True when the pid is a live process. */
function isProcessAlive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return err?.code === "EPERM";
  }
}

/** Compare two dotted version strings. */
function compareVersions(a, b) {
  const left = String(a || "").split(/[.-]/);
  const right = String(b || "").split(/[.-]/);
  const len = Math.max(left.length, right.length);
  for (let i = 0; i < len; i += 1) {
    const l = Number(left[i] ?? 0);
    const r = Number(right[i] ?? 0);
    if (Number.isNaN(l) || Number.isNaN(r)) {
      const ls = String(left[i] ?? "");
      const rs = String(right[i] ?? "");
      if (ls !== rs) return ls > rs ? 1 : -1;
      continue;
    }
    if (l !== r) return l > r ? 1 : -1;
  }
  return 0;
}

/**
 * Mint a one-shot bootstrap token the web frontend can put in its URL fragment.
 * The language server exposes POST /auth/mint and wants the daemon CSRF token
 * in the x-codeium-csrf-token header.
 */
async function mintBootstrapToken(daemon) {
  if (!daemon || !daemon.port || !daemon.csrfToken) return "";
  let res;
  try {
    res = await fetch(`http://127.0.0.1:${daemon.port}/auth/mint`, {
      method: "POST",
      headers: { "x-codeium-csrf-token": daemon.csrfToken },
    });
  } catch {
    return "";
  }
  if (!res.ok) return "";
  try {
    const body = await res.json();
    return String(body?.bootstrapToken || "");
  } catch {
    return "";
  }
}

module.exports = {
  compareVersions,
  daemonDir,
  ensureDir,
  ensureHostToken,
  findDaemonHandshake,
  hostStateDir,
  hostTokenPath,
  isProcessAlive,
  maskToken,
  mintBootstrapToken,
  patchDir,
  randomToken,
  readHostToken,
  readJson,
  sha256Hex,
  tokenEquals,
  tokenFingerprint,
  writeJsonAtomic,
  writeTextAtomic,
};
