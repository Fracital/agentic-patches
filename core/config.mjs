import fs from "node:fs";
import path from "node:path";
import { getConfigDir } from "./platform.mjs";

export const DEFAULT_CONFIG = {
  repo: "Fracital/agentic-patches",
  branch: "main",
  stickerReleaseTag: "stickers-v1",
  autoUpdateCheck: true,
  stickerDirs: [],
  // Naming-convention convenience default (not a safety guarantee): operators should explicitly
  // list any protected installs (e.g. "antigravity-ref", "antigravity-staging") here or via --exclude-install.
  excludedInstalls: ["*-ref"],
  promptSync: {
    mode: "auto",
    syncOnApply: false,
  },
};

/** Return the config file path on disk. */
export function getConfigFilePath() {
  return path.join(getConfigDir(), "config.json");
}

/** Write JSON atomically with restrictive permissions when supported. */
export function writeJsonAtomic(filePath, obj, mode = 0o644) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmpPath, JSON.stringify(obj, null, 2) + "\n", { mode });
    fs.renameSync(tmpPath, filePath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

/** Read user configuration merged with defaults. */
export function loadConfig() {
  const filePath = getConfigFilePath();
  let parsed = {};
  try {
    parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {}
  return {
    ...DEFAULT_CONFIG,
    ...(parsed && typeof parsed === "object" ? parsed : {}),
    promptSync: {
      ...DEFAULT_CONFIG.promptSync,
      ...(parsed?.promptSync && typeof parsed.promptSync === "object" ? parsed.promptSync : {}),
    },
  };
}

/** Save updated configuration fields and return the resulting config object. */
export function saveConfig(partial) {
  const current = loadConfig();
  const next = {
    ...current,
    ...partial,
    promptSync: {
      ...current.promptSync,
      ...(partial?.promptSync || {}),
    },
  };
  writeJsonAtomic(getConfigFilePath(), next);
  return next;
}
