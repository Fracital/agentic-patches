import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { discoverClaudePaths } from "../../core/platform.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const PROMPT_EDITOR_SRC = path.join(__dirname, "prompt-editor");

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

/** Install prompt-editor mod and wire CLAUDE_CODE_PLUGIN_DIRS in ~/.claude/settings.json without disturbing existing keys. */
export function applyClaudePatches(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  const dstDir = paths.promptEditorDir;
  const filesUpdated = copyDirRecursive(PROMPT_EDITOR_SRC, dstDir);
  const preferences = opts.skipPrefs ? null : applyClaudeUserPreferences(opts);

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

  return {
    claudeRoot: paths.root,
    promptEditorDir: dstDir,
    filesUpdated,
    settingsUpdated,
    preferences,
  };
}

/** Inspect Claude Code prompt-editor installation and settings status. */
export function getClaudeStatus(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  const settings = readSettingsSafe(paths.settingsJson);
  const pluginDirs = String(settings?.env?.CLAUDE_CODE_PLUGIN_DIRS || "");
  return {
    claudeRootExists: fs.existsSync(paths.root),
    claudeMdExists: fs.existsSync(paths.claudeMd),
    promptEditorInstalled: fs.existsSync(path.join(paths.promptEditorDir, ".claude-plugin")),
    promptEditorEnabled: pluginDirs.includes(paths.promptEditorDir),
    promptEditorDir: paths.promptEditorDir,
  };
}

/** Unwire prompt-editor from settings.json while preserving unrelated keys. */
export function restoreClaudePatches(opts = {}) {
  const paths = opts.claudePaths || discoverClaudePaths();
  if (!fs.existsSync(paths.settingsJson)) {
    return { updated: false };
  }
  const settings = readSettingsSafe(paths.settingsJson);
  const raw = String(settings?.env?.CLAUDE_CODE_PLUGIN_DIRS || "");
  if (!raw.includes(paths.promptEditorDir)) {
    return { updated: false };
  }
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
  return { updated: true };
}
