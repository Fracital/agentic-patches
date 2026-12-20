(() => {
  "use strict";

  const VIEW_ID = "agy-settings-multimonitor-view";
  const SVG_NS = "http://www.w3.org/2000/svg";
  const CONV_ATTRS = ["data-cascade-id", "data-conversation-id", "data-pane-id"];
  const SAFE_ID_RE = /^[a-zA-Z0-9._:-]+$/;
  const PATH_CONV_RE = /\/c\/([^/?#]+)/;
  const SEND_LABEL_RE = /send/i;
  const RECONCILE_GUARD_MS = 220;
  const FOCUS_DEBOUNCE_MS = 250;
  const PANES_REPORT_DEBOUNCE_MS = 40;
  const LIST_POLL_INTERVAL_MS = 5000;
  const LIST_POLL_MAX_BACKOFF_MS = 60000;
  const HISTORY_HOOK_KEY = "__agyMultiMonitorHistoryHooked";

  const WORKFLOW_MODES = Object.freeze([
    Object.freeze({
      id: "active-vs-inactive",
      title: "Active / Inactive Split",
      description:
        "Active and running chats live on one monitor while idle chats rest on the other. Chatting promotes instantly.",
    }),
    Object.freeze({
      id: "even-split",
      title: "Even Bridge (50/50)",
      description:
        "Splits all open chat panes evenly across both monitors like one stretched workspace.",
    }),
    Object.freeze({
      id: "focused-primary",
      title: "Focus + Dashboard",
      description:
        "Keeps your focused chat full-width on one monitor while all other chats tile on the second.",
    }),
    Object.freeze({
      id: "custom-ratio",
      title: "Custom Ratio",
      description:
        "Distributes open chat panes by a custom percentage across Monitor 1 and Monitor 2.",
    }),
  ]);

  const DEFAULT_CONFIG = Object.freeze({
    enabled: false,
    workflowMode: "active-vs-inactive",
    activeMonitor: "primary",
    promoteOnChat: true,
    demoteOnIdle: true,
    idleGraceSeconds: 30,
    promoteOnFocus: false,
    splitRatio: 50,
    primaryDisplayId: null,
    secondaryDisplayId: null,
    taskbarAware: true,
    hideSecondarySidebar: true,
    edgeMarginPx: 0,
    allowSingleMonitorSplit: true,
    mergeOnSecondaryClose: true,
    autoEnableOnStartup: false,
  });

  function safeDecode(value) {
    try {
      return decodeURIComponent(String(value || ""));
    } catch {
      return String(value || "");
    }
  }

  function clampNumber(value, min, max, fallback) {
    const n = Number(value);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  }

  function uniqueIds(list) {
    const seen = new Set();
    const out = [];
    for (const raw of Array.isArray(list) ? list : []) {
      const id = String(raw || "").trim();
      if (!id || seen.has(id)) continue;
      seen.add(id);
      out.push(id);
    }
    return out;
  }

  function parseConversationsFromPath(pathname, search) {
    let rawPath = String(pathname || "");
    let rawSearch = String(search || "");

    const qIdx = rawPath.indexOf("?");
    if (qIdx >= 0) {
      if (!rawSearch) rawSearch = rawPath.slice(qIdx);
      rawPath = rawPath.slice(0, qIdx);
    }

    const hashIdx = rawPath.indexOf("#");
    if (hashIdx >= 0) rawPath = rawPath.slice(0, hashIdx);

    const ids = [];
    const match = PATH_CONV_RE.exec(rawPath);
    if (match && match[1]) {
      const parts = match[1].split("+");
      for (const part of parts) {
        const decoded = safeDecode(part).trim();
        if (decoded && !ids.includes(decoded)) {
          ids.push(decoded);
        }
      }
    }

    let focusedId = "";
    const queryStr = rawSearch.startsWith("?") ? rawSearch.slice(1) : rawSearch;
    const cleanQuery = queryStr.split("#")[0];
    if (cleanQuery) {
      for (const pair of cleanQuery.split("&")) {
        if (!pair) continue;
        const eqIdx = pair.indexOf("=");
        const rawKey = eqIdx >= 0 ? pair.slice(0, eqIdx) : pair;
        const rawVal = eqIdx >= 0 ? pair.slice(eqIdx + 1) : "";
        if (safeDecode(rawKey) === "focused" && rawVal) {
          focusedId = safeDecode(rawVal.replace(/\+/g, " ")).trim();
          break;
        }
      }
    }

    return { ids, focusedId };
  }

  function buildTargetPath(ids, focusedId) {
    const cleanIds = uniqueIds(ids);
    if (cleanIds.length === 0) return "/";
    const candidate = String(focusedId || "").trim();
    const effectiveFocused = candidate && cleanIds.includes(candidate) ? candidate : cleanIds[0];
    return `/c/${cleanIds.join("+")}?focused=${encodeURIComponent(effectiveFocused)}`;
  }

  function extractDisplayDims(display) {
    if (!display || typeof display !== "object") return null;
    const src = display.bounds || display.size || display;
    const width = Number(src?.width);
    const height = Number(src?.height);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return null;
    }
    return { width: Math.round(width), height: Math.round(height) };
  }

  function formatDisplayLabel(display, index) {
    const num = (typeof index === "number" && Number.isFinite(index) ? Math.floor(index) : 0) + 1;
    const rawLabel = display && typeof display.label === "string" ? display.label.trim() : "";
    const base = rawLabel || `Display ${num}`;
    const dims = extractDisplayDims(display);
    return dims ? `${base} \u00b7 ${dims.width}x${dims.height}` : base;
  }

  function normalizeSplitRatioPercent(val) {
    const num = Number(val);
    if (!Number.isFinite(num)) return DEFAULT_CONFIG.splitRatio;
    const pct = num > 0 && num <= 1 ? num * 100 : num;
    return Math.round(clampNumber(pct, 25, 75, DEFAULT_CONFIG.splitRatio));
  }

  function normalizeConfig(rawConfig) {
    const src = rawConfig && typeof rawConfig === "object" ? rawConfig : {};
    const validModes = WORKFLOW_MODES.map((m) => m.id);
    const workflowMode = validModes.includes(src.workflowMode) ? src.workflowMode : DEFAULT_CONFIG.workflowMode;
    const activeMonitor = src.activeMonitor === "secondary" ? "secondary" : "primary";
    const promoteOnChat =
      src.promoteOnChat !== undefined
        ? Boolean(src.promoteOnChat)
        : src.rearrangeOnChat !== undefined
          ? Boolean(src.rearrangeOnChat)
          : DEFAULT_CONFIG.promoteOnChat;
    const demoteOnIdle =
      src.demoteOnIdle !== undefined
        ? Boolean(src.demoteOnIdle)
        : src.rearrangeOnIdle !== undefined
          ? Boolean(src.rearrangeOnIdle)
          : DEFAULT_CONFIG.demoteOnIdle;
    const rawGrace =
      src.idleGraceSeconds !== undefined ? src.idleGraceSeconds : src.idleDemoteDelaySec;
    const promoteOnFocus =
      src.promoteOnFocus !== undefined
        ? Boolean(src.promoteOnFocus)
        : src.pinFocusedToActive !== undefined
          ? Boolean(src.pinFocusedToActive)
          : DEFAULT_CONFIG.promoteOnFocus;
    const rawMargin =
      src.edgeMarginPx !== undefined ? src.edgeMarginPx : src.windowMarginPx;
    const mergeOnSecondaryClose =
      src.mergeOnSecondaryClose !== undefined
        ? Boolean(src.mergeOnSecondaryClose)
        : src.syncCloseMerge !== undefined
          ? Boolean(src.syncCloseMerge)
          : DEFAULT_CONFIG.mergeOnSecondaryClose;
    return {
      enabled: Boolean(src.enabled),
      workflowMode,
      activeMonitor,
      promoteOnChat,
      demoteOnIdle,
      idleGraceSeconds: Math.round(clampNumber(rawGrace, 0, 300, DEFAULT_CONFIG.idleGraceSeconds)),
      promoteOnFocus,
      splitRatio: normalizeSplitRatioPercent(src.splitRatio),
      primaryDisplayId: src.primaryDisplayId !== undefined ? src.primaryDisplayId : DEFAULT_CONFIG.primaryDisplayId,
      secondaryDisplayId: src.secondaryDisplayId !== undefined ? src.secondaryDisplayId : DEFAULT_CONFIG.secondaryDisplayId,
      taskbarAware: src.taskbarAware !== undefined ? Boolean(src.taskbarAware) : DEFAULT_CONFIG.taskbarAware,
      hideSecondarySidebar:
        src.hideSecondarySidebar !== undefined
          ? Boolean(src.hideSecondarySidebar)
          : DEFAULT_CONFIG.hideSecondarySidebar,
      edgeMarginPx: Math.round(clampNumber(rawMargin, 0, 24, DEFAULT_CONFIG.edgeMarginPx)),
      allowSingleMonitorSplit:
        src.allowSingleMonitorSplit !== undefined
          ? Boolean(src.allowSingleMonitorSplit)
          : DEFAULT_CONFIG.allowSingleMonitorSplit,
      mergeOnSecondaryClose,
      autoEnableOnStartup: Boolean(src.autoEnableOnStartup),
    };
  }

  function computeMonitorSummary(state) {
    const src = state && typeof state === "object" ? state : {};
    const cfg = normalizeConfig(src.config);
    const displays = Array.isArray(src.displays) ? src.displays : [];
    const activeRole = cfg.activeMonitor === "secondary" ? "secondary" : "primary";
    const inactiveRole = activeRole === "primary" ? "secondary" : "primary";
    const activeLabel = activeRole === "primary" ? "Monitor 1" : "Monitor 2";
    const inactiveLabel = inactiveRole === "primary" ? "Monitor 1" : "Monitor 2";

    let primaryRoleBadge = "Active Chats";
    let secondaryRoleBadge = "Inactive Chats";
    if (cfg.workflowMode === "active-vs-inactive") {
      primaryRoleBadge = activeRole === "primary" ? "Active Chats" : "Inactive Chats";
      secondaryRoleBadge = activeRole === "secondary" ? "Active Chats" : "Inactive Chats";
    } else if (cfg.workflowMode === "even-split") {
      primaryRoleBadge = "Left Bridge (50%)";
      secondaryRoleBadge = "Right Bridge (50%)";
    } else if (cfg.workflowMode === "focused-primary") {
      primaryRoleBadge = activeRole === "primary" ? "Focused Chat" : "Dashboard";
      secondaryRoleBadge = activeRole === "secondary" ? "Focused Chat" : "Dashboard";
    } else if (cfg.workflowMode === "custom-ratio") {
      primaryRoleBadge = `Monitor 1 (${cfg.splitRatio}%)`;
      secondaryRoleBadge = `Monitor 2 (${100 - cfg.splitRatio}%)`;
    }

    const isBridged = Boolean(cfg.enabled && (displays.length >= 2 || cfg.allowSingleMonitorSplit));
    let statusText = "Off";
    if (cfg.enabled) {
      if (displays.length >= 2) {
        statusText = `Bridged \u00b7 ${displays.length} displays`;
      } else if (cfg.allowSingleMonitorSplit) {
        statusText = "Split \u00b7 1 display";
      } else {
        statusText = "Waiting for 2nd display";
      }
    }

    return {
      activeRole,
      inactiveRole,
      activeLabel,
      inactiveLabel,
      primaryRoleBadge,
      secondaryRoleBadge,
      statusText,
      isBridged,
    };
  }

  function readAttr(el, name) {
    if (!el || typeof el !== "object") return "";
    if (typeof el.getAttribute === "function") {
      const v = el.getAttribute(name);
      if (v !== null && v !== undefined && String(v).trim()) {
        return String(v).trim();
      }
    }
    if (el.dataset && typeof el.dataset === "object") {
      const camel = name
        .replace(/^data-/, "")
        .replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      const v = el.dataset[camel];
      if (v !== null && v !== undefined && String(v).trim()) {
        return String(v).trim();
      }
    }
    return "";
  }

  function parseFallbackLocation(fallbackUrl) {
    if (!fallbackUrl) return { ids: [], focusedId: "" };
    if (typeof fallbackUrl === "object") {
      return parseConversationsFromPath(fallbackUrl.pathname || "", fallbackUrl.search || "");
    }
    const raw = String(fallbackUrl).trim();
    if (!raw) return { ids: [], focusedId: "" };
    if (raw.includes("://")) {
      try {
        const u = new URL(raw);
        return parseConversationsFromPath(u.pathname, u.search);
      } catch {
        // Fall through to raw path parsing
      }
    }
    return parseConversationsFromPath(raw, "");
  }

  function resolvePaneConversationId(el, fallbackUrl) {
    let node = el;
    let depth = 0;
    while (node && depth < 64) {
      for (const attr of CONV_ATTRS) {
        const val = readAttr(node, attr);
        if (val && SAFE_ID_RE.test(val)) {
          return val;
        }
      }
      node = node.parentElement || null;
      depth += 1;
    }

    const parsed = parseFallbackLocation(fallbackUrl);
    if (parsed.focusedId && SAFE_ID_RE.test(parsed.focusedId)) {
      return parsed.focusedId;
    }
    if (parsed.ids.length > 0 && SAFE_ID_RE.test(parsed.ids[0])) {
      return parsed.ids[0];
    }
    return "";
  }

  function shortId(id) {
    const str = String(id || "");
    return str.length > 10 ? `${str.slice(0, 8)}...` : str || "(unnamed)";
  }

  function normalizeConversationRunState(rawState) {
    const s = String(rawState || "").toUpperCase();
    if (s.includes("RUNNING") || s === "ACTIVE") return "RUN_STATE_RUNNING";
    return "RUN_STATE_IDLE";
  }

  function collectStatePanes(state, metaCache) {
    const src = state && typeof state === "object" ? state : {};
    const assignments = src.assignments && typeof src.assignments === "object" ? src.assignments : {};
    const pins = src.pins && typeof src.pins === "object" ? src.pins : {};
    const windowPanes = src.windowPanes || src.windows || {};
    const primaryIds = uniqueIds(windowPanes?.primary?.ids);
    const secondaryIds = uniqueIds(windowPanes?.secondary?.ids);
    const focusedByRole = {
      primary: String(windowPanes?.primary?.focusedId || ""),
      secondary: String(windowPanes?.secondary?.focusedId || ""),
    };

    const byId = new Map();

    const rawList = Array.isArray(src.conversations)
      ? src.conversations
      : Array.isArray(src.panes)
        ? src.panes
        : src.conversations && typeof src.conversations === "object"
          ? Object.entries(src.conversations).map(([k, v]) => ({ id: k, ...(v || {}) }))
          : [];

    for (const item of rawList) {
      if (!item || typeof item !== "object") continue;
      const id = String(item.conversationId || item.id || "").trim();
      if (!id) continue;
      const cached = metaCache?.get(id);
      const runState = String(item.runState || cached?.runState || "");
      const isRunning = Boolean(
        item.isRunning || runState.toUpperCase().includes("RUNNING")
      );
      const monitor =
        item.monitor === "secondary" || item.role === "secondary" || item.assignedRole === "secondary"
          ? "secondary"
          : item.monitor === "primary" || item.role === "primary" || item.assignedRole === "primary"
            ? "primary"
            : assignments[id] === "secondary" || secondaryIds.includes(id)
              ? "secondary"
              : "primary";
      const pinnedRole =
        item.pinnedRole === "primary" || item.pinnedRole === "secondary"
          ? item.pinnedRole
          : item.pinned === "primary" || item.pinned === "secondary"
            ? item.pinned
            : pins[id] === "primary" || pins[id] === "secondary"
              ? pins[id]
              : null;
      const isPinned = Boolean(pinnedRole || item.pinned === true);
      const isFocused = Boolean(
        item.isFocused || focusedByRole.primary === id || focusedByRole.secondary === id
      );
      const isActive = Boolean(isRunning || item.active || isFocused);
      const title = String(item.title || cached?.title || "").trim() || shortId(id);

      byId.set(id, {
        id,
        title,
        isRunning,
        isActive,
        isFocused,
        status: isRunning ? "running" : isActive ? "active" : "idle",
        monitor,
        pinned: isPinned,
        pinnedRole,
      });
    }

    const extraIds = uniqueIds([
      ...primaryIds,
      ...secondaryIds,
      ...Object.keys(assignments),
      ...Object.keys(pins),
    ]);
    for (const id of extraIds) {
      if (byId.has(id)) continue;
      const cached = metaCache?.get(id);
      const runState = String(cached?.runState || "");
      const isRunning = runState.toUpperCase().includes("RUNNING");
      const monitor =
        assignments[id] === "secondary" || secondaryIds.includes(id) ? "secondary" : "primary";
      const pinnedRole =
        pins[id] === "primary" || pins[id] === "secondary" ? pins[id] : null;
      const isFocused = focusedByRole.primary === id || focusedByRole.secondary === id;
      const isActive = Boolean(isRunning || isFocused);
      byId.set(id, {
        id,
        title: String(cached?.title || "").trim() || shortId(id),
        isRunning,
        isActive,
        isFocused,
        status: isRunning ? "running" : isActive ? "active" : "idle",
        monitor,
        pinned: Boolean(pinnedRole),
        pinnedRole,
      });
    }

    return Array.from(byId.values());
  }

  function findDisplayForRole(displays, configuredId, fallbackIndex) {
    if (!Array.isArray(displays) || displays.length === 0) return null;
    if (configuredId !== null && configuredId !== undefined && configuredId !== "") {
      const found = displays.find((d) => String(d?.id) === String(configuredId));
      if (found) return found;
    }
    return displays[fallbackIndex] || displays[0] || null;
  }

  function getDoc(explicitDoc) {
    if (explicitDoc) return explicitDoc;
    return typeof document !== "undefined" ? document : null;
  }

  function setDataAttr(el, key, value) {
    if (!el) return;
    const strVal = String(value);
    if (typeof el.setAttribute === "function") {
      el.setAttribute(`data-${key.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`)}`, strVal);
    }
    if (el.dataset && typeof el.dataset === "object") {
      const camel = key.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
      el.dataset[camel] = strVal;
    }
  }

  function createEl(doc, tag, className, text) {
    const el = doc.createElement(tag);
    if (className) el.className = className;
    if (text !== undefined && text !== null) el.textContent = String(text);
    return el;
  }

  function createSvgEl(doc, tag, attrs) {
    const el =
      typeof doc.createElementNS === "function"
        ? doc.createElementNS(SVG_NS, tag)
        : doc.createElement(tag);
    if (attrs && typeof attrs === "object") {
      for (const [k, v] of Object.entries(attrs)) {
        if (typeof el.setAttribute === "function") {
          el.setAttribute(k, String(v));
        }
      }
    }
    return el;
  }

  function setStyleProp(el, prop, value) {
    if (el && el.style && typeof el.style === "object") {
      el.style[prop] = value;
    }
  }

  function createWorkflowDiagramSvg(doc, modeId, splitRatio) {
    const svg = createSvgEl(doc, "svg", {
      viewBox: "0 0 112 42",
      width: "112",
      height: "42",
      "aria-hidden": "true",
      class: "agy-mm-mode-svg",
    });

    const addRect = (x, y, w, h, cls, rx) => {
      svg.appendChild(
        createSvgEl(doc, "rect", {
          x,
          y,
          width: w,
          height: h,
          rx: rx !== undefined ? rx : 3,
          class: cls,
        })
      );
    };

    if (modeId === "active-vs-inactive") {
      addRect(2, 4, 48, 34, "agy-mm-svg-frame", 4);
      addRect(6, 9, 40, 20, "agy-mm-svg-pane-active", 2);
      addRect(6, 32, 40, 3, "agy-mm-svg-bar", 1);
      addRect(62, 4, 48, 34, "agy-mm-svg-frame", 4);
      addRect(66, 9, 19, 10, "agy-mm-svg-pane-idle", 2);
      addRect(87, 9, 19, 10, "agy-mm-svg-pane-idle", 2);
      addRect(66, 21, 19, 8, "agy-mm-svg-pane-idle", 2);
      addRect(87, 21, 19, 8, "agy-mm-svg-pane-idle", 2);
      addRect(66, 32, 40, 3, "agy-mm-svg-bar", 1);
      svg.appendChild(
        createSvgEl(doc, "path", {
          d: "M52 21H60M57 17L60 21L57 25",
          class: "agy-mm-svg-arrow",
          fill: "none",
          "stroke-width": "1.6",
          "stroke-linecap": "round",
          "stroke-linejoin": "round",
        })
      );
    } else if (modeId === "even-split") {
      addRect(2, 4, 48, 34, "agy-mm-svg-frame", 4);
      addRect(6, 9, 19, 20, "agy-mm-svg-pane-active", 2);
      addRect(27, 9, 19, 20, "agy-mm-svg-pane-active", 2);
      addRect(6, 32, 40, 3, "agy-mm-svg-bar", 1);
      addRect(62, 4, 48, 34, "agy-mm-svg-frame", 4);
      addRect(66, 9, 19, 20, "agy-mm-svg-pane-active", 2);
      addRect(87, 9, 19, 20, "agy-mm-svg-pane-active", 2);
      addRect(66, 32, 40, 3, "agy-mm-svg-bar", 1);
      addRect(51, 18, 10, 6, "agy-mm-svg-bridge", 2);
    } else if (modeId === "focused-primary") {
      addRect(2, 4, 48, 34, "agy-mm-svg-frame", 4);
      addRect(6, 9, 40, 20, "agy-mm-svg-pane-active", 2);
      addRect(6, 32, 40, 3, "agy-mm-svg-bar", 1);
      addRect(62, 4, 48, 34, "agy-mm-svg-frame", 4);
      addRect(66, 9, 12, 9, "agy-mm-svg-pane-idle", 2);
      addRect(80, 9, 12, 9, "agy-mm-svg-pane-idle", 2);
      addRect(94, 9, 12, 9, "agy-mm-svg-pane-idle", 2);
      addRect(66, 20, 12, 9, "agy-mm-svg-pane-idle", 2);
      addRect(80, 20, 12, 9, "agy-mm-svg-pane-idle", 2);
      addRect(94, 20, 12, 9, "agy-mm-svg-pane-idle", 2);
      addRect(66, 32, 40, 3, "agy-mm-svg-bar", 1);
    } else {
      const ratio = clampNumber(splitRatio, 25, 75, 50);
      const totalW = 96;
      const w1 = Math.round((totalW * ratio) / 100);
      const w2 = totalW - w1;
      addRect(2, 4, w1, 34, "agy-mm-svg-frame", 4);
      addRect(6, 9, Math.max(8, w1 - 8), 20, "agy-mm-svg-pane-active", 2);
      addRect(6, 32, Math.max(8, w1 - 8), 3, "agy-mm-svg-bar", 1);
      const x2 = 2 + w1 + 12;
      addRect(x2, 4, w2, 34, "agy-mm-svg-frame", 4);
      addRect(x2 + 4, 9, Math.max(8, w2 - 8), 20, "agy-mm-svg-pane-idle", 2);
      addRect(x2 + 4, 32, Math.max(8, w2 - 8), 3, "agy-mm-svg-bar", 1);
      addRect(2 + w1 + 1, 18, 10, 6, "agy-mm-svg-bridge", 2);
    }

    return svg;
  }

  function createBridgeIconSvg(doc) {
    const svg = createSvgEl(doc, "svg", {
      viewBox: "0 0 24 24",
      width: "18",
      height: "18",
      "aria-hidden": "true",
      class: "agy-mm-bridge-svg",
    });
    svg.appendChild(
      createSvgEl(doc, "path", {
        d: "M8 12H16M5 9L2 12L5 15M19 9L22 12L19 15",
        fill: "none",
        stroke: "currentColor",
        "stroke-width": "2",
        "stroke-linecap": "round",
        "stroke-linejoin": "round",
      })
    );
    return svg;
  }

  function buildController() {
    let currentState = {
      config: { ...DEFAULT_CONFIG },
      windowRole: "primary",
      displays: [],
      conversations: [],
      assignments: {},
      pins: {},
      windowPanes: {},
    };
    let stateOverride = null;
    let callbacks = {};
    let mountedContainer = null;
    let initialized = false;
    let reconciling = false;
    let reconcileTimer = null;
    let focusDebounceTimer = null;
    let panesReportTimer = null;
    let pollTimer = null;
    let pollInFlight = false;
    let pollAbortController = null;
    let pollFailureCount = 0;
    let lastSseRunStateAt = 0;
    let lastAppliedEpoch = null;
    let lastIncomingEpoch = null;
    let lastIncomingStateKey = "";
    let lastReportedPanesKey = "";
    let lastFocusReportedId = "";
    let lastFocusReportedAt = 0;
    let knownWindowRole = null;
    let lastRunStates = new Map();
    const convMetaCache = new Map();
    const unsubs = [];
    const listenerRemovers = [];
    let rawPushState = null;
    let rawReplaceState = null;

    let boundBridge = null;
    const bridgeUnsubs = [];

    function getBridge() {
      if (typeof window === "undefined") return null;
      return window.agyMultiMonitorBridge || window.__agyMmHotBridge || null;
    }

    function clearBridgeSubs() {
      while (bridgeUnsubs.length > 0) {
        const unsub = bridgeUnsubs.pop();
        try {
          unsub();
        } catch {}
      }
      boundBridge = null;
    }

    function bindBridgeIfNeeded() {
      const bridge = getBridge();
      if (!bridge || bridge === boundBridge) return false;
      clearBridgeSubs();
      boundBridge = bridge;
      lastIncomingEpoch = null;
      lastReportedPanesKey = "";
      if (typeof bridge.onStateChange === "function") {
        const unsub = bridge.onStateChange((next) => {
          if (!initialized || boundBridge !== bridge) return;
          applyIncomingState(next);
        });
        if (typeof unsub === "function") bridgeUnsubs.push(unsub);
      }
      if (typeof bridge.onApplyPanes === "function") {
        const unsub = bridge.onApplyPanes((payload) => {
          if (!initialized || boundBridge !== bridge) return;
          applyPanesLocally(payload);
        });
        if (typeof unsub === "function") bridgeUnsubs.push(unsub);
      }
      if (typeof bridge.getState === "function") {
        void Promise.resolve(bridge.getState())
          .then((next) => {
            if (!initialized || boundBridge !== bridge) return;
            applyIncomingState(next);
          })
          .catch(() => {});
      }
      return true;
    }

    function removeStaleRoleBadge() {
      const doc = getDoc();
      const badge = doc && typeof doc.getElementById === "function" ? doc.getElementById("agy-mm-role-badge") : null;
      if (badge && badge.parentNode) {
        try { badge.parentNode.removeChild(badge); } catch {}
      }
    }

    function readHintedWindowRole() {
      if (typeof window !== "undefined") {
        const hint = window.__agyWindowRole;
        if (hint === "primary" || hint === "secondary") return hint;
        const mmHintRole = window.__agyMmHint?.role;
        if (mmHintRole === "primary" || mmHintRole === "secondary") return mmHintRole;
      }
      const doc = getDoc();
      const title = doc && typeof doc.title === "string" ? doc.title : "";
      if (title && /\(Secondary\)|\(Monitor 2\)/i.test(title)) {
        return "secondary";
      }
      return null;
    }

    function getEffectiveState(explicitOverride) {
      const source =
        explicitOverride !== undefined
          ? explicitOverride
          : stateOverride !== null
            ? stateOverride
            : currentState;
      const src = source && typeof source === "object" ? source : {};
      let resolvedRole = "primary";
      if (explicitOverride !== undefined) {
        resolvedRole = src.windowRole === "secondary" ? "secondary" : "primary";
      } else if (src.windowRole === "primary" || src.windowRole === "secondary") {
        resolvedRole = src.windowRole;
      } else if (knownWindowRole === "primary" || knownWindowRole === "secondary") {
        resolvedRole = knownWindowRole;
      } else {
        const hinted = readHintedWindowRole();
        if (hinted) resolvedRole = hinted;
      }
      return {
        ...src,
        config: normalizeConfig(src.config),
        windowRole: resolvedRole,
        displays: Array.isArray(src.displays) ? src.displays : [],
      };
    }

    function getState() {
      return getEffectiveState();
    }

    function syncHtmlDataAttributes(state) {
      const doc = getDoc();
      if (!doc || !doc.documentElement) return;
      const root = doc.documentElement;
      const cfg = normalizeConfig(state.config);
      const role = state.windowRole === "secondary" ? "secondary" : "primary";
      const hideSidebar = Boolean(cfg.enabled && role === "secondary" && cfg.hideSecondarySidebar);
      if (root.dataset && typeof root.dataset === "object") {
        root.dataset.agyMultimonitorActive = cfg.enabled ? "1" : "0";
        root.dataset.agyMultimonitorRole = role;
        root.dataset.agyHideSecondarySidebar = hideSidebar ? "1" : "0";
      } else if (typeof root.setAttribute === "function") {
        root.setAttribute("data-agy-multimonitor-active", cfg.enabled ? "1" : "0");
        root.setAttribute("data-agy-multimonitor-role", role);
        root.setAttribute("data-agy-hide-secondary-sidebar", hideSidebar ? "1" : "0");
      }
      removeStaleRoleBadge();
    }

    function notifyRender() {
      if (typeof callbacks.onRender === "function") {
        callbacks.onRender(getEffectiveState());
      }
      if (mountedContainer) {
        renderInto(mountedContainer);
      }
    }

    function isDocumentVisible(doc) {
      if (!doc) return false;
      if (doc.hidden === true) return false;
      return doc.visibilityState === "visible";
    }

    function markSseRunState(ts) {
      const value = typeof ts === "number" && Number.isFinite(ts) && ts > 0 ? ts : Date.now();
      if (value > lastSseRunStateAt) lastSseRunStateAt = value;
    }

    function hasFreshSseRunState() {
      return lastSseRunStateAt > 0 && Date.now() - lastSseRunStateAt < LIST_POLL_INTERVAL_MS;
    }

    function getPollDelayMs() {
      if (pollFailureCount <= 0) return LIST_POLL_INTERVAL_MS;
      return Math.min(
        LIST_POLL_MAX_BACKOFF_MS,
        LIST_POLL_INTERVAL_MS * Math.pow(2, pollFailureCount)
      );
    }

    function clearPollTimer() {
      if (pollTimer) {
        clearTimeout(pollTimer);
        pollTimer = null;
      }
    }

    function scheduleNextPoll(delayMs) {
      clearPollTimer();
      const state = getEffectiveState();
      if (
        !initialized ||
        !state.config.enabled ||
        state.windowRole !== "primary" ||
        !isDocumentVisible(getDoc())
      ) {
        return;
      }
      pollTimer = setTimeout(() => {
        pollTimer = null;
        void pollRunStatesOnce().finally(() => {
          scheduleNextPoll(getPollDelayMs());
        });
      }, delayMs);
    }

    function syncPollTimer() {
      const state = getEffectiveState();
      const shouldPoll =
        initialized &&
        state.config.enabled &&
        state.windowRole === "primary" &&
        isDocumentVisible(getDoc());
      if (!shouldPoll) {
        clearPollTimer();
        return;
      }
      if (!pollTimer) {
        scheduleNextPoll(getPollDelayMs());
      }
    }

    function applyConfigPatch(patch) {
      const prev = getEffectiveState();
      const nextCfg = normalizeConfig({ ...prev.config, ...patch });
      if (stateOverride !== null) {
        stateOverride = { ...prev, config: nextCfg };
      } else {
        currentState = { ...prev, config: nextCfg };
      }
      syncHtmlDataAttributes(getEffectiveState());
      syncPollTimer();

      const bridge = getBridge();
      if (bridge) {
        const fn = bridge.updateConfig || bridge.saveConfig;
        if (typeof fn === "function") {
          void Promise.resolve(fn.call(bridge, patch)).catch(() => {});
        }
      }
      if (typeof callbacks.onChange === "function") {
        callbacks.onChange(patch, getEffectiveState());
      }
      notifyRender();
    }

    function invokeAction(actionName, ...args) {
      const bridge = getBridge();
      if (bridge) {
        let fn = null;
        if (actionName === "resnap") {
          fn = bridge.resnap || bridge.resnapWindows;
        } else if (actionName === "swap") {
          fn = bridge.swapMonitors;
        } else if (actionName === "pin") {
          fn = bridge.pinConversation || bridge.setPanePin;
        }
        if (typeof fn === "function") {
          void Promise.resolve(fn.apply(bridge, args)).catch(() => {});
        }
      }
      if (actionName === "swap") {
        const prev = getEffectiveState();
        const nextActive = prev.config.activeMonitor === "primary" ? "secondary" : "primary";
        const nextCfg = {
          ...prev.config,
          activeMonitor: nextActive,
          primaryDisplayId: prev.config.secondaryDisplayId,
          secondaryDisplayId: prev.config.primaryDisplayId,
        };
        if (stateOverride !== null) {
          stateOverride = { ...prev, config: nextCfg };
        } else {
          currentState = { ...prev, config: nextCfg };
        }
        notifyRender();
      } else if (actionName === "pin") {
        const [convId, role] = args;
        const prev = getEffectiveState();
        const nextPins = { ...(prev.pins && typeof prev.pins === "object" ? prev.pins : {}) };
        const nextAssignments = {
          ...(prev.assignments && typeof prev.assignments === "object" ? prev.assignments : {}),
        };
        if (role === "primary" || role === "secondary") {
          nextPins[convId] = role;
          nextAssignments[convId] = role;
        } else {
          delete nextPins[convId];
        }
        const nextState = { ...prev, pins: nextPins, assignments: nextAssignments };
        if (stateOverride !== null) {
          stateOverride = nextState;
        } else {
          currentState = nextState;
        }
        notifyRender();
      }
      if (typeof callbacks.onAction === "function") {
        callbacks.onAction(actionName, args, getEffectiveState());
      }
    }

    function setStateOverride(nextState) {
      stateOverride = nextState === undefined || nextState === null ? null : nextState;
      syncHtmlDataAttributes(getEffectiveState());
      notifyRender();
    }

    function setCallbacks(nextCallbacks) {
      callbacks = nextCallbacks && typeof nextCallbacks === "object" ? { ...nextCallbacks } : {};
    }

    function buildToggleControl(doc, opts) {
      const wrap = createEl(doc, "label", "agy-mm-switch");
      const input = createEl(doc, "input", "agy-mm-switch-input");
      input.type = "checkbox";
      input.checked = Boolean(opts.checked);
      if (opts.ariaLabel && typeof input.setAttribute === "function") {
        input.setAttribute("aria-label", opts.ariaLabel);
      }
      input.addEventListener("change", () => {
        opts.onChange(Boolean(input.checked));
      });
      const track = createEl(doc, "span", "agy-mm-switch-track");
      const thumb = createEl(doc, "span", "agy-mm-switch-thumb");
      track.appendChild(thumb);
      wrap.appendChild(input);
      wrap.appendChild(track);
      return wrap;
    }

    function buildToggleRow(doc, label, description, checked, onChange) {
      const row = createEl(doc, "div", "agy-mm-row");
      const info = createEl(doc, "div", "agy-mm-row-info");
      info.appendChild(createEl(doc, "div", "agy-mm-row-label", label));
      if (description) {
        info.appendChild(createEl(doc, "div", "agy-mm-row-desc", description));
      }
      row.appendChild(info);
      row.appendChild(buildToggleControl(doc, { checked, ariaLabel: label, onChange }));
      return row;
    }

    function buildSliderRow(doc, opts) {
      const row = createEl(doc, "div", "agy-mm-row agy-mm-row-slider");
      const info = createEl(doc, "div", "agy-mm-row-info");
      const head = createEl(doc, "div", "agy-mm-slider-head");
      head.appendChild(createEl(doc, "div", "agy-mm-row-label", opts.label));
      const readout = createEl(doc, "span", "agy-mm-readout-pill", opts.format(opts.value));
      head.appendChild(readout);
      info.appendChild(head);
      if (opts.description) {
        info.appendChild(createEl(doc, "div", "agy-mm-row-desc", opts.description));
      }

      const input = createEl(doc, "input", "agy-mm-slider");
      input.type = "range";
      input.min = String(opts.min);
      input.max = String(opts.max);
      input.step = String(opts.step || 1);
      input.value = String(opts.value);
      if (typeof input.setAttribute === "function") {
        input.setAttribute("aria-label", opts.label);
      }
      input.addEventListener("input", () => {
        const val = Number(input.value);
        readout.textContent = opts.format(val);
      });
      input.addEventListener("change", () => {
        const val = Number(input.value);
        readout.textContent = opts.format(val);
        opts.onChange(val);
      });

      info.appendChild(input);
      row.appendChild(info);
      return row;
    }

    function buildSelectRow(doc, label, options, selectedValue, onChange) {
      const row = createEl(doc, "div", "agy-mm-row");
      const info = createEl(doc, "div", "agy-mm-row-info");
      info.appendChild(createEl(doc, "div", "agy-mm-row-label", label));

      const select = createEl(doc, "select", "agy-mm-select");
      if (typeof select.setAttribute === "function") {
        select.setAttribute("aria-label", label);
      }
      for (const opt of options) {
        const optEl = createEl(doc, "option", "", opt.label);
        optEl.value = opt.value;
        if (String(opt.value) === String(selectedValue ?? "")) {
          optEl.selected = true;
        }
        select.appendChild(optEl);
      }
      select.addEventListener("change", () => {
        onChange(select.value === "" ? null : select.value);
      });

      row.appendChild(info);
      row.appendChild(select);
      return row;
    }

    function buildScreenFrame(doc, role, opts) {
      const { display, displayIndex, roleBadge, isActiveSide, panes, taskbarAware, aspectHint, flexWeight, enabled } =
        opts;
      const frame = createEl(doc, "div", "agy-mm-screen");
      setDataAttr(frame, "role", role);
      setDataAttr(frame, "active-side", isActiveSide ? "1" : "0");
      setDataAttr(frame, "enabled", enabled ? "1" : "0");
      setStyleProp(frame, "flexGrow", String(flexWeight));
      if (aspectHint) {
        setStyleProp(frame, "aspectRatio", aspectHint);
      }

      const head = createEl(doc, "div", "agy-mm-screen-head");
      const titleGroup = createEl(doc, "div", "agy-mm-screen-title-group");
      titleGroup.appendChild(
        createEl(doc, "span", "agy-mm-screen-name", role === "primary" ? "Monitor 1" : "Monitor 2")
      );
      titleGroup.appendChild(
        createEl(
          doc,
          "span",
          "agy-mm-screen-res",
          display ? formatDisplayLabel(display, displayIndex) : `Display ${displayIndex + 1}`
        )
      );
      head.appendChild(titleGroup);

      const badge = createEl(doc, "span", "agy-mm-role-badge", roleBadge);
      setDataAttr(badge, "active-side", isActiveSide ? "1" : "0");
      head.appendChild(badge);
      head.addEventListener("click", () => {
        const state = getEffectiveState();
        if (
          state.config.workflowMode === "active-vs-inactive" ||
          state.config.workflowMode === "focused-primary"
        ) {
          applyConfigPatch({ activeMonitor: role });
        }
      });

      const workarea = createEl(doc, "div", "agy-mm-screen-workarea");
      if (panes.length === 0) {
        workarea.appendChild(createEl(doc, "div", "agy-mm-mini-empty", "No panes assigned"));
      } else {
        for (const pane of panes) {
          const chip = createEl(doc, "button", "agy-mm-mini-pane");
          chip.type = "button";
          setDataAttr(chip, "running", pane.isRunning ? "1" : "0");
          setDataAttr(chip, "focused", pane.isFocused ? "1" : "0");
          setDataAttr(chip, "pinned", pane.pinned ? "1" : "0");
          if (typeof chip.setAttribute === "function") {
            chip.setAttribute(
              "title",
              `Move ${pane.title} to ${role === "primary" ? "Monitor 2" : "Monitor 1"}`
            );
          }
          const dot = createEl(doc, "span", "agy-mm-mini-dot");
          setDataAttr(dot, "running", pane.isRunning ? "1" : "0");
          chip.appendChild(dot);
          chip.appendChild(createEl(doc, "span", "agy-mm-mini-label", pane.title));
          chip.addEventListener("click", (ev) => {
            if (ev && typeof ev.stopPropagation === "function") ev.stopPropagation();
            const targetRole = role === "primary" ? "secondary" : "primary";
            invokeAction("pin", pane.id, targetRole);
          });
          workarea.appendChild(chip);
        }
      }

      frame.appendChild(head);
      frame.appendChild(workarea);

      if (taskbarAware) {
        const taskbar = createEl(doc, "div", "agy-mm-taskbar");
        taskbar.appendChild(createEl(doc, "span", "agy-mm-taskbar-pill"));
        taskbar.appendChild(createEl(doc, "span", "agy-mm-taskbar-label", "Taskbar"));
        frame.appendChild(taskbar);
      }

      return frame;
    }

    function buildMultiMonitorSettingsView(explicitOverride) {
      const doc = getDoc();
      if (!doc) return null;

      const state = getEffectiveState(explicitOverride);
      const cfg = state.config;
      const displays = state.displays;
      const summary = computeMonitorSummary(state);
      const panes = collectStatePanes(state, convMetaCache);
      const activeModeObj = WORKFLOW_MODES.find((m) => m.id === cfg.workflowMode) || WORKFLOW_MODES[0];

      const root = createEl(doc, "div", "agy-mm-view");
      root.id = VIEW_ID;

      // 1. Header + Master Switch Card
      const hero = createEl(doc, "section", "agy-mm-hero");
      const heroLeft = createEl(doc, "div", "agy-mm-hero-info");
      const titleLine = createEl(doc, "div", "agy-mm-hero-title-line");
      titleLine.appendChild(createEl(doc, "h2", "agy-mm-hero-title", "Multi-Monitor Bridge"));
      const pill = createEl(doc, "span", "agy-mm-status-pill", summary.statusText);
      setDataAttr(pill, "active", cfg.enabled ? "1" : "0");
      titleLine.appendChild(pill);
      heroLeft.appendChild(titleLine);

      const displayCountLabel =
        displays.length === 1 ? "1 display detected" : `${displays.length} displays detected`;
      heroLeft.appendChild(
        createEl(doc, "p", "agy-mm-hero-subtitle", `${activeModeObj.title} \u00b7 ${displayCountLabel}`)
      );

      const heroActions = createEl(doc, "div", "agy-mm-hero-actions");
      const resnapBtn = createEl(doc, "button", "agy-mm-btn", "Re-snap Windows");
      resnapBtn.type = "button";
      resnapBtn.addEventListener("click", () => invokeAction("resnap"));
      const swapBtn = createEl(doc, "button", "agy-mm-btn", "Swap Monitors");
      swapBtn.type = "button";
      swapBtn.addEventListener("click", () => invokeAction("swap"));
      heroActions.appendChild(resnapBtn);
      heroActions.appendChild(swapBtn);
      heroActions.appendChild(
        buildToggleControl(doc, {
          checked: cfg.enabled,
          ariaLabel: "Enable Multi-Monitor Bridge",
          onChange: (checked) => applyConfigPatch({ enabled: checked }),
        })
      );
      hero.appendChild(heroLeft);
      hero.appendChild(heroActions);
      root.appendChild(hero);

      // 2. Interactive Dual-Monitor Preview Diagram
      const preview = createEl(doc, "section", "agy-mm-preview");
      const d1 = findDisplayForRole(displays, cfg.primaryDisplayId, 0);
      const d2 = findDisplayForRole(displays, cfg.secondaryDisplayId, displays.length > 1 ? 1 : 0);
      const dims1 = extractDisplayDims(d1);
      const dims2 = extractDisplayDims(d2);
      const aspect1 = dims1 ? `${dims1.width} / ${dims1.height}` : "16 / 9";
      const aspect2 = dims2 ? `${dims2.width} / ${dims2.height}` : "16 / 9";
      const ratio = cfg.workflowMode === "custom-ratio" ? cfg.splitRatio : 50;
      const primaryPanes = panes.filter((p) => p.monitor === "primary");
      const secondaryPanes = panes.filter((p) => p.monitor === "secondary");

      preview.appendChild(
        buildScreenFrame(doc, "primary", {
          display: d1,
          displayIndex: 0,
          roleBadge: summary.primaryRoleBadge,
          isActiveSide: summary.activeRole === "primary",
          panes: primaryPanes,
          taskbarAware: cfg.taskbarAware,
          aspectHint: aspect1,
          flexWeight: ratio,
          enabled: cfg.enabled,
        })
      );

      const link = createEl(doc, "div", "agy-mm-bridge-link");
      setDataAttr(link, "active", summary.isBridged ? "1" : "0");
      link.appendChild(createBridgeIconSvg(doc));
      preview.appendChild(link);

      preview.appendChild(
        buildScreenFrame(doc, "secondary", {
          display: d2,
          displayIndex: 1,
          roleBadge: summary.secondaryRoleBadge,
          isActiveSide: summary.activeRole === "secondary",
          panes: secondaryPanes,
          taskbarAware: cfg.taskbarAware,
          aspectHint: aspect2,
          flexWeight: 100 - ratio,
          enabled: cfg.enabled,
        })
      );
      root.appendChild(preview);

      // 3. Workflow Mode Selector (2x2 grid)
      const modeGrid = createEl(doc, "section", "agy-mm-mode-grid");
      for (const mode of WORKFLOW_MODES) {
        const card = createEl(doc, "button", "agy-mm-mode-card");
        card.type = "button";
        const selected = cfg.workflowMode === mode.id;
        setDataAttr(card, "mode", mode.id);
        setDataAttr(card, "selected", selected ? "1" : "0");
        const diagram = createEl(doc, "div", "agy-mm-mode-diagram");
        diagram.appendChild(createWorkflowDiagramSvg(doc, mode.id, cfg.splitRatio));
        card.appendChild(diagram);
        card.appendChild(createEl(doc, "div", "agy-mm-mode-title", mode.title));
        card.appendChild(createEl(doc, "div", "agy-mm-mode-desc", mode.description));
        card.addEventListener("click", () => {
          applyConfigPatch({ workflowMode: mode.id });
        });
        modeGrid.appendChild(card);
      }
      root.appendChild(modeGrid);

      // 4. Active / Inactive & Rearrangement Card
      const arrangeCard = createEl(doc, "section", "agy-mm-card");
      arrangeCard.appendChild(createEl(doc, "h3", "agy-mm-card-title", "Active / Inactive & Rearrangement"));

      const segRow = createEl(doc, "div", "agy-mm-row");
      const segInfo = createEl(doc, "div", "agy-mm-row-info");
      segInfo.appendChild(createEl(doc, "div", "agy-mm-row-label", "Active Monitor"));
      const segmented = createEl(doc, "div", "agy-mm-segmented");
      for (const side of [
        { id: "primary", label: "Monitor 1" },
        { id: "secondary", label: "Monitor 2" },
      ]) {
        const btn = createEl(doc, "button", "agy-mm-seg-btn", side.label);
        btn.type = "button";
        setDataAttr(btn, "monitor", side.id);
        setDataAttr(btn, "selected", cfg.activeMonitor === side.id ? "1" : "0");
        btn.addEventListener("click", () => applyConfigPatch({ activeMonitor: side.id }));
        segmented.appendChild(btn);
      }
      segRow.appendChild(segInfo);
      segRow.appendChild(segmented);
      arrangeCard.appendChild(segRow);

      arrangeCard.appendChild(
        buildToggleRow(
          doc,
          "Rearrange on chat",
          "Sending a message immediately moves that chat to the Active monitor.",
          cfg.promoteOnChat,
          (v) => applyConfigPatch({ promoteOnChat: v })
        )
      );
      arrangeCard.appendChild(
        buildToggleRow(
          doc,
          "Auto-move to Inactive when idle",
          "Moves finished chats to the Inactive monitor after the grace delay.",
          cfg.demoteOnIdle,
          (v) => applyConfigPatch({ demoteOnIdle: v })
        )
      );
      arrangeCard.appendChild(
        buildSliderRow(doc, {
          label: "Idle grace delay",
          min: 0,
          max: 300,
          step: 5,
          value: cfg.idleGraceSeconds,
          format: (v) => `${Math.round(v)}s`,
          onChange: (v) => applyConfigPatch({ idleGraceSeconds: Math.round(v) }),
        })
      );
      arrangeCard.appendChild(
        buildToggleRow(
          doc,
          "Promote on pane click/focus",
          "Focusing an idle pane moves it to the Active monitor.",
          cfg.promoteOnFocus,
          (v) => applyConfigPatch({ promoteOnFocus: v })
        )
      );
      if (cfg.workflowMode === "custom-ratio") {
        arrangeCard.appendChild(
          buildSliderRow(doc, {
            label: "Split ratio",
            min: 25,
            max: 75,
            step: 5,
            value: cfg.splitRatio,
            format: (v) => `${Math.round(v)}% / ${100 - Math.round(v)}%`,
            onChange: (v) => applyConfigPatch({ splitRatio: Math.round(v) }),
          })
        );
      }
      root.appendChild(arrangeCard);

      // 5. Displays & Multitasking Card
      const displayCard = createEl(doc, "section", "agy-mm-card");
      displayCard.appendChild(createEl(doc, "h3", "agy-mm-card-title", "Displays & Multitasking"));

      const displayOptions =
        displays.length > 0
          ? displays.map((d, i) => ({
              value: String(d?.id ?? i),
              label: formatDisplayLabel(d, i),
            }))
          : [{ value: "", label: "No displays reported" }];

      displayCard.appendChild(
        buildSelectRow(
          doc,
          "Primary Display",
          displayOptions,
          cfg.primaryDisplayId !== null ? cfg.primaryDisplayId : displayOptions[0]?.value,
          (v) => applyConfigPatch({ primaryDisplayId: v })
        )
      );
      displayCard.appendChild(
        buildSelectRow(
          doc,
          "Secondary Display",
          displayOptions,
          cfg.secondaryDisplayId !== null
            ? cfg.secondaryDisplayId
            : (displayOptions[1] || displayOptions[0])?.value,
          (v) => applyConfigPatch({ secondaryDisplayId: v })
        )
      );
      displayCard.appendChild(
        buildToggleRow(
          doc,
          "Taskbar-aware bounds (workArea)",
          "Respects OS taskbar and dock insets when positioning windows.",
          cfg.taskbarAware,
          (v) => applyConfigPatch({ taskbarAware: v })
        )
      );
      displayCard.appendChild(
        buildToggleRow(
          doc,
          "Hide sidebar on Monitor 2",
          "Gives the secondary window maximum width for chat panes.",
          cfg.hideSecondarySidebar,
          (v) => applyConfigPatch({ hideSecondarySidebar: v })
        )
      );
      displayCard.appendChild(
        buildSliderRow(doc, {
          label: "Window edge margin",
          min: 0,
          max: 24,
          step: 1,
          value: cfg.edgeMarginPx,
          format: (v) => `${Math.round(v)}px`,
          onChange: (v) => applyConfigPatch({ edgeMarginPx: Math.round(v) }),
        })
      );
      displayCard.appendChild(
        buildToggleRow(
          doc,
          "Allow single-monitor 50/50 split",
          "Lets both windows share one screen side by side when only one monitor is attached.",
          cfg.allowSingleMonitorSplit,
          (v) => applyConfigPatch({ allowSingleMonitorSplit: v })
        )
      );
      displayCard.appendChild(
        buildToggleRow(
          doc,
          "Merge panes back when closing Monitor 2",
          "Restores secondary panes into Monitor 1 when the second window closes.",
          cfg.mergeOnSecondaryClose,
          (v) => applyConfigPatch({ mergeOnSecondaryClose: v })
        )
      );
      displayCard.appendChild(
        buildToggleRow(
          doc,
          "Auto-enable on startup",
          "Reopens the bridged dual-window layout when Antigravity starts.",
          cfg.autoEnableOnStartup,
          (v) => applyConfigPatch({ autoEnableOnStartup: v })
        )
      );
      root.appendChild(displayCard);

      // 6. Live Bridged Panes Card
      const panesCard = createEl(doc, "section", "agy-mm-card agy-mm-panes-card");
      panesCard.appendChild(createEl(doc, "h3", "agy-mm-card-title", "Live Bridged Panes"));
      const panesList = createEl(doc, "div", "agy-mm-panes-list");

      if (panes.length === 0) {
        panesList.appendChild(
          createEl(doc, "div", "agy-mm-empty", "No open conversations yet. Open a chat pane to assign it here.")
        );
      } else {
        for (const pane of panes) {
          const row = createEl(doc, "div", "agy-mm-pane-row");
          setDataAttr(row, "pane-id", pane.id);
          const meta = createEl(doc, "div", "agy-mm-pane-meta");
          meta.appendChild(createEl(doc, "span", "agy-mm-pane-title", pane.title));

          const statusLabel =
            pane.status === "running" ? "Running" : pane.status === "active" ? "Active" : "Idle";
          const statusEl = createEl(doc, "span", "agy-mm-pane-status", statusLabel);
          setDataAttr(statusEl, "status", pane.status);
          meta.appendChild(statusEl);

          const monPill = createEl(
            doc,
            "span",
            "agy-mm-pane-monitor",
            pane.monitor === "secondary" ? "M2" : "M1"
          );
          setDataAttr(monPill, "monitor", pane.monitor);
          meta.appendChild(monPill);

          if (pane.pinned) {
            meta.appendChild(createEl(doc, "span", "agy-mm-pane-pin-badge", "Pinned"));
          }

          const actions = createEl(doc, "div", "agy-mm-pane-actions");
          for (const act of [
            { label: "M1", role: "primary", selected: pane.pinnedRole === "primary" },
            { label: "M2", role: "secondary", selected: pane.pinnedRole === "secondary" },
            { label: "Auto", role: null, selected: !pane.pinned },
          ]) {
            const btn = createEl(doc, "button", "agy-mm-chip-btn", act.label);
            btn.type = "button";
            setDataAttr(btn, "selected", act.selected ? "1" : "0");
            btn.addEventListener("click", () => invokeAction("pin", pane.id, act.role));
            actions.appendChild(btn);
          }

          row.appendChild(meta);
          row.appendChild(actions);
          panesList.appendChild(row);
        }
      }

      panesCard.appendChild(panesList);
      root.appendChild(panesCard);

      return root;
    }

    function renderInto(container, explicitOverride) {
      if (!container) return null;
      mountedContainer = container;
      const view = buildMultiMonitorSettingsView(explicitOverride);
      while (container.firstChild) {
        if (typeof container.removeChild === "function") {
          container.removeChild(container.firstChild);
        } else {
          break;
        }
      }
      if ("textContent" in container && !container.firstChild) {
        container.textContent = "";
      }
      if (view && typeof container.appendChild === "function") {
        container.appendChild(view);
      }
      if (container.id === VIEW_ID && container.parentElement && typeof container.parentElement.setAttribute === "function") {
        container.parentElement.setAttribute("data-agy-settings-host", "view");
      }
      return view;
    }

    function applyPanesLocally(payload) {
      if (typeof window === "undefined" || !payload || typeof payload !== "object") return false;
      const effectiveCfg = getEffectiveState().config;
      const forceReasons = new Set(["enable", "secondary-loaded", "manual"]);
      const allowStaleDisabled =
        payload.merged !== true &&
        (payload.role === "primary" || payload.role === "secondary") &&
        forceReasons.has(payload.reason);
      if (!effectiveCfg.enabled && payload.merged !== true && !allowStaleDisabled) {
        return false;
      }
      if (allowStaleDisabled && currentState && currentState.config && !currentState.config.enabled) {
        currentState = { ...currentState, enabled: true, config: { ...currentState.config, enabled: true } };
      }
      if (payload.merged === true) {
        knownWindowRole = "primary";
        currentState = { ...currentState, windowRole: "primary" };
        syncHtmlDataAttributes(getEffectiveState());
        notifyRender();
      } else if (payload.role === "primary" || payload.role === "secondary") {
        const roleChanged = knownWindowRole !== payload.role || currentState?.windowRole !== payload.role;
        knownWindowRole = payload.role;
        currentState = { ...currentState, windowRole: payload.role };
        if (roleChanged) {
          syncHtmlDataAttributes(getEffectiveState());
          notifyRender();
        }
      }
      const { ids, focusedId, epoch } = payload;
      if (typeof epoch === "number") {
        if (lastAppliedEpoch !== null && epoch < lastAppliedEpoch) return false;
        lastAppliedEpoch = epoch;
      }

      const targetPath = buildTargetPath(ids, focusedId);
      const currentParsed = parseConversationsFromPath(
        window.location.pathname,
        window.location.search
      );
      const explicitReasons = new Set(["manual", "swap", "move", "pin", "enable"]);
      const isExplicitAction = Boolean(payload.merged || explicitReasons.has(payload.reason));
      const isComposerFocused = (() => {
        try {
          const active = document?.activeElement;
          if (!active || active.closest?.('[role="dialog"]')) return false;
          const tag = String(active.tagName || "").toUpperCase();
          return (
            tag === "TEXTAREA" ||
            tag === "INPUT" ||
            active.isContentEditable === true ||
            active.getAttribute?.("contenteditable") === "true"
          );
        } catch {
          return false;
        }
      })();
      if (
        !isExplicitAction &&
        currentParsed.ids.length === 0 &&
        payload.role !== "secondary"
      ) {
        return false;
      }
      if (
        !payload.merged &&
        payload.reason !== "manual" &&
        currentParsed.ids.length === 0 &&
        isComposerFocused &&
        payload.role !== "secondary"
      ) {
        return false;
      }
      const sendHydrateAck = () => {
        const bridge = getBridge();
        if (!bridge || typeof bridge.ackPaneHydrate !== "function") return;
        if (!Number.isFinite(Number(epoch)) || Number(epoch) <= 0) return;
        void Promise.resolve(
          bridge.ackPaneHydrate({
            role: payload.role,
            epoch: Number(epoch),
            ids: Array.isArray(ids) ? ids : targetParsed.ids,
          })
        ).catch(() => {});
      };

      const targetParsed = parseConversationsFromPath(targetPath, "");
      const sameIds =
        currentParsed.ids.length === targetParsed.ids.length &&
        currentParsed.ids.every((id, idx) => id === targetParsed.ids[idx]);
      const currentEffectiveFocused = currentParsed.focusedId || currentParsed.ids[0] || "";
      const targetEffectiveFocused = targetParsed.focusedId || targetParsed.ids[0] || "";
      if (sameIds && currentEffectiveFocused === targetEffectiveFocused) {
        sendHydrateAck();
        return false;
      }

      reconciling = true;
      if (reconcileTimer) clearTimeout(reconcileTimer);
      reconcileTimer = setTimeout(() => {
        reconciling = false;
        reconcileTimer = null;
      }, RECONCILE_GUARD_MS);

      window.__agyBackgrounds?.pauseFor?.(250);
      if (targetParsed.ids.length > 0) {
        window.__agyTabStrip?.applyActiveTabOptimistic?.(targetParsed.ids);
      }

      const replaceFn = rawReplaceState || (window.history && window.history.replaceState);
      if (typeof replaceFn === "function") {
        replaceFn.call(window.history, null, "", targetPath);
      }
      if (typeof PopStateEvent === "function" && typeof window.dispatchEvent === "function") {
        window.dispatchEvent(new PopStateEvent("popstate"));
      }
      window.__agyDomBus?.emitRouteChange?.({ pathname: targetPath, source: "multiMonitorUi:applyPanes" });

      const expectedPathname = targetPath.split("?")[0];
      if (window.location.pathname !== expectedPathname && typeof window.location.assign === "function") {
        window.location.assign(targetPath);
      }
      sendHydrateAck();
      return true;
    }

    function scheduleReportWindowPanes() {
      if (typeof window === "undefined" || reconciling) return;
      if (panesReportTimer) clearTimeout(panesReportTimer);
      panesReportTimer = setTimeout(() => {
        panesReportTimer = null;
        if (reconciling) return;
        const bridge = getBridge();
        if (!bridge || typeof bridge.reportWindowPanes !== "function") return;
        const state = getEffectiveState();
        const parsed = parseConversationsFromPath(window.location.pathname, window.location.search);
        const pinnedIds =
          typeof window.__agyTabStrip?.getPinnedIds === "function"
            ? window.__agyTabStrip.getPinnedIds()
            : [];
        const focusedId = parsed.focusedId || parsed.ids[0] || "";
        const url = `${window.location.pathname}${window.location.search}`;
        const panesKey = `${state.windowRole}|${url}|${focusedId}|${parsed.ids.join(",")}|${Array.isArray(pinnedIds) ? pinnedIds.join(",") : ""}`;
        if (panesKey === lastReportedPanesKey) return;
        lastReportedPanesKey = panesKey;
        void Promise.resolve(
          bridge.reportWindowPanes({
            role: state.windowRole,
            ids: parsed.ids,
            focusedId,
            pinnedIds,
            url,
          })
        ).catch(() => {
          if (lastReportedPanesKey === panesKey) lastReportedPanesKey = "";
        });
      }, PANES_REPORT_DEBOUNCE_MS);
    }

    function reportActivity(payload) {
      const bridge = getBridge();
      if (!bridge || typeof bridge.reportActivity !== "function") return;
      void Promise.resolve(bridge.reportActivity(payload)).catch(() => {});
    }

    function isComposerEditable(target) {
      let node = target;
      let depth = 0;
      while (node && depth < 10) {
        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "TEXTAREA") return true;
        if (node.isContentEditable || readAttr(node, "contenteditable") === "true") return true;
        node = node.parentElement || null;
        depth += 1;
      }
      return false;
    }

    function findSendButton(target) {
      let node = target;
      let depth = 0;
      while (node && depth < 6) {
        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "BUTTON") {
          const aria = readAttr(node, "aria-label");
          const title = readAttr(node, "title");
          if (SEND_LABEL_RE.test(aria) || SEND_LABEL_RE.test(title)) {
            return node;
          }
          const typeAttr = readAttr(node, "type").toLowerCase();
          if (typeAttr === "submit") {
            let anc = node.parentElement;
            let ancDepth = 0;
            while (anc && ancDepth < 6) {
              if (
                typeof anc.querySelector === "function" &&
                anc.querySelector('textarea, [contenteditable="true"]')
              ) {
                return node;
              }
              anc = anc.parentElement || null;
              ancDepth += 1;
            }
          }
          return null;
        }
        node = node.parentElement || null;
        depth += 1;
      }
      return null;
    }

    function isInsideSettingsView(target) {
      let node = target;
      let depth = 0;
      while (node && depth < 32) {
        if (node.id === VIEW_ID) return true;
        node = node.parentElement || null;
        depth += 1;
      }
      return false;
    }

    function isInsideMainArea(target) {
      let node = target;
      let depth = 0;
      while (node && depth < 32) {
        const tag = String(node.tagName || "").toUpperCase();
        if (tag === "MAIN" || readAttr(node, "role") === "main") return true;
        node = node.parentElement || null;
        depth += 1;
      }
      return false;
    }

    function handleKeydown(ev) {
      if (!ev || ev.key !== "Enter" || ev.shiftKey || ev.isComposing || ev.ctrlKey || ev.altKey || ev.metaKey) {
        return;
      }
      const target = ev.target;
      if (!isComposerEditable(target) || isInsideSettingsView(target)) return;
      const conversationId = resolvePaneConversationId(target, window.location);
      if (conversationId) {
        reportActivity({ conversationId, kind: "chat-sent" });
      }
    }

    function handleClick(ev) {
      if (!ev || !ev.target || !getEffectiveState().config.enabled || isInsideSettingsView(ev.target)) return;
      const btn = findSendButton(ev.target);
      if (!btn) return;
      const conversationId = resolvePaneConversationId(btn, window.location);
      if (conversationId) {
        reportActivity({ conversationId, kind: "chat-sent" });
      }
    }

    function handleFocusOrPointer(ev) {
      if (!ev || !ev.target || !getEffectiveState().config.enabled || isInsideSettingsView(ev.target)) return;
      let conversationId = resolvePaneConversationId(ev.target, null);
      if (!conversationId && (isInsideMainArea(ev.target) || isComposerEditable(ev.target))) {
        conversationId = resolvePaneConversationId(ev.target, window.location);
      }
      if (!conversationId) return;
      if (focusDebounceTimer) clearTimeout(focusDebounceTimer);
      focusDebounceTimer = setTimeout(() => {
        focusDebounceTimer = null;
        if (!initialized || !getEffectiveState().config.enabled) return;
        const now = Date.now();
        if (conversationId === lastFocusReportedId && now - lastFocusReportedAt < 1000) return;
        lastFocusReportedId = conversationId;
        lastFocusReportedAt = now;
        reportActivity({ conversationId, kind: "focused" });
      }, FOCUS_DEBOUNCE_MS);
    }

    function hookHistory() {
      if (typeof window === "undefined" || !window.history) return;
      if (window.history[HISTORY_HOOK_KEY]) return;
      rawPushState = window.history.pushState;
      rawReplaceState = window.history.replaceState;
      if (typeof rawPushState === "function") {
        window.history.pushState = function patchedPushState(...args) {
          const result = rawPushState.apply(this, args);
          scheduleReportWindowPanes();
          return result;
        };
      }
      if (typeof rawReplaceState === "function") {
        window.history.replaceState = function patchedReplaceState(...args) {
          const result = rawReplaceState.apply(this, args);
          scheduleReportWindowPanes();
          return result;
        };
      }
      window.history[HISTORY_HOOK_KEY] = true;
    }

    function unhookHistory() {
      if (typeof window === "undefined" || !window.history) return;
      if (!window.history[HISTORY_HOOK_KEY]) return;
      if (rawPushState) window.history.pushState = rawPushState;
      if (rawReplaceState) window.history.replaceState = rawReplaceState;
      rawPushState = null;
      rawReplaceState = null;
      delete window.history[HISTORY_HOOK_KEY];
    }

    async function pollRunStatesOnce() {
      const doc = getDoc();
      const state = getEffectiveState();
      if (
        pollInFlight ||
        !state.config.enabled ||
        state.windowRole !== "primary" ||
        !isDocumentVisible(doc) ||
        hasFreshSseRunState()
      ) {
        return;
      }

      pollInFlight = true;
      let pollTimeoutId = null;
      const ac = typeof AbortController === "function" ? new AbortController() : null;
      pollAbortController = ac;
      try {
        const bridge = getBridge();
        const store = typeof window !== "undefined" ? window.__agyConversationStore : null;
        let conversations = null;
        if (
          store &&
          typeof store.isFresh === "function" &&
          typeof store.getList === "function" &&
          store.isFresh(LIST_POLL_INTERVAL_MS)
        ) {
          const cached = store.getList();
          if (Array.isArray(cached) && cached.length > 0) {
            conversations = cached;
          }
        }
        if (conversations === null && bridge && typeof bridge.listConversations === "function") {
          const resp = await bridge.listConversations({ pageSize: 50, includeArchived: false });
          conversations = Array.isArray(resp) ? resp : resp?.conversations || null;
        } else if (conversations === null && typeof fetch === "function" && typeof window !== "undefined") {
          const url = window.__agyListConversationsUrl || "/product.v1.ConversationService/ListConversations";
          const headers = { "Content-Type": "application/json" };
          if (window.__agyCsrfToken) {
            headers["x-codeium-csrf-token"] = String(window.__agyCsrfToken);
          }
          if (ac) {
            pollTimeoutId = setTimeout(() => {
              try { ac.abort(); } catch {}
            }, 4000);
          }
          const resp = await fetch(url, {
            method: "POST",
            headers,
            body: JSON.stringify({ pageSize: 50, includeArchived: false }),
            signal: ac ? ac.signal : undefined,
          });
          if (resp && resp.ok) {
            const json = await resp.json();
            conversations = Array.isArray(json?.conversations) ? json.conversations : null;
          } else {
            pollFailureCount += 1;
            return;
          }
        }

        if (!initialized) return;
        if (!Array.isArray(conversations)) {
          pollFailureCount += 1;
          return;
        }
        if (conversations.length === 0 && lastRunStates.size > 0) {
          return;
        }
        pollFailureCount = 0;

        const changed = {};
        let hasChanges = false;
        const nextMap = new Map();
        for (const conv of conversations) {
          const id = String(conv?.id || conv?.conversationId || "").trim();
          if (!id) continue;
          const runState = normalizeConversationRunState(
            conv?.state?.runState || conv?.runState || ""
          );
          const title = String(conv?.annotations?.title || conv?.title || "").trim();
          convMetaCache.set(id, { runState, title: title || convMetaCache.get(id)?.title || "" });
          if (convMetaCache.size > 200) {
            const oldestKey = convMetaCache.keys().next().value;
            if (oldestKey !== undefined) convMetaCache.delete(oldestKey);
          }
          nextMap.set(id, runState);
          if (lastRunStates.get(id) !== runState) {
            changed[id] = runState;
            hasChanges = true;
          }
        }
        if (nextMap.size > 0 || lastRunStates.size === 0) {
          lastRunStates = nextMap;
        }
        if (hasChanges) {
          reportActivity({ kind: "run-states", states: changed });
        }
      } catch {
        // Ignore transient poll errors when the LS endpoint is unavailable
        pollFailureCount += 1;
      } finally {
        if (pollTimeoutId) clearTimeout(pollTimeoutId);
        if (pollAbortController === ac) pollAbortController = null;
        pollInFlight = false;
      }
    }

    function applyIncomingState(nextState) {
      if (!nextState || typeof nextState !== "object") return;
      if (typeof nextState.lastSseRunStateAt === "number" && Number.isFinite(nextState.lastSseRunStateAt)) {
        markSseRunState(nextState.lastSseRunStateAt);
      }
      if (typeof nextState.epoch === "number") {
        if (lastIncomingEpoch !== null && nextState.epoch < lastIncomingEpoch) {
          return;
        }
        lastIncomingEpoch = nextState.epoch;
      }
      if (nextState.windowRole === "primary" || nextState.windowRole === "secondary") {
        knownWindowRole = nextState.windowRole;
      } else if (knownWindowRole === null) {
        const hinted = readHintedWindowRole();
        if (hinted) knownWindowRole = hinted;
      }
      currentState =
        nextState.windowRole === "primary" || nextState.windowRole === "secondary"
          ? nextState
          : knownWindowRole
            ? { ...nextState, windowRole: knownWindowRole }
            : nextState;
      const effective = getEffectiveState();
      syncHtmlDataAttributes(effective);
      syncPollTimer();
      if (
        effective.enabled &&
        effective.windowRole === "secondary" &&
        Array.isArray(effective.partition?.secondaryIds) &&
        effective.partition.secondaryIds.length > 0 &&
        typeof window !== "undefined" &&
        window.location
      ) {
        const curParsed = parseConversationsFromPath(window.location.pathname, window.location.search);
        if (curParsed.ids.length === 0) {
          applyPanesLocally({
            role: "secondary",
            ids: effective.partition.secondaryIds,
            focusedId: effective.partition.focusedSecondaryId || effective.partition.secondaryIds[0],
            reason: "secondary-loaded",
          });
        }
      }
      let key = "";
      try {
        key = JSON.stringify({
          enabled: effective.enabled,
          windowRole: effective.windowRole,
          swapMonitors: effective.swapMonitors,
          bounds: effective.bounds,
          config: effective.config,
          singleMonitorSplit: effective.singleMonitorSplit,
          partition: effective.partition,
          windows: effective.windows,
          primaryWindowId: effective.primaryWindowId,
          secondaryWindowId: effective.secondaryWindowId,
          epoch: effective.epoch,
          pins: effective.pins,
          assignments: effective.assignments,
        });
      } catch {
        key = "";
      }
      if (key && key === lastIncomingStateKey) return;
      lastIncomingStateKey = key;
      notifyRender();
    }

    function init() {
      if (initialized) return;
      if (typeof window === "undefined") return;
      const doc = getDoc();
      initialized = true;

      const initialHint = readHintedWindowRole();
      if (initialHint) {
        knownWindowRole = initialHint;
        currentState = { ...currentState, windowRole: initialHint };
      }
      if (window.__agyMmHint && typeof window.__agyMmHint === "object") {
        if (typeof window.__agyMmHint.enabled === "boolean") {
          currentState = {
            ...currentState,
            enabled: window.__agyMmHint.enabled,
            config: { ...currentState.config, enabled: window.__agyMmHint.enabled },
          };
        }
        if (typeof window.__agyMmHint.swapMonitors === "boolean") {
          currentState = { ...currentState, swapMonitors: window.__agyMmHint.swapMonitors };
        }
      }

      syncHtmlDataAttributes(getEffectiveState());

      bindBridgeIfNeeded();

      if (typeof window.addEventListener === "function") {
        const onBridgeReady = () => {
          bindBridgeIfNeeded();
        };
        window.addEventListener("agy-mm-bridge-ready", onBridgeReady);
        listenerRemovers.push(() => window.removeEventListener("agy-mm-bridge-ready", onBridgeReady));

        const onRoleHint = (ev) => {
          const detail = ev?.detail;
          if (!detail || typeof detail !== "object") return;
          let changed = false;
          if (detail.role === "primary" || detail.role === "secondary") {
            if (knownWindowRole !== detail.role || currentState?.windowRole !== detail.role) {
              knownWindowRole = detail.role;
              currentState = { ...currentState, windowRole: detail.role };
              changed = true;
            }
          }
          if (typeof detail.enabled === "boolean" && Boolean(currentState?.config?.enabled) !== detail.enabled) {
            currentState = {
              ...currentState,
              enabled: detail.enabled,
              config: { ...currentState.config, enabled: detail.enabled },
            };
            changed = true;
          }
          if (typeof detail.swapMonitors === "boolean" && currentState?.swapMonitors !== detail.swapMonitors) {
            currentState = { ...currentState, swapMonitors: detail.swapMonitors };
            changed = true;
          }
          if (changed) {
            lastIncomingStateKey = "";
            syncHtmlDataAttributes(getEffectiveState());
            syncPollTimer();
            notifyRender();
          }
        };
        window.addEventListener("agy-mm-role", onRoleHint);
        listenerRemovers.push(() => window.removeEventListener("agy-mm-role", onRoleHint));
      }

      if (doc && typeof doc.addEventListener === "function") {
        const addDocListener = (type, fn, opts) => {
          doc.addEventListener(type, fn, opts);
          listenerRemovers.push(() => doc.removeEventListener(type, fn, opts));
        };
        addDocListener("keydown", handleKeydown, true);
        addDocListener("click", handleClick, true);
        addDocListener("pointerdown", handleFocusOrPointer, true);
        addDocListener("focusin", handleFocusOrPointer, true);
        addDocListener("visibilitychange", () => {
          syncPollTimer();
          if (isDocumentVisible(doc)) {
            void pollRunStatesOnce();
          }
        }, false);
      }

      if (typeof window.addEventListener === "function") {
        window.addEventListener("popstate", scheduleReportWindowPanes);
        listenerRemovers.push(() => window.removeEventListener("popstate", scheduleReportWindowPanes));
        window.addEventListener("agy:route-change", scheduleReportWindowPanes);
        listenerRemovers.push(() => window.removeEventListener("agy:route-change", scheduleReportWindowPanes));
        const onSseRunState = () => {
          markSseRunState();
        };
        window.addEventListener("agy:run-state", onSseRunState);
        listenerRemovers.push(() => window.removeEventListener("agy:run-state", onSseRunState));
      }

      hookHistory();
      scheduleReportWindowPanes();

      syncPollTimer();
    }

    function destroy() {
      if (reconcileTimer) {
        clearTimeout(reconcileTimer);
        reconcileTimer = null;
      }
      if (focusDebounceTimer) {
        clearTimeout(focusDebounceTimer);
        focusDebounceTimer = null;
      }
      if (panesReportTimer) {
        clearTimeout(panesReportTimer);
        panesReportTimer = null;
      }
      clearPollTimer();
      pollFailureCount = 0;
      lastSseRunStateAt = 0;
      if (pollAbortController) {
        try { pollAbortController.abort(); } catch {}
        pollAbortController = null;
      }
      while (listenerRemovers.length > 0) {
        const remove = listenerRemovers.pop();
        try {
          remove();
        } catch {
          // Ignore teardown errors
        }
      }
      clearBridgeSubs();
      while (unsubs.length > 0) {
        const unsub = unsubs.pop();
        try {
          unsub();
        } catch {
          // Ignore teardown errors
        }
      }
      const doc = getDoc();
      const badge = doc && typeof doc.getElementById === "function" ? doc.getElementById("agy-mm-role-badge") : null;
      if (badge && badge.parentNode) {
        try { badge.parentNode.removeChild(badge); } catch {}
      }
      unhookHistory();
      convMetaCache.clear();
      lastRunStates.clear();
      mountedContainer = null;
      reconciling = false;
      pollInFlight = false;
      lastAppliedEpoch = null;
      lastIncomingEpoch = null;
      lastIncomingStateKey = "";
      lastReportedPanesKey = "";
      lastFocusReportedId = "";
      lastFocusReportedAt = 0;
      knownWindowRole = null;
      initialized = false;
    }

    return {
      init,
      getState,
      setStateOverride,
      buildMultiMonitorSettingsView,
      renderInto,
      applyPanesLocally,
      setCallbacks,
      destroy,
      WORKFLOW_MODES,
      computeMonitorSummary,
      parseConversationsFromPath,
      buildTargetPath,
      formatDisplayLabel,
      resolvePaneConversationId,
    };
  }

  const controller = buildController();

  if (typeof window !== "undefined") {
    try { window.__agyMultiMonitorUi?.destroy?.(); } catch {}
    window.__agyMultiMonitorUi = controller;
  }
  if (typeof module !== "undefined" && module.exports) {
    module.exports = controller;
  }
})();
