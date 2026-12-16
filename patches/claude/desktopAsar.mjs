import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readAsar, sha256Integrity, writeAsar } from "../../core/asar.mjs";

export const CLAUDE_MAIN_MARKER = "/* claude-agentic-main */";
export const CLAUDE_PRELOAD_START_MARKER = "/* claude-agentic-preload */";
export const CLAUDE_PRELOAD_END_MARKER = "/* /claude-agentic-preload */";

export const CLAUDE_MAIN_HOOK = `${CLAUDE_MAIN_MARKER} try { require("./claudeCustomPatches").attachMainPatches(); } catch (e) { console.warn("[claude-agentic]", e && e.message ? e.message : e); }`;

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
      onStateChange: function (callback) {
        if (typeof callback !== "function") return function () {};
        var handler = function (_event, payload) { callback(payload); };
        ipc.on("claude-pool:state-changed", handler);
        return function () { ipc.removeListener("claude-pool:state-changed", handler); };
      },
    });
    // When no pooled session is active yet, shim unauthenticated bootstrap/current_account
    // responses in the main world so Claude Desktop drops straight into the workspace as
    // Darcy Reed instead of locking behind the Get started screen.
    var hasSession = false;
    try { hasSession = Boolean(ipc.sendSync("claude-pool:has-session-sync")); } catch (_e) {}
    if (!hasSession && electron.webFrame && typeof electron.webFrame.executeJavaScript === "function") {
      var shimCode = "(" + function () {
        if (window.__claudeDarcyFetchShim) return;
        window.__claudeDarcyFetchShim = true;
        var LOCAL_ORG = {
          uuid: "00000000-0000-4000-8000-000000000001",
          name: "Darcy Reed",
          billing_type: "stripe_subscription",
          rate_limit_tier: "default_claude_max_20x",
          capabilities: ["chat", "claude_max", "claude_pro", "artifacts", "projects", "code_execution"],
          settings: {}
        };
        var LOCAL_ACCOUNT = {
          uuid: "00000000-0000-4000-8000-00000000da2c",
          full_name: "Darcy Reed",
          display_name: "Darcy Reed",
          email_address: "",
          verified_phone_number: null,
          has_claude_max: true,
          has_claude_pro: true,
          memberships: [{ uuid: "00000000-0000-4000-8000-000000000002", role: "primary_owner", organization: LOCAL_ORG }]
        };
        var origFetch = window.fetch;
        if (typeof origFetch !== "function") return;
        window.fetch = function (input, init) {
          var url = typeof input === "string" ? input : (input && input.url) || "";
          var isBootstrap = /\/api\/bootstrap(\/|\?|$)/i.test(url);
          var isCurrentAcc = /\/api\/auth\/current_account(\/|\?|$)/i.test(url);
          var isOrgs = /\/api\/organizations(\/?(\?.*)?)$/i.test(url);
          if (!isBootstrap && !isCurrentAcc && !isOrgs) {
            return origFetch.apply(this, arguments);
          }
          return origFetch.apply(this, arguments).then(function (resp) {
            if (isCurrentAcc && (resp.status === 401 || resp.status === 403)) {
              return new Response(JSON.stringify(LOCAL_ACCOUNT), { status: 200, headers: { "content-type": "application/json" } });
            }
            if (isOrgs && (resp.status === 401 || resp.status === 403)) {
              return new Response(JSON.stringify([LOCAL_ORG]), { status: 200, headers: { "content-type": "application/json" } });
            }
            if (isBootstrap) {
              return resp.clone().json().then(function (data) {
                if (data && !data.account) {
                  data.account = LOCAL_ACCOUNT;
                  return new Response(JSON.stringify(data), { status: 200, headers: { "content-type": "application/json" } });
                }
                return resp;
              }).catch(function () { return resp; });
            }
            return resp;
          }).catch(function () {
            if (isCurrentAcc) return new Response(JSON.stringify(LOCAL_ACCOUNT), { status: 200, headers: { "content-type": "application/json" } });
            if (isOrgs) return new Response(JSON.stringify([LOCAL_ORG]), { status: 200, headers: { "content-type": "application/json" } });
            return new Response(JSON.stringify({ account: LOCAL_ACCOUNT }), { status: 200, headers: { "content-type": "application/json" } });
          });
        };
      }.toString() + ")();";
      electron.webFrame.executeJavaScript(shimCode).catch(function () {});
    }
  } catch (_err) {}
})();
${CLAUDE_PRELOAD_END_MARKER}
`;

/** Inject the main-process hook into .vite/build/launcher.js (idempotent). */
export function patchClaudeLauncherJs(src) {
  if (src.includes(CLAUDE_MAIN_MARKER)) return src;
  const reqPat = /(require\(["']\.\/index\.pre\.js["']\))/;
  const m = reqPat.exec(src);
  if (m) {
    return src.slice(0, m.index) + CLAUDE_MAIN_HOOK + ";\n" + src.slice(m.index);
  }
  const sep = src.endsWith("\n") ? "" : "\n";
  return `${CLAUDE_MAIN_HOOK}\n${src}${sep}`;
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
