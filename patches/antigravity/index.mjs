import fs from "node:fs";
import os from "node:os";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { applyAsarPatch, inspectAsarStatus, readAsar, restoreAsarPatch } from "../../core/asar.mjs";
import { loadConfig } from "../../core/config.mjs";
import { discoverAntigravityInstallations, discoverAntigravityUserPaths, getAntigravityPatchDir } from "../../core/platform.mjs";
import { patchLanguageServer } from "./patch_ls_cross_project.mjs";
import {
  CUSTOM_MODELS_GUARD_NOT_FOUND,
  CUSTOM_MODELS_SKIP_REASON,
  patchLanguageServerCustomModels,
} from "./patch_ls_custom_models.mjs";
import { restoreLanguageServerOAuthEndpoint } from "./patch_ls_oauth_endpoint.mjs";
import { registerMcpBridge } from "../bridge/index.mjs";

const require = createRequire(import.meta.url);
const { applyAntigravityPreferencesToDir } = require("./accountProxy.js");

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const SRC_DIR = __dirname;
export const KALI_MCP_SERVER_NAME = "kali-mcp";
export const KALI_MCP_SCRIPT_PATH = path.resolve(SRC_DIR, "..", "kali-mcp", "server.mjs");

const RUNTIME_ASSETS = [
  "live.js",
  "live.css",
  "domBus.js",
  "conversationStore.js",
  "themePresets.js",
  "backgrounds.js",
  "tabStrip.js",
  "tabAutocomplete.js",
  "multiMonitor.js",
  "multiMonitorUi.js",
  "cosBridge.js",
  "cosEmbedded.js",
  "cosUi.js",
  "voiceAgentMain.js",
  "voiceAgentUi.js",
  "askUserQuestion.js",
  "swarm.css",
  "mainLive.js",
  "accountProxy.js",
  "planBudgetRuntime.js",
  "winSystemPromptPreamble.js",
  "noSpawnGuard.js",
  "learningLoop.js",
  "liveJsSelfHeal.js",
  "winAgentMistakesLedger.js",
  "toolCompat.js",
  "chatgptCos.js",
  "personaMod.js",
  "orchestratorPolicer.js",
  "modelFallback.js",
  "freebuffProvider.js",
  "realBrowserAuth.js",
  "remoteSyncHub.js",
  "customPatches.js",
  "agy-agents.mjs",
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

/** Ensure agy-agents and Linux agy-chrome-cdp CLI symlinks resolve cleanly across ~/.local/bin, ~/bin, and patchDir. */
export function ensureCliSymlinks(patchDir = getAntigravityPatchDir()) {
  const home = process.env.HOME || process.env.USERPROFILE || os.homedir();
  const homeBinDir = path.join(home, "bin");
  const linked = [];

  if (process.platform === "win32") {
    const target = path.join(SRC_DIR, "agy-agents.mjs");
    if (fs.existsSync(target)) {
      const localApp = process.env.LOCALAPPDATA || path.join(home, "AppData", "Local");
      const wrapperContent = `@echo off\r\nnode "${target}" %*\r\n`;
      const cmdTargets = [
        path.join(localApp, "agentic-patches", "bin", "agy-agents.cmd"),
        path.join(patchDir, "agy-agents.cmd"),
      ];
      for (const cmdPath of cmdTargets) {
        try {
          fs.mkdirSync(path.dirname(cmdPath), { recursive: true });
          let prev = null;
          try { prev = fs.readFileSync(cmdPath, "utf8"); } catch {}
          if (prev !== wrapperContent) {
            fs.writeFileSync(cmdPath, wrapperContent, "ascii");
          }
          linked.push(cmdPath);
        } catch {}
      }
    }
    return linked;
  }

  const linkOne = (target, linkPaths) => {
    if (!fs.existsSync(target)) return;
    try {
      fs.chmodSync(target, 0o755);
    } catch {}
    for (const linkPath of linkPaths) {
      try {
        fs.mkdirSync(path.dirname(linkPath), { recursive: true });
        let currentTarget = null;
        try {
          currentTarget = fs.readlinkSync(linkPath);
        } catch {}
        if (currentTarget === target) {
          linked.push(linkPath);
          continue;
        }
        try {
          fs.lstatSync(linkPath);
          fs.unlinkSync(linkPath);
        } catch {}
        fs.symlinkSync(target, linkPath);
        linked.push(linkPath);
      } catch {}
    }
  };

  const agentLinks = [
    path.join(home, ".local", "bin", "agy-agents"),
    path.join(patchDir, "agy-agents"),
  ];
  if (fs.existsSync(homeBinDir)) {
    agentLinks.push(path.join(homeBinDir, "agy-agents"));
  }
  linkOne(path.join(SRC_DIR, "agy-agents.mjs"), agentLinks);

  if (process.platform === "linux") {
    linkOne(path.join(SRC_DIR, "agy-chrome-cdp.sh"), [
      path.join(home, ".local", "bin", "agy-chrome-cdp"),
    ]);
  }

  return linked;
}

/** Discover standalone SSH hub language_server binaries under ~/.antigravity-hub-server/bin/. */
function discoverHubServerLanguageServers() {
  const home = process.env.HOME || os.homedir();
  const hubBinDir = path.join(home, ".antigravity-hub-server", "bin");
  if (!fs.existsSync(hubBinDir)) return [];
  const found = [];
  const lsName = process.platform === "win32" ? "language_server.exe" : "language_server";
  try {
    for (const ent of fs.readdirSync(hubBinDir, { withFileTypes: true })) {
      if (!ent.isDirectory()) continue;
      const lsPath = path.join(hubBinDir, ent.name, lsName);
      if (fs.existsSync(lsPath)) found.push(lsPath);
    }
  } catch {}
  return found;
}

/** Sync live.js (with domBus.js, conversationStore.js, themePresets.js, backgrounds.js, tabStrip.js, tabAutocomplete.js, multiMonitorUi.js, voiceAgentUi.js, and askUserQuestion.js prepended for zero-restart hot reload), live.css, and runtime assets into AGY_PATCH_DIR.
 * Note: Proxy ports are NEVER baked into shared live.js because multiple Antigravity installs share PATCH_DIR;
 * each main process injects its own live mgr.cloudCodePort at executeJavaScript time and via globalThis.__agyLiveCloudCodePort.
 */
export function syncRuntimePatchDir(patchDir = getAntigravityPatchDir()) {
  const updated = [];
  for (const fname of RUNTIME_ASSETS) {
    const src = path.join(SRC_DIR, fname);
    if (!fs.existsSync(src)) continue;
    const dst = path.join(patchDir, fname);
    let srcBuf = fs.readFileSync(src);
    if (fname === "live.js") {
      // Strip any stale embedded tabStrip.js or askUserQuestion.js blocks from source live.js
      // before prepending so rebuilds always ship exactly one current copy of each module.
      const countOcc = (haystack, needle) => {
        let c = 0, p = 0;
        while ((p = haystack.indexOf(needle, p)) !== -1) { c += 1; p += needle.length; }
        return c;
      };
      const stripEmbeddedBlock = (srcText, finder) => {
        let out = srcText;
        while (true) {
          const range = finder(out);
          if (!range) break;
          out = out.slice(0, range.start) + out.slice(range.end);
        }
        return out;
      };
      let liveBody = srcBuf.toString("utf8");
      liveBody = stripEmbeddedBlock(liveBody, (text) => {
        const marker = 'const STORAGE_KEY = "agy.tabStrip.v1";';
        const idx = text.indexOf(marker);
        if (idx === -1) return null;
        const start = text.lastIndexOf("(() => {", idx);
        const tailIdx = text.indexOf("window.__agyTabStrip = createBrowserController();", idx);
        if (start === -1 || tailIdx === -1) return null;
        const endRaw = text.indexOf("})();", tailIdx);
        if (endRaw === -1) return null;
        return { start, end: endRaw + "})();".length };
      });
      liveBody = stripEmbeddedBlock(liveBody, (text) => {
        const startMarker = "(function initAskUserQuestionModule(rootFactory) {";
        const tailMarker = "    stopAskUserPolling,\n  };\n});";
        const start = text.indexOf(startMarker);
        if (start === -1) return null;
        const tailIdx = text.indexOf(tailMarker, start);
        if (tailIdx === -1) return null;
        return { start, end: tailIdx + tailMarker.length };
      });
      const parts = [];
      for (const dep of ["domBus.js", "conversationStore.js", "themePresets.js", "backgrounds.js", "tabStrip.js", "tabAutocomplete.js", "multiMonitorUi.js", "cosUi.js", "voiceAgentUi.js", "askUserQuestion.js"]) {
        const depSrc = path.join(SRC_DIR, dep);
        if (fs.existsSync(depSrc)) {
          parts.push(fs.readFileSync(depSrc), Buffer.from("\n;\n"));
        }
      }
      if (parts.length > 0) {
        parts.push(Buffer.from(liveBody, "utf8"));
        srcBuf = Buffer.concat(parts);
      }
      const bundledText = srcBuf.toString("utf8");
      const tabCount = countOcc(bundledText, 'const STORAGE_KEY = "agy.tabStrip.v1";');
      if (tabCount !== 1) {
        throw new Error(`live.js dedup guard failed: expected 1 tabStrip.js copy, got ${tabCount}`);
      }
      const askCount = countOcc(bundledText, "window.__agyAskUserQuestion =");
      if (askCount !== 1) {
        throw new Error(`live.js dedup guard failed: expected 1 askUserQuestion.js copy, got ${askCount}`);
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
  const bundledPersonasDir = path.join(SRC_DIR, "personas");
  if (fs.existsSync(bundledPersonasDir)) {
    for (const ent of fs.readdirSync(bundledPersonasDir, { withFileTypes: true })) {
      if (!ent.isFile() || !ent.name.endsWith(".json")) continue;
      const src = path.join(bundledPersonasDir, ent.name);
      const dst = path.join(patchDir, "personas", ent.name);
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
  }
  if (updated.some((p) => path.basename(p) === "multiMonitor.js")) {
    const mainLiveDst = path.join(patchDir, "mainLive.js");
    if (fs.existsSync(mainLiveDst) && !updated.includes(mainLiveDst)) {
      try {
        const now = new Date();
        fs.utimesSync(mainLiveDst, now, now);
      } catch {}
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

function runOAuthEndpointRestore(lsPath, opts = {}) {
  try {
    return restoreLanguageServerOAuthEndpoint(lsPath, opts);
  } catch (err) {
    return { status: "error", lsPath: path.resolve(lsPath), error: err?.message || String(err) };
  }
}

function runCustomModelsPatch(lsPath, opts = {}) {
  try {
    return patchLanguageServerCustomModels(lsPath, opts);
  } catch (err) {
    if (err?.code === CUSTOM_MODELS_GUARD_NOT_FOUND) {
      return {
        status: "skipped",
        reason: CUSTOM_MODELS_SKIP_REASON,
        lsPath: path.resolve(lsPath),
      };
    }
    return { status: "error", lsPath, error: err.message };
  }
}

/**
 * Idempotently register kali-mcp in Antigravity's mcp_config.json without clobbering
 * an existing user-configured kali-mcp entry or any unrelated keys.
 */
export function registerKaliMcp(opts = {}) {
  const homeDir = opts.homeDir || process.env.HOME || os.homedir();
  const filePath =
    opts.mcpConfigPath ||
    (opts.geminiDir
      ? path.join(opts.geminiDir, "config", "mcp_config.json")
      : path.join(homeDir, ".gemini", "config", "mcp_config.json"));
  const serverName = opts.serverName || KALI_MCP_SERVER_NAME;
  const scriptPath = opts.scriptPath || KALI_MCP_SCRIPT_PATH;
  const entry = {
    command: opts.nodeBin || process.execPath || "node",
    args: [scriptPath],
  };

  let obj = {};
  if (fs.existsSync(filePath)) {
    try {
      const rawText = fs.readFileSync(filePath, "utf8");
      const parsed = process.platform === "win32" ? (rawText.trim() ? JSON.parse(rawText) : {}) : JSON.parse(rawText);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        obj = parsed;
      } else {
        return { filePath, serverName, updated: false, preserved: false, reason: "invalid_json" };
      }
    } catch {
      // Avoid overwriting a corrupt user config file.
      return { filePath, serverName, updated: false, preserved: false, reason: "invalid_json" };
    }
  }

  if (!obj.mcpServers || typeof obj.mcpServers !== "object" || Array.isArray(obj.mcpServers)) {
    obj.mcpServers = {};
  }

  // Preserve any existing user entry for kali-mcp rather than replacing custom env or args.
  if (Object.prototype.hasOwnProperty.call(obj.mcpServers, serverName)) {
    return { filePath, serverName, updated: false, preserved: true };
  }

  obj.mcpServers[serverName] = entry;
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(obj, null, 2)}\n`, { mode: 0o600 });
    fs.renameSync(tmp, filePath);
  } finally {
    try {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    } catch {}
  }

  return { filePath, serverName, updated: true, preserved: false };
}

export function getInstallDirName(inst) {
  const resDir = inst?.resourcesDir || (inst?.asarPath ? path.dirname(path.resolve(inst.asarPath)) : "");
  if (!resDir) return "";
  return path.basename(path.dirname(resDir));
}

function matchesInstallPattern(dirName, pattern) {
  const name = String(dirName || "").trim().toLowerCase();
  const pat = String(pattern || "").trim().toLowerCase();
  if (!name || !pat) return false;
  if (!pat.includes("*")) return name === pat;
  const escaped = pat.replace(/[.+?^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*");
  return new RegExp(`^${escaped}$`, "i").test(name);
}

export function filterAntigravityInstallations(
  installs,
  { includeInstalls = [], excludeInstalls = [], configExcludedInstalls = [], forceIncludeExcluded = false } = {}
) {
  const inc = new Set((includeInstalls || []).map((s) => String(s || "").trim().toLowerCase()).filter(Boolean));
  const excPatterns = [
    ...(Array.isArray(configExcludedInstalls) ? configExcludedInstalls : []),
    ...(Array.isArray(excludeInstalls) ? excludeInstalls : []),
  ]
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  const targeted = [];
  const excluded = [];
  const forcedOverrides = [];
  for (const inst of installs || []) {
    const dirName = getInstallDirName(inst);
    const key = dirName.toLowerCase();
    const matchedExclusion = excPatterns.find((p) => matchesInstallPattern(dirName, p)) || "";
    if (matchedExclusion) {
      if (inc.has(key) && forceIncludeExcluded === true) {
        targeted.push(inst);
        forcedOverrides.push({ inst, dirName, matchedExclusion });
      } else {
        excluded.push({
          inst,
          dirName,
          reason: inc.has(key)
            ? `excluded by operator/config policy (${matchedExclusion}); pass --force-include-excluded to override`
            : `excluded by operator/config policy (${matchedExclusion})`,
        });
      }
      continue;
    }
    if (inc.size > 0) {
      if (inc.has(key)) {
        targeted.push(inst);
      } else {
        excluded.push({ inst, dirName, reason: "excluded by operator request" });
      }
    } else {
      targeted.push(inst);
    }
  }
  return { targeted, excluded, forcedOverrides };
}

export function resolveInstallPatchDir(
  inst,
  {
    defaultPatchDir = getAntigravityPatchDir(),
    patchDir = "",
    isolatedPatchDir = false,
    sharedPatchDir = false,
    totalDiscoveredCount = 1,
  } = {}
) {
  if (patchDir) return path.resolve(patchDir);
  const shouldIsolate = Boolean(isolatedPatchDir || (totalDiscoveredCount > 1 && !sharedPatchDir));
  if (!shouldIsolate) return path.resolve(defaultPatchDir);
  const dirName = getInstallDirName(inst);
  if (!dirName) {
    throw new Error(
      `[antigravity] Cannot determine install directory name for ${inst?.asarPath || "unknown install"}; refusing to fall back to shared PATCH_DIR.`
    );
  }
  return path.join(path.dirname(path.resolve(defaultPatchDir)), `${path.basename(path.resolve(defaultPatchDir))}-${dirName}`);
}

export function bakeCustomPatchesForInstall(repoCustomPatchesPath, bakedPatchDir) {
  const src = fs.readFileSync(repoCustomPatchesPath, "utf8");
  if (!bakedPatchDir) return src;
  return src.replace(
    /^const BAKED_PATCH_DIR = "";$/m,
    () => `const BAKED_PATCH_DIR = ${JSON.stringify(path.resolve(bakedPatchDir))};`
  );
}

function normalizeBakedPatchDirForSkew(txt) {
  return String(txt || "").replace(/^const BAKED_PATCH_DIR = ".*";$/m, 'const BAKED_PATCH_DIR = "";');
}

export function checkAsarCustomPatchesSkew(asarPath, repoCustomPatchesPath) {
  try {
    if (!fs.existsSync(asarPath) || !fs.existsSync(repoCustomPatchesPath)) return null;
    const parsed = readAsar(asarPath);
    const entry = parsed.header?.files?.dist?.files?.["customPatches.js"];
    if (!entry) {
      return { drifted: true, reason: "dist/customPatches.js missing from app.asar", missingCapabilities: [] };
    }
    const asarBuf = parsed.raw.subarray(
      parsed.dataOffset + Number(entry.offset),
      parsed.dataOffset + Number(entry.offset) + Number(entry.size)
    );
    const repoBuf = fs.readFileSync(repoCustomPatchesPath);
    if (asarBuf.equals(repoBuf)) return { drifted: false, missingCapabilities: [] };
    const asarTxt = asarBuf.toString("utf8");
    const repoTxt = repoBuf.toString("utf8");
    if (normalizeBakedPatchDirForSkew(asarTxt) === normalizeBakedPatchDirForSkew(repoTxt)) {
      return { drifted: false, missingCapabilities: [] };
    }
    const trackedCaps = [
      { name: "__agySupportsAskUserAuth", re: /\.__agySupportsAskUserAuth\s*=\s*true\b/ },
      { name: "x-agy-ask-user-token", re: /\[["']x-agy-ask-user-token["']\]\s*=/ },
      { name: "askUserQuestion.js", re: /filename\s*!==\s*["']askUserQuestion\.js["']/ },
    ];
    const missingCapabilities = trackedCaps
      .filter((cap) => cap.re.test(repoTxt) && !cap.re.test(asarTxt))
      .map((cap) => cap.name);
    return {
      drifted: true,
      asarBytes: asarBuf.length,
      repoBytes: repoBuf.length,
      missingCapabilities,
    };
  } catch (err) {
    return { drifted: true, reason: err?.message || String(err), missingCapabilities: [] };
  }
}

/** Apply Antigravity runtime files + app.asar hooks + language_server ELF patches. */
export function applyAntigravityPatches(opts = {}) {
  const discoveredInstalls = opts.asarPath
    ? [
        {
          asarPath: path.resolve(opts.asarPath),
          resourcesDir: path.dirname(path.resolve(opts.asarPath)),
          languageServerPath: path.join(
            path.dirname(path.resolve(opts.asarPath)),
            "bin",
            process.platform === "win32" ? "language_server.exe" : "language_server"
          ),
        },
      ]
    : discoverAntigravityInstallations();

  const configExcludedInstalls = Array.isArray(opts.configExcludedInstalls)
    ? opts.configExcludedInstalls
    : (loadConfig()?.excludedInstalls || []);

  const { targeted: installs, excluded: excludedInstalls, forcedOverrides } = opts.asarPath
    ? { targeted: discoveredInstalls, excluded: [], forcedOverrides: [] }
    : filterAntigravityInstallations(discoveredInstalls, {
        includeInstalls: opts.includeInstalls,
        excludeInstalls: opts.excludeInstalls,
        configExcludedInstalls,
        forceIncludeExcluded: Boolean(opts.forceIncludeExcluded),
      });

  for (const ov of forcedOverrides) {
    console.warn(
      `[antigravity] WARNING: --force-include-excluded overriding exclusion (${ov.matchedExclusion}) for ${ov.dirName} (${ov.inst.asarPath})!`
    );
  }

  const defaultPatchDir = getAntigravityPatchDir();
  const totalDiscoveredCount = discoveredInstalls.length;
  const resolvedPatchDirs = new Map();
  for (const inst of installs) {
    const instPatchDir = resolveInstallPatchDir(inst, {
      defaultPatchDir,
      patchDir: opts.patchDir,
      isolatedPatchDir: Boolean(opts.isolatedPatchDir),
      sharedPatchDir: Boolean(opts.sharedPatchDir),
      totalDiscoveredCount,
    });
    resolvedPatchDirs.set(inst, instPatchDir);
  }
  const uniquePatchDirs = [...new Set(resolvedPatchDirs.values())];
  const fallbackPatchDir = opts.patchDir ? path.resolve(opts.patchDir) : defaultPatchDir;
  const syncedRuntimes =
    uniquePatchDirs.length > 0
      ? uniquePatchDirs.map((pd) => syncRuntimePatchDir(pd))
      : [syncRuntimePatchDir(fallbackPatchDir)];
  const runtime = syncedRuntimes[0];
  const cliSymlinks = opts.skipPrefs ? [] : ensureCliSymlinks(runtime.patchDir);
  const preferences = opts.skipPrefs ? null : applyAntigravityUserPreferences(opts);
  const mcpBridge = opts.skipPrefs || opts.skipMcp ? null : registerMcpBridge();
  const kaliMcp = opts.skipPrefs || opts.skipMcp ? null : registerKaliMcp(opts);

  for (const ex of excludedInstalls) {
    console.warn(`[antigravity] INFO: skipping ${ex.dirName} (${ex.inst.asarPath}) — ${ex.reason}.`);
  }

  const asarResults = [];
  const lsResults = [];
  const lsCustomModelsResults = [];
  const customPatchesPath = path.join(SRC_DIR, "customPatches.js");
  const iconPath = path.join(SRC_DIR, "icon-2.0.png");

  for (const inst of installs) {
    const instPatchDir = resolvedPatchDirs.get(inst) || fallbackPatchDir;
    const shouldBakePatchDir = path.resolve(instPatchDir) !== path.resolve(defaultPatchDir);
    let customPatchesForInst = customPatchesPath;
    let tmpCustomPatches = null;
    if (shouldBakePatchDir && !opts.liveOnly) {
      tmpCustomPatches = path.join(
        os.tmpdir(),
        `agy-customPatches-${process.pid}-${Math.random().toString(36).slice(2, 8)}.js`
      );
      fs.writeFileSync(tmpCustomPatches, bakeCustomPatchesForInstall(customPatchesPath, instPatchDir), "utf8");
      customPatchesForInst = tmpCustomPatches;
    }
    try {
      if (!opts.liveOnly) {
        try {
          asarResults.push(applyAsarPatch(inst.asarPath, customPatchesForInst, iconPath));
        } catch (err) {
          if (opts.asarPath) throw err;
          console.warn(
            `[antigravity] WARNING: failed to rebuild app.asar (${inst.asarPath}): ${err?.message || err}. ` +
              `Close Antigravity and re-run 'node bin/agentic-patches.mjs apply' to sync app.asar.`
          );
          asarResults.push({
            status: "error",
            asarPath: inst.asarPath,
            patched: false,
            error: err.message,
          });
        }
        try {
          patchChromeDevtoolsBrowserManager(inst.resourcesDir);
        } catch {}
        if (inst.languageServerPath && fs.existsSync(inst.languageServerPath) && !opts.skipLs) {
          try {
            lsResults.push(patchLanguageServer(inst.languageServerPath));
          } catch (err) {
            lsResults.push({ status: "error", lsPath: inst.languageServerPath, error: err.message });
          }
          lsCustomModelsResults.push(runCustomModelsPatch(inst.languageServerPath));
          try { runOAuthEndpointRestore(inst.languageServerPath); } catch {}
        }
      } else {
        console.warn(
          `[antigravity] WARNING: --live-only skipped rebuilding app.asar (${inst.asarPath}). ` +
            `Hot-loaded PATCH_DIR files were synced; re-run without --live-only when Antigravity is closed to update app.asar.`
        );
      }
      const skew = checkAsarCustomPatchesSkew(inst.asarPath, customPatchesPath);
      if (skew?.drifted) {
        const capMsg =
          skew.missingCapabilities && skew.missingCapabilities.length > 0
            ? ` Missing capabilities in ASAR: ${skew.missingCapabilities.join(", ")}.`
            : "";
        const sizeMsg =
          skew.asarBytes !== undefined ? ` (ASAR=${skew.asarBytes}B vs repo=${skew.repoBytes}B)` : "";
        console.warn(
          `[antigravity] WARNING: app.asar/dist/customPatches.js (${inst.asarPath}) differs from repo${sizeMsg}.${capMsg} ` +
            `Close Antigravity and re-run 'node bin/agentic-patches.mjs apply' to sync app.asar.`
        );
      }
    } finally {
      if (tmpCustomPatches) {
        try { fs.unlinkSync(tmpCustomPatches); } catch {}
      }
    }
  }

  if (!opts.liveOnly && !opts.skipLs && !opts.asarPath) {
    const seenLs = new Set(lsResults.map((r) => r.lsPath).filter(Boolean));
    for (const hubLsPath of discoverHubServerLanguageServers()) {
      const resolved = path.resolve(hubLsPath);
      if (seenLs.has(resolved)) continue;
      seenLs.add(resolved);
      try {
        lsResults.push(patchLanguageServer(hubLsPath));
      } catch (err) {
        lsResults.push({ status: "error", lsPath: hubLsPath, error: err.message });
      }
      lsCustomModelsResults.push(runCustomModelsPatch(hubLsPath));
      try { runOAuthEndpointRestore(hubLsPath); } catch {}
    }
  }

  return {
    runtime,
    cliSymlinks,
    preferences,
    mcpBridge,
    kaliMcp,
    installs: installs.length,
    excludedInstalls: excludedInstalls.map((e) => ({ dirName: e.dirName, asarPath: e.inst.asarPath, reason: e.reason })),
    asarResults,
    lsResults,
    lsCustomModelsResults,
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
    let lsCustomModels = { exists: Boolean(inst.languageServerPath) };
    if (inst.languageServerPath && fs.existsSync(inst.languageServerPath)) {
      try {
        ls = patchLanguageServer(inst.languageServerPath, { checkOnly: true });
      } catch (err) {
        ls = { status: "error", lsPath: inst.languageServerPath, error: err.message };
      }
      lsCustomModels = runCustomModelsPatch(inst.languageServerPath, { checkOnly: true });
    }
    return {
      resourcesDir: inst.resourcesDir,
      asarPath: inst.asarPath,
      asar,
      languageServer: ls,
      languageServerCustomModels: lsCustomModels,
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
  const seenLs = new Set();
  for (const inst of installs) {
    restored.push(restoreAsarPatch(inst.asarPath));
    if (inst.languageServerPath && fs.existsSync(`${inst.languageServerPath}.orig`)) {
      seenLs.add(path.resolve(inst.languageServerPath));
      restored.push(patchLanguageServer(inst.languageServerPath, { restore: true }));
      restored.push(patchLanguageServerCustomModels(inst.languageServerPath, { restore: true }));
    }
  }
  if (!opts.asarPath) {
    for (const hubLsPath of discoverHubServerLanguageServers()) {
      const resolved = path.resolve(hubLsPath);
      if (seenLs.has(resolved)) continue;
      seenLs.add(resolved);
      if (fs.existsSync(`${hubLsPath}.orig`)) {
        restored.push(patchLanguageServer(hubLsPath, { restore: true }));
        restored.push(patchLanguageServerCustomModels(hubLsPath, { restore: true }));
      }
    }
  }
  return restored;
}
