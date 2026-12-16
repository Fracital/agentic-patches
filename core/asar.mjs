import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const BLOCK_SIZE = 4 * 1024 * 1024;
export const HOOK_MARKER = "/* agy-custom-patches */";
export const HOOK_CALL = "require('./customPatches').attachHubPatches(win, hubContents);";
export const MAIN_HOOK_MARKER = "/* agy-main-patches */";
export const MAIN_HOOK_CALL = "await require('./customPatches').attachMainPatches();";
export const LS_INIT_MARKER = "/* agy-ls-proxy-init */";
export const LS_INIT_CALL = "await require('./customPatches').attachMainPatches();";
export const LS_HOOK_MARKER = "/* agy-ls-proxy */";
export const LS_HOOK_CALL = "require('./customPatches').prepareLanguageServerSpawn(spawnArgs, env);";
export const PRELOAD_HOOK_MARKER = "/* agy-preload-bridge */";
export const PRELOAD_END_MARKER = "/* /agy-preload-bridge */";

export const PRELOAD_BRIDGE_SNIPPET = `/* agy-preload-bridge */
try {
    electron_1.contextBridge.exposeInMainWorld('agyAccountBridge', {
        getStatus: () => electron_1.ipcRenderer.invoke('agy-account:status'),
        getUsage: (opts) => electron_1.ipcRenderer.invoke('agy-account:usage', opts),
        switchProfile: (name, opts) => electron_1.ipcRenderer.invoke('agy-account:switch', name, opts),
        setAutoSwitch: (enabled) => electron_1.ipcRenderer.invoke('agy-account:setAutoSwitch', enabled),
        getConfig: () => electron_1.ipcRenderer.invoke('agy-account:getConfig'),
        saveConfig: (partial) => electron_1.ipcRenderer.invoke('agy-account:saveConfig', partial),
        syncRemote: (opts) => electron_1.ipcRenderer.invoke('agy-account:syncRemote', opts),
        saveLocalProfile: (name) => electron_1.ipcRenderer.invoke('agy-account:saveLocalProfile', name),
        removeProfile: (name) => electron_1.ipcRenderer.invoke('agy-account:removeProfile', name),
        enableProfile: (name) => electron_1.ipcRenderer.invoke('agy-account:enableProfile', name),
        getIdentity: () => electron_1.ipcRenderer.invoke('agy-account:getIdentity'),
        onStateChange: (callback) => {
            if (typeof callback !== 'function') return () => {};
            const handler = (_event, payload) => {
                callback(payload);
            };
            electron_1.ipcRenderer.on('agy-account:state-changed', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('agy-account:state-changed', handler);
            };
        },
    });
} catch (_e) {}
/* /agy-preload-bridge */
`;

/** Compute Electron ASAR 4 MiB SHA-256 block integrity metadata. */
export function sha256Integrity(buf) {
  const blocks = [];
  if (buf.length === 0) {
    blocks.push(crypto.createHash("sha256").update(Buffer.alloc(0)).digest("hex"));
  } else {
    for (let i = 0; i < buf.length; i += BLOCK_SIZE) {
      blocks.push(crypto.createHash("sha256").update(buf.subarray(i, i + BLOCK_SIZE)).digest("hex"));
    }
  }
  return {
    algorithm: "SHA256",
    hash: crypto.createHash("sha256").update(buf).digest("hex"),
    blockSize: BLOCK_SIZE,
    blocks,
  };
}

/** Parse an ASAR archive into { header, dataOffset, raw }. */
export function readAsar(asarPath) {
  const raw = fs.readFileSync(asarPath);
  if (raw.length < 16) {
    throw new Error(`ASAR file too small: ${asarPath}`);
  }
  const u0 = raw.readUInt32LE(0);
  const hdrLen = raw.readUInt32LE(4);
  const strLen = raw.readUInt32LE(12);
  if (u0 !== 4) {
    throw new Error(`Unexpected ASAR header magic ${u0} in ${asarPath}`);
  }
  const headerJson = raw.subarray(16, 16 + strLen).toString("utf8");
  const header = JSON.parse(headerJson);
  const dataOffset = 8 + hdrLen;
  return { header, dataOffset, raw };
}

/** Patch dist/utils.js to inject attachHubPatches(win, hubContents). */
export function patchUtilsJs(src) {
  if (src.includes(HOOK_MARKER) || src.includes("customPatches")) return src;
  const patterns = [
    /([ \t]*)(void loadHubWindowUrl\(win,\s*url,\s*\{\s*skipBootstrapMint\s*\}\);)/,
    /([ \t]*)(void loadHubWindowUrl\(win,[^\n]*\);)/,
    /([ \t]*)(\(0,\s*previewViewers_1\.registerPreviewViewer\)\(hubContents\);)/,
  ];
  for (const pat of patterns) {
    const m = pat.exec(src);
    if (m) {
      const hook = `${m[1]}${HOOK_MARKER} ${HOOK_CALL}\n`;
      return src.slice(0, m.index) + hook + src.slice(m.index);
    }
  }
  throw new Error("Could not find hook point in dist/utils.js");
}

