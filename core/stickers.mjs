import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverAntigravityUserPaths, getAntigravityPatchDir, getDataDir, getHome } from "./platform.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = path.resolve(__dirname, "..");
export const MANIFEST_PATH = path.join(REPO_ROOT, "stickers", "manifest.json");

/** Load the sticker manifest bundled with agentic-patches. */
export function loadManifest(manifestPath = MANIFEST_PATH) {
  return JSON.parse(fs.readFileSync(manifestPath, "utf8"));
}

/** Return canonical cache directory where transparent sticker GIFs are stored locally. */
export function getStickerCacheDir() {
  return path.join(getDataDir(), "stickers");
}

/** Return legacy/runtime sticker directories that may hold copies on the host. */
export function getDefaultMirrorDirs() {
  const home = getHome();
  const dirs = [
    path.join(getAntigravityPatchDir(), "stickers"),
    path.join(home, "NekoWaifu-gif"),
  ];
  return dirs.filter((d) => fs.existsSync(d));
}

/** Compute hex SHA-256 of a buffer or file. */
export function sha256Buffer(buf) {
  return crypto.createHash("sha256").update(buf).digest("hex");
}

/** Check whether a local file exists and matches its manifest SHA-256 digest. */
export function verifyStickerFile(filePath, expectedSha256) {
  try {
    const buf = fs.readFileSync(filePath);
    return sha256Buffer(buf) === expectedSha256;
  } catch {
    return false;
  }
}

/** Write binary file atomically without leaving partial GIFs behind. */
function writeFileAtomic(filePath, buf) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, buf);
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

/** Locate any valid local transparent copy of `gif` before fetching over HTTPS. */
function findValidLocalSeed(entry, excludeDirs = []) {
  const candidates = [
    path.join(getStickerCacheDir(), entry.gif),
    ...getDefaultMirrorDirs().map((d) => path.join(d, entry.gif)),
  ];
  const excluded = new Set(excludeDirs.map((d) => path.resolve(d)));
  for (const cand of candidates) {
    if (excluded.has(path.resolve(path.dirname(cand)))) continue;
    if (verifyStickerFile(cand, entry.sha256)) {
      return cand;
    }
  }
  return null;
}

/** Resolve a sticker entry by numeric id (0-26) or gif filename. */
export function resolveStickerEntry(idOrFile, manifest = loadManifest()) {
  const key = String(idOrFile).trim();
  if (manifest.stickers?.[key]) {
    return manifest.stickers[key];
  }
  for (const item of Object.values(manifest.stickers || {})) {
    if (item.gif === key || item.emoji === key) {
      return item;
    }
  }
  throw new Error(`Unknown sticker identifier: ${idOrFile}`);
}

/**
 * Fetch and verify a transparent sticker GIF, storing it in the local cache
 * and optionally copying to `outPath` (e.g., a conversation artifact dir).
 */
export async function ensureSticker(idOrFile, opts = {}) {
  const manifest = opts.manifest || loadManifest();
  const entry = resolveStickerEntry(idOrFile, manifest);
  const cacheDir = opts.cacheDir || getStickerCacheDir();
  const cachedPath = path.join(cacheDir, entry.gif);

  let buf = null;
  let source = "cache";

  if (verifyStickerFile(cachedPath, entry.sha256)) {
    buf = fs.readFileSync(cachedPath);
  } else {
    const seed = findValidLocalSeed(entry, [cacheDir]);
    if (seed) {
      buf = fs.readFileSync(seed);
      source = `local:${seed}`;
    } else if (opts.fetchImpl !== false) {
      const fetchFn = opts.fetchImpl || globalThis.fetch;
      if (typeof fetchFn !== "function") {
        throw new Error("No fetch implementation available to download sticker");
      }
      const res = await fetchFn(entry.url);
      if (!res.ok) {
        throw new Error(`Failed to fetch sticker ${entry.gif}: HTTP ${res.status}`);
      }
      const arr = await res.arrayBuffer();
      buf = Buffer.from(arr);
      const digest = sha256Buffer(buf);
      if (digest !== entry.sha256) {
        throw new Error(
          `Checksum mismatch for ${entry.gif}: expected ${entry.sha256}, got ${digest}`
        );
      }
      source = `github:${entry.url}`;
    } else {
      throw new Error(`Sticker ${entry.gif} missing locally and network fetch disabled`);
    }
    writeFileAtomic(cachedPath, buf);
  }

  if (opts.outPath) {
    const dest = path.resolve(opts.outPath);
    if (!verifyStickerFile(dest, entry.sha256)) {
      writeFileAtomic(dest, buf);
    }
  }

  return {
    ...entry,
    cachedPath,
    outPath: opts.outPath ? path.resolve(opts.outPath) : null,
    source,
  };
}

