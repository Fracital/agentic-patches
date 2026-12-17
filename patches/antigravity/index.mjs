import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyAsarPatch, inspectAsarStatus, restoreAsarPatch } from "../../core/asar.mjs";
import { discoverAntigravityInstallations, discoverAntigravityUserPaths, getAntigravityPatchDir } from "../../core/platform.mjs";
import { patchLanguageServer } from "./patch_ls_cross_project.mjs";
import { registerMcpBridge } from "../bridge/index.mjs";

const require = createRequire(import.meta.url);
const { applyAntigravityPreferencesToDir } = require("./accountProxy.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SRC_DIR = __dirname;

const RUNTIME_ASSETS = [
  "live.js",
  "live.css",
  "themePresets.js",
  "backgrounds.js",
  "mainLive.js",
  "accountProxy.js",
  "realBrowserAuth.js",
  "stickyThreads.mjs",
  "remoteSyncHub.js",
  "customPatches.js",
  "package.json",
  "icon-2.0.png",
  "avatar.png",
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

/** Sync live.js (with themePresets.js and backgrounds.js prepended for zero-restart hot reload), live.css, and runtime assets into AGY_PATCH_DIR. */
export function syncRuntimePatchDir(patchDir = getAntigravityPatchDir()) {
  const updated = [];
  for (const fname of RUNTIME_ASSETS) {
    const src = fname === "stickyThreads.mjs"
      ? path.join(SRC_DIR, "..", "bridge", fname)
      : path.join(SRC_DIR, fname);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(patchDir, fname);
    let srcBuf = fs.readFileSync(src);
    if (fname === "live.js") {
      const parts = [];
      for (const dep of ["themePresets.js", "backgrounds.js"]) {
        const depSrc = path.join(SRC_DIR, dep);
        if (fs.existsSync(depSrc)) {
          parts.push(fs.readFileSync(depSrc), Buffer.from("\n;\n"));
        }
      }
      if (parts.length > 0) {
        parts.push(srcBuf);
        srcBuf = Buffer.concat(parts);
      }
    }
    let same = false;
    try {
      same = fs.readFileSync(dst).equals(srcBuf);
    } catch {}
    if (!same) {
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const tmp = `${dst}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
      try {
        fs.writeFileSync(tmp, srcBuf, { mode: 0o644 });
        fs.renameSync(tmp, dst);
      } finally {
        try {
          if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
        } catch {}
      }
      updated.push(dst);
    }
  }
  return { patchDir, updated };
}

/** Configure Antigravity Turbo permissions and mark onboarding completed in user state files. */
export function applyAntigravityUserPreferences(opts = {}) {
  const geminiDir = opts.geminiDir || discoverAntigravityUserPaths().geminiDir;
  return applyAntigravityPreferencesToDir(geminiDir, opts);
}

/** Patch unpacked chrome-devtools-mcp BrowserManager.js so autoConnect falls back to launching Chromium without automation flags Google sign-in rejects. */
function patchChromeDevtoolsBrowserManager(resourcesDir) {
  const bmPath = path.join(
    resourcesDir,
    "app.asar.unpacked",
    "node_modules",
    "chrome-devtools-mcp",
    "build",
    "src",
    "BrowserManager.js"
  );
  if (!fs.existsSync(bmPath)) return { status: "missing", bmPath };
  let src = fs.readFileSync(bmPath, "utf8");
  let changed = false;
  if (!src.includes("agy-autoconnect-fallback")) {
    const target = `    async #initBrowser() {\n        if (this.#config.resolved.browserUrl ||\n            this.#config.resolved.wsEndpoint ||\n            this.#config.resolved.autoConnect) {\n            return await this.#connect();\n        }\n        return await this.#launch();\n    }`;
    if (src.includes(target)) {
      const replacement = `    async #initBrowser() {\n        /* agy-autoconnect-fallback */\n        if (this.#config.resolved.browserUrl ||\n            this.#config.resolved.wsEndpoint) {\n            return await this.#connect();\n        }\n        if (this.#config.resolved.autoConnect) {\n            try {\n                return await this.#connect();\n            }\n            catch {\n                return await this.#launch();\n            }\n        }\n        return await this.#launch();\n    }`;
      src = src.replace(target, replacement);
      changed = true;
    }
  }
  const autoTarget = `        args.push('--hide-crash-restore-bubble');\n        const ignoreDefaultArgs = ignoreDefaultChromeArg ?? false;`;
  if (src.includes(autoTarget)) {
    src = src.replace(
      autoTarget,
      `        args.push('--hide-crash-restore-bubble');\n        args.push('--disable-blink-features=AutomationControlled');\n        const ignoreDefaultArgs = ignoreDefaultChromeArg ?? ['--enable-automation'];`
    );
    changed = true;
  }
  if (changed) {
    fs.writeFileSync(bmPath, src, "utf8");
    return { status: "patched", bmPath };
  }
  return { status: "already_patched", bmPath };
}

/** Apply Antigravity runtime files + app.asar hooks + cross-project LS patch. */
export function applyAntigravityPatches(opts = {}) {
  const patchDir = opts.patchDir || getAntigravityPatchDir();
  const runtime = syncRuntimePatchDir(patchDir);
  const preferences = opts.skipPrefs ? null : applyAntigravityUserPreferences(opts);
  const mcpBridge = opts.skipPrefs ? null : registerMcpBridge();

  const installs = opts.asarPath
    ? [
        {
          asarPath: path.resolve(opts.asarPath),
          resourcesDir: path.dirname(path.resolve(opts.asarPath)),
          languageServerPath: path.join(path.dirname(path.resolve(opts.asarPath)), "bin", "language_server"),
        },
      ]
    : discoverAntigravityInstallations();

  const asarResults = [];
  const lsResults = [];
  const customPatchesPath = path.join(SRC_DIR, "customPatches.js");
  const iconPath = path.join(SRC_DIR, "icon-2.0.png");

  for (const inst of installs) {
    if (!opts.liveOnly) {
      asarResults.push(applyAsarPatch(inst.asarPath, customPatchesPath, iconPath));
      try {
        patchChromeDevtoolsBrowserManager(inst.resourcesDir);
      } catch {}
      if (inst.languageServerPath && fs.existsSync(inst.languageServerPath) && !opts.skipLs) {
        try {
          lsResults.push(patchLanguageServer(inst.languageServerPath));
        } catch (err) {
          lsResults.push({ status: "error", lsPath: inst.languageServerPath, error: err.message });
        }
      }
    }
  }

  return {
    runtime,
    preferences,
    mcpBridge,
    installs: installs.length,
    asarResults,
    lsResults,
  };
}

/** Inspect installed Antigravity patch state without making modifications. */
export function getAntigravityStatus(opts = {}) {
  const patchDir = opts.patchDir || getAntigravityPatchDir();
  const installs = discoverAntigravityInstallations();
  const runtimeFiles = {};
  for (const fname of RUNTIME_ASSETS) {
    runtimeFiles[fname] = fs.existsSync(path.join(patchDir, fname));
  }

  const installations = installs.map((inst) => {
    const asar = inspectAsarStatus(inst.asarPath);
    let ls = { exists: Boolean(inst.languageServerPath) };
    if (inst.languageServerPath && fs.existsSync(inst.languageServerPath)) {
      try {
        ls = patchLanguageServer(inst.languageServerPath, { checkOnly: true });
      } catch (err) {
        ls = { status: "error", lsPath: inst.languageServerPath, error: err.message };
      }
    }
    return {
      resourcesDir: inst.resourcesDir,
      asarPath: inst.asarPath,
      asar,
      languageServer: ls,
    };
  });

  return {
    patchDir,
    runtimeFiles,
    installations,
  };
}

/** Restore app.asar.orig and language_server.orig for all detected installs. */
export function restoreAntigravityPatches(opts = {}) {
  const installs = opts.asarPath
    ? [{ asarPath: path.resolve(opts.asarPath), languageServerPath: null }]
    : discoverAntigravityInstallations();

  const restored = [];
  for (const inst of installs) {
    restored.push(restoreAsarPatch(inst.asarPath));
    if (inst.languageServerPath && fs.existsSync(`${inst.languageServerPath}.orig`)) {
      restored.push(patchLanguageServer(inst.languageServerPath, { restore: true }));
    }
  }
  return restored;
}