/** Patch dist/main.js to initialize attachMainPatches(). */
export function patchMainJs(src) {
  if (src.includes(MAIN_HOOK_MARKER)) return src;
  const patterns = [
    /([ \t]*)(handle\s*=\s*await\s*\(0,\s*languageServer_1\.startAndMonitorLanguageServer\)\()/,
    /([ \t]*)(const\s+ipc\s*=\s*\(0,\s*ipcHandlers_1\.registerIpcHandlers\)\()/,
  ];
  for (const pat of patterns) {
    const m = pat.exec(src);
    if (m) {
      const hook = `${m[1]}${MAIN_HOOK_MARKER} ${MAIN_HOOK_CALL}\n`;
      return src.slice(0, m.index) + hook + src.slice(m.index);
    }
  }
  throw new Error("Could not find hook point in dist/main.js");
}

/** Patch dist/languageServer.js for proxy startup and CLI flag rewriting. */
export function patchLanguageServerJs(src) {
  let out = src;
  if (!out.includes(LS_INIT_MARKER)) {
    const mInit = /(function\s+startLanguageServer\([^\)]*\)\s*\{[\s\S]{0,1200}?)([ \t]*)(return\s+new\s+Promise\(\(resolve,\s*reject\)\s*=>\s*\{)/.exec(
      out
    );
    if (!mInit) {
      throw new Error("Could not find async init hook point in dist/languageServer.js");
    }
    const indent = mInit[2];
    const hook = `${indent}${LS_INIT_MARKER} ${LS_INIT_CALL}\n`;
    const pos = mInit.index + mInit[1].length + mInit[2].length;
    out = out.slice(0, pos) + hook + out.slice(pos);
  }

  if (!out.includes(LS_HOOK_MARKER)) {
    const patterns = [
      /([ \t]*)(console\.log\(`Spawning:\s*\$\{spawnCmd\})/,
      /([ \t]*)(_lsProcess\s*=\s*\(0,\s*child_process_1\.spawn\)\(spawnCmd,\s*spawnArgs,)/,
    ];
    let matched = false;
    for (const pat of patterns) {
      const m = pat.exec(out);
      if (m) {
        const hook = `${m[1]}${LS_HOOK_MARKER} ${LS_HOOK_CALL}\n`;
        out = out.slice(0, m.index) + hook + out.slice(m.index);
        matched = true;
        break;
      }
    }
    if (!matched) {
      throw new Error("Could not find spawn hook point in dist/languageServer.js");
    }
  }

  return out;
}

/** Patch dist/preload.js to expose or upgrade window.agyAccountBridge. */
export function patchPreloadJs(src) {
  if (!src.includes("contextBridge.exposeInMainWorld") && !src.includes(PRELOAD_HOOK_MARKER)) {
    throw new Error("Could not find contextBridge.exposeInMainWorld in dist/preload.js");
  }
  const startIdx = src.indexOf(PRELOAD_HOOK_MARKER);
  if (startIdx !== -1) {
    const endIdx = src.indexOf(PRELOAD_END_MARKER, startIdx);
    const tail = endIdx !== -1 ? src.slice(endIdx + PRELOAD_END_MARKER.length).replace(/^\r?\n/, "") : "";
    const prefix = src.slice(0, startIdx);
    return prefix + PRELOAD_BRIDGE_SNIPPET + tail;
  }
  const sep = src.endsWith("\n") ? "" : "\n";
  return src + sep + PRELOAD_BRIDGE_SNIPPET;
}

/** Rebuild an ASAR tree with customPatches.js and optional icon.png. */
export function rebuildAsar(parsed, customPatchesBuffer, iconBuffer = null) {
  const header = structuredClone(parsed.header);
  const { dataOffset, raw } = parsed;
  const chunks = [];
  let offset = 0;

  if (!header.files?.dist?.files) {
    throw new Error("Unexpected ASAR layout: missing dist directory");
  }
  if (!header.files.dist.files["customPatches.js"]) {
    header.files.dist.files["customPatches.js"] = { size: 0, offset: "0" };
  }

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
      if (rel === "dist/utils.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchUtilsJs(orig), "utf8");
      } else if (rel === "dist/main.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchMainJs(orig), "utf8");
      } else if (rel === "dist/languageServer.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchLanguageServerJs(orig), "utf8");
      } else if (rel === "dist/preload.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchPreloadJs(orig), "utf8");
      } else if (rel === "dist/customPatches.js") {
        payload = customPatchesBuffer;
      } else if (rel === "icon.png" && iconBuffer) {
        payload = iconBuffer;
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

/** Serialize header and chunks to an ASAR file atomically. */
export function writeAsar(outPath, header, chunks) {
  const strBuf = Buffer.from(JSON.stringify(header), "utf8");
  const strLen = strBuf.length;
  const paddedLen = (strLen + 3) & ~3;
  const pad = Buffer.alloc(paddedLen - strLen);
  const pre = Buffer.alloc(16);
  pre.writeUInt32LE(4, 0);
  pre.writeUInt32LE(8 + paddedLen, 4);
  pre.writeUInt32LE(4 + paddedLen, 8);
  pre.writeUInt32LE(strLen, 12);

  const tmpPath = `${outPath}.tmp.${process.pid}.${Math.random().toString(36).slice(2, 8)}`;
  try {
    const fd = fs.openSync(tmpPath, "w", 0o644);
    try {
      fs.writeSync(fd, pre);
      fs.writeSync(fd, strBuf);
      if (pad.length > 0) fs.writeSync(fd, pad);
      for (const chunk of chunks) {
        fs.writeSync(fd, chunk);
      }
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmpPath, outPath);
  } finally {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {}
  }
}

/** Verify patch markers and every file integrity digest in an ASAR archive. */
export function verifyAsar(asarPath) {
  const { header, dataOffset, raw } = readAsar(asarPath);
  const distFiles = header?.files?.dist?.files || {};
  if (!distFiles["customPatches.js"]) {
    throw new Error("dist/customPatches.js missing from ASAR");
  }
  const required = [
    ["utils.js", HOOK_MARKER],
    ["main.js", MAIN_HOOK_MARKER],
    ["languageServer.js", LS_HOOK_MARKER],
    ["preload.js", PRELOAD_HOOK_MARKER],
  ];
  for (const [fname, marker] of required) {
    const entry = distFiles[fname];
    if (!entry) throw new Error(`dist/${fname} missing from ASAR`);
    const off = dataOffset + Number(entry.offset);
    const bytes = raw.subarray(off, off + Number(entry.size));
    if (!bytes.includes(Buffer.from(marker, "utf8"))) {
      throw new Error(`Hook marker missing from dist/${fname}`);
    }
  }

  function verifyNode(node) {
    for (const [name, entry] of Object.entries(node?.files || {})) {
      if (entry.files) {
        verifyNode(entry);
        continue;
      }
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
  return { fileCount: countFiles(header), patched: true };
}

function countFiles(node) {
  let count = 0;
  for (const entry of Object.values(node?.files || {})) {
    if (entry.files) count += countFiles(entry);
    else count += 1;
  }
  return count;
}

/** Inspect whether an ASAR archive currently carries agentic-patches hooks. */
export function inspectAsarStatus(asarPath) {
  try {
    const { header, dataOffset, raw } = readAsar(asarPath);
    const dist = header?.files?.dist?.files || {};
    const hasCustom = Boolean(dist["customPatches.js"]);
    const checks = {};
    for (const [fname, marker] of [
      ["utils.js", HOOK_MARKER],
      ["main.js", MAIN_HOOK_MARKER],
      ["languageServer.js", LS_HOOK_MARKER],
      ["preload.js", PRELOAD_HOOK_MARKER],
    ]) {
      const entry = dist[fname];
      if (!entry) {
        checks[fname] = false;
        continue;
      }
      const off = dataOffset + Number(entry.offset);
      checks[fname] = raw.subarray(off, off + Number(entry.size)).includes(Buffer.from(marker, "utf8"));
    }
    return {
      exists: true,
      patched: hasCustom && Object.values(checks).every(Boolean),
      hasOrigBackup: fs.existsSync(`${asarPath}.orig`),
      checks,
    };
  } catch (err) {
    return { exists: fs.existsSync(asarPath), patched: false, error: err.message };
  }
}

/** Apply ASAR patches safely, saving <asar>.orig when patching an unpatched archive. */
export function applyAsarPatch(asarPath, customPatchesPath, iconPath = null) {
  const resolvedAsar = path.resolve(asarPath);
  const origPath = `${resolvedAsar}.orig`;
  const customBuf = fs.readFileSync(customPatchesPath);
  const iconBuf = iconPath && fs.existsSync(iconPath) ? fs.readFileSync(iconPath) : null;

  const currentStatus = inspectAsarStatus(resolvedAsar);
  if (!currentStatus.patched || !fs.existsSync(origPath)) {
    fs.copyFileSync(resolvedAsar, origPath);
  }

  const parsed = readAsar(resolvedAsar);
  const { header, chunks } = rebuildAsar(parsed, customBuf, iconBuf);
  writeAsar(resolvedAsar, header, chunks);
  const verification = verifyAsar(resolvedAsar);
  return {
    asarPath: resolvedAsar,
    origPath,
    ...verification,
  };
}

/** Restore <asar>.orig over <asar>. */
export function restoreAsarPatch(asarPath) {
  const resolvedAsar = path.resolve(asarPath);
  const origPath = `${resolvedAsar}.orig`;
  if (!fs.existsSync(origPath)) {
    throw new Error(`No ASAR backup found at ${origPath}`);
  }
  fs.copyFileSync(origPath, resolvedAsar);
  return { asarPath: resolvedAsar, restoredFrom: origPath };
}
