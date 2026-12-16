import fs from "node:fs";
import os from "node:os";
import path from "node:path";

/** Return the current user's home directory across Linux, macOS, and Windows. */
export function getHome() {
  return process.env.HOME || process.env.USERPROFILE || os.homedir();
}

/** Return normalized OS platform identifier: linux, darwin, or win32. */
export function getPlatform() {
  return process.platform;
}

/** Return the config directory for agentic-patches on the host OS. */
export function getConfigDir() {
  if (process.env.AGENTIC_PATCHES_CONFIG_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_CONFIG_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), "agentic-patches");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  return path.join(process.env.XDG_CONFIG_HOME || path.join(home, ".config"), "agentic-patches");
}

/** Return the data directory for agentic-patches assets and caches. */
export function getDataDir() {
  if (process.env.AGENTIC_PATCHES_DATA_DIR) {
    return path.resolve(process.env.AGENTIC_PATCHES_DATA_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agentic-patches");
  }
  if (process.platform === "darwin") {
    return path.join(home, "Library", "Application Support", "agentic-patches");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "agentic-patches");
}

/** Return the runtime Antigravity patch directory watched by customPatches.js. */
export function getAntigravityPatchDir() {
  if (process.env.AGY_PATCH_DIR) {
    return path.resolve(process.env.AGY_PATCH_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "antigravity-patch");
  }
  return path.join(process.env.XDG_DATA_HOME || path.join(home, ".local", "share"), "antigravity-patch");
}

/** Return the state directory for agy-account and proxy state. */
export function getAccountStateDir() {
  if (process.env.AGY_STATE_DIR) {
    return path.resolve(process.env.AGY_STATE_DIR);
  }
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agy-account");
  }
  return path.join(process.env.XDG_STATE_HOME || path.join(home, ".local", "state"), "agy-account");
}

/** Return the directory where user CLI shims are installed. */
export function getBinDir() {
  const home = getHome();
  if (process.platform === "win32") {
    return path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "agentic-patches", "bin");
  }
  const localBin = path.join(home, ".local", "bin");
  const homeBin = path.join(home, "bin");
  if (fs.existsSync(homeBin) && !fs.existsSync(localBin)) return homeBin;
  return localBin;
}

/** Discover Claude Code config, rules, mods, and settings paths. */
export function discoverClaudePaths() {
  const home = getHome();
  const root = process.env.CLAUDE_CONFIG_DIR ? path.resolve(process.env.CLAUDE_CONFIG_DIR) : path.join(home, ".claude");
  return {
    root,
    claudeMd: path.join(root, "CLAUDE.md"),
    settingsJson: path.join(root, "settings.json"),
    modsDir: path.join(root, "mods"),
    promptEditorDir: path.join(root, "mods", "prompt-editor"),
  };
}

/** Discover Antigravity user profile, plugins, and brain paths. */
export function discoverAntigravityUserPaths() {
  const home = getHome();
  const geminiDir = process.env.AGY_GEMINI_DIR ? path.resolve(process.env.AGY_GEMINI_DIR) : path.join(home, ".gemini");
  const pluginsDir = path.join(geminiDir, "config", "plugins");
  const vidaGlobalRule = path.join(pluginsDir, "vida-global", "rules", "claude.md");
  const fallbackGeminiMd = path.join(geminiDir, "GEMINI.md");
  return {
    geminiDir,
    antigravityDir: path.join(geminiDir, "antigravity"),
    brainDir: path.join(geminiDir, "antigravity", "brain"),
    daemonDir: path.join(geminiDir, "antigravity", "daemon"),
    projectsDir: path.join(geminiDir, "config", "projects"),
    pluginsDir,
    ruleFile: fs.existsSync(vidaGlobalRule) ? vidaGlobalRule : fallbackGeminiMd,
    vidaGlobalRule,
    fallbackGeminiMd,
  };
}

/** Return platform-specific executable name for the Antigravity language server. */
export function getLanguageServerBinaryName() {
  return process.platform === "win32" ? "language_server.exe" : "language_server";
}

/** Search standard OS locations for Antigravity resource directories containing app.asar. */
export function discoverAntigravityInstallations() {
  const candidates = [];
  const home = getHome();

  if (process.env.AGY_ASAR_PATH) {
    candidates.push(path.dirname(path.resolve(process.env.AGY_ASAR_PATH)));
  }
  if (process.env.AGY_RESOURCES_DIR) {
    candidates.push(path.resolve(process.env.AGY_RESOURCES_DIR));
  }

  if (process.platform === "linux") {
    const appRoots = [
      path.join(home, "Applications"),
      path.join(home, ".local", "share"),
      "/opt",
      "/usr/lib",
      "/usr/share",
    ];
    for (const base of appRoots) {
      try {
        for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
          if (!ent.isDirectory() && !ent.isSymbolicLink()) continue;
          if (/^antigravity/i.test(ent.name)) {
            candidates.push(path.join(base, ent.name, "resources"));
          }
        }
      } catch {}
    }
  } else if (process.platform === "darwin") {
    const appRoots = ["/Applications", path.join(home, "Applications")];
    for (const base of appRoots) {
      try {
        for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
          if (/^antigravity.*\.app$/i.test(ent.name)) {
            candidates.push(path.join(base, ent.name, "Contents", "Resources"));
          }
        }
      } catch {}
    }
  } else if (process.platform === "win32") {
    const appRoots = [
      path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), "Programs"),
      process.env.ProgramFiles || "C:\\Program Files",
      process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)",
    ];
    for (const base of appRoots) {
      try {
        for (const ent of fs.readdirSync(base, { withFileTypes: true })) {
          if (/^antigravity/i.test(ent.name)) {
            candidates.push(path.join(base, ent.name, "resources"));
          }
        }
      } catch {}
    }
  }

  const seen = new Set();
  const results = [];
  const lsName = getLanguageServerBinaryName();
  for (const resDir of candidates) {
    let resolved;
    try {
      resolved = fs.realpathSync(resDir);
    } catch {
      continue;
    }
    if (seen.has(resolved)) continue;
    const asarPath = path.join(resolved, "app.asar");
    if (!fs.existsSync(asarPath)) continue;
    seen.add(resolved);
    const lsPath = path.join(resolved, "bin", lsName);
    results.push({
      resourcesDir: resolved,
      asarPath,
      origAsarPath: `${asarPath}.orig`,
      languageServerPath: fs.existsSync(lsPath) ? lsPath : null,
    });
  }
  return results;
}