/** Sync all 27 transparent stickers into local cache and optional mirror dirs. */
export async function syncAllStickers(opts = {}) {
  const manifest = opts.manifest || loadManifest();
  const mirrorDirs = opts.mirrorDirs || [];
  const results = [];
  for (const id of Object.keys(manifest.stickers).sort((a, b) => Number(a) - Number(b))) {
    const res = await ensureSticker(id, { ...opts, manifest });
    for (const dir of mirrorDirs) {
      if (!dir) continue;
      const dest = path.join(dir, res.gif);
      if (!verifyStickerFile(dest, res.sha256)) {
        writeFileAtomic(dest, fs.readFileSync(res.cachedPath));
      }
    }
    results.push(res);
  }
  const stickersJsonPath = opts.writeStickersJsonTo;
  if (stickersJsonPath) {
    const legacyMap = {};
    for (const item of Object.values(manifest.stickers)) {
      legacyMap[String(item.id)] = { emoji: item.emoji, gif: item.gif };
    }
    writeFileAtomic(stickersJsonPath, Buffer.from(JSON.stringify(legacyMap, null, 1), "utf8"));
  }
  return results;
}

/**
 * Audit Antigravity brain dirs and sticker pack dirs for mismatched or opaque GIFs.
 * When `fix: true`, replaces any corrupted/opaque sticker with the verified transparent GIF.
 */
export async function auditStickers(opts = {}) {
  const manifest = opts.manifest || loadManifest();
  const byGif = new Map(Object.values(manifest.stickers).map((s) => [s.gif, s]));
  const agyPaths = discoverAntigravityUserPaths();
  const targetDirs = [];

  if (Array.isArray(opts.dirs) && opts.dirs.length > 0) {
    targetDirs.push(...opts.dirs);
  } else {
    targetDirs.push(getStickerCacheDir(), ...getDefaultMirrorDirs());
    if (fs.existsSync(agyPaths.brainDir)) {
      for (const ent of fs.readdirSync(agyPaths.brainDir, { withFileTypes: true })) {
        if (ent.isDirectory()) {
          targetDirs.push(path.join(agyPaths.brainDir, ent.name));
        }
      }
    }
  }

  let checked = 0;
  let valid = 0;
  const mismatched = [];
  const fixed = [];

  for (const dir of targetDirs) {
    if (!fs.existsSync(dir)) continue;
    for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!ent.isFile()) continue;
      const entry = byGif.get(ent.name);
      if (!entry) continue;
      const fullPath = path.join(dir, ent.name);
      checked += 1;
      if (verifyStickerFile(fullPath, entry.sha256)) {
        valid += 1;
      } else {
        mismatched.push({ path: fullPath, gif: entry.gif, id: entry.id });
        if (opts.fix) {
          const ensured = await ensureSticker(entry.id, { ...opts, manifest, outPath: fullPath });
          fixed.push(ensured.outPath);
        }
      }
    }
  }

  return {
    checked,
    valid,
    mismatched,
    fixed,
    clean: mismatched.length === 0 || (Boolean(opts.fix) && fixed.length === mismatched.length),
  };
}
