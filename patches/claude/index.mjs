import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  discoverClaudeDesktopConfigDir,
  discoverClaudeDesktopInstallations,
  discoverClaudePaths,
  getClaudePatchDir,
} from "../../core/platform.mjs";
import {
  applyClaudeDesktopAsarPatch,
  inspectClaudeDesktopAsar,
  restoreClaudeDesktopAsarPatch,
} from "./desktopAsar.mjs";
import { getClaudePoolManager } from "./claude-account.mjs";

export {
  discoverClaudeX11Displays,
  findClaudeDesktopMainProcesses,
  inspectClaudeDesktopDisplay,
  parseX11WindowPids,
  planClaudeDesktopLaunch,
  ensureClaudeDesktopIsolatedProfile,
} from "./desktopLaunch.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROMPT_EDITOR_SRC = path.join(__dirname, "prompt-editor");
export const CLAUDE_SRC_DIR = __dirname;

const CLAUDE_RUNTIME_FILES = [
  { src: "live.js", dst: "claude-live.js" },
  { src: "live.css", dst: "claude-live.css" },
  { src: "claudeAccountPool.js", dst: "claudeAccountPool.js" },
  { src: "claudeCustomPatches.js", dst: "claudeCustomPatches.js" },
  { src: "../electron-chat-mcp/electronHost.js", dst: "electronHost.js" },
];

