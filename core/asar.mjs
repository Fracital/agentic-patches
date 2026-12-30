import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export const BLOCK_SIZE = 4 * 1024 * 1024;
export const HOOK_MARKER = "/* agy-custom-patches */";
export const HOOK_CALL = "require('./customPatches').attachHubPatches(win, hubContents);";
export const RESUME_URL_MARKER = "/* agy-resume-url */";
export const MAIN_HOOK_MARKER = "/* agy-main-patches */";
export const MAIN_HOOK_CALL = "await require('./customPatches').attachMainPatches();";
export const MAIN_STORAGE_MARKER = "/* agy-main-storage */";
export const MAIN_TRAY_TOGGLE_MARKER = "/* agy-tray-toggle */";
export const REMOTE_BOOTSTRAP_MARKER = "/* AGY_REMOTE_BOOTSTRAP_HOOK */";
export const REMOTE_PROTOCOL_MARKER = "/* AGY_REMOTE_PROTOCOL_HOOK */";
export const HOST_STORES_MARKER = "/* AGY_HOST_STORES_HOOK */";
export const REMOTE_MANAGER_MARKER = "/* AGY_REMOTE_MANAGER_HOOK */";
export const TRAY_DEFAULT_MARKER = "/* agy-tray-default */";
export const TRAY_LINUX_MARKER = "/* agy-tray-linux */";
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
        signInAntigravityGoogle: (opts) => electron_1.ipcRenderer.invoke('agy-account:signInAntigravityGoogle', opts),
        saveAiStudioWebProfile: (name, session) => electron_1.ipcRenderer.invoke('agy-account:saveAiStudioWebProfile', name, session),
        signInAiStudioWeb: (opts) => electron_1.ipcRenderer.invoke('agy-account:signInAiStudioWeb', opts),
        captureAiStudioWeb: (opts) => electron_1.ipcRenderer.invoke('agy-account:captureAiStudioWeb', opts),
        saveChatGptWebProfile: (name, session) => electron_1.ipcRenderer.invoke('agy-account:saveChatGptWebProfile', name, session),
        signInChatGptWeb: (opts) => electron_1.ipcRenderer.invoke('agy-account:signInChatGptWeb', opts),
        captureChatGptWeb: (opts) => electron_1.ipcRenderer.invoke('agy-account:captureChatGptWeb', opts),
        saveClaudeDesktopProfile: (name, opts) => electron_1.ipcRenderer.invoke('agy-account:saveClaudeDesktopProfile', name, opts),
        launchClaudeDesktop: () => electron_1.ipcRenderer.invoke('agy-account:launchClaudeDesktop'),
        removeProfile: (name) => electron_1.ipcRenderer.invoke('agy-account:removeProfile', name),
        disableProfile: (name) => electron_1.ipcRenderer.invoke('agy-account:disableProfile', name),
        enableProfile: (name) => electron_1.ipcRenderer.invoke('agy-account:enableProfile', name),
        setNickname: (name, nickname) => electron_1.ipcRenderer.invoke('agy-account:setNickname', name, nickname),
        getIdentity: () => electron_1.ipcRenderer.invoke('agy-account:getIdentity'),
        listProviderModels: (provider, opts) => electron_1.ipcRenderer.invoke('agy-account:listProviderModels', provider, opts),
        listUnifiedModels: (provider, opts) => electron_1.ipcRenderer.invoke('agy-account:listUnifiedModels', provider, opts),
        listProjectRoots: () => electron_1.ipcRenderer.invoke('agy-project:roots'),
        getProjectThreads: (projectDir) => electron_1.ipcRenderer.invoke('agy-project:threads', projectDir),
        bindProjectFolder: (opts) => electron_1.ipcRenderer.invoke('agy-project:bind', opts),
        openBrowser: (url) => electron_1.ipcRenderer.invoke('agy-browser:open', url),
        openExternal: (url) => electron_1.ipcRenderer.invoke('shell:open-external', url),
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
try {
    electron_1.contextBridge.exposeInMainWorld('agyRemoteSyncBridge', {
        getState: () => electron_1.ipcRenderer.invoke('agy-sync:get-state'),
        updateDraft: (payload) => electron_1.ipcRenderer.invoke('agy-sync:update-draft', payload),
        pushStorage: (changes) => electron_1.ipcRenderer.invoke('agy-sync:push-storage', changes),
        onEvent: (callback) => {
            if (typeof callback !== 'function') return () => {};
            const handler = (_event, payload) => {
                callback(payload);
            };
            electron_1.ipcRenderer.on('agy-sync:event', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('agy-sync:event', handler);
            };
        },
        onWindowVisibility: (callback) => {
            if (typeof callback !== 'function') return () => {};
            const handler = (_event, payload) => {
                callback(payload);
            };
            electron_1.ipcRenderer.on('agy-window:visibility', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('agy-window:visibility', handler);
            };
        },
    });
} catch (_e) {}
try {
    electron_1.contextBridge.exposeInMainWorld('agyMultiMonitorBridge', {
        getState: () => electron_1.ipcRenderer.invoke('agy-multimonitor:get-state'),
        setEnabled: (enabled) => electron_1.ipcRenderer.invoke('agy-multimonitor:set-enabled', enabled),
        updateConfig: (partial) => electron_1.ipcRenderer.invoke('agy-multimonitor:update-config', partial),
        swapMonitors: () => electron_1.ipcRenderer.invoke('agy-multimonitor:swap'),
        resnapWindows: () => electron_1.ipcRenderer.invoke('agy-multimonitor:resnap'),
        reportActivity: (payload) => electron_1.ipcRenderer.invoke('agy-multimonitor:report-activity', payload),
        reportWindowPanes: (payload) => electron_1.ipcRenderer.invoke('agy-multimonitor:report-panes', payload),
        pinConversation: (conversationId, side) => electron_1.ipcRenderer.invoke('agy-multimonitor:pin', conversationId, side),
        moveConversation: (conversationId, targetSide) => electron_1.ipcRenderer.invoke('agy-multimonitor:move', conversationId, targetSide),
        rebalanceNow: () => electron_1.ipcRenderer.invoke('agy-multimonitor:rebalance'),
        onStateChange: (callback) => {
            if (typeof callback !== 'function') return () => {};
            const handler = (_event, payload) => {
                callback(payload);
            };
            electron_1.ipcRenderer.on('agy-multimonitor:state', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('agy-multimonitor:state', handler);
            };
        },
        onApplyPanes: (callback) => {
            if (typeof callback !== 'function') return () => {};
            const handler = (_event, payload) => {
                callback(payload);
            };
            electron_1.ipcRenderer.on('agy-multimonitor:apply-panes', handler);
            return () => {
                electron_1.ipcRenderer.removeListener('agy-multimonitor:apply-panes', handler);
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

/** Patch dist/utils.js to inject attachHubPatches(win, hubContents) and resume last chat URL on reopen. */
export function patchUtilsJs(src) {
  let out = src;
  if (!out.includes(HOOK_MARKER) && !out.includes("customPatches")) {
    const patterns = [
      /([ \t]*)(void loadHubWindowUrl\(win,\s*url,\s*\{\s*skipBootstrapMint\s*\}\);)/,
      /([ \t]*)(void loadHubWindowUrl\(win,[^\n]*\);)/,
      /([ \t]*)(\(0,\s*previewViewers_1\.registerPreviewViewer\)\(hubContents\);)/,
    ];
    let matched = false;
    for (const pat of patterns) {
      const m = pat.exec(out);
      if (m) {
        const hook = `${m[1]}${HOOK_MARKER} ${HOOK_CALL}\n`;
        out = out.slice(0, m.index) + hook + out.slice(m.index);
        matched = true;
        break;
      }
    }
    if (!matched) {
      throw new Error("Could not find hook point in dist/utils.js");
    }
  }

  if (!out.includes(RESUME_URL_MARKER)) {
    const reopenPat = /([ \t]*)createWindow\(`\$\{constants_1\.WINDOW_ORIGIN\}:\$\{port\}\/`\);/;
    const rm = reopenPat.exec(out);
    if (rm) {
      const ind = rm[1];
      const rep = `${ind}${RESUME_URL_MARKER} const _agyResumePath = require('./customPatches').getLastLocalHubPath?.() || '/'; createWindow(\`\${constants_1.WINDOW_ORIGIN}:\${port}\${_agyResumePath}\`);`;
      out = out.slice(0, rm.index) + rep + out.slice(rm.index + rm[0].length);
    }
  }

  return out;
}

/** Patch dist/main.js to initialize attachMainPatches() and registerMainStorage(). */
export function patchMainJs(src) {
  let out = src;
  if (!out.includes(MAIN_HOOK_MARKER)) {
    const patterns = [
      /([ \t]*)(handle\s*=\s*await\s*\(0,\s*languageServer_1\.startAndMonitorLanguageServer\)\()/,
      /([ \t]*)(const\s+ipc\s*=\s*\(0,\s*ipcHandlers_1\.registerIpcHandlers\)\()/,
    ];
    let matched = false;
    for (const pat of patterns) {
      const m = pat.exec(out);
      if (m) {
        const hook = `${m[1]}${MAIN_HOOK_MARKER} ${MAIN_HOOK_CALL}\n`;
        out = out.slice(0, m.index) + hook + out.slice(m.index);
        matched = true;
        break;
      }
    }
    if (!matched) {
      throw new Error("Could not find hook point in dist/main.js");
    }
  }

  if (!out.includes(MAIN_STORAGE_MARKER)) {
    const smPat = /([ \t]*)(storageManager\s*=\s*new\s+storage_1\.StorageManager\([^\n]*\);)/;
    const smMatch = smPat.exec(out);
    if (smMatch) {
      const insertAt = smMatch.index + smMatch[0].length;
      const hook = `\n${smMatch[1]}${MAIN_STORAGE_MARKER} try { require('./customPatches').registerMainStorage?.(storageManager); } catch {}`;
      out = out.slice(0, insertAt) + hook + out.slice(insertAt);
    }
  }

  if (!out.includes(MAIN_TRAY_TOGGLE_MARKER)) {
    const trayPat =
      /([ \t]*)\(0,\s*tray_1\.createTray\)\(\[\s*\n([\s\S]*?)\{\s*\n[ \t]*label:\s*`Open \$\{electron_1\.app\.getName\(\)\}`,\s*\n[ \t]*click:\s*\(\)\s*=>\s*\(0,\s*utils_1\.showOrCreateWindow\)\(\(0,\s*languageServer_1\.getLsPort\)\(\)\),\s*\n[ \t]*\},([\s\S]*?)\],\s*\(\)\s*=>\s*\{\s*\n[ \t]*\(0,\s*utils_1\.showOrCreateWindow\)\(\(0,\s*languageServer_1\.getLsPort\)\(\)\);\s*\n[ \t]*electron_1\.app\.focus\(\{\s*steal:\s*true\s*\}\);\s*\n[ \t]*\}\);/;
    const tm = trayPat.exec(out);
    if (tm) {
      const ind = tm[1];
      const replacement = [
        `${ind}${MAIN_TRAY_TOGGLE_MARKER}`,
        `${ind}const _agyCp = require('./customPatches');`,
        `${ind}_agyCp.registerTrayRuntime?.({ trayMod: tray_1, utilsMod: utils_1, lsMod: languageServer_1, app: electron_1.app });`,
        `${ind}const _agyToggleTray = () => _agyCp.toggleTray?.();`,
        `${ind}const _agyTrayActions = _agyCp.buildTrayActions?.() || [`,
        `${tm[2]}{`,
        `${ind}        label: \`Toggle \${electron_1.app.getName()}\`,`,
        `${ind}        click: _agyToggleTray,`,
        `${ind}    },${tm[3]}];`,
        `${ind}(0, tray_1.createTray)(_agyTrayActions, _agyToggleTray);`,
      ].join("\n");
      out = out.slice(0, tm.index) + replacement + out.slice(tm.index + tm[0].length);
    }
  }

  return out;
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

/** Patch dist/preload.js to expose or upgrade window.agyAccountBridge and window.agyRemoteSyncBridge. */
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

function buildProxyDaemonStartLines(indent) {
  return [
    `${indent}if [ -x "$HOME/.local/bin/agy-account" ]; then`,
    `${indent}  "$HOME/.local/bin/agy-account" proxy --daemon </dev/null >/dev/null 2>&1 &`,
    `${indent}elif [ -x "$HOME/bin/agentic-patches" ]; then`,
    `${indent}  "$HOME/bin/agentic-patches" accounts proxy --daemon </dev/null >/dev/null 2>&1 &`,
    `${indent}else`,
    `${indent}  agy_node=`,
    `${indent}  if [ -x "$HOME/.local/bin/node" ]; then`,
    `${indent}    agy_node="$HOME/.local/bin/node"`,
    `${indent}  elif command -v node >/dev/null 2>&1; then`,
    `${indent}    agy_node=$(command -v node)`,
    `${indent}  elif [ -x /usr/bin/node ]; then`,
    `${indent}    agy_node=/usr/bin/node`,
    `${indent}  fi`,
    `${indent}  if [ -n "$agy_node" ] && [ -f "$HOME/src/agentic-patches/bin/agentic-patches.mjs" ]; then`,
    `${indent}    "$agy_node" "$HOME/src/agentic-patches/bin/agentic-patches.mjs" accounts proxy --daemon </dev/null >/dev/null 2>&1 &`,
    `${indent}  elif [ -n "$agy_node" ] && [ -f "$HOME/src/agentic-patches/patches/antigravity/agy-account.mjs" ]; then`,
    `${indent}    "$agy_node" "$HOME/src/agentic-patches/patches/antigravity/agy-account.mjs" proxy --daemon </dev/null >/dev/null 2>&1 &`,
    `${indent}  fi`,
    `${indent}fi`,
  ];
}

/** Patch dist/remote/bootstrapScript.js to attach to desktop hub_*.json and route headless LS through local proxy. */
export function patchRemoteBootstrapJs(src) {
  if (src.includes(REMOTE_BOOTSTRAP_MARKER)) return src;
  let out = src;

  const execPat = /([ \t]*)(exec\s+\\\$\{agy_ss:\+"\$agy_ss"\}\s+\\\$\{agy_nh:\+"\$agy_nh"\}\s+"\$agy_bin"\s+"\$@")/;
  const execMatch = execPat.exec(out);
  if (!execMatch) {
    throw new Error("Could not find exec hook point in dist/remote/bootstrapScript.js");
  }
  const ind1 = execMatch[1];
  const proxySnippet = [
    `${ind1}# ${REMOTE_BOOTSTRAP_MARKER}`,
    `${ind1}agy_pfile="$HOME/.local/state/agy-account/proxy.json"`,
    `${ind1}agy_pport=`,
    `${ind1}agy_read_proxy() {`,
    `${ind1}  agy_pport=`,
    `${ind1}  [ -f "$agy_pfile" ] && [ -O "$agy_pfile" ] || return 1`,
    `${ind1}  agy_pj=$({ tr -d '\\r\\n' <"$agy_pfile"; } 2>/dev/null) || return 1`,
    `${ind1}  agy_jnum "$agy_pj" pid || return 1`,
    `${ind1}  agy_ppid=$agy_v`,
    `${ind1}  kill -0 "$agy_ppid" 2>/dev/null || return 1`,
    `${ind1}  agy_jnum "$agy_pj" cloudCodePort || agy_jnum "$agy_pj" port || return 1`,
    `${ind1}  [ "$agy_v" -gt 0 ] 2>/dev/null || return 1`,
    `${ind1}  agy_pport=$agy_v`,
    `${ind1}  return 0`,
    `${ind1}}`,
    `${ind1}if ! agy_read_proxy; then`,
    ...buildProxyDaemonStartLines(`${ind1}  `),
    `${ind1}  agy_pw=0`,
    `${ind1}  while [ "$agy_pw" -lt 10 ]; do`,
    `${ind1}    agy_nap`,
    `${ind1}    agy_read_proxy && break`,
    `${ind1}    agy_pw=$((agy_pw + 1))`,
    `${ind1}  done`,
    `${ind1}fi`,
    `${ind1}if [ -n "$agy_pport" ]; then`,
    `${ind1}  agy_has_cce=0`,
    `${ind1}  agy_skip_next=0`,
    `${ind1}  agy_nargs=$#`,
    `${ind1}  agy_idx=0`,
    `${ind1}  while [ "$agy_idx" -lt "$agy_nargs" ]; do`,
    `${ind1}    agy_arg=$1`,
    `${ind1}    shift`,
    `${ind1}    agy_idx=$((agy_idx + 1))`,
    `${ind1}    if [ "$agy_skip_next" = 1 ]; then`,
    `${ind1}      agy_skip_next=0`,
    `${ind1}      set -- "$@" "http://127.0.0.1:$agy_pport"`,
    `${ind1}      continue`,
    `${ind1}    fi`,
    `${ind1}    case $agy_arg in`,
    `${ind1}      --cloud_code_endpoint)`,
    `${ind1}        agy_has_cce=1`,
    `${ind1}        agy_skip_next=1`,
    `${ind1}        set -- "$@" "$agy_arg"`,
    `${ind1}        ;;`,
    `${ind1}      --cloud_code_endpoint=*)`,
    `${ind1}        agy_has_cce=1`,
    `${ind1}        set -- "$@" "--cloud_code_endpoint=http://127.0.0.1:$agy_pport"`,
    `${ind1}        ;;`,
    `${ind1}      *)`,
    `${ind1}        set -- "$@" "$agy_arg"`,
    `${ind1}        ;;`,
    `${ind1}    esac`,
    `${ind1}  done`,
    `${ind1}  if [ "$agy_has_cce" = 0 ]; then`,
    `${ind1}    set -- "$@" --cloud_code_endpoint "http://127.0.0.1:$agy_pport"`,
    `${ind1}  fi`,
    `${ind1}fi`,
  ].join("\n");
  out = out.slice(0, execMatch.index) + proxySnippet + "\n" + out.slice(execMatch.index);

  const attachPat = /([ \t]*)(if \[ -z "\$agy_rep_pid" \] && agy_read_disc && agy_is_ls_pid "\$agy_dpid"; then)/;
  const attachMatch = attachPat.exec(out);
  if (!attachMatch) {
    throw new Error("Could not find attach hook point in dist/remote/bootstrapScript.js");
  }
  const ind2 = attachMatch[1];
  const hubSnippet = [
    `${ind2}if [ -z "$agy_rep_pid" ] && [ "\\\${AGY_SSH_ISOLATED_LS:-0}" != "1" ]; then`,
    `${ind2}  agy_ver_lt() {`,
    `${ind2}    case $1 in ''|*[!0-9.]*|.*|*.|*..*) return 1 ;; esac`,
    `${ind2}    case $2 in ''|*[!0-9.]*|.*|*.|*..*) return 1 ;; esac`,
    `${ind2}    case $1 in *[1-9]*) ;; *) return 1 ;; esac`,
    `${ind2}    case $2 in *[1-9]*) ;; *) return 1 ;; esac`,
    `${ind2}    agy_va=$1`,
    `${ind2}    agy_vb=$2`,
    `${ind2}    while [ -n "$agy_va" ] || [ -n "$agy_vb" ]; do`,
    `${ind2}      case $agy_va in`,
    `${ind2}        *.*) agy_pa=\\\${agy_va%%.*}; agy_va=\\\${agy_va#*.} ;;`,
    `${ind2}        *) agy_pa=\\\${agy_va:-0}; agy_va= ;;`,
    `${ind2}      esac`,
    `${ind2}      case $agy_vb in`,
    `${ind2}        *.*) agy_pb=\\\${agy_vb%%.*}; agy_vb=\\\${agy_vb#*.} ;;`,
    `${ind2}        *) agy_pb=\\\${agy_vb:-0}; agy_vb= ;;`,
    `${ind2}      esac`,
    `${ind2}      agy_pa=\\\${agy_pa#"\\\${agy_pa%%[!0]*}"}`,
    `${ind2}      agy_pb=\\\${agy_pb#"\\\${agy_pb%%[!0]*}"}`,
    `${ind2}      [ -n "$agy_pa" ] || agy_pa=0`,
    `${ind2}      [ -n "$agy_pb" ] || agy_pb=0`,
    `${ind2}      if [ "\\\${#agy_pa}" -lt "\\\${#agy_pb}" ]; then return 0; fi`,
    `${ind2}      if [ "\\\${#agy_pa}" -gt "\\\${#agy_pb}" ]; then return 1; fi`,
    `${ind2}      if [ "$agy_pa" -lt "$agy_pb" ] 2>/dev/null; then return 0; fi`,
    `${ind2}      if [ "$agy_pa" -gt "$agy_pb" ] 2>/dev/null; then return 1; fi`,
    `${ind2}    done`,
    `${ind2}    return 1`,
    `${ind2}  }`,
    `${ind2}  agy_hub_json=`,
    `${ind2}  agy_hub_pid=`,
    `${ind2}  agy_hfiles=$(ls -1t "$agy_daemon"/hub_*.json 2>/dev/null </dev/null) || agy_hfiles=`,
    `${ind2}  agy_ifs0=$IFS`,
    `${ind2}  IFS=$agy_nl`,
    `${ind2}  for agy_hf in $agy_hfiles; do`,
    `${ind2}    IFS=$agy_ifs0`,
    `${ind2}    [ -f "$agy_hf" ] && [ -O "$agy_hf" ] || continue`,
    `${ind2}    agy_hj=$({ tr -d '\\r\\n' <"$agy_hf"; } 2>/dev/null) || continue`,
    `${ind2}    case $agy_hj in '{'*'}') ;; *) continue ;; esac`,
    `${ind2}    case $agy_hj in *'"csrfToken"'*'"httpsPort"'*|*'"httpsPort"'*'"csrfToken"'*) ;; *) continue ;; esac`,
    `${ind2}    agy_jnum "$agy_hj" pid || continue`,
    `${ind2}    agy_hpid=$agy_v`,
    `${ind2}    agy_jnum "$agy_hj" httpsPort || continue`,
    `${ind2}    agy_hport=$agy_v`,
    `${ind2}    [ "$agy_hport" -gt 0 ] 2>/dev/null || continue`,
    `${ind2}    agy_jstr "$agy_hj" csrfToken || continue`,
    `${ind2}    agy_htok=$agy_v`,
    `${ind2}    [ -n "$agy_htok" ] || continue`,
    `${ind2}    agy_jstr "$agy_hj" lsVersion || continue`,
    `${ind2}    agy_hver=$agy_v`,
    `${ind2}    [ -n "$agy_hver" ] || continue`,
    `${ind2}    agy_ver_lt "$agy_hver" "$agy_version" && continue`,
    `${ind2}    if agy_is_ls_pid "$agy_hpid" 2>/dev/null || {`,
    `${ind2}      kill -0 "$agy_hpid" 2>/dev/null &&`,
    `${ind2}      agy_hc=$({ tr '\\000' ' ' <"/proc/$agy_hpid/cmdline"; } 2>/dev/null) &&`,
    `${ind2}      case $agy_hc in *language_server*" --app_data_dir $agy_appdir "*) true ;; *) false ;; esac`,
    `${ind2}    }; then`,
    `${ind2}      agy_hub_json=$agy_hj`,
    `${ind2}      agy_hub_pid=$agy_hpid`,
    `${ind2}      break`,
    `${ind2}    fi`,
    `${ind2}  done`,
    `${ind2}  IFS=$agy_ifs0`,
    `${ind2}  if [ -n "$agy_hub_json" ] && [ -n "$agy_hub_pid" ]; then`,
    `${ind2}    agy_emit STATUS attached`,
    `${ind2}    ! grep -q -F ANTIGRAVITY_SERVER_CSRF_TOKEN "/proc/$agy_hub_pid/exe" </dev/null >/dev/null 2>&1 ||`,
    `${ind2}      agy_uiboot=1`,
    `${ind2}    agy_emit FEATURES "\\\${agy_uiboot:+ui-bootstrap}"`,
    `${ind2}    case $agy_hub_json in`,
    `${ind2}      *'"lspPort"'*) ;;`,
    `${ind2}      *'}') agy_hub_json="\\\${agy_hub_json%?}"',"lspPort":0}' ;;`,
    `${ind2}    esac`,
    `${ind2}    agy_emit READY "$agy_hub_json"`,
    `${ind2}    agy_t=0`,
    `${ind2}    while sleep "$agy_tick" </dev/null 2>/dev/null; do`,
    `${ind2}      kill -0 "$agy_hub_pid" 2>/dev/null || break`,
    `${ind2}      agy_t=$((agy_t + agy_tick))`,
    `${ind2}      if [ "$agy_t" -ge "$agy_hb" ]; then`,
    `${ind2}        agy_t=0`,
    `${ind2}        printf '\\n' 2>/dev/null || exit 141`,
    `${ind2}      fi`,
    `${ind2}    done`,
    `${ind2}    agy_emit SERVER_GONE ''`,
    `${ind2}    return 0`,
    `${ind2}  fi`,
    `${ind2}fi`,
    `${ind2}if [ -z "$agy_rep_pid" ] && agy_read_disc && agy_is_ls_pid "$agy_dpid"; then`,
    `${ind2}  agy_pfile="$HOME/.local/state/agy-account/proxy.json"`,
    `${ind2}  agy_pdead=1`,
    `${ind2}  if [ -f "$agy_pfile" ] && [ -O "$agy_pfile" ]; then`,
    `${ind2}    agy_pj=$({ tr -d '\\r\\n' <"$agy_pfile"; } 2>/dev/null) || agy_pj=`,
    `${ind2}    if [ -n "$agy_pj" ] && agy_jnum "$agy_pj" pid && kill -0 "$agy_v" 2>/dev/null; then`,
    `${ind2}      agy_pdead=0`,
    `${ind2}    fi`,
    `${ind2}  fi`,
    `${ind2}  if [ "$agy_pdead" = 1 ]; then`,
    ...buildProxyDaemonStartLines(`${ind2}    `),
    `${ind2}  fi`,
    `${ind2}  if [ -r "/proc/$agy_dpid/cmdline" ] && [ -r /proc/net/tcp ]; then`,
    `${ind2}    agy_dcmd=$({ tr '\\000' ' ' <"/proc/$agy_dpid/cmdline"; } 2>/dev/null) || agy_dcmd=`,
    `${ind2}    agy_ccport=$(printf '%s' "$agy_dcmd" | sed -n 's/.*--cloud_code_endpoint[ =]http:\\/\\/127\\.0\\.0\\.1:\\([0-9][0-9]*\\).*/\\1/p')`,
    `${ind2}    if [ -n "$agy_ccport" ]; then`,
    `${ind2}      agy_cchex=$(printf '%04X' "$agy_ccport" 2>/dev/null) || agy_cchex=`,
    `${ind2}      if [ -n "$agy_cchex" ] && ! awk -v p="$agy_cchex" 'NR>1 && $4=="0A" && ($2=="0100007F:"p || $2=="00000000:"p) { found=1; exit } END { exit !found }' /proc/net/tcp 2>/dev/null; then`,
    `${ind2}        agy_rep_pid=$agy_dpid`,
    `${ind2}        agy_rep_ver=$agy_dver`,
    `${ind2}      fi`,
    `${ind2}    fi`,
    `${ind2}  fi`,
    `${ind2}fi`,
  ].join("\n");
  out = out.slice(0, attachMatch.index) + hubSnippet + "\n" + out.slice(attachMatch.index);
  return `${REMOTE_BOOTSTRAP_MARKER}\n${out}`;
}

/** Patch dist/browserEngine/chromeDiscovery.js so Linux integrated browser also discovers Brave/Chromium binaries. */
export function patchChromeDiscoveryJs(src) {
  const marker = "/* agy-chrome-discovery-v1 */";
  if (src.includes(marker)) return src;
  const target = "'/opt/google/chrome/chrome',";
  if (!src.includes(target)) return src;
  return src.replace(
    target,
    `${target}\n                ${marker}\n                '/usr/local/bin/brave-browser',\n                '/usr/bin/brave-browser',\n                '/usr/bin/chromium',\n                '/usr/bin/chromium-browser',`
  );
}

/** Patch dist/chromePaths.js so Linux user-data discovery includes Brave and Chromium profiles. */
export function patchChromePathsJs(src) {
  const marker = "/* agy-chrome-paths-v1 */";
  if (src.includes(marker)) return src;
  const target = "'google-chrome-unstable',";
  if (!src.includes(target)) return src;
  return src.replace(
    target,
    `${target}\n            ${marker}\n            'BraveSoftware/Brave-Browser',\n            'chromium',`
  );
}

/** Patch dist/remote/bootstrapProtocol.js so missing lspPort in hub_*.json defaults to 0. */
export function patchRemoteProtocolJs(src) {
  if (src.includes(REMOTE_PROTOCOL_MARKER)) return src;
  const pat = /lspPort:\s*intInRange\(d\.lspPort,\s*0,\s*65535\)/;
  if (!pat.test(src)) {
    throw new Error("Could not find lspPort validation in dist/remote/bootstrapProtocol.js");
  }
  return src.replace(
    pat,
    `${REMOTE_PROTOCOL_MARKER} lspPort: intInRange(d.lspPort == null ? 0 : d.lspPort, 0, 65535)`
  );
}

/** Patch dist/remote/hostStores.js to raise limits and notify customPatches on store setup/writes. */
export function patchHostStoresJs(src) {
  if (src.includes(HOST_STORES_MARKER)) return src;
  let out = src;

  const limitReplacements = [
    [/exports\.MAX_HOST_ENTRY_BYTES\s*=\s*[^;]+;/, "exports.MAX_HOST_ENTRY_BYTES = 2 * 1024 * 1024;"],
    [/exports\.MAX_HOST_STORE_BYTES\s*=\s*[^;]+;/, "exports.MAX_HOST_STORE_BYTES = 8 * 1024 * 1024;"],
    [/exports\.STORAGE_CALL_BURST\s*=\s*[^;]+;/, "exports.STORAGE_CALL_BURST = 200;"],
    [/exports\.STORAGE_CALLS_PER_SECOND\s*=\s*[^;]+;/, "exports.STORAGE_CALLS_PER_SECOND = 100;"],
  ];
  for (const [pat, rep] of limitReplacements) {
    if (!pat.test(out)) {
      throw new Error(`Could not find limit pattern ${pat} in dist/remote/hostStores.js`);
    }
    out = out.replace(pat, rep);
  }

  const ctorPat = /([ \t]*)(this\.budgets\s*=\s*new\s+WeakMap\(\);)/;
  const ctorMatch = ctorPat.exec(out);
  if (!ctorMatch) {
    throw new Error("Could not find HostStores constructor hook point in dist/remote/hostStores.js");
  }
  const ctorInsertAt = ctorMatch.index + ctorMatch[0].length;
  out =
    out.slice(0, ctorInsertAt) +
    `\n${ctorMatch[1]}${HOST_STORES_MARKER} try { require('../customPatches').registerHostStores?.(this); } catch {}` +
    out.slice(ctorInsertAt);

  const writePat = /([ \t]*)(await\s+Promise\.all\(updates\);)/;
  const writeMatch = writePat.exec(out);
  if (!writeMatch) {
    throw new Error("Could not find updateItems hook point in dist/remote/hostStores.js");
  }
  const writeInsertAt = writeMatch.index + writeMatch[0].length;
  out =
    out.slice(0, writeInsertAt) +
    `\n${writeMatch[1]}if (Object.keys(own).length > 0) { try { require('../customPatches').onHostStoreWrite?.(info.hostId, own); } catch {} }` +
    out.slice(writeInsertAt);

  return out;
}

/** Patch dist/remote/remoteManager.js to notify customPatches on SSH connect/attach and disconnect. */
export function patchRemoteManagerJs(src) {
  if (src.includes(REMOTE_MANAGER_MARKER)) return src;
  let out = src;

  const onConnectedPat = /([ \t]*)(for\s*\(const\s+win\s+of\s+\(0,\s*windowBackends_1\.windowsForHost\)\(entry\.hostId\)\)\s*\{\s*\n\s*void\s+this\.loadSession\(entry,\s*sshSession,\s*win\);\s*\n\s*\})/;
  const onConnectedMatch = onConnectedPat.exec(out);
  if (!onConnectedMatch) {
    throw new Error("Could not find onConnected hook point in dist/remote/remoteManager.js");
  }
  const ci = onConnectedMatch[1];
  const connectedHook = [
    `${ci}${REMOTE_MANAGER_MARKER} const _agyWins = (0, windowBackends_1.windowsForHost)(entry.hostId);`,
    `${ci}if (_agyWins.length === 0) {`,
    `${ci}    try { require('../customPatches').onRemoteConnected?.({ hostId: entry.hostId, destination: entry.destination, socksPort: sshSession.socksPort, win: undefined }); } catch {}`,
    `${ci}}`,
    `${ci}for (const win of _agyWins) {`,
    `${ci}    void (async () => {`,
    `${ci}        try {`,
    `${ci}            const _p = require('../customPatches').onRemoteConnected?.({ hostId: entry.hostId, destination: entry.destination, socksPort: sshSession.socksPort, win });`,
    `${ci}            if (_p && typeof _p.then === 'function') {`,
    `${ci}                await Promise.race([_p, new Promise((r) => setTimeout(r, 1200))]);`,
    `${ci}            }`,
    `${ci}        } catch {}`,
    `${ci}        void this.loadSession(entry, sshSession, win);`,
    `${ci}    })();`,
    `${ci}}`,
  ].join("\n");
  out = out.slice(0, onConnectedMatch.index) + connectedHook + out.slice(onConnectedMatch.index + onConnectedMatch[0].length);

  const openWindowPat = /([ \t]*)(this\.deps\.onWindowOpened\?\.\(win,\s*\{\s*host:\s*label,\s*configFile\s*\}\);\s*\n\s*return\s+win;)/;
  const openWindowMatch = openWindowPat.exec(out);
  if (!openWindowMatch) {
    throw new Error("Could not find openWindow hook point in dist/remote/remoteManager.js");
  }
  const owi = openWindowMatch[1];
  const openWindowHook = `${owi}try { require('../customPatches').onRemoteConnected?.({ hostId, destination: entry.destination, socksPort: current()?.session?.socksPort, win }); } catch {}\n`;
  out = out.slice(0, openWindowMatch.index) + openWindowHook + out.slice(openWindowMatch.index);

  const onDiscPat = /([ \t]*)(entry\.connection\s*=\s*undefined;\s*\n[ \t]*entry\.session\s*=\s*undefined;\s*\n[ \t]*this\.trackDisposal\(conn\.dispose\(\)\);)/;
  const onDiscMatch = onDiscPat.exec(out);
  if (!onDiscMatch) {
    throw new Error("Could not find onDisconnected hook point in dist/remote/remoteManager.js");
  }
  const di = onDiscMatch[1];
  const discHook = `${di}try { require('../customPatches').onRemoteDisconnected?.(entry.hostId); } catch {}\n`;
  out = out.slice(0, onDiscMatch.index) + discHook + out.slice(onDiscMatch.index);

  const disposePat = /([ \t]*)(const\s+connection\s*=\s*entry\.connection;\s*\n[ \t]*entry\.connection\s*=\s*undefined;\s*\n[ \t]*entry\.session\s*=\s*undefined;)/;
  const disposeMatch = disposePat.exec(out);
  if (!disposeMatch) {
    throw new Error("Could not find disposeHost hook point in dist/remote/remoteManager.js");
  }
  const dpi = disposeMatch[1];
  const disposeHook = `${dpi}try { require('../customPatches').onRemoteDisconnected?.(entry.hostId); } catch {}\n`;
  out = out.slice(0, disposeMatch.index) + disposeHook + out.slice(disposeMatch.index);

  return out;
}

/** Patch dist/services/settingsService.js so RUN_IN_BACKGROUND defaults to true on all platforms. */
export function patchSettingsServiceJs(src) {
  if (src.includes(TRAY_DEFAULT_MARKER)) return src;
  const pat = /\[SettingKey\.RUN_IN_BACKGROUND,\s*process\.platform\s*===\s*['"]darwin['"]\]/;
  if (!pat.test(src)) return src;
  return src.replace(pat, `${TRAY_DEFAULT_MARKER} [SettingKey.RUN_IN_BACKGROUND, true]`);
}

/** Patch dist/tray.js so Linux trays receive a crisp 32x32 8-bit icon with filesystem fallback. */
export function patchTrayJs(src) {
  if (src.includes(TRAY_LINUX_MARKER)) return src;
  const pat = /([ \t]*)const icon = electron_1\.nativeImage\.createFromPath\(iconPath\);/;
  const m = pat.exec(src);
  if (!m) return src;
  const ind = m[1];
  const rep = [
    `${ind}${TRAY_LINUX_MARKER}`,
    `${ind}let _agyTrayIcon = electron_1.nativeImage.createFromPath(iconPath);`,
    `${ind}if (process.platform === 'linux') {`,
    `${ind}    if (_agyTrayIcon.isEmpty()) {`,
    `${ind}        const _agyFsIcon = path.join(require('os').homedir(), '.local', 'share', 'antigravity-patch', 'icon-2.0.png');`,
    `${ind}        _agyTrayIcon = electron_1.nativeImage.createFromPath(_agyFsIcon);`,
    `${ind}    }`,
    `${ind}    if (!_agyTrayIcon.isEmpty()) {`,
    `${ind}        _agyTrayIcon = _agyTrayIcon.resize({ width: 32, height: 32 });`,
    `${ind}    }`,
    `${ind}}`,
    `${ind}const icon = _agyTrayIcon;`,
  ].join("\n");
  return src.slice(0, m.index) + rep + src.slice(m.index + m[0].length);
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
      } else if (rel === "dist/remote/bootstrapScript.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchRemoteBootstrapJs(orig), "utf8");
      } else if (rel === "dist/remote/bootstrapProtocol.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchRemoteProtocolJs(orig), "utf8");
      } else if (rel === "dist/remote/hostStores.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchHostStoresJs(orig), "utf8");
      } else if (rel === "dist/remote/remoteManager.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchRemoteManagerJs(orig), "utf8");
      } else if (rel === "dist/services/settingsService.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchSettingsServiceJs(orig), "utf8");
      } else if (rel === "dist/tray.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchTrayJs(orig), "utf8");
      } else if (rel === "dist/browserEngine/chromeDiscovery.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchChromeDiscoveryJs(orig), "utf8");
      } else if (rel === "dist/chromePaths.js") {
        const off = dataOffset + Number(entry.offset);
        const orig = raw.subarray(off, off + Number(entry.size)).toString("utf8");
        payload = Buffer.from(patchChromePathsJs(orig), "utf8");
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

  const remoteFiles = distFiles.remote?.files;
  if (remoteFiles) {
    for (const [fname, marker] of [
      ["bootstrapScript.js", REMOTE_BOOTSTRAP_MARKER],
      ["hostStores.js", HOST_STORES_MARKER],
      ["remoteManager.js", REMOTE_MANAGER_MARKER],
    ]) {
      const entry = remoteFiles[fname];
      if (!entry) continue;
      const off = dataOffset + Number(entry.offset);
      const bytes = raw.subarray(off, off + Number(entry.size));
      if (!bytes.includes(Buffer.from(marker, "utf8"))) {
        throw new Error(`Hook marker missing from dist/remote/${fname}`);
      }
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
    const remoteFiles = dist.remote?.files;
    if (remoteFiles) {
      for (const [fname, marker] of [
        ["bootstrapScript.js", REMOTE_BOOTSTRAP_MARKER],
        ["hostStores.js", HOST_STORES_MARKER],
        ["remoteManager.js", REMOTE_MANAGER_MARKER],
      ]) {
        const entry = remoteFiles[fname];
        if (!entry) continue;
        const off = dataOffset + Number(entry.offset);
        checks[`remote/${fname}`] = raw
          .subarray(off, off + Number(entry.size))
          .includes(Buffer.from(marker, "utf8"));
      }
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
  if (!currentStatus.patched && !fs.existsSync(origPath)) {
    fs.copyFileSync(resolvedAsar, origPath);
  } else if (!fs.existsSync(origPath)) {
    fs.copyFileSync(resolvedAsar, origPath);
  }

  // Always rebuild from the clean .orig backup when present so upgraded hooks replace older ones.
  const sourceAsar = fs.existsSync(origPath) ? origPath : resolvedAsar;
  const parsed = readAsar(sourceAsar);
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
