"use strict";

const VALID_WORKFLOW_MODES = new Set([
  "active-vs-inactive",
  "even-split",
  "focused-primary",
  "custom-ratio",
]);

const VALID_MONITORS = new Set(["primary", "secondary"]);

const DEFAULT_MULTI_MONITOR_CONFIG = Object.freeze({
  enabled: false,
  workflowMode: "even-split",
  primaryDisplayId: null,
  secondaryDisplayId: null,
  activeMonitor: "primary",
  splitRatio: 0.5,
  rearrangeOnChat: false,
  rearrangeOnIdle: false,
  idleDemoteDelaySec: 45,
  pinFocusedToActive: true,
  maxPanesPerMonitor: 0,
  hideSecondarySidebar: true,
  taskbarAware: true,
  windowMarginPx: 0,
  allowSingleMonitorSplit: true,
  autoEnableOnStartup: false,
  syncCloseMerge: true,
  swapMonitors: false,
});

function clampNumber(value, min, max, fallback) {
  const num = Number(value);
  if (!Number.isFinite(num)) return fallback;
  if (num < min) return min;
  if (num > max) return max;
  return num;
}

function normalizeDisplayId(value) {
  if (value === null || value === undefined || value === "") return null;
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string") {
    const trimmed = value.trim();
    return trimmed ? trimmed : null;
  }
  return null;
}

function oppositeMonitor(side) {
  return side === "secondary" ? "primary" : "secondary";
}

function sanitizeMultiMonitorConfig(raw) {
  const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
  const bool = (key, alias) => {
    if (typeof src[key] === "boolean") return src[key];
    if (alias && typeof src[alias] === "boolean") return src[alias];
    return DEFAULT_MULTI_MONITOR_CONFIG[key];
  };

  const numWithAlias = (key, alias) => {
    if (src[key] !== undefined && src[key] !== null && Number.isFinite(Number(src[key]))) {
      return Number(src[key]);
    }
    if (alias && src[alias] !== undefined && src[alias] !== null && Number.isFinite(Number(src[alias]))) {
      return Number(src[alias]);
    }
    return undefined;
  };

  const workflowMode = VALID_WORKFLOW_MODES.has(src.workflowMode)
    ? src.workflowMode
    : DEFAULT_MULTI_MONITOR_CONFIG.workflowMode;
  const activeMonitor = VALID_MONITORS.has(src.activeMonitor)
    ? src.activeMonitor
    : DEFAULT_MULTI_MONITOR_CONFIG.activeMonitor;
  const maxPanesRaw = Number(src.maxPanesPerMonitor);
  const maxPanesPerMonitor =
    Number.isFinite(maxPanesRaw) && maxPanesRaw >= 0
      ? Math.floor(maxPanesRaw)
      : DEFAULT_MULTI_MONITOR_CONFIG.maxPanesPerMonitor;

  let splitRatioRaw = numWithAlias("splitRatio");
  if (splitRatioRaw !== undefined && splitRatioRaw > 1) {
    splitRatioRaw = splitRatioRaw / 100;
  }

  return {
    enabled: bool("enabled"),
    workflowMode,
    primaryDisplayId: normalizeDisplayId(src.primaryDisplayId),
    secondaryDisplayId: normalizeDisplayId(src.secondaryDisplayId),
    activeMonitor,
    splitRatio: clampNumber(splitRatioRaw, 0.25, 0.75, DEFAULT_MULTI_MONITOR_CONFIG.splitRatio),
    rearrangeOnChat: bool("rearrangeOnChat", "promoteOnChat"),
    rearrangeOnIdle: bool("rearrangeOnIdle", "demoteOnIdle"),
    idleDemoteDelaySec: Math.round(
      clampNumber(
        numWithAlias("idleDemoteDelaySec", "idleGraceSeconds"),
        0,
        600,
        DEFAULT_MULTI_MONITOR_CONFIG.idleDemoteDelaySec
      )
    ),
    pinFocusedToActive: bool("pinFocusedToActive", "promoteOnFocus"),
    maxPanesPerMonitor,
    hideSecondarySidebar: bool("hideSecondarySidebar"),
    taskbarAware: bool("taskbarAware"),
    windowMarginPx: Math.round(
      clampNumber(
        numWithAlias("windowMarginPx", "edgeMarginPx"),
        0,
        32,
        DEFAULT_MULTI_MONITOR_CONFIG.windowMarginPx
      )
    ),
    allowSingleMonitorSplit: bool("allowSingleMonitorSplit"),
    autoEnableOnStartup: bool("autoEnableOnStartup"),
    syncCloseMerge: bool("syncCloseMerge", "mergeOnSecondaryClose"),
    swapMonitors: bool("swapMonitors"),
  };
}

function serializeConfigWithAliases(cfg) {
  return {
    ...cfg,
    promoteOnChat: cfg.rearrangeOnChat,
    demoteOnIdle: cfg.rearrangeOnIdle,
    idleGraceSeconds: cfg.idleDemoteDelaySec,
    promoteOnFocus: cfg.pinFocusedToActive,
    edgeMarginPx: cfg.windowMarginPx,
    mergeOnSecondaryClose: cfg.syncCloseMerge,
  };
}

function safeDecodeURIComponent(str) {
  try {
    return decodeURIComponent(str);
  } catch {
    return str;
  }
}

function dedupeConversationIds(rawIds) {
  if (!Array.isArray(rawIds)) return [];
  const out = [];
  const seen = new Set();
  for (const item of rawIds) {
    if (typeof item !== "string") continue;
    const id = item.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push(id);
  }
  return out;
}

const RESERVED_HUB_ROUTE_SEGMENTS = new Set(["new", "untitled", "settings", "home", "login", "onboarding"]);