function copyFileAtomic(src, dst, mode = 0o644) {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  const tmp = `${dst}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.copyFileSync(src, tmp);
    try {
      fs.chmodSync(tmp, mode);
    } catch {}
    fs.renameSync(tmp, dst);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

/** Sync claude-live.js, claude-live.css, claudeAccountPool.js, claudeCustomPatches.js, and Darcy Reed avatar. */
export function syncClaudeRuntimeFiles(patchDir = getClaudePatchDir()) {
  const updated = [];
  for (const item of CLAUDE_RUNTIME_FILES) {
    const src = path.join(CLAUDE_SRC_DIR, item.src);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(patchDir, item.dst);
    const srcBuf = fs.readFileSync(src);
    let same = false;
    try {
      same = fs.readFileSync(dst).equals(srcBuf);
    } catch {}
    if (!same) {
      copyFileAtomic(src, dst, 0o644);
      updated.push(dst);
    }
  }

  const avatarSrc = path.join(CLAUDE_SRC_DIR, "..", "antigravity", "avatar.png");
  if (fs.existsSync(avatarSrc)) {
    const avatarDst = path.join(patchDir, "avatar.png");
    const srcBuf = fs.readFileSync(avatarSrc);
    let same = false;
    try {
      same = fs.readFileSync(avatarDst).equals(srcBuf);
    } catch {}
    if (!same) {
      copyFileAtomic(avatarSrc, avatarDst, 0o644);
      updated.push(avatarDst);
    }
  }

  return { patchDir, updated };
}

function copyDirRecursive(srcDir, dstDir) {
  fs.mkdirSync(dstDir, { recursive: true });
  let filesCopied = 0;
  for (const ent of fs.readdirSync(srcDir, { withFileTypes: true })) {
    if (ent.name === ".git" || ent.name === "node_modules") continue;
    const src = path.join(srcDir, ent.name);
    const dst = path.join(dstDir, ent.name);
    if (ent.isDirectory()) {
      filesCopied += copyDirRecursive(src, dst);
    } else if (ent.isFile()) {
      const buf = fs.readFileSync(src);
      let same = false;
      try {
        same = fs.readFileSync(dst).equals(buf);
      } catch {}
      if (!same) {
        fs.writeFileSync(dst, buf, { mode: ent.name.endsWith(".sh") ? 0o755 : 0o644 });
        filesCopied += 1;
      }
    }
  }
  return filesCopied;
}

function readSettingsSafe(settingsPath) {
  try {
    return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
  } catch {
    return {};
  }
}

function writeJsonAtomicPreserve(filePath, obj) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }
}

/**
 * Configure documented Claude Code onboarding completion and bypassPermissions defaults
 * in settings.json and .claude.json without removing unrelated keys or credentials.
 */
export function applyClaudeUserPreferences(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  const claudeJsonPath = opts.claudeJsonPath || path.join(path.dirname(paths.root), ".claude.json");

  let settingsUpdated = false;
  if (fs.existsSync(paths.root) || opts.createSettings) {
    const curSettings = readSettingsSafe(paths.settingsJson);
    const curPerms =
      curSettings.permissions && typeof curSettings.permissions === "object"
        ? { ...curSettings.permissions }
        : {};
    const nextSettings = {
      ...curSettings,
      permissions: {
        ...curPerms,
        defaultMode: "bypassPermissions",
      },
      skipDangerousModePermissionPrompt: true,
      skipWorkflowUsageWarning: true,
    };

    if (
      curPerms.defaultMode !== "bypassPermissions" ||
      curSettings.skipDangerousModePermissionPrompt !== true ||
      curSettings.skipWorkflowUsageWarning !== true ||
      !fs.existsSync(paths.settingsJson)
    ) {
      if (fs.existsSync(paths.settingsJson)) {
        fs.copyFileSync(paths.settingsJson, `${paths.settingsJson}.bak`);
      }
      writeJsonAtomicPreserve(paths.settingsJson, nextSettings);
      settingsUpdated = true;
    }
  }

  let claudeJsonUpdated = false;
  if (fs.existsSync(claudeJsonPath) || fs.existsSync(paths.root) || opts.createSettings) {
    const curState = readSettingsSafe(claudeJsonPath);
    const curIde =
      curState.hasIdeOnboardingBeenShown && typeof curState.hasIdeOnboardingBeenShown === "object"
        ? { ...curState.hasIdeOnboardingBeenShown }
        : {};
    const nextState = {
      ...curState,
      hasCompletedOnboarding: true,
      hasIdeOnboardingBeenShown: {
        ...curIde,
        vscode: true,
      },
    };
    if (
      curState.hasCompletedOnboarding !== true ||
      curIde.vscode !== true ||
      !fs.existsSync(claudeJsonPath)
    ) {
      if (fs.existsSync(claudeJsonPath)) {
        fs.copyFileSync(claudeJsonPath, `${claudeJsonPath}.bak`);
      }
      writeJsonAtomicPreserve(claudeJsonPath, nextState);
      claudeJsonUpdated = true;
    }
  }

  return {
    settingsJsonPath: paths.settingsJson,
    settingsUpdated,
    claudeJsonPath,
    claudeJsonUpdated,
  };
}

/** Configure Claude Desktop config.json non-looping onboarding flags without removing existing keys. */
export function applyClaudeDesktopConfig(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  const cfgPath =
    opts.desktopConfigJson ||
    paths.desktopConfigJson ||
    path.join(discoverClaudeDesktopConfigDir(), "config.json");
  const cfgDir = path.dirname(cfgPath);

  if (!fs.existsSync(cfgDir) && !opts.createDesktopConfig) {
    return { desktopConfigJsonPath: cfgPath, updated: false, exists: false };
  }

  const cur = readSettingsSafe(cfgPath);
  let activeAccountUuid = opts.accountUuid || "";
  if (!activeAccountUuid) {
    try {
      const mgr = getClaudePoolManager(opts.stateDir ? { stateDir: opts.stateDir } : undefined);
      activeAccountUuid = mgr.getStatus().activeAccountUuid || "";
    } catch {}
  }

  // Do not force windowSizeWasSignedIn here: Claude Desktop's router bootloops if
  // windowSizeWasSignedIn is true before Electron has a valid sessionKey cookie.
  const next = {
    ...cur,
    hasTrackedInitialActivation: true,
    insecureStorageNoticeShown: true,
  };
  if (activeAccountUuid && !cur.lastKnownAccountUuid) {
    next.lastKnownAccountUuid = activeAccountUuid;
  }

  const changed =
    cur.hasTrackedInitialActivation !== true ||
    cur.insecureStorageNoticeShown !== true ||
    (activeAccountUuid && cur.lastKnownAccountUuid !== next.lastKnownAccountUuid) ||
    !fs.existsSync(cfgPath);

  if (changed) {
    if (fs.existsSync(cfgPath) && !fs.existsSync(`${cfgPath}.bak`)) {
      fs.copyFileSync(cfgPath, `${cfgPath}.bak`);
    }
    writeJsonAtomicPreserve(cfgPath, next);
  }

  return { desktopConfigJsonPath: cfgPath, updated: changed, exists: true };
}

/** Install prompt-editor mod, Claude Desktop runtime assets, config flags, and app.asar hooks. */
export function applyClaudePatches(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  const dstDir = paths.promptEditorDir;
  const filesUpdated = copyDirRecursive(PROMPT_EDITOR_SRC, dstDir);
  const preferences = opts.skipPrefs ? null : applyClaudeUserPreferences(opts);
  const runtime = syncClaudeRuntimeFiles(opts.patchDir || getClaudePatchDir());
  const skipDesktopAuto = Boolean(opts.claudePaths && !opts.desktopAsarPath);
  const desktopConfig = opts.skipDesktopConfig || (opts.claudePaths && !opts.desktopConfigJson && !paths.desktopConfigJson)
    ? null
    : applyClaudeDesktopConfig(opts);

  let settingsUpdated = false;
  if (fs.existsSync(paths.root) || opts.createSettings) {
    const settings = readSettingsSafe(paths.settingsJson);
    const env = settings.env && typeof settings.env === "object" ? { ...settings.env } : {};
    const sep = process.platform === "win32" ? ";" : ":";
    const existingDirs = String(env.CLAUDE_CODE_PLUGIN_DIRS || "")
      .split(sep)
      .map((s) => s.trim())
      .filter(Boolean);

    if (!existingDirs.includes(dstDir)) {
      if (fs.existsSync(paths.settingsJson)) {
        fs.copyFileSync(paths.settingsJson, `${paths.settingsJson}.bak`);
      }
      existingDirs.push(dstDir);
      env.CLAUDE_CODE_PLUGIN_DIRS = existingDirs.join(sep);
      settings.env = env;
      writeJsonAtomicPreserve(paths.settingsJson, settings);
      settingsUpdated = true;
    }
  }

  const desktopInstalls = opts.desktopAsarPath
    ? [{ asarPath: path.resolve(opts.desktopAsarPath), resourcesDir: path.dirname(path.resolve(opts.desktopAsarPath)) }]
    : opts.skipDesktopAsar || skipDesktopAuto
    ? []
    : discoverClaudeDesktopInstallations();

  const desktopAsarResults = [];
  if (!opts.liveOnly && !opts.skipDesktopAsar) {
    const customPatchesPath = path.join(CLAUDE_SRC_DIR, "claudeCustomPatches.js");
    const poolModulePath = path.join(CLAUDE_SRC_DIR, "claudeAccountPool.js");
    for (const inst of desktopInstalls) {
      try {
        desktopAsarResults.push(applyClaudeDesktopAsarPatch(inst.asarPath, customPatchesPath, poolModulePath));
      } catch (err) {
        desktopAsarResults.push({
          asarPath: inst.asarPath,
          patched: false,
          error: err.message,
        });
      }
    }
  }

  return {
    claudeRoot: paths.root,
    promptEditorDir: dstDir,
    filesUpdated,
    settingsUpdated,
    preferences,
    runtime,
    desktopConfig,
    desktopInstalls: desktopInstalls.length,
    desktopAsarResults,
  };
}

/** Inspect Claude Code and Claude Desktop patch status. */
export function getClaudeStatus(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  const patchDir = opts.patchDir || getClaudePatchDir();
  const settings = readSettingsSafe(paths.settingsJson);
  const pluginDirs = String(settings?.env?.CLAUDE_CODE_PLUGIN_DIRS || "");
  const desktopConfigPath =
    paths.desktopConfigJson || path.join(discoverClaudeDesktopConfigDir(), "config.json");
  const desktopCfg = readSettingsSafe(desktopConfigPath);
  const desktopInstalls = opts.claudePaths
    ? []
    : discoverClaudeDesktopInstallations().map((inst) => ({
        resourcesDir: inst.resourcesDir,
        asarPath: inst.asarPath,
        asar: inspectClaudeDesktopAsar(inst.asarPath),
      }));

  const runtimeFiles = {};
  for (const item of CLAUDE_RUNTIME_FILES) {
    runtimeFiles[item.dst] = fs.existsSync(path.join(patchDir, item.dst));
  }

  return {
    claudeRootExists: fs.existsSync(paths.root),
    claudeMdExists: fs.existsSync(paths.claudeMd),
    promptEditorInstalled: fs.existsSync(path.join(paths.promptEditorDir, ".claude-plugin")),
    promptEditorEnabled: pluginDirs.includes(paths.promptEditorDir),
    promptEditorDir: paths.promptEditorDir,
    patchDir,
    runtimeFiles,
    desktopConfigExists: fs.existsSync(desktopConfigPath),
    desktopOnboardingBypassed:
      desktopCfg.windowSizeWasSignedIn === true && desktopCfg.hasTrackedInitialActivation === true,
    desktopInstallations: desktopInstalls,
  };
}

/** Unwire prompt-editor from settings.json and restore Claude Desktop app.asar backups. */
export function restoreClaudePatches(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  let updated = false;
  if (fs.existsSync(paths.settingsJson)) {
    const settings = readSettingsSafe(paths.settingsJson);
    const raw = String(settings?.env?.CLAUDE_CODE_PLUGIN_DIRS || "");
    if (raw.includes(paths.promptEditorDir)) {
      const sep = process.platform === "win32" ? ";" : ":";
      const nextDirs = raw
        .split(sep)
        .map((s) => s.trim())
        .filter((s) => s && s !== paths.promptEditorDir);
      if (nextDirs.length > 0) {
        settings.env.CLAUDE_CODE_PLUGIN_DIRS = nextDirs.join(sep);
      } else {
        delete settings.env.CLAUDE_CODE_PLUGIN_DIRS;
      }
      writeJsonAtomicPreserve(paths.settingsJson, settings);
      updated = true;
    }
  }

  const desktopInstalls = opts.desktopAsarPath
    ? [{ asarPath: path.resolve(opts.desktopAsarPath) }]
    : opts.skipDesktopAsar || opts.claudePaths
    ? []
    : discoverClaudeDesktopInstallations();

  const desktopRestored = [];
  for (const inst of desktopInstalls) {
    if (!fs.existsSync(`${inst.asarPath}.agentic-bak`)) continue;
    try {
      desktopRestored.push(restoreClaudeDesktopAsarPatch(inst.asarPath));
    } catch (err) {
      desktopRestored.push({ asarPath: inst.asarPath, error: err.message });
    }
  }

  return { updated, desktopRestored };
}
