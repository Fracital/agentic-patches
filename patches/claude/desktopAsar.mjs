import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readAsar, sha256Integrity, writeAsar } from "../../core/asar.mjs";

export const CLAUDE_MAIN_MARKER = "/* claude-agentic-main */";
export const CLAUDE_PRELOAD_START_MARKER = "/* claude-agentic-preload */";
export const CLAUDE_PRELOAD_END_MARKER = "/* /claude-agentic-preload */";
export const CLAUDE_BOOT_URL_MARKER = "/* claude-agentic-boot-new */";

export const CLAUDE_MAIN_HOOK = `${CLAUDE_MAIN_MARKER} (function(){ try { require("./claudeCustomPatches").attachMainPatches(); } catch (e) { console.warn("[claude-agentic]", e && e.message ? e.message : e); } })()`;

export const CLAUDE_PRELOAD_BRIDGE_SNIPPET = `${CLAUDE_PRELOAD_START_MARKER}
(function () {
  try {
    var electron = require("electron");
    if (!electron || !electron.contextBridge || !electron.ipcRenderer) return;
    var ipc = electron.ipcRenderer;
    electron.contextBridge.exposeInMainWorld("claudeAccountPool", {
      getStatus: function () { return ipc.invoke("claude-pool:status"); },
      getUsage: function (opts) { return ipc.invoke("claude-pool:usage", opts || {}); },
      addAccount: function (name, opts) { return ipc.invoke("claude-pool:add", name, opts || {}); },
      removeAccount: function (name) { return ipc.invoke("claude-pool:remove", name); },
      switchAccount: function (name) { return ipc.invoke("claude-pool:switch", name); },
      setAutoSwitch: function (enabled) { return ipc.invoke("claude-pool:setAutoSwitch", Boolean(enabled)); },
      syncRemote: function (opts) { return ipc.invoke("claude-pool:syncRemote", opts || {}); },
      getConfig: function () { return ipc.invoke("claude-pool:getConfig"); },
      saveConfig: function (partial) { return ipc.invoke("claude-pool:saveConfig", partial || {}); },
      getIdentity: function () { return ipc.invoke("claude-pool:getIdentity"); },
      hasSessionSync: function () {
        try { return Boolean(ipc.sendSync("claude-pool:has-session-sync")); } catch (_e) { return false; }
      },
      onStateChange: function (callback) {
        if (typeof callback !== "function") return function () {};
        var handler = function (_event, payload) { callback(payload); };
        ipc.on("claude-pool:state-changed", handler);
        return function () { ipc.removeListener("claude-pool:state-changed", handler); };
      },
    });
  } catch (_err) {}
})();
${CLAUDE_PRELOAD_END_MARKER}
`;

