(() => {
  "use strict";

  const VIEW_ID = "agy-settings-cos-view";
  const STYLE_ID = "agy-cos-ui-style";
  const DEFAULT_PROXY_BASE = "http://127.0.0.1:29413";
  const PROXY_BASE_STORAGE_KEY = "agy.localPersonaProxyBase.v1";

  const CAPABILITY_KEYS = Object.freeze([
    { key: "browse", label: "Browse", desc: "List directories and inspect workspace layout." },
    { key: "search", label: "Search", desc: "Search file names and contents." },
    { key: "read", label: "Read", desc: "Read file contents." },
    { key: "metadata", label: "Metadata", desc: "Inspect file stats and metadata." },
    { key: "create", label: "Create", desc: "Create new files and folders." },
    { key: "edit", label: "Edit", desc: "Modify existing files." },
    { key: "move", label: "Move", desc: "Move or rename files and folders." },
    { key: "deleteFile", label: "Delete File", desc: "Delete files or directories." },
    { key: "command", label: "Command", desc: "Run shell commands." },
    { key: "screen", label: "Screen", desc: "Capture screenshots." },
    { key: "control", label: "Control", desc: "Send keyboard and mouse input." },
    { key: "clipboardRead", label: "Clipboard Read", desc: "Read system clipboard contents." },
    { key: "clipboardWrite", label: "Clipboard Write", desc: "Write to system clipboard." },
  ]);

  const DEFAULT_CONFIG = Object.freeze({
    roots: [],
    readOnly: false,
    capabilities: {
      browse: true,
      search: true,
      read: true,
      metadata: true,
      create: true,
      edit: true,
      move: true,
      deleteFile: false,
      command: true,
      screen: false,
      control: false,
      clipboardRead: false,
      clipboardWrite: false,
    },
    commandAllowlist: {
      enabled: false,
      mode: "allow",
      rules: [],
    },
    ui: {
      mentionCore: true,
      mentionPlugins: true,
      autoRefreshPlugins: true,
      autoSelectSkills: true,
    },
    autoContinue: false,
    chatBrowser: "builtin",
    cosBrowserMinimize: false,
    followOutput: true,
    finishTool: true,
    planBackend: "local",
    finishHoldOnStop: false,
    finishLeadMinutes: 2,
    backgroundChats: false,
    backgroundPlacement: "tab",
    followUp: false,
    enterSends: true,
    browserOnly: false,
    autoConnect: true,
    turnNotifications: true,
    sounds: false,
    rotateTurnMinutes: 0,
    idlePageCloseMinutes: 0,
    rotateStopFallback: false,
    keepAwake: false,
    keepScreenAwake: false,
    privacyScreenshots: false,
    developerMode: false,
    theme: "system",
    sessions: {
      record: true,
      retainDays: 30,
      storageLimitGiB: 5,
      renameWebChatTitles: false,
      checkWebChatTitles: false,
    },
    compaction: {
      auto: false,
      handoffPrompt: "",
      loopPrompt: "",
    },
    tunnel: {
      kind: "cloudflare",
      tunnelId: "",
      desktopTunnelId: "",
      pluginsTunnelId: "",
      binaryPath: "",
    },
    connectorSuffix: "",
    mcp: {
      instructions: "",
      persistentUrls: false,
      suppressUnattributedNotices: false,
      browserToolsEnabled: true,
    },
    controlApi: {
      enabled: false,
      allowActions: false,
    },
    projects: {
      codeCheckpoints: false,
    },
  });

  function resolveProxyBase() {
    let base = "";
    const tryBase = (raw) => {
      if (base || typeof raw !== "string") return;
      const clean = raw.trim().replace(/\/+$/, "");
      if (/^https?:\/\/[^/\s]+/i.test(clean)) base = clean;
    };
    const tryPort = (val) => {
      if (base) return;
      const p = Number(val || 0);
      if (Number.isFinite(p) && p > 0 && p <= 65535) base = `http://127.0.0.1:${p}`;
    };
    if (typeof window !== "undefined") {
      tryBase(window.__agyPersonaProxyBase);
      tryPort(window.__agyDiscoveredProxyPort);
      try {
        if (!base && window.localStorage && typeof window.localStorage.getItem === "function") {
          tryBase(window.localStorage.getItem(PROXY_BASE_STORAGE_KEY) || "");
        }
      } catch {}
    }
    return base || DEFAULT_PROXY_BASE;
  }

  function cloneValue(val) {
    if (Array.isArray(val)) return val.map(cloneValue);
    if (val && typeof val === "object") {
      const out = {};
      for (const [k, v] of Object.entries(val)) out[k] = cloneValue(v);
      return out;
    }
    return val;
  }

  function deepMerge(base, patch) {
    const out = cloneValue(base);
    if (!patch || typeof patch !== "object") return out;
    for (const [k, v] of Object.entries(patch)) {
      if (
        v &&
        typeof v === "object" &&
        !Array.isArray(v) &&
        out[k] &&
        typeof out[k] === "object" &&
        !Array.isArray(out[k])
      ) {
        out[k] = deepMerge(out[k], v);
      } else {
        out[k] = cloneValue(v);
      }
    }
    return out;
  }

  function getDoc(container) {
    if (container && container.ownerDocument) return container.ownerDocument;
    return typeof document !== "undefined" ? document : null;
  }

  function createEl(doc, tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function setAttr(el, name, value) {
    if (!el || typeof el.setAttribute !== "function") return;
    el.setAttribute(name, String(value));
  }

  function getByPath(obj, pathStr, fallback) {
    const parts = pathStr.split(".");
    let cur = obj;
    for (const p of parts) {
      if (!cur || typeof cur !== "object") return fallback;
      cur = cur[p];
    }
    return cur === undefined ? fallback : cur;
  }

  function setByPath(obj, pathStr, value) {
    const parts = pathStr.split(".");
    let cur = obj;
    for (let i = 0; i < parts.length - 1; i += 1) {
      const p = parts[i];
      if (!cur[p] || typeof cur[p] !== "object" || Array.isArray(cur[p])) {
        cur[p] = {};
      }
      cur = cur[p];
    }
    cur[parts[parts.length - 1]] = value;
  }

  function buildPatch(pathStr, value) {
    const patch = {};
    setByPath(patch, pathStr, value);
    return patch;
  }

  function ensureStyles(doc) {
    if (!doc || typeof doc.getElementById !== "function" || !doc.head) return;
    if (doc.getElementById(STYLE_ID)) return;
    const style = doc.createElement("style");
    style.id = STYLE_ID;
    style.textContent = [
      `#${VIEW_ID} { padding: 20px 24px 36px; overflow-y: auto; max-height: 100%; box-sizing: border-box; color: var(--agy-theme-fg, var(--agy-m3-text, #e8eaed)); font-family: inherit; }`,
      `.agy-cos-root { display: flex; flex-direction: column; gap: 16px; max-width: 900px; }`,
      `.agy-cos-header { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding-right: 38px; }`,
      `.agy-cos-title { font-size: 20px; font-weight: 600; margin: 0; }`,
      `.agy-cos-subtitle { font-size: 12px; color: var(--agy-m3-text-muted, #9aa0a6); margin: 4px 0 0; }`,
      `.agy-cos-feedback { font-size: 12px; padding: 6px 10px; border-radius: 6px; border: 1px solid var(--agy-m3-border, rgba(232,234,237,0.16)); background: var(--agy-m3-surface-subtle, #18191c); }`,
      `.agy-cos-feedback[data-kind="ok"] { border-color: rgba(52,168,83,0.45); color: #81c995; }`,
      `.agy-cos-feedback[data-kind="err"] { border-color: rgba(234,67,53,0.5); color: #f28b82; }`,
      `.agy-cos-card { background: var(--card, var(--agy-theme-card, var(--agy-m3-surface, #202124))); border: 1px solid var(--border, var(--agy-m3-border, rgba(232,234,237,0.16))); border-radius: 10px; padding: 14px 16px; display: flex; flex-direction: column; gap: 12px; }`,
      `.agy-cos-card-title { font-size: 14px; font-weight: 600; margin: 0; }`,
      `.agy-cos-card-desc { font-size: 12px; color: var(--agy-m3-text-muted, #9aa0a6); margin: 0; }`,
      `.agy-cos-row { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; }`,
      `.agy-cos-row-stack { display: flex; flex-direction: column; gap: 4px; min-width: 180px; flex: 1; }`,
      `.agy-cos-label { font-size: 13px; font-weight: 500; }`,
      `.agy-cos-hint { font-size: 11px; color: var(--agy-m3-text-muted, #9aa0a6); }`,
      `.agy-cos-actions { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }`,
      `.agy-cos-btn { border: 1px solid var(--agy-m3-border, rgba(232,234,237,0.2)); background: var(--agy-m3-surface-subtle, #28292d); color: var(--agy-m3-text, #e8eaed); border-radius: 6px; padding: 5px 10px; font-size: 12px; cursor: pointer; }`,
      `.agy-cos-btn:hover { background: var(--agy-m3-surface-hover, rgba(232,234,237,0.08)); }`,
      `.agy-cos-btn-primary { background: var(--agy-m3-accent, #8ab4f8); color: var(--agy-m3-accent-fg, #111317); border-color: transparent; font-weight: 600; }`,
      `.agy-cos-btn-danger { border-color: rgba(234,67,53,0.45); color: #f28b82; }`,
      `.agy-cos-badge { font-size: 11px; font-weight: 600; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--agy-m3-border, rgba(232,234,237,0.2)); }`,
      `.agy-cos-badge[data-state="running"] { color: #81c995; border-color: rgba(52,168,83,0.45); }`,
      `.agy-cos-badge[data-state="stopped"] { color: var(--agy-m3-text-muted, #9aa0a6); }`,
      `.agy-cos-input, .agy-cos-select, .agy-cos-textarea { background: var(--agy-m3-input-bg, #28292d); color: var(--agy-m3-text, #e8eaed); border: 1px solid var(--agy-m3-border, rgba(232,234,237,0.2)); border-radius: 6px; padding: 5px 8px; font-size: 12px; font-family: inherit; box-sizing: border-box; }`,
      `.agy-cos-textarea { width: 100%; min-height: 60px; resize: vertical; }`,
      `.agy-cos-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(230px, 1fr)); gap: 8px; }`,
      `.agy-cos-toggle-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border-radius: 7px; border: 1px solid var(--agy-m3-divider, rgba(232,234,237,0.12)); background: var(--agy-m3-surface-subtle, rgba(255,255,255,0.02)); }`,
      `.agy-cos-list { display: flex; flex-direction: column; gap: 6px; }`,
      `.agy-cos-list-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; padding: 7px 10px; border-radius: 7px; border: 1px solid var(--agy-m3-divider, rgba(232,234,237,0.12)); flex-wrap: wrap; }`,
      `.agy-cos-mono { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; }`,
      `.agy-cos-empty { font-size: 12px; color: var(--agy-m3-text-muted, #9aa0a6); font-style: italic; }`,
    ].join("\n");
    try {
      doc.head.appendChild(style);
    } catch {}
  }

  function buildController() {
    let mountedContainer = null;
    let feedbackText = "";
    let feedbackKind = "info";
    let loading = false;
    let lastWorkingProxyBase = "";
    let state = {
      running: false,
      pid: null,
      port: null,
      config: cloneValue(DEFAULT_CONFIG),
      plugins: [],
      sessions: [],
    };

    function getProxyBaseCandidates() {
      const seen = new Set();
      const out = [];
      for (const raw of [lastWorkingProxyBase, resolveProxyBase(), DEFAULT_PROXY_BASE]) {
        const clean = String(raw || "").trim().replace(/\/+$/, "");
        if (!clean || seen.has(clean)) continue;
        seen.add(clean);
        out.push(clean);
      }
      return out;
    }

    function getDisplayProxyBase() {
      return lastWorkingProxyBase || resolveProxyBase() || DEFAULT_PROXY_BASE;
    }

    function getFetch() {
      if (typeof fetch === "function") return fetch;
      if (typeof window !== "undefined" && typeof window.fetch === "function") {
        return window.fetch.bind(window);
      }
      return null;
    }

    async function apiRequest(method, apiPath, body) {
      const fn = getFetch();
      if (!fn) {
        throw new Error("fetch is unavailable");
      }
      const candidates = getProxyBaseCandidates();
      const opts = { method };
      if (body !== undefined) {
        opts.headers = { "Content-Type": "application/json" };
        opts.body = JSON.stringify(body);
      }
      let lastErr = null;
      for (let i = 0; i < candidates.length; i += 1) {
        const base = candidates[i];
        const url = `${base}${apiPath}`;
        let res = null;
        try {
          res = await fn(url, opts);
        } catch (err) {
          lastErr = err;
          if (i < candidates.length - 1) continue;
          throw err;
        }
        let data = null;
        try {
          data = await res.json();
        } catch {
          data = null;
        }
        if (res && res.status === 404 && i < candidates.length - 1) {
          lastErr = new Error(`HTTP 404 from ${base}`);
          continue;
        }
        if (!res || res.ok === false) {
          const msg = (data && (data.error || data.message)) || `HTTP ${res?.status || "error"}`;
          throw new Error(String(msg));
        }
        lastWorkingProxyBase = base;
        return data || {};
      }
      throw lastErr || new Error("Failed to reach COS bridge");
    }

    function setFeedback(text, kind) {
      feedbackText = text;
      feedbackKind = kind || "info";
      if (mountedContainer && typeof mountedContainer.querySelector === "function") {
        const el = mountedContainer.querySelector("[data-cos-feedback='1']");
        if (el) {
          el.textContent = feedbackText;
          setAttr(el, "data-kind", feedbackKind);
          el.hidden = !feedbackText;
          return;
        }
      }
      if (mountedContainer) renderInto(mountedContainer);
    }

    async function saveConfigPatch(patch, label) {
      state.config = deepMerge(state.config, patch);
      setFeedback(`Saving ${label || "setting"}...`, "info");
      try {
        const res = await apiRequest("POST", "/_agy/cos/config", patch);
        if (res && res.config && typeof res.config === "object") {
          state.config = deepMerge(DEFAULT_CONFIG, res.config);
        }
        setFeedback(`Saved ${label || "setting"}.`, "ok");
        if (mountedContainer) renderInto(mountedContainer);
      } catch (err) {
        setFeedback(`Save failed (${label || "setting"}): ${err?.message || err}`, "err");
      }
    }

    async function togglePlugin(plugin, nextEnabled) {
      const id = plugin.id || plugin.name || "";
      plugin.enabled = Boolean(nextEnabled);
      setFeedback(`Updating plugin ${id}...`, "info");
      try {
        await apiRequest("POST", "/_agy/cos/plugins/toggle", {
          id,
          name: plugin.name || id,
          enabled: Boolean(nextEnabled),
        });
        setFeedback(`Plugin ${id} ${nextEnabled ? "enabled" : "disabled"}.`, "ok");
        if (mountedContainer) renderInto(mountedContainer);
      } catch (err) {
        plugin.enabled = !nextEnabled;
        setFeedback(`Plugin toggle failed (${id}): ${err?.message || err}`, "err");
        if (mountedContainer) renderInto(mountedContainer);
      }
    }

    async function runControlAction(apiPath, body, okMsg) {
      setFeedback("Running action...", "info");
      try {
        const res = await apiRequest("POST", apiPath, body || {});
        if (res && res.config && typeof res.config === "object") {
          state.config = deepMerge(DEFAULT_CONFIG, res.config);
        }
        if (Array.isArray(res?.plugins)) state.plugins = res.plugins;
        if (Array.isArray(res?.sessions)) state.sessions = res.sessions;
        if (typeof res?.running === "boolean") state.running = res.running;
        if (res?.pid !== undefined) state.pid = res.pid;
        if (res?.port !== undefined) state.port = res.port;
        setFeedback(okMsg, "ok");
        if (mountedContainer) renderInto(mountedContainer);
      } catch (err) {
        setFeedback(`Action failed: ${err?.message || err}`, "err");
      }
    }

    async function refresh() {
      loading = true;
      try {
        const data = await apiRequest("GET", "/_agy/cos/status");
        state.running = Boolean(data.running);
        state.pid = data.pid !== undefined ? data.pid : null;
        state.port = data.port !== undefined ? data.port : null;
        if (data.config && typeof data.config === "object") {
          state.config = deepMerge(DEFAULT_CONFIG, data.config);
        }
        if (Array.isArray(data.plugins)) {
          state.plugins = data.plugins;
        }
        if (Array.isArray(data.sessions)) {
          state.sessions = data.sessions;
        }
        setFeedback("", "info");
      } catch (err) {
        setFeedback(`COS status unavailable: ${err?.message || err}`, "err");
      } finally {
        loading = false;
        if (mountedContainer) renderInto(mountedContainer);
      }
      return state;
    }

    function mkCard(doc, sectionId, title, desc) {
      const card = createEl(doc, "section", "agy-cos-card");
      setAttr(card, "data-cos-section", sectionId);
      const heading = createEl(doc, "h3", "agy-cos-card-title", title);
      card.appendChild(heading);
      if (desc) card.appendChild(createEl(doc, "p", "agy-cos-card-desc", desc));
      return card;
    }

    function mkBtn(doc, label, className, onClick, attrs) {
      const btn = createEl(doc, "button", className ? `agy-cos-btn ${className}` : "agy-cos-btn", label);
      btn.type = "button";
      if (attrs) {
        for (const [k, v] of Object.entries(attrs)) setAttr(btn, k, v);
      }
      if (typeof onClick === "function") {
        btn.addEventListener("click", onClick);
      }
      return btn;
    }

    function mkCheckboxControl(doc, label, desc, checked, configPath, onChange) {
      const wrap = createEl(doc, "div", "agy-cos-toggle-item");
      const textCol = createEl(doc, "div", "agy-cos-row-stack");
      textCol.appendChild(createEl(doc, "span", "agy-cos-label", label));
      if (desc) textCol.appendChild(createEl(doc, "span", "agy-cos-hint", desc));
      const input = doc.createElement("input");
      input.type = "checkbox";
      input.checked = Boolean(checked);
      if (configPath) setAttr(input, "data-cos-key", configPath);
      setAttr(input, "aria-label", label);
      input.addEventListener("change", () => {
        const nextVal = Boolean(input.checked);
        if (onChange) {
          onChange(nextVal);
        } else if (configPath) {
          void saveConfigPatch(buildPatch(configPath, nextVal), configPath);
        }
      });
      wrap.appendChild(textCol);
      wrap.appendChild(input);
      return wrap;
    }

    function mkTextRow(doc, label, desc, value, configPath, opts) {
      const row = createEl(doc, "div", "agy-cos-row");
      const textCol = createEl(doc, "div", "agy-cos-row-stack");
      textCol.appendChild(createEl(doc, "span", "agy-cos-label", label));
      if (desc) textCol.appendChild(createEl(doc, "span", "agy-cos-hint", desc));
      const input = doc.createElement("input");
      input.type = opts?.type || "text";
      input.className = "agy-cos-input";
      input.value = value !== undefined && value !== null ? String(value) : "";
      if (opts?.placeholder) input.placeholder = opts.placeholder;
      if (opts?.min !== undefined) input.min = String(opts.min);
      if (opts?.max !== undefined) input.max = String(opts.max);
      if (opts?.step !== undefined) input.step = String(opts.step);
      setAttr(input, "data-cos-key", configPath);
      setAttr(input, "aria-label", label);
      input.addEventListener("change", () => {
        const val = opts?.type === "number" ? Number(input.value || 0) : input.value;
        void saveConfigPatch(buildPatch(configPath, val), configPath);
      });
      row.appendChild(textCol);
      row.appendChild(input);
      return row;
    }

    function mkTextareaRow(doc, label, desc, value, configPath) {
      const wrap = createEl(doc, "div", "agy-cos-row-stack");
      wrap.appendChild(createEl(doc, "span", "agy-cos-label", label));
      if (desc) wrap.appendChild(createEl(doc, "span", "agy-cos-hint", desc));
      const ta = doc.createElement("textarea");
      ta.className = "agy-cos-textarea";
      ta.value = value !== undefined && value !== null ? String(value) : "";
      setAttr(ta, "data-cos-key", configPath);
      setAttr(ta, "aria-label", label);
      ta.addEventListener("change", () => {
        void saveConfigPatch(buildPatch(configPath, ta.value), configPath);
      });
      wrap.appendChild(ta);
      return wrap;
    }

    function mkSelectRow(doc, label, desc, value, configPath, options) {
      const row = createEl(doc, "div", "agy-cos-row");
      const textCol = createEl(doc, "div", "agy-cos-row-stack");
      textCol.appendChild(createEl(doc, "span", "agy-cos-label", label));
      if (desc) textCol.appendChild(createEl(doc, "span", "agy-cos-hint", desc));
      const sel = doc.createElement("select");
      sel.className = "agy-cos-select";
      setAttr(sel, "data-cos-key", configPath);
      setAttr(sel, "aria-label", label);
      for (const optVal of options) {
        const opt = doc.createElement("option");
        opt.value = optVal;
        opt.textContent = optVal;
        if (String(value) === String(optVal)) opt.selected = true;
        sel.appendChild(opt);
      }
      sel.addEventListener("change", () => {
        void saveConfigPatch(buildPatch(configPath, sel.value), configPath);
      });
      row.appendChild(textCol);
      row.appendChild(sel);
      return row;
    }

    function renderStatusSection(doc) {
      const card = mkCard(
        doc,
        "status",
        "Live Status & Control",
        "Manage the local COS runtime, sync holyWisp plugins, and control active sessions and workers."
      );

      const topRow = createEl(doc, "div", "agy-cos-row");
      const info = createEl(doc, "div", "agy-cos-actions");
      const badge = createEl(doc, "span", "agy-cos-badge", state.running ? "Running" : "Stopped");
      setAttr(badge, "data-state", state.running ? "running" : "stopped");
      info.appendChild(badge);
      info.appendChild(
        createEl(
          doc,
          "span",
          "agy-cos-mono",
          `PID: ${state.pid ?? "-"} | Port: ${state.port ?? "-"}`
        )
      );

      const actions = createEl(doc, "div", "agy-cos-actions");
      actions.appendChild(
        mkBtn(doc, "Launch COS", "agy-cos-btn-primary", () => {
          void runControlAction("/_agy/cos/launch", {}, "COS launch requested.");
        }, { "data-cos-action": "launch" })
      );
      actions.appendChild(
        mkBtn(doc, "Stop COS", "agy-cos-btn-danger", () => {
          void runControlAction("/_agy/cos/stop", {}, "COS stop requested.");
        }, { "data-cos-action": "stop" })
      );
      actions.appendChild(
        mkBtn(doc, loading ? "Refreshing..." : "Refresh", "", () => {
          void refresh();
        }, { "data-cos-action": "refresh" })
      );
      actions.appendChild(
        mkBtn(doc, "Sync holyWisp into COS", "", () => {
          void runControlAction("/_agy/cos/plugins/sync-holywisp", {}, "Synced holyWisp into COS.");
        }, { "data-cos-action": "sync-holywisp" })
      );
      actions.appendChild(
        mkBtn(doc, "Watchdog: Scan Now", "", () => {
          void runControlAction("/_agy/cos/watchdog", { scanNow: true }, "Watchdog scan complete.");
        }, { "data-cos-action": "watchdog-scan" })
      );
      topRow.appendChild(info);
      topRow.appendChild(actions);
      card.appendChild(topRow);

      const sessHeader = createEl(doc, "div", "agy-cos-row");
      sessHeader.appendChild(createEl(doc, "span", "agy-cos-label", "Sessions & Workers"));
      actions.appendChild(
        mkBtn(doc, "Spawn Worker", "", () => {
          void runControlAction("/_agy/cos/workers/spawn", {}, "Worker spawn requested.");
        }, { "data-cos-action": "spawn-worker" })
      );
      card.appendChild(sessHeader);

      const sessList = createEl(doc, "div", "agy-cos-list");
      const sessions = Array.isArray(state.sessions) ? state.sessions : [];
      if (sessions.length === 0) {
        sessList.appendChild(createEl(doc, "div", "agy-cos-empty", "No active COS sessions or workers."));
      } else {
        for (const sess of sessions) {
          const item = createEl(doc, "div", "agy-cos-list-item");
          const sessId = sess.id || sess.sessionId || sess.name || "";
          const label = createEl(
            doc,
            "span",
            "agy-cos-mono",
            `${sess.name || sessId} (${sess.status || (sess.running ? "running" : "idle")})`
          );
          const promptInput = doc.createElement("input");
          promptInput.type = "text";
          promptInput.className = "agy-cos-input";
          promptInput.placeholder = "Send prompt...";
          setAttr(promptInput, "aria-label", `Prompt for ${sessId}`);
          const sendBtn = mkBtn(doc, "Send Prompt", "", () => {
            const prompt = promptInput.value.trim();
            if (!prompt) return;
            void runControlAction(
              "/_agy/cos/send",
              { sessionId: sessId, text: prompt },
              `Prompt sent to ${sessId}.`
            );
            promptInput.value = "";
          });
          const stopBtn = mkBtn(doc, "Stop", "agy-cos-btn-danger", () => {
            void runControlAction(
              "/_agy/cos/sessions/stop",
              { sessionId: sessId },
              `Stop requested for ${sessId}.`
            );
          });
          const controls = createEl(doc, "div", "agy-cos-actions");
          controls.appendChild(promptInput);
          controls.appendChild(sendBtn);
          controls.appendChild(stopBtn);
          item.appendChild(label);
          item.appendChild(controls);
          sessList.appendChild(item);
        }
      }
      card.appendChild(sessList);
      return card;
    }

    function renderRootsSection(doc) {
      const card = mkCard(
        doc,
        "roots",
        "Workspace Roots",
        "Directories exposed to COS tools."
      );
      const roots = Array.isArray(state.config.roots) ? state.config.roots : [];
      const list = createEl(doc, "div", "agy-cos-list");
      if (roots.length === 0) {
        list.appendChild(createEl(doc, "div", "agy-cos-empty", "No workspace roots configured."));
      } else {
        roots.forEach((rootPath, idx) => {
          const item = createEl(doc, "div", "agy-cos-list-item");
          item.appendChild(createEl(doc, "span", "agy-cos-mono", rootPath));
          item.appendChild(
            mkBtn(doc, "Remove", "agy-cos-btn-danger", () => {
              const nextRoots = roots.filter((_, i) => i !== idx);
              void saveConfigPatch({ roots: nextRoots }, "roots");
            })
          );
          list.appendChild(item);
        });
      }
      card.appendChild(list);

      const addRow = createEl(doc, "div", "agy-cos-actions");
      const addInput = doc.createElement("input");
      addInput.type = "text";
      addInput.className = "agy-cos-input";
      addInput.placeholder = "/path/to/workspace";
      setAttr(addInput, "aria-label", "Add workspace root");
      const addBtn = mkBtn(doc, "Add Root", "agy-cos-btn-primary", () => {
        const val = addInput.value.trim();
        if (!val) return;
        const nextRoots = roots.includes(val) ? roots : [...roots, val];
        addInput.value = "";
        void saveConfigPatch({ roots: nextRoots }, "roots");
      });
      addRow.appendChild(addInput);
      addRow.appendChild(addBtn);
      card.appendChild(addRow);
      return card;
    }

    function renderCapabilitiesSection(doc) {
      const card = mkCard(
        doc,
        "capabilities",
        "Capabilities & Safety",
        "Read-only lock, all 13 tool capabilities, and command allowlist rules."
      );
      card.appendChild(
        mkCheckboxControl(
          doc,
          "Read Only",
          "Block all file writes, edits, moves, deletes, and commands.",
          getByPath(state.config, "readOnly", false),
          "readOnly"
        )
      );

      const grid = createEl(doc, "div", "agy-cos-grid");
      for (const cap of CAPABILITY_KEYS) {
        const keyPath = `capabilities.${cap.key}`;
        grid.appendChild(
          mkCheckboxControl(
            doc,
            cap.label,
            cap.desc,
            getByPath(state.config, keyPath, false),
            keyPath
          )
        );
      }
      card.appendChild(grid);

      card.appendChild(
        mkCheckboxControl(
          doc,
          "Command Allowlist Enabled",
          "Restrict command execution using the allowlist mode and rules below.",
          getByPath(state.config, "commandAllowlist.enabled", false),
          "commandAllowlist.enabled"
        )
      );
      card.appendChild(
        mkSelectRow(
          doc,
          "Command Allowlist Mode",
          "Allow or deny matching commands.",
          getByPath(state.config, "commandAllowlist.mode", "allow"),
          "commandAllowlist.mode",
          ["allow", "deny"]
        )
      );

      const rulesVal = getByPath(state.config, "commandAllowlist.rules", []);
      const rulesText = Array.isArray(rulesVal) ? rulesVal.join("\n") : String(rulesVal || "");
      const rulesWrap = createEl(doc, "div", "agy-cos-row-stack");
      rulesWrap.appendChild(createEl(doc, "span", "agy-cos-label", "Command Allowlist Rules"));
      rulesWrap.appendChild(createEl(doc, "span", "agy-cos-hint", "One rule per line."));
      const rulesTa = doc.createElement("textarea");
      rulesTa.className = "agy-cos-textarea agy-cos-mono";
      rulesTa.value = rulesText;
      setAttr(rulesTa, "data-cos-key", "commandAllowlist.rules");
      setAttr(rulesTa, "aria-label", "Command Allowlist Rules");
      rulesTa.addEventListener("change", () => {
        const nextRules = rulesTa.value
          .split(/\r?\n/)
          .map((s) => s.trim())
          .filter(Boolean);
        void saveConfigPatch(
          buildPatch("commandAllowlist.rules", nextRules),
          "commandAllowlist.rules"
        );
      });
      rulesWrap.appendChild(rulesTa);
      card.appendChild(rulesWrap);
      return card;
    }

    function renderPluginsSection(doc) {
      const card = mkCard(
        doc,
        "plugins",
        "Plugins & holyWisp Mode",
        "Toggle plugins from state/plugins.json and configure plugin mention and refresh defaults."
      );
      const grid = createEl(doc, "div", "agy-cos-grid");
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Mention Core",
          "Include core tools in mentions.",
          getByPath(state.config, "ui.mentionCore", true),
          "ui.mentionCore"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Mention Plugins",
          "Include enabled plugins in mentions.",
          getByPath(state.config, "ui.mentionPlugins", true),
          "ui.mentionPlugins"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Auto Refresh Plugins",
          "Refresh plugin manifests automatically.",
          getByPath(state.config, "ui.autoRefreshPlugins", true),
          "ui.autoRefreshPlugins"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Auto Select Skills",
          "Automatically attach matching skills.",
          getByPath(state.config, "ui.autoSelectSkills", true),
          "ui.autoSelectSkills"
        )
      );
      card.appendChild(grid);

      const list = createEl(doc, "div", "agy-cos-list");
      const plugins = Array.isArray(state.plugins) ? state.plugins : [];
      if (plugins.length === 0) {
        list.appendChild(createEl(doc, "div", "agy-cos-empty", "No plugins reported from state/plugins.json."));
      } else {
        for (const plugin of plugins) {
          const pName = plugin.name || plugin.id || "unnamed";
          const toolCount =
            typeof plugin.toolCount === "number"
              ? plugin.toolCount
              : Array.isArray(plugin.tools)
                ? plugin.tools.length
                : 0;
          const desc = `${toolCount} tools`;
          const item = mkCheckboxControl(
            doc,
            pName,
            desc,
            Boolean(plugin.enabled),
            null,
            (nextVal) => {
              void togglePlugin(plugin, nextVal);
            }
          );
          setAttr(item, "data-cos-plugin", plugin.id || pName);
          list.appendChild(item);
        }
      }
      card.appendChild(list);
      return card;
    }

    function renderUiAutomationSection(doc) {
      const card = mkCard(
        doc,
        "ui-automation",
        "UI & Automation",
        "Browser, rotation, keep-awake, notifications, and display preferences."
      );
      const grid = createEl(doc, "div", "agy-cos-grid");
      const boolFields = [
        ["autoContinue", "Auto Continue"],
        ["cosBrowserMinimize", "Minimize COS Browser"],
        ["followOutput", "Follow Output"],
        ["finishTool", "Finish Tool"],
        ["finishHoldOnStop", "Finish Hold on Stop"],
        ["backgroundChats", "Background Chats"],
        ["followUp", "Follow Up"],
        ["enterSends", "Enter Sends"],
        ["browserOnly", "Browser Only"],
        ["autoConnect", "Auto Connect"],
        ["turnNotifications", "Turn Notifications"],
        ["sounds", "Sounds"],
        ["rotateStopFallback", "Rotate Stop Fallback"],
        ["keepAwake", "Keep Awake"],
        ["keepScreenAwake", "Keep Screen Awake"],
        ["privacyScreenshots", "Privacy Screenshots"],
        ["developerMode", "Developer Mode"],
      ];
      for (const [key, label] of boolFields) {
        grid.appendChild(
          mkCheckboxControl(doc, label, "", getByPath(state.config, key, false), key)
        );
      }
      card.appendChild(grid);

      card.appendChild(
        mkSelectRow(
          doc,
          "Chat Browser",
          "Browser used for COS chat sessions.",
          getByPath(state.config, "chatBrowser", "builtin"),
          "chatBrowser",
          ["builtin", "chrome", "chromium", "firefox", "external"]
        )
      );
      card.appendChild(
        mkSelectRow(
          doc,
          "Plan Backend",
          "Backend for plan storage and execution.",
          getByPath(state.config, "planBackend", "local"),
          "planBackend",
          ["local", "remote", "mcp"]
        )
      );
      card.appendChild(
        mkSelectRow(
          doc,
          "Background Placement",
          "Where background chats open.",
          getByPath(state.config, "backgroundPlacement", "tab"),
          "backgroundPlacement",
          ["tab", "window", "hidden"]
        )
      );
      card.appendChild(
        mkSelectRow(
          doc,
          "Theme",
          "Color theme for COS UI.",
          getByPath(state.config, "theme", "system"),
          "theme",
          ["system", "dark", "light"]
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Finish Lead Minutes",
          "Minutes before finish trigger.",
          getByPath(state.config, "finishLeadMinutes", 2),
          "finishLeadMinutes",
          { type: "number", min: 0, max: 120 }
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Rotate Turn Minutes",
          "0 disables automatic turn rotation.",
          getByPath(state.config, "rotateTurnMinutes", 0),
          "rotateTurnMinutes",
          { type: "number", min: 0, max: 240 }
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Idle Page Close Minutes",
          "0 disables idle tab auto-close.",
          getByPath(state.config, "idlePageCloseMinutes", 0),
          "idlePageCloseMinutes",
          { type: "number", min: 0, max: 240 }
        )
      );
      return card;
    }

    function renderSessionsCompactionSection(doc) {
      const card = mkCard(
        doc,
        "sessions-compaction",
        "Sessions & Compaction",
        "Session recording retention, web chat titles, and compaction prompts."
      );
      const grid = createEl(doc, "div", "agy-cos-grid");
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Record Sessions",
          "Persist session transcripts and events.",
          getByPath(state.config, "sessions.record", true),
          "sessions.record"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Rename Web Chat Titles",
          "Automatically update web chat titles.",
          getByPath(state.config, "sessions.renameWebChatTitles", false),
          "sessions.renameWebChatTitles"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Check Web Chat Titles",
          "Verify web chat titles match session state.",
          getByPath(state.config, "sessions.checkWebChatTitles", false),
          "sessions.checkWebChatTitles"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Auto Compaction",
          "Compact long sessions automatically.",
          getByPath(state.config, "compaction.auto", false),
          "compaction.auto"
        )
      );
      card.appendChild(grid);

      card.appendChild(
        mkTextRow(
          doc,
          "Retain Days",
          "Days to keep recorded sessions.",
          getByPath(state.config, "sessions.retainDays", 30),
          "sessions.retainDays",
          { type: "number", min: 1, max: 3650 }
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Storage Limit (GiB)",
          "Maximum disk usage for session storage.",
          getByPath(state.config, "sessions.storageLimitGiB", 5),
          "sessions.storageLimitGiB",
          { type: "number", min: 0.5, max: 1000, step: 0.5 }
        )
      );
      card.appendChild(
        mkTextareaRow(
          doc,
          "Handoff Prompt",
          "Prompt used when handing off a compacted session.",
          getByPath(state.config, "compaction.handoffPrompt", ""),
          "compaction.handoffPrompt"
        )
      );
      card.appendChild(
        mkTextareaRow(
          doc,
          "Loop Prompt",
          "Prompt used during compaction loops.",
          getByPath(state.config, "compaction.loopPrompt", ""),
          "compaction.loopPrompt"
        )
      );
      return card;
    }

    function renderTunnelMcpSection(doc) {
      const card = mkCard(
        doc,
        "tunnel-mcp",
        "Tunnel, MCP & Control API",
        "Tunnel configuration, connector suffix, MCP behavior, Control API, and project checkpoints."
      );
      card.appendChild(
        mkSelectRow(
          doc,
          "Tunnel Kind",
          "Tunnel transport used by COS.",
          getByPath(state.config, "tunnel.kind", "cloudflare"),
          "tunnel.kind",
          ["cloudflare", "none", "custom"]
        )
      );
      card.appendChild(
        mkTextRow(doc, "Tunnel ID", "", getByPath(state.config, "tunnel.tunnelId", ""), "tunnel.tunnelId")
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Desktop Tunnel ID",
          "",
          getByPath(state.config, "tunnel.desktopTunnelId", ""),
          "tunnel.desktopTunnelId"
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Plugins Tunnel ID",
          "",
          getByPath(state.config, "tunnel.pluginsTunnelId", ""),
          "tunnel.pluginsTunnelId"
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Tunnel Binary Path",
          "",
          getByPath(state.config, "tunnel.binaryPath", ""),
          "tunnel.binaryPath"
        )
      );
      card.appendChild(
        mkTextRow(
          doc,
          "Connector Suffix",
          "",
          getByPath(state.config, "connectorSuffix", ""),
          "connectorSuffix"
        )
      );
      card.appendChild(
        mkTextareaRow(
          doc,
          "MCP Instructions",
          "Additional instructions passed to MCP clients.",
          getByPath(state.config, "mcp.instructions", ""),
          "mcp.instructions"
        )
      );

      const grid = createEl(doc, "div", "agy-cos-grid");
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "MCP Persistent URLs",
          "",
          getByPath(state.config, "mcp.persistentUrls", false),
          "mcp.persistentUrls"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Suppress Unattributed Notices",
          "",
          getByPath(state.config, "mcp.suppressUnattributedNotices", false),
          "mcp.suppressUnattributedNotices"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "MCP Browser Tools Enabled",
          "",
          getByPath(state.config, "mcp.browserToolsEnabled", true),
          "mcp.browserToolsEnabled"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Control API Enabled",
          "",
          getByPath(state.config, "controlApi.enabled", false),
          "controlApi.enabled"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Control API Allow Actions",
          "",
          getByPath(state.config, "controlApi.allowActions", false),
          "controlApi.allowActions"
        )
      );
      grid.appendChild(
        mkCheckboxControl(
          doc,
          "Projects Code Checkpoints",
          "",
          getByPath(state.config, "projects.codeCheckpoints", false),
          "projects.codeCheckpoints"
        )
      );
      card.appendChild(grid);
      return card;
    }

    function renderInto(container) {
      if (!container) return null;
      mountedContainer = container;
      const doc = getDoc(container);
      if (!doc) return null;
      ensureStyles(doc);
      if (typeof container.replaceChildren === "function") {
        container.replaceChildren();
      } else {
        container.innerHTML = "";
      }

      const root = createEl(doc, "div", "agy-cos-root");
      const header = createEl(doc, "div", "agy-cos-header");
      const titleBox = createEl(doc, "div", "");
      titleBox.appendChild(createEl(doc, "h2", "agy-cos-title", "COS Settings"));
      titleBox.appendChild(
        createEl(
          doc,
          "p",
          "agy-cos-subtitle",
          `Bridge endpoint: ${getDisplayProxyBase()}/_agy/cos/*`
        )
      );
      header.appendChild(titleBox);

      const feedback = createEl(doc, "div", "agy-cos-feedback", feedbackText);
      setAttr(feedback, "data-cos-feedback", "1");
      setAttr(feedback, "data-kind", feedbackKind);
      feedback.hidden = !feedbackText;
      header.appendChild(feedback);
      root.appendChild(header);

      root.appendChild(renderStatusSection(doc));
      root.appendChild(renderRootsSection(doc));
      root.appendChild(renderCapabilitiesSection(doc));
      root.appendChild(renderPluginsSection(doc));
      root.appendChild(renderUiAutomationSection(doc));
      root.appendChild(renderSessionsCompactionSection(doc));
      root.appendChild(renderTunnelMcpSection(doc));

      container.appendChild(root);
      return root;
    }

    return {
      renderInto,
      refresh,
      getState: () => cloneValue(state),
    };
  }

  const controller = buildController();
  if (typeof window !== "undefined") {
    window.__agyCosUi = {
      renderInto: controller.renderInto,
      refresh: controller.refresh,
    };
  }
})();