function parseHubUrlConversations(urlOrPath) {
  if (typeof urlOrPath !== "string" || !urlOrPath.trim()) {
    return { ids: [], focusedId: null };
  }
  let parsed;
  try {
    parsed = new URL(urlOrPath.trim(), "http://127.0.0.1");
  } catch {
    return { ids: [], focusedId: null };
  }

  const pathname = parsed.pathname || "/";
  const match = /^\/c\/([^/?#]+)\/?$/.exec(pathname);
  const rawIds = [];
  if (match && match[1]) {
    const decodedSegment = safeDecodeURIComponent(match[1]);
    for (const part of decodedSegment.split("+")) {
      const id = safeDecodeURIComponent(part).trim();
      if (id && !RESERVED_HUB_ROUTE_SEGMENTS.has(id.toLowerCase())) rawIds.push(id);
    }
  }

  const ids = dedupeConversationIds(rawIds);
  const rawFocused = parsed.searchParams.get("focused");
  const trimmedFocused = typeof rawFocused === "string" ? rawFocused.trim() : "";
  const focusedId = trimmedFocused && ids.includes(trimmedFocused) ? trimmedFocused : null;
  return { ids, focusedId };
}

function buildHubUrlForConversations(baseOrigin, ids, focusedId) {
  const origin =
    typeof baseOrigin === "string" ? baseOrigin.trim().replace(/\/+$/, "") : "";
  const uniqueIds = dedupeConversationIds(ids);
  if (uniqueIds.length === 0) {
    return `${origin}/`;
  }
  const encodedPath = uniqueIds.map((id) => encodeURIComponent(id)).join("+");
  const focus = typeof focusedId === "string" ? focusedId.trim() : "";
  if (focus && uniqueIds.includes(focus)) {
    return `${origin}/c/${encodedPath}?focused=${encodeURIComponent(focus)}`;
  }
  return `${origin}/c/${encodedPath}`;
}

function isValidRect(rect) {
  return Boolean(
    rect &&
      typeof rect === "object" &&
      Number.isFinite(Number(rect.x)) &&
      Number.isFinite(Number(rect.y)) &&
      Number.isFinite(Number(rect.width)) &&
      Number.isFinite(Number(rect.height)) &&
      Number(rect.width) > 0 &&
      Number(rect.height) > 0
  );
}

function getBaseRect(display, taskbarAware) {
  if (taskbarAware !== false && isValidRect(display?.workArea)) {
    return {
      x: Math.round(Number(display.workArea.x)),
      y: Math.round(Number(display.workArea.y)),
      width: Math.round(Number(display.workArea.width)),
      height: Math.round(Number(display.workArea.height)),
    };
  }
  if (isValidRect(display?.bounds)) {
    return {
      x: Math.round(Number(display.bounds.x)),
      y: Math.round(Number(display.bounds.y)),
      width: Math.round(Number(display.bounds.width)),
      height: Math.round(Number(display.bounds.height)),
    };
  }
  return { x: 0, y: 0, width: 1280, height: 800 };
}

function applyWindowMargin(rect, marginPx) {
  const m = Math.round(clampNumber(marginPx, 0, 32, 0));
  if (m <= 0) return { ...rect };
  const insetX = rect.width > m * 2 ? m : 0;
  const insetY = rect.height > m * 2 ? m : 0;
  return {
    x: rect.x + insetX,
    y: rect.y + insetY,
    width: rect.width - insetX * 2,
    height: rect.height - insetY * 2,
  };
}

function normalizeDisplayInfo(display, index) {
  const id = display?.id !== undefined && display?.id !== null ? display.id : index;
  const bounds = isValidRect(display?.bounds)
    ? {
        x: Math.round(Number(display.bounds.x)),
        y: Math.round(Number(display.bounds.y)),
        width: Math.round(Number(display.bounds.width)),
        height: Math.round(Number(display.bounds.height)),
      }
    : { x: 0, y: 0, width: 1280, height: 800 };
  const workArea = isValidRect(display?.workArea)
    ? {
        x: Math.round(Number(display.workArea.x)),
        y: Math.round(Number(display.workArea.y)),
        width: Math.round(Number(display.workArea.width)),
        height: Math.round(Number(display.workArea.height)),
      }
    : { ...bounds };
  return {
    id,
    label: typeof display?.label === "string" && display.label.trim() ? display.label.trim() : `Display ${index + 1}`,
    isPrimary: Boolean(display?.isPrimary),
    scaleFactor: Number.isFinite(Number(display?.scaleFactor)) ? Number(display.scaleFactor) : 1,
    bounds,
    workArea,
  };
}

function computeMonitorWindowBounds(displays, config) {
  const cfg = sanitizeMultiMonitorConfig(config);
  const list = Array.isArray(displays)
    ? displays.filter((d) => d && typeof d === "object").map(normalizeDisplayInfo)
    : [];

  if (list.length === 0) {
    return {
      primaryBounds: null,
      secondaryBounds: null,
      primaryDisplay: null,
      secondaryDisplay: null,
      singleMonitorSplit: false,
      displays: [],
    };
  }

  let primaryDisplay = null;
  if (cfg.primaryDisplayId !== null) {
    primaryDisplay = list.find((d) => String(d.id) === String(cfg.primaryDisplayId)) || null;
  }
  if (!primaryDisplay) {
    primaryDisplay = list.find((d) => d.isPrimary) || list[0];
  }

  let secondaryDisplay = null;
  if (cfg.secondaryDisplayId !== null) {
    secondaryDisplay =
      list.find(
        (d) => d !== primaryDisplay && String(d.id) === String(cfg.secondaryDisplayId)
      ) || null;
  }
  if (!secondaryDisplay) {
    secondaryDisplay = list.find((d) => d !== primaryDisplay) || null;
  }

  if (secondaryDisplay) {
    return {
      primaryBounds: applyWindowMargin(getBaseRect(primaryDisplay, cfg.taskbarAware), cfg.windowMarginPx),
      secondaryBounds: applyWindowMargin(getBaseRect(secondaryDisplay, cfg.taskbarAware), cfg.windowMarginPx),
      primaryDisplay,
      secondaryDisplay,
      singleMonitorSplit: false,
      displays: list,
    };
  }

  const base = getBaseRect(primaryDisplay, cfg.taskbarAware);
  if (cfg.allowSingleMonitorSplit) {
    const leftWidth = Math.floor(base.width / 2);
    const rightWidth = base.width - leftWidth;
    const leftRect = { x: base.x, y: base.y, width: leftWidth, height: base.height };
    const rightRect = { x: base.x + leftWidth, y: base.y, width: rightWidth, height: base.height };
    const primaryRect = cfg.swapMonitors ? rightRect : leftRect;
    const secondaryRect = cfg.swapMonitors ? leftRect : rightRect;
    return {
      primaryBounds: applyWindowMargin(primaryRect, cfg.windowMarginPx),
      secondaryBounds: applyWindowMargin(secondaryRect, cfg.windowMarginPx),
      primaryDisplay,
      secondaryDisplay: primaryDisplay,
      singleMonitorSplit: true,
      displays: list,
    };
  }

  return {
    primaryBounds: applyWindowMargin(base, cfg.windowMarginPx),
    secondaryBounds: null,
    primaryDisplay,
    secondaryDisplay: null,
    singleMonitorSplit: false,
    displays: list,
  };
}

function getLatestTimestamp(entry) {
  if (!entry || typeof entry !== "object") return 0;
  const focus = Number(entry.lastFocusAt) || 0;
  const chat = Number(entry.lastChatAt) || 0;
  return Math.max(focus, chat);
}

function pickMostRecentId(ids, activityMap) {
  let bestId = null;
  let bestTs = -1;
  for (const id of ids) {
    const ts = getLatestTimestamp(activityMap[id]);
    if (ts > bestTs) {
      bestTs = ts;
      bestId = id;
    }
  }
  return bestId || ids[0] || null;
}

function partitionConversations({ allIds, activityMap, config, now } = {}) {
  const cfg = sanitizeMultiMonitorConfig(config);
  const ts = Number.isFinite(Number(now)) ? Number(now) : Date.now();
  const map = activityMap && typeof activityMap === "object" ? activityMap : {};
  const ids = dedupeConversationIds(allIds);

  const idleWindowMs = Math.max(cfg.idleDemoteDelaySec, 15) * 1000;

  let mostRecentFocusedId = null;
  let maxFocusAt = 0;
  let mostRecentActivityId = null;
  let maxActivityAt = 0;
  for (const id of ids) {
    const entry = map[id];
    const focusAt = Number(entry?.lastFocusAt) || 0;
    const chatAt = Number(entry?.lastChatAt) || 0;
    if (focusAt > maxFocusAt) {
      maxFocusAt = focusAt;
      mostRecentFocusedId = id;
    }
    const actAt = Math.max(focusAt, chatAt);
    if (actAt > maxActivityAt) {
      maxActivityAt = actAt;
      mostRecentActivityId = id;
    }
  }

  const activeIds = [];
  const inactiveIds = [];
  const isActiveById = new Map();

  for (const id of ids) {
    const entry = map[id] || {};
    const isRunning =
      entry.runState === "RUN_STATE_RUNNING" || entry.runState === "RUN_STATE_CANCELLING";
    const lastChatAt = Number(entry.lastChatAt) || 0;
    const lastFocusAt = Number(entry.lastFocusAt) || 0;
    const isRecentChat =
      cfg.rearrangeOnChat && lastChatAt > 0 && ts - lastChatAt <= idleWindowMs;
    const isFocusedActive =
      cfg.pinFocusedToActive &&
      id === mostRecentFocusedId &&
      (!cfg.rearrangeOnIdle || (lastFocusAt > 0 && ts - lastFocusAt <= idleWindowMs));
    const isActive = Boolean(isRunning || isRecentChat || isFocusedActive);
    isActiveById.set(id, isActive);
    if (isActive) {
      activeIds.push(id);
    } else {
      inactiveIds.push(id);
    }
  }

  const explicitPrimary = [];
  const explicitSecondary = [];
  const unpinned = [];
  for (const id of ids) {
    const pinnedSide = map[id]?.pinnedSide;
    if (pinnedSide === "primary") explicitPrimary.push(id);
    else if (pinnedSide === "secondary") explicitSecondary.push(id);
    else unpinned.push(id);
  }

  let primaryIds = [];
  let secondaryIds = [];

  if (cfg.workflowMode === "even-split") {
    const splitIdx = Math.ceil(unpinned.length / 2);
    primaryIds = unpinned.slice(0, splitIdx);
    secondaryIds = unpinned.slice(splitIdx);
  } else if (cfg.workflowMode === "custom-ratio") {
    if (unpinned.length === 1) {
      primaryIds = [unpinned[0]];
    } else if (unpinned.length > 1) {
      let count = Math.max(1, Math.round(unpinned.length * cfg.splitRatio));
      if (count >= unpinned.length) count = unpinned.length - 1;
      primaryIds = unpinned.slice(0, count);
      secondaryIds = unpinned.slice(count);
    }
  } else if (cfg.workflowMode === "focused-primary") {
    const focusId = (mostRecentActivityId && unpinned.includes(mostRecentActivityId))
      ? mostRecentActivityId
      : unpinned[0] || null;
    const target = cfg.activeMonitor;
    for (const id of unpinned) {
      const side = id === focusId ? target : oppositeMonitor(target);
      if (side === "primary") primaryIds.push(id);
      else secondaryIds.push(id);
    }
  } else {
    // active-vs-inactive
    const activeSide = cfg.activeMonitor;
    const inactiveSide = oppositeMonitor(activeSide);
    for (const id of unpinned) {
      const side = isActiveById.get(id) ? activeSide : inactiveSide;
      if (side === "primary") primaryIds.push(id);
      else secondaryIds.push(id);
    }
  }

  if (explicitPrimary.length > 0 || explicitSecondary.length > 0) {
    const primarySet = new Set([...explicitPrimary, ...primaryIds]);
    const secondarySet = new Set([...explicitSecondary, ...secondaryIds]);
    primaryIds = ids.filter((id) => primarySet.has(id));
    secondaryIds = ids.filter((id) => secondarySet.has(id));
  }

  // Never empty Monitor 1 when there is only 1 open pane, and ensure >= 2 panes actually split across both monitors.
  if (ids.length === 1) {
    primaryIds = [ids[0]];
    secondaryIds = [];
  } else if (ids.length >= 2 && (primaryIds.length === 0 || secondaryIds.length === 0)) {
    const hasExplicitPin = ids.some((id) => VALID_MONITORS.has(map[id]?.pinnedSide));
    if (!hasExplicitPin || primaryIds.length === 0) {
      const ordered = [];
      if (mostRecentActivityId && ids.includes(mostRecentActivityId)) {
        ordered.push(mostRecentActivityId);
      }
      for (const id of ids) {
        if (!ordered.includes(id)) ordered.push(id);
      }
      const splitIdx = Math.ceil(ordered.length / 2);
      primaryIds = ordered.slice(0, splitIdx);
      secondaryIds = ordered.slice(splitIdx);
    }
  }

  if (cfg.maxPanesPerMonitor > 0) {
    const cap = cfg.maxPanesPerMonitor;
    if (primaryIds.length > cap) {
      const overflow = primaryIds.splice(cap);
      secondaryIds.push(...overflow);
    } else if (secondaryIds.length > cap && primaryIds.length < cap) {
      const room = cap - primaryIds.length;
      const overflow = secondaryIds.splice(cap, room);
      primaryIds.push(...overflow);
    }
  }

  return {
    primaryIds,
    secondaryIds,
    activeIds,
    inactiveIds,
    allIds: ids,
    focusedPrimaryId: pickMostRecentId(primaryIds, map),
    focusedSecondaryId: pickMostRecentId(secondaryIds, map),
  };
}

function sameIdList(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

class MultiMonitorController {
  constructor(opts = {}) {
    this.electron = opts.electron || null;
    this.utilsMod = opts.utilsMod || null;
    this.lsMod = opts.lsMod || null;
    this.windowStateMod = opts.windowStateMod || null;
    this.windowBackendsMod = opts.windowBackendsMod || null;
    this.remoteWindowSecurityMod = opts.remoteWindowSecurityMod || null;
    this.loadConfig = typeof opts.loadConfig === "function" ? opts.loadConfig : () => ({});
    this.saveConfig = typeof opts.saveConfig === "function" ? opts.saveConfig : () => {};
    this.broadcastFn = typeof opts.broadcastFn === "function" ? opts.broadcastFn : () => {};
    this.sendApplyPanesFn = typeof opts.sendApplyPanesFn === "function" ? opts.sendApplyPanesFn : null;
    this.onHydrateAckFn = typeof opts.onHydrateAckFn === "function" ? opts.onHydrateAckFn : null;
    this.log = typeof opts.log === "function" ? opts.log : () => {};

    const loaded = this._readPersistedConfig();
    this.config = sanitizeMultiMonitorConfig(loaded);
    this.activityMap = {};
    this.knownIds = [];
    this.pinnedOrder = [];
    this.primaryEntry = null;
    this.secondaryEntry = null;
    this.entriesByWin = new Map();
    this.savedPreBounds = null;
    this.reconcileEpoch = 0;
    this.lastReconcileAt = 0;
    this.settleMs = 500;
    this.boundsAckFallbackMs = Number.isFinite(Number(opts.boundsAckFallbackMs))
      ? Math.max(10, Number(opts.boundsAckFallbackMs))
      : 150;
    this.boundsAckMaxRetries = Number.isFinite(Number(opts.boundsAckMaxRetries))
      ? Math.max(0, Math.floor(Number(opts.boundsAckMaxRetries)))
      : 3;
    this.hydrateAckTimeoutMs = Number.isFinite(Number(opts.hydrateAckTimeoutMs))
      ? Math.max(10, Number(opts.hydrateAckTimeoutMs))
      : 350;
    this.hydrateAckMaxRetries = Number.isFinite(Number(opts.hydrateAckMaxRetries))
      ? Math.max(0, Math.floor(Number(opts.hydrateAckMaxRetries)))
      : 3;
    this._pendingBoundsAcks = new Map();
    this._pendingHydrateAcks = new Map();
    this.idleTimer = null;
    this.screenBound = false;
    this.disposed = false;
    this.baseOrigin = "";
    this._closingSecondaryForDisable = false;
    this._lastBroadcastKey = "";

    this._onDisplayChange = () => {
      if (this.disposed || !this.config.enabled) return;
      this.resnapWindows();
    };
  }

  _readPersistedConfig() {
    try {
      const root = this.loadConfig();
      if (root && typeof root === "object" && root.multiMonitor && typeof root.multiMonitor === "object") {
        return root.multiMonitor;
      }
      return {};
    } catch {
      return {};
    }
  }

  _persistConfig() {
    try {
      this.saveConfig({ multiMonitor: { ...this.config } });
    } catch (err) {
      this.log("[MultiMonitor] Failed to persist config:", err?.message || err);
    }
  }

  _getElectron() {
    if (this.electron) return this.electron;
    try {
      return require("electron");
    } catch {
      return null;
    }
  }

  _getDisplays() {
    const el = this._getElectron();
    const screen = el?.screen;
    if (!screen || typeof screen.getAllDisplays !== "function") return [];
    let primaryId = null;
    try {
      primaryId = screen.getPrimaryDisplay?.()?.id ?? null;
    } catch {}
    try {
      const raw = screen.getAllDisplays();
      if (!Array.isArray(raw)) return [];
      return raw.map((d, idx) => ({
        ...d,
        isPrimary: d?.isPrimary === true || (primaryId !== null && d?.id === primaryId),
        id: d?.id !== undefined && d?.id !== null ? d.id : idx,
      }));
    } catch {
      return [];
    }
  }

  _bindScreenListeners() {
    if (this.screenBound || this.disposed) return;
    const screen = this._getElectron()?.screen;
    if (!screen || typeof screen.on !== "function") return;
    try {
      screen.on("display-added", this._onDisplayChange);
      screen.on("display-removed", this._onDisplayChange);
      screen.on("display-metrics-changed", this._onDisplayChange);
      this.screenBound = true;
    } catch {}
  }

  _unbindScreenListeners() {
    if (!this.screenBound) return;
    const screen = this._getElectron()?.screen;
    if (screen && typeof screen.off === "function") {
      try {
        screen.off("display-added", this._onDisplayChange);
        screen.off("display-removed", this._onDisplayChange);
        screen.off("display-metrics-changed", this._onDisplayChange);
      } catch {}
    } else if (screen && typeof screen.removeListener === "function") {
      try {
        screen.removeListener("display-added", this._onDisplayChange);
        screen.removeListener("display-removed", this._onDisplayChange);
        screen.removeListener("display-metrics-changed", this._onDisplayChange);
      } catch {}
    }
    this.screenBound = false;
  }

  init() {
    if (this.disposed) return this.getState();
    this._bindScreenListeners();
    this._syncIdleTimer();
    if (this.config.autoEnableOnStartup && !this.config.enabled) {
      this.setEnabled(true);
    }
    return this.getState();
  }

  dispose() {
    this.disposed = true;
    this._stopIdleTimer();
    this._unbindScreenListeners();
    this._cancelAllPendingBoundsAcks();
    this._pendingHydrateAcks.clear();
    for (const entry of [...this.entriesByWin.values()]) {
      if (entry._secondaryRetryTimer) {
        clearTimeout(entry._secondaryRetryTimer);
        entry._secondaryRetryTimer = null;
      }
      entry._pendingHydrate = null;
      this._cleanupEntryListeners(entry);
    }
    this.entriesByWin.clear();
    this.primaryEntry = null;
    this.secondaryEntry = null;
  }

  setRuntime({ utilsMod, lsMod, windowStateMod, windowBackendsMod, remoteWindowSecurityMod } = {}) {
    if (utilsMod !== undefined) this.utilsMod = utilsMod;
    if (lsMod !== undefined) this.lsMod = lsMod;
    if (windowStateMod !== undefined) this.windowStateMod = windowStateMod;
    if (windowBackendsMod !== undefined) this.windowBackendsMod = windowBackendsMod;
    if (remoteWindowSecurityMod !== undefined) this.remoteWindowSecurityMod = remoteWindowSecurityMod;
  }

  _syncIdleTimer() {
    const shouldRun =
      !this.disposed &&
      this.config.enabled &&
      this.config.workflowMode === "active-vs-inactive" &&
      this.config.rearrangeOnIdle;
    if (shouldRun && !this.idleTimer) {
      this.idleTimer = setInterval(() => {
        this._reconcile({ force: false, reason: "idle-timer" });
      }, 5000);
      this.idleTimer.unref?.();
    } else if (!shouldRun && this.idleTimer) {
      this._stopIdleTimer();
    }
  }

  _stopIdleTimer() {
    if (this.idleTimer) {
      clearInterval(this.idleTimer);
      this.idleTimer = null;
    }
  }

  _isLiveEntry(entry) {
    return Boolean(entry && entry.win && !entry.win.isDestroyed?.());
  }

  _pruneEntries() {
    for (const [win, entry] of [...this.entriesByWin.entries()]) {
      if (!win || win.isDestroyed?.() || entry.hubContents?.isDestroyed?.()) {
        this._cleanupEntryListeners(entry);
        this.entriesByWin.delete(win);
        if (this.primaryEntry === entry) this.primaryEntry = null;
        if (this.secondaryEntry === entry) this.secondaryEntry = null;
      }
    }
  }

  _cleanupEntryListeners(entry) {
    if (!entry || !entry._listeners) return;
    const { win, hubContents, onNav, onLoad, onClosed, onSecondaryLoaded } = entry._listeners;
    const detach = (emitter, event, fn) => {
      if (!emitter || !fn) return;
      if (typeof emitter.off === "function") {
        emitter.off(event, fn);
      } else if (typeof emitter.removeListener === "function") {
        emitter.removeListener(event, fn);
      }
    };
    try {
      if (hubContents && !hubContents.isDestroyed?.()) {
        detach(hubContents, "did-navigate", onNav);
        detach(hubContents, "did-navigate-in-page", onNav);
        detach(hubContents, "dom-ready", onLoad);
        detach(hubContents, "did-finish-load", onLoad);
        detach(hubContents, "did-finish-load", onSecondaryLoaded);
        detach(hubContents, "destroyed", onClosed);
      }
      if (win && !win.isDestroyed?.()) {
        detach(win, "closed", onClosed);
      }
    } catch {}
    entry._listeners = null;
  }

  _isSwapped(boundsInfo) {
    const px = Number(boundsInfo?.primaryBounds?.x);
    const sx = Number(boundsInfo?.secondaryBounds?.x);
    if (Number.isFinite(px) && Number.isFinite(sx) && px !== sx) {
      return px > sx;
    }
    return Boolean(this.config.swapMonitors);
  }

  _syncWindowRole(entry, { force = false, boundsInfo = null } = {}) {
    if (!this._isLiveEntry(entry)) return;
    const wc = entry.hubContents;
    if (!wc || wc.isDestroyed?.() || typeof wc.executeJavaScript !== "function") return;
    const role = entry === this.secondaryEntry ? "secondary" : "primary";
    entry.role = role;
    const bi = boundsInfo || computeMonitorWindowBounds(this._getDisplays(), this.config);
    const swapMonitors = this._isSwapped(bi);
    const enabled = Boolean(this.config.enabled);
    const key = `${role}|${enabled ? 1 : 0}|${swapMonitors ? 1 : 0}`;
    if (!force && entry._lastSyncedRoleKey === key) return;
    entry._lastSyncedRoleKey = key;
    const payload = JSON.stringify({ role, enabled, swapMonitors });
    const js = `try{window.__agyWindowRole=${JSON.stringify(role)};window.__agyMmHint=${payload};if(typeof CustomEvent==="function"&&typeof window.dispatchEvent==="function"){window.dispatchEvent(new CustomEvent("agy-mm-role",{detail:${payload}}));}}catch{}`;
    try {
      void Promise.resolve(wc.executeJavaScript(js, true)).catch(() => {});
    } catch {}
  }

  _syncAllWindowRoles(opts = {}) {
    const boundsInfo = opts.boundsInfo || computeMonitorWindowBounds(this._getDisplays(), this.config);
    if (this._isLiveEntry(this.primaryEntry)) {
      this._syncWindowRole(this.primaryEntry, { ...opts, boundsInfo });
    }
    if (this._isLiveEntry(this.secondaryEntry)) {
      this._syncWindowRole(this.secondaryEntry, { ...opts, boundsInfo });
    }
  }

  _registerKnownIds(ids) {
    const next = dedupeConversationIds([...this.knownIds, ...(Array.isArray(ids) ? ids : [])]);
    this.knownIds = next;
  }

  _recordOriginFromUrl(rawUrl) {
    if (typeof rawUrl !== "string" || !rawUrl) return;
    try {
      const parsed = new URL(rawUrl);
      if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
        if (this.baseOrigin && this.baseOrigin !== parsed.origin) {
          // Switching between local and SSH tunnel origins invalidates cached conversation IDs.
          this.knownIds = [];
          this.pinnedOrder = [];
        }
        this.baseOrigin = parsed.origin;
      }
    } catch {}
  }

  _resolveBaseOrigin() {
    const primaryUrl = this.primaryEntry?.hubContents?.getURL?.();
    if (primaryUrl) {
      this._recordOriginFromUrl(primaryUrl);
      try {
        const parsed = new URL(primaryUrl);
        if (parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost") {
          return parsed.origin;
        }
      } catch {}
    }
    if (this.baseOrigin) return this.baseOrigin;
    const port = typeof this.lsMod?.getLsPort === "function" ? this.lsMod.getLsPort() : 0;
    if (port > 0) return `http://127.0.0.1:${port}`;
    return "http://127.0.0.1";
  }

  _pruneActivityMapIfNeeded() {
    const keys = Object.keys(this.activityMap);
    if (keys.length <= 200) return;
    const protectedIds = new Set();
    for (const id of this.primaryEntry?.paneIds || []) protectedIds.add(id);
    for (const id of this.secondaryEntry?.paneIds || []) protectedIds.add(id);
    const evictable = [];
    for (const k of keys) {
      const entry = this.activityMap[k];
      if (!entry || protectedIds.has(k) || VALID_MONITORS.has(entry.pinnedSide)) continue;
      if (entry.runState === "RUN_STATE_RUNNING" || entry.runState === "RUN_STATE_CANCELLING") continue;
      evictable.push({ id: k, ts: getLatestTimestamp(entry) });
    }
    evictable.sort((a, b) => a.ts - b.ts);
    const evictedIds = new Set();
    let excess = keys.length - 200;
    for (let i = 0; i < evictable.length && excess > 0; i += 1) {
      const id = evictable[i].id;
      delete this.activityMap[id];
      evictedIds.add(id);
      excess -= 1;
    }
    if (evictedIds.size > 0 && Array.isArray(this.knownIds)) {
      this.knownIds = this.knownIds.filter((id) => !evictedIds.has(id));
    }
  }

  _ensureActivityEntry(id) {
    if (!this.activityMap[id]) {
      this._pruneActivityMapIfNeeded();
      this.activityMap[id] = {
        runState: null,
        lastChatAt: 0,
        lastFocusAt: 0,
        pinnedSide: null,
      };
    }
    return this.activityMap[id];
  }

  attachWindow(win, hubContents, opts = {}) {
    if (this.disposed || !win) return null;
    const stampFocus = !opts || opts.stampFocus !== false;
    this._bindScreenListeners();
    this._pruneEntries();

    const existing = this.entriesByWin.get(win);
    if (existing) {
      if (hubContents && !existing.hubContents) {
        existing.hubContents = hubContents;
        if (existing._listeners && !existing._listeners.hubContents && typeof hubContents.on === "function") {
          const { onNav, onLoad, onClosed } = existing._listeners;
          hubContents.on("did-navigate", onNav);
          hubContents.on("did-navigate-in-page", onNav);
          hubContents.on("dom-ready", onLoad);
          hubContents.on("did-finish-load", onLoad);
          hubContents.once?.("destroyed", onClosed);
          existing._listeners.hubContents = hubContents;
        }
      }
      return existing;
    }

    const role = !this.primaryEntry ? "primary" : !this.secondaryEntry ? "secondary" : "secondary";
    const resolvedHubContents = hubContents || win.webContents || null;
    const initialUrl = typeof resolvedHubContents?.getURL === "function" ? resolvedHubContents.getURL() : "";
    if (this._isLiveEntry(this.primaryEntry) && this.primaryEntry.win !== win) {
      const primaryUrl =
        typeof this.primaryEntry.hubContents?.getURL === "function"
          ? this.primaryEntry.hubContents.getURL()
          : this.primaryEntry.lastNavUrl || "";
      if (primaryUrl && initialUrl) {
        let primaryOrigin = null;
        let incomingOrigin = null;
        try {
          const parsedPrimary = new URL(primaryUrl);
          if (parsedPrimary.origin && parsedPrimary.origin !== "null") {
            primaryOrigin = parsedPrimary.origin;
          }
        } catch {}
        try {
          const parsedIncoming = new URL(initialUrl);
          if (parsedIncoming.origin && parsedIncoming.origin !== "null") {
            incomingOrigin = parsedIncoming.origin;
          }
        } catch {}
        // Never adopt a window from a different origin (e.g. Local desktop vs SSH devbox).
        if (primaryOrigin && incomingOrigin && incomingOrigin !== primaryOrigin) {
          return null;
        }
      }
    }

    const entry = {
      win,
      hubContents: resolvedHubContents,
      role,
      paneIds: [],
      focusedId: null,
      lastAppliedUrl: "",
      _listeners: null,
    };

    const syncFromUrl = (rawUrl) => {
      if (!rawUrl || typeof rawUrl !== "string") return;
      this._recordOriginFromUrl(rawUrl);
      const parsed = parseHubUrlConversations(rawUrl);
      if (parsed.ids.length > 0) {
        this._registerKnownIds(parsed.ids);
        entry.paneIds = parsed.ids;
        entry.focusedId = parsed.focusedId || parsed.ids[0];
        entry.onHome = false;
        entry.lastNavUrl = rawUrl;
        entry.lastNavAt = Date.now();
        if (stampFocus && parsed.focusedId) {
          const act = this._ensureActivityEntry(parsed.focusedId);
          if (!act.lastFocusAt) act.lastFocusAt = Date.now();
        }
      } else {
        let pathname = "";
        try {
          pathname = new URL(rawUrl).pathname;
        } catch {
          pathname = rawUrl.split("?")[0];
        }
        if (!pathname.startsWith("/onboarding")) {
          entry.onHome = true;
          entry.paneIds = [];
          entry.focusedId = null;
          entry.lastNavUrl = rawUrl;
          entry.lastNavAt = Date.now();
        }
      }
    };

    syncFromUrl(initialUrl);

    const onNav = (_ev, navUrl) => {
      syncFromUrl(navUrl);
      if (
        this.config.enabled &&
        entry._pendingHydrate &&
        !entry._pendingHydrate.acked &&
        Array.isArray(entry._pendingHydrate.ids) &&
        entry._pendingHydrate.ids.length > 0
      ) {
        const navParsed = parseHubUrlConversations(navUrl);
        if (navParsed.ids.length === 0 || !sameIdList(navParsed.ids, entry._pendingHydrate.ids)) {
          this._scheduleHydrateRetry(entry);
        }
      }
      this._broadcastState();
    };
    const onLoad = () => {
      this._syncWindowRole(entry, { force: true });
    };
    const onClosed = () => this.detachWindow(win);
    if (entry.hubContents && typeof entry.hubContents.on === "function") {
      entry.hubContents.on("did-navigate", onNav);
      entry.hubContents.on("did-navigate-in-page", onNav);
      entry.hubContents.on("dom-ready", onLoad);
      entry.hubContents.on("did-finish-load", onLoad);
      entry.hubContents.once?.("destroyed", onClosed);
    }
    win.once?.("closed", onClosed);
    entry._listeners = { win, hubContents: entry.hubContents, onNav, onLoad, onClosed };

    this.entriesByWin.set(win, entry);
    if (role === "primary" && !this.primaryEntry) {
      this.primaryEntry = entry;
    } else if (!this.secondaryEntry) {
      entry.role = "secondary";
      this.secondaryEntry = entry;
    }

    this._syncWindowRole(entry, { force: true });

    if (this.config.enabled) {
      this.windowStateMod?.setTransientWindowBoundsActive?.(win, true);
      this._syncWindowTitles();
    } else if (this.config.autoEnableOnStartup && role === "primary") {
      this.setEnabled(true);
    }

    return entry;
  }

  _setWindowTitle(win, title) {
    if (!win || win.isDestroyed?.() || typeof win.setTitle !== "function") return;
    try {
      win.setTitle(title);
    } catch {}
  }

  _syncWindowTitles() {
    if (this.config.enabled) {
      if (this._isLiveEntry(this.primaryEntry)) {
        this._setWindowTitle(this.primaryEntry.win, "Antigravity - Monitor 1 (Main)");
      }
      if (this._isLiveEntry(this.secondaryEntry)) {
        this._setWindowTitle(this.secondaryEntry.win, "Antigravity - Monitor 2 (Secondary)");
      }
    } else {
      if (this._isLiveEntry(this.primaryEntry)) {
        this._setWindowTitle(this.primaryEntry.win, "Antigravity");
      }
      if (this._isLiveEntry(this.secondaryEntry)) {
        this._setWindowTitle(this.secondaryEntry.win, "Antigravity");
      }
    }
  }

  _getWindowId(entry) {
    if (!this._isLiveEntry(entry)) return null;
    if (entry.win && entry.win.id !== undefined && entry.win.id !== null) return entry.win.id;
    if (entry.hubContents && entry.hubContents.id !== undefined && entry.hubContents.id !== null) {
      return entry.hubContents.id;
    }
    return null;
  }

  detachWindow(win) {
    if (!win) return;
    this._cancelPendingBoundsAck(win);
    const entry = this.entriesByWin.get(win);
    if (!entry) return;
    if (entry._secondaryRetryTimer) {
      clearTimeout(entry._secondaryRetryTimer);
      entry._secondaryRetryTimer = null;
    }
    this._clearPendingHydrateForEntry(entry);
    this._cleanupEntryListeners(entry);
    this.entriesByWin.delete(win);

    const wasPrimary = this.primaryEntry === entry;
    const wasSecondary = this.secondaryEntry === entry;
    if (this._closingSecondaryForDisable && wasSecondary) {
      this.secondaryEntry = null;
      return;
    }
    const survivor = wasPrimary
      ? this.secondaryEntry
      : wasSecondary
        ? this.primaryEntry
        : null;
    if (wasPrimary) this.primaryEntry = null;
    if (wasSecondary) this.secondaryEntry = null;

    if ((wasPrimary || wasSecondary) && this.config.enabled && this.config.syncCloseMerge) {
      const mergedIds = dedupeConversationIds([
        ...(survivor?.paneIds || []),
        ...entry.paneIds,
        ...this.knownIds,
      ]);
      const focusedId = survivor?.focusedId || entry.focusedId || mergedIds[0] || null;

      this.config.enabled = false;
      this._persistConfig();
      this._stopIdleTimer();

      if (this._isLiveEntry(survivor)) {
        this.primaryEntry = survivor;
        survivor.role = "primary";
        this.secondaryEntry = null;
        this._syncWindowRole(survivor, { force: true });
        const sWin = survivor.win;
        this.windowStateMod?.setTransientWindowBoundsActive?.(sWin, false);
        if (this.savedPreBounds) {
          this._applyBounds(sWin, this.savedPreBounds, { maximize: false });
          this.savedPreBounds = null;
        }
        this._setWindowTitle(sWin, "Antigravity");
        const mergedUrl = buildHubUrlForConversations(this._resolveBaseOrigin(), mergedIds, focusedId);
        survivor.paneIds = mergedIds;
        survivor.focusedId = focusedId;
        survivor.lastAppliedUrl = mergedUrl;
        this._sendApplyPanes(survivor, {
          role: "primary",
          ids: mergedIds,
          focusedId,
          url: mergedUrl,
          hideSidebar: false,
          epoch: ++this.reconcileEpoch,
          merged: true,
        });
      } else {
        this.savedPreBounds = null;
      }

      this._broadcastState();
      return;
    }

    if (wasPrimary && this._isLiveEntry(this.secondaryEntry)) {
      this.primaryEntry = this.secondaryEntry;
      this.primaryEntry.role = "primary";
      this.secondaryEntry = null;
      this._syncWindowTitles();
      this._syncAllWindowRoles({ force: true });
    }
  }

  _boundsMatch(actual, target, tol = 10) {
    if (!isValidRect(actual) || !isValidRect(target)) return false;
    return (
      Math.abs(actual.x - target.x) <= tol &&
      Math.abs(actual.y - target.y) <= tol &&
      Math.abs(actual.width - target.width) <= tol &&
      Math.abs(actual.height - target.height) <= tol
    );
  }

  _cancelPendingBoundsAck(win) {
    if (!win || !this._pendingBoundsAcks) return;
    const pending = this._pendingBoundsAcks.get(win);
    if (!pending) return;
    this._pendingBoundsAcks.delete(win);
    if (pending.timer) {
      clearTimeout(pending.timer);
      pending.timer = null;
    }
    const detach = (emitter, event, fn) => {
      if (!emitter || !fn) return;
      if (typeof emitter.off === "function") {
        emitter.off(event, fn);
      } else if (typeof emitter.removeListener === "function") {
        emitter.removeListener(event, fn);
      }
    };
    try {
      if (!win.isDestroyed?.()) {
        detach(win, "moved", pending.onEvent);
        detach(win, "resize", pending.onEvent);
        detach(win, "closed", pending.onClosed);
      }
    } catch {}
  }

  _cancelAllPendingBoundsAcks() {
    if (!this._pendingBoundsAcks) return;
    for (const win of [...this._pendingBoundsAcks.keys()]) {
      this._cancelPendingBoundsAck(win);
    }
  }

  _scheduleBoundsAck(win, target, opts = {}) {
    this._cancelPendingBoundsAck(win);
    const tol = Number.isFinite(Number(opts.tol)) ? Number(opts.tol) : 10;
    const maxRetries = Number.isFinite(Number(opts.maxRetries))
      ? Math.max(0, Math.floor(Number(opts.maxRetries)))
      : this.boundsAckMaxRetries;
    const fallbackMs = Number.isFinite(Number(opts.fallbackMs))
      ? Math.max(10, Number(opts.fallbackMs))
      : this.boundsAckFallbackMs;
    const shouldMaximize = Boolean(opts.maximize);

    const pending = {
      target,
      retries: 0,
      timer: null,
      onEvent: null,
      onClosed: null,
    };

    const finishMaximize = () => {
      this._cancelPendingBoundsAck(win);
      if (this.disposed || !win || win.isDestroyed?.()) return;
      if (shouldMaximize && typeof win.maximize === "function") {
        try {
          win.maximize();
        } catch {}
      }
    };

    const armFallback = () => {
      if (pending.timer) clearTimeout(pending.timer);
      pending.timer = setTimeout(() => {
        pending.timer = null;
        verify("timeout");
      }, fallbackMs);
      pending.timer.unref?.();
    };

    const verify = () => {
      if (this._pendingBoundsAcks.get(win) !== pending) return;
      if (this.disposed || !win || win.isDestroyed?.()) {
        this._cancelPendingBoundsAck(win);
        return;
      }
      if (pending.timer) {
        clearTimeout(pending.timer);
        pending.timer = null;
      }
      try {
        const cur = typeof win.getBounds === "function" ? win.getBounds() : null;
        if (cur && this._boundsMatch(cur, target, tol)) {
          finishMaximize();
          return;
        }
      } catch {}
      if (pending.retries < maxRetries) {
        pending.retries += 1;
        try {
          win.setBounds?.(target);
        } catch {}
        try {
          const curAfter = typeof win.getBounds === "function" ? win.getBounds() : null;
          if (curAfter && this._boundsMatch(curAfter, target, tol)) {
            finishMaximize();
            return;
          }
        } catch {}
        armFallback();
        return;
      }
      finishMaximize();
    };

    pending.onEvent = () => verify("event");
    pending.onClosed = () => this._cancelPendingBoundsAck(win);

    this._pendingBoundsAcks.set(win, pending);
    try {
      if (typeof win.on === "function") {
        win.on("moved", pending.onEvent);
        win.on("resize", pending.onEvent);
      }
      if (typeof win.once === "function") {
        win.once("closed", pending.onClosed);
      }
    } catch {}
    armFallback();
  }

  _applyBounds(win, bounds, opts = {}) {
    if (!win || win.isDestroyed?.() || !isValidRect(bounds)) return false;
    this._cancelPendingBoundsAck(win);
    const shouldMaximize = Boolean(opts && opts.maximize);
    const target = {
      x: Math.round(Number(bounds.x)),
      y: Math.round(Number(bounds.y)),
      width: Math.round(Number(bounds.width)),
      height: Math.round(Number(bounds.height)),
    };
    try {
      const tol = 10;
      let alreadyMatched = false;
      const isMax = typeof win.isMaximized === "function" && win.isMaximized();
      if (typeof win.getBounds === "function") {
        const cur = win.getBounds();
        if (isValidRect(cur)) {
          alreadyMatched = this._boundsMatch(cur, target, tol);
        }
      }
      if (alreadyMatched && Boolean(isMax) === shouldMaximize) {
        return false;
      }
      if (isMax) {
        // Unmaximize before moving across monitors or leaving maximized state; skip when already matched to avoid flicker.
        if (!shouldMaximize || !alreadyMatched) {
          win.unmaximize?.();
        }
      }
      let applied = false;
      if (typeof win.setBounds === "function") {
        win.setBounds(target);
        applied = true;
      }
      if (shouldMaximize && typeof win.maximize === "function") {
        let verifiedNow = typeof win.getBounds !== "function";
        if (!verifiedNow) {
          try {
            verifiedNow = this._boundsMatch(win.getBounds(), target, tol);
          } catch {
            verifiedNow = true;
          }
        }
        if (verifiedNow) {
          win.maximize();
        } else {
          // Wait for moved/resize events (with bounded retries and fallback timer) before maximizing.
          this._scheduleBoundsAck(win, target, {
            maximize: true,
            tol,
            maxRetries: opts.maxRetries,
            fallbackMs: opts.fallbackMs,
          });
        }
        applied = true;
      }
      return applied;
    } catch (err) {
      this.log("[MultiMonitor] setBounds failed:", err?.message || err);
    }
    return false;
  }

  _hydrateAckKey(role, epoch) {
    return `${role || "primary"}:${epoch}`;
  }

  _clearPendingHydrateForEntry(entry) {
    if (!entry || !entry._pendingHydrate) return;
    const prev = entry._pendingHydrate;
    entry._pendingHydrate = null;
    if (this._pendingHydrateAcks && Number.isFinite(prev.epoch)) {
      this._pendingHydrateAcks.delete(this._hydrateAckKey(prev.role || entry.role, prev.epoch));
    }
  }

  _trackPendingHydrate(entry, payload) {
    if (!entry || !payload || typeof payload !== "object") return;
    const epoch = Number(payload.epoch);
    const ids = Array.isArray(payload.ids) ? dedupeConversationIds(payload.ids) : [];
    if (!Number.isFinite(epoch) || epoch <= 0 || ids.length === 0) return;
    const role = VALID_MONITORS.has(payload.role) ? payload.role : entry.role || "primary";
    const prevRetries =
      entry._pendingHydrate &&
      !entry._pendingHydrate.acked &&
      payload.reason === entry._pendingHydrate.reason &&
      sameIdList(entry._pendingHydrate.ids, ids)
        ? entry._pendingHydrate.retries
        : 0;
    this._clearPendingHydrateForEntry(entry);
    const record = {
      role,
      epoch,
      ids,
      focusedId: payload.focusedId || ids[0] || null,
      url: payload.url || "",
      hideSidebar: Boolean(payload.hideSidebar),
      reason: payload.reason || "apply",
      acked: false,
      retries: prevRetries,
      sentAt: Date.now(),
      ackedAt: 0,
    };
    entry._pendingHydrate = record;
    this._pendingHydrateAcks.set(this._hydrateAckKey(role, epoch), record);
  }

  _scheduleHydrateRetry(entry) {
    if (!entry || this.disposed || !this.config.enabled || !this._isLiveEntry(entry)) return;
    if (entry._secondaryRetryTimer) return;
    entry._secondaryRetryTimer = setTimeout(() => {
      entry._secondaryRetryTimer = null;
      if (this.disposed || !this.config.enabled || !this._isLiveEntry(entry)) return;
      const pending = entry._pendingHydrate;
      const wc = entry.hubContents;
      const retryUrl = typeof wc?.getURL === "function" ? wc.getURL() : "";
      const retryParsed = parseHubUrlConversations(retryUrl);
      const retryExpected =
        pending && Array.isArray(pending.ids) && pending.ids.length > 0
          ? pending.ids
          : Array.isArray(entry.paneIds) && entry.paneIds.length > 0
            ? entry.paneIds
            : entry.role === "secondary"
              ? this._computeCurrentPartition().secondaryIds || []
              : [];
      if (retryExpected.length === 0) return;
      const urlMatches = retryParsed.ids.length > 0 && sameIdList(retryParsed.ids, retryExpected);
      if (pending && pending.acked && urlMatches) {
        return;
      }
      if (urlMatches && !pending) {
        return;
      }
      if (pending && pending.retries >= this.hydrateAckMaxRetries) {
        return;
      }
      const nextRetries = pending ? pending.retries + 1 : 1;
      const focusedId = pending?.focusedId || entry.focusedId || retryExpected[0];
      const nextRole = entry.role === "secondary" ? "secondary" : "primary";
      const nextPayload = {
        role: nextRole,
        ids: [...retryExpected],
        focusedId,
        url: buildHubUrlForConversations(this._resolveBaseOrigin(), retryExpected, focusedId),
        hideSidebar: nextRole === "secondary" ? this.config.hideSecondarySidebar : false,
        epoch: ++this.reconcileEpoch,
        reason: nextRole === "secondary" ? "secondary-loaded" : pending?.reason || "hydrate-retry",
      };
      this._sendApplyPanes(entry, nextPayload);
      if (entry._pendingHydrate) {
        entry._pendingHydrate.retries = nextRetries;
      }
      if (nextRetries < this.hydrateAckMaxRetries) {
        this._scheduleHydrateRetry(entry);
      }
    }, this.hydrateAckTimeoutMs);
    entry._secondaryRetryTimer.unref?.();
  }

  ackPaneHydrate(payload) {
    if (!payload || typeof payload !== "object") return this.getState();
    const epoch = Number(payload.epoch);
    if (!Number.isFinite(epoch) || epoch <= 0) return this.getState();
    const reqRole = VALID_MONITORS.has(payload.role) ? payload.role : null;
    const reqWinId = payload.windowId !== undefined && payload.windowId !== null ? String(payload.windowId) : null;

    const candidates = [];
    if (reqRole === "primary" && this.primaryEntry) {
      candidates.push(this.primaryEntry);
    } else if (reqRole === "secondary" && this.secondaryEntry) {
      candidates.push(this.secondaryEntry);
    } else if (reqWinId !== null) {
      for (const e of [this.primaryEntry, this.secondaryEntry]) {
        if (e && String(this._getWindowId(e)) === reqWinId) {
          candidates.push(e);
        }
      }
    } else {
      if (this.primaryEntry) candidates.push(this.primaryEntry);
      if (this.secondaryEntry) candidates.push(this.secondaryEntry);
    }

    for (const entry of candidates) {
      const pending = entry._pendingHydrate;
      if (!pending || pending.epoch !== epoch) continue;
      pending.acked = true;
      pending.ackedAt = Date.now();
      const ackIds = Array.isArray(payload.ids) ? dedupeConversationIds(payload.ids) : pending.ids;
      this._pendingHydrateAcks.delete(this._hydrateAckKey(pending.role, epoch));
      if (entry._secondaryRetryTimer) {
        clearTimeout(entry._secondaryRetryTimer);
        entry._secondaryRetryTimer = null;
      }
      if (this.onHydrateAckFn) {
        try {
          this.onHydrateAckFn(entry, {
            role: pending.role,
            epoch,
            ids: ackIds,
            acked: true,
            ackedAt: pending.ackedAt,
          });
        } catch {}
      }
    }
    return this.getState();
  }

  _sendApplyPanes(entry, payload) {
    if (!entry || !entry.hubContents || entry.hubContents.isDestroyed?.()) return;
    this._trackPendingHydrate(entry, payload);
    try {
      entry.hubContents.send?.("agy-multimonitor:apply-panes", payload);
    } catch {}
    if (this.sendApplyPanesFn) {
      try {
        this.sendApplyPanesFn(entry, payload);
      } catch {}
    }
  }

  _syncEntryFromLiveUrl(entry) {
    if (!this._isLiveEntry(entry)) return;
    const rawUrl = typeof entry.hubContents?.getURL === "function" ? entry.hubContents.getURL() : "";
    if (!rawUrl || typeof rawUrl !== "string") return;
    // Skip stale getURL() snapshots right after did-navigate-in-page fires.
    if (
      entry.lastNavUrl &&
      entry.lastNavUrl !== rawUrl &&
      Number.isFinite(entry.lastNavAt) &&
      Date.now() - entry.lastNavAt < 500
    ) {
      return;
    }
    this._recordOriginFromUrl(rawUrl);
    const parsed = parseHubUrlConversations(rawUrl);
    if (parsed.ids.length > 0) {
      this._registerKnownIds(parsed.ids);
      entry.paneIds = parsed.ids;
      entry.focusedId = parsed.focusedId || parsed.ids[0];
      entry.onHome = false;
    } else {
      let pathname = "";
      try {
        pathname = new URL(rawUrl).pathname;
      } catch {
        pathname = rawUrl.split("?")[0];
      }
      if (!pathname.startsWith("/onboarding")) {
        entry.onHome = true;
        entry.paneIds = [];
        entry.focusedId = null;
      }
    }
  }

  _collectAllConversationIds() {
    this._syncEntryFromLiveUrl(this.primaryEntry);
    this._syncEntryFromLiveUrl(this.secondaryEntry);
    if (Array.isArray(this.pinnedOrder) && this.pinnedOrder.length > 0) {
      return dedupeConversationIds(this.pinnedOrder);
    }
    const openIds = [];
    if (this._isLiveEntry(this.primaryEntry) && this.primaryEntry.paneIds?.length) {
      openIds.push(...this.primaryEntry.paneIds);
    }
    if (this._isLiveEntry(this.secondaryEntry) && this.secondaryEntry.paneIds?.length) {
      openIds.push(...this.secondaryEntry.paneIds);
    }
    const dedupedOpen = dedupeConversationIds(openIds);
    if (dedupedOpen.length > 0) {
      return dedupedOpen;
    }
    // Only fall back to knownIds when neither live window has reported open panes.
    return dedupeConversationIds(this.knownIds);
  }

  _computeCurrentPartition(now = Date.now()) {
    return partitionConversations({
      allIds: this._collectAllConversationIds(),
      activityMap: this.activityMap,
      config: this.config,
      now,
    });
  }

  _ensureSecondaryWindow(initialUrl, initialPaneIds = [], initialFocusedId = null) {
    this._pruneEntries();
    if (this._isLiveEntry(this.secondaryEntry)) {
      return this.secondaryEntry;
    }
    if (typeof this.utilsMod?.createWindow !== "function") {
      return null;
    }
    try {
      const primaryWin = this.primaryEntry?.win || null;
      const remoteBackend =
        primaryWin && typeof this.windowBackendsMod?.remoteBackendOfWindow === "function"
          ? this.windowBackendsMod.remoteBackendOfWindow(primaryWin)
          : null;
      const isSshRemote = Boolean(remoteBackend && remoteBackend.kind === "ssh" && remoteBackend.hostId);
      const boundsInfo = computeMonitorWindowBounds(this._getDisplays(), this.config);
      const secBounds = boundsInfo.secondaryBounds;
      const posOpts = secBounds && isValidRect(secBounds)
        ? {
            x: Math.round(Number(secBounds.x)),
            y: Math.round(Number(secBounds.y)),
            width: Math.round(Number(secBounds.width)),
            height: Math.round(Number(secBounds.height)),
            bounds: secBounds,
          }
        : {};
      const createOpts = isSshRemote
        ? {
            cascade: false,
            persistBounds: false,
            ...posOpts,
            partition: `persist:ssh-${remoteBackend.hostId}`,
            additionalArguments: ["--agy-backend=ssh"],
            builtInBrowser: false,
            titleSuffix: ` (SSH: ${remoteBackend.label || remoteBackend.hostId} - Monitor 2)`,
          }
        : {
            cascade: false,
            ...posOpts,
            titleSuffix: " (Monitor 2)",
          };
      const created = this.utilsMod.createWindow(initialUrl, undefined, createOpts);
      if (created && !created.isDestroyed?.()) {
        if (secBounds && isValidRect(secBounds) && typeof created.once === "function") {
          const shouldMax = !boundsInfo.singleMonitorSplit && this.config.windowMarginPx === 0;
          created.once("ready-to-show", () => {
            if (this.disposed || !this.config.enabled || created.isDestroyed?.()) return;
            this._applyBounds(created, secBounds, { maximize: shouldMax });
          });
        }
        if (isSshRemote) {
          try {
            this.windowBackendsMod?.registerRemoteWindow?.(created, remoteBackend);
          } catch {}
          try {
            this.remoteWindowSecurityMod?.hardenRemoteWindow?.(created);
          } catch {}
        }
        const wc =
          typeof this.utilsMod?.getHubWebContents === "function"
            ? this.utilsMod.getHubWebContents(created)
            : created.webContents;
        // Do not stamp lastFocusAt for Monitor 2's initial idle URL so it cannot steal Monitor 1 focus on enable.
        const entry = this.attachWindow(created, wc, { stampFocus: false });
        if (entry) {
          entry.role = "secondary";
          entry.spawnedByMultiMonitor = true;
          this.secondaryEntry = entry;
          this._syncWindowRole(entry, { force: true });
          entry.lastAppliedUrl = initialUrl;
          if (Array.isArray(initialPaneIds) && initialPaneIds.length > 0) {
            entry.paneIds = [...initialPaneIds];
            entry.focusedId = initialFocusedId || initialPaneIds[0];
          }
          // Re-apply target panes after auth bootstrap / did-finish-load if the URL changed during load.
          if (wc && typeof wc.once === "function") {
            const onLoaded = () => {
              if (this.disposed || !this.config.enabled || !this._isLiveEntry(entry)) return;
              const loadedUrl = typeof wc.getURL === "function" ? wc.getURL() : "";
              const loaded = parseHubUrlConversations(loadedUrl);
              const expectedIds = entry.paneIds || [];
              if (expectedIds.length > 0 && !sameIdList(loaded.ids, expectedIds)) {
                this._sendApplyPanes(entry, {
                  role: "secondary",
                  ids: [...expectedIds],
                  focusedId: entry.focusedId || expectedIds[0],
                  url: buildHubUrlForConversations(this._resolveBaseOrigin(), expectedIds, entry.focusedId || expectedIds[0]),
                  hideSidebar: this.config.hideSecondarySidebar,
                  epoch: ++this.reconcileEpoch,
                  reason: "secondary-loaded",
                });
              } else {
                const freshPartition = this._computeCurrentPartition();
                if (
                  freshPartition.secondaryIds.length > 0 &&
                  !sameIdList(loaded.ids, freshPartition.secondaryIds)
                ) {
                  this._reconcile({ force: true, reason: "secondary-loaded" });
                }
              }
              if (entry._secondaryRetryTimer) {
                clearTimeout(entry._secondaryRetryTimer);
                entry._secondaryRetryTimer = null;
              }
              this._scheduleHydrateRetry(entry);
            };
            wc.once("did-finish-load", onLoaded);
            if (entry._listeners) {
              entry._listeners.onSecondaryLoaded = onLoaded;
            }
          }
        }
        return entry;
      }
    } catch (err) {
      this.log("[MultiMonitor] Failed to create secondary window:", err?.message || err);
    }
    return null;
  }

  _broadcastState(force = false, precomputedBoundsInfo = null) {
    try {
      this._pruneEntries();
      const boundsInfo = precomputedBoundsInfo || computeMonitorWindowBounds(this._getDisplays(), this.config);
      this._syncAllWindowRoles({ force: false, boundsInfo });
      const state = this.getState(boundsInfo);
      const key = JSON.stringify({
        enabled: state.enabled,
        config: state.config,
        swapMonitors: state.swapMonitors,
        bounds: state.bounds,
        singleMonitorSplit: state.singleMonitorSplit,
        partition: state.partition,
        primaryWindowId: state.primaryWindowId,
        secondaryWindowId: state.secondaryWindowId,
        windows: state.windows,
        epoch: state.epoch,
      });
      if (!force && key === this._lastBroadcastKey) return state;
      this._lastBroadcastKey = key;
      this.broadcastFn(state);
      return state;
    } catch {
      return null;
    }
  }

  getState(precomputedBoundsInfo = null) {
    if (!precomputedBoundsInfo) {
      this._pruneEntries();
    }
    const boundsInfo =
      precomputedBoundsInfo || computeMonitorWindowBounds(this._getDisplays(), this.config);
    const partition = this._computeCurrentPartition();
    return {
      enabled: this.config.enabled,
      config: serializeConfigWithAliases(this.config),
      swapMonitors: this._isSwapped(boundsInfo),
      displays: boundsInfo.displays,
      singleMonitorSplit: boundsInfo.singleMonitorSplit,
      bounds: {
        primary: boundsInfo.primaryBounds,
        secondary: boundsInfo.secondaryBounds,
      },
      partition,
      primaryWindowId: this._getWindowId(this.primaryEntry),
      secondaryWindowId: this._getWindowId(this.secondaryEntry),
      windowRoleLabels: {
        primary: "Monitor 1 (Main)",
        secondary: "Monitor 2 (Secondary)",
      },
      windows: {
        primary: this._isLiveEntry(this.primaryEntry)
          ? {
              alive: true,
              id: this._getWindowId(this.primaryEntry),
              label: "Monitor 1 (Main)",
              paneIds: [...this.primaryEntry.paneIds],
              focusedId: this.primaryEntry.focusedId,
            }
          : null,
        secondary: this._isLiveEntry(this.secondaryEntry)
          ? {
              alive: true,
              id: this._getWindowId(this.secondaryEntry),
              label: "Monitor 2 (Secondary)",
              paneIds: [...this.secondaryEntry.paneIds],
              focusedId: this.secondaryEntry.focusedId,
            }
          : null,
      },
      activity: { ...this.activityMap },
      epoch: this.reconcileEpoch,
    };
  }

  resnapWindows() {
    this._pruneEntries();
    const boundsInfo = computeMonitorWindowBounds(this._getDisplays(), this.config);
    const shouldMaximize = !boundsInfo.singleMonitorSplit && this.config.windowMarginPx === 0;
    if (this._isLiveEntry(this.primaryEntry) && boundsInfo.primaryBounds) {
      this._applyBounds(this.primaryEntry.win, boundsInfo.primaryBounds, { maximize: shouldMaximize });
    }
    if (this._isLiveEntry(this.secondaryEntry) && boundsInfo.secondaryBounds) {
      this._applyBounds(this.secondaryEntry.win, boundsInfo.secondaryBounds, { maximize: shouldMaximize });
    }
    return this._broadcastState(false, boundsInfo) || this.getState(boundsInfo);
  }

  setEnabled(enabled, opts = {}) {
    const next = Boolean(enabled);
    this._pruneEntries();

    if (next) {
      const wasEnabled = this.config.enabled;
      this._syncEntryFromLiveUrl(this.primaryEntry);
      this._syncEntryFromLiveUrl(this.secondaryEntry);

      if (opts && Array.isArray(opts.pinnedIds) && opts.pinnedIds.length > 0) {
        this.pinnedOrder = dedupeConversationIds(opts.pinnedIds);
        if (opts.replaceKnown) {
          const pinnedSet = new Set(this.pinnedOrder);
          this.knownIds = [...this.pinnedOrder];
          if (this.primaryEntry) {
            this.primaryEntry.paneIds = this.primaryEntry.paneIds.filter((id) => pinnedSet.has(id));
          }
          if (this.secondaryEntry) {
            this.secondaryEntry.paneIds = this.secondaryEntry.paneIds.filter((id) => pinnedSet.has(id));
          }
          if (this.activityMap && typeof this.activityMap === "object") {
            for (const [id, act] of Object.entries(this.activityMap)) {
              if (!pinnedSet.has(id) && act && act.pinnedSide) {
                act.pinnedSide = null;
              }
            }
          }
          if (typeof opts.workflowMode === "string" && opts.workflowMode.trim()) {
            this.config.workflowMode = sanitizeMultiMonitorConfig({
              ...this.config,
              workflowMode: opts.workflowMode.trim(),
            }).workflowMode;
          }
        } else {
          this.knownIds = dedupeConversationIds([
            ...this.pinnedOrder,
            ...(this.primaryEntry?.paneIds || []),
            ...(this.secondaryEntry?.paneIds || []),
          ]);
        }
      } else {
        const liveOpen = dedupeConversationIds([
          ...(this.primaryEntry?.paneIds || []),
          ...(this.secondaryEntry?.paneIds || []),
        ]);
        if (liveOpen.length > 0 && this.pinnedOrder.length === 0) {
          this.knownIds = liveOpen;
        }
      }

      if (this._isLiveEntry(this.primaryEntry)) {
        if (!wasEnabled && !this.savedPreBounds && typeof this.primaryEntry.win.getBounds === "function") {
          try {
            const b = this.primaryEntry.win.getBounds();
            if (isValidRect(b)) this.savedPreBounds = { ...b };
          } catch {}
        }
      }

      const partition = this._computeCurrentPartition();
      const baseOrigin = this._resolveBaseOrigin();
      const secondaryUrl = buildHubUrlForConversations(
        baseOrigin,
        partition.secondaryIds,
        partition.focusedSecondaryId
      );

      this.config.enabled = true;
      this._persistConfig();

      if (!this._isLiveEntry(this.secondaryEntry)) {
        this._ensureSecondaryWindow(secondaryUrl, partition.secondaryIds, partition.focusedSecondaryId);
      }

      if (this._isLiveEntry(this.primaryEntry)) {
        this.windowStateMod?.setTransientWindowBoundsActive?.(this.primaryEntry.win, true);
      }
      if (this._isLiveEntry(this.secondaryEntry)) {
        this.windowStateMod?.setTransientWindowBoundsActive?.(this.secondaryEntry.win, true);
      }

      this._syncIdleTimer();
      this._syncWindowTitles();
      this._syncAllWindowRoles({ force: true });
      // Reconcile Monitor 1 before resnapWindows so apply-panes dispatches without waiting on geometry resnap.
      if (this._isLiveEntry(this.secondaryEntry)) {
        this._reconcile({ force: true, reason: "enable" });
      }
      this.resnapWindows();
      this._broadcastState(true);
      return this.getState();
    }

    // Disabling: merge all open panes from both windows back onto Monitor 1 and close Monitor 2.
    this._syncEntryFromLiveUrl(this.primaryEntry);
    this._syncEntryFromLiveUrl(this.secondaryEntry);
    const mergedIds = dedupeConversationIds([
      ...(this.primaryEntry?.paneIds || []),
      ...(this.secondaryEntry?.paneIds || []),
    ]);
    const mergedFocusedId =
      this.primaryEntry?.focusedId || this.secondaryEntry?.focusedId || mergedIds[0] || null;

    this.config.enabled = false;
    this._persistConfig();
    this._stopIdleTimer();

    if (this._isLiveEntry(this.primaryEntry)) {
      this.windowStateMod?.setTransientWindowBoundsActive?.(this.primaryEntry.win, false);
      if (this.savedPreBounds) {
        this._applyBounds(this.primaryEntry.win, this.savedPreBounds, { maximize: false });
        this.savedPreBounds = null;
      }
      if (mergedIds.length > 0) {
        const mergedUrl = buildHubUrlForConversations(
          this._resolveBaseOrigin(),
          mergedIds,
          mergedFocusedId
        );
        this.primaryEntry.paneIds = mergedIds;
        this.primaryEntry.focusedId = mergedFocusedId;
        this.primaryEntry.lastAppliedUrl = mergedUrl;
        this._sendApplyPanes(this.primaryEntry, {
          role: "primary",
          ids: mergedIds,
          focusedId: mergedFocusedId,
          url: mergedUrl,
          hideSidebar: false,
          epoch: ++this.reconcileEpoch,
          merged: true,
        });
      }
    } else {
      this.savedPreBounds = null;
    }

    if (this._isLiveEntry(this.secondaryEntry)) {
      const secWin = this.secondaryEntry.win;
      const shouldClose = this.secondaryEntry.spawnedByMultiMonitor === true;
      this.windowStateMod?.setTransientWindowBoundsActive?.(secWin, false);
      if (shouldClose) {
        this._closingSecondaryForDisable = true;
        try {
          secWin.close?.();
        } catch {}
        this._closingSecondaryForDisable = false;
        this.secondaryEntry = null;
      } else {
        this._setWindowTitle(secWin, "Antigravity");
        this.detachWindow(secWin);
      }
    }

    this._syncWindowTitles();
    this._syncAllWindowRoles({ force: true });
    return this._broadcastState() || this.getState();
  }

  updateConfig(partial) {
    const incoming = partial && typeof partial === "object" ? partial : {};
    const prevEnabled = this.config.enabled;
    const merged = sanitizeMultiMonitorConfig({ ...this.config, ...incoming });
    let configChanged = false;
    for (const key of Object.keys(DEFAULT_MULTI_MONITOR_CONFIG)) {
      if (this.config[key] !== merged[key]) {
        configChanged = true;
        break;
      }
    }
    if (!configChanged) {
      return this.getState();
    }

    if (Object.prototype.hasOwnProperty.call(incoming, "enabled") && merged.enabled !== prevEnabled) {
      // Preserve prevEnabled while delegating to setEnabled so savedPreBounds is captured on enable
      // and config is persisted once instead of twice.
      this.config = { ...merged, enabled: prevEnabled };
      return this.setEnabled(merged.enabled);
    }

    this.config = merged;
    this._persistConfig();

    this._syncIdleTimer();
    if (this.config.enabled) {
      this.resnapWindows();
      this._reconcile({ force: true, reason: "config-update" });
      return this.getState();
    }
    return this._broadcastState() || this.getState();
  }

  swapMonitors() {
    this.config.activeMonitor = oppositeMonitor(this.config.activeMonitor);

    if (this.config.workflowMode === "even-split" || this.config.workflowMode === "custom-ratio") {
      const boundsInfo = computeMonitorWindowBounds(this._getDisplays(), this.config);
      if (
        !boundsInfo.singleMonitorSplit &&
        boundsInfo.primaryDisplay &&
        boundsInfo.secondaryDisplay &&
        boundsInfo.primaryDisplay !== boundsInfo.secondaryDisplay
      ) {
        this.config.primaryDisplayId = boundsInfo.secondaryDisplay.id;
        this.config.secondaryDisplayId = boundsInfo.primaryDisplay.id;
      } else {
        this.config.swapMonitors = !this.config.swapMonitors;
      }
    }

    this._persistConfig();
    this._syncAllWindowRoles({ force: true });
    if (this.config.enabled) {
      this.resnapWindows();
      this._reconcile({ force: true, reason: "swap" });
    } else {
      this._broadcastState();
    }
    return this.getState();
  }

  reportActivity(payload) {
    if (!payload || typeof payload !== "object") return this.getState();
    if (payload.kind === "run-states" && payload.states && typeof payload.states === "object") {
      let changed = false;
      const batchIds = [];
      for (const [rawId, rawRunState] of Object.entries(payload.states)) {
        const sid = String(rawId || "").trim();
        if (!sid) continue;
        batchIds.push(sid);
        const entry = this._ensureActivityEntry(sid);
        const nextState = typeof rawRunState === "string" ? rawRunState : null;
        if (entry.runState !== nextState) {
          entry.runState = nextState;
          changed = true;
        }
      }
      if (batchIds.length > 0) {
        this._registerKnownIds(batchIds);
      }
      if (
        this.config.enabled &&
        changed &&
        this.config.workflowMode === "active-vs-inactive" &&
        this.config.rearrangeOnChat
      ) {
        this._reconcile({ force: false, reason: "activity" });
      }
      return this.getState();
    }
    const id = typeof payload.conversationId === "string" && payload.conversationId.trim()
      ? payload.conversationId.trim()
      : typeof payload.id === "string" && payload.id.trim()
        ? payload.id.trim()
        : "";
    if (!id) return this.getState();

    this._registerKnownIds([id]);
    const entry = this._ensureActivityEntry(id);
    const ts = Number.isFinite(Number(payload.timestamp)) ? Number(payload.timestamp) : Date.now();
    const prevRunState = entry.runState;
    const chatted = Boolean(payload.chatted || payload.kind === "chat-sent");
    const focused = Boolean(payload.focused || payload.kind === "focused");

    if (payload.runState !== undefined) {
      entry.runState = typeof payload.runState === "string" ? payload.runState : null;
    }
    if (chatted) {
      entry.lastChatAt = ts;
    }
    if (focused) {
      entry.lastFocusAt = ts;
    }

    if (this.config.enabled && this.config.workflowMode === "active-vs-inactive") {
      const runStateChanged = payload.runState !== undefined && prevRunState !== entry.runState;
      const shouldReconcile =
        (runStateChanged && this.config.rearrangeOnChat) ||
        (chatted && this.config.rearrangeOnChat);
      if (shouldReconcile) {
        this._reconcile({ force: false, reason: "activity" });
      }
    }
    return this.getState();
  }

  reportWindowPanes(payload) {
    if (!payload || typeof payload !== "object") return this.getState();
    const ids = dedupeConversationIds(payload.ids);
    if (ids.length > 0) {
      this._registerKnownIds(ids);
    }
    const role = VALID_MONITORS.has(payload.role) ? payload.role : "primary";
    const entry = role === "secondary" ? this.secondaryEntry : this.primaryEntry;
    if (entry) {
      const prevIds = Array.isArray(entry.paneIds) ? entry.paneIds : [];
      const diverged = !sameIdList(prevIds, ids);
      entry.paneIds = ids;
      if (ids.length === 0) {
        entry.onHome = true;
        entry.focusedId = null;
      } else {
        entry.onHome = false;
      }
      if (typeof payload.focusedId === "string" && payload.focusedId.trim()) {
        entry.focusedId = payload.focusedId.trim();
        const act = this._ensureActivityEntry(entry.focusedId);
        act.lastFocusAt = Date.now();
      }
      if (diverged) {
        // User manually navigated, unsplit, or closed a pane: cancel stale hydrate retries and drop bulk pinnedOrder.
        this._clearPendingHydrateForEntry(entry);
        if (entry._secondaryRetryTimer) {
          clearTimeout(entry._secondaryRetryTimer);
          entry._secondaryRetryTimer = null;
        }
        this.pinnedOrder = [];
        const otherEntry = role === "secondary" ? this.primaryEntry : this.secondaryEntry;
        const otherIds = Array.isArray(otherEntry?.paneIds) ? otherEntry.paneIds : [];
        this.knownIds = dedupeConversationIds([...ids, ...otherIds]);
      }
    }
    return this.getState();
  }

  pinConversation(conversationId, side) {
    const id = typeof conversationId === "string" ? conversationId.trim() : "";
    if (!id) return this.getState();
    this._registerKnownIds([id]);
    const entry = this._ensureActivityEntry(id);
    entry.pinnedSide = VALID_MONITORS.has(side) ? side : null;
    if (this.config.enabled) {
      this._reconcile({ force: true, reason: "pin" });
    } else {
      this._broadcastState();
    }
    return this.getState();
  }

  moveConversation(conversationId, targetSide, opts = {}) {
    const id = typeof conversationId === "string" ? conversationId.trim() : "";
    if (!id || !VALID_MONITORS.has(targetSide)) return this.getState();
    this._registerKnownIds([id]);
    if (this.pinnedOrder.length > 0 && !this.pinnedOrder.includes(id)) {
      this.pinnedOrder.push(id);
    }
    const entry = this._ensureActivityEntry(id);
    entry.pinnedSide = targetSide;
    entry.lastFocusAt = Date.now();
    if (this.config.enabled) {
      this._reconcile({ force: true, reason: "move" });
    } else {
      this._broadcastState();
    }
    return this.getState();
  }

  rebalanceNow() {
    if (this.config.enabled) {
      this._reconcile({ force: true, reason: "manual" });
    } else {
      this._broadcastState();
    }
    return this.getState();
  }

  _reconcile({ force = false, reason = "auto" } = {}) {
    if (!this.config.enabled || this.disposed) return false;
    this._pruneEntries();
    // Never dismantle Monitor 1 when there is no live Monitor 2 window.
    if (!this._isLiveEntry(this.secondaryEntry)) {
      return false;
    }

    const now = Date.now();
    if (!force && this.lastReconcileAt > 0 && now - this.lastReconcileAt < this.settleMs) {
      return false;
    }

    const partition = this._computeCurrentPartition(now);
    if (partition.allIds.length > 0 && partition.primaryIds.length === 0) {
      return false;
    }
    const primaryChanged =
      this._isLiveEntry(this.primaryEntry) &&
      !sameIdList(this.primaryEntry.paneIds, partition.primaryIds);
    const secondaryChanged =
      this._isLiveEntry(this.secondaryEntry) &&
      !sameIdList(this.secondaryEntry.paneIds, partition.secondaryIds);

    if (!force && !primaryChanged && !secondaryChanged) {
      return false;
    }

    this.lastReconcileAt = now;
    const epoch = ++this.reconcileEpoch;
    const baseOrigin = this._resolveBaseOrigin();

    const explicitReasons = new Set(["manual", "swap", "move", "pin", "enable", "config-update"]);
    const protectPrimaryHome = Boolean(
      this._isLiveEntry(this.primaryEntry) &&
        this.primaryEntry.onHome &&
        !explicitReasons.has(reason)
    );

    if (this._isLiveEntry(this.primaryEntry) && !protectPrimaryHome && (force || primaryChanged)) {
      const url = buildHubUrlForConversations(
        baseOrigin,
        partition.primaryIds,
        partition.focusedPrimaryId
      );
      this.primaryEntry.paneIds = [...partition.primaryIds];
      this.primaryEntry.focusedId = partition.focusedPrimaryId;
      this.primaryEntry.lastAppliedUrl = url;
      this._sendApplyPanes(this.primaryEntry, {
        role: "primary",
        ids: [...partition.primaryIds],
        focusedId: partition.focusedPrimaryId,
        url,
        hideSidebar: false,
        epoch,
        reason,
      });
    }

    if (this._isLiveEntry(this.secondaryEntry) && (force || secondaryChanged)) {
      const url = buildHubUrlForConversations(
        baseOrigin,
        partition.secondaryIds,
        partition.focusedSecondaryId
      );
      this.secondaryEntry.paneIds = [...partition.secondaryIds];
      this.secondaryEntry.focusedId = partition.focusedSecondaryId;
      this.secondaryEntry.lastAppliedUrl = url;
      this._sendApplyPanes(this.secondaryEntry, {
        role: "secondary",
        ids: [...partition.secondaryIds],
        focusedId: partition.focusedSecondaryId,
        url,
        hideSidebar: this.config.hideSecondarySidebar,
        epoch,
        reason,
      });
    }

    this._broadcastState();
    return true;
  }
}

module.exports = {
  DEFAULT_MULTI_MONITOR_CONFIG,
  sanitizeMultiMonitorConfig,
  parseHubUrlConversations,
  buildHubUrlForConversations,
  computeMonitorWindowBounds,
  partitionConversations,
  MultiMonitorController,
};