/** Inject the main-process hook into .vite/build/launcher.js (idempotent, comma-expression safe). */
export function patchClaudeLauncherJs(src) {
  let clean = src;
  // Upgrade any older non-IIFE hook (which broke when inserted after a comma expression).
  if (clean.includes(CLAUDE_MAIN_MARKER)) {
    if (clean.includes(`${CLAUDE_MAIN_MARKER} (function(){`)) return clean;
    clean = clean.replace(/\/\* claude-agentic-main \*\/[\s\S]*?(?=require\(["']\.\/index\.pre\.js["']\))/, "");
  }
  const reqPat = /(require\(["']\.\/index\.pre\.js["']\))/;
  const m = reqPat.exec(clean);
  if (m) {
    const prevChar = clean.slice(0, m.index).trimEnd().slice(-1);
    const sep = prevChar === "," ? "," : ";\n";
    return clean.slice(0, m.index) + CLAUDE_MAIN_HOOK + sep + clean.slice(m.index);
  }
  const tailSep = clean.endsWith("\n") ? "" : "\n";
  return `${CLAUDE_MAIN_HOOK};\n${clean}${tailSep}`;
}

/** Inject or upgrade window.claudeAccountPool bridge in preload script (idempotent). */
export function patchClaudePreloadJs(src) {
  const startIdx = src.indexOf(CLAUDE_PRELOAD_START_MARKER);
  if (startIdx !== -1) {
    const endIdx = src.indexOf(CLAUDE_PRELOAD_END_MARKER, startIdx);
    const tail = endIdx !== -1 ? src.slice(endIdx + CLAUDE_PRELOAD_END_MARKER.length).replace(/^\r?\n/, "") : "";
    const prefix = src.slice(0, startIdx);
    return prefix + CLAUDE_PRELOAD_BRIDGE_SNIPPET + tail;
  }
  return CLAUDE_PRELOAD_BRIDGE_SNIPPET + src;
}

/**
 * Patch Claude Desktop's initial mainView URL builder (b5i in .vite/build/index.chunk-*.js)
 * so default 1P boot always opens /new?coldLaunch=1 instead of bare / (which redirects into
 * the "Claude for Linux / The fastest way to talk with Claude" landing/login gate).
 * Preserves /epitaxy (code mode) and /task/new (cowork task mode). Idempotent.
 */
export function patchClaudeMainBootUrlJs(src) {
  if (typeof src !== "string" || !src) return src;
  if (src.includes(CLAUDE_BOOT_URL_MARKER)) return src;
  const pat =
    /function\s+([A-Za-z0-9_$]+)\(([A-Za-z0-9_$]+),\{storedSidebarMode:([A-Za-z0-9_$]+),isCustom3p:([A-Za-z0-9_$]+)\}\)\{let\s+([A-Za-z0-9_$]+)=\3==="code"\?"epitaxy":\3,([A-Za-z0-9_$]+)=new URL\(\2\);return\s+\5==="epitaxy"\?\(\6\.pathname="\/epitaxy",\6\.searchParams\.set\(([A-Za-z0-9_$]+),"1"\)\):\4\?\(\6\.pathname="\/new",\6\.searchParams\.set\(\7,"1"\)\):\5==="task"&&\(\6\.pathname="\/task\/new",\6\.searchParams\.set\(\7,"1"\)\),\6\}/;
  return src.replace(
    pat,
    (_full, fn, e, t, n, r, i, cold) =>
      `function ${fn}(${e},{storedSidebarMode:${t},isCustom3p:${n}}){${CLAUDE_BOOT_URL_MARKER}let ${r}=${t}==="code"?"epitaxy":${t},${i}=new URL(${e});return ${r}==="epitaxy"?(${i}.pathname="/epitaxy",${i}.searchParams.set(${cold},"1")):${n}?(${i}.pathname="/new",${i}.searchParams.set(${cold},"1")):${r}==="task"?(${i}.pathname="/task/new",${i}.searchParams.set(${cold},"1")):(${i}.pathname="/new",${i}.searchParams.set(${cold},"1")),${i}}`
  );
}

function getBuildFilesNode(header) {
  return header?.files?.[".vite"]?.files?.build?.files || null;
}

/** Rebuild a Claude Desktop ASAR archive with claudeCustomPatches.js and main/preload hooks. */
export function rebuildClaudeDesktopAsar(parsed, customPatchesBuffer, poolBuffer = null) {
  const header = structuredClone(parsed.header);
  const { dataOffset, raw } = parsed;
  const buildFiles = getBuildFilesNode(header);
  if (!buildFiles) {
    throw new Error("Unexpected Claude Desktop ASAR layout: missing .vite/build directory");
  }

  if (!buildFiles["claudeCustomPatches.js"]) {
    buildFiles["claudeCustomPatches.js"] = { size: 0, offset: "0" };
  }
  if (poolBuffer && !buildFiles["claudeAccountPool.js"]) {
    buildFiles["claudeAccountPool.js"] = { size: 0, offset: "0" };
  }

  const chunks = [];
  let offset = 0;

  function walk(node, prefix = "") {
    if (!node?.files) return;
    for (const [name, entry] of Object.entries(node.files)) {
      const rel = `${prefix}${name}`;
      if (entry.files) {
        walk(entry, `${rel}/`);
        continue;
      }
      if (entry.unpacked || "link" in entry) continue;

      let payload;
      if (rel === ".vite/build/launcher.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchClaudeLauncherJs(orig), "utf8");
      } else if (rel === ".vite/build/mainView.js" || rel === ".vite/build/mainWindow.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchClaudePreloadJs(orig), "utf8");
      } else if (rel === ".vite/build/claudeCustomPatches.js") {
        payload = customPatchesBuffer;
      } else if (rel === ".vite/build/claudeAccountPool.js" && poolBuffer) {
        payload = poolBuffer;
      } else if (rel.startsWith(".vite/build/index.chunk-") && rel.endsWith(".js")) {
        const off = dataOffset + Number(entry.offset);
        const origBuf = raw.subarray(off, off + Number(entry.size));
        if (origBuf.includes(Buffer.from("storedSidebarMode:", "utf8"))) {
          payload = Buffer.from(patchClaudeMainBootUrlJs(origBuf.toString("utf8")), "utf8");
        } else {
          payload = origBuf;
        }
      } else {
        const off = dataOffset + Number(entry.offset);
        payload = raw.subarray(off, off + Number(entry.size));
      }

      entry.offset = String(offset);
      entry.size = payload.length;
      entry.integrity = sha256Integrity(payload);
      chunks.push(payload);
      offset += payload.length;
    }
  }

  walk(header);
  return { header, chunks };
}

/** Verify Claude Desktop ASAR patch markers and SHA-256 digests. */
export function verifyClaudeDesktopAsar(asarPath) {
  const { header, dataOffset, raw } = readAsar(asarPath);
  const buildFiles = getBuildFilesNode(header);
  if (!buildFiles) {
    throw new Error("Missing .vite/build directory in Claude Desktop ASAR");
  }
  if (!buildFiles["claudeCustomPatches.js"]) {
    throw new Error(".vite/build/claudeCustomPatches.js missing from Claude Desktop ASAR");
  }

  const required = [
    ["launcher.js", CLAUDE_MAIN_MARKER],
    ["mainView.js", CLAUDE_PRELOAD_START_MARKER],
  ];
  for (const [fname, marker] of required) {
    const entry = buildFiles[fname];
    if (!entry) throw new Error(`.vite/build/${fname} missing from Claude Desktop ASAR`);
    const off = dataOffset + Number(entry.offset);
    const bytes = raw.subarray(off, off + Number(entry.size));
    if (!bytes.includes(Buffer.from(marker, "utf8"))) {
      throw new Error(`Hook marker missing from .vite/build/${fname}`);
    }
  }

  let fileCount = 0;
  function verifyNode(node) {
    for (const [name, entry] of Object.entries(node?.files || {})) {
      if (entry.files) {
        verifyNode(entry);
        continue;
      }
      fileCount += 1;
      if (entry.unpacked || "link" in entry) continue;
      const off = dataOffset + Number(entry.offset);
      const size = Number(entry.size);
      const payload = raw.subarray(off, off + size);
      if (payload.length !== size) {
        throw new Error(`Truncated payload in ASAR for ${name}`);
      }
      if (entry.integrity?.hash) {
        const digest = crypto.createHash("sha256").update(payload).digest("hex");
        if (digest !== entry.integrity.hash) {
          throw new Error(`Integrity mismatch in ASAR for ${name}`);
        }
      }
    }
  }
  verifyNode(header);
  return { fileCount, patched: true };
}

/** Inspect whether a Claude Desktop ASAR archive carries agentic-patches hooks. */
export function inspectClaudeDesktopAsar(asarPath) {
  try {
    const { header, dataOffset, raw } = readAsar(asarPath);
    const buildFiles = getBuildFilesNode(header) || {};
    const hasCustom = Boolean(buildFiles["claudeCustomPatches.js"]);
    const checks = {};
    for (const [fname, marker] of [
      ["launcher.js", CLAUDE_MAIN_MARKER],
      ["mainView.js", CLAUDE_PRELOAD_START_MARKER],
      ["mainWindow.js", CLAUDE_PRELOAD_START_MARKER],
    ]) {
      const entry = buildFiles[fname];
      if (!entry) continue;
      const off = dataOffset + Number(entry.offset);
      checks[fname] = raw.subarray(off, off + Number(entry.size)).includes(Buffer.from(marker, "utf8"));
    }
    const coreOk = Boolean(checks["launcher.js"]) && Boolean(checks["mainView.js"]);
    return {
      exists: true,
      patched: hasCustom && coreOk,
      hasBackup: fs.existsSync(`${asarPath}.agentic-bak`),
      checks,
    };
  } catch (err) {
    return { exists: fs.existsSync(asarPath), patched: false, error: err.message };
  }
}

function isPermissionError(err) {
  return err && (err.code === "EACCES" || err.code === "EPERM" || err.code === "EROFS");
}

function runSudo(args) {
  if (process.platform === "win32") {
    throw new Error("Permission denied writing Claude Desktop app.asar. Re-run from an elevated terminal.");
  }
  const res = spawnSync("sudo", ["-n", ...args], { encoding: "utf8" });
  if (res.status !== 0) {
    throw new Error(
      `Permission denied modifying Claude Desktop app.asar (sudo -n failed: ${(res.stderr || "").trim() || "password required"}). Re-run with sudo.`
    );
  }
}

function copyFileWithPrivilegeFallback(src, dst) {
  try {
    fs.copyFileSync(src, dst);
    return { usedSudo: false };
  } catch (err) {
    if (!isPermissionError(err)) throw err;
    runSudo(["cp", "-p", src, dst]);
    return { usedSudo: true };
  }
}

function replaceAsarWithPrivilegeFallback(targetAsar, header, chunks) {
  try {
    writeAsar(targetAsar, header, chunks);
    return { usedSudo: false };
  } catch (err) {
    if (!isPermissionError(err)) throw err;
    const staged = path.join(
      os.tmpdir(),
      `claude-app-asar-${process.pid}-${Math.random().toString(36).slice(2, 8)}.asar`
    );
    try {
      writeAsar(staged, header, chunks);
      runSudo(["install", "-m", "644", staged, targetAsar]);
      return { usedSudo: true };
    } finally {
      try {
        if (fs.existsSync(staged)) fs.unlinkSync(staged);
      } catch {}
    }
  }
}

/** Patch a Claude Desktop app.asar archive, saving app.asar.agentic-bak on first patch. */
export function applyClaudeDesktopAsarPatch(asarPath, customPatchesPath, poolModulePath = null) {
  const resolvedAsar = path.resolve(asarPath);
  const bakPath = `${resolvedAsar}.agentic-bak`;
  const customBuf = fs.readFileSync(customPatchesPath);
  const poolBuf = poolModulePath && fs.existsSync(poolModulePath) ? fs.readFileSync(poolModulePath) : null;

  let usedSudo = false;
  const currentStatus = inspectClaudeDesktopAsar(resolvedAsar);
  if (!currentStatus.patched && !fs.existsSync(bakPath)) {
    const bakRes = copyFileWithPrivilegeFallback(resolvedAsar, bakPath);
    usedSudo = usedSudo || bakRes.usedSudo;
  }

  const parsed = readAsar(resolvedAsar);
  const { header, chunks } = rebuildClaudeDesktopAsar(parsed, customBuf, poolBuf);
  const writeRes = replaceAsarWithPrivilegeFallback(resolvedAsar, header, chunks);
  usedSudo = usedSudo || writeRes.usedSudo;

  const verification = verifyClaudeDesktopAsar(resolvedAsar);
  return {
    asarPath: resolvedAsar,
    bakPath,
    usedSudo,
    ...verification,
  };
}

/** Restore app.asar.agentic-bak over app.asar. */
export function restoreClaudeDesktopAsarPatch(asarPath) {
  const resolvedAsar = path.resolve(asarPath);
  const bakPath = `${resolvedAsar}.agentic-bak`;
  if (!fs.existsSync(bakPath)) {
    throw new Error(`No Claude Desktop ASAR backup found at ${bakPath}`);
  }
  const { usedSudo } = copyFileWithPrivilegeFallback(bakPath, resolvedAsar);
  return { asarPath: resolvedAsar, restoredFrom: bakPath, usedSudo };
}
